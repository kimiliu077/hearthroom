import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Members-can-add-agents permission (round 10 round 36): the owner's
// "Let members add their own helpers" checkbox in the People panel
// controls whether non-owner members see the "Add helper" button
// (and whether the backend lets them create one). No spec covered
// this toggle before.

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

async function openPeople(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
  await expect(page.locator(".context").getByText("AI helper permissions")).toBeVisible({ timeout: 15000 });
}

test("the owner toggles whether members can add helpers (round 10 round 36)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Perms Owner", `r36-owner-${unique}@example.com`);
    await createRoom(owner, "Agent Perms Room");
    await register(member, "Perms Member", `r36-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r36-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Agent Perms Room")).toBeVisible({ timeout: 30000 });
    // Off by default: the member sees no Add helper button.
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
    // The owner turns it on; the member picks it up on reload.
    await openPeople(owner);
    const panel = owner.locator(".context");
    const toggle = panel.getByLabel("Let members add their own helpers");
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await member.reload();
    await expect(member.locator("header").getByText("Agent Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toBeVisible({ timeout: 15000 });
    // The owner turns it off again; the member loses the button.
    await toggle.uncheck();
    await member.reload();
    await expect(member.locator("header").getByText("Agent Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner toggles whether members can add helpers at 390px (round 143)", async ({ browser }: { browser: Browser }) => {
  // Round 143: the round-36 toggle flow re-checked at 390px, where the
  // owner opens the People panel from the 361px drawer. Phone-safe
  // registration (round 46) and "Room info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Perms Narrow Member", `r143-member-${unique}@example.com`);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Perms Narrow Owner");
    await owner.getByPlaceholder("Email").fill(`r143-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Agent Narrow Perms Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r143-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Agent Narrow Perms Room")).toBeVisible({ timeout: 30000 });
    // Off by default: the member sees no Add helper button.
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
    // The owner turns it on; the member picks it up on reload.
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const toggle = panel.getByLabel("Let members add their own helpers");
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await member.reload();
    await expect(member.locator("header").getByText("Agent Narrow Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toBeVisible({ timeout: 15000 });
    // The owner turns it off again; the member loses the button.
    await toggle.uncheck();
    await member.reload();
    await expect(member.locator("header").getByText("Agent Narrow Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner toggles whether members can add helpers at 320px (round 156)", async ({ browser }: { browser: Browser }) => {
  // Round 156: the round-36 toggle flow re-checked at 320px (the 390px
  // check was round 143). The drawer is only 294px wide here; the
  // "Let members add their own helpers" toggle must fit and stay usable.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Perms Narrow Member", `r156-member-${unique}@example.com`);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Perms Narrow Owner");
    await owner.getByPlaceholder("Email").fill(`r156-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Agent Narrow Perms Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r156-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Agent Narrow Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const toggle = panel.getByLabel("Let members add their own helpers");
    await expect(toggle).not.toBeChecked();
    const viewport = owner.viewportSize()!;
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "toggle box").toBeTruthy();
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge").toBeLessThanOrEqual(viewport.width);
    await toggle.check();
    await member.reload();
    await expect(member.locator("header").getByText("Agent Narrow Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toBeVisible({ timeout: 15000 });
    await toggle.uncheck();
    await member.reload();
    await expect(member.locator("header").getByText("Agent Narrow Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner toggles whether members can add helpers on Galaxy S24 (round 510)", async ({ browser }: { browser: Browser }) => {
  // Round 510: the round-143 toggle flow (iPhone 15) re-checked on
  // the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device), where the owner opens the
  // People panel from the 331px drawer. Phone-safe registration
  // (round 46) and "Room info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Perms S24 Member", `r510-member-${unique}@example.com`);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Perms S24 Owner");
    await owner.getByPlaceholder("Email").fill(`r510-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Agent S24 Perms Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r510-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Agent S24 Perms Room")).toBeVisible({ timeout: 30000 });
    // Off by default: the member sees no Add helper button.
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
    // The owner turns it on; the member picks it up on reload.
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const toggle = panel.getByLabel("Let members add their own helpers");
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await member.reload();
    await expect(member.locator("header").getByText("Agent S24 Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toBeVisible({ timeout: 15000 });
    // The owner turns it off again; the member loses the button.
    await toggle.uncheck();
    await member.reload();
    await expect(member.locator("header").getByText("Agent S24 Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner toggles whether members can add helpers on iPhone SE (round 511)", async ({ browser }: { browser: Browser }) => {
  // Round 511: the round-143 toggle flow (iPhone 15) and round 510
  // (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2), where the owner opens the
  // People panel from the 346px drawer. Phone-safe registration
  // (round 46) and "Room info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Perms SE Member", `r511-member-${unique}@example.com`);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Perms SE Owner");
    await owner.getByPlaceholder("Email").fill(`r511-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Agent SE Perms Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r511-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Agent SE Perms Room")).toBeVisible({ timeout: 30000 });
    // Off by default: the member sees no Add helper button.
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
    // The owner turns it on; the member picks it up on reload.
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const toggle = panel.getByLabel("Let members add their own helpers");
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await member.reload();
    await expect(member.locator("header").getByText("Agent SE Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toBeVisible({ timeout: 15000 });
    // The owner turns it off again; the member loses the button.
    await toggle.uncheck();
    await member.reload();
    await expect(member.locator("header").getByText("Agent SE Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner toggles whether members can add helpers on Pixel 6a (round 512)", async ({ browser }: { browser: Browser }) => {
  // Round 512: the round-143 toggle flow (iPhone 15), round 510
  // (Galaxy S24) and round 511 (iPhone SE) re-checked on the Pixel
  // 6a device profile (412x892, touch + mobile UA + DSF 2.63),
  // where the owner opens the People panel from the 380px drawer.
  // Phone-safe registration (round 46) and "Room info" to open the
  // drawer (round 83).
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Perms 6a Member", `r512-member-${unique}@example.com`);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Perms 6a Owner");
    await owner.getByPlaceholder("Email").fill(`r512-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Agent 6a Perms Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r512-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Agent 6a Perms Room")).toBeVisible({ timeout: 30000 });
    // Off by default: the member sees no Add helper button.
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
    // The owner turns it on; the member picks it up on reload.
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const toggle = panel.getByLabel("Let members add their own helpers");
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await member.reload();
    await expect(member.locator("header").getByText("Agent 6a Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toBeVisible({ timeout: 15000 });
    // The owner turns it off again; the member loses the button.
    await toggle.uncheck();
    await member.reload();
    await expect(member.locator("header").getByText("Agent 6a Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner toggles whether members can add helpers on iPhone 14 (round 513)", async ({ browser }: { browser: Browser }) => {
  // Round 513: the round-143 toggle flow (iPhone 15), round 510
  // (Galaxy S24), round 511 (iPhone SE) and round 512 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3), where the owner opens the People panel
  // from the 361px drawer. Phone-safe registration (round 46) and
  // "Room info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Perms 14 Member", `r513-member-${unique}@example.com`);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Perms 14 Owner");
    await owner.getByPlaceholder("Email").fill(`r513-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Agent 14 Perms Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r513-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Agent 14 Perms Room")).toBeVisible({ timeout: 30000 });
    // Off by default: the member sees no Add helper button.
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
    // The owner turns it on; the member picks it up on reload.
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const toggle = panel.getByLabel("Let members add their own helpers");
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await member.reload();
    await expect(member.locator("header").getByText("Agent 14 Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toBeVisible({ timeout: 15000 });
    // The owner turns it off again; the member loses the button.
    await toggle.uncheck();
    await member.reload();
    await expect(member.locator("header").getByText("Agent 14 Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner toggles whether members can add helpers on Pixel 6 (round 514)", async ({ browser }: { browser: Browser }) => {
  // Round 514: the round-143 toggle flow (iPhone 15), round 510
  // (Galaxy S24), round 511 (iPhone SE), round 512 (Pixel 6a) and
  // round 513 (iPhone 14) re-checked on the Pixel 6 device profile
  // (412x915, touch + mobile UA + DSF 2.625), where the owner opens
  // the People panel from the 380px drawer. Phone-safe
  // registration (round 46) and "Room info" to open the drawer
  // (round 83). This completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "Perms 6 Member", `r514-member-${unique}@example.com`);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Perms 6 Owner");
    await owner.getByPlaceholder("Email").fill(`r514-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Agent 6 Perms Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r514-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Agent 6 Perms Room")).toBeVisible({ timeout: 30000 });
    // Off by default: the member sees no Add helper button.
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
    // The owner turns it on; the member picks it up on reload.
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const toggle = panel.getByLabel("Let members add their own helpers");
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await member.reload();
    await expect(member.locator("header").getByText("Agent 6 Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toBeVisible({ timeout: 15000 });
    // The owner turns it off again; the member loses the button.
    await toggle.uncheck();
    await member.reload();
    await expect(member.locator("header").getByText("Agent 6 Perms Room")).toBeVisible({ timeout: 30000 });
    await expect(member.getByRole("button", { name: "Add helper" })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});
