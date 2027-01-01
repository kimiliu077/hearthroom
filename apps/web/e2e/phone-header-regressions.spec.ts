import { devices, expect, test, type Page } from "@playwright/test";

// Phone header regressions (user screenshot 2026-11-07 23:11 PST):
// the header took 224px at 390px — over a quarter of an iPhone screen —
// with the six action buttons wrapping to two rows. The actions row is
// now a single scrollable row (same pattern as the helper strip).
// Device emulation (touch + mobile UA + device pixel ratio), not just
// setViewportSize, per the phone-first testing rule (2026-11-07).

async function register(page: Page, name: string) {
  await page.goto("/");
  await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
  if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
    await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
  }
  await expect(page.getByPlaceholder("Display name")).toBeVisible();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(`ph-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  // The welcome hero is hidden by CSS at phone widths, so the landing
  // signal is the sidebar's "New room" button.
  await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: Page, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

async function addHelper(page: Page, name: string) {
  await page.getByRole("button", { name: "Add helper" }).click();
  await page.getByPlaceholder("Name, e.g. Planner").fill(name);
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.locator(".agent-strip").getByText(name, { exact: false })).toBeVisible();
}

async function measureHeader(page: Page) {
  return await page.evaluate(() => {
    const header = document.querySelector("header.room-header") as HTMLElement;
    const title = header?.querySelector("h1");
    const invite = [...header.querySelectorAll("button")].find((b) => b.textContent?.includes("Invite people"));
    const strip = header?.querySelector(".agent-strip") as HTMLElement;
    const actions = header?.querySelector(".room-primary-actions") as HTMLElement;
    const titleBox = title?.getBoundingClientRect();
    const inviteBox = invite?.getBoundingClientRect();
    const overlap =
      titleBox && inviteBox
        ? !(titleBox.right <= inviteBox.left || inviteBox.right <= titleBox.left || titleBox.bottom <= inviteBox.top || inviteBox.bottom <= titleBox.top)
        : null;
    const rows = (el: HTMLElement | null, sel: string) => {
      if (!el) return 0;
      return new Set([...el.querySelectorAll(sel)].map((c) => Math.round(c.getBoundingClientRect().top))).size;
    };
    return {
      headerHeight: header ? Math.round(header.getBoundingClientRect().height) : null,
      titleOverlapsInvite: overlap,
      stripRows: rows(strip, ".agent-chip, .agent-add"),
      actionsRows: rows(actions, "button"),
      actionsScrollable: actions ? actions.scrollWidth > actions.clientWidth : null,
    };
  });
}

test("P1 iPhone 15: header fits in ~180px, one action row, no overlap", async ({ browser }) => {
  const context = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await context.newPage();
  await register(page, "Phone Header");
  await createRoom(page, "test1");
  await addHelper(page, "nomi");
  await addHelper(page, "gemini");
  const m = await measureHeader(page);
  console.log("HEADER390 " + JSON.stringify(m));
  expect(m.titleOverlapsInvite).toBe(false);
  expect(m.stripRows).toBe(1);
  expect(m.actionsRows).toBe(1);
  expect(m.headerHeight).toBeLessThanOrEqual(190);
  // Every action stays reachable: the last button (•••) opens the menu
  // even when it starts off-screen in the scrollable row.
  await page.getByRole("button", { name: "More room actions" }).click();
  await expect(page.getByText("Today digest")).toBeVisible();
  await context.close();
});

test("P2 iPhone SE (320px): header fits, one action row, no overlap", async ({ browser }) => {
  const context = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await context.newPage();
  await register(page, "Phone Header");
  await createRoom(page, "test1");
  await addHelper(page, "nomi");
  await addHelper(page, "gemini");
  const m = await measureHeader(page);
  console.log("HEADER320 " + JSON.stringify(m));
  expect(m.titleOverlapsInvite).toBe(false);
  expect(m.stripRows).toBe(1);
  expect(m.actionsRows).toBe(1);
  expect(m.headerHeight).toBeLessThanOrEqual(190);
  await context.close();
});

test("P3 Galaxy S24: header fits in ~180px, one action row, no overlap (round 490)", async ({ browser }) => {
  // Round 490: the P1 iPhone 15 header regression re-checked on
  // the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). The header must stay
  // ~180px tall, the actions row a single scrollable row, the
  // helper strip one row, and the title must not overlap Invite.
  const context = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await context.newPage();
  await register(page, "Phone Header");
  await createRoom(page, "test1");
  await addHelper(page, "nomi");
  await addHelper(page, "gemini");
  const m = await measureHeader(page);
  console.log("HEADER360 " + JSON.stringify(m));
  expect(m.titleOverlapsInvite).toBe(false);
  expect(m.stripRows).toBe(1);
  expect(m.actionsRows).toBe(1);
  expect(m.headerHeight).toBeLessThanOrEqual(190);
  // Every action stays reachable: the last button (•••) opens the menu
  // even when it starts off-screen in the scrollable row.
  await page.getByRole("button", { name: "More room actions" }).click();
  await expect(page.getByText("Today digest")).toBeVisible();
  await context.close();
});

test("P4 Pixel 6a: header fits in ~180px, one action row, no overlap (round 491)", async ({ browser }) => {
  // Round 491: the P1 iPhone 15 header regression and round 490
  // (Galaxy S24) re-checked on the Pixel 6a device profile
  // (412x892, touch + mobile UA + DSF 2.63). The header must stay
  // ~180px tall, the actions row a single scrollable row, the
  // helper strip one row, and the title must not overlap Invite.
  const context = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await context.newPage();
  await register(page, "Phone Header");
  await createRoom(page, "test1");
  await addHelper(page, "nomi");
  await addHelper(page, "gemini");
  const m = await measureHeader(page);
  console.log("HEADER412 " + JSON.stringify(m));
  expect(m.titleOverlapsInvite).toBe(false);
  expect(m.stripRows).toBe(1);
  expect(m.actionsRows).toBe(1);
  expect(m.headerHeight).toBeLessThanOrEqual(190);
  // Every action stays reachable: the last button (•••) opens the menu
  // even when it starts off-screen in the scrollable row.
  await page.getByRole("button", { name: "More room actions" }).click();
  await expect(page.getByText("Today digest")).toBeVisible();
  await context.close();
});

test("P5 iPhone 14: header fits in ~180px, one action row, no overlap (round 492)", async ({ browser }) => {
  // Round 492: the P1 iPhone 15 header regression, round 490
  // (Galaxy S24) and round 491 (Pixel 6a) re-checked on the
  // iPhone 14 device profile (390x844, touch + mobile UA + DSF
  // 3). The header must stay ~180px tall, the actions row a
  // single scrollable row, the helper strip one row, and the title
  // must not overlap Invite.
  const context = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await context.newPage();
  await register(page, "Phone Header");
  await createRoom(page, "test1");
  await addHelper(page, "nomi");
  await addHelper(page, "gemini");
  const m = await measureHeader(page);
  console.log("HEADER390-14 " + JSON.stringify(m));
  expect(m.titleOverlapsInvite).toBe(false);
  expect(m.stripRows).toBe(1);
  expect(m.actionsRows).toBe(1);
  expect(m.headerHeight).toBeLessThanOrEqual(190);
  // Every action stays reachable: the last button (•••) opens the menu
  // even when it starts off-screen in the scrollable row.
  await page.getByRole("button", { name: "More room actions" }).click();
  await expect(page.getByText("Today digest")).toBeVisible();
  await context.close();
});

test("P6 Pixel 6: header fits in ~180px, one action row, no overlap (round 493)", async ({ browser }) => {
  // Round 493: the P1 iPhone 15 header regression, round 490
  // (Galaxy S24), round 491 (Pixel 6a) and round 492 (iPhone 14)
  // re-checked on the Pixel 6 device profile (412x915, touch +
  // mobile UA + DSF 2.625). The header must stay ~180px tall, the
  // actions row a single scrollable row, the helper strip one row,
  // and the title must not overlap Invite. This completes the
  // matrix.
  const context = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await context.newPage();
  await register(page, "Phone Header");
  await createRoom(page, "test1");
  await addHelper(page, "nomi");
  await addHelper(page, "gemini");
  const m = await measureHeader(page);
  console.log("HEADER412-6 " + JSON.stringify(m));
  expect(m.titleOverlapsInvite).toBe(false);
  expect(m.stripRows).toBe(1);
  expect(m.actionsRows).toBe(1);
  expect(m.headerHeight).toBeLessThanOrEqual(190);
  // Every action stays reachable: the last button (•••) opens the menu
  // even when it starts off-screen in the scrollable row.
  await page.getByRole("button", { name: "More room actions" }).click();
  await expect(page.getByText("Today digest")).toBeVisible();
  await context.close();
});
