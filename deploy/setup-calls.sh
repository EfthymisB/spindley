#!/bin/bash
# Set up the private call relay (coturn) on an installed server. Safe to run again.
# It listens on the Tailscale address only and relays only between its own clients.
set -euo pipefail
[[ $EUID == 0 ]] || { echo 'Run with sudo'; exit 1; }
env_file=/opt/chatapp/backend/.env.production
[[ -f $env_file ]] || { echo 'No installation found. Use install.sh'; exit 1; }
host=$(sed -n 's/^ALLOWED_HOSTS=//p' "$env_file" | cut -d, -f1)
ip=$(tailscale ip -4)

if ! command -v turnserver >/dev/null; then
  systemctl mask coturn  # the package would start it with its open default settings
  apt-get update
  apt-get install -y coturn
  systemctl unmask coturn
fi
secret=$(sed -n 's/^TURN_SECRET=//p' "$env_file")
if [[ -z $secret ]]; then
  secret=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
  printf 'TURN_URL=turn:%s:3478?transport=udp\nTURN_SECRET=%s\n' "$host" "$secret" >> "$env_file"
fi

(umask 077; cat > /etc/turnserver.conf <<CONF
listening-ip=$ip
relay-ip=$ip
listening-port=3478
min-port=49152
max-port=50151
realm=$host
use-auth-secret
static-auth-secret=$secret
user-quota=60
total-quota=600
no-tcp
no-tls
no-dtls
no-tcp-relay
no-multicast-peers
# Both sides of a relayed call meet here, so no other address is ever needed.
denied-peer-ip=0.0.0.0-255.255.255.255
allowed-peer-ip=$ip
no-cli
syslog
CONF
)
chown root:turnserver /etc/turnserver.conf
chmod 0640 /etc/turnserver.conf
install -d /etc/systemd/system/coturn.service.d
cat > /etc/systemd/system/coturn.service.d/chat.conf <<UNIT
[Unit]
After=tailscaled.service

[Service]
# The Tailscale address appears some time after boot.
ExecStartPre=/bin/sh -c 'until ip -4 addr | grep -qF "inet $ip/"; do sleep 1; done'
Restart=always
RestartSec=5
UNIT
systemctl daemon-reload
systemctl enable coturn
systemctl restart coturn
systemctl try-restart chatapp
sleep 2
ss -lun | grep -qF "$ip:3478" || { journalctl -u coturn -n 20 --no-pager; echo 'The relay is not listening'; exit 1; }
echo "Call relay is running on $ip"
