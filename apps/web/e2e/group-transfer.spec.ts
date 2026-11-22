import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Room owner transfer (round 10 round 20): there was no way to hand a
// room to another member — the role endpoint refuses "owner" by
// schema. The owner can now transfer to a member (two-step confirm);
// both owner tracks move (Group.created_by + Membership.role) and the
// old owner drops to member.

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

async function inviteAndAccept(page: Page, email: string) {
  const gid = await page.evaluate(async () => {
    const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
    return groups[0].id as string;
  });
  await page.evaluate(async ({ gid, email }) => {
    const user2 = await (await fetch("http://127.0.0.1:8100/auth/register", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, display_name: "TransferTarget", password: "safe-password-123", accept_terms: true }),
    })).json();
    const invite = await (await fetch(`http://127.0.0.1:8100/groups/${gid}/members`, {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
      body: JSON.stringify({ email }),
    })).json();
    const accepted = await fetch("http://127.0.0.1:8100/groups/invites/accept", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${user2.access_token}` },
      body: JSON.stringify({ invite_token: invite.invite_token }),
    });
    if (!accepted.ok) throw new Error(`accept failed: ${accepted.status}`);
  }, { gid, email });
}

test("the room owner can transfer ownership to a member (round 10 round 20)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "TransferOwner", `r20-owner-${Date.now()}@example.com`);
  await createRoom(page, "Transfer Room");
  await inviteAndAccept(page, `r20-target-${Date.now()}@example.com`);
  const panel = page.locator(".context");
  await page.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
  // The name (Chip) and the role (<small>) are sibling elements, so no
  // single text node holds "TransferTarget Member". The Chip itself is
  // the deepest div with the name — its parent div holds both the name
  // and the role label, so scope to that parent and read its text.
  const targetRow = panel.locator("div", { hasText: "TransferTarget" }).last().locator("xpath=..");
  const ownerRow = panel.locator("div", { hasText: "TransferOwner" }).last().locator("xpath=..");
  await expect(targetRow).toContainText("Member", { timeout: 15000 });
  await expect(ownerRow).toContainText("Owner");
  // First click only arms the confirm; ownership has not moved.
  await panel.getByRole("button", { name: "Transfer", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Confirm transfer?" })).toBeVisible();
  await expect(targetRow).toContainText("Member");
  await panel.getByRole("button", { name: "Confirm transfer?" }).click();
  await expect(targetRow).toContainText("Owner", { timeout: 15000 });
  await expect(ownerRow).toContainText("Member", { timeout: 15000 });
  // The old owner is now a member: no Transfer button is offered.
  await expect(panel.getByRole("button", { name: "Transfer", exact: true })).toHaveCount(0);
});

test("the room owner can transfer ownership to a member at 390px (round 153)", async ({ browser }: { browser: Browser }) => {
  // Round 153: the round-20 transfer flow re-checked at 390px, where the
  // People panel lives in the 361px drawer and the member row's three
  // buttons (Remove / Transfer / …) wrap — the Transfer and confirm
  // buttons must stay reachable and inside the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("TransferNarrowOwner");
    await page.getByPlaceholder("Email").fill(`r153-owner-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Transfer Narrow Room");
    await inviteAndAccept(page, `r153-target-${Date.now()}@example.com`);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    const targetRow = panel.locator("div", { hasText: "TransferTarget" }).last().locator("xpath=..");
    const ownerRow = panel.locator("div", { hasText: "TransferNarrowOwner" }).last().locator("xpath=..");
    await expect(targetRow).toContainText("Member", { timeout: 15000 });
    await expect(ownerRow).toContainText("Owner");
    const viewport = page.viewportSize()!;
    const transferBtn = panel.getByRole("button", { name: "Transfer", exact: true });
    const transferBox = await transferBtn.boundingBox();
    expect(transferBox, "transfer button box").toBeTruthy();
    expect(transferBox!.x + transferBox!.width, "transfer button right edge").toBeLessThanOrEqual(viewport.width);
    await transferBtn.click();
    const confirmBtn = panel.getByRole("button", { name: "Confirm transfer?" });
    await expect(confirmBtn).toBeVisible();
    await expect(targetRow).toContainText("Member");
    await confirmBtn.click();
    await expect(targetRow).toContainText("Owner", { timeout: 15000 });
    await expect(ownerRow).toContainText("Member", { timeout: 15000 });
    await expect(panel.getByRole("button", { name: "Transfer", exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can transfer ownership to a member at 320px (round 184)", async ({ browser }: { browser: Browser }) => {
  // Round 184: the round-153 transfer flow re-checked at 320px, where
  // the People panel lives in the 294px drawer and the member row's
  // three buttons (Remove / Transfer / …) wrap — the Transfer and
  // confirm buttons must stay reachable and inside the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Transfer320Owner");
    await page.getByPlaceholder("Email").fill(`r184-owner-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Transfer 320 Room");
    await inviteAndAccept(page, `r184-target-${Date.now()}@example.com`);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    const targetRow = panel.locator("div", { hasText: "TransferTarget" }).last().locator("xpath=..");
    const ownerRow = panel.locator("div", { hasText: "Transfer320Owner" }).last().locator("xpath=..");
    await expect(targetRow).toContainText("Member", { timeout: 15000 });
    await expect(ownerRow).toContainText("Owner");
    const viewport = page.viewportSize()!;
    const transferBtn = panel.getByRole("button", { name: "Transfer", exact: true });
    const transferBox = await transferBtn.boundingBox();
    expect(transferBox, "transfer button box").toBeTruthy();
    expect(transferBox!.x + transferBox!.width, "transfer button right edge").toBeLessThanOrEqual(viewport.width);
    await transferBtn.click();
    const confirmBtn = panel.getByRole("button", { name: "Confirm transfer?" });
    await expect(confirmBtn).toBeVisible();
    const confirmBox = await confirmBtn.boundingBox();
    expect(confirmBox, "confirm button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "confirm button right edge").toBeLessThanOrEqual(viewport.width);
    await expect(targetRow).toContainText("Member");
    await confirmBtn.click();
    await expect(targetRow).toContainText("Owner", { timeout: 15000 });
    await expect(ownerRow).toContainText("Member", { timeout: 15000 });
    await expect(panel.getByRole("button", { name: "Transfer", exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can transfer ownership to a member on Pixel 6a (round 230)", async ({ browser }: { browser: Browser }) => {
  // Round 230: the round-153/184 transfer flow re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF 2.625),
  // where the People panel lives in the drawer and the member row's
  // three buttons (Remove / Transfer / …) wrap — the Transfer and
  // confirm buttons must stay reachable and inside the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("TransferP6aOwner");
    await page.getByPlaceholder("Email").fill(`r230-owner-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Transfer P6a Room");
    await inviteAndAccept(page, `r230-target-${Date.now()}@example.com`);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    const targetRow = panel.locator("div", { hasText: "TransferTarget" }).last().locator("xpath=..");
    const ownerRow = panel.locator("div", { hasText: "TransferP6aOwner" }).last().locator("xpath=..");
    await expect(targetRow).toContainText("Member", { timeout: 15000 });
    await expect(ownerRow).toContainText("Owner");
    const viewport = page.viewportSize()!;
    const transferBtn = panel.getByRole("button", { name: "Transfer", exact: true });
    const transferBox = await transferBtn.boundingBox();
    expect(transferBox, "transfer button box").toBeTruthy();
    expect(transferBox!.x + transferBox!.width, "transfer button right edge").toBeLessThanOrEqual(viewport.width);
    await transferBtn.click();
    const confirmBtn = panel.getByRole("button", { name: "Confirm transfer?" });
    await expect(confirmBtn).toBeVisible();
    const confirmBox = await confirmBtn.boundingBox();
    expect(confirmBox, "confirm button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "confirm button right edge").toBeLessThanOrEqual(viewport.width);
    await expect(targetRow).toContainText("Member");
    await confirmBtn.click();
    await expect(targetRow).toContainText("Owner", { timeout: 15000 });
    await expect(ownerRow).toContainText("Member", { timeout: 15000 });
    await expect(panel.getByRole("button", { name: "Transfer", exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can transfer ownership to a member on Galaxy S24 (round 476)", async ({ browser }: { browser: Browser }) => {
  // Round 476: the round-153 transfer flow (iPhone 15) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3 — the narrowest real device). The People panel lives
  // in the 331px drawer and the member row's three buttons
  // (Remove / Transfer / …) wrap — the Transfer and confirm
  // buttons must stay reachable and inside the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("TransferS24Owner");
    await page.getByPlaceholder("Email").fill(`r476-owner-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Transfer S24 Room");
    await inviteAndAccept(page, `r476-target-${Date.now()}@example.com`);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    const targetRow = panel.locator("div", { hasText: "TransferTarget" }).last().locator("xpath=..");
    const ownerRow = panel.locator("div", { hasText: "TransferS24Owner" }).last().locator("xpath=..");
    await expect(targetRow).toContainText("Member", { timeout: 15000 });
    await expect(ownerRow).toContainText("Owner");
    const viewport = page.viewportSize()!;
    const transferBtn = panel.getByRole("button", { name: "Transfer", exact: true });
    const transferBox = await transferBtn.boundingBox();
    expect(transferBox, "transfer button box").toBeTruthy();
    expect(transferBox!.x + transferBox!.width, "transfer button right edge").toBeLessThanOrEqual(viewport.width);
    await transferBtn.click();
    const confirmBtn = panel.getByRole("button", { name: "Confirm transfer?" });
    await expect(confirmBtn).toBeVisible();
    await expect(targetRow).toContainText("Member");
    const confirmBox = await confirmBtn.boundingBox();
    expect(confirmBox, "confirm transfer button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "confirm transfer button right edge").toBeLessThanOrEqual(viewport.width);
    await confirmBtn.click();
    await expect(targetRow).toContainText("Owner", { timeout: 15000 });
    await expect(ownerRow).toContainText("Member", { timeout: 15000 });
    await expect(panel.getByRole("button", { name: "Transfer", exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can transfer ownership to a member on iPhone SE (round 477)", async ({ browser }: { browser: Browser }) => {
  // Round 477: the round-153 transfer flow (iPhone 15) and round
  // 476 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The People panel lives
  // in the 346px drawer and the member row's three buttons
  // (Remove / Transfer / …) wrap — the Transfer and confirm
  // buttons must stay reachable and inside the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("TransferSEOwner");
    await page.getByPlaceholder("Email").fill(`r477-owner-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Transfer SE Room");
    await inviteAndAccept(page, `r477-target-${Date.now()}@example.com`);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    const targetRow = panel.locator("div", { hasText: "TransferTarget" }).last().locator("xpath=..");
    const ownerRow = panel.locator("div", { hasText: "TransferSEOwner" }).last().locator("xpath=..");
    await expect(targetRow).toContainText("Member", { timeout: 15000 });
    await expect(ownerRow).toContainText("Owner");
    const viewport = page.viewportSize()!;
    const transferBtn = panel.getByRole("button", { name: "Transfer", exact: true });
    const transferBox = await transferBtn.boundingBox();
    expect(transferBox, "transfer button box").toBeTruthy();
    expect(transferBox!.x + transferBox!.width, "transfer button right edge").toBeLessThanOrEqual(viewport.width);
    await transferBtn.click();
    const confirmBtn = panel.getByRole("button", { name: "Confirm transfer?" });
    await expect(confirmBtn).toBeVisible();
    await expect(targetRow).toContainText("Member");
    const confirmBox = await confirmBtn.boundingBox();
    expect(confirmBox, "confirm transfer button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "confirm transfer button right edge").toBeLessThanOrEqual(viewport.width);
    await confirmBtn.click();
    await expect(targetRow).toContainText("Owner", { timeout: 15000 });
    await expect(ownerRow).toContainText("Member", { timeout: 15000 });
    await expect(panel.getByRole("button", { name: "Transfer", exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can transfer ownership to a member on iPhone 14 (round 478)", async ({ browser }: { browser: Browser }) => {
  // Round 478: the round-153 transfer flow (iPhone 15), round 476
  // (Galaxy S24) and round 477 (iPhone SE) re-checked on the
  // iPhone 14 device profile (390x844, touch + mobile UA + DSF
  // 3). The People panel lives in the 361px drawer and the member
  // row's three buttons (Remove / Transfer / …) wrap — the
  // Transfer and confirm buttons must stay reachable and inside
  // the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Transfer14Owner");
    await page.getByPlaceholder("Email").fill(`r478-owner-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Transfer 14 Room");
    await inviteAndAccept(page, `r478-target-${Date.now()}@example.com`);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    const targetRow = panel.locator("div", { hasText: "TransferTarget" }).last().locator("xpath=..");
    const ownerRow = panel.locator("div", { hasText: "Transfer14Owner" }).last().locator("xpath=..");
    await expect(targetRow).toContainText("Member", { timeout: 15000 });
    await expect(ownerRow).toContainText("Owner");
    const viewport = page.viewportSize()!;
    const transferBtn = panel.getByRole("button", { name: "Transfer", exact: true });
    const transferBox = await transferBtn.boundingBox();
    expect(transferBox, "transfer button box").toBeTruthy();
    expect(transferBox!.x + transferBox!.width, "transfer button right edge").toBeLessThanOrEqual(viewport.width);
    await transferBtn.click();
    const confirmBtn = panel.getByRole("button", { name: "Confirm transfer?" });
    await expect(confirmBtn).toBeVisible();
    await expect(targetRow).toContainText("Member");
    const confirmBox = await confirmBtn.boundingBox();
    expect(confirmBox, "confirm transfer button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "confirm transfer button right edge").toBeLessThanOrEqual(viewport.width);
    await confirmBtn.click();
    await expect(targetRow).toContainText("Owner", { timeout: 15000 });
    await expect(ownerRow).toContainText("Member", { timeout: 15000 });
    await expect(panel.getByRole("button", { name: "Transfer", exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can transfer ownership to a member on Pixel 6 (round 479)", async ({ browser }: { browser: Browser }) => {
  // Round 479: the round-153 transfer flow (iPhone 15), round 476
  // (Galaxy S24), round 477 (iPhone SE) and round 478 (iPhone
  // 14) re-checked on the Pixel 6 device profile (412x915, touch
  // + mobile UA + DSF 2.625). The People panel lives in the 380px
  // drawer and the member row's three buttons (Remove / Transfer
  // / …) wrap — the Transfer and confirm buttons must stay
  // reachable and inside the viewport. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Transfer6Owner");
    await page.getByPlaceholder("Email").fill(`r479-owner-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Transfer 6 Room");
    await inviteAndAccept(page, `r479-target-${Date.now()}@example.com`);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    const targetRow = panel.locator("div", { hasText: "TransferTarget" }).last().locator("xpath=..");
    const ownerRow = panel.locator("div", { hasText: "Transfer6Owner" }).last().locator("xpath=..");
    await expect(targetRow).toContainText("Member", { timeout: 15000 });
    await expect(ownerRow).toContainText("Owner");
    const viewport = page.viewportSize()!;
    const transferBtn = panel.getByRole("button", { name: "Transfer", exact: true });
    const transferBox = await transferBtn.boundingBox();
    expect(transferBox, "transfer button box").toBeTruthy();
    expect(transferBox!.x + transferBox!.width, "transfer button right edge").toBeLessThanOrEqual(viewport.width);
    await transferBtn.click();
    const confirmBtn = panel.getByRole("button", { name: "Confirm transfer?" });
    await expect(confirmBtn).toBeVisible();
    await expect(targetRow).toContainText("Member");
    const confirmBox = await confirmBtn.boundingBox();
    expect(confirmBox, "confirm transfer button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "confirm transfer button right edge").toBeLessThanOrEqual(viewport.width);
    await confirmBtn.click();
    await expect(targetRow).toContainText("Owner", { timeout: 15000 });
    await expect(ownerRow).toContainText("Member", { timeout: 15000 });
    await expect(panel.getByRole("button", { name: "Transfer", exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
