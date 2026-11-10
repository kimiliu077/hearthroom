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
