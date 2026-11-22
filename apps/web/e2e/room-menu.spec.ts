import { devices, expect, test, type Page } from "@playwright/test";

// Room ⋯ menu (round 267): the header "More room actions" menu
// (.room-more-menu, fixed right-4 top-20 z-50) has Escape and
// click-away dismissal. Rounds 251/261 found the drawer-open trap
// state at 1024px (the drawer is fixed z-40 over the right side of
// the header, covering the bell and the ⋯ toggle) — this test locks
// in that the ⋯ menu cannot be orphaned in that state: opening the
// drawer dismisses the menu via click-away, and the menu works
// again once the drawer is closed.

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
  await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: Page, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

test("the room ⋯ menu cannot be orphaned by opening the drawer at 1024px (round 267)", async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 1024, height: 800 });
    await register(page, "Room Menu User", `r267-menu-${Date.now()}@example.com`);
    await createRoom(page, "Room Menu Room");
    const toggle = page.getByRole("button", { name: "More room actions", exact: true });
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expect(menu.getByText("Share links")).toBeVisible();
    // Opening the drawer clicks outside the menu, so click-away
    // must dismiss it — no floating menu may survive under/over
    // the drawer.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(menu).toHaveCount(0);
    // The toggle itself is covered by the open drawer (same overlay
    // fact as the bell in round 251): record it, it is expected.
    const toggleCovered = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="More room actions"]')!;
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) as Element | null;
      return !!hit?.closest("aside.context");
    });
    expect(toggleCovered, "⋯ toggle centre lands in the open drawer").toBe(true);
    // Close the drawer via its own collapse control, then the menu
    // must work again and dismiss with Escape.
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator("aside.context")).toHaveCount(0);
    await toggle.click();
    await expect(menu).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator("aside.context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room ⋯ menu cannot be orphaned by opening the drawer on iPhone 15 (round 287)", async ({ browser }) => {
  // Round 287: the round 267 trap state (1024px) re-checked on the
  // iPhone 15 device profile (393x852, touch + mobile UA + DSF 3).
  // At 390px the drawer is a fixed overlay (min(92vw, 380px)) over
  // the right side of the header, so opening it must dismiss the ⋯
  // menu via click-away, and the menu must work again once the
  // drawer is closed.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Room Menu SE User", `r287-menu-${Date.now()}@example.com`);
    await createRoom(page, "Room Menu 390 Room");
    const toggle = page.getByRole("button", { name: "More room actions", exact: true });
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expect(menu.getByText("Share links")).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu box").toBeTruthy();
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(390);
    // Opening the drawer clicks outside the menu, so click-away
    // must dismiss it — no floating menu may survive under/over
    // the drawer.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(menu).toHaveCount(0);
    // The toggle itself is unreachable while the drawer is open —
    // at 390px it is NOT covered by the drawer (unlike the bell at
    // 1024px in round 251): opening the drawer reflows the
    // horizontally scrolling header and pushes the toggle off the
    // right edge of the viewport (probe: x≈457 > 393, so
    // elementFromPoint at its centre is null). Either way the user
    // cannot reach it while the drawer is open; record that.
    const toggleUnreachable = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="More room actions"]')!;
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) as Element | null;
      return hit !== b;
    });
    expect(toggleUnreachable, "⋯ toggle not hit-testable while drawer is open").toBe(true);
    // Close the drawer via its own collapse control. The toggle
    // does NOT come back into the viewport on its own: the header
    // actions row reflows asynchronously shortly after room
    // creation (482px of actions in a 361px window at 393px) and
    // the row's scrollLeft (22, left over from reaching "Room
    // info") persists after the drawer closes, leaving the toggle
    // just off the right edge (probe: x≈435). That is the
    // horizontally scrolling header working as designed, not a
    // trap — swiping the row brings the toggle back, so assert
    // reachability, not position.
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator("aside.context")).toHaveCount(0);
    await toggle.scrollIntoViewIfNeeded();
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "toggle box after scrolling header row").toBeTruthy();
    expect(toggleBox!.x, "toggle left edge in viewport").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge in viewport").toBeLessThanOrEqual(393);
    await toggle.click();
    await expect(menu).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator("aside.context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room ⋯ menu cannot be orphaned by opening the drawer on Galaxy S24 (round 290)", async ({ browser }) => {
  // Round 290: the round 267 trap state (1024px) and round 287
  // iPhone 15 re-check, now on the Galaxy S24 device profile
  // (360x780, touch + mobile UA + DSF 3 — the narrowest real
  // device). At 360px the drawer is a fixed overlay (min(92vw,
  // 380px)) over the right side of the header, so opening it must
  // dismiss the ⋯ menu via click-away, and the menu must work again
  // once the drawer is closed.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Room Menu S24 User", `r290-menu-${Date.now()}@example.com`);
    await createRoom(page, "Room Menu 360 Room");
    const toggle = page.getByRole("button", { name: "More room actions", exact: true });
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expect(menu.getByText("Share links")).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu box").toBeTruthy();
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(360);
    // Opening the drawer clicks outside the menu, so click-away
    // must dismiss it — no floating menu may survive under/over
    // the drawer.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(menu).toHaveCount(0);
    // The toggle itself is unreachable while the drawer is open —
    // same as iPhone 15 in round 287: opening the drawer reflows
    // the horizontally scrolling header and pushes the toggle off
    // the right edge of the viewport, so elementFromPoint at its
    // centre does not hit the toggle. Either way the user cannot
    // reach it while the drawer is open; record that.
    const toggleUnreachable = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="More room actions"]')!;
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) as Element | null;
      return hit !== b;
    });
    expect(toggleUnreachable, "⋯ toggle not hit-testable while drawer is open").toBe(true);
    // Close the drawer via its own collapse control. The toggle
    // does NOT come back into the viewport on its own (same
    // horizontally scrolling header as round 287: the row's
    // scrollLeft persists after the drawer closes), so assert
    // reachability, not position.
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator("aside.context")).toHaveCount(0);
    await toggle.scrollIntoViewIfNeeded();
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "toggle box after scrolling header row").toBeTruthy();
    expect(toggleBox!.x, "toggle left edge in viewport").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge in viewport").toBeLessThanOrEqual(360);
    await toggle.click();
    await expect(menu).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator("aside.context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room ⋯ menu cannot be orphaned by opening the drawer on iPhone SE (round 294)", async ({ browser }) => {
  // Round 294: the round 267 trap state (1024px), round 287 iPhone
  // 15 and round 290 Galaxy S24 re-checks, now on the iPhone SE
  // device profile (375x667, touch + mobile UA + DSF 2). At 375px
  // the drawer is a fixed overlay (min(92vw, 380px)) over the right
  // side of the header, so opening it must dismiss the ⋯ menu via
  // click-away, and the menu must work again once the drawer is
  // closed.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Room Menu SE User", `r294-menu-${Date.now()}@example.com`);
    await createRoom(page, "Room Menu 375 Room");
    const toggle = page.getByRole("button", { name: "More room actions", exact: true });
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expect(menu.getByText("Share links")).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu box").toBeTruthy();
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(375);
    // Opening the drawer clicks outside the menu, so click-away
    // must dismiss it — no floating menu may survive under/over
    // the drawer.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(menu).toHaveCount(0);
    // The toggle itself is unreachable while the drawer is open —
    // same as iPhone 15 in round 287 and Galaxy S24 in round 290:
    // opening the drawer reflows the horizontally scrolling header
    // and pushes the toggle off the right edge of the viewport, so
    // elementFromPoint at its centre does not hit the toggle.
    // Either way the user cannot reach it while the drawer is
    // open; record that.
    const toggleUnreachable = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="More room actions"]')!;
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) as Element | null;
      return hit !== b;
    });
    expect(toggleUnreachable, "⋯ toggle not hit-testable while drawer is open").toBe(true);
    // Close the drawer via its own collapse control. The toggle
    // does NOT come back into the viewport on its own (same
    // horizontally scrolling header as rounds 287/290: the row's
    // scrollLeft persists after the drawer closes), so assert
    // reachability, not position.
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator("aside.context")).toHaveCount(0);
    await toggle.scrollIntoViewIfNeeded();
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "toggle box after scrolling header row").toBeTruthy();
    expect(toggleBox!.x, "toggle left edge in viewport").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge in viewport").toBeLessThanOrEqual(375);
    await toggle.click();
    await expect(menu).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator("aside.context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room ⋯ menu cannot be orphaned by opening the drawer on Pixel 6a (round 299)", async ({ browser }) => {
  // Round 299: the round 267 trap state (1024px), round 287 iPhone
  // 15, round 290 Galaxy S24 and round 294 iPhone SE re-checks,
  // now on the Pixel 6a device profile (412x892, touch + mobile
  // UA + DSF 2.63). At 412px the drawer is a fixed overlay
  // (min(92vw, 380px)) over the right side of the header, so
  // opening it must dismiss the ⋯ menu via click-away, and the
  // menu must work again once the drawer is closed.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Room Menu 6a User", `r299-menu-${Date.now()}@example.com`);
    await createRoom(page, "Room Menu 412 Room");
    const toggle = page.getByRole("button", { name: "More room actions", exact: true });
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expect(menu.getByText("Share links")).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu box").toBeTruthy();
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(412);
    // Opening the drawer clicks outside the menu, so click-away
    // must dismiss it — no floating menu may survive under/over
    // the drawer.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(menu).toHaveCount(0);
    // The toggle itself is unreachable while the drawer is open —
    // same as iPhone 15 in round 287, Galaxy S24 in round 290 and
    // iPhone SE in round 294: opening the drawer reflows the
    // horizontally scrolling header and pushes the toggle off the
    // right edge of the viewport, so elementFromPoint at its
    // centre does not hit the toggle.
    const toggleUnreachable = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="More room actions"]')!;
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) as Element | null;
      return hit !== b;
    });
    expect(toggleUnreachable, "⋯ toggle not hit-testable while drawer is open").toBe(true);
    // Close the drawer via its own collapse control. The toggle
    // does NOT come back into the viewport on its own (same
    // horizontally scrolling header as rounds 287/290/294: the
    // row's scrollLeft persists after the drawer closes), so assert
    // reachability, not position.
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator("aside.context")).toHaveCount(0);
    await toggle.scrollIntoViewIfNeeded();
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "toggle box after scrolling header row").toBeTruthy();
    expect(toggleBox!.x, "toggle left edge in viewport").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge in viewport").toBeLessThanOrEqual(412);
    await toggle.click();
    await expect(menu).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator("aside.context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room ⋯ menu cannot be orphaned by opening the drawer on iPhone 14 (round 302)", async ({ browser }) => {
  // Round 302: the round 267 trap state (1024px), round 287 iPhone
  // 15, round 290 Galaxy S24, round 294 iPhone SE and round 299
  // Pixel 6a re-checks, now on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). At 390px the drawer is
  // a fixed overlay (min(92vw, 380px)) over the right side of the
  // header, so opening it must dismiss the ⋯ menu via click-away,
  // and the menu must work again once the drawer is closed.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Room Menu 14 User", `r302-menu-${Date.now()}@example.com`);
    await createRoom(page, "Room Menu 390 Room");
    const toggle = page.getByRole("button", { name: "More room actions", exact: true });
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expect(menu.getByText("Share links")).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu box").toBeTruthy();
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(390);
    // Opening the drawer clicks outside the menu, so click-away
    // must dismiss it — no floating menu may survive under/over
    // the drawer.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(menu).toHaveCount(0);
    // The toggle itself is unreachable while the drawer is open —
    // same as the earlier devices: opening the drawer reflows the
    // horizontally scrolling header and pushes the toggle off the
    // right edge of the viewport, so elementFromPoint at its
    // centre does not hit the toggle.
    const toggleUnreachable = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="More room actions"]')!;
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) as Element | null;
      return hit !== b;
    });
    expect(toggleUnreachable, "⋯ toggle not hit-testable while drawer is open").toBe(true);
    // Close the drawer via its own collapse control. The toggle
    // does NOT come back into the viewport on its own (same
    // horizontally scrolling header: the row's scrollLeft persists
    // after the drawer closes), so assert reachability, not
    // position.
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator("aside.context")).toHaveCount(0);
    await toggle.scrollIntoViewIfNeeded();
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "toggle box after scrolling header row").toBeTruthy();
    expect(toggleBox!.x, "toggle left edge in viewport").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge in viewport").toBeLessThanOrEqual(390);
    await toggle.click();
    await expect(menu).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator("aside.context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room ⋯ menu cannot be orphaned by opening the drawer on Pixel 6 (round 306)", async ({ browser }) => {
  // Round 306: the round 267 trap state (1024px), round 287 iPhone
  // 15, round 290 Galaxy S24, round 294 iPhone SE, round 299 Pixel
  // 6a and round 302 iPhone 14 re-checks, now on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). At
  // 412px the drawer is a fixed overlay (min(92vw, 380px)) over
  // the right side of the header, so opening it must dismiss the
  // ⋯ menu via click-away, and the menu must work again once the
  // drawer is closed. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Room Menu 6 User", `r306-menu-${Date.now()}@example.com`);
    await createRoom(page, "Room Menu 412 Room");
    const toggle = page.getByRole("button", { name: "More room actions", exact: true });
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expect(menu.getByText("Share links")).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu box").toBeTruthy();
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(412);
    // Opening the drawer clicks outside the menu, so click-away
    // must dismiss it — no floating menu may survive under/over
    // the drawer.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(menu).toHaveCount(0);
    // The toggle itself is unreachable while the drawer is open —
    // same as the earlier devices: opening the drawer reflows the
    // horizontally scrolling header and pushes the toggle off the
    // right edge of the viewport, so elementFromPoint at its
    // centre does not hit the toggle.
    const toggleUnreachable = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="More room actions"]')!;
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) as Element | null;
      return hit !== b;
    });
    expect(toggleUnreachable, "⋯ toggle not hit-testable while drawer is open").toBe(true);
    // Close the drawer via its own collapse control. The toggle
    // does NOT come back into the viewport on its own (same
    // horizontally scrolling header: the row's scrollLeft persists
    // after the drawer closes), so assert reachability, not
    // position.
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator("aside.context")).toHaveCount(0);
    await toggle.scrollIntoViewIfNeeded();
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "toggle box after scrolling header row").toBeTruthy();
    expect(toggleBox!.x, "toggle left edge in viewport").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge in viewport").toBeLessThanOrEqual(412);
    await toggle.click();
    await expect(menu).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator("aside.context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room ⋯ menu cannot be orphaned by opening the drawer at 320px (round 489)", async ({ browser }) => {
  // Round 489: the round 267 trap state (1024px) and round 287
  // (iPhone 15) re-checked at 320px, the narrowest viewport
  // (no device profile exists for 320px). The drawer is a fixed
  // overlay (294px wide) over the right side of the header, so
  // opening it must dismiss the ⋯ menu via click-away, and the
  // menu must work again once the drawer is closed. At 320px the
  // header actions row is horizontally scrollable, so the toggle
  // may start off the right edge and needs scrollIntoViewIfNeeded
  // before the first click.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Room Menu 320 User", `r489-menu-${Date.now()}@example.com`);
    await createRoom(page, "Room Menu 320 Room");
    const toggle = page.getByRole("button", { name: "More room actions", exact: true });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    const menu = page.locator(".room-more-menu");
    await expect(menu).toBeVisible({ timeout: 15000 });
    await expect(menu.getByText("Share links")).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox, "menu box").toBeTruthy();
    expect(menuBox!.x + menuBox!.width, "menu right edge").toBeLessThanOrEqual(320);
    // Opening the drawer clicks outside the menu, so click-away
    // must dismiss it — no floating menu may survive under/over
    // the drawer.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(menu).toHaveCount(0);
    // The toggle itself is unreachable while the drawer is open:
    // the drawer overlay (294px) covers the right side of the
    // header at 320px, and the header actions row reflows and
    // pushes the toggle off the right edge. Either way the user
    // cannot reach it while the drawer is open; record that.
    const toggleUnreachable = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="More room actions"]')!;
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) as Element | null;
      return hit !== b;
    });
    expect(toggleUnreachable, "⋯ toggle not hit-testable while drawer is open").toBe(true);
    // Close the drawer via its own collapse control. The toggle
    // may not come back into the viewport on its own: the header
    // actions row reflows asynchronously shortly after room
    // creation and the row's scrollLeft persists after the drawer
    // closes, leaving the toggle just off the right edge (round
    // 287). That is the horizontally scrolling header working as
    // designed, not a trap — swiping the row brings the toggle
    // back, so assert reachability, not position.
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator("aside.context")).toHaveCount(0);
    await toggle.scrollIntoViewIfNeeded();
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "toggle box after scrolling header row").toBeTruthy();
    expect(toggleBox!.x, "toggle left edge in viewport").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge in viewport").toBeLessThanOrEqual(320);
    await toggle.click();
    await expect(menu).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator("aside.context")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
