# Prism XO

**[Try the Live Demo](https://daneweintraub.github.io/prism-xo/)** — Play now on a phone or computer, with no download or sign-in.

Play tic-tac-toe on a flat board or rotate a cube to find a winning line through three dimensions. Play a friend online or on one device, or challenge the computer.

**[Download Prism XO v1.0.0 (ZIP)](https://github.com/DaneWeintraub/prism-xo/releases/download/v1.0.0/Prism-XO-v1.0.0.zip)** · [SHA-256](https://github.com/DaneWeintraub/prism-xo/releases/download/v1.0.0/Prism-XO-v1.0.0.zip.sha256)

Extract the entire ZIP, then open **index.html** in a modern desktop browser. No installer, account, internet connection or build step is required for local play. For online games and voice, open the [live demo](#github-pages-demo).

## Play your first round

Choose **2 Players** or **Vs Computer**. Select a level, then click or tap an empty point. X goes first by default. Drag to rotate the cube, scroll or pinch to zoom, and use **Center view** to reset the camera. A line can run straight through the cube or diagonally across layers.

| Level | Board | Goal | Winning lines |
| --- | --- | --- | ---: |
| 1 | Flat 3 × 3 | Three in a row | 8 |
| 2 (default) | 3 × 3 × 3 | Three in a row | 49 |
| 3 | 3 × 3 × 3 with the red center blocked | Three in a row | 36 |
| 4 | 4 × 4 × 4 | Four in a row | 76 |

Focus the board to use the keyboard. Arrows move across a layer, Page Up and Page Down change layers, Enter or Space plays, + and − zoom, and R centers the board.

**Undo** takes back a local turn during play. **New round** keeps the score. The winner starts next, and a draw keeps the same starter. Select a score card after a round to choose the next starter. **Clear score** resets the totals after confirmation.

## Settings and removal

The browser saves scores, starter, sound, mode and level in local storage when available. Browser rules for local files vary. Moving the folder or using a different browser can give you a fresh score. For an update, extract the new version into a clean folder and keep your old copy until you have checked the new one.

On Windows, run `Create-Desktop-Shortcut.ps1` in PowerShell from the extracted folder for an optional default-browser shortcut. Each run creates a uniquely named .url and a matching full-size icon in `%LOCALAPPDATA%\PrismXO`. For a hosted game, pass `-SiteUrl https://example.org/prism-xo/`. If dragging from Firefox gives you a browser logo, check the new shortcut before removing the old one.

To uninstall, delete the extracted folder and any shortcuts and corresponding cached icons you created. Clear the game's browser storage to remove saved data and hosted offline files. Leaving a room removes its saved seat on that browser.

## GitHub Pages demo

The [live game](https://daneweintraub.github.io/prism-xo/) supports all four levels. **2 Players** and **Vs Computer** work without the room server. For an online game, choose **Remote Player**, pick a mark and select **Create remote game**. Send the invitation privately to one friend. The first guest gets the other seat. Later visitors can watch the board. Players can negotiate a restart or a change of level.

Voice starts muted. Once both players are connected, tap the microphone and grant permission to speak. Tap the page if your browser blocks playback. The speaker button controls both incoming voice and effects. Muting releases the microphone. A disconnect stops capture, so unmute again after reconnecting. Spectators cannot send or receive voice.

The browser stores the seat for reconnection. A Cloudflare Worker validates actions and a SQLite-backed Durable Object stores the board, scores and seat credentials. Rooms expire 24 hours after the last game change. Audio goes through Cloudflare over secure WebSockets, with no direct connection between players. The relay can process audio in transit. The app neither records voice nor provides end-to-end encryption. Leave the room to clear the saved seat on this browser.

### Deployment

Every push to `main` runs the [Pages workflow](.github/workflows/pages.yml). It tests the room rules and builds the website from the same game source, leaving out the IIS backend and WebRTC client. Only selected browser files and the license go to Pages. To redeploy manually, run **Publish Prism XO demo** on `main` in Actions.

The Worker is deployed separately. See [Cloudflare setup and cost limits](cloudflare/README.md). No Cloudflare credentials go in GitHub. For a fork or a local preview without remote rooms, empty `cloudflare/endpoint.txt` before building.

To preview the static build in a clean checkout, run `python tools/build_pages.py` with Python 3, then `python -m http.server 8000 --bind 127.0.0.1 --directory _site`. Open `http://127.0.0.1:8000/`. The generated folder is ignored by Git. Start with an empty _site folder for each build.

To create a Windows desktop shortcut to the demo from a source checkout, run this command in PowerShell.

```powershell
.\Create-Desktop-Shortcut.ps1 -SiteUrl 'https://daneweintraub.github.io/prism-xo/'
```

## Optional self-hosting on IIS

The portable ZIP contains the browser game. For a separate IIS deployment with WebRTC, use the [v1.0.0 source](https://github.com/DaneWeintraub/prism-xo/tree/v1.0.0) on a Windows IIS server. Static hosting supports local play only.

1. Create a dedicated IIS application with Classic ASP, ASP.NET 4.x, an integrated .NET v4 application pool and a working HTTPS binding. Use one worker process for the file-backed room store.
2. Copy `index.html`, `styles.css`, `app.js`, `remote.js`, `sw.js`, `manifest.webmanifest`, `icons/`, `remote-api.asp`, `web.config`, `App_Code/` and `App_Data/` to the application. Keep the license with redistributed copies. Exclude Git, test tools and development files.
3. Set `PrismXOOrigin` in the deployed web.config to your HTTPS origin, such as `https://example.org`. The module detects the application path. HTTP returns 503 until configured. Check that HTTP redirects to your HTTPS address.
4. Give the application identity Modify access to `App_Data/rooms/`. Keep App_Data inaccessible over HTTP and HTTPS. Preserve that directory and any local voice configuration during updates.
5. Open the HTTPS page, select **Remote Player**, choose a mark and create a room. Share the invite privately. The first guest claims the other seat. Later visitors can watch. A level change or restart during play needs both players. Only the host can clear the shared score.

The browser stores room reconnection details locally. The server stores board state, seat tokens and voice signaling in room files. Rooms expire after 24 hours of inactivity and are removed on subsequent access. Remove abandoned files during maintenance. These rooms have no account login. Treat invitations as private.

Voice is optional and starts muted. Both players need a WebRTC browser and microphone permission to speak. The speaker button also controls received voice. The default STUN provider is Cloudflare. Some networks require a TURN relay. For that case, copy `App_Data/voice-ice.config.example` to `App_Data/voice-ice.config` on the server only. Use short-lived credentials because both players receive relay settings. Never commit live configuration or room files.

### Deployment checks

Check HTTP 200 and the correct MIME types for HTML, CSS, JavaScript, the web manifest, SVG, PNG and ICO assets. The icons directory includes `favicon.ico` (16, 32, 48 and 256 px), `shortcut-icon.ico` (256 px only), `apple-touch-icon.png` (180 px), `icon.svg`, `icon-192.png` and `icon-512.png`. After changing assets, update the cache name and matching URL versions in index.html and sw.js.

In Firefox on Windows, drag the hosted page to the desktop, inspect the .url and displayed icon, then open it to check the default browser. Use the shortcut script with your HTTPS URL if needed.

## Run from source

Open index.html or serve just the browser files on localhost. No package installation or compilation is needed. The game uses Canvas and Web Audio with system fonts. HTTPS or localhost enables the offline cache.

For optional development checks, run `node --check` on each JavaScript file and `powershell -NoProfile -File tools\Check-ClassicAspSyntax.ps1` on Windows with VBScript enabled. The icon generator uses Windows PowerShell and System.Drawing.

For the optional voice test, use Windows with Edge and Python 3.10 or later. Install `requests` and `websocket-client` in a virtual environment, set `PRISM_XO_TEST_URL` to your own HTTPS test deployment, then run `python tools\Test-VoiceChat.py`. It creates a test room and uses temporary browser profiles with synthetic microphones.

## License

[MIT License](LICENSE) © 2026 Prism XO contributors.
