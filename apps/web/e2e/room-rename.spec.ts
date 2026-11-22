import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Room rename (round 10 round 8): rooms had no rename entry at all.
// New backend PATCH /groups/{gid}/name (owner-only) + a "Rename room"
// entry in the room ⋯ menu (owner only) opening an in-page modal,
// same shape as the create-room modal.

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

async function openRename(page: Page) {
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "Rename room" }).click();
  await expect(page.getByPlaceholder("Room name")).toBeVisible({ timeout: 15000 });
}

test("the owner can rename a room from the ⋯ menu (round 10 round 8)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Rename Owner", `r8-rename-owner-${Date.now()}@example.com`);
  await createRoom(page, "Old Room Name");
  await openRename(page);
  // The input is prefilled with the current name.
  await expect(page.getByPlaceholder("Room name")).toHaveValue("Old Room Name");
  await page.getByPlaceholder("Room name").fill("New Room Name");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("header").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("aside").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("header").getByText("Old Room Name")).toHaveCount(0);
});

test("a whitespace-only name is rejected inline and Escape closes the dialog (round 10 round 8)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Rename Owner B", `r8-rename-owner-b-${Date.now()}@example.com`);
  await createRoom(page, "Rename Escape Room");
  await openRename(page);
  await page.getByPlaceholder("Room name").fill("   ");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Room name is required.")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("header").getByText("Rename Escape Room")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByPlaceholder("Room name")).toHaveCount(0);
});

test("a member does not see the rename entry (round 10 round 8)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Rename Owner C", `r8-rename-owner-c-${unique}@example.com`);
    await createRoom(owner, "Rename Member Room");
    await register(member, "Rename Member", `r8-rename-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r8-rename-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Rename Member Room")).toBeVisible({ timeout: 30000 });
    await member.getByRole("button", { name: "More room actions" }).click();
    await expect(member.getByRole("button", { name: "Rename room" })).toHaveCount(0);
    await expect(member.getByRole("button", { name: "Leave room" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can rename a room to a 100-char name at 320px (round 79)", async ({ browser }) => {
  // Round 79: the rename Modal (grid-cols-1 since round 46) at 320px,
  // where the card is only ~288px wide, and the new 100-char name
  // (the backend max) must save and show truncated in the header.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Rename Narrow");
    await page.getByPlaceholder("Email").fill(`r79-rename-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Rename Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Rename Narrow Room")).toBeVisible();
    const moreBtn = page.getByRole("button", { name: "More room actions" });
    await moreBtn.scrollIntoViewIfNeeded();
    await moreBtn.click();
    await page.getByRole("button", { name: "Rename room" }).click();
    const input = page.getByPlaceholder("Room name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Rename Narrow Room");
    const viewport = page.viewportSize()!;
    const dialog = page.locator("div.fixed.inset-0");
    // The rename card is a <form>, not a <div> — "> div" matches
    // nothing and boundingBox() waits out the whole test timeout.
    const card = dialog.locator("> form");
    const box = await card.boundingBox();
    expect(box, "rename dialog card box").toBeTruthy();
    expect(box!.width, "rename dialog card width").toBeLessThanOrEqual(viewport.width);
    const longName = "R".repeat(100);
    await input.fill(longName);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("header").getByText(longName.slice(0, 20))).toBeVisible({ timeout: 15000 });
    const headerName = page.locator("header").getByText(longName.slice(0, 20));
    const nameBox = await headerName.boundingBox();
    expect(nameBox, "header room name box").toBeTruthy();
    expect(nameBox!.x + nameBox!.width, "header room name right edge").toBeLessThanOrEqual(viewport.width);
    await page.reload();
    await expect(page.locator("header").getByText(longName.slice(0, 20))).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the owner can rename a room from the ⋯ menu at 390px (round 158)", async ({ browser }) => {
  // Round 158: the round-8 rename flow re-checked at 390px with the
  // iPhone 15 device profile. The 320px test (round 79) covered the
  // modal fit with a 100-char name, but the plain rename flow — ⋯ menu
  // in the scrollable header actions row, prefilled input, sidebar
  // update — was never run at 390px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    // The file's register() helper waits for the welcome hero, which
    // is hidden by CSS at phone widths — register with the mobile-safe
    // landing signal instead (same as the round-79 test at 320px).
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Rename Phone");
    await page.getByPlaceholder("Email").fill(`r158-rename-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Old Room Name");
    const moreBtn = page.getByRole("button", { name: "More room actions" });
    await moreBtn.scrollIntoViewIfNeeded();
    await moreBtn.click();
    await page.getByRole("button", { name: "Rename room" }).click();
    const input = page.getByPlaceholder("Room name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old Room Name");
    await input.fill("New Room Name");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("header").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Old Room Name")).toHaveCount(0);
    // At 390px the room is open in thread view and the sidebar is
    // hidden by design (list/thread single view) — go back to the
    // room list to check the sidebar entry.
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByText("Old Room Name")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "horizontal overflow after rename").toBeLessThanOrEqual(0);
  } finally {
    await ctx.close();
  }
});

test("the owner can rename a room from the ⋯ menu at 320px (round 185)", async ({ browser }) => {
  // Round 185: the round-158 rename flow re-checked at 320px — the
  // ⋯ menu in the scrollable header actions row, the prefilled
  // rename modal, and the sidebar update after going back to the
  // room list. The 320px test (round 79) covered only the modal fit
  // with a 100-char name.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Rename 320");
    await page.getByPlaceholder("Email").fill(`r185-rename-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Old Room Name");
    const moreBtn = page.getByRole("button", { name: "More room actions" });
    await moreBtn.scrollIntoViewIfNeeded();
    await moreBtn.click();
    await page.getByRole("button", { name: "Rename room" }).click();
    const input = page.getByPlaceholder("Room name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old Room Name");
    await input.fill("New Room Name");
    const saveBtn = page.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "save button right edge").toBeLessThanOrEqual(320);
    await saveBtn.click();
    await expect(page.locator("header").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Old Room Name")).toHaveCount(0);
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByText("Old Room Name")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "horizontal overflow after rename").toBeLessThanOrEqual(0);
  } finally {
    await ctx.close();
  }
});

test("the owner can rename a room from the ⋯ menu on Pixel 6a (round 231)", async ({ browser }) => {
  // Round 231: the round-158/185 rename flow re-checked on the Pixel
  // 6a device profile (412x892, touch + mobile UA + DSF 2.625) — the
  // ⋯ menu in the scrollable header actions row, the prefilled
  // rename modal, and the sidebar update after going back to the
  // room list.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Rename P6a");
    await page.getByPlaceholder("Email").fill(`r231-rename-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Old Room Name");
    const moreBtn = page.getByRole("button", { name: "More room actions" });
    await moreBtn.scrollIntoViewIfNeeded();
    await moreBtn.click();
    await page.getByRole("button", { name: "Rename room" }).click();
    const input = page.getByPlaceholder("Room name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old Room Name");
    await input.fill("New Room Name");
    const saveBtn = page.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "save button right edge").toBeLessThanOrEqual(412);
    await saveBtn.click();
    await expect(page.locator("header").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Old Room Name")).toHaveCount(0);
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByText("Old Room Name")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "horizontal overflow after rename").toBeLessThanOrEqual(0);
  } finally {
    await ctx.close();
  }
});

test("the owner can rename a room from the ⋯ menu on Galaxy S24 (round 392)", async ({ browser }) => {
  // Round 392: the round-158 rename flow (iPhone 15) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3 — the narrowest real device). The ⋯ menu sits in the
  // scrollable header actions row, the rename modal is
  // prefilled, and after saving the header and the sidebar entry
  // must show the new name.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Rename S24");
    await page.getByPlaceholder("Email").fill(`r392-rename-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Old Room Name");
    const moreBtn = page.getByRole("button", { name: "More room actions" });
    await moreBtn.scrollIntoViewIfNeeded();
    await moreBtn.click();
    await page.getByRole("button", { name: "Rename room" }).click();
    const input = page.getByPlaceholder("Room name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old Room Name");
    await input.fill("New Room Name");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("header").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Old Room Name")).toHaveCount(0);
    // At 360px the room is open in thread view and the sidebar is
    // hidden by design (list/thread single view) — go back to the
    // room list to check the sidebar entry.
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByText("Old Room Name")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "horizontal overflow after rename").toBeLessThanOrEqual(0);
  } finally {
    await ctx.close();
  }
});

test("the owner can rename a room from the ⋯ menu on iPhone SE (round 393)", async ({ browser }) => {
  // Round 393: the round-158 rename flow (iPhone 15) and round
  // 392 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The ⋯ menu sits in the
  // scrollable header actions row, the rename modal is
  // prefilled, and after saving the header and the sidebar entry
  // must show the new name.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Rename SE");
    await page.getByPlaceholder("Email").fill(`r393-rename-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Old Room Name");
    const moreBtn = page.getByRole("button", { name: "More room actions" });
    await moreBtn.scrollIntoViewIfNeeded();
    await moreBtn.click();
    await page.getByRole("button", { name: "Rename room" }).click();
    const input = page.getByPlaceholder("Room name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old Room Name");
    await input.fill("New Room Name");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("header").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Old Room Name")).toHaveCount(0);
    // At 375px the room is open in thread view and the sidebar is
    // hidden by design (list/thread single view) — go back to the
    // room list to check the sidebar entry.
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByText("Old Room Name")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "horizontal overflow after rename").toBeLessThanOrEqual(0);
  } finally {
    await ctx.close();
  }
});

test("the owner can rename a room from the ⋯ menu on iPhone 14 (round 394)", async ({ browser }) => {
  // Round 394: the round-158 rename flow (iPhone 15), round 392
  // (Galaxy S24) and round 393 (iPhone SE) re-checked on the
  // iPhone 14 device profile (390x844, touch + mobile UA + DSF
  // 3). The ⋯ menu sits in the scrollable header actions row,
  // the rename modal is prefilled, and after saving the header
  // and the sidebar entry must show the new name.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Rename 14");
    await page.getByPlaceholder("Email").fill(`r394-rename-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Old Room Name");
    const moreBtn = page.getByRole("button", { name: "More room actions" });
    await moreBtn.scrollIntoViewIfNeeded();
    await moreBtn.click();
    await page.getByRole("button", { name: "Rename room" }).click();
    const input = page.getByPlaceholder("Room name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old Room Name");
    await input.fill("New Room Name");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("header").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Old Room Name")).toHaveCount(0);
    // At 390px the room is open in thread view and the sidebar is
    // hidden by design (list/thread single view) — go back to the
    // room list to check the sidebar entry.
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByText("Old Room Name")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "horizontal overflow after rename").toBeLessThanOrEqual(0);
  } finally {
    await ctx.close();
  }
});

test("the owner can rename a room from the ⋯ menu on Pixel 6 (round 395)", async ({ browser }) => {
  // Round 395: the round-158 rename flow (iPhone 15), round 392
  // (Galaxy S24), round 393 (iPhone SE) and round 394 (iPhone
  // 14) re-checked on the Pixel 6 device profile (412x915, touch
  // + mobile UA + DSF 2.625). The ⋯ menu sits in the scrollable
  // header actions row, the rename modal is prefilled, and after
  // saving the header and the sidebar entry must show the new
  // name. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Rename 6");
    await page.getByPlaceholder("Email").fill(`r395-rename-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Old Room Name");
    const moreBtn = page.getByRole("button", { name: "More room actions" });
    await moreBtn.scrollIntoViewIfNeeded();
    await moreBtn.click();
    await page.getByRole("button", { name: "Rename room" }).click();
    const input = page.getByPlaceholder("Room name");
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveValue("Old Room Name");
    await input.fill("New Room Name");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("header").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("header").getByText("Old Room Name")).toHaveCount(0);
    // At 412px the room is open in thread view and the sidebar is
    // hidden by design (list/thread single view) — go back to the
    // room list to check the sidebar entry.
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByText("New Room Name")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("aside").getByText("Old Room Name")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "horizontal overflow after rename").toBeLessThanOrEqual(0);
  } finally {
    await ctx.close();
  }
});
