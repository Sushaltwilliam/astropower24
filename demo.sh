#!/usr/bin/env bash
# Start AstroPower24 locally for a demo — no hosting needed.
#   ./demo.sh          start with existing demo data
#   ./demo.sh --fresh  wipe and re-create the demo data first
# Stop with Ctrl+C.
set -e
cd "$(dirname "$0")"
ROOT="$(pwd)"

# Mac's Wi-Fi address, so a phone on the same Wi-Fi can open the demo too.
IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo localhost)"

if [ ! -d backend/venv ]; then
  echo "Setting up the backend (first run only)…"
  python3.13 -m venv backend/venv
  backend/venv/bin/pip install -q -r backend/requirements.txt
fi
if [ ! -d app/node_modules ]; then
  echo "Installing the app (first run only)…"
  (cd app && npm install --silent)
fi

if [ "$1" = "--fresh" ]; then
  rm -f backend/astropower24.db
  echo "Demo data reset."
fi

# Stop anything left over from a previous demo.
lsof -ti tcp:8010 | xargs kill 2>/dev/null || true

(cd backend && venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8010 --log-level warning) &
API_PID=$!
trap 'kill $API_PID 2>/dev/null' EXIT

cat <<EOF

  ✨ AstroPower24 demo

  Customer       http://localhost:8081            login 9999999999
  Astrologer     http://127.0.0.1:8081            login 9000000001  ("I'm an astrologer")
  Admin          http://localhost:8081/admin-login   admin@astropower24.local / admin12345

  Phone (same Wi-Fi): install "Expo Go", then scan the QR code below.
  OTP codes are shown on screen in demo mode.

EOF

cd "$ROOT/app"
EXPO_PUBLIC_API_URL="http://$IP:8010/api" npx expo start --web --port 8081
