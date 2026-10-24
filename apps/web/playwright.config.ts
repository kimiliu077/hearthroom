import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  use: { baseURL: "http://127.0.0.1:3100", trace: "retain-on-failure" },
  webServer: [
    {
      command:
        "env DATABASE_URL=sqlite:////private/tmp/commonroom-e2e.db JWT_SECRET=e2e-secret-at-least-thirty-two-characters CORS_ORIGINS=http://127.0.0.1:3100 PYTHONPATH=.:services/api .venv/bin/uvicorn commonroom.main:app --host 127.0.0.1 --port 8100",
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
