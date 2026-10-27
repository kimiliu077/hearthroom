#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=lib/docker-service.sh
source "$script_dir/lib/docker-service.sh"

api_container="$(require_compose_container api)"
docker exec -i "$api_container" python /app/scripts/apply-retention.py
