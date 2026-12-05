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
  await expect(page.locator("article").getByText("@NotifOwner hello there")).toBeVisible();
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

async function isMessageInView(page: Page, text: string) {
  // An element scrolled out of the list still has a non-empty box, so
  // Playwright visibility alone cannot tell: compare the article's rect
  // against its closest .scroll container's rect instead.
  return page.evaluate((text) => {
    const article = Array.from(document.querySelectorAll("article[data-message-id]")).find((a) => a.textContent?.includes(text)) as HTMLElement | undefined;
    if (!article) return "missing";
    const container = article.closest(".scroll") as HTMLElement | null;
    if (!container) return "no-container";
    const r = article.getBoundingClientRect();
    const c = container.getBoundingClientRect();
    return r.top >= c.top - 1 && r.bottom <= c.bottom + 1 ? "visible" : "offscreen";
  }, text);
}

test("clicking a notification jumps to the message at 390px (round 152)", async ({ browser }) => {
  // Round 152: click-to-jump was only covered at 1280px (round 22) and
  // the 390px checks only covered the panel's fit/wrap. With 25 filler
  // messages after the mention, the target sits above the visible list
  // at phone height; the click must scroll it into view, not just close
  // the panel.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "NotifNarrowOwner", `r152-owner-${Date.now()}@example.com`);
    await createRoom(page, "Notification Narrow Room");
    const user2Token = await page.evaluate(async ({ email }: { email: string }) => {
      const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
      const gid = groups[0].id as string;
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
      return { gid, token: user2.access_token as string };
    }, { email: `r152-notifier-${Date.now()}@example.com` });
    const sendAsUser2 = async (content: string) => page.evaluate(async ({ gid, token, content }) => {
      const sent = await fetch(`http://127.0.0.1:8100/groups/${gid}/messages`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ content, client_request_id: crypto.randomUUID() }),
      });
      if (!sent.ok) throw new Error(`send failed: ${sent.status}`);
    }, { gid: user2Token.gid, token: user2Token.token, content });
    await sendAsUser2("@NotifNarrowOwner hello there");
    for (let i = 1; i <= 25; i++) await sendAsUser2(`filler ${String(i).padStart(2, "0")} for the jump test`);
    await expect(page.locator("article").getByText("filler 25 for the jump test")).toBeVisible({ timeout: 30000 });
    expect(await isMessageInView(page, "@NotifNarrowOwner hello there"), "mention starts offscreen").toBe("offscreen");
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.click();
    await expect(page.getByText(/mentioned you/)).toBeVisible({ timeout: 30000 });
    await page.getByText(/mentioned you/).click();
    await expect(page.locator(".floating-panel")).toHaveCount(0);
    await expect.poll(() => isMessageInView(page, "@NotifNarrowOwner hello there"), { timeout: 15000 }).toBe("visible");
  } finally {
    await ctx.close();
  }
});

test("clicking a notification jumps to the message at 320px (round 183)", async ({ browser }) => {
  // Round 183: the round-152 click-to-jump flow re-checked at 320px.
  // With 25 filler messages after the mention, the target sits above
  // the visible list at phone height; the click must scroll it into
  // view, not just close the panel.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Notif320Owner", `r183-owner-${Date.now()}@example.com`);
    await createRoom(page, "Notification 320 Room");
    const user2Token = await page.evaluate(async ({ email }: { email: string }) => {
      const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
      const gid = groups[0].id as string;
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
      return { gid, token: user2.access_token as string };
    }, { email: `r183-notifier-${Date.now()}@example.com` });
    const sendAsUser2 = async (content: string) => page.evaluate(async ({ gid, token, content }) => {
      const sent = await fetch(`http://127.0.0.1:8100/groups/${gid}/messages`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ content, client_request_id: crypto.randomUUID() }),
      });
      if (!sent.ok) throw new Error(`send failed: ${sent.status}`);
    }, { gid: user2Token.gid, token: user2Token.token, content });
    await sendAsUser2("@Notif320Owner hello there");
    for (let i = 1; i <= 25; i++) await sendAsUser2(`filler ${String(i).padStart(2, "0")} for the jump test`);
    await expect(page.locator("article").getByText("filler 25 for the jump test")).toBeVisible({ timeout: 30000 });
    expect(await isMessageInView(page, "@Notif320Owner hello there"), "mention starts offscreen").toBe("offscreen");
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.click();
    await expect(page.getByText(/mentioned you/)).toBeVisible({ timeout: 30000 });
    await page.getByText(/mentioned you/).click();
    await expect(page.locator(".floating-panel")).toHaveCount(0);
    await expect.poll(() => isMessageInView(page, "@Notif320Owner hello there"), { timeout: 15000 }).toBe("visible");
  } finally {
    await ctx.close();
  }
});

test("the notifications panel clears its bell at 768px (round 206)", async ({ browser }) => {
  // Round 206: the .floating-panel bands (round 9 round 3) put the
  // notifications panel at top 180px in the 481–850px band, but the
  // bell-toggle overlap was only ever re-probed at 390/320px. At
  // 768px the header wraps taller; the open panel must not cover
  // the bell, and the bell must close the panel.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 768, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Bands User");
    await page.getByPlaceholder("Email").fill(`notif-bands-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notif Bands Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notif Bands Room")).toBeVisible();
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("No notifications")).toBeVisible();
    const geo = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="Notifications"]')!.getBoundingClientRect();
      const p = document.querySelector(".floating-panel")!.getBoundingClientRect();
      const overlap = b.left < p.right && p.left < b.right && b.top < p.bottom && p.top < b.bottom;
      return { overlap, panelTop: Math.round(p.top) };
    });
    expect(geo.overlap, "panel does not cover its bell at 768px").toBe(false);
    expect(geo.panelTop, "panel top is the 481-850 band value").toBe(180);
    await bell.click();
    await expect(panel).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the notifications panel clears its bell at 1024px (round 208)", async ({ browser }) => {
  // Round 208: the .floating-panel 851–1207px band (top 132px)
  // re-checked for the notifications panel — round 207 covered the
  // Highlights panel at 1024px, round 206 the bell at 768px. At
  // 1024px the header wraps taller; the open panel must not cover
  // the bell, and the bell must close the panel.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif 1024 User");
    await page.getByPlaceholder("Email").fill(`notif-1024-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notif 1024 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notif 1024 Room")).toBeVisible();
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("No notifications")).toBeVisible();
    const geo = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="Notifications"]')!.getBoundingClientRect();
      const p = document.querySelector(".floating-panel")!.getBoundingClientRect();
      const overlap = b.left < p.right && p.left < b.right && b.top < p.bottom && p.top < b.bottom;
      return { overlap, panelTop: Math.round(p.top) };
    });
    expect(geo.overlap, "panel does not cover its bell at 1024px").toBe(false);
    expect(geo.panelTop, "panel top is the 851-1207 band value").toBe(132);
    await bell.click();
    await expect(panel).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the notifications panel clears its bell at the 480/481px band edge (round 213)", async ({ browser }) => {
  // Round 213: the .floating-panel ≤480px band ends at 480px (top
  // 232px); at 481px the 481–850px band takes over (top 180px).
  // Both tops must keep the panel off the bell, and the bell must
  // close the panel.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Edge 480 User");
    await page.getByPlaceholder("Email").fill(`notif-edge480-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notif Edge 480 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notif Edge 480 Room")).toBeVisible();
    for (const [width, expectedTop] of [[480, 232], [481, 180]] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(500);
      const bell = page.getByLabel("Notifications", { exact: true });
      await bell.scrollIntoViewIfNeeded();
      await bell.click();
      const panel = page.locator(".floating-panel");
      await expect(panel).toBeVisible({ timeout: 15000 });
      await expect(panel.getByText("No notifications")).toBeVisible();
      const geo = await page.evaluate(() => {
        const b = document.querySelector('button[aria-label="Notifications"]')!.getBoundingClientRect();
        const p = document.querySelector(".floating-panel")!.getBoundingClientRect();
        const overlap = b.left < p.right && p.left < b.right && b.top < p.bottom && p.top < b.bottom;
        return { overlap, panelTop: Math.round(p.top) };
      });
      expect(geo.overlap, `panel does not cover its bell at ${width}px`).toBe(false);
      expect(geo.panelTop, `panel top at ${width}px`).toBe(expectedTop);
      await bell.click();
      await expect(panel).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
});

test("the notifications panel clears its bell at the 850/851px band edge (round 215)", async ({ browser }) => {
  // Round 215: the .floating-panel 481–850px band ends at 850px
  // (top 180px); at 851px the 851–1207px band takes over (top
  // 132px). Both tops must keep the panel off the bell, and the
  // bell must close the panel.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Edge 850 User");
    await page.getByPlaceholder("Email").fill(`notif-edge850-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notif Edge 850 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notif Edge 850 Room")).toBeVisible();
    for (const [width, expectedTop] of [[850, 180], [851, 132]] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(500);
      const bell = page.getByLabel("Notifications", { exact: true });
      await bell.scrollIntoViewIfNeeded();
      await bell.click();
      const panel = page.locator(".floating-panel");
      await expect(panel).toBeVisible({ timeout: 15000 });
      await expect(panel.getByText("No notifications")).toBeVisible();
      const geo = await page.evaluate(() => {
        const b = document.querySelector('button[aria-label="Notifications"]')!.getBoundingClientRect();
        const p = document.querySelector(".floating-panel")!.getBoundingClientRect();
        const overlap = b.left < p.right && p.left < b.right && b.top < p.bottom && p.top < b.bottom;
        return { overlap, panelTop: Math.round(p.top) };
      });
      expect(geo.overlap, `panel does not cover its bell at ${width}px`).toBe(false);
      expect(geo.panelTop, `panel top at ${width}px`).toBe(expectedTop);
      await bell.click();
      await expect(panel).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
});

test("the notifications panel clears its bell at the 1207/1208px band edge (round 217)", async ({ browser }) => {
  // Round 217: the .floating-panel 851–1207px band ends at 1207px
  // (top 132px); at 1208px no band applies and the panel snaps back
  // to its base top 80px — and 1208px is also the drawer threshold
  // (the drawer starts open at ≥1208px). Both sides must keep the
  // panel off the bell, and the bell must close the panel.
  // Round 289 fix: the snap-back to 80px is gone — the 132px band
  // now has no upper edge (see globals.css). Near 1208px the header
  // wraps to two rows so the bell sits at y 83–117, below the 80px
  // panel top; only a ~6px horizontal gap saved it locally, and CI's
  // wider fonts erased it (this test failed 2/2 in CI #236 while
  // passing 4/4 locally). Both widths now expect top 132px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Edge 1207 User");
    await page.getByPlaceholder("Email").fill(`notif-edge1207-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notif Edge 1207 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notif Edge 1207 Room")).toBeVisible();
    for (const [width, expectedTop] of [[1207, 132], [1208, 132]] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(500);
      const bell = page.getByLabel("Notifications", { exact: true });
      await bell.scrollIntoViewIfNeeded();
      await bell.click();
      const panel = page.locator(".floating-panel");
      await expect(panel).toBeVisible({ timeout: 15000 });
      await expect(panel.getByText("No notifications")).toBeVisible();
      const geo = await page.evaluate(() => {
        const b = document.querySelector('button[aria-label="Notifications"]')!.getBoundingClientRect();
        const p = document.querySelector(".floating-panel")!.getBoundingClientRect();
        const overlap = b.left < p.right && p.left < b.right && b.top < p.bottom && p.top < b.bottom;
        return { overlap, panelTop: Math.round(p.top) };
      });
      expect(geo.overlap, `panel does not cover its bell at ${width}px`).toBe(false);
      expect(geo.panelTop, `panel top at ${width}px`).toBe(expectedTop);
      await bell.click();
      await expect(panel).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
});

test("clicking a notification jumps to the message on Pixel 6 (round 249)", async ({ browser }) => {
  // Round 249: the round-152/183 click-to-jump flow re-checked on the
  // Pixel 6 device profile (412x915, touch + mobile UA + DSF 2.625).
  // With 25 filler messages after the mention, the target sits above
  // the visible list at phone height; the click must scroll it into
  // view, not just close the panel.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await register(page, "NotifP6Owner", `r249-owner-${Date.now()}@example.com`);
    await createRoom(page, "Notification P6 Room");
    const user2Token = await page.evaluate(async ({ email }: { email: string }) => {
      const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
      const gid = groups[0].id as string;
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
      return { gid, token: user2.access_token as string };
    }, { email: `r249-notifier-${Date.now()}@example.com` });
    const sendAsUser2 = async (content: string) => page.evaluate(async ({ gid, token, content }) => {
      const sent = await fetch(`http://127.0.0.1:8100/groups/${gid}/messages`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ content, client_request_id: crypto.randomUUID() }),
      });
      if (!sent.ok) throw new Error(`send failed: ${sent.status}`);
    }, { gid: user2Token.gid, token: user2Token.token, content });
    await sendAsUser2("@NotifP6Owner hello there");
    for (let i = 1; i <= 25; i++) await sendAsUser2(`filler ${String(i).padStart(2, "0")} for the jump test`);
    await expect(page.locator("article").getByText("filler 25 for the jump test")).toBeVisible({ timeout: 30000 });
    expect(await isMessageInView(page, "@NotifP6Owner hello there"), "mention starts offscreen").toBe("offscreen");
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.click();
    await expect(page.getByText(/mentioned you/)).toBeVisible({ timeout: 30000 });
    await page.getByText(/mentioned you/).click();
    await expect(page.locator(".floating-panel")).toHaveCount(0);
    await expect.poll(() => isMessageInView(page, "@NotifP6Owner hello there"), { timeout: 15000 }).toBe("visible");
  } finally {
    await ctx.close();
  }
});

test("the notifications panel gets a close button while the drawer is open at 1024px (round 251)", async ({ browser }) => {
  // Round 251: the notifications panel is `fixed z-50` while the
  // context drawer is `fixed z-40` (globals.css ≤1207px band), so with
  // the drawer open at 1024px the whole panel floats over the drawer
  // (probe r251: 100% of the panel area overlapped the drawer) and the
  // bell toggle sits under the drawer (elementFromPoint at the bell
  // centre lands in aside.context — same by-design overlay as the ⋯
  // toggle in round 228). The panel had no × button and no click-away,
  // only Escape — so it could not be dismissed by tapping its toggle.
  // The Highlights panel already has a ×; the notifications panel gets
  // the same one.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Close 1024 User");
    await page.getByPlaceholder("Email").fill(`notif-close1024-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notif Close 1024 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notif Close 1024 Room")).toBeVisible();
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("No notifications")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const bellCovered = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="Notifications"]')!.getBoundingClientRect();
      const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) as Element | null;
      return !!hit?.closest("aside.context");
    });
    expect(bellCovered, "bell sits under the open drawer (by-design overlay)").toBe(true);
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator("aside.context")).toHaveCount(0);
    await bell.click();
    await expect(page.locator(".floating-panel")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the notifications panel close button works on iPhone 15 with the drawer open (round 251)", async ({ browser }) => {
  // Round 251, touch case: same trap as the 1024px test, but on a
  // phone there is no Escape key, so without the × the panel over the
  // open drawer could only be dismissed by tapping a notification.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Notif Close P15 User");
    await page.getByPlaceholder("Email").fill(`notif-close-p15-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Notif Close P15 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Notif Close P15 Room")).toBeVisible();
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the notifications panel close button works at 320px with the drawer open (round 284)", async ({ browser }) => {
  // Round 284: the round 251 ×-button fix re-checked at a true
  // 320px viewport (the narrowest width): the panel is
  // w-[min(22rem,calc(100vw-2rem))] = 288px, its × must stay
  // inside the viewport and clickable while the drawer
  // (fixed z-40) is open underneath the panel (fixed z-50).
  // Round 134's "320px" test actually uses the iPhone SE
  // profile (375px), so the true 320px cell was still open.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Notif Close 320 User", `notif-close320-${Date.now()}@example.com`);
    await createRoom(page, "Notif Close 320 Room");
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("No notifications")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(320);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the notifications panel close button works on iPhone SE with the drawer open (round 291)", async ({ browser }) => {
  // Round 291: the round 251 ×-button fix re-checked on the iPhone
  // SE device profile (375x667, touch + mobile UA + DSF 2): the
  // panel is w-[min(22rem,calc(100vw-2rem))] = 343px, its × must
  // stay inside the viewport and clickable while the drawer
  // (fixed z-40) is open underneath the panel (fixed z-50).
  // Matrix so far: 1024px / iPhone 15 / 320px; this adds iPhone SE.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Notif Close SE User", `notif-close-se-${Date.now()}@example.com`);
    await createRoom(page, "Notif Close SE Room");
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("No notifications")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(375);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the notifications panel close button works on Galaxy S24 with the drawer open (round 296)", async ({ browser }) => {
  // Round 296: the round 251 ×-button fix re-checked on the Galaxy
  // S24 device profile (360x780, touch + mobile UA + DSF 3 — the
  // narrowest real device): the panel is
  // w-[min(22rem,calc(100vw-2rem))] = 328px, its × must stay
  // inside the viewport and clickable while the drawer (fixed
  // z-40) is open underneath the panel (fixed z-50). Matrix so
  // far: 1024px / iPhone 15 / 320px / iPhone SE; this adds
  // Galaxy S24.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Notif Close S24 User", `notif-close-s24-${Date.now()}@example.com`);
    await createRoom(page, "Notif Close S24 Room");
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("No notifications")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(360);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the notifications panel close button works on Pixel 6a with the drawer open (round 303)", async ({ browser }) => {
  // Round 303: the round 251 ×-button fix re-checked on the Pixel
  // 6a device profile (412x892, touch + mobile UA + DSF 2.63):
  // the panel is w-[min(22rem,calc(100vw-2rem))] = 352px, its ×
  // must stay inside the viewport and clickable while the drawer
  // (fixed z-40) is open underneath the panel (fixed z-50).
  // Matrix so far: 1024px / iPhone 15 / 320px / iPhone SE /
  // Galaxy S24; this adds Pixel 6a.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Notif Close 6a User", `notif-close-6a-${Date.now()}@example.com`);
    await createRoom(page, "Notif Close 6a Room");
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("No notifications")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(412);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the notifications panel close button works on iPhone 14 with the drawer open (round 304)", async ({ browser }) => {
  // Round 304: the round 251 ×-button fix re-checked on the iPhone
  // 14 device profile (390x844, touch + mobile UA + DSF 3): the
  // panel is w-[min(22rem,calc(100vw-2rem))] = 352px, its × must
  // stay inside the viewport and clickable while the drawer
  // (fixed z-40) is open underneath the panel (fixed z-50).
  // Matrix so far: 1024px / iPhone 15 / 320px / iPhone SE /
  // Galaxy S24 / Pixel 6a; this adds iPhone 14.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Notif Close 14 User", `notif-close-14-${Date.now()}@example.com`);
    await createRoom(page, "Notif Close 14 Room");
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("No notifications")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(390);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the notifications panel close button works on Pixel 6 with the drawer open (round 307)", async ({ browser }) => {
  // Round 307: the round 251 ×-button fix re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625): the
  // panel is w-[min(22rem,calc(100vw-2rem))] = 352px, its × must
  // stay inside the viewport and clickable while the drawer
  // (fixed z-40) is open underneath the panel (fixed z-50).
  // Matrix so far: 1024px / iPhone 15 / 320px / iPhone SE /
  // Galaxy S24 / Pixel 6a / iPhone 14; this adds Pixel 6 and
  // completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Notif Close 6 User", `notif-close-6-${Date.now()}@example.com`);
    await createRoom(page, "Notif Close 6 Room");
    const bell = page.getByLabel("Notifications", { exact: true });
    await bell.scrollIntoViewIfNeeded();
    await bell.click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("No notifications")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(412);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});
