"""End-to-end Prism XO voice test using isolated Edge profiles and fake audio."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

import requests
import websocket


EDGE = Path(os.environ.get("ProgramFiles(x86)", "Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe"
SITE = os.environ.get("PRISM_XO_TEST_URL", "")


class Cdp:
    def __init__(self, port: int):
        self.port = port
        self.sequence = 0
        self.socket = None

    def connect(self, timeout: float = 15) -> None:
        deadline = time.time() + timeout
        last_error = None
        while time.time() < deadline:
            try:
                pages = requests.get(f"http://127.0.0.1:{self.port}/json", timeout=1).json()
                page = next(item for item in pages if item.get("type") == "page")
                self.socket = websocket.create_connection(
                    page["webSocketDebuggerUrl"], timeout=20, suppress_origin=True
                )
                return
            except Exception as error:  # Browser startup races are expected.
                last_error = error
                time.sleep(0.25)
        raise RuntimeError(f"Edge debugging connection failed: {last_error}")

    def call(self, method: str, params: dict | None = None) -> dict:
        self.sequence += 1
        message_id = self.sequence
        self.socket.send(json.dumps({"id": message_id, "method": method, "params": params or {}}))
        while True:
            message = json.loads(self.socket.recv())
            if message.get("id") != message_id:
                continue
            if "error" in message:
                raise RuntimeError(f"{method}: {message['error']}")
            return message.get("result", {})

    def evaluate(self, expression: str):
        result = self.call(
            "Runtime.evaluate",
            {
                "expression": expression,
                "awaitPromise": True,
                "returnByValue": True,
                "userGesture": True,
            },
        )
        value = result.get("result", {})
        if value.get("subtype") == "error":
            raise RuntimeError(value.get("description", "Browser expression failed"))
        return value.get("value")

    def navigate(self, url: str) -> None:
        self.call("Page.navigate", {"url": url})
        self.wait("document.readyState === 'complete' && typeof PrismXO !== 'undefined'", 20)

    def wait(self, expression: str, timeout: float = 15):
        deadline = time.time() + timeout
        last_value = None
        while time.time() < deadline:
            try:
                last_value = self.evaluate(expression)
                if last_value:
                    return last_value
            except Exception:
                pass
            time.sleep(0.25)
        raise AssertionError(f"Timed out waiting for: {expression}; last value={last_value!r}")

    def close(self) -> None:
        if self.socket:
            self.socket.close()


def launch(port: int, profile: Path, url: str, allow_microphone: bool = True):
    arguments = [
        str(EDGE),
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--autoplay-policy=no-user-gesture-required",
        "--use-fake-device-for-media-stream",
        f"--remote-debugging-port={port}",
        f"--user-data-dir={profile}",
    ]
    if allow_microphone:
        arguments.append("--use-fake-ui-for-media-stream")
    arguments.append(url)
    process = subprocess.Popen(arguments, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    client = Cdp(port)
    client.connect()
    client.wait("document.readyState === 'complete' && typeof PrismXO !== 'undefined'", 20)
    return process, client


def state(client: Cdp) -> dict:
    return client.evaluate("PrismXO.getState()")


def click(client: Cdp, selector: str) -> None:
    clicked = client.evaluate(
        f"(() => {{ const element = document.querySelector({json.dumps(selector)}); "
        "if (!element) return false; element.click(); return true; })()"
    )
    assert clicked, f"Missing click target: {selector}"


def mic_ui(client: Cdp) -> dict:
    return client.evaluate(
        "(() => { const b=document.querySelector('#microphoneButton'); return {"
        "hidden:b.hidden, disabled:b.disabled, pressed:b.getAttribute('aria-pressed'),"
        "label:b.getAttribute('aria-label'), classes:b.className}; })()"
    )


def main() -> int:
    if urlsplit(SITE).scheme != "https" or not urlsplit(SITE).hostname:
        sys.exit("Set PRISM_XO_TEST_URL to your own HTTPS test deployment.")
    root = Path(tempfile.mkdtemp(prefix="prism-xo-voice-test-"))
    processes = []
    clients = []
    report = {}
    try:
        host_process, host = launch(9331, root / "host", SITE)
        processes.append(host_process)
        clients.append(host)

        report["local_mode_microphone_hidden"] = mic_ui(host)["hidden"]
        click(host, '[data-mode="remote"]')
        host.wait("!document.querySelector('#microphoneButton').hidden")
        report["host_initial_ui"] = mic_ui(host)
        click(host, "#createRemoteButton")
        host.wait("PrismXO.getState().remote?.session?.role === 'host'")
        invitation = host.wait("document.querySelector('#inviteUrl').value.includes('#join=')")
        invitation = host.evaluate("document.querySelector('#inviteUrl').value")

        guest_process, guest = launch(9332, root / "guest", invitation)
        processes.append(guest_process)
        clients.append(guest)
        guest.wait("PrismXO.getState().remote?.session?.role === 'guest'", 20)
        host.wait("PrismXO.getState().remote?.state?.guestJoined === true", 20)
        host.wait("PrismXO.getState().remote?.voice?.connectionState === 'connected'", 30)
        guest.wait("PrismXO.getState().remote?.voice?.connectionState === 'connected'", 30)

        report["both_begin_muted"] = (
            not state(host)["remote"]["voice"]["microphoneOn"]
            and not state(guest)["remote"]["voice"]["microphoneOn"]
            and mic_ui(host)["pressed"] == "false"
            and mic_ui(guest)["pressed"] == "false"
        )

        click(host, "#microphoneButton")
        host.wait("PrismXO.getState().remote.voice.captureActive === true", 15)
        guest.wait("PrismXO.getState().remote.voice.remoteTrackCount === 1", 15)
        report["host_unmutes_independently"] = (
            state(host)["remote"]["voice"]["microphoneOn"]
            and not state(guest)["remote"]["voice"]["microphoneOn"]
            and state(guest)["remote"]["voice"]["remoteTrackCount"] == 1
        )

        click(guest, "#microphoneButton")
        guest.wait("PrismXO.getState().remote.voice.captureActive === true", 15)
        host.wait("PrismXO.getState().remote.voice.remoteTrackCount === 1", 15)
        report["two_way_audio_tracks"] = (
            state(host)["remote"]["voice"]["remoteTrackCount"] == 1
            and state(guest)["remote"]["voice"]["remoteTrackCount"] == 1
            and state(host)["remote"]["voice"]["outputEnabled"]
            and state(guest)["remote"]["voice"]["outputEnabled"]
        )

        click(host, "#microphoneButton")
        host.wait("PrismXO.getState().remote.voice.captureActive === false")
        report["mute_stops_capture"] = not state(host)["remote"]["voice"]["microphoneOn"]

        click(guest, "#soundButton")
        guest.wait("PrismXO.getState().remote.voice.outputEnabled === false")
        sound_off = guest.evaluate("document.querySelector('#soundButton').getAttribute('aria-pressed')") == "false"
        click(guest, "#soundButton")
        guest.wait("PrismXO.getState().remote.voice.outputEnabled === true")
        report["speaker_control_preserved"] = sound_off and guest.evaluate(
            "document.querySelector('#soundButton').getAttribute('aria-pressed')"
        ) == "true"

        guest.call("Page.reload", {"ignoreCache": True})
        guest.wait("document.readyState === 'complete' && PrismXO.getState().remote?.session?.role === 'guest'", 20)
        host.wait("PrismXO.getState().remote.voice.connectionState === 'connected'", 35)
        guest.wait("PrismXO.getState().remote.voice.connectionState === 'connected'", 35)
        report["reconnect_single_audio_track"] = state(host)["remote"]["voice"]["remoteTrackCount"] == 1 and state(
            guest
        )["remote"]["voice"]["remoteTrackCount"] == 1

        click(guest, "#microphoneButton")
        guest.wait("PrismXO.getState().remote.voice.captureActive === true", 15)
        click(guest, '[data-mode="local"]')
        guest.wait("PrismXO.getState().mode === 'local'")
        report["local_mode_cleanup"] = (
            not state(guest)["remote"]["voice"]["captureActive"] and mic_ui(guest)["hidden"]
        )

        denied_process, denied = launch(9333, root / "denied", SITE, allow_microphone=False)
        processes.append(denied_process)
        clients.append(denied)
        denied.call(
            "Browser.setPermission",
            {
                "permission": {"name": "microphone"},
                "setting": "denied",
                "origin": "https://" + urlsplit(SITE).netloc,
            },
        )
        click(denied, '[data-mode="remote"]')
        click(denied, "#microphoneButton")
        denied.wait("document.querySelector('#microphoneButton').classList.contains('denied')", 10)
        report["permission_denial_clear"] = "permission denied" in mic_ui(denied)["label"].lower()

        click(host, "#leaveRemoteButton")
        host.wait("PrismXO.getState().mode === 'local'")
        report["leave_room_cleanup"] = (
            not state(host)["remote"]["voice"]["captureActive"] and mic_ui(host)["hidden"]
        )

        failures = [name for name, passed in report.items() if isinstance(passed, bool) and not passed]
        print(json.dumps(report, indent=2, sort_keys=True))
        if failures:
            print("FAILED: " + ", ".join(failures), file=sys.stderr)
            return 1
        return 0
    finally:
        for client in clients:
            try:
                client.close()
            except Exception:
                pass
        for process in processes:
            process.terminate()
        for process in processes:
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
        temp_root = Path(tempfile.gettempdir()).resolve()
        resolved_root = root.resolve()
        if temp_root in resolved_root.parents and resolved_root.name.startswith("prism-xo-voice-test-"):
            shutil.rmtree(resolved_root, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
