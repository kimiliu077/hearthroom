import { devices, expect, test, type Page } from "@playwright/test";

// Message edit (round 10 round 26): editing your own message swaps
// the composer into edit mode (banner + Save), the message shows an
// "(edited)" marker, and History shows the original text. Escape
// cancels the edit. No spec covered this flow before.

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

async function openEdit(page: Page, text: string) {
  const article = page.locator("article[data-message-id]", { hasText: text });
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await expect(article.getByRole("menu")).toBeVisible();
  await article.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByText("Editing message")).toBeVisible();
}

test("editing a message marks it edited and keeps the history (round 10 round 26)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Edit Owner", `r26-edit-${Date.now()}@example.com`);
  await createRoom(page, "Edit Room");
  const composer = page.getByPlaceholder("Share a thought · type @ to ask a helper");
  await composer.fill("Edit me original");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const article = page.locator("article[data-message-id]", { hasText: "Edit me original" });
  await expect(article).toBeVisible({ timeout: 15000 });
  // Escape cancels the edit without changing anything. (The handler
  // lives on the composer's keydown, so focus it first.)
  await openEdit(page, "Edit me original");
  await expect(composer).toHaveValue("Edit me original");
  await composer.click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Editing message")).toHaveCount(0);
  // Save the revised text: the marker appears.
  await openEdit(page, "Edit me original");
  await composer.fill("Edit me revised");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const revised = page.locator("article[data-message-id]", { hasText: "Edit me revised" });
  await expect(revised).toBeVisible({ timeout: 15000 });
  await expect(revised.getByText("(edited)")).toBeVisible();
  await expect(page.locator("article[data-message-id]", { hasText: "Edit me original" })).toHaveCount(0);
  // History shows the original text in a native dialog.
  let dialogText = "";
  page.on("dialog", async (dialog) => { dialogText = dialog.message(); await dialog.accept(); });
  await revised.hover();
  await revised.getByRole("button", { name: "More actions" }).click();
  await expect(revised.getByRole("menu")).toBeVisible();
  await revised.getByRole("button", { name: "History", exact: true }).click();
  await expect.poll(() => dialogText, { timeout: 15000 }).toContain("Edit me original");
});

test("editing a message marks it edited at 390px (round 94)", async ({ browser }) => {
  // Round 94: the round-26 message edit flow re-checked at 390px.
  // The article's ••• button is hover-revealed (round 50 proved the
  // hover + menu path works at phone widths); the composer must swap
  // into edit mode, save the revised text and show the (edited) marker.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r94-edit-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edit Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edit Narrow Room")).toBeVisible();
    const composer = page.getByPlaceholder("Share a thought · type @ to ask a helper");
    await composer.fill("Edit me original");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Edit me original" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("menu")).toBeVisible();
    await article.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible();
    await expect(composer).toHaveValue("Edit me original");
    await composer.fill("Edit me revised");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const revised = page.locator("article[data-message-id]", { hasText: "Edit me revised" });
    await expect(revised).toBeVisible({ timeout: 15000 });
    await expect(revised.getByText("(edited)")).toBeVisible();
    await expect(page.locator("article[data-message-id]", { hasText: "Edit me original" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("editing a message marks it edited at 320px (round 107)", async ({ browser }) => {
  // Round 107: the round-94 flow re-checked at 320px, where the
  // message bubble is narrower and the ••• menu + composer edit mode
  // must still work.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r107-edit-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edit Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edit Narrow Room")).toBeVisible();
    const composer = page.getByPlaceholder("Share a thought · type @ to ask a helper");
    await composer.fill("Edit me original");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Edit me original" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("menu")).toBeVisible();
    await article.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible();
    await expect(composer).toHaveValue("Edit me original");
    await composer.fill("Edit me revised");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const revised = page.locator("article[data-message-id]", { hasText: "Edit me revised" });
    await expect(revised).toBeVisible({ timeout: 15000 });
    await expect(revised.getByText("(edited)")).toBeVisible();
    await expect(page.locator("article[data-message-id]", { hasText: "Edit me original" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("editing a message marks it edited on Galaxy S24 (round 357)", async ({ browser }) => {
  // Round 357: the round-94 message edit flow (iPhone 15) and
  // round 107 (320px) re-checked on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3 — the narrowest real
  // device). The article's ••• button is hover-revealed; the
  // composer must swap into edit mode, save the revised text and
  // show the (edited) marker.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit S24 Owner");
    await page.getByPlaceholder("Email").fill(`r357-edit-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edit S24 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edit S24 Room")).toBeVisible();
    const composer = page.getByPlaceholder("Share a thought · type @ to ask a helper");
    await composer.fill("Edit me original");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Edit me original" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("menu")).toBeVisible();
    await article.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible();
    await expect(composer).toHaveValue("Edit me original");
    await composer.fill("Edit me revised");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const revised = page.locator("article[data-message-id]", { hasText: "Edit me revised" });
    await expect(revised).toBeVisible({ timeout: 15000 });
    await expect(revised.getByText("(edited)")).toBeVisible();
    await expect(page.locator("article[data-message-id]", { hasText: "Edit me original" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("editing a message marks it edited on iPhone SE (round 358)", async ({ browser }) => {
  // Round 358: the round-94 message edit flow (iPhone 15) and
  // round 357 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). The article's
  // ••• button is hover-revealed; the composer must swap into
  // edit mode, save the revised text and show the (edited)
  // marker.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit SE Owner");
    await page.getByPlaceholder("Email").fill(`r358-edit-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edit SE Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edit SE Room")).toBeVisible();
    const composer = page.getByPlaceholder("Share a thought · type @ to ask a helper");
    await composer.fill("Edit me original");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Edit me original" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("menu")).toBeVisible();
    await article.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible();
    await expect(composer).toHaveValue("Edit me original");
    await composer.fill("Edit me revised");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const revised = page.locator("article[data-message-id]", { hasText: "Edit me revised" });
    await expect(revised).toBeVisible({ timeout: 15000 });
    await expect(revised.getByText("(edited)")).toBeVisible();
    await expect(page.locator("article[data-message-id]", { hasText: "Edit me original" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("editing a message marks it edited on Pixel 6a (round 359)", async ({ browser }) => {
  // Round 359: the round-94 message edit flow (iPhone 15), round
  // 357 (Galaxy S24) and round 358 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The article's ••• button is hover-revealed; the
  // composer must swap into edit mode, save the revised text and
  // show the (edited) marker.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit 6a Owner");
    await page.getByPlaceholder("Email").fill(`r359-edit-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edit 6a Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edit 6a Room")).toBeVisible();
    const composer = page.getByPlaceholder("Share a thought · type @ to ask a helper");
    await composer.fill("Edit me original");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Edit me original" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("menu")).toBeVisible();
    await article.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible();
    await expect(composer).toHaveValue("Edit me original");
    await composer.fill("Edit me revised");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const revised = page.locator("article[data-message-id]", { hasText: "Edit me revised" });
    await expect(revised).toBeVisible({ timeout: 15000 });
    await expect(revised.getByText("(edited)")).toBeVisible();
    await expect(page.locator("article[data-message-id]", { hasText: "Edit me original" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("editing a message marks it edited on iPhone 14 (round 360)", async ({ browser }) => {
  // Round 360: the round-94 message edit flow (iPhone 15), round
  // 357 (Galaxy S24), round 358 (iPhone SE) and round 359 (Pixel
  // 6a) re-checked on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3). The article's ••• button is
  // hover-revealed; the composer must swap into edit mode, save
  // the revised text and show the (edited) marker.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit 14 Owner");
    await page.getByPlaceholder("Email").fill(`r360-edit-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edit 14 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edit 14 Room")).toBeVisible();
    const composer = page.getByPlaceholder("Share a thought · type @ to ask a helper");
    await composer.fill("Edit me original");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Edit me original" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("menu")).toBeVisible();
    await article.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible();
    await expect(composer).toHaveValue("Edit me original");
    await composer.fill("Edit me revised");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const revised = page.locator("article[data-message-id]", { hasText: "Edit me revised" });
    await expect(revised).toBeVisible({ timeout: 15000 });
    await expect(revised.getByText("(edited)")).toBeVisible();
    await expect(page.locator("article[data-message-id]", { hasText: "Edit me original" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("editing a message marks it edited on Pixel 6 (round 361)", async ({ browser }) => {
  // Round 361: the round-94 message edit flow (iPhone 15), round
  // 357 (Galaxy S24), round 358 (iPhone SE), round 359 (Pixel 6a)
  // and round 360 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The
  // article's ••• button is hover-revealed; the composer must
  // swap into edit mode, save the revised text and show the
  // (edited) marker. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Edit 6 Owner");
    await page.getByPlaceholder("Email").fill(`r361-edit-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edit 6 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edit 6 Room")).toBeVisible();
    const composer = page.getByPlaceholder("Share a thought · type @ to ask a helper");
    await composer.fill("Edit me original");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const article = page.locator("article[data-message-id]", { hasText: "Edit me original" });
    await expect(article).toBeVisible({ timeout: 15000 });
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await expect(article.getByRole("menu")).toBeVisible();
    await article.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Editing message")).toBeVisible();
    await expect(composer).toHaveValue("Edit me original");
    await composer.fill("Edit me revised");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const revised = page.locator("article[data-message-id]", { hasText: "Edit me revised" });
    await expect(revised).toBeVisible({ timeout: 15000 });
    await expect(revised.getByText("(edited)")).toBeVisible();
    await expect(page.locator("article[data-message-id]", { hasText: "Edit me original" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
