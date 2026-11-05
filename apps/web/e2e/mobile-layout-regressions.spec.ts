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
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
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

test("room actions menu closes on Escape", async ({ page }) => {
  await register(page, "Escape Tester");
  await createRoom(page, "Escape Room");

  await page.locator("header").getByRole("button", { name: "More room actions" }).click();
  await expect(page.locator(".room-more-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".room-more-menu")).toHaveCount(0);
});

test("saved long unbroken string wraps inside the highlights panel", async ({ page }) => {
  await register(page, "Wrap Tester");
  await createRoom(page, "Wrap Room");

  const long = "abcdefghij".repeat(20);
  await page.getByPlaceholder(/Share a thought/).fill(long);
  await page.keyboard.press("Enter");
  const article = page.locator("article[data-message-id]").filter({ hasText: "abcdefghij" }).first();
  await expect(article).toBeVisible();
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await article.getByRole("button", { name: /Save message/ }).click();

  await page.locator("header").getByRole("button", { name: /Highlights|重点/ }).click();
  const panel = page.locator(".floating-panel");
  await expect(panel).toBeVisible();
  // The saved item's text must not overflow its own box: an unbroken
  // string used to spill past the panel edge despite the 2-line clamp.
  const overflow = await panel.evaluate((el) => {
    const target = Array.from(el.querySelectorAll("span")).find((s) => (s.textContent || "").includes("abcdefghij"));
    if (!target) return null;
    return { scrollWidth: target.scrollWidth, clientWidth: target.clientWidth };
  });
  expect(overflow).not.toBeNull();
  expect(overflow!.scrollWidth).toBeLessThanOrEqual(overflow!.clientWidth + 1);
});
