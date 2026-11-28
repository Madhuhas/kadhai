# Kadhai desktop app (beta)

Kadhai in a window of its own on Windows, macOS and Linux, with an installer and an icon. Inside it is exactly the app you get with `npm start`: the same local server, the same dashboard, the same safety rules. Electron only provides the window.

This folder is separate on purpose. Electron is about 150 MB, and Kadhai itself stays small: `npm start` in the main folder never downloads it, and the main app keeps `express` as its only dependency.

## Try it from the repository

```bash
npm install            # in the main Kadhai folder, once
cd desktop
npm install            # downloads Electron and electron-builder (only needed for the desktop app)
npm start              # opens Kadhai in its own window
```

Started from the repository, the app uses the files in the main folder (`keys.local.json`, `settings.local.json` and the rest), so it shows the same keys, crew and flows as `npm start`. If a Kadhai server is already running on port 4747, the window simply connects to it and leaves it running when you close the window.

## Build the packages

Each system builds its own package (electron-builder cannot make a Mac app on Windows, and node-pty, the real terminal, is a native module):

```bash
cd desktop
npm run build          # Windows: dist/Kadhai-Beta-Setup-<version>.exe
npm run build:dir      # Windows: just the unpacked app in dist/win-unpacked, quicker for a test
npm run build:mac      # macOS: a .dmg and a .zip each for Apple silicon (arm64) and Intel (x64)
npm run build:linux    # Linux: an AppImage and a .deb (x64); needs build tools for node-pty
node smoke.cjs <the built app's executable>   # start it once and check it (Linux: add xvfb-run -a)
```

GitHub builds all three for every release: [.github/workflows/desktop.yml](../.github/workflows/desktop.yml) runs on Windows, macOS and Linux, starts each package with `smoke.cjs` (the server answers, the dashboard and the update check are there, the real terminal runs a command) and attaches the files to the release. On Linux it also installs the `.deb` and starts the AppImage. Run it by hand from the Actions tab to get the packages without a release.

**Not signed yet.** Windows SmartScreen warns about an unknown publisher the first time (*More info*, then *Run anyway*); signing through the SignPath Foundation has been applied for (see [CODE-SIGNING.md](../docs/CODE-SIGNING.md)). The Mac app is signed ad hoc but not notarized (that needs a paid Apple developer account), so macOS refuses it the first time: right-click it in Applications and choose **Open**, or run `xattr -dr com.apple.quarantine /Applications/Kadhai.app`. The ad hoc signature is what lets it run on Apple silicon at all.

## How it works

- **The server** is the main folder's `server.js`, copied into the app (`resources/kadhai`) and run with Electron's own Node.js (`ELECTRON_RUN_AS_NODE`), so nothing else needs installing.
- **Your files** go in the app's data folder (`%APPDATA%\Kadhai Beta` on Windows, `~/Library/Application Support/Kadhai Beta` on a Mac, `~/.config/Kadhai Beta` on Linux): keys, settings, agents, flows, credentials, your skills and the default workspace. The server learns where through `KADHAI_DATA`. The app's own folder is never written to. *Help > Show the data folder* opens it.
- **Quitting** closes the server's stdin, and the server shuts down cleanly, as a kitchen does when the first server goes. If a run is still going, you are asked first.
- **One window per computer:** starting it again brings the open window forward.
- **PATH on a Mac and on Linux.** An app started from the dock or a menu gets a short PATH (on a Mac only `/usr/bin:/bin:/usr/sbin:/sbin`), so git, node and the subscription CLIs from Homebrew or nvm would look "not installed". `main.cjs` asks the user's login shell for its PATH once (`$SHELL -ilc`, 4 s at most) and adds the usual folders (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin` and a few more) before starting the server.
- **The menu** is hidden until Alt is pressed on Windows and Linux; on a Mac it is the menu bar, with the app's own menu (Cmd+Q) first. *Help* opens the data folder and the server log.
- **Updates.** The app does not update itself. *settings -> updates* in the dashboard says when a new version is out and offers the file for this computer.

## Safety

- The window loads only `http://localhost:4747`. A link anywhere else opens in your normal browser (web addresses only), and so does the preview of what the crew built.
- The page has no access to Node.js and runs sandboxed. Every permission request (camera, microphone, location, notifications) is refused, except copying to the clipboard.
- Everything the browser version promises still holds, because it is the same server: local only, one folder, commands wait for you, secrets encrypted.

## The icon

`build/icon.svg` is the source: the `\___/` pot from Kadhai's text mark, with steam, on a dark tile. It is the same picture as the website's tab icon. It is the one picture Kadhai has, used only for the window, the taskbar and the installer, never inside the app. `build/icon.png` is a 512-pixel render of it, which electron-builder turns into the Windows icon. To redraw it after changing the SVG, open it in a browser at 512 by 512 pixels and save a screenshot with a transparent background, for example:

```bash
chrome --headless=new --default-background-color=00000000 --window-size=512,512 --screenshot=build/icon.png <a page showing build/icon.svg at 512 x 512>
```
