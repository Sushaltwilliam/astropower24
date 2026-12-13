#!/usr/bin/env bash
# One-time hardening for the Ubuntu VPS that runs AstroPower24. Run as root:
#   sudo bash deploy/harden.sh
# BEFORE running: make sure you can log in with an SSH key (ssh-copy-id you@server),
# because this turns password logins off.
set -euo pipefail

echo "== Firewall: only SSH, HTTP and HTTPS are reachable"
apt-get update -qq
apt-get install -y -qq ufw fail2ban unattended-upgrades
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
# PostgreSQL and the API (8010) stay on localhost only and are never opened.

echo "== SSH: keys only, no root login"
cat > /etc/ssh/sshd_config.d/90-astropower24.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
MaxAuthTries 3
X11Forwarding no
EOF
systemctl reload ssh || systemctl reload sshd

echo "== fail2ban: ban addresses that hammer SSH or the login endpoints"
cat > /etc/fail2ban/filter.d/astropower24-login.conf <<'EOF'
[Definition]
# nginx access log lines for login endpoints answered with 401/429
failregex = ^<HOST> .* "POST /api/auth/(admin-login|verify-otp|request-otp) HTTP/[0-9.]+" (401|429)
ignoreregex =
EOF
cat > /etc/fail2ban/jail.d/astropower24.conf <<'EOF'
[sshd]
enabled = true
maxretry = 5
bantime = 1h

[astropower24-login]
enabled = true
port = http,https
filter = astropower24-login
logpath = /var/log/nginx/access.log
maxretry = 20
findtime = 10m
bantime = 1h
EOF
systemctl enable --now fail2ban
systemctl restart fail2ban

echo "== Automatic security updates"
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "== Private files"
chmod 600 /srv/astropower24/app/backend/.env 2>/dev/null || true
chmod 700 /srv/astropower24/uploads 2>/dev/null || true

echo "Done. Check: ufw status, fail2ban-client status, and that you can still SSH in from a second terminal."
