import { devices, expect, test, type Page } from "@playwright/test";

// Event reminder UI polish (round 10 round 3): the reminder lead time is
// editable in the event form (was hardcoded 60 in the submit), the event
// card shows the reminder, and the fired notification body carries the
// event title (was a generic "You have an upcoming room event.").
// Default locale (EN) is used; the zh strings share the same fmtReminder.

async function register(page: Page, name: string) {
  await page.goto("/");
  await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
  if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
    await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
  }
  await expect(page.getByPlaceholder("Display name")).toBeVisible();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(`evrem-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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

async function openEvents(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "Events" }).click();
  await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
}

// datetime-local value ("YYYY-MM-DDTHH:MM") in the browser's local time,
// `minutes` from now.
function localInputValue(minutesFromNow: number) {
  const d = new Date(Date.now() + minutesFromNow * 60_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// A start time on a minute boundary 6–7 min out: datetime-local has
// minute precision, so "now + 5.5 min" floors to a minute that can push
// fireAt (start − 5 min) into the past and the timer is skipped. With a
// boundary + 7 min, fireAt lands 65–119s out — always in the future.
function boundaryStartValue() {
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 7);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

test("the event form offers a reminder lead time and the card shows it (round 10 round 3)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Reminder UI");
  await createRoom(page, "Reminder UI Room");
  await openEvents(page);
  await page.getByPlaceholder("Event name").fill("UI reminder event");
  await page.locator('input[name="starts_at"]').fill(localInputValue(120));
  await page.locator('select[name="reminder_minutes"]').selectOption({ label: "Reminder 15 min before" });
  await page.getByRole("button", { name: "Add reminder" }).click();
  await expect(page.getByText("UI reminder event")).toBeVisible({ timeout: 15000 });
  // The card carries the chosen lead time (before the fix the card showed
  // no reminder at all, and the form had no way to pick one).
  await expect(page.locator("small", { hasText: "Reminder 15 min before" })).toBeVisible({ timeout: 15000 });
});

test("a form-created event fires a titled notification at its chosen lead time (round 10 round 3)", async ({ browser }) => {
  test.setTimeout(300_000);
  const context = await browser.newContext();
  await context.addInitScript(() => {
    (window as any).__firedNotifications = [];
    class StubNotification {
      static permission = "granted";
      constructor(title: string, opts: any) {
        (window as any).__firedNotifications.push({ title, body: opts?.body, tag: opts?.tag });
      }
    }
    (window as any).Notification = StubNotification;
  });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Reminder Fire UI");
  await createRoom(page, "Reminder Fire UI Room");
  await openEvents(page);
  // 5-min lead, event on a minute boundary ~6–7 min out: fireAt lands
  // 65–119s after creation (see boundaryStartValue).
  await page.getByPlaceholder("Event name").fill("UI firing event");
  await page.locator('input[name="starts_at"]').fill(boundaryStartValue());
  await page.locator('select[name="reminder_minutes"]').selectOption({ label: "Reminder 5 min before" });
  await page.getByRole("button", { name: "Add reminder" }).click();
  await expect(page.getByText("UI firing event")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("small", { hasText: "Reminder 5 min before" })).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => page.evaluate(() => (window as any).__firedNotifications.length), { timeout: 150_000 }).toBe(1);
  const fired = await page.evaluate(() => (window as any).__firedNotifications || []);
  expect(fired[0].body).toBe("Event reminder: UI firing event");
  await context.close();
});

test("an event card fits at 390px with a long title (round 60)", async ({ browser }) => {
  // Round 60: the event card title sits in a bare <div> that is a flex
  // item with no min-w-0, and the title <b> has no break-words — the
  // same shape as the round-59 decision bug. A 60-char unbroken title
  // must wrap inside the 361px drawer, not push the ✏️/× buttons out.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Event Mobile");
    await createRoom(page, "Event Mobile Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openEvents(page);
    const viewport = page.viewportSize()!;
    const longTitle = "E".repeat(60);
    await page.getByPlaceholder("Event name").fill(longTitle);
    await page.locator('input[name="starts_at"]').fill(localInputValue(120));
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(page.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    const titleBox = await page.getByText(longTitle).boundingBox();
    expect(titleBox, "event title box").toBeTruthy();
    expect(titleBox!.x, "title left").toBeGreaterThanOrEqual(0);
    expect(titleBox!.x + titleBox!.width, "title right edge").toBeLessThanOrEqual(viewport.width);
    const deleteBtn = page.locator(".context").getByRole("button", { name: "×", exact: true });
    await expect(deleteBtn).toHaveCount(1);
    const deleteBox = await deleteBtn.boundingBox();
    expect(deleteBox, "event delete button box").toBeTruthy();
    expect(deleteBox!.x + deleteBox!.width, "delete button right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("the event form offers a reminder lead time and the card shows it at 390px (round 167)", async ({ browser }) => {
  // Round 167: the round-3 reminder form flow re-checked at 390px,
  // where the Events form lives in the 361px drawer and the
  // reminder_minutes select must stay usable. Round 60 covered the
  // card fit with a long title; this pins the select + card display.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Reminder Narrow UI");
    await createRoom(page, "Reminder Narrow UI Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openEvents(page);
    await page.getByPlaceholder("Event name").fill("Narrow reminder event");
    await page.locator('input[name="starts_at"]').fill(localInputValue(120));
    const select = page.locator('select[name="reminder_minutes"]');
    const selectBox = await select.boundingBox();
    expect(selectBox, "reminder select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "reminder select right edge").toBeLessThanOrEqual(393);
    await select.selectOption({ label: "Reminder 30 min before" });
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(page.getByText("Narrow reminder event")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("small", { hasText: "Reminder 30 min before" })).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the event form offers a reminder lead time and the card shows it at 320px (round 189)", async ({ browser }) => {
  // Round 189: the round-167 reminder form flow re-checked at 320px,
  // where the Events form lives in the 294px drawer and the
  // reminder_minutes select must stay usable.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Reminder 320 UI");
    await createRoom(page, "Reminder 320 UI Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openEvents(page);
    await page.getByPlaceholder("Event name").fill("Narrow reminder event");
    await page.locator('input[name="starts_at"]').fill(localInputValue(120));
    const select = page.locator('select[name="reminder_minutes"]');
    const selectBox = await select.boundingBox();
    expect(selectBox, "reminder select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "reminder select right edge").toBeLessThanOrEqual(320);
    await select.selectOption({ label: "Reminder 30 min before" });
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(page.getByText("Narrow reminder event")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("small", { hasText: "Reminder 30 min before" })).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the event form offers a reminder lead time and the card shows it on iPhone 14 (round 240)", async ({ browser }) => {
  // Round 240: the round-167/189 reminder form flow re-checked on the
  // iPhone 14 device profile (390x844, touch + mobile UA + DSF 3) —
  // the reminder_minutes select must stay usable in the drawer.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Reminder iPhone 14 UI");
    await createRoom(page, "Reminder iPhone 14 UI Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openEvents(page);
    await page.getByPlaceholder("Event name").fill("iPhone 14 reminder event");
    await page.locator('input[name="starts_at"]').fill(localInputValue(120));
    const select = page.locator('select[name="reminder_minutes"]');
    const selectBox = await select.boundingBox();
    expect(selectBox, "reminder select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "reminder select right edge").toBeLessThanOrEqual(390);
    await select.selectOption({ label: "Reminder 30 min before" });
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(page.getByText("iPhone 14 reminder event")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("small", { hasText: "Reminder 30 min before" })).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the event form offers a reminder lead time and the card shows it on Galaxy S24 (round 329)", async ({ browser }) => {
  // Round 329: the round-167 reminder form flow (iPhone 15) and
  // round 189 (320px) re-checked on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3 — the narrowest real
  // device). The Events form lives in the 331px drawer and the
  // reminder_minutes select must stay usable; the created card
  // must show the chosen lead time.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Reminder S24 UI");
    await createRoom(page, "Reminder S24 UI Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openEvents(page);
    await page.getByPlaceholder("Event name").fill("S24 reminder event");
    await page.locator('input[name="starts_at"]').fill(localInputValue(120));
    const select = page.locator('select[name="reminder_minutes"]');
    const selectBox = await select.boundingBox();
    expect(selectBox, "reminder select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "reminder select right edge").toBeLessThanOrEqual(360);
    await select.selectOption({ label: "Reminder 30 min before" });
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(page.getByText("S24 reminder event")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("small", { hasText: "Reminder 30 min before" })).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the event form offers a reminder lead time and the card shows it on iPhone SE (round 330)", async ({ browser }) => {
  // Round 330: the round-167 reminder form flow (iPhone 15) and
  // round 329 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). The Events form
  // lives in the drawer and the reminder_minutes select must stay
  // usable; the created card must show the chosen lead time.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Reminder SE UI");
    await createRoom(page, "Reminder SE UI Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openEvents(page);
    await page.getByPlaceholder("Event name").fill("SE reminder event");
    await page.locator('input[name="starts_at"]').fill(localInputValue(120));
    const select = page.locator('select[name="reminder_minutes"]');
    const selectBox = await select.boundingBox();
    expect(selectBox, "reminder select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "reminder select right edge").toBeLessThanOrEqual(375);
    await select.selectOption({ label: "Reminder 30 min before" });
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(page.getByText("SE reminder event")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("small", { hasText: "Reminder 30 min before" })).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the event form offers a reminder lead time and the card shows it on Pixel 6a (round 331)", async ({ browser }) => {
  // Round 331: the round-167 reminder form flow (iPhone 15),
  // round 329 (Galaxy S24) and round 330 (iPhone SE) re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). The Events form lives in the drawer and the
  // reminder_minutes select must stay usable; the created card
  // must show the chosen lead time.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Reminder 6a UI");
    await createRoom(page, "Reminder 6a UI Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openEvents(page);
    await page.getByPlaceholder("Event name").fill("6a reminder event");
    await page.locator('input[name="starts_at"]').fill(localInputValue(120));
    const select = page.locator('select[name="reminder_minutes"]');
    const selectBox = await select.boundingBox();
    expect(selectBox, "reminder select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "reminder select right edge").toBeLessThanOrEqual(412);
    await select.selectOption({ label: "Reminder 30 min before" });
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(page.getByText("6a reminder event")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("small", { hasText: "Reminder 30 min before" })).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the event form offers a reminder lead time and the card shows it on Pixel 6 (round 332)", async ({ browser }) => {
  // Round 332: the round-167 reminder form flow (iPhone 15),
  // round 329 (Galaxy S24), round 330 (iPhone SE) and round 331
  // (Pixel 6a) re-checked on the Pixel 6 device profile (412x915,
  // touch + mobile UA + DSF 2.625). The Events form lives in the
  // drawer and the reminder_minutes select must stay usable; the
  // created card must show the chosen lead time. This completes
  // the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Reminder 6 UI");
    await createRoom(page, "Reminder 6 UI Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openEvents(page);
    await page.getByPlaceholder("Event name").fill("P6 reminder event");
    await page.locator('input[name="starts_at"]').fill(localInputValue(120));
    const select = page.locator('select[name="reminder_minutes"]');
    const selectBox = await select.boundingBox();
    expect(selectBox, "reminder select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "reminder select right edge").toBeLessThanOrEqual(412);
    await select.selectOption({ label: "Reminder 30 min before" });
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(page.getByText("P6 reminder event")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("small", { hasText: "Reminder 30 min before" })).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});
