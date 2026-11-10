import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// DM voice notes (round 10 round 4): the DM dialog had no mic button at
// all, and an audio attachment rendered as a plain download button with
// no playback. A fake media device stands in for a microphone, same as
// the room voice tests (round 5 / round 9 T25).

test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

async function register(page: Page, name: string, email?: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `r4-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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

async function setupDM(browser: Browser) {
  const unique = Date.now();
  const memberEmail = `r4-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member", memberEmail);
  await register(owner, "DM Voice Owner", `r4-owner-${unique}@example.com`);
  await createRoom(owner, "DM Voice Room");
  await owner.getByRole("button", { name: "Invite people" }).click();
  await owner.getByPlaceholder("Their email").fill(memberEmail);
  await owner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  // Close the invite dialog: it covers the People panel's Message button.
  await owner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room")).toBeVisible();
  return { ownerContext, memberContext, owner, member };
}

async function openOwnerDM(owner: Page) {
  await owner.getByRole("button", { name: "Message" }).click();
  const dialog = owner.locator(".fixed.inset-0.z-50");
  // The thread is created asynchronously on dialog open; recording
  // before it exists would silently drop the take, so wait for it.
  await Promise.race([
    owner.waitForResponse((r) => r.url().includes("/direct-threads") && r.request().method() === "POST", { timeout: 5000 }).catch(() => null),
    owner.waitForTimeout(5000),
  ]);
  return dialog;
}

test("a private chat can record and play a voice note on both sides (round 10 round 4)", async ({ browser }) => {
  test.setTimeout(180_000);
  const { ownerContext, memberContext, owner, member } = await setupDM(browser);
  try {
    const ownerDialog = await openOwnerDM(owner);
    // Before the fix there was no mic button in the dialog at all.
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    // The stop toggle keeps the "Record voice" title, like the room's.
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(0);
    await expect(ownerDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(ownerDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
    await ownerDialog.getByRole("button", { name: "Play voice note" }).click();
    const audio = ownerDialog.locator("audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
    // The other side sees the same voice note and can play it.
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(memberDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
    await memberDialog.getByRole("button", { name: "Play voice note" }).click();
    await expect(memberDialog.locator("audio")).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an offline DM voice take is queued and sent on reconnect (round 10 round 4)", async ({ browser }) => {
  test.setTimeout(180_000);
  const { ownerContext, memberContext, owner } = await setupDM(browser);
  try {
    const ownerDialog = await openOwnerDM(owner);
    await ownerContext.setOffline(true);
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await mic.click();
    await owner.waitForTimeout(2500);
    await mic.click();
    // The take is queued locally with its audio, not lost: before the
    // fix there was no DM voice path at all, and a queued DM item with
    // a voice payload would have posted with attachment_id null.
    await expect.poll(async () => owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length), { timeout: 15000 }).toBe(1);
    const queued = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued[0].thread_id).toBeTruthy();
    expect(queued[0].voice?.dataUrl).toMatch(/^data:audio/);
    await ownerContext.setOffline(false);
    await expect(ownerDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 30000 });
    await expect(ownerDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an offline DM voice take is queued and sent on reconnect at 390px (round 130)", async ({ browser }) => {
  // Round 130: the round-4 offline DM flow re-checked at 390px. Same
  // resize pattern as rounds 124/126: setup at desktop, then the
  // owner resizes to 390px and opens the drawer via "Room info" first.
  test.setTimeout(180_000);
  const { ownerContext, memberContext, owner } = await setupDM(browser);
  try {
    await owner.setViewportSize({ width: 393, height: 659 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByText("Private chat with")).toBeVisible({ timeout: 15000 });
    await ownerContext.setOffline(true);
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await mic.click();
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect.poll(async () => owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length), { timeout: 15000 }).toBe(1);
    const queued = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued[0].thread_id).toBeTruthy();
    expect(queued[0].voice?.dataUrl).toMatch(/^data:audio/);
    await ownerContext.setOffline(false);
    await expect(ownerDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 30000 });
    await expect(ownerDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an offline DM voice take is queued and sent on reconnect at 320px (round 126)", async ({ browser }) => {
  // Round 126: the round-4 offline DM flow re-checked at 320px, where
  // the DM dialog is only ~288px wide. Same resize pattern as round
  // 124: setup at desktop, then the owner resizes to 320px and opens
  // the drawer via "Room info" first.
  test.setTimeout(180_000);
  const { ownerContext, memberContext, owner } = await setupDM(browser);
  try {
    await owner.setViewportSize({ width: 320, height: 568 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByText("Private chat with")).toBeVisible({ timeout: 15000 });
    await ownerContext.setOffline(true);
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await mic.click();
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect.poll(async () => owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]").length), { timeout: 15000 }).toBe(1);
    const queued = await owner.evaluate(() => JSON.parse(localStorage.getItem("cr_offline_messages") || "[]"));
    expect(queued[0].thread_id).toBeTruthy();
    expect(queued[0].voice?.dataUrl).toMatch(/^data:audio/);
    await ownerContext.setOffline(false);
    await expect(ownerDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 30000 });
    await expect(ownerDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the DM dialog fits at 390px with an 80-char display name (round 49)", async ({ browser }) => {
  // Round 49: the DM dialog outer was `grid place-items-center` with no
  // explicit column (the pre-round-46 Modal defect), and its card is
  // max-w-lg. With an 80-char unbroken display name (the backend max)
  // the card measured 512px wide in a 393px viewport and the close
  // button sat at x=878. The outer now has grid-cols-1 and the header
  // title truncates. The member also sends a 100-char unbroken word:
  // its bubble has break-words and must not widen the card.
  test.setTimeout(180_000);
  const unique = Date.now();
  const longName = "X".repeat(80);
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, longName, `r49-member-${unique}@example.com`);
    // The shared register helper waits for the welcome hero, which is
    // hidden at phone widths; register the owner with the mobile-safe
    // landing signal instead (round 46).
    await owner.goto("/");
    await expect(owner.getByPlaceholder("Display name").or(owner.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await owner.getByRole("button", { name: "Need an account? Register" }).count()) {
      await owner.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(owner.getByPlaceholder("Display name")).toBeVisible();
    await owner.getByPlaceholder("Display name").fill("DM Probe Owner");
    await owner.getByPlaceholder("Email").fill(`r49-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Probe Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r49-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM Probe Room")).toBeVisible({ timeout: 30000 });
    const longWord = "y".repeat(100);
    await member.getByPlaceholder(/Share a thought/).fill(longWord);
    await member.getByRole("button", { name: "Send" }).click();
    await expect(member.locator("article[data-message-id]", { hasText: longWord }).first()).toBeVisible({ timeout: 15000 });
    // The drawer starts closed below 1208px; the Message button lives
    // in its People tab. Note "Message" substring-matches the header's
    // "Search messages" button, so scope to the drawer with exact: true.
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByText("Private chat with")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(393);
    const closeBtn = dialog.getByRole("button", { name: "×" });
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(393);
    await closeBtn.click();
    await expect(dialog.getByText("Private chat with")).toBeHidden();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the DM dialog fits and sends at 320px (round 53)", async ({ browser }) => {
  // Round 53: the DM form row (attach + mic + input + send) was
  // suspected of overflowing the 248px card interior at 320px — the
  // input's min-content alone is ~170px. Empirically the row shrinks
  // to 246px and the send button stays inside the card.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM Narrow Member", `r53-member-${unique}@example.com`);
    await owner.goto("/");
    await expect(owner.getByPlaceholder("Display name").or(owner.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await owner.getByRole("button", { name: "Need an account? Register" }).count()) {
      await owner.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(owner.getByPlaceholder("Display name")).toBeVisible();
    await owner.getByPlaceholder("Display name").fill("DM Narrow Owner");
    await owner.getByPlaceholder("Email").fill(`r53-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Narrow Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r53-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM Narrow Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByText("Private chat with")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "dialog card box").toBeTruthy();
    expect(cardBox!.width, "dialog card width").toBeLessThanOrEqual(320);
    const closeBox = await dialog.getByRole("button", { name: "×" }).boundingBox();
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(320);
    const sendBtn = dialog.getByRole("button", { name: "Send" });
    const sendBox = await sendBtn.boundingBox();
    expect(sendBox, "send button box").toBeTruthy();
    expect(sendBox!.x + sendBox!.width, "send right edge").toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
    await dialog.getByPlaceholder(/Write a private message/).fill("R53DM hello");
    await sendBtn.click();
    await expect(dialog.getByText("R53DM hello")).toBeVisible({ timeout: 15000 });
    await dialog.getByRole("button", { name: "×" }).click();
    await expect(dialog.getByText("Private chat with")).toBeHidden();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the DM dialog fits at 320px with an 80-char display name (round 72)", async ({ browser }) => {
  // Round 72: the round-49 fix (grid-cols-1 outer + truncating title)
  // re-checked at 320px, where the card is only ~288px wide.
  test.setTimeout(180_000);
  const unique = Date.now();
  const longName = "X".repeat(80);
  const ownerContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, longName, `r72-member-${unique}@example.com`);
    await owner.goto("/");
    await expect(owner.getByPlaceholder("Display name").or(owner.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await owner.getByRole("button", { name: "Need an account? Register" }).count()) {
      await owner.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(owner.getByPlaceholder("Display name")).toBeVisible();
    await owner.getByPlaceholder("Display name").fill("DM Narrow Owner");
    await owner.getByPlaceholder("Email").fill(`r72-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM Narrow Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r72-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM Narrow Room")).toBeVisible({ timeout: 30000 });
    const longWord = "y".repeat(100);
    await member.getByPlaceholder(/Share a thought/).fill(longWord);
    await member.getByRole("button", { name: "Send" }).click();
    await expect(member.locator("article[data-message-id]", { hasText: longWord }).first()).toBeVisible({ timeout: 15000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByText("Private chat with")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(320);
    const closeBtn = dialog.getByRole("button", { name: "×" });
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(320);
    // The DM form row (attach + mic + input + send) must fit the
    // ~248px card interior and send (round 53 checked the row at 320px
    // with a short name; this is the same row under the long name).
    const sendBtn = dialog.getByRole("button", { name: "Send", exact: true });
    const sendBox = await sendBtn.boundingBox();
    expect(sendBox, "send button box").toBeTruthy();
    expect(sendBox!.x + sendBox!.width, "send button right edge").toBeLessThanOrEqual(box!.x + box!.width);
    await dialog.getByPlaceholder(/Write a private message/).fill("narrow reply");
    await sendBtn.click();
    await expect(dialog.getByText("narrow reply")).toBeVisible({ timeout: 15000 });
    await closeBtn.click();
    await expect(dialog.getByText("Private chat with")).toBeHidden();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});
