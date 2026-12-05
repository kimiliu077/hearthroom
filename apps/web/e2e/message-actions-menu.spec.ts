import { devices, expect, test } from "@playwright/test";

test("message actions show only ⋯ in the header, with Reply and 3 reactions inside the More menu", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Menu Tester");
  await page.getByPlaceholder("Email").fill(`menu-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();

  const article = page.locator("article[data-message-id]").first();
  await expect(article).toBeVisible();
  await article.hover();
  // The header itself stays short: only the ⋯ toggle; Reply and the
  // 3 quick reactions live inside the menu.
  // Round 1054: the header holds only the ⋯ toggle now; Reply and
  // the 3 quick reactions live inside the ⋯ menu.
  await expect(article.getByRole("button", { name: "Reply" })).toHaveCount(0);
  await expect(article.getByRole("button", { name: "React 👍" })).toHaveCount(0);
  await expect(article.getByRole("button", { name: "More actions" })).toBeVisible();
  // Everything else lives behind the menu until it is opened.
  await expect(article.getByRole("button", { name: /Remember/ })).toHaveCount(0);
  await expect(article.getByRole("button", { name: "Translate" })).toHaveCount(0);

  await article.getByRole("button", { name: "More actions" }).click();
  await expect(article.getByRole("button", { name: "Reply" })).toBeVisible();
  await expect(article.getByRole("button", { name: "React 👍" })).toBeVisible();
  await expect(article.getByRole("button", { name: "React ❤️" })).toBeVisible();
  await expect(article.getByRole("button", { name: "React 😂" })).toBeVisible();
  await expect(article.getByRole("button", { name: "React 🎉" })).toHaveCount(0);
  await expect(article.getByRole("button", { name: "React 🙏" })).toHaveCount(0);
  await expect(article.getByRole("menu")).toBeVisible();
  await expect(article.getByRole("button", { name: /Remember/ })).toBeVisible();
  // The demo room's helpers are mock-only, so Translate is not offered
  // here at all (it could never work and only produced an error banner).
  await expect(article.getByRole("button", { name: "Translate" })).toHaveCount(0);
  await expect(article.getByRole("button", { name: /Share message link/ })).toBeVisible();

  // Escape closes the menu again.
  await page.keyboard.press("Escape");
  await expect(article.getByRole("menu")).toHaveCount(0);
});

test("message actions show only ⋯ in the header and the More menu fits at 390px (round 139)", async ({ browser }) => {
  // Round 139: the desktop row/menu check re-checked at 390px, where
  // the message bubble is narrower and the ⋯ menu must stay inside the
  // viewport. Real room (not demo): the ⋯ toggle is always visible
  // (round 1054).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu Narrow Tester");
    await page.getByPlaceholder("Email").fill(`r139-menu-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Menu Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu Narrow Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Menu check message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Menu check message" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    // Round 1054: the header holds only the ⋯ toggle now; Reply and
    // the 3 quick reactions live inside the ⋯ menu.
    await expect(article.getByRole("button", { name: "Reply" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 👍" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "More actions" })).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toHaveCount(0);
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: "Reply" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 👍" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React ❤️" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 😂" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 🎉" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 🙏" })).toHaveCount(0);
    const menu = article.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toBeVisible();
    await expect(article.getByRole("button", { name: /Share message link/ })).toBeVisible();
    const viewport = page.viewportSize()!;
    const menuBox = await menu.boundingBox();
    expect(menuBox, "message actions menu box").toBeTruthy();
    expect(menuBox!.x, "menu left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(viewport.width);
    await page.keyboard.press("Escape");
    await expect(article.getByRole("menu")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("message actions show only ⋯ in the header and the More menu fits on Galaxy S24 (round 367)", async ({ browser }) => {
  // Round 367: the round-139 message actions flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3 — the narrowest real device). The message
  // bubble is narrower and the ⋯ menu must stay inside the
  // viewport; Escape must close it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu S24 Tester");
    await page.getByPlaceholder("Email").fill(`r367-menu-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Menu S24 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu S24 Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Menu check message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Menu check message" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    // Round 1054: the header holds only the ⋯ toggle now; Reply and
    // the 3 quick reactions live inside the ⋯ menu.
    await expect(article.getByRole("button", { name: "Reply" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 👍" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "More actions" })).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toHaveCount(0);
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: "Reply" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 👍" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React ❤️" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 😂" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 🎉" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 🙏" })).toHaveCount(0);
    const menu = article.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toBeVisible();
    await expect(article.getByRole("button", { name: /Share message link/ })).toBeVisible();
    const viewport = page.viewportSize()!;
    const menuBox = await menu.boundingBox();
    expect(menuBox, "message actions menu box").toBeTruthy();
    expect(menuBox!.x, "menu left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(viewport.width);
    await page.keyboard.press("Escape");
    await expect(article.getByRole("menu")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("message actions show only ⋯ in the header and the More menu fits on iPhone SE (round 368)", async ({ browser }) => {
  // Round 368: the round-139 message actions flow (iPhone 15)
  // and round 367 (Galaxy S24) re-checked on the iPhone SE
  // device profile (375x667, touch + mobile UA + DSF 2). The
  // message bubble is narrower and the ⋯ menu must stay inside
  // the viewport; Escape must close it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu SE Tester");
    await page.getByPlaceholder("Email").fill(`r368-menu-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Menu SE Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu SE Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Menu check message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Menu check message" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    // Round 1054: the header holds only the ⋯ toggle now; Reply and
    // the 3 quick reactions live inside the ⋯ menu.
    await expect(article.getByRole("button", { name: "Reply" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 👍" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "More actions" })).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toHaveCount(0);
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: "Reply" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 👍" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React ❤️" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 😂" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 🎉" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 🙏" })).toHaveCount(0);
    const menu = article.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toBeVisible();
    await expect(article.getByRole("button", { name: /Share message link/ })).toBeVisible();
    const viewport = page.viewportSize()!;
    const menuBox = await menu.boundingBox();
    expect(menuBox, "message actions menu box").toBeTruthy();
    expect(menuBox!.x, "menu left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(viewport.width);
    await page.keyboard.press("Escape");
    await expect(article.getByRole("menu")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("message actions show only ⋯ in the header and the More menu fits on Pixel 6a (round 369)", async ({ browser }) => {
  // Round 369: the round-139 message actions flow (iPhone 15),
  // round 367 (Galaxy S24) and round 368 (iPhone SE) re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). The message bubble is narrower and the ⋯ menu
  // must stay inside the viewport; Escape must close it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu 6a Tester");
    await page.getByPlaceholder("Email").fill(`r369-menu-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Menu 6a Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu 6a Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Menu check message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Menu check message" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    // Round 1054: the header holds only the ⋯ toggle now; Reply and
    // the 3 quick reactions live inside the ⋯ menu.
    await expect(article.getByRole("button", { name: "Reply" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 👍" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "More actions" })).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toHaveCount(0);
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: "Reply" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 👍" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React ❤️" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 😂" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 🎉" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 🙏" })).toHaveCount(0);
    const menu = article.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toBeVisible();
    await expect(article.getByRole("button", { name: /Share message link/ })).toBeVisible();
    const viewport = page.viewportSize()!;
    const menuBox = await menu.boundingBox();
    expect(menuBox, "message actions menu box").toBeTruthy();
    expect(menuBox!.x, "menu left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(viewport.width);
    await page.keyboard.press("Escape");
    await expect(article.getByRole("menu")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("message actions show only ⋯ in the header and the More menu fits on iPhone 14 (round 370)", async ({ browser }) => {
  // Round 370: the round-139 message actions flow (iPhone 15),
  // round 367 (Galaxy S24), round 368 (iPhone SE) and round 369
  // (Pixel 6a) re-checked on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). The message bubble is
  // narrower and the ⋯ menu must stay inside the viewport;
  // Escape must close it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu 14 Tester");
    await page.getByPlaceholder("Email").fill(`r370-menu-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Menu 14 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu 14 Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Menu check message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Menu check message" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    // Round 1054: the header holds only the ⋯ toggle now; Reply and
    // the 3 quick reactions live inside the ⋯ menu.
    await expect(article.getByRole("button", { name: "Reply" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 👍" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "More actions" })).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toHaveCount(0);
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: "Reply" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 👍" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React ❤️" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 😂" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 🎉" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 🙏" })).toHaveCount(0);
    const menu = article.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toBeVisible();
    await expect(article.getByRole("button", { name: /Share message link/ })).toBeVisible();
    const viewport = page.viewportSize()!;
    const menuBox = await menu.boundingBox();
    expect(menuBox, "message actions menu box").toBeTruthy();
    expect(menuBox!.x, "menu left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(viewport.width);
    await page.keyboard.press("Escape");
    await expect(article.getByRole("menu")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("message actions show only ⋯ in the header and the More menu fits on Pixel 6 (round 371)", async ({ browser }) => {
  // Round 371: the round-139 message actions flow (iPhone 15),
  // round 367 (Galaxy S24), round 368 (iPhone SE), round 369
  // (Pixel 6a) and round 370 (iPhone 14) re-checked on the Pixel
  // 6 device profile (412x915, touch + mobile UA + DSF 2.625).
  // The message bubble is narrower and the ⋯ menu must stay
  // inside the viewport; Escape must close it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu 6 Tester");
    await page.getByPlaceholder("Email").fill(`r371-menu-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Menu 6 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu 6 Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Menu check message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Menu check message" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    // Round 1054: the header holds only the ⋯ toggle now; Reply and
    // the 3 quick reactions live inside the ⋯ menu.
    await expect(article.getByRole("button", { name: "Reply" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 👍" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "More actions" })).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toHaveCount(0);
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: "Reply" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 👍" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React ❤️" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 😂" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 🎉" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 🙏" })).toHaveCount(0);
    const menu = article.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toBeVisible();
    await expect(article.getByRole("button", { name: /Share message link/ })).toBeVisible();
    const viewport = page.viewportSize()!;
    const menuBox = await menu.boundingBox();
    expect(menuBox, "message actions menu box").toBeTruthy();
    expect(menuBox!.x, "menu left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(viewport.width);
    await page.keyboard.press("Escape");
    await expect(article.getByRole("menu")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("message actions show only ⋯ in the header and the More menu fits at 320px (round 446)", async ({ browser }) => {
  // Round 446: the round-139 row/menu check (iPhone 15) and
  // rounds 367-371 (Galaxy S24 / iPhone SE / Pixel 6a / iPhone 14
  // / Pixel 6) re-checked at 320px (320x568 viewport — the
  // narrowest width the loop covers). At 320px the action row
  // splits 6+1 with ⋯ on its own second row (accepted tradeoff
  // from round 3, no overflow); the opened ⋯ menu must still sit
  // fully inside the viewport, and Escape must close it. This
  // completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu 320 Tester");
    await page.getByPlaceholder("Email").fill(`r446-menu-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Menu 320 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu 320 Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Menu check message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Menu check message" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    // Round 1054: the header holds only the ⋯ toggle now; Reply and
    // the 3 quick reactions live inside the ⋯ menu.
    await expect(article.getByRole("button", { name: "Reply" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 👍" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "More actions" })).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toHaveCount(0);
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("button", { name: "Reply" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 👍" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React ❤️" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 😂" })).toBeVisible();
    await expect(article.getByRole("button", { name: "React 🎉" })).toHaveCount(0);
    await expect(article.getByRole("button", { name: "React 🙏" })).toHaveCount(0);
    const menu = article.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(article.getByRole("button", { name: /Remember/ })).toBeVisible();
    await expect(article.getByRole("button", { name: /Share message link/ })).toBeVisible();
    const viewport = page.viewportSize()!;
    const menuBox = await menu.boundingBox();
    expect(menuBox, "message actions menu box").toBeTruthy();
    expect(menuBox!.x, "menu left").toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(viewport.width);
    await page.keyboard.press("Escape");
    await expect(article.getByRole("menu")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
