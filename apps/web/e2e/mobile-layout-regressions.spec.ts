import { expect, test } from "@playwright/test";
import { collectRegisterResponses, dumpRegisterDiag } from "./helpers";

async function register(page: any, name: string) {
  const regResponses = collectRegisterResponses(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(`regress-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  // On a timeout, dump where the app was stuck (see e2e/helpers.ts).
  // Root cause of the old register flake, fixed in the API middleware:
  // the 20/minute registration rate limit 429'd bursts of fast tests.
  try {
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  } catch (err) {
    await dumpRegisterDiag(page, regResponses);
    throw err;
  }
}

async function createRoom(page: any, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

test("room actions menu is fully inside the viewport at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Menu Tester");
  await createRoom(page, "Menu Room");

  await page.locator("header").getByRole("button", { name: "More room actions" }).click();
  const menu = page.locator(".room-more-menu");
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y).toBeGreaterThanOrEqual(0);
});

test("narrow thread view has a back button returning to the room list at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Back Tester");
  await createRoom(page, "Back Room");

  const back = page.getByRole("button", { name: "Back to rooms" });
  await expect(back).toBeVisible();
  await back.click();
  // List view: the sidebar is the full screen, the thread section hides.
  await expect(page.locator("aside").getByRole("button", { name: /Back Room/ })).toBeVisible();
  await expect(page.locator("main > section")).toBeHidden();
  // The 10s groups poll must not yank the user back into the thread.
  await page.waitForTimeout(11_000);
  await expect(page.locator("aside").getByRole("button", { name: /Back Room/ })).toBeVisible();
  await expect(page.locator("main > section")).toBeHidden();
  await page.locator("aside").getByRole("button", { name: /Back Room/ }).click();
  await expect(page.locator("header").getByText("Back Room")).toBeVisible();
});

test("room header title and actions do not overlap at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Header Tester");
  await createRoom(page, "Header Room");

  // The Invite button only renders once room context (owner role) loads.
  await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible();
  const boxes = await page.evaluate(() => {
    const header = document.querySelector("header.room-header")!;
    const name = header.querySelector("h1")!;
    const invite = Array.from(header.querySelectorAll("button")).find((b) =>
      (b.textContent || "").includes("Invite"),
    )!;
    const meta = Array.from(header.querySelectorAll("span")).find((el) => /^\d+ (person|people)/.test((el.textContent || "").trim()))!;
    const back = document.querySelector(".mobile-back")!;
    const r1 = name.getBoundingClientRect();
    const r2 = invite.getBoundingClientRect();
    const rm = meta.getBoundingClientRect();
    const rb = back.getBoundingClientRect();
    const overlapX = Math.max(0, Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left));
    const overlapY = Math.max(0, Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top));
    return {
      headerH: header.getBoundingClientRect().height,
      intersect: overlapX > 0 && overlapY > 0,
      metaH: rm.height,
      backCenterY: rb.top + rb.height / 2,
      nameCenterY: r1.top + r1.height / 2,
    };
  });
  expect(boxes.intersect).toBe(false);
  expect(boxes.metaH).toBeLessThanOrEqual(24);
  expect(boxes.headerH).toBeLessThanOrEqual(250);
  expect(Math.abs(boxes.backCenterY - boxes.nameCenterY)).toBeLessThan(40);
});

test("message actions menu is fully opaque at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Menu Opacity Tester");
  await createRoom(page, "Menu Room");

  await page.getByPlaceholder(/Share a thought/).fill("menu opacity probe");
  await page.getByRole("button", { name: "Send" }).click();
  const article = page.locator("article").filter({ hasText: "menu opacity probe" }).first();
  await expect(article).toBeVisible();
  await article.getByRole("button", { name: "More actions" }).click();
  const menu = page.locator(".msg-menu");
  await expect(menu).toBeVisible();
  const style = await menu.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { opacity: cs.opacity, bg: cs.backgroundColor };
  });
  expect(style.opacity).toBe("1");
  expect(style.bg.startsWith("rgb(")).toBe(true);
});

test("suggestion tray is hidden until hover and does not shift the composer at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Tray Tester");
  await createRoom(page, "Tray Room");

  await page.waitForResponse((r) => r.url().includes("/suggestions"));
  const chip = page.getByRole("button", { name: /Summarize this room/ });
  await expect(chip).toHaveCount(0);
  // The composer is empty here, so the shared mic/Send slot shows the
  // mic (Send only exists with text, since the 2026-11-08 rework).
  // The mic occupies the slot, so its Y is the composer-shift signal.
  const slotBtn = page.locator('form.composer button[title="Record voice"]');
  const sendYBefore = await slotBtn.evaluate((el) => el.getBoundingClientRect().y);
  await page.hover("form.composer");
  await expect(chip).toBeVisible();
  const sendYAfter = await slotBtn.evaluate((el) => el.getBoundingClientRect().y);
  expect(sendYAfter).toBe(sendYBefore);
  await page.mouse.move(10, 10);
  await expect(chip).toHaveCount(0);
});

test("context drawer overlays the thread on mobile at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Drawer Tester");
  await createRoom(page, "Drawer Room");

  await page.getByRole("button", { name: "Room info" }).click();
  const drawer = page.locator(".context");
  await expect(drawer).toBeVisible();
  const style = await drawer.evaluate((el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return { position: cs.position, width: r.width, viewport: window.innerWidth };
  });
  expect(style.position).toBe("fixed");
  expect(style.width).toBeLessThanOrEqual(style.viewport);
  await page.locator(".context nav").getByRole("button", { name: "Collapse side panel" }).click();
  await expect(drawer).toHaveCount(0);
});

test("helper strip stays one scrollable row with three helpers at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await register(page, "Strip Tester");
  await createRoom(page, "Strip Room");

  for (const h of ["HelperOne", "HelperTwo", "HelperThree"]) {
    await page.getByRole("button", { name: /Add helper/ }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill(h);
    await page.getByRole("button", { name: "Create and add", exact: true }).click();
    await expect(page.locator("header").getByText(h)).toBeVisible();
  }
  const headerH = await page.locator("header.room-header").evaluate((el) => Math.round(el.getBoundingClientRect().height));
  expect(headerH).toBeLessThanOrEqual(230);
  const tops = await page.locator("header.room-header .agent-strip").evaluate((el) => {
    const chips = Array.from(el.querySelectorAll("button"));
    return chips.map((c) => Math.round(c.getBoundingClientRect().top));
  });
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
});

test("room list truncates very long room names to one line at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Truncate Tester");
  const longName = "这是一个非常非常长的房间名称用来测试列表截断行为是不是正常工作1234567890";
  await createRoom(page, longName);
  await page.getByRole("button", { name: "Back to rooms" }).click();

  const btn = page.locator("aside").getByRole("button", { name: new RegExp(longName.slice(0, 8)) });
  await expect(btn).toBeVisible();
  const h = await btn.evaluate((el) => Math.round(el.getBoundingClientRect().height));
  expect(h).toBeLessThanOrEqual(50);
});

test("suggestion tray toggles from its own button and mobile search filters at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Toggle Tester");
  await createRoom(page, "Toggle Room");

  await page.waitForResponse((r) => r.url().includes("/suggestions"));
  const chip = page.getByRole("button", { name: /Summarize this room/ });
  await expect(chip).toHaveCount(0);
  const toggle = page.getByRole("button", { name: "Quick suggestions", exact: true });
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(chip).toBeVisible();
  await page.getByRole("button", { name: "Hide quick suggestions" }).click();
  await expect(chip).toHaveCount(0);

  await page.getByPlaceholder(/Share a thought/).fill("searchable unique text xyz");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator("article").filter({ hasText: "searchable unique text xyz" })).toBeVisible();
  await page.getByRole("button", { name: "Search messages" }).click();
  const rowInput = page.locator(".mobile-search-row input");
  await expect(rowInput).toBeVisible();
  await rowInput.fill("xyz");
  await expect(page.locator("article").filter({ hasText: "searchable unique text xyz" })).toBeVisible();
  await rowInput.fill("nomatch-nothing-here");
  await expect(page.getByText("No matching messages")).toBeVisible();
  await page.locator(".mobile-search-row button").click();
  await expect(page.locator(".mobile-search-row")).toHaveCount(0);
  await expect(page.locator("article").filter({ hasText: "searchable unique text xyz" })).toBeVisible();
});

test("composer text is 16px and message action targets are at least 32px at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Target Tester");
  await createRoom(page, "Target Room");

  await page.getByPlaceholder(/Share a thought/).fill("target probe");
  await page.getByRole("button", { name: "Send" }).click();
  const article = page.locator("article").filter({ hasText: "target probe" }).first();
  await expect(article).toBeVisible();
  const fontSize = await page.getByPlaceholder(/Share a thought/).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize).toBeGreaterThanOrEqual(16);
  const actionH = await article.getByRole("button", { name: "More actions" }).evaluate((el) => Math.round(el.getBoundingClientRect().height));
  expect(actionH).toBeGreaterThanOrEqual(32);
});

test("room list scrolls once it holds many rooms", async ({ page }) => {
  // The API caps room creation at 10 per 60s window, so create the first
  // 10, wait the window out, then add 5 more; 15 rooms overflow the list.
  test.setTimeout(180_000);
  await register(page, "Scroll Tester");
  for (let i = 1; i <= 10; i++) {
    await createRoom(page, `Scroll Room ${i}`);
  }
  await page.waitForTimeout(70_000);
  for (let i = 11; i <= 15; i++) {
    await createRoom(page, `Scroll Room ${i}`);
  }
  const sizes = await page.evaluate(() => {
    const el = document.querySelector(".room-list") as HTMLElement;
    return { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
  });
  expect(sizes.scrollHeight).toBeGreaterThan(sizes.clientHeight);
  // The last room is reachable by scrolling the list itself.
  const last = page.locator(".room-list").getByRole("button", { name: /Scroll Room 15/ });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeVisible();
});

test("invite button is rendered for the room owner at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Invite Tester");
  await createRoom(page, "Invite Room");

  const invite = page.locator("header").getByRole("button", { name: "Invite people" });
  await expect(invite).toBeVisible();
  const box = await invite.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(0);
});

test("room actions menu closes on Escape", async ({ page }) => {
  await register(page, "Escape Tester");
  await createRoom(page, "Escape Room");

  await page.locator("header").getByRole("button", { name: "More room actions" }).click();
  await expect(page.locator(".room-more-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".room-more-menu")).toHaveCount(0);
});

test("saved long unbroken string wraps inside the highlights panel", async ({ page }) => {
  await register(page, "Wrap Tester");
  await createRoom(page, "Wrap Room");

  const long = "abcdefghij".repeat(20);
  await page.getByPlaceholder(/Share a thought/).fill(long);
  await page.keyboard.press("Enter");
  const article = page.locator("article[data-message-id]").filter({ hasText: "abcdefghij" }).first();
  await expect(article).toBeVisible();
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await article.getByRole("button", { name: /Save message/ }).click();

  await page.locator("header").getByRole("button", { name: "More room actions" }).click();
  await page.locator("header").getByRole("button", { name: /Highlights|重点/ }).click();
  const panel = page.locator(".floating-panel");
  await expect(panel).toBeVisible();
  // The saved item's text must not overflow its own box: an unbroken
  // string used to spill past the panel edge despite the 2-line clamp.
  const overflow = await panel.evaluate((el) => {
    const target = Array.from(el.querySelectorAll("span")).find((s) => (s.textContent || "").includes("abcdefghij"));
    if (!target) return null;
    return { scrollWidth: target.scrollWidth, clientWidth: target.clientWidth };
  });
  expect(overflow).not.toBeNull();
  expect(overflow!.scrollWidth).toBeLessThanOrEqual(overflow!.clientWidth + 1);
});

test("message action row wraps so the more-actions button stays visible at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await register(page, "Actions Tester");
  await createRoom(page, "Actions Room");
  await page.getByPlaceholder(/Share a thought/).fill("actions probe message");
  await page.getByRole("button", { name: "Send" }).click();
  const article = page.locator("article").filter({ hasText: "actions probe message" }).first();
  await expect(article).toBeVisible();
  const more = article.getByRole("button", { name: "More actions" });
  await expect(more).toBeVisible();
  const box = await more.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x + box!.width).toBeLessThanOrEqual(320);
});

test("tray toggle pins the tray until closed at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Pin Tester");
  await createRoom(page, "Pin Room");
  await page.waitForResponse((r) => r.url().includes("/suggestions"));
  const chip = page.getByRole("button", { name: /Summarize this room/ });
  await expect(chip).toHaveCount(0);
  // Exact name: the tray's × button is named "Hide quick suggestions",
  // which substring-matches "Quick suggestions" while the tray is open.
  const toggle = page.getByRole("button", { name: "Quick suggestions", exact: true });
  await toggle.click();
  await expect(chip).toBeVisible();
  // Moving the mouse away must NOT close a pinned tray.
  await page.mouse.move(10, 10);
  await expect(chip).toBeVisible();
  // Clicking the toggle again unpins and closes it.
  await toggle.click();
  await expect(chip).toHaveCount(0);
});

test("drawer tab strip signals overflow at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await register(page, "TabStrip Tester");
  await createRoom(page, "TabStrip Room");
  await page.getByRole("button", { name: "Room info" }).click();
  const strip = page.locator(".context .tab-strip");
  await expect(strip).toBeVisible();
  // Round 1303: the strip wraps to two rows instead of hiding
  // tabs behind a scroll mask, so every tab is inside the
  // strip bounds at 320px with no scrolling.
  const tabsFit = await strip.evaluate((el) => {
    const sr = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll("button")).every((b) => {
      const r = b.getBoundingClientRect();
      return r.left >= sr.left - 1 && r.right <= sr.right + 1 && r.width > 0;
    });
  });
  expect(tabsFit).toBe(true);
  // The last tab is directly reachable, and the collapse
  // button stays visible throughout.
  await page.locator(".context").getByRole("button", { name: "Events" }).click();
  await expect(page.getByPlaceholder("Event name")).toBeVisible();
  await expect(page.locator(".context").getByRole("button", { name: "Collapse side panel" })).toBeVisible();
});

test("suggestion tray chips scroll into reach and fill the composer at 390px (round 73)", async ({ page }) => {
  // Round 73: the tray itself (hover reveal, toggle, no composer shift)
  // was covered, but no spec had clicked a chip or checked the third
  // chip is reachable. The endpoint returns three fixed cards; the tray
  // is an overflow-x-auto row, so the oracle is scroll-reachability
  // (round 52), and a click must fill the composer with that card's
  // prompt and hide the tray.
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Chip Tester");
  await createRoom(page, "Chip Room");

  await page.waitForResponse((r) => r.url().includes("/suggestions"));
  await page.hover("form.composer");
  const tray = page.locator(".tray-panel");
  await expect(tray).toBeVisible();
  const chips = tray.getByRole("button", { name: /Summarize this room|Ask for next steps|Find the open question/ });
  await expect(chips).toHaveCount(3);
  const viewport = page.viewportSize()!;
  for (const label of ["Summarize this room", "Ask for next steps", "Find the open question"]) {
    const chip = tray.getByRole("button", { name: new RegExp(label) });
    await chip.scrollIntoViewIfNeeded();
    const box = await chip.boundingBox();
    expect(box, `${label} chip box`).toBeTruthy();
    expect(box!.x, `${label} chip left`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} chip right edge`).toBeLessThanOrEqual(viewport.width);
  }
  const composer = page.getByPlaceholder(/Share a thought/);
  await tray.getByRole("button", { name: /Ask for next steps/ }).click();
  await expect(composer).toHaveValue("Turn the latest discussion into three practical next steps.");
  await expect(tray).toHaveCount(0);
});

test("suggestion tray chips scroll into reach and fill the composer at 320px (round 74)", async ({ page }) => {
  // Round 74: the round-73 tray test re-checked at 320px, where the
  // tray is only ~288px wide and the three chips must still scroll
  // into reach one by one.
  await page.setViewportSize({ width: 320, height: 568 });
  await register(page, "Chip Narrow");
  await createRoom(page, "Chip Narrow Room");

  await page.waitForResponse((r) => r.url().includes("/suggestions"));
  await page.hover("form.composer");
  const tray = page.locator(".tray-panel");
  await expect(tray).toBeVisible();
  const chips = tray.getByRole("button", { name: /Summarize this room|Ask for next steps|Find the open question/ });
  await expect(chips).toHaveCount(3);
  const viewport = page.viewportSize()!;
  for (const label of ["Summarize this room", "Ask for next steps", "Find the open question"]) {
    const chip = tray.getByRole("button", { name: new RegExp(label) });
    await chip.scrollIntoViewIfNeeded();
    const box = await chip.boundingBox();
    expect(box, `${label} chip box`).toBeTruthy();
    expect(box!.x, `${label} chip left`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${label} chip right edge`).toBeLessThanOrEqual(viewport.width);
  }
  const composer = page.getByPlaceholder(/Share a thought/);
  await tray.getByRole("button", { name: /Find the open question/ }).click();
  await expect(composer).toHaveValue("What important question have we not answered yet?");
  await expect(tray).toHaveCount(0);
});
