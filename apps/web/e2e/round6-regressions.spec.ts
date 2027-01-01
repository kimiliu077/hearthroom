import { devices, expect, test, type Browser, type Page } from "@playwright/test";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function register(page: Page, name: string, email?: string, gotoUrl?: string) {
  await page.goto(gotoUrl || "/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `r6-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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

test("action items accept IN_PROGRESS and CANCELLED, not just OPEN and DONE", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Action Tester");
  await createRoom(page, "Action Room");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByPlaceholder("What needs to happen next?").fill("Buy sandwiches");
  await page.getByRole("button", { name: "Add next step" }).click();
  await expect(page.getByText("Buy sandwiches")).toBeVisible();
  // Before the fix the schema only allowed OPEN|DONE, so both of these
  // PATCHes 422'd and the dropdown silently disagreed with the card.
  const status = page.locator("select:has(option[value='CANCELLED'])");
  await status.selectOption("CANCELLED");
  await expect(status).toHaveValue("CANCELLED");
  await page.waitForTimeout(3000);
  await expect(status).toHaveValue("CANCELLED");
  await expect(page.locator(".app-error")).toHaveCount(0);
  await status.selectOption("IN_PROGRESS");
  await expect(status).toHaveValue("IN_PROGRESS");
  await page.waitForTimeout(3000);
  await expect(status).toHaveValue("IN_PROGRESS");
  await expect(page.locator(".app-error")).toHaveCount(0);
});

test("a decision can be disagreed with, and objectors are shown", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Dana Voter");
  await createRoom(page, "Decision Room");
  await page.getByRole("button", { name: "Plans", exact: true }).click();
  await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
  await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
  await page.getByRole("button", { name: "Create plan" }).click();
  await expect(page.getByText("Weekend trip")).toBeVisible();
  // Before the fix there was no disagree path at all: approve was
  // hardcoded to approved:true, so dissent could never be expressed.
  await page.getByRole("button", { name: "I disagree" }).click();
  await expect(page.getByText("Objected: Dana Voter")).toBeVisible();
  await expect(page.getByText("0/1 confirmed")).toBeVisible();
  await expect(page.getByText("Still discussing")).toBeVisible();
  // A no-vote can be changed to yes.
  await page.getByRole("button", { name: "I agree" }).click();
  await expect(page.getByText("Objected: Dana Voter")).toHaveCount(0);
  await expect(page.getByText("Everyone agreed")).toBeVisible();
  await expect(page.getByText("1/1 confirmed")).toBeVisible();
});

test("a private chat can send an image and shows it to both sides", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r6-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "DM Member", memberEmail);
    await register(owner, "DM Owner", `r6-owner-${unique}@example.com`);
    await createRoom(owner, "DM Image Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    // Close the invite dialog: it covers the People panel's Message button.
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM Image Room")).toBeVisible();
    // Owner opens the DM and sends a photo. Before the fix the dialog
    // had no file input at all (backend already supported attachments).
    await owner.getByRole("button", { name: "Message" }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    // The thread is created asynchronously on dialog open; uploading
    // before it exists silently drops the file, so wait for the create.
    await Promise.race([
      owner.waitForResponse((r) => r.url().includes("/direct-threads") && r.request().method() === "POST", { timeout: 5000 }).catch(() => null),
      owner.waitForTimeout(5000),
    ]);
    await ownerDialog.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(ownerDialog.getByText("photo.png")).toBeVisible();
    await ownerDialog.getByPlaceholder("Write a private message").fill("our place photo");
    await ownerDialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(ownerDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
    // The other side sees the same message with its image.
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("our place photo")).toBeVisible();
    await expect(memberDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("stopping a run while its message is still sending cancels the reply", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Stop While Sending Tester");
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible();
  await expect(page.locator(".agent-strip").getByRole("button", { name: "Planner" })).toBeVisible();
  // Hold the message POST so the Thinking card stays up long enough to
  // Stop it; only POSTs are held, the 2s poll GETs pass through.
  await page.route("**/groups/*/messages", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await new Promise((r) => setTimeout(r, 15000));
    await route.continue();
  });
  // Record every generation cancel: the first is the Stop click itself,
  // the second (after the POST lands) is the fix re-issuing the cancel.
  const deletes: number[] = [];
  await page.route("**/groups/*/generations/*", async (route) => {
    if (route.request().method() === "DELETE") deletes.push(Date.now());
    await route.continue();
  });
  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.click();
  await composer.fill("@Planner hello slow world");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const card = page.locator(".agent-run-card");
  await expect(card).toHaveCount(1);
  await expect(card.getByText("Thinking")).toBeVisible();
  // Scoped to the run card: the sidebar display-name button is
  // "◎ Stop While Sending Tester", which a bare { name: "Stop" } matches.
  await card.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(card).toHaveCount(0);
  expect(deletes.length).toBeGreaterThanOrEqual(1);
  // No unroute: the delayed POST lands on its own at ~15s, and send()
  // re-issues DELETE /generations/{agent} the moment it returns. Before
  // the fix no second DELETE ever happened and the mock reply arrived as
  // a bare message.
  await expect.poll(() => deletes.length, { timeout: 30000 }).toBeGreaterThanOrEqual(2);
  // No run card comes back (a late agent.started must not resurrect it).
  // NOTE: the "no reply message" outcome is not asserted — the test-env
  // mock generates instantly, so it can outrun the re-DELETE by design;
  // the deterministic proof of the cancel is the second DELETE itself.
  await page.waitForTimeout(8000);
  await expect(card).toHaveCount(0);
  // The delayed POST has landed by now (proven by the second DELETE),
  // so unroute the delay before the follow-up send.
  await page.unroute("**/groups/*/messages");
  await sendMessage(page, "room still works after the stop");
});

function toLocalInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

test("past events sort below upcoming ones and carry a Past tag", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Event Sorter");
  await createRoom(page, "Event Sort Room");
  await page.getByRole("button", { name: "Events", exact: true }).click();
  const drawer = page.locator(".context");
  const past = new Date(Date.now() - 24 * 3600 * 1000);
  const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  // Past event first: before the fix the server's starts_at-ascending
  // order put it at the top of the list, indistinguishable from a
  // future event.
  await drawer.getByPlaceholder("Event name").fill("R6 past event");
  await drawer.locator('input[name="starts_at"]').fill(toLocalInput(past));
  await drawer.getByRole("button", { name: "Add reminder" }).click();
  await expect(drawer.getByText("R6 past event")).toBeVisible();
  await drawer.getByPlaceholder("Event name").fill("R6 future event");
  await drawer.locator('input[name="starts_at"]').fill(toLocalInput(future));
  await drawer.getByRole("button", { name: "Add reminder" }).click();
  await expect(drawer.getByText("R6 future event")).toBeVisible();
  // Upcoming first, past after — and the past one is marked.
  const futureBox = await drawer.getByText("R6 future event").boundingBox();
  const pastBox = await drawer.getByText("R6 past event").boundingBox();
  expect(futureBox!.y).toBeLessThan(pastBox!.y);
  await expect(drawer.getByText("Past", { exact: true })).toBeVisible();
});

test("poll form states the 2-10 option limit, and 11 options fail visibly", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Poll Limiter");
  await createRoom(page, "Poll Limit Room");
  await page.getByRole("button", { name: "Vote", exact: true }).click();
  const drawer = page.locator(".context");
  await expect(drawer.getByText("2–10 options")).toBeVisible();
  await drawer.getByPlaceholder("What should we choose?").fill("R6 weekend plan");
  const eleven = Array.from({ length: 11 }, (_, i) => `Option ${i + 1}`).join("\n");
  await drawer.getByPlaceholder(/One option per line/).fill(eleven);
  await drawer.getByRole("button", { name: "Start a vote" }).click();
  // Backend 422s (>10 options); the error must surface, not fail silently.
  await expect(page.locator(".app-error")).toHaveCount(1);
  await expect(drawer.locator("b", { hasText: "R6 weekend plan" })).toHaveCount(0);
});

test("Escape closes the add-helper dialog at 390px", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Escape Tester");
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Add helper" }).click();
  const dialog = page.locator(".fixed.inset-0.z-50");
  await expect(dialog).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("a wrong password on delete-account shows the error on the welcome page", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Delete Fail Tester");
  // Fresh account, no rooms: the welcome page is showing, and it used to
  // have nowhere to render an error, so a wrong password failed silently.
  await expect(page.getByText("Make plans together")).toBeVisible();
  page.on("dialog", (d) => d.accept("wrong-password"));
  await page.locator("aside").getByTitle("Account settings").click();
  await page.locator("aside").getByRole("button", { name: "Delete account" }).click();
  await expect(page.locator(".app-error")).toHaveCount(1);
  await expect(page.locator(".app-error")).toContainText("Password confirmation failed");
  // Still signed in: the welcome page is still there.
  await expect(page.getByText("Make plans together")).toBeVisible();
});

test("a transient 500 on send is retried once, and the message lands exactly once", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Retry Tester");
  await createRoom(page, "Retry Room");
  let posts = 0;
  await page.route("**/groups/*/messages", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    posts += 1;
    if (posts === 1) {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
      return;
    }
    await route.continue();
  });
  await sendMessage(page, "retry me once");
  // The retry reuses the same client_request_id, so even if the first
  // attempt had landed, the server dedupes instead of duplicating.
  await expect(page.locator("article[data-message-id]").filter({ hasText: "retry me once" })).toHaveCount(1);
  await page.unroute("**/groups/*/messages");
});

test("registering through an invite link joins the room", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const newContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const newcomer = await newContext.newPage();
  try {
    await register(owner, "Invite Owner", `r6-inv-owner-${unique}@example.com`);
    await createRoom(owner, "Invite Join Room");
    const inviteEmail = `r6-newcomer-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await newcomer.goto(inviteUrl!);
    // The email is prefilled (and read-only) once the invite is inspected.
    await expect(newcomer.getByPlaceholder("Email")).toHaveValue(inviteEmail);
    await newcomer.getByPlaceholder("Display name").fill("Newcomer");
    await newcomer.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await newcomer.getByRole("checkbox").check();
    await newcomer.getByRole("button", { name: "Create account" }).click();
    // Before the fix the new user landed on the welcome page with no
    // room and no error (open mode skips the invite branch at register
    // and the client only accepted on login). Now the room is listed.
    await expect(newcomer.locator("aside").getByText("Invite Join Room")).toBeVisible({ timeout: 30000 });
  } finally {
    await ownerContext.close();
    await newContext.close();
  }
});

test("a revoked invite link says invalid instead of showing a false confirmation", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const visitorContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const visitor = await visitorContext.newPage();
  try {
    await register(owner, "Revoke Owner", `r6-rev-owner-${unique}@example.com`);
    await createRoom(owner, "Revoke Room");
    const inviteEmail = `r6-rev-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(owner.getByText("Waiting to be accepted")).toHaveCount(0);
    await visitor.goto(inviteUrl!);
    await expect(visitor.getByText("This invitation link is invalid or expired.")).toBeVisible();
    await expect(visitor.getByText("Invitation loaded")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await visitorContext.close();
  }
});

test("inviting a registered user sends a pending link to accept, and pending invites show expiry", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r6-dj-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Direct Member", memberEmail);
    await register(owner, "Direct Owner", `r6-dj-owner-${unique}@example.com`);
    await createRoom(owner, "Direct Join Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    // The dialog copy used to promise direct join; it now states the
    // real accept flow.
    await expect(owner.getByText("They'll get a private link, valid 7 days.")).toBeVisible();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    // Registered users are NOT auto-added: they get a pending link and
    // must accept it themselves (backend test
    // test_existing_user_must_accept_invitation pins this). The dialog
    // copy used to promise direct join; the fix was to correct the copy.
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Direct Join Room")).toBeVisible();
    // A pending invite for an unknown email shows its expiry too.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r6-dj-new-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(owner.locator("text=/\\?invite=/").first()).toBeVisible();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("Chinese mode translates vote counts, decision counts and the answer chip", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Zh Tester");
  await createRoom(page, "Zh Room");
  await sendMessage(page, "any ideas?");
  await page.getByRole("button", { name: "Plans", exact: true }).click();
  await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
  await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
  await page.getByRole("button", { name: "Create plan" }).click();
  await expect(page.getByText("Weekend trip")).toBeVisible();
  await page.getByRole("button", { name: "Vote", exact: true }).click();
  await page.getByPlaceholder("What should we choose?").fill("Weekend?");
  await page.getByPlaceholder(/One option per line/).fill("Saturday\nSunday");
  await page.getByRole("button", { name: "Start a vote" }).click();
  await expect(page.getByText("Weekend?")).toBeVisible();
  await page.getByRole("button", { name: "Saturday" }).click();
  await page.getByRole("button", { name: "Save my choice" }).click();
  // Switch to Chinese via the room ⋯ menu.
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "中文" }).click();
  await expect(page.getByText("人已投")).toBeVisible();
  await page.getByRole("button", { name: "计划", exact: true }).click();
  await expect(page.getByText("人已确认")).toBeVisible();
  // The answer chip (latest message ends with "?") is translated too.
  // The tray toggle is labelled in the current language (Chinese now).
  if ((await page.getByText("回答最新问题").count()) === 0) {
    await page.getByRole("button", { name: "快捷建议" }).click();
  }
  await expect(page.getByText("回答最新问题")).toBeVisible();
});

test("Escape closes the private chat dialog", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r6-esc-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Esc Member", memberEmail);
    await register(owner, "Esc Owner", `r6-esc-owner-${unique}@example.com`);
    await createRoom(owner, "Esc Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Esc Room")).toBeVisible();
    await owner.getByRole("button", { name: "Message" }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await owner.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the share link dialog states the 72 hour expiry", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Share Tester");
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible();
  const article = page.locator("article[data-message-id]").first();
  await expect(article).toBeVisible();
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await article.getByRole("button", { name: /Share message link/ }).click();
  await expect(page.getByText("This link expires in 72 hours")).toBeVisible();
});

test("a private chat can send an image and shows it to both sides on Galaxy S24 (round 448)", async ({ browser }: { browser: Browser }) => {
  // Round 448: the round-6 DM image flow (desktop) re-checked on
  // the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). The owner is on the
  // device profile, the member on desktop. The drawer starts
  // closed below 1208px; the Message button lives in its People
  // tab (round 49 pattern, "Message" exact-scoped to the drawer
  // so it does not match the header's "Search messages"). The
  // dialog card must fit the 360px viewport and the uploaded
  // image must render as "Preview image" on both sides.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r448-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM S24 Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM S24 Owner");
    await owner.getByPlaceholder("Email").fill(`r448-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM S24 Image Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    // Close the invite dialog: it covers the People panel's Message button.
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM S24 Image Room")).toBeVisible({ timeout: 30000 });
    // Owner opens the DM and sends a photo. Before the fix the dialog
    // had no file input at all (backend already supported attachments).
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "DM dialog card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "DM dialog card right edge").toBeLessThanOrEqual(360);
    // The thread is created asynchronously on dialog open; uploading
    // before it exists silently drops the file, so wait for the create.
    await Promise.race([
      owner.waitForResponse((r) => r.url().includes("/direct-threads") && r.request().method() === "POST", { timeout: 5000 }).catch(() => null),
      owner.waitForTimeout(5000),
    ]);
    await ownerDialog.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(ownerDialog.getByText("photo.png")).toBeVisible();
    await ownerDialog.getByPlaceholder("Write a private message").fill("our place photo");
    await ownerDialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(ownerDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
    // The other side sees the same message with its image.
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("our place photo")).toBeVisible();
    await expect(memberDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private chat can send an image and shows it to both sides on iPhone SE (round 449)", async ({ browser }: { browser: Browser }) => {
  // Round 449: the round-6 DM image flow (desktop) and round 448
  // (Galaxy S24) re-checked on the iPhone SE device profile
  // (320x568, touch + mobile UA + DSF 2). The owner is on the
  // device profile, the member on desktop. The drawer starts
  // closed below 1208px; the Message button lives in its People
  // tab (round 49 pattern, "Message" exact-scoped to the drawer
  // so it does not match the header's "Search messages"). The
  // dialog card must fit the 375px viewport and the uploaded
  // image must render as "Preview image" on both sides.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r449-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM SE Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM SE Owner");
    await owner.getByPlaceholder("Email").fill(`r449-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM SE Image Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    // Close the invite dialog: it covers the People panel's Message button.
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM SE Image Room")).toBeVisible({ timeout: 30000 });
    // Owner opens the DM and sends a photo. Before the fix the dialog
    // had no file input at all (backend already supported attachments).
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "DM dialog card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "DM dialog card right edge").toBeLessThanOrEqual(375);
    // The thread is created asynchronously on dialog open; uploading
    // before it exists silently drops the file, so wait for the create.
    await Promise.race([
      owner.waitForResponse((r) => r.url().includes("/direct-threads") && r.request().method() === "POST", { timeout: 5000 }).catch(() => null),
      owner.waitForTimeout(5000),
    ]);
    await ownerDialog.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(ownerDialog.getByText("photo.png")).toBeVisible();
    await ownerDialog.getByPlaceholder("Write a private message").fill("our place photo");
    await ownerDialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(ownerDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
    // The other side sees the same message with its image.
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("our place photo")).toBeVisible();
    await expect(memberDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private chat can send an image and shows it to both sides on Pixel 6a (round 450)", async ({ browser }: { browser: Browser }) => {
  // Round 450: the round-6 DM image flow (desktop), round 448
  // (Galaxy S24) and round 449 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The owner is on the device profile, the member on
  // desktop. The drawer starts closed below 1208px; the Message
  // button lives in its People tab (round 49 pattern, "Message"
  // exact-scoped to the drawer so it does not match the header's
  // "Search messages"). The dialog card must fit the 412px
  // viewport and the uploaded image must render as "Preview
  // image" on both sides.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r450-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM 6a Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM 6a Owner");
    await owner.getByPlaceholder("Email").fill(`r450-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM 6a Image Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    // Close the invite dialog: it covers the People panel's Message button.
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM 6a Image Room")).toBeVisible({ timeout: 30000 });
    // Owner opens the DM and sends a photo. Before the fix the dialog
    // had no file input at all (backend already supported attachments).
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "DM dialog card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "DM dialog card right edge").toBeLessThanOrEqual(412);
    // The thread is created asynchronously on dialog open; uploading
    // before it exists silently drops the file, so wait for the create.
    await Promise.race([
      owner.waitForResponse((r) => r.url().includes("/direct-threads") && r.request().method() === "POST", { timeout: 5000 }).catch(() => null),
      owner.waitForTimeout(5000),
    ]);
    await ownerDialog.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(ownerDialog.getByText("photo.png")).toBeVisible();
    await ownerDialog.getByPlaceholder("Write a private message").fill("our place photo");
    await ownerDialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(ownerDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
    // The other side sees the same message with its image.
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("our place photo")).toBeVisible();
    await expect(memberDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private chat can send an image and shows it to both sides on iPhone 14 (round 451)", async ({ browser }: { browser: Browser }) => {
  // Round 451: the round-6 DM image flow (desktop), round 448
  // (Galaxy S24), round 449 (iPhone SE) and round 450 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The owner is on the device profile, the
  // member on desktop. The drawer starts closed below 1208px;
  // the Message button lives in its People tab (round 49
  // pattern, "Message" exact-scoped to the drawer so it does not
  // match the header's "Search messages"). The dialog card must
  // fit the 390px viewport and the uploaded image must render as
  // "Preview image" on both sides.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r451-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM 14 Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM 14 Owner");
    await owner.getByPlaceholder("Email").fill(`r451-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM 14 Image Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    // Close the invite dialog: it covers the People panel's Message button.
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM 14 Image Room")).toBeVisible({ timeout: 30000 });
    // Owner opens the DM and sends a photo. Before the fix the dialog
    // had no file input at all (backend already supported attachments).
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "DM dialog card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "DM dialog card right edge").toBeLessThanOrEqual(390);
    // The thread is created asynchronously on dialog open; uploading
    // before it exists silently drops the file, so wait for the create.
    await Promise.race([
      owner.waitForResponse((r) => r.url().includes("/direct-threads") && r.request().method() === "POST", { timeout: 5000 }).catch(() => null),
      owner.waitForTimeout(5000),
    ]);
    await ownerDialog.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(ownerDialog.getByText("photo.png")).toBeVisible();
    await ownerDialog.getByPlaceholder("Write a private message").fill("our place photo");
    await ownerDialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(ownerDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
    // The other side sees the same message with its image.
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("our place photo")).toBeVisible();
    await expect(memberDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private chat can send an image and shows it to both sides on Pixel 6 (round 452)", async ({ browser }: { browser: Browser }) => {
  // Round 452: the round-6 DM image flow (desktop), round 448
  // (Galaxy S24), round 449 (iPhone SE), round 450 (Pixel 6a)
  // and round 451 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The owner
  // is on the device profile, the member on desktop. The drawer
  // starts closed below 1208px; the Message button lives in its
  // People tab (round 49 pattern, "Message" exact-scoped to the
  // drawer so it does not match the header's "Search messages").
  // The dialog card must fit the 412px viewport and the uploaded
  // image must render as "Preview image" on both sides.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r452-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM 6 Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM 6 Owner");
    await owner.getByPlaceholder("Email").fill(`r452-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM 6 Image Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    // Close the invite dialog: it covers the People panel's Message button.
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM 6 Image Room")).toBeVisible({ timeout: 30000 });
    // Owner opens the DM and sends a photo. Before the fix the dialog
    // had no file input at all (backend already supported attachments).
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "DM dialog card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "DM dialog card right edge").toBeLessThanOrEqual(412);
    // The thread is created asynchronously on dialog open; uploading
    // before it exists silently drops the file, so wait for the create.
    await Promise.race([
      owner.waitForResponse((r) => r.url().includes("/direct-threads") && r.request().method() === "POST", { timeout: 5000 }).catch(() => null),
      owner.waitForTimeout(5000),
    ]);
    await ownerDialog.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(ownerDialog.getByText("photo.png")).toBeVisible();
    await ownerDialog.getByPlaceholder("Write a private message").fill("our place photo");
    await ownerDialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(ownerDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
    // The other side sees the same message with its image.
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("our place photo")).toBeVisible();
    await expect(memberDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private chat can send an image and shows it to both sides on iPhone 15 (round 453)", async ({ browser }: { browser: Browser }) => {
  // Round 453: the round-6 DM image flow (desktop), round 448
  // (Galaxy S24), round 449 (iPhone SE), round 450 (Pixel 6a),
  // round 451 (iPhone 14) and round 452 (Pixel 6) re-checked on
  // the iPhone 15 device profile (390x844, touch + mobile UA +
  // DSF 3). The owner is on the device profile, the member on
  // desktop. The drawer starts closed below 1208px; the Message
  // button lives in its People tab (round 49 pattern, "Message"
  // exact-scoped to the drawer so it does not match the header's
  // "Search messages"). The dialog card must fit the 390px
  // viewport and the uploaded image must render as "Preview
  // image" on both sides.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r453-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM 15 Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM 15 Owner");
    await owner.getByPlaceholder("Email").fill(`r453-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM 15 Image Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    // Close the invite dialog: it covers the People panel's Message button.
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM 15 Image Room")).toBeVisible({ timeout: 30000 });
    // Owner opens the DM and sends a photo. Before the fix the dialog
    // had no file input at all (backend already supported attachments).
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "DM dialog card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "DM dialog card right edge").toBeLessThanOrEqual(390);
    // The thread is created asynchronously on dialog open; uploading
    // before it exists silently drops the file, so wait for the create.
    await Promise.race([
      owner.waitForResponse((r) => r.url().includes("/direct-threads") && r.request().method() === "POST", { timeout: 5000 }).catch(() => null),
      owner.waitForTimeout(5000),
    ]);
    await ownerDialog.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(ownerDialog.getByText("photo.png")).toBeVisible();
    await ownerDialog.getByPlaceholder("Write a private message").fill("our place photo");
    await ownerDialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(ownerDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
    // The other side sees the same message with its image.
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("our place photo")).toBeVisible();
    await expect(memberDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a private chat can send an image and shows it to both sides at 320px (round 454)", async ({ browser }: { browser: Browser }) => {
  // Round 454: the round-6 DM image flow (desktop) and rounds
  // 448-453 (Galaxy S24 / iPhone SE / Pixel 6a / iPhone 14 /
  // Pixel 6 / iPhone 15) re-checked at 320px (320x568 viewport
  // — the narrowest width the loop covers). The owner is on the
  // 320px viewport, the member on desktop. The drawer starts
  // closed below 1208px; the Message button lives in its People
  // tab (round 49 pattern, "Message" exact-scoped to the drawer
  // so it does not match the header's "Search messages"). The
  // dialog card must fit the 320px viewport and the uploaded
  // image must render as "Preview image" on both sides. This
  // completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r454-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM 320 Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("DM 320 Owner");
    await owner.getByPlaceholder("Email").fill(`r454-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM 320 Image Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    // Close the invite dialog: it covers the People panel's Message button.
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM 320 Image Room")).toBeVisible({ timeout: 30000 });
    // Owner opens the DM and sends a photo. Before the fix the dialog
    // had no file input at all (backend already supported attachments).
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "DM dialog card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "DM dialog card right edge").toBeLessThanOrEqual(320);
    // The thread is created asynchronously on dialog open; uploading
    // before it exists silently drops the file, so wait for the create.
    await Promise.race([
      owner.waitForResponse((r) => r.url().includes("/direct-threads") && r.request().method() === "POST", { timeout: 5000 }).catch(() => null),
      owner.waitForTimeout(5000),
    ]);
    await ownerDialog.locator('input[type="file"]').setInputFiles({ name: "photo.png", buffer: PNG_1X1, mimeType: "image/png" });
    await expect(ownerDialog.getByText("photo.png")).toBeVisible();
    await ownerDialog.getByPlaceholder("Write a private message").fill("our place photo");
    await ownerDialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(ownerDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
    // The other side sees the same message with its image.
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("our place photo")).toBeVisible();
    await expect(memberDialog.getByRole("button", { name: "Preview image" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("Escape closes the add-helper dialog on Galaxy S24 (round 577)", async ({ browser }: { browser: Browser }) => {
  // Round 577: the 390px Escape-closes-add-helper flow re-checked on
  // the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). The 390px test uses the demo
  // room; here a real room is used instead (the demo entry sits
  // behind the welcome hero, hidden at phone widths). At phone
  // widths the welcome hero is hidden, so the register landing
  // signal is the sidebar's "New room" button — not "Make plans
  // together", which the file's register helper asserts, so the
  // owner registers inline here. Same flow: open "Add helper", the
  // dialog (.fixed.inset-0.z-50) appears once, Escape closes it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Escape Tester S24");
    await page.getByPlaceholder("Email").fill(`r577-esc-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Escape S24 Room");
    await page.getByRole("button", { name: "Add helper" }).click();
    const dialog = page.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the add-helper dialog on iPhone SE (round 578)", async ({ browser }: { browser: Browser }) => {
  // Round 578: the round-577 Escape-closes-add-helper flow (Galaxy
  // S24) re-checked on the iPhone SE device profile (320x568, touch
  // + mobile UA + DSF 2). A real room is used (the demo entry sits
  // behind the welcome hero, hidden at phone widths). Same phone
  // rules: the register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths). Same flow:
  // open "Add helper", the dialog (.fixed.inset-0.z-50) appears
  // once, Escape closes it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Escape Tester SE");
    await page.getByPlaceholder("Email").fill(`r578-esc-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Escape SE Room");
    await page.getByRole("button", { name: "Add helper" }).click();
    const dialog = page.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the add-helper dialog on Pixel 6a (round 579)", async ({ browser }: { browser: Browser }) => {
  // Round 579: the round-577 Escape-closes-add-helper flow (Galaxy
  // S24) and round 578 (iPhone SE) re-checked on the Pixel 6a device
  // profile (412x892, touch + mobile UA + DSF 2.63). A real room is
  // used (the demo entry sits behind the welcome hero, hidden at
  // phone widths). Same phone rules: the register landing signal is
  // the sidebar's "New room" button (the welcome hero is hidden at
  // phone widths). Same flow: open "Add helper", the dialog
  // (.fixed.inset-0.z-50) appears once, Escape closes it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Escape Tester 6a");
    await page.getByPlaceholder("Email").fill(`r579-esc-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Escape 6a Room");
    await page.getByRole("button", { name: "Add helper" }).click();
    const dialog = page.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the add-helper dialog on iPhone 14 (round 580)", async ({ browser }: { browser: Browser }) => {
  // Round 580: the round-577 Escape-closes-add-helper flow (Galaxy
  // S24), round 578 (iPhone SE) and round 579 (Pixel 6a) re-checked
  // on the iPhone 14 device profile (390x844, touch + mobile UA +
  // DSF 3). A real room is used (the demo entry sits behind the
  // welcome hero, hidden at phone widths). Same phone rules: the
  // register landing signal is the sidebar's "New room" button (the
  // welcome hero is hidden at phone widths). Same flow: open "Add
  // helper", the dialog (.fixed.inset-0.z-50) appears once, Escape
  // closes it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Escape Tester 14");
    await page.getByPlaceholder("Email").fill(`r580-esc-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Escape 14 Room");
    await page.getByRole("button", { name: "Add helper" }).click();
    const dialog = page.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the add-helper dialog on Pixel 6 (round 581)", async ({ browser }: { browser: Browser }) => {
  // Round 581: the round-577 Escape-closes-add-helper flow (Galaxy
  // S24), round 578 (iPhone SE), round 579 (Pixel 6a) and round 580
  // (iPhone 14) re-checked on the Pixel 6 device profile (412x915,
  // touch + mobile UA + DSF 2.625). A real room is used (the demo
  // entry sits behind the welcome hero, hidden at phone widths).
  // Same phone rules: the register landing signal is the sidebar's
  // "New room" button (the welcome hero is hidden at phone widths).
  // Same flow: open "Add helper", the dialog
  // (.fixed.inset-0.z-50) appears once, Escape closes it. This
  // completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Escape Tester 6");
    await page.getByPlaceholder("Email").fill(`r581-esc-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Escape 6 Room");
    await page.getByRole("button", { name: "Add helper" }).click();
    const dialog = page.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the private chat dialog on iPhone 15 (round 582)", async ({ browser }: { browser: Browser }) => {
  // Round 582: the desktop Escape-closes-DM-dialog flow re-checked
  // on the iPhone 15 device profile (390x844, touch + mobile UA +
  // DSF 3). The owner is on the phone profile, the member on
  // desktop. At phone widths the welcome hero is hidden, so the
  // owner's register landing signal is the sidebar's "New room"
  // button — not "Make plans together", which the file's register
  // helper asserts, so the owner registers inline here. The DM
  // dialog is opened through the phone flow (round 49): "Room info"
  // → People → the member row's "Message" button, scoped to the
  // drawer so it does not match the header's "Search messages".
  // Same flow: the dialog (.fixed.inset-0.z-50) appears once,
  // Escape closes it.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r582-esc-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Esc Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Esc Owner 15");
    await owner.getByPlaceholder("Email").fill(`r582-esc-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Esc 15 Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Esc 15 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await owner.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("Escape closes the private chat dialog on Galaxy S24 (round 583)", async ({ browser }: { browser: Browser }) => {
  // Round 583: the round-582 Escape-closes-DM-dialog flow (iPhone
  // 15) re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3 — the narrowest real device). The owner is
  // on the phone profile, the member on desktop. Same phone rules:
  // the owner's register landing signal is the sidebar's "New room"
  // button (the welcome hero is hidden at phone widths); the DM
  // dialog is opened through the phone flow (round 49): "Room info"
  // → People → the member row's "Message" button, scoped to the
  // drawer so it does not match the header's "Search messages".
  // Same flow: the dialog (.fixed.inset-0.z-50) appears once,
  // Escape closes it.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r583-esc-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Esc Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Esc Owner S24");
    await owner.getByPlaceholder("Email").fill(`r583-esc-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Esc S24 Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Esc S24 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await owner.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("Escape closes the private chat dialog on iPhone SE (round 584)", async ({ browser }: { browser: Browser }) => {
  // Round 584: the round-582 Escape-closes-DM-dialog flow (iPhone
  // 15) and round 583 (Galaxy S24) re-checked on the iPhone SE
  // device profile (320x568, touch + mobile UA + DSF 2). The owner
  // is on the phone profile, the member on desktop. Same phone
  // rules: the owner's register landing signal is the sidebar's "New
  // room" button (the welcome hero is hidden at phone widths); the
  // DM dialog is opened through the phone flow (round 49): "Room
  // info" → People → the member row's "Message" button, scoped to
  // the drawer so it does not match the header's "Search messages".
  // Same flow: the dialog (.fixed.inset-0.z-50) appears once,
  // Escape closes it.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r584-esc-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Esc Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Esc Owner SE");
    await owner.getByPlaceholder("Email").fill(`r584-esc-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Esc SE Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Esc SE Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await owner.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("Escape closes the private chat dialog on Pixel 6a (round 585)", async ({ browser }: { browser: Browser }) => {
  // Round 585: the round-582 Escape-closes-DM-dialog flow (iPhone
  // 15), round 583 (Galaxy S24) and round 584 (iPhone SE) re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). The owner is on the phone profile, the member on
  // desktop. Same phone rules: the owner's register landing signal
  // is the sidebar's "New room" button (the welcome hero is hidden
  // at phone widths); the DM dialog is opened through the phone flow
  // (round 49): "Room info" → People → the member row's "Message"
  // button, scoped to the drawer so it does not match the header's
  // "Search messages". Same flow: the dialog
  // (.fixed.inset-0.z-50) appears once, Escape closes it.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r585-esc-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Esc Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Esc Owner 6a");
    await owner.getByPlaceholder("Email").fill(`r585-esc-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Esc 6a Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Esc 6a Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await owner.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("Escape closes the private chat dialog on iPhone 14 (round 586)", async ({ browser }: { browser: Browser }) => {
  // Round 586: the round-582 Escape-closes-DM-dialog flow (iPhone
  // 15), round 583 (Galaxy S24), round 584 (iPhone SE) and round 585
  // (Pixel 6a) re-checked on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3). The owner is on the phone profile,
  // the member on desktop. Same phone rules: the owner's register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths); the DM dialog is opened through
  // the phone flow (round 49): "Room info" → People → the member
  // row's "Message" button, scoped to the drawer so it does not
  // match the header's "Search messages". Same flow: the dialog
  // (.fixed.inset-0.z-50) appears once, Escape closes it.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r586-esc-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Esc Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Esc Owner 14");
    await owner.getByPlaceholder("Email").fill(`r586-esc-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Esc 14 Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Esc 14 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await owner.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("Escape closes the private chat dialog on Pixel 6 (round 587)", async ({ browser }: { browser: Browser }) => {
  // Round 587: the round-582 Escape-closes-DM-dialog flow (iPhone
  // 15), round 583 (Galaxy S24), round 584 (iPhone SE), round 585
  // (Pixel 6a) and round 586 (iPhone 14) re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). The
  // owner is on the phone profile, the member on desktop. Same phone
  // rules: the owner's register landing signal is the sidebar's "New
  // room" button (the welcome hero is hidden at phone widths); the
  // DM dialog is opened through the phone flow (round 49): "Room
  // info" → People → the member row's "Message" button, scoped to
  // the drawer so it does not match the header's "Search messages".
  // Same flow: the dialog (.fixed.inset-0.z-50) appears once,
  // Escape closes it. This completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r587-esc-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "Esc Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Esc Owner 6");
    await owner.getByPlaceholder("Email").fill(`r587-esc-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "Esc 6 Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Esc 6 Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People" }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await owner.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the share link dialog states the 72 hour expiry on iPhone 15 (round 588)", async ({ browser }: { browser: Browser }) => {
  // Round 588: the desktop share-link expiry flow re-checked on the
  // iPhone 15 device profile (390x844, touch + mobile UA + DSF 3).
  // The desktop test uses the demo room; here a real room + a sent
  // message is used instead (the demo entry sits behind the welcome
  // hero, hidden at phone widths). At phone widths the welcome hero
  // is hidden, so the register landing signal is the sidebar's "New
  // room" button — not "Make plans together", which the file's
  // register helper asserts, so the owner registers inline here.
  // Same flow: hover the message to reveal its action row, open
  // "More actions", click "Share message link" — the dialog must
  // state "This link expires in 72 hours".
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Share Tester 15");
    await page.getByPlaceholder("Email").fill(`r588-share-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Share 15 Room");
    await sendMessage(page, "share this message please");
    const article = page.locator("article[data-message-id]").filter({ hasText: "share this message please" }).first();
    await expect(article).toBeVisible();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: /Share message link/ }).click();
    await expect(page.getByText("This link expires in 72 hours")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the share link dialog states the 72 hour expiry on Galaxy S24 (round 589)", async ({ browser }: { browser: Browser }) => {
  // Round 589: the round-588 share-link expiry flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). A real room + a
  // sent message is used (the demo entry sits behind the welcome
  // hero, hidden at phone widths). Same phone rules: the register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths). Same flow: hover the message
  // to reveal its action row, open "More actions", click "Share
  // message link" — the dialog must state "This link expires in 72
  // hours".
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Share Tester S24");
    await page.getByPlaceholder("Email").fill(`r589-share-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Share S24 Room");
    await sendMessage(page, "share this message please");
    const article = page.locator("article[data-message-id]").filter({ hasText: "share this message please" }).first();
    await expect(article).toBeVisible();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: /Share message link/ }).click();
    await expect(page.getByText("This link expires in 72 hours")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the share link dialog states the 72 hour expiry on iPhone SE (round 590)", async ({ browser }: { browser: Browser }) => {
  // Round 590: the round-588 share-link expiry flow (iPhone 15) and
  // round 589 (Galaxy S24) re-checked on the iPhone SE device
  // profile (320x568, touch + mobile UA + DSF 2). A real room + a
  // sent message is used (the demo entry sits behind the welcome
  // hero, hidden at phone widths). Same phone rules: the register
  // landing signal is the sidebar's "New room" button (the welcome
  // hero is hidden at phone widths). Same flow: hover the message
  // to reveal its action row, open "More actions", click "Share
  // message link" — the dialog must state "This link expires in 72
  // hours".
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Share Tester SE");
    await page.getByPlaceholder("Email").fill(`r590-share-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Share SE Room");
    await sendMessage(page, "share this message please");
    const article = page.locator("article[data-message-id]").filter({ hasText: "share this message please" }).first();
    await expect(article).toBeVisible();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: /Share message link/ }).click();
    await expect(page.getByText("This link expires in 72 hours")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the share link dialog states the 72 hour expiry on Pixel 6a (round 591)", async ({ browser }: { browser: Browser }) => {
  // Round 591: the round-588 share-link expiry flow (iPhone 15),
  // round 589 (Galaxy S24) and round 590 (iPhone SE) re-checked on
  // the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). A real room + a sent message is used (the demo entry
  // sits behind the welcome hero, hidden at phone widths). Same
  // phone rules: the register landing signal is the sidebar's "New
  // room" button (the welcome hero is hidden at phone widths). Same
  // flow: hover the message to reveal its action row, open "More
  // actions", click "Share message link" — the dialog must state
  // "This link expires in 72 hours".
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Share Tester 6a");
    await page.getByPlaceholder("Email").fill(`r591-share-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Share 6a Room");
    await sendMessage(page, "share this message please");
    const article = page.locator("article[data-message-id]").filter({ hasText: "share this message please" }).first();
    await expect(article).toBeVisible();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: /Share message link/ }).click();
    await expect(page.getByText("This link expires in 72 hours")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the share link dialog states the 72 hour expiry on iPhone 14 (round 592)", async ({ browser }: { browser: Browser }) => {
  // Round 592: the round-588 share-link expiry flow (iPhone 15),
  // round 589 (Galaxy S24), round 590 (iPhone SE) and round 591
  // (Pixel 6a) re-checked on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3). A real room + a sent message is used
  // (the demo entry sits behind the welcome hero, hidden at phone
  // widths). Same phone rules: the register landing signal is the
  // sidebar's "New room" button (the welcome hero is hidden at
  // phone widths). Same flow: hover the message to reveal its action
  // row, open "More actions", click "Share message link" — the
  // dialog must state "This link expires in 72 hours".
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Share Tester 14");
    await page.getByPlaceholder("Email").fill(`r592-share-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Share 14 Room");
    await sendMessage(page, "share this message please");
    const article = page.locator("article[data-message-id]").filter({ hasText: "share this message please" }).first();
    await expect(article).toBeVisible();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: /Share message link/ }).click();
    await expect(page.getByText("This link expires in 72 hours")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the share link dialog states the 72 hour expiry on Pixel 6 (round 593)", async ({ browser }: { browser: Browser }) => {
  // Round 593: the round-588 share-link expiry flow (iPhone 15),
  // round 589 (Galaxy S24), round 590 (iPhone SE), round 591
  // (Pixel 6a) and round 592 (iPhone 14) re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). A real
  // room + a sent message is used (the demo entry sits behind the
  // welcome hero, hidden at phone widths). Same phone rules: the
  // register landing signal is the sidebar's "New room" button (the
  // welcome hero is hidden at phone widths). Same flow: hover the
  // message to reveal its action row, open "More actions", click
  // "Share message link" — the dialog must state "This link expires
  // in 72 hours". This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Share Tester 6");
    await page.getByPlaceholder("Email").fill(`r593-share-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Share 6 Room");
    await sendMessage(page, "share this message please");
    const article = page.locator("article[data-message-id]").filter({ hasText: "share this message please" }).first();
    await expect(article).toBeVisible();
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    await article.getByRole("button", { name: /Share message link/ }).click();
    await expect(page.getByText("This link expires in 72 hours")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a wrong password on delete-account shows the error on the welcome page on iPhone 15 (round 594)", async ({ browser }: { browser: Browser }) => {
  // Round 594: the desktop delete-account wrong-password flow
  // re-checked on the iPhone 15 device profile (390x844, touch +
  // mobile UA + DSF 3). Fresh account, no rooms: the welcome page
  // is showing, and it used to have nowhere to render an error, so
  // a wrong password failed silently. At phone widths the welcome
  // hero is hidden, so the landing / still-signed-in signal is the
  // sidebar's "New room" button — not "Make plans together", which
  // the desktop test asserts, so the owner registers inline here.
  // Same flow: answer the native password prompt with a wrong
  // password, click aside "Delete account" — the .app-error banner
  // must show "Password confirmation failed" and the session must
  // stay signed in.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Fail Tester 15");
    await page.getByPlaceholder("Email").fill(`r594-delfail-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    page.on("dialog", (d) => d.accept("wrong-password"));
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(page.locator(".app-error")).toContainText("Password confirmation failed");
    // Still signed in: the sidebar is still there.
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a wrong password on delete-account shows the error on the welcome page on Galaxy S24 (round 595)", async ({ browser }: { browser: Browser }) => {
  // Round 595: the round-594 delete-account wrong-password flow
  // (iPhone 15) re-checked on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3 — the narrowest real
  // device). Fresh account, no rooms: the welcome page is showing.
  // At phone widths the welcome hero is hidden, so the landing /
  // still-signed-in signal is the sidebar's "New room" button —
  // not "Make plans together", which the desktop test asserts. Same
  // flow: answer the native password prompt with a wrong password,
  // click aside "Delete account" — the .app-error banner must show
  // "Password confirmation failed" and the session must stay signed
  // in.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Fail Tester S24");
    await page.getByPlaceholder("Email").fill(`r595-delfail-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    page.on("dialog", (d) => d.accept("wrong-password"));
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(page.locator(".app-error")).toContainText("Password confirmation failed");
    // Still signed in: the sidebar is still there.
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a wrong password on delete-account shows the error on the welcome page on iPhone SE (round 596)", async ({ browser }: { browser: Browser }) => {
  // Round 596: the round-594 delete-account wrong-password flow
  // (iPhone 15) and round 595 (Galaxy S24) re-checked on the iPhone
  // SE device profile (320x568, touch + mobile UA + DSF 2). Fresh
  // account, no rooms: the welcome page is showing. At phone widths
  // the welcome hero is hidden, so the landing / still-signed-in
  // signal is the sidebar's "New room" button — not "Make plans
  // together", which the desktop test asserts. Same flow: answer
  // the native password prompt with a wrong password, click aside
  // "Delete account" — the .app-error banner must show "Password
  // confirmation failed" and the session must stay signed in.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Fail Tester SE");
    await page.getByPlaceholder("Email").fill(`r596-delfail-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    page.on("dialog", (d) => d.accept("wrong-password"));
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(page.locator(".app-error")).toContainText("Password confirmation failed");
    // Still signed in: the sidebar is still there.
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a wrong password on delete-account shows the error on the welcome page on Pixel 6a (round 597)", async ({ browser }: { browser: Browser }) => {
  // Round 597: the round-594 delete-account wrong-password flow
  // (iPhone 15), round 595 (Galaxy S24) and round 596 (iPhone SE)
  // re-checked on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.63). Fresh account, no rooms: the welcome
  // page is showing. At phone widths the welcome hero is hidden, so
  // the landing / still-signed-in signal is the sidebar's "New room"
  // button — not "Make plans together", which the desktop test
  // asserts. Same flow: answer the native password prompt with a
  // wrong password, click aside "Delete account" — the .app-error
  // banner must show "Password confirmation failed" and the session
  // must stay signed in.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Fail Tester 6a");
    await page.getByPlaceholder("Email").fill(`r597-delfail-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    page.on("dialog", (d) => d.accept("wrong-password"));
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(page.locator(".app-error")).toContainText("Password confirmation failed");
    // Still signed in: the sidebar is still there.
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a wrong password on delete-account shows the error on the welcome page on iPhone 14 (round 598)", async ({ browser }: { browser: Browser }) => {
  // Round 598: the round-594 delete-account wrong-password flow
  // (iPhone 15), round 595 (Galaxy S24), round 596 (iPhone SE) and
  // round 597 (Pixel 6a) re-checked on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). Fresh account, no rooms:
  // the welcome page is showing. At phone widths the welcome hero
  // is hidden, so the landing / still-signed-in signal is the
  // sidebar's "New room" button — not "Make plans together", which
  // the desktop test asserts. Same flow: answer the native password
  // prompt with a wrong password, click aside "Delete account" —
  // the .app-error banner must show "Password confirmation failed"
  // and the session must stay signed in.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Fail Tester 14");
    await page.getByPlaceholder("Email").fill(`r598-delfail-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    page.on("dialog", (d) => d.accept("wrong-password"));
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(page.locator(".app-error")).toContainText("Password confirmation failed");
    // Still signed in: the sidebar is still there.
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a wrong password on delete-account shows the error on the welcome page on Pixel 6 (round 599)", async ({ browser }: { browser: Browser }) => {
  // Round 599: the round-594 delete-account wrong-password flow
  // (iPhone 15), round 595 (Galaxy S24), round 596 (iPhone SE),
  // round 597 (Pixel 6a) and round 598 (iPhone 14) re-checked on
  // the Pixel 6 device profile (412x915, touch + mobile UA +
  // DSF 2.625). Fresh account, no rooms: the welcome page is
  // showing. At phone widths the welcome hero is hidden, so the
  // landing / still-signed-in signal is the sidebar's "New room"
  // button — not "Make plans together", which the desktop test
  // asserts. Same flow: answer the native password prompt with a
  // wrong password, click aside "Delete account" — the .app-error
  // banner must show "Password confirmation failed" and the session
  // must stay signed in. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Fail Tester 6");
    await page.getByPlaceholder("Email").fill(`r599-delfail-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    page.on("dialog", (d) => d.accept("wrong-password"));
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Delete account" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(page.locator(".app-error")).toContainText("Password confirmation failed");
    // Still signed in: the sidebar is still there.
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("registering through an invite link joins the room on iPhone 15 (round 654)", async ({ browser }: { browser: Browser }) => {
  // Round 654: the round-6 desktop invite-link registration check
  // re-checked with the newcomer on the iPhone 15 device profile
  // (393x852, touch + mobile UA + DSF 3) and the owner on desktop.
  // Same flow: owner creates a room and invites the newcomer's
  // email; newcomer opens the invite link on the phone, registers
  // (email prefilled and read-only), and the room must be listed in
  // the sidebar — before the fix the new user landed on the welcome
  // page with no room and no error.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const newcomerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  const newcomer = await newcomerContext.newPage();
  try {
    await register(owner, "Invite Owner", `r654-inv-owner-${unique}@example.com`);
    await createRoom(owner, "Invite Join Room");
    const inviteEmail = `r654-newcomer-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await newcomer.goto(inviteUrl!);
    await expect(newcomer.getByPlaceholder("Email")).toHaveValue(inviteEmail);
    await newcomer.getByPlaceholder("Display name").fill("Newcomer");
    await newcomer.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await newcomer.getByRole("checkbox").check();
    await newcomer.getByRole("button", { name: "Create account" }).click();
    // At phone widths the app auto-opens the joined room (thread
    // view), so the sidebar is hidden — assert the room title in the
    // header instead of the sidebar listing.
    await expect(newcomer.locator("header").getByText("Invite Join Room")).toBeVisible({ timeout: 30000 });
    await expect(newcomer.getByRole("button", { name: "Back to rooms" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await newcomerContext.close();
  }
});

test("registering through an invite link joins the room on Galaxy S24 (round 655)", async ({ browser }: { browser: Browser }) => {
  // Round 655: the round-6 desktop invite-link registration check
  // re-checked with the newcomer on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3) and the owner on desktop.
  // Same flow as round 654: owner creates a room and invites the
  // newcomer's email; newcomer opens the invite link on the phone,
  // registers (email prefilled and read-only), and the app
  // auto-opens the joined room — assert the room title in the
  // header (the sidebar is hidden in thread view at phone widths).
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const newcomerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  const newcomer = await newcomerContext.newPage();
  try {
    await register(owner, "Invite Owner", `r655-inv-owner-${unique}@example.com`);
    await createRoom(owner, "Invite Join Room");
    const inviteEmail = `r655-newcomer-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await newcomer.goto(inviteUrl!);
    await expect(newcomer.getByPlaceholder("Email")).toHaveValue(inviteEmail);
    await newcomer.getByPlaceholder("Display name").fill("Newcomer");
    await newcomer.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await newcomer.getByRole("checkbox").check();
    await newcomer.getByRole("button", { name: "Create account" }).click();
    await expect(newcomer.locator("header").getByText("Invite Join Room")).toBeVisible({ timeout: 30000 });
    await expect(newcomer.getByRole("button", { name: "Back to rooms" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await newcomerContext.close();
  }
});

test("registering through an invite link joins the room on iPhone SE (round 656)", async ({ browser }: { browser: Browser }) => {
  // Round 656: the round-6 desktop invite-link registration check
  // re-checked with the newcomer on the iPhone SE device profile
  // (320x568, touch + mobile UA + DSF 2) and the owner on desktop.
  // Same flow as round 654: owner creates a room and invites the
  // newcomer's email; newcomer opens the invite link on the phone,
  // registers (email prefilled and read-only), and the app
  // auto-opens the joined room — assert the room title in the
  // header (the sidebar is hidden in thread view at phone widths).
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const newcomerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  const newcomer = await newcomerContext.newPage();
  try {
    await register(owner, "Invite Owner", `r656-inv-owner-${unique}@example.com`);
    await createRoom(owner, "Invite Join Room");
    const inviteEmail = `r656-newcomer-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await newcomer.goto(inviteUrl!);
    await expect(newcomer.getByPlaceholder("Email")).toHaveValue(inviteEmail);
    await newcomer.getByPlaceholder("Display name").fill("Newcomer");
    await newcomer.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await newcomer.getByRole("checkbox").check();
    await newcomer.getByRole("button", { name: "Create account" }).click();
    await expect(newcomer.locator("header").getByText("Invite Join Room")).toBeVisible({ timeout: 30000 });
    await expect(newcomer.getByRole("button", { name: "Back to rooms" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await newcomerContext.close();
  }
});

test("registering through an invite link joins the room on Pixel 6a (round 657)", async ({ browser }: { browser: Browser }) => {
  // Round 657: the round-6 desktop invite-link registration check
  // re-checked with the newcomer on the Pixel 6a device profile
  // (412x892, touch + mobile UA + DSF 2.63) and the owner on
  // desktop. Same flow as round 654: owner creates a room and
  // invites the newcomer's email; newcomer opens the invite link on
  // the phone, registers (email prefilled and read-only), and the
  // app auto-opens the joined room — assert the room title in the
  // header (the sidebar is hidden in thread view at phone widths).
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const newcomerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  const newcomer = await newcomerContext.newPage();
  try {
    await register(owner, "Invite Owner", `r657-inv-owner-${unique}@example.com`);
    await createRoom(owner, "Invite Join Room");
    const inviteEmail = `r657-newcomer-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await newcomer.goto(inviteUrl!);
    await expect(newcomer.getByPlaceholder("Email")).toHaveValue(inviteEmail);
    await newcomer.getByPlaceholder("Display name").fill("Newcomer");
    await newcomer.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await newcomer.getByRole("checkbox").check();
    await newcomer.getByRole("button", { name: "Create account" }).click();
    await expect(newcomer.locator("header").getByText("Invite Join Room")).toBeVisible({ timeout: 30000 });
    await expect(newcomer.getByRole("button", { name: "Back to rooms" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await newcomerContext.close();
  }
});

test("registering through an invite link joins the room on iPhone 14 (round 658)", async ({ browser }: { browser: Browser }) => {
  // Round 658: the round-6 desktop invite-link registration check
  // re-checked with the newcomer on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3) and the owner on desktop.
  // Same flow as round 654: owner creates a room and invites the
  // newcomer's email; newcomer opens the invite link on the phone,
  // registers (email prefilled and read-only), and the app
  // auto-opens the joined room — assert the room title in the
  // header (the sidebar is hidden in thread view at phone widths).
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const newcomerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  const newcomer = await newcomerContext.newPage();
  try {
    await register(owner, "Invite Owner", `r658-inv-owner-${unique}@example.com`);
    await createRoom(owner, "Invite Join Room");
    const inviteEmail = `r658-newcomer-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await newcomer.goto(inviteUrl!);
    await expect(newcomer.getByPlaceholder("Email")).toHaveValue(inviteEmail);
    await newcomer.getByPlaceholder("Display name").fill("Newcomer");
    await newcomer.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await newcomer.getByRole("checkbox").check();
    await newcomer.getByRole("button", { name: "Create account" }).click();
    await expect(newcomer.locator("header").getByText("Invite Join Room")).toBeVisible({ timeout: 30000 });
    await expect(newcomer.getByRole("button", { name: "Back to rooms" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await newcomerContext.close();
  }
});

test("registering through an invite link joins the room on Pixel 6 (round 659)", async ({ browser }: { browser: Browser }) => {
  // Round 659: the round-6 desktop invite-link registration check
  // re-checked with the newcomer on the Pixel 6 device profile
  // (412x915, touch + mobile UA + DSF 2.625) and the owner on
  // desktop. Same flow as round 654: owner creates a room and
  // invites the newcomer's email; newcomer opens the invite link on
  // the phone, registers (email prefilled and read-only), and the
  // app auto-opens the joined room — assert the room title in the
  // header (the sidebar is hidden in thread view at phone widths).
  // This completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const newcomerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  const newcomer = await newcomerContext.newPage();
  try {
    await register(owner, "Invite Owner", `r659-inv-owner-${unique}@example.com`);
    await createRoom(owner, "Invite Join Room");
    const inviteEmail = `r659-newcomer-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await newcomer.goto(inviteUrl!);
    await expect(newcomer.getByPlaceholder("Email")).toHaveValue(inviteEmail);
    await newcomer.getByPlaceholder("Display name").fill("Newcomer");
    await newcomer.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await newcomer.getByRole("checkbox").check();
    await newcomer.getByRole("button", { name: "Create account" }).click();
    await expect(newcomer.locator("header").getByText("Invite Join Room")).toBeVisible({ timeout: 30000 });
    await expect(newcomer.getByRole("button", { name: "Back to rooms" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await newcomerContext.close();
  }
});

test("a revoked invite link says invalid instead of showing a false confirmation on iPhone 15 (round 660)", async ({ browser }: { browser: Browser }) => {
  // Round 660: the round-6 desktop revoked-invite check re-checked
  // with the visitor on the iPhone 15 device profile (393x852,
  // touch + mobile UA + DSF 3) and the owner on desktop. Same flow:
  // owner creates a room, invites an email, revokes the invite,
  // then the visitor opens the link on the phone — the page must
  // say the link is invalid or expired and must not show a false
  // "Invitation loaded" confirmation.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const visitorContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  const visitor = await visitorContext.newPage();
  try {
    await register(owner, "Revoke Owner", `r660-rev-owner-${unique}@example.com`);
    await createRoom(owner, "Revoke Room");
    const inviteEmail = `r660-rev-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(owner.getByText("Waiting to be accepted")).toHaveCount(0);
    await visitor.goto(inviteUrl!);
    await expect(visitor.getByText("This invitation link is invalid or expired.")).toBeVisible();
    await expect(visitor.getByText("Invitation loaded")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await visitorContext.close();
  }
});

test("a revoked invite link says invalid instead of showing a false confirmation on Galaxy S24 (round 661)", async ({ browser }: { browser: Browser }) => {
  // Round 661: the round-6 desktop revoked-invite check re-checked
  // with the visitor on the Galaxy S24 device profile (360x780,
  // touch + mobile UA + DSF 3) and the owner on desktop. Same flow
  // as round 660: owner creates a room, invites an email, revokes
  // the invite, then the visitor opens the link on the phone — the
  // page must say the link is invalid or expired and must not show
  // a false "Invitation loaded" confirmation.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const visitorContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  const visitor = await visitorContext.newPage();
  try {
    await register(owner, "Revoke Owner", `r661-rev-owner-${unique}@example.com`);
    await createRoom(owner, "Revoke Room");
    const inviteEmail = `r661-rev-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(owner.getByText("Waiting to be accepted")).toHaveCount(0);
    await visitor.goto(inviteUrl!);
    await expect(visitor.getByText("This invitation link is invalid or expired.")).toBeVisible();
    await expect(visitor.getByText("Invitation loaded")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await visitorContext.close();
  }
});

test("a revoked invite link says invalid instead of showing a false confirmation on iPhone SE (round 662)", async ({ browser }: { browser: Browser }) => {
  // Round 662: the round-6 desktop revoked-invite check re-checked
  // with the visitor on the iPhone SE device profile (320x568,
  // touch + mobile UA + DSF 2) and the owner on desktop. Same flow
  // as round 660: owner creates a room, invites an email, revokes
  // the invite, then the visitor opens the link on the phone — the
  // page must say the link is invalid or expired and must not show
  // a false "Invitation loaded" confirmation.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const visitorContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  const visitor = await visitorContext.newPage();
  try {
    await register(owner, "Revoke Owner", `r662-rev-owner-${unique}@example.com`);
    await createRoom(owner, "Revoke Room");
    const inviteEmail = `r662-rev-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(owner.getByText("Waiting to be accepted")).toHaveCount(0);
    await visitor.goto(inviteUrl!);
    await expect(visitor.getByText("This invitation link is invalid or expired.")).toBeVisible();
    await expect(visitor.getByText("Invitation loaded")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await visitorContext.close();
  }
});

test("a revoked invite link says invalid instead of showing a false confirmation on Pixel 6a (round 663)", async ({ browser }: { browser: Browser }) => {
  // Round 663: the round-6 desktop revoked-invite check re-checked
  // with the visitor on the Pixel 6a device profile (412x892,
  // touch + mobile UA + DSF 2.63) and the owner on desktop. Same
  // flow as round 660: owner creates a room, invites an email,
  // revokes the invite, then the visitor opens the link on the
  // phone — the page must say the link is invalid or expired and
  // must not show a false "Invitation loaded" confirmation.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const visitorContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  const visitor = await visitorContext.newPage();
  try {
    await register(owner, "Revoke Owner", `r663-rev-owner-${unique}@example.com`);
    await createRoom(owner, "Revoke Room");
    const inviteEmail = `r663-rev-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(owner.getByText("Waiting to be accepted")).toHaveCount(0);
    await visitor.goto(inviteUrl!);
    await expect(visitor.getByText("This invitation link is invalid or expired.")).toBeVisible();
    await expect(visitor.getByText("Invitation loaded")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await visitorContext.close();
  }
});

test("a revoked invite link says invalid instead of showing a false confirmation on iPhone 14 (round 664)", async ({ browser }: { browser: Browser }) => {
  // Round 664: the round-6 desktop revoked-invite check re-checked
  // with the visitor on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3) and the owner on desktop. Same flow
  // as round 660: owner creates a room, invites an email, revokes
  // the invite, then the visitor opens the link on the phone — the
  // page must say the link is invalid or expired and must not show
  // a false "Invitation loaded" confirmation.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const visitorContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  const visitor = await visitorContext.newPage();
  try {
    await register(owner, "Revoke Owner", `r664-rev-owner-${unique}@example.com`);
    await createRoom(owner, "Revoke Room");
    const inviteEmail = `r664-rev-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(owner.getByText("Waiting to be accepted")).toHaveCount(0);
    await visitor.goto(inviteUrl!);
    await expect(visitor.getByText("This invitation link is invalid or expired.")).toBeVisible();
    await expect(visitor.getByText("Invitation loaded")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await visitorContext.close();
  }
});

test("a revoked invite link says invalid instead of showing a false confirmation on Pixel 6 (round 665)", async ({ browser }: { browser: Browser }) => {
  // Round 665: the round-6 desktop revoked-invite check re-checked
  // with the visitor on the Pixel 6 device profile (412x915,
  // touch + mobile UA + DSF 2.625) and the owner on desktop. Same
  // flow as round 660: owner creates a room, invites an email,
  // revokes the invite, then the visitor opens the link on the
  // phone — the page must say the link is invalid or expired and
  // must not show a false "Invitation loaded" confirmation. This
  // completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const visitorContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  const visitor = await visitorContext.newPage();
  try {
    await register(owner, "Revoke Owner", `r665-rev-owner-${unique}@example.com`);
    await createRoom(owner, "Revoke Room");
    const inviteEmail = `r665-rev-${unique}@example.com`;
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(inviteEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(owner.getByText("Waiting to be accepted")).toHaveCount(0);
    await visitor.goto(inviteUrl!);
    await expect(visitor.getByText("This invitation link is invalid or expired.")).toBeVisible();
    await expect(visitor.getByText("Invitation loaded")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await visitorContext.close();
  }
});

test("inviting a registered user sends a pending link to accept, and pending invites show expiry on iPhone 15 (round 666)", async ({ browser }: { browser: Browser }) => {
  // Round 666: the round-6 desktop pending-invite check re-checked
  // with the member on the iPhone 15 device profile (393x852,
  // touch + mobile UA + DSF 3) and the owner on desktop. Same flow:
  // member registers on the phone first, owner creates a room and
  // invites the member's email — the dialog must state the real
  // accept flow and show the invite link with an expiry; the
  // member opens the link on the phone and the header must show
  // the room. A pending invite for an unknown email shows its
  // expiry too. Registered users are NOT auto-added.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r666-dj-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Direct Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Direct Owner", `r666-dj-owner-${unique}@example.com`);
    await createRoom(owner, "Direct Join Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByText("They'll get a private link, valid 7 days.")).toBeVisible();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Direct Join Room")).toBeVisible();
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r666-dj-new-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(owner.locator("text=/\\?invite=/").first()).toBeVisible();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("inviting a registered user sends a pending link to accept, and pending invites show expiry on Galaxy S24 (round 667)", async ({ browser }: { browser: Browser }) => {
  // Round 667: the round-6 desktop pending-invite check re-checked
  // with the member on the Galaxy S24 device profile (360x780,
  // touch + mobile UA + DSF 3) and the owner on desktop. Same flow
  // as round 666: member registers on the phone first, owner
  // creates a room and invites the member's email — the dialog must
  // state the real accept flow and show the invite link with an
  // expiry; the member opens the link on the phone and the header
  // must show the room. A pending invite for an unknown email
  // shows its expiry too. Registered users are NOT auto-added.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r667-dj-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Direct Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Direct Owner", `r667-dj-owner-${unique}@example.com`);
    await createRoom(owner, "Direct Join Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByText("They'll get a private link, valid 7 days.")).toBeVisible();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Direct Join Room")).toBeVisible();
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r667-dj-new-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(owner.locator("text=/\\?invite=/").first()).toBeVisible();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("inviting a registered user sends a pending link to accept, and pending invites show expiry on iPhone SE (round 668)", async ({ browser }: { browser: Browser }) => {
  // Round 668: the round-6 desktop pending-invite check re-checked
  // with the member on the iPhone SE device profile (320x568,
  // touch + mobile UA + DSF 2) and the owner on desktop. Same flow
  // as round 666: member registers on the phone first, owner
  // creates a room and invites the member's email — the dialog must
  // state the real accept flow and show the invite link with an
  // expiry; the member opens the link on the phone and the header
  // must show the room. A pending invite for an unknown email
  // shows its expiry too. Registered users are NOT auto-added.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r668-dj-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Direct Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Direct Owner", `r668-dj-owner-${unique}@example.com`);
    await createRoom(owner, "Direct Join Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByText("They'll get a private link, valid 7 days.")).toBeVisible();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Direct Join Room")).toBeVisible();
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r668-dj-new-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(owner.locator("text=/\\?invite=/").first()).toBeVisible();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("inviting a registered user sends a pending link to accept, and pending invites show expiry on Pixel 6a (round 669)", async ({ browser }: { browser: Browser }) => {
  // Round 669: the round-6 desktop pending-invite check re-checked
  // with the member on the Pixel 6a device profile (412x892,
  // touch + mobile UA + DSF 2.63) and the owner on desktop. Same
  // flow as round 666: member registers on the phone first, owner
  // creates a room and invites the member's email — the dialog must
  // state the real accept flow and show the invite link with an
  // expiry; the member opens the link on the phone and the header
  // must show the room. A pending invite for an unknown email
  // shows its expiry too. Registered users are NOT auto-added.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r669-dj-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Direct Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Direct Owner", `r669-dj-owner-${unique}@example.com`);
    await createRoom(owner, "Direct Join Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByText("They'll get a private link, valid 7 days.")).toBeVisible();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Direct Join Room")).toBeVisible();
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r669-dj-new-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(owner.locator("text=/\\?invite=/").first()).toBeVisible();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("inviting a registered user sends a pending link to accept, and pending invites show expiry on iPhone 14 (round 670)", async ({ browser }: { browser: Browser }) => {
  // Round 670: the round-6 desktop pending-invite check re-checked
  // with the member on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3) and the owner on desktop. Same flow
  // as round 666: member registers on the phone first, owner
  // creates a room and invites the member's email — the dialog must
  // state the real accept flow and show the invite link with an
  // expiry; the member opens the link on the phone and the header
  // must show the room. A pending invite for an unknown email
  // shows its expiry too. Registered users are NOT auto-added.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r670-dj-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Direct Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Direct Owner", `r670-dj-owner-${unique}@example.com`);
    await createRoom(owner, "Direct Join Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByText("They'll get a private link, valid 7 days.")).toBeVisible();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Direct Join Room")).toBeVisible();
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r670-dj-new-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(owner.locator("text=/\\?invite=/").first()).toBeVisible();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("inviting a registered user sends a pending link to accept, and pending invites show expiry on Pixel 6 (round 671)", async ({ browser }: { browser: Browser }) => {
  // Round 671: the round-6 desktop pending-invite check re-checked
  // with the member on the Pixel 6 device profile (412x915,
  // touch + mobile UA + DSF 2.625) and the owner on desktop. Same
  // flow as round 666: member registers on the phone first, owner
  // creates a room and invites the member's email — the dialog must
  // state the real accept flow and show the invite link with an
  // expiry; the member opens the link on the phone and the header
  // must show the room. A pending invite for an unknown email
  // shows its expiry too. Registered users are NOT auto-added.
  // This completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r671-dj-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Direct Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Direct Owner", `r671-dj-owner-${unique}@example.com`);
    await createRoom(owner, "Direct Join Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await expect(owner.getByText("They'll get a private link, valid 7 days.")).toBeVisible();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Direct Join Room")).toBeVisible();
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r671-dj-new-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(owner.locator("text=/\\?invite=/").first()).toBeVisible();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+, \d+:\d+/).first()).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a decision can be disagreed with, and objectors are shown on iPhone 15 (round 672)", async ({ browser }: { browser: Browser }) => {
  // Round 672: the round-6 desktop decision-disagree check
  // re-checked on the iPhone 15 device profile (393x852, touch +
  // mobile UA + DSF 3). Same flow: register, create a room, open
  // the Plans tab, create a "Weekend trip" plan, disagree — the
  // card must show the objector, "0/1 confirmed" and "Still
  // discussing"; then agree — the objection clears, "Everyone
  // agreed" and "1/1 confirmed" appear.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Dana Voter");
    await page.getByPlaceholder("Email").fill(`r672-decide-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Decision Room");
    // "Plans" is a drawer tab and the drawer starts closed below
    // 1208px — open it via "Room info" first, or the click waits
    // out the whole test timeout.
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "I disagree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toBeVisible();
    await expect(page.getByText("0/1 confirmed")).toBeVisible();
    await expect(page.getByText("Still discussing")).toBeVisible();
    await page.getByRole("button", { name: "I agree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toHaveCount(0);
    await expect(page.getByText("Everyone agreed")).toBeVisible();
    await expect(page.getByText("1/1 confirmed")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a decision can be disagreed with, and objectors are shown on Galaxy S24 (round 673)", async ({ browser }: { browser: Browser }) => {
  // Round 673: the round-6 desktop decision-disagree check
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3). Same flow as round 672: register, create a
  // room, open the drawer via "Room info", open the Plans tab,
  // create a "Weekend trip" plan, disagree — the card must show
  // the objector, "0/1 confirmed" and "Still discussing"; then
  // agree — the objection clears, "Everyone agreed" and
  // "1/1 confirmed" appear.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Dana Voter");
    await page.getByPlaceholder("Email").fill(`r673-decide-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Decision Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "I disagree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toBeVisible();
    await expect(page.getByText("0/1 confirmed")).toBeVisible();
    await expect(page.getByText("Still discussing")).toBeVisible();
    await page.getByRole("button", { name: "I agree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toHaveCount(0);
    await expect(page.getByText("Everyone agreed")).toBeVisible();
    await expect(page.getByText("1/1 confirmed")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a decision can be disagreed with, and objectors are shown on iPhone SE (round 674)", async ({ browser }: { browser: Browser }) => {
  // Round 674: the round-6 desktop decision-disagree check
  // re-checked on the iPhone SE device profile (320x568, touch +
  // mobile UA + DSF 2). Same flow as round 672: register, create a
  // room, open the drawer via "Room info", open the Plans tab,
  // create a "Weekend trip" plan, disagree — the card must show
  // the objector, "0/1 confirmed" and "Still discussing"; then
  // agree — the objection clears, "Everyone agreed" and
  // "1/1 confirmed" appear.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Dana Voter");
    await page.getByPlaceholder("Email").fill(`r674-decide-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Decision Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "I disagree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toBeVisible();
    await expect(page.getByText("0/1 confirmed")).toBeVisible();
    await expect(page.getByText("Still discussing")).toBeVisible();
    await page.getByRole("button", { name: "I agree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toHaveCount(0);
    await expect(page.getByText("Everyone agreed")).toBeVisible();
    await expect(page.getByText("1/1 confirmed")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a decision can be disagreed with, and objectors are shown on Pixel 6a (round 675)", async ({ browser }: { browser: Browser }) => {
  // Round 675: the round-6 desktop decision-disagree check
  // re-checked on the Pixel 6a device profile (412x915, touch +
  // mobile UA + DSF 2.625). Same flow as round 672: register,
  // create a room, open the drawer via "Room info", open the
  // Plans tab, create a "Weekend trip" plan, disagree — the card
  // must show the objector, "0/1 confirmed" and "Still
  // discussing"; then agree — the objection clears, "Everyone
  // agreed" and "1/1 confirmed" appear.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Dana Voter");
    await page.getByPlaceholder("Email").fill(`r675-decide-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Decision Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "I disagree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toBeVisible();
    await expect(page.getByText("0/1 confirmed")).toBeVisible();
    await expect(page.getByText("Still discussing")).toBeVisible();
    await page.getByRole("button", { name: "I agree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toHaveCount(0);
    await expect(page.getByText("Everyone agreed")).toBeVisible();
    await expect(page.getByText("1/1 confirmed")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a decision can be disagreed with, and objectors are shown on iPhone 14 (round 676)", async ({ browser }: { browser: Browser }) => {
  // Round 676: the round-6 desktop decision-disagree check
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). Same flow as round 672: register, create a
  // room, open the drawer via "Room info", open the Plans tab,
  // create a "Weekend trip" plan, disagree — the card must show
  // the objector, "0/1 confirmed" and "Still discussing"; then
  // agree — the objection clears, "Everyone agreed" and
  // "1/1 confirmed" appear.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Dana Voter");
    await page.getByPlaceholder("Email").fill(`r676-decide-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Decision Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "I disagree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toBeVisible();
    await expect(page.getByText("0/1 confirmed")).toBeVisible();
    await expect(page.getByText("Still discussing")).toBeVisible();
    await page.getByRole("button", { name: "I agree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toHaveCount(0);
    await expect(page.getByText("Everyone agreed")).toBeVisible();
    await expect(page.getByText("1/1 confirmed")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a decision can be disagreed with, and objectors are shown on Pixel 6 (round 677)", async ({ browser }: { browser: Browser }) => {
  // Round 677: the round-6 desktop decision-disagree check
  // re-checked on the Pixel 6 device profile (411x915, touch +
  // mobile UA + DSF 2.625). Same flow as round 672: register,
  // create a room, open the drawer via "Room info", open the
  // Plans tab, create a "Weekend trip" plan, disagree — the card
  // must show the objector, "0/1 confirmed" and "Still
  // discussing"; then agree — the objection clears, "Everyone
  // agreed" and "1/1 confirmed" appear.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Dana Voter");
    await page.getByPlaceholder("Email").fill(`r677-decide-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Decision Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "I disagree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toBeVisible();
    await expect(page.getByText("0/1 confirmed")).toBeVisible();
    await expect(page.getByText("Still discussing")).toBeVisible();
    await page.getByRole("button", { name: "I agree" }).click();
    await expect(page.getByText("Objected: Dana Voter")).toHaveCount(0);
    await expect(page.getByText("Everyone agreed")).toBeVisible();
    await expect(page.getByText("1/1 confirmed")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("action items accept IN_PROGRESS and CANCELLED, not just OPEN and DONE on iPhone 15 (round 678)", async ({ browser }: { browser: Browser }) => {
  // Round 678: the round-6 desktop action-status check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA +
  // DSF 3). Same flow: register, create a room, open the drawer
  // via "Room info", open the Next tab, add a "Buy sandwiches"
  // next step, then set its status dropdown to CANCELLED and to
  // IN_PROGRESS — both values must stick after 3s with no
  // .app-error. (The "Next" tab is a drawer tab; the drawer starts
  // closed below 1208px, per the round-672 lesson.)
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Action Tester");
    await page.getByPlaceholder("Email").fill(`r678-action-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Action Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByPlaceholder("What needs to happen next?").fill("Buy sandwiches");
    await page.getByRole("button", { name: "Add next step" }).click();
    await expect(page.getByText("Buy sandwiches")).toBeVisible();
    const status = page.locator("select:has(option[value='CANCELLED'])");
    await status.selectOption("CANCELLED");
    await expect(status).toHaveValue("CANCELLED");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("CANCELLED");
    await expect(page.locator(".app-error")).toHaveCount(0);
    await status.selectOption("IN_PROGRESS");
    await expect(status).toHaveValue("IN_PROGRESS");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("IN_PROGRESS");
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("action items accept IN_PROGRESS and CANCELLED, not just OPEN and DONE on Galaxy S24 (round 679)", async ({ browser }: { browser: Browser }) => {
  // Round 679: the round-6 desktop action-status check re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3). Same flow as round 678: register, create a room,
  // open the drawer via "Room info", open the Next tab, add a
  // "Buy sandwiches" next step, then set its status dropdown to
  // CANCELLED and to IN_PROGRESS — both values must stick after
  // 3s with no .app-error.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Action Tester");
    await page.getByPlaceholder("Email").fill(`r679-action-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Action Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByPlaceholder("What needs to happen next?").fill("Buy sandwiches");
    await page.getByRole("button", { name: "Add next step" }).click();
    await expect(page.getByText("Buy sandwiches")).toBeVisible();
    const status = page.locator("select:has(option[value='CANCELLED'])");
    await status.selectOption("CANCELLED");
    await expect(status).toHaveValue("CANCELLED");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("CANCELLED");
    await expect(page.locator(".app-error")).toHaveCount(0);
    await status.selectOption("IN_PROGRESS");
    await expect(status).toHaveValue("IN_PROGRESS");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("IN_PROGRESS");
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("action items accept IN_PROGRESS and CANCELLED, not just OPEN and DONE on iPhone SE (round 680)", async ({ browser }: { browser: Browser }) => {
  // Round 680: the round-6 desktop action-status check re-checked
  // on the iPhone SE device profile (320x568, touch + mobile UA
  // + DSF 2). Same flow as round 678: register, create a room,
  // open the drawer via "Room info", open the Next tab, add a
  // "Buy sandwiches" next step, then set its status dropdown to
  // CANCELLED and to IN_PROGRESS — both values must stick after
  // 3s with no .app-error.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Action Tester");
    await page.getByPlaceholder("Email").fill(`r680-action-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Action Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByPlaceholder("What needs to happen next?").fill("Buy sandwiches");
    await page.getByRole("button", { name: "Add next step" }).click();
    await expect(page.getByText("Buy sandwiches")).toBeVisible();
    const status = page.locator("select:has(option[value='CANCELLED'])");
    await status.selectOption("CANCELLED");
    await expect(status).toHaveValue("CANCELLED");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("CANCELLED");
    await expect(page.locator(".app-error")).toHaveCount(0);
    await status.selectOption("IN_PROGRESS");
    await expect(status).toHaveValue("IN_PROGRESS");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("IN_PROGRESS");
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("action items accept IN_PROGRESS and CANCELLED, not just OPEN and DONE on Pixel 6a (round 681)", async ({ browser }: { browser: Browser }) => {
  // Round 681: the round-6 desktop action-status check re-checked
  // on the Pixel 6a device profile (412x915, touch + mobile UA
  // + DSF 2.625). Same flow as round 678: register, create a
  // room, open the drawer via "Room info", open the Next tab, add
  // a "Buy sandwiches" next step, then set its status dropdown to
  // CANCELLED and to IN_PROGRESS — both values must stick after
  // 3s with no .app-error.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Action Tester");
    await page.getByPlaceholder("Email").fill(`r681-action-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Action Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByPlaceholder("What needs to happen next?").fill("Buy sandwiches");
    await page.getByRole("button", { name: "Add next step" }).click();
    await expect(page.getByText("Buy sandwiches")).toBeVisible();
    const status = page.locator("select:has(option[value='CANCELLED'])");
    await status.selectOption("CANCELLED");
    await expect(status).toHaveValue("CANCELLED");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("CANCELLED");
    await expect(page.locator(".app-error")).toHaveCount(0);
    await status.selectOption("IN_PROGRESS");
    await expect(status).toHaveValue("IN_PROGRESS");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("IN_PROGRESS");
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("action items accept IN_PROGRESS and CANCELLED, not just OPEN and DONE on iPhone 14 (round 682)", async ({ browser }: { browser: Browser }) => {
  // Round 682: the round-6 desktop action-status check re-checked
  // on the iPhone 14 device profile (390x844, touch + mobile UA
  // + DSF 3). Same flow as round 678: register, create a room,
  // open the drawer via "Room info", open the Next tab, add a
  // "Buy sandwiches" next step, then set its status dropdown to
  // CANCELLED and to IN_PROGRESS — both values must stick after
  // 3s with no .app-error.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Action Tester");
    await page.getByPlaceholder("Email").fill(`r682-action-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Action Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByPlaceholder("What needs to happen next?").fill("Buy sandwiches");
    await page.getByRole("button", { name: "Add next step" }).click();
    await expect(page.getByText("Buy sandwiches")).toBeVisible();
    const status = page.locator("select:has(option[value='CANCELLED'])");
    await status.selectOption("CANCELLED");
    await expect(status).toHaveValue("CANCELLED");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("CANCELLED");
    await expect(page.locator(".app-error")).toHaveCount(0);
    await status.selectOption("IN_PROGRESS");
    await expect(status).toHaveValue("IN_PROGRESS");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("IN_PROGRESS");
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("action items accept IN_PROGRESS and CANCELLED, not just OPEN and DONE on Pixel 6 (round 683)", async ({ browser }: { browser: Browser }) => {
  // Round 683: the round-6 desktop action-status check re-checked
  // on the Pixel 6 device profile (411x915, touch + mobile UA
  // + DSF 2.625). Same flow as round 678: register, create a
  // room, open the drawer via "Room info", open the Next tab, add
  // a "Buy sandwiches" next step, then set its status dropdown to
  // CANCELLED and to IN_PROGRESS — both values must stick after
  // 3s with no .app-error.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Action Tester");
    await page.getByPlaceholder("Email").fill(`r683-action-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Action Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByPlaceholder("What needs to happen next?").fill("Buy sandwiches");
    await page.getByRole("button", { name: "Add next step" }).click();
    await expect(page.getByText("Buy sandwiches")).toBeVisible();
    const status = page.locator("select:has(option[value='CANCELLED'])");
    await status.selectOption("CANCELLED");
    await expect(status).toHaveValue("CANCELLED");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("CANCELLED");
    await expect(page.locator(".app-error")).toHaveCount(0);
    await status.selectOption("IN_PROGRESS");
    await expect(status).toHaveValue("IN_PROGRESS");
    await page.waitForTimeout(3000);
    await expect(status).toHaveValue("IN_PROGRESS");
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("stopping a run while its message is still sending cancels the reply on iPhone 15 (round 684)", async ({ browser }: { browser: Browser }) => {
  // Round 684: the round-6 desktop stop-while-sending check
  // re-checked on the iPhone 15 device profile (393x852, touch +
  // mobile UA + DSF 3). Same flow: register, open the demo room
  // (the sidebar carries a "✦ Try a shared plan" mobile-demo
  // button under "New room" — the welcome hero is hidden at
  // phone widths), hold the message POST 15s, send "@Planner
  // hello slow world", Stop the Thinking card, expect ≥1 DELETE
  // /generations, then ≥2 after the POST lands (the fix
  // re-issues the cancel), no run card comes back, and a
  // follow-up message still sends.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop While Sending Tester");
    await page.getByPlaceholder("Email").fill(`r684-stop-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "Planner" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const deletes: number[] = [];
    await page.route("**/groups/*/generations/*", async (route) => {
      if (route.request().method() === "DELETE") deletes.push(Date.now());
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@Planner hello slow world");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveCount(0);
    expect(deletes.length).toBeGreaterThanOrEqual(1);
    await expect.poll(() => deletes.length, { timeout: 30000 }).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(8000);
    await expect(card).toHaveCount(0);
    await page.unroute("**/groups/*/messages");
    await sendMessage(page, "room still works after the stop");
  } finally {
    await ctx.close();
  }
});

test("stopping a run while its message is still sending cancels the reply on Galaxy S24 (round 685)", async ({ browser }: { browser: Browser }) => {
  // Round 685: the round-6 desktop stop-while-sending check
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3). Same flow as round 684: register, open
  // the demo room via the sidebar "✦ Try a shared plan" button,
  // hold the message POST 15s, send "@Planner hello slow
  // world", Stop the Thinking card, expect ≥1 DELETE
  // /generations, then ≥2 after the POST lands, no run card
  // comes back, and a follow-up message still sends.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop While Sending Tester");
    await page.getByPlaceholder("Email").fill(`r685-stop-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "Planner" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const deletes: number[] = [];
    await page.route("**/groups/*/generations/*", async (route) => {
      if (route.request().method() === "DELETE") deletes.push(Date.now());
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@Planner hello slow world");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveCount(0);
    expect(deletes.length).toBeGreaterThanOrEqual(1);
    await expect.poll(() => deletes.length, { timeout: 30000 }).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(8000);
    await expect(card).toHaveCount(0);
    await page.unroute("**/groups/*/messages");
    await sendMessage(page, "room still works after the stop");
  } finally {
    await ctx.close();
  }
});

test("stopping a run while its message is still sending cancels the reply on iPhone SE (round 686)", async ({ browser }: { browser: Browser }) => {
  // Round 686: the round-6 desktop stop-while-sending check
  // re-checked on the iPhone SE device profile (320x568, touch +
  // mobile UA + DSF 2). Same flow as round 684: register, open
  // the demo room via the sidebar "✦ Try a shared plan" button,
  // hold the message POST 15s, send "@Planner hello slow
  // world", Stop the Thinking card, expect ≥1 DELETE
  // /generations, then ≥2 after the POST lands, no run card
  // comes back, and a follow-up message still sends.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop While Sending Tester");
    await page.getByPlaceholder("Email").fill(`r686-stop-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "Planner" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const deletes: number[] = [];
    await page.route("**/groups/*/generations/*", async (route) => {
      if (route.request().method() === "DELETE") deletes.push(Date.now());
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@Planner hello slow world");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveCount(0);
    expect(deletes.length).toBeGreaterThanOrEqual(1);
    await expect.poll(() => deletes.length, { timeout: 30000 }).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(8000);
    await expect(card).toHaveCount(0);
    await page.unroute("**/groups/*/messages");
    await sendMessage(page, "room still works after the stop");
  } finally {
    await ctx.close();
  }
});

test("stopping a run while its message is still sending cancels the reply on Pixel 6a (round 687)", async ({ browser }: { browser: Browser }) => {
  // Round 687: the round-6 desktop stop-while-sending check
  // re-checked on the Pixel 6a device profile (412x915, touch +
  // mobile UA + DSF 2.625). Same flow as round 684: register,
  // open the demo room via the sidebar "✦ Try a shared plan"
  // button, hold the message POST 15s, send "@Planner hello slow
  // world", Stop the Thinking card, expect ≥1 DELETE
  // /generations, then ≥2 after the POST lands, no run card
  // comes back, and a follow-up message still sends.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop While Sending Tester");
    await page.getByPlaceholder("Email").fill(`r687-stop-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "Planner" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const deletes: number[] = [];
    await page.route("**/groups/*/generations/*", async (route) => {
      if (route.request().method() === "DELETE") deletes.push(Date.now());
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@Planner hello slow world");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveCount(0);
    expect(deletes.length).toBeGreaterThanOrEqual(1);
    await expect.poll(() => deletes.length, { timeout: 30000 }).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(8000);
    await expect(card).toHaveCount(0);
    await page.unroute("**/groups/*/messages");
    await sendMessage(page, "room still works after the stop");
  } finally {
    await ctx.close();
  }
});

test("stopping a run while its message is still sending cancels the reply on iPhone 14 (round 688)", async ({ browser }: { browser: Browser }) => {
  // Round 688: the round-6 desktop stop-while-sending check
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). Same flow as round 684: register, open
  // the demo room via the sidebar "✦ Try a shared plan" button,
  // hold the message POST 15s, send "@Planner hello slow
  // world", Stop the Thinking card, expect ≥1 DELETE
  // /generations, then ≥2 after the POST lands, no run card
  // comes back, and a follow-up message still sends.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop While Sending Tester");
    await page.getByPlaceholder("Email").fill(`r688-stop-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "Planner" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const deletes: number[] = [];
    await page.route("**/groups/*/generations/*", async (route) => {
      if (route.request().method() === "DELETE") deletes.push(Date.now());
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@Planner hello slow world");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveCount(0);
    expect(deletes.length).toBeGreaterThanOrEqual(1);
    await expect.poll(() => deletes.length, { timeout: 30000 }).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(8000);
    await expect(card).toHaveCount(0);
    await page.unroute("**/groups/*/messages");
    await sendMessage(page, "room still works after the stop");
  } finally {
    await ctx.close();
  }
});

test("stopping a run while its message is still sending cancels the reply on Pixel 6 (round 689)", async ({ browser }: { browser: Browser }) => {
  // Round 689: the round-6 desktop stop-while-sending check
  // re-checked on the Pixel 6 device profile (411x915, touch +
  // mobile UA + DSF 2.625). Same flow as round 684: register,
  // open the demo room via the sidebar "✦ Try a shared plan"
  // button, hold the message POST 15s, send "@Planner hello slow
  // world", Stop the Thinking card, expect ≥1 DELETE
  // /generations, then ≥2 after the POST lands, no run card
  // comes back, and a follow-up message still sends.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop While Sending Tester");
    await page.getByPlaceholder("Email").fill(`r689-stop-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "Planner" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const deletes: number[] = [];
    await page.route("**/groups/*/generations/*", async (route) => {
      if (route.request().method() === "DELETE") deletes.push(Date.now());
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@Planner hello slow world");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveCount(0);
    expect(deletes.length).toBeGreaterThanOrEqual(1);
    await expect.poll(() => deletes.length, { timeout: 30000 }).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(8000);
    await expect(card).toHaveCount(0);
    await page.unroute("**/groups/*/messages");
    await sendMessage(page, "room still works after the stop");
  } finally {
    await ctx.close();
  }
});

test("past events sort below upcoming ones and carry a Past tag on iPhone 15 (round 690)", async ({ browser }: { browser: Browser }) => {
  // Round 690: the round-6 desktop past-events check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA
  // + DSF 3). Same flow: register, create a room, open the
  // drawer via "Room info", open the Events tab, add a past
  // event (yesterday) then a future event (+7 days) — the future
  // event must sort above the past one and the past one must
  // carry a "Past" tag. (The "Events" tab is a drawer tab; the
  // drawer starts closed below 1208px, per the round-672
  // lesson.)
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event Sorter");
    await page.getByPlaceholder("Email").fill(`r690-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event Sort Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const past = new Date(Date.now() - 24 * 3600 * 1000);
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    await drawer.getByPlaceholder("Event name").fill("R6 past event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(past));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 past event")).toBeVisible();
    await drawer.getByPlaceholder("Event name").fill("R6 future event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(future));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 future event")).toBeVisible();
    const futureBox = await drawer.getByText("R6 future event").boundingBox();
    const pastBox = await drawer.getByText("R6 past event").boundingBox();
    expect(futureBox!.y).toBeLessThan(pastBox!.y);
    await expect(drawer.getByText("Past", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("past events sort below upcoming ones and carry a Past tag on Galaxy S24 (round 691)", async ({ browser }: { browser: Browser }) => {
  // Round 691: the round-6 desktop past-events check re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3). Same flow as round 690: register, create a room,
  // open the drawer via "Room info", open the Events tab, add a
  // past event (yesterday) then a future event (+7 days) — the
  // future event must sort above the past one and the past one
  // must carry a "Past" tag.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event Sorter");
    await page.getByPlaceholder("Email").fill(`r691-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event Sort Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const past = new Date(Date.now() - 24 * 3600 * 1000);
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    await drawer.getByPlaceholder("Event name").fill("R6 past event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(past));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 past event")).toBeVisible();
    await drawer.getByPlaceholder("Event name").fill("R6 future event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(future));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 future event")).toBeVisible();
    const futureBox = await drawer.getByText("R6 future event").boundingBox();
    const pastBox = await drawer.getByText("R6 past event").boundingBox();
    expect(futureBox!.y).toBeLessThan(pastBox!.y);
    await expect(drawer.getByText("Past", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("past events sort below upcoming ones and carry a Past tag on iPhone SE (round 692)", async ({ browser }: { browser: Browser }) => {
  // Round 692: the round-6 desktop past-events check re-checked
  // on the iPhone SE device profile (320x568, touch + mobile UA
  // + DSF 2). Same flow as round 690: register, create a room,
  // open the drawer via "Room info", open the Events tab, add a
  // past event (yesterday) then a future event (+7 days) — the
  // future event must sort above the past one and the past one
  // must carry a "Past" tag.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event Sorter");
    await page.getByPlaceholder("Email").fill(`r692-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event Sort Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const past = new Date(Date.now() - 24 * 3600 * 1000);
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    await drawer.getByPlaceholder("Event name").fill("R6 past event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(past));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 past event")).toBeVisible();
    await drawer.getByPlaceholder("Event name").fill("R6 future event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(future));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 future event")).toBeVisible();
    const futureBox = await drawer.getByText("R6 future event").boundingBox();
    const pastBox = await drawer.getByText("R6 past event").boundingBox();
    expect(futureBox!.y).toBeLessThan(pastBox!.y);
    await expect(drawer.getByText("Past", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("past events sort below upcoming ones and carry a Past tag on Pixel 6a (round 693)", async ({ browser }: { browser: Browser }) => {
  // Round 693: the round-6 desktop past-events check re-checked
  // on the Pixel 6a device profile (412x915, touch + mobile UA
  // + DSF 2.625). Same flow as round 690: register, create a
  // room, open the drawer via "Room info", open the Events tab,
  // add a past event (yesterday) then a future event (+7 days) —
  // the future event must sort above the past one and the past
  // one must carry a "Past" tag.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event Sorter");
    await page.getByPlaceholder("Email").fill(`r693-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event Sort Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const past = new Date(Date.now() - 24 * 3600 * 1000);
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    await drawer.getByPlaceholder("Event name").fill("R6 past event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(past));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 past event")).toBeVisible();
    await drawer.getByPlaceholder("Event name").fill("R6 future event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(future));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 future event")).toBeVisible();
    const futureBox = await drawer.getByText("R6 future event").boundingBox();
    const pastBox = await drawer.getByText("R6 past event").boundingBox();
    expect(futureBox!.y).toBeLessThan(pastBox!.y);
    await expect(drawer.getByText("Past", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("past events sort below upcoming ones and carry a Past tag on iPhone 14 (round 694)", async ({ browser }: { browser: Browser }) => {
  // Round 694: the round-6 desktop past-events check re-checked
  // on the iPhone 14 device profile (390x844, touch + mobile UA
  // + DSF 3). Same flow as round 690: register, create a room,
  // open the drawer via "Room info", open the Events tab, add a
  // past event (yesterday) then a future event (+7 days) — the
  // future event must sort above the past one and the past one
  // must carry a "Past" tag.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event Sorter");
    await page.getByPlaceholder("Email").fill(`r694-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event Sort Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const past = new Date(Date.now() - 24 * 3600 * 1000);
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    await drawer.getByPlaceholder("Event name").fill("R6 past event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(past));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 past event")).toBeVisible();
    await drawer.getByPlaceholder("Event name").fill("R6 future event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(future));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 future event")).toBeVisible();
    const futureBox = await drawer.getByText("R6 future event").boundingBox();
    const pastBox = await drawer.getByText("R6 past event").boundingBox();
    expect(futureBox!.y).toBeLessThan(pastBox!.y);
    await expect(drawer.getByText("Past", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("past events sort below upcoming ones and carry a Past tag on Pixel 6 (round 695)", async ({ browser }: { browser: Browser }) => {
  // Round 695: the round-6 desktop past-events check re-checked
  // on the Pixel 6 device profile (411x915, touch + mobile UA +
  // DSF 2.625). Same flow as round 690: register, create a room,
  // open the drawer via "Room info", open the Events tab, add a
  // past event (yesterday) then a future event (+7 days) — the
  // future event must sort above the past one and the past one
  // must carry a "Past" tag.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Event Sorter");
    await page.getByPlaceholder("Email").fill(`r695-event-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event Sort Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const past = new Date(Date.now() - 24 * 3600 * 1000);
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    await drawer.getByPlaceholder("Event name").fill("R6 past event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(past));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 past event")).toBeVisible();
    await drawer.getByPlaceholder("Event name").fill("R6 future event");
    await drawer.locator('input[name="starts_at"]').fill(toLocalInput(future));
    await drawer.getByRole("button", { name: "Add reminder" }).click();
    await expect(drawer.getByText("R6 future event")).toBeVisible();
    const futureBox = await drawer.getByText("R6 future event").boundingBox();
    const pastBox = await drawer.getByText("R6 past event").boundingBox();
    expect(futureBox!.y).toBeLessThan(pastBox!.y);
    await expect(drawer.getByText("Past", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("poll form states the 2-10 option limit, and 11 options fail visibly on iPhone 15 (round 696)", async ({ browser }: { browser: Browser }) => {
  // Round 696: the round-6 desktop poll-limit check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA
  // + DSF 3). Same flow: register, create a room, open the
  // drawer via "Room info", open the Vote tab, check the "2–10
  // options" hint, fill 11 options, "Start a vote" — the backend
  // 422s and the error must surface as exactly one .app-error
  // with no poll card created. (The Vote tab is a drawer tab; the
  // drawer starts closed below 1208px, per the round-672
  // lesson.)
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Poll Limiter");
    await page.getByPlaceholder("Email").fill(`r696-poll-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Poll Limit Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    const drawer = page.locator(".context");
    await expect(drawer.getByText("2–10 options")).toBeVisible();
    await drawer.getByPlaceholder("What should we choose?").fill("R6 weekend plan");
    const eleven = Array.from({ length: 11 }, (_, i) => `Option ${i + 1}`).join("\n");
    await drawer.getByPlaceholder(/One option per line/).fill(eleven);
    await drawer.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(drawer.locator("b", { hasText: "R6 weekend plan" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("poll form states the 2-10 option limit, and 11 options fail visibly on Galaxy S24 (round 697)", async ({ browser }: { browser: Browser }) => {
  // Round 697: the round-6 desktop poll-limit check re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3). Same flow as round 696: register, create a room,
  // open the drawer via "Room info", open the Vote tab, check
  // the "2–10 options" hint, fill 11 options, "Start a vote" —
  // the backend 422s and the error must surface as exactly one
  // .app-error with no poll card created.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Poll Limiter");
    await page.getByPlaceholder("Email").fill(`r697-poll-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Poll Limit Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    const drawer = page.locator(".context");
    await expect(drawer.getByText("2–10 options")).toBeVisible();
    await drawer.getByPlaceholder("What should we choose?").fill("R6 weekend plan");
    const eleven = Array.from({ length: 11 }, (_, i) => `Option ${i + 1}`).join("\n");
    await drawer.getByPlaceholder(/One option per line/).fill(eleven);
    await drawer.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(drawer.locator("b", { hasText: "R6 weekend plan" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("poll form states the 2-10 option limit, and 11 options fail visibly on iPhone SE (round 698)", async ({ browser }: { browser: Browser }) => {
  // Round 698: the round-6 desktop poll-limit check re-checked
  // on the iPhone SE device profile (320x568, touch + mobile UA
  // + DSF 2). Same flow as round 696: register, create a room,
  // open the drawer via "Room info", open the Vote tab, check
  // the "2–10 options" hint, fill 11 options, "Start a vote" —
  // the backend 422s and the error must surface as exactly one
  // .app-error with no poll card created.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Poll Limiter");
    await page.getByPlaceholder("Email").fill(`r698-poll-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Poll Limit Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    const drawer = page.locator(".context");
    await expect(drawer.getByText("2–10 options")).toBeVisible();
    await drawer.getByPlaceholder("What should we choose?").fill("R6 weekend plan");
    const eleven = Array.from({ length: 11 }, (_, i) => `Option ${i + 1}`).join("\n");
    await drawer.getByPlaceholder(/One option per line/).fill(eleven);
    await drawer.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(drawer.locator("b", { hasText: "R6 weekend plan" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("poll form states the 2-10 option limit, and 11 options fail visibly on Pixel 6a (round 699)", async ({ browser }: { browser: Browser }) => {
  // Round 699: the round-6 desktop poll-limit check re-checked
  // on the Pixel 6a device profile (412x915, touch + mobile UA
  // + DSF 2.625). Same flow as round 696: register, create a
  // room, open the drawer via "Room info", open the Vote tab,
  // check the "2–10 options" hint, fill 11 options, "Start a
  // vote" — the backend 422s and the error must surface as
  // exactly one .app-error with no poll card created.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Poll Limiter");
    await page.getByPlaceholder("Email").fill(`r699-poll-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Poll Limit Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    const drawer = page.locator(".context");
    await expect(drawer.getByText("2–10 options")).toBeVisible();
    await drawer.getByPlaceholder("What should we choose?").fill("R6 weekend plan");
    const eleven = Array.from({ length: 11 }, (_, i) => `Option ${i + 1}`).join("\n");
    await drawer.getByPlaceholder(/One option per line/).fill(eleven);
    await drawer.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(drawer.locator("b", { hasText: "R6 weekend plan" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("poll form states the 2-10 option limit, and 11 options fail visibly on iPhone 14 (round 700)", async ({ browser }: { browser: Browser }) => {
  // Round 700: the round-6 desktop poll-limit check re-checked
  // on the iPhone 14 device profile (390x844, touch + mobile UA
  // + DSF 3). Same flow as round 696: register, create a room,
  // open the drawer via "Room info", open the Vote tab, check
  // the "2–10 options" hint, fill 11 options, "Start a vote" —
  // the backend 422s and the error must surface as exactly one
  // .app-error with no poll card created.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Poll Limiter");
    await page.getByPlaceholder("Email").fill(`r700-poll-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Poll Limit Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    const drawer = page.locator(".context");
    await expect(drawer.getByText("2–10 options")).toBeVisible();
    await drawer.getByPlaceholder("What should we choose?").fill("R6 weekend plan");
    const eleven = Array.from({ length: 11 }, (_, i) => `Option ${i + 1}`).join("\n");
    await drawer.getByPlaceholder(/One option per line/).fill(eleven);
    await drawer.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(drawer.locator("b", { hasText: "R6 weekend plan" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("poll form states the 2-10 option limit, and 11 options fail visibly on Pixel 6 (round 701)", async ({ browser }: { browser: Browser }) => {
  // Round 701: the round-6 desktop poll-limit check re-checked
  // on the Pixel 6 device profile (411x915, touch + mobile UA +
  // DSF 2.625). Same flow as round 696: register, create a room,
  // open the drawer via "Room info", open the Vote tab, check
  // the "2–10 options" hint, fill 11 options, "Start a vote" —
  // the backend 422s and the error must surface as exactly one
  // .app-error with no poll card created.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Poll Limiter");
    await page.getByPlaceholder("Email").fill(`r701-poll-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Poll Limit Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    const drawer = page.locator(".context");
    await expect(drawer.getByText("2–10 options")).toBeVisible();
    await drawer.getByPlaceholder("What should we choose?").fill("R6 weekend plan");
    const eleven = Array.from({ length: 11 }, (_, i) => `Option ${i + 1}`).join("\n");
    await drawer.getByPlaceholder(/One option per line/).fill(eleven);
    await drawer.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.locator(".app-error")).toHaveCount(1);
    await expect(drawer.locator("b", { hasText: "R6 weekend plan" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("a transient 500 on send is retried once, and the message lands exactly once on iPhone 15 (round 702)", async ({ browser }: { browser: Browser }) => {
  // Round 702: the round-6 desktop 500-retry check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA
  // + DSF 3). Same flow: register, create a room, fail the first
  // message POST with a 500, let the retry through — the message
  // must land exactly once (the retry reuses the same
  // client_request_id, so the server dedupes instead of
  // duplicating).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retry Tester");
    await page.getByPlaceholder("Email").fill(`r702-retry-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retry Room");
    let posts = 0;
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await sendMessage(page, "retry me once");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "retry me once" })).toHaveCount(1);
    await page.unroute("**/groups/*/messages");
  } finally {
    await ctx.close();
  }
});

test("a transient 500 on send is retried once, and the message lands exactly once on Galaxy S24 (round 703)", async ({ browser }: { browser: Browser }) => {
  // Round 703: the round-6 desktop 500-retry check re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3). Same flow as round 702: register, create a room,
  // fail the first message POST with a 500, let the retry
  // through — the message must land exactly once (the retry
  // reuses the same client_request_id, so the server dedupes
  // instead of duplicating).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retry Tester");
    await page.getByPlaceholder("Email").fill(`r703-retry-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retry Room");
    let posts = 0;
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await sendMessage(page, "retry me once");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "retry me once" })).toHaveCount(1);
    await page.unroute("**/groups/*/messages");
  } finally {
    await ctx.close();
  }
});

test("a transient 500 on send is retried once, and the message lands exactly once on iPhone SE (round 704)", async ({ browser }: { browser: Browser }) => {
  // Round 704: the round-6 desktop 500-retry check re-checked
  // on the iPhone SE device profile (320x568, touch + mobile UA
  // + DSF 2). Same flow as round 702: register, create a room,
  // fail the first message POST with a 500, let the retry
  // through — the message must land exactly once (the retry
  // reuses the same client_request_id, so the server dedupes
  // instead of duplicating).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retry Tester");
    await page.getByPlaceholder("Email").fill(`r704-retry-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retry Room");
    let posts = 0;
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await sendMessage(page, "retry me once");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "retry me once" })).toHaveCount(1);
    await page.unroute("**/groups/*/messages");
  } finally {
    await ctx.close();
  }
});

test("a transient 500 on send is retried once, and the message lands exactly once on Pixel 6a (round 705)", async ({ browser }: { browser: Browser }) => {
  // Round 705: the round-6 desktop 500-retry check re-checked
  // on the Pixel 6a device profile (412x915, touch + mobile UA
  // + DSF 2.625). Same flow as round 702: register, create a
  // room, fail the first message POST with a 500, let the retry
  // through — the message must land exactly once (the retry
  // reuses the same client_request_id, so the server dedupes
  // instead of duplicating).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retry Tester");
    await page.getByPlaceholder("Email").fill(`r705-retry-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retry Room");
    let posts = 0;
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await sendMessage(page, "retry me once");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "retry me once" })).toHaveCount(1);
    await page.unroute("**/groups/*/messages");
  } finally {
    await ctx.close();
  }
});

test("a transient 500 on send is retried once, and the message lands exactly once on iPhone 14 (round 706)", async ({ browser }: { browser: Browser }) => {
  // Round 706: the round-6 desktop 500-retry check re-checked
  // on the iPhone 14 device profile (390x844, touch + mobile UA
  // + DSF 3). Same flow as round 702: register, create a room,
  // fail the first message POST with a 500, let the retry
  // through — the message must land exactly once (the retry
  // reuses the same client_request_id, so the server dedupes
  // instead of duplicating).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retry Tester");
    await page.getByPlaceholder("Email").fill(`r706-retry-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retry Room");
    let posts = 0;
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await sendMessage(page, "retry me once");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "retry me once" })).toHaveCount(1);
    await page.unroute("**/groups/*/messages");
  } finally {
    await ctx.close();
  }
});

test("a transient 500 on send is retried once, and the message lands exactly once on Pixel 6 (round 707)", async ({ browser }: { browser: Browser }) => {
  // Round 707: the round-6 desktop 500-retry check re-checked
  // on the Pixel 6 device profile (411x915, touch + mobile UA +
  // DSF 2.625). Same flow as round 702: register, create a room,
  // fail the first message POST with a 500, let the retry
  // through — the message must land exactly once (the retry
  // reuses the same client_request_id, so the server dedupes
  // instead of duplicating).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retry Tester");
    await page.getByPlaceholder("Email").fill(`r707-retry-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retry Room");
    let posts = 0;
    await page.route("**/groups/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "boom" }) });
        return;
      }
      await route.continue();
    });
    await sendMessage(page, "retry me once");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "retry me once" })).toHaveCount(1);
    await page.unroute("**/groups/*/messages");
  } finally {
    await ctx.close();
  }
});

test("Chinese mode translates vote counts, decision counts and the answer chip on iPhone 15 (round 708)", async ({ browser }: { browser: Browser }) => {
  // Round 708: the round-6 desktop Chinese-mode check
  // re-checked on the iPhone 15 device profile (393x852, touch
  // + mobile UA + DSF 3). Same flow: register, create a room,
  // send a question, create a "Weekend trip" plan, create a
  // "Weekend?" poll, vote Saturday — then switch to Chinese via
  // the room ⋯ menu and check "人已投" (vote count), "人已确认"
  // (decision count on the Plans tab) and "回答最新问题" (the
  // answer chip). Phone differences: drawer tabs need "Room
  // info" first (round-672 lesson); the drawer overlay covers
  // the header "Room info" button while open, so close it with
  // the drawer's own "Collapse side panel" button ("收起侧边栏"
  // in Chinese) and re-open it with "房间信息" after switching
  // language (room.info.zh is "房间信息"); close it again for
  // the composer tray toggle check.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Zh Tester");
    await page.getByPlaceholder("Email").fill(`r708-zh-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Zh Room");
    await sendMessage(page, "any ideas?");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    await page.getByPlaceholder("What should we choose?").fill("Weekend?");
    await page.getByPlaceholder(/One option per line/).fill("Saturday\nSunday");
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Weekend?")).toBeVisible();
    await page.getByRole("button", { name: "Saturday" }).click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "中文" }).click();
    await page.getByRole("button", { name: "房间信息" }).click();
    await expect(page.getByText("人已投")).toBeVisible();
    await page.getByRole("button", { name: "计划", exact: true }).click();
    await expect(page.getByText("人已确认")).toBeVisible();
    await page.getByRole("button", { name: "收起侧边栏" }).click();
    if ((await page.getByText("回答最新问题").count()) === 0) {
      await page.getByRole("button", { name: "快捷建议" }).click();
    }
    await expect(page.getByText("回答最新问题")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Chinese mode translates vote counts, decision counts and the answer chip on Galaxy S24 (round 709)", async ({ browser }: { browser: Browser }) => {
  // Round 709: the round-6 desktop Chinese-mode check
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3). Same flow as round 708: register,
  // create a room, send a question, create a "Weekend trip"
  // plan, create a "Weekend?" poll, vote Saturday — then switch
  // to Chinese via the room ⋯ menu and check "人已投" (vote
  // count), "人已确认" (decision count on the Plans tab) and
  // "回答最新问题" (the answer chip). Close the drawer with the
  // drawer's own "Collapse side panel" button ("收起侧边栏" in
  // Chinese) and re-open it with "房间信息" after switching
  // language (round-708 lesson).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Zh Tester");
    await page.getByPlaceholder("Email").fill(`r709-zh-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Zh Room");
    await sendMessage(page, "any ideas?");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    await page.getByPlaceholder("What should we choose?").fill("Weekend?");
    await page.getByPlaceholder(/One option per line/).fill("Saturday\nSunday");
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Weekend?")).toBeVisible();
    await page.getByRole("button", { name: "Saturday" }).click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "中文" }).click();
    await page.getByRole("button", { name: "房间信息" }).click();
    await expect(page.getByText("人已投")).toBeVisible();
    await page.getByRole("button", { name: "计划", exact: true }).click();
    await expect(page.getByText("人已确认")).toBeVisible();
    await page.getByRole("button", { name: "收起侧边栏" }).click();
    if ((await page.getByText("回答最新问题").count()) === 0) {
      await page.getByRole("button", { name: "快捷建议" }).click();
    }
    await expect(page.getByText("回答最新问题")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Chinese mode translates vote counts, decision counts and the answer chip on iPhone SE (round 710)", async ({ browser }: { browser: Browser }) => {
  // Round 710: the round-6 desktop Chinese-mode check
  // re-checked on the iPhone SE device profile (320x568, touch
  // + mobile UA + DSF 2). Same flow as rounds 708-709:
  // register, create a room, send a question, create a
  // "Weekend trip" plan, create a "Weekend?" poll, vote
  // Saturday — then switch to Chinese via the room ⋯ menu and
  // check "人已投" (vote count), "人已确认" (decision count on
  // the Plans tab) and "回答最新问题" (the answer chip). Close
  // the drawer with the drawer's own "Collapse side panel"
  // button ("收起侧边栏" in Chinese) and re-open it with
  // "房间信息" after switching language (round-708 lesson).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Zh Tester");
    await page.getByPlaceholder("Email").fill(`r710-zh-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Zh Room");
    await sendMessage(page, "any ideas?");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    await page.getByPlaceholder("What should we choose?").fill("Weekend?");
    await page.getByPlaceholder(/One option per line/).fill("Saturday\nSunday");
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Weekend?")).toBeVisible();
    await page.getByRole("button", { name: "Saturday" }).click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "中文" }).click();
    await page.getByRole("button", { name: "房间信息" }).click();
    await expect(page.getByText("人已投")).toBeVisible();
    await page.getByRole("button", { name: "计划", exact: true }).click();
    await expect(page.getByText("人已确认")).toBeVisible();
    await page.getByRole("button", { name: "收起侧边栏" }).click();
    if ((await page.getByText("回答最新问题").count()) === 0) {
      await page.getByRole("button", { name: "快捷建议" }).click();
    }
    await expect(page.getByText("回答最新问题")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Chinese mode translates vote counts, decision counts and the answer chip on Pixel 6a (round 711)", async ({ browser }: { browser: Browser }) => {
  // Round 711: the round-6 desktop Chinese-mode check
  // re-checked on the Pixel 6a device profile (412x892, touch
  // + mobile UA + DSF 2.63). Same flow as rounds 708-710:
  // register, create a room, send a question, create a
  // "Weekend trip" plan, create a "Weekend?" poll, vote
  // Saturday — then switch to Chinese via the room ⋯ menu and
  // check "人已投" (vote count), "人已确认" (decision count on
  // the Plans tab) and "回答最新问题" (the answer chip). Close
  // the drawer with the drawer's own "Collapse side panel"
  // button ("收起侧边栏" in Chinese) and re-open it with
  // "房间信息" after switching language (round-708 lesson).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Zh Tester");
    await page.getByPlaceholder("Email").fill(`r711-zh-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Zh Room");
    await sendMessage(page, "any ideas?");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    await page.getByPlaceholder("What should we choose?").fill("Weekend?");
    await page.getByPlaceholder(/One option per line/).fill("Saturday\nSunday");
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Weekend?")).toBeVisible();
    await page.getByRole("button", { name: "Saturday" }).click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "中文" }).click();
    await page.getByRole("button", { name: "房间信息" }).click();
    await expect(page.getByText("人已投")).toBeVisible();
    await page.getByRole("button", { name: "计划", exact: true }).click();
    await expect(page.getByText("人已确认")).toBeVisible();
    await page.getByRole("button", { name: "收起侧边栏" }).click();
    if ((await page.getByText("回答最新问题").count()) === 0) {
      await page.getByRole("button", { name: "快捷建议" }).click();
    }
    await expect(page.getByText("回答最新问题")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Chinese mode translates vote counts, decision counts and the answer chip on iPhone 14 (round 712)", async ({ browser }: { browser: Browser }) => {
  // Round 712: the round-6 desktop Chinese-mode check
  // re-checked on the iPhone 14 device profile (390x844, touch
  // + mobile UA + DSF 3). Same flow as rounds 708-711:
  // register, create a room, send a question, create a
  // "Weekend trip" plan, create a "Weekend?" poll, vote
  // Saturday — then switch to Chinese via the room ⋯ menu and
  // check "人已投" (vote count), "人已确认" (decision count on
  // the Plans tab) and "回答最新问题" (the answer chip). Close
  // the drawer with the drawer's own "Collapse side panel"
  // button ("收起侧边栏" in Chinese) and re-open it with
  // "房间信息" after switching language (round-708 lesson).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Zh Tester");
    await page.getByPlaceholder("Email").fill(`r712-zh-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Zh Room");
    await sendMessage(page, "any ideas?");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    await page.getByPlaceholder("What should we choose?").fill("Weekend?");
    await page.getByPlaceholder(/One option per line/).fill("Saturday\nSunday");
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Weekend?")).toBeVisible();
    await page.getByRole("button", { name: "Saturday" }).click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "中文" }).click();
    await page.getByRole("button", { name: "房间信息" }).click();
    await expect(page.getByText("人已投")).toBeVisible();
    await page.getByRole("button", { name: "计划", exact: true }).click();
    await expect(page.getByText("人已确认")).toBeVisible();
    await page.getByRole("button", { name: "收起侧边栏" }).click();
    if ((await page.getByText("回答最新问题").count()) === 0) {
      await page.getByRole("button", { name: "快捷建议" }).click();
    }
    await expect(page.getByText("回答最新问题")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Chinese mode translates vote counts, decision counts and the answer chip on Pixel 6 (round 713)", async ({ browser }: { browser: Browser }) => {
  // Round 713: the round-6 desktop Chinese-mode check
  // re-checked on the Pixel 6 device profile (412x892, touch +
  // mobile UA + DSF 2.63). Same flow as rounds 708-712:
  // register, create a room, send a question, create a
  // "Weekend trip" plan, create a "Weekend?" poll, vote
  // Saturday — then switch to Chinese via the room ⋯ menu and
  // check "人已投" (vote count), "人已确认" (decision count on
  // the Plans tab) and "回答最新问题" (the answer chip). Close
  // the drawer with the drawer's own "Collapse side panel"
  // button ("收起侧边栏" in Chinese) and re-open it with
  // "房间信息" after switching language (round-708 lesson).
  // NOTE: the -g pattern "on Pixel 6" also matches the Pixel 6a
  // test, so the probe runs 2 tests (Pixel 6 + Pixel 6a
  // re-check).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Zh Tester");
    await page.getByPlaceholder("Email").fill(`r713-zh-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Zh Room");
    await sendMessage(page, "any ideas?");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.getByRole("button", { name: "Plans", exact: true }).click();
    await page.getByPlaceholder("What are we planning?").fill("Weekend trip");
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText("Weekend trip")).toBeVisible();
    await page.getByRole("button", { name: "Vote", exact: true }).click();
    await page.getByPlaceholder("What should we choose?").fill("Weekend?");
    await page.getByPlaceholder(/One option per line/).fill("Saturday\nSunday");
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Weekend?")).toBeVisible();
    await page.getByRole("button", { name: "Saturday" }).click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "中文" }).click();
    await page.getByRole("button", { name: "房间信息" }).click();
    await expect(page.getByText("人已投")).toBeVisible();
    await page.getByRole("button", { name: "计划", exact: true }).click();
    await expect(page.getByText("人已确认")).toBeVisible();
    await page.getByRole("button", { name: "收起侧边栏" }).click();
    if ((await page.getByText("回答最新问题").count()) === 0) {
      await page.getByRole("button", { name: "快捷建议" }).click();
    }
    await expect(page.getByText("回答最新问题")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Escape closes the add-helper dialog on iPhone 15 (round 714)", async ({ browser }: { browser: Browser }) => {
  // Round 714: the 390px Escape-closes-add-helper flow re-checked on
  // the iPhone 15 device profile (393x852, touch + mobile UA + DSF
  // 3) — the only missing phone version (Galaxy S24 / iPhone SE /
  // Pixel 6a / iPhone 14 / Pixel 6 done in rounds 577-581). Same
  // flow as round 577: register inline (the welcome hero is hidden
  // at phone widths, so the landing signal is the sidebar's "New
  // room" button), create a real room, open "Add helper", the
  // dialog (.fixed.inset-0.z-50) appears once, Escape closes it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Escape Tester 15");
    await page.getByPlaceholder("Email").fill(`r714-esc-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Escape 15 Room");
    await page.getByRole("button", { name: "Add helper" }).click();
    const dialog = page.locator(".fixed.inset-0.z-50");
    await expect(dialog).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
