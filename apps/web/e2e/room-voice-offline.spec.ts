import { devices, expect, test, type Page } from "@playwright/test";

// Offline room voice notes (round 10 round 32): recording while
// offline queues the take locally (base64 audio in localStorage) and
// sends it on reconnect. DM offline voice was covered in round 4;
// the room path had no spec. A fake media device stands in for a
// microphone, same as dm-voice.spec.ts.
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

async function register(page: Page, name: string, email: string) {
  await page.goto("/");
  await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
  if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
    await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
  }
  await expect(page.getByPlaceholder("Display name")).toBeVisible();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email);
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

test("an offline room voice take is queued and sent on reconnect (round 10 round 32)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Offline Voice Owner", `r32-voice-${Date.now()}@example.com`);
  await createRoom(page, "Offline Voice Room");
  await page.context().setOffline(true);
  const mic = page.locator('button[title="Record voice"]');
  await mic.click();
  await expect(page.locator(".recording-active")).toHaveCount(1);
  await page.waitForTimeout(2500);
  await mic.click();
  // The take is queued locally with its audio, not lost.
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length), { timeout: 15000 }).toBe(1);
  const queued = await page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
  expect(queued[0].voice?.dataUrl).toMatch(/^data:audio/);
  await page.context().setOffline(false);
  await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("button", { name: "Play voice note" })).toBeVisible();
});

test("an offline room voice take is queued and sent on reconnect at 320px (round 125)", async ({ browser }) => {
  // Round 125: the round-32 flow re-checked at 320px, where the
  // composer row is narrower and the mic button must still record
  // offline, queue the take and send it on reconnect. The welcome
  // hero is hidden at phone widths (round 46), so the landing signal
  // is the sidebar "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Offline Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r125-voice-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Offline Narrow Voice Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Offline Narrow Voice Room")).toBeVisible();
    await page.context().setOffline(true);
    const mic = page.locator('button[title="Record voice"]');
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    // The take is queued locally with its audio, not lost.
    await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length), { timeout: 15000 }).toBe(1);
    const queued = await page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued[0].voice?.dataUrl).toMatch(/^data:audio/);
    await page.context().setOffline(false);
    await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("an offline room voice take is queued and sent on reconnect at 390px (round 129)", async ({ browser }) => {
  // Round 129: the round-32 flow re-checked at 390px, where the
  // composer row is narrower and the mic button must still record
  // offline, queue the take and send it on reconnect.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Offline Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r129-voice-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Offline Narrow Voice Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Offline Narrow Voice Room")).toBeVisible();
    await page.context().setOffline(true);
    const mic = page.locator('button[title="Record voice"]');
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    // The take is queued locally with its audio, not lost.
    await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length), { timeout: 15000 }).toBe(1);
    const queued = await page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued[0].voice?.dataUrl).toMatch(/^data:audio/);
    await page.context().setOffline(false);
    await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});
