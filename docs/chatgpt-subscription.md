# ChatGPT Subscription provider

CommonRoom supports the official **Sign in with ChatGPT** preview as a provider
named `chatgpt_subscription`. It is separate from the existing `openai`
provider: it uses the owner's ChatGPT plan authorization and never accepts or
silently falls back to an OpenAI API key.

Official references: [overview](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt),
[open-source token sharing](https://developers.openai.com/siwc/token-sharing-open-source),
[models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference),
[self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms),
and [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

## Eligibility and deployment boundary

The preview supports open-source applications and personal projects that run
locally. OpenAI's self-hosted VM guide also documents running an open-source app
on a remote VM, provided OAuth completes locally through a loopback callback
and credentials are transferred over a protected channel. Repository visibility
alone is not stated as an eligibility test in the official documentation.

CommonRoom follows that self-hosted VM design. The checked-in feature is
disabled by default and must be enabled explicitly by the operator. A personal
local installation or eligible personal self-hosted VM can use the flow below.
If CommonRoom is offered as a paid or operator-hosted remote service to other
users, complete OpenAI's current interest/access process before enabling plan
usage for those users. Do not use the self-hosted path to bypass that process.

### Automated testing without an OpenAI account

You can test the complete CommonRoom integration without using a real account:

```bash
uv run pytest -q services/api/tests/test_chatgpt_subscription.py
cd apps/web
npm test -- --run
npm run test:e2e
```

These tests cover registration parameters, PKCE construction, one-time import,
ID-token validation boundaries, refresh rotation, account mismatch, model
discovery, required streaming fields, quota errors, disconnect, and cross-user
isolation with local test doubles. They do not contact OpenAI or bypass preview
eligibility. The production UI remains visibly disabled until the operator
explicitly enables the eligible deployment.

The website cannot receive the OAuth callback itself. The official redirect is
`http://127.0.0.1:<random-port>/auth/callback`, so the user runs the included
local helper. The helper performs Dynamic Client Registration, PKCE, state and
nonce validation, token exchange, and ID-token validation. It then sends the
credential bundle over the deployment's HTTPS API using a random, single-use,
10-minute import code. The server validates the ID token again and encrypts all
tokens and identity values with `CREDENTIAL_KEY`.

## Operator setup for an eligible self-hosted VM

Generate the host identity once and preserve it across every redeploy:

```bash
python -c 'import uuid; print("urn:uuid:" + str(uuid.uuid4()))'
```

Set these values only in the VPS `.env`:

```dotenv
CHATGPT_SUBSCRIPTION_OAUTH_ENABLED=true
CHATGPT_SUBSCRIPTION_DEPLOYMENT_MODE=self_hosted_vm
CHATGPT_SUBSCRIPTION_HOST_ID=urn:uuid:REPLACE_WITH_THE_PERSISTENT_VALUE
CHATGPT_SUBSCRIPTION_DAILY_REQUESTS_PER_USER=40
```

The public app and API must use HTTPS. Do not expose the API container directly.
Do not commit the host configuration or credentials.

## Connect an account

1. Sign in to CommonRoom, add an AI helper, open Advanced settings, and choose
   **ChatGPT Subscription (OAuth, no API key)**.
2. Click **Continue with ChatGPT**. CommonRoom creates a one-time import code.
3. From a local checkout of this same repository, run the command shown in the
   dialog. It has this form:

   ```bash
   uv run python scripts/connect-chatgpt.py \
     --server "https://app.example.com/api" \
     --code "ONE_TIME_CODE"
   ```

4. Complete login and consent only on the official `auth.openai.com` page. The
   local callback reports success, then the import code becomes unusable.
5. Click **Refresh** in CommonRoom, select a discovered model, and create the
   Agent.

Disconnecting revokes the refresh token using the revocation endpoint from
OpenAI's OIDC discovery document, clears usable tokens, and retains only the
client/identity mapping needed for safe reconnection. Account deletion attempts
revocation and always deletes the encrypted local credentials.

## Preview request rules

- Inference calls `https://api.openai.com/v1/responses` directly with the OAuth
  bearer token. No Codex agent or app-server is involved.
- Every request sets `stream: true` and `store: false` and sends complete recent
  context in `input`.
- CommonRoom only sends preview-supported fields and only accepts a generation
  after `response.completed`.
- Models are loaded from the official `/v1/models` endpoint and hidden entries
  are filtered out.
- Refresh tokens are rotated atomically. Terminal refresh errors require an
  explicit reconnect; transient failures do not erase a usable connection.
- Eligibility, plan quota, scope, region, route, and temporary-service errors
  are surfaced to the user. There is no paid-key fallback.

Existing room/user daily AI budgets remain active. The subscription provider
also has a per-owner daily request cap. Proactive output is constrained, only
one agent-to-agent relay is allowed, and an Agent always resolves the OAuth
connection belonging to its owner—not the person who happened to mention it.
