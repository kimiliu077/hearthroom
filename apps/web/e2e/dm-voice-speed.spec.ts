import { devices, expect, test, type Browser, type Page } from "@playwright/test";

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
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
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
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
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

test("a DM voice note's speed select changes playbackRate on iPhone 15 (round 258)", async ({ browser }) => {
  // Round 258: the round-41 DM speed flow on the iPhone 15 device
  // profile (390x844, touch + mobile UA + DSF 3). Rounds 124/132
  // covered it only as bare setViewportSize resizes (320px / 390px)
  // — no device profile at all for DM speed. Setup happens at
  // desktop with known emails, then the owner logs in on the
  // iPhone 15 context (registration asserts the welcome hero,
  // hidden at <=850px).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r258-member-${unique}@example.com`;
  const ownerEmail = `r258-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Speed Member P15", memberEmail);
  await register(setupOwner, "DM Speed Owner P15", ownerEmail);
  await createRoom(setupOwner, "DM Speed Room P15");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Speed Room P15")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Speed Room P15")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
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
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select box").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(390);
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

test("a DM voice note's speed select changes playbackRate on Pixel 6a (round 263)", async ({ browser }) => {
  // Round 263: the round-41 DM speed flow on the Pixel 6a device
  // profile (412x892, touch + mobile UA + DSF 2.625), following the
  // round 258 iPhone 15 template. Setup happens at desktop with
  // known emails, then the owner logs in on the Pixel 6a context
  // (registration asserts the welcome hero, hidden at <=850px).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r263-member-${unique}@example.com`;
  const ownerEmail = `r263-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Speed Member P6a", memberEmail);
  await register(setupOwner, "DM Speed Owner P6a", ownerEmail);
  await createRoom(setupOwner, "DM Speed Room P6a");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Speed Room P6a")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Speed Room P6a")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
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
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select box").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(412);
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

test("a DM voice note's speed select changes playbackRate on Galaxy S24 (round 271)", async ({ browser }) => {
  // Round 271: the round-41 DM speed flow on the Galaxy S24 device
  // profile (360x780, touch + mobile UA + DSF 3) — the narrowest
  // true device profile — following the round 258 iPhone 15 /
  // round 263 Pixel 6a template. Setup happens at desktop with
  // known emails, then the owner logs in on the Galaxy S24 context
  // (registration asserts the welcome hero, hidden at <=850px).
  // DM speed coverage so far: desktop, 320px / 390px bare viewports
  // (rounds 124/132), iPhone 15 (round 258) and Pixel 6a
  // (round 263).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r271-member-${unique}@example.com`;
  const ownerEmail = `r271-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Speed Member S24", memberEmail);
  await register(setupOwner, "DM Speed Owner S24", ownerEmail);
  await createRoom(setupOwner, "DM Speed Room S24");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Speed Room S24")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Speed Room S24")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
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
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select box").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(360);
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

test("a DM voice note's speed select changes playbackRate on iPhone SE (round 272)", async ({ browser }) => {
  // Round 272: the round-41 DM speed flow on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2), following the
  // round 258 iPhone 15 / round 271 Galaxy S24 template. Setup
  // happens at desktop with known emails, then the owner logs in
  // on the iPhone SE context (registration asserts the welcome
  // hero, hidden at <=850px). DM speed coverage so far: desktop,
  // 320px / 390px bare viewports (rounds 124/132), iPhone 15
  // (round 258), Pixel 6a (round 263) and Galaxy S24 (round 271).
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r272-member-${unique}@example.com`;
  const ownerEmail = `r272-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Speed Member SE", memberEmail);
  await register(setupOwner, "DM Speed Owner SE", ownerEmail);
  await createRoom(setupOwner, "DM Speed Room SE");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Speed Room SE")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Speed Room SE")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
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
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select box").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(375);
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

test("a DM voice note's speed select changes playbackRate on iPhone 14 (round 273)", async ({ browser }) => {
  // Round 273: the round-41 DM speed flow on the iPhone 14 device
  // profile (390x844, touch + mobile UA + DSF 3), following the
  // round 258 iPhone 15 / round 272 iPhone SE template. Setup
  // happens at desktop with known emails, then the owner logs in
  // on the iPhone 14 context (registration asserts the welcome
  // hero, hidden at <=850px). DM speed coverage so far: desktop,
  // 320px / 390px bare viewports (rounds 124/132), iPhone 15
  // (round 258), iPhone SE (round 272), Pixel 6a (round 263) and
  // Galaxy S24 (round 271); only Pixel 6 remains after this.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r273-member-${unique}@example.com`;
  const ownerEmail = `r273-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Speed Member P14", memberEmail);
  await register(setupOwner, "DM Speed Owner P14", ownerEmail);
  await createRoom(setupOwner, "DM Speed Room P14");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Speed Room P14")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Speed Room P14")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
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
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select box").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(390);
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

test("a DM voice note's speed select changes playbackRate on Pixel 6 (round 274)", async ({ browser }) => {
  // Round 274: the round-41 DM speed flow on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625), following
  // the round 258 iPhone 15 / round 273 iPhone 14 template. Setup
  // happens at desktop with known emails, then the owner logs in
  // on the Pixel 6 context (registration asserts the welcome hero,
  // hidden at <=850px). This is the last open cell for DM speed:
  // desktop, 320px / 390px bare viewports (rounds 124/132),
  // iPhone 15 (round 258), iPhone 14 (round 273), iPhone SE
  // (round 272), Pixel 6a (round 263) and Galaxy S24 (round 271)
  // are all covered.
  test.setTimeout(180_000);
  const unique = Date.now();
  const memberEmail = `r274-member-${unique}@example.com`;
  const ownerEmail = `r274-owner-${unique}@example.com`;
  const setupOwnerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const setupOwner = await setupOwnerContext.newPage();
  const member = await memberContext.newPage();
  await register(member, "DM Speed Member P6", memberEmail);
  await register(setupOwner, "DM Speed Owner P6", ownerEmail);
  await createRoom(setupOwner, "DM Speed Room P6");
  await setupOwner.getByRole("button", { name: "Invite people" }).click();
  await setupOwner.getByPlaceholder("Their email").fill(memberEmail);
  await setupOwner.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await setupOwner.locator("text=/\\?invite=/").first().textContent();
  expect(inviteUrl).toBeTruthy();
  await setupOwner.getByRole("button", { name: "×" }).click();
  await member.goto(inviteUrl!);
  await expect(member.locator("header").getByText("DM Speed Room P6")).toBeVisible();
  await setupOwnerContext.close();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  try {
    await owner.goto("/");
    await owner.getByPlaceholder("Email").fill(ownerEmail);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(owner.locator("header").getByText("DM Speed Room P6")).toBeVisible({ timeout: 60000 });
    const drawerVisible = await owner.locator(".context").isVisible().catch(() => false);
    if (!drawerVisible) {
      await owner.getByRole("button", { name: "Room info" }).click();
    }
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context").getByRole("button", { name: "Message", exact: true }).click();
    const dialog = owner.locator(".fixed.inset-0.z-50");
    await expect(dialog.getByPlaceholder("Write a private message")).toBeVisible({ timeout: 15000 });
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
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select box").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(412);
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
