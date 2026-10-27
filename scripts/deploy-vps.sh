#!/usr/bin/env bash
set -euo pipefail

app_dir="${APP_DIR:-$(pwd)}"
compose_file="${COMPOSE_FILE:-docker-compose.prod.yml}"
branch="${DEPLOY_BRANCH:-main}"
target_commit="${1:-${DEPLOY_SHA:-}}"
backup_dir="${BACKUP_DIR:-/var/backups/commonroom}"

[[ "$target_commit" =~ ^[0-9a-f]{40}$ ]] || {
  echo "A full tested DEPLOY_SHA is required" >&2
  exit 2
}

cd "$app_dir"
previous_commit="$(git rev-parse HEAD)"

git fetch --prune origin "$branch"
git cat-file -e "${target_commit}^{commit}"
git merge-base --is-ancestor "$target_commit" "origin/$branch" || {
  echo "Refusing to deploy a commit outside origin/$branch" >&2
  exit 2
}
git checkout --detach "$target_commit"

rollback() {
  echo "Deployment failed; restoring source commit $previous_commit" >&2
  git checkout --detach "$previous_commit" || true
  docker compose -f "$compose_file" up -d --build || true
}
trap rollback ERR

docker compose -f "$compose_file" config --quiet

# Resolve architecture and registry failures before creating a backup or
# touching the currently healthy stack. The app images are built locally.
docker compose -f "$compose_file" pull --quiet db ollama clamd caddy

# Take a validated pre-migration snapshot when an existing database is running.
# Initial installations skip this because there is no database to preserve yet.
if [[ -n "$(docker compose -f "$compose_file" ps -q db 2>/dev/null)" ]]; then
  # The privileged backup unit validates, encrypts, signs, and deletes its
  # plaintext snapshots before returning. Refuse to migrate if that protected
  # path is unavailable; a plain pg_dump must never linger after deployment.
  sudo -n systemctl start commonroom-backup.service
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
