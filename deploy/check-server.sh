#!/usr/bin/env bash
# Reports what eUnite Inbox needs to know about a mail server.
# Read-only: changes nothing, installs nothing, sends no mail, asks for no password.
# Usage: bash check-server.sh        (sudo shows which program owns each port)

say() { printf '\n== %s ==\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }

say "Linux"
[ -r /etc/os-release ] && (. /etc/os-release; echo "$PRETTY_NAME")
echo "CPU: $(uname -m)"
glibc=$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{print $2}')
if [ -z "$glibc" ]; then echo "glibc: not found (Alpine or similar: the standard Node 24 download will not run)"
elif [ "$(printf '%s\n2.28\n' "$glibc" | sort -V | head -1)" = "2.28" ]; then echo "glibc: $glibc, OK for Node 24"
else echo "glibc: $glibc, TOO OLD for Node 24 (needs 2.28)"; fi
have node && echo "Node already installed: $(node -v)"
have systemctl && echo "systemd: yes" || echo "systemd: no"
have free && free -h | sed -n 1,2p
df -h / | tail -1 | awk '{print "Free disk on /: " $4}'

say "Mail software"
found=0
for dir in /opt/zimbra /opt/mailcow-dockerized /opt/iredapd /etc/postfix /etc/dovecot /etc/exim4 /etc/exim /etc/courier /etc/cyrus.conf /etc/imapd.conf /opt/axigen /usr/local/directadmin /usr/local/cpanel /usr/local/psa /opt/stalwart; do
  [ -e "$dir" ] && { echo "found $dir"; found=1; }
done
[ $found = 0 ] && echo "none of the usual folders found"
have dovecot && echo "Dovecot $(dovecot --version 2>/dev/null)"
have postconf && echo "Postfix $(postconf -h mail_version 2>/dev/null)"
have docker && docker ps --format 'container {{.Names}} ({{.Image}})' 2>/dev/null

say "Ports"
if have ss; then
  for p in 25 80 143 443 465 587 993 8090; do
    line=$(ss -ltnpH "sport = :$p" 2>/dev/null | head -1)
    if [ -n "$line" ]; then
      owner=$(sed -n 's/.*users:(("\([^"]*\)".*/\1/p' <<<"$line")
      echo "$p: in use${owner:+ by $owner} on $(awk '{print $4}' <<<"$line")"
    else echo "$p: free"; fi
  done
  echo "(8090 should be free. Whatever owns 443 has to forward the new host name to the app.)"
else echo "ss is not installed"; fi

say "IMAP and SMTP on 127.0.0.1"
if have openssl; then
  for p in 993 465; do
    cert=$(timeout 8 openssl s_client -connect "127.0.0.1:$p" </dev/null 2>/dev/null | openssl x509 -noout -text 2>/dev/null | grep -E 'Subject:|Not After|DNS:')
    echo "port $p certificate:"; sed 's/^/  /' <<<"${cert:-no TLS answer}"
  done
  echo "IMAP features:"
  { sleep 1; printf 'a1 CAPABILITY\r\n'; sleep 1; printf 'a2 LOGOUT\r\n'; sleep 1; } | timeout 8 openssl s_client -quiet -connect 127.0.0.1:993 2>/dev/null | grep -i capability | sed 's/^/  /'
else echo "openssl is not installed"; fi

say "Sign-in blocking"
if have fail2ban-client; then fail2ban-client status 2>/dev/null || echo "fail2ban is installed (run with sudo to list its jails)"
else echo "fail2ban not installed"; fi
echo
