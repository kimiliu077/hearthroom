import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Fake media devices: the voice tests need a microphone. The flags only
// affect getUserMedia; the other tests in this file never touch it.
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

async function register(page: Page, name: string, email?: string, gotoUrl?: string) {
  await page.goto(gotoUrl || "/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `r7-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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

async function inviteByEmail(owner: Page, email: string) {
  await owner.getByRole("button", { name: "Invite people" }).click();
  await owner.getByPlaceholder("Their email").fill(email);
  await owner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await owner.getByRole("button", { name: "×" }).click();
  return inviteUrl!;
}

async function openDM(owner: Page) {
  await owner.getByRole("button", { name: "Message" }).click();
  const dialog = owner.locator(".fixed.inset-0.z-50");
  await expect(dialog).toBeVisible();
  // The thread is created asynchronously on dialog open; wait for the
  // attach button to become enabled before doing anything with it.
  await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
  return dialog;
}

test("a transient 500 on a private message is retried once, and it lands exactly once", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r7-dmr-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Retry Member", memberEmail);
    await register(owner, "DM Retry Owner", `r7-dmr-owner-${unique}@example.com`);
    await createRoom(owner, "DM Retry Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Retry Room")).toBeVisible();
    const dialog = await openDM(owner);
    let posts = 0;
    await owner.route("**/direct-threads/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await dialog.getByPlaceholder("Write a private message").fill("dm retry me once");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    // The retry reuses the same client_request_id, so even if the first
    // attempt had landed, the server dedupes instead of duplicating.
    await expect(dialog.getByText("dm retry me once")).toHaveCount(1);
    expect(posts).toBe(2);
    await owner.unroute("**/direct-threads/*/messages");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private message sent while offline is queued and flushed on reconnect", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r7-dmq-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Queue Member", memberEmail);
    await register(owner, "DM Queue Owner", `r7-dmq-owner-${unique}@example.com`);
    await createRoom(owner, "DM Queue Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Queue Room")).toBeVisible();
    const dialog = await openDM(owner);
    await owner.context().setOffline(true);
    await dialog.getByPlaceholder("Write a private message").fill("dm queued while offline");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    // Queued, not lost: the offline notice shows and the item sits in
    // localStorage with a thread_id (flushed by thread, not by room).
    await expect(owner.getByText("Saved on this device and will send when you are back online.")).toBeVisible();
    const queued = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued).toHaveLength(1);
    expect(queued[0].thread_id).toBeTruthy();
    expect(queued[0].payload.content).toBe("dm queued while offline");
    await owner.context().setOffline(false);
    // The online event flushes the queue; the dialog's poll picks it up.
    await expect(dialog.getByText("dm queued while offline")).toBeVisible({ timeout: 30000 });
    const after = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(after).toHaveLength(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("notification preferences save on a fresh room (no quiet hours set yet)", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Notif Tester");
  await createRoom(page, "Notif Room");
  await page.getByRole("button", { name: "Events", exact: true }).click();
  const drawer = page.locator(".context");
  // Before the fix the save 422d (quiet_hours {} echoed back fails
  // Pydantic validation), so no preference could ever be changed until
  // quiet hours were set once.
  const mention = drawer.getByLabel("Mention notifications");
  await mention.uncheck();
  await expect(drawer.getByText("Notification settings saved")).toBeVisible();
  await expect(mention).not.toBeChecked();
  await expect(page.locator(".app-error")).toHaveCount(0);
});

test("accepting a second invite while already in a room switches to the new room", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r7-inv2-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Second Invite Member", memberEmail);
    await register(owner, "Second Invite Owner", `r7-inv2-owner-${unique}@example.com`);
    await createRoom(owner, "Second Invite Room A");
    const inviteA = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteA);
    await expect(member.locator("header").getByText("Second Invite Room A")).toBeVisible();
    await createRoom(owner, "Second Invite Room B");
    const inviteB = await inviteByEmail(owner, memberEmail);
    // Force the losing race order: delay every GET /groups so the
    // invite accept resolves first. Without the fix, loadGroups' stale
    // closure then overrides the new room back to the first room.
    await member.route("**/groups", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    await member.goto(inviteB);
    await expect(member.locator("header").getByText("Second Invite Room B")).toBeVisible({ timeout: 30000 });
    await member.unroute("**/groups");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can remove a member from the People panel", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r7-rm-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Remove Me Member", memberEmail);
    await register(owner, "Remove Me Owner", `r7-rm-owner-${unique}@example.com`);
    await createRoom(owner, "Remove Member Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Remove Member Room")).toBeVisible();
    // The owner removes the member from the People tab (two-step
    // confirm). Before the fix there was no UI for this at all: the
    // backend endpoint existed, but the panel only offered role changes.
    await owner.getByRole("button", { name: "People", exact: true }).click();
    const drawer = owner.locator(".context");
    await expect(drawer.getByText("Remove Me Member")).toBeVisible();
    await drawer.getByRole("button", { name: "Remove", exact: true }).click();
    await drawer.getByRole("button", { name: "Confirm remove?" }).click();
    await expect(drawer.getByText("Remove Me Member")).toHaveCount(0);
    // The removed member is out: after a reload the room is gone.
    await member.reload();
    await expect(member.getByText("Make plans together")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByText("Remove Member Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a voice recording can be discarded instead of sent", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Voice Discard Tester");
  await createRoom(page, "Voice Discard Room");
  let uploads = 0;
  await page.route("**/attachments", async (route) => {
    if (route.request().method() === "POST") uploads += 1;
    await route.continue();
  });
  await page.locator('button[title="Record voice"]').click();
  await expect(page.locator(".recording-active")).toHaveCount(1);
  await page.waitForTimeout(2500);
  // Before the fix the only control was ⏹️ stop, and stopping always
  // sent the take: a mis-tap or a bad take went straight into the room.
  await page.getByRole("button", { name: "Discard recording" }).click();
  await expect(page.locator(".recording-active")).toHaveCount(0);
  await page.waitForTimeout(3000);
  await expect(page.locator("article[data-message-id]")).toHaveCount(0);
  expect(uploads).toBe(0);
  await expect(page.locator(".app-error")).toHaveCount(0);
  await page.unroute("**/attachments");
});

test("a very long single-token memory does not overflow its card", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Memory Overflow Tester");
  await createRoom(page, "Memory Overflow Room");
  await page.getByRole("button", { name: "Remember", exact: true }).click();
  const drawer = page.locator(".context");
  const long = "MEMLONG-" + "x".repeat(640);
  await drawer.getByPlaceholder("e.g. Mom does not eat spicy food").fill(long);
  await drawer.getByRole("button", { name: "Add memory" }).click();
  const card = drawer.locator("p", { hasText: "MEMLONG-" });
  await expect(card).toBeVisible();
  // Before the fix the <p> had no wrapping protection: a 650-char
  // spaceless token rendered ~4600px wide inside a 281px card.
  const box = await card.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
});

test("Escape closes the notifications panel, and opening the invite dialog closes it too", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Notif Panel Tester");
  await createRoom(page, "Notif Panel Room");
  await page.getByRole("button", { name: "Notifications" }).click();
  const panel = page.locator(".floating-panel");
  await expect(panel).toHaveCount(1);
  // Before the fix Escape did nothing here (the round-6 Escape pass
  // covered the dialogs and menus, not this panel), so it stayed
  // floating over the thread behind whatever opened next.
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "Notifications" }).click();
  await expect(panel).toHaveCount(1);
  await page.getByRole("button", { name: "Invite people" }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator(".fixed.inset-0.z-50")).toHaveCount(1);
});

test("the answer suggestion appears as soon as the tray opens after asking a question", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Chip Tester");
  await createRoom(page, "Chip Room");
  await page.getByPlaceholder(/Share a thought/).fill("Who brings the snacks?");
  await page.keyboard.press("Enter");
  await expect(page.locator("article[data-message-id]").filter({ hasText: "Who brings the snacks?" }).first()).toBeVisible();
  // Open the tray right away: before the fix it showed the pre-send
  // list (3 chips, no answer chip) until the 2s poll ran.
  await page.getByRole("button", { name: "Quick suggestions" }).click();
  await expect(page.getByText("Help answer the latest question")).toBeVisible();
});

test("the owner can remove a member from the People panel on iPhone 15 (round 600)", async ({ browser }: { browser: Browser }) => {
  // Round 600: the desktop remove-member flow re-checked on the
  // iPhone 15 device profile (390x844, touch + mobile UA + DSF 3).
  // The owner is on the phone profile, the member on desktop. At
  // phone widths the welcome hero is hidden, so the owner's register
  // landing signal is the sidebar's "New room" button — not "Make
  // plans together", which the file's register helper asserts, so
  // the owner registers inline here; the drawer also starts closed
  // below 1208px, so the People tab is reached through "Room info"
  // first. Same flow: invite the member, open People, two-step
  // Remove → "Confirm remove?" → the member vanishes from the panel
  // and, after a reload, no longer sees the room.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r600-rm-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Remove Me Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Remove Me Owner 15");
    await owner.getByPlaceholder("Email").fill(`r600-rm-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Remove Member 15 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Remove Member 15 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    const drawer = owner.locator(".context");
    await expect(drawer.getByText("Remove Me Member")).toBeVisible();
    await drawer.getByRole("button", { name: "Remove", exact: true }).click();
    await drawer.getByRole("button", { name: "Confirm remove?" }).click();
    await expect(drawer.getByText("Remove Me Member")).toHaveCount(0);
    await member.reload();
    await expect(member.getByText("Make plans together")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByText("Remove Member 15 Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can remove a member from the People panel on Galaxy S24 (round 601)", async ({ browser }: { browser: Browser }) => {
  // Round 601: the round-600 remove-member flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). The owner is on
  // the phone profile, the member on desktop. Same phone rules: the
  // owner's register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the drawer
  // starts closed below 1208px, so the People tab is reached
  // through "Room info" first. Same flow: invite the member, open
  // People, two-step Remove → "Confirm remove?" → the member
  // vanishes from the panel and, after a reload, no longer sees the
  // room.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r601-rm-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Remove Me Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Remove Me Owner S24");
    await owner.getByPlaceholder("Email").fill(`r601-rm-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Remove Member S24 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Remove Member S24 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    const drawer = owner.locator(".context");
    await expect(drawer.getByText("Remove Me Member")).toBeVisible();
    await drawer.getByRole("button", { name: "Remove", exact: true }).click();
    await drawer.getByRole("button", { name: "Confirm remove?" }).click();
    await expect(drawer.getByText("Remove Me Member")).toHaveCount(0);
    await member.reload();
    await expect(member.getByText("Make plans together")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByText("Remove Member S24 Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can remove a member from the People panel on iPhone SE (round 602)", async ({ browser }: { browser: Browser }) => {
  // Round 602: the round-600 remove-member flow (iPhone 15) and
  // round 601 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). The owner is on
  // the phone profile, the member on desktop. Same phone rules: the
  // owner's register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the drawer
  // starts closed below 1208px, so the People tab is reached
  // through "Room info" first. Same flow: invite the member, open
  // People, two-step Remove → "Confirm remove?" → the member
  // vanishes from the panel and, after a reload, no longer sees the
  // room.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r602-rm-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Remove Me Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Remove Me Owner SE");
    await owner.getByPlaceholder("Email").fill(`r602-rm-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Remove Member SE Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Remove Member SE Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    const drawer = owner.locator(".context");
    await expect(drawer.getByText("Remove Me Member")).toBeVisible();
    await drawer.getByRole("button", { name: "Remove", exact: true }).click();
    await drawer.getByRole("button", { name: "Confirm remove?" }).click();
    await expect(drawer.getByText("Remove Me Member")).toHaveCount(0);
    await member.reload();
    await expect(member.getByText("Make plans together")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByText("Remove Member SE Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can remove a member from the People panel on Pixel 6a (round 603)", async ({ browser }: { browser: Browser }) => {
  // Round 603: the round-600 remove-member flow (iPhone 15), round
  // 601 (Galaxy S24) and round 602 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF 2.63).
  // The owner is on the phone profile, the member on desktop. Same
  // phone rules: the owner's register landing signal is the
  // sidebar's "New room" button (the welcome hero is hidden at
  // phone widths); the drawer starts closed below 1208px, so the
  // People tab is reached through "Room info" first. Same flow:
  // invite the member, open People, two-step Remove → "Confirm
  // remove?" → the member vanishes from the panel and, after a
  // reload, no longer sees the room.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r603-rm-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Remove Me Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Remove Me Owner 6a");
    await owner.getByPlaceholder("Email").fill(`r603-rm-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Remove Member 6a Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Remove Member 6a Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    const drawer = owner.locator(".context");
    await expect(drawer.getByText("Remove Me Member")).toBeVisible();
    await drawer.getByRole("button", { name: "Remove", exact: true }).click();
    await drawer.getByRole("button", { name: "Confirm remove?" }).click();
    await expect(drawer.getByText("Remove Me Member")).toHaveCount(0);
    await member.reload();
    await expect(member.getByText("Make plans together")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByText("Remove Member 6a Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can remove a member from the People panel on iPhone 14 (round 604)", async ({ browser }: { browser: Browser }) => {
  // Round 604: the round-600 remove-member flow (iPhone 15), round
  // 601 (Galaxy S24), round 602 (iPhone SE) and round 603 (Pixel
  // 6a) re-checked on the iPhone 14 device profile (390x844, touch
  // + mobile UA + DSF 3). The owner is on the phone profile, the
  // member on desktop. Same phone rules: the owner's register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths); the drawer starts closed below
  // 1208px, so the People tab is reached through "Room info" first.
  // Same flow: invite the member, open People, two-step Remove →
  // "Confirm remove?" → the member vanishes from the panel and,
  // after a reload, no longer sees the room.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r604-rm-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Remove Me Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Remove Me Owner 14");
    await owner.getByPlaceholder("Email").fill(`r604-rm-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Remove Member 14 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Remove Member 14 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    const drawer = owner.locator(".context");
    await expect(drawer.getByText("Remove Me Member")).toBeVisible();
    await drawer.getByRole("button", { name: "Remove", exact: true }).click();
    await drawer.getByRole("button", { name: "Confirm remove?" }).click();
    await expect(drawer.getByText("Remove Me Member")).toHaveCount(0);
    await member.reload();
    await expect(member.getByText("Make plans together")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByText("Remove Member 14 Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can remove a member from the People panel on Pixel 6 (round 605)", async ({ browser }: { browser: Browser }) => {
  // Round 605: the round-600 remove-member flow (iPhone 15), round
  // 601 (Galaxy S24), round 602 (iPhone SE), round 603 (Pixel 6a)
  // and round 604 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The owner is
  // on the phone profile, the member on desktop. Same phone rules:
  // the owner's register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the drawer
  // starts closed below 1208px, so the People tab is reached
  // through "Room info" first. Same flow: invite the member, open
  // People, two-step Remove → "Confirm remove?" → the member
  // vanishes from the panel and, after a reload, no longer sees the
  // room. This completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r605-rm-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Remove Me Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Remove Me Owner 6");
    await owner.getByPlaceholder("Email").fill(`r605-rm-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Remove Member 6 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("Remove Member 6 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    const drawer = owner.locator(".context");
    await expect(drawer.getByText("Remove Me Member")).toBeVisible();
    await drawer.getByRole("button", { name: "Remove", exact: true }).click();
    await drawer.getByRole("button", { name: "Confirm remove?" }).click();
    await expect(drawer.getByText("Remove Me Member")).toHaveCount(0);
    await member.reload();
    await expect(member.getByText("Make plans together")).toBeVisible({ timeout: 30000 });
    await expect(member.locator("aside").getByText("Remove Member 6 Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("Escape closes the notifications panel, and opening the invite dialog closes it too, on iPhone 15 (round 606)", async ({ browser }: { browser: Browser }) => {
  // Round 606: the desktop notifications-panel Escape flow
  // re-checked on the iPhone 15 device profile (390x844, touch +
  // mobile UA + DSF 3). At phone widths the welcome hero is hidden,
  // so the register landing signal is the sidebar's "New room"
  // button — not "Make plans together", which the file's register
  // helper asserts, so the owner registers inline here. The bell
  // and Invite buttons live in the scrollable header row, so each
  // is scrolled into view before clicking (round 287). Same flow:
  // open the bell panel (.floating-panel count 1) → Escape closes
  // it → reopen it → open Invite → the panel is gone and the invite
  // dialog (.fixed.inset-0.z-50) is up.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Panel Tester 15");
    await page.getByPlaceholder("Email").fill(`r606-notif-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Panel 15 Room");
    const bell = page.getByRole("button", { name: "Notifications" });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await bell.click();
    await expect(panel).toHaveCount(1);
    const invite = page.getByRole("button", { name: "Invite people" });
    await invite.scrollIntoViewIfNeeded();
    await invite.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator(".fixed.inset-0.z-50")).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the notifications panel, and opening the invite dialog closes it too, on Galaxy S24 (round 607)", async ({ browser }: { browser: Browser }) => {
  // Round 607: the round-606 notifications-panel Escape flow
  // (iPhone 15) re-checked on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3 — the narrowest real
  // device). Same phone rules: the register landing signal is the
  // sidebar's "New room" button (the welcome hero is hidden at
  // phone widths). The bell and Invite buttons live in the
  // scrollable header row, so each is scrolled into view before
  // clicking (round 287). Same flow: open the bell panel
  // (.floating-panel count 1) → Escape closes it → reopen it →
  // open Invite → the panel is gone and the invite dialog
  // (.fixed.inset-0.z-50) is up.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Panel Tester S24");
    await page.getByPlaceholder("Email").fill(`r607-notif-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Panel S24 Room");
    const bell = page.getByRole("button", { name: "Notifications" });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await bell.click();
    await expect(panel).toHaveCount(1);
    const invite = page.getByRole("button", { name: "Invite people" });
    await invite.scrollIntoViewIfNeeded();
    await invite.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator(".fixed.inset-0.z-50")).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the notifications panel, and opening the invite dialog closes it too, on iPhone SE (round 608)", async ({ browser }: { browser: Browser }) => {
  // Round 608: the round-606 notifications-panel Escape flow
  // (iPhone 15) and round 607 (Galaxy S24) re-checked on the iPhone
  // SE device profile (375x667, touch + mobile UA + DSF 2). Same
  // phone rules: the register landing signal is the sidebar's "New
  // room" button (the welcome hero is hidden at phone widths). The
  // bell and Invite buttons live in the scrollable header row, so
  // each is scrolled into view before clicking (round 287). Same
  // flow: open the bell panel (.floating-panel count 1) → Escape
  // closes it → reopen it → open Invite → the panel is gone and the
  // invite dialog (.fixed.inset-0.z-50) is up.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Panel Tester SE");
    await page.getByPlaceholder("Email").fill(`r608-notif-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Panel SE Room");
    const bell = page.getByRole("button", { name: "Notifications" });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await bell.click();
    await expect(panel).toHaveCount(1);
    const invite = page.getByRole("button", { name: "Invite people" });
    await invite.scrollIntoViewIfNeeded();
    await invite.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator(".fixed.inset-0.z-50")).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the notifications panel, and opening the invite dialog closes it too, on Pixel 6a (round 609)", async ({ browser }: { browser: Browser }) => {
  // Round 609: the round-606 notifications-panel Escape flow
  // (iPhone 15), round 607 (Galaxy S24) and round 608 (iPhone SE)
  // re-checked on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.63). Same phone rules: the register landing
  // signal is the sidebar's "New room" button (the welcome hero is
  // hidden at phone widths). The bell and Invite buttons live in
  // the scrollable header row, so each is scrolled into view before
  // clicking (round 287). Same flow: open the bell panel
  // (.floating-panel count 1) → Escape closes it → reopen it →
  // open Invite → the panel is gone and the invite dialog
  // (.fixed.inset-0.z-50) is up.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Panel Tester 6a");
    await page.getByPlaceholder("Email").fill(`r609-notif-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Panel 6a Room");
    const bell = page.getByRole("button", { name: "Notifications" });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await bell.click();
    await expect(panel).toHaveCount(1);
    const invite = page.getByRole("button", { name: "Invite people" });
    await invite.scrollIntoViewIfNeeded();
    await invite.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator(".fixed.inset-0.z-50")).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the notifications panel, and opening the invite dialog closes it too, on iPhone 14 (round 610)", async ({ browser }: { browser: Browser }) => {
  // Round 610: the round-606 notifications-panel Escape flow
  // (iPhone 15), round 607 (Galaxy S24), round 608 (iPhone SE) and
  // round 609 (Pixel 6a) re-checked on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). Same phone rules: the
  // register landing signal is the sidebar's "New room" button (the
  // welcome hero is hidden at phone widths). The bell and Invite
  // buttons live in the scrollable header row, so each is scrolled
  // into view before clicking (round 287). Same flow: open the bell
  // panel (.floating-panel count 1) → Escape closes it → reopen it
  // → open Invite → the panel is gone and the invite dialog
  // (.fixed.inset-0.z-50) is up.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Panel Tester 14");
    await page.getByPlaceholder("Email").fill(`r610-notif-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Panel 14 Room");
    const bell = page.getByRole("button", { name: "Notifications" });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await bell.click();
    await expect(panel).toHaveCount(1);
    const invite = page.getByRole("button", { name: "Invite people" });
    await invite.scrollIntoViewIfNeeded();
    await invite.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator(".fixed.inset-0.z-50")).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the notifications panel, and opening the invite dialog closes it too, on Pixel 6 (round 611)", async ({ browser }: { browser: Browser }) => {
  // Round 611: the round-606 notifications-panel Escape flow
  // (iPhone 15), round 607 (Galaxy S24), round 608 (iPhone SE),
  // round 609 (Pixel 6a) and round 610 (iPhone 14) re-checked on
  // the Pixel 6 device profile (412x915, touch + mobile UA +
  // DSF 2.625). Same phone rules: the register landing signal is
  // the sidebar's "New room" button (the welcome hero is hidden at
  // phone widths). The bell and Invite buttons live in the
  // scrollable header row, so each is scrolled into view before
  // clicking (round 287). Same flow: open the bell panel
  // (.floating-panel count 1) → Escape closes it → reopen it →
  // open Invite → the panel is gone and the invite dialog
  // (.fixed.inset-0.z-50) is up. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Panel Tester 6");
    await page.getByPlaceholder("Email").fill(`r611-notif-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Panel 6 Room");
    const bell = page.getByRole("button", { name: "Notifications" });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await bell.click();
    await expect(panel).toHaveCount(1);
    const invite = page.getByRole("button", { name: "Invite people" });
    await invite.scrollIntoViewIfNeeded();
    await invite.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator(".fixed.inset-0.z-50")).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});

test("the answer suggestion appears as soon as the tray opens after asking a question on iPhone 15 (round 612)", async ({ browser }: { browser: Browser }) => {
  // Round 612: the desktop answer-chip flow re-checked on the
  // iPhone 15 device profile (390x844, touch + mobile UA + DSF 3).
  // At phone widths the welcome hero is hidden, so the register
  // landing signal is the sidebar's "New room" button — not "Make
  // plans together", which the file's register helper asserts, so
  // the owner registers inline here. Same flow: ask a question in
  // the room, then open the ✦ tray right away — the "Help answer
  // the latest question" chip must appear immediately (before the
  // fix the tray showed the pre-send list until the 2s poll ran).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Chip Tester 15");
    await page.getByPlaceholder("Email").fill(`r612-chip-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Chip 15 Room");
    await page.getByPlaceholder(/Share a thought/).fill("Who brings the snacks?");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "Who brings the snacks?" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Quick suggestions" }).click();
    await expect(page.getByText("Help answer the latest question")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the answer suggestion appears as soon as the tray opens after asking a question on Galaxy S24 (round 613)", async ({ browser }: { browser: Browser }) => {
  // Round 613: the round-612 answer-chip flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). Same phone
  // rules: the register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths). Same flow:
  // ask a question in the room, then open the ✦ tray right away —
  // the "Help answer the latest question" chip must appear
  // immediately (before the fix the tray showed the pre-send list
  // until the 2s poll ran).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Chip Tester S24");
    await page.getByPlaceholder("Email").fill(`r613-chip-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Chip S24 Room");
    await page.getByPlaceholder(/Share a thought/).fill("Who brings the snacks?");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "Who brings the snacks?" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Quick suggestions" }).click();
    await expect(page.getByText("Help answer the latest question")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the answer suggestion appears as soon as the tray opens after asking a question on iPhone SE (round 614)", async ({ browser }: { browser: Browser }) => {
  // Round 614: the round-612 answer-chip flow (iPhone 15) and round
  // 613 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). Same phone rules: the
  // register landing signal is the sidebar's "New room" button (the
  // welcome hero is hidden at phone widths). Same flow: ask a
  // question in the room, then open the ✦ tray right away — the
  // "Help answer the latest question" chip must appear immediately
  // (before the fix the tray showed the pre-send list until the 2s
  // poll ran).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Chip Tester SE");
    await page.getByPlaceholder("Email").fill(`r614-chip-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Chip SE Room");
    await page.getByPlaceholder(/Share a thought/).fill("Who brings the snacks?");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "Who brings the snacks?" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Quick suggestions" }).click();
    await expect(page.getByText("Help answer the latest question")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the answer suggestion appears as soon as the tray opens after asking a question on Pixel 6a (round 615)", async ({ browser }: { browser: Browser }) => {
  // Round 615: the round-612 answer-chip flow (iPhone 15), round
  // 613 (Galaxy S24) and round 614 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF 2.63).
  // Same phone rules: the register landing signal is the sidebar's
  // "New room" button (the welcome hero is hidden at phone widths).
  // Same flow: ask a question in the room, then open the ✦ tray
  // right away — the "Help answer the latest question" chip must
  // appear immediately (before the fix the tray showed the pre-send
  // list until the 2s poll ran).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Chip Tester 6a");
    await page.getByPlaceholder("Email").fill(`r615-chip-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Chip 6a Room");
    await page.getByPlaceholder(/Share a thought/).fill("Who brings the snacks?");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "Who brings the snacks?" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Quick suggestions" }).click();
    await expect(page.getByText("Help answer the latest question")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the answer suggestion appears as soon as the tray opens after asking a question on iPhone 14 (round 616)", async ({ browser }: { browser: Browser }) => {
  // Round 616: the round-612 answer-chip flow (iPhone 15), round
  // 613 (Galaxy S24), round 614 (iPhone SE) and round 615 (Pixel
  // 6a) re-checked on the iPhone 14 device profile (390x844, touch
  // + mobile UA + DSF 3). Same phone rules: the register landing
  // signal is the sidebar's "New room" button (the welcome hero is
  // hidden at phone widths). Same flow: ask a question in the room,
  // then open the ✦ tray right away — the "Help answer the latest
  // question" chip must appear immediately (before the fix the tray
  // showed the pre-send list until the 2s poll ran).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Chip Tester 14");
    await page.getByPlaceholder("Email").fill(`r616-chip-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Chip 14 Room");
    await page.getByPlaceholder(/Share a thought/).fill("Who brings the snacks?");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "Who brings the snacks?" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Quick suggestions" }).click();
    await expect(page.getByText("Help answer the latest question")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the answer suggestion appears as soon as the tray opens after asking a question on Pixel 6 (round 617)", async ({ browser }: { browser: Browser }) => {
  // Round 617: the round-612 answer-chip flow (iPhone 15), round
  // 613 (Galaxy S24), round 614 (iPhone SE), round 615 (Pixel 6a)
  // and round 616 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). Same phone
  // rules: the register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths). Same flow:
  // ask a question in the room, then open the ✦ tray right away —
  // the "Help answer the latest question" chip must appear
  // immediately (before the fix the tray showed the pre-send list
  // until the 2s poll ran). This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Chip Tester 6");
    await page.getByPlaceholder("Email").fill(`r617-chip-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Chip 6 Room");
    await page.getByPlaceholder(/Share a thought/).fill("Who brings the snacks?");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "Who brings the snacks?" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Quick suggestions" }).click();
    await expect(page.getByText("Help answer the latest question")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("notification preferences save on a fresh room (no quiet hours set yet) on iPhone 15 (round 618)", async ({ browser }: { browser: Browser }) => {
  // Round 618: the desktop notification-preferences flow re-checked
  // on the iPhone 15 device profile (390x844, touch + mobile UA +
  // DSF 3). At phone widths the welcome hero is hidden, so the
  // register landing signal is the sidebar's "New room" button —
  // not "Make plans together", which the file's register helper
  // asserts, so the owner registers inline here; the drawer also
  // starts closed below 1208px, so the Events tab is reached
  // through "Room info" first. Same flow: on a fresh room, uncheck
  // "Mention notifications" → "Notification settings saved" shows,
  // the box stays unchecked, no .app-error (before the fix the save
  // 422d because quiet_hours {} echoed back fails validation).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Tester 15");
    await page.getByPlaceholder("Email").fill(`r618-notifpref-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Pref 15 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const mention = drawer.getByLabel("Mention notifications");
    await mention.uncheck();
    await expect(drawer.getByText("Notification settings saved")).toBeVisible();
    await expect(mention).not.toBeChecked();
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("notification preferences save on a fresh room (no quiet hours set yet) on Galaxy S24 (round 619)", async ({ browser }: { browser: Browser }) => {
  // Round 619: the round-618 notification-preferences flow (iPhone
  // 15) re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3 — the narrowest real device). Same phone
  // rules: the register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the drawer
  // starts closed below 1208px, so the Events tab is reached
  // through "Room info" first. Same flow: on a fresh room, uncheck
  // "Mention notifications" → "Notification settings saved" shows,
  // the box stays unchecked, no .app-error.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Tester S24");
    await page.getByPlaceholder("Email").fill(`r619-notifpref-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Pref S24 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const mention = drawer.getByLabel("Mention notifications");
    await mention.uncheck();
    await expect(drawer.getByText("Notification settings saved")).toBeVisible();
    await expect(mention).not.toBeChecked();
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("notification preferences save on a fresh room (no quiet hours set yet) on iPhone SE (round 620)", async ({ browser }: { browser: Browser }) => {
  // Round 620: the round-618 notification-preferences flow (iPhone
  // 15) and round 619 (Galaxy S24) re-checked on the iPhone SE
  // device profile (375x667, touch + mobile UA + DSF 2). Same phone
  // rules: the register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the drawer
  // starts closed below 1208px, so the Events tab is reached
  // through "Room info" first. Same flow: on a fresh room, uncheck
  // "Mention notifications" → "Notification settings saved" shows,
  // the box stays unchecked, no .app-error.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Tester SE");
    await page.getByPlaceholder("Email").fill(`r620-notifpref-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Pref SE Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const mention = drawer.getByLabel("Mention notifications");
    await mention.uncheck();
    await expect(drawer.getByText("Notification settings saved")).toBeVisible();
    await expect(mention).not.toBeChecked();
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("notification preferences save on a fresh room (no quiet hours set yet) on Pixel 6a (round 621)", async ({ browser }: { browser: Browser }) => {
  // Round 621: the round-618 notification-preferences flow (iPhone
  // 15), round 619 (Galaxy S24) and round 620 (iPhone SE) re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). Same phone rules: the register landing signal is the
  // sidebar's "New room" button (the welcome hero is hidden at
  // phone widths); the drawer starts closed below 1208px, so the
  // Events tab is reached through "Room info" first. Same flow: on
  // a fresh room, uncheck "Mention notifications" → "Notification
  // settings saved" shows, the box stays unchecked, no .app-error.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Tester 6a");
    await page.getByPlaceholder("Email").fill(`r621-notifpref-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Pref 6a Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const mention = drawer.getByLabel("Mention notifications");
    await mention.uncheck();
    await expect(drawer.getByText("Notification settings saved")).toBeVisible();
    await expect(mention).not.toBeChecked();
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("notification preferences save on a fresh room (no quiet hours set yet) on iPhone 14 (round 622)", async ({ browser }: { browser: Browser }) => {
  // Round 622: the round-618 notification-preferences flow (iPhone
  // 15), round 619 (Galaxy S24), round 620 (iPhone SE) and round 621
  // (Pixel 6a) re-checked on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3). Same phone rules: the register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths); the drawer starts closed below
  // 1208px, so the Events tab is reached through "Room info" first.
  // Same flow: on a fresh room, uncheck "Mention notifications" →
  // "Notification settings saved" shows, the box stays unchecked,
  // no .app-error.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Tester 14");
    await page.getByPlaceholder("Email").fill(`r622-notifpref-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Pref 14 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const mention = drawer.getByLabel("Mention notifications");
    await mention.uncheck();
    await expect(drawer.getByText("Notification settings saved")).toBeVisible();
    await expect(mention).not.toBeChecked();
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("notification preferences save on a fresh room (no quiet hours set yet) on Pixel 6 (round 623)", async ({ browser }: { browser: Browser }) => {
  // Round 623: the round-618 notification-preferences flow (iPhone
  // 15), round 619 (Galaxy S24), round 620 (iPhone SE), round 621
  // (Pixel 6a) and round 622 (iPhone 14) re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). Same
  // phone rules: the register landing signal is the sidebar's "New
  // room" button (the welcome hero is hidden at phone widths); the
  // drawer starts closed below 1208px, so the Events tab is reached
  // through "Room info" first. Same flow: on a fresh room, uncheck
  // "Mention notifications" → "Notification settings saved" shows,
  // the box stays unchecked, no .app-error. This completes the
  // matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Tester 6");
    await page.getByPlaceholder("Email").fill(`r623-notifpref-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Notif Pref 6 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const mention = drawer.getByLabel("Mention notifications");
    await mention.uncheck();
    await expect(drawer.getByText("Notification settings saved")).toBeVisible();
    await expect(mention).not.toBeChecked();
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("a transient 500 on a private message is retried once, and it lands exactly once, on iPhone 15 (round 624)", async ({ browser }: { browser: Browser }) => {
  // Round 624: the desktop DM 500-retry flow re-checked on the
  // iPhone 15 device profile (390x844, touch + mobile UA + DSF 3).
  // The owner is on the phone profile, the member on desktop. At
  // phone widths the welcome hero is hidden, so the owner's register
  // landing signal is the sidebar's "New room" button — not "Make
  // plans together", which the file's register helper asserts, so
  // the owner registers inline here; the DM dialog is opened
  // through the phone flow (round 49): "Room info" → People → the
  // member row's "Message" button, scoped to the drawer so it does
  // not match the header's "Search messages". Same flow: the first
  // DM POST is answered 500, the retry reuses the same
  // client_request_id, the message lands exactly once (count 1,
  // posts == 2).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r624-dmr-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Retry Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Retry Owner 15");
    await owner.getByPlaceholder("Email").fill(`r624-dmr-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Retry 15 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Retry 15 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    let posts = 0;
    await owner.route("**/direct-threads/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await dialog.getByPlaceholder("Write a private message").fill("dm retry me once");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByText("dm retry me once")).toHaveCount(1);
    expect(posts).toBe(2);
    await owner.unroute("**/direct-threads/*/messages");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a transient 500 on a private message is retried once, and it lands exactly once, on Galaxy S24 (round 625)", async ({ browser }: { browser: Browser }) => {
  // Round 625: the round-624 DM 500-retry flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). The owner is on
  // the phone profile, the member on desktop. Same phone rules: the
  // owner's register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the DM
  // dialog is opened through the phone flow (round 49): "Room info"
  // → People → the member row's "Message" button, scoped to the
  // drawer so it does not match the header's "Search messages".
  // Same flow: the first DM POST is answered 500, the retry reuses
  // the same client_request_id, the message lands exactly once
  // (count 1, posts == 2).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r625-dmr-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Retry Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Retry Owner S24");
    await owner.getByPlaceholder("Email").fill(`r625-dmr-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Retry S24 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Retry S24 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    let posts = 0;
    await owner.route("**/direct-threads/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await dialog.getByPlaceholder("Write a private message").fill("dm retry me once");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByText("dm retry me once")).toHaveCount(1);
    expect(posts).toBe(2);
    await owner.unroute("**/direct-threads/*/messages");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a transient 500 on a private message is retried once, and it lands exactly once, on iPhone SE (round 626)", async ({ browser }: { browser: Browser }) => {
  // Round 626: the round-624 DM 500-retry flow (iPhone 15) and
  // round 625 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). The owner is on
  // the phone profile, the member on desktop. Same phone rules: the
  // owner's register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the DM
  // dialog is opened through the phone flow (round 49): "Room info"
  // → People → the member row's "Message" button, scoped to the
  // drawer so it does not match the header's "Search messages".
  // Same flow: the first DM POST is answered 500, the retry reuses
  // the same client_request_id, the message lands exactly once
  // (count 1, posts == 2).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r626-dmr-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Retry Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Retry Owner SE");
    await owner.getByPlaceholder("Email").fill(`r626-dmr-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Retry SE Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Retry SE Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    let posts = 0;
    await owner.route("**/direct-threads/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await dialog.getByPlaceholder("Write a private message").fill("dm retry me once");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByText("dm retry me once")).toHaveCount(1);
    expect(posts).toBe(2);
    await owner.unroute("**/direct-threads/*/messages");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a transient 500 on a private message is retried once, and it lands exactly once, on Pixel 6a (round 627)", async ({ browser }: { browser: Browser }) => {
  // Round 627: the round-624 DM 500-retry flow (iPhone 15), round
  // 625 (Galaxy S24) and round 626 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF 2.63).
  // The owner is on the phone profile, the member on desktop. Same
  // phone rules: the owner's register landing signal is the
  // sidebar's "New room" button (the welcome hero is hidden at
  // phone widths); the DM dialog is opened through the phone flow
  // (round 49): "Room info" → People → the member row's "Message"
  // button, scoped to the drawer so it does not match the header's
  // "Search messages". Same flow: the first DM POST is answered
  // 500, the retry reuses the same client_request_id, the message
  // lands exactly once (count 1, posts == 2).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r627-dmr-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Retry Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Retry Owner 6a");
    await owner.getByPlaceholder("Email").fill(`r627-dmr-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Retry 6a Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Retry 6a Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    let posts = 0;
    await owner.route("**/direct-threads/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await dialog.getByPlaceholder("Write a private message").fill("dm retry me once");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByText("dm retry me once")).toHaveCount(1);
    expect(posts).toBe(2);
    await owner.unroute("**/direct-threads/*/messages");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a transient 500 on a private message is retried once, and it lands exactly once, on iPhone 14 (round 628)", async ({ browser }: { browser: Browser }) => {
  // Round 628: the round-624 DM 500-retry flow (iPhone 15), round
  // 625 (Galaxy S24), round 626 (iPhone SE) and round 627 (Pixel
  // 6a) re-checked on the iPhone 14 device profile (390x844, touch
  // + mobile UA + DSF 3). The owner is on the phone profile, the
  // member on desktop. Same phone rules: the owner's register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths); the DM dialog is opened
  // through the phone flow (round 49): "Room info" → People → the
  // member row's "Message" button, scoped to the drawer so it does
  // not match the header's "Search messages". Same flow: the first
  // DM POST is answered 500, the retry reuses the same
  // client_request_id, the message lands exactly once (count 1,
  // posts == 2).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r628-dmr-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Retry Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Retry Owner 14");
    await owner.getByPlaceholder("Email").fill(`r628-dmr-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Retry 14 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Retry 14 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    let posts = 0;
    await owner.route("**/direct-threads/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await dialog.getByPlaceholder("Write a private message").fill("dm retry me once");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByText("dm retry me once")).toHaveCount(1);
    expect(posts).toBe(2);
    await owner.unroute("**/direct-threads/*/messages");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a transient 500 on a private message is retried once, and it lands exactly once, on Pixel 6 (round 629)", async ({ browser }: { browser: Browser }) => {
  // Round 629: the round-624 DM 500-retry flow (iPhone 15), round
  // 625 (Galaxy S24), round 626 (iPhone SE), round 627 (Pixel 6a)
  // and round 628 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The owner is
  // on the phone profile, the member on desktop. Same phone rules:
  // the owner's register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the DM
  // dialog is opened through the phone flow (round 49): "Room info"
  // → People → the member row's "Message" button, scoped to the
  // drawer so it does not match the header's "Search messages".
  // Same flow: the first DM POST is answered 500, the retry reuses
  // the same client_request_id, the message lands exactly once
  // (count 1, posts == 2). This completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r629-dmr-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Retry Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Retry Owner 6");
    await owner.getByPlaceholder("Email").fill(`r629-dmr-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Retry 6 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Retry 6 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    let posts = 0;
    await owner.route("**/direct-threads/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await dialog.getByPlaceholder("Write a private message").fill("dm retry me once");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByText("dm retry me once")).toHaveCount(1);
    expect(posts).toBe(2);
    await owner.unroute("**/direct-threads/*/messages");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private message sent while offline is queued and flushed on reconnect on iPhone 15 (round 630)", async ({ browser }: { browser: Browser }) => {
  // Round 630: the desktop DM offline-queue flow re-checked on the
  // iPhone 15 device profile (390x844, touch + mobile UA + DSF 3).
  // The owner is on the phone profile, the member on desktop. At
  // phone widths the welcome hero is hidden, so the owner's register
  // landing signal is the sidebar's "New room" button — not "Make
  // plans together", which the file's register helper asserts, so
  // the owner registers inline here; the DM dialog is opened
  // through the phone flow (round 49): "Room info" → People → the
  // member row's "Message" button, scoped to the drawer so it does
  // not match the header's "Search messages". Same flow: go offline,
  // send a DM — the offline notice shows and the item sits in
  // localStorage with a thread_id (flushed by thread, not by room)
  // — go back online, the queue flushes and the dialog shows the
  // message, queue empties.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r630-dmq-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Queue Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Queue Owner 15");
    await owner.getByPlaceholder("Email").fill(`r630-dmq-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Queue 15 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Queue 15 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    await owner.context().setOffline(true);
    await dialog.getByPlaceholder("Write a private message").fill("dm queued while offline");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.getByText("Saved on this device and will send when you are back online.")).toBeVisible();
    const queued = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued).toHaveLength(1);
    expect(queued[0].thread_id).toBeTruthy();
    expect(queued[0].payload.content).toBe("dm queued while offline");
    await owner.context().setOffline(false);
    await expect(dialog.getByText("dm queued while offline")).toBeVisible({ timeout: 30000 });
    const after = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(after).toHaveLength(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private message sent while offline is queued and flushed on reconnect on Galaxy S24 (round 631)", async ({ browser }: { browser: Browser }) => {
  // Round 631: the round-630 DM offline-queue flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). The owner is on
  // the phone profile, the member on desktop. Same phone rules: the
  // owner's register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the DM
  // dialog is opened through the phone flow (round 49): "Room info"
  // → People → the member row's "Message" button, scoped to the
  // drawer so it does not match the header's "Search messages".
  // Same flow: go offline, send a DM — the offline notice shows and
  // the item sits in localStorage with a thread_id (flushed by
  // thread, not by room) — go back online, the queue flushes and
  // the dialog shows the message, queue empties.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r631-dmq-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Queue Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Queue Owner S24");
    await owner.getByPlaceholder("Email").fill(`r631-dmq-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Queue S24 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Queue S24 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    await owner.context().setOffline(true);
    await dialog.getByPlaceholder("Write a private message").fill("dm queued while offline");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.getByText("Saved on this device and will send when you are back online.")).toBeVisible();
    const queued = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued).toHaveLength(1);
    expect(queued[0].thread_id).toBeTruthy();
    expect(queued[0].payload.content).toBe("dm queued while offline");
    await owner.context().setOffline(false);
    await expect(dialog.getByText("dm queued while offline")).toBeVisible({ timeout: 30000 });
    const after = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(after).toHaveLength(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private message sent while offline is queued and flushed on reconnect on iPhone SE (round 632)", async ({ browser }: { browser: Browser }) => {
  // Round 632: the round-630 DM offline-queue flow (iPhone 15)
  // re-checked on the iPhone SE device profile (375x667, touch +
  // mobile UA + DSF 2). The owner is on the phone profile, the
  // member on desktop. Same phone rules: the owner's register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths); the DM dialog is opened
  // through the phone flow (round 49): "Room info" → People → the
  // member row's "Message" button, scoped to the drawer so it does
  // not match the header's "Search messages". Same flow: go offline,
  // send a DM — the offline notice shows and the item sits in
  // localStorage with a thread_id (flushed by thread, not by room)
  // — go back online, the queue flushes and the dialog shows the
  // message, queue empties.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r632-dmq-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Queue Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Queue Owner SE");
    await owner.getByPlaceholder("Email").fill(`r632-dmq-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Queue SE Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Queue SE Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    await owner.context().setOffline(true);
    await dialog.getByPlaceholder("Write a private message").fill("dm queued while offline");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.getByText("Saved on this device and will send when you are back online.")).toBeVisible();
    const queued = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued).toHaveLength(1);
    expect(queued[0].thread_id).toBeTruthy();
    expect(queued[0].payload.content).toBe("dm queued while offline");
    await owner.context().setOffline(false);
    await expect(dialog.getByText("dm queued while offline")).toBeVisible({ timeout: 30000 });
    const after = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(after).toHaveLength(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private message sent while offline is queued and flushed on reconnect on Pixel 6a (round 633)", async ({ browser }: { browser: Browser }) => {
  // Round 633: the round-630 DM offline-queue flow (iPhone 15)
  // re-checked on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.63). The owner is on the phone profile, the
  // member on desktop. Same phone rules: the owner's register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths); the DM dialog is opened
  // through the phone flow (round 49): "Room info" → People → the
  // member row's "Message" button, scoped to the drawer so it does
  // not match the header's "Search messages". Same flow: go offline,
  // send a DM — the offline notice shows and the item sits in
  // localStorage with a thread_id (flushed by thread, not by room)
  // — go back online, the queue flushes and the dialog shows the
  // message, queue empties.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r633-dmq-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Queue Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Queue Owner 6a");
    await owner.getByPlaceholder("Email").fill(`r633-dmq-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Queue 6a Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Queue 6a Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    await owner.context().setOffline(true);
    await dialog.getByPlaceholder("Write a private message").fill("dm queued while offline");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.getByText("Saved on this device and will send when you are back online.")).toBeVisible();
    const queued = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued).toHaveLength(1);
    expect(queued[0].thread_id).toBeTruthy();
    expect(queued[0].payload.content).toBe("dm queued while offline");
    await owner.context().setOffline(false);
    await expect(dialog.getByText("dm queued while offline")).toBeVisible({ timeout: 30000 });
    const after = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(after).toHaveLength(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private message sent while offline is queued and flushed on reconnect on iPhone 14 (round 634)", async ({ browser }: { browser: Browser }) => {
  // Round 634: the round-630 DM offline-queue flow (iPhone 15)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The owner is on the phone profile, the
  // member on desktop. Same phone rules: the owner's register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths); the DM dialog is opened
  // through the phone flow (round 49): "Room info" → People → the
  // member row's "Message" button, scoped to the drawer so it does
  // not match the header's "Search messages". Same flow: go offline,
  // send a DM — the offline notice shows and the item sits in
  // localStorage with a thread_id (flushed by thread, not by room)
  // — go back online, the queue flushes and the dialog shows the
  // message, queue empties.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r634-dmq-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Queue Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Queue Owner 14");
    await owner.getByPlaceholder("Email").fill(`r634-dmq-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Queue 14 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Queue 14 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    await owner.context().setOffline(true);
    await dialog.getByPlaceholder("Write a private message").fill("dm queued while offline");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.getByText("Saved on this device and will send when you are back online.")).toBeVisible();
    const queued = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued).toHaveLength(1);
    expect(queued[0].thread_id).toBeTruthy();
    expect(queued[0].payload.content).toBe("dm queued while offline");
    await owner.context().setOffline(false);
    await expect(dialog.getByText("dm queued while offline")).toBeVisible({ timeout: 30000 });
    const after = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(after).toHaveLength(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private message sent while offline is queued and flushed on reconnect on Pixel 6 (round 635)", async ({ browser }: { browser: Browser }) => {
  // Round 635: the round-630 DM offline-queue flow (iPhone 15)
  // re-checked on the Pixel 6 device profile (412x915, touch +
  // mobile UA + DSF 2.625). The owner is on the phone profile, the
  // member on desktop. Same phone rules: the owner's register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths); the DM dialog is opened
  // through the phone flow (round 49): "Room info" → People → the
  // member row's "Message" button, scoped to the drawer so it does
  // not match the header's "Search messages". Same flow: go offline,
  // send a DM — the offline notice shows and the item sits in
  // localStorage with a thread_id (flushed by thread, not by room)
  // — go back online, the queue flushes and the dialog shows the
  // message, queue empties.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r635-dmq-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Queue Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM Queue Owner 6");
    await owner.getByPlaceholder("Email").fill(`r635-dmq-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Queue 6 Room");
    const inviteUrl = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteUrl);
    await expect(member.locator("header").getByText("DM Queue 6 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    await owner.context().setOffline(true);
    await dialog.getByPlaceholder("Write a private message").fill("dm queued while offline");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owner.getByText("Saved on this device and will send when you are back online.")).toBeVisible();
    const queued = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued).toHaveLength(1);
    expect(queued[0].thread_id).toBeTruthy();
    expect(queued[0].payload.content).toBe("dm queued while offline");
    await owner.context().setOffline(false);
    await expect(dialog.getByText("dm queued while offline")).toBeVisible({ timeout: 30000 });
    const after = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(after).toHaveLength(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a very long single-token memory does not overflow its card on iPhone 15 (round 636)", async ({ browser }: { browser: Browser }) => {
  // Round 636: the desktop long-token memory overflow check
  // re-checked on the iPhone 15 device profile (390x844, touch +
  // mobile UA + DSF 3). "Remember" is a drawer tab (panel.memory),
  // and the drawer starts closed below 1208px, so the phone flow
  // opens it first via "Room info". Same flow: fill the memory form
  // with a 650-char spaceless token, add it, and assert the card's
  // <p> wraps (scrollWidth <= clientWidth) — before the fix it
  // rendered ~4600px wide inside a 281px card. Phone extra: the
  // page itself must not gain horizontal overflow at 390px.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Memory Overflow Owner 15");
    await owner.getByPlaceholder("Email").fill(`r636-mem-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Memory Overflow 15 Room");
    await owner.getByRole("button", { name: "Room info" }).click();
    const drawer = owner.locator(".context");
    await expect(drawer).toBeVisible({ timeout: 15000 });
    await drawer.getByRole("button", { name: "Remember", exact: true }).click();
    const long = "MEMLONG-" + "x".repeat(640);
    await drawer.getByPlaceholder("e.g. Mom does not eat spicy food").fill(long);
    await drawer.getByRole("button", { name: "Add memory" }).click();
    const card = drawer.locator("p", { hasText: "MEMLONG-" });
    await expect(card).toBeVisible();
    const box = await card.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
    const pageOverflow = await owner.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(pageOverflow).toBeLessThanOrEqual(0);
  } finally {
    await ownerContext.close();
  }
});

test("a very long single-token memory does not overflow its card on Galaxy S24 (round 637)", async ({ browser }: { browser: Browser }) => {
  // Round 637: the round-636 long-token memory overflow check
  // (iPhone 15) re-checked on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3 — the narrowest real
  // device). Same phone rules: the drawer starts closed below
  // 1208px, so open it via "Room info", then the "Remember" tab;
  // fill the memory form with a 650-char spaceless token, add it,
  // and assert the card's <p> wraps (scrollWidth <= clientWidth)
  // and the page itself has no horizontal overflow at 360px.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Memory Overflow Owner S24");
    await owner.getByPlaceholder("Email").fill(`r637-mem-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Memory Overflow S24 Room");
    await owner.getByRole("button", { name: "Room info" }).click();
    const drawer = owner.locator(".context");
    await expect(drawer).toBeVisible({ timeout: 15000 });
    await drawer.getByRole("button", { name: "Remember", exact: true }).click();
    const long = "MEMLONG-" + "x".repeat(640);
    await drawer.getByPlaceholder("e.g. Mom does not eat spicy food").fill(long);
    await drawer.getByRole("button", { name: "Add memory" }).click();
    const card = drawer.locator("p", { hasText: "MEMLONG-" });
    await expect(card).toBeVisible();
    const box = await card.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
    const pageOverflow = await owner.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(pageOverflow).toBeLessThanOrEqual(0);
  } finally {
    await ownerContext.close();
  }
});

test("a very long single-token memory does not overflow its card on iPhone SE (round 638)", async ({ browser }: { browser: Browser }) => {
  // Round 638: the round-636 long-token memory overflow check
  // (iPhone 15) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). Same phone rules: the
  // drawer starts closed below 1208px, so open it via "Room info",
  // then the "Remember" tab; fill the memory form with a 650-char
  // spaceless token, add it, and assert the card's <p> wraps
  // (scrollWidth <= clientWidth) and the page itself has no
  // horizontal overflow at 375px.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Memory Overflow Owner SE");
    await owner.getByPlaceholder("Email").fill(`r638-mem-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Memory Overflow SE Room");
    await owner.getByRole("button", { name: "Room info" }).click();
    const drawer = owner.locator(".context");
    await expect(drawer).toBeVisible({ timeout: 15000 });
    await drawer.getByRole("button", { name: "Remember", exact: true }).click();
    const long = "MEMLONG-" + "x".repeat(640);
    await drawer.getByPlaceholder("e.g. Mom does not eat spicy food").fill(long);
    await drawer.getByRole("button", { name: "Add memory" }).click();
    const card = drawer.locator("p", { hasText: "MEMLONG-" });
    await expect(card).toBeVisible();
    const box = await card.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
    const pageOverflow = await owner.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(pageOverflow).toBeLessThanOrEqual(0);
  } finally {
    await ownerContext.close();
  }
});

test("a very long single-token memory does not overflow its card on Pixel 6a (round 639)", async ({ browser }: { browser: Browser }) => {
  // Round 639: the round-636 long-token memory overflow check
  // (iPhone 15) re-checked on the Pixel 6a device profile
  // (412x892, touch + mobile UA + DSF 2.63). Same phone rules: the
  // drawer starts closed below 1208px, so open it via "Room info",
  // then the "Remember" tab; fill the memory form with a 650-char
  // spaceless token, add it, and assert the card's <p> wraps
  // (scrollWidth <= clientWidth) and the page itself has no
  // horizontal overflow at 412px.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Memory Overflow Owner 6a");
    await owner.getByPlaceholder("Email").fill(`r639-mem-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Memory Overflow 6a Room");
    await owner.getByRole("button", { name: "Room info" }).click();
    const drawer = owner.locator(".context");
    await expect(drawer).toBeVisible({ timeout: 15000 });
    await drawer.getByRole("button", { name: "Remember", exact: true }).click();
    const long = "MEMLONG-" + "x".repeat(640);
    await drawer.getByPlaceholder("e.g. Mom does not eat spicy food").fill(long);
    await drawer.getByRole("button", { name: "Add memory" }).click();
    const card = drawer.locator("p", { hasText: "MEMLONG-" });
    await expect(card).toBeVisible();
    const box = await card.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
    const pageOverflow = await owner.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(pageOverflow).toBeLessThanOrEqual(0);
  } finally {
    await ownerContext.close();
  }
});

test("a very long single-token memory does not overflow its card on iPhone 14 (round 640)", async ({ browser }: { browser: Browser }) => {
  // Round 640: the round-636 long-token memory overflow check
  // (iPhone 15) re-checked on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). Same phone rules: the
  // drawer starts closed below 1208px, so open it via "Room info",
  // then the "Remember" tab; fill the memory form with a 650-char
  // spaceless token, add it, and assert the card's <p> wraps
  // (scrollWidth <= clientWidth) and the page itself has no
  // horizontal overflow at 390px.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Memory Overflow Owner 14");
    await owner.getByPlaceholder("Email").fill(`r640-mem-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Memory Overflow 14 Room");
    await owner.getByRole("button", { name: "Room info" }).click();
    const drawer = owner.locator(".context");
    await expect(drawer).toBeVisible({ timeout: 15000 });
    await drawer.getByRole("button", { name: "Remember", exact: true }).click();
    const long = "MEMLONG-" + "x".repeat(640);
    await drawer.getByPlaceholder("e.g. Mom does not eat spicy food").fill(long);
    await drawer.getByRole("button", { name: "Add memory" }).click();
    const card = drawer.locator("p", { hasText: "MEMLONG-" });
    await expect(card).toBeVisible();
    const box = await card.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
    const pageOverflow = await owner.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(pageOverflow).toBeLessThanOrEqual(0);
  } finally {
    await ownerContext.close();
  }
});

test("a very long single-token memory does not overflow its card on Pixel 6 (round 641)", async ({ browser }: { browser: Browser }) => {
  // Round 641: the round-636 long-token memory overflow check
  // (iPhone 15) re-checked on the Pixel 6 device profile
  // (412x915, touch + mobile UA + DSF 2.625). Same phone rules: the
  // drawer starts closed below 1208px, so open it via "Room info",
  // then the "Remember" tab; fill the memory form with a 650-char
  // spaceless token, add it, and assert the card's <p> wraps
  // (scrollWidth <= clientWidth) and the page itself has no
  // horizontal overflow at 412px.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Memory Overflow Owner 6");
    await owner.getByPlaceholder("Email").fill(`r641-mem-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Memory Overflow 6 Room");
    await owner.getByRole("button", { name: "Room info" }).click();
    const drawer = owner.locator(".context");
    await expect(drawer).toBeVisible({ timeout: 15000 });
    await drawer.getByRole("button", { name: "Remember", exact: true }).click();
    const long = "MEMLONG-" + "x".repeat(640);
    await drawer.getByPlaceholder("e.g. Mom does not eat spicy food").fill(long);
    await drawer.getByRole("button", { name: "Add memory" }).click();
    const card = drawer.locator("p", { hasText: "MEMLONG-" });
    await expect(card).toBeVisible();
    const box = await card.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
    const pageOverflow = await owner.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(pageOverflow).toBeLessThanOrEqual(0);
  } finally {
    await ownerContext.close();
  }
});

test("a voice recording can be discarded instead of sent on iPhone 15 (round 642)", async ({ browser }: { browser: Browser }) => {
  // Round 642: the desktop voice-discard check re-checked on the
  // iPhone 15 device profile (390x844, touch + mobile UA + DSF 3).
  // Same flow: register, create a room, count POST /attachments,
  // tap the mic, wait 2.5s, tap "Discard recording" — the take must
  // not be sent (no messages, no uploads, no error banner). The
  // phone composer shows the mic in the shared mic/Send slot while
  // the composer is empty, same as desktop. Phone register uses the
  // sidebar's "New room" button as the landing signal (the welcome
  // hero is hidden at phone widths).
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Voice Discard Owner 15");
    await owner.getByPlaceholder("Email").fill(`r642-voice-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Voice Discard 15 Room");
    let uploads = 0;
    await owner.route("**/attachments", async (route) => {
      if (route.request().method() === "POST") uploads += 1;
      await route.continue();
    });
    await owner.locator('button[title="Record voice"]').click();
    await expect(owner.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await owner.getByRole("button", { name: "Discard recording" }).click();
    await expect(owner.locator(".recording-active")).toHaveCount(0);
    await owner.waitForTimeout(3000);
    await expect(owner.locator("article[data-message-id]")).toHaveCount(0);
    expect(uploads).toBe(0);
    await expect(owner.locator(".app-error")).toHaveCount(0);
    await owner.unroute("**/attachments");
  } finally {
    await ownerContext.close();
  }
});

test("a voice recording can be discarded instead of sent on Galaxy S24 (round 643)", async ({ browser }: { browser: Browser }) => {
  // Round 643: the round-642 voice-discard check (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). Same flow:
  // register, create a room, count POST /attachments, tap the mic,
  // wait 2.5s, tap "Discard recording" — the take must not be sent
  // (no messages, no uploads, no error banner). Phone register uses
  // the sidebar's "New room" button as the landing signal.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Voice Discard Owner S24");
    await owner.getByPlaceholder("Email").fill(`r643-voice-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Voice Discard S24 Room");
    let uploads = 0;
    await owner.route("**/attachments", async (route) => {
      if (route.request().method() === "POST") uploads += 1;
      await route.continue();
    });
    await owner.locator('button[title="Record voice"]').click();
    await expect(owner.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await owner.getByRole("button", { name: "Discard recording" }).click();
    await expect(owner.locator(".recording-active")).toHaveCount(0);
    await owner.waitForTimeout(3000);
    await expect(owner.locator("article[data-message-id]")).toHaveCount(0);
    expect(uploads).toBe(0);
    await expect(owner.locator(".app-error")).toHaveCount(0);
    await owner.unroute("**/attachments");
  } finally {
    await ownerContext.close();
  }
});

test("a voice recording can be discarded instead of sent on iPhone SE (round 644)", async ({ browser }: { browser: Browser }) => {
  // Round 644: the round-642 voice-discard check (iPhone 15)
  // re-checked on the iPhone SE device profile (375x667, touch +
  // mobile UA + DSF 2). Same flow: register, create a room, count
  // POST /attachments, tap the mic, wait 2.5s, tap "Discard
  // recording" — the take must not be sent (no messages, no
  // uploads, no error banner). Phone register uses the sidebar's
  // "New room" button as the landing signal.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Voice Discard Owner SE");
    await owner.getByPlaceholder("Email").fill(`r644-voice-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Voice Discard SE Room");
    let uploads = 0;
    await owner.route("**/attachments", async (route) => {
      if (route.request().method() === "POST") uploads += 1;
      await route.continue();
    });
    await owner.locator('button[title="Record voice"]').click();
    await expect(owner.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await owner.getByRole("button", { name: "Discard recording" }).click();
    await expect(owner.locator(".recording-active")).toHaveCount(0);
    await owner.waitForTimeout(3000);
    await expect(owner.locator("article[data-message-id]")).toHaveCount(0);
    expect(uploads).toBe(0);
    await expect(owner.locator(".app-error")).toHaveCount(0);
    await owner.unroute("**/attachments");
  } finally {
    await ownerContext.close();
  }
});

test("a voice recording can be discarded instead of sent on Pixel 6a (round 645)", async ({ browser }: { browser: Browser }) => {
  // Round 645: the round-642 voice-discard check (iPhone 15)
  // re-checked on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.63). Same flow: register, create a room,
  // count POST /attachments, tap the mic, wait 2.5s, tap "Discard
  // recording" — the take must not be sent (no messages, no
  // uploads, no error banner). Phone register uses the sidebar's
  // "New room" button as the landing signal.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Voice Discard Owner 6a");
    await owner.getByPlaceholder("Email").fill(`r645-voice-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Voice Discard 6a Room");
    let uploads = 0;
    await owner.route("**/attachments", async (route) => {
      if (route.request().method() === "POST") uploads += 1;
      await route.continue();
    });
    await owner.locator('button[title="Record voice"]').click();
    await expect(owner.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await owner.getByRole("button", { name: "Discard recording" }).click();
    await expect(owner.locator(".recording-active")).toHaveCount(0);
    await owner.waitForTimeout(3000);
    await expect(owner.locator("article[data-message-id]")).toHaveCount(0);
    expect(uploads).toBe(0);
    await expect(owner.locator(".app-error")).toHaveCount(0);
    await owner.unroute("**/attachments");
  } finally {
    await ownerContext.close();
  }
});

test("a voice recording can be discarded instead of sent on iPhone 14 (round 646)", async ({ browser }: { browser: Browser }) => {
  // Round 646: the round-642 voice-discard check (iPhone 15)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). Same flow: register, create a room, count
  // POST /attachments, tap the mic, wait 2.5s, tap "Discard
  // recording" — the take must not be sent (no messages, no
  // uploads, no error banner). Phone register uses the sidebar's
  // "New room" button as the landing signal.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Voice Discard Owner 14");
    await owner.getByPlaceholder("Email").fill(`r646-voice-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Voice Discard 14 Room");
    let uploads = 0;
    await owner.route("**/attachments", async (route) => {
      if (route.request().method() === "POST") uploads += 1;
      await route.continue();
    });
    await owner.locator('button[title="Record voice"]').click();
    await expect(owner.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await owner.getByRole("button", { name: "Discard recording" }).click();
    await expect(owner.locator(".recording-active")).toHaveCount(0);
    await owner.waitForTimeout(3000);
    await expect(owner.locator("article[data-message-id]")).toHaveCount(0);
    expect(uploads).toBe(0);
    await expect(owner.locator(".app-error")).toHaveCount(0);
    await owner.unroute("**/attachments");
  } finally {
    await ownerContext.close();
  }
});

test("a voice recording can be discarded instead of sent on Pixel 6 (round 647)", async ({ browser }: { browser: Browser }) => {
  // Round 647: the round-642 voice-discard check (iPhone 15)
  // re-checked on the Pixel 6 device profile (412x915, touch +
  // mobile UA + DSF 2.625). Same flow: register, create a room,
  // count POST /attachments, tap the mic, wait 2.5s, tap "Discard
  // recording" — the take must not be sent (no messages, no
  // uploads, no error banner). Phone register uses the sidebar's
  // "New room" button as the landing signal.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Voice Discard Owner 6");
    await owner.getByPlaceholder("Email").fill(`r647-voice-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Voice Discard 6 Room");
    let uploads = 0;
    await owner.route("**/attachments", async (route) => {
      if (route.request().method() === "POST") uploads += 1;
      await route.continue();
    });
    await owner.locator('button[title="Record voice"]').click();
    await expect(owner.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await owner.getByRole("button", { name: "Discard recording" }).click();
    await expect(owner.locator(".recording-active")).toHaveCount(0);
    await owner.waitForTimeout(3000);
    await expect(owner.locator("article[data-message-id]")).toHaveCount(0);
    expect(uploads).toBe(0);
    await expect(owner.locator(".app-error")).toHaveCount(0);
    await owner.unroute("**/attachments");
  } finally {
    await ownerContext.close();
  }
});

test("accepting a second invite while already in a room switches to the new room on iPhone 15 (round 648)", async ({ browser }: { browser: Browser }) => {
  // Round 648: the desktop second-invite switch check re-checked
  // with the member on the iPhone 15 device profile (390x844,
  // touch + mobile UA + DSF 3) and the owner on desktop. The member
  // is the one accepting the invite, so the phone flow is on the
  // member side: inline register (landing signal is the sidebar's
  // "New room" button — the welcome hero is hidden at phone
  // widths). Same flow: owner creates Room A, invites the member,
  // member joins A; owner creates Room B, invites again; the
  // member's GET /groups responses are delayed 2s to force the
  // losing race order (without the fix, loadGroups' stale closure
  // overrides the new room back to the first room); member opens
  // invite B and the header must show Room B.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r648-inv2-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(owner, "Second Invite Owner", `r648-inv2-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Second Invite Member 15");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Second Invite Room A");
    const inviteA = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteA);
    await expect(member.locator("header").getByText("Second Invite Room A")).toBeVisible();
    await createRoom(owner, "Second Invite Room B");
    const inviteB = await inviteByEmail(owner, memberEmail);
    await member.route("**/groups", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    await member.goto(inviteB);
    await expect(member.locator("header").getByText("Second Invite Room B")).toBeVisible({ timeout: 30000 });
    await member.unroute("**/groups");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("accepting a second invite while already in a room switches to the new room on Galaxy S24 (round 649)", async ({ browser }: { browser: Browser }) => {
  // Round 649: the round-648 second-invite switch check (iPhone 15
  // member) re-checked with the member on the Galaxy S24 device
  // profile (360x780, touch + mobile UA + DSF 3 — the narrowest
  // real device) and the owner on desktop. Same flow: owner creates
  // Room A, invites the member, member joins A; owner creates Room
  // B, invites again; the member's GET /groups responses are
  // delayed 2s to force the losing race order; member opens invite
  // B and the header must show Room B.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r649-inv2-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(owner, "Second Invite Owner", `r649-inv2-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Second Invite Member S24");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Second Invite Room A");
    const inviteA = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteA);
    await expect(member.locator("header").getByText("Second Invite Room A")).toBeVisible();
    await createRoom(owner, "Second Invite Room B");
    const inviteB = await inviteByEmail(owner, memberEmail);
    await member.route("**/groups", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    await member.goto(inviteB);
    await expect(member.locator("header").getByText("Second Invite Room B")).toBeVisible({ timeout: 30000 });
    await member.unroute("**/groups");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("accepting a second invite while already in a room switches to the new room on iPhone SE (round 650)", async ({ browser }: { browser: Browser }) => {
  // Round 650: the round-648 second-invite switch check (iPhone 15
  // member) re-checked with the member on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2) and the owner on
  // desktop. Same flow: owner creates Room A, invites the member,
  // member joins A; owner creates Room B, invites again; the
  // member's GET /groups responses are delayed 2s to force the
  // losing race order; member opens invite B and the header must
  // show Room B.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r650-inv2-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(owner, "Second Invite Owner", `r650-inv2-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Second Invite Member SE");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Second Invite Room A");
    const inviteA = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteA);
    await expect(member.locator("header").getByText("Second Invite Room A")).toBeVisible();
    await createRoom(owner, "Second Invite Room B");
    const inviteB = await inviteByEmail(owner, memberEmail);
    await member.route("**/groups", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    await member.goto(inviteB);
    await expect(member.locator("header").getByText("Second Invite Room B")).toBeVisible({ timeout: 30000 });
    await member.unroute("**/groups");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("accepting a second invite while already in a room switches to the new room on Pixel 6a (round 651)", async ({ browser }: { browser: Browser }) => {
  // Round 651: the round-648 second-invite switch check (iPhone 15
  // member) re-checked with the member on the Pixel 6a device
  // profile (412x892, touch + mobile UA + DSF 2.63) and the owner
  // on desktop. Same flow: owner creates Room A, invites the
  // member, member joins A; owner creates Room B, invites again;
  // the member's GET /groups responses are delayed 2s to force the
  // losing race order; member opens invite B and the header must
  // show Room B.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r651-inv2-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(owner, "Second Invite Owner", `r651-inv2-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Second Invite Member 6a");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Second Invite Room A");
    const inviteA = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteA);
    await expect(member.locator("header").getByText("Second Invite Room A")).toBeVisible();
    await createRoom(owner, "Second Invite Room B");
    const inviteB = await inviteByEmail(owner, memberEmail);
    await member.route("**/groups", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    await member.goto(inviteB);
    await expect(member.locator("header").getByText("Second Invite Room B")).toBeVisible({ timeout: 30000 });
    await member.unroute("**/groups");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("accepting a second invite while already in a room switches to the new room on iPhone 14 (round 652)", async ({ browser }: { browser: Browser }) => {
  // Round 652: the round-648 second-invite switch check (iPhone 15
  // member) re-checked with the member on the iPhone 14 device
  // profile (390x844, touch + mobile UA + DSF 3) and the owner on
  // desktop. Same flow: owner creates Room A, invites the member,
  // member joins A; owner creates Room B, invites again; the
  // member's GET /groups responses are delayed 2s to force the
  // losing race order; member opens invite B and the header must
  // show Room B.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r652-inv2-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(owner, "Second Invite Owner", `r652-inv2-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Second Invite Member 14");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Second Invite Room A");
    const inviteA = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteA);
    await expect(member.locator("header").getByText("Second Invite Room A")).toBeVisible();
    await createRoom(owner, "Second Invite Room B");
    const inviteB = await inviteByEmail(owner, memberEmail);
    await member.route("**/groups", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    await member.goto(inviteB);
    await expect(member.locator("header").getByText("Second Invite Room B")).toBeVisible({ timeout: 30000 });
    await member.unroute("**/groups");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("accepting a second invite while already in a room switches to the new room on Pixel 6 (round 653)", async ({ browser }: { browser: Browser }) => {
  // Round 653: the round-648 second-invite switch check (iPhone 15
  // member) re-checked with the member on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625) and the owner
  // on desktop. Same flow: owner creates Room A, invites the
  // member, member joins A; owner creates Room B, invites again;
  // the member's GET /groups responses are delayed 2s to force the
  // losing race order; member opens invite B and the header must
  // show Room B.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r653-inv2-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(owner, "Second Invite Owner", `r653-inv2-owner-${unique}@example.com`);
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Second Invite Member 6");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Second Invite Room A");
    const inviteA = await inviteByEmail(owner, memberEmail);
    await member.goto(inviteA);
    await expect(member.locator("header").getByText("Second Invite Room A")).toBeVisible();
    await createRoom(owner, "Second Invite Room B");
    const inviteB = await inviteByEmail(owner, memberEmail);
    await member.route("**/groups", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    await member.goto(inviteB);
    await expect(member.locator("header").getByText("Second Invite Room B")).toBeVisible({ timeout: 30000 });
    await member.unroute("**/groups");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});
