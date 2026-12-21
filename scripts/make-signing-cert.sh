#!/bin/sh
# Run once on the Mac that builds eUnite Inbox: makes the self-signed certificate scripts/sign-mac.js
# signs the app with. The same certificate on every build lets the Keychain trust each new version
# (Remember me, and staying signed in after an update) without asking agents for their Mac password.
# The private key stays in this Mac's login Keychain: never copy it into the repository.
# KEYCHAIN=<path> puts it in another keychain (the scripts' own test uses a throwaway one).
set -eu
NAME="eUnite Inbox Signing"
KEYCHAIN="${KEYCHAIN:-$HOME/Library/Keychains/login.keychain-db}"
if security find-identity -p codesigning "$KEYCHAIN" | grep -q "\"$NAME\""; then
  echo "\"$NAME\" is already in $KEYCHAIN."
  exit 0
fi
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cat > "$TMP/cert.cnf" <<CNF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $NAME
O = eUnite
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
CNF
# /usr/bin/openssl (LibreSSL) writes a .p12 that `security import` reads.
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 7300 -keyout "$TMP/key.pem" -out "$TMP/cert.pem" -config "$TMP/cert.cnf" 2>/dev/null
PASS="$(/usr/bin/openssl rand -hex 16)"
/usr/bin/openssl pkcs12 -export -inkey "$TMP/key.pem" -in "$TMP/cert.pem" -out "$TMP/cert.p12" -passout "pass:$PASS" -name "$NAME"
security import "$TMP/cert.p12" -k "$KEYCHAIN" -P "$PASS" -T /usr/bin/codesign >/dev/null
echo "Made \"$NAME\" in $KEYCHAIN. Builds are now signed with it."
