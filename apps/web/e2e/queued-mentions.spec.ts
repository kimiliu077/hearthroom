import { expect, test } from "@playwright/test";

// Regression for: consecutive @agent messages only got a reply to the
// first one (later mentions were silently skipped while the agent was
// running). With the mention queue, each @ message gets its own reply,
// in order. Fake slow Ollama on 127.0.0.1:11434 delays each generation
// ~5s; run the test with proxy env stripped so httpx reaches it.
test("consecutive @agent messages each get a reply", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Queue Tester");
  await page.getByPlaceholder("Email").fill(`queue-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (10+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept("Queue Room"));
  await page.getByRole("button", { name: "Create empty room" }).click();
  await page.getByRole("button", { name: "Add helper" }).click();
  await page.getByPlaceholder("Name, e.g. Planner").fill("Slow");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByText("Add a helpful AI")).toBeHidden();

  const composer = page.getByPlaceholder(/Share a thought/);
  const sendBtn = page.getByRole("button", { name: "Send", exact: true });
  await composer.fill("@Slow one");
  await sendBtn.click();
  await expect(page.locator(".agent-run-card")).toHaveCount(1);
  await composer.fill("@Slow two");
  await sendBtn.click();
  await expect(page.getByText("@Slow two", { exact: true })).toBeVisible();
  // Fake Ollama answers every generation with the same text, so two
  // agent replies means two messages with that content.
  await expect(page.getByText("slow reply done", { exact: true })).toHaveCount(2, { timeout: 30000 });
});
