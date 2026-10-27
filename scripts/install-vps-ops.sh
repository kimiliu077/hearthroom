#!/usr/bin/env bash
set -euo pipefail

[[ "$(id -u)" -eq 0 ]] || {
  echo "Run this installer with sudo" >&2
  exit 1
}

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
app_dir="${APP_DIR:-$(cd "$script_dir/.." && pwd -P)}"
ops_user="${OPS_USER:-commonroom-backup}"
deploy_user="${DEPLOY_USER:-${SUDO_USER:-}}"

[[ "$app_dir" =~ ^/[A-Za-z0-9._/-]+$ ]] || {
  echo "APP_DIR contains unsupported characters" >&2
  exit 2
}
[[ "$ops_user" =~ ^[a-z_][a-z0-9_-]*[$]?$ ]] || {
  echo "OPS_USER is invalid" >&2
  exit 2
}
for command_name in docker curl flock getent openssl python3 systemctl systemd-analyze useradd visudo; do
  command -v "$command_name" >/dev/null || {
    echo "Missing required command: $command_name" >&2
    exit 1
  }
done
if ! id "$ops_user" >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin "$ops_user"
fi
[[ "$(getent passwd "$ops_user" | cut -d: -f7)" =~ (nologin|false)$ ]] || {
  echo "OPS_USER must be a non-login service account" >&2
  exit 2
}
ops_group="$(id -gn "$ops_user")"
getent group docker >/dev/null || {
  echo "The docker group does not exist" >&2
  exit 1
}

app_domain="$(sed -n 's/^APP_DOMAIN=//p' "$app_dir/.env" | tail -n 1)"
[[ "$app_domain" =~ ^[A-Za-z0-9.-]+$ ]] || {
  echo "APP_DOMAIN is missing or invalid in $app_dir/.env" >&2
  exit 1
}

install -d -o "$ops_user" -g "$ops_group" -m 0700 \
  /var/backups/commonroom /var/lib/commonroom-ops
# Existing installations originally wrote backups as the deploy user. Migrate
# those files so retention and verification continue to work after privilege
# separation.
chown -R "$ops_user:$ops_group" /var/backups/commonroom /var/lib/commonroom-ops

ops_env=/etc/commonroom-ops.env
backup_key=/etc/commonroom-backup.key
backup_signing_key=/etc/commonroom-backup-signing.key
backup_signing_public_key=/etc/commonroom-backup-signing.pub
if [[ ! -e "$backup_key" ]]; then
  umask 077
  openssl rand -base64 48 > "$backup_key"
  chown "$ops_user:$ops_group" "$backup_key"
  chmod 0600 "$backup_key"
fi
if [[ ! -e "$backup_signing_key" ]]; then
  umask 077
  openssl genpkey -algorithm ED25519 -out "$backup_signing_key"
fi
if [[ ! -e "$backup_signing_public_key" ]]; then
  umask 077
  openssl pkey -in "$backup_signing_key" -pubout -out "$backup_signing_public_key"
fi
chown "$ops_user:$ops_group" "$backup_key" "$backup_signing_key" "$backup_signing_public_key"
chmod 0600 "$backup_key" "$backup_signing_key"
chmod 0644 "$backup_signing_public_key"
if [[ -n "$deploy_user" && "$deploy_user" != "root" ]]; then
  [[ "$deploy_user" =~ ^[a-z_][a-z0-9_-]*[$]?$ ]] && id "$deploy_user" >/dev/null || {
    echo "DEPLOY_USER is invalid" >&2
    exit 2
  }
  systemctl_path="$(command -v systemctl)"
  sudoers_file=/etc/sudoers.d/commonroom-deploy-backup
  printf '%s ALL=(root) NOPASSWD: %s start commonroom-backup.service\n' "$deploy_user" "$systemctl_path" > "$sudoers_file"
  chmod 0440 "$sudoers_file"
  visudo -cf "$sudoers_file" >/dev/null
fi
if [[ ! -e "$ops_env" ]]; then
  install -m 0600 /dev/null "$ops_env"
  {
    printf 'PUBLIC_HEALTH_URL=https://%s/api/health\n' "$app_domain"
    printf 'COMPOSE_PROJECT_NAME=commonroom\n'
    printf 'BACKUP_DIR=/var/backups/commonroom\n'
    printf 'BACKUP_RETENTION_DAYS=14\n'
    printf 'MAX_BACKUP_AGE_MINUTES=1800\n'
    printf 'MIN_FREE_DISK_PERCENT=10\n'
    printf 'BACKUP_ENCRYPTION_KEY_FILE=/etc/commonroom-backup.key\n'
    printf 'BACKUP_SIGNING_KEY_FILE=/etc/commonroom-backup-signing.key\n'
    printf 'BACKUP_SIGNING_PUBLIC_KEY_FILE=/etc/commonroom-backup-signing.pub\n'
    printf '# ALERT_WEBHOOK_URL=https://replace-with-your-private-webhook\n'
    printf '# ALERT_DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...\n'
    printf '# ALERT_TELEGRAM_BOT_TOKEN=replace-with-bot-token\n'
    printf '# ALERT_TELEGRAM_CHAT_ID=replace-with-chat-id\n'
    printf '# ALERT_SMTP_HOST=smtp.example.com\n'
    printf '# ALERT_SMTP_PORT=587\n'
    printf '# ALERT_SMTP_USERNAME=alerts@example.com\n'
    printf '# ALERT_SMTP_PASSWORD=replace-with-app-password\n'
    printf '# ALERT_EMAIL_FROM=alerts@example.com\n'
    printf '# ALERT_EMAIL_TO=owner@example.com\n'
  } > "$ops_env"
fi

for unit_template in "$app_dir"/deploy/systemd/*.in; do
  unit_name="$(basename "${unit_template%.in}")"
  sed -e "s|@@APP_DIR@@|$app_dir|g" \
      -e "s|@@OPS_USER@@|$ops_user|g" \
      -e "s|@@OPS_GROUP@@|$ops_group|g" \
      "$unit_template" > "/etc/systemd/system/$unit_name"
  chmod 0644 "/etc/systemd/system/$unit_name"
done

systemd-analyze verify \
  /etc/systemd/system/commonroom-backup.service \
  /etc/systemd/system/commonroom-backup.timer \
  /etc/systemd/system/commonroom-monitor.service \
  /etc/systemd/system/commonroom-monitor.timer
systemctl daemon-reload
systemctl enable --now commonroom-backup.timer commonroom-monitor.timer
systemctl start commonroom-backup.service
systemctl start commonroom-monitor.service

echo "Installed CommonRoom backup and monitoring timers"
systemctl list-timers --all 'commonroom-*' --no-pager
