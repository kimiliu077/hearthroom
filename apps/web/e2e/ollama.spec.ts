import { expect, test } from "@playwright/test";

test("a user attaches and chats with a real local Ollama agent", async ({ page }) => {
  test.skip(process.env.OLLAMA_E2E !== "1", "opt-in test requires a running local Ollama service");
  test.setTimeout(120_000);

  await page.goto("/");
  await page.getByPlaceholder("Display name").fill("Local Model Tester");
  await page.getByPlaceholder("Email").fill(`ollama-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (10+ characters)").fill("safe-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();

  // The room now exposes a primary helper entry in the header and a second
  // contextual entry in the People panel. Target the primary room entry.
  await page.locator("header").getByRole("button", { name: /Add helper/ }).click();
  await page.getByPlaceholder("Name, e.g. Planner").fill("Qwen");
  await page.getByPlaceholder("What should this helper help with?").fill("Local test assistant");
  await page.getByRole("button", { name: /Advanced settings/ }).click();
  await page.locator('select[name="provider"]').selectOption("ollama");
  await expect(page.locator('input[name="model"]')).toHaveValue("qwen3:1.7b");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByText(/Local test assistant/)).toBeVisible();

  await page.getByPlaceholder(/Share a thought/).fill("@Qwen Reply with exactly: LIVE_OLLAMA_OK");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(/Running locally on CPU/)).toBeVisible();
  await expect(page.getByText(/LIVE_OLLAMA_OK/).last()).toBeVisible({ timeout: 90_000 });

  await page.reload();
  await expect(page.getByText(/LIVE_OLLAMA_OK/).last()).toBeVisible({ timeout: 10_000 });
});
