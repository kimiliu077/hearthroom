import { expect, test, type Browser, type Page } from "@playwright/test";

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
  // Abort only the POST: the 2s poll GETs keep running, so this simulates
  // a dead server (connection refused) rather than a dead browser.
  await page.route("**/groups/*/messages", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.abort();
  });
  await page.getByPlaceholder(/Share a thought/).fill("queued while the server is down");
  await page.keyboard.press("Enter");
  // Before the fix this showed only a "Failed to fetch" banner and the
  // message was lost: the queue only took over when navigator.onLine was
  // false, and a dead server leaves it true.
  const queued = await page.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length);
  expect(queued).toBe(1);
  await expect(page.getByText("Saved on this device")).toBeVisible();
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
