import { devices, expect, test, type Page } from "@playwright/test";

// Header actions + composer layout (user 2026-11-08): the Search/Invite
// bar wrapped to two rows at desktop widths with the drawer open, and
// the composer input was squeezed to 186px at 390px by the text Send
// button plus an always-visible mic. Other apps (Telegram / WhatsApp /
// Discord / chat-ui, clones in ~/workspace/msg-research) keep the
// header to one row — title truncates, actions never wrap — and give
// the input flex-1 with an icon Send that swaps with the mic.

// Fake media devices: the mic test needs a microphone.
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

async function register(page: Page, name: string) {
  await page.goto("/");
  await expect(page.getByPlaceholder("Display name").or(page.getByRole("button", { name: "Need an account? Register" }))).toBeVisible();
  if (await page.getByRole("button", { name: "Need an account? Register" }).count()) {
    await page.getByRole("button", { name: "Need an account? Register" }).click({ timeout: 5000 }).catch(() => {});
  }
  await expect(page.getByPlaceholder("Display name")).toBeVisible();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(`hc-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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

async function measure(page: Page) {
  return await page.evaluate(() => {
    const header = document.querySelector("header.room-header") as HTMLElement;
    const actions = header?.querySelector(".room-primary-actions") as HTMLElement;
    // Only visible children count: the search input is display:none
    // at phone widths and would otherwise fake a second row at top 0.
    const rows = (el: HTMLElement | null) => {
      if (!el) return 0;
      const tops = [...el.children]
        .filter((c) => (c as HTMLElement).offsetParent !== null)
        .map((c) => Math.round(c.getBoundingClientRect().top));
      return new Set(tops).size;
    };
    const form = document.querySelector("form.composer") as HTMLElement;
    const ta = form?.querySelector("textarea") as HTMLElement;
    const cs = actions ? getComputedStyle(actions) : null;
    return {
      actionsRows: rows(actions),
      actionsOverflowX: cs?.overflowX ?? null,
      actionsFlexWrap: cs?.flexWrap ?? null,
      actionsCanScroll: actions ? actions.scrollWidth > actions.clientWidth + 1 : null,
      textareaW: ta ? Math.round(ta.getBoundingClientRect().width) : null,
      composerButtons: form ? [...form.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") || b.getAttribute("title") || (b.textContent || "").trim()) : [],
    };
  });
}

test("the header actions stay on one scrollable row at phone widths", async ({ browser }) => {
  for (const [deviceName, device] of [["iPhone 15", devices["iPhone 15"]], ["iPhone SE", devices["iPhone SE"]]] as const) {
    const ctx = await browser.newContext({ ...device });
    const page = await ctx.newPage();
    await register(page, `Header ${deviceName}`);
    await createRoom(page, `Header Room ${deviceName}`);
    const m = await measure(page);
    // One row, never wrapped; the row scrolls instead of wrapping
    // when it overflows. After the round-771 label shortening the
    // row fits at 375px, so scrollability is not asserted — the
    // oracle is that every button stays reachable, proven by the
    // ⋯ click below.
    expect(m.actionsRows).toBe(1);
    expect(m.actionsOverflowX).toBe("auto");
    expect(m.actionsFlexWrap).toBe("nowrap");
    // The last button is still reachable: Playwright scrolls it into
    // view, and the menu opens. Its accessible name is the aria-label
    // ("More room actions"), not the visible "•••" glyph — getByRole
    // matches on the accessible name.
    await page.locator("header").getByRole("button", { name: "More room actions" }).click();
    await expect(page.locator(".room-more-menu")).toBeVisible();
    await ctx.close();
  }
});

test("the header actions stay on one row at desktop widths", async ({ browser }) => {
  for (const width of [1280, 1208]) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await ctx.newPage();
    await register(page, `Header D${width}`);
    await createRoom(page, `Header Room D${width}`);
    // The drawer opens by default at >=1208px, so the middle column
    // is at its narrowest here — the width where the bar used to
    // wrap (1280px probe: ~590px of buttons in a 485px column).
    const m = await measure(page);
    expect(m.actionsRows).toBe(1);
    expect(m.actionsOverflowX).toBe("auto");
    expect(m.actionsFlexWrap).toBe("nowrap");
    await page.locator("header").getByRole("button", { name: "Invite people" }).click();
    await expect(page.getByPlaceholder("Their email")).toBeVisible();
    await ctx.close();
  }
});

test("the composer input widens while typing: mic swaps to an icon Send", async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  await register(page, "Composer Swap");
  await createRoom(page, "Composer Room");
  const box = page.getByPlaceholder("Share a thought");
  // Empty composer: the mic is the primary action, Send is hidden.
  let m = await measure(page);
  expect(m.composerButtons).toContain("Record voice");
  expect(m.composerButtons).not.toContain("Send");
  // The empty input is already wider than the old 186px (the icon
  // Send is gone entirely here, not just narrower).
  expect(m.textareaW).toBeGreaterThanOrEqual(215);
  // Typing: the mic hides, the icon Send appears, and the input
  // takes the mic's ~44px plus the text button's ~32px (186px -> 262px
  // without the tray toggle; the ✦ toggle appears after a 500ms
  // composer hover and takes 37px, so the bar is 220 — it holds
  // with or without ✦, and the old width was 186 either way).
  await box.fill("hello layout");
  m = await measure(page);
  expect(m.composerButtons).toContain("Send");
  expect(m.composerButtons).not.toContain("Record voice");
  expect(m.textareaW).toBeGreaterThanOrEqual(220);
  // The icon Send still sends: its accessible name stays "Send".
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("article[data-message-id]").filter({ hasText: "hello layout" }).first()).toBeVisible({ timeout: 15000 });
  // Clearing the text brings the mic back.
  await box.fill("");
  m = await measure(page);
  expect(m.composerButtons).toContain("Record voice");
  await ctx.close();
});

test("the mic stays one tap away with an empty composer and records", async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  await register(page, "Composer Mic");
  await createRoom(page, "Mic Room");
  const recordButton = page.locator('button[title="Record voice"]');
  await expect(recordButton).toBeVisible();
  await recordButton.click();
  await expect(page.locator(".recording-active")).toHaveCount(1);
  await page.waitForTimeout(1500);
  // The same toggle stops the take (its title stays "Record voice").
  await recordButton.click();
  await expect(page.locator(".recording-active")).toHaveCount(0);
  await ctx.close();
});

test("the header actions stay on one scrollable row on Galaxy S24 and iPhone 14 (round 543)", async ({ browser }) => {
  // Round 543: the phone-widths header-row test (iPhone 15 + iPhone
  // SE) re-checked on the Galaxy S24 (360x780 — the narrowest real
  // device) and iPhone 14 (390x844) device profiles. Same
  // assertions: one row, never wrapped; the row scrolls instead of
  // wrapping when it overflows. After the round-779 star icon the
  // row fits at 360px, so scrollability is not asserted — the
  // oracle is that every button stays reachable, proven by the
  // ⋯ click below.
  for (const [deviceName, device] of [["Galaxy S24", devices["Galaxy S24"]], ["iPhone 14", devices["iPhone 14"]]] as const) {
    const ctx = await browser.newContext({ ...device });
    const page = await ctx.newPage();
    await register(page, `Header ${deviceName}`);
    await createRoom(page, `Header Room ${deviceName}`);
    const m = await measure(page);
    expect(m.actionsRows).toBe(1);
    expect(m.actionsOverflowX).toBe("auto");
    expect(m.actionsFlexWrap).toBe("nowrap");
    await page.locator("header").getByRole("button", { name: "More room actions" }).click();
    await expect(page.locator(".room-more-menu")).toBeVisible();
    await ctx.close();
  }
});

test("the header actions stay on one scrollable row on Pixel 6a and Pixel 6 (round 544)", async ({ browser }) => {
  // Round 544: the phone-widths header-row test (iPhone 15 +
  // iPhone SE) and round 543 (Galaxy S24 + iPhone 14) re-checked on
  // the Pixel 6a (412x892, touch + mobile UA + DSF 2.63) and Pixel 6
  // (412x915, touch + mobile UA + DSF 2.625) device profiles. Same
  // assertions: one row, never wrapped; the row scrolls instead of
  // wrapping; the last button (⋯ "More room actions") is still
  // reachable and opens the menu.
  for (const [deviceName, device] of [["Pixel 6a", devices["Pixel 6a"]], ["Pixel 6", devices["Pixel 6"]]] as const) {
    const ctx = await browser.newContext({ ...device });
    const page = await ctx.newPage();
    await register(page, `Header ${deviceName}`);
    await createRoom(page, `Header Room ${deviceName}`);
    const m = await measure(page);
    expect(m.actionsRows).toBe(1);
    expect(m.actionsOverflowX).toBe("auto");
    expect(m.actionsFlexWrap).toBe("nowrap");
    await page.locator("header").getByRole("button", { name: "More room actions" }).click();
    await expect(page.locator(".room-more-menu")).toBeVisible();
    await ctx.close();
  }
});

test("the header actions stay on one scrollable row at 320px (round 545)", async ({ browser }) => {
  // Round 545: the phone-widths header-row test (iPhone 15 +
  // iPhone SE), round 543 (Galaxy S24 + iPhone 14) and round 544
  // (Pixel 6a + Pixel 6) re-checked at 320px (plain viewport
  // 320x568 — no device profile exists for 320px). Same assertions:
  // one row, never wrapped; the row scrolls instead of wrapping
  // when it overflows. After the round-779 star icon the row fits
  // at 320px, so scrollability is not asserted — the oracle is
  // that every button stays reachable, proven by the ⋯ click
  // below. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  await register(page, "Header 320");
  await createRoom(page, "Header Room 320");
  const m = await measure(page);
  expect(m.actionsRows).toBe(1);
  expect(m.actionsOverflowX).toBe("auto");
  expect(m.actionsFlexWrap).toBe("nowrap");
  await page.locator("header").getByRole("button", { name: "More room actions" }).click();
  await expect(page.locator(".room-more-menu")).toBeVisible();
  await ctx.close();
});
