#!/bin/sh
set -eu

alembic -c services/api/alembic.ini upgrade head
exec uvicorn commonroom.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips='172.30.0.0/24' --ws-max-size 65536
