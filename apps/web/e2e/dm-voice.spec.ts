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

async function waitForDMVoiceSent(owner: Page) {
  // The owner's voice take renders optimistically, so the member's
  // dialog load races the send POST: if the member opens the dialog
  // before the POST lands, the thread loads without the voice note
  // and the member misses it (round 219 full-file run, round 223
  // probe — both passed on immediate re-run). Wait for the POST to
  // /direct-threads/*/messages to settle, or 5s if it already
  // landed, before the member opens the dialog.
  await Promise.race([
    owner.waitForResponse(
      (r) => r.url().includes("/direct-threads/") && r.url().includes("/messages") && r.request().method() === "POST",
      { timeout: 5000 },
    ).catch(() => null),
    owner.waitForTimeout(5000),
  ]);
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
    await waitForDMVoiceSent(owner);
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
    const mic = ownerDialog.locator('button[title="Record voice"]');
    // The mic is disabled until the DM thread exists (page.tsx:
    // disabled={!thread}); openOwnerDM only waits for the thread
    // POST up to 5s, so wait for the mic itself before going
    // offline (round 270 gate flake, round 126).
    await expect(mic).toBeEnabled({ timeout: 15000 });
    await ownerContext.setOffline(true);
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
    // The drawer starts open at desktop width and the resize handler
    // closes it on the downward crossing — wait for that close to
    // settle before the visibility check below, or the check can see
    // the still-open drawer, skip the Room info click, and the
    // drawer then closes underneath it (gate flakes, rounds
    // 130/157/180).
    await expect(owner.locator(".context")).toHaveCount(0, { timeout: 15000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const mic = ownerDialog.locator('button[title="Record voice"]');
    // The mic is disabled until the DM thread exists (page.tsx:
    // disabled={!thread}); wait for the thread before going offline,
    // or the offline cut can strand thread creation and the mic
    // stays disabled forever (round 270 gate flake, round 126).
    await expect(mic).toBeEnabled({ timeout: 15000 });
    await ownerContext.setOffline(true);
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
    // The drawer starts open at desktop width and the resize handler
    // closes it on the downward crossing — wait for that close to
    // settle before the visibility check below, or the check can see
    // the still-open drawer, skip the Room info click, and the
    // drawer then closes underneath it (gate flakes, rounds
    // 130/157/180).
    await expect(owner.locator(".context")).toHaveCount(0, { timeout: 15000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const mic = ownerDialog.locator('button[title="Record voice"]');
    // The mic is disabled until the DM thread exists (page.tsx:
    // disabled={!thread}); wait for the thread before going offline,
    // or the offline cut can strand thread creation and the mic
    // stays disabled forever (round 270 gate flake, round 126).
    await expect(mic).toBeEnabled({ timeout: 15000 });
    await ownerContext.setOffline(true);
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
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(393);
    const closeBtn = dialog.getByRole("button", { name: "×" });
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(393);
    await closeBtn.click();
    await expect(dialog.getByPlaceholder("Write a private message")).toBeHidden();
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
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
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
    await expect(dialog.getByPlaceholder("Write a private message")).toBeHidden();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an online DM voice note records and plays at 390px (round 157)", async ({ browser }) => {
  // Round 157: the round-4 online DM voice flow re-checked at 390px.
  // Desktop online flow covered in the first test; 390px previously
  // only covered the offline queue (rounds 126/130). Same resize
  // pattern as round 130: setup at desktop, then resize.
  test.setTimeout(180_000);
  const { ownerContext, memberContext, owner, member } = await setupDM(browser);
  try {
    await owner.setViewportSize({ width: 393, height: 659 });
    // The drawer starts open at desktop width and the resize handler
    // closes it on the downward crossing — wait for that close to
    // settle before the visibility check below, or the check can see
    // the still-open drawer, skip the Room info click, and the
    // drawer then closes underneath it (gate flakes, rounds
    // 130/157/180).
    await expect(owner.locator(".context")).toHaveCount(0, { timeout: 15000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(393);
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
    // The other side sees the same voice note.
    await waitForDMVoiceSent(owner);
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(memberDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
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
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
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
    await expect(dialog.getByPlaceholder("Write a private message")).toBeHidden();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an online DM voice note records and plays at 320px (round 180)", async ({ browser }) => {
  // Round 180: the round-157 online DM voice flow re-checked at
  // 320px. Same resize pattern: desktop setup, then the owner
  // resizes to 320px and opens the drawer via "Room info" first.
  // The dialog card, mic, and play button must all fit in 320px.
  test.setTimeout(180_000);
  const { ownerContext, memberContext, owner, member } = await setupDM(browser);
  try {
    await owner.setViewportSize({ width: 320, height: 568 });
    // The drawer starts open at desktop width and the resize handler
    // closes it on the downward crossing — wait for that close to
    // settle before the visibility check below, or the check can see
    // the still-open drawer, skip the Room info click, and the
    // drawer then closes underneath it (gate flakes, rounds
    // 130/157/180).
    await expect(owner.locator(".context")).toHaveCount(0, { timeout: 15000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(320);
    expect(box!.x + box!.width, "dialog card right edge").toBeLessThanOrEqual(320);
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    const micBox = await mic.boundingBox();
    expect(micBox, "mic button box").toBeTruthy();
    expect(micBox!.x + micBox!.width, "mic right edge").toBeLessThanOrEqual(320);
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(0);
    await expect(ownerDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    const playBtn = ownerDialog.getByRole("button", { name: "Play voice note" });
    await expect(playBtn).toBeVisible();
    const playBox = await playBtn.boundingBox();
    expect(playBox, "play button box").toBeTruthy();
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(320);
    await playBtn.click();
    const audio = ownerDialog.locator("audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
    // The other side sees the same voice note.
    await waitForDMVoiceSent(owner);
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(memberDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an online DM voice note records and plays on iPhone 14 (round 219)", async ({ browser }) => {
  // Round 219: the round-4 online DM voice flow on the iPhone 14
  // device profile (390x844, touch + mobile UA + DSF 3) — the first
  // use of the iPhone 14 profile in the suite. The 390px resize
  // pattern was covered in round 157, 320px in round 180. Setup
  // happens at desktop with known emails, then the owner logs in
  // on the iPhone 14 context (registration asserts the welcome
  // hero, hidden at <=850px).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r219-member-${unique}@example.com`;
  const ownerEmail = `r219-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member 14", memberEmail);
  await register(setupOwner, "DM Voice Owner 14", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room 14");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room 14")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    // At phone widths login lands directly in the (only) room's
    // thread view — the sidebar list is hidden while a room is open
    // (round 158 lesson) — so assert the room header, not the aside.
    await expect(owner.locator("header").getByText("DM Voice Room 14")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(390);
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(0);
    await expect(ownerDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(ownerDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
    await ownerDialog.getByRole("button", { name: "Play voice note" }).click();
    const audio = ownerDialog.locator("audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
    // The other side sees the same voice note.
    await waitForDMVoiceSent(owner);
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(memberDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an online DM voice note records and plays on Pixel 6a (round 222)", async ({ browser }) => {
  // Round 222: the round-4 online DM voice flow on the Pixel 6a
  // device profile (412x892, touch + mobile UA + DSF 2.625) — the
  // iPhone 14 variant was round 219. Setup happens at desktop with
  // known emails, then the owner logs in on the Pixel 6a context
  // (registration asserts the welcome hero, hidden at <=850px).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r222-member-${unique}@example.com`;
  const ownerEmail = `r222-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member 6a", memberEmail);
  await register(setupOwner, "DM Voice Owner 6a", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room 6a");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room 6a")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    // At phone widths login lands directly in the (only) room's
    // thread view — the sidebar list is hidden while a room is open
    // (round 219 lesson) — so assert the room header, not the aside.
    await expect(owner.locator("header").getByText("DM Voice Room 6a")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(412);
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(0);
    await expect(ownerDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(ownerDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
    await ownerDialog.getByRole("button", { name: "Play voice note" }).click();
    const audio = ownerDialog.locator("audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
    // The other side sees the same voice note.
    await waitForDMVoiceSent(owner);
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(memberDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an online DM voice note records and plays on Galaxy S24 (round 223)", async ({ browser }) => {
  // Round 223: the round-4 online DM voice flow on the Galaxy S24
  // device profile (360x780, touch + mobile UA + DSF 3) — the
  // iPhone 14 variant was round 219, Pixel 6a round 222. Setup
  // happens at desktop with known emails, then the owner logs in
  // on the Galaxy S24 context (registration asserts the welcome
  // hero, hidden at <=850px).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r223-member-${unique}@example.com`;
  const ownerEmail = `r223-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member S24", memberEmail);
  await register(setupOwner, "DM Voice Owner S24", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room S24");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room S24")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    // At phone widths login lands directly in the (only) room's
    // thread view — the sidebar list is hidden while a room is open
    // (round 219 lesson) — so assert the room header, not the aside.
    await expect(owner.locator("header").getByText("DM Voice Room S24")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(360);
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(0);
    await expect(ownerDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(ownerDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
    await ownerDialog.getByRole("button", { name: "Play voice note" }).click();
    const audio = ownerDialog.locator("audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
    // The other side sees the same voice note.
    await waitForDMVoiceSent(owner);
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(memberDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an online DM voice note records and plays on iPhone SE (round 224)", async ({ browser }) => {
  // Round 224: the round-4 online DM voice flow on the iPhone SE
  // device profile (375x667, touch + mobile UA + DSF 2) — the last
  // DM-voice profile gap (iPhone 14 round 219, Pixel 6a round 222,
  // Galaxy S24 round 223). Setup happens at desktop with known
  // emails, then the owner logs in on the iPhone SE context
  // (registration asserts the welcome hero, hidden at <=850px).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r224-member-${unique}@example.com`;
  const ownerEmail = `r224-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member SE", memberEmail);
  await register(setupOwner, "DM Voice Owner SE", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room SE");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room SE")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    // At phone widths login lands directly in the (only) room's
    // thread view — the sidebar list is hidden while a room is open
    // (round 219 lesson) — so assert the room header, not the aside.
    await expect(owner.locator("header").getByText("DM Voice Room SE")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(375);
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(0);
    await expect(ownerDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(ownerDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
    await ownerDialog.getByRole("button", { name: "Play voice note" }).click();
    const audio = ownerDialog.locator("audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
    // The other side sees the same voice note.
    await waitForDMVoiceSent(owner);
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(memberDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an online DM voice note records and plays on Pixel 6 (round 225)", async ({ browser }) => {
  // Round 225: the round-4 online DM voice flow on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625) — the
  // last cell of the DM-voice x profile matrix (iPhone 15 round
  // 157, iPhone 14 round 219, Pixel 6a round 222, Galaxy S24 round
  // 223, iPhone SE round 224). Setup happens at desktop with known
  // emails, then the owner logs in on the Pixel 6 context
  // (registration asserts the welcome hero, hidden at <=850px).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r225-member-${unique}@example.com`;
  const ownerEmail = `r225-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member P6", memberEmail);
  await register(setupOwner, "DM Voice Owner P6", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room P6");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room P6")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    // At phone widths login lands directly in the (only) room's
    // thread view — the sidebar list is hidden while a room is open
    // (round 219 lesson) — so assert the room header, not the aside.
    await expect(owner.locator("header").getByText("DM Voice Room P6")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(412);
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(0);
    await expect(ownerDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(ownerDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
    await ownerDialog.getByRole("button", { name: "Play voice note" }).click();
    const audio = ownerDialog.locator("audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
    // The other side sees the same voice note.
    await waitForDMVoiceSent(owner);
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(memberDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an online DM voice note records and plays on iPhone 15 (round 255)", async ({ browser }) => {
  // Round 255: the round-4 online DM voice flow on the iPhone 15
  // device profile (390x844, touch + mobile UA + DSF 3). Round 157
  // covered 390px only as a bare setViewportSize resize — no touch,
  // no mobile UA, no device pixel ratio — so the true iPhone 15 cell
  // of the DM-voice x profile matrix was still open. Setup happens
  // at desktop with known emails, then the owner logs in on the
  // iPhone 15 context (registration asserts the welcome hero,
  // hidden at <=850px).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r255-member-${unique}@example.com`;
  const ownerEmail = `r255-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member P15", memberEmail);
  await register(setupOwner, "DM Voice Owner P15", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room P15");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room P15")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    // At phone widths login lands directly in the (only) room's
    // thread view — the sidebar list is hidden while a room is open
    // (round 219 lesson) — so assert the room header, not the aside.
    await expect(owner.locator("header").getByText("DM Voice Room P15")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(390);
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect(ownerDialog.locator(".recording-active")).toHaveCount(0);
    await expect(ownerDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(ownerDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
    await ownerDialog.getByRole("button", { name: "Play voice note" }).click();
    const audio = ownerDialog.locator("audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
    // The other side sees the same voice note.
    await waitForDMVoiceSent(owner);
    await member.getByRole("button", { name: "Message" }).click();
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await expect(memberDialog.getByRole("button", { name: "Play voice note" })).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an offline DM voice take is queued and sent on reconnect on iPhone 15 (round 257)", async ({ browser }) => {
  // Round 257: the round-4 offline DM voice flow on the iPhone 15
  // device profile (390x844, touch + mobile UA + DSF 3). Rounds
  // 126/130 covered it only as bare setViewportSize resizes (320px /
  // 390px) — no touch, no mobile UA — so the true iPhone 15 cell
  // was still open. Setup happens at desktop with known emails,
  // then the owner logs in on the iPhone 15 context (registration
  // asserts the welcome hero, hidden at <=850px).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r257-member-${unique}@example.com`;
  const ownerEmail = `r257-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member P15", memberEmail);
  await register(setupOwner, "DM Voice Owner P15", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room P15");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room P15")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Voice Room P15")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const mic = ownerDialog.locator('button[title="Record voice"]');
    // The mic is disabled until the DM thread exists (page.tsx:
    // disabled={!thread}); wait for the thread before going offline,
    // or the offline cut can strand thread creation and the mic
    // stays disabled forever (round 270 gate flake, round 126).
    await expect(mic).toBeEnabled({ timeout: 15000 });
    await ownerContext.setOffline(true);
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

test("an offline DM voice take is queued and sent on reconnect on Pixel 6a (round 264)", async ({ browser }) => {
  // Round 264: the round-4 offline DM voice flow on the Pixel 6a
  // device profile (412x892, touch + mobile UA + DSF 2.625),
  // following the round 257 iPhone 15 template. Setup happens at
  // desktop with known emails, then the owner logs in on the
  // Pixel 6a context (registration asserts the welcome hero,
  // hidden at <=850px).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r264-member-${unique}@example.com`;
  const ownerEmail = `r264-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member P6a", memberEmail);
  await register(setupOwner, "DM Voice Owner P6a", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room P6a");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room P6a")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Voice Room P6a")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const mic = ownerDialog.locator('button[title="Record voice"]');
    // The mic is disabled until the DM thread exists (page.tsx:
    // disabled={!thread}); wait for the thread before going offline,
    // or the offline cut can strand thread creation and the mic
    // stays disabled forever (round 270 gate flake, round 126).
    await expect(mic).toBeEnabled({ timeout: 15000 });
    await ownerContext.setOffline(true);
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

test("an offline DM voice take is queued and sent on reconnect on iPhone SE (round 270)", async ({ browser }) => {
  // Round 270: the round-4 offline DM voice flow on the iPhone SE
  // device profile (375x667, touch + mobile UA + DSF 2), following
  // the round 257 iPhone 15 / round 264 Pixel 6a template. Setup
  // happens at desktop with known emails, then the owner logs in on
  // the iPhone SE context (registration asserts the welcome hero,
  // hidden at <=850px). Offline DM voice coverage so far: desktop,
  // 320px / 390px bare viewports (rounds 126/130), iPhone 15
  // (round 257) and Pixel 6a (round 264).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r270-member-${unique}@example.com`;
  const ownerEmail = `r270-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member SE", memberEmail);
  await register(setupOwner, "DM Voice Owner SE", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room SE");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room SE")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Voice Room SE")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const mic = ownerDialog.locator('button[title="Record voice"]');
    // The mic is disabled until the DM thread exists (page.tsx:
    // disabled={!thread}); wait for the thread before going offline,
    // or the offline cut can strand thread creation and the mic
    // stays disabled forever (round 270 gate flake, round 126).
    await expect(mic).toBeEnabled({ timeout: 15000 });
    await ownerContext.setOffline(true);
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

test("an offline DM voice take is queued and sent on reconnect on Pixel 6 (round 275)", async ({ browser }) => {
  // Round 275: the round-4 offline DM voice flow on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625),
  // following the round 257 iPhone 15 / round 270 iPhone SE
  // template. Setup happens at desktop with known emails, then
  // the owner logs in on the Pixel 6 context (registration
  // asserts the welcome hero, hidden at <=850px). Offline DM
  // voice coverage so far: desktop, 320px / 390px bare viewports
  // (rounds 126/130), iPhone 15 (round 257), Pixel 6a
  // (round 264) and iPhone SE (round 270); only iPhone 14 and
  // Galaxy S24 remain after this. The mic-enabled wait before
  // going offline is the round 270 hardening (the mic is
  // disabled until the DM thread exists).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r275-member-${unique}@example.com`;
  const ownerEmail = `r275-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member P6", memberEmail);
  await register(setupOwner, "DM Voice Owner P6", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room P6");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room P6")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Voice Room P6")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await expect(mic).toBeEnabled({ timeout: 15000 });
    await ownerContext.setOffline(true);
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

test("an offline DM voice take is queued and sent on reconnect on iPhone 14 (round 276)", async ({ browser }) => {
  // Round 276: the round-4 offline DM voice flow on the iPhone 14
  // device profile (390x844, touch + mobile UA + DSF 3), following
  // the round 257 iPhone 15 / round 275 Pixel 6 template. Setup
  // happens at desktop with known emails, then the owner logs in
  // on the iPhone 14 context (registration asserts the welcome
  // hero, hidden at <=850px). Offline DM voice coverage so far:
  // desktop, 320px / 390px bare viewports (rounds 126/130),
  // iPhone 15 (round 257), iPhone SE (round 270), Pixel 6
  // (round 275) and Pixel 6a (round 264); only Galaxy S24
  // remains after this. The mic-enabled wait before going
  // offline is the round 270 hardening (the mic is disabled
  // until the DM thread exists).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r276-member-${unique}@example.com`;
  const ownerEmail = `r276-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member P14", memberEmail);
  await register(setupOwner, "DM Voice Owner P14", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room P14");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room P14")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Voice Room P14")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await expect(mic).toBeEnabled({ timeout: 15000 });
    await ownerContext.setOffline(true);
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

test("an offline DM voice take is queued and sent on reconnect on Galaxy S24 (round 277)", async ({ browser }) => {
  // Round 277: the round-4 offline DM voice flow on the Galaxy S24
  // device profile (360x780, touch + mobile UA + DSF 3) — the
  // narrowest true device profile — following the round 257
  // iPhone 15 / round 276 iPhone 14 template. Setup happens at
  // desktop with known emails, then the owner logs in on the
  // Galaxy S24 context (registration asserts the welcome hero,
  // hidden at <=850px). This is the last open cell for offline DM
  // voice: desktop, 320px / 390px bare viewports (rounds 126/130),
  // iPhone 15 (round 257), iPhone 14 (round 276), iPhone SE
  // (round 270), Pixel 6 (round 275) and Pixel 6a (round 264)
  // are all covered. The mic-enabled wait before going offline
  // is the round 270 hardening (the mic is disabled until the DM
  // thread exists).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r277-member-${unique}@example.com`;
  const ownerEmail = `r277-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Voice Member S24", memberEmail);
  await register(setupOwner, "DM Voice Owner S24", ownerEmail);
  await createRoom(setupOwner, "DM Voice Room S24");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Voice Room S24")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Voice Room S24")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const mic = ownerDialog.locator('button[title="Record voice"]');
    await expect(mic).toBeEnabled({ timeout: 15000 });
    await ownerContext.setOffline(true);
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

test("the DM dialog fits and sends on Galaxy S24 (round 352)", async ({ browser }) => {
  // Round 352: the round-53 DM dialog flow (320px) re-checked on
  // the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). The dialog card must fit
  // the 360px viewport, the close button and the Send button must
  // stay inside the card, and a private message must send and
  // show in the dialog.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM S24 Member", `r352-member-${unique}@example.com`);
    await owner.goto("/");
    await expect(owner.getByPlaceholder("Display name").or(owner.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await owner.getByRole("button", { name: "Need an account? Register" }).count()) {
      await owner.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(owner.getByPlaceholder("Display name")).toBeVisible();
    await owner.getByPlaceholder("Display name").fill("DM S24 Owner");
    await owner.getByPlaceholder("Email").fill(`r352-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM S24 Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r352-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM S24 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "dialog card box").toBeTruthy();
    expect(cardBox!.width, "dialog card width").toBeLessThanOrEqual(360);
    const closeBox = await dialog.getByRole("button", { name: "×" }).boundingBox();
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(360);
    const sendBtn = dialog.getByRole("button", { name: "Send" });
    const sendBox = await sendBtn.boundingBox();
    expect(sendBox, "send button box").toBeTruthy();
    expect(sendBox!.x + sendBox!.width, "send right edge").toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
    await dialog.getByPlaceholder(/Write a private message/).fill("R352DM hello");
    await sendBtn.click();
    await expect(dialog.getByText("R352DM hello")).toBeVisible({ timeout: 15000 });
    await dialog.getByRole("button", { name: "×" }).click();
    await expect(dialog.getByPlaceholder("Write a private message")).toBeHidden();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the DM dialog fits and sends on iPhone SE (round 353)", async ({ browser }) => {
  // Round 353: the round-53 DM dialog flow (320px) and round 352
  // (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The dialog card must
  // fit the 375px viewport, the close button and the Send button
  // must stay inside the card, and a private message must send
  // and show in the dialog.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM SE Member", `r353-member-${unique}@example.com`);
    await owner.goto("/");
    await expect(owner.getByPlaceholder("Display name").or(owner.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await owner.getByRole("button", { name: "Need an account? Register" }).count()) {
      await owner.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(owner.getByPlaceholder("Display name")).toBeVisible();
    await owner.getByPlaceholder("Display name").fill("DM SE Owner");
    await owner.getByPlaceholder("Email").fill(`r353-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM SE Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r353-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM SE Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "dialog card box").toBeTruthy();
    expect(cardBox!.width, "dialog card width").toBeLessThanOrEqual(375);
    const closeBox = await dialog.getByRole("button", { name: "×" }).boundingBox();
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(375);
    const sendBtn = dialog.getByRole("button", { name: "Send" });
    const sendBox = await sendBtn.boundingBox();
    expect(sendBox, "send button box").toBeTruthy();
    expect(sendBox!.x + sendBox!.width, "send right edge").toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
    await dialog.getByPlaceholder(/Write a private message/).fill("R353DM hello");
    await sendBtn.click();
    await expect(dialog.getByText("R353DM hello")).toBeVisible({ timeout: 15000 });
    await dialog.getByRole("button", { name: "×" }).click();
    await expect(dialog.getByPlaceholder("Write a private message")).toBeHidden();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the DM dialog fits and sends on Pixel 6a (round 354)", async ({ browser }) => {
  // Round 354: the round-53 DM dialog flow (320px), round 352
  // (Galaxy S24) and round 353 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The dialog card must fit the 412px viewport, the close
  // button and the Send button must stay inside the card, and a
  // private message must send and show in the dialog.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM 6a Member", `r354-member-${unique}@example.com`);
    await owner.goto("/");
    await expect(owner.getByPlaceholder("Display name").or(owner.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await owner.getByRole("button", { name: "Need an account? Register" }).count()) {
      await owner.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(owner.getByPlaceholder("Display name")).toBeVisible();
    await owner.getByPlaceholder("Display name").fill("DM 6a Owner");
    await owner.getByPlaceholder("Email").fill(`r354-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM 6a Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r354-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM 6a Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "dialog card box").toBeTruthy();
    expect(cardBox!.width, "dialog card width").toBeLessThanOrEqual(412);
    const closeBox = await dialog.getByRole("button", { name: "×" }).boundingBox();
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(412);
    const sendBtn = dialog.getByRole("button", { name: "Send" });
    const sendBox = await sendBtn.boundingBox();
    expect(sendBox, "send button box").toBeTruthy();
    expect(sendBox!.x + sendBox!.width, "send right edge").toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
    await dialog.getByPlaceholder(/Write a private message/).fill("R354DM hello");
    await sendBtn.click();
    await expect(dialog.getByText("R354DM hello")).toBeVisible({ timeout: 15000 });
    await dialog.getByRole("button", { name: "×" }).click();
    await expect(dialog.getByPlaceholder("Write a private message")).toBeHidden();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the DM dialog fits and sends on iPhone 14 (round 355)", async ({ browser }) => {
  // Round 355: the round-53 DM dialog flow (320px), round 352
  // (Galaxy S24), round 353 (iPhone SE) and round 354 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The dialog card must fit the 390px
  // viewport, the close button and the Send button must stay
  // inside the card, and a private message must send and show in
  // the dialog.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM 14 Member", `r355-member-${unique}@example.com`);
    await owner.goto("/");
    await expect(owner.getByPlaceholder("Display name").or(owner.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await owner.getByRole("button", { name: "Need an account? Register" }).count()) {
      await owner.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(owner.getByPlaceholder("Display name")).toBeVisible();
    await owner.getByPlaceholder("Display name").fill("DM 14 Owner");
    await owner.getByPlaceholder("Email").fill(`r355-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM 14 Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r355-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM 14 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "dialog card box").toBeTruthy();
    expect(cardBox!.width, "dialog card width").toBeLessThanOrEqual(390);
    const closeBox = await dialog.getByRole("button", { name: "×" }).boundingBox();
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(390);
    const sendBtn = dialog.getByRole("button", { name: "Send" });
    const sendBox = await sendBtn.boundingBox();
    expect(sendBox, "send button box").toBeTruthy();
    expect(sendBox!.x + sendBox!.width, "send right edge").toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
    await dialog.getByPlaceholder(/Write a private message/).fill("R355DM hello");
    await sendBtn.click();
    await expect(dialog.getByText("R355DM hello")).toBeVisible({ timeout: 15000 });
    await dialog.getByRole("button", { name: "×" }).click();
    await expect(dialog.getByPlaceholder("Write a private message")).toBeHidden();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the DM dialog fits and sends on Pixel 6 (round 356)", async ({ browser }) => {
  // Round 356: the round-53 DM dialog flow (320px), round 352
  // (Galaxy S24), round 353 (iPhone SE), round 354 (Pixel 6a)
  // and round 355 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The dialog
  // card must fit the 412px viewport, the close button and the
  // Send button must stay inside the card, and a private message
  // must send and show in the dialog. This completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(member, "DM 6 Member", `r356-member-${unique}@example.com`);
    await owner.goto("/");
    await expect(owner.getByPlaceholder("Display name").or(owner.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
    if (await owner.getByRole("button", { name: "Need an account? Register" }).count()) {
      await owner.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
    }
    await expect(owner.getByPlaceholder("Display name")).toBeVisible();
    await owner.getByPlaceholder("Display name").fill("DM 6 Owner");
    await owner.getByPlaceholder("Email").fill(`r356-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(owner, "DM 6 Room");
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r356-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("DM 6 Room")).toBeVisible({ timeout: 30000 });
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
    const card = owner.locator(".fixed.inset-0.z-50 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox, "dialog card box").toBeTruthy();
    expect(cardBox!.width, "dialog card width").toBeLessThanOrEqual(412);
    const closeBox = await dialog.getByRole("button", { name: "×" }).boundingBox();
    expect(closeBox!.x + closeBox!.width, "close right edge").toBeLessThanOrEqual(412);
    const sendBtn = dialog.getByRole("button", { name: "Send" });
    const sendBox = await sendBtn.boundingBox();
    expect(sendBox, "send button box").toBeTruthy();
    expect(sendBox!.x + sendBox!.width, "send right edge").toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
    await dialog.getByPlaceholder(/Write a private message/).fill("R356DM hello");
    await sendBtn.click();
    await expect(dialog.getByText("R356DM hello")).toBeVisible({ timeout: 15000 });
    await dialog.getByRole("button", { name: "×" }).click();
    await expect(dialog.getByPlaceholder("Write a private message")).toBeHidden();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});
