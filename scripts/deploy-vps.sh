#!/usr/bin/env bash
set -euo pipefail

app_dir="${APP_DIR:-$(pwd)}"
compose_file="${COMPOSE_FILE:-docker-compose.prod.yml}"
branch="${DEPLOY_BRANCH:-main}"
backup_dir="${BACKUP_DIR:-/var/backups/commonroom}"

cd "$app_dir"
previous_commit="$(git rev-parse HEAD)"

git fetch --prune origin "$branch"
git checkout --detach "origin/$branch"

rollback() {
  echo "Deployment failed; restoring source commit $previous_commit" >&2
  git checkout --detach "$previous_commit" || true
  docker compose -f "$compose_file" up -d --build || true
}
trap rollback ERR

docker compose -f "$compose_file" config --quiet

# Take a validated pre-migration snapshot when an existing database is running.
# Initial installations skip this because there is no database to preserve yet.
if [[ -n "$(docker compose -f "$compose_file" ps -q db 2>/dev/null)" ]]; then
  BACKUP_DIR="$backup_dir" COMPOSE_FILE="$compose_file" \
    "$app_dir/scripts/backup-postgres.sh"
fi

docker compose -f "$compose_file" up -d --build

for attempt in $(seq 1 30); do
  if docker compose -f "$compose_file" exec -T api python -c \
    'import urllib.request; urllib.request.urlopen("http://127.0.0.1:8000/health", timeout=3)' >/dev/null 2>&1; then
    trap - ERR
    echo "Deployment succeeded at $(git rev-parse HEAD)"
    exit 0
  fi
  sleep 5
done

echo "API health check did not pass" >&2
exit 1
