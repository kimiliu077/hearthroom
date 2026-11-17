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
