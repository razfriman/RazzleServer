#!/bin/sh
# Install a systemd timer that keeps this checkout's server up to date:
# deploy/update.sh runs every 5 minutes (or the interval given, such as 15min).
# Run as root from the checkout: sudo deploy/install.sh
set -eu
dir=$(cd "$(dirname "$0")/.." && pwd)
interval=${1:-5min}
for tool in git docker curl jq flock systemctl; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Please install $tool first." >&2; exit 1; }
done
docker compose version >/dev/null

cat >/etc/systemd/system/razzle-update.service <<UNIT
[Unit]
Description=Update RazzleServer from Git and restart it
Wants=network-online.target
After=network-online.target docker.service

[Service]
Type=oneshot
WorkingDirectory=$dir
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
systemctl enable --now razzle-update.timer
systemctl start razzle-update.service
echo "Installed. Follow it with: journalctl -u razzle-update -f"
