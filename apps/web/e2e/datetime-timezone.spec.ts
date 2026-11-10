import { devices, expect, test, type Page } from "@playwright/test";

// Datetime serialization round (round 10 round 2): the API must return
// datetimes with a UTC offset, and the frontend must parse them as UTC
// (parseServerTime). Run the browser in America/Los_Angeles (UTC-8 in
// November): a naive "...T03:00:00" string is parsed as local time there,
// shifting every server time 8 hours into the future. The action-overdue
// classification is the sharpest observable: an action due 1h ago (UTC)
// must read Overdue, not Due.

test.use({ timezoneId: "America/Los_Angeles" });

async function register(page: Page, name: string) {
  await page.goto("/");
  await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
  if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
    await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
  }
  await expect(page.getByPlaceholder("Display name")).toBeVisible();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(`tz-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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

test("an action due an hour ago reads Overdue in a US browser, a future one reads Due (round 10 round 2)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Timezone Tester");
  await createRoom(page, "Timezone Room");
  const gid = await page.evaluate(async () => {
    const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
    const groups = await res.json();
    return groups[0].id;
  });
  const pastDue = new Date(Date.now() - 60 * 60_000).toISOString();
  const futureDue = new Date(Date.now() + 23 * 60 * 60_000).toISOString();
  const created = await page.evaluate(async ({ gid, pastDue, futureDue }: any) => {
    const mk = async (title: string, due_at: string) => {
      const res = await fetch(`http://127.0.0.1:8100/groups/${gid}/actions`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, due_at }),
      });
      return res.status;
    };
    return { past: await mk("Overdue action", pastDue), future: await mk("Future action", futureDue) };
  }, { gid, pastDue, futureDue });
  expect(created).toEqual({ past: 201, future: 201 });
  // Actions arrive through the 2s poll (ctx.actions).
  await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("Overdue action")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("Future action")).toBeVisible({ timeout: 15000 });
  // With the bug (naive due_at parsed as LA local time) the past-due
  // action reads as due 7h in the future and shows "Due" instead.
  const overdueCard = page.locator(".context").filter({ hasText: "Overdue action" }).last();
  await expect(overdueCard.getByText(/^Overdue ·/)).toBeVisible();
  const futureCard = page.locator(".context").filter({ hasText: "Future action" }).last();
  await expect(futureCard.getByText(/^Due ·/)).toBeVisible();
});

test("an action due an hour ago reads Overdue in a US browser at 390px (round 148)", async ({ browser }) => {
  // Round 148: the round-2 overdue classification re-checked at 390px,
  // where the Next tab lives in the 361px drawer. Phone-safe registration
  // (round 46) and "Room info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"], timezoneId: "America/Los_Angeles" });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Timezone Narrow Tester");
    await page.getByPlaceholder("Email").fill(`tz-narrow-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Timezone Narrow Room");
    const gid = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
      const groups = await res.json();
      return groups[0].id;
    });
    const pastDue = new Date(Date.now() - 60 * 60_000).toISOString();
    const futureDue = new Date(Date.now() + 23 * 60 * 60_000).toISOString();
    const created = await page.evaluate(async ({ gid, pastDue, futureDue }: any) => {
      const mk = async (title: string, due_at: string) => {
        const res = await fetch(`http://127.0.0.1:8100/groups/${gid}/actions`, {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, due_at }),
        });
        return res.status;
      };
      return { past: await mk("Overdue narrow action", pastDue), future: await mk("Future narrow action", futureDue) };
    }, { gid, pastDue, futureDue });
    expect(created).toEqual({ past: 201, future: 201 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Overdue narrow action")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Future narrow action")).toBeVisible({ timeout: 15000 });
    const overdueCard = page.locator(".context").filter({ hasText: "Overdue narrow action" }).last();
    await expect(overdueCard.getByText(/^Overdue ·/)).toBeVisible();
    const futureCard = page.locator(".context").filter({ hasText: "Future narrow action" }).last();
    await expect(futureCard.getByText(/^Due ·/)).toBeVisible();
  } finally {
    await ctx.close();
  }
});
