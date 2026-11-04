import { expect, test } from "@playwright/test";

// Reproduction for: message sent while an agent is thinking is swallowed
// until the agent finishes. Uses the fake slow Ollama server on
// 127.0.0.1:11434 (12s per generation) that the harness runs separately.
test("message sent while agent thinks stays visible during thinking", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Slow Tester");
  await page.getByPlaceholder("Email").fill(`slow-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (10+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept("Slow Room"));
  await page.getByRole("button", { name: "Create empty room" }).click();
  await page.getByRole("button", { name: "Add helper" }).click();
  await page.getByPlaceholder("Name, e.g. Planner").fill("Slow");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByText("Add a helpful AI")).toBeHidden();

  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.click();
  await composer.fill("@Slow hello");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator(".agent-run-card")).toHaveCount(1);

  await composer.fill("second message");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  // Still thinking (fake Ollama takes ~12s): the second message must be
  // visible NOW, not only after the agent reply arrives.
  await expect(page.getByText("second message", { exact: true })).toBeVisible({ timeout: 5000 });
  // And it must still be there after the agent reply lands.
  await expect(page.getByText("slow reply done")).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("second message", { exact: true })).toBeVisible();
});
