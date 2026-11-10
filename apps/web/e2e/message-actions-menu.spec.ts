import { devices, expect, test } from "@playwright/test";

test("message actions show Reply, reactions and a More menu instead of a long row", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Menu Tester");
  await page.getByPlaceholder("Email").fill(`menu-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();

  const article = page.locator("article[data-message-id]").first();
  await expect(article).toBeVisible();
  await article.hover();
  // The row itself stays short: Reply, the five quick reactions, and ⋯.
  await expect(article.getByRole("button", { name: "Reply" })).toBeVisible();
  await expect(article.getByRole("button", { name: "React 👍" })).toBeVisible();
  await expect(article.getByRole("button", { name: "More actions" })).toBeVisible();
  // Everything else lives behind the menu until it is opened.
  await expect(article.getByRole("button", { name: /Remember/ })).toHaveCount(0);
  await expect(article.getByRole("button", { name: "Translate" })).toHaveCount(0);

  await article.getByRole("button", { name: "More actions" }).click();
  await expect(article.getByRole("menu")).toBeVisible();
  await expect(article.getByRole("button", { name: /Remember/ })).toBeVisible();
  // The demo room's helpers are mock-only, so Translate is not offered
  // here at all (it could never work and only produced an error banner).
  await expect(article.getByRole("button", { name: "Translate" })).toHaveCount(0);
  await expect(article.getByRole("button", { name: /Share message link/ })).toBeVisible();

  // Escape closes the menu again.
  await page.keyboard.press("Escape");
  await expect(article.getByRole("menu")).toHaveCount(0);
});

test("message actions show a short row and the More menu fits at 390px (round 139)", async ({ browser }) => {
  // Round 139: the desktop row/menu check re-checked at 390px, where
  // the message bubble is narrower and the ⋯ menu must stay inside the
  // viewport. Real room (not demo): hover reveals the row (round 107).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu Narrow Tester");
    await page.getByPlaceholder("Email").fill(`r139-menu-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Menu Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu Narrow Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Menu check message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Menu check message" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    await expect(article.getByRole("button", { name: "Reply" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 👍" })).toBeVisible();
    await expect(article.getByRole("button", { name: "More actions" })).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toHaveCount(0);
    await article.getByRole("button", { name: "More actions" }).click();
    const menu = article.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toBeVisible();
    await expect(article.getByRole("button", { name: /Share message link/ })).toBeVisible();
    const viewport = page.viewportSize()!;
    const menuBox = await menu.boundingBox();
    expect(menuBox, "message actions menu box").toBeTruthy();
    expect(menuBox!.x, "menu left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(viewport.width);
    await page.keyboard.press("Escape");
    await expect(article.getByRole("menu")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
