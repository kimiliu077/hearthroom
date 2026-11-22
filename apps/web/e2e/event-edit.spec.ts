import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Event edit (round 10 round 15): events had no PATCH endpoint and no
// edit entry — the only fix for a typo was delete + recreate. The Events
// panel now has an Edit button (creator or room owner) opening an inline
// form in the card.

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

async function openEvents(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
  await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
}

async function createEvent(page: Page, title: string, location: string) {
  await page.getByPlaceholder("Event name").fill(title);
  await page.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
  await page.getByPlaceholder("Location (optional)").fill(location);
  await page.getByRole("button", { name: "Add reminder" }).click();
  await expect(page.locator(".context").getByText(title)).toBeVisible({ timeout: 15000 });
}

test("the event creator can edit title, location and reminder inline (round 10 round 15)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Event Editor", `r15-event-${Date.now()}@example.com`);
  await createRoom(page, "Event Edit Room");
  await openEvents(page);
  await createEvent(page, "Family dinner", "Home");
  const panel = page.locator(".context");
  await expect(panel.getByText("Home")).toBeVisible();
  await panel.getByRole("button", { name: "Edit event" }).click();
  await expect(panel.getByLabel("Event name")).toHaveValue("Family dinner");
  await panel.getByLabel("Event name").fill("Dinner moved");
  await panel.getByLabel("Location").fill("New place");
  // Two "Reminder" selects live in the panel: the create form's (first)
  // and the edit form's (last). The edit form's is the one to change.
  await panel.getByLabel("Reminder").last().selectOption("15");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByText("Dinner moved")).toBeVisible({ timeout: 15000 });
  await expect(panel.getByText("New place")).toBeVisible();
  // Scope to <small>: the create form's reminder <select> also holds an
  // option with this exact text, so a bare getByText matches twice.
  await expect(panel.locator("small", { hasText: "Reminder 15 min before" })).toBeVisible();
  await expect(panel.getByText("Family dinner")).toHaveCount(0);
  // Cancel discards the draft.
  await panel.getByRole("button", { name: "Edit event" }).click();
  await panel.getByLabel("Event name").fill("Discarded title");
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel.getByText("Dinner moved")).toBeVisible();
  await expect(panel.getByText("Discarded title")).toHaveCount(0);
});

test("a member who did not create the event sees no Edit button (round 10 round 15)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Event Owner", `r15-owner-${unique}@example.com`);
    await createRoom(owner, "Event Edit Scope Room");
    await register(member, "Event Member", `r15-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r15-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Event Edit Scope Room")).toBeVisible({ timeout: 30000 });
    await openEvents(owner);
    await createEvent(owner, "Owner dinner", "Home");
    await openEvents(member);
    const panel = member.locator(".context");
    await expect(panel.getByText("Owner dinner")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Edit event" })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the event creator can edit title and reminder inline at 390px (round 83)", async ({ browser }) => {
  // Round 83: the round-15 event edit flow re-checked at 390px, where
  // the drawer is only 361px wide. The inline edit form (name input,
  // location input, reminder select, Save/Cancel) must fit and save.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event Narrow Editor");
    await page.getByPlaceholder("Email").fill(`r83-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Event Narrow Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Event Narrow Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Event name").fill("Family dinner");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await page.getByPlaceholder("Location (optional)").fill("Home");
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Family dinner")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit event" }).click();
    await expect(panel.getByLabel("Event name")).toHaveValue("Family dinner");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Event name").fill("Dinner moved");
    await panel.getByLabel("Location").fill("New place");
    await panel.getByLabel("Reminder").last().selectOption("15");
    await saveBtn.click();
    await expect(panel.getByText("Dinner moved")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("New place")).toBeVisible();
    await expect(panel.locator("small", { hasText: "Reminder 15 min before" })).toBeVisible();
    await expect(panel.getByText("Family dinner")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the event creator can edit title and reminder inline at 320px (round 103)", async ({ browser }) => {
  // Round 103: the round-83 flow re-checked at 320px, where the drawer
  // is only 294px wide. The inline edit form (name/location inputs,
  // reminder select, Save/Cancel) must fit and save.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event Narrow Editor");
    await page.getByPlaceholder("Email").fill(`r103-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Event Narrow Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Event Narrow Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Event name").fill("Family dinner");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await page.getByPlaceholder("Location (optional)").fill("Home");
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Family dinner")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit event" }).click();
    await expect(panel.getByLabel("Event name")).toHaveValue("Family dinner");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Event name").fill("Dinner moved");
    await panel.getByLabel("Location").fill("New place");
    await panel.getByLabel("Reminder").last().selectOption("15");
    await saveBtn.click();
    await expect(panel.getByText("Dinner moved")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("New place")).toBeVisible();
    await expect(panel.locator("small", { hasText: "Reminder 15 min before" })).toBeVisible();
    await expect(panel.getByText("Family dinner")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the event creator can edit title and reminder inline on Galaxy S24 (round 333)", async ({ browser }) => {
  // Round 333: the round-83 event edit flow (iPhone 15) and round
  // 103 (320px) re-checked on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3 — the narrowest real
  // device). The inline edit form (name/location inputs, reminder
  // select, Save/Cancel) lives in the 331px drawer and must fit
  // and save.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event S24 Editor");
    await page.getByPlaceholder("Email").fill(`r333-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Event S24 Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Event S24 Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Event name").fill("Family dinner");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await page.getByPlaceholder("Location (optional)").fill("Home");
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Family dinner")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit event" }).click();
    await expect(panel.getByLabel("Event name")).toHaveValue("Family dinner");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Event name").fill("Dinner moved");
    await panel.getByLabel("Location").fill("New place");
    await panel.getByLabel("Reminder").last().selectOption("15");
    await saveBtn.click();
    await expect(panel.getByText("Dinner moved")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("New place")).toBeVisible();
    await expect(panel.locator("small", { hasText: "Reminder 15 min before" })).toBeVisible();
    await expect(panel.getByText("Family dinner")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the event creator can edit title and reminder inline on iPhone SE (round 334)", async ({ browser }) => {
  // Round 334: the round-83 event edit flow (iPhone 15) and round
  // 333 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The inline edit form
  // (name/location inputs, reminder select, Save/Cancel) lives in
  // the drawer and must fit and save.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event SE Editor");
    await page.getByPlaceholder("Email").fill(`r334-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Event SE Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Event SE Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Event name").fill("Family dinner");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await page.getByPlaceholder("Location (optional)").fill("Home");
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Family dinner")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit event" }).click();
    await expect(panel.getByLabel("Event name")).toHaveValue("Family dinner");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Event name").fill("Dinner moved");
    await panel.getByLabel("Location").fill("New place");
    await panel.getByLabel("Reminder").last().selectOption("15");
    await saveBtn.click();
    await expect(panel.getByText("Dinner moved")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("New place")).toBeVisible();
    await expect(panel.locator("small", { hasText: "Reminder 15 min before" })).toBeVisible();
    await expect(panel.getByText("Family dinner")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the event creator can edit title and reminder inline on Pixel 6a (round 335)", async ({ browser }) => {
  // Round 335: the round-83 event edit flow (iPhone 15), round
  // 333 (Galaxy S24) and round 334 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The inline edit form (name/location inputs, reminder
  // select, Save/Cancel) lives in the drawer and must fit and
  // save.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event 6a Editor");
    await page.getByPlaceholder("Email").fill(`r335-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Event 6a Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Event 6a Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Event name").fill("Family dinner");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await page.getByPlaceholder("Location (optional)").fill("Home");
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Family dinner")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit event" }).click();
    await expect(panel.getByLabel("Event name")).toHaveValue("Family dinner");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Event name").fill("Dinner moved");
    await panel.getByLabel("Location").fill("New place");
    await panel.getByLabel("Reminder").last().selectOption("15");
    await saveBtn.click();
    await expect(panel.getByText("Dinner moved")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("New place")).toBeVisible();
    await expect(panel.locator("small", { hasText: "Reminder 15 min before" })).toBeVisible();
    await expect(panel.getByText("Family dinner")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the event creator can edit title and reminder inline on iPhone 14 (round 336)", async ({ browser }) => {
  // Round 336: the round-83 event edit flow (iPhone 15), round
  // 333 (Galaxy S24), round 334 (iPhone SE) and round 335 (Pixel
  // 6a) re-checked on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3). The inline edit form (name/
  // location inputs, reminder select, Save/Cancel) lives in the
  // drawer and must fit and save.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event 14 Editor");
    await page.getByPlaceholder("Email").fill(`r336-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Event 14 Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Event 14 Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Event name").fill("Family dinner");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await page.getByPlaceholder("Location (optional)").fill("Home");
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Family dinner")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit event" }).click();
    await expect(panel.getByLabel("Event name")).toHaveValue("Family dinner");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Event name").fill("Dinner moved");
    await panel.getByLabel("Location").fill("New place");
    await panel.getByLabel("Reminder").last().selectOption("15");
    await saveBtn.click();
    await expect(panel.getByText("Dinner moved")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("New place")).toBeVisible();
    await expect(panel.locator("small", { hasText: "Reminder 15 min before" })).toBeVisible();
    await expect(panel.getByText("Family dinner")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the event creator can edit title and reminder inline on Pixel 6 (round 337)", async ({ browser }) => {
  // Round 337: the round-83 event edit flow (iPhone 15), round
  // 333 (Galaxy S24), round 334 (iPhone SE), round 335 (Pixel 6a)
  // and round 336 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The inline
  // edit form (name/location inputs, reminder select, Save/Cancel)
  // lives in the drawer and must fit and save. This completes the
  // matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event 6 Editor");
    await page.getByPlaceholder("Email").fill(`r337-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Event 6 Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Event 6 Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("Event name").fill("Family dinner");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await page.getByPlaceholder("Location (optional)").fill("Home");
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Family dinner")).toBeVisible({ timeout: 15000 });
    await panel.getByRole("button", { name: "Edit event" }).click();
    await expect(panel.getByLabel("Event name")).toHaveValue("Family dinner");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Event name").fill("Dinner moved");
    await panel.getByLabel("Location").fill("New place");
    await panel.getByLabel("Reminder").last().selectOption("15");
    await saveBtn.click();
    await expect(panel.getByText("Dinner moved")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("New place")).toBeVisible();
    await expect(panel.locator("small", { hasText: "Reminder 15 min before" })).toBeVisible();
    await expect(panel.getByText("Family dinner")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
