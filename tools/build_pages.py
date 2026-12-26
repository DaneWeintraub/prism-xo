"""Build the GitHub Pages game. No endpoint means offline modes only."""
from hashlib import sha256
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "_site"
ASSETS = (
    "app.js", "styles.css", "manifest.webmanifest", "LICENSE",
    "icons/favicon.ico", "icons/shortcut-icon.ico", "icons/apple-touch-icon.png",
    "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png",
)


def build():
    endpoint = (ROOT / "cloudflare/endpoint.txt").read_text().strip()
    if endpoint and not re.fullmatch(r"wss://prism-xo-rooms\.[a-z0-9-]+\.workers\.dev", endpoint):
        raise ValueError("Expected a Prism XO workers.dev origin")
    files = {name: (ROOT / name).read_bytes() for name in ASSETS}
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    worker = (ROOT / "sw.js").read_text(encoding="utf-8")
    if endpoint:
        html = html.replace('<!-- IIS only -->', '').replace('<!-- end IIS -->', '')
        html = html.replace('<script src="remote.js', '<script src="client.js"></script>\n  <script src="remote.js')
        html = html.replace('<head>', f'<head>\n  <meta name="prism-rooms" content="{endpoint}">')
        html = html.replace('<div class="remote-setup" id="remoteSetup">', '''<p class="voice-notice">Voice starts muted. Only the two players hear each other. Cloudflare relays audio. The game does not record it.</p>
            <div class="remote-setup" id="remoteSetup">''')
        client = (ROOT / "remote.js").read_text(encoding="utf-8")
        files["remote.js"] = re.sub(r" *// IIS only\n.*?// end IIS\n", "", client, flags=re.S).encode()
        for name in ["client.js", "capture.js"]:
            files[name] = (ROOT / "cloudflare" / name).read_bytes()
        worker = worker.replace("const ASSETS = [", "const ASSETS = ['./client.js', './capture.js', ")
    else:
        html = re.sub(r" *<!-- IIS only -->.*?<!-- end IIS -->\n", "", html, flags=re.S)
        worker = re.sub(r"'\./remote\.js\?v=\d+', ", "", worker)
    html = html.replace("<head>", f"""<head>
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' {endpoint}; base-uri 'none'; object-src 'none'; form-action 'none'">""")
    files["index.html"] = html.encode()
    for name, data in {**files, "sw.js": worker.encode()}.items():
        if name.endswith((".js", ".html", ".css", ".webmanifest", ".svg")):
            clean = data.replace(endpoint.encode(), b"") if endpoint else data
            if re.search(rb"remote-api\.asp|RTCPeerConnection|turn:|stun:|(?:https?|wss?)://(?!www\.w3\.org/)", clean, re.I):
                raise ValueError(f"Review unexpected remote dependency in {name}")
            if not endpoint and re.search(rb"remote\.js|remotePanel|microphoneButton|getUserMedia", data):
                raise ValueError(f"Unexpected multiplayer code in {name}")
    for asset in re.findall(r"'\./([^'?]+)(?:\?[^']*)?'", worker):
        if asset not in files:
            raise ValueError(f"Missing offline asset {asset}")

    # Refresh the offline cache whenever any demo asset changes.
    digest = sha256(worker.encode())
    for data in files.values():
        digest.update(data)
    worker = re.sub(r"prism-xo-v\d+", "prism-xo-v" + digest.hexdigest()[:16], worker)
    files["sw.js"] = worker.encode()

    if OUTPUT.is_symlink() or (OUTPUT.exists() and any(OUTPUT.iterdir())):
        raise SystemExit("Build into a clean checkout with no existing _site contents")
    for name, data in files.items():
        target = OUTPUT / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)


if __name__ == "__main__":
    build()
