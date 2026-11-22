import { devices, expect, test, type Page } from "@playwright/test";

// Message delete (round 10 round 27): deleting your own message asks
// a native confirm first. Dismissing keeps the message; accepting
// removes it. No spec covered this flow before. (Playwright
// auto-dismisses native dialogs unless a handler is registered, so
// the handler must be in place before the Delete click.)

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

async function sendMessage(page: Page, text: string) {
  await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("article[data-message-id]", { hasText: text })).toBeVisible({ timeout: 15000 });
}

async function openDelete(page: Page, text: string) {
  const article = page.locator("article[data-message-id]", { hasText: text });
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await expect(article.getByRole("menu")).toBeVisible();
  await article.getByRole("button", { name: "Delete", exact: true }).click();
}

test("deleting a message asks first, then removes only that message (round 10 round 27)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Delete Owner", `r27-del-${Date.now()}@example.com`);
  await createRoom(page, "Delete Room");
  await sendMessage(page, "Keep this message");
  await sendMessage(page, "Delete this message");
  // Dismissing the confirm keeps the message.
  page.once("dialog", async (dialog) => { expect(dialog.message()).toContain("Delete this message?"); await dialog.dismiss(); });
  await openDelete(page, "Delete this message");
  await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
  // Accepting removes it; the other message stays.
  page.once("dialog", async (dialog) => { await dialog.accept(); });
  await openDelete(page, "Delete this message");
  await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
  // Reload: the removal must be server truth, not just the live-update
  // event dropping the row from local state.
  await page.reload();
  if (await page.locator("header").getByText("Delete Room").count() === 0) {
    await page.locator("aside").getByRole("button", { name: "Delete Room" }).click();
  }
  await expect(page.locator("header").getByText("Delete Room")).toBeVisible({ timeout: 30000 });
  await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
});

test("deleting a message asks first, then removes only that message at 390px (round 95)", async ({ browser }) => {
  // Round 95: the round-27 message delete flow re-checked at 390px.
  // Same assertions as the desktop test, including the post-reload
  // server-truth check (round 27: the WS broadcast can fake a
  // successful delete in-session). After reload the user auto-enters
  // the first room (round 93); the sidebar fallback covers list view.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r95-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete Narrow Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Keep this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Delete this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Dismissing the confirm keeps the message.
    page.once("dialog", async (dialog) => { expect(dialog.message()).toContain("Delete this message?"); await dialog.dismiss(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Accepting removes it; the other message stays.
    page.once("dialog", async (dialog) => { await dialog.accept(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
    // Reload: the removal must be server truth, not just the live-update
    // event dropping the row from local state. A bare count() right
    // after reload races the auto-enter: it can read 0 while the app
    // is still re-entering the room, and the sidebar collapses to 0x0
    // (round 86) mid-click, hanging the fallback click forever.
    await page.reload();
    const inRoom = await page.locator("header").getByText("Delete Narrow Room").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "Delete Narrow Room" }).click();
      await expect(page.locator("header").getByText("Delete Narrow Room")).toBeVisible({ timeout: 30000 });
    }
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("deleting a message asks first, then removes only that message at 320px (round 108)", async ({ browser }) => {
  // Round 108: the round-95 flow re-checked at 320px, where the •••
  // menu and the native confirm dialog must still work.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r108-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete Narrow Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Keep this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Delete this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Dismissing the confirm keeps the message.
    page.once("dialog", async (dialog) => { expect(dialog.message()).toContain("Delete this message?"); await dialog.dismiss(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Accepting removes it; the other message stays.
    page.once("dialog", async (dialog) => { await dialog.accept(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
    // Reload: server truth, not just the live-update event (round 27).
    // Same round-95 race guard: waitFor visible first, sidebar
    // fallback only on timeout.
    await page.reload();
    const inRoom = await page.locator("header").getByText("Delete Narrow Room").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "Delete Narrow Room" }).click();
      await expect(page.locator("header").getByText("Delete Narrow Room")).toBeVisible({ timeout: 30000 });
    }
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("deleting a message asks first, then removes only that message on Galaxy S24 (round 362)", async ({ browser }) => {
  // Round 362: the round-95 message delete flow (iPhone 15) and
  // round 108 (320px) re-checked on the Galaxy S24 device
  // profile (360x780, touch + mobile UA + DSF 3 — the narrowest
  // real device). Dismissing the native confirm keeps the
  // message; accepting removes only that message, and the
  // removal must be server truth after a reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete S24 Owner");
    await page.getByPlaceholder("Email").fill(`r362-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete S24 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete S24 Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Keep this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Delete this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Dismissing the confirm keeps the message.
    page.once("dialog", async (dialog) => { expect(dialog.message()).toContain("Delete this message?"); await dialog.dismiss(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Accepting removes it; the other message stays.
    page.once("dialog", async (dialog) => { await dialog.accept(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
    // Reload: the removal must be server truth, not just the live-update
    // event dropping the row from local state.
    await page.reload();
    const inRoom = await page.locator("header").getByText("Delete S24 Room").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "Delete S24 Room" }).click();
      await expect(page.locator("header").getByText("Delete S24 Room")).toBeVisible({ timeout: 30000 });
    }
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("deleting a message asks first, then removes only that message on iPhone SE (round 363)", async ({ browser }) => {
  // Round 363: the round-95 message delete flow (iPhone 15) and
  // round 362 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). Dismissing the
  // native confirm keeps the message; accepting removes only
  // that message, and the removal must be server truth after a
  // reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete SE Owner");
    await page.getByPlaceholder("Email").fill(`r363-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete SE Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete SE Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Keep this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Delete this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Dismissing the confirm keeps the message.
    page.once("dialog", async (dialog) => { expect(dialog.message()).toContain("Delete this message?"); await dialog.dismiss(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Accepting removes it; the other message stays.
    page.once("dialog", async (dialog) => { await dialog.accept(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
    // Reload: the removal must be server truth, not just the live-update
    // event dropping the row from local state.
    await page.reload();
    const inRoom = await page.locator("header").getByText("Delete SE Room").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "Delete SE Room" }).click();
      await expect(page.locator("header").getByText("Delete SE Room")).toBeVisible({ timeout: 30000 });
    }
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("deleting a message asks first, then removes only that message on Pixel 6a (round 364)", async ({ browser }) => {
  // Round 364: the round-95 message delete flow (iPhone 15),
  // round 362 (Galaxy S24) and round 363 (iPhone SE) re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). Dismissing the native confirm keeps the message;
  // accepting removes only that message, and the removal must be
  // server truth after a reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 6a Owner");
    await page.getByPlaceholder("Email").fill(`r364-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete 6a Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete 6a Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Keep this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Delete this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Dismissing the confirm keeps the message.
    page.once("dialog", async (dialog) => { expect(dialog.message()).toContain("Delete this message?"); await dialog.dismiss(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Accepting removes it; the other message stays.
    page.once("dialog", async (dialog) => { await dialog.accept(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
    // Reload: the removal must be server truth, not just the live-update
    // event dropping the row from local state.
    await page.reload();
    const inRoom = await page.locator("header").getByText("Delete 6a Room").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "Delete 6a Room" }).click();
      await expect(page.locator("header").getByText("Delete 6a Room")).toBeVisible({ timeout: 30000 });
    }
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("deleting a message asks first, then removes only that message on iPhone 14 (round 365)", async ({ browser }) => {
  // Round 365: the round-95 message delete flow (iPhone 15),
  // round 362 (Galaxy S24), round 363 (iPhone SE) and round 364
  // (Pixel 6a) re-checked on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). Dismissing the native
  // confirm keeps the message; accepting removes only that
  // message, and the removal must be server truth after a reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 14 Owner");
    await page.getByPlaceholder("Email").fill(`r365-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete 14 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete 14 Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Keep this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Delete this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Dismissing the confirm keeps the message.
    page.once("dialog", async (dialog) => { expect(dialog.message()).toContain("Delete this message?"); await dialog.dismiss(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Accepting removes it; the other message stays.
    page.once("dialog", async (dialog) => { await dialog.accept(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
    // Reload: the removal must be server truth, not just the live-update
    // event dropping the row from local state.
    await page.reload();
    const inRoom = await page.locator("header").getByText("Delete 14 Room").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "Delete 14 Room" }).click();
      await expect(page.locator("header").getByText("Delete 14 Room")).toBeVisible({ timeout: 30000 });
    }
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("deleting a message asks first, then removes only that message on Pixel 6 (round 366)", async ({ browser }) => {
  // Round 366: the round-95 message delete flow (iPhone 15),
  // round 362 (Galaxy S24), round 363 (iPhone SE), round 364
  // (Pixel 6a) and round 365 (iPhone 14) re-checked on the Pixel
  // 6 device profile (412x915, touch + mobile UA + DSF 2.625).
  // Dismissing the native confirm keeps the message; accepting
  // removes only that message, and the removal must be server
  // truth after a reload. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 6 Owner");
    await page.getByPlaceholder("Email").fill(`r366-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete 6 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete 6 Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Keep this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("Delete this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Dismissing the confirm keeps the message.
    page.once("dialog", async (dialog) => { expect(dialog.message()).toContain("Delete this message?"); await dialog.dismiss(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toBeVisible({ timeout: 15000 });
    // Accepting removes it; the other message stays.
    page.once("dialog", async (dialog) => { await dialog.accept(); });
    await openDelete(page, "Delete this message");
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
    // Reload: the removal must be server truth, not just the live-update
    // event dropping the row from local state.
    await page.reload();
    const inRoom = await page.locator("header").getByText("Delete 6 Room").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "Delete 6 Room" }).click();
      await expect(page.locator("header").getByText("Delete 6 Room")).toBeVisible({ timeout: 30000 });
    }
    await expect(page.locator("article[data-message-id]", { hasText: "Delete this message" })).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("article[data-message-id]", { hasText: "Keep this message" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});
