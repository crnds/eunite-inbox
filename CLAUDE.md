# CLAUDE.md

eUnite Inbox: web mail client for client support. Node 24 ES modules (Fastify, imapflow, nodemailer, `node:sqlite`), plain HTML/CSS/JS front end with no build step. Not a static web project. Ships as a desktop app for Windows and macOS (Electron, `desktop/main.js`) that runs the same server on 127.0.0.1; agents install it, nothing goes on the mail server. Overview and commands are in `README.md`; agent install in `desktop/INSTALL.md`; the older shared-server install in `deploy/INSTALL.md`.

The rules below are the short form. **Read the matching file before changing its subject**; it holds the reasons and the details:

| Before you change | Read |
|---|---|
| Mail sync, sorting, groups, search, reading mails, the database, routes, passwords, backup | `docs/sync.md` |
| Sending, Schedule send, drafts, forwarding | `docs/schedule-and-drafts.md` |
| The text box, signature, pictures, text sizes, colours | `docs/composer.md` |
| Anything on the screen: layout, look, motion, lists, sidebar, attachments, words, window tests | `docs/frontend.md` |
| Building, releasing, the updater, signing, `desktop/` | `docs/release.md` |

A rule that changes is changed in both places, here and there.

## Never without the user's word

- **Build a new version only when the user says so.** Without that word: no `npm run dist:win` or `dist:mac`, no new `version` in `package.json`, no installers, no release. `npm run build:demo` is not a release: run it whenever the demo needs it.
- **"build" also publishes the release.** The order of the steps is in `docs/release.md`. Every build gets an entry in `public/js/changelog.js`, in English and Thai: agents read it in Settings → Version.
- **The repository is public.** No passwords, keys or agents' mail in it; fonts only under an open licence.

## Safety

- **Passwords stay in memory**: never in the database, logs or error messages. The two exceptions (Sign me in automatically, the update hand-over) are encrypted by the system. Mail bodies are never stored on disk; for the keywords of groups only which mail has which keyword, and the attachment names.
- **After SMTP accepts a mail, `/api/send` must not return an error**: agents would send it twice. Use `warnings`. No lost answer may ever lead to a second mail, for scheduled mails and drafts too.
- **What was written is never dropped without asking** (Save draft / Discard / Cancel).
- **Every database query takes the account id.** Message ids are never reused.
- **Mail HTML** goes through `cleanHtml()` and is shown only in the sandboxed frame. Never add `allow-scripts`. In the front end build elements with `h()`, never `innerHTML`; no inline `style` attributes.
- **Attachment previews** only for PNG, JPEG, GIF, WebP, BMP, PDF, .xlsx and .docx whose name and declared type agree, and text, code and CSV files (`src/mail/preview.js`); never SVG or files with macros. HTML and other code only as plain text, never as a page. Excel and CSV files are read in a worker and give only texts, CSV values exactly as written; Word files are drawn through our own allowlist into the script-less frame. Nothing in a preview may load from elsewhere.
- **The desktop app's server stays on 127.0.0.1 with the Host check on**; its port is kept. The window may ask for notifications and nothing else.
- Bcc lines are taken out of every mail that is forwarded as a file.
- Delete and Report spam move mail; only Delete in Trash removes it for good, after a confirmation.

## Mail and sorting

- **Sorting lives only in `src/mail/classify.js`** and stays pure. Test first (`test/unit/classify.test.js`); change `sortingRules()` (`public/js/labels.js`) with it, in English and Thai.
- **Status is calculated on every read, never stored.** Only moves made by hand are stored. New is never a manual move.
- **Every database write that changes what a conversation shows calls `touch()`** in `src/db.js`, or the list goes stale.
- **A manual move ends when a message with a higher id than `manual_through` arrives.** Compare ids, not times.
- **One UID SEARCH per folder per round**; the inbox is scanned last; never fetch every flag on every round; do not trust `client.mailbox.uidNext`.
- **Mails are read over a connection of their own** (`src/mail/reader.js`), which only reads. When it is refused or fails, the first connection does it.
- **`change` events say what changed** (`mail`, `tags`, `groups`, `folders`). When unsure, give no kind: the page then asks for everything.
- **Groups are found, never stored per conversation.** By addresses, keywords or both. `inGroup()` is the reference for `groupFinder()`: change both together. What counts as a keyword found lives only in `public/js/keywords.js`, for the server and the page. The five categories never look at a group's filter.
- **Tags, folders and groups exist only in this app**, never on the mail server. Read/unread does go to the mail server.
- **Schedule send is done by the mail server (Zimbra), never by a timer here.** A scheduled mail is known by its MIME boundary, not by its Message-ID.
- **A draft must never go out twice**: the server is asked each time whether it is still there.
- **Closing waits only for requests that change something**, so quitting is quick and a mail being sent still finishes.
- Backup only adds, and carries only what this app knows.

## Screen

- **Every word goes through `t()`** (`public/js/i18n.js`), its Thai in `public/js/i18n/th.js`. Server errors stay English and get their Thai in `TH_SERVER`. Mail that goes to clients stays English.
- **What the parts of the page share is in `app`** (`public/js/state.js`). The files import each other: use another file's `const` only inside functions.
- **Unchanged rows keep their element** (`placeRows()`, `public/js/rows.js`); look the conversation up when acting. A row is built again only when its `from` text changed: whatever a row shows must be in it (`list.js`). A background refresh that fails keeps the list.
- **Lists go on by themselves while scrolled, and stay loaded** when the agent goes to another one and back (`loadMore()`, `public/js/kept-lists.js`); in memory only. Never scroll a list to a pixel position: rows out of sight have a guessed height.
- **A mail opens in one step**: the old one stays until the next is complete (`showOpen()`, `public/js/reading.js`). Never move an element that holds a mail frame: the frame loads again.
- **A preview is one `<dialog>` inside `.shell`**, a window or a fourth column (`public/js/preview.js`): turn it with `setModal()`, never move it. The column stays until × closes it, whatever mail is opened, and names the mail it came from; a window closes with the mail.
- **Settings opens at once**; its parts load by themselves. Never save a signature that has not loaded.
- **Hover styles go inside `@media (hover: hover)`.** What is drawn with a background or a shadow needs a line in the `forced-colors` block (`app.css`), or it is gone in Windows contrast themes. Text is never smaller than .75rem.
- **Sizes are in rem**, only borders, hairline gaps and radii in px. Appearance is set before paint by `theme.js`; its defaults are there and in `APPEARANCE` (`settings.js`): keep the two in step.
- **Blue (`--primary`) only for what can be clicked**, the current item, focus and the unread dot. Reply, not Mark done, is the main button until a mail is answered. The waiting time, the New and Waiting counts and the Update pill are the only loud elements.
- **Every colour pair meets WCAG AA** in both themes, and 7:1 (text) or 3:1 (lines) in high contrast: `test/unit/contrast.test.js`. Mail bodies stay on white paper.
- **Motion**: only opacity, scale and translate, with transitions and `@starting-style`, inside `prefers-reduced-motion: no-preference`. Close dialogs and popovers through `leave()`, never `remove()`. Never `alert` or `confirm`.
- Never set `scrollbar-width` or `scrollbar-color` outside the Firefox block. Keep the page title format "(3) eUnite Inbox": the badge comes from it.
- **Text sizes and colours of the message** live only in `src/mail/text-sizes.js` and `text-colors.js`. In the editor use `style()`, never `run()`. Pictures in a message are never re-encoded.
- **Compose mail is a dialog of its own**; replies and forwards stay in the thread. Full screen (`public/js/full-screen.js`) makes either a modal dialog over the window: never move the form for it. Conversations read newest first.
- Shortcuts are for the left hand alone (`public/js/shortcuts.js`).

## Checking

- After a feature: `npm test` and one small smoke test of what changed (`node --test --test-name-pattern="…" test/e2e/<file>`), nothing more. The full `npm run test:e2e` only before building a new version (a test mail server and real windows; the files use separate ports, so several can run at once, the window ones at most three).
- **`public/js/demo.bundle.js` and `demo.viewers.js` are generated**: after changing `demo/`, `public/js/` or `src/mail/` run `npm run build:demo`. The demo must work from `file://`.
- Never pass an async function to `page.waitForFunction`: use `settles()`.
- Speed: `node test/tools/bench.js [mails] [groups]` (lists, search, cleaning) and `node test/tools/open-bench.js [mails] [delay]` (opening mails).
