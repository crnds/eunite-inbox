# eUnite Inbox for Windows and Mac

eUnite Inbox is an app on each agent's PC or Mac. It connects to the mail server the same way Outlook does, so nothing is installed or changed on the mail server.

## For agents

On Windows:

1. Open `eUnite-Inbox-Setup-<version>.exe`. You do not need administrator rights.
2. If Windows shows **"Windows protected your PC"**, choose **More info**, then **Run anyway**. This appears because the installer is not signed yet.
3. Open **eUnite Inbox** from the Start menu or the desktop.

On a Mac:

1. Choose the file for your Mac. To check, open the Apple menu → **About This Mac**. If it says **Chip Apple M…**, use `eUnite-Inbox-<version>-arm64.dmg`. If it says **Processor Intel**, use `eUnite-Inbox-<version>-x64.dmg`.
2. Open the file and drag **eUnite Inbox** onto **Applications**.
3. Open **eUnite Inbox** from Applications. The first time, macOS says it cannot check the app, because it is not signed with an Apple certificate yet. Choose **Done**, open **System Settings → Privacy & Security**, scroll down, and choose **Open Anyway** next to "eUnite Inbox". Then enter your Mac's password. This is needed only once.

Then, on either:

1. Sign in with your work email and its password. The newest mail appears at once, and the rest of your inbox follows within a minute or two. **All mail** shows every mail, newest first. Mail from more than 30 days before your first sign-in counts as Done, so New and Waiting start with recent clients only; open it from All mail or Done and choose **Reopen** if it still needs a reply.

Good to know:

- Mail is sorted only while the app is open. Keep it open during work hours. New mail usually appears by itself within seconds; **Fetch** (the round arrow next to Settings) checks at once, and "Last fetch" beside it says when the app last checked.
- **ไทย / English**: switch the app's language on the sign-in screen or in **Settings → Language and dates**, where you also choose Buddhist (2569) or Gregorian (2026) years.
- Set up your signature in **Settings** (the sliders icon at the top). Paste your company logo straight into it. It is put into every new mail, reply and forward, below the line you write on; to leave it out of one mail, delete it from the text.
- Drag the border between the sidebar, the list and the mail to make them wider or narrower. Double-click a border to put it back.
- **Schedule send**: choose the arrow next to **Send**, then **Schedule Mail**, then a date and time (it starts at the next 9:00). The mail server sends the mail then, even when the app is closed and the computer is off. **Scheduled** in the sidebar lists these mails: click one to read it, change the time, send one now, or cancel it (your text comes back; attach files again). Open the mail after it went out to see its **Scheduled time** and **Actual sent time**; only the computer that scheduled it shows them, the client does not. If the client writes again before that time, the scheduled reply still goes out unless you cancel it.
- **Forward several conversations at once**: tick them in the list, then choose **Forward**. They go out in one new mail, every mail in them attached as an `.eml` file, which opens in Outlook, Apple Mail and most webmail. Choose **Remove** next to a mail to leave it out.
- **Groups** in the sidebar collect every conversation with a client by itself, by their domain (`@abc.com`) or single addresses (`john@smith.com`). Choose **+** next to Groups to add one, or **⋯** on a group to rename it or change its domains and addresses. Under **Filter** in that window, tick **Waiting for Respond** to see only the conversations where the client wrote last, or **Responded** for those you or a colleague answered, however long ago. Leave both unticked to see them all; New, Waiting for Respond, Responded, Done and Other are not affected. In **Settings** you choose whether the number next to a group counts all its conversations or only those waiting for a reply.
- To move a conversation, drag it from the list onto **Waiting for Respond**, **Done** or **Other** in the sidebar, or use the buttons above the mail. Responded comes only from replying.
- Your password is kept only while the app runs, unless you tick **Sign me in automatically** when you sign in: then the app keeps it encrypted on this PC and signs in by itself. It keeps it until you sign out (**Settings → Sign-in on this PC** can forget it at once). Without that box, sign in again after closing the app. On a Mac, closing the window keeps the app running in the Dock, still signed in; choose **eUnite Inbox → Quit** (Cmd+Q) to close it completely.
- **Done** and **Reopen** are remembered on this computer only. Outlook and phones do not show them, and on another PC you start fresh. Your mail itself is always safe on the mail server.
- **Updates**: when a new version is out, **Update to <version>** appears in the top bar. Click it: the app downloads the new version, installs it and opens again, and you stay signed in. Your mail, tags, drafts and settings are kept. **Settings → Version** shows your version and checks for a new one. On a Mac the app must be in **Applications** to update itself; otherwise the download page opens. Versions before 0.12 cannot update themselves: install the newest version from the release page once, by hand (run the new installer over the old one; on a Mac, drag the new app onto Applications and choose **Replace**).

If something is wrong, choose **File → Open log folder** and send `inbox.log` to your administrator. It holds no passwords and no mail text. An administrator can also open **Help → Developer tools** (Ctrl+Shift+I, on a Mac Option+Cmd+I), Chrome's inspector, to look at errors in the Console.

## For the administrator

### Before the first installer

Fill in `desktop/settings.json`, then build (see `README.md`, "Desktop app"):

| Setting | What to put |
|---|---|
| `IMAP_HOST`, `SMTP_HOST` | The mail server's public name, as set in Outlook, e.g. `mail.eunite.com` |
| `IMAP_PORT` / `IMAP_SECURITY` | `993` / `tls`, or `143` / `starttls` |
| `SMTP_PORT` / `SMTP_SECURITY` | `465` / `tls`, or `587` / `starttls` |
| `ALLOWED_USERS` | Who may sign in: addresses, or `*@eunite.com` |
| `TEAM_DOMAINS` | Your mail domains; a colleague's reply-all counts as a reply |
| `DEFAULT_GROUPS` | The Groups every agent starts with. A list of client domains (`"@abc.com"`), each its own group, and named groups: `{ "name": "Payroll Waiting...", "members": ["ann@abc.com", "@xyz.com"], "filter": "waiting" }` (`"responded"`, or no filter for every conversation). Each is given once per agent, by name: one an agent deleted or renamed does not come back, and one you add later reaches agents at their next sign-in. Agents can change their own afterwards. Everything here is public: the installers are on GitHub. Optional |
| `LOGIN_NAME` | `full` signs in as `ann@eunite.com`, `local` as `ann` |
| `ZIMBRA_URL` | Zimbra's web address, for Schedule send; empty hides it |
| `SAVE_SENT` | `false` if replies show up twice in Sent |

The app refuses to start while `IMAP_HOST`, `SMTP_HOST`, `ALLOWED_USERS` or `TEAM_DOMAINS` is empty.

To try other settings on one PC without a new installer, put a `settings.json` with just the changed keys in the app's data folder (below) and restart the app.

### Check the mail server once

You only need to check here; nothing is installed on the server.

- Agents' networks (office and home) can reach the IMAP and SMTP ports above. If Outlook works there, this app works there too.
- Each agent's PC now signs in from its own address. Advice from the old server install about keeping `127.0.0.1` in fail2ban no longer applies.
- Each open app holds a few IMAP connections. If an agent also runs Outlook and a phone, a per-user limit such as Dovecot's `mail_max_userip_connections` can be reached. Raise it if agents lose connection at random.

### Try it with one agent first

1. Sign in. The newest mail appears at once; **All mail** fills up with the rest of the inbox within a minute or two.
2. From an outside address, send that agent a mail. It shows in New within seconds.
3. Reply. It moves to Responded, and the reply is in the Sent folder **once**. If it is there twice, set `SAVE_SENT` to `false`.
4. Reply to another mail from Outlook or a phone. It also moves to Responded.

| What you see | Likely cause |
|---|---|
| "could not start: the team settings are missing …" | `desktop/settings.json` was not filled in before the build |
| "The mail server is not reachable" | Wrong host or port, or the PC's network blocks it; `inbox.log` has the reason |
| Password refused, but it works in Outlook | Try `LOGIN_NAME` `local`, or the address is not in `ALLOWED_USERS` |
| "refused to send with your account" | Try `SMTP_PORT` `587` with `SMTP_SECURITY` `starttls` |
| New mail takes a minute to show | The mail server does not push mail, so the app checks every 60 seconds |

### Where the app keeps things

The data folder is `%APPDATA%\eUnite Inbox\` on Windows and `~/Library/Application Support/eUnite Inbox/` on a Mac. It holds `inbox.db` (headers and Done moves, no mail text, no passwords), `logs/inbox.log`, and the window size.
Uninstall from **Settings → Apps** on Windows; on a Mac, drag the app from Applications to the Trash. Delete the data folder as well to remove everything.
