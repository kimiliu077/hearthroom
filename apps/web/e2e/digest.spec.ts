import { devices, expect, test, type Page } from "@playwright/test";

// Room digest (round 10 round 25): the ••• menu's Today digest card
// aggregates the room without any AI call — message count, open
// actions, upcoming events, and the latest highlights. No spec
// covered this flow before. (The AI "Reduce noise" card is a
// different feature and its persistence is a product decision, out of
// scope here.)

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
  // The welcome hero is hidden by CSS at phone widths, so the landing
  // signal is the sidebar's "New room" button (round 46).
  await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: Page, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

async function sendMessage(page: Page, text: string) {
  await page.getByPlaceholder("Share a thought · type @ to ask a helper").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("article[data-message-id]", { hasText: text })).toBeVisible({ timeout: 15000 });
}

test("the Today digest card aggregates messages, actions and events (round 10 round 25)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Digest Owner", `r25-digest-${Date.now()}@example.com`);
  await createRoom(page, "Digest Room");
  await sendMessage(page, "Digest message one");
  await sendMessage(page, "Digest message two");
  const panel = page.locator(".context");
  await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
  await panel.getByPlaceholder("What needs to happen next?").fill("Digest action");
  await panel.getByRole("button", { name: "Add next step" }).click();
  await expect(panel.getByText(/○ Digest action/)).toBeVisible({ timeout: 15000 });
  await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
  await panel.getByPlaceholder("Event name").fill("Digest event");
  await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
  await panel.getByRole("button", { name: "Add reminder" }).click();
  await expect(panel.getByText("Digest event")).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "Today digest" }).click();
  const card = page.locator(".insight-card-digest");
  await expect(card).toBeVisible({ timeout: 15000 });
  await expect(card.getByText("2 messages · 1 open actions")).toBeVisible();
  await expect(card.getByText("Digest event")).toBeVisible();
  await expect(card.getByText("Digest message two")).toBeVisible();
  await card.getByRole("button", { name: "×" }).click();
  await expect(card).toHaveCount(0);
});

test("a long event title in the digest card wraps at 390px (round 66)", async ({ browser }) => {
  // Round 66: the digest card's upcoming-events line is a bare <p>
  // with no break-words — the last unprotected user-text surface from
  // the long-text sweep. The card is a block in the message list, so
  // the risk is visual overflow only; verify a 60-char unbroken event
  // title stays inside the 393px viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Digest Mobile", `r66-digest-${Date.now()}@example.com`);
    await createRoom(page, "Digest Mobile Room");
    await sendMessage(page, "Digest mobile message");
    const panel = page.locator(".context");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    const longTitle = "G".repeat(60);
    await panel.getByPlaceholder("Event name").fill(longTitle);
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    // The open drawer overlays the header at 390px, so the ••• room
    // menu button sits underneath it: collapse the drawer first
    // (round 52 — the drawer closes via its own button, not Escape).
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Today digest" }).click();
    const viewport = page.viewportSize()!;
    const card = page.locator(".insight-card-digest");
    await expect(card).toBeVisible({ timeout: 15000 });
    const cardBox = await card.boundingBox();
    expect(cardBox, "digest card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "digest card right edge").toBeLessThanOrEqual(viewport.width);
    const eventLine = card.getByText(new RegExp(longTitle.slice(0, 20)));
    // A block <p>'s border box stays inside the card even when its text
    // overflows, so the box alone proves nothing: compare scrollWidth
    // (text) against clientWidth (box) instead.
    const overflow = await eventLine.evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(overflow.scrollWidth, "upcoming-events line text must not overflow its box").toBeLessThanOrEqual(overflow.clientWidth);
    const lineBox = await eventLine.boundingBox();
    expect(lineBox, "upcoming-events line box").toBeTruthy();
    expect(lineBox!.x, "line left").toBeGreaterThanOrEqual(0);
    expect(lineBox!.x + lineBox!.width, "upcoming-events line right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("a long event title in the digest card wraps at 320px (round 70)", async ({ browser }) => {
  // Round 70: the round-66 break-words fix re-checked at 320px, where
  // the message list is only ~288px wide.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Digest Narrow", `r70-digest-${Date.now()}@example.com`);
    await createRoom(page, "Digest Narrow Room");
    await sendMessage(page, "Digest narrow message");
    const panel = page.locator(".context");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    const longTitle = "G".repeat(60);
    await panel.getByPlaceholder("Event name").fill(longTitle);
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Today digest" }).click();
    const viewport = page.viewportSize()!;
    const card = page.locator(".insight-card-digest");
    await expect(card).toBeVisible({ timeout: 15000 });
    const cardBox = await card.boundingBox();
    expect(cardBox, "digest card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "digest card right edge").toBeLessThanOrEqual(viewport.width);
    const eventLine = card.getByText(new RegExp(longTitle.slice(0, 20)));
    const overflow = await eventLine.evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(overflow.scrollWidth, "upcoming-events line text must not overflow its box").toBeLessThanOrEqual(overflow.clientWidth);
    const lineBox = await eventLine.boundingBox();
    expect(lineBox, "upcoming-events line box").toBeTruthy();
    expect(lineBox!.x, "line left").toBeGreaterThanOrEqual(0);
    expect(lineBox!.x + lineBox!.width, "upcoming-events line right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("the Today digest card aggregates messages, actions and events at 390px (round 173)", async ({ browser }) => {
  // Round 173: the round-25 aggregation flow re-checked at 390px.
  // Rounds 66/70 covered the digest card's long-title wrap; this
  // pins the counts and content (2 messages, 1 open action, the
  // upcoming event, the latest message). The open drawer overlays
  // the header at 390px, so it is collapsed before the ••• menu
  // (round 66).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Digest Narrow UI", `r173-digest-${Date.now()}@example.com`);
    await createRoom(page, "Digest Narrow UI Room");
    await sendMessage(page, "Digest message one");
    await sendMessage(page, "Digest message two");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await panel.getByPlaceholder("What needs to happen next?").fill("Digest action");
    await panel.getByRole("button", { name: "Add next step" }).click();
    await expect(panel.getByText(/○ Digest action/)).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await panel.getByPlaceholder("Event name").fill("Digest event");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Digest event")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Today digest" }).click();
    const card = page.locator(".insight-card-digest");
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card.getByText("2 messages · 1 open actions")).toBeVisible();
    await expect(card.getByText("Digest event")).toBeVisible();
    await expect(card.getByText("Digest message two")).toBeVisible();
    await card.getByRole("button", { name: "×" }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Today digest card aggregates messages, actions and events at 320px (round 191)", async ({ browser }) => {
  // Round 191: the round-173 aggregation flow re-checked at 320px.
  // The open drawer overlays the header at 320px, so it is collapsed
  // before the ••• menu (round 66); the digest card must fit in
  // 320px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Digest 320 UI", `r191-digest-${Date.now()}@example.com`);
    await createRoom(page, "Digest 320 UI Room");
    await sendMessage(page, "Digest message one");
    await sendMessage(page, "Digest message two");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await panel.getByPlaceholder("What needs to happen next?").fill("Digest action");
    await panel.getByRole("button", { name: "Add next step" }).click();
    await expect(panel.getByText(/○ Digest action/)).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await panel.getByPlaceholder("Event name").fill("Digest event");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Digest event")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Today digest" }).click();
    const card = page.locator(".insight-card-digest");
    await expect(card).toBeVisible({ timeout: 15000 });
    const cardBox = await card.boundingBox();
    expect(cardBox, "digest card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "digest card right edge").toBeLessThanOrEqual(320);
    await expect(card.getByText("2 messages · 1 open actions")).toBeVisible();
    await expect(card.getByText("Digest event")).toBeVisible();
    await expect(card.getByText("Digest message two")).toBeVisible();
    await card.getByRole("button", { name: "×" }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Today digest card aggregates messages, actions and events on iPhone SE (round 201)", async ({ browser }) => {
  // Round 201: the round-173/191 digest aggregation flow re-checked
  // on the iPhone SE device profile (375x667) — the loop had not
  // used the SE profile yet. The open drawer overlays the header at
  // 375px, so it is collapsed before the ••• menu (round 66).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Digest SE UI", `r201-digest-${Date.now()}@example.com`);
    await createRoom(page, "Digest SE UI Room");
    await sendMessage(page, "Digest message one");
    await sendMessage(page, "Digest message two");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await panel.getByPlaceholder("What needs to happen next?").fill("Digest action");
    await panel.getByRole("button", { name: "Add next step" }).click();
    await expect(panel.getByText(/○ Digest action/)).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await panel.getByPlaceholder("Event name").fill("Digest event");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Digest event")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Today digest" }).click();
    const card = page.locator(".insight-card-digest");
    await expect(card).toBeVisible({ timeout: 15000 });
    const cardBox = await card.boundingBox();
    expect(cardBox, "digest card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "digest card right edge").toBeLessThanOrEqual(375);
    await expect(card.getByText("2 messages · 1 open actions")).toBeVisible();
    await expect(card.getByText("Digest event")).toBeVisible();
    await expect(card.getByText("Digest message two")).toBeVisible();
    await card.getByRole("button", { name: "×" }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Today digest card aggregates messages, actions and events on iPhone 14 (round 242)", async ({ browser }) => {
  // Round 242: the round-173/191/201 digest aggregation flow
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The open drawer overlays the header at
  // 390px, so it is collapsed before the ••• menu (round 66).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Digest iPhone 14 UI", `r242-digest-${Date.now()}@example.com`);
    await createRoom(page, "Digest iPhone 14 UI Room");
    await sendMessage(page, "Digest message one");
    await sendMessage(page, "Digest message two");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await panel.getByPlaceholder("What needs to happen next?").fill("Digest action");
    await panel.getByRole("button", { name: "Add next step" }).click();
    await expect(panel.getByText(/○ Digest action/)).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await panel.getByPlaceholder("Event name").fill("Digest event");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Digest event")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Today digest" }).click();
    const card = page.locator(".insight-card-digest");
    await expect(card).toBeVisible({ timeout: 15000 });
    const cardBox = await card.boundingBox();
    expect(cardBox, "digest card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "digest card right edge").toBeLessThanOrEqual(390);
    await expect(card.getByText("2 messages · 1 open actions")).toBeVisible();
    await expect(card.getByText("Digest event")).toBeVisible();
    await expect(card.getByText("Digest message two")).toBeVisible();
    await card.getByRole("button", { name: "×" }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Today digest card aggregates messages, actions and events on Galaxy S24 (round 421)", async ({ browser }) => {
  // Round 421: the round-173 aggregation flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3 — the narrowest real device). The open
  // drawer overlays the header at phone widths, so it is
  // collapsed before the ••• menu (round 66). The card must show
  // the counts and content (2 messages, 1 open action, the
  // upcoming event, the latest message) and close with ×.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Digest S24 UI", `r421-digest-${Date.now()}@example.com`);
    await createRoom(page, "Digest S24 UI Room");
    await sendMessage(page, "Digest message one");
    await sendMessage(page, "Digest message two");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await panel.getByPlaceholder("What needs to happen next?").fill("Digest action");
    await panel.getByRole("button", { name: "Add next step" }).click();
    await expect(panel.getByText(/○ Digest action/)).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await panel.getByPlaceholder("Event name").fill("Digest event");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Digest event")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Today digest" }).click();
    const card = page.locator(".insight-card-digest");
    await expect(card).toBeVisible({ timeout: 15000 });
    const cardBox = await card.boundingBox();
    expect(cardBox, "digest card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "digest card right edge").toBeLessThanOrEqual(360);
    await expect(card.getByText("2 messages · 1 open actions")).toBeVisible();
    await expect(card.getByText("Digest event")).toBeVisible();
    await expect(card.getByText("Digest message two")).toBeVisible();
    await card.getByRole("button", { name: "×" }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Today digest card aggregates messages, actions and events on Pixel 6a (round 422)", async ({ browser }) => {
  // Round 422: the round-173 aggregation flow (iPhone 15) and
  // round 421 (Galaxy S24) re-checked on the Pixel 6a device
  // profile (412x892, touch + mobile UA + DSF 2.63). The open
  // drawer overlays the header at phone widths, so it is
  // collapsed before the ••• menu (round 66). The card must show
  // the counts and content (2 messages, 1 open action, the
  // upcoming event, the latest message) and close with ×.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Digest 6a UI", `r422-digest-${Date.now()}@example.com`);
    await createRoom(page, "Digest 6a UI Room");
    await sendMessage(page, "Digest message one");
    await sendMessage(page, "Digest message two");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await panel.getByPlaceholder("What needs to happen next?").fill("Digest action");
    await panel.getByRole("button", { name: "Add next step" }).click();
    await expect(panel.getByText(/○ Digest action/)).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await panel.getByPlaceholder("Event name").fill("Digest event");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Digest event")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Today digest" }).click();
    const card = page.locator(".insight-card-digest");
    await expect(card).toBeVisible({ timeout: 15000 });
    const cardBox = await card.boundingBox();
    expect(cardBox, "digest card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "digest card right edge").toBeLessThanOrEqual(412);
    await expect(card.getByText("2 messages · 1 open actions")).toBeVisible();
    await expect(card.getByText("Digest event")).toBeVisible();
    await expect(card.getByText("Digest message two")).toBeVisible();
    await card.getByRole("button", { name: "×" }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Today digest card aggregates messages, actions and events on Pixel 6 (round 423)", async ({ browser }) => {
  // Round 423: the round-173 aggregation flow (iPhone 15), round
  // 421 (Galaxy S24) and round 422 (Pixel 6a) re-checked on the
  // Pixel 6 device profile (412x915, touch + mobile UA + DSF
  // 2.625). The open drawer overlays the header at phone widths,
  // so it is collapsed before the ••• menu (round 66). The card
  // must show the counts and content (2 messages, 1 open action,
  // the upcoming event, the latest message) and close with ×.
  // This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Digest 6 UI", `r423-digest-${Date.now()}@example.com`);
    await createRoom(page, "Digest 6 UI Room");
    await sendMessage(page, "Digest message one");
    await sendMessage(page, "Digest message two");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await panel.getByPlaceholder("What needs to happen next?").fill("Digest action");
    await panel.getByRole("button", { name: "Add next step" }).click();
    await expect(panel.getByText(/○ Digest action/)).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await panel.getByPlaceholder("Event name").fill("Digest event");
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText("Digest event")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Today digest" }).click();
    const card = page.locator(".insight-card-digest");
    await expect(card).toBeVisible({ timeout: 15000 });
    const cardBox = await card.boundingBox();
    expect(cardBox, "digest card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "digest card right edge").toBeLessThanOrEqual(412);
    await expect(card.getByText("2 messages · 1 open actions")).toBeVisible();
    await expect(card.getByText("Digest event")).toBeVisible();
    await expect(card.getByText("Digest message two")).toBeVisible();
    await card.getByRole("button", { name: "×" }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
