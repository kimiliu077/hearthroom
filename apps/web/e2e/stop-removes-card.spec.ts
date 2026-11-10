import { expect, test } from "@playwright/test";

test("stopping a Thinking run removes its card", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Stop Tester");
  await page.getByPlaceholder("Email").fill(`stop-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();

  // The run card is only created when the @-mention matches a loaded agent,
  // and ctx.agents arrives with the first /context refresh after room
  // entry. Sending before that loads silently drops the mention (no card
  // ever appears) — on a slow runner the test raced the fetch and flaked
  // on the toHaveCount(1) below. Wait for the Planner chip first.
  await expect(page.locator(".agent-strip").getByRole("button", { name: "Planner" })).toBeVisible();

  // Hold the message POST so the optimistic Thinking card stays up
  // long enough to Stop it; the DELETE cancel endpoint always succeeds
  // and emits agent.cancelled even with no server task yet.
  await page.route("**/groups/*/messages", async (route) => {
    await new Promise((r) => setTimeout(r, 15000));
    await route.continue();
  });
  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.click();
  await composer.fill("@Planner hi");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const card = page.locator(".agent-run-card");
  await expect(card).toHaveCount(1);
  await expect(card.getByText("Thinking")).toBeVisible();
  // Scoped to the run card: the sidebar display-name button is
  // "◎ Stop Tester", which a bare { name: "Stop" } also matches.
  await card.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(card).toHaveCount(0);
});
