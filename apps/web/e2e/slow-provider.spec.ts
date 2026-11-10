import http from "node:http";
import { expect, test, type Page } from "@playwright/test";

// A stub Ollama on 127.0.0.1:11434 (the API's default OLLAMA_BASE_URL),
// so a slow provider can be simulated with no config change and no real
// Ollama — the same trick round 9 round 4 used for its 25s stub. The
// stub answers POST /api/chat with NDJSON lines after a configurable
// delay, optionally per model, so one file can cover the 130s success
// case, the 180s timeout case, and the single-AI-slot busy case.

type StubBehavior = { delayMs: number; chunks: string[]; chunkGapMs?: number };

function createSlowStub() {
  const timers = new Set<NodeJS.Timeout>();
  const state: { delayMs: number; chunks: string[]; chunkGapMs: number; byModel: Record<string, StubBehavior> } = {
    delayMs: 0,
    chunks: ["STUB_OK"],
    chunkGapMs: 0,
    byModel: {},
  };
  const server = http.createServer((req, res) => {
    if (req.url !== "/api/chat" || req.method !== "POST") {
      res.writeHead(404);
      res.end();
      return;
    }
    const parts: Buffer[] = [];
    req.on("data", (c) => parts.push(c as Buffer));
    req.on("end", () => {
      let model = "";
      try {
        model = JSON.parse(Buffer.concat(parts).toString()).model || "";
      } catch {
        // Ignore a malformed body: the default behavior still applies.
      }
      const b = state.byModel[model] || { delayMs: state.delayMs, chunks: state.chunks, chunkGapMs: state.chunkGapMs };
      const t = setTimeout(() => {
        timers.delete(t);
        if (res.destroyed) return;
        try {
          res.writeHead(200, { "Content-Type": "application/x-ndjson" });
          let i = 0;
          const writeNext = () => {
            if (res.destroyed) return;
            if (i >= b.chunks.length) {
              res.end('{"done":true}\n');
              return;
            }
            res.write(JSON.stringify({ message: { content: b.chunks[i] }, done: false }) + "\n");
            i++;
            if (i < b.chunks.length) {
              const g = setTimeout(writeNext, b.chunkGapMs || 0);
              timers.add(g);
            } else {
              res.end('{"done":true}\n');
            }
          };
          writeNext();
        } catch {
          // The backend gave up and closed the socket; nothing to send.
        }
      }, b.delayMs);
      timers.add(t);
    });
    res.on("error", () => {});
  });
  return {
    state,
    start: () => new Promise<void>((resolve) => server.listen(11434, "127.0.0.1", resolve)),
    stop: async () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function register(page: Page, name: string) {
  await page.goto("/");
  // Invite links auto-switch the form to register mode via the mount
  // effect, so blindly clicking "Need an account? Register" races
  // hydration: a pre-hydration click is replayed after the effect and
  // toggles the form BACK to sign-in mode (round 9 round 5).
  await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
  if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
    await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
  }
  await expect(page.getByPlaceholder("Display name")).toBeVisible();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(`slow-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: Page, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

async function addOllamaHelper(page: Page, name: string, model: string) {
  await page.getByRole("button", { name: "Add helper" }).first().click();
  await page.getByPlaceholder("Name, e.g. Planner").fill(name);
  await page.getByPlaceholder("What should this helper help with?").fill("Test assistant");
  await page.getByRole("button", { name: /Advanced settings/ }).click();
  await page.locator('select[name="provider"]').selectOption("ollama");
  await page.locator('input[name="model"]').fill(model);
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByRole("button", { name: new RegExp(name) }).first()).toBeVisible();
}

async function switchToZh(page: Page) {
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "中文" }).click();
  await expect(page.getByPlaceholder(/分享一个想法/)).toBeVisible();
}

test("a slow provider that answers in ~130s still delivers its reply (round 10)", async ({ page }) => {
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 130_000;
  stub.state.chunks = ["SLOW130_OK"];
  await stub.start();
  try {
    await register(page, "Slow Tester");
    await createRoom(page, "Slow Room");
    await addOllamaHelper(page, "Slowpoke", "slow130");
    await page.getByPlaceholder(/Share a thought/).fill("@Slowpoke take your time");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card").first();
    await expect(card).toBeVisible();
    // While Generating the card is the compact thinking pill: it never
    // renders run.content ("Running locally on CPU…" only shows as the
    // detail line once the run leaves Generating). The Ollama-specific
    // marker in the pill is the "est. 20–60s" ETA (cloud providers
    // show "est. seconds" instead).
    await expect(card).toContainText(/Thinking/);
    await expect(card).toContainText(/est\. 20–60s/);
    // At ~60s the card must still be Generating: no premature failure
    // from a shorter timeout anywhere in the chain.
    await page.waitForTimeout(60_000);
    await expect(page.locator(".agent-run-card.agent-run-failed")).toHaveCount(0);
    await expect(card).toBeVisible();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW130_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 120_000 });
  } finally {
    await stub.stop();
  }
});

test("a provider that never answers fails at ~180s with a localized error, and the agent is not stuck (round 10)", async ({ page }) => {
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 240_000;
  stub.state.chunks = ["NEVER_OK"];
  await stub.start();
  try {
    await register(page, "Timeout Tester");
    await createRoom(page, "Timeout Room");
    await addOllamaHelper(page, "Slowpoke", "slow240");
    await switchToZh(page);
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke take forever");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const failed = page.locator(".agent-run-card.agent-run-failed");
    await expect(failed).toBeVisible({ timeout: 200_000 });
    const error = page.locator(".agent-run-error").first();
    // The server's 180s cap fires a hair before the frontend's own
    // 180s fallback (generation starts during the POST, the fallback
    // only after it lands), so the WS agent.error text is the one
    // shown — it must be the localized string, not raw English.
    await expect(error).toContainText("生成超时，请重试。");
    await expect(error).not.toContainText("Generation timed out");
    // The agent is not stuck: with the stub answering fast now, a
    // fresh mention must start a new run and get its reply (run_agent's
    // finally clears running[] and frees the AI slot on timeout).
    stub.state.delayMs = 0;
    stub.state.chunks = ["FAST_AFTER_TIMEOUT_OK"];
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke now answer fast");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "FAST_AFTER_TIMEOUT_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 60_000 });
  } finally {
    await stub.stop();
  }
});

test("a second mention while a slow run holds the only AI slot fails busy after ~15s (round 10)", async ({ page }) => {
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.byModel = {
    slow60: { delayMs: 60_000, chunks: ["SLOW60_OK"] },
    fast: { delayMs: 0, chunks: ["FAST_OK"] },
  };
  await stub.start();
  try {
    await register(page, "Slot Tester");
    await createRoom(page, "Slot Room");
    await addOllamaHelper(page, "Slowpoke", "slow60");
    await addOllamaHelper(page, "Second", "fast");
    await switchToZh(page);
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke take a minute");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect(page.locator(".agent-run-card").first()).toBeVisible();
    // max_concurrent_ai_runs defaults to 1: while the 60s run holds
    // the only slot, a second mention waits 15s for it and then fails
    // busy instead of queueing.
    await page.getByPlaceholder(/分享一个想法/).fill("@Second hello");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const failed = page.locator(".agent-run-card.agent-run-failed");
    await expect(failed).toBeVisible({ timeout: 60_000 });
    const error = page.locator(".agent-run-error").first();
    await expect(error).toContainText("AI 服务器正忙，请稍后再试。");
    await expect(error).not.toContainText("AI server is busy");
    // The first run is unaffected and still delivers its reply.
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW60_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 120_000 });
  } finally {
    await stub.stop();
  }
});
