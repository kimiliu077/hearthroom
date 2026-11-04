import { expect, test } from "@playwright/test";

async function register(page: any, name: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(`regress-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible();
}

async function createRoom(page: any, name: string) {
  page.once("dialog", (dialog: any) => dialog.accept(name));
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

test("room actions menu is fully inside the viewport at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Menu Tester");
  await createRoom(page, "Menu Room");

  await page.locator("header").getByRole("button", { name: "More room actions" }).click();
  const menu = page.locator(".room-more-menu");
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y).toBeGreaterThanOrEqual(0);
});

test("collapsed sidebar renders as a single row at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Collapse Tester");
  await createRoom(page, "Collapse Room");

  await page.locator("aside").getByRole("button", { name: "Collapse sidebar" }).click();
  const collapsed = page.locator(".sidebar-collapsed");
  await expect(collapsed).toBeVisible();
  const box = await collapsed.boundingBox();
  expect(box).not.toBeNull();
  // A single row: the bar stays short, not a tall stacked column.
  expect(box!.height).toBeLessThanOrEqual(70);
  const expand = collapsed.getByRole("button", { name: "Expand sidebar" });
  const expandBox = await expand.boundingBox();
  const badgeBox = await collapsed.locator("b").boundingBox();
  expect(expandBox).not.toBeNull();
  expect(badgeBox).not.toBeNull();
  const expandCenterY = expandBox!.y + expandBox!.height / 2;
  const badgeCenterY = badgeBox!.y + badgeBox!.height / 2;
  expect(Math.abs(expandCenterY - badgeCenterY)).toBeLessThan(12);
});

test("room list scrolls once it holds many rooms", async ({ page }) => {
  // The API caps room creation at 10 per 60s window, so create the first
  // 10, wait the window out, then add 5 more; 15 rooms overflow the list.
  test.setTimeout(180_000);
  await register(page, "Scroll Tester");
  for (let i = 1; i <= 10; i++) {
    await createRoom(page, `Scroll Room ${i}`);
  }
  await page.waitForTimeout(70_000);
  for (let i = 11; i <= 15; i++) {
    await createRoom(page, `Scroll Room ${i}`);
  }
  const sizes = await page.evaluate(() => {
    const el = document.querySelector(".room-list") as HTMLElement;
    return { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
  });
  expect(sizes.scrollHeight).toBeGreaterThan(sizes.clientHeight);
  // The last room is reachable by scrolling the list itself.
  const last = page.locator(".room-list").getByRole("button", { name: /Scroll Room 15/ });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeVisible();
});

test("invite button is rendered for the room owner at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Invite Tester");
  await createRoom(page, "Invite Room");

  const invite = page.locator("header").getByRole("button", { name: "Invite people" });
  await expect(invite).toBeVisible();
  const box = await invite.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(0);
});
