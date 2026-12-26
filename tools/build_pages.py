"""Build the GitHub Pages demo from the same files as the IIS game."""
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
    files = {name: (ROOT / name).read_bytes() for name in ASSETS}
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    html = re.sub(r" *<!-- IIS only -->.*?<!-- end IIS -->\n", "", html, flags=re.S)
    html = html.replace("<head>", """<head>
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'">""")
    worker = (ROOT / "sw.js").read_text(encoding="utf-8")
    worker = re.sub(r"'\./remote\.js\?v=\d+', ", "", worker)
    files["index.html"] = html.encode()
    for name, data in files.items():
        if name.endswith((".js", ".html", ".css", ".webmanifest", ".svg")):
            if re.search(rb"remote-api\.asp|remote\.js|data-mode=\"remote\"|remotePanel|microphoneButton|RTCPeerConnection|getUserMedia|https?://(?!www\.w3\.org/)", data, re.I):
                raise ValueError(f"Review unexpected remote dependency in {name}")
    if "remote.js" in worker:
        raise ValueError("Remote controller in offline cache")
    for asset in re.findall(r"'\./([^'?]+)(?:\?[^']*)?'", worker):
        if asset not in files:
            raise ValueError(f"Missing offline asset {asset}")

    # Refresh the offline cache whenever any demo asset changes.
    digest = sha256(worker.encode())
    for data in files.values():
        digest.update(data)
    worker = re.sub(r"prism-xo-v\d+", "prism-xo-v" + digest.hexdigest()[:16], worker)
    files["sw.js"] = worker.encode()

    # Refuse to upload unlisted files, including leftovers from earlier builds.
    if OUTPUT.is_symlink() or (OUTPUT.exists() and any(OUTPUT.iterdir())):
        raise SystemExit("Build into a clean checkout with no existing _site contents")
    for name, data in files.items():
        target = OUTPUT / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)


if __name__ == "__main__":
    build()
