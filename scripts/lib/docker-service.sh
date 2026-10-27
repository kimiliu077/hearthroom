#!/usr/bin/env bash

# Locate running containers without parsing the production Compose environment.
# This keeps the operations account from needing access to application secrets.
find_compose_container() {
  local service="$1"
  local project="${COMPOSE_PROJECT_NAME:-commonroom}"
  local container_ids
  [[ "$service" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || return 2
  [[ "$project" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || return 2
  container_ids="$(docker ps \
    --filter status=running \
    --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=$service" \
    --format '{{.ID}}' 2>/dev/null)"
  # Zero or multiple matches are both unsafe: the caller must act on exactly
  # one container from the expected Compose project.
  [[ "$container_ids" =~ ^[0-9a-f]{12,64}$ ]] || return 1
  printf '%s\n' "$container_ids"
}

require_compose_container() {
  local service="$1" container_id
  container_id="$(find_compose_container "$service")"
  [[ -n "$container_id" ]] || {
    echo "Running container not found for Compose service: $service" >&2
    return 1
  }
  printf '%s\n' "$container_id"
}
