import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Memory edit (round 10 round 16): the memory tab only had add + revoke.
// PATCH /memories already accepted content/validity, but MemoryPatch had
// no expires_at (round 6 only added it to MemoryIn). The card now has an
// Edit button (memory owner only) opening an inline form.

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

async function openMemory(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
  await expect(page.getByPlaceholder("e.g. Mom does not eat spicy food")).toBeVisible({ timeout: 15000 });
}

test("the memory owner can edit content and expiry inline (round 10 round 16)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Memory Editor", `r16-memory-${Date.now()}@example.com`);
  await createRoom(page, "Memory Edit Room");
  await openMemory(page);
  const panel = page.locator(".context");
  await panel.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Mom dislikes spicy");
  await panel.getByRole("button", { name: "Add memory" }).click();
  await expect(panel.getByText("Mom dislikes spicy")).toBeVisible({ timeout: 15000 });
  await expect(panel.getByText(/v1 ·/)).toBeVisible();
  await panel.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(panel.getByLabel("Memory content")).toHaveValue("Mom dislikes spicy");
  await panel.getByLabel("Memory content").fill("Mom dislikes spicy food");
  // Two "Expires" selects live in the panel: the create form's (first)
  // and the edit form's (last). The edit form's is the one to change.
  await panel.getByLabel("Expires").last().selectOption("7");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByText("Mom dislikes spicy food")).toBeVisible({ timeout: 15000 });
  await expect(panel.getByText("Mom dislikes spicy", { exact: true })).toHaveCount(0);
  await expect(panel.getByText(/v2 ·/)).toBeVisible();
  const weekOut = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
  await expect(panel.getByText(`Expires ${weekOut}`)).toBeVisible();
  // Cancel discards the draft.
  await panel.getByRole("button", { name: "Edit", exact: true }).click();
  await panel.getByLabel("Memory content").fill("Discarded edit");
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel.getByText("Mom dislikes spicy food")).toBeVisible();
  await expect(panel.getByText("Discarded edit")).toHaveCount(0);
});

test("a member who did not create the memory sees no Edit button (round 10 round 16)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Memory Owner", `r16-owner-${unique}@example.com`);
    await createRoom(owner, "Memory Edit Scope Room");
    await register(member, "Memory Member", `r16-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r16-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Memory Edit Scope Room")).toBeVisible({ timeout: 30000 });
    await openMemory(owner);
    const ownerPanel = owner.locator(".context");
    await ownerPanel.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Owner memory note");
    await ownerPanel.getByRole("button", { name: "Add memory" }).click();
    await expect(ownerPanel.getByText("Owner memory note")).toBeVisible({ timeout: 15000 });
    await openMemory(member);
    const panel = member.locator(".context");
    await expect(panel.getByText("Owner memory note")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the memory owner can edit content and expiry inline at 390px (round 84)", async ({ browser }) => {
  // Round 84: the round-16 memory edit flow re-checked at 390px, where
  // the drawer is only 361px wide. The inline edit form (content
  // textarea, expiry select, Save/Cancel) must fit and save.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory Narrow Editor");
    await page.getByPlaceholder("Email").fill(`r84-memory-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Memory Narrow Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Memory Narrow Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(page.getByPlaceholder("e.g. Mom does not eat spicy food")).toBeVisible({ timeout: 15000 });
    await panel.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Mom dislikes spicy");
    await panel.getByRole("button", { name: "Add memory" }).click();
    await expect(panel.getByText("Mom dislikes spicy")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Memory content")).toHaveValue("Mom dislikes spicy");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Memory content").fill("Mom dislikes spicy food");
    await panel.getByLabel("Expires").last().selectOption("7");
    await saveBtn.click();
    await expect(panel.getByText("Mom dislikes spicy food")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Mom dislikes spicy", { exact: true })).toHaveCount(0);
    await expect(panel.getByText(/v2 ·/)).toBeVisible();
    const weekOut = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(panel.getByText(`Expires ${weekOut}`)).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the memory owner can edit content and expiry inline at 320px (round 104)", async ({ browser }) => {
  // Round 104: the round-84 flow re-checked at 320px, where the drawer
  // is only 294px wide. The inline edit form (content textarea,
  // expiry select, Save/Cancel) must fit and save.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory Narrow Editor");
    await page.getByPlaceholder("Email").fill(`r104-memory-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Memory Narrow Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Memory Narrow Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(page.getByPlaceholder("e.g. Mom does not eat spicy food")).toBeVisible({ timeout: 15000 });
    await panel.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Mom dislikes spicy");
    await panel.getByRole("button", { name: "Add memory" }).click();
    await expect(panel.getByText("Mom dislikes spicy")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Memory content")).toHaveValue("Mom dislikes spicy");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Memory content").fill("Mom dislikes spicy food");
    await panel.getByLabel("Expires").last().selectOption("7");
    await saveBtn.click();
    await expect(panel.getByText("Mom dislikes spicy food")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Mom dislikes spicy", { exact: true })).toHaveCount(0);
    await expect(panel.getByText(/v2 ·/)).toBeVisible();
    const weekOut = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(panel.getByText(`Expires ${weekOut}`)).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the memory owner can edit content and expiry inline on Galaxy S24 (round 347)", async ({ browser }) => {
  // Round 347: the round-84 memory edit flow (iPhone 15) and
  // round 104 (320px) re-checked on the Galaxy S24 device
  // profile (360x780, touch + mobile UA + DSF 3 — the narrowest
  // real device). The inline edit form (content textarea, expiry
  // select, Save/Cancel) lives in the 331px drawer and must fit
  // and save, bumping the version and showing the new expiry.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory S24 Editor");
    await page.getByPlaceholder("Email").fill(`r347-memory-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Memory S24 Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Memory S24 Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(page.getByPlaceholder("e.g. Mom does not eat spicy food")).toBeVisible({ timeout: 15000 });
    await panel.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Mom dislikes spicy");
    await panel.getByRole("button", { name: "Add memory" }).click();
    await expect(panel.getByText("Mom dislikes spicy")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Memory content")).toHaveValue("Mom dislikes spicy");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Memory content").fill("Mom dislikes spicy food");
    await panel.getByLabel("Expires").last().selectOption("7");
    await saveBtn.click();
    await expect(panel.getByText("Mom dislikes spicy food")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Mom dislikes spicy", { exact: true })).toHaveCount(0);
    await expect(panel.getByText(/v2 ·/)).toBeVisible();
    const weekOut = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(panel.getByText(`Expires ${weekOut}`)).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the memory owner can edit content and expiry inline on iPhone SE (round 348)", async ({ browser }) => {
  // Round 348: the round-84 memory edit flow (iPhone 15) and
  // round 347 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). The inline edit
  // form (content textarea, expiry select, Save/Cancel) lives in
  // the drawer and must fit and save, bumping the version and
  // showing the new expiry.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory SE Editor");
    await page.getByPlaceholder("Email").fill(`r348-memory-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Memory SE Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Memory SE Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(page.getByPlaceholder("e.g. Mom does not eat spicy food")).toBeVisible({ timeout: 15000 });
    await panel.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Mom dislikes spicy");
    await panel.getByRole("button", { name: "Add memory" }).click();
    await expect(panel.getByText("Mom dislikes spicy")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Memory content")).toHaveValue("Mom dislikes spicy");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Memory content").fill("Mom dislikes spicy food");
    await panel.getByLabel("Expires").last().selectOption("7");
    await saveBtn.click();
    await expect(panel.getByText("Mom dislikes spicy food")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Mom dislikes spicy", { exact: true })).toHaveCount(0);
    await expect(panel.getByText(/v2 ·/)).toBeVisible();
    const weekOut = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(panel.getByText(`Expires ${weekOut}`)).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the memory owner can edit content and expiry inline on Pixel 6a (round 349)", async ({ browser }) => {
  // Round 349: the round-84 memory edit flow (iPhone 15), round
  // 347 (Galaxy S24) and round 348 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The inline edit form (content textarea, expiry select,
  // Save/Cancel) lives in the drawer and must fit and save,
  // bumping the version and showing the new expiry.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory 6a Editor");
    await page.getByPlaceholder("Email").fill(`r349-memory-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Memory 6a Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Memory 6a Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(page.getByPlaceholder("e.g. Mom does not eat spicy food")).toBeVisible({ timeout: 15000 });
    await panel.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Mom dislikes spicy");
    await panel.getByRole("button", { name: "Add memory" }).click();
    await expect(panel.getByText("Mom dislikes spicy")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Memory content")).toHaveValue("Mom dislikes spicy");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Memory content").fill("Mom dislikes spicy food");
    await panel.getByLabel("Expires").last().selectOption("7");
    await saveBtn.click();
    await expect(panel.getByText("Mom dislikes spicy food")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Mom dislikes spicy", { exact: true })).toHaveCount(0);
    await expect(panel.getByText(/v2 ·/)).toBeVisible();
    const weekOut = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(panel.getByText(`Expires ${weekOut}`)).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the memory owner can edit content and expiry inline on iPhone 14 (round 350)", async ({ browser }) => {
  // Round 350: the round-84 memory edit flow (iPhone 15), round
  // 347 (Galaxy S24), round 348 (iPhone SE) and round 349 (Pixel
  // 6a) re-checked on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3). The inline edit form (content
  // textarea, expiry select, Save/Cancel) lives in the drawer and
  // must fit and save, bumping the version and showing the new
  // expiry.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory 14 Editor");
    await page.getByPlaceholder("Email").fill(`r350-memory-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Memory 14 Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Memory 14 Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(page.getByPlaceholder("e.g. Mom does not eat spicy food")).toBeVisible({ timeout: 15000 });
    await panel.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Mom dislikes spicy");
    await panel.getByRole("button", { name: "Add memory" }).click();
    await expect(panel.getByText("Mom dislikes spicy")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Memory content")).toHaveValue("Mom dislikes spicy");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Memory content").fill("Mom dislikes spicy food");
    await panel.getByLabel("Expires").last().selectOption("7");
    await saveBtn.click();
    await expect(panel.getByText("Mom dislikes spicy food")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Mom dislikes spicy", { exact: true })).toHaveCount(0);
    await expect(panel.getByText(/v2 ·/)).toBeVisible();
    const weekOut = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(panel.getByText(`Expires ${weekOut}`)).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the memory owner can edit content and expiry inline on Pixel 6 (round 351)", async ({ browser }) => {
  // Round 351: the round-84 memory edit flow (iPhone 15), round
  // 347 (Galaxy S24), round 348 (iPhone SE), round 349 (Pixel 6a)
  // and round 350 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The inline
  // edit form (content textarea, expiry select, Save/Cancel)
  // lives in the drawer and must fit and save, bumping the
  // version and showing the new expiry. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory 6 Editor");
    await page.getByPlaceholder("Email").fill(`r351-memory-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Memory 6 Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Memory 6 Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Remember", exact: true }).click();
    await expect(page.getByPlaceholder("e.g. Mom does not eat spicy food")).toBeVisible({ timeout: 15000 });
    await panel.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Mom dislikes spicy");
    await panel.getByRole("button", { name: "Add memory" }).click();
    await expect(panel.getByText("Mom dislikes spicy")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Memory content")).toHaveValue("Mom dislikes spicy");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Memory content").fill("Mom dislikes spicy food");
    await panel.getByLabel("Expires").last().selectOption("7");
    await saveBtn.click();
    await expect(panel.getByText("Mom dislikes spicy food")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Mom dislikes spicy", { exact: true })).toHaveCount(0);
    await expect(panel.getByText(/v2 ·/)).toBeVisible();
    const weekOut = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(panel.getByText(`Expires ${weekOut}`)).toBeVisible();
  } finally {
    await ctx.close();
  }
});
