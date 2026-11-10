import { devices, expect, test, type Page } from "@playwright/test";

// Voice playback speed (round 10 round 40): a played-back voice note
// has a speed select (1×/1.25×/1.5×/2×) that sets the audio element's
// playbackRate. Recording and playback were covered in round 31; the
// speed select itself had no spec. Fake mic, same as room-voice.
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

test("a room voice note's speed select changes playbackRate (round 10 round 40)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Voice Speed Owner", `r40-speed-${Date.now()}@example.com`);
  await createRoom(page, "Voice Speed Room");
  const mic = page.locator('button[title="Record voice"]');
  await expect(mic).toBeVisible();
  await mic.click();
  await expect(page.locator(".recording-active")).toHaveCount(1);
  await page.waitForTimeout(2500);
  await mic.click();
  await expect(page.locator(".recording-active")).toHaveCount(0);
  await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: "Play voice note" }).click();
  const audio = page.locator("article[data-message-id] audio");
  await expect(audio).toBeVisible();
  const speed = page.getByLabel("Playback speed");
  await expect(speed).toBeVisible();
  await expect(speed).toHaveValue("1");
  await speed.selectOption("2");
  await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(2);
  await speed.selectOption("1.5");
  await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5);
});

test("a room voice note's speed select changes playbackRate at 320px (round 122)", async ({ browser }) => {
  // Round 122: the round-40 flow re-checked at 320px, where the voice
  // message row (play button + speed select) is narrower. The welcome
  // hero is hidden at phone widths (round 46), so the landing signal
  // is the sidebar "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Voice Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r122-speed-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Voice Narrow Speed Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Voice Narrow Speed Room")).toBeVisible();
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Play voice note" }).click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    const speed = page.getByLabel("Playback speed");
    await expect(speed).toBeVisible();
    await expect(speed).toHaveValue("1");
    await speed.selectOption("2");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(2);
    await speed.selectOption("1.5");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5);
  } finally {
    await ctx.close();
  }
});

test("a room voice note's speed select changes playbackRate at 390px (round 131)", async ({ browser }) => {
  // Round 131: the round-40 flow re-checked at 390px, where the voice
  // message row (play button + speed select) is narrower.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Voice Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r131-speed-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Voice Narrow Speed Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Voice Narrow Speed Room")).toBeVisible();
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Play voice note" }).click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    const speed = page.getByLabel("Playback speed");
    await expect(speed).toBeVisible();
    await expect(speed).toHaveValue("1");
    await speed.selectOption("2");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(2);
    await speed.selectOption("1.5");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5);
  } finally {
    await ctx.close();
  }
});

test("a room voice note's speed select changes playbackRate on Pixel 6a (round 259)", async ({ browser }) => {
  // Round 259: the round-40 room speed flow on the Pixel 6a device
  // profile (412x892, touch + mobile UA + DSF 2.625). Coverage so
  // far was desktop, 320px bare viewport (round 122) and iPhone 15
  // (round 131) — the 412px width was untested for the voice row
  // (play button + speed select).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Voice P6a Owner");
    await page.getByPlaceholder("Email").fill(`r259-speed-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Voice P6a Speed Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Voice P6a Speed Room")).toBeVisible();
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Play voice note" }).click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    const speed = page.getByLabel("Playback speed");
    await expect(speed).toBeVisible();
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select box").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(412);
    await expect(speed).toHaveValue("1");
    await speed.selectOption("2");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(2);
    await speed.selectOption("1.5");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5);
  } finally {
    await ctx.close();
  }
});

test("a room voice note's speed select changes playbackRate on Galaxy S24 (round 278)", async ({ browser }) => {
  // Round 278: the round-40 room speed flow on the Galaxy S24
  // device profile (360x780, touch + mobile UA + DSF 3) — the
  // narrowest true device profile — following the round 259
  // Pixel 6a template. Coverage so far was desktop, 320px bare
  // viewport (round 122), iPhone 15 (round 131) and Pixel 6a
  // (round 259).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Voice S24 Owner");
    await page.getByPlaceholder("Email").fill(`r278-speed-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Voice S24 Speed Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Voice S24 Speed Room")).toBeVisible();
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Play voice note" }).click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    const speed = page.getByLabel("Playback speed");
    await expect(speed).toBeVisible();
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select box").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(360);
    await expect(speed).toHaveValue("1");
    await speed.selectOption("2");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(2);
    await speed.selectOption("1.5");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5);
  } finally {
    await ctx.close();
  }
});

test("a room voice note's speed select changes playbackRate on iPhone SE (round 279)", async ({ browser }) => {
  // Round 279: the round-40 room speed flow on the iPhone SE
  // device profile (375x667, touch + mobile UA + DSF 2),
  // following the round 259 Pixel 6a / round 278 Galaxy S24
  // template. Coverage so far was desktop, 320px bare viewport
  // (round 122), iPhone 15 (round 131), Pixel 6a (round 259)
  // and Galaxy S24 (round 278).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Voice SE Owner");
    await page.getByPlaceholder("Email").fill(`r279-speed-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Voice SE Speed Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Voice SE Speed Room")).toBeVisible();
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Play voice note" }).click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    const speed = page.getByLabel("Playback speed");
    await expect(speed).toBeVisible();
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select box").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(375);
    await expect(speed).toHaveValue("1");
    await speed.selectOption("2");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(2);
    await speed.selectOption("1.5");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5);
  } finally {
    await ctx.close();
  }
});

test("a room voice note's speed select changes playbackRate on iPhone 14 (round 280)", async ({ browser }) => {
  // Round 280: the round-40 room speed flow on the iPhone 14
  // device profile (390x844, touch + mobile UA + DSF 3),
  // following the round 259 Pixel 6a / round 279 iPhone SE
  // template. Coverage so far was desktop, 320px bare viewport
  // (round 122), iPhone 15 (round 131), iPhone SE (round 279),
  // Pixel 6a (round 259) and Galaxy S24 (round 278); only
  // Pixel 6 remains after this.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Voice P14 Owner");
    await page.getByPlaceholder("Email").fill(`r280-speed-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Voice P14 Speed Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Voice P14 Speed Room")).toBeVisible();
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Play voice note" }).click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    const speed = page.getByLabel("Playback speed");
    await expect(speed).toBeVisible();
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select box").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(390);
    await expect(speed).toHaveValue("1");
    await speed.selectOption("2");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(2);
    await speed.selectOption("1.5");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5);
  } finally {
    await ctx.close();
  }
});

test("a room voice note's speed select changes playbackRate on Pixel 6 (round 281)", async ({ browser }) => {
  // Round 281: the round-40 room speed flow on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625), following
  // the round 259 Pixel 6a / round 280 iPhone 14 template. This
  // is the last open cell for room speed: desktop, 320px bare
  // viewport (round 122), iPhone 15 (round 131), iPhone 14
  // (round 280), iPhone SE (round 279), Pixel 6a (round 259)
  // and Galaxy S24 (round 278) are all covered.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Voice P6 Owner");
    await page.getByPlaceholder("Email").fill(`r281-speed-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Voice P6 Speed Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Voice P6 Speed Room")).toBeVisible();
    const mic = page.locator('button[title="Record voice"]');
    await expect(mic).toBeVisible();
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(1);
    await page.waitForTimeout(2500);
    await mic.click();
    await expect(page.locator(".recording-active")).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Play voice note" }).click();
    const audio = page.locator("article[data-message-id] audio");
    await expect(audio).toBeVisible();
    const speed = page.getByLabel("Playback speed");
    await expect(speed).toBeVisible();
    const speedBox = await speed.boundingBox();
    expect(speedBox, "speed select box").toBeTruthy();
    expect(speedBox!.x + speedBox!.width, "speed select right edge").toBeLessThanOrEqual(412);
    await expect(speed).toHaveValue("1");
    await speed.selectOption("2");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(2);
    await speed.selectOption("1.5");
    await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5);
  } finally {
    await ctx.close();
  }
});
