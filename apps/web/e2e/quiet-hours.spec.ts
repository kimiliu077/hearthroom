import { devices, expect, test, type Page } from "@playwright/test";

// Quiet hours UI (round 10 round 39): the notification settings in the
// drawer let a user enable quiet hours, set start/end times, and have
// them persist across reloads. The mention-toggle save path was covered
// in round7-regressions; the quiet-hours toggle itself had no spec.
// This does NOT test whether quiet hours suppress browser pop-ups
// (that needs Notification permission + a hidden tab + a quiet window
// and is recorded as known-uncovered, round 30).

async function register(page: Page, name: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(`r39-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: Page, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

async function openNotifications(page: Page) {
  await page.getByRole("button", { name: "Events", exact: true }).click();
  return page.locator(".context");
}

test("quiet hours can be enabled, timed, and persist across reload (round 10 round 39)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Quiet Tester");
  await createRoom(page, "Quiet Room");
  const drawer = await openNotifications(page);
  const enable = drawer.getByLabel("Enable quiet hours");
  await expect(enable).not.toBeChecked();
  await expect(drawer.getByLabel("Quiet hours start")).toHaveCount(0);
  await enable.check();
  await expect(drawer.getByLabel("Quiet hours start")).toBeVisible();
  await expect(drawer.getByLabel("Quiet hours start")).toHaveValue("22:00");
  await expect(drawer.getByLabel("Quiet hours end")).toHaveValue("07:00");
  await expect(drawer.getByText("Notification settings saved")).toBeVisible({ timeout: 15000 });
  await drawer.getByLabel("Quiet hours start").fill("23:00");
  await expect(drawer.getByText("Notification settings saved")).toBeVisible({ timeout: 15000 });
  await page.reload();
  const drawer2 = await openNotifications(page);
  await expect(drawer2.getByLabel("Enable quiet hours")).toBeChecked();
  await expect(drawer2.getByLabel("Quiet hours start")).toHaveValue("23:00");
  await expect(drawer2.getByLabel("Quiet hours end")).toHaveValue("07:00");
  await drawer2.getByLabel("Enable quiet hours").uncheck();
  await expect(drawer2.getByLabel("Quiet hours start")).toHaveCount(0);
  await page.reload();
  const drawer3 = await openNotifications(page);
  await expect(drawer3.getByLabel("Enable quiet hours")).not.toBeChecked();
});

test("quiet hours can be enabled and timed at 320px (round 76)", async ({ browser }) => {
  // Round 76: the round-39 quiet-hours flow re-checked at 320px, where
  // the drawer is only min(92vw, 380px) = 294px wide. The switch and
  // the start/end time inputs must fit and stay usable.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Quiet Narrow");
    await page.getByPlaceholder("Email").fill(`r76-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Quiet Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Quiet Narrow Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const drawer = page.locator(".context");
    await expect(drawer).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    const viewport = page.viewportSize()!;
    const drawerBox = await drawer.boundingBox();
    expect(drawerBox, "drawer box").toBeTruthy();
    expect(drawerBox!.x + drawerBox!.width, "drawer right edge").toBeLessThanOrEqual(viewport.width);
    const enable = drawer.getByLabel("Enable quiet hours");
    await expect(enable).not.toBeChecked();
    await enable.check();
    const start = drawer.getByLabel("Quiet hours start");
    const end = drawer.getByLabel("Quiet hours end");
    await expect(start).toBeVisible();
    await expect(start).toHaveValue("22:00");
    await expect(end).toHaveValue("07:00");
    const startBox = await start.boundingBox();
    const endBox = await end.boundingBox();
    expect(startBox, "start input box").toBeTruthy();
    expect(endBox, "end input box").toBeTruthy();
    expect(startBox!.x + startBox!.width, "start input right edge").toBeLessThanOrEqual(viewport.width);
    expect(endBox!.x + endBox!.width, "end input right edge").toBeLessThanOrEqual(viewport.width);
    await expect(drawer.getByText("Notification settings saved")).toBeVisible({ timeout: 15000 });
    await start.fill("23:00");
    await expect(drawer.getByText("Notification settings saved")).toBeVisible({ timeout: 15000 });
    await page.reload();
    await page.getByRole("button", { name: "Room info" }).click();
    const drawer2 = page.locator(".context");
    await expect(drawer2).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(drawer2.getByLabel("Enable quiet hours")).toBeChecked();
    await expect(drawer2.getByLabel("Quiet hours start")).toHaveValue("23:00");
  } finally {
    await ctx.close();
  }
});

test("quiet hours can be enabled and timed at 390px (round 155)", async ({ browser }) => {
  // Round 155: the round-39 quiet-hours flow re-checked at 390px (the
  // 320px check was round 76). The drawer is 361px wide here; the
  // switch and the start/end time inputs must fit and stay usable, and
  // the setting must persist across reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Quiet Narrow 390");
    await page.getByPlaceholder("Email").fill(`r155-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Quiet Narrow 390 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Quiet Narrow 390 Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const drawer = page.locator(".context");
    await expect(drawer).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    const viewport = page.viewportSize()!;
    const drawerBox = await drawer.boundingBox();
    expect(drawerBox, "drawer box").toBeTruthy();
    expect(drawerBox!.x + drawerBox!.width, "drawer right edge").toBeLessThanOrEqual(viewport.width);
    const enable = drawer.getByLabel("Enable quiet hours");
    await expect(enable).not.toBeChecked();
    await enable.check();
    const start = drawer.getByLabel("Quiet hours start");
    const end = drawer.getByLabel("Quiet hours end");
    await expect(start).toBeVisible();
    await expect(start).toHaveValue("22:00");
    await expect(end).toHaveValue("07:00");
    const startBox = await start.boundingBox();
    const endBox = await end.boundingBox();
    expect(startBox, "start input box").toBeTruthy();
    expect(endBox, "end input box").toBeTruthy();
    expect(startBox!.x + startBox!.width, "start input right edge").toBeLessThanOrEqual(viewport.width);
    expect(endBox!.x + endBox!.width, "end input right edge").toBeLessThanOrEqual(viewport.width);
    await expect(drawer.getByText("Notification settings saved")).toBeVisible({ timeout: 15000 });
    await start.fill("23:00");
    await expect(drawer.getByText("Notification settings saved")).toBeVisible({ timeout: 15000 });
    await page.reload();
    await page.getByRole("button", { name: "Room info" }).click();
    const drawer2 = page.locator(".context");
    await expect(drawer2).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(drawer2.getByLabel("Enable quiet hours")).toBeChecked();
    await expect(drawer2.getByLabel("Quiet hours start")).toHaveValue("23:00");
  } finally {
    await ctx.close();
  }
});
