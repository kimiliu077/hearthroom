# CommonRoom deployment

This guide deploys the first public Alpha on one Ubuntu VPS using Docker Compose, PostgreSQL, Caddy, and Ollama. It is intentionally simpler than a Kubernetes deployment.

Reference production deployment (verified 2026-10-26):

- App: `https://commonroomai.duckdns.org`
- API health through the same-origin proxy: `https://commonroomai.duckdns.org/api/health`
- Direct API health: `https://commonroomai-api.duckdns.org/health`

GitHub Actions automatically deploys `main` only after CI succeeds. Its SSH key is deployment-specific and its VPS host keys are pinned in the protected `production` environment.

## 1. Create the server

Use an Ubuntu 24.04 LTS VM. The checked-in Always Free profile targets 2 OCPU,
12 GB RAM, and the provider's free boot-volume allowance. Its container memory
caps total about 10.6 GB: 5 GB Ollama, 3.5 GB ClamAV, and the remainder for the
application, database, proxy, and OS. Do not reduce ClamAV below 3 GB; signature
loading and daily reloads are memory-intensive.

Oracle Cloud Always Free Ampere A1 instances are a possible low-cost starting point. The free allocation is region-dependent and can be temporarily out of capacity; create the instance in the account's home region.

## 2. Configure DNS and firewall

Create two DNS A records pointing to the VPS public IP:

```text
app.example.com    A    VPS_PUBLIC_IP
api.example.com    A    VPS_PUBLIC_IP
```

Allow only SSH, HTTP, and HTTPS from the public internet:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

Do not expose PostgreSQL, the API port, the web port, or Ollama directly. Caddy is the only public application entry point.

Uploaded photos and files are stored in the persistent Compose `uploads_data`
volume. Back up that volume alongside PostgreSQL; database dumps do not contain
attachment contents.

## 3. Install Docker and fetch the app

Install Docker Engine and the Compose plugin using Docker's official Ubuntu instructions, then:

```bash
git clone https://github.com/kimiliu077/commonroom.git
cd commonroom
cp .env.production.example .env
```

Edit `.env` and replace every placeholder. Keep `ENVIRONMENT=production` and
`DEMO_MODE=false`. Generate the database password with:

```bash
openssl rand -hex 32
```

Use the generated hex value for both `POSTGRES_PASSWORD` and the password portion
of `DATABASE_URL`. This avoids URL-escaping failures when Compose builds the
internal PostgreSQL connection string.

Generate a separate high-entropy credential key with:

```bash
openssl rand -hex 32
```

The production stack forces `ENVIRONMENT=production` and `DEMO_MODE=false`.
The API uses HttpOnly session cookies, disables interactive API documentation,
and applies PostgreSQL-backed abuse and AI budgets. Keep one API replica because
live WebSockets and generation cancellation remain process-local. Keep
`CORS_ORIGINS` set to the exact HTTPS app origin, never `*`.

Set `BOOTSTRAP_ADMIN_EMAIL` to the intended first owner's email and generate a
private `BOOTSTRAP_ADMIN_TOKEN` before a fresh database is exposed. Open the app
as `/?invite=<token>` for the first registration. The API refuses first-account
registration when either value is absent and requires both possession of the
high-entropy token and the matching address. They are no longer used after the
first account exists.

## 4. Start the production stack

Confirm DNS already points at the VPS, then run:

```bash
docker compose -f docker-compose.prod.yml config
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps
```

The API container runs `alembic upgrade head` before starting Uvicorn. If a
future release adds a migration, redeploying the API image applies it before
the health check can pass. Production startup does not create tables directly;
all schema changes must be represented by an Alembic migration.

Caddy obtains and renews public HTTPS certificates after ports 80 and 443 are reachable and both DNS records resolve to the server. Set
`NEXT_PUBLIC_API_URL=https://app.example.com/api`; browser API and WebSocket
traffic then remains same-origin and does not depend on third-party cookie
policies. The separate API hostname remains useful for health checks and
non-browser clients.

Check the API:

```bash
curl https://api.example.com/health
```

Open `https://app.example.com` and register the first user.
That first account bootstraps the owner. With `REGISTRATION_MODE=invite_only`,
all later accounts need an email-bound invitation created by a room owner.
Existing users sign in through the invitation URL and explicitly accept it;
inviting an address never silently adds an existing account to a room.

The optional ChatGPT Subscription OAuth provider is documented in
[`docs/chatgpt-subscription.md`](chatgpt-subscription.md). It is disabled by
default and must remain disabled until the deployment satisfies the current
official open-source preview eligibility rules.

## 5. Add Ollama

The production Compose file includes an Ollama service at `http://ollama:11434` with a persistent volume. Pull the model inside that service:

```bash
docker compose -f docker-compose.prod.yml exec ollama ollama pull qwen3:1.7b
```

Ollama is required for the default zero-configuration Agent experience. Pull `qwen3:1.7b` before inviting users; cloud adapters remain optional.

## 6. Operations

Useful commands:

```bash
docker compose -f docker-compose.prod.yml logs -f api
docker compose -f docker-compose.prod.yml logs -f caddy
docker compose -f docker-compose.prod.yml restart
docker compose -f docker-compose.prod.yml pull
```

Install the production timers after the stack is healthy:

```bash
cd /opt/commonroom
sudo APP_DIR=/opt/commonroom DEPLOY_USER=ubuntu ./scripts/install-vps-ops.sh
```

The installer creates a non-login `commonroom-backup` service account, private
backup encryption/signing keys that are not owned by the SSH deployment user,
and a narrowly scoped sudo rule that only lets `DEPLOY_USER` start the protected
pre-deployment backup unit. It also installs two hardened systemd timers:

- `commonroom-backup.timer` runs daily at 03:15 UTC (with a randomized delay),
  writes private PostgreSQL and upload archives to `/var/backups/commonroom`,
  restores every new database dump into an isolated temporary database, encrypts
  both archives, removes plaintext, prunes old ciphertext, and applies room data
  retention only after the new backup is verified.
- `commonroom-monitor.timer` runs every five minutes and checks all Compose
  services, the public HTTPS health endpoint, both database and upload backup
  age/signatures, and free disk space.

Inspect their state and logs with:

```bash
systemctl list-timers --all 'commonroom-*'
sudo systemctl status commonroom-backup.service commonroom-monitor.service
sudo journalctl -u commonroom-backup.service -u commonroom-monitor.service
```

The installer creates `/etc/commonroom-ops.env` with mode `0600`. To receive
state-change and recovery alerts, configure one or more of
`ALERT_DISCORD_WEBHOOK_URL`, `ALERT_TELEGRAM_BOT_TOKEN` plus
`ALERT_TELEGRAM_CHAT_ID`, or the `ALERT_SMTP_*`/`ALERT_EMAIL_*` settings shown
in the generated file. `ALERT_WEBHOOK_URL` remains available for a generic HTTPS
webhook. Then run `sudo systemctl start commonroom-monitor.service`. Never put
these credentials in Git or the application `.env`.

An hourly GitHub Actions `Production health` workflow independently checks the
public app and API, so a complete VPS outage is visible as a failed workflow.
Enable failed-workflow notifications in GitHub account settings for external
alerts that do not depend on the VPS remaining online.

## 7. GitHub Actions CI/CD

The repository includes two workflows:

- `CI` runs on pull requests and pushes. It runs backend tests, Alembic migration
  checks, frontend tests, browser E2E tests, npm production dependency auditing,
  secret scanning, filesystem vulnerability scanning, Python dependency auditing,
  and the frontend production build.
- `Deploy production` runs only after a successful `CI` workflow on `main`. It
  connects to the VPS using SSH,
  fetches `main`, checks out the exact commit SHA that passed CI, runs `docker compose up -d --build`, waits for the API health
  check, and restores the previous source commit if deployment fails.

Create a protected GitHub Environment named `production` and add these secrets:

```text
VPS_HOST          public VPS IP or hostname
VPS_USER          deployment user, not root
VPS_PORT          optional, defaults to 22
DEPLOY_PATH       optional, defaults to /opt/commonroom
VPS_SSH_KEY       private key for the deployment user
VPS_KNOWN_HOSTS   output of ssh-keyscan captured and reviewed beforehand
```

Also create the repository variable `PRODUCTION_DEPLOY` with the value `true`
only after the VPS, SSH key, and all secrets are ready. Until that variable is
enabled, successful CI runs intentionally skip the production deployment job.

On the VPS, clone the repository at `/opt/commonroom` (or the configured path),
create `.env` from `.env.production.example`, and allow the deployment user to
run Docker. The deployment user needs access to the repository and Docker, but
does not need an interactive root account. Keep `.env`, SSH private keys, and
database backups outside GitHub and outside the repository.

The deploy script does not overwrite `.env` or persistent Docker volumes. A
database backup should be taken before schema-changing releases; migrations run
automatically when the API container starts.

Account privacy controls are available in the signed-in sidebar: users can
download an export of their account data or permanently delete their account.
Deletion requires the current password and removes private messages, memories,
attachments, agents, and credentials; shared records retain only the minimum
anonymized audit/history references needed for database integrity.

Set `ADMIN_EMAILS` in the VPS `.env` to a comma-separated list of trusted
operator account addresses. Those accounts receive an Admin link after their
next sign-in. The console is still protected server-side if the link is hidden.

Password-reset email can be enabled independently by filling `SMTP_HOST`,
`SMTP_FROM`, and optional SMTP credentials. After delivery has been tested, set
`EMAIL_VERIFICATION_REQUIRED=true` and redeploy. Production startup refuses an
enforced-verification configuration with missing SMTP settings. Keep it false
until a real message has arrived through the intended provider.

Back up PostgreSQL before upgrades or migrations. Deployments now start the
protected backup unit and refuse to migrate if it cannot finish. To run the same
database + uploads backup manually:

```bash
sudo systemctl start commonroom-backup.service
sudo systemctl status commonroom-backup.service
```

Backups are written to `/var/backups/commonroom`, restore-tested, encrypted as
`.enc`, signed, and removed after 14 days by default. Plaintext exists only
inside the protected unit and is deleted before the unit reports success. Do
not invoke the individual dump scripts from the deployment account.

To restore, first decrypt a copy without deleting the encrypted source. The key
must be copied and protected separately from off-site ciphertext:

```bash
openssl pkeyutl -verify -rawin -pubin \
  -inkey /etc/commonroom-backup-signing.pub \
  -in /var/backups/commonroom/commonroom-YYYYMMDDTHHMMSSZ.dump.enc \
  -sigfile /var/backups/commonroom/commonroom-YYYYMMDDTHHMMSSZ.dump.enc.sig
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 \
  -pass file:/etc/commonroom-backup.key \
  -in /var/backups/commonroom/commonroom-YYYYMMDDTHHMMSSZ.dump.enc \
  -out /tmp/commonroom-restore.dump
```

Then stop the API and restore:

```bash
docker compose -f docker-compose.prod.yml stop api
cat /tmp/commonroom-restore.dump | \
  docker compose -f docker-compose.prod.yml exec -T db sh -c \
  'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists'
docker compose -f docker-compose.prod.yml start api
rm -f /tmp/commonroom-restore.dump
```

The local monitor and external GitHub check provide MVP health coverage, not a
high-availability guarantee. Multi-node WebSocket fan-out, centralized metrics,
and an independent paging provider are still required before treating this as a
high-availability deployment.

The local backup directory is not disaster recovery: copy verified encrypted archives and their signatures to
Oracle Object Storage or another independent host. Keep at least one backup
outside the VPS before treating the deployment as production-ready.

Run the host/network audit after firewall or SSH changes and after each deploy:

```bash
sudo ./scripts/audit-vps-security.sh
```

Restrict SSH to your current stable public IP/CIDR before removing the broad rule;
keep the current SSH session open and verify a second login first. The audit fails
when port 22 is open to all IPv4/IPv6 addresses or when an internal Compose port is
published.

For zero-bill operation, the source configuration is only one guardrail. In OCI,
confirm the chosen shape and boot volume are Always Free eligible, keep the tenancy
within its free OCPU/RAM/storage totals, create a budget alert at a low threshold,
and verify Cost Analysis remains `$0.00`. Container limits cannot prevent charges
from separately created cloud resources.

## 8. Incident response

When an alert fires, first preserve evidence and avoid repeatedly restarting the
stack. Check `docker compose -f docker-compose.prod.yml ps`, recent service logs,
disk usage, and the two systemd journals. If the application release is bad,
re-run the previous known-good commit through `scripts/deploy-vps.sh`. If data is
damaged, stop the API, preserve a fresh copy of the current database, restore a
previously verified dump, restart the API, and run the production browser smoke
test before reopening access.

Rotate any exposed session, provider, database, webhook, SSH, or credential-
encryption secret according to its scope. Record the timeline, affected accounts,
data accessed or changed, remediation, and follow-up tests. Notify affected users
when confidentiality or integrity may have been impacted. Do not paste secrets,
message content, or raw database dumps into GitHub issues or chat systems.
