#!/usr/bin/env bash
set -euo pipefail

failed=0
fail() { echo "FAIL: $*" >&2; failed=1; }
pass() { echo "PASS: $*"; }

compose_file="${COMPOSE_FILE:-docker-compose.prod.yml}"
for service_port in db:5432 api:8000 web:3000 ollama:11434 clamd:3310; do
  service="${service_port%%:*}"
  port="${service_port##*:}"
  container_id="$(docker compose -f "$compose_file" ps -q "$service" 2>/dev/null || true)"
  if [[ -z "$container_id" ]]; then
    fail "$service container could not be inspected"
    continue
  fi
  # `docker compose port` reports the placeholder `:0` for an EXPOSE-only
  # port on some Compose releases. `docker port` reports only real host
  # bindings, which is the boundary this audit is intended to enforce.
  if [[ -n "$(docker port "$container_id" "$port/tcp" 2>/dev/null || true)" ]]; then
    fail "$service port $port is published"
  else
    pass "$service port $port is not published"
  fi
done

if command -v sshd >/dev/null; then
  ssh_config="$(sudo sshd -T 2>/dev/null || true)"
  grep -q '^passwordauthentication no$' <<<"$ssh_config" || fail "SSH password authentication is not disabled"
  # OpenSSH emits `without-password` as a legacy synonym for
  # `prohibit-password` on some distributions.
  grep -Eq '^permitrootlogin (no|prohibit-password|without-password)$' <<<"$ssh_config" || fail "SSH root login is not safely restricted"
else
  fail "sshd configuration could not be inspected"
fi

if command -v ufw >/dev/null; then
  ufw_status="$(sudo ufw status 2>/dev/null || true)"
  grep -q '^Status: active' <<<"$ufw_status" || fail "UFW is not active"
  grep -Eq '(^|[[:space:]])80/tcp[[:space:]]+ALLOW' <<<"$ufw_status" || fail "HTTP is not allowed"
  grep -Eq '(^|[[:space:]])443/tcp[[:space:]]+ALLOW' <<<"$ufw_status" || fail "HTTPS is not allowed"
  ssh_ports="$(awk '$1 == "port" {print $2}' <<<"${ssh_config:-}" | sort -nu)"
  [[ -n "$ssh_ports" ]] || ssh_ports=22
  while read -r ssh_port; do
    if grep -Eq "^${ssh_port}(/tcp)?[[:space:]]+ALLOW[[:space:]]+(Anywhere|Anywhere \\(v6\\))" <<<"$ufw_status"; then
      fail "SSH port $ssh_port is open to the entire internet; restrict it to the operator IP/CIDR"
    else
      pass "SSH port $ssh_port is not open to all IPv4/IPv6 addresses"
    fi
  done <<<"$ssh_ports"
else
  fail "UFW is not installed"
fi

exit "$failed"
