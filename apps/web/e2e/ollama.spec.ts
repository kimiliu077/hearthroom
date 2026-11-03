import { expect, test } from "@playwright/test";

test("a user attaches and chats with a real local Ollama agent", async ({ page }) => {
  test.skip(process.env.OLLAMA_E2E !== "1", "opt-in test requires a running local Ollama service");
  test.setTimeout(120_000);

  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Local Model Tester");
  await page.getByPlaceholder("Email").fill(`ollama-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (10+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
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
  const agentMessages = page.locator('article[data-sender-type="agent"]');
  await expect(agentMessages).toHaveCount(1, { timeout: 90_000 });
  await expect(agentMessages.last()).toContainText("LIVE_OLLAMA_OK");

  const qwenSettings = page.getByText("Local test assistant", { exact: false }).locator("xpath=ancestor::div[contains(@class,'my-2')][1]");
  const proactive = qwenSettings.getByRole("checkbox", { name: /Occasional proactive replies/ });
  await proactive.check();
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
  await page.getByPlaceholder(/Share a thought/).fill("What are three simple things our family can do this weekend?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(agentMessages).toHaveCount(2, { timeout: 90_000 });

  await page.reload();
  await expect(page.locator('article[data-sender-type="agent"]').first()).toContainText("LIVE_OLLAMA_OK", { timeout: 10_000 });
});
