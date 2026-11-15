import { defineConfig } from "@playwright/test";

const externalBaseURL = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "./e2e",
  // The local harness intentionally uses one SQLite database. Serialize tests
  // so its database-wide writer lock does not masquerade as an application
  // failure; CI exercises backend concurrency against PostgreSQL separately.
  workers: externalBaseURL ? undefined : 1,
  // 120s per test: on CI the post-register step alone can exceed 30s on a
  // cold runner (first compile of the main page + argon2). The register
  // expects below get 60s; the extra headroom is for the test body after
  // a slow register. (The register-step flake that used to kill one random
  // test per run was the 20/minute registration rate limit 429'ing bursts,
  // fixed by a generous test-environment cap in the API middleware.)
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: externalBaseURL ?? "http://127.0.0.1:3100",
    trace: "retain-on-failure",
  },
  webServer: externalBaseURL ? undefined : [
    {
      command:
        "rm -f /tmp/commonroom-e2e.db && env DATABASE_URL=sqlite:////tmp/commonroom-e2e.db .venv/bin/alembic -c services/api/alembic.ini upgrade head && env ENVIRONMENT=test ADMIN_EMAILS=admin-e2e@example.com DATABASE_URL=sqlite:////tmp/commonroom-e2e.db JWT_SECRET=e2e-secret-at-least-thirty-two-characters CORS_ORIGINS=http://127.0.0.1:3100 OLLAMA_BASE_URL=http://127.0.0.1:11435 PYTHONPATH=.:services/api .venv/bin/uvicorn commonroom.main:app --host 127.0.0.1 --port 8100",
      cwd: "../..",
      url: "http://127.0.0.1:8100/health",
      reuseExistingServer: false,
    },
    {
      command:
        "env NEXT_PUBLIC_API_URL=http://127.0.0.1:8100 npm run dev -- --hostname 127.0.0.1 --port 3100",
      cwd: ".",
      url: "http://127.0.0.1:3100",
      reuseExistingServer: false,
    },
  ],
});
