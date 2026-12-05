import { devices, expect, test } from "@playwright/test";

async function register(page: any) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  const email = "edge-" + Date.now() + "-" + Math.random().toString(36).slice(2) + "@example.com";
  await page.getByPlaceholder("Display name").fill("Edge Case User");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  return { email, password: "safe-password-123" };
}

test("registration errors and login survive a page reload", async ({ page }) => {
  const account = await register(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  // Sign out resets the auth mode to sign-in (round 10 round 42): after
  // registering, the form must NOT stay in Create account mode.
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
  await page.getByPlaceholder("Email").fill(account.email);
  await page.getByPlaceholder("Password (7+ characters)").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid credentials")).toBeVisible();

  await page.getByPlaceholder("Password (7+ characters)").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cr_access_token"))).toBeNull();
  await page.reload();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
});

test("empty rooms handle whitespace, editing, deleting, replies, search, and refresh", async ({ page }) => {
  await register(page);
  await page.getByRole("button", { name: "Create empty room" }).click();
  await page.getByPlaceholder("Room name").fill("Edge Room");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText("Edge Room")).toBeVisible();

  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.fill("   ");
  // Whitespace-only input shows the mic, not Send (mic/Send share one
  // slot since the 2026-11-08 composer rework): there is nothing to
  // send, so no message can be created.
  await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
  await expect(page.locator('form.composer button[title="Record voice"]')).toBeVisible();
  await expect(page.getByText("Start the conversation")).toBeVisible();

  await composer.fill("Original edge message");
  await page.getByRole("button", { name: "Send" }).click();
  const message = page.locator("article").getByText("Original edge message", { exact: true });
  await expect(message).toBeVisible({ timeout: 15000 });

  const article = message.locator("xpath=ancestor::article");
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await article.getByRole("button", { name: "Edit" }).click();
  await composer.fill("Edited edge message");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
  await expect(page.getByText("Original edge message", { exact: true })).toHaveCount(0);

  const edited = page.getByText("Edited edge message", { exact: true });
  const editedArticle = edited.locator("xpath=ancestor::article");
  await editedArticle.hover();
  await editedArticle.getByRole("button", { name: "More actions" }).click();
  await editedArticle.getByRole("button", { name: "Reply" }).click();
  await expect(page.getByText(/Replying to/)).toBeVisible();
  await composer.fill("A threaded follow-up");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();

  await page.getByPlaceholder("Search messages").fill("does-not-exist");
  await expect(page.getByText("No matching messages")).toBeVisible();
  await page.getByPlaceholder("Search messages").fill("Edited edge message");
  await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();

  await page.getByPlaceholder("Search messages").fill("");
  const current = page.getByText("Edited edge message", { exact: true });
  const currentArticle = current.locator("xpath=ancestor::article");
  await currentArticle.hover();
  page.once("dialog", (dialog) => dialog.accept());
  await currentArticle.getByRole("button", { name: "More actions" }).click();
  await currentArticle.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();
  await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
});

test("memory, decisions, actions, and context visibility persist", async ({ page }) => {
  await register(page);
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();

  await page.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
  await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Revoke me later");
  const memoryCreated = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith("/memories"),
  );
  await page.getByRole("button", { name: "Add memory" }).click();
  expect((await memoryCreated).status()).toBe(201);
  const memory = page.getByText("Revoke me later", { exact: true });
  await expect(memory).toBeVisible();
  await page.getByRole("button", { name: "Revoke" }).last().click();
  await expect(page.getByText("Revoke me later", { exact: true })).toHaveCount(0);

  await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
  await page.getByPlaceholder("What are we planning?").fill("Edge decision");
  await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("A reversible decision");
  await page.getByRole("button", { name: "Create plan" }).click();
  const decision = page.getByText("Edge decision", { exact: true });
  await expect(decision).toBeVisible();
  await page.getByRole("button", { name: "I agree" }).last().click();
  await expect(page.getByText("Everyone agreed", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByPlaceholder("What needs to happen next?").fill("Move me to done");
  await page.getByRole("button", { name: "Add next step" }).click();
  const action = page.getByText("Move me to done");
  await expect(action).toBeVisible();
  // The card carries two selects since round 12 (status first, owner
  // second): .last() used to be the status select and now picks the
  // owner one, which has no DONE option and times out. Scope to the
  // card's first select, like action-status.spec.ts does.
  await page.locator(".context").locator(".rounded-xl", { hasText: "Move me to done" }).locator("select").first().selectOption("DONE");
  await expect(action.locator("..").getByText("✓")).toBeVisible();

  await page.getByRole("button", { name: "Room info" }).click();
  await expect(page.locator(".context nav")).toHaveCount(0);
  await page.getByRole("button", { name: "Room info" }).click();
  await expect(page.locator(".context nav").getByRole("button", { name: "Remember", exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("Move me to done")).toBeVisible();
  await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
  await expect(page.getByText("Everyone agreed", { exact: true })).toBeVisible();
});

test("empty rooms handle whitespace, editing, deleting, replies, search, and refresh at 390px (round 170)", async ({ browser }) => {
  // Round 170: the desktop empty-room flow re-checked at 390px. Two
  // adaptations: the welcome screen's "Create empty room" button is
  // hidden at phone widths (the whole welcome section is display:none
  // below 850px), so the room is created from the sidebar's "New
  // room"; and the desktop search input is hidden, so search goes
  // through the 🔍 mobile row (round 56).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const email = "edge-narrow-" + Date.now() + "-" + Math.random().toString(36).slice(2) + "@example.com";
    await page.getByPlaceholder("Display name").fill("Edge Narrow User");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edge Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edge Narrow Room")).toBeVisible();

    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("   ");
    // Whitespace-only input shows the mic, not Send (mic/Send share
    // one slot since the 2026-11-08 composer rework).
    await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
    await expect(page.locator('form.composer button[title="Record voice"]')).toBeVisible();
    await expect(page.getByText("Start the conversation")).toBeVisible();

    await composer.fill("Original edge message");
    await page.getByRole("button", { name: "Send" }).click();
    const message = page.locator("article").getByText("Original edge message", { exact: true });
    await expect(message).toBeVisible({ timeout: 15000 });

    const article = message.locator("xpath=ancestor::article");
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: "Edit" }).click();
    await composer.fill("Edited edge message");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await expect(page.getByText("Original edge message", { exact: true })).toHaveCount(0);

    const edited = page.getByText("Edited edge message", { exact: true });
    const editedArticle = edited.locator("xpath=ancestor::article");
    await editedArticle.hover();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await editedArticle.getByRole("button", { name: "Reply" }).click();
    await expect(page.getByText(/Replying to/)).toBeVisible();
    await composer.fill("A threaded follow-up");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();

    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible();
    const searchInput = row.locator("input");
    await searchInput.fill("does-not-exist");
    await expect(page.getByText("No matching messages")).toBeVisible();
    await searchInput.fill("Edited edge message");
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await searchInput.fill("");
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);

    const current = page.getByText("Edited edge message", { exact: true });
    const currentArticle = current.locator("xpath=ancestor::article");
    await currentArticle.hover();
    page.once("dialog", (dialog) => dialog.accept());
    await currentArticle.getByRole("button", { name: "More actions" }).click();
    await currentArticle.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("memory, decisions, actions, and context visibility persist at 390px (round 174)", async ({ browser }) => {
  // Round 174: the desktop persistence flow re-checked at 390px. The
  // desktop test uses the demo room; here a real room is used instead
  // (the demo entry sits behind the welcome hero, hidden at phone
  // widths). After a reload the drawer starts closed at 390px, so
  // the post-reload tab checks open it via "Room info" first.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Persist Narrow User");
    await page.getByPlaceholder("Email").fill(`persist-narrow-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Persist Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Persist Narrow Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });

    await page.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
    await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Revoke me later");
    const memoryCreated = page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().endsWith("/memories"),
    );
    await page.getByRole("button", { name: "Add memory" }).click();
    expect((await memoryCreated).status()).toBe(201);
    const memory = page.getByText("Revoke me later", { exact: true });
    await expect(memory).toBeVisible();
    await page.getByRole("button", { name: "Revoke" }).last().click();
    await expect(page.getByText("Revoke me later", { exact: true })).toHaveCount(0);

    await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Edge decision");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("A reversible decision");
    await page.getByRole("button", { name: "Create plan" }).click();
    const decision = page.getByText("Edge decision", { exact: true });
    await expect(decision).toBeVisible();
    await page.getByRole("button", { name: "I agree" }).last().click();
    await expect(page.getByText("Everyone agreed", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByPlaceholder("What needs to happen next?").fill("Move me to done");
    await page.getByRole("button", { name: "Add next step" }).click();
    const action = page.getByText("Move me to done");
    await expect(action).toBeVisible();
    await page.locator(".context").locator(".rounded-xl", { hasText: "Move me to done" }).locator("select").first().selectOption("DONE");
    await expect(action.locator("..").getByText("✓")).toBeVisible();

    // The open drawer overlays the header at 390px, so the "Room
    // info" button sits underneath it and is not clickable while the
    // drawer is open — the drawer closes via its own button (round
    // 52/66), and "Room info" reopens it once closed.
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toBeHidden();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context nav").getByRole("button", { name: "Remember", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator("header").getByText("Persist Narrow Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Move me to done")).toBeVisible();
    await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
    await expect(page.getByText("Everyone agreed", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("empty rooms handle whitespace, editing, deleting, replies, search, and refresh at 320px (round 195)", async ({ browser }) => {
  // Round 195: the round-170 empty-room flow re-checked at 320px.
  // Same adaptations: the room is created from the sidebar's "New
  // room" (the welcome "Create empty room" button is hidden below
  // 850px), and search goes through the 🔍 mobile row (round 56).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const email = "edge-320-" + Date.now() + "-" + Math.random().toString(36).slice(2) + "@example.com";
    await page.getByPlaceholder("Display name").fill("Edge 320 User");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edge 320 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edge 320 Room")).toBeVisible();

    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("   ");
    await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
    await expect(page.locator('form.composer button[title="Record voice"]')).toBeVisible();
    await expect(page.getByText("Start the conversation")).toBeVisible();

    await composer.fill("Original edge message");
    await page.getByRole("button", { name: "Send" }).click();
    const message = page.locator("article").getByText("Original edge message", { exact: true });
    await expect(message).toBeVisible({ timeout: 15000 });

    const article = message.locator("xpath=ancestor::article");
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: "Edit" }).click();
    await composer.fill("Edited edge message");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await expect(page.getByText("Original edge message", { exact: true })).toHaveCount(0);

    const edited = page.getByText("Edited edge message", { exact: true });
    const editedArticle = edited.locator("xpath=ancestor::article");
    await editedArticle.hover();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await editedArticle.getByRole("button", { name: "Reply" }).click();
    await expect(page.getByText(/Replying to/)).toBeVisible();
    await composer.fill("A threaded follow-up");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();

    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible();
    const searchInput = row.locator("input");
    await searchInput.fill("does-not-exist");
    await expect(page.getByText("No matching messages")).toBeVisible();
    await searchInput.fill("Edited edge message");
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await searchInput.fill("");
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);

    const current = page.getByText("Edited edge message", { exact: true });
    const currentArticle = current.locator("xpath=ancestor::article");
    await currentArticle.hover();
    page.once("dialog", (dialog) => dialog.accept());
    await currentArticle.getByRole("button", { name: "More actions" }).click();
    await currentArticle.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("memory, decisions, actions, and context visibility persist at 320px (round 198)", async ({ browser }) => {
  // Round 198: the round-174 persistence flow re-checked at 320px,
  // where the drawer is only 294px wide. Same adaptations: a real
  // room (not the demo room), and the drawer starts closed after a
  // reload, so the post-reload tab checks open it via "Room info"
  // first. The drawer closes via its own "Collapse side panel"
  // button — the open drawer overlays the header, so "Room info"
  // is not clickable while it is open (round 174).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Persist 320 User");
    await page.getByPlaceholder("Email").fill(`persist-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Persist 320 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Persist 320 Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });

    await page.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
    await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Revoke me later");
    const memoryCreated = page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().endsWith("/memories"),
    );
    await page.getByRole("button", { name: "Add memory" }).click();
    expect((await memoryCreated).status()).toBe(201);
    const memory = page.getByText("Revoke me later", { exact: true });
    await expect(memory).toBeVisible();
    await page.getByRole("button", { name: "Revoke" }).last().click();
    await expect(page.getByText("Revoke me later", { exact: true })).toHaveCount(0);

    await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Edge decision");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("A reversible decision");
    await page.getByRole("button", { name: "Create plan" }).click();
    const decision = page.getByText("Edge decision", { exact: true });
    await expect(decision).toBeVisible();
    await page.getByRole("button", { name: "I agree" }).last().click();
    await expect(page.getByText("Everyone agreed", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByPlaceholder("What needs to happen next?").fill("Move me to done");
    await page.getByRole("button", { name: "Add next step" }).click();
    const action = page.getByText("Move me to done");
    await expect(action).toBeVisible();
    await page.locator(".context").locator(".rounded-xl", { hasText: "Move me to done" }).locator("select").first().selectOption("DONE");
    await expect(action.locator("..").getByText("✓")).toBeVisible();

    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toBeHidden();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context nav").getByRole("button", { name: "Remember", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator("header").getByText("Persist 320 Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Move me to done")).toBeVisible();
    await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
    await expect(page.getByText("Everyone agreed", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("empty rooms handle whitespace, editing, deleting, replies, search, and refresh on Pixel 6 (round 200)", async ({ browser }) => {
  // Round 200: the round-170/195 empty-room flow re-checked on the
  // Pixel 6 device profile (412x915, touch + mobile UA + DSF 2.625)
  // — the loop had only used iPhone 15 and bare 320px viewports so
  // far. Same adaptations: sidebar "New room" entry, 🔍 mobile
  // search row.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const email = "edge-pixel6-" + Date.now() + "-" + Math.random().toString(36).slice(2) + "@example.com";
    await page.getByPlaceholder("Display name").fill("Edge Pixel6 User");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edge Pixel6 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edge Pixel6 Room")).toBeVisible();

    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("   ");
    await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
    await expect(page.locator('form.composer button[title="Record voice"]')).toBeVisible();
    await expect(page.getByText("Start the conversation")).toBeVisible();

    await composer.fill("Original edge message");
    await page.getByRole("button", { name: "Send" }).click();
    const message = page.locator("article").getByText("Original edge message", { exact: true });
    await expect(message).toBeVisible({ timeout: 15000 });

    const article = message.locator("xpath=ancestor::article");
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: "Edit" }).click();
    await composer.fill("Edited edge message");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await expect(page.getByText("Original edge message", { exact: true })).toHaveCount(0);

    const edited = page.getByText("Edited edge message", { exact: true });
    const editedArticle = edited.locator("xpath=ancestor::article");
    await editedArticle.hover();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await editedArticle.getByRole("button", { name: "Reply" }).click();
    await expect(page.getByText(/Replying to/)).toBeVisible();
    await composer.fill("A threaded follow-up");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();

    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible();
    const searchInput = row.locator("input");
    await searchInput.fill("does-not-exist");
    await expect(page.getByText("No matching messages")).toBeVisible();
    await searchInput.fill("Edited edge message");
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await searchInput.fill("");
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);

    const current = page.getByText("Edited edge message", { exact: true });
    const currentArticle = current.locator("xpath=ancestor::article");
    await currentArticle.hover();
    page.once("dialog", (dialog) => dialog.accept());
    await currentArticle.getByRole("button", { name: "More actions" }).click();
    await currentArticle.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("memory, decisions, actions, and context visibility persist on Galaxy S24 (round 244)", async ({ browser }) => {
  // Round 244: the round-174/198 persistence flow re-checked on the
  // Galaxy S24 device profile (360x780, touch + mobile UA + DSF 3).
  // Same adaptations: a real room (not the demo room), and the drawer
  // starts closed after a reload, so the post-reload tab checks open
  // it via "Room info" first. The drawer closes via its own
  // "Collapse side panel" button — the open drawer overlays the
  // header, so "Room info" is not clickable while it is open
  // (round 174).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Persist Galaxy User");
    await page.getByPlaceholder("Email").fill(`persist-galaxy-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Persist Galaxy Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Persist Galaxy Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });

    await page.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
    await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Revoke me later");
    const memoryCreated = page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().endsWith("/memories"),
    );
    await page.getByRole("button", { name: "Add memory" }).click();
    expect((await memoryCreated).status()).toBe(201);
    const memory = page.getByText("Revoke me later", { exact: true });
    await expect(memory).toBeVisible();
    await page.getByRole("button", { name: "Revoke" }).last().click();
    await expect(page.getByText("Revoke me later", { exact: true })).toHaveCount(0);

    await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Edge decision");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("A reversible decision");
    await page.getByRole("button", { name: "Create plan" }).click();
    const decision = page.getByText("Edge decision", { exact: true });
    await expect(decision).toBeVisible();
    await page.getByRole("button", { name: "I agree" }).last().click();
    await expect(page.getByText("Everyone agreed", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByPlaceholder("What needs to happen next?").fill("Move me to done");
    await page.getByRole("button", { name: "Add next step" }).click();
    const action = page.getByText("Move me to done");
    await expect(action).toBeVisible();
    await page.locator(".context").locator(".rounded-xl", { hasText: "Move me to done" }).locator("select").first().selectOption("DONE");
    await expect(action.locator("..").getByText("✓")).toBeVisible();

    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toBeHidden();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context nav").getByRole("button", { name: "Remember", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator("header").getByText("Persist Galaxy Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Move me to done")).toBeVisible();
    await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
    await expect(page.getByText("Everyone agreed", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("empty rooms handle whitespace, editing, deleting, replies, search, and refresh on iPhone 14 (round 247)", async ({ browser }) => {
  // Round 247: the round-170/195/200 empty-room flow re-checked on the
  // iPhone 14 device profile (390x844, touch + mobile UA + DSF 3).
  // Same adaptations: sidebar "New room" entry, 🔍 mobile search row.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const email = "edge-iphone14-" + Date.now() + "-" + Math.random().toString(36).slice(2) + "@example.com";
    await page.getByPlaceholder("Display name").fill("Edge iPhone14 User");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edge iPhone14 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edge iPhone14 Room")).toBeVisible();

    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("   ");
    await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
    await expect(page.locator('form.composer button[title="Record voice"]')).toBeVisible();
    await expect(page.getByText("Start the conversation")).toBeVisible();

    await composer.fill("Original edge message");
    await page.getByRole("button", { name: "Send" }).click();
    const message = page.locator("article").getByText("Original edge message", { exact: true });
    await expect(message).toBeVisible({ timeout: 15000 });

    const article = message.locator("xpath=ancestor::article");
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: "Edit" }).click();
    await composer.fill("Edited edge message");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await expect(page.getByText("Original edge message", { exact: true })).toHaveCount(0);

    const edited = page.getByText("Edited edge message", { exact: true });
    const editedArticle = edited.locator("xpath=ancestor::article");
    await editedArticle.hover();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await editedArticle.getByRole("button", { name: "Reply" }).click();
    await expect(page.getByText(/Replying to/)).toBeVisible();
    await composer.fill("A threaded follow-up");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();

    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible();
    const searchInput = row.locator("input");
    await searchInput.fill("does-not-exist");
    await expect(page.getByText("No matching messages")).toBeVisible();
    await searchInput.fill("Edited edge message");
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await searchInput.fill("");
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);

    const current = page.getByText("Edited edge message", { exact: true });
    const currentArticle = current.locator("xpath=ancestor::article");
    await currentArticle.hover();
    page.once("dialog", (dialog) => dialog.accept());
    await currentArticle.getByRole("button", { name: "More actions" }).click();
    await currentArticle.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("empty rooms handle whitespace, editing, deleting, replies, search, and refresh on iPhone SE (round 428)", async ({ browser }) => {
  // Round 428: the round-170 empty-room flow (iPhone 15)
  // re-checked on the iPhone SE device profile (375x667, touch +
  // mobile UA + DSF 2). Whitespace-only input must not send
  // (mic shows instead of Send); edit, reply, mobile search,
  // delete and reload must all behave as on desktop.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const email = "edge-se-" + Date.now() + "-" + Math.random().toString(36).slice(2) + "@example.com";
    await page.getByPlaceholder("Display name").fill("Edge SE User");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edge SE Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edge SE Room")).toBeVisible();

    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("   ");
    // Whitespace-only input shows the mic, not Send (mic/Send share
    // one slot since the 2026-11-08 composer rework).
    await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
    await expect(page.locator('form.composer button[title="Record voice"]')).toBeVisible();
    await expect(page.getByText("Start the conversation")).toBeVisible();

    await composer.fill("Original edge message");
    await page.getByRole("button", { name: "Send" }).click();
    const message = page.locator("article").getByText("Original edge message", { exact: true });
    await expect(message).toBeVisible({ timeout: 15000 });

    const article = message.locator("xpath=ancestor::article");
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: "Edit" }).click();
    await composer.fill("Edited edge message");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await expect(page.getByText("Original edge message", { exact: true })).toHaveCount(0);

    const edited = page.getByText("Edited edge message", { exact: true });
    const editedArticle = edited.locator("xpath=ancestor::article");
    await editedArticle.hover();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await editedArticle.getByRole("button", { name: "Reply" }).click();
    await expect(page.getByText(/Replying to/)).toBeVisible();
    await composer.fill("A threaded follow-up");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();

    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible();
    const searchInput = row.locator("input");
    await searchInput.fill("does-not-exist");
    await expect(page.getByText("No matching messages")).toBeVisible();
    await searchInput.fill("Edited edge message");
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await searchInput.fill("");
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);

    const current = page.getByText("Edited edge message", { exact: true });
    const currentArticle = current.locator("xpath=ancestor::article");
    await currentArticle.hover();
    page.once("dialog", (dialog) => dialog.accept());
    await currentArticle.getByRole("button", { name: "More actions" }).click();
    await currentArticle.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("empty rooms handle whitespace, editing, deleting, replies, search, and refresh on Galaxy S24 (round 429)", async ({ browser }) => {
  // Round 429: the round-170 empty-room flow (iPhone 15) and
  // round 428 (iPhone SE) re-checked on the Galaxy S24 device
  // profile (360x780, touch + mobile UA + DSF 3 — the narrowest
  // real device). Whitespace-only input must not send (mic shows
  // instead of Send); edit, reply, mobile search, delete and
  // reload must all behave as on desktop.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const email = "edge-s24-" + Date.now() + "-" + Math.random().toString(36).slice(2) + "@example.com";
    await page.getByPlaceholder("Display name").fill("Edge S24 User");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edge S24 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edge S24 Room")).toBeVisible();

    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("   ");
    // Whitespace-only input shows the mic, not Send (mic/Send share
    // one slot since the 2026-11-08 composer rework).
    await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
    await expect(page.locator('form.composer button[title="Record voice"]')).toBeVisible();
    await expect(page.getByText("Start the conversation")).toBeVisible();

    await composer.fill("Original edge message");
    await page.getByRole("button", { name: "Send" }).click();
    const message = page.locator("article").getByText("Original edge message", { exact: true });
    await expect(message).toBeVisible({ timeout: 15000 });

    const article = message.locator("xpath=ancestor::article");
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: "Edit" }).click();
    await composer.fill("Edited edge message");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await expect(page.getByText("Original edge message", { exact: true })).toHaveCount(0);

    const edited = page.getByText("Edited edge message", { exact: true });
    const editedArticle = edited.locator("xpath=ancestor::article");
    await editedArticle.hover();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await editedArticle.getByRole("button", { name: "Reply" }).click();
    await expect(page.getByText(/Replying to/)).toBeVisible();
    await composer.fill("A threaded follow-up");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();

    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible();
    const searchInput = row.locator("input");
    await searchInput.fill("does-not-exist");
    await expect(page.getByText("No matching messages")).toBeVisible();
    await searchInput.fill("Edited edge message");
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await searchInput.fill("");
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);

    const current = page.getByText("Edited edge message", { exact: true });
    const currentArticle = current.locator("xpath=ancestor::article");
    await currentArticle.hover();
    page.once("dialog", (dialog) => dialog.accept());
    await currentArticle.getByRole("button", { name: "More actions" }).click();
    await currentArticle.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("empty rooms handle whitespace, editing, deleting, replies, search, and refresh on Pixel 6a (round 430)", async ({ browser }) => {
  // Round 430: the round-170 empty-room flow (iPhone 15), round
  // 428 (iPhone SE) and round 429 (Galaxy S24) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). Whitespace-only input must not send (mic shows
  // instead of Send); edit, reply, mobile search, delete and
  // reload must all behave as on desktop. This completes the
  // matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const email = "edge-6a-" + Date.now() + "-" + Math.random().toString(36).slice(2) + "@example.com";
    await page.getByPlaceholder("Display name").fill("Edge 6a User");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Edge 6a Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Edge 6a Room")).toBeVisible();

    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("   ");
    // Whitespace-only input shows the mic, not Send (mic/Send share
    // one slot since the 2026-11-08 composer rework).
    await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
    await expect(page.locator('form.composer button[title="Record voice"]')).toBeVisible();
    await expect(page.getByText("Start the conversation")).toBeVisible();

    await composer.fill("Original edge message");
    await page.getByRole("button", { name: "Send" }).click();
    const message = page.locator("article").getByText("Original edge message", { exact: true });
    await expect(message).toBeVisible({ timeout: 15000 });

    const article = message.locator("xpath=ancestor::article");
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: "Edit" }).click();
    await composer.fill("Edited edge message");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await expect(page.getByText("Original edge message", { exact: true })).toHaveCount(0);

    const edited = page.getByText("Edited edge message", { exact: true });
    const editedArticle = edited.locator("xpath=ancestor::article");
    await editedArticle.hover();
    await editedArticle.getByRole("button", { name: "More actions" }).click();
    await editedArticle.getByRole("button", { name: "Reply" }).click();
    await expect(page.getByText(/Replying to/)).toBeVisible();
    await composer.fill("A threaded follow-up");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();

    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible();
    const searchInput = row.locator("input");
    await searchInput.fill("does-not-exist");
    await expect(page.getByText("No matching messages")).toBeVisible();
    await searchInput.fill("Edited edge message");
    await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
    await searchInput.fill("");
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);

    const current = page.getByText("Edited edge message", { exact: true });
    const currentArticle = current.locator("xpath=ancestor::article");
    await currentArticle.hover();
    page.once("dialog", (dialog) => dialog.accept());
    await currentArticle.getByRole("button", { name: "More actions" }).click();
    await currentArticle.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();
    await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
