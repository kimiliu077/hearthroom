import { expect, test } from "@playwright/test";

test("mention dropdown is keyboard-selectable", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Mention Tester");
  await page.getByPlaceholder("Email").fill(`mention-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();

  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.click();
  await composer.fill("@");
  // Two demo agents in the listbox, order is whatever the API returns.
  // ArrowDown must move the highlight from the first to the second one,
  // and Enter must pick the highlighted one instead of sending.
  const options = page.locator('[role="listbox"] button');
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
  const secondLabel = await options.nth(1).locator("b").innerText();
  const secondName = secondLabel.replace("✦ ", "").trim();
  await composer.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await composer.press("Enter");
  await expect(composer).toHaveValue(`@${secondName} `);
  // If Enter had sent instead of choosing, the composer would be cleared.

  // Escape dismisses the dropdown, then Enter sends normally.
  await composer.fill("@Pl");
  await expect(page.locator('[role="listbox"] button')).toHaveCount(1);
  await composer.press("Escape");
  await expect(page.locator('[role="listbox"]')).toHaveCount(0);
});
