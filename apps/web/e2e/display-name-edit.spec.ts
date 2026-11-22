import { devices, expect, test, type Page } from "@playwright/test";

// Display name edit (round 10 round 11): the display name could only
// be set at registration. Clicking the name in the sidebar now opens
// an inline edit (PATCH /auth/me); saving updates the sidebar and the
// People panel.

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

test("the display name can be changed from the sidebar (round 10 round 11)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Old Display", `r11-display-${Date.now()}@example.com`);
  await createRoom(page, "Display Name Room");
  await page.locator("aside").getByTitle("Click to change your display name").click();
  const input = page.getByLabel("Display name");
  await expect(input).toBeVisible({ timeout: 15000 });
  await expect(input).toHaveValue("Old Display");
  await input.fill("New Display");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // The name appears in the sidebar account button (role button) and in
  // the drawer People panel (a Chip div); the drawer is also an <aside>,
  // so scope the sidebar check to the button's accessible name.
  await expect(page.getByRole("button", { name: "◎ New Display" })).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("Old Display")).toHaveCount(0);
  // The People panel picks the new name up too.
  await page.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
  await expect(page.locator(".context").getByText("● New Display")).toBeVisible({ timeout: 15000 });
});

test("cancelling the edit leaves the name unchanged (round 10 round 11)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Keep Me", `r11-display-b-${Date.now()}@example.com`);
  await createRoom(page, "Display Cancel Room");
  await page.locator("aside").getByTitle("Click to change your display name").click();
  const input = page.getByLabel("Display name");
  await expect(input).toBeVisible({ timeout: 15000 });
  await input.fill("Discarded Name");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("button", { name: "◎ Keep Me" })).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("Discarded Name")).toHaveCount(0);
});

test("the display name can be changed from the sidebar at 390px (round 86)", async ({ browser }) => {
  // Round 86: the round-11 display-name edit flow re-checked at 390px.
  // The sidebar still renders at phone widths (its "New room" button
  // is clickable there), so the name button and its inline edit form
  // must be reachable and usable too.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Old Narrow Display");
    await page.getByPlaceholder("Email").fill(`r86-display-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Display Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Display Narrow Room")).toBeVisible();
    // At phone widths the sidebar collapses to 0x0 once inside a room
    // (one-column layout, round 52): the name button is only reachable
    // from the room list, via "Back to rooms" (probe e2e-r86-probe.log).
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.locator("aside").getByTitle("Click to change your display name").click();
    const input = page.getByLabel("Display name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old Narrow Display");
    const viewport = page.viewportSize()!;
    const saveBtn = page.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "save button right edge").toBeLessThanOrEqual(viewport.width);
    await input.fill("New Narrow Display");
    await saveBtn.click();
    await expect(page.getByRole("button", { name: "◎ New Narrow Display" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Old Narrow Display")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the display name can be changed from the sidebar at 320px (round 115)", async ({ browser }) => {
  // Round 115: the round-86 flow re-checked at 320px. The sidebar
  // collapses to 0x0 once inside a room (round 86), so the name
  // button is only reachable from the room list, via "Back to rooms".
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Old Narrow Display");
    await page.getByPlaceholder("Email").fill(`r115-display-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Display Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Display Narrow Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.locator("aside").getByTitle("Click to change your display name").click();
    const input = page.getByLabel("Display name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old Narrow Display");
    const viewport = page.viewportSize()!;
    const saveBtn = page.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "save button right edge").toBeLessThanOrEqual(viewport.width);
    await input.fill("New Narrow Display");
    await saveBtn.click();
    await expect(page.getByRole("button", { name: "◎ New Narrow Display" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Old Narrow Display")).toHaveCount(0);
    await page.reload();
    // Reload auto-selects the first room (loadGroups), which collapses
    // the sidebar to 0x0 at 320px — the name button is only reachable
    // from the room list, so go back first (CI #262/#263: waiting 60s
    // here did not help; the button is hidden inside a room, not slow).
    await expect(page.locator("header").getByText("Display Narrow Room")).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "◎ New Narrow Display" })).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the display name can be changed from the sidebar on Galaxy S24 (round 480)", async ({ browser }) => {
  // Round 480: the round-86 display-name edit flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). The sidebar
  // still renders at phone widths (its "New room" button is
  // clickable there), so the name button and its inline edit form
  // must be reachable and usable too. At phone widths the sidebar
  // collapses to 0x0 once inside a room (one-column layout, round
  // 52): the name button is only reachable from the room list,
  // via "Back to rooms".
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Old S24 Display");
    await page.getByPlaceholder("Email").fill(`r480-display-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Display S24 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Display S24 Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.locator("aside").getByTitle("Click to change your display name").click();
    const input = page.getByLabel("Display name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old S24 Display");
    const viewport = page.viewportSize()!;
    const saveBtn = page.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "save button right edge").toBeLessThanOrEqual(viewport.width);
    await input.fill("New S24 Display");
    await saveBtn.click();
    await expect(page.getByRole("button", { name: "◎ New S24 Display" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Old S24 Display")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the display name can be changed from the sidebar on iPhone SE (round 481)", async ({ browser }) => {
  // Round 481: the round-86 display-name edit flow (iPhone 15)
  // and round 480 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). The sidebar
  // still renders at phone widths (its "New room" button is
  // clickable there), so the name button and its inline edit form
  // must be reachable and usable too. At phone widths the sidebar
  // collapses to 0x0 once inside a room (one-column layout, round
  // 52): the name button is only reachable from the room list,
  // via "Back to rooms".
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Old SE Display");
    await page.getByPlaceholder("Email").fill(`r481-display-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Display SE Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Display SE Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.locator("aside").getByTitle("Click to change your display name").click();
    const input = page.getByLabel("Display name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old SE Display");
    const viewport = page.viewportSize()!;
    const saveBtn = page.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "save button right edge").toBeLessThanOrEqual(viewport.width);
    await input.fill("New SE Display");
    await saveBtn.click();
    await expect(page.getByRole("button", { name: "◎ New SE Display" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Old SE Display")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the display name can be changed from the sidebar on Pixel 6a (round 482)", async ({ browser }) => {
  // Round 482: the round-86 display-name edit flow (iPhone 15),
  // round 480 (Galaxy S24) and round 481 (iPhone SE) re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). The sidebar still renders at phone widths (its
  // "New room" button is clickable there), so the name button and
  // its inline edit form must be reachable and usable too. At
  // phone widths the sidebar collapses to 0x0 once inside a room
  // (one-column layout, round 52): the name button is only
  // reachable from the room list, via "Back to rooms".
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Old 6a Display");
    await page.getByPlaceholder("Email").fill(`r482-display-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Display 6a Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Display 6a Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.locator("aside").getByTitle("Click to change your display name").click();
    const input = page.getByLabel("Display name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old 6a Display");
    const viewport = page.viewportSize()!;
    const saveBtn = page.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "save button right edge").toBeLessThanOrEqual(viewport.width);
    await input.fill("New 6a Display");
    await saveBtn.click();
    await expect(page.getByRole("button", { name: "◎ New 6a Display" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Old 6a Display")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the display name can be changed from the sidebar on iPhone 14 (round 483)", async ({ browser }) => {
  // Round 483: the round-86 display-name edit flow (iPhone 15),
  // round 480 (Galaxy S24), round 481 (iPhone SE) and round 482
  // (Pixel 6a) re-checked on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). The sidebar still
  // renders at phone widths (its "New room" button is clickable
  // there), so the name button and its inline edit form must be
  // reachable and usable too. At phone widths the sidebar
  // collapses to 0x0 once inside a room (one-column layout, round
  // 52): the name button is only reachable from the room list,
  // via "Back to rooms".
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Old 14 Display");
    await page.getByPlaceholder("Email").fill(`r483-display-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Display 14 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Display 14 Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.locator("aside").getByTitle("Click to change your display name").click();
    const input = page.getByLabel("Display name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old 14 Display");
    const viewport = page.viewportSize()!;
    const saveBtn = page.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "save button right edge").toBeLessThanOrEqual(viewport.width);
    await input.fill("New 14 Display");
    await saveBtn.click();
    await expect(page.getByRole("button", { name: "◎ New 14 Display" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Old 14 Display")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the display name can be changed from the sidebar on Pixel 6 (round 484)", async ({ browser }) => {
  // Round 484: the round-86 display-name edit flow (iPhone 15),
  // round 480 (Galaxy S24), round 481 (iPhone SE), round 482
  // (Pixel 6a) and round 483 (iPhone 14) re-checked on the Pixel
  // 6 device profile (412x915, touch + mobile UA + DSF 2.625).
  // The sidebar still renders at phone widths (its "New room"
  // button is clickable there), so the name button and its inline
  // edit form must be reachable and usable too. At phone widths
  // the sidebar collapses to 0x0 once inside a room (one-column
  // layout, round 52): the name button is only reachable from the
  // room list, via "Back to rooms". This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Old 6 Display");
    await page.getByPlaceholder("Email").fill(`r484-display-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Display 6 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Display 6 Room")).toBeVisible();
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.locator("aside").getByTitle("Click to change your display name").click();
    const input = page.getByLabel("Display name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old 6 Display");
    const viewport = page.viewportSize()!;
    const saveBtn = page.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "save button right edge").toBeLessThanOrEqual(viewport.width);
    await input.fill("New 6 Display");
    await saveBtn.click();
    await expect(page.getByRole("button", { name: "◎ New 6 Display" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Old 6 Display")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
