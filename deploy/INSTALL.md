# Installing eUnite Inbox as a shared server

The usual way is the Windows app, installed on each agent's PC: see [`desktop/INSTALL.md`](../desktop/INSTALL.md). This page is the other option, one web server for all agents. Any Linux server will do; it does not have to be the mail server, as long as `IMAP_HOST`/`SMTP_HOST` point at the mail server's public name and `MAIL_TLS_NAME` is left empty.

Run these on the mail server as root. Replace `inbox.example.com` with your address.
The steps add a new service and a new web site. They do not change your mail server's settings.

## 1. Check the server

```bash
bash check-server.sh
```

Copy `deploy/check-server.sh` over first. It only reads. You need glibc 2.28 or newer, port 8090 free, and to know which program owns port 443.

## 2. Prepare the address

- Add a DNS record for `inbox.example.com` pointing to this server.
- Get an HTTPS certificate for it, e.g. `certbot certonly --nginx -d inbox.example.com`.

## 3. Install Node 24 beside anything already there

Pick the latest v24 file for your CPU from <https://nodejs.org/dist/latest-v24.x/> and compare its checksum with `SHASUMS256.txt` on that page.

```bash
mkdir -p /opt/node24
tar -xJf node-v24.*-linux-x64.tar.xz -C /opt/node24 --strip-components=1
/opt/node24/bin/node -v
```

## 4. Copy the app

On your Mac, in the project folder:

```bash
COPYFILE_DISABLE=1 tar czf eunite-inbox.tgz package.json package-lock.json src public deploy
scp eunite-inbox.tgz root@your-server:/root/
```

On the server:

```bash
useradd --system --home-dir /var/lib/eunite-inbox --shell /usr/sbin/nologin eunite-inbox
mkdir -p /opt/eunite-inbox
tar xzf /root/eunite-inbox.tgz -C /opt/eunite-inbox --no-same-owner
cd /opt/eunite-inbox && PATH=/opt/node24/bin:$PATH npm ci --omit=dev --ignore-scripts
```

## 5. Settings

```bash
cp deploy/eunite-inbox.env.example /etc/eunite-inbox.env
chmod 600 /etc/eunite-inbox.env
nano /etc/eunite-inbox.env
```

Set `PUBLIC_URL`, `ALLOWED_USERS`, `TEAM_DOMAINS` and `MAIL_TLS_NAME`. **Start with one agent in `ALLOWED_USERS`.**

## 6. Start

```bash
cp deploy/eunite-inbox.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now eunite-inbox
systemctl status eunite-inbox
curl http://127.0.0.1:8090/api/health     # {"ok":true}
```

## 7. Connect the web server

Use `deploy/nginx.conf.example` or `deploy/apache.conf.example`, then test and reload (`nginx -t && systemctl reload nginx`).
If a mail product such as Zimbra or mailcow owns port 443, add the site through that product's own custom-site method, because it overwrites files edited by hand.

## 8. Try it with one agent

1. Sign in. The newest mail appears at once; older mail follows within a minute or two.
2. From an outside address, send that agent a mail. It should show in Waiting for Respond within seconds.
3. Reply. It should move to Responded, and the reply should be in the Sent folder **once**. If it is there twice, set `SAVE_SENT=false`.
4. Reply to another mail from Outlook or a phone. It should also move to Responded.

Then add the other agents to `ALLOWED_USERS` and run `systemctl restart eunite-inbox`. A restart signs everyone out.

## When something is wrong

`journalctl -u eunite-inbox -n 50` shows the reason.

| What you see | Likely cause |
|---|---|
| "The mail server is not reachable" with a certificate reason in the log | `MAIL_TLS_NAME` does not match the certificate that `check-server.sh` showed |
| Password refused, but it works in Outlook | Try `LOGIN_NAME=local`, or the address is missing from `ALLOWED_USERS` |
| "This request did not come from eUnite Inbox" | `PUBLIC_URL` differs from the address in the browser |
| "refused to send with your account" | Sending needs other settings: try `SMTP_PORT=587` with `SMTP_SECURITY=starttls` |
| New mail takes a minute to show | The mail server does not push mail, so the app checks every 60 seconds |
| Agents lose connection at random | The mail server limits connections per user or address, e.g. Dovecot's `mail_max_userip_connections` |

**fail2ban:** the mail server sees all sign-ins from this app as `127.0.0.1`. Keep `127.0.0.1` in fail2ban's `ignoreip`, or one person's mistakes could block every agent. The app limits guesses itself: 8 per account and 20 per address every 15 minutes.

## Backup and update

- **Back up** `/var/lib/eunite-inbox/`. It holds the manual moves (Done, Reopen). If lost, mail is safe, but those moves are forgotten.
  `sqlite3 /var/lib/eunite-inbox/inbox.db ".backup '/root/inbox-backup.db'"`
- **Update:** repeat step 4 without `useradd`, then `systemctl restart eunite-inbox`.
- **Remove:** `systemctl disable --now eunite-inbox`, then delete the web site file, `/opt/eunite-inbox`, `/etc/eunite-inbox.env` and `/var/lib/eunite-inbox`.
