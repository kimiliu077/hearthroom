import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Room "Turn on notifications" (round 10 round 35): the ••• menu entry asks the
// browser for notification permission. Denied (or unanswered) shows
// an error banner; granted shows nothing. The notifications inbox
// itself was covered in round 22; this is the permission entry point.

async function register(page: Page, name: string, email: string) {
  await page.goto("/");
  await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
  if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
    await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
  }
  await expect(page.getByPlaceholder("Display name")).toBeVisible();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email);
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

async function clickNotifyMe(page: Page) {
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.locator(".room-more-menu").getByRole("button", { name: "Turn on notifications" }).click();
}

test("a denied notification permission shows the blocked banner (round 10 round 35)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Notify Denied", `r35-no-${Date.now()}@example.com`);
  await createRoom(page, "Notify Room");
  await clickNotifyMe(page);
  await expect(page.getByText("Notifications are blocked. Enable them in browser settings.")).toBeVisible({ timeout: 15000 });
});

test("a granted notification permission shows no error (round 10 round 35)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext({ permissions: ["notifications"] });
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await register(page, "Notify Granted", `r35-yes-${Date.now()}@example.com`);
    await createRoom(page, "Notify Room");
    // Do NOT assert on Notification.permission here: in headless
    // Chromium it stays "denied" even after a grant (probe-verified);
    // requestPermission() is what the product reads, and it resolves
    // "granted" under this grant (probe-verified). The observable
    // contract is the absence of the blocked banner, paired with the
    // denied test. (And never count bare [role="alert"]: Next.js
    // always renders an empty #__next-route-announcer__ with that
    // role, so the count can never be 0.)
    await clickNotifyMe(page);
    await page.waitForTimeout(2000);
    await expect(page.getByText("Notifications are blocked. Enable them in browser settings.")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("a denied notification permission shows the blocked banner at 390px (round 98)", async ({ browser }) => {
  // Round 98: the round-35 denied branch re-checked at 390px. The
  // banner renders in the room view (mx-4), which stays visible when
  // a room is open at phone widths — unlike the list-view banner the
  // round-90 fix moved. It must appear and fit the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notify Narrow Denied");
    await page.getByPlaceholder("Email").fill(`r98-no-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notify Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notify Narrow Room")).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Turn on notifications" }).click();
    const banner = page.getByText("Notifications are blocked. Enable them in browser settings.");
    await expect(banner).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const bannerBox = await banner.boundingBox();
    expect(bannerBox, "blocked banner box").toBeTruthy();
    expect(bannerBox!.x + bannerBox!.width, "blocked banner right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("a denied notification permission shows the blocked banner at 320px (round 111)", async ({ browser }) => {
  // Round 111: the round-98 flow re-checked at 320px, where the room
  // view banner (mx-4) and the ••• menu entry must still work.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notify Narrow Denied");
    await page.getByPlaceholder("Email").fill(`r111-no-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notify Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notify Narrow Room")).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Turn on notifications" }).click();
    const banner = page.getByText("Notifications are blocked. Enable them in browser settings.");
    await expect(banner).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const bannerBox = await banner.boundingBox();
    expect(bannerBox, "blocked banner box").toBeTruthy();
    expect(bannerBox!.x + bannerBox!.width, "blocked banner right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("a granted notification permission shows no error at 390px (round 164)", async ({ browser }) => {
  // Round 164: the round-35 granted branch re-checked at 390px. The
  // denied branch is covered at 390px (round 98) and 320px (round
  // 111); the granted branch was desktop-only. Same caveat as the
  // desktop test: headless Chromium's Notification.permission stays
  // "denied" even after a grant, but requestPermission() resolves
  // "granted" under the context grant — the observable contract is
  // the absence of the blocked banner.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"], permissions: ["notifications"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notify Narrow Granted");
    await page.getByPlaceholder("Email").fill(`r164-yes-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notify Narrow Granted Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notify Narrow Granted Room")).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Turn on notifications" }).click();
    await page.waitForTimeout(2000);
    await expect(page.getByText("Notifications are blocked. Enable them in browser settings.")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("a granted notification permission shows no error at 320px (round 186)", async ({ browser }) => {
  // Round 186: the round-164 granted branch re-checked at 320px.
  // Same caveat as the desktop test: headless Chromium's
  // Notification.permission stays "denied" even after a grant, but
  // requestPermission() resolves "granted" under the context grant —
  // the observable contract is the absence of the blocked banner.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, permissions: ["notifications"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notify 320 Granted");
    await page.getByPlaceholder("Email").fill(`r186-yes-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notify 320 Granted Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notify 320 Granted Room")).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Turn on notifications" }).click();
    await page.waitForTimeout(2000);
    await expect(page.getByText("Notifications are blocked. Enable them in browser settings.")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("a granted notification permission shows no error on Pixel 6a (round 237)", async ({ browser }) => {
  // Round 237: the round-164/186 granted branch re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF 2.625).
  // Same caveat as the desktop test: headless Chromium's
  // Notification.permission stays "denied" even after a grant, but
  // requestPermission() resolves "granted" under the context grant —
  // the observable contract is the absence of the blocked banner.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"], permissions: ["notifications"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notify P6a Granted");
    await page.getByPlaceholder("Email").fill(`r237-yes-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notify P6a Granted Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notify P6a Granted Room")).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Turn on notifications" }).click();
    await page.waitForTimeout(2000);
    await expect(page.getByText("Notifications are blocked. Enable them in browser settings.")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("a denied notification permission shows the blocked banner on Galaxy S24 (round 396)", async ({ browser }) => {
  // Round 396: the round-98 denied branch (iPhone 15) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3 — the narrowest real device). The banner renders in
  // the room view (mx-4), which stays visible when a room is open
  // at phone widths — unlike the list-view banner the round-90
  // fix moved. It must appear and fit the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notify S24 Denied");
    await page.getByPlaceholder("Email").fill(`r396-no-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notify S24 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notify S24 Room")).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Turn on notifications" }).click();
    const banner = page.getByText("Notifications are blocked. Enable them in browser settings.");
    await expect(banner).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const bannerBox = await banner.boundingBox();
    expect(bannerBox, "blocked banner box").toBeTruthy();
    expect(bannerBox!.x + bannerBox!.width, "blocked banner right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("a denied notification permission shows the blocked banner on iPhone SE (round 397)", async ({ browser }) => {
  // Round 397: the round-98 denied branch (iPhone 15) and round
  // 396 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The banner renders in
  // the room view (mx-4), which stays visible when a room is open
  // at phone widths — unlike the list-view banner the round-90
  // fix moved. It must appear and fit the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notify SE Denied");
    await page.getByPlaceholder("Email").fill(`r397-no-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notify SE Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notify SE Room")).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Turn on notifications" }).click();
    const banner = page.getByText("Notifications are blocked. Enable them in browser settings.");
    await expect(banner).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const bannerBox = await banner.boundingBox();
    expect(bannerBox, "blocked banner box").toBeTruthy();
    expect(bannerBox!.x + bannerBox!.width, "blocked banner right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("a denied notification permission shows the blocked banner on iPhone 14 (round 398)", async ({ browser }) => {
  // Round 398: the round-98 denied branch (iPhone 15), round 396
  // (Galaxy S24) and round 397 (iPhone SE) re-checked on the
  // iPhone 14 device profile (390x844, touch + mobile UA + DSF
  // 3). The banner renders in the room view (mx-4), which stays
  // visible when a room is open at phone widths — unlike the
  // list-view banner the round-90 fix moved. It must appear and
  // fit the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notify 14 Denied");
    await page.getByPlaceholder("Email").fill(`r398-no-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notify 14 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notify 14 Room")).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Turn on notifications" }).click();
    const banner = page.getByText("Notifications are blocked. Enable them in browser settings.");
    await expect(banner).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const bannerBox = await banner.boundingBox();
    expect(bannerBox, "blocked banner box").toBeTruthy();
    expect(bannerBox!.x + bannerBox!.width, "blocked banner right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("a denied notification permission shows the blocked banner on Pixel 6 (round 399)", async ({ browser }) => {
  // Round 399: the round-98 denied branch (iPhone 15), round 396
  // (Galaxy S24), round 397 (iPhone SE) and round 398 (iPhone
  // 14) re-checked on the Pixel 6 device profile (412x915, touch
  // + mobile UA + DSF 2.625). The banner renders in the room view
  // (mx-4), which stays visible when a room is open at phone
  // widths — unlike the list-view banner the round-90 fix moved.
  // It must appear and fit the viewport. This completes the
  // matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notify 6 Denied");
    await page.getByPlaceholder("Email").fill(`r399-no-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notify 6 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notify 6 Room")).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Turn on notifications" }).click();
    const banner = page.getByText("Notifications are blocked. Enable them in browser settings.");
    await expect(banner).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const bannerBox = await banner.boundingBox();
    expect(bannerBox, "blocked banner box").toBeTruthy();
    expect(bannerBox!.x + bannerBox!.width, "blocked banner right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});
