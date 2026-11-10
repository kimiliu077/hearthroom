import { devices, expect, test, type Page } from "@playwright/test";

// Message reactions (round 10 round 24): the five quick reaction
// buttons toggle a reaction on the message and the count chip shows
// under it. No spec covered this flow before.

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

test("reactions toggle on and off with a count chip (round 10 round 24)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Reaction Owner", `r24-react-${Date.now()}@example.com`);
  await createRoom(page, "Reaction Room");
  await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("React to this");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const article = page.locator("article[data-message-id]", { hasText: "React to this" });
  await expect(article).toBeVisible({ timeout: 15000 });
  await article.hover();
  await article.getByRole("button", { name: "React 👍" }).click();
  await expect(article.getByText("👍 1")).toBeVisible({ timeout: 15000 });
  // Clicking the same reaction again removes it (toggle).
  await article.getByRole("button", { name: "React 👍" }).click();
  await expect(article.getByText("👍 1")).toHaveCount(0, { timeout: 15000 });
  await article.getByRole("button", { name: "React ❤️" }).click();
  await expect(article.getByText("❤️ 1")).toBeVisible({ timeout: 15000 });
});

test("reactions toggle on and off with a count chip at 390px (round 96)", async ({ browser }) => {
  // Round 96: the round-24 reactions flow re-checked at 390px, plus a
  // reload check that the reaction persists (server truth). The quick
  // reaction buttons are hover-revealed on the article, like the •••
  // menu (round 50 proved the hover path works at phone widths).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Reaction Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r96-react-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Reaction Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Reaction Narrow Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("React to this");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "React to this" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    await article.getByRole("button", { name: "React 👍" }).click();
    await expect(article.getByText("👍 1")).toBeVisible({ timeout: 15000 });
    // Clicking the same reaction again removes it (toggle).
    await article.getByRole("button", { name: "React 👍" }).click();
    await expect(article.getByText("👍 1")).toHaveCount(0, { timeout: 15000 });
    await article.getByRole("button", { name: "React ❤️" }).click();
    await expect(article.getByText("❤️ 1")).toBeVisible({ timeout: 15000 });
    // Reload: the reaction must be server truth.
    await page.reload();
    const inRoom = await page.locator("header").getByText("Reaction Narrow Room").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "Reaction Narrow Room" }).click();
      await expect(page.locator("header").getByText("Reaction Narrow Room")).toBeVisible({ timeout: 30000 });
    }
    const reloaded = page.locator("article[data-message-id]", { hasText: "React to this" });
    await expect(reloaded).toBeVisible({ timeout: 15000 });
    await expect(reloaded.getByText("❤️ 1")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("reactions toggle on and off with a count chip at 320px (round 109)", async ({ browser }) => {
  // Round 109: the round-96 flow re-checked at 320px, where the
  // message bubble is narrower and the quick reaction buttons + count
  // chip must still work.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Reaction Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r109-react-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Reaction Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Reaction Narrow Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("React to this");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "React to this" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    await article.getByRole("button", { name: "React 👍" }).click();
    await expect(article.getByText("👍 1")).toBeVisible({ timeout: 15000 });
    // Clicking the same reaction again removes it (toggle).
    await article.getByRole("button", { name: "React 👍" }).click();
    await expect(article.getByText("👍 1")).toHaveCount(0, { timeout: 15000 });
    await article.getByRole("button", { name: "React ❤️" }).click();
    await expect(article.getByText("❤️ 1")).toBeVisible({ timeout: 15000 });
    // Reload: the reaction must be server truth.
    await page.reload();
    const inRoom = await page.locator("header").getByText("Reaction Narrow Room").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "Reaction Narrow Room" }).click();
      await expect(page.locator("header").getByText("Reaction Narrow Room")).toBeVisible({ timeout: 30000 });
    }
    const reloaded = page.locator("article[data-message-id]", { hasText: "React to this" });
    await expect(reloaded).toBeVisible({ timeout: 15000 });
    await expect(reloaded.getByText("❤️ 1")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});
