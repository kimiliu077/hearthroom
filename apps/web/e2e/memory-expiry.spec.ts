import { devices, expect, test, type Page } from "@playwright/test";

// Memory expiry (round 10 round 6): the memory model and the visibility
// filters already supported expires_at, but MemoryIn had no such field,
// so users could never set one. The form now offers an expiry and the
// card shows it; expired rows stay invisible.

async function register(page: Page, name: string) {
  await page.goto("/");
  await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
  if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
    await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
  }
  await expect(page.getByPlaceholder("Display name")).toBeVisible();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(`memexp-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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

async function openMemory(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
  await expect(page.getByPlaceholder("e.g. Mom does not eat spicy food")).toBeVisible({ timeout: 15000 });
}

test("a memory created with a 1-week expiry shows its expiry date (round 10 round 6)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Memory Expiry");
  await createRoom(page, "Memory Expiry Room");
  await openMemory(page);
  await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Loves Earl Grey tea");
  await page.getByLabel("Expires").selectOption({ label: "Expires in 1 week" });
  await page.getByRole("button", { name: "Add memory" }).click();
  await expect(page.getByText("Loves Earl Grey tea")).toBeVisible({ timeout: 15000 });
  // The card carries the expiry (before the fix there was no way to set
  // one and the card showed nothing about it).
  const expected = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
  await expect(page.getByText(`Expires ${expected}`)).toBeVisible({ timeout: 15000 });
});

test("an expired memory never shows in the panel, a live one does (round 10 round 6)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Memory Expiry B");
  await createRoom(page, "Memory Expiry Room B");
  const gid = await page.evaluate(async () => {
    const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
    const groups = await res.json();
    return groups[0].id;
  });
  const created = await page.evaluate(async ({ gid }: any) => {
    const mk = async (content: string, expires_at: string) => {
      const res = await fetch("http://127.0.0.1:8100/memories", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, visibility: "group", group_id: gid, expires_at }),
      });
      return res.status;
    };
    const past = new Date(Date.now() - 86400_000).toISOString();
    const future = new Date(Date.now() + 7 * 86400_000).toISOString();
    return {
      dead: await mk("expired memory content", past),
      live: await mk("live memory content", future),
    };
  }, { gid });
  expect(created).toEqual({ dead: 201, live: 201 });
  await openMemory(page);
  await expect(page.getByText("live memory content")).toBeVisible({ timeout: 15000 });
  // The poll has delivered the list by now: the expired row must be absent.
  await expect(page.getByText("expired memory content")).toHaveCount(0);
});

test("a memory created with a 1-week expiry shows its expiry date at 390px (round 145)", async ({ browser }) => {
  // Round 145: the round-6 expiry flow re-checked at 390px, where the
  // Remember form lives in the 361px drawer. Phone-safe registration
  // (round 46) and "Room info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory Narrow Expiry");
    await page.getByPlaceholder("Email").fill(`memexp-narrow-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory Narrow Expiry Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Loves Earl Grey tea at 390px");
    await page.getByLabel("Expires").selectOption({ label: "Expires in 1 week" });
    await page.getByRole("button", { name: "Add memory" }).click();
    await expect(page.getByText("Loves Earl Grey tea at 390px")).toBeVisible({ timeout: 15000 });
    const expected = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(page.getByText(`Expires ${expected}`)).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});
