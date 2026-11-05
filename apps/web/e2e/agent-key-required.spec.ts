import { expect, test } from "@playwright/test";

test("a key-needing provider cannot be created without an API key", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Key Required Tester");
  await page.getByPlaceholder("Email").fill(`key-required-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Create empty room" }).click();
  await page.getByPlaceholder("Room name").fill("Key Room");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("button", { name: "Add helper" }).click();
  await page.getByPlaceholder("Name, e.g. Planner").fill("KeylessGemini");
  await page.getByRole("button", { name: /Advanced settings/ }).click();
  await page.locator('select[name="provider"]').selectOption("gemini");
  const keyInput = page.locator('input[name="api_key"]');
  await expect(keyInput).toBeEnabled();
  // No key typed: native validation must block the submit, dialog stays open.
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByText("Add a helpful AI")).toBeVisible();
  expect(await keyInput.evaluate((el) => !(el as HTMLInputElement).validity.valid)).toBe(true);
  // With a key, the same form submits and closes.
  await keyInput.fill("test-key-not-real");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByText("Add a helpful AI")).toBeHidden();
});
