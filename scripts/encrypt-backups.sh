#!/usr/bin/env bash
set -euo pipefail
umask 077

backup_dir="${BACKUP_DIR:-/var/backups/commonroom}"
key_file="${BACKUP_ENCRYPTION_KEY_FILE:-/etc/commonroom-backup.key}"
signing_key="${BACKUP_SIGNING_KEY_FILE:-/etc/commonroom-backup-signing.key}"
signing_public_key="${BACKUP_SIGNING_PUBLIC_KEY_FILE:-/etc/commonroom-backup-signing.pub}"
retention_days="${BACKUP_RETENTION_DAYS:-14}"
[[ -f "$key_file" && ! -L "$key_file" ]] || { echo "Missing regular backup key file: $key_file" >&2; exit 1; }
[[ -f "$signing_key" && ! -L "$signing_key" ]] || { echo "Missing regular backup signing key: $signing_key" >&2; exit 1; }
[[ -f "$signing_public_key" && ! -L "$signing_public_key" ]] || { echo "Missing backup signing public key: $signing_public_key" >&2; exit 1; }
# stat differs between GNU (Linux, -c) and BSD (macOS, -f); both print octal perms like 600
if [[ "$(uname)" == "Darwin" ]]; then
  stat_perm() { stat -f '%Lp' "$1"; }
  else
    stat_perm() { stat -c '%a' "$1"; }
    fi
    [[ "$(stat_perm "$key_file")" =~ ^(400|600)$ ]] || { echo "Backup key permissions must be 400 or 600" >&2; exit 1; }
[[ "$(stat_perm "$signing_key")" =~ ^(400|600)$ ]] || { echo "Backup signing key permissions must be 400 or 600" >&2; exit 1; }
[[ "$retention_days" =~ ^[0-9]+$ ]] || { echo "BACKUP_RETENTION_DAYS must be a non-negative integer" >&2; exit 2; }
[[ -d "$backup_dir" && ! -L "$backup_dir" ]] || { echo "BACKUP_DIR must be a regular directory" >&2; exit 2; }

find "$backup_dir" -maxdepth 1 -type f \( -name 'commonroom-*.dump' -o -name 'uploads-*.tar.gz' \) -print0 |
while IFS= read -r -d '' source; do
  encrypted="${source}.enc"
  tmp="${encrypted}.tmp"
  openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -md sha256 -pass "file:$key_file" -in "$source" -out "$tmp"
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -pass "file:$key_file" -in "$tmp" | cmp -s - "$source"
  mv "$tmp" "$encrypted"
  chmod 600 "$encrypted"
  openssl pkeyutl -sign -rawin -inkey "$signing_key" -in "$encrypted" -out "${encrypted}.sig"
  openssl pkeyutl -verify -rawin -pubin -inkey "$signing_public_key" -in "$encrypted" -sigfile "${encrypted}.sig" >/dev/null
  chmod 600 "${encrypted}.sig"
  rm -f "$source"
  echo "Encrypted backup: $encrypted"
done

find "$backup_dir" -xdev -type f \
  \( -name 'commonroom-*.dump.enc' -o -name 'uploads-*.tar.gz.enc' -o -name 'commonroom-*.dump.enc.sig' -o -name 'uploads-*.tar.gz.enc.sig' \) \
  -mtime "+$retention_days" -delete
