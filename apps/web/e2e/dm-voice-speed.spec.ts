import { expect, test, type Browser, type Page } from "@playwright/test";

// DM voice playback speed (round 10 round 41): the DM dialog's voice
// note has the same speed select as the room's, but a different render
// path (audioRefs map, page.tsx ~3996). The room path was covered in
// round 40; this is the DM path. Fake mic, same as dm-voice.
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

async function register(page: Page, name: string, email?: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `r41-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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
  const memberEmail = `r41-member-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Speed Member", memberEmail);
  await register(owner, "DM Speed Owner", `r41-owner-${unique}@example.com`);
  await createRoom(owner, "DM Speed Room");
  await owner.getByRole("button", { name: "Invite people" }).click();
  await owner.getByPlaceholder("Their email").fill(memberEmail);
  await owner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await owner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Speed Room")).toBeVisible();
  return { ownerContext, memberContext, owner, member };
}

async function openOwnerDM(owner: Page) {
  await owner.getByRole("button", { name: "Message" }).click();
  const dialog = owner.locator(".fixed.inset-0.z-50");
  await Promise.race([
    owner.waitForResponse((r) => r.url().includes("/direct-threads") && r.request().method() === "POST", { timeout: 5000 }).catch(() => null),
    owner.waitForTimeout(5000),
  ]);
  return dialog;
}

test("a DM voice note's speed select changes playbackRate (round 10 round 41)", async ({ browser }) => {
  test.setTimeout(180_000);
  const { ownerContext, memberContext, owner } = await setupDM(browser);
  try {
    const dialog = await openOwnerDM(owner);
    const mic = dialog.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(dialog.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect(dialog.locator(".recording-active")).toHaveCount(0);
    await expect(dialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await dialog.getByRole("button", { name: "Play voice note" }).click();
    const audio = dialog.locator("audio");
    await expect(audio).toBeVisible();
    const speed = dialog.getByLabel("Playback speed");
    await expect(speed).toBeVisible();
    await expect(speed).toHaveValue("1");
    await speed.selectOption("2");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(2);
    await speed.selectOption("1.25");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.25);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a DM voice note's speed select changes playbackRate at 390px (round 132)", async ({ browser }) => {
  // Round 132: the round-41 flow re-checked at 390px. Same resize
  // pattern as round 124: setup at desktop, then the owner resizes
  // to 393x659 and opens the drawer via "Room info" first.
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
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByText("Private chat with")).toBeVisible({ timeout: 15000 });
    const mic = dialog.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(dialog.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect(dialog.locator(".recording-active")).toHaveCount(0);
    await expect(dialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await dialog.getByRole("button", { name: "Play voice note" }).click();
    const audio = dialog.locator("audio");
    await expect(audio).toBeVisible();
    const speed = dialog.getByLabel("Playback speed");
    await expect(speed).toBeVisible();
    await expect(speed).toHaveValue("1");
    await speed.selectOption("2");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(2);
    await speed.selectOption("1.25");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.25);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("a DM voice note's speed select changes playbackRate at 320px (round 124)", async ({ browser }) => {
  // Round 124: the round-41 flow re-checked at 320px, where the DM
  // dialog is only ~288px wide. The setup runs at desktop width
  // (the shared helper waits for the hero), then the owner resizes
  // to 320px; the drawer starts closed at phone widths, so it is
  // opened via "Room info" first (round 49/72).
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
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByText("Private chat with")).toBeVisible({ timeout: 15000 });
    const mic = dialog.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(dialog.locator(".recording-active")).toHaveCount(1);
    await owner.waitForTimeout(2500);
    await mic.click();
    await expect(dialog.locator(".recording-active")).toHaveCount(0);
    await expect(dialog.getByText("🎙️ Voice message")).toBeVisible({ timeout: 15000 });
    await dialog.getByRole("button", { name: "Play voice note" }).click();
    const audio = dialog.locator("audio");
    await expect(audio).toBeVisible();
    const speed = dialog.getByLabel("Playback speed");
    await expect(speed).toBeVisible();
    await expect(speed).toHaveValue("1");
    await speed.selectOption("2");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(2);
    await speed.selectOption("1.25");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.25);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});
