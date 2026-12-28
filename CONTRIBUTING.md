# Contributing

Thanks for helping with Hearthroom. Small, focused changes are easiest to
review and merge.

## Get running

The fastest path is Docker Compose (see the README quick start):

```bash
docker compose up --build
```

For local development without Docker you need Python 3.11+, [uv](https://docs.astral.sh/uv/),
and Node 22+. The README's "Run without Docker" section has the exact commands.

## Make a change

1. Create a focused branch from `main`.
2. Add or update tests for behavior changes.
3. Run the checks before opening a pull request:

   ```bash
   uv run pytest -q
   cd apps/web && npm test && npm run build
   ```

4. Open a concise pull request that says what changed and how you verified it.

Issues labeled `good first issue` are scoped for a first contribution.

## Ground rules

- Never commit credentials, real conversation data, or local-only notes.
- Security reports should follow `SECURITY.md` rather than public issues.
- Keep the authorization boundary server-side: membership, agent access, and
  memory visibility are enforced by the API, not the client.

## Code of Conduct

Please read and follow our [Code of Conduct](CODE_OF_CONDUCT.md) in all community spaces.

