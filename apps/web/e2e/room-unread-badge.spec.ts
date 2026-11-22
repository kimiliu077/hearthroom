import { devices, expect, test, type Page } from "@playwright/test";

// Sidebar room unread badge (round 10 round 43): when a message lands
// in a room the user is not viewing, the sidebar room button shows a
// count badge; entering the room clears it. The header bell badge and
// the in-room unread divider were covered (notifications.spec,
// round8-regressions); the sidebar room badge itself had no spec.

async function register(page: Page, name: string, email: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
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

test("an unread message in another room shows a sidebar badge until entered (round 10 round 43)", async ({ browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r43-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Badge Member", memberEmail);
    await register(owner, "Badge Owner", `r43-owner-${unique}@example.com`);
    await createRoom(owner, "Badge Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Badge Room")).toBeVisible();
    await createRoom(owner, "Other Room");
    const badgeRoomButton = owner.locator("aside").locator("button", { hasText: "Badge Room" });
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0);
    await sendMessage(member, "hello badge");
    await expect(badgeRoomButton.locator("span.float-right")).toHaveText("1", { timeout: 15000 });
    await badgeRoomButton.click();
    await expect(owner.locator("header").getByText("Badge Room")).toBeVisible();
    await expect(owner.locator("article[data-message-id]", { hasText: "hello badge" })).toBeVisible();
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a 100-char room name does not cover its unread badge (round 63)", async ({ browser }) => {
  // Round 63: the sidebar room button is a block button whose name is
  // an inline span with no truncate (room names go up to 100 chars).
  // A 100-char unbroken name must not paint over the float-right
  // unread badge — the badge is the only signal of an unread message.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r63-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Badge Member", memberEmail);
    await register(owner, "Badge Owner", `r63-owner-${unique}@example.com`);
    const longName = "R".repeat(100);
    await createRoom(owner, longName);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText(longName.slice(0, 20))).toBeVisible({ timeout: 30000 });
    await createRoom(owner, "Other Room");
    const badgeRoomButton = owner.locator("aside").locator("button", { hasText: longName.slice(0, 20) });
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0);
    await sendMessage(member, "hello long badge");
    const badge = badgeRoomButton.locator("span.float-right");
    await expect(badge).toHaveText("1", { timeout: 15000 });
    const buttonBox = await badgeRoomButton.boundingBox();
    const nameBox = await badgeRoomButton.locator("span.nav-label").boundingBox();
    const badgeBox = await badge.boundingBox();
    expect(buttonBox && nameBox && badgeBox, "sidebar boxes").toBeTruthy();
    expect(nameBox!.x + nameBox!.width, "room name right edge").toBeLessThanOrEqual(buttonBox!.x + buttonBox!.width);
    expect(nameBox!.x + nameBox!.width, "room name must not overlap the badge").toBeLessThanOrEqual(badgeBox!.x);
    expect(badgeBox!.x + badgeBox!.width, "badge right edge").toBeLessThanOrEqual(buttonBox!.x + buttonBox!.width);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an unread message in another room shows a sidebar badge until entered at 390px (round 133)", async ({ browser }) => {
  // Round 133: the round-43 flow re-checked at 390px. The sidebar
  // collapses to 0x0 once inside a room at phone widths (round 86),
  // so the badge is read from the room list, via "Back to rooms".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r133-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Badge Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Badge Narrow Owner");
    await owner.getByPlaceholder("Email").fill(`r133-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Badge Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Badge Room")).toBeVisible();
    // At phone widths the sidebar collapses to 0x0 once inside a room
    // (round 86), so the second room is created from the room list.
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await createRoom(owner, "Other Room");
    // In list view the sidebar (and its badges) are visible.
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    const badgeRoomButton = owner.locator("aside").locator("button", { hasText: "Badge Room" });
    await expect(badgeRoomButton).toBeVisible({ timeout: 15000 });
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0);
    await sendMessage(member, "hello badge");
    await expect(badgeRoomButton.locator("span.float-right")).toHaveText("1", { timeout: 15000 });
    await badgeRoomButton.click();
    await expect(owner.locator("header").getByText("Badge Room")).toBeVisible();
    await expect(owner.locator("article[data-message-id]", { hasText: "hello badge" })).toBeVisible();
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an unread message in another room shows a sidebar badge until entered at 320px (round 162)", async ({ browser }) => {
  // Round 162: the round-133 flow re-checked at 320px, where the
  // room-list sidebar is only 320px wide and the badge must stay
  // visible inside the room button. Same "Back to rooms" pattern as
  // round 133: the sidebar collapses once inside a room.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r162-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Badge Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Badge Narrower Owner");
    await owner.getByPlaceholder("Email").fill(`r162-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Badge Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Badge Room")).toBeVisible();
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await createRoom(owner, "Other Room");
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    const badgeRoomButton = owner.locator("aside").locator("button", { hasText: "Badge Room" });
    await expect(badgeRoomButton).toBeVisible({ timeout: 15000 });
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0);
    await sendMessage(member, "hello badge");
    const badge = badgeRoomButton.locator("span.float-right");
    await expect(badge).toHaveText("1", { timeout: 15000 });
    const buttonBox = await badgeRoomButton.boundingBox();
    const badgeBox = await badge.boundingBox();
    expect(buttonBox && badgeBox, "sidebar badge boxes").toBeTruthy();
    expect(badgeBox!.x + badgeBox!.width, "badge right edge").toBeLessThanOrEqual(buttonBox!.x + buttonBox!.width);
    await badgeRoomButton.click();
    await expect(owner.locator("header").getByText("Badge Room")).toBeVisible();
    await expect(owner.locator("article[data-message-id]", { hasText: "hello badge" })).toBeVisible();
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an unread message in another room shows a sidebar badge until entered on Pixel 6 (round 235)", async ({ browser }) => {
  // Round 235: the round-133/162 flow re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625) — the
  // badge must stay visible inside the room button in the sidebar.
  // Same "Back to rooms" pattern as round 133: the sidebar collapses
  // once inside a room.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r235-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Badge Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Badge P6 Owner");
    await owner.getByPlaceholder("Email").fill(`r235-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Badge Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Badge Room")).toBeVisible();
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await createRoom(owner, "Other Room");
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    const badgeRoomButton = owner.locator("aside").locator("button", { hasText: "Badge Room" });
    await expect(badgeRoomButton).toBeVisible({ timeout: 15000 });
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0);
    await sendMessage(member, "hello badge");
    const badge = badgeRoomButton.locator("span.float-right");
    await expect(badge).toHaveText("1", { timeout: 15000 });
    const buttonBox = await badgeRoomButton.boundingBox();
    const badgeBox = await badge.boundingBox();
    expect(buttonBox && badgeBox, "sidebar badge boxes").toBeTruthy();
    expect(badgeBox!.x + badgeBox!.width, "badge right edge").toBeLessThanOrEqual(buttonBox!.x + buttonBox!.width);
    await badgeRoomButton.click();
    await expect(owner.locator("header").getByText("Badge Room")).toBeVisible();
    await expect(owner.locator("article[data-message-id]", { hasText: "hello badge" })).toBeVisible();
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an unread message in another room shows a sidebar badge until entered on Galaxy S24 (round 408)", async ({ browser }) => {
  // Round 408: the round-133/162/235 flow re-checked on the
  // Galaxy S24 device profile (360x780, touch + mobile UA + DSF
  // 3 — the narrowest real device). The sidebar collapses to 0x0
  // once inside a room at phone widths (round 86), so the badge
  // is read from the room list, via "Back to rooms".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r408-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Badge Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Badge S24 Owner");
    await owner.getByPlaceholder("Email").fill(`r408-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Badge Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Badge Room")).toBeVisible();
    // At phone widths the sidebar collapses to 0x0 once inside a room
    // (round 86), so the second room is created from the room list.
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await createRoom(owner, "Other Room");
    // In list view the sidebar (and its badges) are visible.
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    const badgeRoomButton = owner.locator("aside").locator("button", { hasText: "Badge Room" });
    await expect(badgeRoomButton).toBeVisible({ timeout: 15000 });
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0);
    await sendMessage(member, "hello badge");
    const badge = badgeRoomButton.locator("span.float-right");
    await expect(badge).toHaveText("1", { timeout: 15000 });
    const buttonBox = await badgeRoomButton.boundingBox();
    const badgeBox = await badge.boundingBox();
    expect(buttonBox && badgeBox, "sidebar badge boxes").toBeTruthy();
    expect(badgeBox!.x + badgeBox!.width, "badge right edge").toBeLessThanOrEqual(buttonBox!.x + buttonBox!.width);
    await badgeRoomButton.click();
    await expect(owner.locator("header").getByText("Badge Room")).toBeVisible();
    await expect(owner.locator("article[data-message-id]", { hasText: "hello badge" })).toBeVisible();
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an unread message in another room shows a sidebar badge until entered on iPhone SE (round 409)", async ({ browser }) => {
  // Round 409: the round-133/162/235/408 flow re-checked on the
  // iPhone SE device profile (375x667, touch + mobile UA + DSF
  // 2). The sidebar collapses to 0x0 once inside a room at phone
  // widths (round 86), so the badge is read from the room list,
  // via "Back to rooms".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r409-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Badge Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Badge SE Owner");
    await owner.getByPlaceholder("Email").fill(`r409-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Badge Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Badge Room")).toBeVisible();
    // At phone widths the sidebar collapses to 0x0 once inside a room
    // (round 86), so the second room is created from the room list.
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await createRoom(owner, "Other Room");
    // In list view the sidebar (and its badges) are visible.
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    const badgeRoomButton = owner.locator("aside").locator("button", { hasText: "Badge Room" });
    await expect(badgeRoomButton).toBeVisible({ timeout: 15000 });
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0);
    await sendMessage(member, "hello badge");
    const badge = badgeRoomButton.locator("span.float-right");
    await expect(badge).toHaveText("1", { timeout: 15000 });
    const buttonBox = await badgeRoomButton.boundingBox();
    const badgeBox = await badge.boundingBox();
    expect(buttonBox && badgeBox, "sidebar badge boxes").toBeTruthy();
    expect(badgeBox!.x + badgeBox!.width, "badge right edge").toBeLessThanOrEqual(buttonBox!.x + buttonBox!.width);
    await badgeRoomButton.click();
    await expect(owner.locator("header").getByText("Badge Room")).toBeVisible();
    await expect(owner.locator("article[data-message-id]", { hasText: "hello badge" })).toBeVisible();
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an unread message in another room shows a sidebar badge until entered on Pixel 6a (round 410)", async ({ browser }) => {
  // Round 410: the round-133/162/235/408/409 flow re-checked on
  // the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). The sidebar collapses to 0x0 once inside a room
  // at phone widths (round 86), so the badge is read from the
  // room list, via "Back to rooms".
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r410-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Badge Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Badge 6a Owner");
    await owner.getByPlaceholder("Email").fill(`r410-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Badge Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Badge Room")).toBeVisible();
    // At phone widths the sidebar collapses to 0x0 once inside a room
    // (round 86), so the second room is created from the room list.
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await createRoom(owner, "Other Room");
    // In list view the sidebar (and its badges) are visible.
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    const badgeRoomButton = owner.locator("aside").locator("button", { hasText: "Badge Room" });
    await expect(badgeRoomButton).toBeVisible({ timeout: 15000 });
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0);
    await sendMessage(member, "hello badge");
    const badge = badgeRoomButton.locator("span.float-right");
    await expect(badge).toHaveText("1", { timeout: 15000 });
    const buttonBox = await badgeRoomButton.boundingBox();
    const badgeBox = await badge.boundingBox();
    expect(buttonBox && badgeBox, "sidebar badge boxes").toBeTruthy();
    expect(badgeBox!.x + badgeBox!.width, "badge right edge").toBeLessThanOrEqual(buttonBox!.x + buttonBox!.width);
    await badgeRoomButton.click();
    await expect(owner.locator("header").getByText("Badge Room")).toBeVisible();
    await expect(owner.locator("article[data-message-id]", { hasText: "hello badge" })).toBeVisible();
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an unread message in another room shows a sidebar badge until entered on iPhone 14 (round 411)", async ({ browser }) => {
  // Round 411: the round-133/162/235/408/409/410 flow re-checked
  // on the iPhone 14 device profile (390x844, touch + mobile UA
  // + DSF 3). The sidebar collapses to 0x0 once inside a room at
  // phone widths (round 86), so the badge is read from the room
  // list, via "Back to rooms". This completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r411-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Badge Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Badge 14 Owner");
    await owner.getByPlaceholder("Email").fill(`r411-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Badge Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Badge Room")).toBeVisible();
    // At phone widths the sidebar collapses to 0x0 once inside a room
    // (round 86), so the second room is created from the room list.
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await createRoom(owner, "Other Room");
    // In list view the sidebar (and its badges) are visible.
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    const badgeRoomButton = owner.locator("aside").locator("button", { hasText: "Badge Room" });
    await expect(badgeRoomButton).toBeVisible({ timeout: 15000 });
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0);
    await sendMessage(member, "hello badge");
    const badge = badgeRoomButton.locator("span.float-right");
    await expect(badge).toHaveText("1", { timeout: 15000 });
    const buttonBox = await badgeRoomButton.boundingBox();
    const badgeBox = await badge.boundingBox();
    expect(buttonBox && badgeBox, "sidebar badge boxes").toBeTruthy();
    expect(badgeBox!.x + badgeBox!.width, "badge right edge").toBeLessThanOrEqual(buttonBox!.x + buttonBox!.width);
    await badgeRoomButton.click();
    await expect(owner.locator("header").getByText("Badge Room")).toBeVisible();
    await expect(owner.locator("article[data-message-id]", { hasText: "hello badge" })).toBeVisible();
    await owner.getByRole("button", { name: "Back to rooms" }).click();
    await expect(badgeRoomButton.locator("span.float-right")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});
