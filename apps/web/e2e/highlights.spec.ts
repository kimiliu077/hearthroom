import { devices, expect, test, type Page } from "@playwright/test";

// Room highlights (round 10 round 23): the Highlights panel lists
// pinned messages and messages saved by me, with empty states, and
// clicking an item jumps to it. No spec covered this flow before
// (round 9 round 1 only fixed its scroll race).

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
  // The welcome hero is hidden by CSS at phone widths, so the landing
  // signal is the sidebar's "New room" button (round 46).
  await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: Page, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

async function sendMessage(page: Page, text: string) {
  await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("article[data-message-id]", { hasText: text })).toBeVisible({ timeout: 15000 });
}

async function menuAction(page: Page, text: string, action: RegExp) {
  const article = page.locator("article[data-message-id]", { hasText: text });
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await expect(article.getByRole("menu")).toBeVisible();
  await article.getByRole("button", { name: action }).click();
}

test("pinned and saved messages show in Highlights and jump back (round 10 round 23)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Highlight Owner", `r23-hl-${Date.now()}@example.com`);
  await createRoom(page, "Highlights Room");
  await sendMessage(page, "Pin this highlight");
  await sendMessage(page, "Save this highlight");
  await menuAction(page, "Pin this highlight", /Pin message/);
  await expect(page.locator("article[data-message-id]", { hasText: "Pin this highlight" }).getByText("📌")).toBeVisible({ timeout: 15000 });
  await menuAction(page, "Save this highlight", /Save message/);
  await page.getByRole("button", { name: "Highlights", exact: true }).click();
  const panel = page.locator(".floating-panel");
  await expect(panel.getByText("Pin this highlight")).toBeVisible({ timeout: 15000 });
  await expect(panel.getByText("Save this highlight")).toBeVisible();
  await panel.getByText("Pin this highlight").click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator("article[data-message-id]", { hasText: "Pin this highlight" })).toBeVisible();
  // Unpinning empties the Pinned section while Saved keeps its item.
  await menuAction(page, "Pin this highlight", /Unpin message/);
  await page.getByRole("button", { name: "Highlights", exact: true }).click();
  await expect(panel.getByText("No pinned messages yet")).toBeVisible({ timeout: 15000 });
  await expect(panel.getByText("Save this highlight")).toBeVisible();
});

test("the Highlights panel fits at 390px (round 55)", async ({ browser }) => {
  // Round 55: the panel is fixed right-4 top-20 with
  // w-[min(24rem,calc(100vw-2rem))]; at 390px it must stay inside the
  // viewport and its items must stay clickable.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlight Mobile", `r55-hl-${Date.now()}@example.com`);
    await createRoom(page, "Highlights Mobile Room");
    await sendMessage(page, "Pin this mobile highlight");
    await sendMessage(page, "Save this mobile highlight");
    await menuAction(page, "Pin this mobile highlight", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this mobile highlight" }).getByText("📌")).toBeVisible({ timeout: 15000 });
    await menuAction(page, "Save this mobile highlight", /Save message/);
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel.getByText("Pin this mobile highlight")).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const box = await panel.boundingBox();
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByText("Pin this mobile highlight").click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this mobile highlight" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel fits at 320px (round 75)", async ({ browser }) => {
  // Round 75: the round-55 panel test re-checked at 320px, where the
  // panel is w-[min(24rem,calc(100vw-2rem))] = 288px wide.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlight Narrow", `r75-hl-${Date.now()}@example.com`);
    await createRoom(page, "Highlights Narrow Room");
    await sendMessage(page, "Pin this narrow highlight");
    await sendMessage(page, "Save this narrow highlight");
    await menuAction(page, "Pin this narrow highlight", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this narrow highlight" }).getByText("📌")).toBeVisible({ timeout: 15000 });
    await menuAction(page, "Save this narrow highlight", /Save message/);
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel.getByText("Pin this narrow highlight")).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const box = await panel.boundingBox();
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByText("Pin this narrow highlight").click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this narrow highlight" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});
