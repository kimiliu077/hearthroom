#!/bin/sh
set -eu

uv run alembic -c services/api/alembic.ini upgrade head
exec uv run uvicorn commonroom.main:app --app-dir services/api --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips='*' --ws-max-size 65536
