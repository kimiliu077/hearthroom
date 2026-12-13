import { expect, test } from "@playwright/test";

test("clicking a helper chip then Enter sends instead of duplicating @name", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Chip Tester");
  await page.getByPlaceholder("Email").fill(`chip-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible();

  const composer = page.getByPlaceholder(/Share a thought/);
  // Click the first helper chip in the header strip.
  await page.locator(".agent-chip").first().click();
  // The chip must not keep focus/selection: focus belongs in the composer.
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("TEXTAREA");
  const inserted = await composer.inputValue();
  expect(inserted).toMatch(/^@\w+ $/);
  // Enter must send (clearing the composer), not re-click the chip
  // and append a second "@name ".
  await page.keyboard.press("Enter");
  await expect(composer).toHaveValue("");
  await expect(page.locator(".agent-chip").first()).toBeVisible();
});
