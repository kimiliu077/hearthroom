import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// The first test asserts the raw API ends_at string, which the form posts
// as new Date(local).toISOString() — UTC-shifted under any non-UTC browser
// timezone (it failed locally under TZ=America/Los_Angeles while passing
// in UTC CI). Pin the default context to UTC; the other tests below build
// their own contexts with their own timezoneId.
test.use({ timezoneId: "UTC" });

// Event end time (round 10 round 18): FamilyEvent had no end time (new
// migration 0016 adds a nullable ends_at). The create and edit forms
// take an optional end time, the card shows it, and an end at or before
// the start is rejected.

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

async function openEvents(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
  await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
}

async function eventsEnd(page: Page) {
  return page.evaluate(async () => {
    const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
    const events = await (await fetch(`http://127.0.0.1:8100/groups/${groups[0].id}/events`, { credentials: "include" })).json();
    return events[0]?.ends_at ?? null;
  });
}

test("an event can be created and edited with an end time (round 10 round 18)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "End Time Owner", `r18-end-${Date.now()}@example.com`);
  await createRoom(page, "Event End Room");
  await openEvents(page);
  const panel = page.locator(".context");
  await panel.getByPlaceholder("Event name").fill("Movie night");
  await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
  await panel.locator('input[name="ends_at"]').fill("2030-01-02T20:30");
  await panel.getByPlaceholder("Location (optional)").fill("Cinema");
  await panel.getByRole("button", { name: "Add reminder" }).click();
  await expect(panel.getByText("Movie night")).toBeVisible({ timeout: 15000 });
  // The card shows the end time after the start ("… to …").
  await expect(panel.locator("small", { hasText: "to" })).toBeVisible();
  await expect.poll(() => eventsEnd(page), { timeout: 15000 }).toMatch(/^2030-01-02T20:30:00/);
  // Edit the end time later, then clear it.
  await panel.getByRole("button", { name: "Edit event" }).click();
  await expect(panel.getByLabel("End time", { exact: true })).toHaveValue("2030-01-02T20:30");
  await panel.getByLabel("End time", { exact: true }).fill("2030-01-02T21:00");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => eventsEnd(page), { timeout: 15000 }).toMatch(/^2030-01-02T21:00:00/);
  await panel.getByRole("button", { name: "Edit event" }).click();
  await panel.getByLabel("End time", { exact: true }).fill("");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => eventsEnd(page), { timeout: 15000 }).toBe(null);
  await expect(panel.locator("small", { hasText: "to" })).toHaveCount(0);
});

test("an event card with an end time and a long location fits the 390px drawer (round 151)", async ({ browser }: { browser: Browser }) => {
  // Round 151: the round-18 end-time card was only checked at 1280px.
  // At 390px the card lives in the 361px drawer and its date line holds
  // start + "to" + end + location; with a long title and location the
  // line must wrap (break-words) instead of pushing the drawer wider
  // than the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"], timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("End Time Narrow");
    await page.getByPlaceholder("Email").fill(`r151-end-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event End Narrow Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    const longTitle = "Movie night with a very long title that keeps going on and on";
    const longLocation = "Cinema City Center Multiplex Auditorium 12, 1234 Long Street Name Boulevard";
    await panel.getByPlaceholder("Event name").fill(longTitle);
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.locator('input[name="ends_at"]').fill("2030-01-02T20:30");
    await panel.getByPlaceholder("Location (optional)").fill(longLocation);
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    await expect(panel.locator("small", { hasText: "to" })).toBeVisible();
    await expect(panel.getByText(longLocation)).toBeVisible();
    const viewport = page.viewportSize()!;
    const panelScroll = await panel.evaluate((el) => el.scrollWidth);
    expect(panelScroll, "events drawer does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const docScroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(docScroll, "page does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("an event card with an end time and a long location fits the 320px drawer (round 182)", async ({ browser }: { browser: Browser }) => {
  // Round 182: the round-151 card re-checked at 320px, where the
  // drawer is only 294px wide — the start + "to" + end + location
  // line must wrap (break-words) instead of pushing the drawer wider
  // than the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("End Time 320");
    await page.getByPlaceholder("Email").fill(`r182-end-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event End 320 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    const longTitle = "Movie night with a very long title that keeps going on and on";
    const longLocation = "Cinema City Center Multiplex Auditorium 12, 1234 Long Street Name Boulevard";
    await panel.getByPlaceholder("Event name").fill(longTitle);
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.locator('input[name="ends_at"]').fill("2030-01-02T20:30");
    await panel.getByPlaceholder("Location (optional)").fill(longLocation);
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    await expect(panel.locator("small", { hasText: "to" })).toBeVisible();
    await expect(panel.getByText(longLocation)).toBeVisible();
    const viewport = page.viewportSize()!;
    const panelScroll = await panel.evaluate((el) => el.scrollWidth);
    expect(panelScroll, "events drawer does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const docScroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(docScroll, "page does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("an event card with an end time and a long location fits the Pixel 6 drawer (round 229)", async ({ browser }: { browser: Browser }) => {
  // Round 229: the round-151/182 card re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625) — the
  // start + "to" + end + location line must wrap (break-words)
  // instead of pushing the drawer wider than the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"], timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("End Time Pixel 6");
    await page.getByPlaceholder("Email").fill(`r229-end-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event End Pixel 6 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    const longTitle = "Movie night with a very long title that keeps going on and on";
    const longLocation = "Cinema City Center Multiplex Auditorium 12, 1234 Long Street Name Boulevard";
    await panel.getByPlaceholder("Event name").fill(longTitle);
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.locator('input[name="ends_at"]').fill("2030-01-02T20:30");
    await panel.getByPlaceholder("Location (optional)").fill(longLocation);
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    await expect(panel.locator("small", { hasText: "to" })).toBeVisible();
    await expect(panel.getByText(longLocation)).toBeVisible();
    const viewport = page.viewportSize()!;
    const panelScroll = await panel.evaluate((el) => el.scrollWidth);
    expect(panelScroll, "events drawer does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const docScroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(docScroll, "page does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("an event card with an end time and a long location fits the Galaxy S24 drawer (round 535)", async ({ browser }: { browser: Browser }) => {
  // Round 535: the round-151 end-time card (iPhone 15) re-checked on
  // the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). At 360px the card lives in
  // the 331px drawer and its date line holds start + "to" + end +
  // location; with a long title and location the line must wrap
  // (break-words) instead of pushing the drawer wider than the
  // viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"], timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("End Time S24");
    await page.getByPlaceholder("Email").fill(`r535-end-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event End S24 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    const longTitle = "Movie night with a very long title that keeps going on and on";
    const longLocation = "Cinema City Center Multiplex Auditorium 12, 1234 Long Street Name Boulevard";
    await panel.getByPlaceholder("Event name").fill(longTitle);
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.locator('input[name="ends_at"]').fill("2030-01-02T20:30");
    await panel.getByPlaceholder("Location (optional)").fill(longLocation);
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    await expect(panel.locator("small", { hasText: "to" })).toBeVisible();
    await expect(panel.getByText(longLocation)).toBeVisible();
    const viewport = page.viewportSize()!;
    const panelScroll = await panel.evaluate((el) => el.scrollWidth);
    expect(panelScroll, "events drawer does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const docScroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(docScroll, "page does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("an event card with an end time and a long location fits the iPhone SE drawer (round 536)", async ({ browser }: { browser: Browser }) => {
  // Round 536: the round-151 end-time card (iPhone 15) and round
  // 535 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). At 375px the card lives
  // in the 346px drawer and its date line holds start + "to" + end
  // + location; with a long title and location the line must wrap
  // (break-words) instead of pushing the drawer wider than the
  // viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"], timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("End Time SE");
    await page.getByPlaceholder("Email").fill(`r536-end-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event End SE Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    const longTitle = "Movie night with a very long title that keeps going on and on";
    const longLocation = "Cinema City Center Multiplex Auditorium 12, 1234 Long Street Name Boulevard";
    await panel.getByPlaceholder("Event name").fill(longTitle);
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.locator('input[name="ends_at"]').fill("2030-01-02T20:30");
    await panel.getByPlaceholder("Location (optional)").fill(longLocation);
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    await expect(panel.locator("small", { hasText: "to" })).toBeVisible();
    await expect(panel.getByText(longLocation)).toBeVisible();
    const viewport = page.viewportSize()!;
    const panelScroll = await panel.evaluate((el) => el.scrollWidth);
    expect(panelScroll, "events drawer does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const docScroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(docScroll, "page does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("an event card with an end time and a long location fits the Pixel 6a drawer (round 537)", async ({ browser }: { browser: Browser }) => {
  // Round 537: the round-151 end-time card (iPhone 15), round 535
  // (Galaxy S24) and round 536 (iPhone SE) re-checked on the Pixel
  // 6a device profile (412x892, touch + mobile UA + DSF 2.63). At
  // 412px the card lives in the 380px drawer and its date line
  // holds start + "to" + end + location; with a long title and
  // location the line must wrap (break-words) instead of pushing
  // the drawer wider than the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"], timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("End Time 6a");
    await page.getByPlaceholder("Email").fill(`r537-end-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event End 6a Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    const longTitle = "Movie night with a very long title that keeps going on and on";
    const longLocation = "Cinema City Center Multiplex Auditorium 12, 1234 Long Street Name Boulevard";
    await panel.getByPlaceholder("Event name").fill(longTitle);
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.locator('input[name="ends_at"]').fill("2030-01-02T20:30");
    await panel.getByPlaceholder("Location (optional)").fill(longLocation);
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    await expect(panel.locator("small", { hasText: "to" })).toBeVisible();
    await expect(panel.getByText(longLocation)).toBeVisible();
    const viewport = page.viewportSize()!;
    const panelScroll = await panel.evaluate((el) => el.scrollWidth);
    expect(panelScroll, "events drawer does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const docScroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(docScroll, "page does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("an event card with an end time and a long location fits the iPhone 14 drawer (round 538)", async ({ browser }: { browser: Browser }) => {
  // Round 538: the round-151 end-time card (iPhone 15), round 535
  // (Galaxy S24), round 536 (iPhone SE) and round 537 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). At 390px the card lives in the 361px drawer
  // and its date line holds start + "to" + end + location; with a
  // long title and location the line must wrap (break-words) instead
  // of pushing the drawer wider than the viewport. This completes
  // the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"], timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("End Time 14");
    await page.getByPlaceholder("Email").fill(`r538-end-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Event End 14 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    const longTitle = "Movie night with a very long title that keeps going on and on";
    const longLocation = "Cinema City Center Multiplex Auditorium 12, 1234 Long Street Name Boulevard";
    await panel.getByPlaceholder("Event name").fill(longTitle);
    await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
    await panel.locator('input[name="ends_at"]').fill("2030-01-02T20:30");
    await panel.getByPlaceholder("Location (optional)").fill(longLocation);
    await panel.getByRole("button", { name: "Add reminder" }).click();
    await expect(panel.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    await expect(panel.locator("small", { hasText: "to" })).toBeVisible();
    await expect(panel.getByText(longLocation)).toBeVisible();
    const viewport = page.viewportSize()!;
    const panelScroll = await panel.evaluate((el) => el.scrollWidth);
    expect(panelScroll, "events drawer does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const docScroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(docScroll, "page does not overflow horizontally").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});
