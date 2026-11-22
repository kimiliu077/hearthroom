import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Member role change (round 10 round 37): the owner's People panel
// has a Member/Caregiver select per member row; the choice persists
// server-side. No spec covered this before. (The caregiver role has
// no distinct permissions by product decision; this tests only the
// role label, not abilities.)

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

test("the owner can change a member's role to caregiver and back (round 10 round 37)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Role Owner", `r37-owner-${unique}@example.com`);
    await createRoom(owner, "Role Room");
    await register(member, "Role Member", `r37-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r37-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Role Room")).toBeVisible({ timeout: 30000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const row = panel.locator("div.mb-2", { hasText: "● Role Member" });
    const select = row.locator("select");
    await expect(select).toHaveValue("member");
    await expect(row.locator("small")).toHaveText("Member");
    await select.selectOption("caregiver");
    await expect(row.locator("small")).toHaveText("Caregiver", { timeout: 15000 });
    // Reload: the role is server truth.
    await owner.reload();
    await expect(owner.locator("header").getByText("Role Room")).toBeVisible({ timeout: 30000 });
    await openPeople(owner);
    const rowAfter = owner.locator(".context").locator("div.mb-2", { hasText: "● Role Member" });
    await expect(rowAfter.locator("select")).toHaveValue("caregiver");
    await expect(rowAfter.locator("small")).toHaveText("Caregiver");
    await rowAfter.locator("select").selectOption("member");
    await expect(rowAfter.locator("small")).toHaveText("Member", { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can change a member's role to caregiver and back at 390px (round 128)", async ({ browser }: { browser: Browser }) => {
  // Round 128: the round-37 flow re-checked at 390px, where the
  // drawer is only 361px wide and starts closed — it is opened via
  // "Room info" first (round 46). The member-row role select must
  // fit and the change must persist.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Role Narrow Owner");
    await owner.getByPlaceholder("Email").fill(`r128-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Role Narrow Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Role Narrow Room")).toBeVisible();
    await register(member, "Role Narrow Member", `r128-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r128-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Role Narrow Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const row = panel.locator("div.mb-2", { hasText: "● Role Narrow Member" });
    const select = row.locator("select");
    await expect(select).toHaveValue("member");
    await expect(row.locator("small")).toHaveText("Member");
    const viewport = owner.viewportSize()!;
    const selectBox = await select.boundingBox();
    expect(selectBox, "role select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "role select right edge").toBeLessThanOrEqual(viewport.width);
    await select.selectOption("caregiver");
    await expect(row.locator("small")).toHaveText("Caregiver", { timeout: 15000 });
    // Reload: the role is server truth.
    await owner.reload();
    await expect(owner.locator("header").getByText("Role Narrow Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const rowAfter = owner.locator(".context").locator("div.mb-2", { hasText: "● Role Narrow Member" });
    await expect(rowAfter.locator("select")).toHaveValue("caregiver");
    await expect(rowAfter.locator("small")).toHaveText("Caregiver");
    await rowAfter.locator("select").selectOption("member");
    await expect(rowAfter.locator("small")).toHaveText("Member", { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can change a member's role to caregiver and back on Galaxy S24 (round 470)", async ({ browser }: { browser: Browser }) => {
  // Round 470: the round-128 flow (iPhone 15) re-checked on the
  // Galaxy S24 device profile (360x780, touch + mobile UA + DSF 3
  // — the narrowest real device). The drawer is only 331px wide
  // and starts closed — it is opened via "Room info" first
  // (round 46). The member-row role select must fit and the
  // change must persist.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Role S24 Owner");
    await owner.getByPlaceholder("Email").fill(`r470-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Role S24 Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Role S24 Room")).toBeVisible();
    await register(member, "Role S24 Member", `r470-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r470-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Role S24 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const row = panel.locator("div.mb-2", { hasText: "● Role S24 Member" });
    const select = row.locator("select");
    await expect(select).toHaveValue("member");
    await expect(row.locator("small")).toHaveText("Member");
    const viewport = owner.viewportSize()!;
    const selectBox = await select.boundingBox();
    expect(selectBox, "role select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "role select right edge").toBeLessThanOrEqual(viewport.width);
    await select.selectOption("caregiver");
    await expect(row.locator("small")).toHaveText("Caregiver", { timeout: 15000 });
    // Reload: the role is server truth.
    await owner.reload();
    await expect(owner.locator("header").getByText("Role S24 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const rowAfter = owner.locator(".context").locator("div.mb-2", { hasText: "● Role S24 Member" });
    await expect(rowAfter.locator("select")).toHaveValue("caregiver");
    await expect(rowAfter.locator("small")).toHaveText("Caregiver");
    await rowAfter.locator("select").selectOption("member");
    await expect(rowAfter.locator("small")).toHaveText("Member", { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can change a member's role to caregiver and back on iPhone SE (round 471)", async ({ browser }: { browser: Browser }) => {
  // Round 471: the round-128 flow (iPhone 15) and round 470
  // (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The drawer is only
  // 346px wide and starts closed — it is opened via "Room info"
  // first (round 46). The member-row role select must fit and the
  // change must persist.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Role SE Owner");
    await owner.getByPlaceholder("Email").fill(`r471-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Role SE Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Role SE Room")).toBeVisible();
    await register(member, "Role SE Member", `r471-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r471-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Role SE Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const row = panel.locator("div.mb-2", { hasText: "● Role SE Member" });
    const select = row.locator("select");
    await expect(select).toHaveValue("member");
    await expect(row.locator("small")).toHaveText("Member");
    const viewport = owner.viewportSize()!;
    const selectBox = await select.boundingBox();
    expect(selectBox, "role select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "role select right edge").toBeLessThanOrEqual(viewport.width);
    await select.selectOption("caregiver");
    await expect(row.locator("small")).toHaveText("Caregiver", { timeout: 15000 });
    // Reload: the role is server truth.
    await owner.reload();
    await expect(owner.locator("header").getByText("Role SE Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const rowAfter = owner.locator(".context").locator("div.mb-2", { hasText: "● Role SE Member" });
    await expect(rowAfter.locator("select")).toHaveValue("caregiver");
    await expect(rowAfter.locator("small")).toHaveText("Caregiver");
    await rowAfter.locator("select").selectOption("member");
    await expect(rowAfter.locator("small")).toHaveText("Member", { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can change a member's role to caregiver and back on Pixel 6a (round 472)", async ({ browser }: { browser: Browser }) => {
  // Round 472: the round-128 flow (iPhone 15), round 470 (Galaxy
  // S24) and round 471 (iPhone SE) re-checked on the Pixel 6a
  // device profile (412x892, touch + mobile UA + DSF 2.63). The
  // drawer starts closed below 1208px — it is opened via "Room
  // info" first (round 46). The member-row role select must fit
  // and the change must persist.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Role 6a Owner");
    await owner.getByPlaceholder("Email").fill(`r472-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Role 6a Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Role 6a Room")).toBeVisible();
    await register(member, "Role 6a Member", `r472-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r472-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Role 6a Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const row = panel.locator("div.mb-2", { hasText: "● Role 6a Member" });
    const select = row.locator("select");
    await expect(select).toHaveValue("member");
    await expect(row.locator("small")).toHaveText("Member");
    const viewport = owner.viewportSize()!;
    const selectBox = await select.boundingBox();
    expect(selectBox, "role select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "role select right edge").toBeLessThanOrEqual(viewport.width);
    await select.selectOption("caregiver");
    await expect(row.locator("small")).toHaveText("Caregiver", { timeout: 15000 });
    // Reload: the role is server truth.
    await owner.reload();
    await expect(owner.locator("header").getByText("Role 6a Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const rowAfter = owner.locator(".context").locator("div.mb-2", { hasText: "● Role 6a Member" });
    await expect(rowAfter.locator("select")).toHaveValue("caregiver");
    await expect(rowAfter.locator("small")).toHaveText("Caregiver");
    await rowAfter.locator("select").selectOption("member");
    await expect(rowAfter.locator("small")).toHaveText("Member", { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can change a member's role to caregiver and back on iPhone 14 (round 473)", async ({ browser }: { browser: Browser }) => {
  // Round 473: the round-128 flow (iPhone 15), round 470 (Galaxy
  // S24), round 471 (iPhone SE) and round 472 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The drawer starts closed below 1208px —
  // it is opened via "Room info" first (round 46). The
  // member-row role select must fit and the change must persist.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Role 14 Owner");
    await owner.getByPlaceholder("Email").fill(`r473-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Role 14 Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Role 14 Room")).toBeVisible();
    await register(member, "Role 14 Member", `r473-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r473-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Role 14 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const row = panel.locator("div.mb-2", { hasText: "● Role 14 Member" });
    const select = row.locator("select");
    await expect(select).toHaveValue("member");
    await expect(row.locator("small")).toHaveText("Member");
    const viewport = owner.viewportSize()!;
    const selectBox = await select.boundingBox();
    expect(selectBox, "role select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "role select right edge").toBeLessThanOrEqual(viewport.width);
    await select.selectOption("caregiver");
    await expect(row.locator("small")).toHaveText("Caregiver", { timeout: 15000 });
    // Reload: the role is server truth.
    await owner.reload();
    await expect(owner.locator("header").getByText("Role 14 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const rowAfter = owner.locator(".context").locator("div.mb-2", { hasText: "● Role 14 Member" });
    await expect(rowAfter.locator("select")).toHaveValue("caregiver");
    await expect(rowAfter.locator("small")).toHaveText("Caregiver");
    await rowAfter.locator("select").selectOption("member");
    await expect(rowAfter.locator("small")).toHaveText("Member", { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can change a member's role to caregiver and back on Pixel 6 (round 474)", async ({ browser }: { browser: Browser }) => {
  // Round 474: the round-128 flow (iPhone 15), round 470 (Galaxy
  // S24), round 471 (iPhone SE), round 472 (Pixel 6a) and round
  // 473 (iPhone 14) re-checked on the Pixel 6 device profile
  // (412x915, touch + mobile UA + DSF 2.625). The drawer starts
  // closed below 1208px — it is opened via "Room info" first
  // (round 46). The member-row role select must fit and the
  // change must persist.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Role 6 Owner");
    await owner.getByPlaceholder("Email").fill(`r474-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Role 6 Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Role 6 Room")).toBeVisible();
    await register(member, "Role 6 Member", `r474-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r474-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Role 6 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const row = panel.locator("div.mb-2", { hasText: "● Role 6 Member" });
    const select = row.locator("select");
    await expect(select).toHaveValue("member");
    await expect(row.locator("small")).toHaveText("Member");
    const viewport = owner.viewportSize()!;
    const selectBox = await select.boundingBox();
    expect(selectBox, "role select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "role select right edge").toBeLessThanOrEqual(viewport.width);
    await select.selectOption("caregiver");
    await expect(row.locator("small")).toHaveText("Caregiver", { timeout: 15000 });
    // Reload: the role is server truth.
    await owner.reload();
    await expect(owner.locator("header").getByText("Role 6 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const rowAfter = owner.locator(".context").locator("div.mb-2", { hasText: "● Role 6 Member" });
    await expect(rowAfter.locator("select")).toHaveValue("caregiver");
    await expect(rowAfter.locator("small")).toHaveText("Caregiver");
    await rowAfter.locator("select").selectOption("member");
    await expect(rowAfter.locator("small")).toHaveText("Member", { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can change a member's role to caregiver and back at 320px (round 475)", async ({ browser }: { browser: Browser }) => {
  // Round 475: the round-128 flow (iPhone 15) and rounds 470-474
  // (Galaxy S24 / iPhone SE / Pixel 6a / iPhone 14 / Pixel 6)
  // re-checked at 320px (320x568 viewport — the narrowest width
  // the loop covers). The drawer is only 294px wide and starts
  // closed — it is opened via "Room info" first (round 46). The
  // member-row role select must fit and the change must persist.
  // This completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Role 320 Owner");
    await owner.getByPlaceholder("Email").fill(`r475-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Role 320 Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Role 320 Room")).toBeVisible();
    await register(member, "Role 320 Member", `r475-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r475-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Role 320 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const panel = owner.locator(".context");
    const row = panel.locator("div.mb-2", { hasText: "● Role 320 Member" });
    const select = row.locator("select");
    await expect(select).toHaveValue("member");
    await expect(row.locator("small")).toHaveText("Member");
    const viewport = owner.viewportSize()!;
    const selectBox = await select.boundingBox();
    expect(selectBox, "role select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "role select right edge").toBeLessThanOrEqual(viewport.width);
    await select.selectOption("caregiver");
    await expect(row.locator("small")).toHaveText("Caregiver", { timeout: 15000 });
    // Reload: the role is server truth.
    await owner.reload();
    await expect(owner.locator("header").getByText("Role 320 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(owner);
    const rowAfter = owner.locator(".context").locator("div.mb-2", { hasText: "● Role 320 Member" });
    await expect(rowAfter.locator("select")).toHaveValue("caregiver");
    await expect(rowAfter.locator("small")).toHaveText("Caregiver");
    await rowAfter.locator("select").selectOption("member");
    await expect(rowAfter.locator("small")).toHaveText("Member", { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});
