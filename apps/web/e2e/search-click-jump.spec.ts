import { devices, expect, test, type Page } from "@playwright/test";

// Search click-to-jump (round 10 round 10): search used to be a pure
// filter — clicking a result did nothing. Clicking a result now leaves
// the filtered view and scrolls to the message in the full list
// (reusing the notification-scroll target, so it waits for the
// unfiltered list to load).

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

async function seedMessages(page: Page, target: string, fillers: number) {
  const gid = await page.evaluate(async () => {
    const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
    const groups = await res.json();
    return groups[0].id;
  });
  await page.evaluate(async ({ gid, target, fillers }: any) => {
    const post = (content: string) =>
      fetch(`http://127.0.0.1:8100/groups/${gid}/messages`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
    await post(target);
    for (let i = 0; i < fillers; i++) await post(`filler message number ${i + 1}`);
  }, { gid, target, fillers });
}

test("clicking a search result exits search and scrolls to the message (round 10 round 10)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Search Jumper", `r10-search-jump-${Date.now()}@example.com`);
  await createRoom(page, "Search Jump Room");
  await seedMessages(page, "JUMPKEYWORD alpha meeting notes", 24);
  await page.reload();
  await expect(page.locator("article[data-message-id]").filter({ hasText: "filler message number 24" })).toBeVisible({ timeout: 15000 });
  // The target is far above the viewport (the list sits at the bottom).
  const searchBox = page.getByPlaceholder("Search messages");
  await searchBox.fill("JUMPKEYWORD");
  const result = page.locator("article[data-message-id]").filter({ hasText: "JUMPKEYWORD alpha" });
  await expect(result).toBeVisible({ timeout: 15000 });
  await expect(page.locator("article[data-message-id]")).toHaveCount(1);
  // Click the message body (not a button) to jump.
  await result.getByText("JUMPKEYWORD alpha meeting notes").click();
  // Search is cleared and the full list is back.
  await expect(searchBox).toHaveValue("");
  await expect(page.locator("article[data-message-id]")).toHaveCount(25, { timeout: 15000 });
  // The target scrolled into view (block: center).
  await expect.poll(async () => {
    const box = await result.boundingBox();
    if (!box) return false;
    return box.y >= 0 && box.y + box.height <= 800;
  }, { timeout: 15000 }).toBe(true);
});

test("clicking a button inside a search result does not jump (round 10 round 10)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Search Jumper B", `r10-search-jump-b-${Date.now()}@example.com`);
  await createRoom(page, "Search Jump Room B");
  await seedMessages(page, "JUMPKEYWORD beta meeting notes", 5);
  await page.reload();
  await expect(page.locator("article[data-message-id]").filter({ hasText: "filler message number 5" })).toBeVisible({ timeout: 15000 });
  const searchBox = page.getByPlaceholder("Search messages");
  await searchBox.fill("JUMPKEYWORD");
  const result = page.locator("article[data-message-id]").filter({ hasText: "JUMPKEYWORD beta" });
  await expect(result).toBeVisible({ timeout: 15000 });
  await expect(page.locator("article[data-message-id]")).toHaveCount(1);
  // Reply is a button inside the result: it must not trigger the jump.
  await result.getByRole("button", { name: "Reply" }).click();
  await expect(searchBox).toHaveValue("JUMPKEYWORD");
  await expect(page.locator("article[data-message-id]")).toHaveCount(1);
});

test("the mobile search row filters and jumps at 390px (round 56)", async ({ browser }) => {
  // Round 56: at ≤850px the desktop search input is hidden and the 🔍
  // button opens a dedicated row (.mobile-search-row) below the
  // header. No spec covered that row before. The desktop input and
  // the mobile input share a placeholder, so the mobile one must be
  // scoped to its row.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Mobile Searcher", `r56-search-${Date.now()}@example.com`);
    await createRoom(page, "Mobile Search Room");
    await seedMessages(page, "MOBJUMPKEYWORD alpha meeting notes", 24);
    await page.reload();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "filler message number 24" })).toBeVisible({ timeout: 15000 });
    // The desktop input is display:none at this width; the row is
    // hidden until the 🔍 button opens it.
    await expect(page.locator(".mobile-search-row")).toHaveCount(0);
    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible();
    const rowBox = await row.boundingBox();
    const viewport = page.viewportSize()!;
    expect(rowBox!.x + rowBox!.width, "search row right edge").toBeLessThanOrEqual(viewport.width);
    const searchBox = row.locator("input");
    await searchBox.fill("MOBJUMPKEYWORD");
    const result = page.locator("article[data-message-id]").filter({ hasText: "MOBJUMPKEYWORD alpha" });
    await expect(result).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]")).toHaveCount(1);
    await result.getByText("MOBJUMPKEYWORD alpha meeting notes").click();
    // The jump clears the search AND closes the mobile row
    // (exitSearchAndJump sets both states); the full list is back.
    await expect(row).toHaveCount(0);
    await expect(page.locator("article[data-message-id]")).toHaveCount(25, { timeout: 15000 });
    await expect.poll(async () => {
      const box = await result.boundingBox();
      if (!box) return false;
      return box.y > 0 && box.y + box.height < viewport.height;
    }, { timeout: 15000 }).toBe(true);
    // The row's × closes it and clears the search (separate flow).
    await page.getByRole("button", { name: "Search messages" }).click();
    await expect(row).toBeVisible();
    await row.locator("input").fill("MOBJUMPKEYWORD");
    await expect(page.locator("article[data-message-id]")).toHaveCount(1, { timeout: 15000 });
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);
    await expect(page.locator("article[data-message-id]")).toHaveCount(25, { timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the mobile search row filters and jumps at 320px (round 121)", async ({ browser }) => {
  // Round 121: the round-56 flow re-checked at 320px, where the row
  // is only 288px wide. The input, filtering, jump and close must
  // still work.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Mobile Searcher", `r121-search-${Date.now()}@example.com`);
    await createRoom(page, "Mobile Search Room");
    await seedMessages(page, "MOBJUMPKEYWORD alpha meeting notes", 24);
    await page.reload();
    await expect(page.locator("article[data-message-id]").filter({ hasText: "filler message number 24" })).toBeVisible({ timeout: 15000 });
    await expect(page.locator(".mobile-search-row")).toHaveCount(0);
    await page.getByRole("button", { name: "Search messages" }).click();
    const row = page.locator(".mobile-search-row");
    await expect(row).toBeVisible();
    const rowBox = await row.boundingBox();
    const viewport = page.viewportSize()!;
    expect(rowBox!.x + rowBox!.width, "search row right edge").toBeLessThanOrEqual(viewport.width);
    const searchBox = row.locator("input");
    await searchBox.fill("MOBJUMPKEYWORD");
    const result = page.locator("article[data-message-id]").filter({ hasText: "MOBJUMPKEYWORD alpha" });
    await expect(result).toBeVisible({ timeout: 15000 });
    await expect(page.locator("article[data-message-id]")).toHaveCount(1);
    await result.getByText("MOBJUMPKEYWORD alpha meeting notes").click();
    await expect(row).toHaveCount(0);
    await expect(page.locator("article[data-message-id]")).toHaveCount(25, { timeout: 15000 });
    await expect.poll(async () => {
      const box = await result.boundingBox();
      if (!box) return false;
      return box.y > 0 && box.y + box.height < viewport.height;
    }, { timeout: 15000 }).toBe(true);
    // The row's × closes it and clears the search (separate flow).
    await page.getByRole("button", { name: "Search messages" }).click();
    await expect(row).toBeVisible();
    await row.locator("input").fill("MOBJUMPKEYWORD");
    await expect(page.locator("article[data-message-id]")).toHaveCount(1, { timeout: 15000 });
    await row.getByRole("button", { name: "Close search" }).click();
    await expect(row).toHaveCount(0);
    await expect(page.locator("article[data-message-id]")).toHaveCount(25, { timeout: 15000 });
  } finally {
    await ctx.close();
  }
});
