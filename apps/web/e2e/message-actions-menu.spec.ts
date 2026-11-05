import { expect, test } from "@playwright/test";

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
  await expect(article.getByRole("button", { name: "Translate" })).toBeVisible();
  await expect(article.getByRole("button", { name: /Share message link/ })).toBeVisible();

  // Escape closes the menu again.
  await page.keyboard.press("Escape");
  await expect(article.getByRole("menu")).toHaveCount(0);
});
