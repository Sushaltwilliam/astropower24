#!/usr/bin/env bash
# Dedicated voice transport for the mobile app's host (app.astropower24.com). Does not manage other sites.
set -euo pipefail
HOST="${AP24_VPS:-root@169.58.171.158}"
ssh "$HOST" python3 - <<'PY'
import os, pathlib, secrets, shutil, subprocess
root = pathlib.Path('/srv/astropower24/voice')
root.mkdir(mode=0o700, exist_ok=True)
config = root / 'livekit.yaml'
env = pathlib.Path('/srv/astropower24/app/backend/.env')
values = dict(line.split('=', 1) for line in env.read_text().splitlines() if '=' in line and not line.startswith('#'))
key = values.get('LIVEKIT_API_KEY') or 'AP24' + secrets.token_hex(12)
secret = values.get('LIVEKIT_API_SECRET') or secrets.token_urlsafe(48)
config.write_text(f'''port: 7880
rtc:
  tcp_port: 7881
  udp_port: 7882
  use_external_ip: false
  node_ip: 169.58.171.158
room:
  auto_create: false
  empty_timeout: 75
  departure_timeout: 15
  max_participants: 2
turn:
  enabled: true
  udp_port: 443
  relay_range_start: 30000
  relay_range_end: 30100
keys:
  {key}: {secret}
webhook:
  api_key: {key}
  urls:
    - http://127.0.0.1:8010/api/voice/webhook
logging:
  level: warn
''')
config.chmod(0o600)
updates = {'LIVEKIT_API_KEY': key, 'LIVEKIT_API_SECRET': secret,
           'LIVEKIT_URL': 'wss://app.astropower24.com/voice', 'LIVEKIT_INTERNAL_URL': 'http://127.0.0.1:7880'}
lines = [line for line in env.read_text().splitlines() if line.partition('=')[0] not in updates]
env.write_text('\n'.join(lines + [k+'='+v for k,v in updates.items()])+'\n')
env.chmod(0o600)
shutil.chown(env, user='astro', group='astro')
site = pathlib.Path('/etc/nginx/sites-available/astropower24-demo')
content = site.read_text()
assert 'server_name app.astropower24.com' in content
assert 'server_name astropower24.com' not in content
backup = root / 'nginx-before-voice.conf'
if not backup.exists(): shutil.copy2(site, backup)
content = content.replace('microphone=()', 'microphone=(self)')
content = content.replace("worker-src 'self' blob:;", "worker-src 'self' blob:; media-src 'self' blob:;") if "media-src 'self' blob:" not in content else content
if 'location /voice/' not in content:
    marker = '    location /api/'
    assert marker in content
    content = content.replace(marker, '''    location /voice/ {
        proxy_pass http://127.0.0.1:7880/;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
        # The SDK puts its short-lived participant token in the query string.
        access_log off;
    }

''' + marker, 1)
if 'location ~ ^/api/(consultations/[0-9]+/)?ws$' not in content:
    content = content.replace('    location /api/', '''    # Browser WebSockets authenticate using a query parameter. Never log that URL.
    location ~ ^/api/(consultations/[0-9]+/)?ws$ {
        access_log off;
        limit_req zone=ap24_api burst=40 nodelay;
        limit_req_status 429;
        proxy_pass http://127.0.0.1:8010;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }

    location /api/''', 1)
site.write_text(content)
check = subprocess.run(['nginx', '-t'], capture_output=True, text=True)
if check.returncode:
    shutil.copy2(backup, site)
    raise RuntimeError('Mobile nginx validation failed; original restored')
print('Dedicated voice configuration prepared; credentials kept on the server.')
PY
ssh "$HOST" bash -s <<'SH'
set -euo pipefail
docker pull livekit/livekit-server:v1.13.11
if docker container inspect ap24-voice >/dev/null 2>&1; then
  echo 'Existing ap24-voice container retained. Restart it separately after checking active calls.'
else
  docker run -d --name ap24-voice --restart unless-stopped --network host --cpus 2 --memory 768m \
    --log-opt max-size=10m --log-opt max-file=3 \
    -v /srv/astropower24/voice/livekit.yaml:/etc/livekit.yaml:ro \
    livekit/livekit-server:v1.13.11 --config /etc/livekit.yaml
fi
ufw allow 7881/tcp comment 'AP24 mobile voice ICE TCP'
ufw allow 7882/udp comment 'AP24 mobile voice ICE UDP'
ufw allow 443/udp comment 'AP24 mobile voice TURN UDP'
nginx -t
systemctl reload nginx
echo 'Voice transport installed. Enable TELEPHONY_PROVIDER=livekit only after backend tests and deployment.'
SH
