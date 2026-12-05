import { devices, expect, test, type Page } from "@playwright/test";

// Message feedback (round 10 round 34): an agent message's More menu
// offers Helpful (5) / Not helpful (1); the choice is stored
// server-side and shown with a ✓ prefix. No spec covered this flow
// before.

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

async function openMenu(page: Page) {
  const article = page.locator('article[data-sender-type="agent"]').first();
  await expect(article).toBeVisible();
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await expect(article.getByRole("menu")).toBeVisible();
  return article;
}

test("agent message feedback sticks and survives a reload (round 10 round 34)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Feedback Tester", `r34-fb-${Date.now()}@example.com`);
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
  // The demo room seeds one human message only; @-mention the mock
  // helper to get an agent message to give feedback on.
  await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("@Planner Say hello in one short sentence");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator('article[data-sender-type="agent"]').first()).toBeVisible({ timeout: 60000 });
  // Helpful first: the menu shows the ✓ on the chosen item.
  let article = await openMenu(page);
  await article.getByRole("button", { name: "Helpful", exact: true }).click();
  article = await openMenu(page);
  await expect(article.getByRole("button", { name: "Helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
  // Switching to Not helpful moves the ✓.
  await article.getByRole("button", { name: "Not helpful", exact: true }).click();
  article = await openMenu(page);
  await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
  await expect(article.getByRole("button", { name: "Helpful", exact: true })).toBeVisible();
  // Reload: the choice is server truth, not local state.
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
  article = await openMenu(page);
  await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
});

test("agent message feedback sticks and survives a reload at 390px (round 97)", async ({ browser }) => {
  // Round 97: the round-34 feedback flow re-checked at 390px. The
  // demo room is entered via the sidebar's "Try a shared plan" button
  // (the Welcome card's copy is hidden at phone widths, round 91);
  // the ✓ must move between Helpful / Not helpful and survive reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Feedback Narrow Tester");
    await page.getByPlaceholder("Email").fill(`r97-fb-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("@Planner Say hello in one short sentence");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator('article[data-sender-type="agent"]').first()).toBeVisible({ timeout: 60000 });
    // Helpful first: the menu shows the ✓ on the chosen item.
    let article = await openMenu(page);
    await article.getByRole("button", { name: "Helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    // Switching to Not helpful moves the ✓.
    await article.getByRole("button", { name: "Not helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    await expect(article.getByRole("button", { name: "Helpful", exact: true })).toBeVisible();
    // Reload: the choice is server truth, not local state.
    await page.keyboard.press("Escape");
    await page.reload();
    const inRoom = await page.locator("header").getByText("CommonRoom Demo").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "CommonRoom Demo" }).click();
      await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    }
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("agent message feedback sticks and survives a reload at 320px (round 110)", async ({ browser }) => {
  // Round 110: the round-97 flow re-checked at 320px, where the
  // agent message's More menu and the ✓ marker must still work.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Feedback Narrow Tester");
    await page.getByPlaceholder("Email").fill(`r110-fb-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("@Planner Say hello in one short sentence");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator('article[data-sender-type="agent"]').first()).toBeVisible({ timeout: 60000 });
    // Helpful first: the menu shows the ✓ on the chosen item.
    let article = await openMenu(page);
    await article.getByRole("button", { name: "Helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    // Switching to Not helpful moves the ✓.
    await article.getByRole("button", { name: "Not helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    await expect(article.getByRole("button", { name: "Helpful", exact: true })).toBeVisible();
    // Reload: the choice is server truth, not local state.
    await page.keyboard.press("Escape");
    await page.reload();
    const inRoom = await page.locator("header").getByText("CommonRoom Demo").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "CommonRoom Demo" }).click();
      await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    }
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("agent message feedback sticks and survives a reload on Galaxy S24 (round 372)", async ({ browser }) => {
  // Round 372: the round-97 feedback flow (iPhone 15) and round
  // 110 (320px) re-checked on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3 — the narrowest real
  // device). The demo room is entered via the sidebar's "Try a
  // shared plan" button; the ✓ must move between Helpful / Not
  // helpful and survive reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Feedback S24 Tester");
    await page.getByPlaceholder("Email").fill(`r372-fb-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("@Planner Say hello in one short sentence");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator('article[data-sender-type="agent"]').first()).toBeVisible({ timeout: 60000 });
    // Helpful first: the menu shows the ✓ on the chosen item.
    let article = await openMenu(page);
    await article.getByRole("button", { name: "Helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    // Switching to Not helpful moves the ✓.
    await article.getByRole("button", { name: "Not helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    await expect(article.getByRole("button", { name: "Helpful", exact: true })).toBeVisible();
    // Reload: the choice is server truth, not local state.
    await page.keyboard.press("Escape");
    await page.reload();
    const inRoom = await page.locator("header").getByText("CommonRoom Demo").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "CommonRoom Demo" }).click();
      await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    }
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("agent message feedback sticks and survives a reload on iPhone SE (round 373)", async ({ browser }) => {
  // Round 373: the round-97 feedback flow (iPhone 15) and round
  // 372 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The demo room is
  // entered via the sidebar's "Try a shared plan" button; the ✓
  // must move between Helpful / Not helpful and survive reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Feedback SE Tester");
    await page.getByPlaceholder("Email").fill(`r373-fb-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("@Planner Say hello in one short sentence");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator('article[data-sender-type="agent"]').first()).toBeVisible({ timeout: 60000 });
    // Helpful first: the menu shows the ✓ on the chosen item.
    let article = await openMenu(page);
    await article.getByRole("button", { name: "Helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    // Switching to Not helpful moves the ✓.
    await article.getByRole("button", { name: "Not helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    await expect(article.getByRole("button", { name: "Helpful", exact: true })).toBeVisible();
    // Reload: the choice is server truth, not local state.
    await page.keyboard.press("Escape");
    await page.reload();
    const inRoom = await page.locator("header").getByText("CommonRoom Demo").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "CommonRoom Demo" }).click();
      await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    }
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("agent message feedback sticks and survives a reload on Pixel 6a (round 374)", async ({ browser }) => {
  // Round 374: the round-97 feedback flow (iPhone 15), round 372
  // (Galaxy S24) and round 373 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The demo room is entered via the sidebar's "Try a
  // shared plan" button; the ✓ must move between Helpful / Not
  // helpful and survive reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Feedback 6a Tester");
    await page.getByPlaceholder("Email").fill(`r374-fb-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("@Planner Say hello in one short sentence");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator('article[data-sender-type="agent"]').first()).toBeVisible({ timeout: 60000 });
    // Helpful first: the menu shows the ✓ on the chosen item.
    let article = await openMenu(page);
    await article.getByRole("button", { name: "Helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    // Switching to Not helpful moves the ✓.
    await article.getByRole("button", { name: "Not helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    await expect(article.getByRole("button", { name: "Helpful", exact: true })).toBeVisible();
    // Reload: the choice is server truth, not local state.
    await page.keyboard.press("Escape");
    await page.reload();
    const inRoom = await page.locator("header").getByText("CommonRoom Demo").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "CommonRoom Demo" }).click();
      await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    }
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("agent message feedback sticks and survives a reload on iPhone 14 (round 375)", async ({ browser }) => {
  // Round 375: the round-97 feedback flow (iPhone 15), round 372
  // (Galaxy S24), round 373 (iPhone SE) and round 374 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The demo room is entered via the sidebar's
  // "Try a shared plan" button; the ✓ must move between Helpful /
  // Not helpful and survive reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Feedback 14 Tester");
    await page.getByPlaceholder("Email").fill(`r375-fb-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("@Planner Say hello in one short sentence");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator('article[data-sender-type="agent"]').first()).toBeVisible({ timeout: 60000 });
    // Helpful first: the menu shows the ✓ on the chosen item.
    let article = await openMenu(page);
    await article.getByRole("button", { name: "Helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    // Switching to Not helpful moves the ✓.
    await article.getByRole("button", { name: "Not helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    await expect(article.getByRole("button", { name: "Helpful", exact: true })).toBeVisible();
    // Reload: the choice is server truth, not local state.
    await page.keyboard.press("Escape");
    await page.reload();
    const inRoom = await page.locator("header").getByText("CommonRoom Demo").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "CommonRoom Demo" }).click();
      await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    }
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("agent message feedback sticks and survives a reload on Pixel 6 (round 376)", async ({ browser }) => {
  // Round 376: the round-97 feedback flow (iPhone 15), round 372
  // (Galaxy S24), round 373 (iPhone SE), round 374 (Pixel 6a)
  // and round 375 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The demo
  // room is entered via the sidebar's "Try a shared plan"
  // button; the ✓ must move between Helpful / Not helpful and
  // survive reload. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Feedback 6 Tester");
    await page.getByPlaceholder("Email").fill(`r376-fb-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill("@Planner Say hello in one short sentence");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator('article[data-sender-type="agent"]').first()).toBeVisible({ timeout: 60000 });
    // Helpful first: the menu shows the ✓ on the chosen item.
    let article = await openMenu(page);
    await article.getByRole("button", { name: "Helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    // Switching to Not helpful moves the ✓.
    await article.getByRole("button", { name: "Not helpful", exact: true }).click();
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
    await expect(article.getByRole("button", { name: "Helpful", exact: true })).toBeVisible();
    // Reload: the choice is server truth, not local state.
    await page.keyboard.press("Escape");
    await page.reload();
    const inRoom = await page.locator("header").getByText("CommonRoom Demo").waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    if (!inRoom) {
      await page.locator("aside").getByRole("button", { name: "CommonRoom Demo" }).click();
      await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible({ timeout: 30000 });
    }
    article = await openMenu(page);
    await expect(article.getByRole("button", { name: "Not helpful", exact: true }).locator('svg[data-icon="check"]')).toBeVisible();
  } finally {
    await ctx.close();
  }
});
