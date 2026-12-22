#!/bin/bash
# Development servers on Linux, including Claude Code cloud sessions. On Windows use dev.bat.
set -euo pipefail
cd "$(dirname "$0")"
python=$PWD/backend/venv/bin/python
[[ -x $python && -d frontend/node_modules ]] || { echo 'Install the dependencies first, see README.md'; exit 1; }
pg_isready -q -h 127.0.0.1 || sudo service postgresql start
if [[ ! -f backend/.env.development ]]; then
  "$python" backend/create_dev_env.py | (cd / && sudo -u postgres psql -Xq -v ON_ERROR_STOP=1)
fi
trap 'trap - EXIT; kill 0' EXIT
(cd backend && CHAT_ENV=development exec "$python" -m uvicorn main:socket_app --host 127.0.0.1 --port 8000 --reload) &
(cd frontend && exec npm start) &
wait -n
