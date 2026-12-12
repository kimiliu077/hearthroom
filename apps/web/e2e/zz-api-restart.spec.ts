import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

// F-04 (JWT secret rotation) lives in this file on purpose: the test
// kills the E2E API twice and its finally leaves :8100 free, and
// Playwright never restarts a dead webServer child. It must therefore
// run LAST in the whole suite -- the zz- prefix sorts this file after
// every other spec (verified with `playwright test --list`). Do not
// rename it back into alphabetical order and do not add tests after it.

const API = "http://127.0.0.1:8100";
const REPO = path.resolve(process.cwd(), "..", "..");
const LOG_DIR = path.resolve(process.cwd(), "..", "..", "..");

// The app authenticates with the httponly `cr_session` cookie; the same
// JWT is also accepted as a Bearer token (security.current_user).
async function sessionToken(ctx: BrowserContext): Promise<string> {
  const cookies = await ctx.cookies();
  const token = cookies.find((c) => c.name === "cr_session")?.value;
  expect(token).toBeTruthy();
  return token!;
}

async function register(page: Page, name: string, email: string) {
  await page.goto("/");
  await expect(
    page
      .getByPlaceholder("Display name")
      .or(page.getByRole("button", { name: "Need an account? Register" })),
  ).toBeVisible();
  if (
    await page
      .getByRole("button", { name: "Need an account? Register" })
      .count()
  ) {
    await page
      .getByRole("button", { name: "Need an account? Register" })
      .click({ timeout: 5000 })
      .catch(() => {});
  }
  await expect(page.getByPlaceholder("Display name")).toBeVisible();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
}

// ---------------------------------------------------------------- F-04 ---

// pid of the process listening on the E2E API port (round9 precedent:
// `ss` has no macOS equivalent, so `lsof -ti` covers darwin).
function apiPid(): string {
  if (process.platform === "darwin") {
    return execSync("lsof -tiTCP:8100 -sTCP:LISTEN 2>/dev/null | head -1")
      .toString()
      .trim();
  }
  return execSync(
    "ss -ltnp 2>/dev/null | grep ':8100' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2",
  )
    .toString()
    .trim();
}

async function killApi(): Promise<string> {
  const pid = apiPid();
  if (!/^\d+$/.test(pid)) return "";
  try {
    execSync(`kill ${pid}`, { stdio: "ignore" });
  } catch {
    // Already gone; the port-free wait below confirms.
  }
  const deadline = Date.now() + 35_000;
  while (Date.now() < deadline) {
    if (!apiPid()) return pid;
    await new Promise((r) => setTimeout(r, 500));
  }
  const still = apiPid();
  if (/^\d+$/.test(still)) {
    try {
      execSync(`kill -9 ${still}`, { stdio: "ignore" });
    } catch {
      // Already gone.
    }
    const deadline2 = Date.now() + 10_000;
    while (Date.now() < deadline2) {
      if (!apiPid()) return pid;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error("E2E API did not release :8100 after kill");
}

async function waitForApiHealth(seconds: number) {
  for (let i = 0; i < seconds; i++) {
    const ok = await new Promise<boolean>((resolve) => {
      const req = http.get("http://127.0.0.1:8100/health", (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      req.on("error", () => resolve(false));
      req.setTimeout(2000, () => {
        req.destroy();
        resolve(false);
      });
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

// Restart the E2E API with an explicitly chosen JWT secret, reusing the
// webServer command from playwright.config.ts (minus the `rm -f` DB reset
// so the test data survives). The config injects E2E_JWT_SECRET into this
// same JWT_SECRET slot, so an explicit value here exercises the same path.
function restartApiWithJwtSecret(secret: string) {
  const config = fs.readFileSync(
    path.join(process.cwd(), "playwright.config.ts"),
    "utf8",
  );
  const command = config.match(/command:\s*`([\s\S]*?)`,/)?.[1] ?? "";
  if (!command.includes("uvicorn commonroom.main:app")) {
    throw new Error("API webServer command not found in playwright.config.ts");
  }
  const withSecret = command.replace("${e2eJwtSecret}", secret);
  const segments = withSecret.split("&&").slice(1);
  const logPath = path.join(LOG_DIR, "audit-fix-api-restart.log");
  execSync(`nohup ${segments.join("&&").trim()} > ${logPath} 2>&1 &`, {
    cwd: REPO,
    stdio: "ignore",
  });
}

test("F-04: rotating the JWT secret invalidates old session tokens and the explicit-secret path serves new logins", async ({ browser }: { browser: Browser }) => {
  // This test restarts the E2E API, so it must run last in the whole
  // suite (hence the zz- filename): the restarted API is not
  // Playwright's webServer child, and the finally below leaves :8100
  // free for the next invocation. When this test lived inside
  // audit-fix-regressions.spec.ts, every later test in the suite ran
  // against a dead API and burned its full register timeout
  // (CI #365: 1100+ tests at ~1/minute, 3h cap, four times).
  test.setTimeout(300_000);
  const unique = Date.now();
  const ctx1 = await browser.newContext();
  const page1 = await ctx1.newPage();
  try {
    await page1.setViewportSize({ width: 1280, height: 800 });
    await register(page1, "F04 First", `f04-first-${unique}@example.com`);
    const oldToken = await sessionToken(ctx1);
    const probe = await browser.newContext();
    try {
      const ok = await probe.request.get(`${API}/auth/me`, {
        headers: { Authorization: `Bearer ${oldToken}` },
      });
      expect(ok.status()).toBe(200);
    } finally {
      await probe.close();
    }

    // First rotation: an explicitly supplied secret serves new logins,
    // and the token from the previous secret stops working.
    const secret1 = randomBytes(32).toString("hex");
    const oldPid = await killApi();
    restartApiWithJwtSecret(secret1);
    expect(await waitForApiHealth(30)).toBe(true);
    expect(apiPid()).not.toBe(oldPid);
    const probe2 = await browser.newContext();
    try {
      const stale = await probe2.request.get(`${API}/auth/me`, {
        headers: { Authorization: `Bearer ${oldToken}` },
      });
      expect(stale.status()).toBe(401);
    } finally {
      await probe2.close();
    }
    const ctx2 = await browser.newContext();
    const page2 = await ctx2.newPage();
    await page2.setViewportSize({ width: 1280, height: 800 });
    await register(page2, "F04 Second", `f04-second-${unique}@example.com`);
    const token2 = await sessionToken(ctx2);
    await ctx2.close();

    // Second rotation: the token from the first explicit secret is now stale too.
    const secret2 = randomBytes(32).toString("hex");
    expect(secret2).not.toBe(secret1);
    const pid2 = await killApi();
    restartApiWithJwtSecret(secret2);
    expect(await waitForApiHealth(30)).toBe(true);
    expect(apiPid()).not.toBe(pid2);
    const probe3 = await browser.newContext();
    try {
      const stale2 = await probe3.request.get(`${API}/auth/me`, {
        headers: { Authorization: `Bearer ${token2}` },
      });
      expect(stale2.status()).toBe(401);
    } finally {
      await probe3.close();
    }
    const ctx3 = await browser.newContext();
    const page3 = await ctx3.newPage();
    await page3.setViewportSize({ width: 1280, height: 800 });
    await register(page3, "F04 Third", `f04-third-${unique}@example.com`);
    await ctx3.close();
  } finally {
    await ctx1.close();
    // Leave :8100 free: the next `playwright test` invocation starts
    // its own webServer API with a fresh secret.
    await killApi().catch(() => {});
  }
});
