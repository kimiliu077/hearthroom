import { devices, expect, test, type Browser, type Page } from "@playwright/test";

async function register(page: Page, name: string, email?: string, gotoUrl?: string) {
  await page.goto(gotoUrl || "/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `r8-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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
  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.fill(text);
  await composer.press("Enter");
  await expect(page.locator("article[data-message-id]").filter({ hasText: text }).first()).toBeVisible();
}

async function inviteAndJoin(owner: Page, member: Page, roomName: string, memberEmail: string) {
  await createRoom(owner, roomName);
  await owner.getByRole("button", { name: "Invite people" }).click();
  await owner.getByPlaceholder("Their email").fill(memberEmail);
  await owner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await owner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText(roomName)).toBeVisible();
}

const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("clicking a notification scrolls to the target message", async ({ browser }) => {
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const memberEmail = `r8-notif-${unique}@example.com`;
  try {
    await register(member, "Notif Member", memberEmail);
    await register(owner, "Notif Owner", `r8-notif-owner-${unique}@example.com`);
    await inviteAndJoin(owner, member, "Notif Room", memberEmail);
    // The ping lands first, then 30 fillers push it far above the viewport.
    await sendMessage(owner, "@Notif Member first ping deep");
    for (let i = 1; i <= 30; i++) await sendMessage(owner, `filler ${i}`);
    // Let the member's 2s poll pick the messages up at the bottom.
    await expect(member.locator("article[data-message-id]").filter({ hasText: "filler 30" }).first()).toBeVisible();
    await member.locator("header").getByRole("button", { name: "Notifications", exact: true }).click();
    await member.locator(".floating-panel").getByRole("button", { name: /first ping deep/ }).click();
    // Before the fix the click only switched rooms and closed the panel:
    // the target stayed ~2600px above the viewport and the user had to
    // hunt for it by hand.
    const target = member.locator("article[data-message-id]").filter({ hasText: "first ping deep" }).first();
    await expect.poll(async () => (await target.boundingBox())?.y ?? -1).toBeGreaterThan(0);
    await expect.poll(async () => {
      const box = await target.boundingBox();
      return box ? box.y + box.height : 9999;
    }).toBeLessThan(720);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the notification panel lists every notification, not just eight", async ({ browser }) => {
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const memberEmail = `r8-notif8-${unique}@example.com`;
  try {
    await register(member, "Notif Member", memberEmail);
    await register(owner, "Notif Owner", `r8-notif8-owner-${unique}@example.com`);
    await inviteAndJoin(owner, member, "Notif List Room", memberEmail);
    for (let i = 1; i <= 10; i++) await sendMessage(owner, `@Notif Member ping ${i}`);
    await member.locator("header").getByRole("button", { name: "Notifications", exact: true }).click();
    // Before the fix the panel rendered items.slice(0, 8) while the bell
    // counted all unread: 10 unread, only 8 reachable, the rest only
    // clearable via Mark all read.
    await expect(member.locator(".notification-unread")).toHaveCount(10);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("sending while an attachment uploads waits instead of dropping it", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Upload Racer");
  await createRoom(page, "Upload Race Room");
  // Hold the upload POST for 2s so Enter lands mid-upload.
  await page.route("**/attachments", async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 2000));
    await route.continue();
  });
  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.fill("upload race test");
  await page.locator('input[type="file"]').first().setInputFiles({ name: "race.png", buffer: tinyPng, mimeType: "image/png" });
  await composer.press("Enter");
  // Before the fix send() read attachment?.id (still null mid-upload) and
  // the message went out without the file; the chip only appeared after.
  await expect(composer).toHaveValue("upload race test");
  await expect(page.locator("article[data-message-id]").filter({ hasText: "upload race test" })).toHaveCount(0);
  // Once the upload lands the chip appears, Enter sends with the file.
  await expect(page.getByText("race.png", { exact: true })).toBeVisible();
  await composer.press("Enter");
  const sent = page.locator("article[data-message-id]").filter({ hasText: "upload race test" }).first();
  await expect(sent).toBeVisible();
  await expect(sent.getByRole("button", { name: /Preview image/ })).toBeVisible();
});

test("selecting the same file twice uploads it twice", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Dup Uploader");
  await createRoom(page, "Dup Room");
  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles({ name: "dup.png", buffer: tinyPng, mimeType: "image/png" });
  await expect(page.getByText("dup.png", { exact: true })).toBeVisible();
  // The fix clears the input value after each pick. Without it the value
  // stays "C:\fakepath\dup.png", and the browser fires no change event
  // when the user picks the same file again in the file picker — the
  // second pick is silently ignored. (Playwright's setInputFiles always
  // fires change, so the cleared value itself is what this test pins.)
  await expect.poll(async () => fileInput.evaluate((el) => (el as HTMLInputElement).value)).toBe("");
  await sendMessage(page, "first dup");
  await fileInput.setInputFiles({ name: "dup.png", buffer: tinyPng, mimeType: "image/png" });
  await expect(page.getByText("dup.png", { exact: true })).toBeVisible();
});

test("the drawer stays closed on fresh load at 1024px so Send stays clickable", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Drawer Tester");
  await createRoom(page, "Drawer Room");
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.reload();
  await expect(page.locator("header").getByText("Drawer Room")).toBeVisible();
  // Before the fix the drawer defaulted open at any width > 850px, and
  // at 851-1207px it is a fixed overlay: on a fresh load it covered
  // Send, the tray toggle and the bell, and nothing but its own close
  // button was clickable.
  await expect(page.locator(".context")).toHaveCount(0);
  await page.getByPlaceholder(/Share a thought/).fill("hello from 1024");
  await page.keyboard.press("Enter");
  await expect(page.locator("article[data-message-id]").filter({ hasText: "hello from 1024" }).first()).toBeVisible();
  // The drawer itself still works: Room info opens it on demand.
  await page.getByRole("button", { name: "Room info" }).click();
  await expect(page.locator(".context")).toHaveCount(1);
});

test("a nonexistent Ollama model fails with a specific error, not the generic one", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Error Path Tester");
  await createRoom(page, "Error Path Room");
  await page.getByRole("button", { name: "Add helper" }).click();
  await page.getByPlaceholder("Name, e.g. Planner").fill("BadModel");
  await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
  await page.getByRole("button", { name: "Advanced settings" }).click();
  await page.locator('select[name="provider"]').selectOption("ollama");
  await page.locator('input[name="model"]').fill("qwen3:99b-nonexistent");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.locator(".agent-strip").getByRole("button", { name: "BadModel" })).toBeVisible();
  // Before the fix every provider failure collapsed to the same
  // "Agent generation failed": httpx.InvalidURL (not an HTTPError
  // subclass) escaped the adapters and run_agent flattened it.
  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.click();
  await composer.fill("@BadModel hello slow world");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const card = page.locator(".agent-run-card");
  await expect(card).toHaveCount(1);
  await expect(card.getByText("Cannot reach Ollama")).toBeVisible({ timeout: 30000 });
  await expect(card.getByText("Agent generation failed")).toHaveCount(0);
});

test("Chinese mode shows localized message timestamps and reaction labels", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Zh Time Tester");
  await createRoom(page, "Zh Time Room");
  await page.getByPlaceholder(/Share a thought/).fill("what time is it");
  await page.keyboard.press("Enter");
  await expect(page.locator("article[data-message-id]").filter({ hasText: "what time is it" }).first()).toBeVisible();
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "中文" }).click();
  // Before the fix the message <time> used toLocaleTimeString() with no
  // locale, so it stayed "12:37:19 AM" in Chinese mode; the reaction
  // buttons' aria-labels were hardcoded English too. zh-CN uses the
  // 24-hour clock, so the localized time has no AM/PM marker at all.
  const time = page.locator("article[data-message-id] time").first();
  await expect(time).toHaveText(/^\d{2}:\d{2}$/);
  // Round 1054: reactions moved into the ⋯ menu — open it
  // first (the ⋯ is the only .msg-action button left in the
  // header; class locator works in zh mode too).
  await page.locator("article[data-message-id] .msg-head .msg-action").first().click();
  await expect(page.locator('button[aria-label="回应 👍"]')).toHaveCount(1);
  await expect(page.locator('button[aria-label="React 👍"]')).toHaveCount(0);
});

test("the People row Message button is fully visible at 320px", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r8-ppl-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "People Member", memberEmail);
    await register(owner, "People Owner", `r8-ppl-owner-${unique}@example.com`);
    await createRoom(owner, "People Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("People Room")).toBeVisible();
    await owner.setViewportSize({ width: 320, height: 700 });
    await owner.reload();
    await expect(owner.locator("header").getByText("People Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toHaveCount(1);
    // Before the fix the member row did not wrap: the Message button
    // ran 298-364px, 44px past the viewport edge, reachable only by
    // scrolling the drawer sideways.
    const button = owner.getByRole("button", { name: "Message", exact: true });
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("Escape closes the quick-suggestions tray", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Tray Escaper");
  await createRoom(page, "Tray Room");
  const toggle = page.getByRole("button", { name: "Quick suggestions", exact: true });
  await expect(toggle).toBeVisible({ timeout: 15000 });
  await toggle.click();
  await expect(page.locator(".tray-panel")).toHaveCount(1);
  // Before the fix every other floating panel (notifications, room menu,
  // dialogs, DM) closed on Escape, but the tray did not: only its ×
  // button or the ✦ toggle closed it.
  await page.keyboard.press("Escape");
  await expect(page.locator(".tray-panel")).toHaveCount(0);
});

test("deleting a replied-to message does not leak the original into the reply", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Chain Tester");
  await createRoom(page, "Chain Room");
  await sendMessage(page, "original line one");
  const original = page.getByText("original line one", { exact: true });
  const originalArticle = original.locator("xpath=ancestor::article");
  // Round 1054: Reply lives in the ⋯ menu now (the header row is
  // gone); open the menu, then tap Reply.
  await originalArticle.hover();
  await originalArticle.getByRole("button", { name: "More actions" }).click();
  await originalArticle.getByRole("button", { name: "Reply" }).click();
  await expect(page.getByText(/Replying to/)).toBeVisible();
  await sendMessage(page, "my reply text");
  // Delete the original (native confirm).
  page.once("dialog", (dialog) => dialog.accept());
  await originalArticle.hover();
  await originalArticle.getByRole("button", { name: "More actions" }).click();
  await originalArticle.getByRole("button", { name: "Delete" }).click();
  // Before the fix the reply body became "Replying to Chain Tester:
  // original line one" + "my reply text" once reply_to vanished with the
  // deleted parent, because displayContent only stripped the baked quote
  // when reply_to was present.
  await expect(page.locator("article[data-message-id]").filter({ hasText: "original line one" })).toHaveCount(0, { timeout: 15000 });
  const reply = page.locator("article[data-message-id]").filter({ hasText: "my reply text" }).first();
  await expect(reply).toBeVisible();
  await expect(reply).toContainText("my reply text");
});

test("a long unbroken poll option wraps instead of overflowing at 320px", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Poll Overflow Tester");
  await createRoom(page, "Poll Overflow Room");
  await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
  const longToken = "X".repeat(70);
  await page.getByPlaceholder("What should we choose?").fill(longToken);
  await page.getByPlaceholder(/One option per line/).fill(`${longToken}\nShort option`);
  await page.getByRole("button", { name: "Start a vote" }).click();
  await expect(page.getByText(longToken).first()).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  await page.reload();
  await expect(page.locator("header").getByText("Poll Overflow Room")).toBeVisible();
  // At 320px the drawer is closed by default; open it on demand.
  await page.getByRole("button", { name: "Room info" }).click();
  await expect(page.locator(".context")).toHaveCount(1);
  await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
  // Before the fix the option label span ran to x=632 (button scrollWidth
  // 582 vs clientWidth 233): the text spilled ~312px past the viewport
  // with no wrap, no ellipsis, no scroll.
  const labelSpan = page.locator(".context button span").filter({ hasText: longToken }).first();
  const box = await labelSpan.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  const question = page.locator(".context b").filter({ hasText: longToken }).first();
  const qbox = await question.boundingBox();
  expect(qbox!.x + qbox!.width).toBeLessThanOrEqual(320);
  const docW = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(docW).toBe(320);
});

test("the export filename uses the local date, not UTC", async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await register(page, "Export Dater");
    // Freeze the clock at 02:00 UTC: 18:00 the previous day in Los Angeles.
    await page.clock.setFixedTime(new Date("2026-11-07T02:00:00Z"));
    const downloadPromise = page.waitForEvent("download");
    await page.locator("aside").getByTitle("Account settings").click();
    await page.getByRole("button", { name: "Download my data", exact: true }).click();
    const download = await downloadPromise;
    // Before the fix the name used toISOString (UTC): 2026-11-07.
    expect(download.suggestedFilename()).toBe("hearthroom-data-2026-11-06.json");
  } finally {
    await ctx.close();
  }
});

test("clicking a notification scrolls to the target message on iPhone 15 (round 715)", async ({ browser }: { browser: Browser }) => {
  // Round 715: the round-8 desktop notification-jump check
  // re-checked with the member on the iPhone 15 device profile
  // (393x852, touch + mobile UA + DSF 3) and the owner on
  // desktop. Same flow: owner invites the member, sends
  // "@Notif Member first ping deep" then 30 fillers; the member
  // opens the Notifications panel and clicks the ping — the
  // target message must scroll into the viewport. Phone
  // differences: the member registers inline (the welcome hero
  // is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); invite-join on
  // phone auto-opens the room, so the header room name is the
  // join signal (round-654 lesson); the viewport-height bound
  // is 852 instead of the desktop 720.
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const memberEmail = `r715-notif-${unique}@example.com`;
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Notif Owner", `r715-notif-owner-${unique}@example.com`);
    await inviteAndJoin(owner, member, "Notif Room", memberEmail);
    // The ping lands first, then 30 fillers push it far above the viewport.
    await sendMessage(owner, "@Notif Member first ping deep");
    for (let i = 1; i <= 30; i++) await sendMessage(owner, `filler ${i}`);
    // Let the member's 2s poll pick the messages up at the bottom.
    await expect(member.locator("article[data-message-id]").filter({ hasText: "filler 30" }).first()).toBeVisible();
    await member.locator("header").getByRole("button", { name: "Notifications", exact: true }).click();
    await member.locator(".floating-panel").getByRole("button", { name: /first ping deep/ }).click();
    const target = member.locator("article[data-message-id]").filter({ hasText: "first ping deep" }).first();
    await expect.poll(async () => (await target.boundingBox())?.y ?? -1).toBeGreaterThan(0);
    await expect.poll(async () => {
      const box = await target.boundingBox();
      return box ? box.y + box.height : 9999;
    }).toBeLessThan(852);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the notification panel lists every notification, not just eight, on iPhone 15 (round 716)", async ({ browser }: { browser: Browser }) => {
  // Round 716: the round-8 desktop notification-list check
  // re-checked with the member on the iPhone 15 device profile
  // (393x852, touch + mobile UA + DSF 3) and the owner on
  // desktop. Same flow: owner invites the member, sends 10
  // "@Notif Member ping N" messages; the member opens the
  // Notifications panel — all 10 unread notifications must be
  // listed (before the fix the panel rendered items.slice(0, 8)
  // while the bell counted all unread). Phone differences: the
  // member registers inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); invite-join on phone
  // auto-opens the room (round-654 lesson).
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const memberEmail = `r716-notif8-${unique}@example.com`;
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Notif Owner", `r716-notif8-owner-${unique}@example.com`);
    await inviteAndJoin(owner, member, "Notif List Room", memberEmail);
    for (let i = 1; i <= 10; i++) await sendMessage(owner, `@Notif Member ping ${i}`);
    await member.locator("header").getByRole("button", { name: "Notifications", exact: true }).click();
    await expect(member.locator(".notification-unread")).toHaveCount(10);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("sending while an attachment uploads waits instead of dropping it on iPhone 15 (round 717)", async ({ browser }: { browser: Browser }) => {
  // Round 717: the round-8 desktop upload-race check re-checked on
  // the iPhone 15 device profile (393x852, touch + mobile UA +
  // DSF 3). Same flow: hold the upload POST for 2s so Enter lands
  // mid-upload — the composer must keep the text and send nothing
  // until the upload lands; once the 📎 chip appears, Enter sends
  // the message with the file attached. Phone difference: register
  // inline (the welcome hero is hidden at phone widths, so the
  // file's register helper asserting "Make plans together" would
  // fail); the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Upload Racer");
    await page.getByPlaceholder("Email").fill(`r717-race-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Upload Race Room");
    // Hold the upload POST for 2s so Enter lands mid-upload.
    await page.route("**/attachments", async (route) => {
      if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("upload race test");
    await page.locator('input[type="file"]').first().setInputFiles({ name: "race.png", buffer: tinyPng, mimeType: "image/png" });
    await composer.press("Enter");
    // Before the fix send() read attachment?.id (still null mid-upload) and
    // the message went out without the file; the chip only appeared after.
    await expect(composer).toHaveValue("upload race test");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "upload race test" })).toHaveCount(0);
    // Once the upload lands the chip appears, Enter sends with the file.
    await expect(page.getByText("race.png", { exact: true })).toBeVisible();
    await composer.press("Enter");
    const sent = page.locator("article[data-message-id]").filter({ hasText: "upload race test" }).first();
    await expect(sent).toBeVisible();
    await expect(sent.getByRole("button", { name: /Preview image/ })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("selecting the same file twice uploads it twice on iPhone 15 (round 718)", async ({ browser }: { browser: Browser }) => {
  // Round 718: the round-8 desktop same-file-twice check
  // re-checked on the iPhone 15 device profile (393x852, touch +
  // mobile UA + DSF 3). Same flow: pick dup.png, the 📎 chip
  // appears, the file input value is cleared after the pick;
  // send a message, pick the same file again, the chip appears
  // again. Phone difference: register inline (the welcome hero
  // is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Dup Uploader");
    await page.getByPlaceholder("Email").fill(`r718-dup-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Dup Room");
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({ name: "dup.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(page.getByText("dup.png", { exact: true })).toBeVisible();
    // The fix clears the input value after each pick. Without it the value
    // stays "C:\\fakepath\\dup.png", and the browser fires no change event
    // when the user picks the same file again in the file picker — the
    // second pick is silently ignored. (Playwright's setInputFiles always
    // fires change, so the cleared value itself is what this test pins.)
    await expect.poll(async () => fileInput.evaluate((el) => (el as HTMLInputElement).value)).toBe("");
    await sendMessage(page, "first dup");
    await fileInput.setInputFiles({ name: "dup.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(page.getByText("dup.png", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the drawer stays closed on fresh load at phone width so Send stays clickable on iPhone 15 (round 719)", async ({ browser }: { browser: Browser }) => {
  // Round 719: the round-8 desktop 1024px drawer-default check
  // re-checked on the iPhone 15 device profile (393x852, touch +
  // mobile UA + DSF 3). The desktop test resizes to 1024px and
  // reloads; below 1208px the drawer is a fixed overlay, so a
  // fresh load must leave it closed or it covers Send, the tray
  // toggle and the bell. Same check at phone width: reload with
  // the room open, the drawer must be closed (.context count 0),
  // typing + Enter must send, and "Room info" must still open
  // the drawer on demand. Phone difference: register inline
  // (the welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Drawer Tester");
    await page.getByPlaceholder("Email").fill(`r719-drawer-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Drawer Room");
    await page.reload();
    await expect(page.locator("header").getByText("Drawer Room")).toBeVisible();
    // Before the fix the drawer defaulted open at any width > 850px, and
    // at 851-1207px it is a fixed overlay: on a fresh load it covered
    // Send, the tray toggle and the bell, and nothing but its own close
    // button was clickable.
    await expect(page.locator(".context")).toHaveCount(0);
    await page.getByPlaceholder(/Share a thought/).fill("hello from phone");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "hello from phone" }).first()).toBeVisible();
    // The drawer itself still works: Room info opens it on demand.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});

test("a nonexistent Ollama model fails with a specific error, not the generic one, on iPhone 15 (round 720)", async ({ browser }: { browser: Browser }) => {
  // Round 720: the round-8 desktop bad-Ollama-model check
  // re-checked on the iPhone 15 device profile (393x852, touch +
  // mobile UA + DSF 3). Same flow: add a helper with provider
  // ollama and model "qwen3:99b-nonexistent", @-mention it — the
  // run card must say "Cannot reach Ollama", never the generic
  // "Agent generation failed". Phone difference: register inline
  // (the welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Error Path Tester");
    await page.getByPlaceholder("Email").fill(`r720-err-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Error Path Room");
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("BadModel");
    await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await page.getByRole("button", { name: "Advanced settings" }).click();
    await page.locator('select[name="provider"]').selectOption("ollama");
    await page.locator('input[name="model"]').fill("qwen3:99b-nonexistent");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "BadModel" })).toBeVisible();
    // Before the fix every provider failure collapsed to the same
    // "Agent generation failed": httpx.InvalidURL (not an HTTPError
    // subclass) escaped the adapters and run_agent flattened it.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@BadModel hello slow world");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Cannot reach Ollama")).toBeVisible({ timeout: 30000 });
    await expect(card.getByText("Agent generation failed")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("Chinese mode shows localized message timestamps and reaction labels on iPhone 15 (round 721)", async ({ browser }: { browser: Browser }) => {
  // Round 721: the round-8 desktop Chinese-timestamp check
  // re-checked on the iPhone 15 device profile (393x852, touch +
  // mobile UA + DSF 3). Same flow: send a message, switch to
  // Chinese via the room ⋯ menu — the message <time> must render
  // 24-hour zh-CN time (no AM/PM marker) and the reaction
  // buttons must carry the Chinese aria-label "回应 👍" instead
  // of "React 👍". Phone difference: register inline (the
  // welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Zh Time Tester");
    await page.getByPlaceholder("Email").fill(`r721-zhtime-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Zh Time Room");
    await page.getByPlaceholder(/Share a thought/).fill("what time is it");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "what time is it" }).first()).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "中文" }).click();
    // Before the fix the message <time> used toLocaleTimeString() with no
    // locale, so it stayed "12:37:19 AM" in Chinese mode; the reaction
    // buttons' aria-labels were hardcoded English too. zh-CN uses the
    // 24-hour clock, so the localized time has no AM/PM marker at all.
    const time = page.locator("article[data-message-id] time").first();
    await expect(time).toHaveText(/^\d{2}:\d{2}$/);
    // Round 1054: reactions moved into the ⋯ menu — open it
    // first (the ⋯ is the only .msg-action button left in the
    // header; class locator works in zh mode too).
    await page.locator("article[data-message-id] .msg-head .msg-action").first().click();
    await expect(page.locator('button[aria-label="回应 👍"]')).toHaveCount(1);
    await expect(page.locator('button[aria-label="React 👍"]')).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the People row Message button is fully visible on Galaxy S24 (round 722)", async ({ browser }: { browser: Browser }) => {
  // Round 722: the round-8 desktop 320px People-row check
  // re-checked with the owner on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3 — the narrowest real
  // device) and the member on desktop. Same flow: owner invites
  // the member by email, member joins, owner opens "Room info"
  // — the member row's Message button must sit fully inside the
  // 360px viewport. Before the fix the member row did not wrap:
  // the Message button ran past the viewport edge, reachable
  // only by scrolling the drawer sideways.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r722-ppl-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "People Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("People Owner");
    await owner.getByPlaceholder("Email").fill(`r722-ppl-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "People Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("People Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toHaveCount(1);
    const button = owner.getByRole("button", { name: "Message", exact: true });
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(360);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("Escape closes the quick-suggestions tray on iPhone 15 (round 723)", async ({ browser }: { browser: Browser }) => {
  // Round 723: the round-8 desktop tray-Escape check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA
  // + DSF 3). Same flow: open the quick-suggestions tray with
  // the ✦ toggle, the tray panel appears, Escape closes it.
  // Phone difference: register inline (the welcome hero is
  // hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Tray Escaper");
    await page.getByPlaceholder("Email").fill(`r723-tray-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Tray Room");
    const toggle = page.getByRole("button", { name: "Quick suggestions", exact: true });
    await expect(toggle).toBeVisible({ timeout: 15000 });
    await toggle.click();
    await expect(page.locator(".tray-panel")).toHaveCount(1);
    // Before the fix every other floating panel (notifications, room menu,
    // dialogs, DM) closed on Escape, but the tray did not: only its ×
    // button or the ✦ toggle closed it.
    await page.keyboard.press("Escape");
    await expect(page.locator(".tray-panel")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting a replied-to message does not leak the original into the reply on iPhone 15 (round 724)", async ({ browser }: { browser: Browser }) => {
  // Round 724: the round-8 desktop reply-delete check re-checked
  // on the iPhone 15 device profile (393x852, touch + mobile UA
  // + DSF 3). Same flow: reply to "original line one", delete
  // the original — the reply must keep only "my reply text"
  // with no trace of the original. Phone difference: register
  // inline (the welcome hero is hidden at phone widths, so the
  // file's register helper asserting "Make plans together" would
  // fail); the landing signal is the sidebar's "New room"
  // button. No hover is needed at phone widths: the action-row
  // buttons are opacity-50 below the md breakpoint (only
  // md:opacity-0 + group-hover hides them on desktop), so Reply
  // and More actions are clickable directly.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Chain Tester");
    await page.getByPlaceholder("Email").fill(`r724-chain-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Chain Room");
    await sendMessage(page, "original line one");
    const original = page.getByText("original line one", { exact: true });
    const originalArticle = original.locator("xpath=ancestor::article");
    await originalArticle.getByRole("button", { name: "More actions" }).click();
    await originalArticle.getByRole("button", { name: "Reply" }).click();
    await expect(page.getByText(/Replying to/)).toBeVisible();
    await sendMessage(page, "my reply text");
    // Delete the original (native confirm).
    page.once("dialog", (dialog) => dialog.accept());
    await originalArticle.getByRole("button", { name: "More actions" }).click();
    await originalArticle.getByRole("button", { name: "Delete" }).click();
    // Before the fix the reply body became "Replying to Chain Tester:
    // original line one" + "my reply text" once reply_to vanished with the
    // deleted parent, because displayContent only stripped the baked quote
    // when reply_to was present.
    await expect(page.locator("article[data-message-id]").filter({ hasText: "original line one" })).toHaveCount(0, { timeout: 15000 });
    const reply = page.locator("article[data-message-id]").filter({ hasText: "my reply text" }).first();
    await expect(reply).toBeVisible();
    await expect(reply).toContainText("my reply text");
  } finally {
    await ctx.close();
  }
});

test("a long unbroken poll option wraps instead of overflowing on Galaxy S24 (round 725)", async ({ browser }: { browser: Browser }) => {
  // Round 725: the round-8 desktop 320px poll-overflow check
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3 — the narrowest real device). Same flow:
  // create a poll with a 70-char unbroken token as question and
  // option, reload, open the drawer and the Vote tab — the
  // option label, the question and the document must all stay
  // inside the 360px viewport. Phone differences: register
  // inline (the welcome hero is hidden at phone widths, so the
  // file's register helper asserting "Make plans together" would
  // fail); the landing signal is the sidebar's "New room"
  // button; the drawer starts closed below 1208px, so "Room
  // info" opens it (round-672 lesson).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Poll Overflow Tester");
    await page.getByPlaceholder("Email").fill(`r725-poll-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Poll Overflow Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    const longToken = "X".repeat(70);
    await page.getByPlaceholder("What should we choose?").fill(longToken);
    await page.getByPlaceholder(/One option per line/).fill(`${longToken}\nShort option`);
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText(longToken).first()).toBeVisible();
    await page.reload();
    await expect(page.locator("header").getByText("Poll Overflow Room")).toBeVisible();
    // At phone widths the drawer is closed by default; open it on demand.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    // Before the fix the option label span ran far past the viewport
    // with no wrap, no ellipsis, no scroll.
    const labelSpan = page.locator(".context button span").filter({ hasText: longToken }).first();
    const box = await labelSpan.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(360);
    const question = page.locator(".context b").filter({ hasText: longToken }).first();
    const qbox = await question.boundingBox();
    expect(qbox!.x + qbox!.width).toBeLessThanOrEqual(360);
    const docW = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(docW).toBe(360);
  } finally {
    await ctx.close();
  }
});

test("the export filename uses the local date, not UTC, on iPhone 15 (round 726)", async ({ browser }: { browser: Browser }) => {
  // Round 726: the round-8 desktop export-filename check
  // re-checked on the iPhone 15 device profile (393x852, touch +
  // mobile UA + DSF 3) with timezoneId America/Los_Angeles.
  // Same flow: freeze the clock at 02:00 UTC (18:00 the previous
  // day in Los Angeles), click "Download my data" — the file must be
  // named hearthroom-data-2026-11-06.json (local date), not
  // 2026-11-07 (UTC). Phone difference: register inline (the
  // welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button.
  // Round-726 finding (test-harness limit, NOT a product bug):
  // under mobile emulation a blob-URL a[download] click fires
  // no Playwright download event and opens no new tab (three
  // diagnostics: plain click, force click, no clock freeze —
  // all NO-DOWNLOAD, no .app-error, no new page), so the
  // filename is asserted via the anchor's download attribute
  // instead, captured by patching HTMLAnchorElement.click.
  // The export itself runs cleanly on mobile; the filename
  // logic is the same exportAccount() as desktop.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"], timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.addInitScript(() => {
      (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads = [];
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        if (this.download) (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads.push(this.download);
      };
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Export Dater");
    await page.getByPlaceholder("Email").fill(`r726-export-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    // Freeze the clock at 02:00 UTC: 18:00 the previous day in Los Angeles.
    await page.clock.setFixedTime(new Date("2026-11-07T02:00:00Z"));
    // Direct el.click(): the Next.js dev overlay <nextjs-portal>
    // intermittently covers this bottom-left sidebar button and
    // intercepts pointer events (trace: "<nextjs-portal> ...
    // intercepts pointer events"), so a plain click retries
    // forever and even force:true misses — the dispatched mouse
    // event still lands on the portal. The portal is a dev-server
    // artifact, absent in production.
    await page.locator("aside").getByTitle("Account settings").click();
    await page.getByRole("button", { name: "Download my data", exact: true }).evaluate((el) => (el as HTMLElement).click());
    // Before the fix the name used toISOString (UTC): 2026-11-07.
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads)).toEqual(["hearthroom-data-2026-11-06.json"]);
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("clicking a notification scrolls to the target message on Galaxy S24 (round 727)", async ({ browser }: { browser: Browser }) => {
  // Round 727: the round-8 desktop notification-jump check
  // re-checked with the member on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3) and the owner on
  // desktop — the second device in the round-8 sweep (iPhone 15
  // done in rounds 715-726). Same flow as round 715: owner
  // invites the member, sends "@Notif Member first ping deep"
  // then 30 fillers; the member opens the Notifications panel
  // and clicks the ping — the target message must scroll into
  // the viewport (viewport-height bound 780 for this device).
  // Phone differences: the member registers inline (the welcome
  // hero is hidden at phone widths, so the file's register
  // helper asserting "Make plans together" would fail);
  // invite-join on phone auto-opens the room (round-654 lesson).
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const memberEmail = `r727-notif-${unique}@example.com`;
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Notif Owner", `r727-notif-owner-${unique}@example.com`);
    await inviteAndJoin(owner, member, "Notif Room", memberEmail);
    // The ping lands first, then 30 fillers push it far above the viewport.
    await sendMessage(owner, "@Notif Member first ping deep");
    for (let i = 1; i <= 30; i++) await sendMessage(owner, `filler ${i}`);
    // Let the member's 2s poll pick the messages up at the bottom.
    await expect(member.locator("article[data-message-id]").filter({ hasText: "filler 30" }).first()).toBeVisible();
    await member.locator("header").getByRole("button", { name: "Notifications", exact: true }).click();
    await member.locator(".floating-panel").getByRole("button", { name: /first ping deep/ }).click();
    const target = member.locator("article[data-message-id]").filter({ hasText: "first ping deep" }).first();
    await expect.poll(async () => (await target.boundingBox())?.y ?? -1).toBeGreaterThan(0);
    await expect.poll(async () => {
      const box = await target.boundingBox();
      return box ? box.y + box.height : 9999;
    }).toBeLessThan(780);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the notification panel lists every notification, not just eight, on Galaxy S24 (round 728)", async ({ browser }: { browser: Browser }) => {
  // Round 728: the round-8 desktop notification-list check
  // re-checked with the member on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3) and the owner on
  // desktop — the second device in the round-8 sweep (iPhone 15
  // done in rounds 715-726). Same flow as round 716: owner
  // invites the member, sends 10 "@Notif Member ping N"
  // messages; the member opens the Notifications panel — all 10
  // unread notifications must be listed (before the fix the
  // panel rendered items.slice(0, 8) while the bell counted all
  // unread). Phone differences: the member registers inline
  // (the welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // invite-join on phone auto-opens the room (round-654 lesson).
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const memberEmail = `r728-notif8-${unique}@example.com`;
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Notif Owner", `r728-notif8-owner-${unique}@example.com`);
    await inviteAndJoin(owner, member, "Notif List Room", memberEmail);
    for (let i = 1; i <= 10; i++) await sendMessage(owner, `@Notif Member ping ${i}`);
    await member.locator("header").getByRole("button", { name: "Notifications", exact: true }).click();
    await expect(member.locator(".notification-unread")).toHaveCount(10);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("sending while an attachment uploads waits instead of dropping it on Galaxy S24 (round 729)", async ({ browser }: { browser: Browser }) => {
  // Round 729: the round-8 desktop upload-race check re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3) — the third item in the round-8 Galaxy S24 sweep
  // (iPhone 15 done in rounds 715-726). Same flow as round 717:
  // hold the upload POST for 2s so Enter lands mid-upload —
  // the composer must keep the text and send nothing until the
  // upload lands; once the 📎 chip appears, Enter sends the
  // message with the file attached. Phone difference: register
  // inline (the welcome hero is hidden at phone widths, so the
  // file's register helper asserting "Make plans together" would
  // fail); the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Upload Racer");
    await page.getByPlaceholder("Email").fill(`r729-race-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Upload Race Room");
    // Hold the upload POST for 2s so Enter lands mid-upload.
    await page.route("**/attachments", async (route) => {
      if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("upload race test");
    await page.locator('input[type="file"]').first().setInputFiles({ name: "race.png", buffer: tinyPng, mimeType: "image/png" });
    await composer.press("Enter");
    // Before the fix send() read attachment?.id (still null mid-upload) and
    // the message went out without the file; the chip only appeared after.
    await expect(composer).toHaveValue("upload race test");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "upload race test" })).toHaveCount(0);
    // Once the upload lands the chip appears, Enter sends with the file.
    await expect(page.getByText("race.png", { exact: true })).toBeVisible();
    await composer.press("Enter");
    const sent = page.locator("article[data-message-id]").filter({ hasText: "upload race test" }).first();
    await expect(sent).toBeVisible();
    await expect(sent.getByRole("button", { name: /Preview image/ })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("selecting the same file twice uploads it twice on Galaxy S24 (round 730)", async ({ browser }: { browser: Browser }) => {
  // Round 730: the round-8 desktop same-file-twice check
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3) — the fourth item in the round-8
  // Galaxy S24 sweep (iPhone 15 done in rounds 715-726). Same
  // flow as round 718: pick dup.png, the 📎 chip appears, the
  // file input value is cleared after the pick; send a message,
  // pick the same file again, the chip appears again. Phone
  // difference: register inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); the landing signal is the
  // sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Dup Uploader");
    await page.getByPlaceholder("Email").fill(`r730-dup-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Dup Room");
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({ name: "dup.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(page.getByText("dup.png", { exact: true })).toBeVisible();
    // The fix clears the input value after each pick. Without it the value
    // stays "C:\\fakepath\\dup.png", and the browser fires no change event
    // when the user picks the same file again in the file picker — the
    // second pick is silently ignored. (Playwright's setInputFiles always
    // fires change, so the cleared value itself is what this test pins.)
    await expect.poll(async () => fileInput.evaluate((el) => (el as HTMLInputElement).value)).toBe("");
    await sendMessage(page, "first dup");
    await fileInput.setInputFiles({ name: "dup.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(page.getByText("dup.png", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the drawer stays closed on fresh load at phone width so Send stays clickable on Galaxy S24 (round 731)", async ({ browser }: { browser: Browser }) => {
  // Round 731: the round-8 desktop 1024px drawer-default check
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3) — the fifth item in the round-8 Galaxy
  // S24 sweep (iPhone 15 done in rounds 715-726). Same check as
  // round 719: reload with the room open, the drawer must be
  // closed (.context count 0), typing + Enter must send, and
  // "Room info" must still open the drawer on demand. Phone
  // difference: register inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); the landing signal is the
  // sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Drawer Tester");
    await page.getByPlaceholder("Email").fill(`r731-drawer-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Drawer Room");
    await page.reload();
    await expect(page.locator("header").getByText("Drawer Room")).toBeVisible();
    // Before the fix the drawer defaulted open at any width > 850px, and
    // at 851-1207px it is a fixed overlay: on a fresh load it covered
    // Send, the tray toggle and the bell, and nothing but its own close
    // button was clickable.
    await expect(page.locator(".context")).toHaveCount(0);
    await page.getByPlaceholder(/Share a thought/).fill("hello from phone");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "hello from phone" }).first()).toBeVisible();
    // The drawer itself still works: Room info opens it on demand.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});

test("a nonexistent Ollama model fails with a specific error, not the generic one, on Galaxy S24 (round 732)", async ({ browser }: { browser: Browser }) => {
  // Round 732: the round-8 desktop bad-Ollama-model check
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3) — the sixth item in the round-8 Galaxy
  // S24 sweep (iPhone 15 done in rounds 715-726). Same flow as
  // round 720: add a helper with provider ollama and model
  // "qwen3:99b-nonexistent", @-mention it — the run card must
  // say "Cannot reach Ollama", never the generic "Agent
  // generation failed". Phone difference: register inline (the
  // welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Error Path Tester");
    await page.getByPlaceholder("Email").fill(`r732-err-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Error Path Room");
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("BadModel");
    await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await page.getByRole("button", { name: "Advanced settings" }).click();
    await page.locator('select[name="provider"]').selectOption("ollama");
    await page.locator('input[name="model"]').fill("qwen3:99b-nonexistent");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "BadModel" })).toBeVisible();
    // Before the fix every provider failure collapsed to the same
    // "Agent generation failed": httpx.InvalidURL (not an HTTPError
    // subclass) escaped the adapters and run_agent flattened it.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@BadModel hello slow world");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Cannot reach Ollama")).toBeVisible({ timeout: 30000 });
    await expect(card.getByText("Agent generation failed")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("Chinese mode shows localized message timestamps and reaction labels on Galaxy S24 (round 733)", async ({ browser }: { browser: Browser }) => {
  // Round 733: the round-8 desktop Chinese-timestamp check
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3) — the seventh item in the round-8
  // Galaxy S24 sweep (iPhone 15 done in rounds 715-726). Same
  // flow as round 721: send a message, switch to Chinese via
  // the room ⋯ menu — the message <time> must render 24-hour
  // zh-CN time (no AM/PM marker) and the reaction buttons must
  // carry the Chinese aria-label "回应 👍" instead of "React 👍".
  // Phone difference: register inline (the welcome hero is
  // hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Zh Time Tester");
    await page.getByPlaceholder("Email").fill(`r733-zhtime-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Zh Time Room");
    await page.getByPlaceholder(/Share a thought/).fill("what time is it");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "what time is it" }).first()).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "中文" }).click();
    // Before the fix the message <time> used toLocaleTimeString() with no
    // locale, so it stayed "12:37:19 AM" in Chinese mode; the reaction
    // buttons' aria-labels were hardcoded English too. zh-CN uses the
    // 24-hour clock, so the localized time has no AM/PM marker at all.
    const time = page.locator("article[data-message-id] time").first();
    await expect(time).toHaveText(/^\d{2}:\d{2}$/);
    // Round 1054: reactions moved into the ⋯ menu — open it
    // first (the ⋯ is the only .msg-action button left in the
    // header; class locator works in zh mode too).
    await page.locator("article[data-message-id] .msg-head .msg-action").first().click();
    await expect(page.locator('button[aria-label="回应 👍"]')).toHaveCount(1);
    await expect(page.locator('button[aria-label="React 👍"]')).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the quick-suggestions tray on Galaxy S24 (round 734)", async ({ browser }: { browser: Browser }) => {
  // Round 734: the round-8 desktop tray-Escape check re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3) — the ninth item in the round-8 Galaxy S24 sweep
  // (iPhone 15 done in rounds 715-726). Same flow as round 723:
  // open the quick-suggestions tray with the ✦ toggle, the tray
  // panel appears, Escape closes it. Phone difference: register
  // inline (the welcome hero is hidden at phone widths, so the
  // file's register helper asserting "Make plans together" would
  // fail); the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Tray Escaper");
    await page.getByPlaceholder("Email").fill(`r734-tray-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Tray Room");
    const toggle = page.getByRole("button", { name: "Quick suggestions", exact: true });
    await expect(toggle).toBeVisible({ timeout: 15000 });
    await toggle.click();
    await expect(page.locator(".tray-panel")).toHaveCount(1);
    // Before the fix every other floating panel (notifications, room menu,
    // dialogs, DM) closed on Escape, but the tray did not: only its ×
    // button or the ✦ toggle closed it.
    await page.keyboard.press("Escape");
    await expect(page.locator(".tray-panel")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting a replied-to message does not leak the original into the reply on Galaxy S24 (round 735)", async ({ browser }: { browser: Browser }) => {
  // Round 735: the round-8 desktop reply-delete check re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3) — the tenth item in the round-8 Galaxy S24 sweep
  // (iPhone 15 done in rounds 715-726). Same flow as round 724:
  // reply to "original line one", delete the original — the
  // reply must keep only "my reply text" with no trace of the
  // original. Phone differences: register inline (the welcome
  // hero is hidden at phone widths, so the file's register
  // helper asserting "Make plans together" would fail); the
  // landing signal is the sidebar's "New room" button. No hover
  // is needed at phone widths: the action-row buttons are
  // opacity-50 below the md breakpoint, so Reply and More
  // actions are clickable directly.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Chain Tester");
    await page.getByPlaceholder("Email").fill(`r735-chain-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Chain Room");
    await sendMessage(page, "original line one");
    const original = page.getByText("original line one", { exact: true });
    const originalArticle = original.locator("xpath=ancestor::article");
    await originalArticle.getByRole("button", { name: "More actions" }).click();
    await originalArticle.getByRole("button", { name: "Reply" }).click();
    await expect(page.getByText(/Replying to/)).toBeVisible();
    await sendMessage(page, "my reply text");
    // Delete the original (native confirm).
    page.once("dialog", (dialog) => dialog.accept());
    await originalArticle.getByRole("button", { name: "More actions" }).click();
    await originalArticle.getByRole("button", { name: "Delete" }).click();
    // Before the fix the reply body became "Replying to Chain Tester:
    // original line one" + "my reply text" once reply_to vanished with the
    // deleted parent, because displayContent only stripped the baked quote
    // when reply_to was present.
    await expect(page.locator("article[data-message-id]").filter({ hasText: "original line one" })).toHaveCount(0, { timeout: 15000 });
    const reply = page.locator("article[data-message-id]").filter({ hasText: "my reply text" }).first();
    await expect(reply).toBeVisible();
    await expect(reply).toContainText("my reply text");
  } finally {
    await ctx.close();
  }
});

test("the export filename uses the local date, not UTC, on Galaxy S24 (round 736)", async ({ browser }: { browser: Browser }) => {
  // Round 736: the round-8 desktop export-filename check
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3) with timezoneId America/Los_Angeles —
  // the last item in the round-8 Galaxy S24 sweep (iPhone 15
  // done in rounds 715-726). Same flow as round 726: freeze the
  // clock at 02:00 UTC (18:00 the previous day in Los Angeles),
  // click "Download my data" — the file must be named
  // hearthroom-data-2026-11-06.json (local date), not 2026-11-07
  // (UTC). Phone differences: register inline (the welcome hero
  // is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button. Same two
  // round-726 findings apply: under mobile emulation a blob-URL
  // a[download] click fires no Playwright download event, so
  // the filename is asserted via the anchor's download attribute
  // (captured by patching HTMLAnchorElement.click); and the
  // Next.js dev overlay <nextjs-portal> can cover this
  // bottom-left sidebar button, so the button is clicked with a
  // direct el.click() instead of a pointer click.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"], timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.addInitScript(() => {
      (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads = [];
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        if (this.download) (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads.push(this.download);
      };
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Export Dater");
    await page.getByPlaceholder("Email").fill(`r736-export-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    // Freeze the clock at 02:00 UTC: 18:00 the previous day in Los Angeles.
    await page.clock.setFixedTime(new Date("2026-11-07T02:00:00Z"));
    await page.locator("aside").getByTitle("Account settings").click();
    await page.getByRole("button", { name: "Download my data", exact: true }).evaluate((el) => (el as HTMLElement).click());
    // Before the fix the name used toISOString (UTC): 2026-11-07.
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads)).toEqual(["hearthroom-data-2026-11-06.json"]);
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("clicking a notification scrolls to the target message on iPhone SE (round 737)", async ({ browser }: { browser: Browser }) => {
  // Round 737: the round-8 desktop notification-jump check
  // re-checked with the member on the iPhone SE device profile
  // (320x568, touch + mobile UA + DSF 2) and the owner on
  // desktop — the first device in the round-8 iPhone SE sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736). Same flow as rounds 715/727: owner invites
  // the member, sends "@Notif Member first ping deep" then 30
  // fillers; the member opens the Notifications panel and clicks
  // the ping — the target message must scroll into the viewport
  // (viewport-height bound 667 for this device). Phone
  // differences: the member registers inline (the welcome hero
  // is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); invite-join on
  // phone auto-opens the room (round-654 lesson).
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const memberEmail = `r737-notif-${unique}@example.com`;
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Notif Owner", `r737-notif-owner-${unique}@example.com`);
    await inviteAndJoin(owner, member, "Notif Room", memberEmail);
    // The ping lands first, then 30 fillers push it far above the viewport.
    await sendMessage(owner, "@Notif Member first ping deep");
    for (let i = 1; i <= 30; i++) await sendMessage(owner, `filler ${i}`);
    // Let the member's 2s poll pick the messages up at the bottom.
    await expect(member.locator("article[data-message-id]").filter({ hasText: "filler 30" }).first()).toBeVisible();
    await member.locator("header").getByRole("button", { name: "Notifications", exact: true }).click();
    await member.locator(".floating-panel").getByRole("button", { name: /first ping deep/ }).click();
    const target = member.locator("article[data-message-id]").filter({ hasText: "first ping deep" }).first();
    await expect.poll(async () => (await target.boundingBox())?.y ?? -1).toBeGreaterThan(0);
    await expect.poll(async () => {
      const box = await target.boundingBox();
      return box ? box.y + box.height : 9999;
    }).toBeLessThan(568);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the notification panel lists every notification, not just eight, on iPhone SE (round 738)", async ({ browser }: { browser: Browser }) => {
  // Round 738: the round-8 desktop notification-list check
  // re-checked with the member on the iPhone SE device profile
  // (320x568, touch + mobile UA + DSF 2) and the owner on
  // desktop — the second item in the round-8 iPhone SE sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736). Same flow as rounds 716/728: owner invites
  // the member, sends 10 "@Notif Member ping N" messages; the
  // member opens the Notifications panel — all 10 unread
  // notifications must be listed (before the fix the panel
  // rendered items.slice(0, 8) while the bell counted all
  // unread). Phone differences: the member registers inline
  // (the welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // invite-join on phone auto-opens the room (round-654 lesson).
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const memberEmail = `r738-notif8-${unique}@example.com`;
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Notif Owner", `r738-notif8-owner-${unique}@example.com`);
    await inviteAndJoin(owner, member, "Notif List Room", memberEmail);
    for (let i = 1; i <= 10; i++) await sendMessage(owner, `@Notif Member ping ${i}`);
    await member.locator("header").getByRole("button", { name: "Notifications", exact: true }).click();
    await expect(member.locator(".notification-unread")).toHaveCount(10);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("sending while an attachment uploads waits instead of dropping it on iPhone SE (round 739)", async ({ browser }: { browser: Browser }) => {
  // Round 739: the round-8 desktop upload-race check re-checked
  // on the iPhone SE device profile (320x568, touch + mobile UA
  // + DSF 2) — the third item in the round-8 iPhone SE sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736). Same flow as rounds 717/729: hold the
  // upload POST for 2s so Enter lands mid-upload — the composer
  // must keep the text and send nothing until the upload lands;
  // once the 📎 chip appears, Enter sends the message with the
  // file attached. Phone difference: register inline (the
  // welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Upload Racer");
    await page.getByPlaceholder("Email").fill(`r739-race-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Upload Race Room");
    // Hold the upload POST for 2s so Enter lands mid-upload.
    await page.route("**/attachments", async (route) => {
      if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("upload race test");
    await page.locator('input[type="file"]').first().setInputFiles({ name: "race.png", buffer: tinyPng, mimeType: "image/png" });
    await composer.press("Enter");
    // Before the fix send() read attachment?.id (still null mid-upload) and
    // the message went out without the file; the chip only appeared after.
    await expect(composer).toHaveValue("upload race test");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "upload race test" })).toHaveCount(0);
    // Once the upload lands the chip appears, Enter sends with the file.
    await expect(page.getByText("race.png", { exact: true })).toBeVisible();
    await composer.press("Enter");
    const sent = page.locator("article[data-message-id]").filter({ hasText: "upload race test" }).first();
    await expect(sent).toBeVisible();
    await expect(sent.getByRole("button", { name: /Preview image/ })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("selecting the same file twice uploads it twice on iPhone SE (round 740)", async ({ browser }: { browser: Browser }) => {
  // Round 740: the round-8 desktop same-file-twice check
  // re-checked on the iPhone SE device profile (320x568, touch +
  // mobile UA + DSF 2) — the fourth item in the round-8 iPhone
  // SE sweep (iPhone 15 done in rounds 715-726, Galaxy S24 in
  // rounds 722/725/727-736). Same flow as rounds 718/730: pick
  // dup.png, the 📎 chip appears, the file input value is
  // cleared after the pick; send a message, pick the same file
  // again, the chip appears again. Phone difference: register
  // inline (the welcome hero is hidden at phone widths, so the
  // file's register helper asserting "Make plans together" would
  // fail); the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Dup Uploader");
    await page.getByPlaceholder("Email").fill(`r740-dup-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Dup Room");
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({ name: "dup.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(page.getByText("dup.png", { exact: true })).toBeVisible();
    // The fix clears the input value after each pick. Without it the value
    // stays "C:\\fakepath\\dup.png", and the browser fires no change event
    // when the user picks the same file again in the file picker — the
    // second pick is silently ignored. (Playwright's setInputFiles always
    // fires change, so the cleared value itself is what this test pins.)
    await expect.poll(async () => fileInput.evaluate((el) => (el as HTMLInputElement).value)).toBe("");
    await sendMessage(page, "first dup");
    await fileInput.setInputFiles({ name: "dup.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(page.getByText("dup.png", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the drawer stays closed on fresh load at phone width so Send stays clickable on iPhone SE (round 741)", async ({ browser }: { browser: Browser }) => {
  // Round 741: the round-8 desktop 1024px drawer-default check
  // re-checked on the iPhone SE device profile (320x568, touch +
  // mobile UA + DSF 2) — the fifth item in the round-8 iPhone SE
  // sweep (iPhone 15 done in rounds 715-726, Galaxy S24 in
  // rounds 722/725/727-736). Same check as rounds 719/731:
  // reload with the room open, the drawer must be closed
  // (.context count 0), typing + Enter must send, and "Room
  // info" must still open the drawer on demand. Phone
  // difference: register inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); the landing signal is the
  // sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Drawer Tester");
    await page.getByPlaceholder("Email").fill(`r741-drawer-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Drawer Room");
    await page.reload();
    await expect(page.locator("header").getByText("Drawer Room")).toBeVisible();
    // Before the fix the drawer defaulted open at any width > 850px, and
    // at 851-1207px it is a fixed overlay: on a fresh load it covered
    // Send, the tray toggle and the bell, and nothing but its own close
    // button was clickable.
    await expect(page.locator(".context")).toHaveCount(0);
    await page.getByPlaceholder(/Share a thought/).fill("hello from phone");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "hello from phone" }).first()).toBeVisible();
    // The drawer itself still works: Room info opens it on demand.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});

test("a nonexistent Ollama model fails with a specific error, not the generic one, on iPhone SE (round 742)", async ({ browser }: { browser: Browser }) => {
  // Round 742: the round-8 desktop bad-Ollama-model check
  // re-checked on the iPhone SE device profile (320x568, touch +
  // mobile UA + DSF 2) — the sixth item in the round-8 iPhone SE
  // sweep (iPhone 15 done in rounds 715-726, Galaxy S24 in
  // rounds 722/725/727-736). Same flow as rounds 720/732: add a
  // helper with provider ollama and model "qwen3:99b-nonexistent",
  // @-mention it — the run card must say "Cannot reach Ollama",
  // never the generic "Agent generation failed". Phone
  // difference: register inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); the landing signal is the
  // sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Error Path Tester");
    await page.getByPlaceholder("Email").fill(`r742-err-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Error Path Room");
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("BadModel");
    await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await page.getByRole("button", { name: "Advanced settings" }).click();
    await page.locator('select[name="provider"]').selectOption("ollama");
    await page.locator('input[name="model"]').fill("qwen3:99b-nonexistent");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "BadModel" })).toBeVisible();
    // Before the fix every provider failure collapsed to the same
    // "Agent generation failed": httpx.InvalidURL (not an HTTPError
    // subclass) escaped the adapters and run_agent flattened it.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@BadModel hello slow world");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Cannot reach Ollama")).toBeVisible({ timeout: 30000 });
    await expect(card.getByText("Agent generation failed")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("Chinese mode shows localized message timestamps and reaction labels on iPhone SE (round 743)", async ({ browser }: { browser: Browser }) => {
  // Round 743: the round-8 desktop Chinese-timestamp check
  // re-checked on the iPhone SE device profile (320x568, touch +
  // mobile UA + DSF 2) — the seventh item in the round-8 iPhone
  // SE sweep (iPhone 15 done in rounds 715-726, Galaxy S24 in
  // rounds 722/725/727-736). Same flow as rounds 721/733: send a
  // message, switch to Chinese via the room ⋯ menu — the message
  // <time> must render 24-hour zh-CN time (no AM/PM marker) and
  // the reaction buttons must carry the Chinese aria-label
  // "回应 👍" instead of "React 👍". Phone difference: register
  // inline (the welcome hero is hidden at phone widths, so the
  // file's register helper asserting "Make plans together" would
  // fail); the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Zh Time Tester");
    await page.getByPlaceholder("Email").fill(`r743-zhtime-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Zh Time Room");
    await page.getByPlaceholder(/Share a thought/).fill("what time is it");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "what time is it" }).first()).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "中文" }).click();
    // Before the fix the message <time> used toLocaleTimeString() with no
    // locale, so it stayed "12:37:19 AM" in Chinese mode; the reaction
    // buttons' aria-labels were hardcoded English too. zh-CN uses the
    // 24-hour clock, so the localized time has no AM/PM marker at all.
    const time = page.locator("article[data-message-id] time").first();
    await expect(time).toHaveText(/^\d{2}:\d{2}$/);
    // Round 1054: reactions moved into the ⋯ menu — open it
    // first (the ⋯ is the only .msg-action button left in the
    // header; class locator works in zh mode too).
    await page.locator("article[data-message-id] .msg-head .msg-action").first().click();
    await expect(page.locator('button[aria-label="回应 👍"]')).toHaveCount(1);
    await expect(page.locator('button[aria-label="React 👍"]')).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the People row Message button is fully visible on iPhone SE (round 744)", async ({ browser }: { browser: Browser }) => {
  // Round 744: the round-8 desktop 320px People-row check
  // re-checked with the owner on the iPhone SE device profile
  // (320x568, touch + mobile UA + DSF 2) and the member on
  // desktop — the eighth item in the round-8 iPhone SE sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736). Same flow as round 722: owner invites the
  // member by email, member joins, owner opens "Room info" —
  // the member row's Message button must sit fully inside the
  // 375px viewport. Before the fix the member row did not wrap:
  // the Message button ran past the viewport edge, reachable
  // only by scrolling the drawer sideways.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r744-ppl-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "People Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("People Owner");
    await owner.getByPlaceholder("Email").fill(`r744-ppl-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "People Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("People Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toHaveCount(1);
    const button = owner.getByRole("button", { name: "Message", exact: true });
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a long unbroken poll option wraps instead of overflowing on iPhone SE (round 745)", async ({ browser }: { browser: Browser }) => {
  // Round 745: the round-8 desktop 320px poll-overflow check
  // re-checked on the iPhone SE device profile (320x568, touch +
  // mobile UA + DSF 2) — the ninth item in the round-8 iPhone SE
  // sweep (iPhone 15 done in rounds 715-726, Galaxy S24 in
  // rounds 722/725/727-736). Same flow as round 725: create a
  // poll with a 70-char unbroken token as question and option,
  // reload, open the drawer and the Vote tab — the option label,
  // the question and the document must all stay inside the 375px
  // viewport. Phone differences: register inline (the welcome
  // hero is hidden at phone widths, so the file's register
  // helper asserting "Make plans together" would fail); the
  // landing signal is the sidebar's "New room" button; the
  // drawer starts closed below 1208px, so "Room info" opens it
  // (round-672 lesson).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Poll Overflow Tester");
    await page.getByPlaceholder("Email").fill(`r745-poll-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Poll Overflow Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    const longToken = "X".repeat(70);
    await page.getByPlaceholder("What should we choose?").fill(longToken);
    await page.getByPlaceholder(/One option per line/).fill(`${longToken}\nShort option`);
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText(longToken).first()).toBeVisible();
    await page.reload();
    await expect(page.locator("header").getByText("Poll Overflow Room")).toBeVisible();
    // At phone widths the drawer is closed by default; open it on demand.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    // Before the fix the option label span ran far past the viewport
    // with no wrap, no ellipsis, no scroll.
    const labelSpan = page.locator(".context button span").filter({ hasText: longToken }).first();
    const box = await labelSpan.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    const question = page.locator(".context b").filter({ hasText: longToken }).first();
    const qbox = await question.boundingBox();
    expect(qbox!.x + qbox!.width).toBeLessThanOrEqual(320);
    const docW = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(docW).toBe(320);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the quick-suggestions tray on iPhone SE (round 746)", async ({ browser }: { browser: Browser }) => {
  // Round 746: the round-8 desktop tray-Escape check re-checked
  // on the iPhone SE device profile (320x568, touch + mobile UA
  // + DSF 2) — the tenth item in the round-8 iPhone SE sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736). Same flow as rounds 723/734: open the
  // quick-suggestions tray with the ✦ toggle, the tray panel
  // appears, Escape closes it. Phone difference: register inline
  // (the welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Tray Escaper");
    await page.getByPlaceholder("Email").fill(`r746-tray-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Tray Room");
    const toggle = page.getByRole("button", { name: "Quick suggestions", exact: true });
    await expect(toggle).toBeVisible({ timeout: 15000 });
    await toggle.click();
    await expect(page.locator(".tray-panel")).toHaveCount(1);
    // Before the fix every other floating panel (notifications, room menu,
    // dialogs, DM) closed on Escape, but the tray did not: only its ×
    // button or the ✦ toggle closed it.
    await page.keyboard.press("Escape");
    await expect(page.locator(".tray-panel")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting a replied-to message does not leak the original into the reply on iPhone SE (round 747)", async ({ browser }: { browser: Browser }) => {
  // Round 747: the round-8 desktop reply-delete check re-checked
  // on the iPhone SE device profile (320x568, touch + mobile UA
  // + DSF 2) — the eleventh item in the round-8 iPhone SE sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736). Same flow as rounds 724/735: reply to
  // "original line one", delete the original — the reply must
  // keep only "my reply text" with no trace of the original.
  // Phone differences: register inline (the welcome hero is
  // hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button. No hover is
  // needed at phone widths: the action-row buttons are
  // opacity-50 below the md breakpoint, so Reply and More
  // actions are clickable directly.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Chain Tester");
    await page.getByPlaceholder("Email").fill(`r747-chain-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Chain Room");
    await sendMessage(page, "original line one");
    const original = page.getByText("original line one", { exact: true });
    const originalArticle = original.locator("xpath=ancestor::article");
    await originalArticle.getByRole("button", { name: "More actions" }).click();
    await originalArticle.getByRole("button", { name: "Reply" }).click();
    await expect(page.getByText(/Replying to/)).toBeVisible();
    await sendMessage(page, "my reply text");
    // Delete the original (native confirm).
    page.once("dialog", (dialog) => dialog.accept());
    await originalArticle.getByRole("button", { name: "More actions" }).click();
    await originalArticle.getByRole("button", { name: "Delete" }).click();
    // Before the fix the reply body became "Replying to Chain Tester:
    // original line one" + "my reply text" once reply_to vanished with the
    // deleted parent, because displayContent only stripped the baked quote
    // when reply_to was present.
    await expect(page.locator("article[data-message-id]").filter({ hasText: "original line one" })).toHaveCount(0, { timeout: 15000 });
    const reply = page.locator("article[data-message-id]").filter({ hasText: "my reply text" }).first();
    await expect(reply).toBeVisible();
    await expect(reply).toContainText("my reply text");
  } finally {
    await ctx.close();
  }
});

test("the export filename uses the local date, not UTC, on iPhone SE (round 748)", async ({ browser }: { browser: Browser }) => {
  // Round 748: the round-8 desktop export-filename check
  // re-checked on the iPhone SE device profile (320x568, touch +
  // mobile UA + DSF 2) with timezoneId America/Los_Angeles —
  // the last item in the round-8 iPhone SE sweep (iPhone 15 done
  // in rounds 715-726, Galaxy S24 in rounds 722/725/727-736).
  // Same flow as rounds 726/736: freeze the clock at 02:00 UTC
  // (18:00 the previous day in Los Angeles), click "Export
  // data" — the file must be named hearthroom-data-2026-11-06.json
  // (local date), not 2026-11-07 (UTC). Phone differences:
  // register inline (the welcome hero is hidden at phone widths,
  // so the file's register helper asserting "Make plans together"
  // would fail); the landing signal is the sidebar's "New room"
  // button. Same two round-726 findings apply: under mobile
  // emulation a blob-URL a[download] click fires no Playwright
  // download event, so the filename is asserted via the anchor's
  // download attribute (captured by patching
  // HTMLAnchorElement.click); and the Next.js dev overlay
  // <nextjs-portal> can cover this bottom-left sidebar button, so
  // the button is clicked with a direct el.click() instead of a
  // pointer click.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"], timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.addInitScript(() => {
      (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads = [];
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        if (this.download) (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads.push(this.download);
      };
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Export Dater");
    await page.getByPlaceholder("Email").fill(`r748-export-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    // Freeze the clock at 02:00 UTC: 18:00 the previous day in Los Angeles.
    await page.clock.setFixedTime(new Date("2026-11-07T02:00:00Z"));
    await page.locator("aside").getByTitle("Account settings").click();
    await page.getByRole("button", { name: "Download my data", exact: true }).evaluate((el) => (el as HTMLElement).click());
    // Before the fix the name used toISOString (UTC): 2026-11-07.
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads)).toEqual(["hearthroom-data-2026-11-06.json"]);
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("clicking a notification scrolls to the target message on Pixel 6a (round 749)", async ({ browser }: { browser: Browser }) => {
  // Round 749: the round-8 desktop notification-jump check
  // re-checked with the member on the Pixel 6a device profile
  // (412x892, touch + mobile UA + DSF 2.63) and the owner on
  // desktop — the first item in the round-8 Pixel 6a sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736, iPhone SE in rounds 737-748). Same flow as
  // rounds 715/727/737: owner invites the member, sends
  // "@Notif Member first ping deep" then 30 fillers; the member
  // opens the Notifications panel and clicks the ping — the
  // target message must scroll into the viewport
  // (viewport-height bound 892 for this device). Phone
  // differences: the member registers inline (the welcome hero
  // is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); invite-join on
  // phone auto-opens the room (round-654 lesson).
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const memberEmail = `r749-notif-${unique}@example.com`;
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Notif Owner", `r749-notif-owner-${unique}@example.com`);
    await inviteAndJoin(owner, member, "Notif Room", memberEmail);
    // The ping lands first, then 30 fillers push it far above the viewport.
    await sendMessage(owner, "@Notif Member first ping deep");
    for (let i = 1; i <= 30; i++) await sendMessage(owner, `filler ${i}`);
    // Let the member's 2s poll pick the messages up at the bottom.
    await expect(member.locator("article[data-message-id]").filter({ hasText: "filler 30" }).first()).toBeVisible();
    await member.locator("header").getByRole("button", { name: "Notifications", exact: true }).click();
    await member.locator(".floating-panel").getByRole("button", { name: /first ping deep/ }).click();
    const target = member.locator("article[data-message-id]").filter({ hasText: "first ping deep" }).first();
    await expect.poll(async () => (await target.boundingBox())?.y ?? -1).toBeGreaterThan(0);
    await expect.poll(async () => {
      const box = await target.boundingBox();
      return box ? box.y + box.height : 9999;
    }).toBeLessThan(892);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the notification panel lists every notification, not just eight, on Pixel 6a (round 750)", async ({ browser }: { browser: Browser }) => {
  // Round 750: the round-8 desktop notification-list check
  // re-checked with the member on the Pixel 6a device profile
  // (412x892, touch + mobile UA + DSF 2.63) and the owner on
  // desktop — the second item in the round-8 Pixel 6a sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736, iPhone SE in rounds 737-748). Same flow as
  // rounds 716/728/738: owner invites the member, sends 10
  // "@Notif Member ping N" messages; the member opens the
  // Notifications panel — all 10 unread notifications must be
  // listed (before the fix the panel rendered items.slice(0, 8)
  // while the bell counted all unread). Phone differences: the
  // member registers inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); invite-join on phone
  // auto-opens the room (round-654 lesson).
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const memberEmail = `r750-notif8-${unique}@example.com`;
  try {
    await member.goto("/");
    await member.getByRole("button", { name: "Need an account? Register" }).click();
    await member.getByPlaceholder("Display name").fill("Notif Member");
    await member.getByPlaceholder("Email").fill(memberEmail);
    await member.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await member.getByRole("checkbox").check();
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(owner, "Notif Owner", `r750-notif8-owner-${unique}@example.com`);
    await inviteAndJoin(owner, member, "Notif List Room", memberEmail);
    for (let i = 1; i <= 10; i++) await sendMessage(owner, `@Notif Member ping ${i}`);
    await member.locator("header").getByRole("button", { name: "Notifications", exact: true }).click();
    await expect(member.locator(".notification-unread")).toHaveCount(10);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("sending while an attachment uploads waits instead of dropping it on Pixel 6a (round 751)", async ({ browser }: { browser: Browser }) => {
  // Round 751: the round-8 desktop upload-race check re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63) — the third item in the round-8 Pixel 6a sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736, iPhone SE in rounds 737-748). Same flow as
  // rounds 717/729/739: hold the upload POST for 2s so Enter
  // lands mid-upload — the composer must keep the text and send
  // nothing until the upload lands; once the 📎 chip appears,
  // Enter sends the message with the file attached. Phone
  // difference: register inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); the landing signal is the
  // sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Upload Racer");
    await page.getByPlaceholder("Email").fill(`r751-race-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Upload Race Room");
    // Hold the upload POST for 2s so Enter lands mid-upload.
    await page.route("**/attachments", async (route) => {
      if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("upload race test");
    await page.locator('input[type="file"]').first().setInputFiles({ name: "race.png", buffer: tinyPng, mimeType: "image/png" });
    await composer.press("Enter");
    // Before the fix send() read attachment?.id (still null mid-upload) and
    // the message went out without the file; the chip only appeared after.
    await expect(composer).toHaveValue("upload race test");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "upload race test" })).toHaveCount(0);
    // Once the upload lands the chip appears, Enter sends with the file.
    await expect(page.getByText("race.png", { exact: true })).toBeVisible();
    await composer.press("Enter");
    const sent = page.locator("article[data-message-id]").filter({ hasText: "upload race test" }).first();
    await expect(sent).toBeVisible();
    await expect(sent.getByRole("button", { name: /Preview image/ })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("selecting the same file twice uploads it twice on Pixel 6a (round 752)", async ({ browser }: { browser: Browser }) => {
  // Round 752: the round-8 desktop same-file-twice check
  // re-checked on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.63) — the fourth item in the round-8 Pixel
  // 6a sweep (iPhone 15 done in rounds 715-726, Galaxy S24 in
  // rounds 722/725/727-736, iPhone SE in rounds 737-748). Same
  // flow as rounds 718/730/740: pick dup.png, the 📎 chip
  // appears, the file input value is cleared after the pick;
  // send a message, pick the same file again, the chip appears
  // again. Phone difference: register inline (the welcome hero
  // is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Dup Uploader");
    await page.getByPlaceholder("Email").fill(`r752-dup-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Dup Room");
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({ name: "dup.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(page.getByText("dup.png", { exact: true })).toBeVisible();
    // The fix clears the input value after each pick. Without it the value
    // stays "C:\\fakepath\\dup.png", and the browser fires no change event
    // when the user picks the same file again in the file picker — the
    // second pick is silently ignored. (Playwright's setInputFiles always
    // fires change, so the cleared value itself is what this test pins.)
    await expect.poll(async () => fileInput.evaluate((el) => (el as HTMLInputElement).value)).toBe("");
    await sendMessage(page, "first dup");
    await fileInput.setInputFiles({ name: "dup.png", buffer: tinyPng, mimeType: "image/png" });
    await expect(page.getByText("dup.png", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the drawer stays closed on fresh load at phone width so Send stays clickable on Pixel 6a (round 753)", async ({ browser }: { browser: Browser }) => {
  // Round 753: the round-8 desktop 1024px drawer-default check
  // re-checked on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.63) — the fifth item in the round-8 Pixel
  // 6a sweep (iPhone 15 done in rounds 715-726, Galaxy S24 in
  // rounds 722/725/727-736, iPhone SE in rounds 737-748). Same
  // check as rounds 719/731/741: reload with the room open, the
  // drawer must be closed (.context count 0), typing + Enter
  // must send, and "Room info" must still open the drawer on
  // demand. Phone difference: register inline (the welcome hero
  // is hidden at phone widths, so the file's register helper
  // asserting "Make plans together" would fail); the landing
  // signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Drawer Tester");
    await page.getByPlaceholder("Email").fill(`r753-drawer-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Drawer Room");
    await page.reload();
    await expect(page.locator("header").getByText("Drawer Room")).toBeVisible();
    // Before the fix the drawer defaulted open at any width > 850px, and
    // at 851-1207px it is a fixed overlay: on a fresh load it covered
    // Send, the tray toggle and the bell, and nothing but its own close
    // button was clickable.
    await expect(page.locator(".context")).toHaveCount(0);
    await page.getByPlaceholder(/Share a thought/).fill("hello from phone");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "hello from phone" }).first()).toBeVisible();
    // The drawer itself still works: Room info opens it on demand.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});

test("a nonexistent Ollama model fails with a specific error, not the generic one, on Pixel 6a (round 754)", async ({ browser }: { browser: Browser }) => {
  // Round 754: the round-8 desktop bad-Ollama-model check
  // re-checked on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.63) — the sixth item in the round-8 Pixel
  // 6a sweep (iPhone 15 done in rounds 715-726, Galaxy S24 in
  // rounds 722/725/727-736, iPhone SE in rounds 737-748). Same
  // flow as rounds 720/732/742: add a helper with provider
  // ollama and model "qwen3:99b-nonexistent", @-mention it — the
  // run card must say "Cannot reach Ollama", never the generic
  // "Agent generation failed". Phone difference: register inline
  // (the welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Error Path Tester");
    await page.getByPlaceholder("Email").fill(`r754-err-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Error Path Room");
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("BadModel");
    await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await page.getByRole("button", { name: "Advanced settings" }).click();
    await page.locator('select[name="provider"]').selectOption("ollama");
    await page.locator('input[name="model"]').fill("qwen3:99b-nonexistent");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "BadModel" })).toBeVisible();
    // Before the fix every provider failure collapsed to the same
    // "Agent generation failed": httpx.InvalidURL (not an HTTPError
    // subclass) escaped the adapters and run_agent flattened it.
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@BadModel hello slow world");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Cannot reach Ollama")).toBeVisible({ timeout: 30000 });
    await expect(card.getByText("Agent generation failed")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("Chinese mode shows localized message timestamps and reaction labels on Pixel 6a (round 755)", async ({ browser }: { browser: Browser }) => {
  // Round 755: the round-8 desktop Chinese-timestamp check
  // re-checked on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.63) — the seventh item in the round-8
  // Pixel 6a sweep (iPhone 15 done in rounds 715-726, Galaxy S24
  // in rounds 722/725/727-736, iPhone SE in rounds 737-748).
  // Same flow as rounds 721/733/743: send a message, switch to
  // Chinese via the room ⋯ menu — the message <time> must render
  // 24-hour zh-CN time (no AM/PM marker) and the reaction
  // buttons must carry the Chinese aria-label "回应 👍" instead
  // of "React 👍". Phone difference: register inline (the
  // welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Zh Time Tester");
    await page.getByPlaceholder("Email").fill(`r755-zhtime-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Zh Time Room");
    await page.getByPlaceholder(/Share a thought/).fill("what time is it");
    await page.keyboard.press("Enter");
    await expect(page.locator("article[data-message-id]").filter({ hasText: "what time is it" }).first()).toBeVisible();
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "中文" }).click();
    // Before the fix the message <time> used toLocaleTimeString() with no
    // locale, so it stayed "12:37:19 AM" in Chinese mode; the reaction
    // buttons' aria-labels were hardcoded English too. zh-CN uses the
    // 24-hour clock, so the localized time has no AM/PM marker at all.
    const time = page.locator("article[data-message-id] time").first();
    await expect(time).toHaveText(/^\d{2}:\d{2}$/);
    // Round 1054: reactions moved into the ⋯ menu — open it
    // first (the ⋯ is the only .msg-action button left in the
    // header; class locator works in zh mode too).
    await page.locator("article[data-message-id] .msg-head .msg-action").first().click();
    await expect(page.locator('button[aria-label="回应 👍"]')).toHaveCount(1);
    await expect(page.locator('button[aria-label="React 👍"]')).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the People row Message button is fully visible on Pixel 6a (round 756)", async ({ browser }: { browser: Browser }) => {
  // Round 756: the round-8 desktop 320px People-row check
  // re-checked with the owner on the Pixel 6a device profile
  // (412x892, touch + mobile UA + DSF 2.63) and the member on
  // desktop — the eighth item in the round-8 Pixel 6a sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736, iPhone SE in rounds 737-748). Same flow as
  // rounds 722/744: owner invites the member by email, member
  // joins, owner opens "Room info" — the member row's Message
  // button must sit fully inside the 412px viewport. Before the
  // fix the member row did not wrap: the Message button ran past
  // the viewport edge, reachable only by scrolling the drawer
  // sideways.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r756-ppl-member-${unique}@example.com`;
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await register(member, "People Member", memberEmail);
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("People Owner");
    await owner.getByPlaceholder("Email").fill(`r756-ppl-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "People Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("People Room")).toBeVisible();
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toHaveCount(1);
    const button = owner.getByRole("button", { name: "Message", exact: true });
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(412);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a long unbroken poll option wraps instead of overflowing on Pixel 6a (round 757)", async ({ browser }: { browser: Browser }) => {
  // Round 757: the round-8 desktop 320px poll-overflow check
  // re-checked on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.63) — the ninth item in the round-8 Pixel
  // 6a sweep (iPhone 15 done in rounds 715-726, Galaxy S24 in
  // rounds 722/725/727-736, iPhone SE in rounds 737-748). Same
  // flow as rounds 725/745: create a poll with a 70-char
  // unbroken token as question and option, reload, open the
  // drawer and the Vote tab — the option label, the question and
  // the document must all stay inside the 412px viewport. Phone
  // differences: register inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); the landing signal is the
  // sidebar's "New room" button; the drawer starts closed below
  // 1208px, so "Room info" opens it (round-672 lesson).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Poll Overflow Tester");
    await page.getByPlaceholder("Email").fill(`r757-poll-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Poll Overflow Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    const longToken = "X".repeat(70);
    await page.getByPlaceholder("What should we choose?").fill(longToken);
    await page.getByPlaceholder(/One option per line/).fill(`${longToken}\nShort option`);
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText(longToken).first()).toBeVisible();
    await page.reload();
    await expect(page.locator("header").getByText("Poll Overflow Room")).toBeVisible();
    // At phone widths the drawer is closed by default; open it on demand.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toHaveCount(1);
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    // Before the fix the option label span ran far past the viewport
    // with no wrap, no ellipsis, no scroll.
    const labelSpan = page.locator(".context button span").filter({ hasText: longToken }).first();
    const box = await labelSpan.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(412);
    const question = page.locator(".context b").filter({ hasText: longToken }).first();
    const qbox = await question.boundingBox();
    expect(qbox!.x + qbox!.width).toBeLessThanOrEqual(412);
    const docW = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(docW).toBe(412);
  } finally {
    await ctx.close();
  }
});

test("Escape closes the quick-suggestions tray on Pixel 6a (round 758)", async ({ browser }: { browser: Browser }) => {
  // Round 758: the round-8 desktop tray-Escape check re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63) — the tenth item in the round-8 Pixel 6a sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736, iPhone SE in rounds 737-748). Same flow as
  // rounds 723/734/746: open the quick-suggestions tray with the
  // ✦ toggle, the tray panel appears, Escape closes it. Phone
  // difference: register inline (the welcome hero is hidden at
  // phone widths, so the file's register helper asserting "Make
  // plans together" would fail); the landing signal is the
  // sidebar's "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Tray Escaper");
    await page.getByPlaceholder("Email").fill(`r758-tray-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Tray Room");
    const toggle = page.getByRole("button", { name: "Quick suggestions", exact: true });
    await expect(toggle).toBeVisible({ timeout: 15000 });
    await toggle.click();
    await expect(page.locator(".tray-panel")).toHaveCount(1);
    // Before the fix every other floating panel (notifications, room menu,
    // dialogs, DM) closed on Escape, but the tray did not: only its ×
    // button or the ✦ toggle closed it.
    await page.keyboard.press("Escape");
    await expect(page.locator(".tray-panel")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("deleting a replied-to message does not leak the original into the reply on Pixel 6a (round 759)", async ({ browser }: { browser: Browser }) => {
  // Round 759: the round-8 desktop reply-delete check re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63) — the eleventh item in the round-8 Pixel 6a sweep
  // (iPhone 15 done in rounds 715-726, Galaxy S24 in rounds
  // 722/725/727-736, iPhone SE in rounds 737-748). Same flow as
  // rounds 724/735/747: reply to "original line one", delete the
  // original — the reply must keep only "my reply text" with no
  // trace of the original. Phone differences: register inline
  // (the welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button. No
  // hover is needed at phone widths: the action-row buttons are
  // opacity-50 below the md breakpoint, so Reply and More
  // actions are clickable directly.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Chain Tester");
    await page.getByPlaceholder("Email").fill(`r759-chain-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Chain Room");
    await sendMessage(page, "original line one");
    const original = page.getByText("original line one", { exact: true });
    const originalArticle = original.locator("xpath=ancestor::article");
    await originalArticle.getByRole("button", { name: "More actions" }).click();
    await originalArticle.getByRole("button", { name: "Reply" }).click();
    await expect(page.getByText(/Replying to/)).toBeVisible();
    await sendMessage(page, "my reply text");
    // Delete the original (native confirm).
    page.once("dialog", (dialog) => dialog.accept());
    await originalArticle.getByRole("button", { name: "More actions" }).click();
    await originalArticle.getByRole("button", { name: "Delete" }).click();
    // Before the fix the reply body became "Replying to Chain Tester:
    // original line one" + "my reply text" once reply_to vanished with the
    // deleted parent, because displayContent only stripped the baked quote
    // when reply_to was present.
    await expect(page.locator("article[data-message-id]").filter({ hasText: "original line one" })).toHaveCount(0, { timeout: 15000 });
    const reply = page.locator("article[data-message-id]").filter({ hasText: "my reply text" }).first();
    await expect(reply).toBeVisible();
    await expect(reply).toContainText("my reply text");
  } finally {
    await ctx.close();
  }
});

test("the export filename uses the local date, not UTC, on Pixel 6a (round 760)", async ({ browser }: { browser: Browser }) => {
  // Round 760: the round-8 desktop export-filename check
  // re-checked on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.63) with timezoneId America/Los_Angeles —
  // the last item in the round-8 Pixel 6a sweep (iPhone 15 done
  // in rounds 715-726, Galaxy S24 in rounds 722/725/727-736,
  // iPhone SE in rounds 737-748). Same flow as rounds 726/736/
  // 748: freeze the clock at 02:00 UTC (18:00 the previous day
  // in Los Angeles), click "Download my data" — the file must be
  // named hearthroom-data-2026-11-06.json (local date), not
  // 2026-11-07 (UTC). Phone differences: register inline (the
  // welcome hero is hidden at phone widths, so the file's
  // register helper asserting "Make plans together" would fail);
  // the landing signal is the sidebar's "New room" button. Same
  // two round-726 findings apply: under mobile emulation a
  // blob-URL a[download] click fires no Playwright download
  // event, so the filename is asserted via the anchor's download
  // attribute (captured by patching HTMLAnchorElement.click); and
  // the Next.js dev overlay <nextjs-portal> can cover this
  // bottom-left sidebar button, so the button is clicked with a
  // direct el.click() instead of a pointer click.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"], timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.addInitScript(() => {
      (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads = [];
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        if (this.download) (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads.push(this.download);
      };
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Export Dater");
    await page.getByPlaceholder("Email").fill(`r760-export-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    // Freeze the clock at 02:00 UTC: 18:00 the previous day in Los Angeles.
    await page.clock.setFixedTime(new Date("2026-11-07T02:00:00Z"));
    await page.locator("aside").getByTitle("Account settings").click();
    await page.getByRole("button", { name: "Download my data", exact: true }).evaluate((el) => (el as HTMLElement).click());
    // Before the fix the name used toISOString (UTC): 2026-11-07.
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __capturedDownloads: string[] }).__capturedDownloads)).toEqual(["hearthroom-data-2026-11-06.json"]);
    await expect(page.locator(".app-error")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
