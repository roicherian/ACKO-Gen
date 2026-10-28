#!/bin/bash
# Local dev launcher: starts the bundled Postgres (pip package `pgserver`),
# then the app on $PORT from .env.
#
# .env can't be relied on for DATABASE_URL alone: api/main.py imports db.py
# (which reads DATABASE_URL at module scope) before it calls load_env_file(),
# so that one var has to already be in the environment. Exporting the whole
# file here sidesteps the ordering entirely.
set -e
cd "$(dirname "$0")"

PGBIN="$HOME/Library/Python/3.9/lib/python/site-packages/pgserver/pginstall/bin"
PGDATA_DIR="$HOME/.acko_gen_pgdata"

if ! "$PGBIN/pg_isready" -h 127.0.0.1 -p 5433 -q 2>/dev/null; then
  echo "Starting local Postgres on 5433..."
  "$PGBIN/pg_ctl" -D "$PGDATA_DIR" -o "-p 5433 -h 127.0.0.1" -l "$PGDATA_DIR/server.log" -w start
fi

set -a
. ./.env
set +a

echo "Starting app on http://localhost:${PORT:-3458}/generate.html"
exec python3 api/main.py
