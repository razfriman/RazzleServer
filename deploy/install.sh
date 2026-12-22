#!/bin/sh
# Run this checkout as a service that starts on boot and keeps itself up to
# date: deploy/update.sh runs every 5 minutes (or the interval given, such as
# 15min). Run as root from the checkout: sudo deploy/install.sh
# Running it again is safe, and picks up a new interval or Node path.
set -eu
umask 022
dir=$(cd "$(dirname "$0")/.." && pwd)
interval=${1:-5min}
[ "$(id -u)" = 0 ] || { echo "Please run this as root." >&2; exit 1; }
for tool in git node corepack curl jq flock systemctl; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Please install $tool first." >&2; exit 1; }
done
[ "$(node -p 'parseInt(process.versions.node)')" -ge 24 ] || { echo "Please install Node 24 or newer." >&2; exit 1; }
node=$(command -v node)

# The game runs as a user of its own. It can write its saves, its settings and
# the choices made about replacement art, but not its own code.
id razzle >/dev/null 2>&1 ||
  useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin razzle
cd "$dir"
mkdir -p Data/DB Data/WZ Data/Config
[ -f Data/Config/appsettings.json ] || cp Data/appsettings.json Data/Config/appsettings.json
chown -R razzle:razzle Data/DB Data/Config assets/replacements
chmod 750 Data/DB
# It may hold a GitHub token.
[ ! -f .env ] || chmod 600 .env

cat >/etc/systemd/system/razzle.service <<UNIT
[Unit]
Description=RazzleServer
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=0

[Service]
User=razzle
WorkingDirectory=$dir
Environment=NODE_ENV=production RAZZLE_CONFIG=Data/Config/appsettings.json
EnvironmentFile=-$dir/.env
UnsetEnvironment=GITHUB_TOKEN
ExecStart=$node dist/main.js
Restart=always
RestartSec=3
# Time to save every player when the server stops for an update.
TimeoutStopSec=30
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT
cat >/etc/systemd/system/razzle-update.service <<UNIT
[Unit]
Description=Update RazzleServer from Git and restart it
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
WorkingDirectory=$dir
Environment=HOME=/root PATH=$(dirname "$node"):/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
EnvironmentFile=-$dir/.env
ExecStart=$dir/deploy/update.sh
UNIT
cat >/etc/systemd/system/razzle-update.timer <<UNIT
[Unit]
Description=Check for RazzleServer updates every $interval

[Timer]
OnBootSec=1min
OnUnitActiveSec=$interval
RandomizedDelaySec=20s

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable razzle.service
# Builds and starts the server, then keeps watching for updates.
systemctl start razzle-update.service
systemctl enable --now razzle-update.timer
echo "Installed. Follow the server with: journalctl -u razzle -f"
echo "Follow its updates with: journalctl -u razzle-update -f"
