import { expect, test } from "@playwright/test";

async function register(page: any, name: string, email?: string, gotoUrl?: string) {
  // gotoUrl matters for invite links: a second navigation would wipe the
  // ?invite= token out of React state before registration sends it.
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

// The message list is the .scroll container that holds message articles
// (the context drawer and the direct-chat pane share the class).
async function scrollMetrics(page: any) {
  return page.evaluate(() => {
    const area = [...document.querySelectorAll(".scroll")].find((el) => el.querySelector("article[data-message-id]")) as HTMLElement | undefined;
    if (!area) return null;
    return {
      scrollTop: area.scrollTop,
      scrollHeight: area.scrollHeight,
      clientHeight: area.clientHeight,
      gap: area.scrollHeight - area.scrollTop - area.clientHeight,
    };
  });
}

async function scrollToTop(page: any) {
  await page.evaluate(() => {
    const area = [...document.querySelectorAll(".scroll")].find((el) => el.querySelector("article[data-message-id]")) as HTMLElement;
    area.scrollTo({ top: 0 });
  });
}

test("scrolling up is not yanked back to the bottom by polling", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await register(page, "Stick Tester");
  await createRoom(page, "Stick Room");
  for (let i = 1; i <= 15; i++) await sendMessage(page, `stick msg ${i}`);

  await scrollToTop(page);
  await page.waitForTimeout(300);
  const before = await scrollMetrics(page);
  expect(before).not.toBeNull();
  expect(before!.scrollTop).toBeLessThan(50);
  await expect(page.getByRole("button", { name: "Latest messages" })).toBeVisible();

  // Two 2s poll cycles fire here; the old code scrolled to the bottom on
  // every one of them.
  await page.waitForTimeout(5000);
  const after = await scrollMetrics(page);
  expect(after).not.toBeNull();
  expect(after!.scrollTop).toBeLessThan(50);

  await page.getByRole("button", { name: "Latest messages" }).click();
  await expect.poll(async () => (await scrollMetrics(page))!.gap).toBeLessThan(120);
});

test("re-entering a room jumps to the first unread message", async ({ browser }) => {
  test.setTimeout(300_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  await pageA.setViewportSize({ width: 1280, height: 600 });
  await pageB.setViewportSize({ width: 1280, height: 600 });
  const inviteEmail = `unread-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;

  await register(pageA, "Reader");
  await createRoom(pageA, "Unread Room");
  await sendMessage(pageA, "old message");

  // Invite B, then leave the room so B's messages arrive while A is away.
  await pageA.locator("header").getByRole("button", { name: "Invite people" }).click();
  await pageA.getByPlaceholder("Their email").fill(inviteEmail);
  await pageA.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await pageA.locator(".rounded-xl p.break-all").textContent();
  expect(inviteUrl).toContain("?invite=");
  await pageA.locator(".fixed.inset-0").getByRole("button", { name: "×" }).click();
  await createRoom(pageA, "Other Room");

  // Open-mode registration ignores invite_token, so B registers plain
  // (with the invited email) and accepts the invite afterwards: the
  // invite link then fires the accept effect, which lands B in the room.
  await register(pageB, "Newcomer", inviteEmail);
  await pageB.goto(inviteUrl!);
  await expect(pageB.locator("header").getByText("Unread Room")).toBeVisible();
  for (let i = 1; i <= 12; i++) await sendMessage(pageB, `fresh ${i}`);

  // A re-enters: lands on the first unread message, not the bottom.
  await pageA.locator("aside").getByRole("button", { name: /Unread Room/ }).click();
  const divider = pageA.locator("[data-unread-divider]");
  await expect(divider).toBeVisible();
  await expect(divider).toContainText("12 new messages");
  await expect(pageA.locator("article[data-message-id]").filter({ hasText: "fresh 1" }).first()).toBeVisible();
  const jumped = await scrollMetrics(pageA);
  expect(jumped).not.toBeNull();
  expect(jumped!.gap).toBeGreaterThan(200);
  await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();

  // Jumping to latest clears the divider.
  await pageA.getByRole("button", { name: "Latest messages" }).click();
  await expect.poll(async () => (await scrollMetrics(pageA))!.gap).toBeLessThan(120);
  await expect(divider).toHaveCount(0);

  await ctxA.close();
  await ctxB.close();
});
