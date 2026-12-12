import http from "node:http";
import { devices, expect, test, type Page } from "@playwright/test";

// A stub Ollama on 127.0.0.1:11435 (the API's OLLAMA_BASE_URL in playwright.config.ts),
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
    start: () => new Promise<void>((resolve) => server.listen(11435, "127.0.0.1", resolve)),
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

test("a second mention while a slow run holds the only AI slot fails busy at 390px (round 178)", async ({ browser }) => {
  // Round 178: the desktop busy-slot flow (round 10) re-checked at
  // 390px — the run card while Generating, the localized busy error,
  // and the first run still delivering. The desktop register helper
  // waits for the welcome hero (hidden at phone widths), so this
  // test registers with the sidebar "New room" signal instead.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.byModel = {
    slow60: { delayMs: 60_000, chunks: ["SLOW60_OK"] },
    fast: { delayMs: 0, chunks: ["FAST_OK"] },
  };
  await stub.start();
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Slot Narrow");
    await page.getByPlaceholder("Email").fill(`slow-narrow-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Slot Narrow Room");
    await addOllamaHelper(page, "Slowpoke", "slow60");
    await addOllamaHelper(page, "Second", "fast");
    await switchToZh(page);
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke take a minute");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const card = page.locator(".agent-run-card").first();
    await expect(card).toBeVisible();
    let cardBox = await card.boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (cardBox = await card.boundingBox()), { message: "run card box" })
      .toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "run card right edge").toBeLessThanOrEqual(393);
    // While the 60s run holds the only slot, a second mention waits
    // 15s for it and then fails busy instead of queueing.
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
    await ctx.close();
  }
});

test("a slow provider that answers in ~130s still delivers its reply at 390px (round 202)", async ({ browser }) => {
  // Round 202: the desktop 130s slow-provider flow (round 10)
  // re-checked at 390px. The 390px coverage so far was only the
  // busy-slot test (round 178); the long-wait run card — Thinking
  // pill with the Ollama "est. 20–60s" ETA, still Generating at
  // 60s, reply delivered at ~130s — was desktop-only.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 130_000;
  stub.state.chunks = ["SLOW130_OK"];
  await stub.start();
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Slow 390 Tester");
    await page.getByPlaceholder("Email").fill(`slow-390-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Slow 390 Room");
    await addOllamaHelper(page, "Slowpoke", "slow130");
    await page.getByPlaceholder(/Share a thought/).fill("@Slowpoke take your time");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card").first();
    await expect(card).toBeVisible();
    await expect(card).toContainText(/Thinking/);
    await expect(card).toContainText(/est\. 20–60s/);
    let cardBox = await card.boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (cardBox = await card.boundingBox()), { message: "run card box" })
      .toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "run card right edge").toBeLessThanOrEqual(393);
    await page.waitForTimeout(60_000);
    await expect(page.locator(".agent-run-card.agent-run-failed")).toHaveCount(0);
    await expect(card).toBeVisible();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW130_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 120_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a provider that never answers fails at ~180s with a localized error at 390px (round 203)", async ({ browser }) => {
  // Round 203: the desktop 180s-timeout flow (round 10) re-checked
  // at 390px. The stub never answers (240s delay); the run must fail
  // at ~180s with the localized "生成超时，请重试。" (not the raw
  // English), and the agent must not be stuck — a fresh mention
  // afterwards must start a new run and get its reply.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 240_000;
  stub.state.chunks = ["NEVER_OK"];
  await stub.start();
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Timeout 390 Tester");
    await page.getByPlaceholder("Email").fill(`timeout-390-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Timeout 390 Room");
    await addOllamaHelper(page, "Slowpoke", "slow240");
    await switchToZh(page);
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke take forever");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const failed = page.locator(".agent-run-card.agent-run-failed");
    await expect(failed).toBeVisible({ timeout: 200_000 });
    let failedBox = await failed.first().boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (failedBox = await failed.first().boundingBox()), { message: "failed card box" })
      .toBeTruthy();
    expect(failedBox!.x + failedBox!.width, "failed card right edge").toBeLessThanOrEqual(393);
    const error = page.locator(".agent-run-error").first();
    await expect(error).toContainText("生成超时，请重试。");
    await expect(error).not.toContainText("Generation timed out");
    stub.state.delayMs = 0;
    stub.state.chunks = ["FAST_AFTER_TIMEOUT_OK"];
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke now answer fast");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "FAST_AFTER_TIMEOUT_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 60_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a slow provider that answers in ~130s still delivers its reply on Pixel 6a (round 253)", async ({ browser }) => {
  // Round 253: the 130s slow-provider flow (round 10 desktop, round
  // 202 iPhone 15) re-checked on the Pixel 6a device profile
  // (412x892, touch + mobile UA + DSF 2.625). The long-wait run card
  // — Thinking pill with the Ollama "est. 20–60s" ETA, still
  // Generating at 60s, reply delivered at ~130s — must fit 412px.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 130_000;
  stub.state.chunks = ["SLOW130_P6A_OK"];
  await stub.start();
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Slow P6a Tester");
    await page.getByPlaceholder("Email").fill(`slow-p6a-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Slow P6a Room");
    await addOllamaHelper(page, "Slowpoke", "slow130");
    await page.getByPlaceholder(/Share a thought/).fill("@Slowpoke take your time");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card").first();
    await expect(card).toBeVisible();
    await expect(card).toContainText(/Thinking/);
    await expect(card).toContainText(/est\. 20–60s/);
    let cardBox = await card.boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (cardBox = await card.boundingBox()), { message: "run card box" })
      .toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "run card right edge").toBeLessThanOrEqual(415);
    await page.waitForTimeout(60_000);
    await expect(page.locator(".agent-run-card.agent-run-failed")).toHaveCount(0);
    await expect(card).toBeVisible();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW130_P6A_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 120_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a provider that never answers fails at ~180s with a localized error on Pixel 6a (round 254)", async ({ browser }) => {
  // Round 254: the 180s-timeout flow (round 10 desktop, round 203
  // iPhone 15) re-checked on the Pixel 6a device profile (412x892,
  // touch + mobile UA + DSF 2.625). The stub never answers (240s
  // delay); the run must fail at ~180s with the localized
  // "生成超时，请重试。" (not the raw English), the failed card must
  // fit 412px, and the agent must not be stuck — a fresh mention
  // afterwards must start a new run and get its reply.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 240_000;
  stub.state.chunks = ["NEVER_P6A_OK"];
  await stub.start();
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Timeout P6a Tester");
    await page.getByPlaceholder("Email").fill(`timeout-p6a-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Timeout P6a Room");
    await addOllamaHelper(page, "Slowpoke", "slow240");
    await switchToZh(page);
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke take forever");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const failed = page.locator(".agent-run-card.agent-run-failed");
    await expect(failed).toBeVisible({ timeout: 200_000 });
    let failedBox = await failed.first().boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (failedBox = await failed.first().boundingBox()), { message: "failed card box" })
      .toBeTruthy();
    expect(failedBox!.x + failedBox!.width, "failed card right edge").toBeLessThanOrEqual(415);
    const error = page.locator(".agent-run-error").first();
    await expect(error).toContainText("生成超时，请重试。");
    await expect(error).not.toContainText("Generation timed out");
    stub.state.delayMs = 0;
    stub.state.chunks = ["FAST_AFTER_TIMEOUT_P6A_OK"];
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke now answer fast");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "FAST_AFTER_TIMEOUT_P6A_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 60_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a second mention while a slow run holds the only AI slot fails busy on Pixel 6a (round 262)", async ({ browser }) => {
  // Round 262: the busy-slot flow (round 10 desktop, round 178
  // iPhone 15) re-checked on the Pixel 6a device profile (412x892,
  // touch + mobile UA + DSF 2.625). While a 60s run holds the only
  // AI slot, a second mention waits 15s and fails busy with the
  // localized error, and the first run still delivers its reply.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.byModel = {
    slow60: { delayMs: 60_000, chunks: ["SLOW60_P6A_OK"] },
    fast: { delayMs: 0, chunks: ["FAST_P6A_OK"] },
  };
  await stub.start();
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Slot P6a");
    await page.getByPlaceholder("Email").fill(`slow-p6a-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Slot P6a Room");
    await addOllamaHelper(page, "Slowpoke", "slow60");
    await addOllamaHelper(page, "Second", "fast");
    await switchToZh(page);
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke take a minute");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const card = page.locator(".agent-run-card").first();
    await expect(card).toBeVisible();
    let cardBox = await card.boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (cardBox = await card.boundingBox()), { message: "run card box" })
      .toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "run card right edge").toBeLessThanOrEqual(415);
    // While the 60s run holds the only slot, a second mention waits
    // 15s for it and then fails busy instead of queueing.
    await page.getByPlaceholder(/分享一个想法/).fill("@Second hello");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const failed = page.locator(".agent-run-card.agent-run-failed");
    await expect(failed).toBeVisible({ timeout: 60_000 });
    const error = page.locator(".agent-run-error").first();
    await expect(error).toContainText("AI 服务器正忙，请稍后再试。");
    await expect(error).not.toContainText("AI server is busy");
    // The first run is unaffected and still delivers its reply.
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW60_P6A_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 120_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a slow provider that answers in ~130s still delivers its reply on iPhone SE (round 282)", async ({ browser }) => {
  // Round 282: the 130s slow-provider flow (round 10 desktop, round
  // 202 iPhone 15, round 253 Pixel 6a) re-checked on the iPhone SE
  // device profile (375x667, touch + mobile UA + DSF 2). The
  // long-wait run card — Thinking pill with the Ollama
  // "est. 20–60s" ETA, still Generating at 60s, reply delivered
  // at ~130s — must fit 375px.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 130_000;
  stub.state.chunks = ["SLOW130_SE_OK"];
  await stub.start();
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Slow SE Tester");
    await page.getByPlaceholder("Email").fill(`slow-se-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Slow SE Room");
    await addOllamaHelper(page, "Slowpoke", "slow130");
    await page.getByPlaceholder(/Share a thought/).fill("@Slowpoke take your time");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card").first();
    await expect(card).toBeVisible();
    await expect(card).toContainText(/Thinking/);
    await expect(card).toContainText(/est\. 20–60s/);
    let cardBox = await card.boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (cardBox = await card.boundingBox()), { message: "run card box" })
      .toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "run card right edge").toBeLessThanOrEqual(378);
    await page.waitForTimeout(60_000);
    await expect(page.locator(".agent-run-card.agent-run-failed")).toHaveCount(0);
    await expect(card).toBeVisible();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW130_SE_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 120_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a provider that never answers fails at ~180s with a localized error on iPhone SE (round 286)", async ({ browser }) => {
  // Round 286: the 180s-timeout flow (round 10 desktop, round 203
  // iPhone 15, round 254 Pixel 6a) re-checked on the iPhone SE
  // device profile (375x667, touch + mobile UA + DSF 2). The stub
  // never answers (240s delay); the run must fail at ~180s with the
  // localized "生成超时，请重试。" (not the raw English), the failed
  // card must fit 375px, and the agent must not be stuck — a fresh
  // mention afterwards must start a new run and get its reply.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 240_000;
  stub.state.chunks = ["NEVER_SE_OK"];
  await stub.start();
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Timeout SE Tester");
    await page.getByPlaceholder("Email").fill(`timeout-se-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Timeout SE Room");
    await addOllamaHelper(page, "Slowpoke", "slow240");
    await switchToZh(page);
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke take forever");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const failed = page.locator(".agent-run-card.agent-run-failed");
    await expect(failed).toBeVisible({ timeout: 200_000 });
    let failedBox = await failed.first().boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (failedBox = await failed.first().boundingBox()), { message: "failed card box" })
      .toBeTruthy();
    expect(failedBox!.x + failedBox!.width, "failed card right edge").toBeLessThanOrEqual(378);
    const error = page.locator(".agent-run-error").first();
    await expect(error).toContainText("生成超时，请重试。");
    await expect(error).not.toContainText("Generation timed out");
    stub.state.delayMs = 0;
    stub.state.chunks = ["FAST_AFTER_TIMEOUT_SE_OK"];
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke now answer fast");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "FAST_AFTER_TIMEOUT_SE_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 60_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a second mention while a slow run holds the only AI slot fails busy on iPhone SE (round 288)", async ({ browser }) => {
  // Round 288: the busy-slot flow (round 10 desktop, round 178
  // iPhone 15, round 262 Pixel 6a) re-checked on the iPhone SE
  // device profile (375x667, touch + mobile UA + DSF 2). While a
  // 60s run holds the only AI slot, a second mention waits 15s and
  // fails busy with the localized error, and the first run still
  // delivers its reply.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.byModel = {
    slow60: { delayMs: 60_000, chunks: ["SLOW60_SE_OK"] },
    fast: { delayMs: 0, chunks: ["FAST_SE_OK"] },
  };
  await stub.start();
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Slot SE");
    await page.getByPlaceholder("Email").fill(`slow-se-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Slot SE Room");
    await addOllamaHelper(page, "Slowpoke", "slow60");
    await addOllamaHelper(page, "Second", "fast");
    await switchToZh(page);
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke take a minute");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const card = page.locator(".agent-run-card").first();
    await expect(card).toBeVisible();
    let cardBox = await card.boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (cardBox = await card.boundingBox()), { message: "run card box" })
      .toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "run card right edge").toBeLessThanOrEqual(378);
    // While the 60s run holds the only slot, a second mention waits
    // 15s for it and then fails busy instead of queueing.
    await page.getByPlaceholder(/分享一个想法/).fill("@Second hello");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const failed = page.locator(".agent-run-card.agent-run-failed");
    await expect(failed).toBeVisible({ timeout: 60_000 });
    const error = page.locator(".agent-run-error").first();
    await expect(error).toContainText("AI 服务器正忙，请稍后再试。");
    await expect(error).not.toContainText("AI server is busy");
    // The first run is unaffected and still delivers its reply.
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW60_SE_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 120_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a provider that never answers fails at ~180s with a localized error on Galaxy S24 (round 293)", async ({ browser }) => {
  // Round 293: the 180s-timeout flow (round 10 desktop, round 203
  // iPhone 15, round 254 Pixel 6a, round 286 iPhone SE) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). The stub never answers
  // (240s delay); the run must fail at ~180s with the localized
  // "生成超时，请重试。" (not the raw English), the failed card must
  // fit 360px, and the agent must not be stuck — a fresh mention
  // afterwards must start a new run and get its reply.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 240_000;
  stub.state.chunks = ["NEVER_S24_OK"];
  await stub.start();
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Timeout S24 Tester");
    await page.getByPlaceholder("Email").fill(`timeout-s24-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Timeout S24 Room");
    await addOllamaHelper(page, "Slowpoke", "slow240");
    await switchToZh(page);
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke take forever");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const failed = page.locator(".agent-run-card.agent-run-failed");
    await expect(failed).toBeVisible({ timeout: 200_000 });
    let failedBox = await failed.first().boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (failedBox = await failed.first().boundingBox()), { message: "failed card box" })
      .toBeTruthy();
    expect(failedBox!.x + failedBox!.width, "failed card right edge").toBeLessThanOrEqual(363);
    const error = page.locator(".agent-run-error").first();
    await expect(error).toContainText("生成超时，请重试。");
    await expect(error).not.toContainText("Generation timed out");
    stub.state.delayMs = 0;
    stub.state.chunks = ["FAST_AFTER_TIMEOUT_S24_OK"];
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke now answer fast");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "FAST_AFTER_TIMEOUT_S24_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 60_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a slow provider that answers in ~130s still delivers its reply on Galaxy S24 (round 297)", async ({ browser }) => {
  // Round 297: the 130s slow-provider flow (round 10 desktop, round
  // 202 iPhone 15, round 253 Pixel 6a, round 282 iPhone SE)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). The long-wait
  // run card — Thinking pill with the Ollama "est. 20–60s" ETA,
  // still Generating at 60s, reply delivered at ~130s — must fit
  // 360px.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 130_000;
  stub.state.chunks = ["SLOW130_S24_OK"];
  await stub.start();
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Slow S24 Tester");
    await page.getByPlaceholder("Email").fill(`slow-s24-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Slow S24 Room");
    await addOllamaHelper(page, "Slowpoke", "slow130");
    await page.getByPlaceholder(/Share a thought/).fill("@Slowpoke take your time");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card").first();
    await expect(card).toBeVisible();
    await expect(card).toContainText(/Thinking/);
    await expect(card).toContainText(/est\. 20–60s/);
    let cardBox = await card.boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (cardBox = await card.boundingBox()), { message: "run card box" })
      .toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "run card right edge").toBeLessThanOrEqual(363);
    await page.waitForTimeout(60_000);
    await expect(page.locator(".agent-run-card.agent-run-failed")).toHaveCount(0);
    await expect(card).toBeVisible();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW130_S24_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 120_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a slow provider that answers in ~130s still delivers its reply on iPhone 14 (round 312)", async ({ browser }) => {
  // Round 312: the 130s slow-provider flow (round 10 desktop, round
  // 202 iPhone 15, round 253 Pixel 6a, round 282 iPhone SE, round
  // 297 Galaxy S24) re-checked on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). The long-wait run card
  // — Thinking pill with the Ollama "est. 20–60s" ETA, still
  // Generating at 60s, reply delivered at ~130s — must fit 390px.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 130_000;
  stub.state.chunks = ["SLOW130_14_OK"];
  await stub.start();
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Slow 14 Tester");
    await page.getByPlaceholder("Email").fill(`slow-14-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Slow 14 Room");
    await addOllamaHelper(page, "Slowpoke", "slow130");
    await page.getByPlaceholder(/Share a thought/).fill("@Slowpoke take your time");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card").first();
    await expect(card).toBeVisible();
    await expect(card).toContainText(/Thinking/);
    await expect(card).toContainText(/est\. 20–60s/);
    let cardBox = await card.boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (cardBox = await card.boundingBox()), { message: "run card box" })
      .toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "run card right edge").toBeLessThanOrEqual(393);
    await page.waitForTimeout(60_000);
    await expect(page.locator(".agent-run-card.agent-run-failed")).toHaveCount(0);
    await expect(card).toBeVisible();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW130_14_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 120_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a provider that never answers fails at ~180s with a localized error on iPhone 14 (round 313)", async ({ browser }) => {
  // Round 313: the 180s slow-provider flow (round 10 desktop, round
  // 203 iPhone 15, round 254 Pixel 6a, round 286 iPhone SE, round
  // 293 Galaxy S24) re-checked on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). The run must fail at
  // ~180s with the localized "生成超时，请重试。" (not "Generation
  // timed out"), the failed card must fit 390px, and a fast
  // re-mention must then deliver (agent not stuck).
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 240_000;
  await stub.start();
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Slow Timeout 14 Tester");
    await page.getByPlaceholder("Email").fill(`slow-timeout-14-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Slow Timeout 14 Room");
    await addOllamaHelper(page, "Slowpoke", "slow240");
    await switchToZh(page);
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke hello?");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const failedCard = page.locator(".agent-run-card.agent-run-failed").first();
    await expect(failedCard).toBeVisible({ timeout: 240_000 });
    let failedBox = await failedCard.boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (failedBox = await failedCard.boundingBox()), { message: "failed run card box" })
      .toBeTruthy();
    expect(failedBox!.x + failedBox!.width, "failed run card right edge").toBeLessThanOrEqual(393);
    const error = page.locator(".agent-run-error").first();
    await expect(error).toContainText("生成超时，请重试。");
    await expect(error).not.toContainText("Generation timed out");
    // The agent must not be stuck after the timeout: switch the
    // stub to a fast reply and re-mention.
    stub.state.delayMs = 100;
    stub.state.chunks = ["SLOW180_14_OK"];
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke are you back?");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW180_14_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 60_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a slow provider that answers in ~130s still delivers its reply on Pixel 6 (round 314)", async ({ browser }) => {
  // Round 314: the 130s slow-provider flow (round 10 desktop, round
  // 202 iPhone 15, round 253 Pixel 6a, round 282 iPhone SE, round
  // 297 Galaxy S24, round 312 iPhone 14) re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). The
  // long-wait run card — Thinking pill with the Ollama "est.
  // 20–60s" ETA, still Generating at 60s, reply delivered at
  // ~130s — must fit 412px. This completes the 130s matrix.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 130_000;
  stub.state.chunks = ["SLOW130_6_OK"];
  await stub.start();
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Slow 6 Tester");
    await page.getByPlaceholder("Email").fill(`slow-6-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Slow 6 Room");
    await addOllamaHelper(page, "Slowpoke", "slow130");
    await page.getByPlaceholder(/Share a thought/).fill("@Slowpoke take your time");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card").first();
    await expect(card).toBeVisible();
    await expect(card).toContainText(/Thinking/);
    await expect(card).toContainText(/est\. 20–60s/);
    let cardBox = await card.boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (cardBox = await card.boundingBox()), { message: "run card box" })
      .toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "run card right edge").toBeLessThanOrEqual(415);
    await page.waitForTimeout(60_000);
    await expect(page.locator(".agent-run-card.agent-run-failed")).toHaveCount(0);
    await expect(card).toBeVisible();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW130_6_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 120_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});

test("a provider that never answers fails at ~180s with a localized error on Pixel 6 (round 315)", async ({ browser }) => {
  // Round 315: the 180s-timeout flow (round 10 desktop, round 203
  // iPhone 15, round 254 Pixel 6a, round 286 iPhone SE, round 293
  // Galaxy S24, round 313 iPhone 14) re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). The
  // stub never answers (240s delay); the run must fail at ~180s
  // with the localized "生成超时，请重试。" (not the raw English),
  // the failed card must fit 412px, and the agent must not be
  // stuck — a fresh mention afterwards must start a new run and
  // get its reply. This completes the 180s matrix.
  test.setTimeout(300_000);
  const stub = createSlowStub();
  stub.state.delayMs = 240_000;
  stub.state.chunks = ["NEVER_6_OK"];
  await stub.start();
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Timeout 6 Tester");
    await page.getByPlaceholder("Email").fill(`timeout-6-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Timeout 6 Room");
    await addOllamaHelper(page, "Slowpoke", "slow240");
    await switchToZh(page);
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke take forever");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const failed = page.locator(".agent-run-card.agent-run-failed");
    await expect(failed).toBeVisible({ timeout: 200_000 });
    let failedBox = await failed.first().boundingBox();
    // The run card re-renders while generating; on a slow runner the
    // element can be replaced between the visibility check and
    // boundingBox(), which then returns null. Poll until it lands.
    await expect
      .poll(async () => (failedBox = await failed.first().boundingBox()), { message: "failed card box" })
      .toBeTruthy();
    expect(failedBox!.x + failedBox!.width, "failed card right edge").toBeLessThanOrEqual(415);
    const error = page.locator(".agent-run-error").first();
    await expect(error).toContainText("生成超时，请重试。");
    await expect(error).not.toContainText("Generation timed out");
    stub.state.delayMs = 0;
    stub.state.chunks = ["FAST_AFTER_TIMEOUT_6_OK"];
    await page.getByPlaceholder(/分享一个想法/).fill("@Slowpoke now answer fast");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "FAST_AFTER_TIMEOUT_6_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 60_000 });
  } finally {
    await stub.stop();
    await ctx.close();
  }
});
