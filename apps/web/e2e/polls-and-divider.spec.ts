import { expect, test } from "@playwright/test";

async function register(page: any, name: string, email?: string, gotoUrl?: string) {
  await page.goto(gotoUrl || "/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `regress-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: any, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

async function sendMessage(page: any, text: string) {
  await page.getByPlaceholder(/Share a thought/).fill(text);
  await page.keyboard.press("Enter");
  await expect(page.locator("article[data-message-id]").filter({ hasText: text }).first()).toBeVisible();
}

test("poll creation and voting works", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await register(page, "Poll Tester");
  await createRoom(page, "Poll Room");
  await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
  await page.getByPlaceholder("What should we choose?").fill("Dinner this week?");
  await page.getByPlaceholder(/One option per line/).fill("Friday night\nSaturday noon\nSunday noon");
  await page.getByRole("button", { name: "Start a vote" }).click();
  await expect(page.getByText("Dinner this week?")).toBeVisible();
  await page.getByRole("button", { name: /Friday night/ }).click();
  await page.getByRole("button", { name: "Save my choice" }).click();
  await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
});

test("a single unread message keeps its divider on re-entry", async ({ browser }) => {
  test.setTimeout(300_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  await pageA.setViewportSize({ width: 1280, height: 600 });
  await pageB.setViewportSize({ width: 1280, height: 600 });
  const inviteEmail = `single-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;

  await register(pageA, "Reader");
  await createRoom(pageA, "Single Room");
  await sendMessage(pageA, "old message");

  await pageA.locator("header").getByRole("button", { name: "Invite people" }).click();
  await pageA.getByPlaceholder("Their email").fill(inviteEmail);
  await pageA.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await pageA.locator(".rounded-xl p.break-all").textContent();
  expect(inviteUrl).toContain("?invite=");
  await pageA.locator(".fixed.inset-0").getByRole("button", { name: "×" }).click();
  await createRoom(pageA, "Other Room");

  // Open-mode registration ignores invite_token, so B registers plain
  // (with the invited email) and accepts the invite afterwards.
  await register(pageB, "Newcomer", inviteEmail);
  await pageB.goto(inviteUrl!);
  await expect(pageB.locator("header").getByText("Single Room")).toBeVisible();
  await sendMessage(pageB, "fresh single");

  // A re-enters: lands on the single unread message with its divider.
  await pageA.locator("aside").getByRole("button", { name: /Single Room/ }).click();
  const divider = pageA.locator("[data-unread-divider]");
  await expect(divider).toBeVisible();
  await expect(divider).toContainText("1 new message");
  await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();

  // Poll cycles must NOT clear the divider: with a single unread message
  // the divider lands within the near-bottom threshold, and the old code
  // read its own programmatic scroll as "the user reached the bottom"
  // and cleared it immediately.
  await pageA.waitForTimeout(5000);
  await expect(divider).toHaveCount(1);
  await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();

  await ctxA.close();
  await ctxB.close();
});
