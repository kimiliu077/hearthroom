import { expect, test } from "@playwright/test";

test("a user attaches and chats with a real local Ollama agent", async ({ page }) => {
  test.skip(process.env.OLLAMA_E2E !== "1", "opt-in test requires a running local Ollama service");
  test.setTimeout(120_000);

  await page.goto("/");
  await page.getByPlaceholder("Display name").fill("Local Model Tester");
  await page.getByPlaceholder("Email").fill(`ollama-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (10+ characters)").fill("safe-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Try interactive demo" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();

  await page.getByRole("button", { name: /Add/ }).click();
  await page.getByPlaceholder("Name, e.g. Researcher").fill("Qwen");
  await page.getByPlaceholder("Role description").fill("Local test assistant");
  await page.locator('select[name="provider"]').selectOption("ollama");
  await expect(page.locator('input[name="model"]')).toHaveValue("qwen3:1.7b");
  await page.getByRole("button", { name: "Create and attach" }).click();
  await expect(page.getByText(/Local test assistant/)).toBeVisible();

  await page.getByPlaceholder(/Message the room/).fill("@Qwen Reply with exactly: LIVE_OLLAMA_OK");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(/Running locally on CPU/)).toBeVisible();
  await expect(page.getByText(/LIVE_OLLAMA_OK/).last()).toBeVisible({ timeout: 90_000 });

  await page.reload();
  await expect(page.getByText(/LIVE_OLLAMA_OK/).last()).toBeVisible({ timeout: 10_000 });
});
