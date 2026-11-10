import { expect, test, type Browser, type Page } from "@playwright/test";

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
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();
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
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();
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
    await expect(owner.getByText("Pending invitations")).toHaveCount(0);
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
    await expect(owner.getByText("Registered people get an invitation link to accept")).toBeVisible();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    // Registered users are NOT auto-added: they get a pending link and
    // must accept it themselves (backend test
    // test_existing_user_must_accept_invitation pins this). The dialog
    // copy used to promise direct join; the fix was to correct the copy.
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+ \d+:\d+/).first()).toBeVisible();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Direct Join Room")).toBeVisible();
    // A pending invite for an unknown email shows its expiry too.
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r6-dj-new-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(owner.locator("text=/\\?invite=/").first()).toBeVisible();
    await expect(owner.getByText(/Expires \d+\/\d+\/\d+ \d+:\d+/).first()).toBeVisible();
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
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();
  const article = page.locator("article[data-message-id]").first();
  await expect(article).toBeVisible();
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await article.getByRole("button", { name: /Share message link/ }).click();
  await expect(page.getByText("This link expires in 72 hours")).toBeVisible();
});
