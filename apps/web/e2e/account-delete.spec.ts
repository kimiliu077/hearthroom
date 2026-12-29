import { devices, expect, test, type Page } from "@playwright/test";

// Account deletion (round 10 round 33): the sidebar "Delete account"
// button asks for the password in a native prompt, then deletes the
// account and signs out. A wrong password leaves the account alone.
// No spec covered this flow before. (Playwright auto-dismisses native
// dialogs unless a handler is registered, so the handler must be in
// place before the click; prompt dialogs take the password via
// dialog.accept(value).)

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

test("deleting an account needs the right password, then signs out for good (round 10 round 33)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const email = `r33-del-${Date.now()}@example.com`;
  await register(page, "Delete Me", email);
  await createRoom(page, "Delete Account Room");
  // A wrong password leaves the account (and the session) alone.
  // ("Delete account" also substrings the sidebar room button
  // "# Delete Account Room", so match it exactly.)
  page.once("dialog", async (dialog) => { expect(dialog.type()).toBe("prompt"); await dialog.accept("wrong-password-123"); });
  await page.locator("aside").getByTitle("Account settings").click();
  await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
  await expect(page.getByText("Password confirmation failed")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("header").getByText("Delete Account Room")).toBeVisible();
  // The right password deletes the account and signs out.
  page.once("dialog", async (dialog) => { await dialog.accept("safe-password-123"); });
  await page.locator("aside").getByTitle("Account settings").click();
  await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
  // Sign out resets the auth mode to sign-in (round 10 round 42): after
  // deleting, the form must NOT stay in Create account mode.
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
  // The deleted account can no longer sign in. Wait for the login to
  // resolve either way first: asserting the pre-login screen right
  // after the click would pass vacuously before the request returns.
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect.poll(async () => {
    if (await page.getByText("Make plans together").count()) return "welcome";
    if (await page.locator('[role="alert"]').count()) return "error";
    return "pending";
  }, { timeout: 15000 }).toBe("error");
  await expect(page.getByText("Invalid credentials")).toBeVisible();
  await expect(page.getByText("Make plans together")).toHaveCount(0);
});

test("deleting an account needs the right password, then signs out for good at 390px (round 90)", async ({ browser }) => {
  // Round 90: the round-33 account deletion flow re-checked at 390px.
  // The sidebar collapses to 0x0 once inside a room at phone widths
  // (round 86), so "Delete account" is reached from the room list via
  // "Back to rooms". The welcome hero is hidden at phone widths
  // (round 46), so the re-login poll watches the sidebar "New room"
  // button instead of the hero heading.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    const email = `r90-del-${Date.now()}@example.com`;
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Narrow Me");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete Narrow Account Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete Narrow Account Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    // A wrong password leaves the account (and the session) alone.
    page.once("dialog", async (dialog) => { expect(dialog.type()).toBe("prompt"); await dialog.accept("wrong-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByText("Password confirmation failed")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByRole("button", { name: "Delete Narrow Account Room" })).toBeVisible();
    // The right password deletes the account and signs out.
    page.once("dialog", async (dialog) => { await dialog.accept("safe-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
    // The deleted account can no longer sign in. Wait for the login to
    // resolve either way first (round 33): the welcome signal here is
    // the sidebar "New room" button, since the hero is hidden at 390px.
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect.poll(async () => {
      if (await page.locator("aside").getByRole("button", { name: /New room/ }).count()) return "welcome";
      if (await page.getByText("Invalid credentials").count()) return "error";
      return "pending";
    }, { timeout: 15000 }).toBe("error");
    await expect(page.getByText("Invalid credentials")).toBeVisible();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting an account never shows 'Session revoked' on the sign-in screen (round 150)", async ({ page }) => {
  // Round 150: after a voluntary delete, a poll tick that lands after
  // the server-side row is gone (but before sign-out) 401s with
  // "Session revoked" (security.py), and failUnlessPriority puts that
  // text on the sign-in screen — the user just deleted their account
  // on purpose and is told their session was revoked. The DELETE
  // response is held 2.5s so a tick is guaranteed to land in the
  // window: the row is already deleted server-side while the response
  // is held. Desktop width on purpose: the 2s refresh poll only runs
  // with a room open, and at 390px the sidebar (hence Delete account)
  // is only reachable from the room list, where no 2s poll runs — the
  // first version of this probe at 390px could not reproduce it. The
  // WS close does not interfere: the server closes with 1008 and the
  // client returns early for 1008 without any banner.
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const email = `r150-del-${Date.now()}@example.com`;
  await register(page, "Delete Session Me", email);
  await createRoom(page, "Delete Session Room");
  await page.route("**/auth/account", async (route) => {
    const response = await route.fetch();
    await new Promise((r) => setTimeout(r, 2500));
    await route.fulfill({ response });
  });
  page.once("dialog", async (dialog) => { await dialog.accept("safe-password-123"); });
  await page.locator("aside").getByTitle("Account settings").click();
  await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
  // The sign-in screen must not blame a revoked session, and it must
  // say what actually happened.
  await expect(page.getByText("Session revoked")).toHaveCount(0);
  await expect(page.getByText(/account has been deleted|账号已删除/)).toBeVisible({ timeout: 15000 });
});

test("deleting an account needs the right password, then signs out for good at 320px (round 116)", async ({ browser }) => {
  // Round 116: the round-90 flow re-checked at 320px. The wrong-
  // password banner lives at the top of the sidebar (round 90's fix);
  // it must be visible and fit the 320px viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    const email = `r116-del-${Date.now()}@example.com`;
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Narrow Me");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete Narrow Account Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete Narrow Account Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    // A wrong password leaves the account (and the session) alone.
    page.once("dialog", async (dialog) => { expect(dialog.type()).toBe("prompt"); await dialog.accept("wrong-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    const banner = page.getByText("Password confirmation failed");
    await expect(banner).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const bannerBox = await banner.boundingBox();
    expect(bannerBox, "wrong-password banner box").toBeTruthy();
    expect(bannerBox!.x + bannerBox!.width, "wrong-password banner right edge").toBeLessThanOrEqual(viewport.width);
    await expect(page.locator("aside").getByRole("button", { name: "Delete Narrow Account Room" })).toBeVisible();
    // The right password deletes the account and signs out.
    page.once("dialog", async (dialog) => { await dialog.accept("safe-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
    // The deleted account can no longer sign in (round 33 poll).
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect.poll(async () => {
      if (await page.locator("aside").getByRole("button", { name: /New room/ }).count()) return "welcome";
      if (await page.getByText("Invalid credentials").count()) return "error";
      return "pending";
    }, { timeout: 15000 }).toBe("error");
    await expect(page.getByText("Invalid credentials")).toBeVisible();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting an account needs the right password, then signs out for good on Galaxy S24 (round 530)", async ({ browser }) => {
  // Round 530: the round-90 account deletion flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). The sidebar
  // collapses to 0x0 once inside a room at phone widths (round 86),
  // so "Delete account" is reached from the room list via "Back to
  // rooms". The welcome hero is hidden at phone widths (round 46),
  // so the re-login poll watches the sidebar "New room" button
  // instead of the hero heading.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    const email = `r530-del-${Date.now()}@example.com`;
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete S24 Me");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete S24 Account Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete S24 Account Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    // A wrong password leaves the account (and the session) alone.
    page.once("dialog", async (dialog) => { expect(dialog.type()).toBe("prompt"); await dialog.accept("wrong-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByText("Password confirmation failed")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByRole("button", { name: "Delete S24 Account Room" })).toBeVisible();
    // The right password deletes the account and signs out.
    page.once("dialog", async (dialog) => { await dialog.accept("safe-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
    // The deleted account can no longer sign in. Wait for the login to
    // resolve either way first (round 33): the welcome signal here is
    // the sidebar "New room" button, since the hero is hidden at 360px.
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect.poll(async () => {
      if (await page.locator("aside").getByRole("button", { name: /New room/ }).count()) return "welcome";
      if (await page.getByText("Invalid credentials").count()) return "error";
      return "pending";
    }, { timeout: 15000 }).toBe("error");
    await expect(page.getByText("Invalid credentials")).toBeVisible();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting an account needs the right password, then signs out for good on iPhone SE (round 531)", async ({ browser }) => {
  // Round 531: the round-90 account deletion flow (iPhone 15) and
  // round 530 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). The sidebar
  // collapses to 0x0 once inside a room at phone widths (round 86),
  // so "Delete account" is reached from the room list via "Back to
  // rooms". The welcome hero is hidden at phone widths (round 46),
  // so the re-login poll watches the sidebar "New room" button
  // instead of the hero heading.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    const email = `r531-del-${Date.now()}@example.com`;
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete SE Me");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete SE Account Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete SE Account Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    // A wrong password leaves the account (and the session) alone.
    page.once("dialog", async (dialog) => { expect(dialog.type()).toBe("prompt"); await dialog.accept("wrong-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByText("Password confirmation failed")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByRole("button", { name: "Delete SE Account Room" })).toBeVisible();
    // The right password deletes the account and signs out.
    page.once("dialog", async (dialog) => { await dialog.accept("safe-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
    // The deleted account can no longer sign in. Wait for the login to
    // resolve either way first (round 33): the welcome signal here is
    // the sidebar "New room" button, since the hero is hidden at 375px.
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect.poll(async () => {
      if (await page.locator("aside").getByRole("button", { name: /New room/ }).count()) return "welcome";
      if (await page.getByText("Invalid credentials").count()) return "error";
      return "pending";
    }, { timeout: 15000 }).toBe("error");
    await expect(page.getByText("Invalid credentials")).toBeVisible();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting an account needs the right password, then signs out for good on Pixel 6a (round 532)", async ({ browser }) => {
  // Round 532: the round-90 account deletion flow (iPhone 15),
  // round 530 (Galaxy S24) and round 531 (iPhone SE) re-checked on
  // the Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The sidebar collapses to 0x0 once inside a room at phone
  // widths (round 86), so "Delete account" is reached from the room
  // list via "Back to rooms". The welcome hero is hidden at phone
  // widths (round 46), so the re-login poll watches the sidebar "New
  // room" button instead of the hero heading.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    const email = `r532-del-${Date.now()}@example.com`;
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 6a Me");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete 6a Account Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete 6a Account Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    // A wrong password leaves the account (and the session) alone.
    page.once("dialog", async (dialog) => { expect(dialog.type()).toBe("prompt"); await dialog.accept("wrong-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByText("Password confirmation failed")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByRole("button", { name: "Delete 6a Account Room" })).toBeVisible();
    // The right password deletes the account and signs out.
    page.once("dialog", async (dialog) => { await dialog.accept("safe-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
    // The deleted account can no longer sign in. Wait for the login to
    // resolve either way first (round 33): the welcome signal here is
    // the sidebar "New room" button, since the hero is hidden at 412px.
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect.poll(async () => {
      if (await page.locator("aside").getByRole("button", { name: /New room/ }).count()) return "welcome";
      if (await page.getByText("Invalid credentials").count()) return "error";
      return "pending";
    }, { timeout: 15000 }).toBe("error");
    await expect(page.getByText("Invalid credentials")).toBeVisible();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting an account needs the right password, then signs out for good on iPhone 14 (round 533)", async ({ browser }) => {
  // Round 533: the round-90 account deletion flow (iPhone 15),
  // round 530 (Galaxy S24), round 531 (iPhone SE) and round 532
  // (Pixel 6a) re-checked on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). The sidebar collapses to
  // 0x0 once inside a room at phone widths (round 86), so "Delete
  // account" is reached from the room list via "Back to rooms". The
  // welcome hero is hidden at phone widths (round 46), so the
  // re-login poll watches the sidebar "New room" button instead of
  // the hero heading.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    const email = `r533-del-${Date.now()}@example.com`;
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 14 Me");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete 14 Account Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete 14 Account Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    // A wrong password leaves the account (and the session) alone.
    page.once("dialog", async (dialog) => { expect(dialog.type()).toBe("prompt"); await dialog.accept("wrong-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByText("Password confirmation failed")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByRole("button", { name: "Delete 14 Account Room" })).toBeVisible();
    // The right password deletes the account and signs out.
    page.once("dialog", async (dialog) => { await dialog.accept("safe-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
    // The deleted account can no longer sign in. Wait for the login to
    // resolve either way first (round 33): the welcome signal here is
    // the sidebar "New room" button, since the hero is hidden at 390px.
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect.poll(async () => {
      if (await page.locator("aside").getByRole("button", { name: /New room/ }).count()) return "welcome";
      if (await page.getByText("Invalid credentials").count()) return "error";
      return "pending";
    }, { timeout: 15000 }).toBe("error");
    await expect(page.getByText("Invalid credentials")).toBeVisible();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting an account needs the right password, then signs out for good on Pixel 6 (round 534)", async ({ browser }) => {
  // Round 534: the round-90 account deletion flow (iPhone 15),
  // round 530 (Galaxy S24), round 531 (iPhone SE), round 532
  // (Pixel 6a) and round 533 (iPhone 14) re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). The
  // sidebar collapses to 0x0 once inside a room at phone widths
  // (round 86), so "Delete account" is reached from the room list
  // via "Back to rooms". The welcome hero is hidden at phone widths
  // (round 46), so the re-login poll watches the sidebar "New room"
  // button instead of the hero heading. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    const email = `r534-del-${Date.now()}@example.com`;
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 6 Me");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete 6 Account Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete 6 Account Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    // A wrong password leaves the account (and the session) alone.
    page.once("dialog", async (dialog) => { expect(dialog.type()).toBe("prompt"); await dialog.accept("wrong-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByText("Password confirmation failed")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByRole("button", { name: "Delete 6 Account Room" })).toBeVisible();
    // The right password deletes the account and signs out.
    page.once("dialog", async (dialog) => { await dialog.accept("safe-password-123"); });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
    // The deleted account can no longer sign in. Wait for the login to
    // resolve either way first (round 33): the welcome signal here is
    // the sidebar "New room" button, since the hero is hidden at 412px.
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect.poll(async () => {
      if (await page.locator("aside").getByRole("button", { name: /New room/ }).count()) return "welcome";
      if (await page.getByText("Invalid credentials").count()) return "error";
      return "pending";
    }, { timeout: 15000 }).toBe("error");
    await expect(page.getByText("Invalid credentials")).toBeVisible();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
