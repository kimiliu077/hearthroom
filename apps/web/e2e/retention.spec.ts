import { devices, expect, test, type Page } from "@playwright/test";

// Data retention (round 10 round 29): the People panel's retention
// select persists the room's setting server-side (the batch job that
// enforces it is covered by a backend test). No spec covered the UI
// persistence before.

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

async function openPeople(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
  await expect(page.locator(".context").getByText("Message retention")).toBeVisible({ timeout: 15000 });
}

test("the retention setting survives a reload (round 10 round 29)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Retention Owner", `r29-ret-${Date.now()}@example.com`);
  await createRoom(page, "Retention Room");
  await openPeople(page);
  const panel = page.locator(".context");
  const select = panel.getByLabel("Automatically delete messages older than");
  await expect(select).toHaveValue("");
  await select.selectOption("90");
  await expect.poll(async () => {
    const ctx = await page.evaluate(async () => {
      const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
      const context = await (await fetch(`http://127.0.0.1:8100/groups/${groups[0].id}/context`, { credentials: "include" })).json();
      return context.retention_days;
    });
    return ctx;
  }, { timeout: 15000 }).toBe(90);
  await page.reload();
  await expect(page.locator("header").getByText("Retention Room")).toBeVisible({ timeout: 30000 });
  await openPeople(page);
  await expect(panel.getByLabel("Automatically delete messages older than")).toHaveValue("90");
  await panel.getByLabel("Automatically delete messages older than").selectOption("");
  await expect.poll(async () => {
    const ctx = await page.evaluate(async () => {
      const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
      const context = await (await fetch(`http://127.0.0.1:8100/groups/${groups[0].id}/context`, { credentials: "include" })).json();
      return context.retention_days;
    });
    return ctx;
  }, { timeout: 15000 }).toBe(null);
  await page.reload();
  await expect(page.locator("header").getByText("Retention Room")).toBeVisible({ timeout: 30000 });
  await openPeople(page);
  await expect(panel.getByLabel("Automatically delete messages older than")).toHaveValue("");
});

test("the retention setting survives a reload at 390px (round 138)", async ({ browser }) => {
  // Round 138: the round-29 flow re-checked at 390px, where the drawer
  // is only 361px wide and the retention select sits in the People
  // panel. Phone-safe registration (round 46) and "Room info" to open
  // the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retention Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r138-ret-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retention Narrow Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const select = panel.getByLabel("Automatically delete messages older than");
    await expect(select).toHaveValue("");
    await select.selectOption("90");
    await expect.poll(async () => {
      const ctx = await page.evaluate(async () => {
        const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
        const context = await (await fetch(`http://127.0.0.1:8100/groups/${groups[0].id}/context`, { credentials: "include" })).json();
        return context.retention_days;
      });
      return ctx;
    }, { timeout: 15000 }).toBe(90);
    await page.reload();
    await expect(page.locator("header").getByText("Retention Narrow Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(panel.getByLabel("Automatically delete messages older than")).toHaveValue("90");
  } finally {
    await ctx.close();
  }
});

test("the retention setting survives a reload at 320px (round 169)", async ({ browser }) => {
  // Round 169: the round-138 flow re-checked at 320px, where the
  // drawer is only ~294px wide and the retention select sits in the
  // People panel. Same mobile-safe registration as round 138.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retention Narrower Owner");
    await page.getByPlaceholder("Email").fill(`r169-ret-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retention Narrower Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const select = panel.getByLabel("Automatically delete messages older than");
    await expect(select).toHaveValue("");
    const selectBox = await select.boundingBox();
    expect(selectBox, "retention select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "retention select right edge").toBeLessThanOrEqual(320);
    await select.selectOption("90");
    await expect.poll(async () => {
      const ctx = await page.evaluate(async () => {
        const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
        const context = await (await fetch(`http://127.0.0.1:8100/groups/${groups[0].id}/context`, { credentials: "include" })).json();
        return context.retention_days;
      });
      return ctx;
    }, { timeout: 15000 }).toBe(90);
    await page.reload();
    await expect(page.locator("header").getByText("Retention Narrower Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(panel.getByLabel("Automatically delete messages older than")).toHaveValue("90");
  } finally {
    await ctx.close();
  }
});

test("the retention setting survives a reload on Galaxy S24 (round 250)", async ({ browser }) => {
  // Round 250: the round-138/169 flow re-checked on the Galaxy S24
  // device profile (360x780, touch + mobile UA + DSF 3) — the
  // retention select sits in the People panel and must stay inside
  // the narrow drawer.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retention Galaxy Owner");
    await page.getByPlaceholder("Email").fill(`r250-ret-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retention Galaxy Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const select = panel.getByLabel("Automatically delete messages older than");
    await expect(select).toHaveValue("");
    const selectBox = await select.boundingBox();
    expect(selectBox, "retention select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "retention select right edge").toBeLessThanOrEqual(360);
    await select.selectOption("90");
    await expect.poll(async () => {
      const ctx = await page.evaluate(async () => {
        const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
        const context = await (await fetch(`http://127.0.0.1:8100/groups/${groups[0].id}/context`, { credentials: "include" })).json();
        return context.retention_days;
      });
      return ctx;
    }, { timeout: 15000 }).toBe(90);
    await page.reload();
    await expect(page.locator("header").getByText("Retention Galaxy Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(panel.getByLabel("Automatically delete messages older than")).toHaveValue("90");
  } finally {
    await ctx.close();
  }
});

test("the retention setting survives a reload on iPhone SE (round 485)", async ({ browser }) => {
  // Round 485: the round-138 flow (iPhone 15) and round 250
  // (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The drawer is only
  // 346px wide and the retention select sits in the People panel;
  // the select must fit and the setting must persist server-side
  // across a reload. Phone-safe registration (round 46) and "Room
  // info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retention SE Owner");
    await page.getByPlaceholder("Email").fill(`r485-ret-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retention SE Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const select = panel.getByLabel("Automatically delete messages older than");
    await expect(select).toHaveValue("");
    const selectBox = await select.boundingBox();
    expect(selectBox, "retention select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "retention select right edge").toBeLessThanOrEqual(375);
    await select.selectOption("90");
    await expect.poll(async () => {
      const ctx = await page.evaluate(async () => {
        const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
        const context = await (await fetch(`http://127.0.0.1:8100/groups/${groups[0].id}/context`, { credentials: "include" })).json();
        return context.retention_days;
      });
      return ctx;
    }, { timeout: 15000 }).toBe(90);
    await page.reload();
    await expect(page.locator("header").getByText("Retention SE Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(panel.getByLabel("Automatically delete messages older than")).toHaveValue("90");
  } finally {
    await ctx.close();
  }
});

test("the retention setting survives a reload on Pixel 6a (round 486)", async ({ browser }) => {
  // Round 486: the round-138 flow (iPhone 15), round 250 (Galaxy
  // S24) and round 485 (iPhone SE) re-checked on the Pixel 6a
  // device profile (412x892, touch + mobile UA + DSF 2.63). The
  // retention select sits in the People panel; the select must fit
  // and the setting must persist server-side across a reload.
  // Phone-safe registration (round 46) and "Room info" to open
  // the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retention 6a Owner");
    await page.getByPlaceholder("Email").fill(`r486-ret-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retention 6a Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const select = panel.getByLabel("Automatically delete messages older than");
    await expect(select).toHaveValue("");
    const selectBox = await select.boundingBox();
    expect(selectBox, "retention select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "retention select right edge").toBeLessThanOrEqual(412);
    await select.selectOption("90");
    await expect.poll(async () => {
      const ctx = await page.evaluate(async () => {
        const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
        const context = await (await fetch(`http://127.0.0.1:8100/groups/${groups[0].id}/context`, { credentials: "include" })).json();
        return context.retention_days;
      });
      return ctx;
    }, { timeout: 15000 }).toBe(90);
    await page.reload();
    await expect(page.locator("header").getByText("Retention 6a Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(panel.getByLabel("Automatically delete messages older than")).toHaveValue("90");
  } finally {
    await ctx.close();
  }
});

test("the retention setting survives a reload on iPhone 14 (round 487)", async ({ browser }) => {
  // Round 487: the round-138 flow (iPhone 15), round 250 (Galaxy
  // S24), round 485 (iPhone SE) and round 486 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The retention select sits in the People
  // panel; the select must fit and the setting must persist
  // server-side across a reload. Phone-safe registration (round
  // 46) and "Room info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retention 14 Owner");
    await page.getByPlaceholder("Email").fill(`r487-ret-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retention 14 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const select = panel.getByLabel("Automatically delete messages older than");
    await expect(select).toHaveValue("");
    const selectBox = await select.boundingBox();
    expect(selectBox, "retention select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "retention select right edge").toBeLessThanOrEqual(390);
    await select.selectOption("90");
    await expect.poll(async () => {
      const ctx = await page.evaluate(async () => {
        const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
        const context = await (await fetch(`http://127.0.0.1:8100/groups/${groups[0].id}/context`, { credentials: "include" })).json();
        return context.retention_days;
      });
      return ctx;
    }, { timeout: 15000 }).toBe(90);
    await page.reload();
    await expect(page.locator("header").getByText("Retention 14 Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(panel.getByLabel("Automatically delete messages older than")).toHaveValue("90");
  } finally {
    await ctx.close();
  }
});

test("the retention setting survives a reload on Pixel 6 (round 488)", async ({ browser }) => {
  // Round 488: the round-138 flow (iPhone 15), round 250 (Galaxy
  // S24), round 485 (iPhone SE), round 486 (Pixel 6a) and round
  // 487 (iPhone 14) re-checked on the Pixel 6 device profile
  // (412x915, touch + mobile UA + DSF 2.625). The retention select
  // sits in the People panel; the select must fit and the setting
  // must persist server-side across a reload. Phone-safe
  // registration (round 46) and "Room info" to open the drawer
  // (round 83). This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Retention 6 Owner");
    await page.getByPlaceholder("Email").fill(`r488-ret-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Retention 6 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const select = panel.getByLabel("Automatically delete messages older than");
    await expect(select).toHaveValue("");
    const selectBox = await select.boundingBox();
    expect(selectBox, "retention select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "retention select right edge").toBeLessThanOrEqual(412);
    await select.selectOption("90");
    await expect.poll(async () => {
      const ctx = await page.evaluate(async () => {
        const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
        const context = await (await fetch(`http://127.0.0.1:8100/groups/${groups[0].id}/context`, { credentials: "include" })).json();
        return context.retention_days;
      });
      return ctx;
    }, { timeout: 15000 }).toBe(90);
    await page.reload();
    await expect(page.locator("header").getByText("Retention 6 Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(panel.getByLabel("Automatically delete messages older than")).toHaveValue("90");
  } finally {
    await ctx.close();
  }
});
