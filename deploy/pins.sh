#!/usr/bin/env bash
# Print the SHA-256 public-key hash of every certificate the API host presents, for API_PINS.
#   deploy/pins.sh api.astropower24.com
# Pin the intermediate/root (API_PIN_TYPE=ca) plus a backup CA, e.g. both Let's Encrypt roots.
set -euo pipefail
host="${1:?usage: deploy/pins.sh <api host>}"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
openssl s_client -connect "$host:443" -servername "$host" -showcerts </dev/null 2>/dev/null \
  | awk -v dir="$tmp" '/BEGIN CERT/{n++} n{print > (dir "/cert" n ".pem")} /END CERT/{}'
for f in "$tmp"/cert*.pem; do
  subject="$(openssl x509 -in "$f" -noout -subject | sed 's/^subject=//')"
  pin="$(openssl x509 -in "$f" -noout -pubkey | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64)"
  printf '%s\n    %s\n' "$subject" "$pin"
done
