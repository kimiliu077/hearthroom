import { expect, test, type Browser, type Page } from "@playwright/test";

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
  await expect(page.getByText("📎 race.png", { exact: true })).toBeVisible();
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
  await expect(page.getByText("📎 dup.png", { exact: true })).toBeVisible();
  // The fix clears the input value after each pick. Without it the value
  // stays "C:\fakepath\dup.png", and the browser fires no change event
  // when the user picks the same file again in the file picker — the
  // second pick is silently ignored. (Playwright's setInputFiles always
  // fires change, so the cleared value itself is what this test pins.)
  await expect.poll(async () => fileInput.evaluate((el) => (el as HTMLInputElement).value)).toBe("");
  await sendMessage(page, "first dup");
  await fileInput.setInputFiles({ name: "dup.png", buffer: tinyPng, mimeType: "image/png" });
  await expect(page.getByText("📎 dup.png", { exact: true })).toBeVisible();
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
  await expect(time).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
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
  // Reply lives in the message action row (visible on hover), not in the
  // ⋯ menu: opening the menu first leaves it covered by the dropdown.
  await originalArticle.hover();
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
    await page.getByRole("button", { name: "Export data", exact: true }).click();
    const download = await downloadPromise;
    // Before the fix the name used toISOString (UTC): 2026-11-07.
    expect(download.suggestedFilename()).toBe("commonroom-data-2026-11-06.json");
  } finally {
    await ctx.close();
  }
});
