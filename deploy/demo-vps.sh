#!/usr/bin/env bash
# Push the backend to the demo VPS and restart it.
#   deploy/demo-vps.sh            upload backend + web build, restart the API (keeps the data)
#   deploy/demo-vps.sh --fresh    also wipe the demo database so it re-seeds
#   deploy/demo-vps.sh --no-web   skip the web app (no `expo export` needed)
#
# The server was set up once by hand (see DEPLOY.md → "Demo VPS"): the API runs as the `astro` user
# under systemd on 127.0.0.1:8010, nginx serves https://app.astropower24.com (web app at /, API at /api; the old
# 169-58-171-158.sslip.io name still answers for APKs built before the domain),
# data lives in /srv/astropower24/data. The web app is exported here first, against the server's API and demo key.
set -e
HOST="${AP24_VPS:-root@169.58.171.158}"
SITE="${AP24_SITE:-https://app.astropower24.com}"
cd "$(dirname "$0")/.."

FRESH=""; WEB=1
for a in "$@"; do case "$a" in --fresh) FRESH=1;; --no-web) WEB="";; esac; done

if [ -n "$WEB" ]; then
  # Public builds contain no demo credential. An isolated demo can explicitly supply AP24_DEMO_KEY.
  (cd app && rm -rf dist && EXPO_PUBLIC_API_URL="$SITE/api" EXPO_PUBLIC_DEMO_KEY="${AP24_DEMO_KEY:-}" npx expo export -p web)
  # Hashed bundles from earlier deploys are kept so a tab opened
  # before this deploy can still lazy-load its pages instead of hitting a 404.
  rsync -az app/dist/_expo/static/ "$HOST:/srv/astropower24/web/_expo/static/"
  rsync -az --delete --exclude '_expo/static/' --exclude '/index.html' app/dist/ "$HOST:/srv/astropower24/web/"
  # Publish the entry point only after every file it references is available.
  scp -q app/dist/index.html "$HOST:/srv/astropower24/web/index.html.next"
  ssh "$HOST" "mv /srv/astropower24/web/index.html.next /srv/astropower24/web/index.html"
  # Do not prune by source mtime: an older file may still be part of the current build.
fi

# The API is restarted only when backend code actually changed (checksum of the tree on the
# server before and after upload): a web-only deploy causes no downtime, and the few seconds
# of 502s around a restart happen only when they must.
SUM='cd /srv/astropower24/app/backend && find . -type f \( -name "*.py" -o -name requirements.txt \) -not -path "./venv/*" -exec md5sum {} + | sort | md5sum'
BEFORE=$(ssh "$HOST" "$SUM")
rsync -az --delete --exclude venv --exclude '__pycache__' --exclude '*.db' --exclude uploads --exclude .env \
  --exclude .pytest_cache backend/ "$HOST:/srv/astropower24/app/backend/"
AFTER=$(ssh "$HOST" "$SUM")
RESTART=0; { [ "$BEFORE" != "$AFTER" ] || [ -n "$FRESH" ]; } && RESTART=1
echo "backend checksum before=${BEFORE%% *} after=${AFTER%% *} restart=$RESTART"
# ssh joins its arguments into one command string, so an empty argument would vanish and shift
# the others: every flag is passed as an explicit 0/1, never as an empty string.
ssh "$HOST" bash -s -- "${FRESH:-0}" "$RESTART" "$SITE" <<'EOF'
set -e
cd /srv/astropower24/app/backend
chown -R astro:astro /srv/astropower24/app
chown -R www-data:www-data /srv/astropower24/web && find /srv/astropower24/web -type d -exec chmod 755 {} + && find /srv/astropower24/web -type f -exec chmod 644 {} +
if [ "$1" = "1" ]; then cp -p /srv/astropower24/data/astropower24.db "/srv/astropower24/backups/before-fresh-$(date +%Y%m%dT%H%M%S).db" 2>/dev/null || true; rm -f /srv/astropower24/data/astropower24.db; echo "Demo data reset (previous copy kept in backups)."; fi
if [ "$2" = "1" ]; then
  venv/bin/pip install -q -r requirements.txt
  systemctl restart astropower24
  sleep 4
else
  echo "Backend unchanged; API not restarted."
fi
echo "service: $(systemctl is-active astropower24)   health: $(curl -s "$3/api/health")   web: $(curl -s -o /dev/null -w %{http_code} "$3/")"
EOF
