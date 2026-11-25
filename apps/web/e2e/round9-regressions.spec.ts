import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execSync } from "node:child_process";
import { devices, expect, test, type Browser, type Locator, type Page } from "@playwright/test";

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
  await pointApiAtStub(stub);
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
    await restoreApi();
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

// pid of the process listening on the E2E API port. `ss` does not
// exist on macOS; `lsof -ti` is the equivalent there — restricted
// to LISTEN sockets so a browser connection to the API is not
// mistaken for the server (round 9: CI on the Mac runner got an
// empty pid from `ss`).
function apiPid(): string {
  if (process.platform === "darwin") {
    return execSync("lsof -tiTCP:8100 -sTCP:LISTEN 2>/dev/null | head -1").toString().trim();
  }
  return execSync("ss -ltnp 2>/dev/null | grep ':8100' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2").toString().trim();
}

// Kill the E2E API and wait until :8100 is really free. A plain
// `kill` + fixed sleep is not enough: uvicorn shuts down
// gracefully and can hold the port for up to its 30s grace while
// the browser's WebSocket drains, so a replacement launched too
// early fails to bind and exits — while /health can still answer
// from the dying process, which makes the failed restart look
// successful and the test run against the OLD API (default
// 127.0.0.1:11434). That is how the 180s clock tests failed on
// the Mac CI (#268/#269) while passing locally. Returns the old
// pid ("" if none was running).
async function killApi(): Promise<string> {
  const pid = apiPid();
  if (!/^\d+$/.test(pid)) return "";
  try { execSync(`kill ${pid}`, { stdio: "ignore" }); } catch { /* already gone; the port-free wait below confirms */ }
  const deadline = Date.now() + 35_000;
  while (Date.now() < deadline) {
    if (!apiPid()) return pid;
    await new Promise((r) => setTimeout(r, 500));
  }
  // Still bound after the graceful window: force-kill.
  const still = apiPid();
  if (/^\d+$/.test(still)) {
    try { execSync(`kill -9 ${still}`, { stdio: "ignore" }); } catch { /* already gone */ }
    const deadline2 = Date.now() + 10_000;
    while (Date.now() < deadline2) {
      if (!apiPid()) return pid;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error("E2E API did not release :8100 after kill");
}

// Wait for the API to answer /health AND confirm the serving
// process is not the one we just killed. Health alone is not
// proof: a dying uvicorn can still answer it while it holds
// :8100, which makes a failed restart look successful.
async function apiIsNew(oldPid: string): Promise<boolean> {
  if (!(await waitForApiHealth(30))) return false;
  if (!oldPid) return true;
  return apiPid() !== oldPid;
}

// Restart the E2E API with extra env vars (same command the
// webServer started it with, minus the `rm -f` DB reset so the
// test's room survives). The webServer does not restart a process
// a test kills, so a test that restarts the API must bring it
// back itself (see the outage test below).
function restartApiWithEnv(extraEnv: string) {
  const config = fs.readFileSync(path.join(process.cwd(), "playwright.config.ts"), "utf8");
  const command = config.match(/command:\s*"([^"]+)"/)?.[1] ?? "";
  if (!command.includes("uvicorn commonroom.main:app")) throw new Error("API webServer command not found in playwright.config.ts");
  // The command is `rm -f <db> && env ... alembic upgrade head &&
  // env ... uvicorn ...`: drop the `rm -f` reset (the DB holds the
  // test's room) and put the extra var on the `env` that runs
  // uvicorn — the first `env` only runs alembic, and a var set
  // there never reaches the API.
  const segments = command.split("&&").slice(1);
  if (extraEnv) {
    const uvIdx = segments.findIndex((s) => s.includes("uvicorn"));
    if (uvIdx === -1) throw new Error("uvicorn segment not found in API webServer command");
    let seg = segments[uvIdx].trim();
    // Drop any existing assignment of the same variable(s) first:
    // main's webServer command sets OLLAMA_BASE_URL=...:11435, and
    // a duplicate `env` assignment loses to the LAST one — so
    // prepending the stub URL in front of it silently kept the API
    // on 11435 (the dead listener on the Mac), and the clock tests
    // passed locally (the working-copy config has no such var) but
    // failed on the Mac CI. Strip, then prepend.
    for (const pair of extraEnv.split(/\s+/).filter(Boolean)) {
      const key = pair.split("=")[0];
      if (key) seg = seg.replace(new RegExp(`\\b${key}=[^\\s]+\\s*`, "g"), "");
    }
    segments[uvIdx] = seg.startsWith("env ")
      ? seg.replace(/^env /, `env ${extraEnv} `)
      : `env ${extraEnv} ${seg}`;
  }
  const withEnv = segments.join("&&").trim();
  execSync(`nohup ${withEnv} > /tmp/r9t22-api.log 2>&1 &`, {
    cwd: path.resolve(process.cwd(), "../.."),
    stdio: "ignore",
  });
}

async function waitForApiHealth(seconds: number) {
  for (let i = 0; i < seconds; i++) {
    const ok = await new Promise<boolean>((resolve) => {
      const req = http.get("http://127.0.0.1:8100/health", (res) => { res.resume(); resolve(res.statusCode === 200); });
      req.on("error", () => resolve(false));
      req.setTimeout(2000, () => { req.destroy(); resolve(false); });
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

// Point the E2E API at a stub Ollama server: the API's Ollama URL
// is fixed when its process starts (default 127.0.0.1:11434), and
// on the Mac the real Ollama already holds 11434, so a stub cannot
// bind there. Bind the stub to a free port, restart the API with
// OLLAMA_BASE_URL set to it, and leave the original API to
// restoreApi(). If the restarted API never becomes healthy, fall
// back to the original API and throw, so later specs still have
// an API to talk to.
async function pointApiAtStub(stub: http.Server) {
  const port = await new Promise<number>((resolve, reject) => {
    stub.listen(0, "127.0.0.1", () => {
      const addr = stub.address();
      if (addr && typeof addr === "object") resolve(addr.port);
      else reject(new Error("stub Ollama did not bind"));
    });
  });
  const oldPid = await killApi();
  restartApiWithEnv(`OLLAMA_BASE_URL=http://127.0.0.1:${port}`);
  if (!(await apiIsNew(oldPid))) {
    // The restart did not take (old API still serving): try once more.
    await killApi();
    restartApiWithEnv(`OLLAMA_BASE_URL=http://127.0.0.1:${port}`);
    if (!(await apiIsNew(oldPid))) {
      try { await restoreApi(); } catch { /* best effort; the throw below is the real error */ }
      throw new Error("API pointed at stub Ollama did not become healthy");
    }
  }
}

// Bring back the original E2E API (no OLLAMA_BASE_URL override).
// Always call this after pointApiAtStub, in a finally.
async function restoreApi() {
  await killApi();
  restartApiWithEnv("");
  if (!(await waitForApiHealth(30))) {
    await killApi();
    restartApiWithEnv("");
    await waitForApiHealth(30);
  }
}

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
    const pid = apiPid();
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

test("clicking a Highlight stays on the target even when a poll lands mid-scroll on iPhone 15 (round 761)", async ({ browser }: { browser: Browser }) => {
  // Round 761: the round-9 desktop Highlight-race check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA +
  // DSF 3) — the first item in the round-9 iPhone 15 sweep. Same
  // flow as desktop: pin "TARGET PINNED EARLY", send 35 fillers,
  // then 3 attempts where a poll lands ~100ms into the smooth
  // scroll — the target must stay in view and the view must not be
  // pinned at the bottom. Phone differences: register inline (the
  // welcome hero is hidden at phone widths, so the file's register
  // helper asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button.
  test.setTimeout(300_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlight Racer 15");
    await page.getByPlaceholder("Email").fill(`r761-highlight-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Highlight Race Room 15");
    await sendMessage(page, "TARGET PINNED EARLY");
    const target = page.locator("article[data-message-id]").filter({ hasText: "TARGET PINNED EARLY" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Pin message" }).click();
    for (let i = 1; i <= 35; i++) await sendMessage(page, `filler ${i}`);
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
  } finally {
    await ctx.close();
  }
});

test("sending a private message while an attachment uploads waits instead of dropping it on iPhone 15 (round 762)", async ({ browser }: { browser: Browser }) => {
  // Round 762: the round-9 desktop DM upload-race check re-checked
  // with the owner on the iPhone 15 device profile (393x852, touch
  // + mobile UA + DSF 3) and the member on desktop — the second
  // item in the round-9 iPhone 15 sweep. Same flow: hold the upload
  // POST for 2s so Enter lands mid-upload — the DM composer must
  // keep the text and send nothing until the upload lands; once
  // the 📎 chip appears, Send sends the message with the file.
  // Phone differences: the owner registers inline (the welcome
  // hero is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button. The DM dialog is
  // reached via "Room info" (the drawer starts closed below
  // 1208px) and the member row's "Message" button, then the dialog
  // waits for the "Add attachment" button to be enabled (the DM
  // thread loads asynchronously).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r762-dmu-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Upload Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Upload Owner");
    await owner.getByPlaceholder("Email").fill(`r762-dmu-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Upload Room 15");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Upload Room 15")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toHaveCount(1);
    await owner.getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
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

test("a 219-character filename uploads instead of dropping the connection on iPhone 15 (round 763)", async ({ browser }: { browser: Browser }) => {
  // Round 763: the round-9 desktop long-filename check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA +
  // DSF 3) — the third item in the round-9 iPhone 15 sweep. Same
  // flow as desktop: upload a 215-char + ".txt" name (219 chars);
  // the stored name is "<uid>-<original>" on a 255-byte
  // filesystem, so the server truncates the original to 218 bytes
  // (keeping ".txt") instead of crashing the upload. Phone
  // differences: register inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); the landing signal is the
  // sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Long Name Tester");
    await page.getByPlaceholder("Email").fill(`r763-long-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Long Name Room 15");
    const longName = "M".repeat(215) + ".txt";
    await page.locator('input[type="file"]').setInputFiles({ name: longName, buffer: Buffer.from("LONG-NAME-CONTENT"), mimeType: "text/plain" });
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
  } finally {
    await ctx.close();
  }
});

test("a Chinese filename uploads and downloads with its name intact on iPhone 15 (round 764)", async ({ browser }: { browser: Browser }) => {
  // Round 764: the round-9 desktop Chinese-filename check
  // re-checked on the iPhone 15 device profile (393x852, touch +
  // mobile UA + DSF 3) — the fourth item in the round-9 iPhone 15
  // sweep. Same flow as desktop: upload "测试文件-中文名.txt",
  // the 📎 chip shows the name, send, click the 📎 button in the
  // message, and the download's suggested filename must equal the
  // Chinese name exactly (the server's RFC 5987 Content-Disposition
  // filename*). Phone differences: register inline (the welcome
  // hero is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button. NOTE: this needs a
  // UTF-8 locale — under a POSIX locale Chromium discards every
  // non-ASCII download name as "download" (round 761); the loop
  // now runs every Playwright command with LC_ALL=C.UTF-8.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("CJK Name Tester");
    await page.getByPlaceholder("Email").fill(`r764-cjk-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "CJK Name Room 15");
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
  } finally {
    await ctx.close();
  }
});

test("a download that fails mid-flight shows an error banner on iPhone 15 (round 765)", async ({ browser }: { browser: Browser }) => {
  // Round 765: the round-9 desktop failed-download check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA +
  // DSF 3) — the fifth item in the round-9 iPhone 15 sweep. Same
  // flow as desktop: upload fail-me.txt, send, abort every
  // attachment request (the HEAD pre-check rejects), click the 📎
  // button in the message — the "Failed to fetch" banner must
  // appear. The banner is transient (the next successful 2s poll
  // clears it), so the assertion retries until it catches the
  // banner inside its ~2s lifetime. Phone differences: register
  // inline (the welcome hero is hidden at phone widths, so the
  // file's register helper asserting "Make plans together" would
  // fail); the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Download Fail Tester");
    await page.getByPlaceholder("Email").fill(`r765-dlfail-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Download Fail Room 15");
    await page.locator('input[type="file"]').setInputFiles({ name: "fail-me.txt", buffer: Buffer.from("FAIL-ME"), mimeType: "text/plain" });
    await expect(page.getByText("📎 fail-me.txt", { exact: true })).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("download fail file");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const message = page.locator("article[data-message-id]").filter({ hasText: "download fail file" }).first();
    await expect(message).toBeVisible();
    // Abort every attachment request: the HEAD pre-check rejects, so
    // without the try/catch in downloadAttachment the rejection would
    // be unhandled and no banner would appear (round 9 round 4).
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
  } finally {
    await ctx.close();
  }
});

test("a dead WebSocket is detected by heartbeat while offline on iPhone 15 (round 766)", async ({ browser }: { browser: Browser }) => {
  // Round 766: the round-9 desktop dead-WebSocket check re-checked
  // with the member on the iPhone 15 device profile (393x852, touch
  // + mobile UA + DSF 3) and the owner on desktop — the sixth item
  // in the round-9 iPhone 15 sweep. Same flow as desktop: member
  // joins, goes offline, the heartbeat (30s ping, disconnect when
  // no pong within 45s) must drive the "Realtime connection
  // interrupted" banner within ~90s; the owner sends a message
  // while the member is offline; the member comes back online and
  // the missed message must appear and the banner must clear.
  // Phone differences: the member registers inline (the welcome
  // hero is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button. The banner is the
  // signal, not the close event — over a dead network ws.close()
  // leaves the socket stuck at CLOSING (2) and the close event
  // never arrives.
  test.setTimeout(300_000);
  const unique = Date.now();
  const memberEmail = `r766-hb-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(owner, "HB Owner", `r766-hb-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("HB Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "HB Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("HB Room")).toBeVisible();
    await member.waitForTimeout(3000);
    await memberContext.setOffline(true);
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

test("the 180s fallback clock starts when the POST lands, not at click on iPhone 15 (round 767)", async ({ browser }: { browser: Browser }) => {
  // Round 767: the round-9 desktop fallback-clock check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA +
  // DSF 3) — the seventh item in the round-9 iPhone 15 sweep. Same
  // flow as desktop: a stub Ollama answers 25s late, the message
  // POST is held 10s, @-mention the helper — after the POST lands
  // the run card must read "Thinking[0-4]s" (the clock restarts
  // at landing, not at click), and the agent answer SLOW25_OK must
  // arrive. Phone differences: register inline (the welcome hero
  // is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button. The "Add helper"
  // button is reachable right after createRoom on phone (round 720
  // pattern).
  test.setTimeout(300_000);
  const stub = http.createServer((req, res) => {
    if (req.url === "/api/chat" && req.method === "POST") {
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/x-ndjson" });
        res.end('{"message":{"content":"SLOW25_OK"},"done":false}\n{"done":true}\n');
      }, 25_000);
    } else { res.writeHead(404); res.end(); }
  });
  await pointApiAtStub(stub);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Clock Tester");
    await page.getByPlaceholder("Email").fill(`r767-clock-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Clock Room 15");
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
    await restoreApi();
    await ctx.close();
    await new Promise<void>((resolve) => stub.close(() => resolve()));
  }
});

test("the Translate menu item is hidden without a real helper and appears with one on iPhone 15 (round 768)", async ({ browser }: { browser: Browser }) => {
  // Round 768: the round-9 desktop Translate-menu check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA +
  // DSF 3) — the eighth item in the round-9 iPhone 15 sweep. Same
  // flow as desktop: with no helper at all the Translate item must
  // not be offered (instead of failing with an error banner); after
  // adding a real (Ollama) helper it must appear. Phone
  // differences: register inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); the landing signal is the
  // sidebar's "New room" button. No hover is needed at phone
  // widths: the action-row buttons are opacity-50 below the md
  // breakpoint, so More actions is clickable directly (round 724
  // pattern).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Translate Tester");
    await page.getByPlaceholder("Email").fill(`r768-tr-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Translate Room 15");
    await sendMessage(page, "translate me please");
    const first = page.locator("article[data-message-id]").filter({ hasText: "translate me please" }).first();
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
    await second.getByRole("button", { name: "More actions" }).click();
    await expect(second.getByRole("button", { name: "Translate" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a feedback rating shows a checkmark in the menu and survives reload on iPhone 15 (round 769)", async ({ browser }: { browser: Browser }) => {
  // Round 769: the round-9 desktop feedback-rating check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA +
  // DSF 3) — the ninth item in the round-9 iPhone 15 sweep. Same
  // flow as desktop: in the demo room, @-mention the mock Planner
  // helper, vote Helpful on its reply — the menu must show a
  // checkmark from the local update (the 2s poll is held, so a
  // checkmark can only come from the vote POST); after reload the
  // checkmark must still be there (server-side); re-voting Not
  // helpful switches the checkmark. Phone differences: register
  // inline (the welcome hero is hidden at phone widths, so the
  // file's register helper asserting "Make plans together" would
  // fail); the landing signal is the sidebar's "New room" button.
  // The demo room is reached via the sidebar's mobile demo button
  // (.mobile-demo, "Try a shared plan"), not the desktop welcome
  // button. No hover is needed at phone widths: the action-row
  // buttons are opacity-50 below the md breakpoint, so More actions
  // is clickable directly (round 724 pattern).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Feedback Tester");
    await page.getByPlaceholder("Email").fill(`r769-fb-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator(".mobile-demo").click();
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
    await agentArticle.getByRole("button", { name: "More actions" }).click();
    await agentArticle.getByRole("button", { name: "Helpful", exact: true }).click();
    // Reopen: the vote is checkmarked, the other option is not. The 3s
    // timeout is deliberate: the poll is held for 10s, so a checkmark here
    // can only come from the local update after the vote POST — with the
    // default 15s expect timeout a held poll would eventually resolve and
    // mask a missing local update.
    await agentArticle.getByRole("button", { name: "More actions" }).click();
    await expect(agentArticle.getByRole("button", { name: "✓ Helpful", exact: true })).toBeVisible({ timeout: 3000 });
    await expect(agentArticle.getByRole("button", { name: "Not helpful", exact: true })).toBeVisible({ timeout: 3000 });
    await page.keyboard.press("Escape");
    await page.unroute("**/groups/*/messages");
    // The rating is stored server-side: it is still checkmarked after reload.
    await page.reload();
    const reloaded = page.locator('article[data-sender-type="agent"]').filter({ hasText: "FEEDBACK_PROBE" }).first();
    await expect(reloaded).toBeVisible({ timeout: 60000 });
    await reloaded.getByRole("button", { name: "More actions" }).click();
    await expect(reloaded.getByRole("button", { name: "✓ Helpful", exact: true })).toBeVisible();
    // Re-voting switches the checkmark.
    await reloaded.getByRole("button", { name: "Not helpful", exact: true }).click();
    await reloaded.getByRole("button", { name: "More actions" }).click();
    await expect(reloaded.getByRole("button", { name: "✓ Not helpful", exact: true })).toBeVisible();
    await expect(reloaded.getByRole("button", { name: "Helpful", exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("selecting the same file twice in a private message uploads it twice on iPhone 15 (round 770)", async ({ browser }: { browser: Browser }) => {
  // Round 770: the round-9 desktop DM duplicate-file check
  // re-checked with the owner on the iPhone 15 device profile
  // (393x852, touch + mobile UA + DSF 3) and the member on desktop
  // — the tenth item in the round-9 iPhone 15 sweep. Same flow as
  // desktop: pick dm-dup.png in the DM dialog, the chip appears
  // and the file input value must clear to "" (otherwise the
  // browser fires no change event when the same file is picked
  // again); send the first message, pick the same file again, send
  // the second message — both must go out with the file. Phone
  // differences: the owner registers inline (the welcome hero is
  // hidden at phone widths, so the file's register helper asserting
  // "Make plans together" would fail); the landing signal is the
  // sidebar's "New room" button. The DM dialog is reached via
  // "Room info" (the drawer starts closed below 1208px) and the
  // member row's "Message" button, then the dialog waits for the
  // "Add attachment" button to be enabled (round 762 pattern).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r770-dmd-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Dup Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Dup Owner");
    await owner.getByPlaceholder("Email").fill(`r770-dmd-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Dup Room 15");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Dup Room 15")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toHaveCount(1);
    await owner.getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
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

test("the notifications panel never covers its own bell toggle on iPhone 15 (round 771)", async ({ browser }: { browser: Browser }) => {
  // Round 771: the round-9 desktop bell-panel check re-checked on
  // the iPhone 15 device profile (393x852, touch + mobile UA +
  // DSF 3) — the eleventh item in the round-9 iPhone 15 sweep. The
  // desktop test loops over 768/1024/390/320px; this variant pins
  // the device's native 393px width with touch + mobile UA + DSF 3.
  // Same assertion: at 393px the header wraps taller and the bell
  // sits below the panel's old top-20 (80px), so the open panel
  // used to cover the bell and only Escape could close it — the
  // bell must stay clickable while the panel is open, and clicking
  // it closes the panel. Phone differences: register inline (the
  // welcome hero is hidden at phone widths, so the file's register
  // helper asserting "Make plans together" would fail); the
  // landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Bell Panel Tester");
    await page.getByPlaceholder("Email").fill(`r771-bell-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Bell Panel Room 15");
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
  } finally {
    await ctx.close();
  }
});

test("a provider error shows Chinese in zh mode instead of raw English on iPhone 15 (round 772)", async ({ browser }: { browser: Browser }) => {
  // Round 772: the round-9 desktop provider-error-l10n check
  // re-checked on the iPhone 15 device profile (393x852, touch +
  // mobile UA + DSF 3) — the twelfth item in the round-9 iPhone 15
  // sweep. Same flow as desktop: add an Ollama helper with a
  // nonexistent model, switch to Chinese via the room ⋯ menu,
  // @-mention it — the run error card must read "无法连接 Ollama",
  // never the raw English "Cannot reach Ollama". Phone
  // differences: register inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); the landing signal is the
  // sidebar's "New room" button. The ⋯ "More room actions"
  // button is the last button in the header actions row (now
  // fitting at 393px after the round 771 fix).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Error L10n Tester");
    await page.getByPlaceholder("Email").fill(`r772-err10n-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Error L10n Room 15");
    await page.getByRole("button", { name: "Add helper" }).first().click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("Ollie");
    await page.getByPlaceholder("What should this helper help with?").fill("Test assistant");
    await page.getByRole("button", { name: /Advanced settings/ }).click();
    await page.locator('select[name="provider"]').selectOption("ollama");
    await page.locator('input[name="model"]').fill("qwen3:99b-nonexistent");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByRole("button", { name: /Ollie/ }).first()).toBeVisible();
    // Switch to Chinese via the room ⋯ menu, then trigger the failure.
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "中文" }).click();
    await expect(page.getByPlaceholder(/分享一个想法/)).toBeVisible();
    await page.getByPlaceholder(/分享一个想法/).fill("@Ollie say hi");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const error = page.locator(".agent-run-error").first();
    await expect(error).toBeVisible({ timeout: 60000 });
    await expect(error).toContainText("无法连接 Ollama");
    await expect(error).not.toContainText("Cannot reach Ollama");
  } finally {
    await ctx.close();
  }
});

test("a mention notification preview is Chinese in zh mode on iPhone 15 (round 773)", async ({ browser }: { browser: Browser }) => {
  // Round 773: the round-9 desktop mention-notification-l10n check
  // re-checked with the member on the iPhone 15 device profile
  // (393x852, touch + mobile UA + DSF 3) and the owner on desktop
  // — the thirteenth item in the round-9 iPhone 15 sweep. Same flow
  // as desktop: the member switches to Chinese via the room ⋯ menu,
  // the owner @-mentions them — the member's notification panel
  // must show "提到了你", never the raw English "mentioned you".
  // Phone differences: the member registers inline (the welcome
  // hero is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button. The ⋯ "More room
  // actions" button is the last button in the header actions row
  // (now fitting at 393px after the round 771 fix); after the
  // language switch the bell's accessible name is "通知".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r773-notif-member-${unique}@example.com`;
  const memberContext = await browser.newContext({ ...devices["iPhone 15"] });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "Notif Zh Owner", `r773-notif-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif Zh Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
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

test("pressing Escape closes the Highlights panel on iPhone 15 (round 774)", async ({ browser }: { browser: Browser }) => {
  // Round 774: the round-9 desktop Escape-closes-Highlights check
  // re-checked on the iPhone 15 device profile (393x852, touch +
  // mobile UA + DSF 3) — the fourteenth item in the round-9 iPhone
  // 15 sweep. Same flow as desktop: pin "HIGHLIGHT ESCAPE TARGET",
  // open the Highlights panel, press Escape, the panel must close.
  // Phone differences: register inline (the welcome hero is hidden
  // at phone widths, so the file's register helper asserting "Make
  // plans together" would fail); the landing signal is the sidebar's
  // "New room" button. The hover before "More actions" is kept from
  // the desktop flow (round 761 proved it works in emulation).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights Escape Tester 15");
    await page.getByPlaceholder("Email").fill(`r774-highlight-escape-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Highlights Escape Room 15");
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
  } finally {
    await ctx.close();
  }
});

test("an uploading attachment shows an Uploading hint while Send is disabled on iPhone 15 (round 775)", async ({ browser }: { browser: Browser }) => {
  // Round 775: the round-9 desktop upload-hint check re-checked on
  // the iPhone 15 device profile (393x852, touch + mobile UA + DSF
  // 3) — the fifteenth item in the round-9 iPhone 15 sweep. Same
  // flow as desktop: hold the attachment POST for 3s, pick a file,
  // and while the upload is in flight the user must see a visible
  // "Uploading…" hint and a disabled Send button instead of a
  // silently greyed-out Send. Phone differences: register inline
  // (the welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Upload Hint Tester 15");
    await page.getByPlaceholder("Email").fill(`r775-upload-hint-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Upload Hint Room 15");
    await page.route("**/attachments", async (route) => {
      await new Promise((r) => setTimeout(r, 3000));
      await route.continue();
    });
    await page.getByPlaceholder(/Share a thought/).fill("upload hint message");
    await page.locator('input[type="file"]').setInputFiles({ name: "race-hint.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(page.getByText("Uploading…", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await expect(page.getByText("📎 race-hint.png", { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Uploading…", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
    await page.unroute("**/attachments");
    await page.getByPlaceholder(/Share a thought/).fill("upload hint message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "upload hint message" }).first()).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("an uploading attachment shows an Uploading hint in a private message on iPhone 15 (round 776)", async ({ browser }: { browser: Browser }) => {
  // Round 776: the round-9 desktop DM upload-hint check re-checked
  // with the owner on the iPhone 15 device profile (393x852, touch
  // + mobile UA + DSF 3) and the member on desktop — the sixteenth
  // item in the round-9 iPhone 15 sweep. Same flow as desktop: hold
  // the attachment POST for 3s, pick a file in the DM dialog, and
  // while the upload is in flight the dialog must show a visible
  // "Uploading…" hint and a disabled Send button instead of a
  // silently greyed-out Send. Phone differences: the owner
  // registers inline (the welcome hero is hidden at phone widths,
  // so the file's register helper asserting "Make plans together"
  // would fail); the landing signal is the sidebar's "New room"
  // button. The DM dialog is reached via "Room info" (the drawer
  // starts closed below 1208px) and the member row's "Message"
  // button, then the dialog waits for the "Add attachment" button
  // to be enabled (the DM thread loads asynchronously) — the round
  // 762 pattern.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r776-dmhint-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Hint Member 15", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Hint Owner 15");
    await owner.getByPlaceholder("Email").fill(`r776-dmhint-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Hint Room 15");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Hint Room 15")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toHaveCount(1);
    await owner.getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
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

test("registering with an expired invitation link shows an error instead of silent limbo on iPhone 15 (round 777)", async ({ browser }: { browser: Browser }) => {
  // Round 777: the round-9 desktop expired-invite check re-checked
  // with the guest on the iPhone 15 device profile (393x852, touch
  // + mobile UA + DSF 3) and the owner on desktop — the seventeenth
  // item in the round-9 iPhone 15 sweep. Same flow as desktop: the
  // owner invites the guest by email, the invite is expired
  // directly in the E2E database (there is no API to shorten an
  // invite's life), and the guest's registration must then fail
  // loudly — an "Invitation is invalid or expired" error — instead
  // of landing the new user with no rooms and no explanation.
  // Phone differences: the guest registers inline (the file's
  // register helper asserts "Make plans together", which is hidden
  // at phone widths — and here the registration is expected to
  // fail, so that assertion could never pass anyway). The invite
  // link auto-switches the form to register mode via the mount
  // effect, so the guest waits for the Display name field instead
  // of touching the "Need an account? Register" toggle (the same
  // hydration race the helper guards against).
  test.setTimeout(180_000);
  const unique = Date.now();
  const guestEmail = `r777-exp-guest-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "Exp Owner 15", `r777-exp-owner-${unique}@example.com`);
    await createRoom(owner, "Exp Room 15");
    const inviteUrl = await inviteByEmail(owner, guestEmail);
    execSync(`sqlite3 /tmp/commonroom-e2e.db "UPDATE registration_invites SET expires_at='2026-11-01 00:00:00' WHERE email='${guestEmail}'"`);
    const guestContext = await browser.newContext({ ...devices["iPhone 15"] });
    const guest = await guestContext.newPage();
    try {
      await guest.goto(inviteUrl);
      await expect(guest.getByPlaceholder("Display name")).toBeVisible({ timeout: 15000 });
      await guest.getByPlaceholder("Display name").fill("Exp Guest 15");
      await guest.getByPlaceholder("Email").fill(guestEmail);
      await guest.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
      await guest.getByRole("checkbox").check();
      await guest.getByRole("button", { name: "Create account" }).click();
      await expect(guest.locator(".app-error")).toContainText("Invitation is invalid or expired", { timeout: 15000 });
      await expect(guest.locator("aside").getByRole("button", { name: "Exp Room 15" })).toHaveCount(0);
    } finally {
      await guestContext.close();
    }
  } finally {
    await ownerContext.close();
  }
});

test("inviting someone who is already a member says so instead of minting a duplicate invite on iPhone 15 (round 778)", async ({ browser }: { browser: Browser }) => {
  // Round 778: the round-9 desktop already-a-member check re-checked
  // with the owner on the iPhone 15 device profile (393x852, touch
  // + mobile UA + DSF 3) and the member on desktop — the eighteenth
  // item in the round-9 iPhone 15 sweep. Same flow as desktop: the
  // member joins via an emailed invite, then the owner invites the
  // same email again — the dialog must say the person is already a
  // member instead of adding a pending row and a fresh link.
  // Phone differences: the owner registers inline (the welcome hero
  // is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing signal
  // is the sidebar's "New room" button. The "Invite people" button
  // shows the short "Invite" label at phone widths but keeps its
  // full accessible name via aria-label (round 771 fix), so the
  // role lookup still matches.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r778-already-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Already Member 15", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Already Owner 15");
    await owner.getByPlaceholder("Email").fill(`r778-already-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Already Room 15");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Already Room 15")).toBeVisible();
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

test("the header actions row fits at 320px without pushing the bell off-screen (round 779)", async ({ browser }: { browser: Browser }) => {
  // Round 779: FIRST UI-DIRECTION PROBE (user 2026-11-15: mobile UI
  // first from here on — overlap, off-screen, truncation, untappable
  // buttons, drawer/panel occlusion, header space). The 771 fix made
  // the header actions row fit at 393px; 320px was never checked.
  // At 320px the row holds search, Invite, Highlights, Room info,
  // the bell and the room menu on one scrollable line below the
  // title (the search input is hidden below 850px). The row is
  // nowrap + overflow-x by design, so an over-wide row silently
  // pushes the bell and the room menu off-screen to the right —
  // the exact failure mode round 771 fixed at 393px. This probe
  // measures the row after the owner role loads (the Invite button
  // appears ~3s after room creation) and requires the whole row to
  // fit with the bell and the room menu inside the viewport.
  // Viewport is a 320x568 phone (iPhone 5 size, touch + mobile UA
  // + DSF 2) — the same 320px width the desktop suite already uses
  // for its narrowest tests.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Header 320 Tester");
    await page.getByPlaceholder("Email").fill(`r779-header-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Header 320 Room");
    // The owner-only Invite button appears once the role loads.
    await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(1000);
    const row = await page.locator(".room-primary-actions").evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    console.log(`round 779: actions row scrollWidth=${row.scrollWidth} clientWidth=${row.clientWidth}`);
    expect(row.scrollWidth, "actions row must fit without horizontal overflow at 320px").toBeLessThanOrEqual(row.clientWidth);
    const bell = page.getByRole("button", { name: "Notifications" });
    await expect(bell).toBeVisible();
    const bellBox = await bell.boundingBox();
    expect(bellBox, "bell toggle must have a box").not.toBeNull();
    console.log(`round 779: bell x=${bellBox!.x} right=${bellBox!.x + bellBox!.width}`);
    expect(bellBox!.x + bellBox!.width, "bell toggle must end inside the 320px viewport").toBeLessThanOrEqual(320);
    const menu = page.getByRole("button", { name: "More room actions" });
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "room menu toggle must have a box").not.toBeNull();
    console.log(`round 779: room menu x=${menuBox!.x} right=${menuBox!.x + menuBox!.width}`);
    expect(menuBox!.x + menuBox!.width, "room menu toggle must end inside the 320px viewport").toBeLessThanOrEqual(320);
    // Header height, recorded as data for the "header takes too much
    // space" complaint (user 2026-11-07) — no threshold asserted yet.
    const header = await page.locator("header").first().evaluate((el) => ({ h: Math.round(el.getBoundingClientRect().height), vh: window.innerHeight }));
    console.log(`round 779: header height=${header.h}px viewport=${header.vh}px share=${Math.round((header.h / header.vh) * 100)}%`);
  } finally {
    await ctx.close();
  }
});

test("the room header takes at most a quarter of the viewport height at 320px (round 780)", async ({ browser }: { browser: Browser }) => {
  // Round 780: UI-DIRECTION PROBE #2 — header space (user feedback
  // 2026-11-07: the header takes too much space on phones). Round
  // 779 measured the room header at 163px on a 568px viewport at
  // 320px wide — 29% of the screen before a single message shows.
  // The bound asserted here is a judgment call, not a spec: a
  // header should leave at least three quarters of a small phone
  // screen for content (25% = 142px at 568px high). The probe also
  // logs the per-row breakdown so a failure points at the row that
  // costs the space. Viewport is a 320x568 phone (iPhone 5 size,
  // touch + mobile UA + DSF 2).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Header Height Tester");
    await page.getByPlaceholder("Email").fill(`r780-header-height-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Header Height Room");
    await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(1000);
    const m = await page.evaluate(() => {
      const header = document.querySelector("header") as HTMLElement;
      const hr = header.getBoundingClientRect();
      const kids = Array.from(header.children).map((el) => {
        const r = (el as HTMLElement).getBoundingClientRect();
        return { cls: (el.className || "").toString().slice(0, 40), h: Math.round(r.height) };
      });
      const actions = document.querySelector(".room-primary-actions") as HTMLElement;
      return { headerH: Math.round(hr.height), vh: window.innerHeight, kids, actionsH: actions ? Math.round(actions.getBoundingClientRect().height) : -1 };
    });
    console.log(`round 780: header=${m.headerH}px viewport=${m.vh}px share=${Math.round((m.headerH / m.vh) * 100)}% actionsRow=${m.actionsH}px kids=${JSON.stringify(m.kids)}`);
    expect(m.headerH, "room header must take at most 25% of the viewport height at 320px").toBeLessThanOrEqual(Math.floor(m.vh * 0.25));
  } finally {
    await ctx.close();
  }
});

test("the message action row and its menu fit at 320px (round 781)", async ({ browser }: { browser: Browser }) => {
  // Round 781: UI-DIRECTION PROBE #3 — message action row at 320px
  // (user 2026-11-15: check the action row at 320px). Below 850px
  // the action buttons (Reply, reactions, More actions) wrap onto
  // their own right-aligned row; the row must stay inside the
  // viewport and the More-actions menu must open inside it too. A
  // long display name stresses the header: the name must truncate
  // instead of pushing the buttons off-screen. Viewport is a 320x568
  // phone (iPhone 5 size, touch + mobile UA + DSF 2).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Alexander Longdisplayname Test");
    await page.getByPlaceholder("Email").fill(`r781-action-row-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Action Row 320 Room");
    await sendMessage(page, "ACTION ROW 320 TARGET");
    const target = page.locator("article[data-message-id]").filter({ hasText: "ACTION ROW 320 TARGET" }).first();
    await expect(target).toBeVisible();
    const head = target.locator(".msg-head");
    const headBox = await head.boundingBox();
    expect(headBox, "message header must have a box").not.toBeNull();
    console.log(`round 781: msg-head x=${Math.round(headBox!.x)} right=${Math.round(headBox!.x + headBox!.width)}`);
    expect(headBox!.x + headBox!.width, "message header must end inside the 320px viewport").toBeLessThanOrEqual(320);
    const actions = target.locator(".msg-head .msg-action");
    const n = await actions.count();
    console.log(`round 781: ${n} action buttons`);
    expect(n, "message should have action buttons").toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const box = await actions.nth(i).boundingBox();
      expect(box, `action button ${i} must have a box`).not.toBeNull();
      expect(box!.x, `action button ${i} must start inside the viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `action button ${i} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
    }
    const overflow = await target.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    console.log(`round 781: article scrollWidth=${overflow.scrollWidth} clientWidth=${overflow.clientWidth}`);
    expect(overflow.scrollWidth, "message must not overflow horizontally at 320px").toBeLessThanOrEqual(overflow.clientWidth);
    await target.getByRole("button", { name: "More actions" }).click();
    const menu = target.locator(".msg-menu");
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu must have a box").not.toBeNull();
    console.log(`round 781: menu x=${Math.round(menuBox!.x)} right=${Math.round(menuBox!.x + menuBox!.width)}`);
    expect(menuBox!.x, "menu must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu must end inside the 320px viewport").toBeLessThanOrEqual(320);
  } finally {
    await ctx.close();
  }
});

test("the drawer opens and closes at 320px without trapping the user (round 782)", async ({ browser }: { browser: Browser }) => {
  // Round 782: UI-DIRECTION PROBE #4 — drawer open/close occlusion
  // at 320px (user 2026-11-15: check drawer occlusion). Below 1208px
  // the drawer starts closed and "Room info" opens it as an overlay;
  // the overlay covering the thread is documented design (round 228),
  // not the question here. The question is whether the user can get
  // out again: the drawer's own collapse button must be visible and
  // inside the viewport while the drawer is open, and closing it
  // must hand the header buttons back. Viewport is a 320x568 phone
  // (iPhone 5 size, touch + mobile UA + DSF 2).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Drawer 320 Tester");
    await page.getByPlaceholder("Email").fill(`r782-drawer-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Drawer 320 Room");
    await expect(page.locator(".context")).toHaveCount(0);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
    const drawerBox = await page.locator(".context").first().boundingBox();
    expect(drawerBox, "drawer must have a box").not.toBeNull();
    console.log(`round 782: drawer x=${Math.round(drawerBox!.x)} right=${Math.round(drawerBox!.x + drawerBox!.width)}`);
    expect(drawerBox!.x, "drawer must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(drawerBox!.x + drawerBox!.width, "drawer must end inside the 320px viewport").toBeLessThanOrEqual(320);
    const collapse = page.getByRole("button", { name: "Collapse side panel" });
    await expect(collapse).toBeVisible();
    const collapseBox = await collapse.boundingBox();
    expect(collapseBox, "collapse button must have a box").not.toBeNull();
    console.log(`round 782: collapse x=${Math.round(collapseBox!.x)} right=${Math.round(collapseBox!.x + collapseBox!.width)}`);
    expect(collapseBox!.x, "collapse button must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(collapseBox!.x + collapseBox!.width, "collapse button must end inside the 320px viewport").toBeLessThanOrEqual(320);
    await collapse.click();
    await expect(page.locator(".context")).toHaveCount(0);
    // The header buttons must work again after closing: reopen via
    // "Room info" and close again, proving the user is not trapped.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator(".context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room list truncates long names without overflowing at 320px (round 783)", async ({ browser }: { browser: Browser }) => {
  // Round 783: UI-DIRECTION PROBE #5 — room list at 320px (user
  // 2026-11-15: sweep the main mobile screens). The list buttons
  // are styled to truncate with an ellipsis; a long room name must
  // clip inside its button instead of pushing the list — or the
  // button itself — off-screen, and every row must stay tappable.
  // Viewport is a 320x568 phone (iPhone 5 size, touch + mobile UA
  // + DSF 2).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const longName = "A Very Long Room Name That Must Truncate Nicely 12";
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room List Tester");
    await page.getByPlaceholder("Email").fill(`r783-room-list-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, longName);
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await createRoom(page, "Short Room");
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await createRoom(page, "Medium Length Room Name Here");
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    const list = page.locator(".room-list");
    await expect(list).toBeVisible();
    const overflow = await list.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    console.log(`round 783: room-list scrollWidth=${overflow.scrollWidth} clientWidth=${overflow.clientWidth}`);
    expect(overflow.scrollWidth, "room list must not overflow horizontally at 320px").toBeLessThanOrEqual(overflow.clientWidth);
    const rows = page.locator(".room-list button");
    const n = await rows.count();
    console.log(`round 783: ${n} room rows`);
    expect(n, "room list should show the created rooms").toBeGreaterThanOrEqual(3);
    for (let i = 0; i < n; i++) {
      const box = await rows.nth(i).boundingBox();
      expect(box, `room row ${i} must have a box`).not.toBeNull();
      expect(box!.x, `room row ${i} must start inside the viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `room row ${i} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
    }
    const longRow = page.locator(".room-list button", { hasText: "A Very Long Room Name" }).first();
    // The ellipsis lives on the inner .nav-label span, not the button:
    // the button clips its own overflow, so its scrollWidth never
    // exceeds its clientWidth even while the name truncates.
    const longLabel = longRow.locator(".nav-label");
    const trunc = await longLabel.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    console.log(`round 783: long label scrollWidth=${trunc.scrollWidth} clientWidth=${trunc.clientWidth}`);
    expect(trunc.scrollWidth, "long room name must truncate inside its label").toBeGreaterThan(trunc.clientWidth);
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    const newRoomBox = await page.locator("aside").getByRole("button", { name: /New room/ }).boundingBox();
    expect(newRoomBox!.x + newRoomBox!.width, "New room button must end inside the 320px viewport").toBeLessThanOrEqual(320);
    await longRow.click();
    await expect(page.locator("header").filter({ hasText: "A Very Long Roo" }).first()).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the composer fits at 320px with a long message typed (round 784)", async ({ browser }: { browser: Browser }) => {
  // Round 784: UI-DIRECTION PROBE #6 — composer at 320px (user
  // 2026-11-15: sweep the main mobile screens). The composer is one
  // flex row: a growing textarea plus the attach button and the
  // mic/Send slot. With a long message typed the textarea must not
  // push the Send button off-screen, and the row must not overflow
  // the viewport. Viewport is a 320x568 phone (iPhone 5 size, touch
  // + mobile UA + DSF 2).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const longText = "COMPOSER 320 TARGET " + "a long message that keeps going so the composer has to hold several lines of text without squeezing its buttons. ".repeat(3);
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Composer 320 Tester");
    await page.getByPlaceholder("Email").fill(`r784-composer-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Composer 320 Room");
    const composer = page.locator(".composer");
    await expect(composer).toBeVisible();
    const emptyBox = await composer.boundingBox();
    expect(emptyBox, "composer must have a box").not.toBeNull();
    console.log(`round 784: composer empty x=${Math.round(emptyBox!.x)} right=${Math.round(emptyBox!.x + emptyBox!.width)}`);
    expect(emptyBox!.x, "composer must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(emptyBox!.x + emptyBox!.width, "composer must end inside the 320px viewport").toBeLessThanOrEqual(320);
    const emptyOverflow = await composer.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(emptyOverflow.scrollWidth, "composer must not overflow horizontally when empty").toBeLessThanOrEqual(emptyOverflow.clientWidth);
    const attach = composer.getByTitle("Attach a photo or file");
    const attachBox = await attach.boundingBox();
    expect(attachBox, "attach button must have a box").not.toBeNull();
    expect(attachBox!.x + attachBox!.width, "attach button must end inside the 320px viewport").toBeLessThanOrEqual(320);
    const mic = composer.getByTitle("Record voice");
    await expect(mic).toBeVisible();
    const micBox = await mic.boundingBox();
    expect(micBox!.x + micBox!.width, "mic button must end inside the 320px viewport").toBeLessThanOrEqual(320);
    await page.getByPlaceholder(/Share a thought/).fill(longText);
    const send = composer.getByRole("button", { name: "Send", exact: true });
    await expect(send).toBeVisible();
    await expect(send).toBeEnabled();
    const sendBox = await send.boundingBox();
    expect(sendBox, "Send button must have a box").not.toBeNull();
    console.log(`round 784: Send x=${Math.round(sendBox!.x)} right=${Math.round(sendBox!.x + sendBox!.width)}`);
    expect(sendBox!.x, "Send button must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(sendBox!.x + sendBox!.width, "Send button must end inside the 320px viewport").toBeLessThanOrEqual(320);
    const fullBox = await composer.boundingBox();
    expect(fullBox!.x + fullBox!.width, "composer must end inside the 320px viewport with text typed").toBeLessThanOrEqual(320);
    const fullOverflow = await composer.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(fullOverflow.scrollWidth, "composer must not overflow horizontally with text typed").toBeLessThanOrEqual(fullOverflow.clientWidth);
    await send.click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "COMPOSER 320 TARGET" }).first()).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the notifications panel fits at 320px with a real mention inside (round 785)", async ({ browser }: { browser: Browser }) => {
  // Round 785: UI-DIRECTION PROBE #7 — notification panel (user
  // 2026-11-15: mobile UI first; the panel is next in the queue
  // after the header/composer rounds). Same two-user @-mention flow
  // as round 773, but the member is on a 320x568 phone viewport
  // (iPhone 5 size, touch + mobile UA + DSF 2) and the probe checks
  // geometry, not copy: the open panel must fit inside the 320px
  // viewport, its header buttons must not overlap, the mention
  // item must be fully inside and wrap instead of overflowing, the
  // bell must stay clickable while the panel is open (the round 771
  // design rule), and the × button must close it. Member stays in
  // English so the panel reads "Notifications" / "Mark all read".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r785-notif-320-member-${unique}@example.com`;
  const memberContext = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "Notif 320 Owner", `r785-notif-320-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif 320 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Notif 320 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Notif 320 Room")).toBeVisible();
    await owner.getByPlaceholder(/Share a thought/).fill("@Notif 320 Member 你好，请看这条");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "你好，请看这条" }).first()).toBeVisible();
    const bell = member.getByRole("button", { name: "Notifications" });
    await expect(bell).toBeVisible();
    await bell.click();
    const panel = member.locator(".floating-panel").first();
    await expect(panel).toBeVisible();
    const panelBox = await panel.boundingBox();
    expect(panelBox, "panel must have a box").not.toBeNull();
    console.log(`round 785: panel x=${Math.round(panelBox!.x)} right=${Math.round(panelBox!.x + panelBox!.width)} top=${Math.round(panelBox!.y)} bottom=${Math.round(panelBox!.y + panelBox!.height)}`);
    expect(panelBox!.x, "panel must start inside the 320px viewport").toBeGreaterThanOrEqual(0);
    expect(panelBox!.x + panelBox!.width, "panel must end inside the 320px viewport").toBeLessThanOrEqual(320);
    expect(panelBox!.y + panelBox!.height, "panel must end inside the 568px viewport").toBeLessThanOrEqual(568);
    // The mention item must arrive (notifications poll every 15s),
    // then it must sit fully inside the panel and wrap its text.
    const item = panel.locator("button").filter({ hasText: "mentioned you" }).first();
    await expect(item).toBeVisible({ timeout: 30000 });
    const itemBox = await item.boundingBox();
    expect(itemBox, "mention item must have a box").not.toBeNull();
    console.log(`round 785: item x=${Math.round(itemBox!.x)} right=${Math.round(itemBox!.x + itemBox!.width)}`);
    expect(itemBox!.x, "mention item must start inside the panel").toBeGreaterThanOrEqual(panelBox!.x);
    expect(itemBox!.x + itemBox!.width, "mention item must end inside the 320px viewport").toBeLessThanOrEqual(320);
    const itemOverflow = await item.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(itemOverflow.scrollWidth, "mention item text must wrap, not overflow").toBeLessThanOrEqual(itemOverflow.clientWidth);
    // Header row: title + "Mark all read" + × must not overlap.
    const title = panel.getByText("Notifications", { exact: true });
    await expect(title).toBeVisible();
    const markAll = panel.getByRole("button", { name: "Mark all read" });
    await expect(markAll).toBeVisible();
    const close = panel.getByRole("button", { name: "×", exact: true });
    await expect(close).toBeVisible();
    const titleBox = await title.boundingBox();
    const markAllBox = await markAll.boundingBox();
    const closeBox = await close.boundingBox();
    expect(titleBox && markAllBox && closeBox, "header buttons must all have boxes").toBeTruthy();
    console.log(`round 785: title right=${Math.round(titleBox!.x + titleBox!.width)} markAll x=${Math.round(markAllBox!.x)} right=${Math.round(markAllBox!.x + markAllBox!.width)} close x=${Math.round(closeBox!.x)}`);
    expect(titleBox!.x + titleBox!.width, "title must not overlap Mark all read").toBeLessThanOrEqual(markAllBox!.x);
    expect(markAllBox!.x + markAllBox!.width, "Mark all read must not overlap the close button").toBeLessThanOrEqual(closeBox!.x);
    // The bell must stay clickable while the panel is open (round
    // 771 design rule, re-checked at 320px where the header is
    // taller and the panel's top-20 sits closer to the bell).
    const hit = await bell.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top ? (top as HTMLElement).closest('button[aria-label="Notifications"]') !== null : false;
    });
    expect(hit).toBe(true);
    // The × button closes the panel.
    await close.click();
    await expect(member.locator(".floating-panel")).toHaveCount(0);
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("the room menu fits at 320px and every item is reachable (round 786)", async ({ browser }: { browser: Browser }) => {
  // Round 786: UI-DIRECTION PROBE #8 — room ⋯ menu (user
  // 2026-11-15: mobile UI first; the menu is next in the queue
  // after the notification panel). The menu is fixed w-48 at
  // right-4 top-20; at 320px it must sit fully inside the
  // viewport, every item must be visible and tappable without
  // overlap or truncation, the ⋯ toggle must stay clickable while
  // the menu is open (same rule as the bell in round 771), and
  // picking an item must close the menu. Owner sees Rename/Delete;
  // the language item is the safe item to click (no side effects
  // beyond switching to Chinese).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room Menu 320 Tester");
    await page.getByPlaceholder("Email").fill(`r786-menu-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Room Menu 320 Room");
    await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible({ timeout: 15000 });
    const toggle = page.getByRole("button", { name: "More room actions" });
    await expect(toggle).toBeVisible();
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu must have a box").not.toBeNull();
    console.log(`round 786: menu x=${Math.round(menuBox!.x)} right=${Math.round(menuBox!.x + menuBox!.width)} top=${Math.round(menuBox!.y)} bottom=${Math.round(menuBox!.y + menuBox!.height)}`);
    expect(menuBox!.x, "menu must start inside the 320px viewport").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu must end inside the 320px viewport").toBeLessThanOrEqual(320);
    expect(menuBox!.y + menuBox!.height, "menu must end inside the 568px viewport").toBeLessThanOrEqual(568);
    // Every item: visible, inside the viewport, no overlap with the
    // item above it, text wraps instead of overflowing.
    const items = menu.getByRole("button");
    const count = await items.count();
    console.log(`round 786: menu items=${count}`);
    expect(count, "owner menu must list its items").toBeGreaterThanOrEqual(7);
    let prevBottom = -1;
    for (let i = 0; i < count; i++) {
      const item = items.nth(i);
      await expect(item).toBeVisible();
      const box = await item.boundingBox();
      expect(box, `menu item ${i} must have a box`).not.toBeNull();
      expect(box!.x, `menu item ${i} must start inside the viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `menu item ${i} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
      expect(box!.y, `menu item ${i} must not overlap the item above`).toBeGreaterThanOrEqual(prevBottom);
      prevBottom = box!.y + box!.height;
      const overflow = await item.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
      expect(overflow.scrollWidth, `menu item ${i} text must not overflow`).toBeLessThanOrEqual(overflow.clientWidth);
    }
    // The ⋯ toggle stays clickable while the menu is open.
    const hit = await toggle.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top ? (top as HTMLElement).closest('button[aria-label="More room actions"]') !== null : false;
    });
    expect(hit).toBe(true);
    // Picking the language item closes the menu and switches to Chinese.
    await menu.getByRole("button", { name: "中文" }).click();
    await expect(menu).toHaveCount(0);
    await expect(page.getByPlaceholder(/分享一个想法/)).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the drawer tabs all fit and switch at 320px (round 787)", async ({ browser }: { browser: Browser }) => {
  // Round 787: UI-DIRECTION PROBE #9 — drawer pages (user
  // 2026-11-15: mobile UI first; the drawer is next in the queue
  // after the room ⋯ menu). The drawer holds six tabs — People,
  // Remember, Plans, Next, Vote, Events — in a horizontally
  // scrollable strip next to the collapse button. At 320px every
  // tab must be reachable (scrolling the strip is fine — it is the
  // design), switching must render the matching panel, no panel
  // may overflow the drawer width, and the collapse button must
  // stay on-screen.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Drawer Tabs 320 Tester");
    await page.getByPlaceholder("Email").fill(`r787-tabs-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Drawer Tabs 320 Room");
    await expect(page.locator(".context")).toHaveCount(0);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
    const drawer = page.locator(".context").first();
    const strip = page.locator(".context .tab-strip");
    await expect(strip).toBeVisible();
    const stripBox = await strip.boundingBox();
    expect(stripBox, "tab strip must have a box").not.toBeNull();
    const stripMetrics = await strip.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    console.log(`round 787: strip x=${Math.round(stripBox!.x)} right=${Math.round(stripBox!.x + stripBox!.width)} scrollWidth=${stripMetrics.scrollWidth} clientWidth=${stripMetrics.clientWidth}`);
    expect(stripBox!.x + stripBox!.width, "tab strip must end inside the 320px viewport").toBeLessThanOrEqual(320);
    // The collapse button must stay on-screen while the drawer is open.
    const collapse = page.getByRole("button", { name: "Collapse side panel" });
    await expect(collapse).toBeVisible();
    const collapseBox = await collapse.boundingBox();
    expect(collapseBox, "collapse button must have a box").not.toBeNull();
    expect(collapseBox!.x + collapseBox!.width, "collapse button must end inside the 320px viewport").toBeLessThanOrEqual(320);
    // Every tab: click it (the strip scrolls if needed), the matching
    // panel renders, and the panel does not overflow the drawer width.
    // Note the panel titles differ from the tab labels for four of
    // the six tabs (the tab says "Remember" but the panel is headed
    // "Things to remember", and likewise Next/Next steps,
    // Vote/Quick votes, Events/Family events) — assert the real
    // panel title, not the tab label.
    const tabs: [string, string][] = [
      ["People", "People"],
      ["Remember", "Things to remember"],
      ["Plans", "Plans"],
      ["Next", "Next steps"],
      ["Vote", "Quick votes"],
      ["Events", "Family events"],
    ];
    const content = page.locator(".context div.p-4");
    for (const [tabLabel, panelTitle] of tabs) {
      const tab = page.locator(".context .tab-strip").getByRole("button", { name: tabLabel, exact: true });
      await tab.click();
      await expect(content.getByText(panelTitle, { exact: true }).first()).toBeVisible();
      const overflow = await drawer.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
      console.log(`round 787: tab ${tabLabel} drawer scrollWidth=${overflow.scrollWidth} clientWidth=${overflow.clientWidth}`);
      expect(overflow.scrollWidth, `the ${panelTitle} panel must not overflow the drawer width`).toBeLessThanOrEqual(overflow.clientWidth + 1);
    }
    await collapse.click();
    await expect(page.locator(".context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the private chat dialog fits at 320px and sends (round 788)", async ({ browser }: { browser: Browser }) => {
  // Round 788: UI-DIRECTION PROBE #10 — private chat dialog (user
  // 2026-11-15: mobile UI first; the DM dialog is next in the queue
  // after the drawer pages). Same two-user setup as round 785, but
  // the member on the 320x568 phone opens a DM with the owner from
  // the People panel. The dialog is a full-screen overlay with a
  // centered card (w-full max-w-lg, p-4 backdrop): the card must sit
  // fully inside the 320x568 viewport, the title must truncate
  // instead of overflowing, the composer row (attach / mic / input /
  // send) must all fit and be tappable, a sent message must render
  // inside the viewport, and × must close the dialog.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r788-dm-320-member-${unique}@example.com`;
  const memberContext = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "DM 320 Owner", `r788-dm-320-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("DM 320 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM 320 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM 320 Room")).toBeVisible();
    // Open the drawer, go to People, start a DM with the owner.
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context .tab-strip").getByRole("button", { name: "People", exact: true }).click();
    await member.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const card = member.locator("div.fixed.inset-0.z-50 > div");
    await expect(card).toBeVisible();
    const cardBox = await card.boundingBox();
    expect(cardBox, "DM dialog card must have a box").not.toBeNull();
    console.log(`round 788: card x=${Math.round(cardBox!.x)} right=${Math.round(cardBox!.x + cardBox!.width)} top=${Math.round(cardBox!.y)} bottom=${Math.round(cardBox!.y + cardBox!.height)}`);
    expect(cardBox!.x, "DM card must start inside the 320px viewport").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "DM card must end inside the 320px viewport").toBeLessThanOrEqual(320);
    expect(cardBox!.y, "DM card must start inside the 568px viewport").toBeGreaterThanOrEqual(0);
    expect(cardBox!.y + cardBox!.height, "DM card must end inside the 568px viewport").toBeLessThanOrEqual(568);
    // Title truncates instead of spilling: its box stays inside the
    // card and left of the × button. (scrollWidth > clientWidth is
    // EXPECTED for a `truncate` element — the text is clipped with
    // an ellipsis, not overflowing — so assert geometry + the
    // ellipsis style instead of scrollWidth.)
    const title = card.locator("div.mb-3 > b");
    await expect(title).toContainText("DM 320 Owner");
    const close = card.locator("div.mb-3").getByRole("button", { name: "×", exact: true });
    await expect(close).toBeVisible();
    const titleBox = await title.boundingBox();
    const closeBox = await close.boundingBox();
    expect(titleBox && closeBox, "title and close button must have boxes").toBeTruthy();
    console.log(`round 788: title right=${Math.round(titleBox!.x + titleBox!.width)} close x=${Math.round(closeBox!.x)}`);
    expect(titleBox!.x + titleBox!.width, "DM title must end inside the card").toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
    expect(titleBox!.x + titleBox!.width, "DM title must not overlap the close button").toBeLessThanOrEqual(closeBox!.x);
    const titleStyle = await title.evaluate((el) => ({ textOverflow: getComputedStyle(el).textOverflow }));
    expect(titleStyle.textOverflow).toBe("ellipsis");
    // Empty state, then wait for the thread (attach button enables)
    // and send a real message from the 320px composer.
    await expect(card.getByText("Start a private conversation.")).toBeVisible();
    const attach = card.getByRole("button", { name: "Add attachment" });
    await expect(attach).toBeEnabled({ timeout: 15000 });
    const input = card.getByPlaceholder("Write a private message");
    const mic = card.getByTitle("Record voice");
    const send = card.getByRole("button", { name: "Send" });
    for (const el of [attach, mic, input, send]) {
      await expect(el).toBeVisible();
      const box = await el.boundingBox();
      expect(box, "composer control must have a box").not.toBeNull();
      expect(box!.x + box!.width, "composer control must end inside the 320px viewport").toBeLessThanOrEqual(320);
    }
    await input.fill("hello from 320");
    await send.click();
    const sent = card.getByText("hello from 320");
    await expect(sent).toBeVisible();
    const sentBox = await sent.boundingBox();
    expect(sentBox, "sent message must have a box").not.toBeNull();
    expect(sentBox!.x + sentBox!.width, "sent message must end inside the 320px viewport").toBeLessThanOrEqual(320);
    // × closes the dialog.
    await close.click();
    await expect(member.locator("div.fixed.inset-0.z-50 > div")).toHaveCount(0);
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("the create, invite and rename modals fit at 320px (round 789)", async ({ browser }: { browser: Browser }) => {
  // Round 789: UI-DIRECTION PROBE #11 — create-room / invite /
  // rename ("settings") modals (user 2026-11-15: mobile UI first;
  // the modals are next in the queue after the DM dialog). All
  // three share the same centered overlay card (w-full max-w-md,
  // p-4 backdrop): each card must sit fully inside the 320x568
  // viewport, every input and button must be visible and inside the
  // viewport, and each modal's action must work (create the room,
  // rename it — invite is closed via × since the submit path is
  // already covered by the inviteByEmail helper in rounds 773/785).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const card = () => page.locator("div.fixed.inset-0.z-50 > *").first();
  const checkCardFits = async (label: string) => {
    const c = card();
    await expect(c).toBeVisible();
    const box = await c.boundingBox();
    expect(box, `${label} card must have a box`).not.toBeNull();
    console.log(`round 789: ${label} card x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} card must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} card must end inside the 320px viewport`).toBeLessThanOrEqual(320);
    expect(box!.y, `${label} card must start inside the 568px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height, `${label} card must end inside the 568px viewport`).toBeLessThanOrEqual(568);
  };
  const checkInside = async (label: string, locator: Locator) => {
    await expect(locator).toBeVisible();
    const box = await locator.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Modals 320 Tester");
    await page.getByPlaceholder("Email").fill(`r789-modals-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    // 1. Create room modal.
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await checkCardFits("create-room");
    const createCard = card();
    await expect(createCard.getByText("Create room", { exact: true })).toBeVisible();
    await checkInside("create-room input", createCard.getByPlaceholder("Room name"));
    await checkInside("create-room cancel", createCard.getByRole("button", { name: "Cancel", exact: true }));
    await checkInside("create-room create", createCard.getByRole("button", { name: "Create", exact: true }));
    await createCard.getByPlaceholder("Room name").fill("Modals 320 Room");
    await createCard.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("div.fixed.inset-0.z-50")).toHaveCount(0);
    await expect(page.locator("header").getByText("Modals 320 Room")).toBeVisible();
    // 2. Invite modal.
    await page.getByRole("button", { name: "Invite people" }).click();
    await checkCardFits("invite");
    const inviteCard = card();
    await expect(inviteCard.getByText("Invite family or friends", { exact: true })).toBeVisible();
    await checkInside("invite email input", inviteCard.getByPlaceholder("Their email"));
    await checkInside("invite button", inviteCard.getByRole("button", { name: "Invite", exact: true }));
    await inviteCard.locator("div.mb-4").getByRole("button", { name: "×", exact: true }).click();
    await expect(page.locator("div.fixed.inset-0.z-50")).toHaveCount(0);
    // 3. Rename room modal (the room-settings dialog in the ⋯ menu).
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Rename room" }).click();
    await checkCardFits("rename");
    const renameCard = card();
    await expect(renameCard.getByText("Rename room", { exact: true })).toBeVisible();
    const renameInput = renameCard.getByPlaceholder("Room name");
    await expect(renameInput).toHaveValue("Modals 320 Room");
    await checkInside("rename input", renameInput);
    await checkInside("rename cancel", renameCard.getByRole("button", { name: "Cancel", exact: true }));
    await checkInside("rename save", renameCard.getByRole("button", { name: "Save", exact: true }));
    await renameInput.fill("Modals 320 Renamed");
    await renameCard.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("div.fixed.inset-0.z-50")).toHaveCount(0);
    await expect(page.locator("header").getByText("Modals 320 Renamed")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the mobile list view fits at 320px and the demo room renders (round 790)", async ({ browser }: { browser: Browser }) => {
  // Round 790: UI-DIRECTION PROBE #12 — welcome page + demo room
  // (user 2026-11-15: mobile UI first; the welcome page and demo
  // room are the last items in the queue). At ≤850px with no room
  // open the app shows the full-screen room list and hides the
  // thread section — including the Welcome card inside it — by
  // design (standard messaging-app list view, globals.css
  // `.layout:not(.room-open) section { display: none }`). So at
  // 320px the "welcome page" IS the list: its "＋ New room" and
  // "✦ Try a shared plan" (.mobile-demo, display:none on desktop)
  // buttons must fit inside the viewport without overlapping. Then
  // "Try a shared plan" bootstraps the demo room ("CommonRoom
  // Demo"): its seeded system message must render inside the
  // viewport, and the seeded plan + next step must show under the
  // drawer Plans / Next tabs.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Welcome 320 Tester");
    await page.getByPlaceholder("Email").fill(`r790-welcome-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    // The Welcome card is hidden at ≤850px by design; the list view
    // is what the user sees.
    await expect(page.locator(".welcome-card")).toBeHidden();
    const newRoomBtn = page.locator("aside").getByRole("button", { name: /New room/ });
    const demoBtn = page.locator("aside").getByRole("button", { name: "Try a shared plan" });
    await expect(newRoomBtn).toBeVisible();
    await expect(demoBtn).toBeVisible();
    for (const [label, btn] of [["new room", newRoomBtn], ["mobile demo", demoBtn]] as [string, Locator][]) {
      const box = await btn.boundingBox();
      expect(box, `${label} button must have a box`).not.toBeNull();
      console.log(`round 790: ${label} btn x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)}`);
      expect(box!.x, `${label} button must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${label} button must end inside the 320px viewport`).toBeLessThanOrEqual(320);
    }
    // "Try a shared plan" bootstraps the demo room.
    await demoBtn.click();
    await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    const seeded = page.locator("article[data-message-id]").filter({ hasText: "@Planner help us make a simple plan" }).first();
    await expect(seeded).toBeVisible();
    const seededBox = await seeded.boundingBox();
    expect(seededBox, "seeded demo message must have a box").not.toBeNull();
    expect(seededBox!.x + seededBox!.width, "seeded demo message must end inside the 320px viewport").toBeLessThanOrEqual(320);
    // The seeded plan and next step show under the drawer tabs.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
    await page.locator(".context .tab-strip").getByRole("button", { name: "Plans", exact: true }).click();
    await expect(page.locator(".context div.p-4").getByText("Plan a small get-together")).toBeVisible();
    await page.locator(".context .tab-strip").getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.locator(".context div.p-4").getByText("Suggest a day that works for everyone")).toBeVisible();
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator(".context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the event creation form fits at 320px in the drawer (round 791)", async ({ browser }: { browser: Browser }) => {
  // Round 791: UI-DIRECTION PROBE #13 — event creation form in the drawer
  // (user 2026-11-15: mobile UI first). The Events tab form has two
  // native datetime-local inputs, which are notoriously wide, plus a
  // title, a location, a reminder select and a full-width submit — all
  // inside the drawer (x=26-320 at 320px). Every control must sit inside
  // the 320px viewport, stack without overlap, and the drawer must not
  // overflow horizontally. Then submit a real event and check the card.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Events 320 Tester");
    await page.getByPlaceholder("Email").fill(`r791-events-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Events 320 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Events 320 Room")).toBeVisible();
    // Open the drawer and switch to the Events tab.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
    await page.locator(".context .tab-strip").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.locator(".context").getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    // Geometry: every control inside the 320px viewport, stacked in order.
    const drawer = page.locator(".context");
    const controls: [string, Locator][] = [
      ["title", drawer.getByPlaceholder("Event name")],
      ["starts_at", drawer.locator('input[name="starts_at"]')],
      ["ends_at", drawer.locator('input[name="ends_at"]')],
      ["location", drawer.getByPlaceholder("Location (optional)")],
      ["reminder", drawer.locator('select[name="reminder_minutes"]')],
      ["submit", drawer.getByRole("button", { name: "Add reminder" })],
    ];
    let prevBottom = -1;
    for (const [label, el] of controls) {
      await expect(el).toBeVisible();
      const box = await el.boundingBox();
      expect(box, `${label} control must have a box`).not.toBeNull();
      console.log(`round 791: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
      expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
      expect(box!.y, `${label} must stack below the previous control`).toBeGreaterThanOrEqual(prevBottom - 1);
      prevBottom = box!.y + box!.height;
    }
    // The drawer itself must not overflow horizontally.
    const overflow = await drawer.evaluate((d) => ({ sw: d.scrollWidth, cw: d.clientWidth }));
    console.log(`round 791: drawer scrollWidth=${overflow.sw} clientWidth=${overflow.cw}`);
    expect(overflow.sw, "drawer must not overflow horizontally").toBeLessThanOrEqual(overflow.cw);
    // Fill and submit a real event; the card must appear and fit.
    const start = new Date(Date.now() + 120 * 60_000);
    const p = (n: number) => String(n).padStart(2, "0");
    const startValue = `${start.getFullYear()}-${p(start.getMonth() + 1)}-${p(start.getDate())}T${p(start.getHours())}:${p(start.getMinutes())}`;
    await drawer.getByPlaceholder("Event name").fill("320 Movie Night");
    await drawer.locator('input[name="starts_at"]').fill(startValue);
    await drawer.getByPlaceholder("Location (optional)").fill("Living room");
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    const card = drawer.getByText("320 Movie Night");
    await expect(card).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    const cardBox = await card.boundingBox();
    expect(cardBox, "event card must have a box").not.toBeNull();
    console.log(`round 791: card x=${Math.round(cardBox!.x)} right=${Math.round(cardBox!.x + cardBox!.width)}`);
    expect(cardBox!.x + cardBox!.width, "event card must end inside the 320px viewport").toBeLessThanOrEqual(320);
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator(".context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the add-helper dialog fits at 320px in both views (round 792)", async ({ browser }: { browser: Browser }) => {
  // Round 792: UI-DIRECTION PROBE #14 — Add helper dialog at 320px
  // (user 2026-11-15: mobile UI first). The AgentDialog is a tall
  // modal (name + hint + role + advanced toggle + notice + submit;
  // the advanced view adds a provider select, a model field, an API
  // key field and a memory checkbox) rendered in the shared Modal
  // (fixed overlay p-4, card max-w-md, max-h calc(100vh-2rem) with
  // internal scroll). At 320px the card must sit inside the viewport,
  // every control must fit horizontally and stack without overlap in
  // both views, and submitting must actually create the helper.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Helper 320 Tester");
    await page.getByPlaceholder("Email").fill(`r792-helper-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Helper 320 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Helper 320 Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).first().click();
    const dialog = page.locator("div.fixed.inset-0.z-50 > div").first();
    const nameInput = page.getByPlaceholder("Name, e.g. Planner");
    await expect(nameInput).toBeVisible({ timeout: 15000 });
    // The card itself must sit inside the 320px viewport.
    const cardBox = await dialog.boundingBox();
    expect(cardBox, "dialog card must have a box").not.toBeNull();
    console.log(`round 792: card x=${Math.round(cardBox!.x)} right=${Math.round(cardBox!.x + cardBox!.width)} top=${Math.round(cardBox!.y)} bottom=${Math.round(cardBox!.y + cardBox!.height)}`);
    expect(cardBox!.x, "dialog card must start inside the 320px viewport").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "dialog card must end inside the 320px viewport").toBeLessThanOrEqual(320);
    const cardOverflow = await dialog.evaluate((d) => ({ sw: d.scrollWidth, cw: d.clientWidth }));
    console.log(`round 792: card scrollWidth=${cardOverflow.sw} clientWidth=${cardOverflow.cw}`);
    expect(cardOverflow.sw, "dialog card must not overflow horizontally").toBeLessThanOrEqual(cardOverflow.cw);
    // Default view: name, role, advanced toggle, submit — stacked, in viewport.
    const checkStacked = async (controls: [string, Locator][]) => {
      let prevBottom = -1;
      for (const [label, el] of controls) {
        await expect(el).toBeVisible();
        const box = await el.boundingBox();
        expect(box, `${label} must have a box`).not.toBeNull();
        console.log(`round 792: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
        expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
        expect(box!.y, `${label} must stack below the previous control`).toBeGreaterThanOrEqual(prevBottom - 1);
        prevBottom = box!.y + box!.height;
      }
    };
    await checkStacked([
      ["name", nameInput],
      ["role", page.getByPlaceholder("What should this helper help with? (optional)")],
      ["advanced-toggle", page.getByRole("button", { name: /Advanced settings/ })],
      ["submit", page.getByRole("button", { name: "Create and add" })],
    ]);
    // Advanced view: provider select, model field, key field, checkbox, submit.
    await page.getByRole("button", { name: /Advanced settings/ }).click();
    await expect(page.locator('select[name="provider"]')).toBeVisible();
    await checkStacked([
      ["provider", page.locator('select[name="provider"]')],
      ["model", page.locator('input[name="model"]')],
      ["api-key", page.getByPlaceholder("No API key required")],
      ["submit-advanced", page.getByRole("button", { name: "Create and add" })],
    ]);
    // Submit a real helper (default Ollama provider, qwen3:1.7b).
    await nameInput.fill("Helper320");
    await page.getByRole("button", { name: "Create and add" }).click();
    const chip = page.getByText("Helper320").first();
    await expect(chip).toBeVisible({ timeout: 30000 });
    const chipBox = await chip.boundingBox();
    expect(chipBox, "helper chip must have a box").not.toBeNull();
    console.log(`round 792: chip x=${Math.round(chipBox!.x)} right=${Math.round(chipBox!.x + chipBox!.width)}`);
    expect(chipBox!.x + chipBox!.width, "helper chip must end inside the 320px viewport").toBeLessThanOrEqual(320);
  } finally {
    await ctx.close();
  }
});

test("the vote panel form and poll card fit at 320px (round 793)", async ({ browser }: { browser: Browser }) => {
  // Round 793: UI-DIRECTION PROBE #15 — Vote tab at 320px
  // (user 2026-11-15: mobile UI first). The Quick votes panel has a
  // question input, a multi-line options textarea and a submit button,
  // then renders the poll card: a long wrapping question, full-width
  // option buttons (label break-words + a shrink-0 vote count), and a
  // "Save my choice" button. At 320px nothing may stick out of the
  // drawer, option labels must wrap instead of pushing the count out,
  // and voting must actually record.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Vote 320 Tester");
    await page.getByPlaceholder("Email").fill(`r793-vote-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Vote 320 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Vote 320 Room")).toBeVisible();
    // Open the drawer and switch to the Vote tab.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
    await page.locator(".context .tab-strip").getByRole("button", { name: "Vote", exact: true }).click();
    const drawer = page.locator(".context");
    await expect(drawer.getByPlaceholder("What should we choose?")).toBeVisible({ timeout: 15000 });
    // Geometry: the form stacks inside the 320px viewport.
    const formControls: [string, Locator][] = [
      ["question", drawer.getByPlaceholder("What should we choose?")],
      ["options", drawer.locator("textarea")],
      ["submit", drawer.getByRole("button", { name: "Start a vote" })],
    ];
    let prevBottom = -1;
    for (const [label, el] of formControls) {
      await expect(el).toBeVisible();
      const box = await el.boundingBox();
      expect(box, `${label} must have a box`).not.toBeNull();
      console.log(`round 793: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
      expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
      expect(box!.y, `${label} must stack below the previous control`).toBeGreaterThanOrEqual(prevBottom - 1);
      prevBottom = box!.y + box!.height;
    }
    const overflow = await drawer.evaluate((d) => ({ sw: d.scrollWidth, cw: d.clientWidth }));
    console.log(`round 793: drawer scrollWidth=${overflow.sw} clientWidth=${overflow.cw}`);
    expect(overflow.sw, "drawer must not overflow horizontally").toBeLessThanOrEqual(overflow.cw);
    // Create a poll with a long question and long option labels.
    await drawer.getByPlaceholder("What should we choose?").fill("Where should we go for dinner on Saturday night?");
    await drawer.locator("textarea").fill("The Cheesecake Factory downtown location\nPizza\nSushi bar with a very long name indeed");
    await drawer.getByRole("button", { name: "Start a vote" }).click();
    const question = drawer.getByText("Where should we go for dinner on Saturday night?");
    await expect(question).toBeVisible({ timeout: 15000 });
    // The question and every option button must fit; labels wrap, counts stay put.
    const qBox = await question.boundingBox();
    expect(qBox, "poll question must have a box").not.toBeNull();
    console.log(`round 793: question x=${Math.round(qBox!.x)} right=${Math.round(qBox!.x + qBox!.width)}`);
    expect(qBox!.x + qBox!.width, "poll question must end inside the 320px viewport").toBeLessThanOrEqual(320);
    const optionBtns = drawer.getByRole("button", { name: /^○ / });
    await expect(optionBtns).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      const btn = optionBtns.nth(i);
      const box = await btn.boundingBox();
      expect(box, `option ${i} must have a box`).not.toBeNull();
      console.log(`round 793: option ${i} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
      expect(box!.x, `option ${i} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `option ${i} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
    }
    // Vote for the first option; the count must record.
    await optionBtns.nth(0).click();
    await drawer.getByRole("button", { name: "Save my choice" }).click();
    await expect(drawer.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await expect(drawer.getByRole("button", { name: /^● / })).toHaveCount(1);
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator(".context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the plans panel form and plan card fit at 320px (round 794)", async ({ browser }: { browser: Browser }) => {
  // Round 794: UI-DIRECTION PROBE #16 — Plans tab at 320px
  // (user 2026-11-15: mobile UI first). The Plans panel has a title
  // input, a details textarea, an approval-rule select and a submit
  // button, then renders the plan card: a long wrapping title, a
  // "Still discussing" status, and "I agree" / "I disagree" buttons
  // side by side. At 320px the form must stack inside the drawer, the
  // card must not push anything out, the two decision buttons must
  // both fit without overlapping, and agreeing must actually record.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Plans 320 Tester");
    await page.getByPlaceholder("Email").fill(`r794-plans-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Plans 320 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Plans 320 Room")).toBeVisible();
    // Open the drawer and switch to the Plans tab.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
    await page.locator(".context .tab-strip").getByRole("button", { name: "Plans", exact: true }).click();
    const drawer = page.locator(".context");
    await expect(drawer.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    // Geometry: the form stacks inside the 320px viewport.
    const formControls: [string, Locator][] = [
      ["title", drawer.getByPlaceholder("What are we planning?")],
      ["description", drawer.locator("textarea")],
      ["policy", drawer.locator('select[aria-label="Approval rule"]')],
      ["submit", drawer.getByRole("button", { name: "Create plan" })],
    ];
    let prevBottom = -1;
    for (const [label, el] of formControls) {
      await expect(el).toBeVisible();
      const box = await el.boundingBox();
      expect(box, `${label} must have a box`).not.toBeNull();
      console.log(`round 794: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
      expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
      expect(box!.y, `${label} must stack below the previous control`).toBeGreaterThanOrEqual(prevBottom - 1);
      prevBottom = box!.y + box!.height;
    }
    const overflow = await drawer.evaluate((d) => ({ sw: d.scrollWidth, cw: d.clientWidth }));
    console.log(`round 794: drawer scrollWidth=${overflow.sw} clientWidth=${overflow.cw}`);
    expect(overflow.sw, "drawer must not overflow horizontally").toBeLessThanOrEqual(overflow.cw);
    // Create a plan with a long title; the card must fit and both decision buttons must fit.
    await drawer.getByPlaceholder("What are we planning?").fill("Plan a weekend hiking trip to Mount Tamalpais with the whole group");
    await drawer.locator("textarea").fill("Meet at 8am on Saturday, bring water and snacks, back by sunset if the weather holds up.");
    await drawer.getByRole("button", { name: "Create plan" }).click();
    const title = drawer.getByText("Plan a weekend hiking trip to Mount Tamalpais with the whole group");
    await expect(title).toBeVisible({ timeout: 15000 });
    const titleBox = await title.boundingBox();
    expect(titleBox, "plan title must have a box").not.toBeNull();
    console.log(`round 794: title x=${Math.round(titleBox!.x)} right=${Math.round(titleBox!.x + titleBox!.width)}`);
    expect(titleBox!.x + titleBox!.width, "plan title must end inside the 320px viewport").toBeLessThanOrEqual(320);
    const agreeBtn = drawer.getByRole("button", { name: "I agree" });
    const disagreeBtn = drawer.getByRole("button", { name: "I disagree" });
    for (const [label, btn] of [["agree", agreeBtn], ["disagree", disagreeBtn]] as [string, Locator][]) {
      const box = await btn.boundingBox();
      expect(box, `${label} button must have a box`).not.toBeNull();
      console.log(`round 794: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
      expect(box!.x, `${label} button must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${label} button must end inside the 320px viewport`).toBeLessThanOrEqual(320);
    }
    const agreeBox = await agreeBtn.boundingBox();
    const disagreeBox = await disagreeBtn.boundingBox();
    const overlap = Math.min(agreeBox!.x + agreeBox!.width, disagreeBox!.x + disagreeBox!.width) - Math.max(agreeBox!.x, disagreeBox!.x);
    const verticalOverlap = Math.min(agreeBox!.y + agreeBox!.height, disagreeBox!.y + disagreeBox!.height) - Math.max(agreeBox!.y, disagreeBox!.y);
    expect(overlap <= 0 || verticalOverlap <= 0, "agree and disagree buttons must not overlap").toBe(true);
    // Agreeing as the only human must approve the plan.
    await agreeBtn.click();
    await expect(drawer.getByText("Everyone agreed")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator(".context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the people panel member list fits at 320px (round 795)", async ({ browser }: { browser: Browser }) => {
  // Round 795: UI-DIRECTION PROBE #17 — People tab at 320px
  // (user 2026-11-15: mobile UI first). The People panel lists every
  // member: a chip with the display name + a role label, and for the
  // owner viewing another member a role select plus Remove / Transfer
  // / Message buttons in a flex-wrap row. At 320px a long display
  // name must wrap instead of pushing the row out, the four action
  // controls must wrap inside the viewport without overlapping each
  // other, and Message must actually open the DM dialog.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r795-people-320-member-${unique}@example.com`;
  const ownerName = "People 320 Owner With A Very Long Display Name";
  const memberName = "People 320 Member With A Very Long Display Name";
  const memberContext = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, ownerName, `r795-people-320-owner-${unique}@example.com`);
    await createRoom(owner, "People 320 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    // Member registers at 320px (inline: the register() helper waits
    // for the desktop hero, hidden at phone widths) and joins.
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill(memberName);
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("People 320 Room")).toBeVisible();
    // Owner shrinks to the 320px phone for the probe. The resize
    // effect auto-closes the drawer on the downward crossing past
    // 1207px — but that close lands asynchronously, so a bare
    // .count() snapshot here races it (read 1 before the re-render,
    // then the drawer closes underneath: the 801 gate caught this
    // flake once). Wait for the close to settle first, then open.
    await owner.setViewportSize({ width: 320, height: 568 });
    await expect(owner.locator(".context")).toHaveCount(0, { timeout: 15000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toHaveCount(1);
    await owner.locator(".context .tab-strip").getByRole("button", { name: "People", exact: true }).click();
    const drawer = owner.locator(".context");
    await expect(drawer.getByRole("heading", { name: "People", exact: true })).toBeVisible({ timeout: 15000 });
    // No horizontal overflow in the drawer.
    const overflow = await drawer.evaluate((d) => ({ sw: d.scrollWidth, cw: d.clientWidth }));
    console.log(`round 795: drawer scrollWidth=${overflow.sw} clientWidth=${overflow.cw}`);
    expect(overflow.sw, "drawer must not overflow horizontally").toBeLessThanOrEqual(overflow.cw);
    // Owner row: long name wraps, Owner label shows, row stays inside.
    const ownerRow = drawer.locator("div.mb-2", { hasText: ownerName });
    await ownerRow.scrollIntoViewIfNeeded();
    await expect(ownerRow.locator("small")).toHaveText("Owner");
    const ownerBox = await ownerRow.boundingBox();
    expect(ownerBox, "owner row must have a box").not.toBeNull();
    console.log(`round 795: owner row x=${Math.round(ownerBox!.x)} right=${Math.round(ownerBox!.x + ownerBox!.width)} top=${Math.round(ownerBox!.y)} bottom=${Math.round(ownerBox!.y + ownerBox!.height)}`);
    expect(ownerBox!.x, "owner row must start inside the 320px viewport").toBeGreaterThanOrEqual(0);
    expect(ownerBox!.x + ownerBox!.width, "owner row must end inside the 320px viewport").toBeLessThanOrEqual(320);
    // Member row: long name wraps, Member label shows, all four action
    // controls fit inside the viewport without overlapping each other.
    const memberRow = drawer.locator("div.mb-2", { hasText: memberName });
    await memberRow.scrollIntoViewIfNeeded();
    await expect(memberRow.locator("small")).toHaveText("Member");
    const memberBox = await memberRow.boundingBox();
    expect(memberBox, "member row must have a box").not.toBeNull();
    console.log(`round 795: member row x=${Math.round(memberBox!.x)} right=${Math.round(memberBox!.x + memberBox!.width)} top=${Math.round(memberBox!.y)} bottom=${Math.round(memberBox!.y + memberBox!.height)}`);
    expect(memberBox!.x, "member row must start inside the 320px viewport").toBeGreaterThanOrEqual(0);
    expect(memberBox!.x + memberBox!.width, "member row must end inside the 320px viewport").toBeLessThanOrEqual(320);
    const controls: [string, Locator][] = [
      ["role select", memberRow.getByRole("combobox")],
      ["remove", memberRow.getByRole("button", { name: "Remove", exact: true })],
      ["transfer", memberRow.getByRole("button", { name: "Transfer", exact: true })],
      ["message", memberRow.getByRole("button", { name: "Message", exact: true })],
    ];
    const boxes: [string, { x: number; y: number; width: number; height: number }][] = [];
    for (const [label, el] of controls) {
      await expect(el).toBeVisible();
      const box = await el.boundingBox();
      expect(box, `${label} must have a box`).not.toBeNull();
      console.log(`round 795: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
      expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
      boxes.push([label, box!]);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i][1];
        const b = boxes[j][1];
        const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(overlapX <= 0 || overlapY <= 0, `${boxes[i][0]} and ${boxes[j][0]} must not overlap`).toBe(true);
      }
    }
    // Message actually opens the DM dialog (proves the button is
    // tappable at 320px, not just visible).
    await memberRow.getByRole("button", { name: "Message", exact: true }).click();
    const card = owner.locator("div.fixed.inset-0.z-50 > div");
    await expect(card).toBeVisible();
    await expect(card.getByText("Start a private conversation.")).toBeVisible();
    await card.locator("div.mb-3").getByRole("button", { name: "×", exact: true }).click();
    await expect(card).toHaveCount(0);
    await owner.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(owner.locator(".context")).toHaveCount(0);
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("the remember panel form and memory card fit at 320px (round 796)", async ({ browser }: { browser: Browser }) => {
  // Round 796: UI-DIRECTION PROBE #18 — Remember tab at 320px
  // (user 2026-11-15: mobile UI first). The Remember panel has a form
  // (textarea + expiry select + Add memory button) and renders each
  // memory as a card: long content must wrap (break-words), the footer
  // row (v1 · current + Edit / Revoke) must stay inside the viewport
  // without overlapping, and the Edit form (textarea + Save / Cancel)
  // must fit too.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 796: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
  };
  try {
    // Register inline at 320px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Remember 320 Owner");
    await page.getByPlaceholder("Email").fill(`r796-remember-320-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Remember 320 Room");
    if (await page.locator(".context").count() === 0) {
      await page.getByRole("button", { name: "Room info" }).click();
    }
    await expect(page.locator(".context")).toHaveCount(1);
    await page.locator(".context .tab-strip").getByRole("button", { name: "Remember", exact: true }).click();
    const drawer = page.locator(".context");
    await expect(drawer.getByRole("heading", { name: "Things to remember", exact: true })).toBeVisible({ timeout: 15000 });
    // No horizontal overflow in the drawer.
    const overflow = await drawer.evaluate((d) => ({ sw: d.scrollWidth, cw: d.clientWidth }));
    console.log(`round 796: drawer scrollWidth=${overflow.sw} clientWidth=${overflow.cw}`);
    expect(overflow.sw, "drawer must not overflow horizontally").toBeLessThanOrEqual(overflow.cw);
    // The form controls fit inside the viewport.
    await expectInside(drawer.getByPlaceholder("e.g. Mom does not eat spicy food"), "memory textarea");
    await expectInside(drawer.getByLabel("Expires"), "expiry select");
    await expectInside(drawer.getByRole("button", { name: "Add memory" }), "add memory button");
    // Add a long memory: the card content must wrap inside the
    // viewport and the footer buttons must not overlap each other.
    const memoryText = "Mom does not eat spicy food and she is allergic to peanuts and shellfish, please remember this for the dinner plan";
    await drawer.getByPlaceholder("e.g. Mom does not eat spicy food").fill(memoryText);
    await drawer.getByRole("button", { name: "Add memory" }).click();
    const cardText = drawer.locator("p", { hasText: memoryText });
    await expect(cardText).toBeVisible({ timeout: 15000 });
    await cardText.scrollIntoViewIfNeeded();
    await expectInside(cardText, "memory card text");
    const editBtn = drawer.getByRole("button", { name: "Edit", exact: true });
    const revokeBtn = drawer.getByRole("button", { name: "Revoke", exact: true });
    await editBtn.scrollIntoViewIfNeeded();
    await expectInside(editBtn, "edit button");
    await expectInside(revokeBtn, "revoke button");
    const editBox = await editBtn.boundingBox();
    const revokeBox = await revokeBtn.boundingBox();
    const overlap = Math.min(editBox!.x + editBox!.width, revokeBox!.x + revokeBox!.width) - Math.max(editBox!.x, revokeBox!.x);
    const verticalOverlap = Math.min(editBox!.y + editBox!.height, revokeBox!.y + revokeBox!.height) - Math.max(editBox!.y, revokeBox!.y);
    expect(overlap <= 0 || verticalOverlap <= 0, "edit and revoke buttons must not overlap").toBe(true);
    // The Edit form fits inside the viewport too.
    await editBtn.click();
    const editArea = drawer.getByLabel("Memory content");
    await expect(editArea).toBeVisible({ timeout: 15000 });
    await expectInside(editArea, "edit memory textarea");
    await expectInside(drawer.getByRole("button", { name: "Save", exact: true }), "save button");
    await expectInside(drawer.getByRole("button", { name: "Cancel", exact: true }), "cancel button");
    await drawer.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(cardText).toBeVisible();
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator(".context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the next panel form and action card fit at 320px (round 797)", async ({ browser }: { browser: Browser }) => {
  // Round 797: UI-DIRECTION PROBE #19 — Next tab at 320px
  // (user 2026-11-15: mobile UI first). The Next panel has a form
  // (title input + owner select + datetime-local reminder + Add next
  // step button) and renders each action as a card: a long title must
  // wrap (break-words), the right column (status select + owner
  // select) must stay inside the viewport without covering the title,
  // and flipping the status to DONE must show the ✓ marker.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 797: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
  };
  try {
    // Register inline at 320px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Next 320 Owner");
    await page.getByPlaceholder("Email").fill(`r797-next-320-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Next 320 Room");
    if (await page.locator(".context").count() === 0) {
      await page.getByRole("button", { name: "Room info" }).click();
    }
    await expect(page.locator(".context")).toHaveCount(1);
    await page.locator(".context .tab-strip").getByRole("button", { name: "Next", exact: true }).click();
    const drawer = page.locator(".context");
    await expect(drawer.getByRole("heading", { name: "Next steps", exact: true })).toBeVisible({ timeout: 15000 });
    // No horizontal overflow in the drawer.
    const overflow = await drawer.evaluate((d) => ({ sw: d.scrollWidth, cw: d.clientWidth }));
    console.log(`round 797: drawer scrollWidth=${overflow.sw} clientWidth=${overflow.cw}`);
    expect(overflow.sw, "drawer must not overflow horizontally").toBeLessThanOrEqual(overflow.cw);
    // The form controls fit inside the viewport (the datetime-local
    // input is natively wide, so it gets its own check).
    await expectInside(drawer.getByPlaceholder("What needs to happen next?"), "action title input");
    await expectInside(drawer.locator("label", { hasText: "Owner" }).locator("select"), "owner select");
    await expectInside(drawer.locator("input[type='datetime-local']"), "reminder input");
    await expectInside(drawer.getByRole("button", { name: "Add next step" }), "add next step button");
    // Add a long-titled action due tomorrow: the card title must wrap
    // inside the viewport and the right column must not cover it.
    const actionTitle = "Book the community hall for Saturday and confirm the catering order before Friday noon";
    const due = new Date(Date.now() + 86400000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const dueStr = `${due.getFullYear()}-${pad(due.getMonth() + 1)}-${pad(due.getDate())}T${pad(due.getHours())}:${pad(due.getMinutes())}`;
    await drawer.getByPlaceholder("What needs to happen next?").fill(actionTitle);
    await drawer.locator("input[type='datetime-local']").fill(dueStr);
    await drawer.getByRole("button", { name: "Add next step" }).click();
    const titleSpan = drawer.locator("span", { hasText: actionTitle }).first();
    await expect(titleSpan).toBeVisible({ timeout: 15000 });
    await titleSpan.scrollIntoViewIfNeeded();
    await expectInside(titleSpan, "action card title");
    await expect(drawer.getByText(/Due ·/)).toBeVisible();
    const statusSelect = drawer.locator("select", { hasText: "OPEN" });
    const cardOwnerSelect = drawer.locator("select", { hasText: "Unassigned" });
    await expectInside(statusSelect, "status select");
    await expectInside(cardOwnerSelect, "card owner select");
    const titleBox = await titleSpan.boundingBox();
    const statusBox = await statusSelect.boundingBox();
    const overlap = Math.min(titleBox!.x + titleBox!.width, statusBox!.x + statusBox!.width) - Math.max(titleBox!.x, statusBox!.x);
    const verticalOverlap = Math.min(titleBox!.y + titleBox!.height, statusBox!.y + statusBox!.height) - Math.max(titleBox!.y, statusBox!.y);
    expect(overlap <= 0 || verticalOverlap <= 0, "action title must not overlap the status select").toBe(true);
    // Flipping the status to DONE shows the ✓ marker on the card.
    await statusSelect.selectOption("DONE");
    await expect(titleSpan).toContainText("✓");
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator(".context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room actions menu and share links dialog fit at 320px (round 798)", async ({ browser }: { browser: Browser }) => {
  // Round 798: UI-DIRECTION PROBE #20 — room ⋯ menu at 320px
  // (user 2026-11-15: mobile UI first). The ⋯ menu is fixed right-4
  // top-20 w-48: at 320px it must sit inside the viewport, every item
  // must be visible and stacked without overlap, and picking
  // "Share links" must open a dialog that also fits (card p-4, so
  // x=16–304) and closes cleanly.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 798: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
  };
  try {
    // Register inline at 320px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu 320 Owner");
    await page.getByPlaceholder("Email").fill(`r798-menu-320-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Menu 320 Room");
    await page.getByRole("button", { name: "More room actions" }).click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expectInside(menu, "room actions menu");
    // Every owner item is visible, inside the viewport, and stacked
    // without overlap (no real helper, so Room summary / Reduce noise
    // are hidden by design).
    const itemNames = ["Today digest", "Week digest", "Share links", "Notify me", "中文", "Rename room", "Delete room"];
    let prevBottom = -1;
    for (const name of itemNames) {
      const item = menu.getByRole("button", { name });
      await expect(item).toBeVisible();
      await expectInside(item, `menu item ${name}`);
      const box = await item.boundingBox();
      expect(box!.y, `menu item ${name} must start below the previous item`).toBeGreaterThanOrEqual(prevBottom);
      prevBottom = box!.y + box!.height;
    }
    // Picking Share links opens a dialog that fits at 320px.
    await menu.getByRole("button", { name: "Share links" }).click();
    const dialog = page.locator("div.fixed.inset-0.z-50", { hasText: "Share links" });
    await expect(dialog.getByRole("heading", { name: "Share links", exact: true })).toBeVisible({ timeout: 15000 });
    await expect(dialog.getByText("No share links yet.")).toBeVisible();
    const card = dialog.locator("div.max-w-md");
    await expectInside(card, "share links dialog card");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await expect(menu).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await expect(menu).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the at-mention picker fits at 320px and inserts the mention (round 799)", async ({ browser }: { browser: Browser }) => {
  // Round 799: UI-DIRECTION PROBE #21 — @-mention picker at 320px
  // (user 2026-11-15: mobile UI first). The picker is absolute
  // bottom-full left-2 w-64 above the composer: at 320px it must sit
  // inside the viewport, the option (name + role description) must fit
  // and be tappable, and picking it must insert the @-mention chip
  // into the composer so the message can be sent.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 799: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
  };
  try {
    // Register inline at 320px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention 320 Owner");
    await page.getByPlaceholder("Email").fill(`r799-mention-320-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Mention 320 Room");
    // Add a real helper (default Ollama provider) so the @ list is
    // non-empty — same flow as round 792.
    await page.getByRole("button", { name: "Add helper" }).first().click();
    await expect(page.getByPlaceholder("Name, e.g. Planner")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Name, e.g. Planner").fill("Mention320");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Mention320").first()).toBeVisible({ timeout: 30000 });
    // Type @ to open the picker.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.pressSequentially("@Men", { delay: 50 });
    const picker = page.getByRole("listbox");
    await expect(picker).toBeVisible({ timeout: 15000 });
    await expectInside(picker, "mention picker");
    const option = picker.getByRole("button", { name: /Mention320/ });
    await expect(option).toBeVisible();
    await expectInside(option, "mention option");
    // Picking inserts the @-mention into the composer.
    await option.click();
    await expect(picker).toHaveCount(0);
    const value = await composer.inputValue();
    expect(value, "composer must contain the picked mention").toContain("@Mention320");
    // Send the @-message: the user message lands in the thread
    // (the helper's generation runs in the background; the test does
    // not wait for it).
    await composer.pressSequentially(" hello from 320", { delay: 30 });
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "hello from 320" }).first()).toBeVisible({ timeout: 30000 });
  } finally {
    await ctx.close();
  }
});

test("a very long room name truncates instead of pushing the menu offscreen at 320px (round 800)", async ({ browser }: { browser: Browser }) => {
  // Round 800: UI-DIRECTION PROBE #22 — long room name at 320px
  // (user 2026-11-15: mobile UI first). The header shows the room
  // name in a <b class="block truncate"> next to the actions row
  // (search, Invite, Highlights, Info, bell, ⋯). With a 60-char name
  // the title must truncate with an ellipsis and stay inside the
  // viewport, the actions row must not overflow, and the ⋯ toggle
  // must stay visible and tappable (the menu itself was verified in
  // round 798).
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const longName = "超长房间名测试截断标题会不会把菜单按钮顶出屏幕ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890";
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 800: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
  };
  try {
    // Register inline at 320px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Long Name 320 Owner");
    await page.getByPlaceholder("Email").fill(`r800-longname-320-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, longName);
    await expect(page.locator("header").getByText(longName.slice(0, 12))).toBeVisible();
    // The title truncates: its content is wider than its box, and
    // the box itself stays inside the viewport.
    const title = page.locator("header b.truncate");
    await expect(title).toBeVisible();
    await expectInside(title, "room title");
    const truncated = await title.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, overflow: getComputedStyle(el).textOverflow }));
    console.log(`round 800: title scrollWidth=${truncated.sw} clientWidth=${truncated.cw} text-overflow=${truncated.overflow}`);
    expect(truncated.sw, "the long title must overflow its box (i.e. it truncates)").toBeGreaterThan(truncated.cw);
    expect(truncated.overflow, "the title must use an ellipsis").toBe("ellipsis");
    // The actions row does not overflow horizontally.
    const actions = page.locator("header .room-primary-actions");
    const rowOverflow = await actions.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    console.log(`round 800: actions row scrollWidth=${rowOverflow.sw} clientWidth=${rowOverflow.cw}`);
    expect(rowOverflow.sw, "the actions row must not overflow horizontally").toBeLessThanOrEqual(rowOverflow.cw);
    // The ⋯ toggle stays visible, inside the viewport, and opens
    // the menu (proving the long name did not cover it).
    const toggle = page.getByRole("button", { name: "More room actions" });
    await expect(toggle).toBeVisible();
    await expectInside(toggle, "more room actions toggle");
    await toggle.click();
    await expect(page.locator(".room-more-menu")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the room header actions row fits at 390px (round 801)", async ({ browser }: { browser: Browser }) => {
  // Round 801: UI-DIRECTION PROBE #23 — header actions row at 390px
  // (user 2026-11-15: mobile UI first). The 779/780 fixes left the
  // 320px row at exactly 0 margin (scrollWidth=clientWidth=296);
  // this round checks the same row at 390px (iPhone 15): it must not
  // overflow, every action button must be inside the viewport, and
  // the header must stay a small share of the 844px viewport.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 801: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 390px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 390px viewport`).toBeLessThanOrEqual(390);
  };
  try {
    // Register inline at 390px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Header 390 Owner");
    await page.getByPlaceholder("Email").fill(`r801-header-390-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Header 390 Room");
    await expect(page.locator("header").getByText("Header 390 Room")).toBeVisible();
    // The actions row fits (no overflow). Note: like 320px (round 779),
    // the row sits at exactly 0 margin here too — fragile per the
    // <10px band-edge lesson, but it fits and every button is inside
    // the viewport, so this is an observation, not a bug.
    const actions = page.locator("header .room-primary-actions");
    const rowOverflow = await actions.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    console.log(`round 801: actions row scrollWidth=${rowOverflow.sw} clientWidth=${rowOverflow.cw} margin=${rowOverflow.cw - rowOverflow.sw}`);
    expect(rowOverflow.sw, "the actions row must not overflow horizontally").toBeLessThanOrEqual(rowOverflow.cw);
    // Every action control is inside the viewport.
    await expectInside(page.getByRole("button", { name: "Search messages" }), "search button");
    const searchInput = page.locator("header input.room-search");
    if (await searchInput.isVisible()) await expectInside(searchInput, "search input");
    await expectInside(page.getByRole("button", { name: "Invite people" }), "invite button");
    await expectInside(page.getByRole("button", { name: "Highlights" }), "highlights button");
    await expectInside(page.getByRole("button", { name: "Room info" }), "room info button");
    await expectInside(page.getByRole("button", { name: "Notifications" }), "notifications button");
    await expectInside(page.getByRole("button", { name: "More room actions" }), "more room actions toggle");
    // The header stays a small share of the viewport.
    const headerBox = await page.locator("header").boundingBox();
    expect(headerBox, "header must have a box").not.toBeNull();
    console.log(`round 801: header height=${Math.round(headerBox!.height)} viewport=844 share=${Math.round((headerBox!.height / 844) * 100)}%`);
    expect(headerBox!.height, "the header must stay under 25% of the 844px viewport").toBeLessThan(844 * 0.25);
  } finally {
    await ctx.close();
  }
});

test("the mobile search row fits at 320px and filters messages (round 802)", async ({ browser }: { browser: Browser }) => {
  // Round 802: UI-DIRECTION PROBE #24 — mobile search at 320px
  // (user 2026-11-15: mobile UI first). At phone widths the header
  // search input is hidden and the 🔍 button toggles a
  // .mobile-search-row under the header (input flexes, × closes it).
  // Tapping 🔍 must show a row that fits in the viewport, typing a
  // query must filter the message list, and closing must restore it.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 802: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
  };
  try {
    // Register inline at 320px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Search 320 Owner");
    await page.getByPlaceholder("Email").fill(`r802-search-320-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Search 320 Room");
    // Two distinct messages to filter between.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("apple banana cherry");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" }).first()).toBeVisible({ timeout: 30000 });
    await composer.fill("zebra mango kiwi");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible({ timeout: 30000 });
    // The row is hidden until the 🔍 button opens it.
    await expect(page.locator(".mobile-search-row")).toHaveCount(0);
    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible({ timeout: 15000 });
    await expectInside(row, "mobile search row");
    const input = row.locator("input");
    await expect(input).toBeVisible();
    await expectInside(input, "mobile search input");
    await expectInside(row.getByRole("button", { name: "Close search" }), "close search button");
    // Typing filters the list down to the matching message.
    await input.fill("mango");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" })).toHaveCount(0, { timeout: 15000 });
    // Closing restores the full list.
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("editing a message fits at 390px and saves the edit (round 824)", async ({ browser }: { browser: Browser }) => {
  // Round 824: UI-DIRECTION PROBE #46 — message editing at 390px
  // (user 2026-11-15: mobile UI first). 803 flow rechecked at
  // 390px: the ⋯ menu's Edit item opens an "Editing message"
  // banner above the composer and turns the composer into save
  // mode (✓). The banner row, its ×, the composer input and the
  // ✓ must all stay inside the 390px viewport, and saving must
  // update the text with an "(edited)" marker. The cancel path
  // (banner ×) must clear the banner and empty the composer.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 824: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 390px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 390px viewport`).toBeLessThanOrEqual(390);
  };
  try {
    // Register inline at 390px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit 390 Owner");
    await page.getByPlaceholder("Email").fill(`r824-edit-390-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Edit 390 Room");
    await sendMessage(page, "edit me please");
    const article = page.locator("article[data-message-id]").filter({ hasText: "edit me please" }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    // Open the ⋯ menu and tap Edit.
    await article.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    // The "Editing message" banner appears above the composer.
    const bannerText = page.getByText("Editing message");
    await expect(bannerText).toBeVisible({ timeout: 15000 });
    const bannerRow = bannerText.locator("xpath=..");
    await expectInside(bannerRow, "editing banner row");
    await expectInside(bannerRow.getByRole("button"), "editing banner cancel button");
    // The composer now holds the original text and shows a ✓ save
    // button instead of the send arrow.
    const composer = page.getByPlaceholder(/Share a thought/);
    await expect(composer).toHaveValue("edit me please");
    await expectInside(composer, "composer input in edit mode");
    const saveButton = page.getByRole("button", { name: "Save" });
    await expect(saveButton).toBeVisible({ timeout: 15000 });
    await expectInside(saveButton, "save button");
    // Replace the text and save: the message updates and gains an
    // "(edited)" marker.
    await composer.fill("edited text here");
    await saveButton.click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "edited text here" }).first()).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("(edited)").first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Editing message")).toHaveCount(0);
    // Cancel path: reopen edit, then tap the banner × — the banner
    // clears and the composer empties.
    const editedArticle = page.locator("article[data-message-id]").filter({ hasText: "edited text here" }).first();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible({ timeout: 15000 });
    await expect(composer).toHaveValue("edited text here");
    const bannerText2 = page.getByText("Editing message");
    await bannerText2.locator("xpath=..").getByRole("button").click();
    await expect(page.getByText("Editing message")).toHaveCount(0);
    await expect(composer).toHaveValue("");
    await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("editing a message fits at 320px and saves the edit (round 803)", async ({ browser }: { browser: Browser }) => {
  // Round 803: UI-DIRECTION PROBE #25 — message editing at 320px
  // (user 2026-11-15: mobile UI first). The ⋯ menu's Edit item opens
  // an "Editing message" banner above the composer and turns the
  // composer into save mode (✓). The banner row, its ×, the composer
  // input and the ✓ must all stay inside the 320px viewport, and
  // saving must update the text with an "(edited)" marker. The cancel
  // path (banner ×) must clear the banner and empty the composer.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 803: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 320px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 320px viewport`).toBeLessThanOrEqual(320);
  };
  try {
    // Register inline at 320px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit 320 Owner");
    await page.getByPlaceholder("Email").fill(`r803-edit-320-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Edit 320 Room");
    await sendMessage(page, "edit me please");
    const article = page.locator("article[data-message-id]").filter({ hasText: "edit me please" }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    // Open the ⋯ menu and tap Edit.
    await article.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    // The "Editing message" banner appears above the composer.
    const bannerText = page.getByText("Editing message");
    await expect(bannerText).toBeVisible({ timeout: 15000 });
    const bannerRow = bannerText.locator("xpath=..");
    await expectInside(bannerRow, "editing banner row");
    await expectInside(bannerRow.getByRole("button"), "editing banner cancel button");
    // The composer now holds the original text and shows a ✓ save
    // button instead of the send arrow.
    const composer = page.getByPlaceholder(/Share a thought/);
    await expect(composer).toHaveValue("edit me please");
    await expectInside(composer, "composer input in edit mode");
    const saveButton = page.getByRole("button", { name: "Save" });
    await expect(saveButton).toBeVisible({ timeout: 15000 });
    await expectInside(saveButton, "save button");
    // Replace the text and save: the message updates and gains an
    // "(edited)" marker.
    await composer.fill("edited text here");
    await saveButton.click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "edited text here" }).first()).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("(edited)").first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Editing message")).toHaveCount(0);
    // Cancel path: reopen edit, then tap the banner × — the banner
    // clears and the composer empties.
    const editedArticle = page.locator("article[data-message-id]").filter({ hasText: "edited text here" }).first();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible({ timeout: 15000 });
    await expect(composer).toHaveValue("edited text here");
    const bannerText2 = page.getByText("Editing message");
    await bannerText2.locator("xpath=..").getByRole("button").click();
    await expect(page.getByText("Editing message")).toHaveCount(0);
    await expect(composer).toHaveValue("");
    await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the image lightbox fits at 320px and closes from its × button (round 804)", async ({ browser }: { browser: Browser }) => {
  // Round 804: the round-9 lightbox flow re-checked at 320px, where the
  // overlay is inset-0 with p-4 and the image is capped at 92vw — the
  // × button sits absolute right-4 top-4 and must stay inside the
  // viewport and tappable. Same mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Lightbox 320 Tester");
    await page.getByPlaceholder("Email").fill(`r804-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox 320 Room");
    const dataUrl = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 1200; c.height = 900;
      const ctx2 = c.getContext("2d")!;
      ctx2.fillStyle = "#c0392b"; ctx2.fillRect(0, 0, 1200, 900);
      ctx2.fillStyle = "#ffffff"; ctx2.font = "80px sans-serif"; ctx2.fillText("LIGHTBOX", 300, 470);
      return c.toDataURL("image/png");
    });
    await page.locator('input[type="file"]').setInputFiles({ name: "big320.png", buffer: Buffer.from(dataUrl.split(",")[1], "base64"), mimeType: "image/png" });
    await expect(page.getByText("big320.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("our big photo 320");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]").filter({ hasText: "our big photo 320" }).first();
    await expect(article).toBeVisible({ timeout: 15000 });
    const toggle = article.getByRole("button", { name: /Preview image|Hide image/ });
    await expect(toggle).toBeVisible({ timeout: 15000 });
    if ((await toggle.textContent())?.includes("Preview image")) {
      await toggle.click();
    }
    const inline = article.locator("img");
    await expect(inline).toBeVisible({ timeout: 15000 });
    await inline.click();
    const dialog = page.getByRole("dialog", { name: "Image preview" });
    await expect(dialog).toBeVisible({ timeout: 15000 });
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox, "lightbox dialog").toBeTruthy();
    expect(dialogBox!.x, "dialog left").toBeGreaterThanOrEqual(0);
    expect(dialogBox!.x + dialogBox!.width, "dialog right edge").toBeLessThanOrEqual(320);
    const big = dialog.locator("img");
    const bigBox = await big.boundingBox();
    expect(bigBox, "lightbox image").toBeTruthy();
    expect(bigBox!.x, "image left").toBeGreaterThanOrEqual(0);
    expect(bigBox!.x + bigBox!.width, "image right edge").toBeLessThanOrEqual(320);
    expect(bigBox!.height, "image height").toBeGreaterThan(150);
    const close = dialog.getByRole("button", { name: "Close" });
    const closeBox = await close.boundingBox();
    expect(closeBox, "close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(320);
    await close.click();
    await expect(dialog).toHaveCount(0);
    // Escape closes it too on reopen.
    await inline.click();
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel fits at 320px with a real pinned message inside (round 805)", async ({ browser }: { browser: Browser }) => {
  // Round 805: the round-774 Highlights flow re-checked at 320px, where
  // the floating panel is min(24rem, 100vw-2rem) wide — 288px at this
  // width, right-4 — and must not paint past either edge, with a real
  // pinned message inside and the × close button reachable. Same
  // mobile-safe registration as round 137; the hover before "More
  // actions" is kept from the desktop flow (round 761 proved it works
  // in emulation).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights 320 Tester");
    await page.getByPlaceholder("Email").fill(`r805-highlight-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Highlights 320 Room");
    await sendMessage(page, "HIGHLIGHT 320 TARGET");
    const target = page.locator("article[data-message-id]").filter({ hasText: "HIGHLIGHT 320 TARGET" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Pin message" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible();
    await expect(panel.filter({ hasText: "HIGHLIGHT 320 TARGET" }).first()).toBeVisible();
    const box = await panel.boundingBox();
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(320);
    const close = panel.getByRole("button", { name: "×" });
    const closeBox = await close.boundingBox();
    expect(closeBox, "panel close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(320);
    await close.click();
    await expect(panel).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("a shared message page fits at 320px for an anonymous reader (round 806)", async ({ browser }: { browser: Browser }) => {
  // Round 806: the round-13 share-link reader view re-checked at 320px
  // for an anonymous reader (fresh context, no login). The shared page
  // is a centered max-w-xl card with p-6; a long message plus one long
  // unbroken word must wrap inside the card (break-words) without
  // pushing the page past the viewport edge. The share dialog itself
  // was probed at 320px in round 798; this is the reader side.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Share Reader 320 Owner");
    await page.getByPlaceholder("Email").fill(`r806-share-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Share Reader 320 Room");
    const text = "SHAREME 320 READER: a very long shared message that should wrap nicely inside the narrow card without pushing past the viewport edge, plus averyveryverylongunbrokenwordthatmustwrap";
    await sendMessage(page, text);
    const article = page.locator("article[data-message-id]").filter({ hasText: "SHAREME 320 READER" }).first();
    await expect(article).toBeVisible();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: /Share message link/ }).click();
    await expect(article.locator("p.break-all")).toBeVisible({ timeout: 15000 });
    const url = await article.locator("p.break-all").textContent();
    expect(url).toBeTruthy();
    expect(url).toContain("/shared/messages/");
    const absolute = url!.startsWith("http") ? url! : `http://127.0.0.1:3100${url!}`;
    const anon = await browser.newContext({ viewport: { width: 320, height: 568 } });
    const anonPage = await anon.newPage();
    try {
      await anonPage.goto(absolute);
      await expect(anonPage.getByText("SHAREME 320 READER")).toBeVisible({ timeout: 15000 });
      await expect(anonPage.getByText(/From a room member/)).toBeVisible();
      await expect(anonPage.getByRole("heading", { name: "CommonRoom" })).toBeVisible();
      const card = anonPage.locator("article").first();
      const cardBox = await card.boundingBox();
      expect(cardBox, "shared card").toBeTruthy();
      expect(cardBox!.x, "card left").toBeGreaterThanOrEqual(0);
      expect(cardBox!.x + cardBox!.width, "card right edge").toBeLessThanOrEqual(320);
      const scrollWidth = await anonPage.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(320);
    } finally {
      await anon.close();
    }
  } finally {
    await ctx.close();
  }
});

test("a forwarded message card fits at 320px with its marker (round 807)", async ({ browser }: { browser: Browser }) => {
  // Round 807: the round-5 forward flow re-checked at 320px. Forwarding
  // itself still goes through the native prompt (deliberate scope choice
  // from PR #16); this probe checks the result: the forwarded copy with
  // its "Forwarded from" marker must render inside the 320px viewport,
  // with the long content wrapping instead of overflowing. Same
  // mobile-safe registration as round 137; the dialog handler is
  // registered before the Forward click (native dialogs must be armed
  // first).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Forward 320 Tester");
    await page.getByPlaceholder("Email").fill(`r807-forward-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Forward 320 Room");
    await sendMessage(page, "FORWARD 320 TARGET: a very long message to forward so the copy and its marker have to wrap inside the narrow thread without pushing past the viewport edge");
    const original = page.locator("article[data-message-id]").filter({ hasText: "FORWARD 320 TARGET" }).first();
    await expect(original).toBeVisible();
    page.on("dialog", (dialog) => dialog.accept(""));
    await original.hover();
    await original.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Forward message" }).click();
    const forwarded = page.locator("article[data-message-id]").filter({ hasText: "FORWARD 320 TARGET" }).nth(1);
    await expect(forwarded).toBeVisible({ timeout: 15000 });
    await expect(forwarded.getByText(/Forwarded from/)).toBeVisible();
    const box = await forwarded.boundingBox();
    expect(box, "forwarded card").toBeTruthy();
    expect(box!.x, "card left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "card right edge").toBeLessThanOrEqual(320);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(320);
  } finally {
    await ctx.close();
  }
});

test("a very long attachment filename wraps inside the message card at 320px (round 808)", async ({ browser }: { browser: Browser }) => {
  // Round 808: the round-764 filename check re-checked at 320px with a
  // ~90-character ASCII filename instead of a Chinese one. The 📎 button
  // in the message carries the full name; at 320px it must wrap or
  // truncate inside the card instead of pushing the message (or the
  // page) past the viewport edge. Same mobile-safe registration as
  // round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Long Name 320 Tester");
    await page.getByPlaceholder("Email").fill(`r808-longname-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Long Name 320 Room");
    const name = "a-very-long-filename-that-keeps-going-and-going-and-going-and-going-and-going-0123456789.txt";
    await page.locator('input[type="file"]').setInputFiles({ name, buffer: Buffer.from("LONG-NAME-CONTENT"), mimeType: "text/plain" });
    await expect(page.getByText(`📎 ${name}`, { exact: true })).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("long name file 320");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const message = page.locator("article[data-message-id]").filter({ hasText: "long name file 320" }).first();
    await expect(message).toBeVisible({ timeout: 15000 });
    const chip = message.getByRole("button", { name: `📎 ${name}` });
    await expect(chip).toBeVisible();
    const chipBox = await chip.boundingBox();
    expect(chipBox, "attachment chip").toBeTruthy();
    expect(chipBox!.x, "chip left").toBeGreaterThanOrEqual(0);
    expect(chipBox!.x + chipBox!.width, "chip right edge").toBeLessThanOrEqual(320);
    const cardBox = await message.boundingBox();
    expect(cardBox, "message card").toBeTruthy();
    expect(cardBox!.x, "card left").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "card right edge").toBeLessThanOrEqual(320);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(320);
  } finally {
    await ctx.close();
  }
});

test("the Highlights Saved-by-me section fits at 320px (round 809)", async ({ browser }: { browser: Browser }) => {
  // Round 809: the companion to round 805, which checked the Pinned
  // section. Save a long message from its menu, open Highlights, and
  // check the "Saved by me" section renders the message inside the
  // 320px panel (same min(24rem, 100vw-2rem) geometry) with the ×
  // close button reachable. Same mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Saved 320 Tester");
    await page.getByPlaceholder("Email").fill(`r809-saved-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Saved 320 Room");
    await sendMessage(page, "SAVED 320 TARGET: a very long message to save so the Saved-by-me row has to wrap inside the narrow panel without pushing past the viewport edge");
    const target = page.locator("article[data-message-id]").filter({ hasText: "SAVED 320 TARGET" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Save message" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByText("Saved by me")).toBeVisible();
    await expect(panel.filter({ hasText: "SAVED 320 TARGET" }).first()).toBeVisible();
    const box = await panel.boundingBox();
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(320);
    const close = panel.getByRole("button", { name: "×" });
    const closeBox = await close.boundingBox();
    expect(closeBox, "panel close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(320);
    await close.click();
    await expect(panel).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("replying to a message shows the quote block inside the viewport at 320px (round 810)", async ({ browser }: { browser: Browser }) => {
  // Round 810: the message reply flow at 320px, not probed before. Send a
  // long message, hit Reply on its action row: the "Replying to …" strip
  // appears above the composer with a × to cancel. Send a long reply: the
  // new card carries a "↪ {original}" quote block (line-clamp-2,
  // border-l-2) above the reply body. Strip, quote and card must all sit
  // inside the 320px viewport with no horizontal overflow. Same
  // mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Reply 320 Tester");
    await page.getByPlaceholder("Email").fill(`r810-reply-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Reply 320 Room");
    await sendMessage(page, "REPLY 320 TARGET: a very long original message that will be quoted when someone replies to it so the quote block has to wrap inside the narrow thread without pushing past the viewport edge");
    const original = page.locator("article[data-message-id]").filter({ hasText: "REPLY 320 TARGET" }).first();
    await expect(original).toBeVisible();
    await original.hover();
    await original.getByRole("button", { name: "Reply" }).click();
    const strip = page.locator("div.rounded-xl", { hasText: "Replying to Reply 320 Tester" });
    await expect(strip).toBeVisible();
    const stripBox = await strip.boundingBox();
    expect(stripBox, "reply strip").toBeTruthy();
    expect(stripBox!.x, "strip left").toBeGreaterThanOrEqual(0);
    expect(stripBox!.x + stripBox!.width, "strip right edge").toBeLessThanOrEqual(320);
    const stripClose = strip.getByRole("button", { name: "×" });
    const stripCloseBox = await stripClose.boundingBox();
    expect(stripCloseBox, "strip close button").toBeTruthy();
    expect(stripCloseBox!.x, "strip close left").toBeGreaterThanOrEqual(0);
    expect(stripCloseBox!.x + stripCloseBox!.width, "strip close right edge").toBeLessThanOrEqual(320);
    await sendMessage(page, "REPLY 320 ANSWER: a very long reply to the quoted message so both the quote block and the reply body have to wrap inside the narrow card without pushing past the viewport edge");
    const reply = page.locator("article[data-message-id]").filter({ hasText: "REPLY 320 ANSWER" }).first();
    await expect(reply).toBeVisible({ timeout: 15000 });
    const quote = reply.locator("div.border-l-2");
    await expect(quote).toBeVisible();
    await expect(quote).toContainText("REPLY 320 TARGET");
    const quoteBox = await quote.boundingBox();
    expect(quoteBox, "quote block").toBeTruthy();
    expect(quoteBox!.x, "quote left").toBeGreaterThanOrEqual(0);
    expect(quoteBox!.x + quoteBox!.width, "quote right edge").toBeLessThanOrEqual(320);
    const cardBox = await reply.boundingBox();
    expect(cardBox, "reply card").toBeTruthy();
    expect(cardBox!.x, "card left").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "card right edge").toBeLessThanOrEqual(320);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(320);
    // Cancel path: open Reply again, then dismiss the strip with ×.
    await original.hover();
    await original.getByRole("button", { name: "Reply" }).click();
    await expect(strip).toBeVisible();
    await stripClose.click();
    await expect(strip).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting a room from the header menu returns to the room list at 320px (round 811)", async ({ browser }: { browser: Browser }) => {
  // Round 811: the delete-room flow at 320px, not probed before (round5
  // has a desktop version). Open the header ⋯ menu, hit "Delete room",
  // accept the native confirm: the room is cascade-deleted and the app
  // returns to the room list. The list, its "New room" button and the
  // deleted room's absence must all render inside the 320px viewport
  // with no horizontal overflow. Same mobile-safe registration as
  // round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 320 Tester");
    await page.getByPlaceholder("Email").fill(`r811-delete-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Delete 320 Room");
    await sendMessage(page, "DELETE 320 TARGET: a message in the room that is about to be deleted");
    const menuToggle = page.getByRole("button", { name: "More room actions" });
    await menuToggle.click();
    const deleteButton = page.getByRole("button", { name: /Delete room/ });
    await expect(deleteButton).toBeVisible();
    const menuBox = await deleteButton.boundingBox();
    expect(menuBox, "delete menu item").toBeTruthy();
    expect(menuBox!.x, "menu item left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu item right edge").toBeLessThanOrEqual(320);
    page.on("dialog", (dialog) => dialog.accept());
    await deleteButton.click();
    const newRoom = page.locator("aside").getByRole("button", { name: /New room/ });
    await expect(newRoom).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Delete 320 Room")).toHaveCount(0);
    await expect(page.getByText("Delete 320 Room")).toHaveCount(0);
    const newRoomBox = await newRoom.boundingBox();
    expect(newRoomBox, "new room button").toBeTruthy();
    expect(newRoomBox!.x, "new room left").toBeGreaterThanOrEqual(0);
    expect(newRoomBox!.x + newRoomBox!.width, "new room right edge").toBeLessThanOrEqual(320);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(320);
  } finally {
    await ctx.close();
  }
});

test("a voice note sent in a DM renders its player inside the viewport at 320px (round 812)", async ({ browser }: { browser: Browser }) => {
  // Round 812: the DM voice-note player at 320px, not probed before
  // (round 788 covered the DM dialog + text send; round 9 round 8
  // covered room voice send). Same two-user setup as round 788: the
  // member on a 320x568 phone opens a DM with the owner from People,
  // records a voice note with the fake mic, stops it, and the sent
  // voice message shows a "▶️ Play voice note" button. Tapping it
  // loads an <audio controls> player (max-w-full) plus a playback
  // speed select, all inside the 85%-wide bubble in the dialog card.
  // Play button, player and select must all sit inside the 320px
  // viewport with no horizontal overflow.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r812-dmvoice-320-member-${unique}@example.com`;
  const memberContext = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "DM Voice 320 Owner", `r812-dmvoice-320-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("DM Voice 320 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Voice 320 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Voice 320 Room")).toBeVisible();
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context .tab-strip").getByRole("button", { name: "People", exact: true }).click();
    await member.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const card = member.locator("div.fixed.inset-0.z-50 > div");
    await expect(card).toBeVisible();
    await expect(card.getByRole("button", { name: "Add attachment" })).toBeEnabled({ timeout: 15000 });
    const mic = card.getByTitle("Record voice");
    await mic.click();
    await expect(card.locator(".recording-active")).toHaveCount(1);
    await member.waitForTimeout(1500);
    await card.getByTitle("Record voice").click();
    const playButton = card.getByRole("button", { name: /Play voice note/ });
    await expect(playButton).toBeVisible({ timeout: 30000 });
    const playBox = await playButton.boundingBox();
    expect(playBox, "play voice button").toBeTruthy();
    expect(playBox!.x, "play button left").toBeGreaterThanOrEqual(0);
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(320);
    await playButton.click();
    const audio = card.locator("audio");
    await expect(audio).toBeVisible({ timeout: 15000 });
    const audioBox = await audio.boundingBox();
    expect(audioBox, "audio player").toBeTruthy();
    expect(audioBox!.x, "player left").toBeGreaterThanOrEqual(0);
    expect(audioBox!.x + audioBox!.width, "player right edge").toBeLessThanOrEqual(320);
    const speed = card.getByLabel(/Playback speed/);
    await expect(speed).toBeVisible();
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(320);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(320);
    await card.locator("div.mb-3").getByRole("button", { name: "×", exact: true }).click();
    await expect(member.locator("div.fixed.inset-0.z-50 > div")).toHaveCount(0);
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("the image lightbox fits at 390px and closes from its × button (round 813)", async ({ browser }: { browser: Browser }) => {
  // Round 813: the round-804 lightbox flow re-checked at 390px (iPhone
  // 15 width, 390x844). Same overlay: inset-0 dialog with p-4, image
  // capped at 92vw, × button absolute right-4 top-4. At 390px the
  // image renders wider (~359px) than at 320px, so the close button
  // and the image edge are re-checked against the 390px viewport.
  // Same mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Lightbox 390 Tester");
    await page.getByPlaceholder("Email").fill(`r813-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox 390 Room");
    const dataUrl = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 1200; c.height = 900;
      const ctx2 = c.getContext("2d")!;
      ctx2.fillStyle = "#c0392b"; ctx2.fillRect(0, 0, 1200, 900);
      ctx2.fillStyle = "#ffffff"; ctx2.font = "80px sans-serif"; ctx2.fillText("LIGHTBOX", 300, 470);
      return c.toDataURL("image/png");
    });
    await page.locator('input[type="file"]').setInputFiles({ name: "big390.png", buffer: Buffer.from(dataUrl.split(",")[1], "base64"), mimeType: "image/png" });
    await expect(page.getByText("big390.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("our big photo 390");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]").filter({ hasText: "our big photo 390" }).first();
    await expect(article).toBeVisible({ timeout: 15000 });
    const toggle = article.getByRole("button", { name: /Preview image|Hide image/ });
    await expect(toggle).toBeVisible({ timeout: 15000 });
    if ((await toggle.textContent())?.includes("Preview image")) {
      await toggle.click();
    }
    const inline = article.locator("img");
    await expect(inline).toBeVisible({ timeout: 15000 });
    await inline.click();
    const dialog = page.getByRole("dialog", { name: "Image preview" });
    await expect(dialog).toBeVisible({ timeout: 15000 });
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox, "lightbox dialog").toBeTruthy();
    expect(dialogBox!.x, "dialog left").toBeGreaterThanOrEqual(0);
    expect(dialogBox!.x + dialogBox!.width, "dialog right edge").toBeLessThanOrEqual(390);
    const big = dialog.locator("img");
    const bigBox = await big.boundingBox();
    expect(bigBox, "lightbox image").toBeTruthy();
    expect(bigBox!.x, "image left").toBeGreaterThanOrEqual(0);
    expect(bigBox!.x + bigBox!.width, "image right edge").toBeLessThanOrEqual(390);
    expect(bigBox!.height, "image height").toBeGreaterThan(150);
    const close = dialog.getByRole("button", { name: "Close" });
    const closeBox = await close.boundingBox();
    expect(closeBox, "lightbox close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(390);
    await close.click();
    await expect(dialog).toHaveCount(0);
    await inline.click();
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel fits at 390px with a real pinned message inside (round 814)", async ({ browser }: { browser: Browser }) => {
  // Round 814: the round-805 Highlights flow re-checked at 390px
  // (iPhone 15 width, 390x844). The floating panel is
  // min(24rem, 100vw-2rem) wide — 358px at this width — and must not
  // paint past either edge, with a real pinned message inside and
  // the × close button reachable. Same mobile-safe registration as
  // round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights 390 Tester");
    await page.getByPlaceholder("Email").fill(`r814-highlight-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Highlights 390 Room");
    await sendMessage(page, "HIGHLIGHT 390 TARGET: a very long pinned message so the Highlights panel row has to wrap inside the narrow panel without pushing past the viewport edge");
    const target = page.locator("article[data-message-id]").filter({ hasText: "HIGHLIGHT 390 TARGET" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Pin message" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible();
    await expect(panel.filter({ hasText: "HIGHLIGHT 390 TARGET" }).first()).toBeVisible();
    const box = await panel.boundingBox();
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(390);
    const close = panel.getByRole("button", { name: "×" });
    const closeBox = await close.boundingBox();
    expect(closeBox, "panel close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(390);
    await close.click();
    await expect(panel).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("replying to a message shows the quote block inside the viewport at 390px (round 815)", async ({ browser }: { browser: Browser }) => {
  // Round 815: the round-810 reply flow re-checked at 390px (iPhone
  // 15 width, 390x844). Same flow: Reply on a long message shows the
  // "Replying to …" strip above the composer with a × to cancel;
  // sending a long reply renders the "↪ {original}" quote block
  // (line-clamp-2, border-l-2) above the reply body. Strip, quote
  // and card must all sit inside the 390px viewport with no
  // horizontal overflow. Same mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Reply 390 Tester");
    await page.getByPlaceholder("Email").fill(`r815-reply-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Reply 390 Room");
    await sendMessage(page, "REPLY 390 TARGET: a very long original message that will be quoted when someone replies to it so the quote block has to wrap inside the wider thread without pushing past the viewport edge");
    const original = page.locator("article[data-message-id]").filter({ hasText: "REPLY 390 TARGET" }).first();
    await expect(original).toBeVisible();
    await original.hover();
    await original.getByRole("button", { name: "Reply" }).click();
    const strip = page.locator("div.rounded-xl", { hasText: "Replying to Reply 390 Tester" });
    await expect(strip).toBeVisible();
    const stripBox = await strip.boundingBox();
    expect(stripBox, "reply strip").toBeTruthy();
    expect(stripBox!.x, "strip left").toBeGreaterThanOrEqual(0);
    expect(stripBox!.x + stripBox!.width, "strip right edge").toBeLessThanOrEqual(390);
    const stripClose = strip.getByRole("button", { name: "×" });
    const stripCloseBox = await stripClose.boundingBox();
    expect(stripCloseBox, "strip close button").toBeTruthy();
    expect(stripCloseBox!.x, "strip close left").toBeGreaterThanOrEqual(0);
    expect(stripCloseBox!.x + stripCloseBox!.width, "strip close right edge").toBeLessThanOrEqual(390);
    await sendMessage(page, "REPLY 390 ANSWER: a very long reply to the quoted message so both the quote block and the reply body have to wrap inside the wider card without pushing past the viewport edge");
    const reply = page.locator("article[data-message-id]").filter({ hasText: "REPLY 390 ANSWER" }).first();
    await expect(reply).toBeVisible({ timeout: 15000 });
    const quote = reply.locator("div.border-l-2");
    await expect(quote).toBeVisible();
    await expect(quote).toContainText("REPLY 390 TARGET");
    const quoteBox = await quote.boundingBox();
    expect(quoteBox, "quote block").toBeTruthy();
    expect(quoteBox!.x, "quote left").toBeGreaterThanOrEqual(0);
    expect(quoteBox!.x + quoteBox!.width, "quote right edge").toBeLessThanOrEqual(390);
    const cardBox = await reply.boundingBox();
    expect(cardBox, "reply card").toBeTruthy();
    expect(cardBox!.x, "card left").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "card right edge").toBeLessThanOrEqual(390);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(390);
    // Cancel path: open Reply again, then dismiss the strip with ×.
    await original.hover();
    await original.getByRole("button", { name: "Reply" }).click();
    await expect(strip).toBeVisible();
    await stripClose.click();
    await expect(strip).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting a room from the header menu returns to the room list at 390px (round 816)", async ({ browser }: { browser: Browser }) => {
  // Round 816: the round-811 delete-room flow re-checked at 390px
  // (iPhone 15 width, 390x844). Open the header ⋯ menu, hit
  // "Delete room", accept the native confirm: the room is
  // cascade-deleted and the app returns to the room list. The menu
  // item, the list's "New room" button and the deleted room's absence
  // must all render inside the 390px viewport with no horizontal
  // overflow. Same mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 390 Tester");
    await page.getByPlaceholder("Email").fill(`r816-delete-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Delete 390 Room");
    await sendMessage(page, "DELETE 390 TARGET: a message in the room that is about to be deleted");
    const menuToggle = page.getByRole("button", { name: "More room actions" });
    await menuToggle.click();
    const deleteButton = page.getByRole("button", { name: /Delete room/ });
    await expect(deleteButton).toBeVisible();
    const menuBox = await deleteButton.boundingBox();
    expect(menuBox, "delete menu item").toBeTruthy();
    expect(menuBox!.x, "menu item left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu item right edge").toBeLessThanOrEqual(390);
    page.on("dialog", (dialog) => dialog.accept());
    await deleteButton.click();
    const newRoom = page.locator("aside").getByRole("button", { name: /New room/ });
    await expect(newRoom).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Delete 390 Room")).toHaveCount(0);
    await expect(page.getByText("Delete 390 Room")).toHaveCount(0);
    const newRoomBox = await newRoom.boundingBox();
    expect(newRoomBox, "new room button").toBeTruthy();
    expect(newRoomBox!.x, "new room left").toBeGreaterThanOrEqual(0);
    expect(newRoomBox!.x + newRoomBox!.width, "new room right edge").toBeLessThanOrEqual(390);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ctx.close();
  }
});

test("a voice note sent in a DM renders its player inside the viewport at 390px (round 817)", async ({ browser }: { browser: Browser }) => {
  // Round 817: the round-812 DM voice-note player re-checked at 390px
  // (iPhone 15 width, 390x844). Same two-user setup as round 788:
  // the member on a 390px phone opens a DM with the owner from
  // People, records a voice note with the fake mic, stops it, and the
  // sent voice message shows a "▶️ Play voice note" button. Tapping
  // it loads an <audio controls> player (max-w-full) plus a playback
  // speed select, all inside the 85%-wide bubble in the dialog card.
  // Play button, player and select must all sit inside the 390px
  // viewport with no horizontal overflow.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r817-dmvoice-390-member-${unique}@example.com`;
  const memberContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "DM Voice 390 Owner", `r817-dmvoice-390-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("DM Voice 390 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Voice 390 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Voice 390 Room")).toBeVisible();
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context .tab-strip").getByRole("button", { name: "People", exact: true }).click();
    await member.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const card = member.locator("div.fixed.inset-0.z-50 > div");
    await expect(card).toBeVisible();
    await expect(card.getByRole("button", { name: "Add attachment" })).toBeEnabled({ timeout: 15000 });
    const mic = card.getByTitle("Record voice");
    await mic.click();
    await expect(card.locator(".recording-active")).toHaveCount(1);
    await member.waitForTimeout(1500);
    await card.getByTitle("Record voice").click();
    const playButton = card.getByRole("button", { name: /Play voice note/ });
    await expect(playButton).toBeVisible({ timeout: 30000 });
    const playBox = await playButton.boundingBox();
    expect(playBox, "play voice button").toBeTruthy();
    expect(playBox!.x, "play button left").toBeGreaterThanOrEqual(0);
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(390);
    await playButton.click();
    const audio = card.locator("audio");
    await expect(audio).toBeVisible({ timeout: 15000 });
    const audioBox = await audio.boundingBox();
    expect(audioBox, "audio player").toBeTruthy();
    expect(audioBox!.x, "player left").toBeGreaterThanOrEqual(0);
    expect(audioBox!.x + audioBox!.width, "player right edge").toBeLessThanOrEqual(390);
    const speed = card.getByLabel(/Playback speed/);
    await expect(speed).toBeVisible();
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(390);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(390);
    await card.locator("div.mb-3").getByRole("button", { name: "×", exact: true }).click();
    await expect(member.locator("div.fixed.inset-0.z-50 > div")).toHaveCount(0);
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("the Highlights Saved-by-me section fits at 390px (round 818)", async ({ browser }: { browser: Browser }) => {
  // Round 818: the round-809 Highlights flow re-checked at 390px
  // (iPhone 15 width, 390x844). Save a long message from its menu,
  // open Highlights, and check the "Saved by me" section renders the
  // message inside the 390px panel (same min(24rem, 100vw-2rem)
  // geometry — 358px at this width) with the × close button
  // reachable. Same mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Saved 390 Tester");
    await page.getByPlaceholder("Email").fill(`r818-saved-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Saved 390 Room");
    await sendMessage(page, "SAVED 390 TARGET: a very long message to save so the Saved-by-me row has to wrap inside the wider panel without pushing past the viewport edge");
    const target = page.locator("article[data-message-id]").filter({ hasText: "SAVED 390 TARGET" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Save message" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByText("Saved by me")).toBeVisible();
    await expect(panel.filter({ hasText: "SAVED 390 TARGET" }).first()).toBeVisible();
    const box = await panel.boundingBox();
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(390);
    const close = panel.getByRole("button", { name: "×" });
    const closeBox = await close.boundingBox();
    expect(closeBox, "panel close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(390);
    await close.click();
    await expect(panel).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("a shared message page fits at 390px for an anonymous reader (round 819)", async ({ browser }: { browser: Browser }) => {
  // Round 819: the round-806 share-link reader view re-checked at 390px
  // for an anonymous reader (fresh context, no login). The shared page
  // is a centered max-w-xl card with p-6; a long message plus one long
  // unbroken word must wrap inside the card (break-words) without
  // pushing the page past the viewport edge.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Share Reader 390 Owner");
    await page.getByPlaceholder("Email").fill(`r819-share-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Share Reader 390 Room");
    const text = "SHAREME 390 READER: a very long shared message that should wrap nicely inside the narrow card without pushing past the viewport edge, plus averyveryverylongunbrokenwordthatmustwrap";
    await sendMessage(page, text);
    const article = page.locator("article[data-message-id]").filter({ hasText: "SHAREME 390 READER" }).first();
    await expect(article).toBeVisible();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: /Share message link/ }).click();
    await expect(article.locator("p.break-all")).toBeVisible({ timeout: 15000 });
    const url = await article.locator("p.break-all").textContent();
    expect(url).toBeTruthy();
    expect(url).toContain("/shared/messages/");
    const absolute = url!.startsWith("http") ? url! : `http://127.0.0.1:3100${url!}`;
    const anon = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const anonPage = await anon.newPage();
    try {
      await anonPage.goto(absolute);
      await expect(anonPage.getByText("SHAREME 390 READER")).toBeVisible({ timeout: 15000 });
      await expect(anonPage.getByText(/From a room member/)).toBeVisible();
      await expect(anonPage.getByRole("heading", { name: "CommonRoom" })).toBeVisible();
      const card = anonPage.locator("article").first();
      const cardBox = await card.boundingBox();
      expect(cardBox, "shared card").toBeTruthy();
      expect(cardBox!.x, "card left").toBeGreaterThanOrEqual(0);
      expect(cardBox!.x + cardBox!.width, "card right edge").toBeLessThanOrEqual(390);
      const scrollWidth = await anonPage.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(390);
    } finally {
      await anon.close();
    }
  } finally {
    await ctx.close();
  }
});

test("a forwarded message card fits at 390px with its marker (round 820)", async ({ browser }: { browser: Browser }) => {
  // Round 820: the round-807 forward flow re-checked at 390px.
  // Forwarding itself still goes through the native prompt (deliberate
  // scope choice from PR #16); this probe checks the result: the
  // forwarded copy with its "Forwarded from" marker must render inside
  // the 390px viewport, with the long content wrapping instead of
  // overflowing. The dialog handler is registered before the Forward
  // click (native dialogs must be armed first).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Forward 390 Tester");
    await page.getByPlaceholder("Email").fill(`r820-forward-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Forward 390 Room");
    await sendMessage(page, "FORWARD 390 TARGET: a very long message to forward so the copy and its marker have to wrap inside the narrow thread without pushing past the viewport edge");
    const original = page.locator("article[data-message-id]").filter({ hasText: "FORWARD 390 TARGET" }).first();
    await expect(original).toBeVisible();
    page.on("dialog", (dialog) => dialog.accept(""));
    await original.hover();
    await original.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Forward message" }).click();
    const forwarded = page.locator("article[data-message-id]").filter({ hasText: "FORWARD 390 TARGET" }).nth(1);
    await expect(forwarded).toBeVisible({ timeout: 15000 });
    await expect(forwarded.getByText(/Forwarded from/)).toBeVisible();
    const box = await forwarded.boundingBox();
    expect(box, "forwarded card").toBeTruthy();
    expect(box!.x, "card left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "card right edge").toBeLessThanOrEqual(390);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ctx.close();
  }
});

test("a very long attachment filename wraps inside the message card at 390px (round 821)", async ({ browser }: { browser: Browser }) => {
  // Round 821: the round-808 filename check re-checked at 390px with a
  // ~90-character ASCII filename. The 📎 button in the message carries
  // the full name; at 390px it must wrap or truncate inside the card
  // instead of pushing the message (or the page) past the viewport
  // edge. Same mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Long Name 390 Tester");
    await page.getByPlaceholder("Email").fill(`r821-longname-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Long Name 390 Room");
    const name = "a-very-long-filename-that-keeps-going-and-going-and-going-and-going-and-going-0123456789.txt";
    await page.locator('input[type="file"]').setInputFiles({ name, buffer: Buffer.from("LONG-NAME-CONTENT"), mimeType: "text/plain" });
    await expect(page.getByText(`📎 ${name}`, { exact: true })).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("long name file 390");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const message = page.locator("article[data-message-id]").filter({ hasText: "long name file 390" }).first();
    await expect(message).toBeVisible({ timeout: 15000 });
    const chip = message.getByRole("button", { name: `📎 ${name}` });
    await expect(chip).toBeVisible();
    const chipBox = await chip.boundingBox();
    expect(chipBox, "attachment chip").toBeTruthy();
    expect(chipBox!.x, "chip left").toBeGreaterThanOrEqual(0);
    expect(chipBox!.x + chipBox!.width, "chip right edge").toBeLessThanOrEqual(390);
    const cardBox = await message.boundingBox();
    expect(cardBox, "message card").toBeTruthy();
    expect(cardBox!.x, "card left").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "card right edge").toBeLessThanOrEqual(390);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ctx.close();
  }
});

test("the at-mention picker fits at 390px and inserts the mention (round 822)", async ({ browser }: { browser: Browser }) => {
  // Round 822: the round-799 @-mention picker re-checked at 390px.
  // The picker is absolute bottom-full left-2 w-64 above the composer:
  // at 390px it must sit inside the viewport, the option (name + role
  // description) must fit and be tappable, and picking it must insert
  // the @-mention chip into the composer so the message can be sent.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 822: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 390px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 390px viewport`).toBeLessThanOrEqual(390);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention 390 Owner");
    await page.getByPlaceholder("Email").fill(`r822-mention-390-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Mention 390 Room");
    // Add a real helper (default Ollama provider) so the @ list is
    // non-empty — same flow as round 792.
    await page.getByRole("button", { name: "Add helper" }).first().click();
    await expect(page.getByPlaceholder("Name, e.g. Planner")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Name, e.g. Planner").fill("Mention390");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Mention390").first()).toBeVisible({ timeout: 30000 });
    // Type @ to open the picker.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.pressSequentially("@Men", { delay: 50 });
    const picker = page.getByRole("listbox");
    await expect(picker).toBeVisible({ timeout: 15000 });
    await expectInside(picker, "mention picker");
    const option = picker.getByRole("button", { name: /Mention390/ });
    await expect(option).toBeVisible();
    await expectInside(option, "mention option");
    // Picking inserts the @-mention into the composer.
    await option.click();
    await expect(picker).toHaveCount(0);
    const value = await composer.inputValue();
    expect(value, "composer must contain the picked mention").toContain("@Mention390");
    // Send the @-message: the user message lands in the thread
    // (the helper's generation runs in the background; the test does
    // not wait for it).
    await composer.pressSequentially(" hello from 390", { delay: 30 });
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "hello from 390" }).first()).toBeVisible({ timeout: 30000 });
  } finally {
    await ctx.close();
  }
});

test("the mobile search row fits at 390px and filters messages (round 823)", async ({ browser }: { browser: Browser }) => {
  // Round 823: UI-DIRECTION PROBE #45 — mobile search at 390px
  // (user 2026-11-15: mobile UI first). 802 flow rechecked at
  // 390px: the header search input is hidden and the 🔍 button
  // toggles a .mobile-search-row under the header (input flexes,
  // × closes it). Tapping 🔍 must show a row that fits in the
  // viewport, typing a query must filter the message list, and
  // closing must restore it.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 823: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 390px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 390px viewport`).toBeLessThanOrEqual(390);
  };
  try {
    // Register inline at 390px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Search 390 Owner");
    await page.getByPlaceholder("Email").fill(`r823-search-390-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Search 390 Room");
    // Two distinct messages to filter between.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("apple banana cherry");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" }).first()).toBeVisible({ timeout: 30000 });
    await composer.fill("zebra mango kiwi");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible({ timeout: 30000 });
    // The row is hidden until the 🔍 button opens it.
    await expect(page.locator(".mobile-search-row")).toHaveCount(0);
    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible({ timeout: 15000 });
    await expectInside(row, "mobile search row");
    const input = row.locator("input");
    await expect(input).toBeVisible();
    await expectInside(input, "mobile search input");
    await expectInside(row.getByRole("button", { name: "Close search" }), "close search button");
    // Typing filters the list down to the matching message.
    await input.fill("mango");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" })).toHaveCount(0, { timeout: 15000 });
    // Closing restores the full list.
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the room header actions row fits at 360px (round 825)", async ({ browser }: { browser: Browser }) => {
  // Round 825: UI-DIRECTION PROBE #47 — header actions row at 360px
  // (user 2026-11-15: mobile UI first). The 779/780 fixes left the
  // 320px row at exactly 0 margin (scrollWidth=clientWidth=296) and
  // 801 found the same 0 margin at 390px; this round checks the
  // same row at 360px (Galaxy S24): it must not overflow, every
  // action button must be inside the viewport, and the header must
  // stay a small share of the 780px viewport.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 825: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 360px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 360px viewport`).toBeLessThanOrEqual(360);
  };
  try {
    // Register inline at 360px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Header 360 Owner");
    await page.getByPlaceholder("Email").fill(`r825-header-360-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Header 360 Room");
    await expect(page.locator("header").getByText("Header 360 Room")).toBeVisible();
    // The actions row fits (no overflow). Note: like 320px (round 779)
    // and 390px (round 801), the row may sit at exactly 0 margin —
    // fragile per the <10px band-edge lesson, but it fits and every
    // button is inside the viewport, so this is an observation, not
    // a bug.
    const actions = page.locator("header .room-primary-actions");
    const rowOverflow = await actions.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    console.log(`round 825: actions row scrollWidth=${rowOverflow.sw} clientWidth=${rowOverflow.cw} margin=${rowOverflow.cw - rowOverflow.sw}`);
    expect(rowOverflow.sw, "the actions row must not overflow horizontally").toBeLessThanOrEqual(rowOverflow.cw);
    // Every action control is inside the viewport.
    await expectInside(page.getByRole("button", { name: "Search messages" }), "search button");
    const searchInput = page.locator("header input.room-search");
    if (await searchInput.isVisible()) await expectInside(searchInput, "search input");
    await expectInside(page.getByRole("button", { name: "Invite people" }), "invite button");
    await expectInside(page.getByRole("button", { name: "Highlights" }), "highlights button");
    await expectInside(page.getByRole("button", { name: "Room info" }), "room info button");
    await expectInside(page.getByRole("button", { name: "Notifications" }), "notifications button");
    await expectInside(page.getByRole("button", { name: "More room actions" }), "more room actions toggle");
    // The header stays a small share of the viewport.
    const headerBox = await page.locator("header").boundingBox();
    expect(headerBox, "header must have a box").not.toBeNull();
    console.log(`round 825: header height=${Math.round(headerBox!.height)} viewport=780 share=${Math.round((headerBox!.height / 780) * 100)}%`);
    expect(headerBox!.height, "the header must stay under 25% of the 780px viewport").toBeLessThan(780 * 0.25);
  } finally {
    await ctx.close();
  }
});

test("the message action row fits at 360px (round 826)", async ({ browser }: { browser: Browser }) => {
  // Round 826: UI-DIRECTION PROBE #48 — message action row at 360px
  // (user 2026-11-15: mobile UI first). Each message head carries an
  // action row: Reply + 5 emoji reacts + the ⋯ "More actions" toggle
  // (7 controls, min 32px each). At 320px the row was accepted as a
  // 6+1 split (PR #20); the 825 round found the header actions row
  // at 0 margin on all three widths. This round checks the message
  // action row at 360px (Galaxy S24): every control must stay inside
  // the viewport, the row must not push the page wider than 360px,
  // and the ⋯ menu must open inside the viewport. Also checks the
  // inline Reply path opens its banner inside the viewport.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 826: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 360px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 360px viewport`).toBeLessThanOrEqual(360);
    return box!;
  };
  try {
    // Register inline at 360px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Actions 360 Owner");
    await page.getByPlaceholder("Email").fill(`r826-actions-360-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Actions 360 Room");
    await sendMessage(page, "action row check 360");
    const article = page.locator("article[data-message-id]").filter({ hasText: "action row check 360" }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    // All 7 action controls must be inside the viewport. Record each
    // control's top to see whether the row wraps (320px split 6+1).
    const replyBox = await expectInside(article.getByRole("button", { name: "Reply", exact: true }), "reply button");
    const reactBoxes: { x: number; y: number }[] = [];
    for (const emoji of ["👍", "❤️", "😂", "🎉", "🙏"]) {
      const box = await expectInside(article.getByRole("button", { name: `React ${emoji}` }), `react ${emoji}`);
      reactBoxes.push({ x: box.x, y: box.y });
    }
    const moreBox = await expectInside(article.getByRole("button", { name: "More actions" }), "more actions toggle");
    const tops = [replyBox.y, ...reactBoxes.map((b) => b.y), moreBox.y];
    const firstLine = tops.filter((y) => Math.abs(y - tops[0]) < 2).length;
    console.log(`round 826: action row first line holds ${firstLine} of 7 controls`);
    // The page must not scroll horizontally.
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 826: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(360);
    // The ⋯ menu must open inside the viewport.
    await article.getByRole("button", { name: "More actions" }).click();
    const menu = page.locator(".msg-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expectInside(menu, "more actions menu");
    // Close the menu by tapping outside it: click a viewport point the
    // menu does not cover (the menu sits at x=180–340, y=222–470; the
    // click-away overlay is full-screen but the menu itself, z-50,
    // intercepts pointer events over its own box, so a centered
    // overlay click is refused — click top-left instead).
    await page.mouse.click(20, 120);
    await expect(menu).toHaveCount(0);
    await article.getByRole("button", { name: "Reply", exact: true }).click();
    const replyBanner = page.getByText("Replying to");
    await expect(replyBanner).toBeVisible({ timeout: 15000 });
    await expectInside(replyBanner.locator("xpath=.."), "replying banner row");
  } finally {
    await ctx.close();
  }
});

test("the notifications panel fits at 360px with a real mention inside (round 827)", async ({ browser }: { browser: Browser }) => {
  // Round 827: UI-DIRECTION PROBE #49 — notification panel at 360px
  // (user 2026-11-15: mobile UI first). Same two-user @-mention flow
  // as round 785 (320px), re-checked at 360x780 (Galaxy S24): the
  // open panel must fit inside the viewport, its header buttons
  // (title + "Mark all read" + ×) must not overlap, the mention item
  // must sit fully inside and wrap instead of overflowing, the bell
  // must stay clickable while the panel is open (the round 771
  // design rule), and the × button must close it. Member stays in
  // English so the panel reads "Notifications" / "Mark all read".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r827-notif-360-member-${unique}@example.com`;
  const memberContext = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "Notif 360 Owner", `r827-notif-360-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif 360 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Notif 360 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Notif 360 Room")).toBeVisible();
    await owner.getByPlaceholder(/Share a thought/).fill("@Notif 360 Member 你好，请看这条");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "你好，请看这条" }).first()).toBeVisible();
    const bell = member.getByRole("button", { name: "Notifications" });
    await expect(bell).toBeVisible();
    await bell.click();
    const panel = member.locator(".floating-panel").first();
    await expect(panel).toBeVisible();
    const panelBox = await panel.boundingBox();
    expect(panelBox, "panel must have a box").not.toBeNull();
    console.log(`round 827: panel x=${Math.round(panelBox!.x)} right=${Math.round(panelBox!.x + panelBox!.width)} top=${Math.round(panelBox!.y)} bottom=${Math.round(panelBox!.y + panelBox!.height)}`);
    expect(panelBox!.x, "panel must start inside the 360px viewport").toBeGreaterThanOrEqual(0);
    expect(panelBox!.x + panelBox!.width, "panel must end inside the 360px viewport").toBeLessThanOrEqual(360);
    expect(panelBox!.y + panelBox!.height, "panel must end inside the 780px viewport").toBeLessThanOrEqual(780);
    // The mention item must arrive (notifications poll every 15s),
    // then it must sit fully inside the panel and wrap its text.
    const item = panel.locator("button").filter({ hasText: "mentioned you" }).first();
    await expect(item).toBeVisible({ timeout: 30000 });
    const itemBox = await item.boundingBox();
    expect(itemBox, "mention item must have a box").not.toBeNull();
    console.log(`round 827: item x=${Math.round(itemBox!.x)} right=${Math.round(itemBox!.x + itemBox!.width)}`);
    expect(itemBox!.x, "mention item must start inside the panel").toBeGreaterThanOrEqual(panelBox!.x);
    expect(itemBox!.x + itemBox!.width, "mention item must end inside the 360px viewport").toBeLessThanOrEqual(360);
    const itemOverflow = await item.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(itemOverflow.scrollWidth, "mention item text must wrap, not overflow").toBeLessThanOrEqual(itemOverflow.clientWidth);
    // Header row: title + "Mark all read" + × must not overlap.
    const title = panel.getByText("Notifications", { exact: true });
    await expect(title).toBeVisible();
    const markAll = panel.getByRole("button", { name: "Mark all read" });
    await expect(markAll).toBeVisible();
    const close = panel.getByRole("button", { name: "×", exact: true });
    await expect(close).toBeVisible();
    const titleBox = await title.boundingBox();
    const markAllBox = await markAll.boundingBox();
    const closeBox = await close.boundingBox();
    expect(titleBox && markAllBox && closeBox, "header buttons must all have boxes").toBeTruthy();
    console.log(`round 827: title right=${Math.round(titleBox!.x + titleBox!.width)} markAll x=${Math.round(markAllBox!.x)} right=${Math.round(markAllBox!.x + markAllBox!.width)} close x=${Math.round(closeBox!.x)}`);
    expect(titleBox!.x + titleBox!.width, "title must not overlap Mark all read").toBeLessThanOrEqual(markAllBox!.x);
    expect(markAllBox!.x + markAllBox!.width, "Mark all read must not overlap the close button").toBeLessThanOrEqual(closeBox!.x);
    // The bell must stay clickable while the panel is open (round
    // 771 design rule, re-checked at 360px).
    const hit = await bell.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top ? (top as HTMLElement).closest('button[aria-label="Notifications"]') !== null : false;
    });
    expect(hit).toBe(true);
    // The × button closes the panel.
    await close.click();
    await expect(member.locator(".floating-panel")).toHaveCount(0);
    // The page must not scroll horizontally.
    const pageWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 827: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(360);
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("the room menu fits at 360px and every item is reachable (round 828)", async ({ browser }: { browser: Browser }) => {
  // Round 828: UI-DIRECTION PROBE #50 — room ⋯ menu at 360px (user
  // 2026-11-15: mobile UI first). Same flow as round 786 (320px),
  // re-checked at 360x780 (Galaxy S24): the menu is fixed w-48 at
  // right-4 top-20; at 360px it must sit fully inside the viewport,
  // every item must be visible and tappable without overlap or
  // truncation, the ⋯ toggle must stay clickable while the menu is
  // open (same rule as the bell in round 771), and picking an item
  // must close the menu. Owner sees Rename/Delete; the language
  // item is the safe item to click (no side effects beyond
  // switching to Chinese).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room Menu 360 Tester");
    await page.getByPlaceholder("Email").fill(`r828-menu-360-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Room Menu 360 Room");
    await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible({ timeout: 15000 });
    const toggle = page.getByRole("button", { name: "More room actions" });
    await expect(toggle).toBeVisible();
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu must have a box").not.toBeNull();
    console.log(`round 828: menu x=${Math.round(menuBox!.x)} right=${Math.round(menuBox!.x + menuBox!.width)} top=${Math.round(menuBox!.y)} bottom=${Math.round(menuBox!.y + menuBox!.height)}`);
    expect(menuBox!.x, "menu must start inside the 360px viewport").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu must end inside the 360px viewport").toBeLessThanOrEqual(360);
    expect(menuBox!.y + menuBox!.height, "menu must end inside the 780px viewport").toBeLessThanOrEqual(780);
    // Every item: visible, inside the viewport, no overlap with the
    // item above it, text wraps instead of overflowing.
    const items = menu.getByRole("button");
    const count = await items.count();
    console.log(`round 828: menu items=${count}`);
    expect(count, "owner menu must list its items").toBeGreaterThanOrEqual(7);
    let prevBottom = -1;
    for (let i = 0; i < count; i++) {
      const item = items.nth(i);
      await expect(item).toBeVisible();
      const box = await item.boundingBox();
      expect(box, `menu item ${i} must have a box`).not.toBeNull();
      expect(box!.x, `menu item ${i} must start inside the viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `menu item ${i} must end inside the 360px viewport`).toBeLessThanOrEqual(360);
      expect(box!.y, `menu item ${i} must not overlap the item above`).toBeGreaterThanOrEqual(prevBottom);
      prevBottom = box!.y + box!.height;
      const overflow = await item.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
      expect(overflow.scrollWidth, `menu item ${i} text must not overflow`).toBeLessThanOrEqual(overflow.clientWidth);
    }
    // The ⋯ toggle stays clickable while the menu is open.
    const hit = await toggle.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top ? (top as HTMLElement).closest('button[aria-label="More room actions"]') !== null : false;
    });
    expect(hit).toBe(true);
    // Picking the language item closes the menu and switches to Chinese.
    await menu.getByRole("button", { name: "中文" }).click();
    await expect(menu).toHaveCount(0);
    await expect(page.getByPlaceholder(/分享一个想法/)).toBeVisible();
    // The page must not scroll horizontally.
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 828: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(360);
  } finally {
    await ctx.close();
  }
});

test("the share links dialog fits at 360px and closes cleanly (round 829)", async ({ browser }: { browser: Browser }) => {
  // Round 829: UI-DIRECTION PROBE #51 — share links dialog at 360px
  // (user 2026-11-15: mobile UI first). The 798 flow (room ⋯ menu ->
  // Share links) re-checked at 360px: the menu must sit inside the
  // viewport, picking "Share links" must open a dialog whose card
  // (p-4, so x=16–344) fits, the empty state must be visible, and
  // Close must dismiss the dialog and the menu cleanly.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 829: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 360px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 360px viewport`).toBeLessThanOrEqual(360);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Share 360 Owner");
    await page.getByPlaceholder("Email").fill(`r829-share-360-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Share 360 Room");
    await page.getByRole("button", { name: "More room actions" }).click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expectInside(menu, "room actions menu");
    await menu.getByRole("button", { name: "Share links" }).click();
    const dialog = page.locator("div.fixed.inset-0.z-50", { hasText: "Share links" });
    await expect(dialog.getByRole("heading", { name: "Share links", exact: true })).toBeVisible({ timeout: 15000 });
    await expect(dialog.getByText("No share links yet.")).toBeVisible();
    const card = dialog.locator("div.max-w-md");
    await expectInside(card, "share links dialog card");
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 829: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(360);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await expect(menu).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await expect(menu).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the at-mention picker fits at 360px and inserts the mention (round 830)", async ({ browser }: { browser: Browser }) => {
  // Round 830: UI-DIRECTION PROBE #52 — @-mention picker at 360px
  // (user 2026-11-15: mobile UI first). The 799 flow re-checked at
  // 360px: the picker is absolute bottom-full left-2 w-64 above the
  // composer — at 360px it must sit inside the viewport, the option
  // (name + role description) must fit and be tappable, and picking
  // it must insert the @-mention chip into the composer so the
  // message can be sent.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 830: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 360px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 360px viewport`).toBeLessThanOrEqual(360);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention 360 Owner");
    await page.getByPlaceholder("Email").fill(`r830-mention-360-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Mention 360 Room");
    // Add a real helper (default Ollama provider) so the @ list is
    // non-empty — same flow as round 792.
    await page.getByRole("button", { name: "Add helper" }).first().click();
    await expect(page.getByPlaceholder("Name, e.g. Planner")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Name, e.g. Planner").fill("Mention360");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Mention360").first()).toBeVisible({ timeout: 30000 });
    // Type @ to open the picker.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.pressSequentially("@Men", { delay: 50 });
    const picker = page.getByRole("listbox");
    await expect(picker).toBeVisible({ timeout: 15000 });
    await expectInside(picker, "mention picker");
    const option = picker.getByRole("button", { name: /Mention360/ });
    await expect(option).toBeVisible();
    await expectInside(option, "mention option");
    // Picking inserts the @-mention into the composer.
    await option.click();
    await expect(picker).toHaveCount(0);
    const value = await composer.inputValue();
    expect(value, "composer must contain the picked mention").toContain("@Mention360");
    // Send the @-message: the user message lands in the thread
    // (the helper's generation runs in the background; the test does
    // not wait for it).
    await composer.pressSequentially(" hello from 360", { delay: 30 });
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "hello from 360" }).first()).toBeVisible({ timeout: 30000 });
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 830: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(360);
  } finally {
    await ctx.close();
  }
});

test("the mobile search row fits at 360px and filters messages (round 831)", async ({ browser }: { browser: Browser }) => {
  // Round 831: UI-DIRECTION PROBE #53 — mobile search at 360px
  // (user 2026-11-15: mobile UI first). The 802 flow re-checked at
  // 360px: at phone widths the header search input is hidden and the
  // 🔍 button toggles a .mobile-search-row under the header (input
  // flexes, × closes it). Tapping 🔍 must show a row that fits in
  // the viewport, typing a query must filter the message list, and
  // closing must restore it.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 831: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 360px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 360px viewport`).toBeLessThanOrEqual(360);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Search 360 Owner");
    await page.getByPlaceholder("Email").fill(`r831-search-360-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Search 360 Room");
    // Two distinct messages to filter between.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("apple banana cherry");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" }).first()).toBeVisible({ timeout: 30000 });
    await composer.fill("zebra mango kiwi");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible({ timeout: 30000 });
    // The row is hidden until the 🔍 button opens it.
    await expect(page.locator(".mobile-search-row")).toHaveCount(0);
    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible({ timeout: 15000 });
    await expectInside(row, "mobile search row");
    const input = row.locator("input");
    await expect(input).toBeVisible();
    await expectInside(input, "mobile search input");
    await expectInside(row.getByRole("button", { name: "Close search" }), "close search button");
    // Typing filters the list down to the matching message.
    await input.fill("mango");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" })).toHaveCount(0, { timeout: 15000 });
    // Closing restores the full list.
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible();
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 831: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(360);
  } finally {
    await ctx.close();
  }
});

test("editing a message fits at 360px and saves the edit (round 832)", async ({ browser }: { browser: Browser }) => {
  // Round 832: UI-DIRECTION PROBE #54 — message editing at 360px
  // (user 2026-11-15: mobile UI first). The 803 flow re-checked at
  // 360px: the ⋯ menu's Edit item opens an "Editing message" banner
  // above the composer and turns the composer into save mode (✓).
  // The banner row, its ×, the composer input and the ✓ must all
  // stay inside the 360px viewport, and saving must update the text
  // with an "(edited)" marker. The cancel path (banner ×) must clear
  // the banner and empty the composer.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 832: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 360px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 360px viewport`).toBeLessThanOrEqual(360);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit 360 Owner");
    await page.getByPlaceholder("Email").fill(`r832-edit-360-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Edit 360 Room");
    await sendMessage(page, "edit me please");
    const article = page.locator("article[data-message-id]").filter({ hasText: "edit me please" }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    // Open the ⋯ menu and tap Edit.
    await article.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    // The "Editing message" banner appears above the composer.
    const bannerText = page.getByText("Editing message");
    await expect(bannerText).toBeVisible({ timeout: 15000 });
    const bannerRow = bannerText.locator("xpath=..");
    await expectInside(bannerRow, "editing banner row");
    await expectInside(bannerRow.getByRole("button"), "editing banner cancel button");
    // The composer now holds the original text and shows a ✓ save
    // button instead of the send arrow.
    const composer = page.getByPlaceholder(/Share a thought/);
    await expect(composer).toHaveValue("edit me please");
    await expectInside(composer, "composer input in edit mode");
    const saveButton = page.getByRole("button", { name: "Save" });
    await expect(saveButton).toBeVisible({ timeout: 15000 });
    await expectInside(saveButton, "save button");
    // Replace the text and save: the message updates and gains an
    // "(edited)" marker.
    await composer.fill("edited text here");
    await saveButton.click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "edited text here" }).first()).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("(edited)").first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Editing message")).toHaveCount(0);
    // Cancel path: reopen edit, then tap the banner × — the banner
    // clears and the composer empties.
    const editedArticle = page.locator("article[data-message-id]").filter({ hasText: "edited text here" }).first();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible({ timeout: 15000 });
    await expect(composer).toHaveValue("edited text here");
    const bannerText2 = page.getByText("Editing message");
    await bannerText2.locator("xpath=..").getByRole("button").click();
    await expect(page.getByText("Editing message")).toHaveCount(0);
    await expect(composer).toHaveValue("");
    await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 832: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(360);
  } finally {
    await ctx.close();
  }
});

test("replying to a message shows the quote block inside the viewport at 360px (round 833)", async ({ browser }: { browser: Browser }) => {
  // Round 833: UI-DIRECTION PROBE #55 — message reply at 360px
  // (user 2026-11-15: mobile UI first). The 810 flow re-checked at
  // 360px: send a long message, hit Reply on its action row: the
  // "Replying to …" strip appears above the composer with a × to
  // cancel. Send a long reply: the new card carries a "↪
  // {original}" quote block (line-clamp-2, border-l-2) above the
  // reply body. Strip, quote and card must all sit inside the 360px
  // viewport with no horizontal overflow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Reply 360 Tester");
    await page.getByPlaceholder("Email").fill(`r833-reply-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Reply 360 Room");
    await sendMessage(page, "REPLY 360 TARGET: a very long original message that will be quoted when someone replies to it so the quote block has to wrap inside the narrow thread without pushing past the viewport edge");
    const original = page.locator("article[data-message-id]").filter({ hasText: "REPLY 360 TARGET" }).first();
    await expect(original).toBeVisible();
    await original.hover();
    await original.getByRole("button", { name: "Reply" }).click();
    const strip = page.locator("div.rounded-xl", { hasText: "Replying to Reply 360 Tester" });
    await expect(strip).toBeVisible();
    const stripBox = await strip.boundingBox();
    expect(stripBox, "reply strip").toBeTruthy();
    console.log(`round 833: reply strip x=${Math.round(stripBox!.x)} right=${Math.round(stripBox!.x + stripBox!.width)}`);
    expect(stripBox!.x, "strip left").toBeGreaterThanOrEqual(0);
    expect(stripBox!.x + stripBox!.width, "strip right edge").toBeLessThanOrEqual(360);
    const stripClose = strip.getByRole("button", { name: "×" });
    const stripCloseBox = await stripClose.boundingBox();
    expect(stripCloseBox, "strip close button").toBeTruthy();
    console.log(`round 833: strip close x=${Math.round(stripCloseBox!.x)} right=${Math.round(stripCloseBox!.x + stripCloseBox!.width)}`);
    expect(stripCloseBox!.x, "strip close left").toBeGreaterThanOrEqual(0);
    expect(stripCloseBox!.x + stripCloseBox!.width, "strip close right edge").toBeLessThanOrEqual(360);
    await sendMessage(page, "REPLY 360 ANSWER: a very long reply to the quoted message so both the quote block and the reply body have to wrap inside the narrow card without pushing past the viewport edge");
    const reply = page.locator("article[data-message-id]").filter({ hasText: "REPLY 360 ANSWER" }).first();
    await expect(reply).toBeVisible({ timeout: 15000 });
    const quote = reply.locator("div.border-l-2");
    await expect(quote).toBeVisible();
    await expect(quote).toContainText("REPLY 360 TARGET");
    const quoteBox = await quote.boundingBox();
    expect(quoteBox, "quote block").toBeTruthy();
    console.log(`round 833: quote block x=${Math.round(quoteBox!.x)} right=${Math.round(quoteBox!.x + quoteBox!.width)}`);
    expect(quoteBox!.x, "quote left").toBeGreaterThanOrEqual(0);
    expect(quoteBox!.x + quoteBox!.width, "quote right edge").toBeLessThanOrEqual(360);
    const cardBox = await reply.boundingBox();
    expect(cardBox, "reply card").toBeTruthy();
    expect(cardBox!.x, "card left").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "card right edge").toBeLessThanOrEqual(360);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 833: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(360);
    // Cancel path: open Reply again, then dismiss the strip with ×.
    await original.hover();
    await original.getByRole("button", { name: "Reply" }).click();
    await expect(strip).toBeVisible();
    await stripClose.click();
    await expect(strip).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting a room from the header menu returns to the room list at 360px (round 834)", async ({ browser }: { browser: Browser }) => {
  // Round 834: the round-811 delete-room flow re-checked at 360px
  // (Galaxy S24 width, 360x780). Open the header ⋯ menu, hit
  // "Delete room", accept the native confirm: the room is
  // cascade-deleted and the app returns to the room list. The menu
  // item, the list's "New room" button and the deleted room's absence
  // must all render inside the 360px viewport with no horizontal
  // overflow. Same mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 360 Tester");
    await page.getByPlaceholder("Email").fill(`r834-delete-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Delete 360 Room");
    await sendMessage(page, "DELETE 360 TARGET: a message in the room that is about to be deleted");
    const menuToggle = page.getByRole("button", { name: "More room actions" });
    await menuToggle.click();
    const deleteButton = page.getByRole("button", { name: /Delete room/ });
    await expect(deleteButton).toBeVisible();
    const menuBox = await deleteButton.boundingBox();
    console.log(`round 834: delete menu item x=${menuBox ? Math.round(menuBox.x) : "?"} right=${menuBox ? Math.round(menuBox.x + menuBox.width) : "?"}`);
    expect(menuBox, "delete menu item").toBeTruthy();
    expect(menuBox!.x, "menu item left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu item right edge").toBeLessThanOrEqual(360);
    page.on("dialog", (dialog) => dialog.accept());
    await deleteButton.click();
    const newRoom = page.locator("aside").getByRole("button", { name: /New room/ });
    await expect(newRoom).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Delete 360 Room")).toHaveCount(0);
    await expect(page.getByText("Delete 360 Room")).toHaveCount(0);
    const newRoomBox = await newRoom.boundingBox();
    console.log(`round 834: new room button x=${newRoomBox ? Math.round(newRoomBox.x) : "?"} right=${newRoomBox ? Math.round(newRoomBox.x + newRoomBox.width) : "?"}`);
    expect(newRoomBox, "new room button").toBeTruthy();
    expect(newRoomBox!.x, "new room left").toBeGreaterThanOrEqual(0);
    expect(newRoomBox!.x + newRoomBox!.width, "new room right edge").toBeLessThanOrEqual(360);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 834: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(360);
  } finally {
    await ctx.close();
  }
});

test("a voice note sent in a DM renders its player inside the viewport at 360px (round 835)", async ({ browser }: { browser: Browser }) => {
  // Round 835: the round-812 DM voice-note player re-checked at 360px
  // (Galaxy S24 width, 360x780). Same two-user setup as round 788:
  // the member on a 360px phone opens a DM with the owner from
  // People, records a voice note with the fake mic, stops it, and the
  // sent voice message shows a "▶️ Play voice note" button. Tapping
  // it loads an <audio controls> player (max-w-full) plus a playback
  // speed select, all inside the 85%-wide bubble in the dialog card.
  // Play button, player and select must all sit inside the 360px
  // viewport with no horizontal overflow.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r835-dmvoice-360-member-${unique}@example.com`;
  const memberContext = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "DM Voice 360 Owner", `r835-dmvoice-360-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("DM Voice 360 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Voice 360 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Voice 360 Room")).toBeVisible();
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context .tab-strip").getByRole("button", { name: "People", exact: true }).click();
    await member.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const card = member.locator("div.fixed.inset-0.z-50 > div");
    await expect(card).toBeVisible();
    await expect(card.getByRole("button", { name: "Add attachment" })).toBeEnabled({ timeout: 15000 });
    const mic = card.getByTitle("Record voice");
    await mic.click();
    await expect(card.locator(".recording-active")).toHaveCount(1);
    await member.waitForTimeout(1500);
    await card.getByTitle("Record voice").click();
    const playButton = card.getByRole("button", { name: /Play voice note/ });
    await expect(playButton).toBeVisible({ timeout: 30000 });
    const playBox = await playButton.boundingBox();
    console.log(`round 835: play button x=${playBox ? Math.round(playBox.x) : "?"} right=${playBox ? Math.round(playBox.x + playBox.width) : "?"}`);
    expect(playBox, "play voice button").toBeTruthy();
    expect(playBox!.x, "play button left").toBeGreaterThanOrEqual(0);
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(360);
    await playButton.click();
    const audio = card.locator("audio");
    await expect(audio).toBeVisible({ timeout: 15000 });
    const audioBox = await audio.boundingBox();
    console.log(`round 835: audio player x=${audioBox ? Math.round(audioBox.x) : "?"} right=${audioBox ? Math.round(audioBox.x + audioBox.width) : "?"}`);
    expect(audioBox, "audio player").toBeTruthy();
    expect(audioBox!.x, "player left").toBeGreaterThanOrEqual(0);
    expect(audioBox!.x + audioBox!.width, "player right edge").toBeLessThanOrEqual(360);
    const speed = card.getByLabel(/Playback speed/);
    await expect(speed).toBeVisible();
    const speedBox = await speed.boundingBox();
    console.log(`round 835: speed select x=${speedBox ? Math.round(speedBox.x) : "?"} right=${speedBox ? Math.round(speedBox.x + speedBox.width) : "?"}`);
    expect(speedBox, "speed select").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(360);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 835: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(360);
    await card.locator("div.mb-3").getByRole("button", { name: "×", exact: true }).click();
    await expect(member.locator("div.fixed.inset-0.z-50 > div")).toHaveCount(0);
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("the image lightbox fits at 360px and closes from its × button (round 836)", async ({ browser }: { browser: Browser }) => {
  // Round 836: the round-804 lightbox flow re-checked at 360px
  // (Galaxy S24 width, 360x780). Same overlay: inset-0 dialog with
  // p-4, image capped at 92vw, × button absolute right-4 top-4. At
  // 360px the image renders ~331px wide, so the close button and the
  // image edge are re-checked against the 360px viewport.
  // Same mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Lightbox 360 Tester");
    await page.getByPlaceholder("Email").fill(`r836-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox 360 Room");
    const dataUrl = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 1200; c.height = 900;
      const ctx2 = c.getContext("2d")!;
      ctx2.fillStyle = "#c0392b"; ctx2.fillRect(0, 0, 1200, 900);
      ctx2.fillStyle = "#ffffff"; ctx2.font = "80px sans-serif"; ctx2.fillText("LIGHTBOX", 300, 470);
      return c.toDataURL("image/png");
    });
    await page.locator('input[type="file"]').setInputFiles({ name: "big360.png", buffer: Buffer.from(dataUrl.split(",")[1], "base64"), mimeType: "image/png" });
    await expect(page.getByText("big360.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("our big photo 360");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]").filter({ hasText: "our big photo 360" }).first();
    await expect(article).toBeVisible({ timeout: 15000 });
    const toggle = article.getByRole("button", { name: /Preview image|Hide image/ });
    await expect(toggle).toBeVisible({ timeout: 15000 });
    if ((await toggle.textContent())?.includes("Preview image")) {
      await toggle.click();
    }
    const inline = article.locator("img");
    await expect(inline).toBeVisible({ timeout: 15000 });
    await inline.click();
    const dialog = page.getByRole("dialog", { name: "Image preview" });
    await expect(dialog).toBeVisible({ timeout: 15000 });
    const dialogBox = await dialog.boundingBox();
    console.log(`round 836: dialog x=${dialogBox ? Math.round(dialogBox.x) : "?"} right=${dialogBox ? Math.round(dialogBox.x + dialogBox.width) : "?"} w=${dialogBox ? Math.round(dialogBox.width) : "?"}`);
    expect(dialogBox, "lightbox dialog").toBeTruthy();
    expect(dialogBox!.x, "dialog left").toBeGreaterThanOrEqual(0);
    expect(dialogBox!.x + dialogBox!.width, "dialog right edge").toBeLessThanOrEqual(360);
    const big = dialog.locator("img");
    const bigBox = await big.boundingBox();
    console.log(`round 836: image x=${bigBox ? Math.round(bigBox.x) : "?"} right=${bigBox ? Math.round(bigBox.x + bigBox.width) : "?"} w=${bigBox ? Math.round(bigBox.width) : "?"} h=${bigBox ? Math.round(bigBox.height) : "?"}`);
    expect(bigBox, "lightbox image").toBeTruthy();
    expect(bigBox!.x, "image left").toBeGreaterThanOrEqual(0);
    expect(bigBox!.x + bigBox!.width, "image right edge").toBeLessThanOrEqual(360);
    expect(bigBox!.height, "image height").toBeGreaterThan(150);
    const close = dialog.getByRole("button", { name: "Close" });
    const closeBox = await close.boundingBox();
    console.log(`round 836: close x=${closeBox ? Math.round(closeBox.x) : "?"} right=${closeBox ? Math.round(closeBox.x + closeBox.width) : "?"}`);
    expect(closeBox, "lightbox close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(360);
    await close.click();
    await expect(dialog).toHaveCount(0);
    await inline.click();
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 836: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(360);
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel fits at 360px with a real pinned message inside (round 837)", async ({ browser }: { browser: Browser }) => {
  // Round 837: the round-805 Highlights flow re-checked at 360px
  // (Galaxy S24 width, 360x780). The floating panel is
  // min(24rem, 100vw-2rem) wide — 328px at this width — and must not
  // paint past either edge, with a real pinned message inside and
  // the × close button reachable. Same mobile-safe registration as
  // round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights 360 Tester");
    await page.getByPlaceholder("Email").fill(`r837-highlight-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Highlights 360 Room");
    await sendMessage(page, "HIGHLIGHT 360 TARGET: a very long pinned message so the Highlights panel row has to wrap inside the narrow panel without pushing past the viewport edge");
    const target = page.locator("article[data-message-id]").filter({ hasText: "HIGHLIGHT 360 TARGET" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Pin message" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible();
    await expect(panel.filter({ hasText: "HIGHLIGHT 360 TARGET" }).first()).toBeVisible();
    const box = await panel.boundingBox();
    console.log(`round 837: panel x=${box ? Math.round(box.x) : "?"} right=${box ? Math.round(box.x + box.width) : "?"} w=${box ? Math.round(box.width) : "?"}`);
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(360);
    const close = panel.getByRole("button", { name: "×" });
    const closeBox = await close.boundingBox();
    console.log(`round 837: close x=${closeBox ? Math.round(closeBox.x) : "?"} right=${closeBox ? Math.round(closeBox.x + closeBox.width) : "?"}`);
    expect(closeBox, "panel close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(360);
    await close.click();
    await expect(panel).toHaveCount(0);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 837: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(360);
  } finally {
    await ctx.close();
  }
});

test("the Highlights Saved-by-me section fits at 360px (round 838)", async ({ browser }: { browser: Browser }) => {
  // Round 838: the round-809 Highlights flow re-checked at 360px
  // (Galaxy S24 width, 360x780). Save a long message from its menu,
  // open Highlights, and check the "Saved by me" section renders the
  // message inside the 360px panel (same min(24rem, 100vw-2rem)
  // geometry — 328px at this width) with the × close button
  // reachable. Same mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Saved 360 Tester");
    await page.getByPlaceholder("Email").fill(`r838-saved-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Saved 360 Room");
    await sendMessage(page, "SAVED 360 TARGET: a very long message to save so the Saved-by-me row has to wrap inside the narrower panel without pushing past the viewport edge");
    const target = page.locator("article[data-message-id]").filter({ hasText: "SAVED 360 TARGET" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Save message" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByText("Saved by me")).toBeVisible();
    await expect(panel.filter({ hasText: "SAVED 360 TARGET" }).first()).toBeVisible();
    const box = await panel.boundingBox();
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(360);
    const close = panel.getByRole("button", { name: "×" });
    const closeBox = await close.boundingBox();
    expect(closeBox, "panel close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(360);
    const savedRow = panel.getByRole("button", { name: /SAVED 360 TARGET/ });
    const rowBox = await savedRow.boundingBox();
    expect(rowBox, "saved row box").toBeTruthy();
    expect(rowBox!.x, "saved row left").toBeGreaterThanOrEqual(0);
    expect(rowBox!.x + rowBox!.width, "saved row right edge").toBeLessThanOrEqual(360);
    await close.click();
    await expect(panel).toHaveCount(0);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(360);
  } finally {
    await ctx.close();
  }
});

test("the message action row fits at 375px (round 839)", async ({ browser }: { browser: Browser }) => {
  // Round 839: UI-DIRECTION PROBE #61 — message action row at 375px
  // (user 2026-11-15: mobile UI first). The 360px sweep (826–838)
  // is done; this round opens the 375px sweep (iPhone SE, 375x667)
  // with the same flow as round 826: each message head carries an
  // action row: Reply + 5 emoji reacts + the ⋯ "More actions" toggle
  // (7 controls, min 32px each). At 320px the row was accepted as a
  // 6+1 split (PR #20); at 360px all 7 fit on one line (round 826).
  // This round checks the row at 375px: every control must stay
  // inside the viewport, the row must not push the page wider than
  // 375px, and the ⋯ menu must open inside the viewport. Also checks
  // the inline Reply path opens its banner inside the viewport.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 839: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 375px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 375px viewport`).toBeLessThanOrEqual(375);
    return box!;
  };
  try {
    // Register inline at 375px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Actions 375 Owner");
    await page.getByPlaceholder("Email").fill(`r839-actions-375-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Actions 375 Room");
    await sendMessage(page, "action row check 375");
    const article = page.locator("article[data-message-id]").filter({ hasText: "action row check 375" }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    // All 7 action controls must be inside the viewport. Record each
    // control's top to see whether the row wraps (320px split 6+1).
    const replyBox = await expectInside(article.getByRole("button", { name: "Reply", exact: true }), "reply button");
    const reactBoxes: { x: number; y: number }[] = [];
    for (const emoji of ["👍", "❤️", "😂", "🎉", "🙏"]) {
      const box = await expectInside(article.getByRole("button", { name: `React ${emoji}` }), `react ${emoji}`);
      reactBoxes.push({ x: box.x, y: box.y });
    }
    const moreBox = await expectInside(article.getByRole("button", { name: "More actions" }), "more actions toggle");
    const tops = [replyBox.y, ...reactBoxes.map((b) => b.y), moreBox.y];
    const firstLine = tops.filter((y) => Math.abs(y - tops[0]) < 2).length;
    console.log(`round 839: action row first line holds ${firstLine} of 7 controls`);
    // The page must not scroll horizontally.
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 839: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(375);
    // The ⋯ menu must open inside the viewport.
    await article.getByRole("button", { name: "More actions" }).click();
    const menu = page.locator(".msg-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expectInside(menu, "more actions menu");
    // Close the menu by tapping outside it: click a viewport point the
    // menu does not cover (the click-away overlay is full-screen but
    // the menu itself, z-50, intercepts pointer events over its own
    // box, so a centered overlay click is refused — click top-left
    // instead).
    await page.mouse.click(20, 120);
    await expect(menu).toHaveCount(0);
    await article.getByRole("button", { name: "Reply", exact: true }).click();
    const replyBanner = page.getByText("Replying to");
    await expect(replyBanner).toBeVisible({ timeout: 15000 });
    await expectInside(replyBanner.locator("xpath=.."), "replying banner row");
  } finally {
    await ctx.close();
  }
});

test("the notifications panel fits at 375px with a real mention inside (round 840)", async ({ browser }: { browser: Browser }) => {
  // Round 840: UI-DIRECTION PROBE #62 — notification panel at 375px
  // (user 2026-11-15: mobile UI first). Same two-user @-mention flow
  // as round 827 (360px), re-checked at 375x667 (iPhone SE): the
  // open panel must fit inside the viewport, its header buttons
  // (title + "Mark all read" + ×) must not overlap, the mention item
  // must sit fully inside and wrap instead of overflowing, the bell
  // must stay clickable while the panel is open (the round 771
  // design rule), and the × button must close it. Member stays in
  // English so the panel reads "Notifications" / "Mark all read".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r840-notif-375-member-${unique}@example.com`;
  const memberContext = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "Notif 375 Owner", `r840-notif-375-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif 375 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Notif 375 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Notif 375 Room")).toBeVisible();
    await owner.getByPlaceholder(/Share a thought/).fill("@Notif 375 Member 你好，请看这条");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "你好，请看这条" }).first()).toBeVisible();
    const bell = member.getByRole("button", { name: "Notifications" });
    await expect(bell).toBeVisible();
    await bell.click();
    const panel = member.locator(".floating-panel").first();
    await expect(panel).toBeVisible();
    const panelBox = await panel.boundingBox();
    expect(panelBox, "panel must have a box").not.toBeNull();
    console.log(`round 840: panel x=${Math.round(panelBox!.x)} right=${Math.round(panelBox!.x + panelBox!.width)} top=${Math.round(panelBox!.y)} bottom=${Math.round(panelBox!.y + panelBox!.height)}`);
    expect(panelBox!.x, "panel must start inside the 375px viewport").toBeGreaterThanOrEqual(0);
    expect(panelBox!.x + panelBox!.width, "panel must end inside the 375px viewport").toBeLessThanOrEqual(375);
    expect(panelBox!.y + panelBox!.height, "panel must end inside the 667px viewport").toBeLessThanOrEqual(667);
    // The mention item must arrive (notifications poll every 15s),
    // then it must sit fully inside the panel and wrap its text.
    const item = panel.locator("button").filter({ hasText: "mentioned you" }).first();
    await expect(item).toBeVisible({ timeout: 30000 });
    const itemBox = await item.boundingBox();
    expect(itemBox, "mention item must have a box").not.toBeNull();
    console.log(`round 840: item x=${Math.round(itemBox!.x)} right=${Math.round(itemBox!.x + itemBox!.width)}`);
    expect(itemBox!.x, "mention item must start inside the panel").toBeGreaterThanOrEqual(panelBox!.x);
    expect(itemBox!.x + itemBox!.width, "mention item must end inside the 375px viewport").toBeLessThanOrEqual(375);
    const itemOverflow = await item.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(itemOverflow.scrollWidth, "mention item text must wrap, not overflow").toBeLessThanOrEqual(itemOverflow.clientWidth);
    // Header row: title + "Mark all read" + × must not overlap.
    const title = panel.getByText("Notifications", { exact: true });
    await expect(title).toBeVisible();
    const markAll = panel.getByRole("button", { name: "Mark all read" });
    await expect(markAll).toBeVisible();
    const close = panel.getByRole("button", { name: "×", exact: true });
    await expect(close).toBeVisible();
    const titleBox = await title.boundingBox();
    const markAllBox = await markAll.boundingBox();
    const closeBox = await close.boundingBox();
    expect(titleBox && markAllBox && closeBox, "header buttons must all have boxes").toBeTruthy();
    console.log(`round 840: title right=${Math.round(titleBox!.x + titleBox!.width)} markAll x=${Math.round(markAllBox!.x)} right=${Math.round(markAllBox!.x + markAllBox!.width)} close x=${Math.round(closeBox!.x)}`);
    expect(titleBox!.x + titleBox!.width, "title must not overlap Mark all read").toBeLessThanOrEqual(markAllBox!.x);
    expect(markAllBox!.x + markAllBox!.width, "Mark all read must not overlap the close button").toBeLessThanOrEqual(closeBox!.x);
    // The bell must stay clickable while the panel is open (round
    // 771 design rule, re-checked at 375px).
    const hit = await bell.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top ? (top as HTMLElement).closest('button[aria-label="Notifications"]') !== null : false;
    });
    expect(hit).toBe(true);
    // The × button closes the panel.
    await close.click();
    await expect(member.locator(".floating-panel")).toHaveCount(0);
    // The page must not scroll horizontally.
    const pageWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 840: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(375);
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("the room menu fits at 375px and every item is reachable (round 841)", async ({ browser }: { browser: Browser }) => {
  // Round 841: UI-DIRECTION PROBE #63 — room ⋯ menu at 375px (user
  // 2026-11-15: mobile UI first). Same flow as round 828 (360px),
  // re-checked at 375x667 (iPhone SE): the menu is fixed w-48 at
  // right-4 top-20; at 375px it must sit fully inside the viewport,
  // every item must be visible and tappable without overlap or
  // truncation, the ⋯ toggle must stay clickable while the menu is
  // open (same rule as the bell in round 771), and picking an item
  // must close the menu. Owner sees Rename/Delete; the language
  // item is the safe item to click (no side effects beyond
  // switching to Chinese).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room Menu 375 Tester");
    await page.getByPlaceholder("Email").fill(`r841-menu-375-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Room Menu 375 Room");
    await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible({ timeout: 15000 });
    const toggle = page.getByRole("button", { name: "More room actions" });
    await expect(toggle).toBeVisible();
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu must have a box").not.toBeNull();
    console.log(`round 841: menu x=${Math.round(menuBox!.x)} right=${Math.round(menuBox!.x + menuBox!.width)} top=${Math.round(menuBox!.y)} bottom=${Math.round(menuBox!.y + menuBox!.height)}`);
    expect(menuBox!.x, "menu must start inside the 375px viewport").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu must end inside the 375px viewport").toBeLessThanOrEqual(375);
    expect(menuBox!.y + menuBox!.height, "menu must end inside the 667px viewport").toBeLessThanOrEqual(667);
    // Every item: visible, inside the viewport, no overlap with the
    // item above it, text wraps instead of overflowing.
    const items = menu.getByRole("button");
    const count = await items.count();
    console.log(`round 841: menu items=${count}`);
    expect(count, "owner menu must list its items").toBeGreaterThanOrEqual(7);
    let prevBottom = -1;
    for (let i = 0; i < count; i++) {
      const item = items.nth(i);
      await expect(item).toBeVisible();
      const box = await item.boundingBox();
      expect(box, `menu item ${i} must have a box`).not.toBeNull();
      expect(box!.x, `menu item ${i} must start inside the viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `menu item ${i} must end inside the 375px viewport`).toBeLessThanOrEqual(375);
      expect(box!.y, `menu item ${i} must not overlap the item above`).toBeGreaterThanOrEqual(prevBottom);
      prevBottom = box!.y + box!.height;
      const overflow = await item.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
      expect(overflow.scrollWidth, `menu item ${i} text must not overflow`).toBeLessThanOrEqual(overflow.clientWidth);
    }
    // The ⋯ toggle stays clickable while the menu is open.
    const hit = await toggle.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top ? (top as HTMLElement).closest('button[aria-label="More room actions"]') !== null : false;
    });
    expect(hit).toBe(true);
    // Picking the language item closes the menu and switches to Chinese.
    await menu.getByRole("button", { name: "中文" }).click();
    await expect(menu).toHaveCount(0);
    await expect(page.getByPlaceholder(/分享一个想法/)).toBeVisible();
    // The page must not scroll horizontally.
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 841: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(375);
  } finally {
    await ctx.close();
  }
});

test("the share links dialog fits at 375px and closes cleanly (round 842)", async ({ browser }: { browser: Browser }) => {
  // Round 842: UI-DIRECTION PROBE #64 — share links dialog at 375px
  // (user 2026-11-15: mobile UI first). The 829 flow re-checked at
  // 375px: the menu must sit inside the viewport, picking "Share
  // links" must open a dialog whose card (p-4, so x=16–359) fits,
  // the empty state must be visible, and Close must dismiss the
  // dialog and the menu cleanly.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 842: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 375px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 375px viewport`).toBeLessThanOrEqual(375);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Share 375 Owner");
    await page.getByPlaceholder("Email").fill(`r842-share-375-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Share 375 Room");
    await page.getByRole("button", { name: "More room actions" }).click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expectInside(menu, "room actions menu");
    await menu.getByRole("button", { name: "Share links" }).click();
    const dialog = page.locator("div.fixed.inset-0.z-50", { hasText: "Share links" });
    await expect(dialog.getByRole("heading", { name: "Share links", exact: true })).toBeVisible({ timeout: 15000 });
    await expect(dialog.getByText("No share links yet.")).toBeVisible();
    const card = dialog.locator("div.max-w-md");
    await expectInside(card, "share links dialog card");
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 842: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(375);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await expect(menu).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await expect(menu).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the at-mention picker fits at 375px and inserts the mention (round 843)", async ({ browser }: { browser: Browser }) => {
  // Round 843: UI-DIRECTION PROBE #65 — @-mention picker at 375px
  // (user 2026-11-15: mobile UI first). The 830 flow re-checked at
  // 375px: the picker is absolute bottom-full left-2 w-64 above the
  // composer — at 375px it must sit inside the viewport, the option
  // (name + role description) must fit and be tappable, and picking
  // it must insert the @-mention chip into the composer so the
  // message can be sent.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 843: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 375px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 375px viewport`).toBeLessThanOrEqual(375);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention 375 Owner");
    await page.getByPlaceholder("Email").fill(`r843-mention-375-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Mention 375 Room");
    // Add a real helper (default Ollama provider) so the @ list is
    // non-empty — same flow as round 792.
    await page.getByRole("button", { name: "Add helper" }).first().click();
    await expect(page.getByPlaceholder("Name, e.g. Planner")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Name, e.g. Planner").fill("Mention375");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Mention375").first()).toBeVisible({ timeout: 30000 });
    // Type @ to open the picker.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.pressSequentially("@Men", { delay: 50 });
    const picker = page.getByRole("listbox");
    await expect(picker).toBeVisible({ timeout: 15000 });
    await expectInside(picker, "mention picker");
    const option = picker.getByRole("button", { name: /Mention375/ });
    await expect(option).toBeVisible();
    await expectInside(option, "mention option");
    // Picking inserts the @-mention into the composer.
    await option.click();
    await expect(picker).toHaveCount(0);
    const value = await composer.inputValue();
    expect(value, "composer must contain the picked mention").toContain("@Mention375");
    // Send the @-message: the user message lands in the thread
    // (the helper's generation runs in the background; the test does
    // not wait for it).
    await composer.pressSequentially(" hello from 375", { delay: 30 });
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "hello from 375" }).first()).toBeVisible({ timeout: 30000 });
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 843: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(375);
  } finally {
    await ctx.close();
  }
});

test("the mobile search row fits at 375px and filters messages (round 844)", async ({ browser }: { browser: Browser }) => {
  // Round 844: UI-DIRECTION PROBE #66 — mobile search at 375px
  // (user 2026-11-15: mobile UI first). The 831 flow re-checked at
  // 375px: at phone widths the header search input is hidden and the
  // 🔍 button toggles a .mobile-search-row under the header (input
  // flexes, × closes it). Tapping 🔍 must show a row that fits in
  // the viewport, typing a query must filter the message list, and
  // closing must restore it.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 844: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 375px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 375px viewport`).toBeLessThanOrEqual(375);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Search 375 Owner");
    await page.getByPlaceholder("Email").fill(`r844-search-375-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Search 375 Room");
    // Two distinct messages to filter between.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("apple banana cherry");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" }).first()).toBeVisible({ timeout: 30000 });
    await composer.fill("zebra mango kiwi");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible({ timeout: 30000 });
    // The row is hidden until the 🔍 button opens it.
    await expect(page.locator(".mobile-search-row")).toHaveCount(0);
    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible({ timeout: 15000 });
    await expectInside(row, "mobile search row");
    const input = row.locator("input");
    await expect(input).toBeVisible();
    await expectInside(input, "mobile search input");
    await expectInside(row.getByRole("button", { name: "Close search" }), "close search button");
    // Typing filters the list down to the matching message.
    await input.fill("mango");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" })).toHaveCount(0, { timeout: 15000 });
    // Closing restores the full list.
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible();
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 844: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(375);
  } finally {
    await ctx.close();
  }
});

test("editing a message fits at 375px and saves the edit (round 845)", async ({ browser }: { browser: Browser }) => {
  // Round 845: UI-DIRECTION PROBE #67 — message editing at 375px
  // (user 2026-11-15: mobile UI first). The 832 flow re-checked at
  // 375px: the ⋯ menu's Edit item opens an "Editing message" banner
  // above the composer and turns the composer into save mode (✓).
  // The banner row, its ×, the composer input and the ✓ must all
  // stay inside the 375px viewport, and saving must update the text
  // with an "(edited)" marker. The cancel path (banner ×) must clear
  // the banner and empty the composer.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 845: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 375px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 375px viewport`).toBeLessThanOrEqual(375);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit 375 Owner");
    await page.getByPlaceholder("Email").fill(`r845-edit-375-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Edit 375 Room");
    await sendMessage(page, "edit me please");
    const article = page.locator("article[data-message-id]").filter({ hasText: "edit me please" }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    // Open the ⋯ menu and tap Edit.
    await article.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    // The "Editing message" banner appears above the composer.
    const bannerText = page.getByText("Editing message");
    await expect(bannerText).toBeVisible({ timeout: 15000 });
    const bannerRow = bannerText.locator("xpath=..");
    await expectInside(bannerRow, "editing banner row");
    await expectInside(bannerRow.getByRole("button"), "editing banner cancel button");
    // The composer now holds the original text and shows a ✓ save
    // button instead of the send arrow.
    const composer = page.getByPlaceholder(/Share a thought/);
    await expect(composer).toHaveValue("edit me please");
    await expectInside(composer, "composer input in edit mode");
    const saveButton = page.getByRole("button", { name: "Save" });
    await expect(saveButton).toBeVisible({ timeout: 15000 });
    await expectInside(saveButton, "save button");
    // Replace the text and save: the message updates and gains an
    // "(edited)" marker.
    await composer.fill("edited text here");
    await saveButton.click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "edited text here" }).first()).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("(edited)").first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Editing message")).toHaveCount(0);
    // Cancel path: reopen edit, then tap the banner × — the banner
    // clears and the composer empties.
    const editedArticle = page.locator("article[data-message-id]").filter({ hasText: "edited text here" }).first();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible({ timeout: 15000 });
    await expect(composer).toHaveValue("edited text here");
    const bannerText2 = page.getByText("Editing message");
    await bannerText2.locator("xpath=..").getByRole("button").click();
    await expect(page.getByText("Editing message")).toHaveCount(0);
    await expect(composer).toHaveValue("");
    await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 845: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(375);
  } finally {
    await ctx.close();
  }
});

test("replying to a message shows the quote block inside the viewport at 375px (round 846)", async ({ browser }: { browser: Browser }) => {
  // Round 846: UI-DIRECTION PROBE #68 — message reply at 375px
  // (user 2026-11-15: mobile UI first). The 833 flow re-checked at
  // 375px: send a long message, hit Reply on its action row: the
  // "Replying to …" strip appears above the composer with a × to
  // cancel. Send a long reply: the new card carries a "↪
  // {original}" quote block (line-clamp-2, border-l-2) above the
  // reply body. Strip, quote and card must all sit inside the 375px
  // viewport with no horizontal overflow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Reply 375 Tester");
    await page.getByPlaceholder("Email").fill(`r846-reply-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Reply 375 Room");
    await sendMessage(page, "REPLY 375 TARGET: a very long original message that will be quoted when someone replies to it so the quote block has to wrap inside the narrow thread without pushing past the viewport edge");
    const original = page.locator("article[data-message-id]").filter({ hasText: "REPLY 375 TARGET" }).first();
    await expect(original).toBeVisible();
    await original.hover();
    await original.getByRole("button", { name: "Reply" }).click();
    const strip = page.locator("div.rounded-xl", { hasText: "Replying to Reply 375 Tester" });
    await expect(strip).toBeVisible();
    const stripBox = await strip.boundingBox();
    expect(stripBox, "reply strip").toBeTruthy();
    console.log(`round 846: reply strip x=${Math.round(stripBox!.x)} right=${Math.round(stripBox!.x + stripBox!.width)}`);
    expect(stripBox!.x, "strip left").toBeGreaterThanOrEqual(0);
    expect(stripBox!.x + stripBox!.width, "strip right edge").toBeLessThanOrEqual(375);
    const stripClose = strip.getByRole("button", { name: "×" });
    const stripCloseBox = await stripClose.boundingBox();
    expect(stripCloseBox, "strip close button").toBeTruthy();
    console.log(`round 846: strip close x=${Math.round(stripCloseBox!.x)} right=${Math.round(stripCloseBox!.x + stripCloseBox!.width)}`);
    expect(stripCloseBox!.x, "strip close left").toBeGreaterThanOrEqual(0);
    expect(stripCloseBox!.x + stripCloseBox!.width, "strip close right edge").toBeLessThanOrEqual(375);
    await sendMessage(page, "REPLY 375 ANSWER: a very long reply to the quoted message so both the quote block and the reply body have to wrap inside the narrow card without pushing past the viewport edge");
    const reply = page.locator("article[data-message-id]").filter({ hasText: "REPLY 375 ANSWER" }).first();
    await expect(reply).toBeVisible({ timeout: 15000 });
    const quote = reply.locator("div.border-l-2");
    await expect(quote).toBeVisible();
    await expect(quote).toContainText("REPLY 375 TARGET");
    const quoteBox = await quote.boundingBox();
    expect(quoteBox, "quote block").toBeTruthy();
    console.log(`round 846: quote block x=${Math.round(quoteBox!.x)} right=${Math.round(quoteBox!.x + quoteBox!.width)}`);
    expect(quoteBox!.x, "quote left").toBeGreaterThanOrEqual(0);
    expect(quoteBox!.x + quoteBox!.width, "quote right edge").toBeLessThanOrEqual(375);
    const cardBox = await reply.boundingBox();
    expect(cardBox, "reply card").toBeTruthy();
    expect(cardBox!.x, "card left").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "card right edge").toBeLessThanOrEqual(375);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 846: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(375);
    // Cancel path: open Reply again, then dismiss the strip with ×.
    await original.hover();
    await original.getByRole("button", { name: "Reply" }).click();
    await expect(strip).toBeVisible();
    await stripClose.click();
    await expect(strip).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting a room from the header menu returns to the room list at 375px (round 847)", async ({ browser }: { browser: Browser }) => {
  // Round 847: UI-DIRECTION PROBE #69 — delete room at 375px
  // (user 2026-11-15: mobile UI first). The 834 flow re-checked at
  // 375px: open the header ⋯ menu, hit "Delete room", accept the
  // native confirm: the room is cascade-deleted and the app returns
  // to the room list. The menu item, the list's "New room" button
  // and the deleted room's absence must all render inside the 375px
  // viewport with no horizontal overflow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 375 Tester");
    await page.getByPlaceholder("Email").fill(`r847-delete-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Delete 375 Room");
    await sendMessage(page, "DELETE 375 TARGET: a message in the room that is about to be deleted");
    const menuToggle = page.getByRole("button", { name: "More room actions" });
    await menuToggle.click();
    const deleteButton = page.getByRole("button", { name: /Delete room/ });
    await expect(deleteButton).toBeVisible();
    const menuBox = await deleteButton.boundingBox();
    console.log(`round 847: delete menu item x=${menuBox ? Math.round(menuBox.x) : "?"} right=${menuBox ? Math.round(menuBox.x + menuBox.width) : "?"}`);
    expect(menuBox, "delete menu item").toBeTruthy();
    expect(menuBox!.x, "menu item left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu item right edge").toBeLessThanOrEqual(375);
    page.on("dialog", (dialog) => dialog.accept());
    await deleteButton.click();
    const newRoom = page.locator("aside").getByRole("button", { name: /New room/ });
    await expect(newRoom).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Delete 375 Room")).toHaveCount(0);
    await expect(page.getByText("Delete 375 Room")).toHaveCount(0);
    const newRoomBox = await newRoom.boundingBox();
    console.log(`round 847: new room button x=${newRoomBox ? Math.round(newRoomBox.x) : "?"} right=${newRoomBox ? Math.round(newRoomBox.x + newRoomBox.width) : "?"}`);
    expect(newRoomBox, "new room button").toBeTruthy();
    expect(newRoomBox!.x, "new room left").toBeGreaterThanOrEqual(0);
    expect(newRoomBox!.x + newRoomBox!.width, "new room right edge").toBeLessThanOrEqual(375);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 847: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(375);
  } finally {
    await ctx.close();
  }
});

test("a voice note sent in a DM renders its player inside the viewport at 375px (round 848)", async ({ browser }: { browser: Browser }) => {
  // Round 848: UI-DIRECTION PROBE #70 — DM voice player at 375px
  // (user 2026-11-15: mobile UI first). The 835 flow re-checked at
  // 375px: the member on a 375px phone opens a DM with the owner
  // from People, records a voice note with the fake mic, stops it,
  // and the sent voice message shows a "▶️ Play voice note" button.
  // Tapping it loads an <audio controls> player (max-w-full) plus a
  // playback speed select, all inside the 85%-wide bubble in the
  // dialog card. Play button, player and select must all sit inside
  // the 375px viewport with no horizontal overflow.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r848-dmvoice-375-member-${unique}@example.com`;
  const memberContext = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "DM Voice 375 Owner", `r848-dmvoice-375-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("DM Voice 375 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Voice 375 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Voice 375 Room")).toBeVisible();
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context .tab-strip").getByRole("button", { name: "People", exact: true }).click();
    await member.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const card = member.locator("div.fixed.inset-0.z-50 > div");
    await expect(card).toBeVisible();
    await expect(card.getByRole("button", { name: "Add attachment" })).toBeEnabled({ timeout: 15000 });
    const mic = card.getByTitle("Record voice");
    await mic.click();
    await expect(card.locator(".recording-active")).toHaveCount(1);
    await member.waitForTimeout(1500);
    await card.getByTitle("Record voice").click();
    const playButton = card.getByRole("button", { name: /Play voice note/ });
    await expect(playButton).toBeVisible({ timeout: 30000 });
    const playBox = await playButton.boundingBox();
    console.log(`round 848: play button x=${playBox ? Math.round(playBox.x) : "?"} right=${playBox ? Math.round(playBox.x + playBox.width) : "?"}`);
    expect(playBox, "play voice button").toBeTruthy();
    expect(playBox!.x, "play button left").toBeGreaterThanOrEqual(0);
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(375);
    await playButton.click();
    const audio = card.locator("audio");
    await expect(audio).toBeVisible({ timeout: 15000 });
    const audioBox = await audio.boundingBox();
    console.log(`round 848: audio player x=${audioBox ? Math.round(audioBox.x) : "?"} right=${audioBox ? Math.round(audioBox.x + audioBox.width) : "?"}`);
    expect(audioBox, "audio player").toBeTruthy();
    expect(audioBox!.x, "player left").toBeGreaterThanOrEqual(0);
    expect(audioBox!.x + audioBox!.width, "player right edge").toBeLessThanOrEqual(375);
    const speed = card.getByLabel(/Playback speed/);
    await expect(speed).toBeVisible();
    const speedBox = await speed.boundingBox();
    console.log(`round 848: speed select x=${speedBox ? Math.round(speedBox.x) : "?"} right=${speedBox ? Math.round(speedBox.x + speedBox.width) : "?"}`);
    expect(speedBox, "speed select").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(375);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 848: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(375);
    await card.locator("div.mb-3").getByRole("button", { name: "×", exact: true }).click();
    await expect(member.locator("div.fixed.inset-0.z-50 > div")).toHaveCount(0);
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("the image lightbox fits at 375px and closes from its × button (round 849)", async ({ browser }: { browser: Browser }) => {
  // Round 849: UI-DIRECTION PROBE #71 — image lightbox at 375px
  // (user 2026-11-15: mobile UI first). The 836 flow re-checked at
  // 375px: same overlay: inset-0 dialog with p-4, image capped at
  // 92vw, × button absolute right-4 top-4. At 375px the image
  // renders ~345px wide, so the close button and the image edge are
  // re-checked against the 375px viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Lightbox 375 Tester");
    await page.getByPlaceholder("Email").fill(`r849-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox 375 Room");
    const dataUrl = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 1200; c.height = 900;
      const ctx2 = c.getContext("2d")!;
      ctx2.fillStyle = "#c0392b"; ctx2.fillRect(0, 0, 1200, 900);
      ctx2.fillStyle = "#ffffff"; ctx2.font = "80px sans-serif"; ctx2.fillText("LIGHTBOX", 300, 470);
      return c.toDataURL("image/png");
    });
    await page.locator('input[type="file"]').setInputFiles({ name: "big375.png", buffer: Buffer.from(dataUrl.split(",")[1], "base64"), mimeType: "image/png" });
    await expect(page.getByText("big375.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("our big photo 375");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]").filter({ hasText: "our big photo 375" }).first();
    await expect(article).toBeVisible({ timeout: 15000 });
    const toggle = article.getByRole("button", { name: /Preview image|Hide image/ });
    await expect(toggle).toBeVisible({ timeout: 15000 });
    if ((await toggle.textContent())?.includes("Preview image")) {
      await toggle.click();
    }
    const inline = article.locator("img");
    await expect(inline).toBeVisible({ timeout: 15000 });
    await inline.click();
    const dialog = page.getByRole("dialog", { name: "Image preview" });
    await expect(dialog).toBeVisible({ timeout: 15000 });
    const dialogBox = await dialog.boundingBox();
    console.log(`round 849: dialog x=${dialogBox ? Math.round(dialogBox.x) : "?"} right=${dialogBox ? Math.round(dialogBox.x + dialogBox.width) : "?"} w=${dialogBox ? Math.round(dialogBox.width) : "?"}`);
    expect(dialogBox, "lightbox dialog").toBeTruthy();
    expect(dialogBox!.x, "dialog left").toBeGreaterThanOrEqual(0);
    expect(dialogBox!.x + dialogBox!.width, "dialog right edge").toBeLessThanOrEqual(375);
    const big = dialog.locator("img");
    const bigBox = await big.boundingBox();
    console.log(`round 849: image x=${bigBox ? Math.round(bigBox.x) : "?"} right=${bigBox ? Math.round(bigBox.x + bigBox.width) : "?"} w=${bigBox ? Math.round(bigBox.width) : "?"} h=${bigBox ? Math.round(bigBox.height) : "?"}`);
    expect(bigBox, "lightbox image").toBeTruthy();
    expect(bigBox!.x, "image left").toBeGreaterThanOrEqual(0);
    expect(bigBox!.x + bigBox!.width, "image right edge").toBeLessThanOrEqual(375);
    expect(bigBox!.height, "image height").toBeGreaterThan(150);
    const close = dialog.getByRole("button", { name: "Close" });
    const closeBox = await close.boundingBox();
    console.log(`round 849: close x=${closeBox ? Math.round(closeBox.x) : "?"} right=${closeBox ? Math.round(closeBox.x + closeBox.width) : "?"}`);
    expect(closeBox, "lightbox close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(375);
    await close.click();
    await expect(dialog).toHaveCount(0);
    await inline.click();
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 849: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(375);
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel fits at 375px with a real pinned message inside (round 850)", async ({ browser }: { browser: Browser }) => {
  // Round 850: UI-DIRECTION PROBE #72 — Highlights panel at 375px
  // (user 2026-11-15: mobile UI first). The 837 flow re-checked at
  // 375px: the floating panel is min(24rem, 100vw-2rem) wide — 343px
  // at this width — and must not paint past either edge, with a real
  // pinned message inside and the × close button reachable.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights 375 Tester");
    await page.getByPlaceholder("Email").fill(`r850-highlight-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Highlights 375 Room");
    await sendMessage(page, "HIGHLIGHT 375 TARGET: a very long pinned message so the Highlights panel row has to wrap inside the narrow panel without pushing past the viewport edge");
    const target = page.locator("article[data-message-id]").filter({ hasText: "HIGHLIGHT 375 TARGET" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Pin message" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible();
    await expect(panel.filter({ hasText: "HIGHLIGHT 375 TARGET" }).first()).toBeVisible();
    const box = await panel.boundingBox();
    console.log(`round 850: panel x=${box ? Math.round(box.x) : "?"} right=${box ? Math.round(box.x + box.width) : "?"} w=${box ? Math.round(box.width) : "?"}`);
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(375);
    const close = panel.getByRole("button", { name: "×" });
    const closeBox = await close.boundingBox();
    console.log(`round 850: close x=${closeBox ? Math.round(closeBox.x) : "?"} right=${closeBox ? Math.round(closeBox.x + closeBox.width) : "?"}`);
    expect(closeBox, "panel close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(375);
    await close.click();
    await expect(panel).toHaveCount(0);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 850: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(375);
  } finally {
    await ctx.close();
  }
});

test("the Highlights Saved-by-me section fits at 375px (round 851)", async ({ browser }: { browser: Browser }) => {
  // Round 851: UI-DIRECTION PROBE #73 — Highlights "Saved by me"
  // at 375px (user 2026-11-15: mobile UI first). The 838 flow
  // re-checked at 375px: save a long message from its menu, open
  // Highlights, and check the "Saved by me" section renders the
  // message inside the 375px panel (same min(24rem, 100vw-2rem)
  // geometry — 343px at this width) with the × close button
  // reachable. The saved row is located by its button role (838
  // lesson: a wide article/li/div filter selector never resolves
  // under strict mode).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Saved 375 Tester");
    await page.getByPlaceholder("Email").fill(`r851-saved-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Saved 375 Room");
    await sendMessage(page, "SAVED 375 TARGET: a very long message to save so the Saved-by-me row has to wrap inside the narrower panel without pushing past the viewport edge");
    const target = page.locator("article[data-message-id]").filter({ hasText: "SAVED 375 TARGET" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Save message" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByText("Saved by me")).toBeVisible();
    await expect(panel.filter({ hasText: "SAVED 375 TARGET" }).first()).toBeVisible();
    const box = await panel.boundingBox();
    console.log(`round 851: panel x=${box ? Math.round(box.x) : "?"} right=${box ? Math.round(box.x + box.width) : "?"} w=${box ? Math.round(box.width) : "?"}`);
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(375);
    const close = panel.getByRole("button", { name: "×" });
    const closeBox = await close.boundingBox();
    console.log(`round 851: close x=${closeBox ? Math.round(closeBox.x) : "?"} right=${closeBox ? Math.round(closeBox.x + closeBox.width) : "?"}`);
    expect(closeBox, "panel close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(375);
    const savedRow = panel.getByRole("button", { name: /SAVED 375 TARGET/ });
    const rowBox = await savedRow.boundingBox();
    console.log(`round 851: saved row x=${rowBox ? Math.round(rowBox.x) : "?"} right=${rowBox ? Math.round(rowBox.x + rowBox.width) : "?"}`);
    expect(rowBox, "saved row box").toBeTruthy();
    expect(rowBox!.x, "saved row left").toBeGreaterThanOrEqual(0);
    expect(rowBox!.x + rowBox!.width, "saved row right edge").toBeLessThanOrEqual(375);
    await close.click();
    await expect(panel).toHaveCount(0);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 851: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(375);
  } finally {
    await ctx.close();
  }
});

test("the message action row fits at 412px (round 852)", async ({ browser }: { browser: Browser }) => {
  // Round 852: UI-DIRECTION PROBE #74 — message action row at 412px
  // (user 2026-11-15: mobile UI first). The 375px sweep (839–851)
  // is done; this round opens the 412px sweep (Pixel 6 viewport
  // width, 412x915) with the same flow as round 826/839: each message
  // head carries an action row: Reply + 5 emoji reacts + the ⋯ "More
  // actions" toggle (7 controls, min 32px each). At 320px the row was
  // accepted as a 6+1 split (PR #20); at 360px and 375px all 7 fit on
  // one line (rounds 826 and 839). This round checks the row at
  // 412px: every control must stay inside the viewport, the row must
  // not push the page wider than 412px, and the ⋯ menu must open
  // inside the viewport. Also checks the inline Reply path opens its
  // banner inside the viewport.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 852: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 412px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 412px viewport`).toBeLessThanOrEqual(412);
    return box!;
  };
  try {
    // Register inline at 412px (the register() helper waits for the
    // desktop hero, hidden at phone widths); the sidebar "New room"
    // button is the landing signal here.
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Actions 412 Owner");
    await page.getByPlaceholder("Email").fill(`r852-actions-412-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Actions 412 Room");
    await sendMessage(page, "action row check 412");
    const article = page.locator("article[data-message-id]").filter({ hasText: "action row check 412" }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    // All 7 action controls must be inside the viewport. Record each
    // control's top to see whether the row wraps (320px split 6+1).
    const replyBox = await expectInside(article.getByRole("button", { name: "Reply", exact: true }), "reply button");
    const reactBoxes: { x: number; y: number }[] = [];
    for (const emoji of ["👍", "❤️", "😂", "🎉", "🙏"]) {
      const box = await expectInside(article.getByRole("button", { name: `React ${emoji}` }), `react ${emoji}`);
      reactBoxes.push({ x: box.x, y: box.y });
    }
    const moreBox = await expectInside(article.getByRole("button", { name: "More actions" }), "more actions toggle");
    const tops = [replyBox.y, ...reactBoxes.map((b) => b.y), moreBox.y];
    const firstLine = tops.filter((y) => Math.abs(y - tops[0]) < 2).length;
    console.log(`round 852: action row first line holds ${firstLine} of 7 controls`);
    // The page must not scroll horizontally.
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 852: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(412);
    // The ⋯ menu must open inside the viewport.
    await article.getByRole("button", { name: "More actions" }).click();
    const menu = page.locator(".msg-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expectInside(menu, "more actions menu");
    // Close the menu by tapping outside it: click a viewport point the
    // menu does not cover (the click-away overlay is full-screen but
    // the menu itself, z-50, intercepts pointer events over its own
    // box, so a centered overlay click is refused — click top-left
    // instead).
    await page.mouse.click(20, 120);
    await expect(menu).toHaveCount(0);
    await article.getByRole("button", { name: "Reply", exact: true }).click();
    const replyBanner = page.getByText("Replying to");
    await expect(replyBanner).toBeVisible({ timeout: 15000 });
    await expectInside(replyBanner.locator("xpath=.."), "replying banner row");
  } finally {
    await ctx.close();
  }
});

test("the notifications panel fits at 412px with a real mention inside (round 853)", async ({ browser }: { browser: Browser }) => {
  // Round 853: UI-DIRECTION PROBE #75 — notification panel at 412px
  // (user 2026-11-15: mobile UI first). Same two-user @-mention flow
  // as round 827 (360px) / 840 (375px), re-checked at 412x915
  // (Pixel 6 width): the open panel must fit inside the viewport,
  // its header buttons (title + "Mark all read" + ×) must not
  // overlap, the mention item must sit fully inside and wrap instead
  // of overflowing, the bell must stay clickable while the panel is
  // open (the round 771 design rule), and the × button must close
  // it. Member stays in English so the panel reads "Notifications" /
  // "Mark all read". Owner is registered separately first (840
  // lesson: omitting register(owner, ...) hangs createRoom's click
  // for the full 180s timeout).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r853-notif-412-member-${unique}@example.com`;
  const memberContext = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "Notif 412 Owner", `r853-notif-412-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif 412 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Notif 412 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Notif 412 Room")).toBeVisible();
    await owner.getByPlaceholder(/Share a thought/).fill("@Notif 412 Member 你好，请看这条");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "你好，请看这条" }).first()).toBeVisible();
    const bell = member.getByRole("button", { name: "Notifications" });
    await expect(bell).toBeVisible();
    await bell.click();
    const panel = member.locator(".floating-panel").first();
    await expect(panel).toBeVisible();
    const panelBox = await panel.boundingBox();
    expect(panelBox, "panel must have a box").not.toBeNull();
    console.log(`round 853: panel x=${Math.round(panelBox!.x)} right=${Math.round(panelBox!.x + panelBox!.width)} top=${Math.round(panelBox!.y)} bottom=${Math.round(panelBox!.y + panelBox!.height)}`);
    expect(panelBox!.x, "panel must start inside the 412px viewport").toBeGreaterThanOrEqual(0);
    expect(panelBox!.x + panelBox!.width, "panel must end inside the 412px viewport").toBeLessThanOrEqual(412);
    expect(panelBox!.y + panelBox!.height, "panel must end inside the 915px viewport").toBeLessThanOrEqual(915);
    // The mention item must arrive (notifications poll every 15s),
    // then it must sit fully inside the panel and wrap its text.
    const item = panel.locator("button").filter({ hasText: "mentioned you" }).first();
    await expect(item).toBeVisible({ timeout: 30000 });
    const itemBox = await item.boundingBox();
    expect(itemBox, "mention item must have a box").not.toBeNull();
    console.log(`round 853: item x=${Math.round(itemBox!.x)} right=${Math.round(itemBox!.x + itemBox!.width)}`);
    expect(itemBox!.x, "mention item must start inside the panel").toBeGreaterThanOrEqual(panelBox!.x);
    expect(itemBox!.x + itemBox!.width, "mention item must end inside the 412px viewport").toBeLessThanOrEqual(412);
    const itemOverflow = await item.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(itemOverflow.scrollWidth, "mention item text must wrap, not overflow").toBeLessThanOrEqual(itemOverflow.clientWidth);
    // Header row: title + "Mark all read" + × must not overlap.
    const title = panel.getByText("Notifications", { exact: true });
    await expect(title).toBeVisible();
    const markAll = panel.getByRole("button", { name: "Mark all read" });
    await expect(markAll).toBeVisible();
    const close = panel.getByRole("button", { name: "×", exact: true });
    await expect(close).toBeVisible();
    const titleBox = await title.boundingBox();
    const markAllBox = await markAll.boundingBox();
    const closeBox = await close.boundingBox();
    expect(titleBox && markAllBox && closeBox, "header buttons must all have boxes").toBeTruthy();
    console.log(`round 853: title right=${Math.round(titleBox!.x + titleBox!.width)} markAll x=${Math.round(markAllBox!.x)} right=${Math.round(markAllBox!.x + markAllBox!.width)} close x=${Math.round(closeBox!.x)}`);
    expect(titleBox!.x + titleBox!.width, "title must not overlap Mark all read").toBeLessThanOrEqual(markAllBox!.x);
    expect(markAllBox!.x + markAllBox!.width, "Mark all read must not overlap the close button").toBeLessThanOrEqual(closeBox!.x);
    // The bell must stay clickable while the panel is open (round
    // 771 design rule, re-checked at 412px).
    const hit = await bell.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top ? (top as HTMLElement).closest('button[aria-label="Notifications"]') !== null : false;
    });
    expect(hit).toBe(true);
    // The × button closes the panel.
    await close.click();
    await expect(member.locator(".floating-panel")).toHaveCount(0);
    // The page must not scroll horizontally.
    const pageWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 853: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(412);
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("the room menu fits at 412px and every item is reachable (round 854)", async ({ browser }: { browser: Browser }) => {
  // Round 854: UI-DIRECTION PROBE #76 — room ⋯ menu at 412px (user
  // 2026-11-15: mobile UI first). Same flow as round 828 (360px) /
  // 841 (375px), re-checked at 412x915 (Pixel 6 width): the menu is
  // fixed w-48 at right-4 top-20; at 412px it must sit fully inside
  // the viewport, every item must be visible and tappable without
  // overlap or truncation, the ⋯ toggle must stay clickable while
  // the menu is open (same rule as the bell in round 771), and
  // picking an item must close the menu. Owner sees Rename/Delete;
  // the language item is the safe item to click (no side effects
  // beyond switching to Chinese).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room Menu 412 Tester");
    await page.getByPlaceholder("Email").fill(`r854-menu-412-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Room Menu 412 Room");
    await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible({ timeout: 15000 });
    const toggle = page.getByRole("button", { name: "More room actions" });
    await expect(toggle).toBeVisible();
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu must have a box").not.toBeNull();
    console.log(`round 854: menu x=${Math.round(menuBox!.x)} right=${Math.round(menuBox!.x + menuBox!.width)} top=${Math.round(menuBox!.y)} bottom=${Math.round(menuBox!.y + menuBox!.height)}`);
    expect(menuBox!.x, "menu must start inside the 412px viewport").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu must end inside the 412px viewport").toBeLessThanOrEqual(412);
    expect(menuBox!.y + menuBox!.height, "menu must end inside the 915px viewport").toBeLessThanOrEqual(915);
    // Every item: visible, inside the viewport, no overlap with the
    // item above it, text wraps instead of overflowing.
    const items = menu.getByRole("button");
    const count = await items.count();
    console.log(`round 854: menu items=${count}`);
    expect(count, "owner menu must list its items").toBeGreaterThanOrEqual(7);
    let prevBottom = -1;
    for (let i = 0; i < count; i++) {
      const item = items.nth(i);
      await expect(item).toBeVisible();
      const box = await item.boundingBox();
      expect(box, `menu item ${i} must have a box`).not.toBeNull();
      expect(box!.x, `menu item ${i} must start inside the viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `menu item ${i} must end inside the 412px viewport`).toBeLessThanOrEqual(412);
      expect(box!.y, `menu item ${i} must not overlap the item above`).toBeGreaterThanOrEqual(prevBottom);
      prevBottom = box!.y + box!.height;
      const overflow = await item.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
      expect(overflow.scrollWidth, `menu item ${i} text must not overflow`).toBeLessThanOrEqual(overflow.clientWidth);
    }
    // The ⋯ toggle stays clickable while the menu is open.
    const hit = await toggle.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top ? (top as HTMLElement).closest('button[aria-label="More room actions"]') !== null : false;
    });
    expect(hit).toBe(true);
    // Picking the language item closes the menu and switches to Chinese.
    await menu.getByRole("button", { name: "中文" }).click();
    await expect(menu).toHaveCount(0);
    await expect(page.getByPlaceholder(/分享一个想法/)).toBeVisible();
    // The page must not scroll horizontally.
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 854: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(412);
  } finally {
    await ctx.close();
  }
});

test("the share links dialog fits at 412px and closes cleanly (round 855)", async ({ browser }: { browser: Browser }) => {
  // Round 855: UI-DIRECTION PROBE #77 — share links dialog at 412px
  // (user 2026-11-15: mobile UI first). The 829 flow re-checked at
  // 375px (842) and now at 412px: the menu must sit inside the
  // viewport, picking "Share links" must open a dialog whose card
  // (p-4, so x=16–396) fits, the empty state must be visible, and
  // Close must dismiss the dialog and the menu cleanly.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 855: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 412px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 412px viewport`).toBeLessThanOrEqual(412);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Share 412 Owner");
    await page.getByPlaceholder("Email").fill(`r855-share-412-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Share 412 Room");
    await page.getByRole("button", { name: "More room actions" }).click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expectInside(menu, "room actions menu");
    await menu.getByRole("button", { name: "Share links" }).click();
    const dialog = page.locator("div.fixed.inset-0.z-50", { hasText: "Share links" });
    await expect(dialog.getByRole("heading", { name: "Share links", exact: true })).toBeVisible({ timeout: 15000 });
    await expect(dialog.getByText("No share links yet.")).toBeVisible();
    const card = dialog.locator("div.max-w-md");
    await expectInside(card, "share links dialog card");
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 855: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(412);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await expect(menu).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await expect(menu).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the at-mention picker fits at 412px and inserts the mention (round 856)", async ({ browser }: { browser: Browser }) => {
  // Round 856: UI-DIRECTION PROBE #78 — @-mention picker at 412px
  // (user 2026-11-15: mobile UI first). The 830 flow re-checked at
  // 375px (843) and now at 412px: the picker is absolute bottom-full
  // left-2 w-64 above the composer — at 412px it must sit inside the
  // viewport, the option (name + role description) must fit and be
  // tappable, and picking it must insert the @-mention chip into the
  // composer so the message can be sent.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 856: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 412px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 412px viewport`).toBeLessThanOrEqual(412);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention 412 Owner");
    await page.getByPlaceholder("Email").fill(`r856-mention-412-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Mention 412 Room");
    // Add a real helper (default Ollama provider) so the @ list is
    // non-empty — same flow as round 792.
    await page.getByRole("button", { name: "Add helper" }).first().click();
    await expect(page.getByPlaceholder("Name, e.g. Planner")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Name, e.g. Planner").fill("Mention412");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Mention412").first()).toBeVisible({ timeout: 30000 });
    // Type @ to open the picker.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.pressSequentially("@Men", { delay: 50 });
    const picker = page.getByRole("listbox");
    await expect(picker).toBeVisible({ timeout: 15000 });
    await expectInside(picker, "mention picker");
    const option = picker.getByRole("button", { name: /Mention412/ });
    await expect(option).toBeVisible();
    await expectInside(option, "mention option");
    // Picking inserts the @-mention into the composer.
    await option.click();
    await expect(picker).toHaveCount(0);
    const value = await composer.inputValue();
    expect(value, "composer must contain the picked mention").toContain("@Mention412");
    // Send the @-message: the user message lands in the thread
    // (the helper's generation runs in the background; the test does
    // not wait for it).
    await composer.pressSequentially(" hello from 412", { delay: 30 });
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "hello from 412" }).first()).toBeVisible({ timeout: 30000 });
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 856: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(412);
  } finally {
    await ctx.close();
  }
});

test("the mobile search row fits at 412px and filters messages (round 857)", async ({ browser }: { browser: Browser }) => {
  // Round 857: UI-DIRECTION PROBE #79 — mobile search at 412px
  // (user 2026-11-15: mobile UI first). The 844 flow re-checked at
  // 412px: at phone widths the header search input is hidden and the
  // 🔍 button toggles a .mobile-search-row under the header (input
  // flexes, × closes it). Tapping 🔍 must show a row that fits in
  // the viewport, typing a query must filter the message list, and
  // closing must restore it.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 857: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 412px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 412px viewport`).toBeLessThanOrEqual(412);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Search 412 Owner");
    await page.getByPlaceholder("Email").fill(`r857-search-412-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Search 412 Room");
    // Two distinct messages to filter between.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("apple banana cherry");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" }).first()).toBeVisible({ timeout: 30000 });
    await composer.fill("zebra mango kiwi");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible({ timeout: 30000 });
    // The row is hidden until the 🔍 button opens it.
    await expect(page.locator(".mobile-search-row")).toHaveCount(0);
    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible({ timeout: 15000 });
    await expectInside(row, "mobile search row");
    const input = row.locator("input");
    await expect(input).toBeVisible();
    await expectInside(input, "mobile search input");
    await expectInside(row.getByRole("button", { name: "Close search" }), "close search button");
    // Typing filters the list down to the matching message.
    await input.fill("mango");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" })).toHaveCount(0, { timeout: 15000 });
    // Closing restores the full list.
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);
    await expect(page.locator("article[data-message-id]").filter({ hasText: "apple banana cherry" }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]").filter({ hasText: "zebra mango kiwi" }).first()).toBeVisible();
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 857: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(412);
  } finally {
    await ctx.close();
  }
});

test("editing a message fits at 412px and saves the edit (round 858)", async ({ browser }: { browser: Browser }) => {
  // Round 858: UI-DIRECTION PROBE #80 — message editing at 412px
  // (user 2026-11-15: mobile UI first). The 845 flow re-checked at
  // 412px: the ⋯ menu's Edit item opens an "Editing message" banner
  // above the composer and turns the composer into save mode (✓).
  // The banner row, its ×, the composer input and the ✓ must all
  // stay inside the 412px viewport, and saving must update the text
  // with an "(edited)" marker. The cancel path (banner ×) must clear
  // the banner and empty the composer.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const expectInside = async (loc: Locator, label: string) => {
    const box = await loc.boundingBox();
    expect(box, `${label} must have a box`).not.toBeNull();
    console.log(`round 858: ${label} x=${Math.round(box!.x)} right=${Math.round(box!.x + box!.width)} top=${Math.round(box!.y)} bottom=${Math.round(box!.y + box!.height)}`);
    expect(box!.x, `${label} must start inside the 412px viewport`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} must end inside the 412px viewport`).toBeLessThanOrEqual(412);
  };
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit 412 Owner");
    await page.getByPlaceholder("Email").fill(`r858-edit-412-${unique}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Edit 412 Room");
    await sendMessage(page, "edit me please");
    const article = page.locator("article[data-message-id]").filter({ hasText: "edit me please" }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    // Open the ⋯ menu and tap Edit.
    await article.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    // The "Editing message" banner appears above the composer.
    const bannerText = page.getByText("Editing message");
    await expect(bannerText).toBeVisible({ timeout: 15000 });
    const bannerRow = bannerText.locator("xpath=..");
    await expectInside(bannerRow, "editing banner row");
    await expectInside(bannerRow.getByRole("button"), "editing banner cancel button");
    // The composer now holds the original text and shows a ✓ save
    // button instead of the send arrow.
    const composer = page.getByPlaceholder(/Share a thought/);
    await expect(composer).toHaveValue("edit me please");
    await expectInside(composer, "composer input in edit mode");
    const saveButton = page.getByRole("button", { name: "Save" });
    await expect(saveButton).toBeVisible({ timeout: 15000 });
    await expectInside(saveButton, "save button");
    // Replace the text and save: the message updates and gains an
    // "(edited)" marker.
    await composer.fill("edited text here");
    await saveButton.click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "edited text here" }).first()).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("(edited)").first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Editing message")).toHaveCount(0);
    // Cancel path: reopen edit, then tap the banner × — the banner
    // clears and the composer empties.
    const editedArticle = page.locator("article[data-message-id]").filter({ hasText: "edited text here" }).first();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible({ timeout: 15000 });
    await expect(composer).toHaveValue("edited text here");
    const bannerText2 = page.getByText("Editing message");
    await bannerText2.locator("xpath=..").getByRole("button").click();
    await expect(page.getByText("Editing message")).toHaveCount(0);
    await expect(composer).toHaveValue("");
    await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 858: page scrollWidth=${pageWidth}`);
    expect(pageWidth, "the page must not overflow horizontally").toBe(412);
  } finally {
    await ctx.close();
  }
});

test("replying to a message shows the quote block inside the viewport at 412px (round 859)", async ({ browser }: { browser: Browser }) => {
  // Round 859: UI-DIRECTION PROBE #81 — message reply at 412px
  // (user 2026-11-15: mobile UI first). The 846 flow re-checked at
  // 412px: send a long message, hit Reply on its action row: the
  // "Replying to …" strip appears above the composer with a × to
  // cancel. Send a long reply: the new card carries a "↪
  // {original}" quote block (line-clamp-2, border-l-2) above the
  // reply body. Strip, quote and card must all sit inside the 412px
  // viewport with no horizontal overflow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Reply 412 Tester");
    await page.getByPlaceholder("Email").fill(`r859-reply-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Reply 412 Room");
    await sendMessage(page, "REPLY 412 TARGET: a very long original message that will be quoted when someone replies to it so the quote block has to wrap inside the narrow thread without pushing past the viewport edge");
    const original = page.locator("article[data-message-id]").filter({ hasText: "REPLY 412 TARGET" }).first();
    await expect(original).toBeVisible();
    await original.hover();
    await original.getByRole("button", { name: "Reply" }).click();
    const strip = page.locator("div.rounded-xl", { hasText: "Replying to Reply 412 Tester" });
    await expect(strip).toBeVisible();
    const stripBox = await strip.boundingBox();
    expect(stripBox, "reply strip").toBeTruthy();
    console.log(`round 859: reply strip x=${Math.round(stripBox!.x)} right=${Math.round(stripBox!.x + stripBox!.width)}`);
    expect(stripBox!.x, "strip left").toBeGreaterThanOrEqual(0);
    expect(stripBox!.x + stripBox!.width, "strip right edge").toBeLessThanOrEqual(412);
    const stripClose = strip.getByRole("button", { name: "×" });
    const stripCloseBox = await stripClose.boundingBox();
    expect(stripCloseBox, "strip close button").toBeTruthy();
    console.log(`round 859: strip close x=${Math.round(stripCloseBox!.x)} right=${Math.round(stripCloseBox!.x + stripCloseBox!.width)}`);
    expect(stripCloseBox!.x, "strip close left").toBeGreaterThanOrEqual(0);
    expect(stripCloseBox!.x + stripCloseBox!.width, "strip close right edge").toBeLessThanOrEqual(412);
    await sendMessage(page, "REPLY 412 ANSWER: a very long reply to the quoted message so both the quote block and the reply body have to wrap inside the narrow card without pushing past the viewport edge");
    const reply = page.locator("article[data-message-id]").filter({ hasText: "REPLY 412 ANSWER" }).first();
    await expect(reply).toBeVisible({ timeout: 15000 });
    const quote = reply.locator("div.border-l-2");
    await expect(quote).toBeVisible();
    await expect(quote).toContainText("REPLY 412 TARGET");
    const quoteBox = await quote.boundingBox();
    expect(quoteBox, "quote block").toBeTruthy();
    console.log(`round 859: quote block x=${Math.round(quoteBox!.x)} right=${Math.round(quoteBox!.x + quoteBox!.width)}`);
    expect(quoteBox!.x, "quote left").toBeGreaterThanOrEqual(0);
    expect(quoteBox!.x + quoteBox!.width, "quote right edge").toBeLessThanOrEqual(412);
    const cardBox = await reply.boundingBox();
    expect(cardBox, "reply card").toBeTruthy();
    expect(cardBox!.x, "card left").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "card right edge").toBeLessThanOrEqual(412);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 859: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(412);
    // Cancel path: open Reply again, then dismiss the strip with ×.
    await original.hover();
    await original.getByRole("button", { name: "Reply" }).click();
    await expect(strip).toBeVisible();
    await stripClose.click();
    await expect(strip).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting a room from the header menu returns to the room list at 412px (round 860)", async ({ browser }: { browser: Browser }) => {
  // Round 860: UI-DIRECTION PROBE #82 — delete room at 412px
  // (user 2026-11-15: mobile UI first). The 847 flow re-checked at
  // 412px: open the header ⋯ menu, hit "Delete room", accept the
  // native confirm: the room is cascade-deleted and the app returns
  // to the room list. The menu item, the list's "New room" button
  // and the deleted room's absence must all render inside the 412px
  // viewport with no horizontal overflow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 412 Tester");
    await page.getByPlaceholder("Email").fill(`r860-delete-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Delete 412 Room");
    await sendMessage(page, "DELETE 412 TARGET: a message in the room that is about to be deleted");
    const menuToggle = page.getByRole("button", { name: "More room actions" });
    await menuToggle.click();
    const deleteButton = page.getByRole("button", { name: /Delete room/ });
    await expect(deleteButton).toBeVisible();
    const menuBox = await deleteButton.boundingBox();
    console.log(`round 860: delete menu item x=${menuBox ? Math.round(menuBox.x) : "?"} right=${menuBox ? Math.round(menuBox.x + menuBox.width) : "?"}`);
    expect(menuBox, "delete menu item").toBeTruthy();
    expect(menuBox!.x, "menu item left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu item right edge").toBeLessThanOrEqual(412);
    page.on("dialog", (dialog) => dialog.accept());
    await deleteButton.click();
    const newRoom = page.locator("aside").getByRole("button", { name: /New room/ });
    await expect(newRoom).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Delete 412 Room")).toHaveCount(0);
    await expect(page.getByText("Delete 412 Room")).toHaveCount(0);
    const newRoomBox = await newRoom.boundingBox();
    console.log(`round 860: new room button x=${newRoomBox ? Math.round(newRoomBox.x) : "?"} right=${newRoomBox ? Math.round(newRoomBox.x + newRoomBox.width) : "?"}`);
    expect(newRoomBox, "new room button").toBeTruthy();
    expect(newRoomBox!.x, "new room left").toBeGreaterThanOrEqual(0);
    expect(newRoomBox!.x + newRoomBox!.width, "new room right edge").toBeLessThanOrEqual(412);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 860: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(412);
  } finally {
    await ctx.close();
  }
});
test("a voice note sent in a DM renders its player inside the viewport at 412px (round 861)", async ({ browser }: { browser: Browser }) => {
  // Round 861: UI-DIRECTION PROBE #83 — DM voice player at 412px
  // (user 2026-11-15: mobile UI first). The 848 flow re-checked at
  // 412px: the member on a 412px phone opens a DM with the owner
  // from People, records a voice note with the fake mic, stops it,
  // and the sent voice message shows a "▶️ Play voice note" button.
  // Tapping it loads an <audio controls> player (max-w-full) plus a
  // playback speed select, all inside the 85%-wide bubble in the
  // dialog card. Play button, player and select must all sit inside
  // the 412px viewport with no horizontal overflow.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r861-dmvoice-412-member-${unique}@example.com`;
  const memberContext = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerContext = await browser.newContext();
  const member = await memberContext.newPage();
  const owner = await ownerContext.newPage();
  try {
    await register(owner, "DM Voice 412 Owner", `r861-dmvoice-412-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("DM Voice 412 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Voice 412 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Voice 412 Room")).toBeVisible();
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context .tab-strip").getByRole("button", { name: "People", exact: true }).click();
    await member.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const card = member.locator("div.fixed.inset-0.z-50 > div");
    await expect(card).toBeVisible();
    await expect(card.getByRole("button", { name: "Add attachment" })).toBeEnabled({ timeout: 15000 });
    const mic = card.getByTitle("Record voice");
    await mic.click();
    await expect(card.locator(".recording-active")).toHaveCount(1);
    await member.waitForTimeout(1500);
    await card.getByTitle("Record voice").click();
    const playButton = card.getByRole("button", { name: /Play voice note/ });
    await expect(playButton).toBeVisible({ timeout: 30000 });
    const playBox = await playButton.boundingBox();
    console.log(`round 861: play button x=${playBox ? Math.round(playBox.x) : "?"} right=${playBox ? Math.round(playBox.x + playBox.width) : "?"}`);
    expect(playBox, "play voice button").toBeTruthy();
    expect(playBox!.x, "play button left").toBeGreaterThanOrEqual(0);
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(412);
    await playButton.click();
    const audio = card.locator("audio");
    await expect(audio).toBeVisible({ timeout: 15000 });
    const audioBox = await audio.boundingBox();
    console.log(`round 861: audio player x=${audioBox ? Math.round(audioBox.x) : "?"} right=${audioBox ? Math.round(audioBox.x + audioBox.width) : "?"}`);
    expect(audioBox, "audio player").toBeTruthy();
    expect(audioBox!.x, "player left").toBeGreaterThanOrEqual(0);
    expect(audioBox!.x + audioBox!.width, "player right edge").toBeLessThanOrEqual(412);
    const speed = card.getByLabel(/Playback speed/);
    await expect(speed).toBeVisible();
    const speedBox = await speed.boundingBox();
    console.log(`round 861: speed select x=${speedBox ? Math.round(speedBox.x) : "?"} right=${speedBox ? Math.round(speedBox.x + speedBox.width) : "?"}`);
    expect(speedBox, "speed select").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(412);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 861: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(412);
    await card.locator("div.mb-3").getByRole("button", { name: "×", exact: true }).click();
    await expect(member.locator("div.fixed.inset-0.z-50 > div")).toHaveCount(0);
  } finally {
    await memberContext.close();
    await ownerContext.close();
  }
});

test("the image lightbox fits at 412px and closes from its × button (round 862)", async ({ browser }: { browser: Browser }) => {
  // Round 862: UI-DIRECTION PROBE #84 — image lightbox at 412px
  // (user 2026-11-15: mobile UI first). The 836 flow re-checked at
  // 412px: same overlay: inset-0 dialog with p-4, image capped at
  // 92vw, × button absolute right-4 top-4. At 412px the image
  // renders ~379px wide, so the close button and the image edge are
  // re-checked against the 412px viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Lightbox 412 Tester");
    await page.getByPlaceholder("Email").fill(`r862-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox 412 Room");
    const dataUrl = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 1200; c.height = 900;
      const ctx2 = c.getContext("2d")!;
      ctx2.fillStyle = "#c0392b"; ctx2.fillRect(0, 0, 1200, 900);
      ctx2.fillStyle = "#ffffff"; ctx2.font = "80px sans-serif"; ctx2.fillText("LIGHTBOX", 300, 470);
      return c.toDataURL("image/png");
    });
    await page.locator('input[type="file"]').setInputFiles({ name: "big412.png", buffer: Buffer.from(dataUrl.split(",")[1], "base64"), mimeType: "image/png" });
    await expect(page.getByText("big412.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("our big photo 412");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]").filter({ hasText: "our big photo 412" }).first();
    await expect(article).toBeVisible({ timeout: 15000 });
    const toggle = article.getByRole("button", { name: /Preview image|Hide image/ });
    await expect(toggle).toBeVisible({ timeout: 15000 });
    if ((await toggle.textContent())?.includes("Preview image")) {
      await toggle.click();
    }
    const inline = article.locator("img");
    await expect(inline).toBeVisible({ timeout: 15000 });
    await inline.click();
    const dialog = page.getByRole("dialog", { name: "Image preview" });
    await expect(dialog).toBeVisible({ timeout: 15000 });
    const dialogBox = await dialog.boundingBox();
    console.log(`round 862: dialog x=${dialogBox ? Math.round(dialogBox.x) : "?"} right=${dialogBox ? Math.round(dialogBox.x + dialogBox.width) : "?"} w=${dialogBox ? Math.round(dialogBox.width) : "?"}`);
    expect(dialogBox, "lightbox dialog").toBeTruthy();
    expect(dialogBox!.x, "dialog left").toBeGreaterThanOrEqual(0);
    expect(dialogBox!.x + dialogBox!.width, "dialog right edge").toBeLessThanOrEqual(412);
    const big = dialog.locator("img");
    const bigBox = await big.boundingBox();
    console.log(`round 862: image x=${bigBox ? Math.round(bigBox.x) : "?"} right=${bigBox ? Math.round(bigBox.x + bigBox.width) : "?"} w=${bigBox ? Math.round(bigBox.width) : "?"} h=${bigBox ? Math.round(bigBox.height) : "?"}`);
    expect(bigBox, "lightbox image").toBeTruthy();
    expect(bigBox!.x, "image left").toBeGreaterThanOrEqual(0);
    expect(bigBox!.x + bigBox!.width, "image right edge").toBeLessThanOrEqual(412);
    expect(bigBox!.height, "image height").toBeGreaterThan(150);
    const close = dialog.getByRole("button", { name: "Close" });
    const closeBox = await close.boundingBox();
    console.log(`round 862: close x=${closeBox ? Math.round(closeBox.x) : "?"} right=${closeBox ? Math.round(closeBox.x + closeBox.width) : "?"}`);
    expect(closeBox, "lightbox close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(412);
    await close.click();
    await expect(dialog).toHaveCount(0);
    await inline.click();
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 862: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(412);
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel fits at 412px with a real pinned message inside (round 863)", async ({ browser }: { browser: Browser }) => {
  // Round 863: UI-DIRECTION PROBE #85 — Highlights panel at 412px
  // (user 2026-11-15: mobile UI first). The 837 flow re-checked at
  // 412px: the floating panel is min(24rem, 100vw-2rem) wide — 380px
  // at this width — and must not paint past either edge, with a real
  // pinned message inside and the × close button reachable.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights 412 Tester");
    await page.getByPlaceholder("Email").fill(`r863-highlight-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Highlights 412 Room");
    await sendMessage(page, "HIGHLIGHT 412 TARGET: a very long pinned message so the Highlights panel row has to wrap inside the narrow panel without pushing past the viewport edge");
    const target = page.locator("article[data-message-id]").filter({ hasText: "HIGHLIGHT 412 TARGET" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Pin message" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible();
    await expect(panel.filter({ hasText: "HIGHLIGHT 412 TARGET" }).first()).toBeVisible();
    const box = await panel.boundingBox();
    console.log(`round 863: panel x=${box ? Math.round(box.x) : "?"} right=${box ? Math.round(box.x + box.width) : "?"} w=${box ? Math.round(box.width) : "?"}`);
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(412);
    const close = panel.getByRole("button", { name: "×" });
    const closeBox = await close.boundingBox();
    console.log(`round 863: close x=${closeBox ? Math.round(closeBox.x) : "?"} right=${closeBox ? Math.round(closeBox.x + closeBox.width) : "?"}`);
    expect(closeBox, "panel close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(412);
    await close.click();
    await expect(panel).toHaveCount(0);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 863: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(412);
  } finally {
    await ctx.close();
  }
});

test("the Highlights Saved-by-me section fits at 412px (round 864)", async ({ browser }: { browser: Browser }) => {
  // Round 864: UI-DIRECTION PROBE #86 — Highlights "Saved by me"
  // at 412px (user 2026-11-15: mobile UI first). The 838 flow
  // re-checked at 412px: save a long message from its menu, open
  // Highlights, and check the "Saved by me" section renders the
  // message inside the 412px panel (same min(24rem, 100vw-2rem)
  // geometry — 380px at this width) with the × close button
  // reachable. The saved row is located by its button role (838
  // lesson: a wide article/li/div filter selector never resolves
  // under strict mode).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Saved 412 Tester");
    await page.getByPlaceholder("Email").fill(`r864-saved-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Saved 412 Room");
    await sendMessage(page, "SAVED 412 TARGET: a very long message to save so the Saved-by-me row has to wrap inside the narrower panel without pushing past the viewport edge");
    const target = page.locator("article[data-message-id]").filter({ hasText: "SAVED 412 TARGET" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Save message" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByText("Saved by me")).toBeVisible();
    await expect(panel.filter({ hasText: "SAVED 412 TARGET" }).first()).toBeVisible();
    const box = await panel.boundingBox();
    console.log(`round 864: panel x=${box ? Math.round(box.x) : "?"} right=${box ? Math.round(box.x + box.width) : "?"} w=${box ? Math.round(box.width) : "?"}`);
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(412);
    const close = panel.getByRole("button", { name: "×" });
    const closeBox = await close.boundingBox();
    console.log(`round 864: close x=${closeBox ? Math.round(closeBox.x) : "?"} right=${closeBox ? Math.round(closeBox.x + closeBox.width) : "?"}`);
    expect(closeBox, "panel close button").toBeTruthy();
    expect(closeBox!.x, "close left").toBeGreaterThanOrEqual(0);
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(412);
    const savedRow = panel.getByRole("button", { name: /SAVED 412 TARGET/ });
    const rowBox = await savedRow.boundingBox();
    console.log(`round 864: saved row x=${rowBox ? Math.round(rowBox.x) : "?"} right=${rowBox ? Math.round(rowBox.x + rowBox.width) : "?"}`);
    expect(rowBox, "saved row box").toBeTruthy();
    expect(rowBox!.x, "saved row left").toBeGreaterThanOrEqual(0);
    expect(rowBox!.x + rowBox!.width, "saved row right edge").toBeLessThanOrEqual(412);
    await close.click();
    await expect(panel).toHaveCount(0);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 864: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(412);
  } finally {
    await ctx.close();
  }
});

test("the full invite-accept-message exchange works end to end at 390px (round 865)", async ({ browser }: { browser: Browser }) => {
  // Round 865: FUNCTIONAL-FLOW PROBE #1 — the core two-user chain at
  // 390px (user 2026-11-15: phone UI first, functional flows after the
  // width sweeps; all widths 320/360/375/390/412 swept by round 864).
  // Owner registers, creates a room, invites a second user by email;
  // the member registers plain (open mode ignores invite_token) then
  // opens the invite link, lands in the room, and the two exchange
  // messages both ways. Each side must see the other's message arrive
  // live, and neither page may overflow 390px.
  test.setTimeout(180_000);
  const memberEmail = `r865-member-${Date.now()}@example.com`;
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const owner = await ownerCtx.newPage();
  const member = await memberCtx.newPage();
  try {
    // Owner: register at 390px (mobile assertion: sidebar New room button,
    // not the desktop hero text).
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Flow 865 Owner");
    await owner.getByPlaceholder("Email").fill(`r865-owner-${Date.now()}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Flow 865 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    console.log(`round 865: invite url captured len=${inviteUrl.length}`);
    // Member: register plain with the invited email, then open the invite link.
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Flow 865 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Flow 865 Room")).toBeVisible({ timeout: 30000 });
    console.log("round 865: member landed in room via invite link");
    // Owner sends; member must see it arrive live.
    await sendMessage(owner, "FLOW 865 OWNER: welcome to the room");
    await expect(member.locator("article[data-message-id]").filter({ hasText: "FLOW 865 OWNER" }).first()).toBeVisible({ timeout: 30000 });
    console.log("round 865: member saw owner message");
    // Member replies; owner must see it arrive live.
    await sendMessage(member, "FLOW 865 MEMBER: thanks, I am in");
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "FLOW 865 MEMBER" }).first()).toBeVisible({ timeout: 30000 });
    console.log("round 865: owner saw member reply");
    // Geometry: neither page overflows 390px.
    for (const [who, pg] of [["owner", owner], ["member", member]] as const) {
      const scrollWidth = await pg.evaluate(() => document.documentElement.scrollWidth);
      console.log(`round 865: ${who} scrollWidth=${scrollWidth}`);
      expect(scrollWidth, `${who} page scrollWidth`).toBeLessThanOrEqual(390);
    }
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("the memory add-search-edit-revoke chain works end to end at 390px (round 866)", async ({ browser }: { browser: Browser }) => {
  // Round 866: FUNCTIONAL-FLOW PROBE #2 — the group-memory CRUD chain
  // at 390px: add two memories, search narrows, clear restores, edit
  // one (v1 -> v2, new text searchable), revoke the other. Each step is
  // covered in isolation elsewhere (memory-search / memory-edit /
  // edge-cases revoke); this probe chains them in one session to catch
  // state leaking between steps.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory Flow 866");
    await page.getByPlaceholder("Email").fill(`r866-memory-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory Flow 866 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(panel.getByPlaceholder("e.g. Mom does not eat spicy food")).toBeVisible({ timeout: 15000 });
    // Same diagnostic poll as memory-search's addMemory: the add has
    // flaked in CI (#290/#293/#294), so the failure must name its cause.
    const addMemory = async (text: string) => {
      const input = panel.getByPlaceholder("e.g. Mom does not eat spicy food");
      await input.fill(text);
      await panel.getByRole("button", { name: "Add memory" }).click();
      await expect.poll(async () => {
        if (await panel.getByText(text).count()) return "visible";
        const alert = page.locator("[role='alert']").first();
        if (await alert.count()) return "error: " + ((await alert.textContent()) ?? "").replace(/×$/, "").trim();
        if ((await input.inputValue()) === "") return "cleared-but-missing";
        return "input-still-filled";
      }, { timeout: 30000 }).toBe("visible");
    };
    // Add A, then edit it while it is the only memory (single Edit button).
    await addMemory("FLOW 866: Aunt May loves gardening");
    await expect(panel.getByText(/v1 ·/)).toBeVisible();
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Memory content")).toHaveValue("FLOW 866: Aunt May loves gardening");
    await panel.getByLabel("Memory content").fill("FLOW 866: Aunt May loves roses");
    await panel.getByRole("button", { name: "Save", exact: true }).click();
    await expect(panel.getByText("FLOW 866: Aunt May loves roses")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("FLOW 866: Aunt May loves gardening", { exact: true })).toHaveCount(0);
    await expect(panel.getByText(/v2 ·/)).toBeVisible();
    console.log("round 866: edit A v1 -> v2");
    // Add B; search narrows to B, then to A by its new text; clearing restores both.
    await addMemory("FLOW 866: Dad is allergic to peanuts");
    const search = panel.getByLabel("Search memories");
    await expect(search).toBeVisible();
    await search.fill("peanuts");
    await expect(panel.getByText("FLOW 866: Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("FLOW 866: Aunt May loves roses")).toHaveCount(0);
    await search.fill("roses");
    await expect(panel.getByText("FLOW 866: Aunt May loves roses")).toBeVisible();
    await expect(panel.getByText("FLOW 866: Dad is allergic to peanuts")).toHaveCount(0);
    await search.fill("");
    await expect(panel.getByText("FLOW 866: Aunt May loves roses")).toBeVisible();
    await expect(panel.getByText("FLOW 866: Dad is allergic to peanuts")).toBeVisible();
    console.log("round 866: search narrows and clearing restores");
    // Revoke B, scoped to B's own card: nearest ancestor div with the
    // Card's rounded-xl class (the filter() scoping hung the probe:
    // the Revoke click never resolved until the 180s test timeout).
    const rowB = panel.getByText("FLOW 866: Dad is allergic to peanuts", { exact: true }).locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    console.log(`round 866: revoke row count=${await rowB.count()} revoke buttons=${await rowB.getByRole("button", { name: "Revoke" }).count()}`);
    await rowB.getByRole("button", { name: "Revoke" }).click({ timeout: 10000 });
    await expect(panel.getByText("FLOW 866: Dad is allergic to peanuts", { exact: true })).toHaveCount(0);
    await expect(panel.getByText("FLOW 866: Aunt May loves roses")).toBeVisible();
    console.log("round 866: revoked B, A survives");
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 866: page scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ctx.close();
  }
});

test("clicking a mention notification jumps to the message at 390px (round 867)", async ({ browser }: { browser: Browser }) => {
  // Round 867: FUNCTIONAL-FLOW PROBE #3 — the @-mention -> notification
  // -> click-to-jump chain at 390px. Owner @-mentions the member, then
  // buries the mention under filler messages so it starts offscreen;
  // the member's bell shows the mention, clicking it must jump the
  // list to the mention (the notifications:547 follow-effect area).
  // Panel geometry was swept at 375/412px (rounds 840/853); this probe
  // chains the whole flow and proves the jump lands.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r867-notif-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Notif Chain 867 Owner", `r867-notif-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif Chain 867 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Notif Chain 867 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Notif Chain 867 Room")).toBeVisible();
    // Owner @-mentions the member (Send button, not Enter: Enter with an
    // open @-picker would select the picker option instead of sending),
    // then buries the mention under filler messages.
    await owner.getByPlaceholder(/Share a thought/).fill("@Notif Chain 867 Member FLOW 867: please read this mention");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "FLOW 867: please read this mention" }).first()).toBeVisible();
    for (let i = 1; i <= 15; i++) await sendMessage(owner, `FLOW 867 filler ${i}`);
    // Wait until the member's list is current before judging position.
    await expect(member.locator("article[data-message-id]").filter({ hasText: "FLOW 867 filler 15" }).first()).toBeVisible({ timeout: 30000 });
    const inView = async (pg: Page, text: string) => pg.evaluate((t) => {
      const article = Array.from(document.querySelectorAll("article[data-message-id]")).find((a) => a.textContent?.includes(t)) as HTMLElement | undefined;
      if (!article) return "missing";
      const container = article.closest(".scroll") as HTMLElement | null;
      if (!container) return "no-container";
      const r = article.getBoundingClientRect();
      const c = container.getBoundingClientRect();
      return r.top >= c.top - 1 && r.bottom <= c.bottom + 1 ? "visible" : "offscreen";
    }, text);
    expect(await inView(member, "FLOW 867: please read this mention"), "mention starts offscreen").toBe("offscreen");
    console.log("round 867: mention starts offscreen for member");
    // Member opens the bell, finds the mention, clicks it.
    const bell = member.getByRole("button", { name: "Notifications" });
    await expect(bell).toBeVisible();
    await bell.click();
    const panel = member.locator(".floating-panel").first();
    await expect(panel).toBeVisible();
    const item = panel.locator("button").filter({ hasText: "mentioned you" }).first();
    await expect(item).toBeVisible({ timeout: 30000 });
    console.log("round 867: mention item arrived in panel");
    await item.click();
    await expect.poll(() => inView(member, "FLOW 867: please read this mention"), { timeout: 15000 }).toBe("visible");
    console.log("round 867: click jumped to the mention");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 867: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("a poll created by the owner collects votes from both members at 390px (round 868)", async ({ browser }: { browser: Browser }) => {
  // Round 868: FUNCTIONAL-FLOW PROBE #4 — the poll chain at 390px:
  // owner creates a vote in the drawer Vote tab, the member sees it
  // arrive via the 2s poll and votes Saturday, the owner votes Sunday,
  // and both counts plus the total-voters badge update on both sides.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r868-poll-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Poll Chain 868 Owner", `r868-poll-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Poll Chain 868 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Poll Chain 868 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Poll Chain 868 Room")).toBeVisible();
    // Owner creates the poll (drawer starts open at desktop width).
    await owner.locator(".context").getByRole("button", { name: "Vote" }).click();
    await owner.getByPlaceholder("What should we choose?").fill("FLOW 868: Saturday or Sunday?");
    await owner.getByPlaceholder(/One option per line/).fill("Saturday\nSunday");
    await owner.getByRole("button", { name: "Start a vote" }).click();
    const ownerQuestion = owner.locator(".context").getByText("FLOW 868: Saturday or Sunday?", { exact: true });
    await expect(ownerQuestion).toBeVisible({ timeout: 30000 });
    console.log("round 868: poll created on owner side");
    // Member opens the drawer, finds the poll, votes Saturday.
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context").getByRole("button", { name: "Vote" }).click();
    const memberQuestion = member.locator(".context").getByText("FLOW 868: Saturday or Sunday?", { exact: true });
    await expect(memberQuestion).toBeVisible({ timeout: 30000 });
    console.log("round 868: poll arrived on member side");
    const memberCard = memberQuestion.locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await memberCard.getByRole("button", { name: /Saturday/ }).click();
    await expect(memberCard.getByRole("button", { name: /Saturday/ })).toContainText("●");
    await memberCard.getByRole("button", { name: "Save my choice" }).click();
    await expect.poll(() => memberCard.getByText("1 voted").count(), { timeout: 15000 }).toBe(1);
    await expect(memberCard.getByRole("button", { name: /Saturday/ })).toContainText("1");
    console.log("round 868: member voted Saturday, badge 1 voted");
    // Owner votes Sunday; both sides must show 2 voted.
    const ownerCard = ownerQuestion.locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await ownerCard.getByRole("button", { name: /Sunday/ }).click();
    await expect(ownerCard.getByRole("button", { name: /Sunday/ })).toContainText("●");
    await ownerCard.getByRole("button", { name: "Save my choice" }).click();
    await expect.poll(() => ownerCard.getByText("2 voted").count(), { timeout: 15000 }).toBe(1);
    await expect(ownerCard.getByRole("button", { name: /Sunday/ })).toContainText("1");
    console.log("round 868: owner voted Sunday, badge 2 voted");
    await expect.poll(() => memberCard.getByText("2 voted").count(), { timeout: 30000 }).toBe(1);
    await expect(memberCard.getByRole("button", { name: /Sunday/ })).toContainText("1");
    await expect(memberCard.getByRole("button", { name: /Saturday/ })).toContainText("1");
    console.log("round 868: member side caught up, Saturday 1 / Sunday 1");
    // Geometry: the poll card fits inside the 390px viewport.
    const cardBox = await memberCard.boundingBox();
    expect(cardBox, "poll card must have a box").not.toBeNull();
    console.log(`round 868: card x=${Math.round(cardBox!.x)} right=${Math.round(cardBox!.x + cardBox!.width)}`);
    expect(cardBox!.x, "poll card must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "poll card must end inside the viewport").toBeLessThanOrEqual(390);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 868: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("a plan created by the owner reaches Everyone agreed after both confirm at 390px (round 869)", async ({ browser }: { browser: Browser }) => {
  // Round 869: FUNCTIONAL-FLOW PROBE #5 — the Plans decision chain at
  // 390px: owner creates a plan in the drawer Plans tab (default
  // all-humans rule), the member sees it arrive via the 2s poll and
  // agrees (1/2 confirmed), the owner agrees, and both sides show
  // 2/2 confirmed + "Everyone agreed".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r869-plan-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Plan Chain 869 Owner", `r869-plan-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Plan Chain 869 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Plan Chain 869 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Plan Chain 869 Room")).toBeVisible();
    // Owner creates the plan (drawer starts open at desktop width).
    await owner.locator(".context").getByRole("button", { name: "Plans" }).click();
    await owner.getByPlaceholder("What are we planning?").fill("FLOW 869: Hike on Saturday");
    await owner.getByPlaceholder("Add details, options, or what still needs deciding").fill("Meet at 9am at the trailhead");
    await owner.getByRole("button", { name: "Create plan" }).click();
    const ownerTitle = owner.locator(".context").getByText("FLOW 869: Hike on Saturday", { exact: true });
    await expect(ownerTitle).toBeVisible({ timeout: 30000 });
    const ownerCard = ownerTitle.locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await expect(ownerCard.getByText("0/2 confirmed")).toBeVisible();
    await expect(ownerCard.getByText("Still discussing")).toBeVisible();
    console.log("round 869: plan created on owner side, 0/2 confirmed");
    // Member opens the drawer, finds the plan, agrees.
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context").getByRole("button", { name: "Plans" }).click();
    const memberTitle = member.locator(".context").getByText("FLOW 869: Hike on Saturday", { exact: true });
    await expect(memberTitle).toBeVisible({ timeout: 30000 });
    console.log("round 869: plan arrived on member side");
    const memberCard = memberTitle.locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await memberCard.getByRole("button", { name: "I agree" }).click();
    await expect.poll(() => memberCard.getByText("1/2 confirmed").count(), { timeout: 15000 }).toBe(1);
    console.log("round 869: member agreed, 1/2 confirmed");
    // Owner agrees; both sides must show 2/2 confirmed + Everyone agreed.
    await ownerCard.getByRole("button", { name: "I agree" }).click();
    await expect.poll(() => ownerCard.getByText("2/2 confirmed").count(), { timeout: 15000 }).toBe(1);
    await expect(ownerCard.getByText("Everyone agreed")).toBeVisible();
    console.log("round 869: owner agreed, 2/2 confirmed, Everyone agreed");
    await expect.poll(() => memberCard.getByText("2/2 confirmed").count(), { timeout: 30000 }).toBe(1);
    await expect(memberCard.getByText("Everyone agreed")).toBeVisible();
    console.log("round 869: member side caught up, 2/2 confirmed, Everyone agreed");
    // Geometry: the plan card fits inside the 390px viewport.
    const cardBox = await memberCard.boundingBox();
    expect(cardBox, "plan card must have a box").not.toBeNull();
    console.log(`round 869: card x=${Math.round(cardBox!.x)} right=${Math.round(cardBox!.x + cardBox!.width)}`);
    expect(cardBox!.x, "plan card must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "plan card must end inside the viewport").toBeLessThanOrEqual(390);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 869: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("an event created by the owner shows up for the member and survives an edit at 390px (round 870)", async ({ browser }: { browser: Browser }) => {
  // Round 870: FUNCTIONAL-FLOW PROBE #6 — the Events chain at 390px:
  // owner creates an event in the drawer Events tab, the member sees
  // it arrive via the 2s poll (title + location + reminder line), the
  // owner edits the title, and the member side shows the new title.
  // The start time is built ~25h ahead at the top of the hour so the
  // minute-precision datetime-local input never straddles a boundary;
  // the exact rendered time string is not asserted (browser TZ).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r870-event-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Event Chain 870 Owner", `r870-event-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Event Chain 870 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Event Chain 870 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Event Chain 870 Room")).toBeVisible();
    // Owner creates the event (drawer starts open at desktop width).
    const start = new Date(Date.now() + 25 * 60 * 60 * 1000);
    start.setSeconds(0, 0);
    start.setMinutes(0);
    const pad = (n: number) => String(n).padStart(2, "0");
    const startStr = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}T${pad(start.getHours())}:${pad(start.getMinutes())}`;
    await owner.locator(".context").getByRole("button", { name: "Events" }).click();
    await owner.getByPlaceholder("Event name").fill("FLOW 870: Hike at Big Basin");
    await owner.locator(".context").locator("input[name=\"starts_at\"]").fill(startStr);
    await owner.getByPlaceholder("Location (optional)").fill("Big Basin");
    await owner.getByRole("button", { name: "Add reminder" }).click();
    const ownerTitle = owner.locator(".context").getByText("FLOW 870: Hike at Big Basin", { exact: true });
    await expect(ownerTitle).toBeVisible({ timeout: 30000 });
    const ownerCard = ownerTitle.locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await expect(ownerCard.getByText(/· Big Basin/)).toBeVisible();
    await expect(ownerCard.getByText("Reminder 1 hour before")).toBeVisible();
    console.log("round 870: event created on owner side");
    // Member opens the drawer, finds the event.
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context").getByRole("button", { name: "Events" }).click();
    const memberTitle = member.locator(".context").getByText("FLOW 870: Hike at Big Basin", { exact: true });
    await expect(memberTitle).toBeVisible({ timeout: 30000 });
    const memberCard = memberTitle.locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await expect(memberCard.getByText(/· Big Basin/)).toBeVisible();
    await expect(memberCard.getByText("Reminder 1 hour before")).toBeVisible();
    console.log("round 870: event arrived on member side");
    // Owner edits the title; the member side must show the new title.
    // (Scope the edit form to the drawer, not to ownerCard: clicking
    // Edit replaces the title the card locator is anchored on, so the
    // anchored locator can no longer resolve after the click.)
    await ownerCard.getByRole("button", { name: "Edit event" }).click();
    await owner.locator(".context").getByLabel("Event name").fill("FLOW 870: Hike at Big Basin (moved)");
    await owner.locator(".context").getByRole("button", { name: "Save" }).click();
    await expect(owner.locator(".context").getByText("FLOW 870: Hike at Big Basin (moved)", { exact: true })).toBeVisible({ timeout: 15000 });
    console.log("round 870: owner edited the title");
    await expect.poll(() => member.locator(".context").getByText("FLOW 870: Hike at Big Basin (moved)", { exact: true }).count(), { timeout: 30000 }).toBe(1);
    await expect(member.locator(".context").getByText(/· Big Basin/)).toBeVisible();
    console.log("round 870: member side caught up with the new title");
    // Geometry: the event card fits inside the 390px viewport.
    // (Re-locate the card from the new title: the edit replaced the old
    // title element the first card locator was anchored on.)
    const memberCardAfter = member.locator(".context").getByText("FLOW 870: Hike at Big Basin (moved)", { exact: true }).locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    const cardBox = await memberCardAfter.boundingBox();
    expect(cardBox, "event card must have a box").not.toBeNull();
    console.log(`round 870: card x=${Math.round(cardBox!.x)} right=${Math.round(cardBox!.x + cardBox!.width)}`);
    expect(cardBox!.x, "event card must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "event card must end inside the viewport").toBeLessThanOrEqual(390);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 870: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("a private message reaches the member and the reply comes back at 390px (round 871)", async ({ browser }: { browser: Browser }) => {
  // Round 871: FUNCTIONAL-FLOW PROBE #7 — the DM chain at 390px:
  // owner opens the DM dialog from the People tab and sends a private
  // message, the member opens the same thread from their side and sees
  // it, replies, and the reply shows up in the owner's still-open
  // dialog. (The "Message" button renders only for other members, so
  // it is unique on each side.)
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r871-dm-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "DM Chain 871 Owner", `r871-dm-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("DM Chain 871 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Chain 871 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Chain 871 Room")).toBeVisible();
    // Owner sends the first private message (drawer starts open at
    // desktop width, People is the default tab).
    const ownerDialog = await openDM(owner);
    await ownerDialog.getByPlaceholder("Write a private message").fill("FLOW 871: hi from the owner, private");
    await ownerDialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(ownerDialog.getByText("FLOW 871: hi from the owner, private")).toHaveCount(1, { timeout: 30000 });
    console.log("round 871: owner sent the private message");
    // Member opens the drawer, the People tab, and the DM thread.
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context").getByRole("button", { name: "People" }).click();
    await member.locator(".context").getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog).toBeVisible();
    await expect(memberDialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    await expect(memberDialog.getByText("FLOW 871: hi from the owner, private")).toHaveCount(1, { timeout: 30000 });
    console.log("round 871: member saw the private message in the thread");
    // Member replies; the owner's still-open dialog must show it.
    await memberDialog.getByPlaceholder("Write a private message").fill("FLOW 871: hi back, also private");
    await memberDialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(memberDialog.getByText("FLOW 871: hi back, also private")).toHaveCount(1, { timeout: 30000 });
    console.log("round 871: member replied");
    await expect(ownerDialog.getByText("FLOW 871: hi back, also private")).toHaveCount(1, { timeout: 30000 });
    console.log("round 871: owner saw the reply in the open dialog");
    // Geometry: the member dialog fits inside the 390px viewport.
    const dialogBox = await memberDialog.boundingBox();
    expect(dialogBox, "DM dialog must have a box").not.toBeNull();
    console.log(`round 871: dialog x=${Math.round(dialogBox!.x)} right=${Math.round(dialogBox!.x + dialogBox!.width)} top=${Math.round(dialogBox!.y)} bottom=${Math.round(dialogBox!.y + dialogBox!.height)}`);
    expect(dialogBox!.x, "DM dialog must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(dialogBox!.x + dialogBox!.width, "DM dialog must end inside the viewport").toBeLessThanOrEqual(390);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 871: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("leaving then deleting a room removes it on both sides at 390px (round 872)", async ({ browser }: { browser: Browser }) => {
  // Round 872: FUNCTIONAL-FLOW PROBE #8 — the leave/delete chain at
  // 390px: member joins, sends a message, leaves via the room menu
  // (native confirm, accepted), lands back on the room list with the
  // room gone from the sidebar; the owner no longer sees the member in
  // People, then deletes the room and lands back on the room list with
  // the room gone. Native dialogs must be accepted before the clicks.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r872-leave-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Leave Chain 872 Owner", `r872-leave-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave Chain 872 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Leave Delete 872 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Leave Delete 872 Room")).toBeVisible();
    await sendMessage(member, "FLOW 872: I am here before leaving");
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "FLOW 872: I am here before leaving" }).first()).toBeVisible({ timeout: 30000 });
    console.log("round 872: member joined and sent a message");
    // Member leaves via the room menu (native confirm).
    member.on("dialog", (d) => d.accept());
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByText("Leave Delete 872 Room")).toHaveCount(0);
    console.log("round 872: member left, room gone from member sidebar");
    // Owner no longer sees the member in People.
    await expect.poll(() => owner.locator(".context").getByText("Leave Chain 872 Member").count(), { timeout: 30000 }).toBe(0);
    console.log("round 872: member gone from owner People list");
    // Owner deletes the room via the room menu (native confirm).
    owner.on("dialog", (d) => d.accept());
    await owner.getByRole("button", { name: "More room actions" }).click();
    await owner.getByRole("button", { name: "Delete room" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(owner.locator("aside").getByText("Leave Delete 872 Room")).toHaveCount(0);
    console.log("round 872: owner deleted the room, gone from owner sidebar");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 872: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("an image uploaded by the owner opens in the lightbox for the member at 390px (round 873)", async ({ browser }: { browser: Browser }) => {
  // Round 873: FUNCTIONAL-FLOW PROBE #9 — the attachment chain at
  // 390px: owner uploads an image with a message, the member sees the
  // message arrive via the 2s poll, previews the inline image, opens
  // the lightbox from it, and closes it from the × button.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r873-attach-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Attach Chain 873 Owner", `r873-attach-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Attach Chain 873 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Attach Chain 873 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Attach Chain 873 Room")).toBeVisible();
    // Owner uploads an image with a message.
    const dataUrl = await owner.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 800; c.height = 600;
      const ctx2 = c.getContext("2d")!;
      ctx2.fillStyle = "#2e7d32"; ctx2.fillRect(0, 0, 800, 600);
      ctx2.fillStyle = "#ffffff"; ctx2.font = "60px sans-serif"; ctx2.fillText("FLOW 873", 260, 310);
      return c.toDataURL("image/png");
    });
    await owner.locator('input[type="file"]').setInputFiles({ name: "flow873.png", buffer: Buffer.from(dataUrl.split(",")[1], "base64"), mimeType: "image/png" });
    await expect(owner.getByText("flow873.png")).toBeVisible();
    await owner.getByPlaceholder(/Share a thought/).fill("FLOW 873: our shared photo");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    const ownerArticle = owner.locator("article[data-message-id]").filter({ hasText: "FLOW 873: our shared photo" }).first();
    await expect(ownerArticle).toBeVisible({ timeout: 30000 });
    console.log("round 873: owner sent the image message");
    // Member sees the message, previews the inline image.
    const memberArticle = member.locator("article[data-message-id]").filter({ hasText: "FLOW 873: our shared photo" }).first();
    await expect(memberArticle).toBeVisible({ timeout: 30000 });
    console.log("round 873: image message arrived on member side");
    const toggle = memberArticle.getByRole("button", { name: /Preview image|Hide image/ });
    await expect(toggle).toBeVisible({ timeout: 15000 });
    if ((await toggle.textContent())?.includes("Preview image")) {
      await toggle.click();
    }
    const inline = memberArticle.locator("img");
    await expect(inline).toBeVisible({ timeout: 15000 });
    console.log("round 873: inline image visible on member side");
    // Member opens the lightbox and closes it.
    await inline.click();
    const dialog = member.getByRole("dialog", { name: "Image preview" });
    await expect(dialog).toBeVisible({ timeout: 15000 });
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox, "lightbox dialog must have a box").not.toBeNull();
    const big = dialog.locator("img");
    const bigBox = await big.boundingBox();
    expect(bigBox, "lightbox image must have a box").not.toBeNull();
    console.log(`round 873: dialog x=${Math.round(dialogBox!.x)} right=${Math.round(dialogBox!.x + dialogBox!.width)} image x=${Math.round(bigBox!.x)} right=${Math.round(bigBox!.x + bigBox!.width)}`);
    expect(dialogBox!.x, "lightbox dialog must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(dialogBox!.x + dialogBox!.width, "lightbox dialog must end inside the viewport").toBeLessThanOrEqual(390);
    expect(bigBox!.x, "lightbox image must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(bigBox!.x + bigBox!.width, "lightbox image must end inside the viewport").toBeLessThanOrEqual(390);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
    console.log("round 873: lightbox opened and closed on member side");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 873: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("an edited message shows (edited) and a deleted message vanishes on both sides at 390px (round 874)", async ({ browser }: { browser: Browser }) => {
  // Round 874: FUNCTIONAL-FLOW PROBE #10 — the edit/delete sync chain
  // at 390px: owner sends a message, edits it via the message menu,
  // and both sides see the new text with an "(edited)" marker; owner
  // sends a second message, deletes it via the menu (native confirm),
  // and it vanishes on both sides.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r874-edit-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Edit Chain 874 Owner", `r874-edit-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Edit Chain 874 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Edit Chain 874 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Edit Chain 874 Room")).toBeVisible();
    // Owner sends the first message; the member sees it.
    await sendMessage(owner, "FLOW 874: original text");
    const memberArticle = member.locator("article[data-message-id]").filter({ hasText: "FLOW 874: original text" }).first();
    await expect(memberArticle).toBeVisible({ timeout: 30000 });
    console.log("round 874: first message arrived on member side");
    // Owner edits it via the message menu.
    const ownerArticle = owner.locator("article[data-message-id]").filter({ hasText: "FLOW 874: original text" }).first();
    await ownerArticle.getByRole("button", { name: "More actions" }).click();
    await owner.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(owner.getByText("Editing message")).toBeVisible({ timeout: 15000 });
    const composer = owner.getByPlaceholder(/Share a thought/);
    await expect(composer).toHaveValue("FLOW 874: original text");
    await composer.fill("FLOW 874: edited text");
    await owner.getByRole("button", { name: "Save" }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "FLOW 874: edited text" }).first()).toBeVisible({ timeout: 30000 });
    await expect(owner.getByText("(edited)").first()).toBeVisible({ timeout: 15000 });
    console.log("round 874: owner edited, new text + (edited) on owner side");
    // Member sees the edited text and the marker.
    await expect(member.locator("article[data-message-id]").filter({ hasText: "FLOW 874: edited text" }).first()).toBeVisible({ timeout: 30000 });
    await expect(member.getByText("(edited)").first()).toBeVisible({ timeout: 15000 });
    await expect(member.locator("article[data-message-id]").filter({ hasText: "FLOW 874: original text" }).first()).toHaveCount(0);
    console.log("round 874: member sees edited text + (edited), original gone");
    // Owner sends a second message, then deletes it (native confirm).
    await sendMessage(owner, "FLOW 874: to be deleted");
    const doomedOwner = owner.locator("article[data-message-id]").filter({ hasText: "FLOW 874: to be deleted" }).first();
    await expect(doomedOwner).toBeVisible({ timeout: 30000 });
    const doomedMember = member.locator("article[data-message-id]").filter({ hasText: "FLOW 874: to be deleted" }).first();
    await expect(doomedMember).toBeVisible({ timeout: 30000 });
    console.log("round 874: second message arrived on both sides");
    owner.on("dialog", (d) => d.accept());
    await doomedOwner.getByRole("button", { name: "More actions" }).click();
    await owner.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "FLOW 874: to be deleted" }).first()).toHaveCount(0, { timeout: 15000 });
    console.log("round 874: owner deleted the second message");
    await expect.poll(() => member.locator("article[data-message-id]").filter({ hasText: "FLOW 874: to be deleted" }).count(), { timeout: 30000 }).toBe(0);
    console.log("round 874: deleted message vanished on member side too");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 874: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("reactions sync across both members and toggle off at 390px (round 875)", async ({ browser }: { browser: Browser }) => {
  // Round 875: FUNCTIONAL-FLOW PROBE #11 — the reaction sync chain at
  // 390px: member sends a message, owner reacts 👍 and both sides see
  // "👍 1", member reacts ❤️ and both sides see "❤️ 1", owner toggles
  // 👍 off and it vanishes on both sides while "❤️ 1" stays.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r875-react-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "React Chain 875 Owner", `r875-react-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("React Chain 875 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "React Chain 875 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("React Chain 875 Room")).toBeVisible();
    // Member sends the message; the owner sees it.
    await sendMessage(member, "FLOW 875: react to this message");
    const ownerArticle = owner.locator("article[data-message-id]").filter({ hasText: "FLOW 875: react to this message" }).first();
    await expect(ownerArticle).toBeVisible({ timeout: 30000 });
    console.log("round 875: member message arrived on owner side");
    // Owner reacts 👍; both sides see "👍 1".
    await ownerArticle.getByRole("button", { name: "React 👍" }).click();
    await expect(ownerArticle.getByText("👍 1")).toBeVisible({ timeout: 15000 });
    const memberArticle = member.locator("article[data-message-id]").filter({ hasText: "FLOW 875: react to this message" }).first();
    await expect(memberArticle.getByText("👍 1")).toBeVisible({ timeout: 30000 });
    console.log("round 875: owner 👍, both sides see 👍 1");
    // Member reacts ❤️; both sides see "❤️ 1" (and "👍 1" stays).
    await memberArticle.getByRole("button", { name: "React ❤️" }).click();
    await expect(memberArticle.getByText("❤️ 1")).toBeVisible({ timeout: 15000 });
    await expect(ownerArticle.getByText("❤️ 1")).toBeVisible({ timeout: 30000 });
    await expect(ownerArticle.getByText("👍 1")).toBeVisible();
    console.log("round 875: member ❤️, both sides see ❤️ 1, 👍 1 stays");
    // Owner toggles 👍 off; it vanishes on both sides, "❤️ 1" stays.
    await ownerArticle.getByRole("button", { name: "React 👍" }).click();
    await expect(ownerArticle.getByText("👍 1")).toHaveCount(0, { timeout: 15000 });
    await expect(ownerArticle.getByText("❤️ 1")).toBeVisible();
    await expect.poll(() => memberArticle.getByText("👍 1").count(), { timeout: 30000 }).toBe(0);
    await expect(memberArticle.getByText("❤️ 1")).toBeVisible();
    console.log("round 875: owner toggled 👍 off, gone on both sides, ❤️ 1 stays");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 875: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("a reply carries its quote to the other side at 390px (round 876)", async ({ browser }: { browser: Browser }) => {
  // Round 876: FUNCTIONAL-FLOW PROBE #12 — the reply-quote sync chain
  // at 390px: owner sends a question, member replies to it via the
  // message Reply button (the "Replying to …" strip appears), and the
  // reply card carries a ↪ quote block with the original text — on the
  // member side and, via the 2s poll, on the owner side too.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r876-reply-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Reply Chain 876 Owner", `r876-reply-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Reply Chain 876 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Reply Chain 876 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Reply Chain 876 Room")).toBeVisible();
    // Owner sends the question; the member sees it.
    await sendMessage(owner, "FLOW 876: the question is, where do we meet?");
    const memberOriginal = member.locator("article[data-message-id]").filter({ hasText: "FLOW 876: the question is, where do we meet?" }).first();
    await expect(memberOriginal).toBeVisible({ timeout: 30000 });
    console.log("round 876: question arrived on member side");
    // Member replies to it via the message Reply button.
    await memberOriginal.hover();
    await memberOriginal.getByRole("button", { name: "Reply" }).click();
    const strip = member.locator("div.rounded-xl", { hasText: "Replying to" });
    await expect(strip).toBeVisible({ timeout: 15000 });
    await sendMessage(member, "FLOW 876: let's meet at the trailhead");
    const memberReply = member.locator("article[data-message-id]").filter({ hasText: "FLOW 876: let's meet at the trailhead" }).first();
    await expect(memberReply).toBeVisible({ timeout: 30000 });
    const memberQuote = memberReply.locator("div.border-l-2");
    await expect(memberQuote).toBeVisible();
    await expect(memberQuote).toContainText("FLOW 876: the question is, where do we meet?");
    console.log("round 876: member reply carries the quote block");
    // Owner sees the reply with the quote block.
    const ownerReply = owner.locator("article[data-message-id]").filter({ hasText: "FLOW 876: let's meet at the trailhead" }).first();
    await expect(ownerReply).toBeVisible({ timeout: 30000 });
    const ownerQuote = ownerReply.locator("div.border-l-2");
    await expect(ownerQuote).toBeVisible({ timeout: 15000 });
    await expect(ownerQuote).toContainText("FLOW 876: the question is, where do we meet?");
    console.log("round 876: owner sees the reply with the quote block");
    // Geometry: the quote block fits inside the 390px viewport.
    const quoteBox = await memberQuote.boundingBox();
    expect(quoteBox, "quote block must have a box").not.toBeNull();
    console.log(`round 876: quote x=${Math.round(quoteBox!.x)} right=${Math.round(quoteBox!.x + quoteBox!.width)}`);
    expect(quoteBox!.x, "quote block must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(quoteBox!.x + quoteBox!.width, "quote block must end inside the viewport").toBeLessThanOrEqual(390);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 876: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("pinning shows the marker on both sides and unpinning clears it at 390px (round 877)", async ({ browser }: { browser: Browser }) => {
  // Round 877: FUNCTIONAL-FLOW PROBE #13 — the pin sync chain at
  // 390px: member sends a message, the owner (only the owner gets the
  // Pin item) pins it via the message menu and the 📌 Pinned marker
  // appears on both sides, then unpins it and the marker clears on
  // both sides.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r877-pin-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Pin Chain 877 Owner", `r877-pin-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Pin Chain 877 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Pin Chain 877 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Pin Chain 877 Room")).toBeVisible();
    // Member sends the message; the owner sees it.
    await sendMessage(member, "FLOW 877: please pin this");
    const ownerArticle = owner.locator("article[data-message-id]").filter({ hasText: "FLOW 877: please pin this" }).first();
    await expect(ownerArticle).toBeVisible({ timeout: 30000 });
    console.log("round 877: member message arrived on owner side");
    // Owner pins it via the message menu.
    await ownerArticle.hover();
    await ownerArticle.getByRole("button", { name: "More actions" }).click();
    await ownerArticle.getByRole("button", { name: "Pin message" }).click();
    await expect(ownerArticle.locator('span[aria-label="Pinned"]')).toBeVisible({ timeout: 15000 });
    console.log("round 877: owner pinned, marker on owner side");
    const memberArticle = member.locator("article[data-message-id]").filter({ hasText: "FLOW 877: please pin this" }).first();
    await expect(memberArticle.locator('span[aria-label="Pinned"]')).toBeVisible({ timeout: 30000 });
    console.log("round 877: marker on member side too");
    // Owner unpins it; the marker clears on both sides.
    await ownerArticle.hover();
    await ownerArticle.getByRole("button", { name: "More actions" }).click();
    await ownerArticle.getByRole("button", { name: "Unpin message" }).click();
    await expect(ownerArticle.locator('span[aria-label="Pinned"]')).toHaveCount(0, { timeout: 15000 });
    console.log("round 877: owner unpinned, marker gone on owner side");
    await expect.poll(() => memberArticle.locator('span[aria-label="Pinned"]').count(), { timeout: 30000 }).toBe(0);
    console.log("round 877: marker gone on member side too");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 877: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("saving a message then jumping to it from Highlights works at 390px (round 878)", async ({ browser }: { browser: Browser }) => {
  // Round 878: FUNCTIONAL-FLOW PROBE #14 — the save-to-Highlights
  // chain at 390px: owner sends a message, buries it under filler so
  // it starts offscreen, member saves it via the message menu, opens
  // the Highlights panel, finds it under "Saved by me", clicks it,
  // and the list jumps back to the message.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r878-save-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Save Chain 878 Owner", `r878-save-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Save Chain 878 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Save Chain 878 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Save Chain 878 Room")).toBeVisible();
    // Owner sends the target message, then buries it under filler.
    await sendMessage(owner, "FLOW 878: save this message");
    for (let i = 1; i <= 12; i++) await sendMessage(owner, `FLOW 878 filler ${i}`);
    const memberTarget = member.locator("article[data-message-id]").filter({ hasText: "FLOW 878: save this message" }).first();
    await expect(member.locator("article[data-message-id]").filter({ hasText: "FLOW 878 filler 12" }).first()).toBeVisible({ timeout: 30000 });
    console.log("round 878: target buried under filler on member side");
    // Member saves it via the message menu.
    await memberTarget.hover();
    await memberTarget.getByRole("button", { name: "More actions" }).click();
    await memberTarget.getByRole("button", { name: "Save message" }).click();
    console.log("round 878: member saved the message");
    // The target must start offscreen before the jump.
    const inView = async (pg: Page, text: string) => pg.evaluate((t) => {
      const article = Array.from(document.querySelectorAll("article[data-message-id]")).find((a) => a.textContent?.includes(t)) as HTMLElement | undefined;
      if (!article) return "missing";
      const container = article.closest(".scroll") as HTMLElement | null;
      if (!container) return "no-container";
      const r = article.getBoundingClientRect();
      const c = container.getBoundingClientRect();
      return r.top >= c.top - 1 && r.bottom <= c.bottom + 1 ? "visible" : "offscreen";
    }, text);
    // The target must start offscreen before the jump. (Clicking the
    // message menu scrolled the target into view, so scroll back to
    // the bottom first.)
    await member.locator(".scroll").first().evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await member.waitForTimeout(500);
    expect(await inView(member, "FLOW 878: save this message"), "saved message starts offscreen").toBe("offscreen");
    console.log("round 878: saved message starts offscreen");
    // Member opens Highlights, finds it under "Saved by me", clicks it.
    await member.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = member.locator(".floating-panel").first();
    await expect(panel).toBeVisible();
    await expect(panel.getByText("Saved by me")).toBeVisible({ timeout: 30000 });
    const savedItem = panel.locator("button").filter({ hasText: "FLOW 878: save this message" }).first();
    await expect(savedItem).toBeVisible({ timeout: 30000 });
    console.log("round 878: saved message listed under Saved by me");
    await savedItem.click();
    await expect.poll(() => inView(member, "FLOW 878: save this message"), { timeout: 15000 }).toBe("visible");
    console.log("round 878: click jumped to the saved message");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 878: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("two messages sent while the server is down are queued and delivered on recovery at 390px (round 879)", async ({ browser }: { browser: Browser }) => {
  // Round 879: FUNCTIONAL-FLOW PROBE #15 — the offline-queue recovery
  // chain at 390px: owner sends one message normally, then the server
  // "goes down" (all /groups/*/messages requests aborted, POSTs and
  // GETs — aborting only the POST lets a poll land within milliseconds
  // of the failed send and clear the banner before the assertion ever
  // sees it, round-576 lesson); owner sends two more messages, which
  // queue in localStorage (queue length 2, "Saved on this device"
  // banner up); on recovery the queue flushes, both messages land,
  // the banner clears, and the member sees both on a 390px viewport.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r879-queue-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Queue Chain 879 Owner", `r879-queue-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Queue Chain 879 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Queue Chain 879 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Queue Chain 879 Room")).toBeVisible();
    // Baseline: one message sent normally, member sees it.
    await sendMessage(owner, "FLOW 879: baseline message");
    await expect(member.locator("article[data-message-id]").filter({ hasText: "FLOW 879: baseline message" }).first()).toBeVisible({ timeout: 30000 });
    console.log("round 879: baseline message visible on member side");
    // Server "goes down": abort every request to the messages endpoint.
    await owner.route("**/groups/*/messages", async (route) => {
      await route.abort();
    });
    const composer = owner.getByPlaceholder(/Share a thought/);
    await composer.fill("FLOW 879: queued one");
    await composer.press("Enter");
    await composer.fill("FLOW 879: queued two");
    await composer.press("Enter");
    // The queue writes land asynchronously (each POST must reject first),
    // so poll for the count instead of reading once right after Enter — a
    // plain read can win the race and see 0 (CI #286, round5:1349).
    await expect.poll(() => owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length), { timeout: 10000 }).toBe(2);
    await expect(owner.getByText("Saved on this device")).toBeVisible();
    console.log("round 879: two messages queued, banner up");
    // Recovery: unroute, the next successful refresh flushes the queue.
    await owner.unroute("**/groups/*/messages");
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "FLOW 879: queued one" }).first()).toBeVisible({ timeout: 30000 });
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "FLOW 879: queued two" }).first()).toBeVisible({ timeout: 30000 });
    await expect(owner.getByText("Saved on this device")).toHaveCount(0);
    const remaining = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length);
    expect(remaining).toBe(0);
    console.log("round 879: queue flushed on owner side, banner cleared");
    // Member receives both via the 2s poll.
    await expect(member.locator("article[data-message-id]").filter({ hasText: "FLOW 879: queued one" }).first()).toBeVisible({ timeout: 30000 });
    await expect(member.locator("article[data-message-id]").filter({ hasText: "FLOW 879: queued two" }).first()).toBeVisible({ timeout: 30000 });
    console.log("round 879: both queued messages visible on member side");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 879: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("the full room lifecycle works at 390px: create, invite, message, leave, delete (round 880)", async ({ browser }: { browser: Browser }) => {
  // Round 880: FUNCTIONAL-FLOW PROBE #16 — the room lifecycle chain
  // at 390px: owner creates a room, invites the member, both exchange
  // messages; the member leaves via the ••• menu (native confirm) and
  // the room vanishes from their sidebar; the owner then deletes the
  // room via the ••• menu (native confirm) and it vanishes from the
  // owner's sidebar and header too. Leave/delete button names are
  // scoped to the open .room-more-menu ("Leave room" also substrings
  // the sidebar room button).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r880-life-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Lifecycle 880 Owner", `r880-life-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Lifecycle 880 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Lifecycle 880 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Lifecycle 880 Room")).toBeVisible();
    console.log("round 880: member joined the room");
    // Both directions exchange a message.
    await sendMessage(owner, "FLOW 880: hello from owner");
    await expect(member.locator("article[data-message-id]").filter({ hasText: "FLOW 880: hello from owner" }).first()).toBeVisible({ timeout: 30000 });
    await sendMessage(member, "FLOW 880: hello from member");
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "FLOW 880: hello from member" }).first()).toBeVisible({ timeout: 30000 });
    console.log("round 880: two-way messages delivered");
    // Member leaves: native confirm accepted, room gone from sidebar.
    member.on("dialog", (dialog) => dialog.accept());
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: "Lifecycle 880 Room" })).toHaveCount(0, { timeout: 30000 });
    await expect(member.locator("header").getByText("Lifecycle 880 Room")).toHaveCount(0);
    console.log("round 880: member left, room gone from member sidebar");
    // Owner still has the room; then deletes it the same way.
    await expect(owner.locator("header").getByText("Lifecycle 880 Room")).toBeVisible();
    owner.on("dialog", (dialog) => dialog.accept());
    await owner.getByRole("button", { name: "More room actions" }).click();
    await owner.locator(".room-more-menu").getByRole("button", { name: "Delete room" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(owner.locator("aside").getByRole("button", { name: "Lifecycle 880 Room" })).toHaveCount(0);
    await expect(owner.locator("header").getByText("Lifecycle 880 Room")).toHaveCount(0);
    console.log("round 880: owner deleted the room");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 880: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("an event created by the owner shows with its reminder in the member's Events panel at 390px (round 881)", async ({ browser }: { browser: Browser }) => {
  // Round 881: FUNCTIONAL-FLOW PROBE #17 — the event/reminder chain
  // at 390px: owner creates an event (name + start + location +
  // 15-min reminder) in the Events panel; the card shows the reminder
  // lead time; the member opens the drawer (closed below 1208px) via
  // "Room info", switches to the Events tab, and sees the same event
  // with the same reminder text.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r881-event-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const localInputValue = (minutesFromNow: number) => {
    const d = new Date(Date.now() + minutesFromNow * 60_000);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  try {
    await register(owner, "Event Chain 881 Owner", `r881-event-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Event Chain 881 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Event Chain 881 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Event Chain 881 Room")).toBeVisible();
    // Owner creates the event with a 15-min reminder.
    await owner.locator(".context nav").getByRole("button", { name: "Events" }).click();
    await expect(owner.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Event name").fill("FLOW 881: team sync");
    await owner.getByPlaceholder("Location (optional)").fill("Room 881");
    await owner.locator('input[name="starts_at"]').fill(localInputValue(120));
    await owner.locator('select[name="reminder_minutes"]').selectOption({ label: "Reminder 15 min before" });
    await owner.getByRole("button", { name: "Add reminder" }).click();
    await expect(owner.getByText("FLOW 881: team sync")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText(/🔔 Reminder 15 min before/)).toBeVisible({ timeout: 15000 });
    console.log("round 881: owner created the event, card shows the reminder");
    // Member opens the drawer, switches to Events, sees the same event.
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context nav").getByRole("button", { name: "Events" }).click();
    await expect(member.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await expect(member.getByText("FLOW 881: team sync")).toBeVisible({ timeout: 30000 });
    await expect(member.getByText(/🔔 Reminder 15 min before/)).toBeVisible({ timeout: 30000 });
    console.log("round 881: member sees the event and reminder in the Events panel");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 881: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("searching a keyword then clicking the result jumps to the owner's message at 390px (round 882)", async ({ browser }: { browser: Browser }) => {
  // Round 882: FUNCTIONAL-FLOW PROBE #18 — the search jump chain at
  // 390px: owner sends a target message, buries it under filler so it
  // starts offscreen; the member opens the mobile search row (the
  // desktop input is hidden at this width), searches the keyword, the
  // list narrows to the one match, clicks the result, and the list
  // jumps back to the message with the search cleared and the row
  // closed. Single-user coverage of the row exists (rounds 56/121/
  // 387-391); this is the cross-user chain version.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r882-search-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Search Chain 882 Owner", `r882-search-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Search Chain 882 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Search Chain 882 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Search Chain 882 Room")).toBeVisible();
    // Owner sends the target message, then buries it under filler.
    await sendMessage(owner, "FLOW 882: search me alpha meeting notes");
    for (let i = 1; i <= 12; i++) await sendMessage(owner, `FLOW 882 filler ${i}`);
    await expect(member.locator("article[data-message-id]").filter({ hasText: "FLOW 882 filler 12" }).first()).toBeVisible({ timeout: 30000 });
    console.log("round 882: target buried under filler on member side");
    // The target must start offscreen before the jump.
    const inView = async (pg: Page, text: string) => pg.evaluate((t) => {
      const article = Array.from(document.querySelectorAll("article[data-message-id]")).find((a) => a.textContent?.includes(t)) as HTMLElement | undefined;
      if (!article) return "missing";
      const container = article.closest(".scroll") as HTMLElement | null;
      if (!container) return "no-container";
      const r = article.getBoundingClientRect();
      const c = container.getBoundingClientRect();
      return r.top >= c.top - 1 && r.bottom <= c.bottom + 1 ? "visible" : "offscreen";
    }, text);
    await member.locator(".scroll").first().evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await member.waitForTimeout(500);
    expect(await inView(member, "FLOW 882: search me alpha meeting notes"), "target starts offscreen").toBe("offscreen");
    console.log("round 882: target starts offscreen");
    // Member opens the mobile search row and searches the keyword.
    await expect(member.locator(".mobile-search-row")).toHaveCount(0);
    await member.getByRole("button", { name: "Search messages" }).click();
    const row = member.locator(".mobile-search-row");
    await expect(row).toBeVisible();
    const searchBox = row.locator("input");
    await searchBox.fill("search me");
    const result = member.locator("article[data-message-id]").filter({ hasText: "FLOW 882: search me alpha" });
    await expect(result).toBeVisible({ timeout: 15000 });
    await expect(member.locator("article[data-message-id]")).toHaveCount(1);
    console.log("round 882: search narrowed to the one match");
    // Click the result: the jump clears the search, closes the row,
    // and scrolls the target into view in the full list.
    await result.getByText("FLOW 882: search me alpha meeting notes").click();
    await expect(row).toHaveCount(0);
    await expect(member.locator("article[data-message-id]")).toHaveCount(13, { timeout: 15000 });
    await expect.poll(() => inView(member, "FLOW 882: search me alpha meeting notes"), { timeout: 15000 }).toBe("visible");
    console.log("round 882: click jumped to the searched message");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 882: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("forwarding a message shows the forwarded copy with its marker on both sides at 390px (round 883)", async ({ browser }: { browser: Browser }) => {
  // Round 883: FUNCTIONAL-FLOW PROBE #19 — the forward chain at
  // 390px: owner sends a message; the member forwards it (same-room
  // forward via the native prompt, PR #16 scope choice — empty
  // prompt answer keeps it in this room); the forwarded copy with
  // its "Forwarded from" marker appears on the member side and
  // syncs to the owner side. Single-user coverage of the forward
  // result exists (rounds 807/820); this is the cross-user chain
  // version.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r883-forward-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Forward Chain 883 Owner", `r883-forward-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Forward Chain 883 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Forward Chain 883 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Forward Chain 883 Room")).toBeVisible();
    await sendMessage(owner, "FLOW 883: please forward this note");
    const memberOriginal = member.locator("article[data-message-id]").filter({ hasText: "FLOW 883: please forward this note" }).first();
    await expect(memberOriginal).toBeVisible({ timeout: 30000 });
    console.log("round 883: member received the original message");
    // Member forwards it; the native prompt is armed before the click.
    member.on("dialog", (dialog) => dialog.accept(""));
    await memberOriginal.hover();
    await memberOriginal.getByRole("button", { name: "More actions" }).click();
    await member.getByRole("button", { name: "Forward message" }).click();
    const memberCopy = member.locator("article[data-message-id]").filter({ hasText: "FLOW 883: please forward this note" }).nth(1);
    await expect(memberCopy).toBeVisible({ timeout: 15000 });
    await expect(memberCopy.getByText(/Forwarded from/)).toBeVisible();
    console.log("round 883: forwarded copy with marker on member side");
    // The copy syncs to the owner side with the same marker.
    const ownerCopy = owner.locator("article[data-message-id]").filter({ hasText: "FLOW 883: please forward this note" }).nth(1);
    await expect(ownerCopy).toBeVisible({ timeout: 30000 });
    await expect(ownerCopy.getByText(/Forwarded from/)).toBeVisible();
    console.log("round 883: forwarded copy with marker on owner side");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 883: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("saving then unsaving a message removes it from Saved by me at 390px (round 884)", async ({ browser }: { browser: Browser }) => {
  // Round 884: FUNCTIONAL-FLOW PROBE #20 — the unsave chain at
  // 390px: owner sends a message; the member saves it via the
  // message menu and sees it under "Saved by me" in Highlights;
  // the member then unsaves it from the same menu (the item
  // toggles Save -> Unsave, page.tsx:2560) and reopening
  // Highlights shows the "No saved messages yet" empty state.
  // Round 878 covered save + jump; this is the save -> unsave
  // round trip.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r884-unsave-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Unsave Chain 884 Owner", `r884-unsave-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Unsave Chain 884 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Unsave Chain 884 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Unsave Chain 884 Room")).toBeVisible();
    await sendMessage(owner, "FLOW 884: save then unsave this note");
    const target = member.locator("article[data-message-id]").filter({ hasText: "FLOW 884: save then unsave this note" }).first();
    await expect(target).toBeVisible({ timeout: 30000 });
    // Member saves it via the message menu.
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Save message" }).click();
    console.log("round 884: member saved the message");
    // It shows up under "Saved by me" in Highlights.
    await member.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = member.locator(".floating-panel").first();
    await expect(panel).toBeVisible();
    await expect(panel.getByText("Saved by me")).toBeVisible({ timeout: 30000 });
    await expect(panel.locator("button").filter({ hasText: "FLOW 884: save then unsave this note" }).first()).toBeVisible({ timeout: 30000 });
    console.log("round 884: saved message listed under Saved by me");
    // Close the panel, then unsave from the same message menu.
    await panel.getByRole("button", { name: "×" }).first().click();
    await expect(panel).toHaveCount(0);
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await target.getByRole("button", { name: "Unsave message" }).click();
    console.log("round 884: member unsaved the message");
    // Reopening Highlights shows the empty state, not the message.
    await member.getByRole("button", { name: "Highlights", exact: true }).click();
    await expect(panel).toBeVisible();
    await expect(panel.getByText("No saved messages yet")).toBeVisible({ timeout: 30000 });
    await expect(panel.locator("button").filter({ hasText: "FLOW 884: save then unsave this note" })).toHaveCount(0);
    console.log("round 884: Saved by me is empty after unsave");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 884: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("an edited message is searchable by its new text and not its old text at 390px (round 885)", async ({ browser }: { browser: Browser }) => {
  // Round 885: FUNCTIONAL-FLOW PROBE #21 — the edit -> search chain
  // at 390px: owner sends a message; the member finds it through
  // the mobile search row; the owner edits it; the member sees the
  // new text with the "(edited)" marker, and the search now matches
  // the new wording but no longer the old one. Round 874 covered
  // edit sync; round 882 covered search jump; this is the
  // cross-feature chain between them.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r885-editsearch-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Edit Search 885 Owner", `r885-editsearch-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Edit Search 885 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Edit Search 885 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Edit Search 885 Room")).toBeVisible();
    await sendMessage(owner, "FLOW 885: original wording here");
    const memberArticle = member.locator("article[data-message-id]").filter({ hasText: "FLOW 885: original wording here" }).first();
    await expect(memberArticle).toBeVisible({ timeout: 30000 });
    console.log("round 885: message arrived on member side");
    // Member searches the original wording and finds the one match.
    await member.getByRole("button", { name: "Search messages" }).click();
    const row = member.locator(".mobile-search-row");
    await expect(row).toBeVisible();
    const searchBox = row.locator("input");
    await searchBox.fill("original wording");
    await expect(member.locator("article[data-message-id]")).toHaveCount(1, { timeout: 15000 });
    console.log("round 885: search found the original wording");
    // Owner edits the message.
    const ownerArticle = owner.locator("article[data-message-id]").filter({ hasText: "FLOW 885: original wording here" }).first();
    await ownerArticle.getByRole("button", { name: "More actions" }).click();
    await owner.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(owner.getByText("Editing message")).toBeVisible({ timeout: 15000 });
    const composer = owner.getByPlaceholder(/Share a thought/);
    await expect(composer).toHaveValue("FLOW 885: original wording here");
    await composer.fill("FLOW 885: revised wording here");
    await owner.getByRole("button", { name: "Save" }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "FLOW 885: revised wording here" }).first()).toBeVisible({ timeout: 30000 });
    console.log("round 885: owner edited the message");
    // Member sees the new text and the marker; the old wording is gone.
    await expect(member.locator("article[data-message-id]").filter({ hasText: "FLOW 885: revised wording here" }).first()).toBeVisible({ timeout: 30000 });
    await expect(member.getByText("(edited)").first()).toBeVisible({ timeout: 15000 });
    console.log("round 885: member sees revised text + (edited)");
    // Search now matches the new wording, not the old one.
    await searchBox.fill("revised wording");
    await expect(member.locator("article[data-message-id]")).toHaveCount(1, { timeout: 15000 });
    console.log("round 885: search found the revised wording");
    await searchBox.fill("original wording");
    await expect(member.locator("article[data-message-id]")).toHaveCount(0, { timeout: 15000 });
    console.log("round 885: search no longer matches the old wording");
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 885: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("a member can change their poll vote and the counts move on both sides at 390px (round 886)", async ({ browser }: { browser: Browser }) => {
  // Round 886: FUNCTIONAL-FLOW PROBE #22 — the vote-change chain at 390px:
  // owner creates a vote, the member votes Saturday (1 voted, Saturday 1),
  // then changes to Sunday and saves again. The counts must move
  // (Saturday 0 / Sunday 1) while the total-voters badge stays at 1 —
  // a change is a move, not a second vote — and the owner side must sync
  // to the same counts via the 2s poll.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r886-vote-change-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  try {
    await register(owner, "Vote Change 886 Owner", `r886-vote-change-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Vote Change 886 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Vote Change 886 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Vote Change 886 Room")).toBeVisible();
    // Owner creates the poll (drawer starts open at desktop width).
    await owner.locator(".context").getByRole("button", { name: "Vote" }).click();
    await owner.getByPlaceholder("What should we choose?").fill("FLOW 886: Saturday or Sunday?");
    await owner.getByPlaceholder(/One option per line/).fill("Saturday\nSunday");
    await owner.getByRole("button", { name: "Start a vote" }).click();
    const ownerQuestion = owner.locator(".context").getByText("FLOW 886: Saturday or Sunday?", { exact: true });
    await expect(ownerQuestion).toBeVisible({ timeout: 30000 });
    console.log("round 886: poll created on owner side");
    // Member opens the drawer, finds the poll, votes Saturday.
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context").getByRole("button", { name: "Vote" }).click();
    const memberQuestion = member.locator(".context").getByText("FLOW 886: Saturday or Sunday?", { exact: true });
    await expect(memberQuestion).toBeVisible({ timeout: 30000 });
    console.log("round 886: poll arrived on member side");
    const memberCard = memberQuestion.locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await memberCard.getByRole("button", { name: /Saturday/ }).click();
    await expect(memberCard.getByRole("button", { name: /Saturday/ })).toContainText("●");
    await memberCard.getByRole("button", { name: "Save my choice" }).click();
    await expect.poll(() => memberCard.getByText("1 voted").count(), { timeout: 15000 }).toBe(1);
    await expect(memberCard.getByRole("button", { name: /Saturday/ })).toContainText("1");
    console.log("round 886: member voted Saturday, badge 1 voted");
    // Member changes to Sunday and saves again: counts move, badge stays 1.
    await memberCard.getByRole("button", { name: /Sunday/ }).click();
    await expect(memberCard.getByRole("button", { name: /Sunday/ })).toContainText("●");
    await memberCard.getByRole("button", { name: "Save my choice" }).click();
    await expect.poll(() => memberCard.getByText("1 voted").count(), { timeout: 15000 }).toBe(1);
    await expect(memberCard.getByRole("button", { name: /Sunday/ })).toContainText("1");
    await expect(memberCard.getByRole("button", { name: /Saturday/ })).toContainText("0");
    console.log("round 886: member changed to Sunday, Saturday 0 / Sunday 1, badge still 1 voted");
    // Owner side must sync to the moved counts via the 2s poll.
    const ownerCard = ownerQuestion.locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await expect.poll(() => ownerCard.getByText("1 voted").count(), { timeout: 30000 }).toBe(1);
    await expect(ownerCard.getByRole("button", { name: /Sunday/ })).toContainText("1");
    await expect(ownerCard.getByRole("button", { name: /Saturday/ })).toContainText("0");
    console.log("round 886: owner side caught up, Saturday 0 / Sunday 1, badge 1 voted");
    // Geometry: the poll card fits inside the 390px viewport.
    const cardBox = await memberCard.boundingBox();
    expect(cardBox, "poll card must have a box").not.toBeNull();
    console.log(`round 886: card x=${Math.round(cardBox!.x)} right=${Math.round(cardBox!.x + cardBox!.width)}`);
    expect(cardBox!.x, "poll card must start inside the viewport").toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width, "poll card must end inside the viewport").toBeLessThanOrEqual(390);
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 886: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("editing then deleting an event syncs to the member's Events panel at 390px (round 887)", async ({ browser }: { browser: Browser }) => {
  // Round 887: FUNCTIONAL-FLOW PROBE #23 — the event edit/delete sync
  // chain at 390px: owner creates an event with a 15-min reminder, the
  // member sees it in the Events panel; the owner renames it via the
  // card's Edit button and saves, the member sees the new title (and
  // not the old one) via the 2s poll; the owner deletes it with the
  // card's × button, and the event disappears on both sides.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r887-event-edit-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const localInputValue = (minutesFromNow: number) => {
    const d = new Date(Date.now() + minutesFromNow * 60_000);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  try {
    await register(owner, "Event Edit 887 Owner", `r887-event-edit-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Event Edit 887 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Event Edit 887 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Event Edit 887 Room")).toBeVisible();
    // Owner creates the event with a 15-min reminder.
    await owner.locator(".context nav").getByRole("button", { name: "Events" }).click();
    await expect(owner.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Event name").fill("FLOW 887: team sync");
    await owner.getByPlaceholder("Location (optional)").fill("Room 887");
    await owner.locator('input[name="starts_at"]').fill(localInputValue(120));
    await owner.locator('select[name="reminder_minutes"]').selectOption({ label: "Reminder 15 min before" });
    await owner.getByRole("button", { name: "Add reminder" }).click();
    await expect(owner.getByText("FLOW 887: team sync")).toBeVisible({ timeout: 15000 });
    console.log("round 887: owner created the event");
    // Member opens the drawer, switches to Events, sees the event.
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context nav").getByRole("button", { name: "Events" }).click();
    await expect(member.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await expect(member.getByText("FLOW 887: team sync")).toBeVisible({ timeout: 30000 });
    console.log("round 887: member sees the event in the Events panel");
    // Owner renames the event via the card's Edit button.
    const ownerTitle = owner.locator(".context").getByText("FLOW 887: team sync", { exact: true });
    const ownerCard = ownerTitle.locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await ownerCard.getByRole("button", { name: "Edit event" }).click();
    // NOTE (test-side): the Edit click swaps the card to the edit form,
    // removing the <b> title from the DOM — so ownerCard, anchored on
    // that title, no longer resolves after the click. Re-locate the
    // edit form via its unique Save button instead.
    const editForm = owner.locator(".context").getByRole("button", { name: "Save", exact: true }).locator("xpath=ancestor::form[1]");
    await editForm.getByRole("textbox", { name: "Event name" }).fill("FLOW 887: team sync REVISED");
    await editForm.getByRole("button", { name: "Save", exact: true }).click();
    await expect(owner.locator(".context").getByText("FLOW 887: team sync REVISED", { exact: true })).toBeVisible({ timeout: 15000 });
    await expect.poll(() => owner.locator(".context").getByText("FLOW 887: team sync", { exact: true }).count(), { timeout: 15000 }).toBe(0);
    console.log("round 887: owner renamed the event, old title gone on owner side");
    // Member side must sync to the new title via the 2s poll.
    await expect.poll(() => member.locator(".context").getByText("FLOW 887: team sync REVISED", { exact: true }).count(), { timeout: 30000 }).toBe(1);
    await expect.poll(() => member.locator(".context").getByText("FLOW 887: team sync", { exact: true }).count(), { timeout: 30000 }).toBe(0);
    console.log("round 887: member sees the revised title, old title gone");
    // Owner deletes the event with the card's × button.
    const revisedTitle = owner.locator(".context").getByText("FLOW 887: team sync REVISED", { exact: true });
    const revisedCard = revisedTitle.locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await revisedCard.getByRole("button", { name: "×", exact: true }).click();
    await expect.poll(() => owner.locator(".context").getByText("FLOW 887: team sync REVISED", { exact: true }).count(), { timeout: 15000 }).toBe(0);
    console.log("round 887: owner deleted the event");
    await expect.poll(() => member.locator(".context").getByText("FLOW 887: team sync REVISED", { exact: true }).count(), { timeout: 30000 }).toBe(0);
    console.log("round 887: event gone on member side too");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 887: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await memberCtx.close();
    await ownerCtx.close();
  }
});

test("renaming a room syncs the new name to the member's header and sidebar at 390px (round 888)", async ({ browser }: { browser: Browser }) => {
  // Round 888: functional-flow probe #24 — room rename sync chain.
  // Owner renames via the ⋯ menu; the member (already inside the room)
  // must see the new name in the header via the 2s poll, and in the
  // sidebar after going back to the room list. Modelled on the
  // room-rename.spec.ts two-user invite flow + the round-158 390px
  // mobile-safe register.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerCtx = await browser.newContext({ ...devices["iPhone 14"] });
  const memberCtx = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerCtx.newPage();
  const member = await memberCtx.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Rename Sync Owner");
    await owner.getByPlaceholder("Email").fill(`r888-rename-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Rename Sync 888 Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Rename Sync 888 Room")).toBeVisible();

    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Rename Sync Member");
    await member.getByPlaceholder("Email").fill(`r888-rename-member-${unique}@example.com`);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });

    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r888-rename-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Rename Sync 888 Room")).toBeVisible({ timeout: 30000 });

    // Owner renames via the ⋯ menu (scrollable header actions row).
    const moreBtn = owner.getByRole("button", { name: "More room actions" });
    await moreBtn.scrollIntoViewIfNeeded();
    await moreBtn.click();
    await owner.getByRole("button", { name: "Rename room" }).click();
    const input = owner.getByPlaceholder("Room name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Rename Sync 888 Room");
    await input.fill("Renamed Sync 888 Room");
    await owner.getByRole("button", { name: "Save", exact: true }).click();
    await expect(owner.locator("header").getByText("Renamed Sync 888 Room")).toBeVisible({ timeout: 15000 });
    await expect(owner.locator("header").getByText("Rename Sync 888 Room")).toHaveCount(0);

    // Member sees the new name in the header via the 2s poll.
    await expect(member.locator("header").getByText("Renamed Sync 888 Room")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("header").getByText("Rename Sync 888 Room")).toHaveCount(0);

    // Member's sidebar entry updates after going back to the room list.
    await member.getByRole("button", { name: "Back to rooms" }).click();
    await expect(member.locator("aside").getByText("Renamed Sync 888 Room")).toBeVisible({ timeout: 15000 });
    await expect(member.locator("aside").getByText("Rename Sync 888 Room")).toHaveCount(0);

    const ownerOverflow = await owner.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(ownerOverflow, "owner horizontal overflow after rename sync").toBeLessThanOrEqual(0);
    const memberOverflow = await member.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(memberOverflow, "member horizontal overflow after rename sync").toBeLessThanOrEqual(0);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("a DM exchange syncs both ways at 390px (round 889)", async ({ browser }: { browser: Browser }) => {
  // Round 889: functional-flow probe #25 — DM two-way chain.
  // Owner opens the DM dialog from the drawer People list, sends a
  // message; the member opens the same thread from their side, sees
  // it, replies; the owner sees the reply in the still-open dialog.
  // Modelled on the dm-voice-speed round-132 390px pattern (setup,
  // then open the drawer via "Room info" — it starts closed at phone
  // widths) + the round-888 mobile-safe register.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r889-dm-member-${unique}@example.com`;
  const ownerCtx = await browser.newContext({ ...devices["iPhone 14"] });
  const memberCtx = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerCtx.newPage();
  const member = await memberCtx.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("DM Chain Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });

    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Chain Owner");
    await owner.getByPlaceholder("Email").fill(`r889-dm-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("DM Chain 889 Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Chain 889 Room")).toBeVisible();

    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Chain 889 Room")).toBeVisible({ timeout: 30000 });

    // Owner opens the DM dialog from the drawer People list.
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByText("Private chat with")).toBeVisible({ timeout: 15000 });
    const ownerInput = ownerDialog.getByPlaceholder("Write a private message");
    await ownerInput.fill("dm hello 889");
    await ownerInput.press("Enter");
    await expect(ownerDialog.getByText("dm hello 889")).toBeVisible({ timeout: 15000 });

    // Member opens the same thread and sees the owner's message.
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toBeVisible({ timeout: 15000 });
    await member.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("Private chat with")).toBeVisible({ timeout: 15000 });
    await expect(memberDialog.getByText("dm hello 889")).toBeVisible({ timeout: 15000 });

    // Member replies; the owner sees it in the still-open dialog.
    const memberInput = memberDialog.getByPlaceholder("Write a private message");
    await memberInput.fill("dm reply 889");
    await memberInput.press("Enter");
    await expect(memberDialog.getByText("dm reply 889")).toBeVisible({ timeout: 15000 });
    await expect(ownerDialog.getByText("dm reply 889")).toBeVisible({ timeout: 30000 });

    const ownerOverflow = await owner.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(ownerOverflow, "owner horizontal overflow with DM dialog open").toBeLessThanOrEqual(0);
    const memberOverflow = await member.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(memberOverflow, "member horizontal overflow with DM dialog open").toBeLessThanOrEqual(0);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("notification preferences gate mention inbox items and persist across reload at 390px (round 890)", async ({ browser }: { browser: Browser }) => {
  // Round 890: FUNCTIONAL-FLOW PROBE #26 — the notification-preference
  // chain at 390px. The Events panel holds per-room notification
  // settings (new-message / mention toggles + quiet hours). The member
  // turns mention notifications off: the setting saves and survives a
  // reload, and an @-mention from the owner then creates NO inbox item.
  // Turning mentions back on restores the item on the next mention.
  // (Server fact: create_message_notifications only inserts a row for
  // mentions/replies, and skips mentions when notify_mentions is off;
  // notify_messages only gates the browser pop-up, never the inbox.)
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r890-notif-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const openEvents = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Events" }).click();
    await expect(pg.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
  };
  try {
    await register(owner, "Notif Prefs 890 Owner", `r890-notif-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif Prefs 890 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Notif Prefs 890 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Notif Prefs 890 Room")).toBeVisible();
    // Member opens Events, turns both toggles off, enables quiet hours.
    await openEvents(member);
    const mentionBox = member.getByLabel("Mention notifications");
    const messageBox = member.getByLabel("New message notifications");
    const quietBox = member.getByLabel("Enable quiet hours");
    await mentionBox.scrollIntoViewIfNeeded();
    await mentionBox.uncheck();
    await expect(mentionBox).not.toBeChecked();
    await expect(member.getByText("Notification settings saved")).toBeVisible({ timeout: 15000 });
    await messageBox.uncheck();
    await expect(messageBox).not.toBeChecked();
    await expect(member.getByText("Notification settings saved")).toBeVisible({ timeout: 15000 });
    await quietBox.check();
    await expect(quietBox).toBeChecked();
    const quietStart = member.getByLabel("Quiet hours start");
    await expect(quietStart).toBeVisible({ timeout: 15000 });
    await expect(quietStart).toHaveValue("22:00");
    await quietStart.fill("23:30");
    await expect(member.getByText("Notification settings saved")).toBeVisible({ timeout: 15000 });
    console.log("round 890: prefs saved (mentions off, messages off, quiet hours 23:30)");
    // Reload: all three prefs must survive.
    await member.reload();
    await expect(member.locator("header").getByText("Notif Prefs 890 Room")).toBeVisible({ timeout: 30000 });
    await openEvents(member);
    await expect(member.getByLabel("Mention notifications")).not.toBeChecked({ timeout: 15000 });
    await expect(member.getByLabel("New message notifications")).not.toBeChecked();
    await expect(member.getByLabel("Enable quiet hours")).toBeChecked();
    await expect(member.getByLabel("Quiet hours start")).toHaveValue("23:30");
    await expect(member.getByLabel("Quiet hours end")).toHaveValue("07:00");
    console.log("round 890: prefs persisted across reload");
    // Owner @-mentions the member while mentions are off: no inbox item.
    await owner.getByPlaceholder(/Share a thought/).fill("@Notif Prefs 890 Member FLOW 890 off: please read this mention");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "FLOW 890 off" }).first()).toBeVisible();
    await member.reload();
    await expect(member.locator("header").getByText("Notif Prefs 890 Room")).toBeVisible({ timeout: 30000 });
    const bell = member.getByRole("button", { name: "Notifications" });
    await expect(bell).toBeVisible();
    await bell.click();
    const panel = member.locator(".floating-panel").first();
    await expect(panel).toBeVisible();
    await expect(panel.getByText("No notifications")).toBeVisible({ timeout: 30000 });
    await expect(panel.locator("button").filter({ hasText: "mentioned you" })).toHaveCount(0);
    console.log("round 890: mention while off left the inbox empty");
    await member.keyboard.press("Escape");
    // Member turns mentions back on; the next mention must arrive.
    await openEvents(member);
    const mentionBox2 = member.getByLabel("Mention notifications");
    await mentionBox2.scrollIntoViewIfNeeded();
    await mentionBox2.check();
    await expect(member.getByText("Notification settings saved")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder(/Share a thought/).fill("@Notif Prefs 890 Member FLOW 890 on: please read this mention");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "FLOW 890 on" }).first()).toBeVisible();
    await member.reload();
    await expect(member.locator("header").getByText("Notif Prefs 890 Room")).toBeVisible({ timeout: 30000 });
    const bell2 = member.getByRole("button", { name: "Notifications" });
    await expect(bell2).toContainText("1", { timeout: 30000 });
    await bell2.click();
    const panel2 = member.locator(".floating-panel").first();
    await expect(panel2).toBeVisible();
    const item = panel2.locator("button").filter({ hasText: "mentioned you" }).first();
    await expect(item).toBeVisible({ timeout: 30000 });
    await expect(item).toContainText("FLOW 890 on");
    console.log("round 890: mention while on arrived in the panel");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 890: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("room member role change and removal sync to the removed member at 390px (round 891)", async ({ browser }: { browser: Browser }) => {
  // Round 891: FUNCTIONAL-FLOW PROBE #27 — the room member-management
  // chain at 390px. The owner opens the Room info drawer → People tab,
  // changes a member's role to Caregiver (the role label updates after
  // the PATCH + refresh), then removes the member with the two-click
  // confirm (Remove → Confirm remove?). The removed member reloads and
  // no longer sees the room at all.
  // (Server facts: PATCH /groups/{gid}/members/{id}/role is owner-only
  // and refuses the owner role; DELETE /groups/{gid}/members/{id} lets
  // the owner remove any non-owner member, never the owner; the removed
  // member is disconnected from the room socket.)
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r891-member-mgmt-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const openPeople = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "People" }).click();
    await expect(pg.locator(".context").getByText("Member Mgmt 891 Member")).toBeVisible({ timeout: 15000 });
  };
  try {
    // Mobile-safe register (889 precedent): the register() helper waits
    // for the "Make plans together" hero, which is hidden at phone
    // widths; wait for the aside "New room" button instead.
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Member Mgmt 891 Owner");
    await owner.getByPlaceholder("Email").fill(`r891-member-mgmt-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Member Mgmt 891 Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Member Mgmt 891 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Member Mgmt 891 Room")).toBeVisible();
    // Owner opens People, sees the member listed as Member.
    await openPeople(owner);
    const memberRow = owner.locator("div.mb-2", { hasText: "Member Mgmt 891 Member" });
    await expect(memberRow.locator("small.ml-2")).toHaveText("Member");
    // Owner promotes the member to Caregiver; the label updates.
    await memberRow.locator("select").selectOption("caregiver");
    await expect(memberRow.locator("small.ml-2")).toHaveText("Caregiver", { timeout: 15000 });
    console.log("round 891: role changed to Caregiver");
    // Owner removes the member: first click arms the confirm.
    await memberRow.getByRole("button", { name: "Remove" }).click();
    await expect(memberRow.getByRole("button", { name: "Confirm remove?" })).toBeVisible();
    await memberRow.getByRole("button", { name: "Confirm remove?" }).click();
    await expect(owner.locator("div.mb-2", { hasText: "Member Mgmt 891 Member" })).toHaveCount(0, { timeout: 15000 });
    console.log("round 891: member removed from the list");
    // Removed member reloads: the room is gone entirely.
    await member.reload();
    await expect(member.getByText("Member Mgmt 891 Room")).toHaveCount(0, { timeout: 30000 });
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 891: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 891: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("room ownership transfer swaps owner controls to the new owner at 390px (round 892)", async ({ browser }: { browser: Browser }) => {
  // Round 892: FUNCTIONAL-FLOW PROBE #28 — the room ownership-transfer
  // chain at 390px. The owner opens the Room info drawer → People tab
  // and transfers ownership to the member with the two-click confirm
  // (Transfer → Confirm transfer?). After the refresh the member's row
  // reads Owner and the old owner's row reads Member; the owner-only
  // controls (role select, Remove, Transfer) disappear from the old
  // owner's view and appear for the new owner, who can now manage the
  // old owner's row. The swap survives a reload.
  // (Server facts: POST /groups/{gid}/transfer is owner-only and moves
  // both tracks — the new owner gets role "owner" + created_by, the old
  // owner drops to "member"; isOwner in the UI is me.id === owner_id.)
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r892-transfer-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const openPeople = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "People" }).click();
    await expect(pg.locator(".context").getByText("Transfer 892 Member")).toBeVisible({ timeout: 15000 });
  };
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Transfer 892 Owner", `r892-transfer-owner-${unique}@example.com`);
    await registerMobile(member, "Transfer 892 Member", memberEmail);
    await createRoom(owner, "Transfer 892 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Transfer 892 Room")).toBeVisible();
    // Owner opens People: member listed as Member, self as Owner.
    await openPeople(owner);
    const memberRow = owner.locator("div.mb-2", { hasText: "Transfer 892 Member" });
    const ownerRow = owner.locator("div.mb-2", { hasText: "Transfer 892 Owner" });
    await expect(memberRow.locator("small.ml-2")).toHaveText("Member");
    await expect(ownerRow.locator("small.ml-2")).toHaveText("Owner");
    // Owner transfers: first click arms the confirm.
    await memberRow.getByRole("button", { name: "Transfer" }).click();
    await expect(memberRow.getByRole("button", { name: "Confirm transfer?" })).toBeVisible();
    await memberRow.getByRole("button", { name: "Confirm transfer?" }).click();
    await expect(memberRow.locator("small.ml-2")).toHaveText("Owner", { timeout: 15000 });
    await expect(ownerRow.locator("small.ml-2")).toHaveText("Member");
    console.log("round 892: ownership transferred, labels swapped");
    // Owner-only controls are gone from the old owner's view.
    await expect(memberRow.locator("select")).toHaveCount(0);
    await expect(memberRow.getByRole("button", { name: "Remove" })).toHaveCount(0);
    await expect(memberRow.getByRole("button", { name: "Transfer" })).toHaveCount(0);
    console.log("round 892: owner controls gone from old owner view");
    // The new owner can now manage the old owner's row.
    await openPeople(member);
    const oldOwnerRow = member.locator("div.mb-2", { hasText: "Transfer 892 Owner" });
    await expect(oldOwnerRow.locator("small.ml-2")).toHaveText("Member");
    await expect(oldOwnerRow.locator("select")).toBeVisible();
    await expect(oldOwnerRow.getByRole("button", { name: "Remove" })).toBeVisible();
    await expect(oldOwnerRow.getByRole("button", { name: "Transfer" })).toBeVisible();
    console.log("round 892: new owner sees manage controls on old owner row");
    // The swap survives a reload on the old owner's side.
    await owner.reload();
    await expect(owner.locator("header").getByText("Transfer 892 Room")).toBeVisible({ timeout: 30000 });
    await openPeople(owner);
    await expect(owner.locator("div.mb-2", { hasText: "Transfer 892 Member" }).locator("small.ml-2")).toHaveText("Owner");
    await expect(owner.locator("div.mb-2", { hasText: "Transfer 892 Owner" }).locator("small.ml-2")).toHaveText("Member");
    console.log("round 892: transfer persisted across reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 892: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 892: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("a message share link opens publicly and stops working after revoke at 390px (round 893)", async ({ browser }: { browser: Browser }) => {
  // Round 893: FUNCTIONAL-FLOW PROBE #29 — the message share-link chain
  // at 390px. The owner sends a message, creates a share link from its
  // ⋯ menu (72h expiry), and a logged-out reader opening the link sees
  // the message on the public shared page. The link then shows up as
  // Active in the room menu → Share links dialog; the owner revokes it
  // there, the dialog flips it to Revoked, and the public page goes to
  // the expired/unavailable state.
  // (Server facts: POST /groups/{gid}/messages/{mid}/share mints a
  // token URL /shared/messages/{token}; GET /shared/messages/{token}
  // is anonymous and 404s once the link is revoked or expired; the
  // dialog lists snippet + expiry + status per link.)
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const anonCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const owner = await ownerCtx.newPage();
  const anon = await anonCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Share Link 893 Owner", `r893-share-owner-${unique}@example.com`);
    await createRoom(owner, "Share Link 893 Room");
    // Owner sends the message to share.
    await owner.getByPlaceholder(/Share a thought/).fill("SHARE 893 hello world");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    const article = owner.locator("article[data-message-id]").filter({ hasText: "SHARE 893 hello world" }).first();
    await expect(article).toBeVisible();
    // Create the share link from the message ⋯ menu.
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: "Share message link" }).click();
    const urlText = await article.locator("p.break-all").textContent({ timeout: 15000 });
    expect(urlText).toBeTruthy();
    expect(urlText).toContain("/shared/messages/");
    const shareUrl = urlText!.trim();
    console.log("round 893: share link created");
    // A logged-out reader opens the link and sees the message.
    await anon.goto(shareUrl);
    await expect(anon.getByText("SHARE 893 hello world")).toBeVisible({ timeout: 30000 });
    await expect(anon.getByText("From a room member")).toBeVisible();
    await expect(anon.getByText(/Link expires/)).toBeVisible();
    console.log("round 893: public page shows the shared message");
    // The link lists as Active in the Share links dialog.
    await owner.getByRole("button", { name: "More room actions" }).click();
    await owner.getByRole("button", { name: "Share links" }).click();
    const dialog = owner.locator("div.fixed.inset-0.z-50").filter({ hasText: "Share links" }).first();
    await expect(dialog).toBeVisible();
    const item = dialog.locator("li", { hasText: "SHARE 893 hello world" });
    await expect(item).toBeVisible({ timeout: 15000 });
    await expect(item).toContainText("Active");
    console.log("round 893: link listed as Active");
    // Revoke it: the dialog flips it to Revoked.
    await item.getByRole("button", { name: "Revoke this link" }).click();
    await expect(item).toContainText("Revoked", { timeout: 15000 });
    await expect(dialog.getByRole("button", { name: "Revoke this link" })).toHaveCount(0);
    console.log("round 893: link revoked in the dialog");
    // The public page now reports the link as expired/unavailable.
    await anon.reload();
    await expect(anon.getByText("This share link has expired or is unavailable.")).toBeVisible({ timeout: 30000 });
    console.log("round 893: public page gone after revoke");
    const scrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 893: owner scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
    const anonScrollWidth = await anon.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 893: anon scrollWidth=${anonScrollWidth}`);
    expect(anonScrollWidth, "anon page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await anonCtx.close();
  }
});

test("room data retention setting persists across reload and stays owner-only at 390px (round 894)", async ({ browser }: { browser: Browser }) => {
  // Round 894: FUNCTIONAL-FLOW PROBE #30 — the data-retention setting
  // chain at 390px. In the Room info drawer → People tab, the owner
  // sees the owner-only "Data retention" section and switches the
  // retention window from Keep forever to 30 days; the choice survives
  // a reload (the context carries retention_days), and switching back
  // to Keep forever also persists. A plain member opening the same
  // People tab never sees the section at all.
  // (Server facts: PATCH /groups/{gid}/retention is owner-only and
  // stores retention_days, null meaning keep forever; the context
  // endpoint returns retention_days, which drives the controlled
  // select after a reload.)
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r894-retention-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const openPeople = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "People" }).click();
    await expect(pg.locator(".context").getByText("Retention 894 Member")).toBeVisible({ timeout: 15000 });
  };
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Retention 894 Owner", `r894-retention-owner-${unique}@example.com`);
    await registerMobile(member, "Retention 894 Member", memberEmail);
    await createRoom(owner, "Retention 894 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Retention 894 Room")).toBeVisible();
    // Owner opens People: retention starts at Keep forever.
    await openPeople(owner);
    const retentionSelect = owner.getByLabel(/Automatically delete messages older than/);
    await expect(retentionSelect).toHaveValue("");
    // Owner switches to 30 days.
    await retentionSelect.selectOption("30");
    await expect(retentionSelect).toHaveValue("30", { timeout: 15000 });
    console.log("round 894: retention set to 30 days");
    // Reload: the choice persists.
    await owner.reload();
    await expect(owner.locator("header").getByText("Retention 894 Room")).toBeVisible({ timeout: 30000 });
    await openPeople(owner);
    await expect(owner.getByLabel(/Automatically delete messages older than/)).toHaveValue("30", { timeout: 15000 });
    console.log("round 894: retention 30 days persisted across reload");
    // A plain member never sees the owner-only section.
    await openPeople(member);
    await expect(member.locator(".context").getByText("Data retention")).toHaveCount(0);
    await expect(member.locator(".context select.field")).toHaveCount(0);
    console.log("round 894: retention section hidden from member");
    // Owner switches back to Keep forever; that persists too.
    await owner.getByLabel(/Automatically delete messages older than/).selectOption("");
    await expect(owner.getByLabel(/Automatically delete messages older than/)).toHaveValue("", { timeout: 15000 });
    await owner.reload();
    await expect(owner.locator("header").getByText("Retention 894 Room")).toBeVisible({ timeout: 30000 });
    await openPeople(owner);
    await expect(owner.getByLabel(/Automatically delete messages older than/)).toHaveValue("", { timeout: 15000 });
    console.log("round 894: retention back to Keep forever, persisted");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 894: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 894: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("letting members add helpers toggles the member Add helper button at 390px (round 895)", async ({ browser }: { browser: Browser }) => {
  // Round 895: FUNCTIONAL-FLOW PROBE #31 — the "let members add their
  // own helpers" permission chain at 390px. The toggle lives in the
  // owner-only "AI helper permissions" section of the Room info drawer
  // → People tab and defaults to off: the member sees no Add helper
  // button. The owner turns it on and the member's Add helper button
  // appears after a reload; the toggle stays on across the owner's own
  // reload. Turning it back off removes the member's button again,
  // and the member never sees the permission section itself.
  // (Server facts: PATCH /groups/{gid}/agent-permissions is
  // owner-only; the context carries members_can_add_agents, default
  // False; the Add helper button renders for members only when the
  // flag is on, and the add-agent endpoint 403s otherwise.)
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r895-helper-perm-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const openPeople = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "People" }).click();
    await expect(pg.locator(".context").getByText("Helper Perm 895 Member")).toBeVisible({ timeout: 15000 });
  };
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Helper Perm 895 Owner", `r895-helper-perm-owner-${unique}@example.com`);
    await registerMobile(member, "Helper Perm 895 Member", memberEmail);
    await createRoom(owner, "Helper Perm 895 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Helper Perm 895 Room")).toBeVisible();
    // Default off: the member has no Add helper button.
    await expect(member.locator("button.agent-add")).toHaveCount(0);
    console.log("round 895: member has no Add helper button by default");
    // Owner turns the permission on.
    await openPeople(owner);
    const permBox = owner.getByLabel("Let members add their own helpers");
    await expect(permBox).not.toBeChecked();
    await permBox.check();
    await expect(permBox).toBeChecked({ timeout: 15000 });
    console.log("round 895: permission turned on");
    // Member reloads: the Add helper button appears.
    await member.reload();
    await expect(member.locator("header").getByText("Helper Perm 895 Room")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("button.agent-add")).toBeVisible({ timeout: 15000 });
    console.log("round 895: member Add helper button appeared");
    // The toggle stays on across the owner's own reload.
    await owner.reload();
    await expect(owner.locator("header").getByText("Helper Perm 895 Room")).toBeVisible({ timeout: 30000 });
    await openPeople(owner);
    await expect(owner.getByLabel("Let members add their own helpers")).toBeChecked({ timeout: 15000 });
    console.log("round 895: permission on persisted across reload");
    // The member never sees the owner-only permission section.
    await openPeople(member);
    await expect(member.locator(".context").getByText("AI helper permissions")).toHaveCount(0);
    console.log("round 895: permission section hidden from member");
    // Owner turns it back off: the member's button goes away again.
    await owner.getByLabel("Let members add their own helpers").uncheck();
    await expect(owner.getByLabel("Let members add their own helpers")).not.toBeChecked({ timeout: 15000 });
    await member.reload();
    await expect(member.locator("header").getByText("Helper Perm 895 Room")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("button.agent-add")).toHaveCount(0, { timeout: 15000 });
    console.log("round 895: member Add helper button gone after turning off");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 895: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 895: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("pending invitations list the invite and clear it once used or revoked at 390px (round 896)", async ({ browser }: { browser: Browser }) => {
  // Round 896: FUNCTIONAL-FLOW PROBE #32 — the pending-invitations
  // chain at 390px. The owner invites a member by email: the dialog
  // shows the invite link box and a "Pending invitations" row with the
  // member's email and expiry. Once the member joins through the link,
  // reopening the dialog shows no pending section at all — the invite
  // was used. A second invite to an address that never joins can be
  // removed with its row's Revoke button, and the row disappears.
  // (Server facts: POST /groups/invites/accept stamps used_at on the
  // invite; GET /groups/{gid}/invites lists all invites and the dialog
  // only shows unused ones; DELETE /groups/{gid}/invites/{id} revokes.)
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r896-pending-member-${unique}@example.com`;
  const member2Email = `r896-pending-revoke-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openInvite = async () => {
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
  };
  const invite = async (email: string) => {
    await owner.getByPlaceholder("Their email").fill(email);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+ \d+:\d+/).first()).toBeVisible();
    return inviteUrl!;
  };
  try {
    await registerMobile(owner, "Pending Invite 896 Owner", `r896-pending-owner-${unique}@example.com`);
    await registerMobile(member, "Pending Invite 896 Member", memberEmail);
    await createRoom(owner, "Pending Invite 896 Room");
    // Owner invites the member: link box + pending row appear.
    await openInvite();
    const inviteUrl = await invite(memberEmail);
    await expect(owner.getByText("Pending invitations")).toBeVisible({ timeout: 15000 });
    const row = owner.locator("div.mt-2", { hasText: memberEmail });
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row).toContainText("Expires");
    console.log("round 896: pending row listed for the invite");
    await owner.getByRole("button", { name: "×" }).click();
    // Member joins through the link.
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Pending Invite 896 Room")).toBeVisible();
    // Reopening the dialog: no pending section — the invite was used.
    await openInvite();
    await expect(owner.getByText("Pending invitations")).toHaveCount(0, { timeout: 15000 });
    console.log("round 896: pending section gone after the member joined");
    // A second invite to an address that never joins can be revoked.
    await invite(member2Email);
    await expect(owner.getByText("Pending invitations")).toBeVisible({ timeout: 15000 });
    const row2 = owner.locator("div.mt-2", { hasText: member2Email });
    await expect(row2).toBeVisible({ timeout: 15000 });
    await row2.getByRole("button", { name: "Revoke" }).click();
    await expect(owner.locator("div.mt-2", { hasText: member2Email })).toHaveCount(0, { timeout: 15000 });
    await expect(owner.getByText("Pending invitations")).toHaveCount(0);
    console.log("round 896: second invite revoked, row gone");
    const scrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 896: owner scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
    const memberScrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 896: member scrollWidth=${memberScrollWidth}`);
    expect(memberScrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("inviting an existing member shows the already-member notice and mints nothing at 390px (round 897)", async ({ browser }: { browser: Browser }) => {
  // Round 897: FUNCTIONAL-FLOW PROBE #33 — the invite-existing-member
  // chain at 390px. The owner invites a member by email and the member
  // joins. Inviting the same address again does not mint a second
  // invite: the dialog shows "{email} is already a member of this
  // room." in red, no invite link box appears, and no "Pending
  // invitations" section appears.
  // (Server facts: the invite endpoint returns already_member and
  // mints nothing when the address belongs to an active member of the
  // room; only then does the dialog show the notice instead of a link.)
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r897-already-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openInvite = async () => {
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
  };
  try {
    await registerMobile(owner, "Already Member 897 Owner", `r897-already-owner-${unique}@example.com`);
    await registerMobile(member, "Already Member 897 Member", memberEmail);
    await createRoom(owner, "Already Member 897 Room");
    // First invite: normal path, member joins.
    await openInvite();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Already Member 897 Room")).toBeVisible();
    // Second invite of the same address: already-member notice.
    await openInvite();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(owner.getByText(`${memberEmail} is already a member of this room.`)).toBeVisible({ timeout: 15000 });
    console.log("round 897: already-member notice shown");
    // Nothing was minted: no link box, no pending section.
    await expect(owner.locator("text=/\\?invite=/")).toHaveCount(0);
    await expect(owner.getByText("Pending invitations")).toHaveCount(0);
    console.log("round 897: no link box and no pending invite minted");
    const scrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 897: owner scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
    const memberScrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 897: member scrollWidth=${memberScrollWidth}`);
    expect(memberScrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("a member who left can be re-invited and rejoins at 390px (round 898)", async ({ browser }: { browser: Browser }) => {
  // Round 898: FUNCTIONAL-FLOW PROBE #34 — the leave → re-invite →
  // rejoin chain at 390px. The member joins, then leaves via the room
  // menu (native confirm): the room vanishes from the member's sidebar
  // and the member vanishes from the owner's People list. The owner
  // re-invites the same address — this time no already-member notice
  // appears, a fresh link box does — and the member rejoins through the
  // new link, back in the People list as Member.
  // (Server facts: accepting an invite re-activates an existing
  // membership row instead of creating a duplicate; only an ACTIVE
  // member triggers the already-member short-circuit.)
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r898-reinvite-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openInvite = async () => {
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
  };
  const openPeopleFor = async (pg: Page, waitName: string) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "People" }).click();
    await expect(pg.locator(".context").getByText(waitName)).toBeVisible({ timeout: 15000 });
  };
  try {
    await registerMobile(owner, "Reinvite 898 Owner", `r898-reinvite-owner-${unique}@example.com`);
    await registerMobile(member, "Reinvite 898 Member", memberEmail);
    await createRoom(owner, "Reinvite 898 Room");
    // First invite + join.
    await openInvite();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Reinvite 898 Room")).toBeVisible();
    console.log("round 898: member joined");
    // Member leaves via the room menu (native confirm, accepted).
    member.on("dialog", (d) => d.accept());
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByText("Reinvite 898 Room")).toHaveCount(0);
    console.log("round 898: member left, room gone from member sidebar");
    // Owner no longer sees the member in People.
    await openPeopleFor(owner, "Reinvite 898 Owner");
    await expect(owner.locator(".context").getByText("Reinvite 898 Member")).toHaveCount(0, { timeout: 30000 });
    console.log("round 898: member gone from owner People list");
    // Owner re-invites the same address: fresh link, no already-member notice.
    await owner.reload();
    await expect(owner.locator("header").getByText("Reinvite 898 Room")).toBeVisible({ timeout: 30000 });
    await openInvite();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl2 = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl2).toBeTruthy();
    expect(inviteUrl2).not.toBe(inviteUrl);
    await expect(owner.getByText(`${memberEmail} is already a member of this room.`)).toHaveCount(0);
    console.log("round 898: re-invite minted a fresh link, no already-member notice");
    await owner.getByRole("button", { name: "×" }).click();
    // Member rejoins through the new link, back as Member.
    await member.goto(inviteUrl2!);
    await expect(member.locator("header").getByText("Reinvite 898 Room")).toBeVisible();
    await openPeopleFor(owner, "Reinvite 898 Member");
    const memberRow = owner.locator("div.mb-2", { hasText: "Reinvite 898 Member" });
    await expect(memberRow.locator("small.ml-2")).toHaveText("Member");
    console.log("round 898: member rejoined, back in People list as Member");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 898: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 898: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("deleting a room removes it from both the owner and the member at 390px (round 899)", async ({ browser }: { browser: Browser }) => {
  // Round 899: FUNCTIONAL-FLOW PROBE #35 — the delete-room sync chain at
  // 390px. The owner creates a room, invites a member, the member joins
  // and sends a message; the owner deletes the room via the header menu
  // ("Delete room", native confirm): the owner returns to the room list
  // and the room is gone from the member's sidebar after reload.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r899-delete-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Delete 899 Owner", `r899-delete-owner-${unique}@example.com`);
    await registerMobile(member, "Delete 899 Member", memberEmail);
    await createRoom(owner, "Delete 899 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Delete 899 Room")).toBeVisible();
    console.log("round 899: member joined");
    await sendMessage(member, "DELETE 899 TARGET: a message in the room that is about to be deleted");
    console.log("round 899: member sent a message");
    // Owner deletes the room (native confirm, accepted).
    owner.on("dialog", (d) => d.accept());
    await owner.getByRole("button", { name: "More room actions" }).click();
    const deleteButton = owner.getByRole("button", { name: /Delete room/ });
    await expect(deleteButton).toBeVisible();
    await deleteButton.click();
    const newRoom = owner.locator("aside").getByRole("button", { name: /New room/ });
    await expect(newRoom).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("Delete 899 Room")).toHaveCount(0);
    console.log("round 899: owner back at room list, room gone");
    // Member reloads: the room is gone from the sidebar too.
    await member.reload();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByText("Delete 899 Room")).toHaveCount(0);
    await expect(member.locator("header").getByText("Delete 899 Room")).toHaveCount(0);
    console.log("round 899: member reloaded, room gone from sidebar");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 899: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 899: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("changing the display name syncs the new name to the member's People panel at 390px (round 900)", async ({ browser }: { browser: Browser }) => {
  // Round 900: FUNCTIONAL-FLOW PROBE #36 — the display-name change sync
  // chain at 390px. The owner creates a room, invites a member, the
  // member joins; the owner changes their display name from the sidebar
  // (at phone widths the sidebar collapses inside a room, so the name
  // button is only reachable from the room list via "Back to rooms",
  // round 86); after re-entering, the member reloads and sees the new
  // name in Room info → People, with the old name gone.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r900-display-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openPeopleFor = async (pg: Page, waitName: string) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "People" }).click();
    await expect(pg.locator(".context").getByText(waitName)).toBeVisible({ timeout: 15000 });
  };
  try {
    await registerMobile(owner, "Display 900 Old", `r900-display-owner-${unique}@example.com`);
    await registerMobile(member, "Display 900 Member", memberEmail);
    await createRoom(owner, "Display 900 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Display 900 Room")).toBeVisible();
    console.log("round 900: member joined");
    // Member sees the old name in People first.
    await openPeopleFor(member, "Display 900 Old");
    console.log("round 900: member sees old name in People");
    // Owner renames from the room list (sidebar is 0x0 inside a room).
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await owner.locator("aside").getByTitle("Click to change your display name").click();
    const input = owner.getByLabel("Display name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Display 900 Old");
    await input.fill("Display 900 New");
    await owner.getByRole("button", { name: "Save", exact: true }).click();
    await expect(owner.getByRole("button", { name: "◎ Display 900 New" })).toBeVisible({ timeout: 15000 });
    console.log("round 900: owner renamed in sidebar");
    // Owner re-enters the room; owner-side People shows the new name.
    await owner.locator("aside").getByText("Display 900 Room").click();
    await expect(owner.locator("header").getByText("Display 900 Room")).toBeVisible({ timeout: 15000 });
    await openPeopleFor(owner, "Display 900 New");
    await expect(owner.locator(".context").getByText("Display 900 Old")).toHaveCount(0);
    console.log("round 900: owner People shows new name");
    // Member reloads: People shows the new name, old name gone.
    await member.reload();
    await expect(member.locator("header").getByText("Display 900 Room")).toBeVisible({ timeout: 30000 });
    await openPeopleFor(member, "Display 900 New");
    await expect(member.locator(".context").getByText("Display 900 Old")).toHaveCount(0);
    console.log("round 900: member People shows new name, old name gone");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 900: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 900: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("replying to a message syncs the quote block to the other side at 390px (round 901)", async ({ browser }: { browser: Browser }) => {
  // Round 901: FUNCTIONAL-FLOW PROBE #37 — the reply-quote sync chain
  // at 390px. The owner sends a message; the member replies to it
  // (hover the card → Reply → "Replying to …" strip → send): the
  // reply card carries a "↪ {original}" quote block (round 859). The
  // owner reloads and sees the same reply card with the same quote
  // block. (Clicking a quote to jump back is a known missing feature —
  // the quote block is a plain div, page.tsx:2596 — and is NOT probed
  // here.)
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r901-reply-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Reply 901 Owner", `r901-reply-owner-${unique}@example.com`);
    await registerMobile(member, "Reply 901 Member", memberEmail);
    await createRoom(owner, "Reply 901 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Reply 901 Room")).toBeVisible();
    console.log("round 901: member joined");
    // Owner sends the message to be quoted.
    await sendMessage(owner, "REPLY 901 TARGET: the original message that will be quoted when the member replies to it");
    console.log("round 901: owner sent target message");
    // Member replies to it.
    await member.reload();
    const original = member.locator("article[data-message-id]").filter({ hasText: "REPLY 901 TARGET" }).first();
    await expect(original).toBeVisible({ timeout: 30000 });
    await original.hover();
    await original.getByRole("button", { name: "Reply" }).click();
    const strip = member.locator("div.rounded-xl", { hasText: "Replying to Reply 901 Owner" });
    await expect(strip).toBeVisible();
    console.log("round 901: reply strip shown on member side");
    await sendMessage(member, "REPLY 901 ANSWER: the member's reply to the quoted message");
    const reply = member.locator("article[data-message-id]").filter({ hasText: "REPLY 901 ANSWER" }).first();
    await expect(reply).toBeVisible({ timeout: 15000 });
    const quote = reply.locator("div.border-l-2");
    await expect(quote).toBeVisible();
    await expect(quote).toContainText("REPLY 901 TARGET");
    console.log("round 901: member reply card carries the quote block");
    // Owner reloads: same reply card with the same quote block.
    await owner.reload();
    await expect(owner.locator("header").getByText("Reply 901 Room")).toBeVisible({ timeout: 30000 });
    const ownerReply = owner.locator("article[data-message-id]").filter({ hasText: "REPLY 901 ANSWER" }).first();
    await expect(ownerReply).toBeVisible({ timeout: 30000 });
    const ownerQuote = ownerReply.locator("div.border-l-2");
    await expect(ownerQuote).toBeVisible();
    await expect(ownerQuote).toContainText("REPLY 901 TARGET");
    console.log("round 901: owner sees the reply card with the quote block");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 901: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 901: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("creating an event syncs it to the member's Events panel at 390px (round 902)", async ({ browser }: { browser: Browser }) => {
  // Round 902: FUNCTIONAL-FLOW PROBE #38 — the event-creation sync
  // chain at 390px. Round 887 covered edit/delete sync; this round
  // covers creation itself: the owner creates an event in the Events
  // panel; the member opens the Events panel (via the Room info drawer
  // on mobile) and sees the new event title + location, and still sees
  // it after a reload.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r902-event-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Event 902 Owner", `r902-event-owner-${unique}@example.com`);
    await registerMobile(member, "Event 902 Member", memberEmail);
    await createRoom(owner, "Event 902 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Event 902 Room")).toBeVisible();
    console.log("round 902: member joined");
    // Owner creates the event (at 390px the context panel lives
    // behind the Room info drawer — open it first).
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toHaveCount(1);
    await owner.locator(".context nav").getByRole("button", { name: "Events" }).click();
    await expect(owner.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Event name").fill("FLOW 902: launch sync");
    await owner.locator('input[name="starts_at"]').fill("2030-01-03T18:00");
    await owner.getByPlaceholder("Location (optional)").fill("Rooftop 902");
    await owner.getByRole("button", { name: "Add reminder" }).click();
    await expect(owner.locator(".context").getByText("FLOW 902: launch sync")).toBeVisible({ timeout: 15000 });
    console.log("round 902: owner created the event");
    // Member opens the Events panel via the Room info drawer.
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context nav").getByRole("button", { name: "Events" }).click();
    await expect(member.locator(".context").getByText("FLOW 902: launch sync")).toBeVisible({ timeout: 30000 });
    await expect(member.locator(".context").getByText("Rooftop 902")).toBeVisible();
    console.log("round 902: member sees the event in the Events panel");
    // Still there after a reload.
    await member.reload();
    await expect(member.locator("header").getByText("Event 902 Room")).toBeVisible({ timeout: 30000 });
    await member.getByRole("button", { name: "Room info" }).click();
    await expect(member.locator(".context")).toHaveCount(1);
    await member.locator(".context nav").getByRole("button", { name: "Events" }).click();
    await expect(member.locator(".context").getByText("FLOW 902: launch sync")).toBeVisible({ timeout: 30000 });
    console.log("round 902: member still sees the event after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 902: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 902: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("deleting a message syncs the removal to the member at 390px (round 903)", async ({ browser }: { browser: Browser }) => {
  // Round 903: FUNCTIONAL-FLOW PROBE #39 — the message-delete sync
  // chain at 390px. Single-side delete is covered (round 95 at 390px,
  // round 27 desktop); this round covers the two-side sync: the owner
  // sends two messages, the member sees both, the owner deletes one
  // (hover → More actions → Delete → native confirm, accept), and
  // after a reload the member no longer sees the deleted message while
  // the other one stays (reload = server truth, not just the live
  // update dropping the row — round 95 lesson).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r903-delete-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Delete 903 Owner", `r903-delete-owner-${unique}@example.com`);
    await registerMobile(member, "Delete 903 Member", memberEmail);
    await createRoom(owner, "Delete 903 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Delete 903 Room")).toBeVisible();
    console.log("round 903: member joined");
    // Owner sends two messages; member sees both.
    await sendMessage(owner, "KEEP 903: this message stays after the other one is deleted");
    await sendMessage(owner, "DELETE 903 TARGET: this message will be deleted by the owner");
    await member.reload();
    await expect(member.locator("header").getByText("Delete 903 Room")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("article[data-message-id]", { hasText: "KEEP 903" })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("article[data-message-id]", { hasText: "DELETE 903 TARGET" })).toBeVisible();
    console.log("round 903: member sees both messages");
    // Owner deletes the target (native confirm, accept).
    owner.once("dialog", async (dialog) => { await dialog.accept(); });
    const target = owner.locator("article[data-message-id]", { hasText: "DELETE 903 TARGET" }).first();
    await target.hover();
    await target.getByRole("button", { name: "More actions" }).click();
    await expect(target.getByRole("menu")).toBeVisible();
    await target.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(owner.locator("article[data-message-id]", { hasText: "DELETE 903 TARGET" })).toHaveCount(0, { timeout: 15000 });
    await expect(owner.locator("article[data-message-id]", { hasText: "KEEP 903" })).toBeVisible();
    console.log("round 903: owner deleted the target message");
    // Member reloads: deleted message gone, kept message stays.
    await member.reload();
    await expect(member.locator("header").getByText("Delete 903 Room")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("article[data-message-id]", { hasText: "DELETE 903 TARGET" })).toHaveCount(0, { timeout: 30000 });
    await expect(member.locator("article[data-message-id]", { hasText: "KEEP 903" })).toBeVisible();
    console.log("round 903: member no longer sees the deleted message after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 903: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 903: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("editing a message syncs the new text to the member at 390px (round 904)", async ({ browser }: { browser: Browser }) => {
  // Round 904: FUNCTIONAL-FLOW PROBE #40 — the message-edit sync
  // chain at 390px. Single-side edit is covered (round 858 at 412px,
  // round 845 desktop); this round covers the two-side sync: the owner
  // sends a message, the member sees it, the owner edits it via
  // More actions → Edit ("Editing message" banner, composer holds the
  // original text, Save), and after a reload the member sees the new
  // text with the "(edited)" marker while the old text is gone.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r904-edit-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Edit 904 Owner", `r904-edit-owner-${unique}@example.com`);
    await registerMobile(member, "Edit 904 Member", memberEmail);
    await createRoom(owner, "Edit 904 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Edit 904 Room")).toBeVisible();
    console.log("round 904: member joined");
    // Owner sends the message; member sees the original.
    await sendMessage(owner, "EDIT 904 ORIGINAL: the text before the owner edits it");
    await member.reload();
    await expect(member.locator("header").getByText("Edit 904 Room")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("article[data-message-id]", { hasText: "EDIT 904 ORIGINAL" })).toBeVisible({ timeout: 30000 });
    console.log("round 904: member sees the original message");
    // Owner edits it.
    const article = owner.locator("article[data-message-id]", { hasText: "EDIT 904 ORIGINAL" }).first();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await owner.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(owner.getByText("Editing message")).toBeVisible({ timeout: 15000 });
    const composer = owner.getByPlaceholder(/Share a thought/);
    await expect(composer).toHaveValue("EDIT 904 ORIGINAL: the text before the owner edits it");
    await composer.fill("EDIT 904 REVISED: the text after the owner edits it");
    await owner.getByRole("button", { name: "Save" }).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "EDIT 904 REVISED" }).first()).toBeVisible({ timeout: 30000 });
    await expect(owner.getByText("(edited)").first()).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("Editing message")).toHaveCount(0);
    console.log("round 904: owner edited the message");
    // Member reloads: new text + "(edited)" marker, old text gone.
    await member.reload();
    await expect(member.locator("header").getByText("Edit 904 Room")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("article[data-message-id]", { hasText: "EDIT 904 REVISED" })).toBeVisible({ timeout: 30000 });
    await expect(member.getByText("(edited)").first()).toBeVisible({ timeout: 15000 });
    await expect(member.locator("article[data-message-id]", { hasText: "EDIT 904 ORIGINAL" })).toHaveCount(0);
    console.log("round 904: member sees the revised message with (edited) after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 904: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 904: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("sending an image message syncs the photo to the member at 390px (round 905)", async ({ browser }: { browser: Browser }) => {
  // Round 905: FUNCTIONAL-FLOW PROBE #41 — the room image-message
  // sync chain at 390px. Single-side image upload and the lightbox
  // are covered (round 9, round 54); this round covers the two-side
  // sync: the owner uploads a PNG in the room with a caption and
  // sends it; after a reload the member sees the captioned message
  // article carrying the image.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r905-image-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Image 905 Owner", `r905-image-owner-${unique}@example.com`);
    await registerMobile(member, "Image 905 Member", memberEmail);
    await createRoom(owner, "Image 905 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Image 905 Room")).toBeVisible();
    console.log("round 905: member joined");
    // Owner uploads the image with a caption and sends it.
    await owner.locator('input[type="file"]').setInputFiles({ name: "room-905.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(owner.getByText("📎 room-905.png", { exact: true })).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder(/Share a thought/).fill("IMG 905: the room photo caption");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    const ownerArticle = owner.locator("article[data-message-id]").filter({ hasText: "IMG 905" }).first();
    await expect(ownerArticle).toBeVisible({ timeout: 30000 });
    // Room images render collapsed behind a "Preview image" toggle;
    // the <img> only appears after expanding it (image-lightbox
    // round 9 helper).
    await ownerArticle.getByRole("button", { name: /Preview image|Hide image/ }).click();
    await expect(ownerArticle.locator("img")).toBeVisible({ timeout: 15000 });
    console.log("round 905: owner sent the image message");
    // Member reloads: same captioned article carrying the image.
    await member.reload();
    await expect(member.locator("header").getByText("Image 905 Room")).toBeVisible({ timeout: 30000 });
    const memberArticle = member.locator("article[data-message-id]").filter({ hasText: "IMG 905" }).first();
    await expect(memberArticle).toBeVisible({ timeout: 30000 });
    await memberArticle.getByRole("button", { name: /Preview image|Hide image/ }).click();
    await expect(memberArticle.locator("img")).toBeVisible({ timeout: 15000 });
    console.log("round 905: member sees the image message after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 905: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 905: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("pinning a message syncs it to the member's Highlights panel at 390px (round 906)", async ({ browser }: { browser: Browser }) => {
  // Round 906: FUNCTIONAL-FLOW PROBE #42 — the pin-to-Highlights sync
  // chain at 390px. Single-side pin + Highlights is covered (round
  // 171 at 390px); this round covers the two-side sync: the owner
  // sends a message and pins it (More actions → Pin message); after a
  // reload the member opens the Highlights panel and sees the pinned
  // message there, while an unpinned message stays out of the panel.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r906-pin-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Pin 906 Owner", `r906-pin-owner-${unique}@example.com`);
    await registerMobile(member, "Pin 906 Member", memberEmail);
    await createRoom(owner, "Pin 906 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Pin 906 Room")).toBeVisible();
    console.log("round 906: member joined");
    // Owner sends two messages and pins only one.
    await sendMessage(owner, "PIN 906 TARGET: the message that will be pinned");
    await sendMessage(owner, "PLAIN 906: the message that stays unpinned");
    const pinnedArticle = owner.locator("article[data-message-id]").filter({ hasText: "PIN 906 TARGET" }).first();
    await pinnedArticle.hover();
    await pinnedArticle.getByRole("button", { name: "More actions" }).click();
    await pinnedArticle.getByRole("button", { name: "Pin message" }).click();
    console.log("round 906: owner pinned the target message");
    // Member reloads and opens Highlights: pinned inside, plain out.
    await member.reload();
    await expect(member.locator("header").getByText("Pin 906 Room")).toBeVisible({ timeout: 30000 });
    await member.getByRole("button", { name: "Highlights", exact: true }).click();
    const highlights = member.locator(".floating-panel");
    await expect(highlights.getByText("PIN 906 TARGET", { exact: false })).toBeVisible({ timeout: 30000 });
    await expect(highlights.getByText("PLAIN 906", { exact: false })).toHaveCount(0);
    console.log("round 906: member sees the pinned message in Highlights, unpinned absent");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 906: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 906: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("recording a room voice note syncs it to the member at 390px (round 907)", async ({ browser }: { browser: Browser }) => {
  // Round 907: FUNCTIONAL-FLOW PROBE #43 — the room voice-note sync
  // chain at 390px. Single-side record/send/playback in a room is
  // covered (round 31 at 1280px, round 154 at 390px); this round
  // covers the two-side sync: the owner records a voice note with the
  // fake mic (composer must be empty — at 390px the mic shares its
  // slot with Send, round 154), stops it, and the sent "🎙️ Voice
  // message" article appears; after a reload the member sees the same
  // voice article with a Play voice note button, and the owner still
  // sees it after reloading too.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r907-voice-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Voice 907 Owner", `r907-voice-owner-${unique}@example.com`);
    await registerMobile(member, "Voice 907 Member", memberEmail);
    await createRoom(owner, "Voice 907 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Voice 907 Room")).toBeVisible();
    console.log("round 907: member joined");
    // Owner records a voice note (composer empty so the mic shows).
    const mic = owner.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible({ timeout: 15000 });
    await mic.click();
    await expect(owner.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect(owner.locator(".recording-active")).toHaveCount(0);
    const ownerVoice = owner.locator("article[data-message-id]", { hasText: "🎙️ Voice message" });
    await expect(ownerVoice).toBeVisible({ timeout: 30000 });
    await expect(ownerVoice.getByRole("button", { name: /Play voice note/ })).toBeVisible();
    console.log("round 907: owner recorded and sent a voice note");
    // Member reloads and sees the same voice article + Play button.
    await member.reload();
    await expect(member.locator("header").getByText("Voice 907 Room")).toBeVisible({ timeout: 30000 });
    const memberVoice = member.locator("article[data-message-id]", { hasText: "🎙️ Voice message" });
    await expect(memberVoice).toBeVisible({ timeout: 30000 });
    await expect(memberVoice.getByRole("button", { name: /Play voice note/ })).toBeVisible();
    console.log("round 907: member sees the voice note with a Play button");
    // Owner reloads: the voice note persists.
    await owner.reload();
    await expect(owner.locator("header").getByText("Voice 907 Room")).toBeVisible({ timeout: 30000 });
    await expect(owner.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 30000 });
    console.log("round 907: owner still sees the voice note after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 907: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 907: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("sending a file attachment syncs it to the member at 390px (round 908)", async ({ browser }: { browser: Browser }) => {
  // Round 908: FUNCTIONAL-FLOW PROBE #44 — the room file-attachment
  // sync chain at 390px. Single-side image upload is covered (round
  // 9, round 54) and the image-message sync is covered (round 905);
  // this round covers the two-side sync for a NON-image attachment:
  // the owner uploads a .txt file in the room with a caption and
  // sends it; after a reload the member sees the captioned message
  // article carrying the "📎 notes-908.txt · 1 KB" download button
  // (page.tsx:2619 renders non-image attachments as a download
  // button; the room composer 📎 button is page.tsx:2118). Upload
  // reuses the round 905 pattern: in-memory buffer + setInputFiles,
  // then wait for the 📎 chip before sending.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r908-file-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "File 908 Owner", `r908-file-owner-${unique}@example.com`);
    await registerMobile(member, "File 908 Member", memberEmail);
    await createRoom(owner, "File 908 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("File 908 Room")).toBeVisible();
    console.log("round 908: member joined");
    // Owner uploads the .txt file with a caption and sends it.
    await owner.locator('input[type="file"]').setInputFiles({ name: "notes-908.txt", buffer: Buffer.from("908 attachment body\n"), mimeType: "text/plain" });
    await expect(owner.getByText("📎 notes-908.txt", { exact: true })).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder(/Share a thought/).fill("FILE 908: the room attachment caption");
    await owner.getByRole("button", { name: "Send", exact: true }).click();
    const ownerArticle = owner.locator("article[data-message-id]").filter({ hasText: "FILE 908" }).first();
    await expect(ownerArticle).toBeVisible({ timeout: 30000 });
    await expect(ownerArticle.getByRole("button", { name: /notes-908\.txt · 1 KB/ })).toBeVisible({ timeout: 15000 });
    console.log("round 908: owner sent the file attachment");
    // Member reloads: same captioned article carrying the download button.
    await member.reload();
    await expect(member.locator("header").getByText("File 908 Room")).toBeVisible({ timeout: 30000 });
    const memberArticle = member.locator("article[data-message-id]").filter({ hasText: "FILE 908" }).first();
    await expect(memberArticle).toBeVisible({ timeout: 30000 });
    await expect(memberArticle.getByRole("button", { name: /notes-908\.txt · 1 KB/ })).toBeVisible({ timeout: 15000 });
    console.log("round 908: member sees the file attachment after reload");
    // Owner reloads: the attachment persists.
    await owner.reload();
    await expect(owner.locator("header").getByText("File 908 Room")).toBeVisible({ timeout: 30000 });
    const ownerArticleAfter = owner.locator("article[data-message-id]").filter({ hasText: "FILE 908" }).first();
    await expect(ownerArticleAfter).toBeVisible({ timeout: 30000 });
    await expect(ownerArticleAfter.getByRole("button", { name: /notes-908\.txt · 1 KB/ })).toBeVisible({ timeout: 15000 });
    console.log("round 908: owner still sees the attachment after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 908: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 908: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("saving messages keeps each side's saves isolated in Highlights at 390px (round 909)", async ({ browser }: { browser: Browser }) => {
  // Round 909: FUNCTIONAL-FLOW PROBE #45 — the save-to-Highlights
  // two-side isolation chain at 390px. Single-side save is covered
  // (round 171 at 390px) and the "Saved by me" panel fit is covered
  // (round 818 at 390px); this round covers the isolation: the owner
  // saves message A and the member saves message B, and after a
  // reload each side's Highlights "Saved by me" section shows only
  // its own save. Save UI is the article menu (More actions -> "Save
  // message", page.tsx:2560); the panel is .floating-panel with the
  // "Saved by me" HighlightList (page.tsx:1886-1889, 2396). The save
  // POST flips m.saved, so reopening the menu and seeing "Unsave
  // message" is the sync point that the save landed before the panel
  // is opened.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r909-save-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const saveArticle = async (pg: Page, marker: string) => {
    const article = pg.locator("article[data-message-id]").filter({ hasText: marker }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: "Save message" }).click();
    // Sync point: the save POST flips m.saved, so the menu now
    // offers "Unsave message" instead.
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: "Unsave message" })).toBeVisible({ timeout: 15000 });
    await pg.keyboard.press("Escape");
  };
  try {
    await registerMobile(owner, "Save 909 Owner", `r909-save-owner-${unique}@example.com`);
    await registerMobile(member, "Save 909 Member", memberEmail);
    await createRoom(owner, "Save 909 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Save 909 Room")).toBeVisible();
    console.log("round 909: member joined");
    // Each side sends one message, then saves its own.
    await sendMessage(owner, "SAVE 909 A: the message the owner saves");
    await sendMessage(member, "SAVE 909 B: the message the member saves");
    await saveArticle(owner, "SAVE 909 A");
    console.log("round 909: owner saved message A");
    await saveArticle(member, "SAVE 909 B");
    console.log("round 909: member saved message B");
    // Owner reloads: "Saved by me" shows A only, never B.
    await owner.reload();
    await expect(owner.locator("header").getByText("Save 909 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Highlights", exact: true }).click();
    const ownerSaved = owner.locator(".floating-panel").locator("section").filter({ hasText: "Saved by me" });
    await expect(ownerSaved.getByText("SAVE 909 A", { exact: false })).toBeVisible({ timeout: 30000 });
    await expect(ownerSaved.getByText("SAVE 909 B", { exact: false })).toHaveCount(0);
    console.log("round 909: owner Highlights shows A only");
    // Member reloads: "Saved by me" shows B only, never A.
    await member.reload();
    await expect(member.locator("header").getByText("Save 909 Room")).toBeVisible({ timeout: 30000 });
    await member.getByRole("button", { name: "Highlights", exact: true }).click();
    const memberSaved = member.locator(".floating-panel").locator("section").filter({ hasText: "Saved by me" });
    await expect(memberSaved.getByText("SAVE 909 B", { exact: false })).toBeVisible({ timeout: 30000 });
    await expect(memberSaved.getByText("SAVE 909 A", { exact: false })).toHaveCount(0);
    console.log("round 909: member Highlights shows B only");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 909: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 909: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("unsaving a message removes it from Highlights and keeps the message at 390px (round 910)", async ({ browser }: { browser: Browser }) => {
  // Round 910: FUNCTIONAL-FLOW PROBE #46 — the unsave sync chain at
  // 390px, the pair to round 909 (save isolation). The owner saves a
  // message, sees it in "Saved by me", then unsaves it; after a
  // reload the section is back to "No saved messages yet" and the
  // message itself is still in the room. Save/unsave UI is the
  // article menu (More actions -> "Save message" / "Unsave message",
  // page.tsx:2560); the menu label flipping is the sync point that
  // the POST landed before the panel is opened.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r910-unsave-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const toggleSave = async (pg: Page, marker: string, from: string, to: string) => {
    const article = pg.locator("article[data-message-id]").filter({ hasText: marker }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: from }).click();
    // Sync point: the POST flips m.saved, so the menu now offers
    // the opposite action.
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: to })).toBeVisible({ timeout: 15000 });
    await pg.keyboard.press("Escape");
  };
  try {
    await registerMobile(owner, "Unsave 910 Owner", `r910-unsave-owner-${unique}@example.com`);
    await registerMobile(member, "Unsave 910 Member", memberEmail);
    await createRoom(owner, "Unsave 910 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Unsave 910 Room")).toBeVisible();
    console.log("round 910: member joined");
    // Owner sends the message and saves it; it shows in "Saved by me".
    await sendMessage(owner, "SAVE 910: the message that gets unsaved");
    await toggleSave(owner, "SAVE 910", "Save message", "Unsave message");
    console.log("round 910: owner saved the message");
    await owner.getByRole("button", { name: "Highlights", exact: true }).click();
    const ownerSaved = owner.locator(".floating-panel").locator("section").filter({ hasText: "Saved by me" });
    await expect(ownerSaved.getByText("SAVE 910", { exact: false })).toBeVisible({ timeout: 30000 });
    await owner.keyboard.press("Escape");
    console.log("round 910: owner sees the saved message in Highlights");
    // Owner unsaves it; after a reload the section is empty again.
    await toggleSave(owner, "SAVE 910", "Unsave message", "Save message");
    console.log("round 910: owner unsaved the message");
    await owner.reload();
    await expect(owner.locator("header").getByText("Unsave 910 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Highlights", exact: true }).click();
    const ownerSavedAfter = owner.locator(".floating-panel").locator("section").filter({ hasText: "Saved by me" });
    await expect(ownerSavedAfter.getByText("SAVE 910", { exact: false })).toHaveCount(0);
    await expect(ownerSavedAfter.getByText("No saved messages yet")).toBeVisible({ timeout: 15000 });
    await owner.keyboard.press("Escape");
    console.log("round 910: owner Highlights is empty after unsave");
    // The message itself is still in the room for both sides.
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "SAVE 910" }).first()).toBeVisible({ timeout: 30000 });
    await member.reload();
    await expect(member.locator("header").getByText("Unsave 910 Room")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("article[data-message-id]").filter({ hasText: "SAVE 910" }).first()).toBeVisible({ timeout: 30000 });
    console.log("round 910: message still in the room for both sides");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 910: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 910: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("pinned and saved messages stay in their own Highlights sections at 390px (round 911)", async ({ browser }: { browser: Browser }) => {
  // Round 911: FUNCTIONAL-FLOW PROBE #47 — the Highlights section
  // isolation chain at 390px, closing the Highlights trilogy (906
  // pin sync, 909 save isolation, 910 unsave). The owner pins
  // message A and saves message B; after a reload the Highlights
  // panel's Pinned section shows A only and its "Saved by me"
  // section shows B only — neither leaks into the other section.
  // Pin/save UI is the article menu (More actions -> "Pin message"
  // / "Save message", page.tsx:2560-2563); the panel is
  // .floating-panel with the Pinned and "Saved by me" HighlightLists
  // (page.tsx:1886-1889, 2396). The menu label flipping ("Pin
  // message" -> "Unpin message", "Save message" -> "Unsave message")
  // is the sync point that each POST landed before the panel opens.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r911-sections-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const menuAction = async (pg: Page, marker: string, from: string, to: string) => {
    const article = pg.locator("article[data-message-id]").filter({ hasText: marker }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: from }).click();
    // Sync point: the POST flips the message state, so the menu now
    // offers the opposite action.
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: to })).toBeVisible({ timeout: 15000 });
    await pg.keyboard.press("Escape");
  };
  try {
    await registerMobile(owner, "Sections 911 Owner", `r911-sections-owner-${unique}@example.com`);
    await registerMobile(member, "Sections 911 Member", memberEmail);
    await createRoom(owner, "Sections 911 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Sections 911 Room")).toBeVisible();
    console.log("round 911: member joined");
    // Owner sends two messages, pins A and saves B.
    await sendMessage(owner, "PIN 911 A: the message that gets pinned");
    await sendMessage(owner, "SAVE 911 B: the message that gets saved");
    await menuAction(owner, "PIN 911 A", "Pin message", "Unpin message");
    console.log("round 911: owner pinned message A");
    await menuAction(owner, "SAVE 911 B", "Save message", "Unsave message");
    console.log("round 911: owner saved message B");
    // Owner reloads: Pinned shows A only, "Saved by me" shows B only.
    await owner.reload();
    await expect(owner.locator("header").getByText("Sections 911 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = owner.locator(".floating-panel");
    const pinned = panel.locator("section").filter({ hasText: "Pinned" });
    const saved = panel.locator("section").filter({ hasText: "Saved by me" });
    await expect(pinned.getByText("PIN 911 A", { exact: false })).toBeVisible({ timeout: 30000 });
    await expect(pinned.getByText("SAVE 911 B", { exact: false })).toHaveCount(0);
    await expect(saved.getByText("SAVE 911 B", { exact: false })).toBeVisible({ timeout: 30000 });
    await expect(saved.getByText("PIN 911 A", { exact: false })).toHaveCount(0);
    console.log("round 911: owner Highlights sections are isolated (Pinned=A, Saved=B)");
    // Member reloads: pins are shared (A in Pinned), saves are not (B absent).
    await member.reload();
    await expect(member.locator("header").getByText("Sections 911 Room")).toBeVisible({ timeout: 30000 });
    await member.getByRole("button", { name: "Highlights", exact: true }).click();
    const memberPanel = member.locator(".floating-panel");
    const memberPinned = memberPanel.locator("section").filter({ hasText: "Pinned" });
    const memberSaved = memberPanel.locator("section").filter({ hasText: "Saved by me" });
    await expect(memberPinned.getByText("PIN 911 A", { exact: false })).toBeVisible({ timeout: 30000 });
    await expect(memberSaved.getByText("SAVE 911 B", { exact: false })).toHaveCount(0);
    await expect(memberSaved.getByText("No saved messages yet")).toBeVisible({ timeout: 15000 });
    console.log("round 911: member sees pinned A, saved B stays owner-only");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 911: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 911: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});
test("message reactions sync across reloads and toggle off at 390px (round 912)", async ({ browser }: { browser: Browser }) => {
  // Round 912: FUNCTIONAL-FLOW PROBE #48 — the emoji-reaction sync
  // chain at 390px. The owner reacts 👍 to a message; after a reload
  // the member sees the same "👍 1" chip on that message. The owner
  // then clicks the same reaction again (toggle off); after a reload
  // the chip is gone on both sides. Reaction UI is the article's
  // inline "React 👍" button (page.tsx:2547, one of
  // reactionOptions ["👍","❤️","😂","🎉","🙏"] at page.tsx:2516);
  // the chip "{emoji} {count}" renders under the message
  // (page.tsx:2622). Backend POST toggles: same emoji twice removes
  // it (services/api/tests/test_api.py:951-957). The chip appearing
  // / disappearing in the owner's article is the sync point that the
  // POST landed before the member reloads.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r912-reaction-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Reaction 912 Owner", `r912-reaction-owner-${unique}@example.com`);
    await registerMobile(member, "Reaction 912 Member", memberEmail);
    await createRoom(owner, "Reaction 912 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Reaction 912 Room")).toBeVisible();
    console.log("round 912: member joined");
    // Owner sends one message and reacts 👍 to it.
    await sendMessage(owner, "REACT 912: the message that gets a thumbs up");
    const ownerArticle = owner.locator("article[data-message-id]").filter({ hasText: "REACT 912" }).first();
    await expect(ownerArticle).toBeVisible({ timeout: 30000 });
    await ownerArticle.getByRole("button", { name: "React 👍" }).click();
    await expect(ownerArticle.getByText("👍 1", { exact: true })).toBeVisible({ timeout: 15000 });
    console.log("round 912: owner reacted 👍, chip shows 👍 1");
    // Member reloads: the same chip is on the same message.
    await member.reload();
    await expect(member.locator("header").getByText("Reaction 912 Room")).toBeVisible({ timeout: 30000 });
    const memberArticle = member.locator("article[data-message-id]").filter({ hasText: "REACT 912" }).first();
    await expect(memberArticle).toBeVisible({ timeout: 30000 });
    await expect(memberArticle.getByText("👍 1", { exact: true })).toBeVisible({ timeout: 30000 });
    console.log("round 912: member sees 👍 1 after reload");
    // Owner toggles the same reaction off; the chip disappears.
    await ownerArticle.getByRole("button", { name: "React 👍" }).click();
    await expect(ownerArticle.getByText("👍 1", { exact: true })).toHaveCount(0, { timeout: 15000 });
    console.log("round 912: owner toggled 👍 off, chip gone");
    // Member reloads: the chip is gone there too.
    await member.reload();
    await expect(member.locator("header").getByText("Reaction 912 Room")).toBeVisible({ timeout: 30000 });
    const memberArticleAfter = member.locator("article[data-message-id]").filter({ hasText: "REACT 912" }).first();
    await expect(memberArticleAfter).toBeVisible({ timeout: 30000 });
    await expect(memberArticleAfter.getByText("👍 1", { exact: true })).toHaveCount(0, { timeout: 30000 });
    console.log("round 912: member sees no chip after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 912: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 912: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("replying to a message shows its quote block on both sides at 390px (round 913)", async ({ browser }: { browser: Browser }) => {
  // Round 913: FUNCTIONAL-FLOW PROBE #49 — the reply-with-quote sync
  // chain at 390px. The owner replies to a message; the reply is
  // stored with reply_to_id and renders a "↪ {original}" quote block
  // above its own text. After a reload the member sees the same
  // quote block on the same reply. Reply UI is the article's inline
  // "Reply" button (page.tsx:2544); clicking it shows a "Replying
  // to {name}" chip in the composer (page.tsx:2002), which is the
  // sync point that reply mode is armed before sending. The quote
  // block renders from m.reply_to (page.tsx:2596); the baked
  // "> Replying to …" prefix is stripped from the displayed body
  // (page.tsx:2491-2499, 2400-2417), so the reply body must show
  // only its own text next to the quote.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r913-reply-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Reply 913 Owner", `r913-reply-owner-${unique}@example.com`);
    await registerMobile(member, "Reply 913 Member", memberEmail);
    await createRoom(owner, "Reply 913 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Reply 913 Room")).toBeVisible();
    console.log("round 913: member joined");
    // Owner sends the original message, then replies to it.
    await sendMessage(owner, "ORIG 913: the message that gets a reply");
    const origArticle = owner.locator("article[data-message-id]").filter({ hasText: "ORIG 913" }).first();
    await expect(origArticle).toBeVisible({ timeout: 30000 });
    await origArticle.getByRole("button", { name: "Reply", exact: true }).click();
    await expect(owner.getByText(/Replying to/)).toBeVisible({ timeout: 15000 });
    console.log("round 913: reply mode armed (Replying to chip shown)");
    await sendMessage(owner, "QUOTED 913: the reply that carries the quote");
    const replyArticle = owner.locator("article[data-message-id]").filter({ hasText: "QUOTED 913" }).first();
    await expect(replyArticle).toBeVisible({ timeout: 30000 });
    await expect(replyArticle.getByText("↪ ORIG 913: the message that gets a reply")).toBeVisible({ timeout: 15000 });
    console.log("round 913: owner reply shows the ↪ quote block");
    // Member reloads: the same reply carries the same quote block.
    await member.reload();
    await expect(member.locator("header").getByText("Reply 913 Room")).toBeVisible({ timeout: 30000 });
    const memberReply = member.locator("article[data-message-id]").filter({ hasText: "QUOTED 913" }).first();
    await expect(memberReply).toBeVisible({ timeout: 30000 });
    await expect(memberReply.getByText("↪ ORIG 913: the message that gets a reply")).toBeVisible({ timeout: 30000 });
    await expect(memberReply.getByText("QUOTED 913: the reply that carries the quote")).toBeVisible({ timeout: 15000 });
    console.log("round 913: member sees the same ↪ quote block after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 913: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 913: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("voting in a poll syncs counts to both sides at 390px (round 914)", async ({ browser }: { browser: Browser }) => {
  // Round 914: FUNCTIONAL-FLOW PROBE #50 — the poll-vote sync chain
  // at 390px. The owner starts a two-option vote in the Vote panel;
  // the member reloads and sees the same poll with "0 voted"; the
  // member picks Saturday and saves the choice; the owner reloads
  // and sees "1 voted" with Saturday at 1 and Sunday still at 0.
  // (The translation chain was checked first and dropped: Translate
  // needs a non-mock helper, which the local test rooms don't have —
  // message-actions-menu.spec.ts already covers that negative case —
  // and a translation is local component state, not synced and not
  // persisted across reloads, so there is no sync chain to probe.)
  // At 390px the panels live behind the Room info drawer — open it
  // first, then the Vote tab in .context nav (round 902 pattern).
  // The option button's last span is its vote count (page.tsx:3419-
  // 3448); the submit button reads "Save my choice".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r914-vote-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openVotePanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    await expect(pg.getByPlaceholder("What should we choose?")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  const optionCount = (panel: Locator, label: string) =>
    panel.getByRole("button", { name: new RegExp(label) }).locator("span").last();
  try {
    await registerMobile(owner, "Vote 914 Owner", `r914-vote-owner-${unique}@example.com`);
    await registerMobile(member, "Vote 914 Member", memberEmail);
    await createRoom(owner, "Vote 914 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Vote 914 Room")).toBeVisible();
    console.log("round 914: member joined");
    // Owner starts a two-option vote.
    const ownerPanel = await openVotePanel(owner);
    await owner.getByPlaceholder("What should we choose?").fill("VOTE 914: weekend plan?");
    await owner.getByPlaceholder(/One option per line/).fill("Saturday 914\nSunday 914");
    await ownerPanel.getByRole("button", { name: "Start a vote" }).click();
    await expect(ownerPanel.getByText("VOTE 914: weekend plan?")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("0 voted")).toBeVisible({ timeout: 15000 });
    console.log("round 914: owner started the vote (0 voted)");
    // Member reloads and sees the same poll with 0 votes.
    await member.reload();
    await expect(member.locator("header").getByText("Vote 914 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel = await openVotePanel(member);
    await expect(memberPanel.getByText("VOTE 914: weekend plan?")).toBeVisible({ timeout: 30000 });
    await expect(memberPanel.getByText("0 voted")).toBeVisible({ timeout: 15000 });
    await expect(optionCount(memberPanel, "Saturday 914")).toHaveText("0");
    await expect(optionCount(memberPanel, "Sunday 914")).toHaveText("0");
    console.log("round 914: member sees the poll with 0 voted after reload");
    // Member picks Saturday and saves the choice.
    await memberPanel.getByRole("button", { name: /Saturday 914/ }).click();
    await memberPanel.getByRole("button", { name: "Save my choice" }).click();
    await expect(memberPanel.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await expect(optionCount(memberPanel, "Saturday 914")).toHaveText("1");
    await expect(optionCount(memberPanel, "Sunday 914")).toHaveText("0");
    console.log("round 914: member voted Saturday (1 voted, Saturday 1, Sunday 0)");
    // Owner reloads and sees the same counts.
    await owner.reload();
    await expect(owner.locator("header").getByText("Vote 914 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanelAfter = await openVotePanel(owner);
    await expect(ownerPanelAfter.getByText("VOTE 914: weekend plan?")).toBeVisible({ timeout: 30000 });
    await expect(ownerPanelAfter.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await expect(optionCount(ownerPanelAfter, "Saturday 914")).toHaveText("1");
    await expect(optionCount(ownerPanelAfter, "Sunday 914")).toHaveText("0");
    console.log("round 914: owner sees 1 voted with Saturday 1 after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 914: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 914: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("private messages sync both ways at 390px (round 915)", async ({ browser }: { browser: Browser }) => {
  // Round 915: FUNCTIONAL-FLOW PROBE #51 — the DM sync chain at
  // 390px. The owner opens a DM with the member from the People
  // panel and sends a text; the member reloads, opens the DM with
  // the owner, and sees it; the member replies; the owner reloads,
  // reopens the DM, and sees both messages. (The room-search chain
  // was checked first and dropped: there is no room-list search —
  // the only search is the message search, already covered at 360px
  // by round 831 and at 390px by round 170.) DM open pattern is
  // round 788's: Room info → .context .tab-strip "People" →
  // "Message" button → dialog card div.fixed.inset-0.z-50 > div;
  // the attach button enabling means the thread is ready.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r915-dm-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openDM = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context .tab-strip").getByRole("button", { name: "People", exact: true }).click();
    await pg.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const card = pg.locator("div.fixed.inset-0.z-50 > div");
    await expect(card).toBeVisible({ timeout: 15000 });
    return card;
  };
  const closeDM = async (card: Locator) => {
    await card.locator("div.mb-3").getByRole("button", { name: "×", exact: true }).click();
    await expect(card).toHaveCount(0);
  };
  try {
    await registerMobile(owner, "DM 915 Owner", `r915-dm-owner-${unique}@example.com`);
    await registerMobile(member, "DM 915 Member", memberEmail);
    await createRoom(owner, "DM 915 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM 915 Room")).toBeVisible();
    console.log("round 915: member joined");
    // Owner opens a DM with the member and sends a text.
    const ownerCard = await openDM(owner);
    await expect(ownerCard.locator("div.mb-3 > b")).toContainText("DM 915 Member");
    await expect(ownerCard.getByRole("button", { name: "Add attachment" })).toBeEnabled({ timeout: 15000 });
    await ownerCard.getByPlaceholder("Write a private message").fill("DM 915: hello from owner");
    await ownerCard.getByRole("button", { name: "Send" }).click();
    await expect(ownerCard.getByText("DM 915: hello from owner")).toBeVisible({ timeout: 15000 });
    console.log("round 915: owner sent the DM");
    await closeDM(ownerCard);
    // Member reloads, opens the DM with the owner, sees the text.
    await member.reload();
    await expect(member.locator("header").getByText("DM 915 Room")).toBeVisible({ timeout: 30000 });
    const memberCard = await openDM(member);
    await expect(memberCard.locator("div.mb-3 > b")).toContainText("DM 915 Owner");
    await expect(memberCard.getByText("DM 915: hello from owner")).toBeVisible({ timeout: 30000 });
    console.log("round 915: member sees the DM after reload");
    // Member replies in the same DM.
    await expect(memberCard.getByRole("button", { name: "Add attachment" })).toBeEnabled({ timeout: 15000 });
    await memberCard.getByPlaceholder("Write a private message").fill("DM 915: hello back from member");
    await memberCard.getByRole("button", { name: "Send" }).click();
    await expect(memberCard.getByText("DM 915: hello back from member")).toBeVisible({ timeout: 15000 });
    console.log("round 915: member replied in the DM");
    await closeDM(memberCard);
    // Owner reloads, reopens the DM, sees both messages.
    await owner.reload();
    await expect(owner.locator("header").getByText("DM 915 Room")).toBeVisible({ timeout: 30000 });
    const ownerCardAfter = await openDM(owner);
    await expect(ownerCardAfter.getByText("DM 915: hello from owner")).toBeVisible({ timeout: 30000 });
    await expect(ownerCardAfter.getByText("DM 915: hello back from member")).toBeVisible({ timeout: 30000 });
    console.log("round 915: owner sees both DM messages after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 915: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 915: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("creating a plan and agreeing syncs counts to both sides at 390px (round 916)", async ({ browser }: { browser: Browser }) => {
  // Round 916: FUNCTIONAL-FLOW PROBE #52 — the plan/decision sync
  // chain at 390px. The owner creates a plan in the Plans panel
  // ("Everyone must agree" rule); the member reloads and sees the
  // same plan with "0/2 confirmed" and "Still discussing"; the member
  // clicks "I agree"; the owner reloads and sees "1/2 confirmed".
  // At 390px the panels live behind the Room info drawer — open it
  // first, then the Plans tab in .context nav (round 902 pattern).
  // The card shows "{confirmed}/{people} confirmed" plus a state
  // chip (page.tsx:3456-3550); with 2 people and the everyone rule,
  // one agreement leaves the plan "Still discussing", so no state
  // flip complicates the counts.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r916-plan-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openPlansPanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Plans" }).click();
    await expect(pg.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  try {
    await registerMobile(owner, "Plan 916 Owner", `r916-plan-owner-${unique}@example.com`);
    await registerMobile(member, "Plan 916 Member", memberEmail);
    await createRoom(owner, "Plan 916 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Plan 916 Room")).toBeVisible();
    console.log("round 916: member joined");
    // Owner creates a plan (default rule: everyone must agree).
    const ownerPanel = await openPlansPanel(owner);
    await owner.getByPlaceholder("What are we planning?").fill("PLAN 916: weekend trip");
    await owner.getByPlaceholder("Add details, options, or what still needs deciding").fill("Drive to the coast 916");
    await ownerPanel.getByRole("button", { name: "Create plan" }).click();
    await expect(ownerPanel.getByText("PLAN 916: weekend trip")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("Drive to the coast 916")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("0/2 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("Still discussing")).toBeVisible({ timeout: 15000 });
    console.log("round 916: owner created the plan (0/2 confirmed)");
    // Member reloads and sees the same plan with 0/2 confirmed.
    await member.reload();
    await expect(member.locator("header").getByText("Plan 916 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel = await openPlansPanel(member);
    await expect(memberPanel.getByText("PLAN 916: weekend trip")).toBeVisible({ timeout: 30000 });
    await expect(memberPanel.getByText("Drive to the coast 916")).toBeVisible({ timeout: 15000 });
    await expect(memberPanel.getByText("0/2 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(memberPanel.getByText("Still discussing")).toBeVisible({ timeout: 15000 });
    console.log("round 916: member sees the plan with 0/2 confirmed after reload");
    // Member agrees.
    await memberPanel.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(memberPanel.getByText("1/2 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(memberPanel.getByText("Still discussing")).toBeVisible({ timeout: 15000 });
    console.log("round 916: member agreed (1/2 confirmed, still discussing)");
    // Owner reloads and sees the same counts.
    await owner.reload();
    await expect(owner.locator("header").getByText("Plan 916 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanelAfter = await openPlansPanel(owner);
    await expect(ownerPanelAfter.getByText("PLAN 916: weekend trip")).toBeVisible({ timeout: 30000 });
    await expect(ownerPanelAfter.getByText("1/2 confirmed")).toBeVisible({ timeout: 15000 });
    console.log("round 916: owner sees 1/2 confirmed after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 916: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 916: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("creating a next step and marking it done syncs to both sides at 390px (round 917)", async ({ browser }: { browser: Browser }) => {
  // Round 917: FUNCTIONAL-FLOW PROBE #53 — the next-step sync chain
  // at 390px. The owner creates a next step in the Next panel; the
  // member reloads and sees it open ("○ …"); the member flips its
  // status to DONE; the owner reloads and sees it done ("✓ …").
  // At 390px the panels live behind the Room info drawer — open it
  // first, then the Next tab in .context nav (round 902 pattern).
  // The status select is the only select with a DONE option
  // (page.tsx:3609-3734), so it is located by
  // select:has(option[value='DONE']) — the form's owner select and
  // the card's owner select have no DONE option.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r917-action-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openNextPanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Next" }).click();
    await expect(pg.getByPlaceholder("What needs to happen next?")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  try {
    await registerMobile(owner, "Action 917 Owner", `r917-action-owner-${unique}@example.com`);
    await registerMobile(member, "Action 917 Member", memberEmail);
    await createRoom(owner, "Action 917 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Action 917 Room")).toBeVisible();
    console.log("round 917: member joined");
    // Owner creates a next step (owner defaults to self).
    const ownerPanel = await openNextPanel(owner);
    await owner.getByPlaceholder("What needs to happen next?").fill("ACTION 917: buy the tickets");
    await ownerPanel.getByRole("button", { name: "Add next step" }).click();
    await expect(ownerPanel.getByText("○ ACTION 917: buy the tickets")).toBeVisible({ timeout: 15000 });
    console.log("round 917: owner created the next step (open)");
    // Member reloads and sees it open.
    await member.reload();
    await expect(member.locator("header").getByText("Action 917 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel = await openNextPanel(member);
    await expect(memberPanel.getByText("○ ACTION 917: buy the tickets")).toBeVisible({ timeout: 30000 });
    console.log("round 917: member sees the open next step after reload");
    // Member marks it DONE.
    await memberPanel.locator("select:has(option[value='DONE'])").selectOption("DONE");
    await expect(memberPanel.getByText("✓ ACTION 917: buy the tickets")).toBeVisible({ timeout: 15000 });
    console.log("round 917: member marked it DONE");
    // Owner reloads and sees it done.
    await owner.reload();
    await expect(owner.locator("header").getByText("Action 917 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanelAfter = await openNextPanel(owner);
    await expect(ownerPanelAfter.getByText("✓ ACTION 917: buy the tickets")).toBeVisible({ timeout: 30000 });
    console.log("round 917: owner sees the DONE next step after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 917: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 917: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("remembering a message shares it to both sides' Memory panels at 390px (round 918)", async ({ browser }: { browser: Browser }) => {
  // Round 918: FUNCTIONAL-FLOW PROBE #54 — the remember-to-group-
  // memory chain at 390px. The owner sends a message and uses the
  // article menu's "☆ Remember"; the message lands in group memory
  // (POST /groups/{gid}/messages/{mid}/remember, visibility group,
  // content = the message text, idempotent — services/api/commonroom
  // /main.py:1342-1352); the owner reloads and sees it as a memory
  // card ("v1 · current") in the Memory panel; the member reloads
  // and sees the same card. The menu label flipping to "✓ Remember"
  // is the sync point that the POST landed (the flip only runs after
  // the await resolves, page.tsx:2554). The Edit button on the card
  // is owner-only (me.id === m.owner_id), so the member must not see
  // one — that is the permission half of the probe. (The "isolation"
  // framing was checked first and dropped: Remember is group memory
  // by design — one-click remember 422s on anything but group — and
  // the panel only renders group memories, so there is no per-user
  // isolation to probe here; personal memory is a separate
  // visibility the one-click flow never creates.)
  // At 390px the panels live behind the Room info drawer — open it
  // first, then the Remember tab in .context nav (round 902 pattern).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r918-memory-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const menuAction = async (pg: Page, marker: string, from: string, to: string) => {
    const article = pg.locator("article[data-message-id]").filter({ hasText: marker }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: from }).click();
    // Sync point: the POST flips the message state, so the menu now
    // offers the opposite action.
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: to })).toBeVisible({ timeout: 15000 });
    await pg.keyboard.press("Escape");
  };
  const openMemoryPanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(pg.getByText("Things to remember")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  try {
    await registerMobile(owner, "Memory 918 Owner", `r918-memory-owner-${unique}@example.com`);
    await registerMobile(member, "Memory 918 Member", memberEmail);
    await createRoom(owner, "Memory 918 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Memory 918 Room")).toBeVisible();
    console.log("round 918: member joined");
    // Owner sends a message and remembers it via the article menu.
    await sendMessage(owner, "MEMORY 918: mom does not eat spicy food");
    await menuAction(owner, "MEMORY 918", "☆ Remember", "✓ Remember");
    console.log("round 918: owner remembered the message (menu flipped to ✓ Remember)");
    // Owner reloads and sees it as a memory card, with Edit (owner-only).
    await owner.reload();
    await expect(owner.locator("header").getByText("Memory 918 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanel = await openMemoryPanel(owner);
    await expect(ownerPanel.getByText("MEMORY 918: mom does not eat spicy food")).toBeVisible({ timeout: 30000 });
    await expect(ownerPanel.getByText("v1 · current")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1);
    console.log("round 918: owner sees the memory card with Edit after reload");
    // Member reloads and sees the same shared memory card, without Edit.
    await member.reload();
    await expect(member.locator("header").getByText("Memory 918 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel = await openMemoryPanel(member);
    await expect(memberPanel.getByText("MEMORY 918: mom does not eat spicy food")).toBeVisible({ timeout: 30000 });
    await expect(memberPanel.getByText("v1 · current")).toBeVisible({ timeout: 15000 });
    await expect(memberPanel.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    console.log("round 918: member sees the same memory card without Edit after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 918: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 918: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("removing a member syncs the People panel and kicks them out at 390px (round 919)", async ({ browser }: { browser: Browser }) => {
  // Round 919: FUNCTIONAL-FLOW PROBE #55 — the member-removal sync
  // chain at 390px. Three users share a room; the owner removes
  // member B from the People panel (two-click confirm: "Remove" then
  // "Confirm remove?", DELETE /groups/{gid}/members/{id}); the
  // owner's panel stops listing B; member A reloads and sees B gone
  // from the People panel while A and the owner remain; removed
  // member B reloads and the room is gone from B's sidebar and
  // header. At 390px the panels live behind the Room info drawer —
  // open it first, then the People tab in .context nav (round 902
  // pattern). Member rows render "● {display_name}" plus a role
  // label (page.tsx:2946-3046); the Remove button is owner-only and
  // never shown for oneself, so B's row is located by
  // div.mb-2:has-text("● Member 919 B").
  test.setTimeout(240_000);
  const unique = Date.now();
  const memberAEmail = `r919-member-a-${unique}@example.com`;
  const memberBEmail = `r919-member-b-${unique}@example.com`;
  const mkCtx = () => browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const memberACtx = await mkCtx();
  const memberBCtx = await mkCtx();
  const ownerCtx = await mkCtx();
  const memberA = await memberACtx.newPage();
  const memberB = await memberBCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const inviteOne = async (email: string) => {
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(email);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    return inviteUrl!;
  };
  const openPeoplePanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(pg.locator(".context").getByRole("heading", { name: "People" })).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  try {
    await registerMobile(owner, "Member 919 Owner", `r919-member-owner-${unique}@example.com`);
    await registerMobile(memberA, "Member 919 A", memberAEmail);
    await registerMobile(memberB, "Member 919 B", memberBEmail);
    await createRoom(owner, "Member 919 Room");
    // Invite + join both members.
    const inviteA = await inviteOne(memberAEmail);
    await memberA.goto(inviteA);
    await expect(memberA.locator("header").getByText("Member 919 Room")).toBeVisible();
    const inviteB = await inviteOne(memberBEmail);
    await memberB.goto(inviteB);
    await expect(memberB.locator("header").getByText("Member 919 Room")).toBeVisible();
    console.log("round 919: both members joined");
    // Owner opens People: all three listed.
    const ownerPanel = await openPeoplePanel(owner);
    await expect(ownerPanel.getByText("● Member 919 Owner")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("● Member 919 A")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("● Member 919 B")).toBeVisible({ timeout: 15000 });
    console.log("round 919: owner sees all three members");
    // Owner removes B (two-click confirm).
    const rowB = ownerPanel.locator("div.mb-2:has-text('● Member 919 B')");
    await rowB.getByRole("button", { name: "Remove", exact: true }).click();
    await rowB.getByRole("button", { name: "Confirm remove?", exact: true }).click();
    await expect(ownerPanel.getByText("● Member 919 B")).toHaveCount(0, { timeout: 15000 });
    await expect(ownerPanel.getByText("● Member 919 A")).toBeVisible();
    await expect(ownerPanel.getByText("● Member 919 Owner")).toBeVisible();
    console.log("round 919: owner removed B (B gone from owner's People panel)");
    // Member A reloads: B gone from the People panel, A + owner remain.
    await memberA.reload();
    await expect(memberA.locator("header").getByText("Member 919 Room")).toBeVisible({ timeout: 30000 });
    const memberAPanel = await openPeoplePanel(memberA);
    await expect(memberAPanel.getByText("● Member 919 B")).toHaveCount(0, { timeout: 30000 });
    await expect(memberAPanel.getByText("● Member 919 A")).toBeVisible({ timeout: 15000 });
    await expect(memberAPanel.getByText("● Member 919 Owner")).toBeVisible({ timeout: 15000 });
    console.log("round 919: member A sees B gone after reload");
    // Removed member B reloads: the room is gone from sidebar + header.
    await memberB.reload();
    await expect(memberB.locator("aside").getByText("Member 919 Room")).toHaveCount(0, { timeout: 30000 });
    await expect(memberB.locator("header").getByText("Member 919 Room")).toHaveCount(0, { timeout: 15000 });
    console.log("round 919: removed member B no longer sees the room after reload");
    const scrollWidth = await memberA.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 919: member A scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member A page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 919: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberACtx.close();
    await memberBCtx.close();
  }
});

test("renaming a room syncs the new name to the other member at 390px (round 920)", async ({ browser }: { browser: Browser }) => {
  // Round 920: FUNCTIONAL-FLOW PROBE #56 — the room-rename sync
  // chain at 390px. Owner creates a room, invites a member, then
  // renames the room from the header ⋯ menu ("More room actions" →
  // "Rename room", PATCH /groups/{gid}/name, page.tsx:1865/2222);
  // the member reloads and sees the new name in the header and the
  // sidebar while the old name is gone from both; the owner reloads
  // and sees the same. The rename modal itself (fit + save path) was
  // covered at 320px by round 789; this probe is the cross-user
  // sync, not the modal. Header names are asserted with exact text;
  // sidebar rows render "# {name}" so they use substring match
  // ("Rename 920 Room" is not a substring of "Rename 920 Renamed",
  // so the old-name count-0 check stays sound).
  test.setTimeout(240_000);
  const unique = Date.now();
  const memberEmail = `r920-member-${unique}@example.com`;
  const mkCtx = () => browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const memberCtx = await mkCtx();
  const ownerCtx = await mkCtx();
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Rename 920 Owner", `r920-owner-${unique}@example.com`);
    await registerMobile(member, "Rename 920 Member", memberEmail);
    await createRoom(owner, "Rename 920 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Rename 920 Room", { exact: true })).toBeVisible();
    console.log("round 920: member joined");
    // Owner renames the room via the header ⋯ menu.
    await owner.getByRole("button", { name: "More room actions" }).click();
    await owner.locator(".room-more-menu").getByRole("button", { name: "Rename room" }).click();
    const renameCard = owner.locator("div.fixed.inset-0.z-50 > *").first();
    await expect(renameCard.getByText("Rename room", { exact: true })).toBeVisible();
    const renameInput = renameCard.getByPlaceholder("Room name");
    await expect(renameInput).toHaveValue("Rename 920 Room");
    await renameInput.fill("Rename 920 Renamed");
    await renameCard.getByRole("button", { name: "Save", exact: true }).click();
    await expect(owner.locator("div.fixed.inset-0.z-50")).toHaveCount(0);
    await expect(owner.locator("header").getByText("Rename 920 Renamed", { exact: true })).toBeVisible();
    // Sidebar list only renders in list view at 390px (0x0 inside a
    // room, round 900 pattern): Back to rooms to check it there.
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await expect(owner.locator("aside").getByText("Rename 920 Renamed")).toBeVisible();
    await expect(owner.locator("aside").getByText("Rename 920 Room")).toHaveCount(0);
    await owner.locator("aside").getByText("Rename 920 Renamed").click();
    await expect(owner.locator("header").getByText("Rename 920 Renamed", { exact: true })).toBeVisible({ timeout: 15000 });
    console.log("round 920: owner renamed the room");
    // Member reloads: new name in header, old name gone from header.
    await member.reload();
    await expect(member.locator("header").getByText("Rename 920 Renamed", { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("header").getByText("Rename 920 Room", { exact: true })).toHaveCount(0, { timeout: 15000 });
    // Member's sidebar list, same Back-to-rooms round trip.
    await member.getByRole("button", { name: "Back to rooms" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await expect(member.locator("aside").getByText("Rename 920 Renamed")).toBeVisible();
    await expect(member.locator("aside").getByText("Rename 920 Room")).toHaveCount(0);
    await member.locator("aside").getByText("Rename 920 Renamed").click();
    await expect(member.locator("header").getByText("Rename 920 Renamed", { exact: true })).toBeVisible({ timeout: 15000 });
    console.log("round 920: member sees the new name after reload");
    // Owner reloads: header still shows the new name, old name gone.
    await owner.reload();
    await expect(owner.locator("header").getByText("Rename 920 Renamed", { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(owner.locator("header").getByText("Rename 920 Room", { exact: true })).toHaveCount(0, { timeout: 15000 });
    console.log("round 920: owner sees the new name after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 920: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 920: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("editing a shared memory syncs the new text to the other member at 390px (round 921)", async ({ browser }: { browser: Browser }) => {
  // Round 921: FUNCTIONAL-FLOW PROBE #57 — the memory-edit sync
  // chain at 390px. The owner remembers a message (round 918 chain),
  // then edits the memory card via its owner-only Edit button
  // (inline form, PATCH /memories/{id}, page.tsx:3297-3340); the
  // member reloads and sees the edited text in the Memory panel
  // while the old text is gone and still sees no Edit button; the
  // owner reloads and sees the edited text too (server persistence).
  // The version label ("v1 · current") is logged, not asserted —
  // whether PATCH bumps the version is server behavior, not the
  // sync under test. Panels live behind the Room info drawer at
  // 390px (round 902 pattern); the menu flip ☆→✓ is the POST
  // landed sync point (round 918 pattern).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r921-memory-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const menuAction = async (pg: Page, marker: string, from: string, to: string) => {
    const article = pg.locator("article[data-message-id]").filter({ hasText: marker }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: from }).click();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: to })).toBeVisible({ timeout: 15000 });
    await pg.keyboard.press("Escape");
  };
  const openMemoryPanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(pg.getByText("Things to remember")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  try {
    await registerMobile(owner, "Memory 921 Owner", `r921-memory-owner-${unique}@example.com`);
    await registerMobile(member, "Memory 921 Member", memberEmail);
    await createRoom(owner, "Memory 921 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Memory 921 Room")).toBeVisible();
    console.log("round 921: member joined");
    await sendMessage(owner, "MEMORY 921 ORIGINAL: mom does not eat spicy food");
    await menuAction(owner, "MEMORY 921", "☆ Remember", "✓ Remember");
    console.log("round 921: owner remembered the message (menu flipped to ✓ Remember)");
    // Owner reloads and sees the v1 card with Edit.
    await owner.reload();
    await expect(owner.locator("header").getByText("Memory 921 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanel = await openMemoryPanel(owner);
    await expect(ownerPanel.getByText("MEMORY 921 ORIGINAL: mom does not eat spicy food")).toBeVisible({ timeout: 30000 });
    await expect(ownerPanel.getByText("v1 · current")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1);
    console.log("round 921: owner sees the v1 memory card with Edit after reload");
    // Owner edits the memory text and saves.
    await ownerPanel.getByRole("button", { name: "Edit", exact: true }).click();
    const contentBox = ownerPanel.getByLabel("Memory content");
    await expect(contentBox).toBeVisible({ timeout: 15000 });
    await expect(contentBox).toHaveValue("MEMORY 921 ORIGINAL: mom does not eat spicy food");
    await contentBox.fill("MEMORY 921 EDITED: mom eats mild spicy food now");
    await ownerPanel.getByRole("button", { name: "Save", exact: true }).click();
    await expect(ownerPanel.getByText("MEMORY 921 EDITED: mom eats mild spicy food now")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("MEMORY 921 ORIGINAL: mom does not eat spicy food")).toHaveCount(0);
    const versionText = await ownerPanel.locator("text=/v\\d+ · current/").first().textContent();
    console.log(`round 921: owner sees edited text after save (version label: ${versionText})`);
    // Member reloads: edited text, old text gone, still no Edit.
    await member.reload();
    await expect(member.locator("header").getByText("Memory 921 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel = await openMemoryPanel(member);
    await expect(memberPanel.getByText("MEMORY 921 EDITED: mom eats mild spicy food now")).toBeVisible({ timeout: 30000 });
    await expect(memberPanel.getByText("MEMORY 921 ORIGINAL: mom does not eat spicy food")).toHaveCount(0);
    await expect(memberPanel.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    console.log("round 921: member sees the edited text without Edit after reload");
    // Owner reloads: edited text persists server-side.
    await owner.reload();
    await expect(owner.locator("header").getByText("Memory 921 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanel2 = await openMemoryPanel(owner);
    await expect(ownerPanel2.getByText("MEMORY 921 EDITED: mom eats mild spicy food now")).toBeVisible({ timeout: 30000 });
    await expect(ownerPanel2.getByText("MEMORY 921 ORIGINAL: mom does not eat spicy food")).toHaveCount(0);
    console.log("round 921: owner sees the edited text after reload (persisted)");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 921: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 921: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("revoking a shared memory removes it from both members at 390px (round 922)", async ({ browser }: { browser: Browser }) => {
  // Round 922: FUNCTIONAL-FLOW PROBE #58 — the memory-revoke sync
  // chain at 390px. The owner remembers a message (round 918 chain),
  // then clicks the card's Revoke button (DELETE /memories/{id},
  // page.tsx:3344-3356); the card disappears from the owner's panel
  // at once, and after reload it is gone from the member's panel
  // and from the owner's panel too (server persistence). Unlike Edit
  // (owner-only, round 918), Revoke is NOT owner-gated in the UI —
  // the member's card shows a Revoke button as well (count 1 is
  // asserted as a UI fact); whether a member's Revoke actually
  // deletes someone else's memory (backend enforcement) is NOT
  // tested here and is a follow-up candidate, not part of this
  // sync chain. Panels live behind the Room info drawer at 390px
  // (round 902 pattern); the menu flip ☆→✓ is the POST landed
  // sync point (round 918 pattern).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r922-memory-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const menuAction = async (pg: Page, marker: string, from: string, to: string) => {
    const article = pg.locator("article[data-message-id]").filter({ hasText: marker }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: from }).click();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: to })).toBeVisible({ timeout: 15000 });
    await pg.keyboard.press("Escape");
  };
  const openMemoryPanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(pg.getByText("Things to remember")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  try {
    await registerMobile(owner, "Memory 922 Owner", `r922-memory-owner-${unique}@example.com`);
    await registerMobile(member, "Memory 922 Member", memberEmail);
    await createRoom(owner, "Memory 922 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Memory 922 Room")).toBeVisible();
    console.log("round 922: member joined");
    await sendMessage(owner, "MEMORY 922: the spare key is under the blue pot");
    await menuAction(owner, "MEMORY 922", "☆ Remember", "✓ Remember");
    console.log("round 922: owner remembered the message (menu flipped to ✓ Remember)");
    // Owner reloads and sees the v1 card with Edit + Revoke.
    await owner.reload();
    await expect(owner.locator("header").getByText("Memory 922 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanel = await openMemoryPanel(owner);
    await expect(ownerPanel.getByText("MEMORY 922: the spare key is under the blue pot")).toBeVisible({ timeout: 30000 });
    await expect(ownerPanel.getByText("v1 · current")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1);
    await expect(ownerPanel.getByRole("button", { name: "Revoke", exact: true })).toHaveCount(1);
    console.log("round 922: owner sees the v1 memory card with Edit + Revoke after reload");
    // Member reloads and sees the same card: no Edit, but Revoke.
    await member.reload();
    await expect(member.locator("header").getByText("Memory 922 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel = await openMemoryPanel(member);
    await expect(memberPanel.getByText("MEMORY 922: the spare key is under the blue pot")).toBeVisible({ timeout: 30000 });
    await expect(memberPanel.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await expect(memberPanel.getByRole("button", { name: "Revoke", exact: true })).toHaveCount(1);
    console.log("round 922: member sees the same card without Edit but with Revoke after reload");
    // Owner revokes: the card disappears from the owner's panel at once.
    await ownerPanel.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(ownerPanel.getByText("MEMORY 922: the spare key is under the blue pot")).toHaveCount(0, { timeout: 15000 });
    console.log("round 922: owner revoked, card gone from owner's panel");
    // Member reloads: the card is gone.
    await member.reload();
    await expect(member.locator("header").getByText("Memory 922 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel2 = await openMemoryPanel(member);
    await expect(memberPanel2.getByText("MEMORY 922: the spare key is under the blue pot")).toHaveCount(0, { timeout: 30000 });
    console.log("round 922: member sees the card gone after reload");
    // Owner reloads: still gone (server persistence).
    await owner.reload();
    await expect(owner.locator("header").getByText("Memory 922 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanel2 = await openMemoryPanel(owner);
    await expect(ownerPanel2.getByText("MEMORY 922: the spare key is under the blue pot")).toHaveCount(0, { timeout: 30000 });
    console.log("round 922: owner sees the card gone after reload (persisted)");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 922: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 922: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("a member cannot revoke another member's memory at 390px (round 923)", async ({ browser }: { browser: Browser }) => {
  // Round 923: FUNCTIONAL-FLOW PROBE #59 — the memory-revoke
  // permission chain at 390px. The Revoke button is NOT owner-gated
  // in the UI (round 922: the member's card shows one), but the
  // backend is: DELETE /memories/{mid} returns 404 unless
  // m.owner_id == caller (services/api/commonroom/main.py:1772-1776;
  // PATCH is owner-only the same way). The member clicks Revoke on
  // the owner's card: the card must stay (the failed DELETE must not
  // remove it), and the owner still sees it after reload (server
  // state unchanged). The Revoke handler has no try/catch, so the
  // 404 rejection is unhandled and no error banner is expected —
  // the banner count is logged, not asserted. The owner then revokes
  // for real and the card disappears for both (round 922 chain as
  // the positive control). Panels live behind the Room info drawer
  // at 390px (round 902 pattern); the menu flip ☆→✓ is the POST
  // landed sync point (round 918 pattern).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r923-memory-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const menuAction = async (pg: Page, marker: string, from: string, to: string) => {
    const article = pg.locator("article[data-message-id]").filter({ hasText: marker }).first();
    await expect(article).toBeVisible({ timeout: 30000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: from }).click();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: to })).toBeVisible({ timeout: 15000 });
    await pg.keyboard.press("Escape");
  };
  const openMemoryPanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(pg.getByText("Things to remember")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  try {
    await registerMobile(owner, "Memory 923 Owner", `r923-memory-owner-${unique}@example.com`);
    await registerMobile(member, "Memory 923 Member", memberEmail);
    await createRoom(owner, "Memory 923 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Memory 923 Room")).toBeVisible();
    console.log("round 923: member joined");
    await sendMessage(owner, "MEMORY 923: the spare key is under the blue pot");
    await menuAction(owner, "MEMORY 923", "☆ Remember", "✓ Remember");
    console.log("round 923: owner remembered the message (menu flipped to ✓ Remember)");
    // Member reloads and sees the owner's card with a Revoke button.
    await member.reload();
    await expect(member.locator("header").getByText("Memory 923 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel = await openMemoryPanel(member);
    await expect(memberPanel.getByText("MEMORY 923: the spare key is under the blue pot")).toBeVisible({ timeout: 30000 });
    await expect(memberPanel.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await expect(memberPanel.getByRole("button", { name: "Revoke", exact: true })).toHaveCount(1);
    console.log("round 923: member sees the owner's card with Revoke after reload");
    // Member clicks Revoke on someone else's memory: the card stays.
    await memberPanel.getByRole("button", { name: "Revoke", exact: true }).click();
    await member.waitForTimeout(3000);
    await expect(memberPanel.getByText("MEMORY 923: the spare key is under the blue pot")).toBeVisible({ timeout: 15000 });
    const bannerCount = await member.locator(".app-error[role='alert']").count();
    console.log(`round 923: member's Revoke did not remove the card (error banners shown: ${bannerCount})`);
    // Owner reloads: the card is still there (server state unchanged).
    await owner.reload();
    await expect(owner.locator("header").getByText("Memory 923 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanel = await openMemoryPanel(owner);
    await expect(ownerPanel.getByText("MEMORY 923: the spare key is under the blue pot")).toBeVisible({ timeout: 30000 });
    console.log("round 923: owner still sees the card after reload (not deleted)");
    // Positive control: the owner revokes for real, card gone for both.
    await ownerPanel.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(ownerPanel.getByText("MEMORY 923: the spare key is under the blue pot")).toHaveCount(0, { timeout: 15000 });
    await member.reload();
    await expect(member.locator("header").getByText("Memory 923 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel2 = await openMemoryPanel(member);
    await expect(memberPanel2.getByText("MEMORY 923: the spare key is under the blue pot")).toHaveCount(0, { timeout: 30000 });
    console.log("round 923: owner's own Revoke removed the card for both (positive control)");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 923: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 923: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("reassigning a next step's owner syncs to both sides at 390px (round 924)", async ({ browser }: { browser: Browser }) => {
  // Round 924: FUNCTIONAL-FLOW PROBE #60 — the next-step owner
  // reassignment sync chain at 390px. The owner creates a next step
  // (owner defaults to self, card shows "○ …" + the owner's name in
  // a <small>); the member reloads and sees the same; the owner
  // flips the card's Owner select to the member (PATCH
  // /actions/{id} {owner_id}, page.tsx:3693-3716); the member reloads
  // and sees their own name as the owner, and the owner reloads and
  // sees the same. (The two planned delete chains do not exist:
  // actions and decisions have no DELETE endpoint and no delete UI —
  // only PATCH — so there is nothing to probe there.) At 390px the
  // panels live behind the Room info drawer (round 902 pattern).
  // Locator note: the card's owner select is the only select with an
  // aria-label="Owner" attribute — the create-form owner select is
  // labelled by its wrapping <label> instead — so
  // select[aria-label='Owner'] picks the card's select alone; the
  // owner name is asserted on the card's <small>, not by bare
  // getByText, because the name also occurs inside the selects'
  // <option> elements.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r924-action-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openNextPanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Next" }).click();
    await expect(pg.getByPlaceholder("What needs to happen next?")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  try {
    await registerMobile(owner, "Action 924 Owner", `r924-action-owner-${unique}@example.com`);
    await registerMobile(member, "Action 924 Member", memberEmail);
    await createRoom(owner, "Action 924 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Action 924 Room")).toBeVisible();
    console.log("round 924: member joined");
    // Owner creates a next step (owner defaults to self).
    const ownerPanel = await openNextPanel(owner);
    await owner.getByPlaceholder("What needs to happen next?").fill("ACTION 924: buy the tickets");
    await ownerPanel.getByRole("button", { name: "Add next step" }).click();
    await expect(ownerPanel.getByText("○ ACTION 924: buy the tickets")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.locator("small", { hasText: "Action 924 Owner" })).toBeVisible({ timeout: 15000 });
    console.log("round 924: owner created the next step (owner = self)");
    // Member reloads and sees it with the owner as owner.
    await member.reload();
    await expect(member.locator("header").getByText("Action 924 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel = await openNextPanel(member);
    await expect(memberPanel.getByText("○ ACTION 924: buy the tickets")).toBeVisible({ timeout: 30000 });
    await expect(memberPanel.locator("small", { hasText: "Action 924 Owner" })).toBeVisible({ timeout: 15000 });
    console.log("round 924: member sees the next step owned by owner after reload");
    // Owner reassigns it to the member via the card's Owner select.
    await ownerPanel.locator("select[aria-label='Owner']").selectOption({ label: "Action 924 Member" });
    await expect(ownerPanel.locator("small", { hasText: "Action 924 Member" })).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.locator("small", { hasText: "Action 924 Owner" })).toHaveCount(0);
    console.log("round 924: owner reassigned the next step to the member");
    // Member reloads and sees themselves as the owner.
    await member.reload();
    await expect(member.locator("header").getByText("Action 924 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel2 = await openNextPanel(member);
    await expect(memberPanel2.getByText("○ ACTION 924: buy the tickets")).toBeVisible({ timeout: 30000 });
    await expect(memberPanel2.locator("small", { hasText: "Action 924 Member" })).toBeVisible({ timeout: 15000 });
    await expect(memberPanel2.locator("small", { hasText: "Action 924 Owner" })).toHaveCount(0);
    console.log("round 924: member sees themselves as owner after reload");
    // Owner reloads and sees the same.
    await owner.reload();
    await expect(owner.locator("header").getByText("Action 924 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanel2 = await openNextPanel(owner);
    await expect(ownerPanel2.getByText("○ ACTION 924: buy the tickets")).toBeVisible({ timeout: 30000 });
    await expect(ownerPanel2.locator("small", { hasText: "Action 924 Member" })).toBeVisible({ timeout: 15000 });
    console.log("round 924: owner sees the member as owner after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 924: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 924: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("superseding an approved plan syncs the replacement to both sides at 390px (round 925)", async ({ browser }: { browser: Browser }) => {
  // Round 925: FUNCTIONAL-FLOW PROBE #61 — the decision-supersede
  // sync chain at 390px. The owner creates a plan (default rule:
  // everyone must agree); both sides agree so it flips APPROVED
  // ("Everyone agreed"); the owner clicks "Change plan" and answers
  // the two native prompts (replacement title, then description),
  // which POSTs /decisions/{id}/supersede (main.py:1800-1805): the
  // old decision becomes SUPERSEDED and a new decision is created.
  // Both sides reload and see the old card still listed with the
  // "Replaced" chip plus the new plan at "0/2 confirmed" / "Still
  // discussing". The supersede button only renders while APPROVED
  // (page.tsx:3581-3605), and context() returns SUPERSEDED
  // decisions too (main.py:815-816), so the old card stays visible.
  // At 390px the panels live behind the Room info drawer — open it
  // first, then the Plans tab in .context nav (round 902 pattern).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r925-plan-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openPlansPanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Plans" }).click();
    await expect(pg.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  try {
    await registerMobile(owner, "Plan 925 Owner", `r925-plan-owner-${unique}@example.com`);
    await registerMobile(member, "Plan 925 Member", memberEmail);
    await createRoom(owner, "Plan 925 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Plan 925 Room")).toBeVisible();
    console.log("round 925: member joined");
    // Owner creates a plan (default rule: everyone must agree).
    const ownerPanel = await openPlansPanel(owner);
    await owner.getByPlaceholder("What are we planning?").fill("PLAN 925 ORIGINAL");
    await owner.getByPlaceholder("Add details, options, or what still needs deciding").fill("Coast drive 925");
    await ownerPanel.getByRole("button", { name: "Create plan" }).click();
    await expect(ownerPanel.getByText("PLAN 925 ORIGINAL")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("0/2 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("Still discussing")).toBeVisible({ timeout: 15000 });
    console.log("round 925: owner created the plan (0/2 confirmed)");
    // Owner agrees (1/2), then member reloads, opens Plans, agrees (2/2 -> APPROVED).
    await ownerPanel.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(ownerPanel.getByText("1/2 confirmed")).toBeVisible({ timeout: 15000 });
    console.log("round 925: owner agreed (1/2 confirmed)");
    await member.reload();
    await expect(member.locator("header").getByText("Plan 925 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel = await openPlansPanel(member);
    await expect(memberPanel.getByText("PLAN 925 ORIGINAL")).toBeVisible({ timeout: 30000 });
    await expect(memberPanel.getByText("1/2 confirmed")).toBeVisible({ timeout: 15000 });
    await memberPanel.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(memberPanel.getByText("2/2 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(memberPanel.getByText("Everyone agreed")).toBeVisible({ timeout: 15000 });
    console.log("round 925: member agreed (2/2 confirmed, Everyone agreed)");
    // Owner reloads, sees APPROVED, then supersedes via the two native prompts.
    await owner.reload();
    await expect(owner.locator("header").getByText("Plan 925 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanelAfter = await openPlansPanel(owner);
    await expect(ownerPanelAfter.getByText("PLAN 925 ORIGINAL")).toBeVisible({ timeout: 30000 });
    await expect(ownerPanelAfter.getByText("Everyone agreed")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanelAfter.getByRole("button", { name: "Change plan", exact: true })).toBeVisible({ timeout: 15000 });
    const dialogAnswers = ["PLAN 925 REPLACEMENT", "New coast plan 925"];
    const dialogHandler = async (dialog: any) => {
      const answer = dialogAnswers.shift();
      await dialog.accept(answer ?? "");
    };
    owner.on("dialog", dialogHandler);
    await ownerPanelAfter.getByRole("button", { name: "Change plan", exact: true }).click();
    await expect(ownerPanelAfter.getByText("PLAN 925 REPLACEMENT")).toBeVisible({ timeout: 15000 });
    owner.off("dialog", dialogHandler);
    // Old card stays listed with the "Replaced" chip; the new plan starts at 0/2.
    await expect(ownerPanelAfter.getByText("PLAN 925 ORIGINAL")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanelAfter.getByText("Replaced")).toHaveCount(1);
    await expect(ownerPanelAfter.getByText("New coast plan 925")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanelAfter.getByText("0/2 confirmed")).toHaveCount(1);
    await expect(ownerPanelAfter.getByText("Everyone agreed")).toHaveCount(0);
    console.log("round 925: owner superseded — old Replaced, new 0/2 confirmed");
    // Member reloads and sees the same: old Replaced, new plan present.
    await member.reload();
    await expect(member.locator("header").getByText("Plan 925 Room")).toBeVisible({ timeout: 30000 });
    const memberPanelAfter = await openPlansPanel(member);
    await expect(memberPanelAfter.getByText("PLAN 925 ORIGINAL")).toBeVisible({ timeout: 30000 });
    await expect(memberPanelAfter.getByText("Replaced")).toHaveCount(1);
    await expect(memberPanelAfter.getByText("PLAN 925 REPLACEMENT")).toBeVisible({ timeout: 15000 });
    await expect(memberPanelAfter.getByText("New coast plan 925")).toBeVisible({ timeout: 15000 });
    await expect(memberPanelAfter.getByText("0/2 confirmed")).toHaveCount(1);
    await expect(memberPanelAfter.getByText("Everyone agreed")).toHaveCount(0);
    console.log("round 925: member sees old Replaced + new plan after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 925: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 925: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("changing a poll vote moves the count to the new option at 390px (round 926)", async ({ browser }: { browser: Browser }) => {
  // Round 926: FUNCTIONAL-FLOW PROBE #62 — the poll re-vote sync chain
  // at 390px. The owner starts a two-option vote; the member votes
  // Saturday (1 voted, Saturday 1, Sunday 0), then changes the vote
  // to Sunday and saves again: the total must stay "1 voted" with
  // Saturday back to 0 and Sunday at 1 (one vote per voter, moved
  // not duplicated). The owner reloads and sees the same counts,
  // and the member reloads and the changed vote persists.
  // (Round 914 covered the first-vote sync; this round covers the
  // change-vote path. The option buttons stay clickable after
  // voting and "Save my choice" stays available — page.tsx:3419-
  // 3458 — so a re-vote is click the other option + save again.)
  // At 390px the panels live behind the Room info drawer — open it
  // first, then the Vote tab in .context nav (round 902 pattern).
  // The option button's last span is its vote count (page.tsx:3419-
  // 3448); the submit button reads "Save my choice".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r926-vote-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openVotePanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    await expect(pg.getByPlaceholder("What should we choose?")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  const optionCount = (panel: Locator, label: string) =>
    panel.getByRole("button", { name: new RegExp(label) }).locator("span").last();
  try {
    await registerMobile(owner, "Vote 926 Owner", `r926-vote-owner-${unique}@example.com`);
    await registerMobile(member, "Vote 926 Member", memberEmail);
    await createRoom(owner, "Vote 926 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Vote 926 Room")).toBeVisible();
    console.log("round 926: member joined");
    // Owner starts a two-option vote.
    const ownerPanel = await openVotePanel(owner);
    await owner.getByPlaceholder("What should we choose?").fill("VOTE 926: weekend plan?");
    await owner.getByPlaceholder(/One option per line/).fill("Saturday 926\nSunday 926");
    await ownerPanel.getByRole("button", { name: "Start a vote" }).click();
    await expect(ownerPanel.getByText("VOTE 926: weekend plan?")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("0 voted")).toBeVisible({ timeout: 15000 });
    console.log("round 926: owner started the vote (0 voted)");
    // Member reloads, votes Saturday first.
    await member.reload();
    await expect(member.locator("header").getByText("Vote 926 Room")).toBeVisible({ timeout: 30000 });
    const memberPanel = await openVotePanel(member);
    await expect(memberPanel.getByText("VOTE 926: weekend plan?")).toBeVisible({ timeout: 30000 });
    await expect(memberPanel.getByText("0 voted")).toBeVisible({ timeout: 15000 });
    await memberPanel.getByRole("button", { name: /Saturday 926/ }).click();
    await memberPanel.getByRole("button", { name: "Save my choice" }).click();
    await expect(memberPanel.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await expect(optionCount(memberPanel, "Saturday 926")).toHaveText("1");
    await expect(optionCount(memberPanel, "Sunday 926")).toHaveText("0");
    console.log("round 926: member voted Saturday (1 voted, Saturday 1, Sunday 0)");
    // Member changes the vote to Sunday and saves again.
    await memberPanel.getByRole("button", { name: /Sunday 926/ }).click();
    await memberPanel.getByRole("button", { name: "Save my choice" }).click();
    await expect(memberPanel.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await expect(optionCount(memberPanel, "Saturday 926")).toHaveText("0");
    await expect(optionCount(memberPanel, "Sunday 926")).toHaveText("1");
    console.log("round 926: member changed vote to Sunday (still 1 voted, Saturday 0, Sunday 1)");
    // Owner reloads and sees the moved vote.
    await owner.reload();
    await expect(owner.locator("header").getByText("Vote 926 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanelAfter = await openVotePanel(owner);
    await expect(ownerPanelAfter.getByText("VOTE 926: weekend plan?")).toBeVisible({ timeout: 30000 });
    await expect(ownerPanelAfter.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await expect(optionCount(ownerPanelAfter, "Saturday 926")).toHaveText("0");
    await expect(optionCount(ownerPanelAfter, "Sunday 926")).toHaveText("1");
    console.log("round 926: owner sees moved vote after reload (1 voted, Saturday 0, Sunday 1)");
    // Member reloads: the changed vote persists.
    await member.reload();
    await expect(member.locator("header").getByText("Vote 926 Room")).toBeVisible({ timeout: 30000 });
    const memberPanelAfter = await openVotePanel(member);
    await expect(memberPanelAfter.getByText("VOTE 926: weekend plan?")).toBeVisible({ timeout: 30000 });
    await expect(memberPanelAfter.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await expect(optionCount(memberPanelAfter, "Saturday 926")).toHaveText("0");
    await expect(optionCount(memberPanelAfter, "Sunday 926")).toHaveText("1");
    console.log("round 926: member sees moved vote after reload (persisted)");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 926: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 926: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("two members voting then one changing keeps the total at two at 390px (round 927)", async ({ browser }: { browser: Browser }) => {
  // Round 927: FUNCTIONAL-FLOW PROBE #63 — the multi-member poll
  // re-vote sync chain at 390px. The owner starts a two-option
  // vote; member A votes Saturday and member B votes Sunday (2
  // voted, Saturday 1, Sunday 1). Member A then changes the vote
  // to Sunday and saves again: the total must stay "2 voted" with
  // Saturday back to 0 and Sunday at 2 (A's vote moved, B's vote
  // untouched — no double counting, no lost vote). The owner and
  // member B reload and see the same counts.
  // (Round 914 covered the first-vote sync, round 926 the
  // single-member re-vote; this round covers the multi-voter
  // re-vote. The option buttons stay clickable after voting and
  // "Save my choice" stays available — page.tsx:3419-3458.)
  // At 390px the panels live behind the Room info drawer — open it
  // first, then the Vote tab in .context nav (round 902 pattern).
  // The option button's last span is its vote count (page.tsx:3419-
  // 3448); the submit button reads "Save my choice".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberAEmail = `r927-vote-membera-${unique}@example.com`;
  const memberBEmail = `r927-vote-memberb-${unique}@example.com`;
  const memberACtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const memberBCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const memberA = await memberACtx.newPage();
  const memberB = await memberBCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openVotePanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    await expect(pg.getByPlaceholder("What should we choose?")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  const optionCount = (panel: Locator, label: string) =>
    panel.getByRole("button", { name: new RegExp(label) }).locator("span").last();
  const inviteMember = async (pg: Page, email: string) => {
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(email);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await pg.goto(inviteUrl!);
    await expect(pg.locator("header").getByText("Vote 927 Room")).toBeVisible();
  };
  try {
    await registerMobile(owner, "Vote 927 Owner", `r927-vote-owner-${unique}@example.com`);
    await registerMobile(memberA, "Vote 927 Member A", memberAEmail);
    await registerMobile(memberB, "Vote 927 Member B", memberBEmail);
    await createRoom(owner, "Vote 927 Room");
    await inviteMember(memberA, memberAEmail);
    console.log("round 927: member A joined");
    await inviteMember(memberB, memberBEmail);
    console.log("round 927: member B joined");
    // Owner starts a two-option vote.
    const ownerPanel = await openVotePanel(owner);
    await owner.getByPlaceholder("What should we choose?").fill("VOTE 927: weekend plan?");
    await owner.getByPlaceholder(/One option per line/).fill("Saturday 927\nSunday 927");
    await ownerPanel.getByRole("button", { name: "Start a vote" }).click();
    await expect(ownerPanel.getByText("VOTE 927: weekend plan?")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("0 voted")).toBeVisible({ timeout: 15000 });
    console.log("round 927: owner started the vote (0 voted)");
    // Member A votes Saturday, member B votes Sunday.
    await memberA.reload();
    await expect(memberA.locator("header").getByText("Vote 927 Room")).toBeVisible({ timeout: 30000 });
    const memberAPanel = await openVotePanel(memberA);
    await expect(memberAPanel.getByText("VOTE 927: weekend plan?")).toBeVisible({ timeout: 30000 });
    await memberAPanel.getByRole("button", { name: /Saturday 927/ }).click();
    await memberAPanel.getByRole("button", { name: "Save my choice" }).click();
    await expect(memberAPanel.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    console.log("round 927: member A voted Saturday (1 voted)");
    await memberB.reload();
    await expect(memberB.locator("header").getByText("Vote 927 Room")).toBeVisible({ timeout: 30000 });
    const memberBPanel = await openVotePanel(memberB);
    await expect(memberBPanel.getByText("VOTE 927: weekend plan?")).toBeVisible({ timeout: 30000 });
    await memberBPanel.getByRole("button", { name: /Sunday 927/ }).click();
    await memberBPanel.getByRole("button", { name: "Save my choice" }).click();
    await expect(memberBPanel.getByText("2 voted")).toBeVisible({ timeout: 15000 });
    await expect(optionCount(memberBPanel, "Saturday 927")).toHaveText("1");
    await expect(optionCount(memberBPanel, "Sunday 927")).toHaveText("1");
    console.log("round 927: member B voted Sunday (2 voted, Saturday 1, Sunday 1)");
    // Member A changes the vote to Sunday and saves again.
    await memberAPanel.getByRole("button", { name: /Sunday 927/ }).click();
    await memberAPanel.getByRole("button", { name: "Save my choice" }).click();
    await expect(memberAPanel.getByText("2 voted")).toBeVisible({ timeout: 15000 });
    await expect(optionCount(memberAPanel, "Saturday 927")).toHaveText("0");
    await expect(optionCount(memberAPanel, "Sunday 927")).toHaveText("2");
    console.log("round 927: member A changed vote to Sunday (still 2 voted, Saturday 0, Sunday 2)");
    // Owner reloads and sees the same counts.
    await owner.reload();
    await expect(owner.locator("header").getByText("Vote 927 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanelAfter = await openVotePanel(owner);
    await expect(ownerPanelAfter.getByText("VOTE 927: weekend plan?")).toBeVisible({ timeout: 30000 });
    await expect(ownerPanelAfter.getByText("2 voted")).toBeVisible({ timeout: 15000 });
    await expect(optionCount(ownerPanelAfter, "Saturday 927")).toHaveText("0");
    await expect(optionCount(ownerPanelAfter, "Sunday 927")).toHaveText("2");
    console.log("round 927: owner sees moved vote after reload (2 voted, Saturday 0, Sunday 2)");
    // Member B reloads and sees the same counts (own vote untouched).
    await memberB.reload();
    await expect(memberB.locator("header").getByText("Vote 927 Room")).toBeVisible({ timeout: 30000 });
    const memberBPanelAfter = await openVotePanel(memberB);
    await expect(memberBPanelAfter.getByText("VOTE 927: weekend plan?")).toBeVisible({ timeout: 30000 });
    await expect(memberBPanelAfter.getByText("2 voted")).toBeVisible({ timeout: 15000 });
    await expect(optionCount(memberBPanelAfter, "Saturday 927")).toHaveText("0");
    await expect(optionCount(memberBPanelAfter, "Sunday 927")).toHaveText("2");
    console.log("round 927: member B sees moved vote after reload (2 voted, Saturday 0, Sunday 2)");
    const scrollWidthB = await memberB.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 927: member B scrollWidth=${scrollWidthB}`);
    expect(scrollWidthB, "member B page scrollWidth").toBeLessThanOrEqual(390);
    const scrollWidthA = await memberA.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 927: member A scrollWidth=${scrollWidthA}`);
    expect(scrollWidthA, "member A page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 927: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberACtx.close();
    await memberBCtx.close();
  }
});

test("a vote's results persist across reloads and for a member who joins after voting at 390px (round 928)", async ({ browser }: { browser: Browser }) => {
  // Round 928: FUNCTIONAL-FLOW PROBE #64 — the poll results
  // persistence chain at 390px. The owner starts a two-option
  // vote; member A votes Saturday and member B votes Sunday (2
  // voted, Saturday 1, Sunday 1). Every existing side reloads and
  // must see the same counts. Then a NEW member C joins the room
  // after the vote is already cast and must see the same poll with
  // the same counts (the result predates their membership), and
  // C's own vote must then count too.
  // (Rounds 914/926/927 covered first-vote, re-vote and multi-
  // member re-vote sync; this round covers persistence across
  // reloads and late joiners. Vote panel lives behind the Room
  // info drawer at 390px — round 902 pattern; the option button's
  // last span is its vote count — page.tsx:3419-3448.)
  // Four contexts and six reloads make this the slowest poll probe
  // yet, so the timeout is 300s (927's 180s was not enough once a
  // stuck click ate the budget).
  test.setTimeout(300_000);
  const unique = Date.now();
  const memberAEmail = `r928-vote-membera-${unique}@example.com`;
  const memberBEmail = `r928-vote-memberb-${unique}@example.com`;
  const memberCEmail = `r928-vote-memberc-${unique}@example.com`;
  const memberACtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const memberBCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const memberCCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const memberA = await memberACtx.newPage();
  const memberB = await memberBCtx.newPage();
  const memberC = await memberCCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const openVotePanel = async (pg: Page) => {
    await pg.getByRole("button", { name: "Room info" }).click();
    await expect(pg.locator(".context")).toHaveCount(1);
    await pg.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    await expect(pg.getByPlaceholder("What should we choose?")).toBeVisible({ timeout: 15000 });
    return pg.locator(".context");
  };
  const optionCount = (panel: Locator, label: string) =>
    panel.getByRole("button", { name: new RegExp(label) }).locator("span").last();
  const assertCounts = async (panel: Locator, total: string, sat: string, sun: string) => {
    await expect(panel.getByText(total)).toBeVisible({ timeout: 15000 });
    await expect(optionCount(panel, "Saturday 928")).toHaveText(sat);
    await expect(optionCount(panel, "Sunday 928")).toHaveText(sun);
  };
  const inviteMember = async (pg: Page, email: string) => {
    // The owner page may have the Room info drawer open (from a
    // previous openVotePanel); the drawer overlay covers the header
    // and the "Invite people" click never becomes actionable.
    // Reload first so the drawer is closed and the header is
    // clickable again.
    await owner.reload();
    await expect(owner.locator("header").getByText("Vote 928 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(email);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await pg.goto(inviteUrl!);
    await expect(pg.locator("header").getByText("Vote 928 Room")).toBeVisible();
  };
  try {
    await registerMobile(owner, "Vote 928 Owner", `r928-vote-owner-${unique}@example.com`);
    await registerMobile(memberA, "Vote 928 Member A", memberAEmail);
    await registerMobile(memberB, "Vote 928 Member B", memberBEmail);
    await registerMobile(memberC, "Vote 928 Member C", memberCEmail);
    await createRoom(owner, "Vote 928 Room");
    await inviteMember(memberA, memberAEmail);
    console.log("round 928: member A joined");
    await inviteMember(memberB, memberBEmail);
    console.log("round 928: member B joined");
    // Owner starts a two-option vote.
    const ownerPanel = await openVotePanel(owner);
    await owner.getByPlaceholder("What should we choose?").fill("VOTE 928: weekend plan?");
    await owner.getByPlaceholder(/One option per line/).fill("Saturday 928\nSunday 928");
    await ownerPanel.getByRole("button", { name: "Start a vote" }).click();
    await expect(ownerPanel.getByText("VOTE 928: weekend plan?")).toBeVisible({ timeout: 15000 });
    await expect(ownerPanel.getByText("0 voted")).toBeVisible({ timeout: 15000 });
    console.log("round 928: owner started the vote (0 voted)");
    // Member A votes Saturday, member B votes Sunday.
    await memberA.reload();
    await expect(memberA.locator("header").getByText("Vote 928 Room")).toBeVisible({ timeout: 30000 });
    const memberAPanel = await openVotePanel(memberA);
    await expect(memberAPanel.getByText("VOTE 928: weekend plan?")).toBeVisible({ timeout: 30000 });
    await memberAPanel.getByRole("button", { name: /Saturday 928/ }).click();
    await memberAPanel.getByRole("button", { name: "Save my choice" }).click();
    await expect(memberAPanel.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    console.log("round 928: member A voted Saturday (1 voted)");
    await memberB.reload();
    await expect(memberB.locator("header").getByText("Vote 928 Room")).toBeVisible({ timeout: 30000 });
    const memberBPanel = await openVotePanel(memberB);
    await expect(memberBPanel.getByText("VOTE 928: weekend plan?")).toBeVisible({ timeout: 30000 });
    await memberBPanel.getByRole("button", { name: /Sunday 928/ }).click();
    await memberBPanel.getByRole("button", { name: "Save my choice" }).click();
    await assertCounts(memberBPanel, "2 voted", "1", "1");
    console.log("round 928: member B voted Sunday (2 voted, Saturday 1, Sunday 1)");
    // Every existing side reloads and must see the same counts.
    await owner.reload();
    await expect(owner.locator("header").getByText("Vote 928 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanelAfter = await openVotePanel(owner);
    await expect(ownerPanelAfter.getByText("VOTE 928: weekend plan?")).toBeVisible({ timeout: 30000 });
    await assertCounts(ownerPanelAfter, "2 voted", "1", "1");
    console.log("round 928: owner sees same counts after reload (2 voted, Saturday 1, Sunday 1)");
    await memberA.reload();
    await expect(memberA.locator("header").getByText("Vote 928 Room")).toBeVisible({ timeout: 30000 });
    const memberAPanelAfter = await openVotePanel(memberA);
    await expect(memberAPanelAfter.getByText("VOTE 928: weekend plan?")).toBeVisible({ timeout: 30000 });
    await assertCounts(memberAPanelAfter, "2 voted", "1", "1");
    console.log("round 928: member A sees same counts after reload (2 voted, Saturday 1, Sunday 1)");
    await memberB.reload();
    await expect(memberB.locator("header").getByText("Vote 928 Room")).toBeVisible({ timeout: 30000 });
    const memberBPanelAfter = await openVotePanel(memberB);
    await expect(memberBPanelAfter.getByText("VOTE 928: weekend plan?")).toBeVisible({ timeout: 30000 });
    await assertCounts(memberBPanelAfter, "2 voted", "1", "1");
    console.log("round 928: member B sees same counts after reload (2 voted, Saturday 1, Sunday 1)");
    // A new member joins AFTER the vote and must see the same poll
    // with the same counts (result predates their membership).
    await inviteMember(memberC, memberCEmail);
    console.log("round 928: member C joined after voting");
    const memberCPanel = await openVotePanel(memberC);
    await expect(memberCPanel.getByText("VOTE 928: weekend plan?")).toBeVisible({ timeout: 30000 });
    await assertCounts(memberCPanel, "2 voted", "1", "1");
    console.log("round 928: late-joining member C sees the same counts (2 voted, Saturday 1, Sunday 1)");
    // C's own vote counts too, and the owner sees it after reload.
    await memberCPanel.getByRole("button", { name: /Sunday 928/ }).click();
    await memberCPanel.getByRole("button", { name: "Save my choice" }).click();
    await assertCounts(memberCPanel, "3 voted", "1", "2");
    console.log("round 928: member C voted Sunday (3 voted, Saturday 1, Sunday 2)");
    await owner.reload();
    await expect(owner.locator("header").getByText("Vote 928 Room")).toBeVisible({ timeout: 30000 });
    const ownerPanelFinal = await openVotePanel(owner);
    await expect(ownerPanelFinal.getByText("VOTE 928: weekend plan?")).toBeVisible({ timeout: 30000 });
    await assertCounts(ownerPanelFinal, "3 voted", "1", "2");
    console.log("round 928: owner sees C's vote after reload (3 voted, Saturday 1, Sunday 2)");
    const scrollWidthC = await memberC.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 928: member C scrollWidth=${scrollWidthC}`);
    expect(scrollWidthC, "member C page scrollWidth").toBeLessThanOrEqual(390);
    const scrollWidthB = await memberB.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 928: member B scrollWidth=${scrollWidthB}`);
    expect(scrollWidthB, "member B page scrollWidth").toBeLessThanOrEqual(390);
    const scrollWidthA = await memberA.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 928: member A scrollWidth=${scrollWidthA}`);
    expect(scrollWidthA, "member A page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 928: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberACtx.close();
    await memberBCtx.close();
    await memberCCtx.close();
  }
});

test("unpinning a message removes it from the member's Highlights panel at 390px (round 929)", async ({ browser }: { browser: Browser }) => {
  // Round 929: FUNCTIONAL-FLOW PROBE #65 — the unpin sync chain at
  // 390px. Round 906 covered pin-to-Highlights; this round covers the
  // reverse: the owner pins a message, the member sees it in
  // Highlights after a reload, the owner then unpins it (More actions
  // → Unpin message), and after another reload the member no longer
  // sees it in Highlights — while the message itself stays in the
  // room on both sides.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r929-unpin-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Unpin 929 Owner", `r929-unpin-owner-${unique}@example.com`);
    await registerMobile(member, "Unpin 929 Member", memberEmail);
    await createRoom(owner, "Unpin 929 Room");
    // Invite + join.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Unpin 929 Room")).toBeVisible();
    console.log("round 929: member joined");
    // Owner sends two messages and pins only the target.
    await sendMessage(owner, "UNPIN 929 TARGET: the message that will be pinned then unpinned");
    await sendMessage(owner, "PLAIN 929: the message that stays unpinned");
    const targetArticle = owner.locator("article[data-message-id]").filter({ hasText: "UNPIN 929 TARGET" }).first();
    await targetArticle.hover();
    await targetArticle.getByRole("button", { name: "More actions" }).click();
    await targetArticle.getByRole("button", { name: "Pin message" }).click();
    console.log("round 929: owner pinned the target message");
    // Member reloads and opens Highlights: pinned inside, plain out.
    await member.reload();
    await expect(member.locator("header").getByText("Unpin 929 Room")).toBeVisible({ timeout: 30000 });
    await member.getByRole("button", { name: "Highlights", exact: true }).click();
    const highlights = member.locator(".floating-panel");
    await expect(highlights.getByText("UNPIN 929 TARGET", { exact: false })).toBeVisible({ timeout: 30000 });
    await expect(highlights.getByText("PLAIN 929", { exact: false })).toHaveCount(0);
    console.log("round 929: member sees the pinned message in Highlights, unpinned absent");
    // Owner unpins the target message.
    const targetAgain = owner.locator("article[data-message-id]").filter({ hasText: "UNPIN 929 TARGET" }).first();
    await targetAgain.hover();
    await targetAgain.getByRole("button", { name: "More actions" }).click();
    await targetAgain.getByRole("button", { name: "Unpin message" }).click();
    console.log("round 929: owner unpinned the target message");
    // Member reloads: Highlights no longer lists the target, but the
    // message itself is still in the room.
    await member.reload();
    await expect(member.locator("header").getByText("Unpin 929 Room")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("article[data-message-id]").filter({ hasText: "UNPIN 929 TARGET" }).first()).toBeVisible({ timeout: 30000 });
    await member.getByRole("button", { name: "Highlights", exact: true }).click();
    const highlightsAfter = member.locator(".floating-panel");
    await expect(highlightsAfter.getByText("UNPIN 929 TARGET", { exact: false })).toHaveCount(0);
    console.log("round 929: member no longer sees the target in Highlights, message still in room");
    // Owner reloads: Highlights likewise empty of the target.
    await owner.reload();
    await expect(owner.locator("header").getByText("Unpin 929 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Highlights", exact: true }).click();
    const ownerHighlights = owner.locator(".floating-panel");
    await expect(ownerHighlights.getByText("UNPIN 929 TARGET", { exact: false })).toHaveCount(0);
    console.log("round 929: owner also no longer sees the target in Highlights");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 929: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 929: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("an unread badge appears on the room row in the room list and clears after reading at 390px (round 930)", async ({ browser }: { browser: Browser }) => {
  // Round 930: FUNCTIONAL-FLOW PROBE #66 — the room-list unread
  // badge sync chain at 390px. The member sends a message while the
  // owner sits at the room list: the 10s groups poll then shows
  // a "1" badge on the room row (page.tsx:1749-1753,
  // g.unread_count; poll at page.tsx:540). The owner opens the
  // room, reads to the bottom (mark-read), goes back to the list,
  // and the badge is gone. No earlier round probed the list badge
  // (only vote badges); the WS "message" handler does NOT bump
  // groups[].unread_count (page.tsx:864-867), so the badge only
  // appears once groups are re-fetched — the poll does that, no
  // reload needed (and a reload would enter the room and mark it
  // read first, since no read marker exists yet).
  // At 390px the in-room sidebar is 0x0, so the list is reached via
  // "Back to rooms" (round 920 pattern).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r930-unread-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const roomRow = (pg: Page) =>
    pg.locator("aside .room-list").getByRole("button", { name: /Unread 930 Room/ });
  const goToList = async (pg: Page) => {
    const back = pg.getByRole("button", { name: "Back to rooms" });
    if (await back.count()) await back.click();
    await expect(roomRow(pg)).toBeVisible({ timeout: 15000 });
  };
  try {
    await registerMobile(owner, "Unread 930 Owner", `r930-unread-owner-${unique}@example.com`);
    await registerMobile(member, "Unread 930 Member", memberEmail);
    await createRoom(owner, "Unread 930 Room");
    // Invite the member (reload first so no Room info drawer can
    // block the header "Invite people" button — round 928 lesson).
    await owner.reload();
    await expect(owner.locator("header").getByText("Unread 930 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Unread 930 Room")).toBeVisible();
    console.log("round 930: member joined");
    // Owner goes to the room list: no badge yet.
    await goToList(owner);
    await expect(roomRow(owner).getByText("1", { exact: true })).toHaveCount(0);
    console.log("round 930: owner at room list, no unread badge yet");
    // Member sends a message while the owner sits at the list.
    await sendMessage(member, "UNREAD 930 TARGET: a message sent while the owner is at the room list");
    console.log("round 930: member sent the target message");
    // The badge appears via the 10s groups poll (page.tsx:540):
    // the WS "message" handler does not bump unread_count, so no
    // reload is needed here — and a reload must NOT happen, because
    // reloading restores the room view and the entry jump marks the
    // room read (no read marker yet → start-at-bottom branch), which
    // would clear the badge before the list ever shows it.
    await expect(roomRow(owner).getByText("1", { exact: true })).toBeVisible({ timeout: 30000 });
    console.log("round 930: room row shows unread badge 1 via the groups poll");
    // Owner opens the room, reads to the bottom (mark-read), then
    // goes back to the list: the badge must be gone.
    await roomRow(owner).click();
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "UNREAD 930 TARGET" }).first()).toBeVisible({ timeout: 30000 });
    await owner.locator(".scroll").first().evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await owner.waitForTimeout(2000);
    await goToList(owner);
    await expect(roomRow(owner).getByText("1", { exact: true })).toHaveCount(0, { timeout: 30000 });
    console.log("round 930: badge cleared after reading");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 930: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 930: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("re-entering a room jumps to the first unread message with a divider at 390px (round 931)", async ({ browser }: { browser: Browser }) => {
  // Round 931: FUNCTIONAL-FLOW PROBE #67 — the re-entry jump to the
  // first unread message at 390px. The owner reads an old message
  // (read marker set), leaves to the room list, the member sends 20
  // fresh messages, and the owner re-enters: the entry jump lands on
  // the first unread message with a "[data-unread-divider]" ("20 new
  // messages"), the scroll gap stays large, and "Latest messages"
  // jumps to the bottom and clears the divider (page.tsx:741-755,
  // catchUp at page.tsx:607). Round 930 probed only the list badge;
  // the 1280px jump itself is covered by unread-and-stick.spec.ts,
  // this round is the 390px two-sided variant (in-room sidebar is
  // 0x0, so the list is reached via "Back to rooms", round 920
  // pattern). 20 messages (not 12) so the jump gap clears 200px in
  // the taller 390x844 viewport.
  test.setTimeout(300_000);
  const unique = Date.now();
  const memberEmail = `r931-unread-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const roomRow = (pg: Page) =>
    pg.locator("aside .room-list").getByRole("button", { name: /Unread 931 Room/ });
  const goToList = async (pg: Page) => {
    const back = pg.getByRole("button", { name: "Back to rooms" });
    if (await back.count()) await back.click();
    await expect(roomRow(pg)).toBeVisible({ timeout: 15000 });
  };
  const scrollMetrics = async (pg: Page) =>
    pg.evaluate(() => {
      const area = [...document.querySelectorAll(".scroll")].find((el) => el.querySelector("article[data-message-id]")) as HTMLElement | undefined;
      if (!area) return null;
      return { scrollTop: area.scrollTop, scrollHeight: area.scrollHeight, clientHeight: area.clientHeight, gap: area.scrollHeight - area.scrollTop - area.clientHeight };
    });
  try {
    await registerMobile(owner, "Unread 931 Owner", `r931-unread-owner-${unique}@example.com`);
    await registerMobile(member, "Unread 931 Member", memberEmail);
    await createRoom(owner, "Unread 931 Room");
    // Owner sends one old message and stays at the bottom so the
    // read marker is set (entry jump needs it — round 930 lesson:
    // with no read marker the entry takes the start-at-bottom
    // branch and mark-reads everything first).
    await sendMessage(owner, "old message read before the member speaks");
    console.log("round 931: owner sent the old message (read marker set)");
    // Invite the member (reload first so no Room info drawer can
    // block the header "Invite people" button — round 928 lesson).
    await owner.reload();
    await expect(owner.locator("header").getByText("Unread 931 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Unread 931 Room")).toBeVisible();
    console.log("round 931: member joined");
    // Owner leaves to the room list; the member sends 20 fresh
    // messages while the owner is away.
    await goToList(owner);
    for (let i = 1; i <= 20; i++) await sendMessage(member, `fresh931 ${i}`);
    console.log("round 931: member sent 20 fresh messages while owner is at the list");
    // Owner re-enters from the list: lands on the first unread
    // message with the divider, not at the bottom.
    await roomRow(owner).click();
    const divider = owner.locator("[data-unread-divider]");
    await expect(divider).toBeVisible({ timeout: 30000 });
    await expect(divider).toContainText("20 new messages");
    await expect(owner.locator("article[data-message-id]").filter({ hasText: "fresh931 1" }).first()).toBeVisible();
    const jumped = await scrollMetrics(owner);
    console.log(`round 931: after re-entry gap=${jumped?.gap}`);
    expect(jumped).not.toBeNull();
    expect(jumped!.gap).toBeGreaterThan(200);
    await expect(owner.getByRole("button", { name: "Latest messages" })).toBeVisible();
    console.log("round 931: divider shows 20 new messages, jumped to first unread");
    // Jumping to latest clears the divider.
    await owner.getByRole("button", { name: "Latest messages" }).click();
    await expect.poll(async () => (await scrollMetrics(owner))!.gap).toBeLessThan(120);
    await expect(divider).toHaveCount(0);
    console.log("round 931: latest-messages jump cleared the divider");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 931: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 931: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("own messages flip from Sent to Seen once the other side reads them at 390px (round 932)", async ({ browser }: { browser: Browser }) => {
  // Round 932: FUNCTIONAL-FLOW PROBE #68 — read receipts at 390px.
  // The owner sends a message; the member's view marks it visible
  // (IntersectionObserver >= 0.6, POST /groups/{gid}/messages/read,
  // page.tsx:523-536), and the owner's 2s in-room refresh fetches
  // /groups/{gid}/read-receipts (page.tsx:636) so the own message
  // flips from ✓ ("Sent") to ✓✓ ("Seen", page.tsx:2542). Control:
  // while the member sits at the room list, a second owner message
  // stays "Sent"; once the member re-enters and the message becomes
  // visible it flips to "Seen". No earlier round probed receipts
  // (930/931 only covered the unread badge and the re-entry jump).
  test.setTimeout(300_000);
  const unique = Date.now();
  const memberEmail = `r932-read-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  const roomRow = (pg: Page) =>
    pg.locator("aside .room-list").getByRole("button", { name: /Read 932 Room/ });
  const goToList = async (pg: Page) => {
    const back = pg.getByRole("button", { name: "Back to rooms" });
    if (await back.count()) await back.click();
    await expect(roomRow(pg)).toBeVisible({ timeout: 15000 });
  };
  const ownMark = (pg: Page, text: string, title: string) =>
    pg.locator("article[data-message-id]").filter({ hasText: text }).first().locator(`span[title="${title}"]`);
  try {
    await registerMobile(owner, "Read 932 Owner", `r932-read-owner-${unique}@example.com`);
    await registerMobile(member, "Read 932 Member", memberEmail);
    await createRoom(owner, "Read 932 Room");
    // Invite the member (reload first so no Room info drawer can
    // block the header "Invite people" button — round 928 lesson).
    await owner.reload();
    await expect(owner.locator("header").getByText("Read 932 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Read 932 Room")).toBeVisible();
    console.log("round 932: member joined");
    // The member is in the room, so the owner's message becomes
    // visible there, is marked read, and flips to Seen on the
    // owner's side (2s refresh fetches the receipts).
    await sendMessage(owner, "READ 932 FIRST");
    await expect(ownMark(owner, "READ 932 FIRST", "Seen")).toBeVisible({ timeout: 30000 });
    console.log("round 932: first message flipped to Seen after the member read it");
    // Control: the member leaves to the room list, the owner sends
    // a second message, and it must stay Sent while nobody views it.
    await goToList(member);
    await sendMessage(owner, "READ 932 SECOND");
    await expect(ownMark(owner, "READ 932 SECOND", "Sent")).toBeVisible({ timeout: 15000 });
    await owner.waitForTimeout(6000);
    await expect(ownMark(owner, "READ 932 SECOND", "Seen")).toHaveCount(0);
    console.log("round 932: second message stayed Sent while the member was away");
    // The member re-enters; the second message becomes visible, is
    // marked read, and flips to Seen on the owner's side.
    await roomRow(member).click();
    await expect(member.locator("article[data-message-id]").filter({ hasText: "READ 932 SECOND" }).first()).toBeVisible({ timeout: 30000 });
    await expect(ownMark(owner, "READ 932 SECOND", "Seen")).toBeVisible({ timeout: 30000 });
    console.log("round 932: second message flipped to Seen after the member re-entered");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 932: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 932: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("marking all notifications read clears the unread badge and persists at 390px (round 933)", async ({ browser }: { browser: Browser }) => {
  // Round 933: FUNCTIONAL-FLOW PROBE #69 — mark-all-read at 390px.
  // The member @-mentions the owner (plain-text "@<display name>";
  // create_message_notifications inserts a "mention" row for the
  // recipient, main.py:241-258), so the owner's bell gains a badge
  // and the panel shows an unread item (.notification-unread,
  // page.tsx:1885). The owner clicks "Mark all read" (POST
  // /notifications/read-all, main.py:895) and the unread styling
  // must clear at once and stay cleared after a reload. 890 only
  // probed the preference toggles gating inbox creation, never the
  // read-all flow; no earlier round probed it.
  test.setTimeout(300_000);
  const unique = Date.now();
  const memberEmail = `r933-notif-member-${unique}@example.com`;
  const memberCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ownerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const member = await memberCtx.newPage();
  const owner = await ownerCtx.newPage();
  const registerMobile = async (pg: Page, name: string, email: string) => {
    await pg.goto("/");
    await pg.getByRole("button", { name: "Need an account? Register" }).click();
    await pg.getByPlaceholder("Display name").fill(name);
    await pg.getByPlaceholder("Email").fill(email);
    await pg.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await pg.getByRole("checkbox").check();
    await pg.getByRole("button", { name: "Create account" }).click();
    await expect(pg.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  };
  try {
    await registerMobile(owner, "Mark All Read 933 Owner", `r933-notif-owner-${unique}@example.com`);
    await registerMobile(member, "Mark All Read 933 Member", memberEmail);
    await createRoom(owner, "Mark All Read 933 Room");
    // Invite the member (reload first so no Room info drawer can
    // block the header "Invite people" button — round 928 lesson).
    await owner.reload();
    await expect(owner.locator("header").getByText("Mark All Read 933 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByPlaceholder("Their email")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Mark All Read 933 Room")).toBeVisible();
    console.log("round 933: member joined");
    // The member @-mentions the owner; the server inserts a
    // "mention" notification for the owner only.
    await member.getByPlaceholder(/Share a thought/).fill("@Mark All Read 933 Owner NOTIFY 933 TARGET please read this mention");
    await member.getByRole("button", { name: "Send", exact: true }).click();
    await expect(member.locator("article[data-message-id]").filter({ hasText: "NOTIFY 933 TARGET" }).first()).toBeVisible();
    console.log("round 933: mention sent");
    // The owner's bell (15s notification poll) gains a badge.
    await owner.reload();
    await expect(owner.locator("header").getByText("Mark All Read 933 Room")).toBeVisible({ timeout: 30000 });
    const bell = owner.getByRole("button", { name: "Notifications" });
    await expect(bell).toBeVisible();
    await expect(bell).toContainText("1", { timeout: 30000 });
    await bell.click();
    const panel = owner.locator(".floating-panel").first();
    await expect(panel).toBeVisible();
    const item = panel.locator("button").filter({ hasText: "mentioned you" }).first();
    await expect(item).toBeVisible({ timeout: 30000 });
    await expect(item).toContainText("NOTIFY 933 TARGET");
    await expect(item).toHaveClass(/notification-unread/);
    console.log("round 933: unread mention item in the panel");
    // Mark all read: the unread styling must clear at once and
    // the bell badge must drop.
    await owner.getByRole("button", { name: "Mark all read", exact: true }).click();
    await expect(panel.locator(".notification-unread")).toHaveCount(0, { timeout: 15000 });
    await expect(bell).not.toContainText("1", { timeout: 15000 });
    console.log("round 933: mark all read cleared the unread item and badge");
    // Reload: the item is still listed but stays read.
    await owner.reload();
    await expect(owner.locator("header").getByText("Mark All Read 933 Room")).toBeVisible({ timeout: 30000 });
    const bell2 = owner.getByRole("button", { name: "Notifications" });
    await expect(bell2).toBeVisible();
    await bell2.click();
    const panel2 = owner.locator(".floating-panel").first();
    await expect(panel2).toBeVisible();
    await expect(panel2.locator("button").filter({ hasText: "mentioned you" }).first()).toContainText("NOTIFY 933 TARGET", { timeout: 30000 });
    await expect(panel2.locator(".notification-unread")).toHaveCount(0, { timeout: 15000 });
    console.log("round 933: item stayed read after reload");
    const scrollWidth = await member.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 933: member scrollWidth=${scrollWidth}`);
    expect(scrollWidth, "member page scrollWidth").toBeLessThanOrEqual(390);
    const ownerScrollWidth = await owner.evaluate(() => document.documentElement.scrollWidth);
    console.log(`round 933: owner scrollWidth=${ownerScrollWidth}`);
    expect(ownerScrollWidth, "owner page scrollWidth").toBeLessThanOrEqual(390);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});
