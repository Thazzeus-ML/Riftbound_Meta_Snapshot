#!/usr/bin/env bash
# One-command local run: ./run.sh /path/to/riftbound_meta.db [port]
set -euo pipefail
cd "$(dirname "$0")"
DB="${1:-${RIFTBOUND_DB:-data/riftbound_meta.db}}"
PORT="${2:-8000}"
if [ ! -f "$DB" ]; then echo "Database not found: $DB  (usage: ./run.sh /path/to/riftbound_meta.db)"; exit 1; fi
export RIFTBOUND_DB="$(cd "$(dirname "$DB")" && pwd)/$(basename "$DB")"
if [ ! -d .venv ]; then python3 -m venv .venv; fi
# shellcheck disable=SC1091
source .venv/bin/activate
pip install -q -r backend/requirements.txt
if [ ! -f frontend/dist/index.html ]; then
  echo "Building frontend (needs Node 18+)…"; (cd frontend && npm ci && npm run build)
fi
echo "Riftbound Meta Dashboard → http://127.0.0.1:${PORT}"
cd backend && exec uvicorn app.main:app --host 127.0.0.1 --port "$PORT"
