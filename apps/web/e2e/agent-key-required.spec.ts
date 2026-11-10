import { devices, expect, test } from "@playwright/test";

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

test("a key-needing provider cannot be created without an API key at 390px (round 146)", async ({ browser }) => {
  // Round 146: the key-required gate re-checked at 390px, where the Add
  // helper dialog is narrower. Phone-safe registration (round 46) and the
  // round-136 sidebar "New room" flow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Key Narrow Tester");
    await page.getByPlaceholder("Email").fill(`key-narrow-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Key Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Key Narrow Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("KeylessGeminiNarrow");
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
  } finally {
    await ctx.close();
  }
});
