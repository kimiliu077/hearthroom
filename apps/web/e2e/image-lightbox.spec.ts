import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Image lightbox (round 10 round 9): images only had an inline preview
// capped at max-h-72, with no way to see them full-size. Clicking the
// inline preview now opens a lightbox (max 90vh / 92vw); Escape,
// the × button, or the backdrop closes it. Room + DM share one overlay.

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

// A real 1200x900 PNG, so the inline preview (capped at 288px tall)
// is visibly smaller than the lightbox (up to 90vh).
async function bigPng(page: Page): Promise<Buffer> {
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1200; c.height = 900;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#c0392b"; ctx.fillRect(0, 0, 1200, 900);
    ctx.fillStyle = "#ffffff"; ctx.font = "80px sans-serif"; ctx.fillText("LIGHTBOX", 300, 470);
    return c.toDataURL("image/png");
  });
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

async function openLightboxFromArticle(page: Page, text: string, minHeight = 300) {
  const article = page.locator("article[data-message-id]").filter({ hasText: text }).first();
  // The toggle reads "Preview image" while collapsed and "Hide image"
  // while expanded; a second open must not assume the collapsed state
  // (the inline preview stays expanded after the first open).
  const toggle = article.getByRole("button", { name: /Preview image|Hide image/ });
  await expect(toggle).toBeVisible({ timeout: 15000 });
  if ((await toggle.textContent())?.includes("Preview image")) {
    await toggle.click();
  }
  const inline = article.locator("img");
  await expect(inline).toBeVisible({ timeout: 15000 });
  const inlineBox = await inline.boundingBox();
  expect(inlineBox).not.toBeNull();
  expect(inlineBox!.height).toBeLessThanOrEqual(288);
  await inline.click();
  const dialog = page.getByRole("dialog", { name: "Image preview" });
  await expect(dialog).toBeVisible({ timeout: 15000 });
  const big = dialog.locator("img");
  const bigBox = await big.boundingBox();
  expect(bigBox).not.toBeNull();
  // At 390px the 92vw cap binds first (361px wide -> 271px tall for
  // the 1200x900 test image), so the floor is lower than at 1280px.
  expect(bigBox!.height).toBeGreaterThan(minHeight);
  return dialog;
}

test("clicking a room image preview opens a full-size lightbox (round 10 round 9)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Lightbox Owner", `r9-lightbox-owner-${Date.now()}@example.com`);
  await createRoom(page, "Lightbox Room");
  await page.locator('input[type="file"]').setInputFiles({ name: "big.png", buffer: await bigPng(page), mimeType: "image/png" });
  await expect(page.getByText("big.png")).toBeVisible();
  await page.getByPlaceholder(/Share a thought/).fill("our big photo");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("article[data-message-id]").filter({ hasText: "our big photo" })).toBeVisible({ timeout: 15000 });
  const dialog = await openLightboxFromArticle(page, "our big photo");
  // Escape closes it.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // Backdrop click closes it too.
  await openLightboxFromArticle(page, "our big photo");
  await page.mouse.click(10, 10);
  await expect(page.getByRole("dialog", { name: "Image preview" })).toHaveCount(0);
});

test("the same lightbox works for a DM image (round 10 round 9)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Lightbox Owner B", `r9-lightbox-owner-b-${unique}@example.com`);
    await createRoom(owner, "Lightbox DM Room");
    await register(member, "Lightbox Member", `r9-lightbox-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r9-lightbox-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Lightbox DM Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Message" }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    // The DM thread is created asynchronously after the dialog opens,
    // and the file input stays disabled until it exists: wait for the
    // attach button to enable before choosing a file. Without this the
    // file was chosen while the thread was still null and the upload
    // was silently dropped (round 10 round 9, Mac runner).
    await expect(ownerDialog.getByRole("button", { name: "Add attachment" })).toBeEnabled({ timeout: 30000 });
    await ownerDialog.locator('input[type="file"]').setInputFiles({ name: "big.png", buffer: await bigPng(owner), mimeType: "image/png" });
    await expect(ownerDialog.getByText("big.png")).toBeVisible({ timeout: 60000 });
    await ownerDialog.getByPlaceholder("Write a private message").fill("dm big photo");
    await ownerDialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(ownerDialog.getByRole("button", { name: "Preview image" })).toBeVisible({ timeout: 15000 });
    await ownerDialog.getByRole("button", { name: "Preview image" }).click();
    const inline = ownerDialog.locator("img");
    await expect(inline).toBeVisible({ timeout: 15000 });
    await inline.click();
    const dialog = owner.getByRole("dialog", { name: "Image preview" });
    await expect(dialog).toBeVisible({ timeout: 15000 });
    const bigBox = await dialog.locator("img").boundingBox();
    expect(bigBox).not.toBeNull();
    expect(bigBox!.height).toBeGreaterThan(300);
    await owner.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the lightbox fits at 390px (round 54)", async ({ browser }) => {
  // Round 54: the lightbox image is capped at 90vh / 92vw and its
  // close button is absolute right-4 top-4; the 1280px coverage
  // never checked phone widths. The 1200x900 upload would overflow
  // a 393px viewport without the caps.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
      await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(page.getByPlaceholder("Display name")).toBeVisible();
    await page.getByPlaceholder("Display name").fill("Lightbox Mobile");
    await page.getByPlaceholder("Email").fill(`r54-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox Mobile Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "big.png", buffer: await bigPng(page), mimeType: "image/png" });
    await expect(page.getByText("big.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("mobile big photo");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "mobile big photo" })).toBeVisible({ timeout: 15000 });
    const dialog = await openLightboxFromArticle(page, "mobile big photo", 200);
    const viewport = page.viewportSize()!;
    const bigBox = await dialog.locator("img").boundingBox();
    expect(bigBox, "lightbox image box").toBeTruthy();
    expect(bigBox!.width, "lightbox image width").toBeLessThanOrEqual(viewport.width);
    expect(bigBox!.height, "lightbox image height").toBeLessThanOrEqual(viewport.height);
    const closeBtn = dialog.getByRole("button", { name: "Close" });
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "lightbox close box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "lightbox close right edge").toBeLessThanOrEqual(viewport.width);
    await closeBtn.click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the lightbox fits at 320px (round 161)", async ({ browser }) => {
  // Round 161: the round-54 lightbox fit re-checked at 320px, where
  // the 92vw cap binds to ~294px wide (-> ~220px tall for the
  // 1200x900 test image) and the close button must stay in view.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
      await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(page.getByPlaceholder("Display name")).toBeVisible();
    await page.getByPlaceholder("Display name").fill("Lightbox Narrower");
    await page.getByPlaceholder("Email").fill(`r161-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox Narrower Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "big.png", buffer: await bigPng(page), mimeType: "image/png" });
    await expect(page.getByText("big.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("narrower big photo");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "narrower big photo" })).toBeVisible({ timeout: 15000 });
    const dialog = await openLightboxFromArticle(page, "narrower big photo", 180);
    const viewport = page.viewportSize()!;
    const bigBox = await dialog.locator("img").boundingBox();
    expect(bigBox, "lightbox image box").toBeTruthy();
    expect(bigBox!.width, "lightbox image width").toBeLessThanOrEqual(viewport.width);
    expect(bigBox!.height, "lightbox image height").toBeLessThanOrEqual(viewport.height);
    const closeBtn = dialog.getByRole("button", { name: "Close" });
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "lightbox close box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "lightbox close right edge").toBeLessThanOrEqual(viewport.width);
    await closeBtn.click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the lightbox fits on Galaxy S24 (round 234)", async ({ browser }) => {
  // Round 234: the round-54/161 lightbox fit re-checked on the Galaxy
  // S24 device profile (360x780, touch + mobile UA + DSF 3) — the
  // 92vw cap binds to ~331px wide (-> ~248px tall for the 1200x900
  // test image) and the close button must stay in view.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
      await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(page.getByPlaceholder("Display name")).toBeVisible();
    await page.getByPlaceholder("Display name").fill("Lightbox Galaxy");
    await page.getByPlaceholder("Email").fill(`r234-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox Galaxy Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "big.png", buffer: await bigPng(page), mimeType: "image/png" });
    await expect(page.getByText("big.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("galaxy big photo");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "galaxy big photo" })).toBeVisible({ timeout: 15000 });
    const dialog = await openLightboxFromArticle(page, "galaxy big photo", 180);
    const viewport = page.viewportSize()!;
    const bigBox = await dialog.locator("img").boundingBox();
    expect(bigBox, "lightbox image box").toBeTruthy();
    expect(bigBox!.width, "lightbox image width").toBeLessThanOrEqual(viewport.width);
    expect(bigBox!.height, "lightbox image height").toBeLessThanOrEqual(viewport.height);
    const closeBtn = dialog.getByRole("button", { name: "Close" });
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "lightbox close box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "lightbox close right edge").toBeLessThanOrEqual(viewport.width);
    await closeBtn.click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the lightbox fits on iPhone SE (round 404)", async ({ browser }) => {
  // Round 404: the round-54/161/234 lightbox fit re-checked on
  // the iPhone SE device profile (375x667, touch + mobile UA +
  // DSF 2). The lightbox image is capped at 90vh / 92vw and its
  // close button is absolute right-4 top-4; the 1200x900 upload
  // would overflow a 375px viewport without the caps.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
      await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(page.getByPlaceholder("Display name")).toBeVisible();
    await page.getByPlaceholder("Display name").fill("Lightbox SE");
    await page.getByPlaceholder("Email").fill(`r404-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox SE Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "big.png", buffer: await bigPng(page), mimeType: "image/png" });
    await expect(page.getByText("big.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("se big photo");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "se big photo" })).toBeVisible({ timeout: 15000 });
    const dialog = await openLightboxFromArticle(page, "se big photo", 200);
    const viewport = page.viewportSize()!;
    const bigBox = await dialog.locator("img").boundingBox();
    expect(bigBox, "lightbox image box").toBeTruthy();
    expect(bigBox!.width, "lightbox image width").toBeLessThanOrEqual(viewport.width);
    expect(bigBox!.height, "lightbox image height").toBeLessThanOrEqual(viewport.height);
    const closeBtn = dialog.getByRole("button", { name: "Close" });
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "lightbox close box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "lightbox close right edge").toBeLessThanOrEqual(viewport.width);
    await closeBtn.click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the lightbox fits on Pixel 6a (round 405)", async ({ browser }) => {
  // Round 405: the round-54/161/234 lightbox fit and round 404
  // (iPhone SE) re-checked on the Pixel 6a device profile
  // (412x892, touch + mobile UA + DSF 2.63). The lightbox image
  // is capped at 90vh / 92vw and its close button is absolute
  // right-4 top-4; the 1200x900 upload would overflow a 412px
  // viewport without the caps.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
      await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(page.getByPlaceholder("Display name")).toBeVisible();
    await page.getByPlaceholder("Display name").fill("Lightbox 6a");
    await page.getByPlaceholder("Email").fill(`r405-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox 6a Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "big.png", buffer: await bigPng(page), mimeType: "image/png" });
    await expect(page.getByText("big.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("6a big photo");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "6a big photo" })).toBeVisible({ timeout: 15000 });
    const dialog = await openLightboxFromArticle(page, "6a big photo", 200);
    const viewport = page.viewportSize()!;
    const bigBox = await dialog.locator("img").boundingBox();
    expect(bigBox, "lightbox image box").toBeTruthy();
    expect(bigBox!.width, "lightbox image width").toBeLessThanOrEqual(viewport.width);
    expect(bigBox!.height, "lightbox image height").toBeLessThanOrEqual(viewport.height);
    const closeBtn = dialog.getByRole("button", { name: "Close" });
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "lightbox close box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "lightbox close right edge").toBeLessThanOrEqual(viewport.width);
    await closeBtn.click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the lightbox fits on iPhone 14 (round 406)", async ({ browser }) => {
  // Round 406: the round-54/161/234 lightbox fit, round 404
  // (iPhone SE) and round 405 (Pixel 6a) re-checked on the
  // iPhone 14 device profile (390x844, touch + mobile UA + DSF
  // 3). The lightbox image is capped at 90vh / 92vw and its
  // close button is absolute right-4 top-4; the 1200x900 upload
  // would overflow a 390px viewport without the caps.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
      await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(page.getByPlaceholder("Display name")).toBeVisible();
    await page.getByPlaceholder("Display name").fill("Lightbox 14");
    await page.getByPlaceholder("Email").fill(`r406-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox 14 Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "big.png", buffer: await bigPng(page), mimeType: "image/png" });
    await expect(page.getByText("big.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("14 big photo");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "14 big photo" })).toBeVisible({ timeout: 15000 });
    const dialog = await openLightboxFromArticle(page, "14 big photo", 200);
    const viewport = page.viewportSize()!;
    const bigBox = await dialog.locator("img").boundingBox();
    expect(bigBox, "lightbox image box").toBeTruthy();
    expect(bigBox!.width, "lightbox image width").toBeLessThanOrEqual(viewport.width);
    expect(bigBox!.height, "lightbox image height").toBeLessThanOrEqual(viewport.height);
    const closeBtn = dialog.getByRole("button", { name: "Close" });
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "lightbox close box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "lightbox close right edge").toBeLessThanOrEqual(viewport.width);
    await closeBtn.click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the lightbox fits on Pixel 6 (round 407)", async ({ browser }) => {
  // Round 407: the round-54/161/234 lightbox fit, round 404
  // (iPhone SE), round 405 (Pixel 6a) and round 406 (iPhone 14)
  // re-checked on the Pixel 6 device profile (412x915, touch +
  // mobile UA + DSF 2.625). The lightbox image is capped at 90vh
  // / 92vw and its close button is absolute right-4 top-4; the
  // 1200x900 upload would overflow a 412px viewport without the
  // caps. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
      await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(page.getByPlaceholder("Display name")).toBeVisible();
    await page.getByPlaceholder("Display name").fill("Lightbox 6");
    await page.getByPlaceholder("Email").fill(`r407-lightbox-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Lightbox 6 Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "big.png", buffer: await bigPng(page), mimeType: "image/png" });
    await expect(page.getByText("big.png")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("6 big photo");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "6 big photo" })).toBeVisible({ timeout: 15000 });
    const dialog = await openLightboxFromArticle(page, "6 big photo", 200);
    const viewport = page.viewportSize()!;
    const bigBox = await dialog.locator("img").boundingBox();
    expect(bigBox, "lightbox image box").toBeTruthy();
    expect(bigBox!.width, "lightbox image width").toBeLessThanOrEqual(viewport.width);
    expect(bigBox!.height, "lightbox image height").toBeLessThanOrEqual(viewport.height);
    const closeBtn = dialog.getByRole("button", { name: "Close" });
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "lightbox close box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "lightbox close right edge").toBeLessThanOrEqual(viewport.width);
    await closeBtn.click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
