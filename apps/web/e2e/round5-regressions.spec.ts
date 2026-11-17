import { devices, expect, test, type Browser, type Page } from "@playwright/test";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function register(page: Page, name: string, email?: string, gotoUrl?: string) {
  await page.goto(gotoUrl || "/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `r5-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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
  await page.getByPlaceholder(/Share a thought/).fill(text);
  await page.keyboard.press("Enter");
  await expect(page.locator("article[data-message-id]").filter({ hasText: text }).first()).toBeVisible();
}

test("a message sent while the server is down is queued and sent on recovery", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Offline Tester");
  await createRoom(page, "Offline Room");
  // Abort every request to the messages endpoint, GETs included: the
  // 2s poll refresh() does Promise.all over the messages GET, and a
  // successful refresh clears the offline banner (page.tsx:654) —
  // aborting only the POST let a poll land within milliseconds of the
  // failed send and clear the banner before the assertion ever saw it
  // (flaked in the round-546 gate and the round-576 probe). Aborting
  // the GET too models a real outage, where all requests fail and the
  // banner stays up until recovery.
  await page.route("**/groups/*/messages", async (route) => {
    await route.abort();
  });
  await page.getByPlaceholder(/Share a thought/).fill("queued while the server is down");
  await page.keyboard.press("Enter");
  // Before the fix this showed only a "Failed to fetch" banner and the
  // message was lost: the queue only took over when navigator.onLine was
  // false, and a dead server leaves it true.
  // The queue write lands asynchronously (the POST must reject first),
  // so poll for it instead of reading once right after Enter — a plain
  // read can win the race and see 0 (CI #286, round5:1349).
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length), { timeout: 10000 }).toBe(1);
  await expect(page.getByText("Saved on this device")).toBeVisible({ timeout: 60000 });
  await page.unroute("**/groups/*/messages");
  // The next successful refresh flushes the queue and clears the banner.
  await expect(page.locator("article[data-message-id]").filter({ hasText: "queued while the server is down" }).first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("Saved on this device")).toHaveCount(0);
  const remaining = await page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length);
  expect(remaining).toBe(0);
});

test("dropping the realtime socket shows a banner and reconnects", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Socket Tester");
  // Close only the first socket, after it opens: the client must notice
  // (onclose, not onerror — a mid-session drop fires close), show the
  // banner, and reconnect on its own. Later sockets pass through.
  let closedOnce = false;
  await page.routeWebSocket("**/ws/groups/*", (ws) => {
    if (closedOnce) return;
    closedOnce = true;
    setTimeout(() => ws.close(), 500);
  });
  await createRoom(page, "Socket Room");
  await expect(page.getByText("Realtime connection interrupted")).toBeVisible({ timeout: 15000 });
  // First retry is after 3s; the banner clears when the new socket opens.
  await expect(page.getByText("Realtime connection interrupted")).toHaveCount(0, { timeout: 20000 });
  await sendMessage(page, "still here after reconnect");
});

test("forwarding a message keeps its image attachment", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Forward Tester");
  await createRoom(page, "Forward Room");
  await page.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
  await expect(page.getByText("photo.png")).toBeVisible();
  await sendMessage(page, "our new place photo");
  const original = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).first();
  await expect(original.getByRole("button", { name: "Preview image" })).toBeVisible();
  await original.hover();
  await original.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Forward message" }).click();
  // The forward copy carries the same caption; it must also carry the
  // image — before the fix the copy had no Preview button at all.
  const forwarded = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).nth(1);
  await expect(forwarded).toBeVisible();
  await expect(forwarded.getByRole("button", { name: "Preview image" })).toBeVisible();
});

test("the room owner can delete a room from its menu", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Delete Tester");
  await createRoom(page, "Delete Me Room");
  await sendMessage(page, "something to delete with the room");
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "Delete room" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible();
  await expect(page.locator("aside").getByText("Delete Me Room")).toHaveCount(0);
});

test("a member can leave a room from its menu", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r5-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Leave Member", memberEmail);
    await register(owner, "Leave Owner", `r5-owner-${unique}@example.com`);
    await createRoom(owner, "Leave Me Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave Me Room")).toBeVisible();
    member.on("dialog", (dialog) => dialog.accept());
    await member.getByRole("button", { name: "More room actions" }).click();
    await member.getByRole("button", { name: "Leave room" }).click();
    await expect(member.getByText("Make plans together")).toBeVisible();
    await expect(member.locator("aside").getByText("Leave Me Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("Escape closes the create-room dialog and a blank name shows an error", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Modal Tester");
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await expect(page.getByPlaceholder("Room name")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByPlaceholder("Room name")).toHaveCount(0);
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill("   ");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText("Room name is required.")).toBeVisible();
  await expect(page.getByPlaceholder("Room name")).toBeVisible();
  await page.getByPlaceholder("Room name").fill("Modal Room");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText("Modal Room")).toBeVisible();
});

test("a member can leave a room from its menu on iPhone 15 (round 546)", async ({ browser }: { browser: Browser }) => {
  // Round 546: the desktop leave-room flow re-checked on the iPhone
  // 15 device profile (390x844, touch + mobile UA + DSF 3). The
  // member is on the phone profile, the owner on desktop. At phone
  // widths the welcome hero is hidden, so the member's register
  // landing signal is the sidebar's "New room" button — not "Make
  // plans together", which the file's register helper asserts, so
  // the member registers inline here. The ⋯ toggle may sit just off
  // the scrollable header row's right edge, so it is scrolled into
  // view before clicking (round 287). Leave uses a native confirm(),
  // accepted via the dialog handler.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r546-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave Member 15");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Leave Owner", `r546-owner-${unique}@example.com`);
    await createRoom(owner, "Leave Me 15 Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave Me 15 Room")).toBeVisible();
    member.on("dialog", (dialog) => dialog.accept());
    const toggle = member.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await member.getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(member.locator("aside").getByText("Leave Me 15 Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a member can leave a room from its menu on Galaxy S24 (round 547)", async ({ browser }: { browser: Browser }) => {
  // Round 547: the round-546 leave-room flow (iPhone 15) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). The member is on the phone
  // profile, the owner on desktop. Same phone rules: the member's
  // register landing signal is the sidebar's "New room" button (the
  // welcome hero is hidden at phone widths); the ⋯ toggle is
  // scrolled into view before clicking (round 287); Leave uses a
  // native confirm(), accepted via the dialog handler.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r547-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave Member S24");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Leave Owner", `r547-owner-${unique}@example.com`);
    await createRoom(owner, "Leave Me S24 Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave Me S24 Room")).toBeVisible();
    member.on("dialog", (dialog) => dialog.accept());
    const toggle = member.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await member.getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(member.locator("aside").getByText("Leave Me S24 Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a member can leave a room from its menu on iPhone SE (round 548)", async ({ browser }: { browser: Browser }) => {
  // Round 548: the round-546 leave-room flow (iPhone 15) and round
  // 547 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The member is on the
  // phone profile, the owner on desktop. Same phone rules: the
  // member's register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the ⋯
  // toggle is scrolled into view before clicking (round 287);
  // Leave uses a native confirm(), accepted via the dialog handler.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r548-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave Member SE");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Leave Owner", `r548-owner-${unique}@example.com`);
    await createRoom(owner, "Leave Me SE Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave Me SE Room")).toBeVisible();
    member.on("dialog", (dialog) => dialog.accept());
    const toggle = member.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await member.getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(member.locator("aside").getByText("Leave Me SE Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a member can leave a room from its menu on Pixel 6a (round 549)", async ({ browser }: { browser: Browser }) => {
  // Round 549: the round-546 leave-room flow (iPhone 15), round 547
  // (Galaxy S24) and round 548 (iPhone SE) re-checked on the Pixel
  // 6a device profile (412x892, touch + mobile UA + DSF 2.63). The
  // member is on the phone profile, the owner on desktop. Same phone
  // rules: the member's register landing signal is the sidebar's
  // "New room" button (the welcome hero is hidden at phone widths);
  // the ⋯ toggle is scrolled into view before clicking (round 287);
  // Leave uses a native confirm(), accepted via the dialog handler.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r549-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave Member 6a");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Leave Owner", `r549-owner-${unique}@example.com`);
    await createRoom(owner, "Leave Me 6a Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave Me 6a Room")).toBeVisible();
    member.on("dialog", (dialog) => dialog.accept());
    const toggle = member.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await member.getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(member.locator("aside").getByText("Leave Me 6a Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a member can leave a room from its menu on iPhone 14 (round 550)", async ({ browser }: { browser: Browser }) => {
  // Round 550: the round-546 leave-room flow (iPhone 15), round 547
  // (Galaxy S24), round 548 (iPhone SE) and round 549 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The member is on the phone profile, the
  // owner on desktop. Same phone rules: the member's register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths); the ⋯ toggle is scrolled into
  // view before clicking (round 287); Leave uses a native confirm(),
  // accepted via the dialog handler.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r550-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave Member 14");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Leave Owner", `r550-owner-${unique}@example.com`);
    await createRoom(owner, "Leave Me 14 Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave Me 14 Room")).toBeVisible();
    member.on("dialog", (dialog) => dialog.accept());
    const toggle = member.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await member.getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(member.locator("aside").getByText("Leave Me 14 Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a member can leave a room from its menu on Pixel 6 (round 551)", async ({ browser }: { browser: Browser }) => {
  // Round 551: the round-546 leave-room flow (iPhone 15), round 547
  // (Galaxy S24), round 548 (iPhone SE), round 549 (Pixel 6a) and
  // round 550 (iPhone 14) re-checked on the Pixel 6 device profile
  // (412x915, touch + mobile UA + DSF 2.625). The member is on the
  // phone profile, the owner on desktop. Same phone rules: the
  // member's register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the ⋯
  // toggle is scrolled into view before clicking (round 287); Leave
  // uses a native confirm(), accepted via the dialog handler. This
  // completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r551-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Leave Member 6");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Leave Owner", `r551-owner-${unique}@example.com`);
    await createRoom(owner, "Leave Me 6 Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Leave Me 6 Room")).toBeVisible();
    member.on("dialog", (dialog) => dialog.accept());
    const toggle = member.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await member.getByRole("button", { name: "Leave room" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(member.locator("aside").getByText("Leave Me 6 Room")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the room owner can delete a room from its menu on iPhone 15 (round 552)", async ({ browser }: { browser: Browser }) => {
  // Round 552: the desktop delete-room flow re-checked on the iPhone
  // 15 device profile (390x844, touch + mobile UA + DSF 3). At phone
  // widths the welcome hero is hidden, so the register landing
  // signal is the sidebar's "New room" button — not "Make plans
  // together", which the file's register helper asserts, so the
  // owner registers inline here. The ⋯ toggle may sit just off the
  // scrollable header row's right edge, so it is scrolled into view
  // before clicking (round 287). Delete uses a native confirm(),
  // accepted via the dialog handler.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Tester 15");
    await page.getByPlaceholder("Email").fill(`r552-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Delete Me 15 Room");
    await sendMessage(page, "something to delete with the room");
    page.on("dialog", (dialog) => dialog.accept());
    const toggle = page.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await page.getByRole("button", { name: "Delete room" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(page.locator("aside").getByText("Delete Me 15 Room")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can delete a room from its menu on Galaxy S24 (round 553)", async ({ browser }: { browser: Browser }) => {
  // Round 553: the round-552 delete-room flow (iPhone 15) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). Same phone rules: the
  // register landing signal is the sidebar's "New room" button (the
  // welcome hero is hidden at phone widths); the ⋯ toggle is
  // scrolled into view before clicking (round 287); Delete uses a
  // native confirm(), accepted via the dialog handler.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Tester S24");
    await page.getByPlaceholder("Email").fill(`r553-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Delete Me S24 Room");
    await sendMessage(page, "something to delete with the room");
    page.on("dialog", (dialog) => dialog.accept());
    const toggle = page.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await page.getByRole("button", { name: "Delete room" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(page.locator("aside").getByText("Delete Me S24 Room")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can delete a room from its menu on iPhone SE (round 554)", async ({ browser }: { browser: Browser }) => {
  // Round 554: the round-552 delete-room flow (iPhone 15) and round
  // 553 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). Same phone rules: the
  // register landing signal is the sidebar's "New room" button (the
  // welcome hero is hidden at phone widths); the ⋯ toggle is
  // scrolled into view before clicking (round 287); Delete uses a
  // native confirm(), accepted via the dialog handler.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Tester SE");
    await page.getByPlaceholder("Email").fill(`r554-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Delete Me SE Room");
    await sendMessage(page, "something to delete with the room");
    page.on("dialog", (dialog) => dialog.accept());
    const toggle = page.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await page.getByRole("button", { name: "Delete room" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(page.locator("aside").getByText("Delete Me SE Room")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can delete a room from its menu on Pixel 6a (round 555)", async ({ browser }: { browser: Browser }) => {
  // Round 555: the round-552 delete-room flow (iPhone 15), round 553
  // (Galaxy S24) and round 554 (iPhone SE) re-checked on the Pixel
  // 6a device profile (412x892, touch + mobile UA + DSF 2.63). Same
  // phone rules: the register landing signal is the sidebar's "New
  // room" button (the welcome hero is hidden at phone widths); the
  // ⋯ toggle is scrolled into view before clicking (round 287);
  // Delete uses a native confirm(), accepted via the dialog handler.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Tester 6a");
    await page.getByPlaceholder("Email").fill(`r555-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Delete Me 6a Room");
    await sendMessage(page, "something to delete with the room");
    page.on("dialog", (dialog) => dialog.accept());
    const toggle = page.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await page.getByRole("button", { name: "Delete room" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(page.locator("aside").getByText("Delete Me 6a Room")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can delete a room from its menu on iPhone 14 (round 556)", async ({ browser }: { browser: Browser }) => {
  // Round 556: the round-552 delete-room flow (iPhone 15), round 553
  // (Galaxy S24), round 554 (iPhone SE) and round 555 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). Same phone rules: the register landing
  // signal is the sidebar's "New room" button (the welcome hero is
  // hidden at phone widths); the ⋯ toggle is scrolled into view
  // before clicking (round 287); Delete uses a native confirm(),
  // accepted via the dialog handler.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Tester 14");
    await page.getByPlaceholder("Email").fill(`r556-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Delete Me 14 Room");
    await sendMessage(page, "something to delete with the room");
    page.on("dialog", (dialog) => dialog.accept());
    const toggle = page.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await page.getByRole("button", { name: "Delete room" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(page.locator("aside").getByText("Delete Me 14 Room")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room owner can delete a room from its menu on Pixel 6 (round 557)", async ({ browser }: { browser: Browser }) => {
  // Round 557: the round-552 delete-room flow (iPhone 15), round 553
  // (Galaxy S24), round 554 (iPhone SE), round 555 (Pixel 6a) and
  // round 556 (iPhone 14) re-checked on the Pixel 6 device profile
  // (412x915, touch + mobile UA + DSF 2.625). Same phone rules: the
  // register landing signal is the sidebar's "New room" button (the
  // welcome hero is hidden at phone widths); the ⋯ toggle is
  // scrolled into view before clicking (round 287); Delete uses a
  // native confirm(), accepted via the dialog handler. This
  // completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Tester 6");
    await page.getByPlaceholder("Email").fill(`r557-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Delete Me 6 Room");
    await sendMessage(page, "something to delete with the room");
    page.on("dialog", (dialog) => dialog.accept());
    const toggle = page.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await page.getByRole("button", { name: "Delete room" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
    await expect(page.locator("aside").getByText("Delete Me 6 Room")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the create-room dialog and a blank name shows an error on iPhone 15 (round 558)", async ({ browser }: { browser: Browser }) => {
  // Round 558: the desktop create-room dialog flow re-checked on
  // the iPhone 15 device profile (390x844, touch + mobile UA +
  // DSF 3). At phone widths the welcome hero is hidden, so the
  // register landing signal is the sidebar's "New room" button —
  // not "Make plans together", which the file's register helper
  // asserts, so the owner registers inline here. Same flow: Escape
  // closes the dialog, a whitespace-only name shows an inline
  // error and keeps the dialog open, a valid name creates the room.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Modal Tester 15");
    await page.getByPlaceholder("Email").fill(`r558-modal-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByPlaceholder("Room name")).toHaveCount(0);
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("   ");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByText("Room name is required.")).toBeVisible();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.getByPlaceholder("Room name").fill("Modal 15 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Modal 15 Room")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Escape closes the create-room dialog and a blank name shows an error on Galaxy S24 (round 559)", async ({ browser }: { browser: Browser }) => {
  // Round 559: the round-558 create-room dialog flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). Same phone
  // rules: the register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths). Same flow:
  // Escape closes the dialog, a whitespace-only name shows an
  // inline error and keeps the dialog open, a valid name creates
  // the room.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Modal Tester S24");
    await page.getByPlaceholder("Email").fill(`r559-modal-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByPlaceholder("Room name")).toHaveCount(0);
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("   ");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByText("Room name is required.")).toBeVisible();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.getByPlaceholder("Room name").fill("Modal S24 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Modal S24 Room")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Escape closes the create-room dialog and a blank name shows an error on iPhone SE (round 560)", async ({ browser }: { browser: Browser }) => {
  // Round 560: the round-558 create-room dialog flow (iPhone 15)
  // and round 559 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). Same phone rules:
  // the register landing signal is the sidebar's "New room" button
  // (the welcome hero is hidden at phone widths). Same flow: Escape
  // closes the dialog, a whitespace-only name shows an inline error
  // and keeps the dialog open, a valid name creates the room.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Modal Tester SE");
    await page.getByPlaceholder("Email").fill(`r560-modal-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByPlaceholder("Room name")).toHaveCount(0);
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("   ");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByText("Room name is required.")).toBeVisible();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.getByPlaceholder("Room name").fill("Modal SE Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Modal SE Room")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Escape closes the create-room dialog and a blank name shows an error on Pixel 6a (round 561)", async ({ browser }: { browser: Browser }) => {
  // Round 561: the round-558 create-room dialog flow (iPhone 15),
  // round 559 (Galaxy S24) and round 560 (iPhone SE) re-checked on
  // the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). Same phone rules: the register landing signal is the
  // sidebar's "New room" button (the welcome hero is hidden at
  // phone widths). Same flow: Escape closes the dialog, a
  // whitespace-only name shows an inline error and keeps the dialog
  // open, a valid name creates the room.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Modal Tester 6a");
    await page.getByPlaceholder("Email").fill(`r561-modal-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByPlaceholder("Room name")).toHaveCount(0);
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("   ");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByText("Room name is required.")).toBeVisible();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.getByPlaceholder("Room name").fill("Modal 6a Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Modal 6a Room")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Escape closes the create-room dialog and a blank name shows an error on iPhone 14 (round 562)", async ({ browser }: { browser: Browser }) => {
  // Round 562: the round-558 create-room dialog flow (iPhone 15),
  // round 559 (Galaxy S24), round 560 (iPhone SE) and round 561
  // (Pixel 6a) re-checked on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3). Same phone rules: the register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths). Same flow: Escape closes the
  // dialog, a whitespace-only name shows an inline error and keeps
  // the dialog open, a valid name creates the room.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Modal Tester 14");
    await page.getByPlaceholder("Email").fill(`r562-modal-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByPlaceholder("Room name")).toHaveCount(0);
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("   ");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByText("Room name is required.")).toBeVisible();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.getByPlaceholder("Room name").fill("Modal 14 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Modal 14 Room")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Escape closes the create-room dialog and a blank name shows an error on Pixel 6 (round 563)", async ({ browser }: { browser: Browser }) => {
  // Round 563: the round-558 create-room dialog flow (iPhone 15),
  // round 559 (Galaxy S24), round 560 (iPhone SE), round 561
  // (Pixel 6a) and round 562 (iPhone 14) re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). Same
  // phone rules: the register landing signal is the sidebar's "New
  // room" button (the welcome hero is hidden at phone widths). Same
  // flow: Escape closes the dialog, a whitespace-only name shows an
  // inline error and keeps the dialog open, a valid name creates the
  // room. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Modal Tester 6");
    await page.getByPlaceholder("Email").fill(`r563-modal-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByPlaceholder("Room name")).toHaveCount(0);
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("   ");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByText("Room name is required.")).toBeVisible();
    await expect(page.getByPlaceholder("Room name")).toBeVisible();
    await page.getByPlaceholder("Room name").fill("Modal 6 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Modal 6 Room")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("forwarding a message keeps its image attachment on iPhone 15 (round 564)", async ({ browser }: { browser: Browser }) => {
  // Round 564: the desktop forward-with-image flow re-checked on
  // the iPhone 15 device profile (390x844, touch + mobile UA +
  // DSF 3). At phone widths the welcome hero is hidden, so the
  // register landing signal is the sidebar's "New room" button —
  // not "Make plans together", which the file's register helper
  // asserts, so the owner registers inline here. Same flow: upload
  // a 1x1 PNG, send it with a caption, hover the message to reveal
  // its action row, forward it — the copy must carry both the
  // caption and the image (a "Preview image" button).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Forward Tester 15");
    await page.getByPlaceholder("Email").fill(`r564-fwd-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Forward 15 Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(page.getByText("photo.png")).toBeVisible();
    await sendMessage(page, "our new place photo");
    const original = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).first();
    await expect(original.getByRole("button", { name: "Preview image" })).toBeVisible();
    await original.hover();
    await original.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Forward message" }).click();
    const forwarded = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).nth(1);
    await expect(forwarded).toBeVisible();
    await expect(forwarded.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("forwarding a message keeps its image attachment on Galaxy S24 (round 565)", async ({ browser }: { browser: Browser }) => {
  // Round 565: the round-564 forward-with-image flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). Same phone
  // rules: the register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths). Same flow:
  // upload a 1x1 PNG, send it with a caption, hover the message to
  // reveal its action row, forward it — the copy must carry both
  // the caption and the image (a "Preview image" button).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Forward Tester S24");
    await page.getByPlaceholder("Email").fill(`r565-fwd-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Forward S24 Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(page.getByText("photo.png")).toBeVisible();
    await sendMessage(page, "our new place photo");
    const original = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).first();
    await expect(original.getByRole("button", { name: "Preview image" })).toBeVisible();
    await original.hover();
    await original.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Forward message" }).click();
    const forwarded = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).nth(1);
    await expect(forwarded).toBeVisible();
    await expect(forwarded.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("forwarding a message keeps its image attachment on iPhone SE (round 566)", async ({ browser }: { browser: Browser }) => {
  // Round 566: the round-564 forward-with-image flow (iPhone 15)
  // and round 565 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). Same phone rules:
  // the register landing signal is the sidebar's "New room" button
  // (the welcome hero is hidden at phone widths). Same flow: upload
  // a 1x1 PNG, send it with a caption, hover the message to reveal
  // its action row, forward it — the copy must carry both the
  // caption and the image (a "Preview image" button).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Forward Tester SE");
    await page.getByPlaceholder("Email").fill(`r566-fwd-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Forward SE Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(page.getByText("photo.png")).toBeVisible();
    await sendMessage(page, "our new place photo");
    const original = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).first();
    await expect(original.getByRole("button", { name: "Preview image" })).toBeVisible();
    await original.hover();
    await original.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Forward message" }).click();
    const forwarded = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).nth(1);
    await expect(forwarded).toBeVisible();
    await expect(forwarded.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("forwarding a message keeps its image attachment on Pixel 6a (round 567)", async ({ browser }: { browser: Browser }) => {
  // Round 567: the round-564 forward-with-image flow (iPhone 15),
  // round 565 (Galaxy S24) and round 566 (iPhone SE) re-checked on
  // the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). Same phone rules: the register landing signal is the
  // sidebar's "New room" button (the welcome hero is hidden at
  // phone widths). Same flow: upload a 1x1 PNG, send it with a
  // caption, hover the message to reveal its action row, forward
  // it — the copy must carry both the caption and the image (a
  // "Preview image" button).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Forward Tester 6a");
    await page.getByPlaceholder("Email").fill(`r567-fwd-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Forward 6a Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(page.getByText("photo.png")).toBeVisible();
    await sendMessage(page, "our new place photo");
    const original = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).first();
    await expect(original.getByRole("button", { name: "Preview image" })).toBeVisible();
    await original.hover();
    await original.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Forward message" }).click();
    const forwarded = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).nth(1);
    await expect(forwarded).toBeVisible();
    await expect(forwarded.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("forwarding a message keeps its image attachment on iPhone 14 (round 568)", async ({ browser }: { browser: Browser }) => {
  // Round 568: the round-564 forward-with-image flow (iPhone 15),
  // round 565 (Galaxy S24), round 566 (iPhone SE) and round 567
  // (Pixel 6a) re-checked on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3). Same phone rules: the register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths). Same flow: upload a 1x1 PNG,
  // send it with a caption, hover the message to reveal its action
  // row, forward it — the copy must carry both the caption and the
  // image (a "Preview image" button).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Forward Tester 14");
    await page.getByPlaceholder("Email").fill(`r568-fwd-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Forward 14 Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(page.getByText("photo.png")).toBeVisible();
    await sendMessage(page, "our new place photo");
    const original = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).first();
    await expect(original.getByRole("button", { name: "Preview image" })).toBeVisible();
    await original.hover();
    await original.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Forward message" }).click();
    const forwarded = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).nth(1);
    await expect(forwarded).toBeVisible();
    await expect(forwarded.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("forwarding a message keeps its image attachment on Pixel 6 (round 569)", async ({ browser }: { browser: Browser }) => {
  // Round 569: the round-564 forward-with-image flow (iPhone 15),
  // round 565 (Galaxy S24), round 566 (iPhone SE), round 567
  // (Pixel 6a) and round 568 (iPhone 14) re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). Same
  // phone rules: the register landing signal is the sidebar's "New
  // room" button (the welcome hero is hidden at phone widths). Same
  // flow: upload a 1x1 PNG, send it with a caption, hover the
  // message to reveal its action row, forward it — the copy must
  // carry both the caption and the image (a "Preview image"
  // button). This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Forward Tester 6");
    await page.getByPlaceholder("Email").fill(`r569-fwd-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Forward 6 Room");
    await page.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(page.getByText("photo.png")).toBeVisible();
    await sendMessage(page, "our new place photo");
    const original = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).first();
    await expect(original.getByRole("button", { name: "Preview image" })).toBeVisible();
    await original.hover();
    await original.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Forward message" }).click();
    const forwarded = page.locator("article[data-message-id]").filter({ hasText: "our new place photo" }).nth(1);
    await expect(forwarded).toBeVisible();
    await expect(forwarded.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("dropping the realtime socket shows a banner and reconnects on iPhone 15 (round 570)", async ({ browser }: { browser: Browser }) => {
  // Round 570: the desktop realtime-drop flow re-checked on the
  // iPhone 15 device profile (390x844, touch + mobile UA + DSF 3).
  // At phone widths the welcome hero is hidden, so the register
  // landing signal is the sidebar's "New room" button — not "Make
  // plans together", which the file's register helper asserts, so
  // the owner registers inline here. Same flow: close only the first
  // socket after it opens (a mid-session drop fires onclose, not
  // onerror) — the client must show the "Realtime connection
  // interrupted" banner and reconnect on its own (first retry after
  // 3s); later sockets pass through, and sending still works after
  // the reconnect.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Socket Tester 15");
    await page.getByPlaceholder("Email").fill(`r570-ws-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    let closedOnce = false;
    await page.routeWebSocket("**/ws/groups/*", (ws) => {
      if (closedOnce) return;
      closedOnce = true;
      setTimeout(() => ws.close(), 500);
    });
    await createRoom(page, "Socket 15 Room");
    await expect(page.getByText("Realtime connection interrupted")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Realtime connection interrupted")).toHaveCount(0, { timeout: 20000 });
    await sendMessage(page, "still here after reconnect");
  } finally {
    await ctx.close();
  }
});

test("dropping the realtime socket shows a banner and reconnects on Galaxy S24 (round 571)", async ({ browser }: { browser: Browser }) => {
  // Round 571: the round-570 realtime-drop flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). Same phone
  // rules: the register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths). Same flow:
  // close only the first socket after it opens (a mid-session drop
  // fires onclose, not onerror) — the client must show the
  // "Realtime connection interrupted" banner and reconnect on its
  // own (first retry after 3s); later sockets pass through, and
  // sending still works after the reconnect.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Socket Tester S24");
    await page.getByPlaceholder("Email").fill(`r571-ws-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    let closedOnce = false;
    await page.routeWebSocket("**/ws/groups/*", (ws) => {
      if (closedOnce) return;
      closedOnce = true;
      setTimeout(() => ws.close(), 500);
    });
    await createRoom(page, "Socket S24 Room");
    await expect(page.getByText("Realtime connection interrupted")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Realtime connection interrupted")).toHaveCount(0, { timeout: 20000 });
    await sendMessage(page, "still here after reconnect");
  } finally {
    await ctx.close();
  }
});

test("dropping the realtime socket shows a banner and reconnects on iPhone SE (round 572)", async ({ browser }: { browser: Browser }) => {
  // Round 572: the round-570 realtime-drop flow (iPhone 15) and
  // round 571 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). Same phone rules:
  // the register landing signal is the sidebar's "New room" button
  // (the welcome hero is hidden at phone widths). Same flow: close
  // only the first socket after it opens (a mid-session drop fires
  // onclose, not onerror) — the client must show the "Realtime
  // connection interrupted" banner and reconnect on its own (first
  // retry after 3s); later sockets pass through, and sending still
  // works after the reconnect.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Socket Tester SE");
    await page.getByPlaceholder("Email").fill(`r572-ws-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    let closedOnce = false;
    await page.routeWebSocket("**/ws/groups/*", (ws) => {
      if (closedOnce) return;
      closedOnce = true;
      setTimeout(() => ws.close(), 500);
    });
    await createRoom(page, "Socket SE Room");
    await expect(page.getByText("Realtime connection interrupted")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Realtime connection interrupted")).toHaveCount(0, { timeout: 20000 });
    await sendMessage(page, "still here after reconnect");
  } finally {
    await ctx.close();
  }
});

test("dropping the realtime socket shows a banner and reconnects on Pixel 6a (round 573)", async ({ browser }: { browser: Browser }) => {
  // Round 573: the round-570 realtime-drop flow (iPhone 15), round
  // 571 (Galaxy S24) and round 572 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF 2.63).
  // Same phone rules: the register landing signal is the sidebar's
  // "New room" button (the welcome hero is hidden at phone widths).
  // Same flow: close only the first socket after it opens (a
  // mid-session drop fires onclose, not onerror) — the client must
  // show the "Realtime connection interrupted" banner and reconnect
  // on its own (first retry after 3s); later sockets pass through,
  // and sending still works after the reconnect.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Socket Tester 6a");
    await page.getByPlaceholder("Email").fill(`r573-ws-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    let closedOnce = false;
    await page.routeWebSocket("**/ws/groups/*", (ws) => {
      if (closedOnce) return;
      closedOnce = true;
      setTimeout(() => ws.close(), 500);
    });
    await createRoom(page, "Socket 6a Room");
    await expect(page.getByText("Realtime connection interrupted")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Realtime connection interrupted")).toHaveCount(0, { timeout: 20000 });
    await sendMessage(page, "still here after reconnect");
  } finally {
    await ctx.close();
  }
});

test("dropping the realtime socket shows a banner and reconnects on iPhone 14 (round 574)", async ({ browser }: { browser: Browser }) => {
  // Round 574: the round-570 realtime-drop flow (iPhone 15), round
  // 571 (Galaxy S24), round 572 (iPhone SE) and round 573 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). Same phone rules: the register landing
  // signal is the sidebar's "New room" button (the welcome hero is
  // hidden at phone widths). Same flow: close only the first socket
  // after it opens (a mid-session drop fires onclose, not onerror)
  // — the client must show the "Realtime connection interrupted"
  // banner and reconnect on its own (first retry after 3s); later
  // sockets pass through, and sending still works after the
  // reconnect.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Socket Tester 14");
    await page.getByPlaceholder("Email").fill(`r574-ws-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    let closedOnce = false;
    await page.routeWebSocket("**/ws/groups/*", (ws) => {
      if (closedOnce) return;
      closedOnce = true;
      setTimeout(() => ws.close(), 500);
    });
    await createRoom(page, "Socket 14 Room");
    await expect(page.getByText("Realtime connection interrupted")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Realtime connection interrupted")).toHaveCount(0, { timeout: 20000 });
    await sendMessage(page, "still here after reconnect");
  } finally {
    await ctx.close();
  }
});

test("dropping the realtime socket shows a banner and reconnects on Pixel 6 (round 575)", async ({ browser }: { browser: Browser }) => {
  // Round 575: the round-570 realtime-drop flow (iPhone 15), round
  // 571 (Galaxy S24), round 572 (iPhone SE), round 573 (Pixel 6a)
  // and round 574 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). Same phone
  // rules: the register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths). Same flow:
  // close only the first socket after it opens (a mid-session drop
  // fires onclose, not onerror) — the client must show the
  // "Realtime connection interrupted" banner and reconnect on its
  // own (first retry after 3s); later sockets pass through, and
  // sending still works after the reconnect. This completes the
  // matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Socket Tester 6");
    await page.getByPlaceholder("Email").fill(`r575-ws-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    let closedOnce = false;
    await page.routeWebSocket("**/ws/groups/*", (ws) => {
      if (closedOnce) return;
      closedOnce = true;
      setTimeout(() => ws.close(), 500);
    });
    await createRoom(page, "Socket 6 Room");
    await expect(page.getByText("Realtime connection interrupted")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Realtime connection interrupted")).toHaveCount(0, { timeout: 20000 });
    await sendMessage(page, "still here after reconnect");
  } finally {
    await ctx.close();
  }
});

test("a message sent while the server is down is queued and sent on recovery on iPhone 15 (round 576)", async ({ browser }: { browser: Browser }) => {
  // Round 576: the desktop offline-queue flow re-checked on the
  // iPhone 15 device profile (390x844, touch + mobile UA + DSF 3).
  // At phone widths the welcome hero is hidden, so the register
  // landing signal is the sidebar's "New room" button — not "Make
  // plans together", which the file's register helper asserts, so
  // the owner registers inline here. Same flow: abort only the
  // message POST (the 2s poll GETs keep running, so this simulates
  // a dead server rather than a dead browser) — the send is queued
  // in localStorage, the "Saved on this device" banner shows, and
  // the next successful refresh flushes the queue and clears the
  // banner.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Offline Tester 15");
    await page.getByPlaceholder("Email").fill(`r576-off-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Offline 15 Room");
    // Abort every request to the messages endpoint, GETs included:
    // the 2s poll refresh() does Promise.all over the messages GET,
    // and a successful refresh clears the offline banner
    // (page.tsx:654) — aborting only the POST let a poll land within
    // milliseconds of the failed send and clear the banner before
    // the assertion ever saw it (flaked in the round-546 gate and
    // the round-576 probe). Aborting the GET too models a real
    // outage, where all requests fail and the banner stays up until
    // recovery.
    await page.route("**/groups/*/messages", async (route) => {
      await route.abort();
    });
    await page.getByPlaceholder(/Share a thought/).fill("queued while the server is down");
    await page.keyboard.press("Enter");
    // The queue write lands asynchronously (the POST must reject first),
    // so poll for it instead of reading once right after Enter — a plain
    // read can win the race and see 0 (CI #286, round5:1349).
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length), { timeout: 10000 }).toBe(1);
    await expect(page.getByText("Saved on this device")).toBeVisible();
    await page.unroute("**/groups/*/messages");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "queued while the server is down" }).first()).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("Saved on this device")).toHaveCount(0);
    const remaining = await page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length);
    expect(remaining).toBe(0);
  } finally {
    await ctx.close();
  }
});

