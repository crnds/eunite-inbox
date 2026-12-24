# Releasing, updates and the desktop app

Read before building, releasing, or changing the updater, signing, or `desktop/`.

## Releasing and updating

- **Build a new version only when the user says so.** The user keeps refining the app and decides when it is ready. Without that word, do not run `npm run dist:win` or `npm run dist:mac`, do not bump `version` in `package.json`, do not make installers and do not release. `npm run build:demo` is not a release: keep running it when the demo needs it.
- **"build" also publishes the release**, in this order: bump `version` in `package.json`, `npm test`, `npm run dist:mac` and `npm run dist:win`, commit ("eUnite Inbox <version>"), then `npm run release` (`scripts/release.js`: pushes `main` and makes the public GitHub Release `v<version>` with the two DMGs, the two Mac zips and the Setup exe). Agents get it through **Update Version**. Once the release is published, clean `dist/`: delete the packages and `.blockmap` files of earlier versions, and the unpacked `mac/`, `mac-arm64/` and `win-unpacked/` folders; keep the new version's packages.
- **Update Version** (`desktop/updater.js`, `/api/update`, `public/js/update.js`) installs only the latest GitHub Release of crnds/eunite-inbox, only after the file's size and sha256 match what GitHub lists, and only in the installed app. Windows runs the NSIS installer silently (`--updated /S --force-run`); a Mac swaps the `.app` with `swap.sh` after the app quits. Keep the release file names in `assetName()` and `scripts/release.js` in step with `build` in `package.json`.
- **Mac builds are signed with the self-signed certificate "eUnite Inbox Signing"** (`scripts/sign-mac.js`, an `afterPack` hook; `mac.identity` is null). The same certificate on every build keeps the Keychain trusting the app after an update; without it the build is signed ad hoc and Macs ask for their password once. Make it once with `scripts/make-signing-cert.sh`; its private key stays in the build Mac's Keychain and never goes in the repository.
- **The repository is public** (github.com/crnds/eunite-inbox). Every file in it must be fine to publish: fonts only under an open licence (DM Sans, Inter, Sarabun: SIL OFL, licences in `public/fonts/`), no passwords, keys or agents' mail. General Sans was replaced by Inter for this reason; do not bring it back.

## The desktop app

- **The desktop app's server must stay on 127.0.0.1 with the Host check on** (`hostCheck` in `src/config.js`). Its port is chosen once and kept in `port.json` (`desktop/port.js`): `localStorage` belongs to the address, port included, so a new port loses every setting the page keeps. The HTTP cache is cleared at start, so an update never shows old files. The window runs with `sandbox` and no preload; links leave only through `shell.openExternal` in `desktop/main.js`.
- **`desktop/settings.json` holds the team settings built into the installer.** A PC can override them with `settings.json` in its data folder.
- **The desktop window allows one permission: notifications.** The taskbar (Dock) badge comes from the page title, "(3) eUnite Inbox", read in `desktop/main.js`; keep that title format.
- **On macOS, closing the window only hides it** (`quitting` in `desktop/main.js`), so the agent stays signed in and mail keeps syncing; the Dock icon brings it back, Cmd+Q quits. Wording and keys that differ by system ("Same as macOS", Cmd+S) come from `MAC`, `SYSTEM` and `MOD` in `public/js/util.js`.
