# eUnite Inbox

A mail client for the client support team. It sorts each conversation by whose turn it is: **New** (a client's first mail, not answered yet), **Waiting for Respond** (the client wrote again), **Responded** or **Done**, with newsletters and automated mail kept apart in **Other**. **All mail** lists every conversation, newest first, like a plain inbox. A conversation can be dragged from the list onto Waiting, Done or Other, and the Fetch button next to Settings reads the mail server at once (the time of the last fetch is shown beside it). The sidebar and the list can be made wider or narrower by dragging their borders. In Settings, each agent writes a signature, with a company logo pasted straight in; it is put into the text of new mails, replies and forwards, where it can be changed or deleted for that one mail. **Groups** (sidebar, above the tags) show every conversation with a client by itself: each group is a client's domains (`@abc.com`, subdomains included) and single addresses (`john@smith.com`), and agents add, rename and change their own; the team's starting groups come from `DEFAULT_GROUPS` in the team settings. A group can be set to show only conversations waiting for the agent's reply, or only those already answered, however old; the five categories are not affected. Agents can also make their own tags to group conversations their way, and switch between a light and a dark theme in Settings.

For daily work: keyboard shortcuts for the left hand alone (press **q** for the list), a folder tree of your own, Mark unread, ticking several conversations to mark them done, move, tag or mark read in one go, reply templates for answers written often, a rich-text message with pasted screenshots and dropped attachments, people suggested in To/Cc/Bcc from mail already in the app, drafts that survive a restart, Save draft into the mail server's Drafts folder to finish there or here later, and a desktop notice plus a number on the taskbar or Dock icon when new mail is waiting.

Also: search with filters (`from:` `to:` `subject:` `has:attachment` `is:unread` `after:` `before:` `date:` `tag:` `in:new`) or the Search options panel, and by dates typed as written (17 Dec, 17/12/2569, 1/12 - 17/12), with what was found marked; Unread, attachment and sort buttons above the list; the mail server's own folders (Inbox, Sent, Drafts, Spam, Trash and the agent's folders) as small rows under the categories; Delete (to Trash) and Report spam, with Undo; Undo send (the wait is set in Settings); Schedule send (the arrow next to Send), which the mail server carries out itself, so the app may be closed and the computer off (needs Zimbra, `ZIMBRA_URL`); Snooze; Reply, Reply all or Forward on any single mail of a conversation, or Forward for several ticked conversations at once (each mail attached as an .eml file); Expand/Collapse all and Print; editing or leaving out the quoted original; attachments as cards with type icons and picture thumbnails, previews of pictures, text and code, PDFs (drawn by pdf.js), Excel (.xlsx, read by SheetJS), CSV and Word files (.docx, drawn by docx-preview) and Download all as a zip; and a notice when the mail server cannot be reached.

In Settings: the app's language (English or Thai, also switchable on the sign-in screen) and Buddhist or Gregorian years in dates; the theme can follow the computer's light or dark setting, the list can be compact and the text larger, and **Backup** saves tags, hand moves, snoozes, reply templates and the signature to a file, to restore on another computer.

In the desktop app, **Sign me in automatically** on the sign-in screen keeps the password encrypted by the system (Keychain on a Mac, DPAPI on Windows), so the app signs in by itself. It is kept until Sign out, until the password stops working, or until you choose Forget in Settings → Sign-in on this PC.

Each agent installs it on their Windows PC or Mac and signs in with their own mail account. It talks to the mail server over IMAP and SMTP, like Outlook, so nothing is installed on the mail server.

- Install and first checks: [`desktop/INSTALL.md`](desktop/INSTALL.md)
- Team settings: [`desktop/settings.json`](desktop/settings.json)
- Category names: [`public/js/labels.js`](public/js/labels.js)

## Desktop app

The app (Electron, [`desktop/main.js`](desktop/main.js)) starts the server from `src/` on `127.0.0.1`, on a port chosen once and kept (`port.json` in the data folder), shows it in a window, and opens links from mails in the default browser. Data and logs go in `%APPDATA%\eUnite Inbox\` on Windows and `~/Library/Application Support/eUnite Inbox/` on a Mac. On a Mac, closing the window keeps the app in the Dock, signed in; Cmd+Q quits.

1. Fill in `desktop/settings.json`, at least `IMAP_HOST` and `SMTP_HOST`. Every setting is described in `desktop/INSTALL.md`.
2. Raise `version` in `package.json` for every release: Update Version offers a release only when its version is higher (**Help → About**, on a Mac **eUnite Inbox → About**, and Settings → Version show it).
3. Build:

   ```bash
   npm install
   npm run dist:win     # → dist/eUnite-Inbox-Setup-<version>.exe
   npm run dist:mac     # → dist/eUnite-Inbox-<version>-arm64.dmg and -x64.dmg, plus -arm64-mac.zip and -x64-mac.zip for updates; needs a Mac
   ```

   Both work on a Mac, Apple Silicon included. Neither is signed with a bought certificate, so Windows SmartScreen warns once, and macOS asks once for **Open Anyway** in Privacy & Security; `desktop/INSTALL.md` tells agents what to click. The Mac app is signed by `scripts/sign-mac.js` with the self-signed certificate "eUnite Inbox Signing", the same on every build, so the Keychain keeps trusting the app after an update. Run `scripts/make-signing-cert.sh` once on the Mac that builds; without the certificate the app is signed ad hoc and each update makes Macs ask for their password once. To sign properly later, add a code-signing certificate under `build.win`, and an Apple Developer ID plus notarization under `build.mac`, in `package.json`.

   `EUNITE_INBOX_APP="dist/mac-arm64/eUnite Inbox.app/Contents/MacOS/eUnite Inbox" node --test test/e2e/desktop.test.js` runs the desktop tests against the built Mac app.
4. Release: commit the version bump, then `npm run release`. It pushes `main` and publishes the installers as the GitHub Release `v<version>` on github.com/crnds/eunite-inbox (needs `gh`, signed in). The repository is public, so anyone can download them, team settings included.
5. Agents update with one click: **Update to <version>** appears in the top bar within half an hour (or at once when the agent opens **Settings → Version**). The app downloads the file for their PC, checks it against the sha256 GitHub lists, installs it and restarts, still signed in. New agents install from the release page.

`npm run desktop` opens the app with `desktop/settings.json`. `npm run desktop:dev` opens it against a throwaway local mail server with sample mail (needs Java and `greenmail.jar`, see "Try it on this computer").

The same server can still run as one shared web server for all agents; that install is in [`deploy/INSTALL.md`](deploy/INSTALL.md).

## Demo

Open `public/demo.html` by double-click, or at `/demo.html` on a running server. It is the real interface and the real sorting rules with a sample mailbox of about 500 mails (about 180 conversations in English and Thai, with files to preview) kept in the browser; nothing is sent or saved, and no sign-in is needed. The bar on top makes clients write and skips 15 days ahead.

After changing `demo/`, `public/js/` or `src/mail/`, run `npm run build:demo`. `npm test` fails if it was forgotten.

## Try it on this computer

Needs Node 24 and Java. Uses a throwaway mail server with sample mail; nothing is sent anywhere.

```bash
npm install
curl -Lo test/tools/greenmail.jar https://repo1.maven.org/maven2/com/icegreen/greenmail-standalone/2.1.18/greenmail-standalone-2.1.18.jar
npm run dev
```

## Tests

```bash
npm test            # sorting rules, threading, storage, settings
npm run test:e2e    # the whole app against a local mail server, including the desktop app's window (needs greenmail.jar, see above)
```

## Known limits

- A conversation that includes both a client and an outside supplier shows Responded after a reply to either one, once both have written in it.
- The whole mailbox is shown. On first sign-in the newest mail comes first and older mail follows in batches. Unanswered mail from more than `HISTORY_DAYS` (30) days before an agent's first sign-in counts as Done, so New and Waiting do not fill up with years of old mail.
- Search looks at the headers in the app first (instant), then at the mail text on the mail server, up to the newest 100 hits per folder. Without a search index there (e.g. Dovecot FTS), the second part can be slow on very large mailboxes. Only Inbox and Sent are sorted into categories; other folders are shown as they are on the server.
- Undo send waits in the app: a mail is not sent if the app is closed during the wait (its draft is kept).
- Moves such as Done, and tags, are stored by this app only, on the agent's PC. Outlook, phones and the agent's other PCs do not show them; Settings → Backup takes them to another PC.
- Large mailboxes: tested with 50,000 mails (each list, also after a change, about 2 ms; a search of the headers 25–150 ms; the first list after starting the app about 0.6 s). Measure with `node test/tools/bench.js 50000 9`.
- Mail is sorted only while the app is open, and new-mail notices come only then.
- What is being typed is kept by the app on the agent's PC (pictures pasted into the message too, attached files not). **Save draft** puts the whole mail, files included, in the mail server's Drafts folder, where the webmail, Outlook and phones have it too. Reply templates are kept by the app.
