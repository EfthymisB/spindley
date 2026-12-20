#!/bin/bash
# First installation on a dedicated Debian 13 guest only.
set -euo pipefail
[[ $EUID == 0 ]] || { echo 'Run with sudo'; exit 1; }
. /etc/os-release
[[ $ID == debian && $VERSION_ID == 13 && $(uname -m) == x86_64 ]] || { echo "Expected Debian 13 amd64"; exit 1; }
src=$(cd "$(dirname "$0")" && pwd)
app=/opt/chatapp
if [[ -e $app || -e /etc/systemd/system/chatapp.service ]] || id chat_runtime &>/dev/null || id chat_owner &>/dev/null; then
  echo 'Existing installation or user. Stopping without overwriting it.'
  exit 1
fi
host=$(tailscale status --json | python3 -c 'import json,sys,re
data=json.load(sys.stdin)
name=data["Self"]["DNSName"].rstrip(".")
if data["BackendState"]!="Running" or not re.fullmatch(r"[a-z0-9-]+\.[a-z0-9-]+\.ts\.net",name):
    sys.exit("Connect this VM to Tailscale first")
print(name)')
test -s "$src/frontend/build/index.html"
test -s "$src/backend/requirements.txt"
apt-get update
apt-get install -y postgresql python3-venv curl
systemctl enable --now postgresql
cd /
if [[ $(runuser -u postgres -- psql -XAtqc "SELECT EXISTS(SELECT FROM pg_database WHERE datname='chat_app') OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('chat_owner','chat_runtime'))") != f ]]; then
  echo 'Database or roles already exist, or PostgreSQL unavailable. Stopping.'
  exit 1
fi
umask 022
install -d "$app/backend" "$app/frontend"
install -m 0644 "$src"/backend/*.{py,sql,txt} "$app/backend/"
cp -R --no-preserve=ownership,mode "$src/frontend/build" "$app/frontend/"
cd "$app/backend"
python3 -m venv "$app/venv"
"$app/venv/bin/python" -m pip install --only-binary=:all: -r requirements.txt
"$app/venv/bin/python" -m pip check
for role in chat_owner chat_runtime; do
  useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$role"
done
install -d -o chat_runtime -g chat_runtime -m 0700 avatars media voice_memos
runuser -u postgres -- createuser --no-superuser --no-createdb --no-createrole chat_owner
runuser -u postgres -- createdb -O chat_owner chat_app
umask 077
python3 - "$host" <<'PY'
import secrets, sys
host = sys.argv[1]
with open(".env.production", "x") as config:
    config.write(f"""DEV_MODE=false
DATABASE_URL=postgresql+asyncpg://chat_runtime@/chat_app?host=/var/run/postgresql
ALLOW_REGISTRATION=false
AUTO_CREATE_SCHEMA=false
ALLOWED_HOSTS={host}
ALLOWED_ORIGINS=https://{host}
SECRET_KEY={secrets.token_hex(48)}
ENABLE_ENCRYPTION=true
ENCRYPTION_KEY={secrets.token_urlsafe(32)}=
TOTP_ENCRYPTION_KEY={secrets.token_urlsafe(32)}=
LOG_LEVEL=INFO
VERBOSE_LOGGING=false
USER_STORAGE_MB=1024
MAX_FILE_SIZE_MB=50
ALLOWED_IMAGE_TYPES=image/jpeg,image/png,image/gif,image/webp
ALLOWED_VIDEO_TYPES=video/mp4,video/webm,video/quicktime
ALLOWED_DOCUMENT_TYPES=application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain,application/zip,application/x-zip-compressed,application/x-rar-compressed,application/vnd.rar
""")
PY
chgrp chat_runtime .env.production
chmod 0640 .env.production
export TOTP_ENCRYPTION_KEY
TOTP_ENCRYPTION_KEY=$(sed -n 's/^TOTP_ENCRYPTION_KEY=//p' .env.production)
runuser -u chat_owner -- env DATABASE_URL='postgresql+asyncpg://chat_owner@/chat_app?host=/var/run/postgresql' "$app/venv/bin/python" database.py
unset TOTP_ENCRYPTION_KEY
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d chat_app -f runtime_permissions.sql \
  -c 'REVOKE ALL ON DATABASE chat_app FROM PUBLIC; GRANT CONNECT ON DATABASE chat_app TO chat_runtime;'
install -m 0644 "$src/chatapp.service" /etc/systemd/system/chatapp.service
install -m 0755 "$src/chat-invite" /usr/local/sbin/chat-invite
systemctl daemon-reload
bash "$src/setup-calls.sh"
systemctl enable --now chatapp
curl --retry 10 --retry-connrefused --retry-delay 1 -fsS -H "Host: $host" http://127.0.0.1:8000/api/health
echo
echo "Local checks passed. After checking access rules, enable Tailscale Serve and open https://$host"
