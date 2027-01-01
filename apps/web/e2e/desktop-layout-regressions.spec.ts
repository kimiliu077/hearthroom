import { test, expect } from "@playwright/test";

async function register(page: any, name: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(`desk-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: any, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByPlaceholder(/Share a thought/)).toBeVisible();
}

test("room title stays readable at 1024px with sidebar and drawer open", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await register(page, "Title Tester");
  await createRoom(page, "Title Room");

  // The context drawer is open by default above 850px; the title used to be
  // squeezed to zero width by the action buttons.
  await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible();
  const boxes = await page.evaluate(() => {
    const header = document.querySelector("header.room-header")!;
    const titleDiv = header.querySelector("div.min-w-0")!;
    const name = header.querySelector("h1")!;
    const search = header.querySelector("input.room-search")!;
    const tr = titleDiv.getBoundingClientRect();
    const nr = name.getBoundingClientRect();
    const sr = search.getBoundingClientRect();
    const overlapX = Math.max(0, Math.min(tr.right, sr.right) - Math.max(tr.left, sr.left));
    const overlapY = Math.max(0, Math.min(tr.bottom, sr.bottom) - Math.max(tr.top, sr.top));
    return { nameW: Math.round(nr.width), titleW: Math.round(tr.width), intersect: overlapX > 0 && overlapY > 0 };
  });
  expect(boxes.nameW).toBeGreaterThanOrEqual(80);
  expect(boxes.intersect).toBe(false);
});

test("context drawer starts closed at 900px, opens inside the viewport and can be closed", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 768 });
  await register(page, "Drawer Tester");
  await createRoom(page, "Drawer Room");

  const drawer = page.locator(".context");
  // Below 1208px the drawer is a fixed overlay, so it starts closed on a
  // fresh load (an open overlay hid Send and the tray toggle). It still
  // opens on demand and must fit inside the viewport when it does.
  await expect(drawer).toHaveCount(0);
  await page.getByRole("button", { name: "Room info" }).click();
  await expect(drawer).toBeVisible();
  const box = await drawer.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { right: Math.round(r.right), width: Math.round(r.width), viewport: window.innerWidth };
  });
  expect(box.right).toBeLessThanOrEqual(box.viewport);
  const collapse = page.locator(".context nav").getByRole("button", { name: "Collapse side panel" });
  await expect(collapse).toBeVisible();
  const cbox = await collapse.boundingBox();
  expect(cbox!.x + cbox!.width).toBeLessThanOrEqual(box.viewport);
  await collapse.click();
  await expect(drawer).toHaveCount(0);
  // The thread itself is intact, not squeezed out by the drawer column.
  await expect(page.getByPlaceholder(/Share a thought/)).toBeVisible();
});

test("brand click returns to the welcome screen on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Brand Tester");
  await createRoom(page, "Brand Room");

  await page.getByRole("button", { name: "Back to home" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
});

test("helper strip hides in landscape phones so messages stay visible", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await register(page, "Landscape Tester");
  await createRoom(page, "Landscape Room");

  await expect(page.locator(".agent-strip")).toBeHidden();
  await expect(page.getByPlaceholder(/Share a thought/)).toBeVisible();
});

test("brand row fits the sidebar and collapse is clickable at its center at 1440px", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await register(page, "Brand Tester");
  await createRoom(page, "Brand Room");
  await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible();
  const collapse = page.locator("aside").getByRole("button", { name: "Collapse sidebar" });
  const box = await collapse.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x + box!.width).toBeLessThanOrEqual(250);
  // Clicking the button's center must actually collapse (previously the
  // center was covered by the room header and only a ~39px strip worked).
  await collapse.click({ timeout: 10000 });
  await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeHidden();
});

test("header height does not jump by more than one row across the 1208px drawer threshold", async ({ page }) => {
  await page.setViewportSize({ width: 1207, height: 844 });
  await register(page, "Threshold Tester");
  await createRoom(page, "Threshold Room");
  await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible();
  const headerH = async () => page.locator("header.room-header").evaluate((el) => Math.round(el.getBoundingClientRect().height));
  const drawerPos = async () => page.locator(".context").evaluate((el) => getComputedStyle(el).position);
  // Below 1208px the drawer starts closed on a fresh load, so open it
  // first: the threshold check is about the drawer being a fixed overlay
  // at 1207 and in-grid at 1208, not about the fresh-load default.
  await expect(page.locator(".context")).toHaveCount(0);
  await page.getByRole("button", { name: "Room info" }).click();
  await expect(page.locator(".context")).toBeVisible();
  const h1207 = await headerH();
  expect(await drawerPos()).toBe("fixed");
  await page.setViewportSize({ width: 1208, height: 844 });
  await page.waitForTimeout(300);
  const h1208 = await headerH();
  console.log(`threshold check: h1207=${h1207} h1208=${h1208}`);
  expect(await drawerPos()).not.toBe("fixed");
  // The boundary is font-sensitive: CI fonts render the action row wider,
  // so the header can step by one row (42px) across it there. Allow one
  // row, but no multi-row blowup.
  expect(Math.abs(h1208 - h1207)).toBeLessThanOrEqual(45);
  expect(h1208).toBeLessThanOrEqual(165);
});
