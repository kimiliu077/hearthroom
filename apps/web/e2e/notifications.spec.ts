import { devices, expect, test, type Page } from "@playwright/test";

// Notifications inbox (round 10 round 22): a @-mention creates a
// notification, the header bell shows the unread count, the panel
// lists it, "Mark all read" clears the count, and clicking an item
// jumps to the message. No spec covered this flow before.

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

async function inviteAndMention(page: Page, email: string, mention: string) {
  const gid = await page.evaluate(async () => {
    const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
    return groups[0].id as string;
  });
  await page.evaluate(async ({ gid, email, mention }) => {
    const user2 = await (await fetch("http://127.0.0.1:8100/auth/register", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, display_name: "Notifier", password: "safe-password-123", accept_terms: true }),
    })).json();
    const invite = await (await fetch(`http://127.0.0.1:8100/groups/${gid}/members`, {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
      body: JSON.stringify({ email }),
    })).json();
    const accepted = await fetch("http://127.0.0.1:8100/groups/invites/accept", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${user2.access_token}` },
      body: JSON.stringify({ invite_token: invite.invite_token }),
    });
    if (!accepted.ok) throw new Error(`accept failed: ${accepted.status}`);
    const sent = await fetch(`http://127.0.0.1:8100/groups/${gid}/messages`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${user2.access_token}` },
      body: JSON.stringify({ content: mention, client_request_id: crypto.randomUUID() }),
    });
    if (!sent.ok) throw new Error(`send failed: ${sent.status}`);
  }, { gid, email, mention });
}

test("a mention lands in the inbox and Mark all read clears it (round 10 round 22)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "NotifOwner", `r22-owner-${Date.now()}@example.com`);
  await createRoom(page, "Notification Room");
  await inviteAndMention(page, `r22-notifier-${Date.now()}@example.com`, "@NotifOwner hello there");
  const bell = page.getByLabel("Notifications", { exact: true });
  await bell.click();
  // The inbox polls every 15s, so allow a full interval plus margin.
  await expect(page.getByText(/mentioned you/)).toBeVisible({ timeout: 30000 });
  await expect(bell.locator("span")).toHaveText("1");
  await expect(page.locator(".notification-unread")).toHaveCount(1);
  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.locator(".notification-unread")).toHaveCount(0, { timeout: 15000 });
  await expect(bell.locator("span")).toHaveCount(0);
  // Clicking the (now read) item closes the panel and jumps to it.
  await page.getByText(/mentioned you/).click();
  await expect(page.locator(".floating-panel")).toHaveCount(0);
  await expect(page.getByText("@NotifOwner hello there")).toBeVisible();
});

test("the notifications panel fits at 390px (round 55)", async ({ browser }) => {
  // Round 55: the panel is fixed right-4 top-20 with
  // w-[min(22rem,calc(100vw-2rem))]; at 390px it must stay inside the
  // viewport with its actions reachable.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Notif Mobile", `r55-notif-${Date.now()}@example.com`);
    await createRoom(page, "Notification Mobile Room");
    await inviteAndMention(page, `r55-notifier-${Date.now()}@example.com`, "@Notif Mobile hello there");
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.click();
    await expect(page.getByText(/mentioned you/)).toBeVisible({ timeout: 30000 });
    const panel = page.locator(".floating-panel");
    const viewport = page.viewportSize()!;
    const box = await panel.boundingBox();
    expect(box, "notifications panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(viewport.width);
    const markAll = panel.getByRole("button", { name: "Mark all read" });
    const markBox = await markAll.boundingBox();
    expect(markBox!.x + markBox!.width, "mark-all-read right edge").toBeLessThanOrEqual(viewport.width);
    await markAll.click();
    await expect(page.locator(".notification-unread")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the notifications panel fits at 320px (round 134)", async ({ browser }) => {
  // Round 134: the round-55 panel-fit check re-checked at 320px, where
  // the floating panel is only ~288px wide
  // (w-[min(22rem,calc(100vw-2rem))]).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Notif Narrow", `r134-notif-${Date.now()}@example.com`);
    await createRoom(page, "Notification Narrow Room");
    await inviteAndMention(page, `r134-notifier-${Date.now()}@example.com`, "@Notif Narrow hello there");
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.click();
    await expect(page.getByText(/mentioned you/)).toBeVisible({ timeout: 30000 });
    const panel = page.locator(".floating-panel");
    const viewport = page.viewportSize()!;
    const box = await panel.boundingBox();
    expect(box, "notifications panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(viewport.width);
    const markAll = panel.getByRole("button", { name: "Mark all read" });
    const markBox = await markAll.boundingBox();
    expect(markBox!.x + markBox!.width, "mark-all-read right edge").toBeLessThanOrEqual(viewport.width);
    await markAll.click();
    await expect(page.locator(".notification-unread")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("a long unbroken word in a notification preview wraps at 390px (round 67)", async ({ browser }) => {
  // Round 67: the inbox item is a block button with no break-words and
  // the preview carries up to 420 chars of message content. A long
  // unbroken word must wrap inside the 361px panel, not paint past it
  // (round 66 lesson: for block elements the oracle is scrollWidth vs
  // clientWidth, not the border box).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Notif Long", `r67-notif-${Date.now()}@example.com`);
    await createRoom(page, "Notification Long Room");
    const longWord = "W".repeat(100);
    await inviteAndMention(page, `r67-notifier-${Date.now()}@example.com`, `@Notif Long ${longWord}`);
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.click();
    await expect(page.getByText(/mentioned you/)).toBeVisible({ timeout: 30000 });
    const viewport = page.viewportSize()!;
    const itemBtn = page.locator(".floating-panel").getByText(new RegExp(longWord.slice(0, 20))).first();
    // getByText matches the item <button> itself: the preview is its
    // direct text child.
    const overflow = await itemBtn.evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(overflow.scrollWidth, "notification item text must not overflow its box").toBeLessThanOrEqual(overflow.clientWidth);
    const itemBox = await itemBtn.boundingBox();
    expect(itemBox, "notification item box").toBeTruthy();
    expect(itemBox!.x + itemBox!.width, "notification item right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("a long unbroken word in a notification preview wraps at 320px (round 70)", async ({ browser }) => {
  // Round 70: the round-67 break-words fix re-checked at 320px, where
  // the floating panel is only ~288px wide.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Notif Narrow", `r70-notif-${Date.now()}@example.com`);
    await createRoom(page, "Notification Narrow Room");
    const longWord = "W".repeat(100);
    await inviteAndMention(page, `r70-notifier-${Date.now()}@example.com`, `@Notif Narrow ${longWord}`);
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.click();
    await expect(page.getByText(/mentioned you/)).toBeVisible({ timeout: 30000 });
    const viewport = page.viewportSize()!;
    const itemBtn = page.locator(".floating-panel").getByText(new RegExp(longWord.slice(0, 20))).first();
    const overflow = await itemBtn.evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(overflow.scrollWidth, "notification item text must not overflow its box").toBeLessThanOrEqual(overflow.clientWidth);
    const itemBox = await itemBtn.boundingBox();
    expect(itemBox, "notification item box").toBeTruthy();
    expect(itemBox!.x + itemBox!.width, "notification item right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});
