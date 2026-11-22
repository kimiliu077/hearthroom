import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Leave room (round 10 round 28): a member leaves from the ••• menu
// after a native confirm; the room vanishes from their sidebar and
// the owner no longer sees them. The owner instead gets Rename +
// Delete room in that menu, never Leave. No spec covered this flow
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

async function createRoom(page: Page, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

test("a member can leave the room, the owner cannot (round 10 round 28)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Leave Owner", `r28-owner-${unique}@example.com`);
    await createRoom(owner, "Leave Room");
    await register(member, "Leave Member", `r28-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r28-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave Room")).toBeVisible({ timeout: 30000 });
    // Dismissing the confirm keeps the member in the room. ("Leave
    // room" also substrings the sidebar room button "# Leave Room",
    // so scope the menu item to the open ••• menu.)
    member.once("dialog", async (dialog) => { await dialog.dismiss(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("header").getByText("Leave Room")).toBeVisible({ timeout: 15000 });
    // Accepting leaves: welcome screen, room gone from the sidebar.
    member.once("dialog", async (dialog) => { await dialog.accept(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.getByText("Make plans together")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByRole("button", { name: "Leave Room" })).toHaveCount(0);
    // The owner still has the room, without the member in it.
    await expect(owner.locator("header").getByText("Leave Room")).toBeVisible();
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(owner.locator(".context").getByText("Leave Member")).toHaveCount(0, { timeout: 15000 });
    // And the owner's menu offers Delete room, never Leave room.
    await owner.getByRole("button", { name: "More room actions" }).click();
    await expect(owner.locator(".room-more-menu").getByRole("button", { name: "Delete room" })).toBeVisible();
    await expect(owner.locator(".room-more-menu").getByRole("button", { name: "Leave room" })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a member can leave the room at 390px (round 88)", async ({ browser }: { browser: Browser }) => {
  // Round 88: the round-28 leave flow re-checked at 390px, where the
  // ••• button sits in the scrollable header row and the menu is
  // fixed right-4 top-20. The welcome hero is hidden at phone widths
  // (round 46), so the post-leave assertions use the sidebar instead
  // of the "Make plans together" heading.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Leave Narrow Owner", `r88-owner-${unique}@example.com`);
    await createRoom(owner, "Leave Narrow Room");
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave Narrow Member");
    await member.getByPlaceholder("Email").fill(`r88-member-${unique}@example.com`);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r88-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave Narrow Room")).toBeVisible({ timeout: 30000 });
    // Dismissing the confirm keeps the member in the room.
    member.once("dialog", async (dialog) => { await dialog.dismiss(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("header").getByText("Leave Narrow Room")).toBeVisible({ timeout: 15000 });
    // Accepting leaves: back at the room list, room gone from sidebar.
    member.once("dialog", async (dialog) => { await dialog.accept(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByRole("button", { name: "Leave Narrow Room" })).toHaveCount(0);
    // The owner still has the room, without the member in it.
    await expect(owner.locator("header").getByText("Leave Narrow Room")).toBeVisible();
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(owner.locator(".context").getByText("Leave Narrow Member")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a member can leave the room at 320px (round 113)", async ({ browser }: { browser: Browser }) => {
  // Round 113: the round-88 flow re-checked at 320px, where the •••
  // button sits in the scrollable header row and the menu is fixed
  // right-4 top-20.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Leave Narrow Owner", `r113-owner-${unique}@example.com`);
    await createRoom(owner, "Leave Narrow Room");
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave Narrow Member");
    await member.getByPlaceholder("Email").fill(`r113-member-${unique}@example.com`);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r113-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave Narrow Room")).toBeVisible({ timeout: 30000 });
    // Dismissing the confirm keeps the member in the room.
    member.once("dialog", async (dialog) => { await dialog.dismiss(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("header").getByText("Leave Narrow Room")).toBeVisible({ timeout: 15000 });
    // Accepting leaves: back at the room list, room gone from sidebar.
    member.once("dialog", async (dialog) => { await dialog.accept(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByRole("button", { name: "Leave Narrow Room" })).toHaveCount(0);
    // The owner still has the room, without the member in it.
    await expect(owner.locator("header").getByText("Leave Narrow Room")).toBeVisible();
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(owner.locator(".context").getByText("Leave Narrow Member")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the room owner can delete a room from its menu at 390px (round 89)", async ({ browser }) => {
  // Round 89: the round-5 delete-room flow re-checked at 390px, where
  // the ••• button sits in the scrollable header row. The welcome hero
  // is hidden at phone widths (round 46), so the post-delete
  // assertions use the sidebar instead of "Make plans together".
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Narrow Tester");
    await page.getByPlaceholder("Email").fill(`r89-delete-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete Narrow Room")).toBeVisible();
    // The composer placeholder is "Share a thought …", not "Message"
    // (round-5 sendMessage idiom); "Message" matches nothing and the
    // fill waits out the whole test timeout.
    await page.getByPlaceholder(/Share a thought/).fill("something to delete with the room");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "something to delete with the room" }).first()).toBeVisible({ timeout: 15000 });
    page.on("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Delete room" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(page.locator("aside").getByRole("button", { name: "Delete Narrow Room" })).toHaveCount(0);
    await expect(page.locator("header").getByText("Delete Narrow Room")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can delete a room from its menu at 320px (round 114)", async ({ browser }) => {
  // Round 114: the round-89 flow re-checked at 320px, where the •••
  // button sits in the scrollable header row.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Narrow Tester");
    await page.getByPlaceholder("Email").fill(`r114-delete-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Delete Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Delete Narrow Room")).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("something to delete with the room");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "something to delete with the room" }).first()).toBeVisible({ timeout: 15000 });
    page.on("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.locator(".room-more-menu").getByRole("button", { name: "Delete room" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(page.locator("aside").getByRole("button", { name: "Delete Narrow Room" })).toHaveCount(0);
    await expect(page.locator("header").getByText("Delete Narrow Room")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("a member can leave the room on Galaxy S24 (round 412)", async ({ browser }: { browser: Browser }) => {
  // Round 412: the round-88 leave flow (iPhone 15) re-checked on
  // the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). The member is on the
  // device profile, the owner on desktop. The ••• button sits in
  // the scrollable header row and the menu is fixed right-4
  // top-20. Dismissing the native confirm keeps the member in the
  // room; accepting leaves it (room gone from the sidebar) and
  // the owner no longer sees the member.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Leave S24 Owner", `r412-owner-${unique}@example.com`);
    await createRoom(owner, "Leave S24 Room");
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave S24 Member");
    await member.getByPlaceholder("Email").fill(`r412-member-${unique}@example.com`);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r412-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave S24 Room")).toBeVisible({ timeout: 30000 });
    // Dismissing the confirm keeps the member in the room.
    member.once("dialog", async (dialog) => { await dialog.dismiss(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("header").getByText("Leave S24 Room")).toBeVisible({ timeout: 15000 });
    // Accepting leaves: back at the room list, room gone from sidebar.
    member.once("dialog", async (dialog) => { await dialog.accept(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByRole("button", { name: "Leave S24 Room" })).toHaveCount(0);
    // The owner still has the room, without the member in it.
    await expect(owner.locator("header").getByText("Leave S24 Room")).toBeVisible();
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(owner.locator(".context").getByText("Leave S24 Member")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a member can leave the room on iPhone SE (round 413)", async ({ browser }: { browser: Browser }) => {
  // Round 413: the round-88 leave flow (iPhone 15) and round 412
  // (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The member is on the
  // device profile, the owner on desktop. The ••• button sits in
  // the scrollable header row and the menu is fixed right-4
  // top-20. Dismissing the native confirm keeps the member in the
  // room; accepting leaves it (room gone from the sidebar) and
  // the owner no longer sees the member.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Leave SE Owner", `r413-owner-${unique}@example.com`);
    await createRoom(owner, "Leave SE Room");
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave SE Member");
    await member.getByPlaceholder("Email").fill(`r413-member-${unique}@example.com`);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r413-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave SE Room")).toBeVisible({ timeout: 30000 });
    // Dismissing the confirm keeps the member in the room.
    member.once("dialog", async (dialog) => { await dialog.dismiss(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("header").getByText("Leave SE Room")).toBeVisible({ timeout: 15000 });
    // Accepting leaves: back at the room list, room gone from sidebar.
    member.once("dialog", async (dialog) => { await dialog.accept(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByRole("button", { name: "Leave SE Room" })).toHaveCount(0);
    // The owner still has the room, without the member in it.
    await expect(owner.locator("header").getByText("Leave SE Room")).toBeVisible();
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(owner.locator(".context").getByText("Leave SE Member")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a member can leave the room on Pixel 6a (round 414)", async ({ browser }: { browser: Browser }) => {
  // Round 414: the round-88 leave flow (iPhone 15), round 412
  // (Galaxy S24) and round 413 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The member is on the device profile, the owner on
  // desktop. The ••• button sits in the scrollable header row and
  // the menu is fixed right-4 top-20. Dismissing the native
  // confirm keeps the member in the room; accepting leaves it
  // (room gone from the sidebar) and the owner no longer sees the
  // member.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Leave 6a Owner", `r414-owner-${unique}@example.com`);
    await createRoom(owner, "Leave 6a Room");
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave 6a Member");
    await member.getByPlaceholder("Email").fill(`r414-member-${unique}@example.com`);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r414-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave 6a Room")).toBeVisible({ timeout: 30000 });
    // Dismissing the confirm keeps the member in the room.
    member.once("dialog", async (dialog) => { await dialog.dismiss(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("header").getByText("Leave 6a Room")).toBeVisible({ timeout: 15000 });
    // Accepting leaves: back at the room list, room gone from sidebar.
    member.once("dialog", async (dialog) => { await dialog.accept(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByRole("button", { name: "Leave 6a Room" })).toHaveCount(0);
    // The owner still has the room, without the member in it.
    await expect(owner.locator("header").getByText("Leave 6a Room")).toBeVisible();
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(owner.locator(".context").getByText("Leave 6a Member")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a member can leave the room on iPhone 14 (round 415)", async ({ browser }: { browser: Browser }) => {
  // Round 415: the round-88 leave flow (iPhone 15), round 412
  // (Galaxy S24), round 413 (iPhone SE) and round 414 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The member is on the device profile, the
  // owner on desktop. The ••• button sits in the scrollable
  // header row and the menu is fixed right-4 top-20. Dismissing
  // the native confirm keeps the member in the room; accepting
  // leaves it (room gone from the sidebar) and the owner no
  // longer sees the member.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Leave 14 Owner", `r415-owner-${unique}@example.com`);
    await createRoom(owner, "Leave 14 Room");
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave 14 Member");
    await member.getByPlaceholder("Email").fill(`r415-member-${unique}@example.com`);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r415-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave 14 Room")).toBeVisible({ timeout: 30000 });
    // Dismissing the confirm keeps the member in the room.
    member.once("dialog", async (dialog) => { await dialog.dismiss(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("header").getByText("Leave 14 Room")).toBeVisible({ timeout: 15000 });
    // Accepting leaves: back at the room list, room gone from sidebar.
    member.once("dialog", async (dialog) => { await dialog.accept(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByRole("button", { name: "Leave 14 Room" })).toHaveCount(0);
    // The owner still has the room, without the member in it.
    await expect(owner.locator("header").getByText("Leave 14 Room")).toBeVisible();
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(owner.locator(".context").getByText("Leave 14 Member")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a member can leave the room on Pixel 6 (round 416)", async ({ browser }: { browser: Browser }) => {
  // Round 416: the round-88 leave flow (iPhone 15), round 412
  // (Galaxy S24), round 413 (iPhone SE), round 414 (Pixel 6a)
  // and round 415 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The member
  // is on the device profile, the owner on desktop. The •••
  // button sits in the scrollable header row and the menu is
  // fixed right-4 top-20. Dismissing the native confirm keeps
  // the member in the room; accepting leaves it (room gone from
  // the sidebar) and the owner no longer sees the member. This
  // completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Leave 6 Owner", `r416-owner-${unique}@example.com`);
    await createRoom(owner, "Leave 6 Room");
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave 6 Member");
    await member.getByPlaceholder("Email").fill(`r416-member-${unique}@example.com`);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r416-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave 6 Room")).toBeVisible({ timeout: 30000 });
    // Dismissing the confirm keeps the member in the room.
    member.once("dialog", async (dialog) => { await dialog.dismiss(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("header").getByText("Leave 6 Room")).toBeVisible({ timeout: 15000 });
    // Accepting leaves: back at the room list, room gone from sidebar.
    member.once("dialog", async (dialog) => { await dialog.accept(); });
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.locator(".room-more-menu").getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByRole("button", { name: "Leave 6 Room" })).toHaveCount(0);
    // The owner still has the room, without the member in it.
    await expect(owner.locator("header").getByText("Leave 6 Room")).toBeVisible();
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(owner.locator(".context").getByText("Leave 6 Member")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});
