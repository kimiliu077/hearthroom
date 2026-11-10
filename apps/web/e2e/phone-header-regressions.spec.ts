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
    const title = header?.querySelector("b");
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
