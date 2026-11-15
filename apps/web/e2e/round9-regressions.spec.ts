import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execSync } from "node:child_process";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

// Fake media devices: the voice tests need a microphone. The flags only
// affect getUserMedia; the other tests in this file never touch it.
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

async function register(page: Page, name: string, email?: string, gotoUrl?: string) {
  await page.goto(gotoUrl || "/");
  // Invite links auto-switch the form to register mode via the mount
  // effect, so blindly clicking "Need an account? Register" races
  // hydration: a pre-hydration click is replayed after the effect and
  // toggles the form BACK to sign-in mode, leaving no Display name
  // field for the fill below (round 9 round 5, T17 hung 180s on it;
  // flaked again in round 100's full run under load). When the URL
  // carries an invite, wait for the effect to switch the form instead
  // of touching the toggle at all.
  if (gotoUrl && gotoUrl.includes("invite=")) {
    await expect(page.getByPlaceholder("Display name")).toBeVisible({ timeout: 15000 });
  } else {
    await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
      await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(page.getByPlaceholder("Display name")).toBeVisible();
  }
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `r9-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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

async function sendMessage(page: Page, text: string) {
  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.fill(text);
  await composer.press("Enter");
  await expect(page.locator("article[data-message-id]").filter({ hasText: text }).first()).toBeVisible();
}

async function inviteByEmail(owner: Page, email: string) {
  await owner.getByRole("button", { name: "Invite people" }).click();
  await owner.getByPlaceholder("Their email").fill(email);
  await owner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  // The link box and the pending row must show the expiry as date +
  // time, not date alone (round 9 round 5 Polish fix). Match the full
  // "Expires <date> <time>" shape: a bare /\d{1,2}:\d{2}/ would also
  // match the ":3100" port inside the invite URL itself.
  await expect(owner.getByText(/Expires \d+\/\d+\/\d+ \d+:\d+/).first()).toBeVisible();
  await owner.getByRole("button", { name: "×" }).click();
  return inviteUrl!;
}

async function openDM(owner: Page) {
  await owner.getByRole("button", { name: "Message" }).click();
  const dialog = owner.locator(".fixed.inset-0.z-50");
  await expect(dialog).toBeVisible();
  // The thread is created asynchronously on dialog open; wait for the
  // attach button to become enabled before doing anything with it.
  await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
  return dialog;
}

const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function scrollState(page: Page) {
  return page.locator(".scroll").first().evaluate((el) => ({ top: Math.round(el.scrollTop), max: Math.round(el.scrollHeight - el.clientHeight) }));
}

test("clicking a Highlight stays on the target even when a poll lands mid-scroll", async ({ page }) => {
  test.setTimeout(300_000);
  await register(page, "Highlight Racer");
  await createRoom(page, "Highlight Race Room");
  await sendMessage(page, "TARGET PINNED EARLY");
  const target = page.locator("article[data-message-id]").filter({ hasText: "TARGET PINNED EARLY" }).first();
  await target.hover();
  await target.getByRole("button", { name: "More actions" }).click();
  await target.getByRole("button", { name: "Pin message" }).click();
  for (let i = 1; i <= 35; i++) await sendMessage(page, `filler ${i}`);
  // The race: a smooth scrollIntoView fires scroll events while the view
  // is still within 120px of the bottom, so stuck stays true; if the 2s
  // poll's follow effect lands in that ~100-200ms window it calls
  // scrollToBottom and cancels the animation, pinning the view at the
  // bottom (~8% of unsynchronised clicks). Force the collision: open the
  // panel first, anchor on a poll response, then click the target ~1800ms
  // later so the next poll lands ~100ms into the animation — and repeat
  // 3 times. (Opening the panel after the anchor would cost a second
  // click and push scrollIntoView past the poll.)
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.locator(".scroll").first().evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    await page.waitForResponse(
      (r) => r.request().method() === "GET" && r.url().includes("/groups/") && r.url().includes("/messages"),
      { timeout: 10000 },
    );
    await page.waitForTimeout(1800);
    await page.locator(".floating-panel").getByRole("button", { name: /TARGET PINNED EARLY/ }).click();
    await page.waitForTimeout(3000);
    const box = await target.boundingBox();
    const viewportH = await page.evaluate(() => window.innerHeight);
    expect(box, `attempt ${attempt}: target should be in view after the jump`).not.toBeNull();
    expect(box!.y, `attempt ${attempt}: target should be visible, not scrolled past`).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height, `attempt ${attempt}: target should be inside the viewport`).toBeLessThanOrEqual(viewportH);
    const { top, max } = await scrollState(page);
    expect(top, `attempt ${attempt}: view should not be pinned at the bottom`).toBeLessThan(max - 10);
  }
});

test("sending a private message while an attachment uploads waits instead of dropping it", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r9-dmu-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Upload Member", memberEmail);
    await register(owner, "DM Upload Owner", `r9-dmu-owner-${unique}@example.com`);
    await createRoom(owner, "DM Upload Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Upload Room")).toBeVisible();
    const dialog = await openDM(owner);
    // Hold the upload POST for 2s so Enter lands mid-upload.
    await owner.route("**/attachments", async (route) => {
      if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    const input = dialog.getByPlaceholder("Write a private message");
    await input.fill("dm upload race test");
    await dialog.locator('input[type="file"]').setInputFiles({ name: "dm-race.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(dialog.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await input.press("Enter");
    // Before the fix the DM send() read attachment?.id (still null
    // mid-upload) and the message went out without the file.
    await expect(input).toHaveValue("dm upload race test");
    await expect(dialog.getByText("dm upload race test")).toHaveCount(0);
    // Once the upload lands the chip appears, Send sends with the file.
    await expect(dialog.getByText("📎 dm-race.png", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByText("dm upload race test")).toHaveCount(1);
    await expect(dialog.getByRole("button", { name: /Preview image/ })).toBeVisible();
    await owner.unroute("**/attachments");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a 219-character filename uploads instead of dropping the connection", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Long Name Tester");
  await createRoom(page, "Long Name Room");
  const longName = "M".repeat(215) + ".txt";
  await page.locator('input[type="file"]').setInputFiles({ name: longName, buffer: Buffer.from("LONG-NAME-CONTENT"), mimeType: "text/plain" });
  // The stored name is "<uid>-<original>" on a 255-byte filesystem, so
  // the server truncates the original to 218 bytes (keeping ".txt")
  // instead of crashing the upload with no response (round 9 round 4).
  const chip = page.getByText(/📎 M+\.txt/, { exact: false }).first();
  await expect(chip).toBeVisible();
  const chipName = ((await chip.textContent()) || "").replace(/^📎 /, "");
  expect(chipName.length).toBeLessThanOrEqual(218);
  expect(chipName.endsWith(".txt")).toBe(true);
  await page.getByPlaceholder(/Share a thought/).fill("long name file");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const message = page.locator("article[data-message-id]").filter({ hasText: "long name file" }).first();
  await expect(message).toBeVisible();
  await message.getByRole("button", { name: /📎 M+\.txt/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename().length).toBeLessThanOrEqual(218);
  expect(download.suggestedFilename().endsWith(".txt")).toBe(true);
});

test("a Chinese filename uploads and downloads with its name intact", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "CJK Name Tester");
  await createRoom(page, "CJK Name Room");
  // The download filename comes from the server's RFC 5987
  // Content-Disposition (filename*). NOTE: this needs a UTF-8 locale
  // in the browser environment — under a POSIX locale Chromium
  // discards every non-ASCII download name as "download" (round 9
  // round 4 probe); run with LC_ALL=C.UTF-8 if the suite runs under
  // a bare POSIX locale.
  const name = "测试文件-中文名.txt";
  await page.locator('input[type="file"]').setInputFiles({ name, buffer: Buffer.from("CHINESE-NAME-CONTENT"), mimeType: "text/plain" });
  await expect(page.getByText(`📎 ${name}`, { exact: true })).toBeVisible();
  await page.getByPlaceholder(/Share a thought/).fill("chinese name file");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const message = page.locator("article[data-message-id]").filter({ hasText: "chinese name file" }).first();
  await expect(message).toBeVisible();
  await message.getByRole("button", { name: `📎 ${name}` }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(name);
});

test("a download that fails mid-flight shows an error banner", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Download Fail Tester");
  await createRoom(page, "Download Fail Room");
  await page.locator('input[type="file"]').setInputFiles({ name: "fail-me.txt", buffer: Buffer.from("FAIL-ME"), mimeType: "text/plain" });
  await expect(page.getByText("📎 fail-me.txt", { exact: true })).toBeVisible();
  await page.getByPlaceholder(/Share a thought/).fill("download fail file");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const message = page.locator("article[data-message-id]").filter({ hasText: "download fail file" }).first();
  await expect(message).toBeVisible();
  // Abort every attachment request: the HEAD pre-check rejects, so
  // without the try/catch in downloadAttachment the rejection would
  // be unhandled and no banner would appear (round 9 round 4).
  // The banner is transient — the next successful 2s poll clears a
  // "Failed to fetch" banner — so the assertion retries until it
  // catches the banner inside its ~2s lifetime.
  await page.route("**/attachments/*", (route) => route.abort());
  try {
    await message.getByRole("button", { name: "📎 fail-me.txt" }).click();
    // .app-error, not [role="alert"]: Next.js also renders a
    // #__next-route-announcer__ with role="alert", which makes the
    // bare selector resolve to two elements (strict-mode violation).
    await expect(page.locator(".app-error")).toContainText("Failed to fetch", { timeout: 15000 });
  } finally {
    await page.unroute("**/attachments/*");
  }
});

test("a dead WebSocket is detected by heartbeat while offline", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(300_000);
  const unique = Date.now();
  const memberEmail = `r9-hb-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "HB Member", memberEmail);
    await register(owner, "HB Owner", `r9-hb-owner-${unique}@example.com`);
    await createRoom(owner, "HB Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("HB Room")).toBeVisible();
    await member.waitForTimeout(3000);
    await memberContext.setOffline(true);
    // The heartbeat pings every 30s and drives the disconnect path
    // itself when no pong arrives within 45s: the banner must appear
    // within ~90s. NOTE: no close event is expected — over a dead
    // network ws.close() leaves the socket stuck at CLOSING (2) and
    // the close event never arrives (round 9 round 4 probe), so the
    // banner, not the close event, is the signal. Sampling uses
    // evaluate (immediate null when absent) rather than textContent,
    // which would wait 30s per sample while the banner is absent.
    const bannerAt = async () =>
      (await member.evaluate(() => document.querySelector('[role="alert"]')?.textContent ?? null)) as string | null;
    let sawInterrupted = false;
    for (let i = 0; i < 45 && !sawInterrupted; i++) {
      await member.waitForTimeout(2000);
      if (((await bannerAt()) || "").includes("Realtime connection interrupted")) sawInterrupted = true;
    }
    expect(sawInterrupted).toBe(true);
    await sendMessage(owner, "HB missed message");
    await memberContext.setOffline(false);
    await expect(member.locator("article[data-message-id]").filter({ hasText: "HB missed message" }).first()).toBeVisible({ timeout: 60000 });
    await expect(member.locator('[role="alert"]')).not.toContainText("Realtime connection interrupted");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the 180s fallback clock starts when the POST lands, not at click", async ({ page }) => {
  test.setTimeout(300_000);
  // A stub Ollama that answers 25s late: the generation stays live
  // long after the POST lands, so the run card's elapsed counter can
  // be read after the landing (round 9 round 4: the clock used to
  // start at click, so a 10s-held POST showed 12s+ right after landing).
  const stub = http.createServer((req, res) => {
    if (req.url === "/api/chat" && req.method === "POST") {
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/x-ndjson" });
        res.end('{"message":{"content":"SLOW25_OK"},"done":false}\n{"done":true}\n');
      }, 25_000);
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise<void>((resolve) => stub.listen(11435, "127.0.0.1", resolve));
  try {
    await register(page, "Clock Tester");
    await createRoom(page, "Clock Room");
    await page.getByRole("button", { name: "Add helper" }).first().click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("Slow");
    await page.getByPlaceholder("What should this helper help with?").fill("Test assistant");
    await page.getByRole("button", { name: /Advanced settings/ }).click();
    await page.locator('select[name="provider"]').selectOption("ollama");
    await page.locator('input[name="model"]').fill("slow25");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByRole("button", { name: /Slow/ }).first()).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 10_000));
      await route.continue();
    });
    await page.getByPlaceholder(/Share a thought/).fill("@Slow reply slowly");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]").filter({ hasText: "reply slowly" }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    // The POST was held 10s: with the old click-time clock the card
    // would read 12s+ now; with the clock restarted at landing it
    // reads 0-4s.
    await page.waitForTimeout(2500);
    const card = page.locator(".agent-run-card").first();
    await expect(card).toBeVisible();
    // The pill renders "Thinking12s" with no space between the word
    // and the number.
    await expect(card).toContainText(/Thinking[0-4]s/);
    await page.unroute("**/groups/*/messages");
    const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "SLOW25_OK" }).first();
    await expect(agentArticle).toBeVisible({ timeout: 60000 });
  } finally {
    await new Promise<void>((resolve) => stub.close(() => resolve()));
  }
});

test("the Translate menu item is hidden without a real helper and appears with one", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Translate Tester");
  await createRoom(page, "Translate Room");
  await sendMessage(page, "translate me please");
  const first = page.locator("article[data-message-id]").filter({ hasText: "translate me please" }).first();
  await first.hover();
  await first.getByRole("button", { name: "More actions" }).click();
  // No helper at all yet: there is nothing that can translate, so the
  // item is not offered instead of failing with an error banner.
  await expect(first.getByRole("button", { name: "Translate" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Add a non-mock helper (Ollama provider; no live Ollama is needed to
  // offer the menu item) and the Translate entry appears.
  await page.getByRole("button", { name: "Add helper" }).first().click();
  await page.getByPlaceholder("Name, e.g. Planner").fill("Ollie");
  await page.getByPlaceholder("What should this helper help with?").fill("Test assistant");
  await page.getByRole("button", { name: /Advanced settings/ }).click();
  await page.locator('select[name="provider"]').selectOption("ollama");
  await expect(page.locator('input[name="model"]')).toHaveValue("qwen3:1.7b");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByRole("button", { name: /Ollie/ }).first()).toBeVisible();
  await sendMessage(page, "translate me now");
  const second = page.locator("article[data-message-id]").filter({ hasText: "translate me now" }).first();
  await second.hover();
  await second.getByRole("button", { name: "More actions" }).click();
  await expect(second.getByRole("button", { name: "Translate" })).toBeVisible();
});

test("a feedback rating shows a checkmark in the menu and survives reload", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Feedback Tester");
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();
  // Wait for the mock helper chip: sending @ before ctx.agents loads
  // silently drops the mention.
  await expect(page.getByRole("button", { name: /Planner/ }).first()).toBeVisible();
  await page.getByPlaceholder(/Share a thought/).fill("@Planner Reply with exactly: FEEDBACK_PROBE");
  await page.getByRole("button", { name: "Send" }).click();
  const agentArticle = page.locator('article[data-sender-type="agent"]').filter({ hasText: "FEEDBACK_PROBE" }).first();
  await expect(agentArticle).toBeVisible({ timeout: 60000 });
  // Hold the 2s poll's message GETs: without this the poll could refresh
  // the list from the server between voting and reopening the menu, and
  // the checkmark below would prove nothing about the local update.
  await page.route("**/groups/*/messages", async (route) => {
    if (route.request().method() === "GET") await new Promise((r) => setTimeout(r, 10000));
    await route.continue();
  });
  await agentArticle.hover();
  await agentArticle.getByRole("button", { name: "More actions" }).click();
  await agentArticle.getByRole("button", { name: "Helpful", exact: true }).click();
  // Reopen: the vote is checkmarked, the other option is not. The 3s
  // timeout is deliberate: the poll is held for 10s, so a checkmark here
  // can only come from the local update after the vote POST — with the
  // default 15s expect timeout a held poll would eventually resolve and
  // mask a missing local update.
  await agentArticle.hover();
  await agentArticle.getByRole("button", { name: "More actions" }).click();
  await expect(agentArticle.getByRole("button", { name: "✓ Helpful", exact: true })).toBeVisible({ timeout: 3000 });
  await expect(agentArticle.getByRole("button", { name: "Not helpful", exact: true })).toBeVisible({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await page.unroute("**/groups/*/messages");
  // The rating is stored server-side: it is still checkmarked after reload.
  await page.reload();
  const reloaded = page.locator('article[data-sender-type="agent"]').filter({ hasText: "FEEDBACK_PROBE" }).first();
  await expect(reloaded).toBeVisible({ timeout: 60000 });
  await reloaded.hover();
  await reloaded.getByRole("button", { name: "More actions" }).click();
  await expect(reloaded.getByRole("button", { name: "✓ Helpful", exact: true })).toBeVisible();
  // Re-voting switches the checkmark.
  await reloaded.getByRole("button", { name: "Not helpful", exact: true }).click();
  await reloaded.hover();
  await reloaded.getByRole("button", { name: "More actions" }).click();
  await expect(reloaded.getByRole("button", { name: "✓ Not helpful", exact: true })).toBeVisible();
  await expect(reloaded.getByRole("button", { name: "Helpful", exact: true })).toBeVisible();
});

test("selecting the same file twice in a private message uploads it twice", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r9-dmd-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Dup Member", memberEmail);
    await register(owner, "DM Dup Owner", `r9-dmd-owner-${unique}@example.com`);
    await createRoom(owner, "DM Dup Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Dup Room")).toBeVisible();
    const dialog = await openDM(owner);
    const fileInput = dialog.locator('input[type="file"]');
    await fileInput.setInputFiles({ name: "dm-dup.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(dialog.getByText("📎 dm-dup.png", { exact: true })).toBeVisible();
    // The fix clears the input value after each pick. Without it the value
    // stays "C:\fakepath\dm-dup.png", and the browser fires no change event
    // when the user picks the same file again in the file picker.
    await expect.poll(async () => fileInput.evaluate((el) => (el as HTMLInputElement).value)).toBe("");
    await dialog.getByPlaceholder("Write a private message").fill("dm first dup");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByText("dm first dup")).toHaveCount(1);
    await expect(dialog.getByRole("button", { name: /Preview image/ })).toBeVisible();
    await fileInput.setInputFiles({ name: "dm-dup.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(dialog.getByText("📎 dm-dup.png", { exact: true })).toBeVisible();
    await expect.poll(async () => fileInput.evaluate((el) => (el as HTMLInputElement).value)).toBe("");
    await dialog.getByPlaceholder("Write a private message").fill("dm second dup");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByText("dm second dup")).toHaveCount(1);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the notifications panel never covers its own bell toggle", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Bell Panel Tester");
  await createRoom(page, "Bell Panel Room");
  // At 768/1024px the header wraps taller and the bell sits below the
  // panel's old top-20 (80px), so the open panel covered the bell and
  // only Escape could close it. At every width the bell must stay
  // clickable while the panel is open, and clicking it closes the panel.
  for (const width of [768, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const bell = page.getByRole("button", { name: "Notifications" });
    await expect(bell).toBeVisible();
    await bell.click();
    await expect(page.locator(".floating-panel")).toBeVisible();
    const hit = await bell.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top ? (top as HTMLElement).closest('button[aria-label="Notifications"]') !== null : false;
    });
    expect(hit).toBe(true);
    await bell.click();
    await expect(page.locator(".floating-panel")).toHaveCount(0);
  }
});

test("a provider error shows Chinese in zh mode instead of raw English", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Error L10n Tester");
  await createRoom(page, "Error L10n Room");
  await page.getByRole("button", { name: "Add helper" }).first().click();
  await page.getByPlaceholder("Name, e.g. Planner").fill("Ollie");
  await page.getByPlaceholder("What should this helper help with?").fill("Test assistant");
  await page.getByRole("button", { name: /Advanced settings/ }).click();
  await page.locator('select[name="provider"]').selectOption("ollama");
  await page.locator('input[name="model"]').fill("qwen3:99b-nonexistent");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByRole("button", { name: /Ollie/ }).first()).toBeVisible();
  // Switch to Chinese via the room ••• menu, then trigger the failure.
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "中文" }).click();
  await expect(page.getByPlaceholder(/分享一个想法/)).toBeVisible();
  await page.getByPlaceholder(/分享一个想法/).fill("@Ollie say hi");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  const error = page.locator(".agent-run-error").first();
  await expect(error).toBeVisible({ timeout: 60000 });
  await expect(error).toContainText("无法连接 Ollama");
  await expect(error).not.toContainText("Cannot reach Ollama");
});

test("a mention notification preview is Chinese in zh mode", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r9-notif-member-${unique}@example.com`;
  const memberContext = await browser.newContext();
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(member, "Notif Zh Member", memberEmail);
    await register(owner, "Notif Zh Owner", `r9-notif-owner-${unique}@example.com`);
    await createRoom(owner, "Notif Zh Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Notif Zh Room")).toBeVisible();
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.getByRole("button", { name: "中文" }).click();
    await expect(member.getByPlaceholder(/分享一个想法/)).toBeVisible();
    await owner.getByPlaceholder(/Share a thought/).fill("@Notif Zh Member 你好，请看这条");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "你好，请看这条" }).first()).toBeVisible();
    const bell = member.getByRole("button", { name: "通知" });
    await expect(bell).toBeVisible();
    await bell.click();
    await expect(member.locator(".floating-panel")).toBeVisible();
    const item = member.locator(".floating-panel").filter({ hasText: "提到了你" }).first();
    await expect(item).toBeVisible({ timeout: 30000 });
    await expect(member.locator(".floating-panel")).not.toContainText("mentioned you");
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("pressing Escape closes the Highlights panel", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Highlights Escape Tester");
  await createRoom(page, "Highlights Escape Room");
  await sendMessage(page, "HIGHLIGHT ESCAPE TARGET");
  const target = page.locator("article[data-message-id]").filter({ hasText: "HIGHLIGHT ESCAPE TARGET" }).first();
  await target.hover();
  await target.getByRole("button", { name: "More actions" }).click();
  await target.getByRole("button", { name: "Pin message" }).click();
  await page.getByRole("button", { name: "Highlights", exact: true }).click();
  await expect(page.locator(".floating-panel")).toBeVisible();
  await expect(page.locator(".floating-panel").filter({ hasText: "HIGHLIGHT ESCAPE TARGET" }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".floating-panel")).toHaveCount(0);
});

test("an uploading attachment shows an Uploading hint while Send is disabled", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Upload Hint Tester");
  await createRoom(page, "Upload Hint Room");
  await page.route("**/attachments", async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue();
  });
  // Send only exists with text in the composer (mic/Send share one slot
  // since the 2026-11-08 rework), so type first — the disabled/enabled
  // assertions below need the button to exist.
  await page.getByPlaceholder(/Share a thought/).fill("upload hint message");
  await page.locator('input[type="file"]').setInputFiles({ name: "race-hint.png", buffer: tinyPng, mimeType: "image/png" });
  // While the upload is held, the user gets a visible hint instead of a
  // silently greyed-out Send button (round 9 round 3).
  await expect(page.getByText("Uploading…", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await expect(page.getByText("📎 race-hint.png", { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(page.getByText("Uploading…", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
  await page.unroute("**/attachments");
  await page.getByPlaceholder(/Share a thought/).fill("upload hint message");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("article[data-message-id]").filter({ hasText: "upload hint message" }).first()).toBeVisible();
});

test("an uploading attachment shows an Uploading hint in a private message", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r9-dmhint-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Hint Member", memberEmail);
    await register(owner, "DM Hint Owner", `r9-dmhint-owner-${unique}@example.com`);
    await createRoom(owner, "DM Hint Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Hint Room")).toBeVisible();
    const dialog = await openDM(owner);
    await owner.route("**/attachments", async (route) => {
      await new Promise((r) => setTimeout(r, 3000));
      await route.continue();
    });
    await dialog.locator('input[type="file"]').setInputFiles({ name: "dm-hint.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(dialog.getByText("Uploading…", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await expect(dialog.getByText("📎 dm-hint.png", { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(dialog.getByText("Uploading…", { exact: true })).toHaveCount(0);
    await owner.unroute("**/attachments");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("registering with an expired invitation link shows an error instead of silent limbo", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const guestEmail = `r9-exp-guest-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "Exp Owner", `r9-exp-owner-${unique}@example.com`);
    await createRoom(owner, "Exp Room");
    const inviteUrl = await inviteByEmail(owner, guestEmail);
    // Expire the invite directly in the E2E database (there is no API
    // to shorten an invite's life): the registration must then fail
    // loudly instead of landing the new user with no rooms and no
    // explanation (round 9 round 5).
    execSync(`sqlite3 /tmp/commonroom-e2e.db "UPDATE registration_invites SET expires_at='2026-11-01 00:00:00' WHERE email='${guestEmail}'"`);
    const guestContext = await browser.newContext();
    const guest = await guestContext.newPage();
    try {
      await register(guest, "Exp Guest", guestEmail, inviteUrl);
      await expect(guest.locator(".app-error")).toContainText("Invitation is invalid or expired", { timeout: 15000 });
      await expect(guest.locator("aside").getByRole("button", { name: "Exp Room" })).toHaveCount(0);
    } finally {
      await guestContext.close();
    }
  } finally {
    await ownerContext.close();
  }
});

test("inviting someone who is already a member says so instead of minting a duplicate invite", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r9-already-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Already Member", memberEmail);
    await register(owner, "Already Owner", `r9-already-owner-${unique}@example.com`);
    await createRoom(owner, "Already Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Already Room")).toBeVisible();
    // The member is in the room now. Inviting the same email again must
    // say so in the dialog (round 9 round 5) instead of adding a
    // pending row and a fresh link.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(owner.getByText(`${memberEmail} is already a member of this room.`)).toBeVisible();
    await expect(owner.locator("text=/\\?invite=/")).toHaveCount(0);
    await expect(owner.getByText("Pending invitations")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("retrying a failed generation does not add a duplicate user message", async ({ page }) => {
  test.setTimeout(300_000);
  await register(page, "Retry Tester");
  await createRoom(page, "Retry Room");
  // An Ollama helper with a model that cannot exist: the generation
  // fails fast ("Cannot reach Ollama") with no live Ollama needed.
  await page.getByRole("button", { name: "Add helper" }).first().click();
  await page.getByPlaceholder("Name, e.g. Planner").fill("BadModel");
  await page.getByPlaceholder("What should this helper help with?").fill("Test assistant");
  await page.getByRole("button", { name: /Advanced settings/ }).click();
  await page.locator('select[name="provider"]').selectOption("ollama");
  await page.locator('input[name="model"]').fill("no-such-model-xyz");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByRole("button", { name: /BadModel/ }).first()).toBeVisible();
  await page.getByPlaceholder(/Share a thought/).fill("@BadModel hello retry probe");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const article = page.locator("article[data-message-id]").filter({ hasText: "hello retry probe" }).first();
  await expect(article).toBeVisible({ timeout: 30000 });
  const card = page.locator(".agent-run-card").first();
  await expect(card.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: 15000 });
  const countMessages = () => page.locator("article[data-message-id]").count();
  expect(await countMessages()).toBe(1);
  for (let i = 0; i < 2; i++) {
    const retryResponse = page.waitForResponse((r) => r.url().includes("/retry") && r.request().method() === "POST");
    await card.getByRole("button", { name: "Retry" }).click();
    await retryResponse;
    await expect(card.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: 15000 });
    // No duplicate "@BadModel Please retry…" user message was posted.
    expect(await countMessages()).toBe(1);
    // The Failed card keeps its start timestamp on every retry.
    await expect(card).toContainText(/\d{1,2}:\d{2}/);
  }
});

test("a pinned message shows a pin marker in the message list", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Pin Marker Tester");
  await createRoom(page, "Pin Marker Room");
  await sendMessage(page, "PIN MARKER PROBE");
  const article = page.locator("article[data-message-id]").filter({ hasText: "PIN MARKER PROBE" }).first();
  await expect(article).toBeVisible();
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await article.getByRole("button", { name: "Pin message" }).click();
  await expect(article.locator('span[aria-label="Pinned"]')).toBeVisible();
  // Unpin removes the marker.
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await article.getByRole("button", { name: "Unpin message" }).click();
  await expect(article.locator('span[aria-label="Pinned"]')).toHaveCount(0);
});

test("a failing poll does not clobber the offline-saved banner", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(300_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await register(page, "Banner Tester");
    await createRoom(page, "Banner Room");
    // Go offline and send: the POST fails, the message is queued on
    // this device and the "Saved on this device…" confirmation shows.
    // (sendMessage waits for the article, which never appears offline,
    // so fill + Send directly.)
    await ctx.setOffline(true);
    await page.getByPlaceholder(/Share a thought/).fill("BANNER QUEUE PROBE");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const bannerAt = async () =>
      (await page.evaluate(() => document.querySelector(".app-error")?.textContent ?? null)) as string | null;
    await expect.poll(bannerAt, { timeout: 15000 }).toContain("Saved on this device");
    // Back online, but the poll's messages GET now fails (route abort):
    // the 2s refresh must NOT overwrite the saved confirmation with a
    // generic "Failed to fetch" (round 9 round 7: it used to flap
    // between three texts during an outage). Register the route while
    // still offline so no poll can succeed in between.
    await page.route("**/groups/*/messages*", async (route) => {
      if (route.request().method() === "GET") await route.abort();
      else await route.continue();
    });
    await ctx.setOffline(false);
    // Three poll cycles: the banner must stay the saved confirmation
    // the whole time, never "Failed to fetch".
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(500);
      const b = (await bannerAt()) || "";
      expect(b).toContain("Saved on this device");
      expect(b).not.toContain("Failed to fetch");
    }
    // Unblock the poll: the next successful refresh clears the banner
    // and flushes the queued message into the room.
    await page.unroute("**/groups/*/messages*");
    await expect.poll(bannerAt, { timeout: 15000 }).toBeFalsy();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "BANNER QUEUE PROBE" }).first()).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the Room summary menu item is hidden without a real helper and appears with one", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Summary Tester");
  await createRoom(page, "Summary Room");
  await page.getByRole("button", { name: "More room actions" }).click();
  // No helper at all yet: both summary entries are hidden (their
  // endpoints would 503 — "Reduce noise" used to stay visible with any
  // helper, mock included, but a mock-only room got the mock's prompt
  // echo instead of a summary; round 9 round 9). The digest needs no
  // helper, so it stays visible.
  await expect(page.getByRole("button", { name: "Room summary" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reduce noise" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Today digest" })).toBeVisible();
  await page.getByRole("button", { name: "More room actions" }).click();
  // Add a non-mock helper (Ollama provider; no live Ollama is needed
  // to offer the menu item) and the Room summary entry appears.
  await page.getByRole("button", { name: "Add helper" }).first().click();
  await page.getByPlaceholder("Name, e.g. Planner").fill("Ollie");
  await page.getByPlaceholder("What should this helper help with?").fill("Test assistant");
  await page.getByRole("button", { name: /Advanced settings/ }).click();
  await page.locator('select[name="provider"]').selectOption("ollama");
  await expect(page.locator('input[name="model"]')).toHaveValue("qwen3:1.7b");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByRole("button", { name: /Ollie/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "More room actions" }).click();
  await expect(page.getByRole("button", { name: "Room summary" })).toBeVisible();
});

test("the plan suggestion chip is named for what it does", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Chip Tester");
  await createRoom(page, "Chip Room");
  // Switch to zh: the chip title comes from the backend and is
  // translated through the frontend dict, so zh exercises both halves
  // of the rename (round 9 round 7: "Turn this into a plan" promised
  // a plan in the Plans panel, but the chip only drafts a prompt).
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "中文" }).click();
  await page.getByRole("button", { name: "快捷建议" }).click();
  await expect(page.getByRole("button", { name: "问下一步建议" })).toBeVisible();
  await expect(page.getByRole("button", { name: "做成计划" })).toHaveCount(0);
  await page.getByRole("button", { name: "问下一步建议" }).click();
  // The chip still fills the composer with the same prompt — only the
  // title changed, not what it drafts.
  await expect(page.getByPlaceholder(/分享一个想法/)).toHaveValue("把最近的讨论变成三条切实可行的下一步。");
});

test("during a server outage the banner stays on the saved confirmation instead of flapping", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(300_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  // Restart helper: relaunch the E2E API with the EXACT environment
  // the webServer gave it (ENVIRONMENT=test, the test JWT_SECRET,
  // CORS_ORIGINS, DATABASE_URL, PYTHONPATH), read out of
  // playwright.config.ts — only the `rm -f /tmp/commonroom-e2e.db`
  // prefix is dropped, because the DB holds this test's room. A
  // hand-written restart (DATABASE_URL + PYTHONPATH only) runs with
  // the default JWT secret, so every pre-restart session 401s and the
  // queued message never flushes (round 9 round 7: T22 failed on
  // exactly that — the page token verifies against the webServer API's
  // secret but not the default one).
  // NOTE: this process is not Playwright's webServer child, so it
  // survives the run: locally, kill any uvicorn on 8100 before the
  // next `playwright test` (else the webServer fails to start with
  // "already used"). On CI the runner is ephemeral, so it is harmless.
  const restartApi = () => {
    const config = fs.readFileSync(path.join(process.cwd(), "playwright.config.ts"), "utf8");
    const command = config.match(/command:\s*"([^"]+)"/)?.[1] ?? "";
    if (!command.includes("uvicorn commonroom.main:app")) throw new Error("API webServer command not found in playwright.config.ts");
    const withoutRm = command.split("&&").slice(1).join("&&").trim();
    execSync(`nohup ${withoutRm} > /tmp/r9t22-api.log 2>&1 &`, {
      // The webServer runs the API from the project root (two levels
      // up from apps/web, same as its `cwd: "../.."`): one level up
      // is only apps/, where .venv does not exist, so alembic fails
      // with 127 and the && chain never reaches uvicorn.
      cwd: path.resolve(process.cwd(), "../.."),
      stdio: "ignore",
    });
  };
  const waitForHealth = async (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      const ok = await new Promise<boolean>((resolve) => {
        const req = http.get("http://127.0.0.1:8100/health", (res) => { res.resume(); resolve(res.statusCode === 200); });
        req.on("error", () => resolve(false));
        req.setTimeout(2000, () => { req.destroy(); resolve(false); });
      });
      if (ok) return true;
      await page.waitForTimeout(1000);
    }
    return false;
  };
  const bannerAt = async () =>
    (await page.evaluate(() => document.querySelector(".app-error")?.textContent ?? null)) as string | null;
  try {
    await register(page, "Outage Tester");
    await createRoom(page, "Outage Room");
    await sendMessage(page, "OUTAGE BASELINE");
    // Kill the API by the pid holding port 8100. Neither pkill -f nor
    // the first `ps` match works: the webServer spawns uvicorn through
    // a `sh -c` wrapper whose own command line contains the pattern,
    // so a naive ps+grep returns the wrapper — killing it leaves the
    // API running and no banner ever appears (first T22 run).
        // `ss` is Linux-only; on macOS (the self-hosted runner) find the
        // listener with lsof instead — it returns the pid holding the
        // socket itself, so no `sh -c` wrapper confusion.
        const pid = (
                process.platform === "darwin"
                  ? execSync("lsof -ti:8100 2>/dev/null | head -1")
                  : execSync("ss -ltnp 2>/dev/null | grep ':8100' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2")
              ).toString().trim();
        expect(pid).toMatch(/^\d+$/);
    execSync(`kill ${pid}`);
    // The banner settles on the WS-interrupted state within a few
    // seconds; from then on the 2s poll must not flip it back to a
    // generic "Failed to fetch".
    await expect.poll(bannerAt, { timeout: 20000 }).toContain("Realtime connection interrupted");
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(500);
      const b = (await bannerAt()) || "";
      expect(b).toContain("Realtime connection interrupted");
      expect(b).not.toContain("Failed to fetch");
    }
    // Send while down: the message is queued and the banner becomes
    // the saved confirmation — and must STAY it (no flip to the WS
    // state on the next reconnect attempt, no flip to "Failed to
    // fetch" on the next poll).
    await page.getByPlaceholder(/Share a thought/).fill("OUTAGE QUEUED MSG");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect.poll(bannerAt, { timeout: 15000 }).toContain("Saved on this device");
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(500);
      const b = (await bannerAt()) || "";
      expect(b).toContain("Saved on this device");
    }
  } finally {
    // Always bring the API back: the E2E webServer does not restart a
    // process a test kills, and every later spec would fail. Wait a
    // beat for the killed process to release the port first.
    await page.waitForTimeout(2000);
    restartApi();
    if (!(await waitForHealth(30))) {
      restartApi();
      await waitForHealth(30);
    }
  }
  // After the restart the queued message flushes and the banner clears.
  await expect(page.locator("article[data-message-id]").filter({ hasText: "OUTAGE QUEUED MSG" }).first()).toBeVisible({ timeout: 60000 });
  await expect.poll(bannerAt, { timeout: 15000 }).toBeFalsy();
  await ctx.close();
});

test("an offline voice take is queued and sent after reconnect (round 9 round 8)", async ({ page, context }) => {
  test.setTimeout(180_000);
  await register(page, "Voice Offline Tester");
  await createRoom(page, "Voice Offline Room");
  const recordButton = page.locator('button[title="Record voice"]');
  // Baseline: one voice message sent while online.
  await recordButton.click();
  await expect(page.locator(".recording-active")).toHaveCount(1);
  await page.waitForTimeout(2500);
  await recordButton.click();
  await expect(page.locator("article[data-message-id]")).toHaveCount(1, { timeout: 30000 });
  // Go offline and record another take: before the fix it vanished
  // silently (generic "Failed to fetch", queue length 0, never sent).
  await context.setOffline(true);
  await recordButton.click();
  await expect(page.locator(".recording-active")).toHaveCount(1);
  await page.waitForTimeout(2500);
  await recordButton.click();
  await expect(page.locator(".app-error")).toContainText("Saved on this device", { timeout: 15000 });
  const queued = await page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length);
  expect(queued).toBe(1);
  await expect(page.locator("article[data-message-id]")).toHaveCount(1);
  // Back online: the queued take uploads its audio and lands as a
  // voice message, the queue drains, and the banner clears.
  await context.setOffline(false);
  await expect(page.locator("article[data-message-id]")).toHaveCount(2, { timeout: 60000 });
  const drained = await page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length);
  expect(drained).toBe(0);
  // The banner is gone entirely once the flush succeeds, so assert on
  // its text via evaluate: not.toContainText on a missing .app-error
  // waits for the element to appear instead of passing.
  const bannerHasSaved = () => page.evaluate(() => document.querySelector(".app-error")?.textContent?.includes("Saved on this device") ?? false);
  await expect.poll(bannerHasSaved, { timeout: 15000 }).toBe(false);
});

test("the realtime-interrupted banner is Chinese in zh mode (round 9 round 8)", async ({ page, context }) => {
  test.setTimeout(180_000);
  await register(page, "WS Banner Zh Tester");
  await createRoom(page, "WS Banner Zh Room");
  // Switch to Chinese via the room ••• menu.
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "中文" }).click();
  await expect(page.getByPlaceholder(/分享一个想法/)).toBeVisible();
  // Kill the network: the 30s heartbeat notices the dead socket and
  // shows the banner within ~45s. Before the fix the banner was the
  // English original even in zh mode.
  await context.setOffline(true);
  await expect(page.locator(".app-error")).toContainText("实时连接已中断", { timeout: 90000 });
  await expect(page.locator(".app-error")).not.toContainText("Realtime connection interrupted", { timeout: 15000 });
  await context.setOffline(false);
});

test("Reduce noise is hidden with mock-only helpers and appears with a real one (round 9 round 9)", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Noise Gate Tester");
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();
  // The demo room's helpers (Planner, Critic) are both mock: neither
  // summary entry is offered. Before the fix, Reduce noise was shown
  // and returned the mock's prompt echo truncated mid-word instead of
  // a summary.
  await expect(page.getByRole("button", { name: /Planner/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "More room actions" }).click();
  await expect(page.getByRole("button", { name: "Room summary" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reduce noise" })).toHaveCount(0);
  await page.getByRole("button", { name: "More room actions" }).click();
  // Adding a real (Ollama) helper reveals both entries.
  await page.getByRole("button", { name: "Add helper" }).first().click();
  await page.getByPlaceholder("Name, e.g. Planner").fill("Ollie");
  await page.getByPlaceholder("What should this helper help with?").fill("Test assistant");
  await page.getByRole("button", { name: /Advanced settings/ }).click();
  await page.locator('select[name="provider"]').selectOption("ollama");
  await page.locator('input[name="model"]').fill("qwen3:99b-nonexistent");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByRole("button", { name: /Ollie/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "More room actions" }).click();
  await expect(page.getByRole("button", { name: "Room summary" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reduce noise" })).toBeVisible();
});

test("a search with more than 500 matches says so instead of silently truncating (round 9 round 9)", async ({ page, browser }) => {
  test.setTimeout(600_000);
  await register(page, "Cap Hint Owner");
  await createRoom(page, "Cap Hint Room");
  const gid = await page.evaluate(async () => {
    const r = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
    const groups = await r.json();
    return (groups as any[]).find((x) => x.name === "Cap Hint Room").id;
  });
  // Seed 513 messages sharing one token. Room messages are rate-limited
  // to 60/min per user (main.py), so 9 bulk users post 57 each — the
  // same shape as the round 9 probe's B4 room.
  const bulkCtx = await browser.newContext();
  const bulkPage = await bulkCtx.newPage();
  await bulkPage.goto("/");
  for (let u = 0; u < 9; u++) {
    const email = `r9cap-u${u}-${Date.now()}@example.com`;
    const inv = await page.evaluate(async ({ gid, email }: any) => {
      const r = await fetch(`http://127.0.0.1:8100/groups/${gid}/members`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      return { status: r.status, json: await r.json() };
    }, { gid, email });
    expect(inv.status).toBe(200);
    const reg = await bulkPage.evaluate(async ({ email, u }: any) => {
      const res = await fetch("http://127.0.0.1:8100/auth/register", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ display_name: `Bulk ${u}`, email, password: "safe-password-123", accept_terms: true }) });
      return { status: res.status, text: await res.text() };
    }, { email, u });
    expect(reg.status, `register bulk ${u}: ${reg.text}`).toBe(200);
    const acc = await bulkPage.evaluate(async ({ token }: any) => {
      const res = await fetch("http://127.0.0.1:8100/groups/invites/accept", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ invite_token: token }) });
      return { status: res.status, text: await res.text() };
    }, { token: inv.json.invite_token });
    expect(acc.status, `accept bulk ${u}: ${acc.text}`).toBe(200);
    const res = await bulkPage.evaluate(async ({ gid, u }: any) => {
      let ok = 0, fail = 0;
      for (let i = 1; i <= 57; i++) {
        const r = await fetch(`http://127.0.0.1:8100/groups/${gid}/messages`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: `cap filler R9CAP-u${u}-${String(i).padStart(2, "0")}` }) });
        if (r.status === 201) ok++; else fail++;
      }
      return { ok, fail };
    }, { gid, u });
    expect(res.fail).toBe(0);
  }
  await bulkCtx.close();
  await page.reload();
  await expect(page.locator("header").getByText("Cap Hint Room")).toBeVisible({ timeout: 30000 });
  // 513 matches, but the list caps at 500 — before the fix the oldest
  // 13 were dropped with no hint at all.
  await page.locator(".room-search").fill("R9CAP");
  await expect.poll(async () => page.locator("article[data-message-id]").count(), { timeout: 30000 }).toBe(500);
  await expect(page.getByText("Showing the first 500 matches")).toBeVisible();
});

test("a multi-word search matches messages containing every word (round 9 round 9)", async ({ page }) => {
  await register(page, "Search AND");
  await createRoom(page, "Search AND Room");
  await sendMessage(page, "周六聚餐去公园");
  await sendMessage(page, "周日去爬山");
  // Before the fix a spaced query was one literal substring and matched
  // nothing; now each word must match (AND). The B-probe caught the
  // stale expectation: "周六 聚餐" used to return 0.
  await page.locator(".room-search").fill("周六 聚餐");
  await expect.poll(async () => page.locator("article[data-message-id]").count(), { timeout: 30000 }).toBe(1);
  await expect(page.locator("article[data-message-id]").first()).toContainText("周六聚餐去公园");
  await page.locator(".room-search").fill("周六 爬山");
  await expect.poll(async () => page.locator("article[data-message-id]").count(), { timeout: 30000 }).toBe(0);
});

test("an event reminder fires a notification one minute before the event (round 9 C probe)", async ({ browser }) => {
  test.setTimeout(300_000);
  const context = await browser.newContext();
  await context.addInitScript(() => {
    (window as any).__firedNotifications = [];
    class StubNotification {
      static permission = "granted";
      constructor(title: string, opts: any) {
        (window as any).__firedNotifications.push({ title, body: opts?.body, tag: opts?.tag });
      }
    }
    (window as any).Notification = StubNotification;
  });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Reminder Timer");
  await createRoom(page, "Reminder Timer Room");
  const gid = await page.evaluate(async () => {
    const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
    const groups = await res.json();
    return groups[0].id;
  });
  const soon = new Date(Date.now() + 75_000).toISOString();
  const created = await page.evaluate(async ({ gid, soon }: any) => {
    const res = await fetch(`http://127.0.0.1:8100/groups/${gid}/events`, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "P9 reminder event", starts_at: soon, reminder_minutes: 1 }),
    });
    return { status: res.status };
  }, { gid, soon });
  expect(created.status).toBe(201);
  // The event reaches the panel through the 2s poll, i.e. ctx.events
  // carries it — the same data the reminder effect reads.
  await page.locator(".context nav").getByRole("button", { name: "Events" }).click();
  await expect(page.getByText("P9 reminder event")).toBeVisible({ timeout: 15000 });
  // Fire time is ~15s after creation; wait it out. Before the fix the
  // timer never fired: the server returns starts_at with no offset
  // (sqlite drops tzinfo) and `new Date` read it as local time, pushing
  // fireAt ~8h out in a US browser. parseServerTime reads a missing
  // offset as UTC.
  await page.waitForTimeout(30000);
  const fired = await page.evaluate(() => (window as any).__firedNotifications || []);
  expect(fired.length).toBe(1);
  // Round 10 round 3: the notification body carries the event title now.
  expect(fired[0].body).toBe("Event reminder: P9 reminder event");
  await context.close();
});
