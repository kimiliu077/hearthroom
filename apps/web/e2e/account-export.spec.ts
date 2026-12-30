import { devices, expect, test, type Page } from "@playwright/test";
import fs from "fs";

// Account export (round 10 round 30): the sidebar "Download my data"
// button downloads a JSON dump of the user's own data (no
// credentials). No spec covered this flow before.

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

test("exporting account data downloads a JSON dump of my data (round 10 round 30)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Export Owner", `r30-exp-${Date.now()}@example.com`);
  await createRoom(page, "Export Room");
  await page.getByPlaceholder("Share a thought").fill("Export this message");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("article[data-message-id]", { hasText: "Export this message" })).toBeVisible({ timeout: 15000 });
  const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
  await page.locator("aside").getByTitle("Account settings").click();
  await page.locator("aside").getByRole("button", { name: "Download my data" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^hearthroom-data-\d{4}-\d{2}-\d{2}\.json$/);
  const path = `/tmp/r30-export-${Date.now()}.json`;
  await download.saveAs(path);
  const data = JSON.parse(fs.readFileSync(path, "utf-8"));
  expect(data.user.display_name).toBe("Export Owner");
  expect(JSON.stringify(data.groups)).toContain("Export Room");
  expect(JSON.stringify(data.messages)).toContain("Export this message");
  expect(JSON.stringify(data)).not.toContain("safe-password-123");
  fs.unlinkSync(path);
});

test("exporting account data downloads a JSON dump of my data at 320px (round 120)", async ({ browser }) => {
  // Round 120: the round-30 flow re-checked at 320px. The sidebar
  // collapses to 0x0 once inside a room at phone widths (round 86),
  // so "Download my data" is only reachable from the room list, via
  // "Back to rooms". The welcome hero is hidden at phone widths
  // (round 46), so the landing signal is the sidebar "New room" button.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Export Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r120-exp-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Export Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Export Narrow Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought").fill("Export this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Export this message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    // The Next.js dev overlay's 40x40 indicator SVG sits at the
    // bottom-left (x=22-62, y=510-550) and covers this button's center
    // at 320x568, so Playwright refuses the click (probe
    // e2e-r120-probe.log). It exists only in `next dev` — production
    // has no overlay — so the test removes the portal before clicking;
    // this is a harness accommodation, not a product change.
    await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
    const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Download my data" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^hearthroom-data-\d{4}-\d{2}-\d{2}\.json$/);
    const path = `/tmp/r120-export-${Date.now()}.json`;
    await download.saveAs(path);
    const data = JSON.parse(fs.readFileSync(path, "utf-8"));
    expect(data.user.display_name).toBe("Export Narrow Owner");
    expect(JSON.stringify(data.groups)).toContain("Export Narrow Room");
    expect(JSON.stringify(data.messages)).toContain("Export this message");
    expect(JSON.stringify(data)).not.toContain("safe-password-123");
    fs.unlinkSync(path);
  } finally {
    await ctx.close();
  }
});

test("exporting account data downloads a JSON dump of my data at 390px (round 127)", async ({ browser }) => {
  // Round 127: the round-30 flow re-checked at 390px. The dev overlay
  // indicator covers the Export button here too (probe
  // e2e-r127-probe.log: button y=628-643, indicator SVG y=601-641 —
  // the iPhone 15 viewport is 393x659, not 390x844 as first assumed),
  // so the test removes the portal before clicking, same as round 120.
  // The "Delete account" button in the same row sits at x~80+, outside
  // the indicator's x range, which is why rounds 90/116 never hit it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Export Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r127-exp-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Export Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Export Narrow Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought").fill("Export this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Export this message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
    const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Download my data" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^hearthroom-data-\d{4}-\d{2}-\d{2}\.json$/);
    const path = `/tmp/r127-export-${Date.now()}.json`;
    await download.saveAs(path);
    const data = JSON.parse(fs.readFileSync(path, "utf-8"));
    expect(data.user.display_name).toBe("Export Narrow Owner");
    expect(JSON.stringify(data.groups)).toContain("Export Narrow Room");
    expect(JSON.stringify(data.messages)).toContain("Export this message");
    expect(JSON.stringify(data)).not.toContain("safe-password-123");
    fs.unlinkSync(path);
  } finally {
    await ctx.close();
  }
});

test("exporting account data downloads a JSON dump of my data on Galaxy S24 (round 435)", async ({ browser }) => {
  // Round 435: the round-127 export flow (iPhone 15) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile
  // UA + DSF 3 — the narrowest real device). The sidebar
  // collapses to 0x0 once inside a room at phone widths (round
  // 86), so "Download my data" is only reachable from the room list,
  // via "Back to rooms". The Next.js dev overlay indicator covers
  // the button at phone widths, so the test removes the portal
  // before clicking (harness accommodation, not a product change,
  // same as rounds 120/127). The dump must contain the user's
  // display name, room and message, and no password.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Export S24 Owner");
    await page.getByPlaceholder("Email").fill(`r435-exp-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Export S24 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Export S24 Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought").fill("Export this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Export this message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
    const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Download my data" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^hearthroom-data-\d{4}-\d{2}-\d{2}\.json$/);
    const path = `/tmp/r435-export-${Date.now()}.json`;
    await download.saveAs(path);
    const data = JSON.parse(fs.readFileSync(path, "utf-8"));
    expect(data.user.display_name).toBe("Export S24 Owner");
    expect(JSON.stringify(data.groups)).toContain("Export S24 Room");
    expect(JSON.stringify(data.messages)).toContain("Export this message");
    expect(JSON.stringify(data)).not.toContain("safe-password-123");
    fs.unlinkSync(path);
  } finally {
    await ctx.close();
  }
});

test("exporting account data downloads a JSON dump of my data on iPhone SE (round 436)", async ({ browser }) => {
  // Round 436: the round-127 export flow (iPhone 15) and round
  // 435 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The sidebar collapses
  // to 0x0 once inside a room at phone widths (round 86), so
  // "Download my data" is only reachable from the room list, via
  // "Back to rooms". The Next.js dev overlay indicator covers
  // the button at phone widths, so the test removes the portal
  // before clicking (harness accommodation, not a product change,
  // same as rounds 120/127). The dump must contain the user's
  // display name, room and message, and no password.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Export SE Owner");
    await page.getByPlaceholder("Email").fill(`r436-exp-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Export SE Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Export SE Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought").fill("Export this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Export this message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
    const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Download my data" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^hearthroom-data-\d{4}-\d{2}-\d{2}\.json$/);
    const path = `/tmp/r436-export-${Date.now()}.json`;
    await download.saveAs(path);
    const data = JSON.parse(fs.readFileSync(path, "utf-8"));
    expect(data.user.display_name).toBe("Export SE Owner");
    expect(JSON.stringify(data.groups)).toContain("Export SE Room");
    expect(JSON.stringify(data.messages)).toContain("Export this message");
    expect(JSON.stringify(data)).not.toContain("safe-password-123");
    fs.unlinkSync(path);
  } finally {
    await ctx.close();
  }
});

test("exporting account data downloads a JSON dump of my data on Pixel 6a (round 437)", async ({ browser }) => {
  // Round 437: the round-127 export flow (iPhone 15), round 435
  // (Galaxy S24) and round 436 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The sidebar collapses to 0x0 once inside a room at
  // phone widths (round 86), so "Download my data" is only reachable
  // from the room list, via "Back to rooms". The Next.js dev
  // overlay indicator covers the button at phone widths, so the
  // test removes the portal before clicking (harness
  // accommodation, not a product change, same as rounds 120/127).
  // The dump must contain the user's display name, room and
  // message, and no password.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Export 6a Owner");
    await page.getByPlaceholder("Email").fill(`r437-exp-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Export 6a Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Export 6a Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought").fill("Export this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Export this message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
    const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Download my data" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^hearthroom-data-\d{4}-\d{2}-\d{2}\.json$/);
    const path = `/tmp/r437-export-${Date.now()}.json`;
    await download.saveAs(path);
    const data = JSON.parse(fs.readFileSync(path, "utf-8"));
    expect(data.user.display_name).toBe("Export 6a Owner");
    expect(JSON.stringify(data.groups)).toContain("Export 6a Room");
    expect(JSON.stringify(data.messages)).toContain("Export this message");
    expect(JSON.stringify(data)).not.toContain("safe-password-123");
    fs.unlinkSync(path);
  } finally {
    await ctx.close();
  }
});

test("exporting account data downloads a JSON dump of my data on iPhone 14 (round 438)", async ({ browser }) => {
  // Round 438: the round-127 export flow (iPhone 15), round 435
  // (Galaxy S24), round 436 (iPhone SE) and round 437 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The sidebar collapses to 0x0 once inside
  // a room at phone widths (round 86), so "Download my data" is only
  // reachable from the room list, via "Back to rooms". The
  // Next.js dev overlay indicator covers the button at phone
  // widths, so the test removes the portal before clicking
  // (harness accommodation, not a product change, same as rounds
  // 120/127). The dump must contain the user's display name,
  // room and message, and no password.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Export 14 Owner");
    await page.getByPlaceholder("Email").fill(`r438-exp-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Export 14 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Export 14 Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought").fill("Export this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Export this message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
    const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Download my data" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^hearthroom-data-\d{4}-\d{2}-\d{2}\.json$/);
    const path = `/tmp/r438-export-${Date.now()}.json`;
    await download.saveAs(path);
    const data = JSON.parse(fs.readFileSync(path, "utf-8"));
    expect(data.user.display_name).toBe("Export 14 Owner");
    expect(JSON.stringify(data.groups)).toContain("Export 14 Room");
    expect(JSON.stringify(data.messages)).toContain("Export this message");
    expect(JSON.stringify(data)).not.toContain("safe-password-123");
    fs.unlinkSync(path);
  } finally {
    await ctx.close();
  }
});

test("exporting account data downloads a JSON dump of my data on Pixel 6 (round 439)", async ({ browser }) => {
  // Round 439: the round-127 export flow (iPhone 15), round 435
  // (Galaxy S24), round 436 (iPhone SE), round 437 (Pixel 6a)
  // and round 438 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The sidebar
  // collapses to 0x0 once inside a room at phone widths (round
  // 86), so "Download my data" is only reachable from the room list,
  // via "Back to rooms". The Next.js dev overlay indicator covers
  // the button at phone widths, so the test removes the portal
  // before clicking (harness accommodation, not a product change,
  // same as rounds 120/127). The dump must contain the user's
  // display name, room and message, and no password. This
  // completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Export 6 Owner");
    await page.getByPlaceholder("Email").fill(`r439-exp-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Export 6 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Export 6 Room")).toBeVisible();
    await page.getByPlaceholder("Share a thought").fill("Export this message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "Export this message" })).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Back to rooms" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
    const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
    await page.locator("aside").getByTitle("Account settings").click();
    await page.locator("aside").getByRole("button", { name: "Download my data" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^hearthroom-data-\d{4}-\d{2}-\d{2}\.json$/);
    const path = `/tmp/r439-export-${Date.now()}.json`;
    await download.saveAs(path);
    const data = JSON.parse(fs.readFileSync(path, "utf-8"));
    expect(data.user.display_name).toBe("Export 6 Owner");
    expect(JSON.stringify(data.groups)).toContain("Export 6 Room");
    expect(JSON.stringify(data.messages)).toContain("Export this message");
    expect(JSON.stringify(data)).not.toContain("safe-password-123");
    fs.unlinkSync(path);
  } finally {
    await ctx.close();
  }
});
