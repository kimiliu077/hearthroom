import { defineConfig } from "@playwright/test";
import { randomBytes } from "node:crypto";

const externalBaseURL = process.env.E2E_BASE_URL;

// F-04: no signing secret is committed anywhere in this config. Each run
// mints a fresh 64-hex-character JWT secret (32 random bytes) for the test
// API on 127.0.0.1, unless the operator supplies one via E2E_JWT_SECRET.
// Tests never need the value itself: they obtain session tokens through the
// API login flow, so rotating it per run changes nothing for the suite.
const e2eJwtSecret =
  process.env.E2E_JWT_SECRET ?? randomBytes(32).toString("hex");

export default defineConfig({
  testDir: "./e2e",
  // "line", not the CI-default "dot": dot accumulates marks on one line
  // and only summarises at the end, so a suite grinding through
  // per-test timeouts (CI #365) looks frozen in the log. Line prints
  // one timestamped row per test, making stalls visible immediately.
  reporter: "line",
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
  // One retry on CI only: hosted-runner timing flakes (slow 2-core
  // machines) were failing whole shards on single tests that pass
  // on rerun; a real failure still fails the retry. Local runs
  // stay at 0 so flakes surface immediately during development.
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: externalBaseURL ?? "http://127.0.0.1:3100",
    trace: "retain-on-failure",
  },
  webServer: externalBaseURL ? undefined : [
    {
      command:
        `rm -f /tmp/commonroom-e2e.db && env DATABASE_URL=sqlite:////tmp/commonroom-e2e.db .venv/bin/alembic -c services/api/alembic.ini upgrade head && env ENVIRONMENT=test ADMIN_EMAILS=admin-e2e@example.com DATABASE_URL=sqlite:////tmp/commonroom-e2e.db JWT_SECRET=${e2eJwtSecret} CORS_ORIGINS=http://127.0.0.1:3100 OLLAMA_BASE_URL=http://127.0.0.1:11435 PYTHONPATH=.:services/api .venv/bin/uvicorn hearthroom.main:app --host 127.0.0.1 --port 8100`,
      cwd: "../..",
      url: "http://127.0.0.1:8100/health",
      reuseExistingServer: false,
    },
    {
      // Production build, not `next dev`: the dev overlay's issues badge
      // (nextjs-portal) sits over the bottom-left of the page and
      // intercepts Playwright clicks on sidebar-bottom buttons at phone
      // widths, burning the full 180s test timeout per affected test
      // (CI #368: 176 failures, frontend step 4h16m; the same 20 tests
      // pass in 39s against a production build). E2E should test what
      // ships anyway. The build takes ~25s; the 300s webServer timeout
      // covers it plus server start on a cold runner.
      command:
        "env NEXT_PUBLIC_API_URL=http://127.0.0.1:8100 npm run build && env NEXT_PUBLIC_API_URL=http://127.0.0.1:8100 npx next start --hostname 127.0.0.1 --port 3100",
      cwd: ".",
      url: "http://127.0.0.1:3100",
      timeout: 300_000,
      reuseExistingServer: false,
    },
  ],
});
