#!/bin/bash
# Update an existing installation. install.sh does the first one.
# Accounts, messages, uploads and keys stay. If the new version fails, the old code comes back.
set -euo pipefail
trap '' HUP PIPE  # finish even if the SSH connection drops
[[ $EUID == 0 ]] || { echo 'Run with sudo'; exit 1; }
src=$(cd "$(dirname "$0")" && pwd)
app=/opt/chatapp
old=$app/previous
env_file=$app/backend/.env.production
[[ -f $env_file && -d $app/venv ]] || { echo 'No installation found. Use install.sh'; exit 1; }
test -s "$src/frontend/build/index.html"
test -s "$src/backend/main.py"
test -s "$src/backend/requirements.txt"
exec 9>/run/chatapp-update.lock
flock -n 9 || { echo 'Another update is running'; exit 1; }
cd /

healthy() {
  local host
  host=$(sed -n 's/^ALLOWED_HOSTS=//p' "$env_file" | cut -d, -f1)
  for _ in {1..20}; do
    sleep 1
    if curl --max-time 5 -fs -H "Host: $host" http://127.0.0.1:8000/api/health >/dev/null &&
       curl --max-time 5 -fs -H "Host: $host" http://127.0.0.1:8000/ | cmp -s - "$app/frontend/build/index.html"; then
      return 0
    fi
  done
  return 1
}

restore() {
  trap - EXIT
  set +e
  echo 'Update failed. Last log lines:'
  journalctl -u chatapp -n 15 --no-pager -o cat
  echo 'Putting the previous version back.'
  systemctl stop chatapp
  rm -f "$app"/backend/*.{py,sql,txt}
  cp -a "$old"/backend/* "$app/backend/"  # the files only: "/." would also copy this folder's 0700 mode
  rm -rf "$app/frontend/build"
  cp -a "$old/build" "$app/frontend/"
  if [[ -d $old/venv ]]; then
    rm -rf "$app/venv"
    mv "$old/venv" "$app/venv"
  fi
  cp -a "$old/chatapp.service" /etc/systemd/system/
  cp -a "$old/chat-invite" /usr/local/sbin/
  systemctl daemon-reload
  systemctl start chatapp
  if healthy; then rm -rf "$old"; echo 'The previous version is running again.'; else echo 'The previous version is NOT healthy. Check: journalctl -u chatapp'; fi
  echo "Database copy from before the update: $dump"
  exit 1
}

# Slow or likely-to-fail steps first, while the app is still running.
umask 022
rm -rf "$app/venv.new" "$old"
if ! cmp -s "$src/backend/requirements.txt" "$app/backend/requirements.txt"; then
  echo 'Installing changed Python packages'
  python3 -m venv "$app/venv.new"
  "$app/venv.new/bin/python" -m pip install -q --only-binary=:all: -r "$src/backend/requirements.txt"
  "$app/venv.new/bin/python" -m pip check
fi
install -d -m 0700 "$old" "$old/backend" /var/backups/chatapp
cp -a "$app"/backend/*.{py,sql,txt} "$old/backend/"
cp -a "$app/frontend/build" /etc/systemd/system/chatapp.service /usr/local/sbin/chat-invite "$old/"
dump=/var/backups/chatapp/before-$(date +%Y%m%d-%H%M%S).dump

trap restore EXIT
systemctl stop chatapp
(umask 077; runuser -u postgres -- pg_dump -Fc chat_app > "$dump")
rm -f "$app"/backend/*.{py,sql,txt}
install -m 0644 "$src"/backend/*.{py,sql,txt} "$app/backend/"
rm -rf "$app/frontend/build"
cp -R --no-preserve=ownership,mode "$src/frontend/build" "$app/frontend/"
if [[ -d $app/venv.new ]]; then
  mv "$app/venv" "$old/venv"
  mv "$app/venv.new" "$app/venv"
fi
TOTP_ENCRYPTION_KEY=$(sed -n 's/^TOTP_ENCRYPTION_KEY=//p' "$env_file")
export TOTP_ENCRYPTION_KEY
runuser -u chat_owner -- env DATABASE_URL='postgresql+asyncpg://chat_owner@/chat_app?host=/var/run/postgresql' "$app/venv/bin/python" "$app/backend/database.py"
unset TOTP_ENCRYPTION_KEY
# The role exists already. Repeating the grants is harmless and covers new tables listed there.
sed '/^CREATE ROLE/d' "$app/backend/runtime_permissions.sql" | runuser -u postgres -- psql -Xq -v ON_ERROR_STOP=1 -d chat_app
install -m 0644 "$src/chatapp.service" /etc/systemd/system/chatapp.service
install -m 0755 "$src/chat-invite" /usr/local/sbin/chat-invite
systemctl daemon-reload
systemctl start chatapp
healthy

trap - EXIT
rm -rf "$old"
find /var/backups/chatapp -name 'before-*.dump' | sort -r | tail -n +6 | xargs -r rm --
echo "Updated. Database copy from before the update: $dump"
