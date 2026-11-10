import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Room voice notes (round 10 round 31): the room composer has a mic
// button; recording, stopping, sending and playing a voice note had
// no spec (DM voice was covered in round 4). A fake media device
// stands in for a microphone, same as dm-voice.spec.ts.
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

async function register(page: Page, name: string, email: string) {
  await page.goto("/");
  await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
  if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
    await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
  }
  await expect(page.getByPlaceholder("Display name")).toBeVisible();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email);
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

test("recording a room voice note sends it and it plays back (round 10 round 31)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Room Voice Owner", `r31-voice-${Date.now()}@example.com`);
  await createRoom(page, "Room Voice Room");
  const mic = page.locator('button[title="Record voice"]');
  await expect(mic).toBeVisible();
  await mic.click();
  await expect(page.locator(".recording-active")).toHaveCount(1);
  await page.waitForTimeout(2500);
  // The stop toggle keeps the "Record voice" title.
  await mic.click();
  await expect(page.locator(".recording-active")).toHaveCount(0);
  await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("button", { name: "Play voice note" })).toBeVisible();
  await page.getByRole("button", { name: "Play voice note" }).click();
  const audio = page.locator("article[data-message-id] audio");
  await expect(audio).toBeVisible();
  await expect(audio).toHaveAttribute("src", /^blob:/);
});

test("recording a room voice note sends it and it plays back at 390px (round 154)", async ({ browser }: { browser: Browser }) => {
  // Round 154: the round-31 room voice flow re-checked at 390px, where
  // the composer is narrow and the mic shares its slot with Send (the
  // mic only shows with an empty composer). The take must still record,
  // stop, send and offer playback.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room Voice Narrow");
    await page.getByPlaceholder("Email").fill(`r154-voice-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Room Voice Narrow Room");
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    // The stop toggle keeps the "Record voice" title.
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Play voice note" })).toBeVisible();
    await page.getByRole("button", { name: "Play voice note" }).click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
  } finally {
    await ctx.close();
  }
});

test("recording a room voice note sends it and it plays back at 320px (round 179)", async ({ browser }: { browser: Browser }) => {
  // Round 179: the round-154 room voice flow re-checked at 320px,
  // where the drawer is only 294px wide and the composer is at its
  // narrowest — the mic must still show with an empty composer, the
  // take must record, stop, send and offer playback inside 320px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room Voice 320");
    await page.getByPlaceholder("Email").fill(`r179-voice-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Room Voice 320 Room");
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    const micBox = await mic.boundingBox();
    expect(micBox, "mic button box").toBeTruthy();
    expect(micBox!.x + micBox!.width, "mic right edge").toBeLessThanOrEqual(320);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    const voiceArticle = page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" });
    await expect(voiceArticle).toBeVisible({ timeout: 15000 });
    const articleBox = await voiceArticle.boundingBox();
    expect(articleBox, "voice message box").toBeTruthy();
    expect(articleBox!.x + articleBox!.width, "voice message right edge").toBeLessThanOrEqual(320);
    const playBtn = page.getByRole("button", { name: "Play voice note" });
    await expect(playBtn).toBeVisible();
    const playBox = await playBtn.boundingBox();
    expect(playBox, "play button box").toBeTruthy();
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(320);
    await playBtn.click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
  } finally {
    await ctx.close();
  }
});

test("recording a room voice note sends it and it plays back on Galaxy S24 (round 204)", async ({ browser }: { browser: Browser }) => {
  // Round 204: the room voice flow (rounds 154/179) re-checked on
  // the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3) — the loop had not used a Galaxy profile yet. The mic
  // must still show with an empty composer, and the take must
  // record, stop, send and offer playback inside 360px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room Voice Galaxy");
    await page.getByPlaceholder("Email").fill(`r204-voice-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Room Voice Galaxy Room");
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    const micBox = await mic.boundingBox();
    expect(micBox, "mic button box").toBeTruthy();
    expect(micBox!.x + micBox!.width, "mic right edge").toBeLessThanOrEqual(360);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    const voiceArticle = page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" });
    await expect(voiceArticle).toBeVisible({ timeout: 15000 });
    const articleBox = await voiceArticle.boundingBox();
    expect(articleBox, "voice message box").toBeTruthy();
    expect(articleBox!.x + articleBox!.width, "voice message right edge").toBeLessThanOrEqual(360);
    const playBtn = page.getByRole("button", { name: "Play voice note" });
    await expect(playBtn).toBeVisible();
    const playBox = await playBtn.boundingBox();
    expect(playBox, "play button box").toBeTruthy();
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(360);
    await playBtn.click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
  } finally {
    await ctx.close();
  }
});

test("recording a room voice note sends it and it plays back on Pixel 6a (round 220)", async ({ browser }: { browser: Browser }) => {
  // Round 220: the room voice flow (rounds 154/179/204) re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.625) — the loop had not used a Pixel 6a profile yet. The
  // mic must still show with an empty composer, and the take must
  // record, stop, send and offer playback inside 412px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room Voice Pixel 6a");
    await page.getByPlaceholder("Email").fill(`r220-voice-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Room Voice Pixel 6a Room");
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    const micBox = await mic.boundingBox();
    expect(micBox, "mic button box").toBeTruthy();
    expect(micBox!.x + micBox!.width, "mic right edge").toBeLessThanOrEqual(412);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    const voiceArticle = page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" });
    await expect(voiceArticle).toBeVisible({ timeout: 15000 });
    const articleBox = await voiceArticle.boundingBox();
    expect(articleBox, "voice message box").toBeTruthy();
    expect(articleBox!.x + articleBox!.width, "voice message right edge").toBeLessThanOrEqual(412);
    const playBtn = page.getByRole("button", { name: "Play voice note" });
    await expect(playBtn).toBeVisible();
    const playBox = await playBtn.boundingBox();
    expect(playBox, "play button box").toBeTruthy();
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(412);
    await playBtn.click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
  } finally {
    await ctx.close();
  }
});

test("recording a room voice note sends it and it plays back on iPhone SE (round 221)", async ({ browser }: { browser: Browser }) => {
  // Round 221: the room voice flow (rounds 154/179/204/220)
  // re-checked on the iPhone SE device profile (375x667, touch +
  // mobile UA + DSF 2) — the smallest iPhone profile. The mic must
  // still show with an empty composer, and the take must record,
  // stop, send and offer playback inside 375px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room Voice iPhone SE");
    await page.getByPlaceholder("Email").fill(`r221-voice-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Room Voice iPhone SE Room");
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    const micBox = await mic.boundingBox();
    expect(micBox, "mic button box").toBeTruthy();
    expect(micBox!.x + micBox!.width, "mic right edge").toBeLessThanOrEqual(375);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    const voiceArticle = page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" });
    await expect(voiceArticle).toBeVisible({ timeout: 15000 });
    const articleBox = await voiceArticle.boundingBox();
    expect(articleBox, "voice message box").toBeTruthy();
    expect(articleBox!.x + articleBox!.width, "voice message right edge").toBeLessThanOrEqual(375);
    const playBtn = page.getByRole("button", { name: "Play voice note" });
    await expect(playBtn).toBeVisible();
    const playBox = await playBtn.boundingBox();
    expect(playBox, "play button box").toBeTruthy();
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(375);
    await playBtn.click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
  } finally {
    await ctx.close();
  }
});

test("recording a room voice note sends it and it plays back on Pixel 6 (round 226)", async ({ browser }: { browser: Browser }) => {
  // Round 226: the room voice flow (rounds 154/179/204/220/221)
  // re-checked on the Pixel 6 device profile (412x915, touch +
  // mobile UA + DSF 2.625) — the last missing profile of the
  // room-voice x profile matrix. The mic must still show with an
  // empty composer, and the take must record, stop, send and offer
  // playback inside 412px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room Voice Pixel 6");
    await page.getByPlaceholder("Email").fill(`r226-voice-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Room Voice Pixel 6 Room");
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    const micBox = await mic.boundingBox();
    expect(micBox, "mic button box").toBeTruthy();
    expect(micBox!.x + micBox!.width, "mic right edge").toBeLessThanOrEqual(412);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    const voiceArticle = page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" });
    await expect(voiceArticle).toBeVisible({ timeout: 15000 });
    const articleBox = await voiceArticle.boundingBox();
    expect(articleBox, "voice message box").toBeTruthy();
    expect(articleBox!.x + articleBox!.width, "voice message right edge").toBeLessThanOrEqual(412);
    const playBtn = page.getByRole("button", { name: "Play voice note" });
    await expect(playBtn).toBeVisible();
    const playBox = await playBtn.boundingBox();
    expect(playBox, "play button box").toBeTruthy();
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(412);
    await playBtn.click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
  } finally {
    await ctx.close();
  }
});

test("recording a room voice note sends it and it plays back on iPhone 14 (round 256)", async ({ browser }: { browser: Browser }) => {
  // Round 256: the room voice flow (rounds 154/179/204/220/221/226)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). Round 226 called Pixel 6 the last missing
  // profile, but iPhone 14 was never covered for room voice — the
  // matrix had desktop / iPhone 15 / 320px / Galaxy S24 / Pixel 6a /
  // iPhone SE / Pixel 6 only. The mic must still show with an empty
  // composer, and the take must record, stop, send and offer playback
  // inside 390px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Room Voice iPhone 14");
    await page.getByPlaceholder("Email").fill(`r256-voice-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Room Voice iPhone 14 Room");
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    const micBox = await mic.boundingBox();
    expect(micBox, "mic button box").toBeTruthy();
    expect(micBox!.x + micBox!.width, "mic right edge").toBeLessThanOrEqual(390);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    const voiceArticle = page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" });
    await expect(voiceArticle).toBeVisible({ timeout: 15000 });
    const articleBox = await voiceArticle.boundingBox();
    expect(articleBox, "voice message box").toBeTruthy();
    expect(articleBox!.x + articleBox!.width, "voice message right edge").toBeLessThanOrEqual(390);
    const playBtn = page.getByRole("button", { name: "Play voice note" });
    await expect(playBtn).toBeVisible();
    const playBox = await playBtn.boundingBox();
    expect(playBox, "play button box").toBeTruthy();
    expect(playBox!.x + playBox!.width, "play button right edge").toBeLessThanOrEqual(390);
    await playBtn.click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    await expect(audio).toHaveAttribute("src", /^blob:/);
  } finally {
    await ctx.close();
  }
});
