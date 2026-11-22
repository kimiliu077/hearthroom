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

test("a memory created with a 1-week expiry shows its expiry date on Galaxy S24 (round 342)", async ({ browser }) => {
  // Round 342: the round-145 expiry flow (iPhone 15) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3 — the narrowest real device). The Remember form lives
  // in the 331px drawer; the expiry select must stay usable and
  // the created card must show the expiry date.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory S24 Expiry");
    await page.getByPlaceholder("Email").fill(`memexp-s24-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory S24 Expiry Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Loves Earl Grey tea on S24");
    const select = page.getByLabel("Expires");
    const selectBox = await select.boundingBox();
    expect(selectBox, "expiry select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "expiry select right edge").toBeLessThanOrEqual(360);
    await select.selectOption({ label: "Expires in 1 week" });
    await page.getByRole("button", { name: "Add memory" }).click();
    await expect(page.getByText("Loves Earl Grey tea on S24")).toBeVisible({ timeout: 15000 });
    const expected = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(page.getByText(`Expires ${expected}`)).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("a memory created with a 1-week expiry shows its expiry date on iPhone SE (round 343)", async ({ browser }) => {
  // Round 343: the round-145 expiry flow (iPhone 15) and round
  // 342 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The Remember form lives
  // in the drawer; the expiry select must stay usable and the
  // created card must show the expiry date.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory SE Expiry");
    await page.getByPlaceholder("Email").fill(`memexp-se-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory SE Expiry Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Loves Earl Grey tea on SE");
    const select = page.getByLabel("Expires");
    const selectBox = await select.boundingBox();
    expect(selectBox, "expiry select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "expiry select right edge").toBeLessThanOrEqual(375);
    await select.selectOption({ label: "Expires in 1 week" });
    await page.getByRole("button", { name: "Add memory" }).click();
    await expect(page.getByText("Loves Earl Grey tea on SE")).toBeVisible({ timeout: 15000 });
    const expected = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(page.getByText(`Expires ${expected}`)).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("a memory created with a 1-week expiry shows its expiry date on Pixel 6a (round 344)", async ({ browser }) => {
  // Round 344: the round-145 expiry flow (iPhone 15), round 342
  // (Galaxy S24) and round 343 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The Remember form lives in the drawer; the expiry
  // select must stay usable and the created card must show the
  // expiry date.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory 6a Expiry");
    await page.getByPlaceholder("Email").fill(`memexp-6a-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory 6a Expiry Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Loves Earl Grey tea on 6a");
    const select = page.getByLabel("Expires");
    const selectBox = await select.boundingBox();
    expect(selectBox, "expiry select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "expiry select right edge").toBeLessThanOrEqual(412);
    await select.selectOption({ label: "Expires in 1 week" });
    await page.getByRole("button", { name: "Add memory" }).click();
    await expect(page.getByText("Loves Earl Grey tea on 6a")).toBeVisible({ timeout: 15000 });
    const expected = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(page.getByText(`Expires ${expected}`)).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("a memory created with a 1-week expiry shows its expiry date on iPhone 14 (round 345)", async ({ browser }) => {
  // Round 345: the round-145 expiry flow (iPhone 15), round 342
  // (Galaxy S24), round 343 (iPhone SE) and round 344 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The Remember form lives in the drawer;
  // the expiry select must stay usable and the created card must
  // show the expiry date.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory 14 Expiry");
    await page.getByPlaceholder("Email").fill(`memexp-14-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory 14 Expiry Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Loves Earl Grey tea on 14");
    const select = page.getByLabel("Expires");
    const selectBox = await select.boundingBox();
    expect(selectBox, "expiry select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "expiry select right edge").toBeLessThanOrEqual(390);
    await select.selectOption({ label: "Expires in 1 week" });
    await page.getByRole("button", { name: "Add memory" }).click();
    await expect(page.getByText("Loves Earl Grey tea on 14")).toBeVisible({ timeout: 15000 });
    const expected = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(page.getByText(`Expires ${expected}`)).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("a memory created with a 1-week expiry shows its expiry date on Pixel 6 (round 346)", async ({ browser }) => {
  // Round 346: the round-145 expiry flow (iPhone 15), round 342
  // (Galaxy S24), round 343 (iPhone SE), round 344 (Pixel 6a)
  // and round 345 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The
  // Remember form lives in the drawer; the expiry select must
  // stay usable and the created card must show the expiry date.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory 6 Expiry");
    await page.getByPlaceholder("Email").fill(`memexp-6-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory 6 Expiry Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Loves Earl Grey tea on P6");
    const select = page.getByLabel("Expires");
    const selectBox = await select.boundingBox();
    expect(selectBox, "expiry select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "expiry select right edge").toBeLessThanOrEqual(412);
    await select.selectOption({ label: "Expires in 1 week" });
    await page.getByRole("button", { name: "Add memory" }).click();
    await expect(page.getByText("Loves Earl Grey tea on P6")).toBeVisible({ timeout: 15000 });
    const expected = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(page.getByText(`Expires ${expected}`)).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("a memory created with a 1-week expiry shows its expiry date at 320px (round 445)", async ({ browser }) => {
  // Round 445: the round-145 expiry flow (iPhone 15) and rounds
  // 342-346 (Galaxy S24 / iPhone SE / Pixel 6a / iPhone 14 /
  // Pixel 6) re-checked at 320px (320x568 viewport — the
  // narrowest width the loop covers). The Remember form lives in
  // the 294px drawer; the expiry select must stay usable and the
  // created card must show the expiry date. This completes the
  // matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory 320 Expiry");
    await page.getByPlaceholder("Email").fill(`memexp-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory 320 Expiry Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Loves Earl Grey tea at 320px");
    const select = page.getByLabel("Expires");
    const selectBox = await select.boundingBox();
    expect(selectBox, "expiry select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "expiry select right edge").toBeLessThanOrEqual(320);
    await select.selectOption({ label: "Expires in 1 week" });
    await page.getByRole("button", { name: "Add memory" }).click();
    await expect(page.getByText("Loves Earl Grey tea at 320px")).toBeVisible({ timeout: 15000 });
    const expected = new Date(Date.now() + 7 * 86400_000).toLocaleDateString("en-US");
    await expect(page.getByText(`Expires ${expected}`)).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});
