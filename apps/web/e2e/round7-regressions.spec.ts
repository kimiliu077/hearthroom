import { expect, test, type Browser, type Page } from "@playwright/test";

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
