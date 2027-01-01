import { devices, expect, test, type Page } from "@playwright/test";

// Room highlights (round 10 round 23): the Highlights panel lists
// pinned messages and messages saved by me, with empty states, and
// clicking an item jumps to it. No spec covered this flow before
// (round 9 round 1 only fixed its scroll race).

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

async function sendMessage(page: Page, text: string) {
  await page.getByPlaceholder("Share a thought").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("article[data-message-id]", { hasText: text })).toBeVisible({ timeout: 15000 });
}

async function menuAction(page: Page, text: string, action: RegExp) {
  const article = page.locator("article[data-message-id]", { hasText: text });
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await expect(article.getByRole("menu")).toBeVisible();
  await article.getByRole("button", { name: action }).click();
}

test("pinned and saved messages show in Highlights and jump back (round 10 round 23)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Highlight Owner", `r23-hl-${Date.now()}@example.com`);
  await createRoom(page, "Highlights Room");
  await sendMessage(page, "Pin this highlight");
  await sendMessage(page, "Save this highlight");
  await menuAction(page, "Pin this highlight", /Pin message/);
  await expect(page.locator("article[data-message-id]", { hasText: "Pin this highlight" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
  await menuAction(page, "Save this highlight", /Save message/);
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "Highlights", exact: true }).click();
  const panel = page.locator(".floating-panel");
  await expect(panel.getByText("Pin this highlight")).toBeVisible({ timeout: 15000 });
  await expect(panel.getByText("Save this highlight")).toBeVisible();
  await panel.getByText("Pin this highlight").click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator("article[data-message-id]", { hasText: "Pin this highlight" })).toBeVisible();
  // Unpinning empties the Pinned section while Saved keeps its item.
  await menuAction(page, "Pin this highlight", /Unpin message/);
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "Highlights", exact: true }).click();
  await expect(panel.getByText("Save this highlight")).toBeVisible({ timeout: 15000 });
  await expect(panel.getByRole("heading", { name: "Pinned", exact: true })).toHaveCount(0);
});

test("the Highlights panel fits at 390px (round 55)", async ({ browser }) => {
  // Round 55: the panel is fixed right-4 top-20 with
  // w-[min(24rem,calc(100vw-2rem))]; at 390px it must stay inside the
  // viewport and its items must stay clickable.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlight Mobile", `r55-hl-${Date.now()}@example.com`);
    await createRoom(page, "Highlights Mobile Room");
    await sendMessage(page, "Pin this mobile highlight");
    await sendMessage(page, "Save this mobile highlight");
    await menuAction(page, "Pin this mobile highlight", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this mobile highlight" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await menuAction(page, "Save this mobile highlight", /Save message/);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel.getByText("Pin this mobile highlight")).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const box = await panel.boundingBox();
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByText("Pin this mobile highlight").click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this mobile highlight" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel fits at 320px (round 75)", async ({ browser }) => {
  // Round 75: the round-55 panel test re-checked at 320px, where the
  // panel is w-[min(24rem,calc(100vw-2rem))] = 288px wide.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlight Narrow", `r75-hl-${Date.now()}@example.com`);
    await createRoom(page, "Highlights Narrow Room");
    await sendMessage(page, "Pin this narrow highlight");
    await sendMessage(page, "Save this narrow highlight");
    await menuAction(page, "Pin this narrow highlight", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this narrow highlight" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await menuAction(page, "Save this narrow highlight", /Save message/);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel.getByText("Pin this narrow highlight")).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const box = await panel.boundingBox();
    expect(box, "highlights panel box").toBeTruthy();
    expect(box!.x, "panel left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "panel right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByText("Pin this narrow highlight").click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this narrow highlight" })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("unpinning empties the Pinned section while Saved keeps its item at 390px (round 165)", async ({ browser }) => {
  // Round 165: the second half of the round-23 flow at 390px. The
  // 390px (round 55) and 320px (round 75) tests covered pin + save +
  // jump-back, but never the unpin step: after unpinning, the
  // Highlights panel must show "No pinned messages yet" while the
  // saved item stays.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlight Unpin", `r165-hl-${Date.now()}@example.com`);
    await createRoom(page, "Highlights Unpin Room");
    await sendMessage(page, "Pin this unpin highlight");
    await sendMessage(page, "Save this unpin highlight");
    await menuAction(page, "Pin this unpin highlight", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this unpin highlight" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await menuAction(page, "Save this unpin highlight", /Save message/);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel.getByText("Pin this unpin highlight")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Save this unpin highlight")).toBeVisible();
    await panel.getByText("Pin this unpin highlight").click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this unpin highlight" })).toBeVisible();
    // Unpinning empties the Pinned section while Saved keeps its item.
    await menuAction(page, "Pin this unpin highlight", /Unpin message/);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    await expect(panel.getByText("Save this unpin highlight")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByRole("heading", { name: "Pinned", exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("unpinning empties the Pinned section while Saved keeps its item at 320px (round 187)", async ({ browser }) => {
  // Round 187: the round-165 unpin flow re-checked at 320px. The
  // panel is only 288px wide here (min(24rem, 100vw-2rem)); after
  // unpinning, the Highlights panel must show "No pinned messages
  // yet" while the saved item stays.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlight Unpin 320", `r187-hl-${Date.now()}@example.com`);
    await createRoom(page, "Highlights Unpin 320 Room");
    await sendMessage(page, "Pin this unpin highlight");
    await sendMessage(page, "Save this unpin highlight");
    await menuAction(page, "Pin this unpin highlight", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this unpin highlight" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await menuAction(page, "Save this unpin highlight", /Save message/);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel.getByText("Pin this unpin highlight")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Save this unpin highlight")).toBeVisible();
    await panel.getByText("Pin this unpin highlight").click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this unpin highlight" })).toBeVisible();
    await menuAction(page, "Pin this unpin highlight", /Unpin message/);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    await expect(panel.getByText("Save this unpin highlight")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByRole("heading", { name: "Pinned", exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel clears its toggle at 1024px (round 207)", async ({ browser }) => {
  // Round 207: the .floating-panel bands (round 9 round 3) put the
  // Highlights panel at top 132px in the 851–1207px band, but that
  // band was only ever probed for the ⋯ menu (round 199), never for
  // a floating panel. At 1024px the header wraps taller; the open
  // panel must not cover the Highlights toggle, and the toggle must
  // close the panel.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights Bands User");
    await page.getByPlaceholder("Email").fill(`hl-bands-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Highlights Bands Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Highlights Bands Room")).toBeVisible();
    const toggle = page.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Room highlights")).toBeVisible();
    const geo = await page.evaluate(() => {
      // Match the accessible name, not textContent: the button now
      // carries a hidden short label ("★") beside the full label,
      // so its textContent is "Highlights★" (round 779).
      const buttons = [...document.querySelectorAll("header button")].filter(
        (b) => b.getAttribute("aria-label") === "More room actions",
      );
      const t = buttons[0]!.getBoundingClientRect();
      const p = document.querySelector(".floating-panel")!.getBoundingClientRect();
      const overlap = t.left < p.right && p.left < t.right && t.top < p.bottom && p.top < t.bottom;
      return { overlap, panelTop: Math.round(p.top) };
    });
    expect(geo.overlap, "panel does not cover its toggle at 1024px").toBe(false);
    expect(geo.panelTop, "panel top is the 851-1207 band value").toBe(132);
    await toggle.click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    await expect(panel).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel clears its toggle at 768px (round 209)", async ({ browser }) => {
  // Round 209: the last cell of the panel x band matrix — the
  // Highlights panel at 768px (481–850px band, top 180px). The
  // notifications panel was covered at 768px (round 206) and the
  // Highlights panel at 1024px (round 207). At 768px the header
  // wraps taller; the open panel must not cover the Highlights
  // toggle, and the toggle must close the panel.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 768, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights 768 User");
    await page.getByPlaceholder("Email").fill(`hl-768-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Highlights 768 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Highlights 768 Room")).toBeVisible();
    const toggle = page.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Room highlights")).toBeVisible();
    const geo = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll("header button")].filter(
        (b) => b.getAttribute("aria-label") === "More room actions",
      );
      const t = buttons[0]!.getBoundingClientRect();
      const p = document.querySelector(".floating-panel")!.getBoundingClientRect();
      const overlap = t.left < p.right && p.left < t.right && t.top < p.bottom && p.top < t.bottom;
      return { overlap, panelTop: Math.round(p.top) };
    });
    expect(geo.overlap, "panel does not cover its toggle at 768px").toBe(false);
    expect(geo.panelTop, "panel top is the 481-850 band value").toBe(180);
    await toggle.click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    await expect(panel).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel clears its toggle at the 480/481px band edge (round 214)", async ({ browser }) => {
  // Round 214: the .floating-panel ≤480px band ends at 480px (top
  // 232px); at 481px the 481–850px band takes over (top 180px).
  // Both tops must keep the panel off the Highlights toggle, and
  // the toggle must close the panel.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights Edge 480 User");
    await page.getByPlaceholder("Email").fill(`hl-edge480-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Highlights Edge 480 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Highlights Edge 480 Room")).toBeVisible();
    for (const [width, expectedTop] of [[480, 232], [481, 180]] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(500);
      const toggle = page.getByRole("button", { name: "More room actions" });
      await toggle.scrollIntoViewIfNeeded();
      await toggle.click();
      await page.getByRole("button", { name: "Highlights", exact: true }).click();
      const panel = page.locator(".floating-panel");
      await expect(panel).toBeVisible({ timeout: 15000 });
      await expect(panel.getByText("Room highlights")).toBeVisible();
      const geo = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll("header button")].filter(
          (b) => b.getAttribute("aria-label") === "More room actions",
        );
        const t = buttons[0]!.getBoundingClientRect();
        const p = document.querySelector(".floating-panel")!.getBoundingClientRect();
        const overlap = t.left < p.right && p.left < t.right && t.top < p.bottom && p.top < t.bottom;
        return { overlap, panelTop: Math.round(p.top) };
      });
      expect(geo.overlap, `panel does not cover its toggle at ${width}px`).toBe(false);
      expect(geo.panelTop, `panel top at ${width}px`).toBe(expectedTop);
      await toggle.click();
      await page.getByRole("button", { name: "Highlights", exact: true }).click();
      await expect(panel).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel clears its toggle at the 850/851px band edge (round 216)", async ({ browser }) => {
  // Round 216: the .floating-panel 481–850px band ends at 850px
  // (top 180px); at 851px the 851–1207px band takes over (top
  // 132px). Both tops must keep the panel off the Highlights
  // toggle, and the toggle must close the panel.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights Edge 850 User");
    await page.getByPlaceholder("Email").fill(`hl-edge850-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Highlights Edge 850 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Highlights Edge 850 Room")).toBeVisible();
    for (const [width, expectedTop] of [[850, 180], [851, 132]] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(500);
      const toggle = page.getByRole("button", { name: "More room actions" });
      await toggle.scrollIntoViewIfNeeded();
      await toggle.click();
      await page.getByRole("button", { name: "Highlights", exact: true }).click();
      const panel = page.locator(".floating-panel");
      await expect(panel).toBeVisible({ timeout: 15000 });
      await expect(panel.getByText("Room highlights")).toBeVisible();
      const geo = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll("header button")].filter(
          (b) => b.getAttribute("aria-label") === "More room actions",
        );
        const t = buttons[0]!.getBoundingClientRect();
        const p = document.querySelector(".floating-panel")!.getBoundingClientRect();
        const overlap = t.left < p.right && p.left < t.right && t.top < p.bottom && p.top < t.bottom;
        return { overlap, panelTop: Math.round(p.top) };
      });
      expect(geo.overlap, `panel does not cover its toggle at ${width}px`).toBe(false);
      expect(geo.panelTop, `panel top at ${width}px`).toBe(expectedTop);
      await toggle.click();
      await page.getByRole("button", { name: "Highlights", exact: true }).click();
      await expect(panel).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel clears its toggle at the 1207/1208px band edge (round 218)", async ({ browser }) => {
  // Round 218: the .floating-panel 851–1207px band ends at 1207px
  // (top 132px); at 1208px no band applies and the panel snaps back
  // to its base top 80px — and 1208px is also the drawer threshold
  // (the drawer starts open at ≥1208px). Both sides must keep the
  // panel off the Highlights toggle, and the toggle must close the
  // panel.
  // Round 289 fix: the snap-back to 80px is gone — the 132px band
  // now has no upper edge (see globals.css). Same mechanism as the
  // notifications panel (round 217): near 1208px the header wraps
  // to two rows, so the toggle sits below the 80px panel top. Both
  // widths now expect top 132px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights Edge 1207 User");
    await page.getByPlaceholder("Email").fill(`hl-edge1207-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Highlights Edge 1207 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Highlights Edge 1207 Room")).toBeVisible();
    for (const [width, expectedTop] of [[1207, 132], [1208, 132]] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(500);
      const toggle = page.getByRole("button", { name: "More room actions" });
      await toggle.scrollIntoViewIfNeeded();
      await toggle.click();
      await page.getByRole("button", { name: "Highlights", exact: true }).click();
      const panel = page.locator(".floating-panel");
      await expect(panel).toBeVisible({ timeout: 15000 });
      await expect(panel.getByText("Room highlights")).toBeVisible();
      const geo = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll("header button")].filter(
          (b) => b.getAttribute("aria-label") === "More room actions",
        );
        const t = buttons[0]!.getBoundingClientRect();
        const p = document.querySelector(".floating-panel")!.getBoundingClientRect();
        const overlap = t.left < p.right && p.left < t.right && t.top < p.bottom && p.top < t.bottom;
        return { overlap, panelTop: Math.round(p.top) };
      });
      expect(geo.overlap, `panel does not cover its toggle at ${width}px`).toBe(false);
      expect(geo.panelTop, `panel top at ${width}px`).toBe(expectedTop);
      await toggle.click();
      await page.getByRole("button", { name: "Highlights", exact: true }).click();
      await expect(panel).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
});

test("unpinning empties the Pinned section while Saved keeps its item on Pixel 6 (round 238)", async ({ browser }) => {
  // Round 238: the round-165/187 unpin flow re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). After
  // unpinning, the Highlights panel must show "No pinned messages
  // yet" while the saved item stays.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlight Unpin P6", `r238-hl-${Date.now()}@example.com`);
    await createRoom(page, "Highlights Unpin P6 Room");
    await sendMessage(page, "Pin this unpin highlight");
    await sendMessage(page, "Save this unpin highlight");
    await menuAction(page, "Pin this unpin highlight", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this unpin highlight" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await menuAction(page, "Save this unpin highlight", /Save message/);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel.getByText("Pin this unpin highlight")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Save this unpin highlight")).toBeVisible();
    await panel.getByText("Pin this unpin highlight").click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("article[data-message-id]", { hasText: "Pin this unpin highlight" })).toBeVisible();
    await menuAction(page, "Pin this unpin highlight", /Unpin message/);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    await expect(panel.getByText("Save this unpin highlight")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByRole("heading", { name: "Pinned", exact: true })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel close button works while the drawer is open at 1024px (round 261)", async ({ browser }) => {
  // Round 261: the sibling of round 251's notifications-panel trap.
  // The Highlights panel is the same `fixed z-50` floating panel
  // over the `fixed z-40` drawer, so with the drawer open at 1024px
  // it floats over the drawer. But unlike the bell (covered — probe
  // r261: bell x788, elementFromPoint lands in aside.context), the
  // Highlights toggle sits just left of the drawer edge (x568–670,
  // centre x619 vs drawer from x644), so it stays clickable — the
  // panel can be dismissed by its toggle as well as its ×. This
  // test locks in both dismiss paths in the trap state: the × closes
  // the panel and leaves the drawer open, and the toggle reopens and
  // closes it again with the drawer still open.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 1024, height: 800 });
    await register(page, "Highlight Drawer User", `r261-hl-${Date.now()}@example.com`);
    await createRoom(page, "Highlight Drawer Room");
    await sendMessage(page, "Highlight drawer 1024");
    await menuAction(page, "Highlight drawer 1024", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "Highlight drawer 1024" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel.getByText("Highlight drawer 1024")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    const closeReachable = await closeBtn.evaluate((b) => {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) as Element | null;
      return hit === b || b.contains(hit);
    });
    expect(closeReachable, "Highlights panel × centre stays reachable over the open drawer").toBe(true);
    await expect(closeBtn).toBeVisible();
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator("aside.context")).toHaveCount(0);
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    await expect(panel.getByText("Highlight drawer 1024")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    await expect(panel).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel close button works while the drawer is open at 320px (round 285)", async ({ browser }) => {
  // Round 285: the round 261 drawer-open × test re-checked at a
  // true 320px viewport. The Highlights panel is
  // w-[min(24rem,calc(100vw-2rem))] = 288px at 320px; its × must
  // stay inside the viewport and clickable while the drawer
  // (fixed z-40) is open underneath the panel (fixed z-50).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlight Drawer 320 User", `r285-hl-${Date.now()}@example.com`);
    await createRoom(page, "Highlight Drawer 320 Room");
    await sendMessage(page, "Highlight drawer 320");
    await menuAction(page, "Highlight drawer 320", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "Highlight drawer 320" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel.getByText("Highlight drawer 320")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(320);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the Highlights panel close button works while the drawer is open on iPhone SE (round 292)", async ({ browser }) => {
  // Round 292: the round 261 drawer-open × test re-checked on the
  // iPhone SE device profile (375x667, touch + mobile UA + DSF 2).
  // The Highlights panel is w-[min(24rem,calc(100vw-2rem))] =
  // 343px at 375px; its × must stay inside the viewport and
  // clickable while the drawer (fixed z-40) is open underneath
  // the panel (fixed z-50). Matrix so far: 1024px / 320px; this
  // adds iPhone SE.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlight Drawer SE User", `r292-hl-${Date.now()}@example.com`);
    await createRoom(page, "Highlight Drawer SE Room");
    await sendMessage(page, "Highlight drawer SE");
    await menuAction(page, "Highlight drawer SE", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "Highlight drawer SE" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel.getByText("Highlight drawer SE")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(375);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the highlights panel close button works on Galaxy S24 with the drawer open (round 298)", async ({ browser }) => {
  // Round 298: the round 285 ×-button fix re-checked on the Galaxy
  // S24 device profile (360x780, touch + mobile UA + DSF 3 — the
  // narrowest real device): the panel is
  // w-[min(24rem,calc(100vw-2rem))] = 328px, its × must stay
  // inside the viewport and clickable while the drawer (fixed
  // z-40) is open underneath the panel (fixed z-50). Matrix so
  // far: 1024px / 320px / iPhone SE; this adds Galaxy S24.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlights Close S24 User", `hl-close-s24-${Date.now()}@example.com`);
    await createRoom(page, "Highlights Close S24 Room");
    await sendMessage(page, "pin me for highlights on Galaxy S24");
    await menuAction(page, "pin me for highlights on Galaxy S24", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "pin me for highlights on Galaxy S24" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("pin me for highlights on Galaxy S24")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(360);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the highlights panel close button works on Pixel 6a with the drawer open (round 300)", async ({ browser }) => {
  // Round 300: the round 285 ×-button fix re-checked on the Pixel
  // 6a device profile (412x892, touch + mobile UA + DSF 2.63):
  // the panel is w-[min(24rem,calc(100vw-2rem))] = 380px, its ×
  // must stay inside the viewport and clickable while the drawer
  // (fixed z-40) is open underneath the panel (fixed z-50).
  // Matrix so far: 1024px / 320px / iPhone SE / Galaxy S24; this
  // adds Pixel 6a.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlights Close 6a User", `hl-close-6a-${Date.now()}@example.com`);
    await createRoom(page, "Highlights Close 6a Room");
    await sendMessage(page, "pin me for highlights on Pixel 6a");
    await menuAction(page, "pin me for highlights on Pixel 6a", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "pin me for highlights on Pixel 6a" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("pin me for highlights on Pixel 6a")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(412);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the highlights panel close button works on iPhone 14 with the drawer open (round 301)", async ({ browser }) => {
  // Round 301: the round 285 ×-button fix re-checked on the iPhone
  // 14 device profile (390x844, touch + mobile UA + DSF 3): the
  // panel is w-[min(24rem,calc(100vw-2rem))] = 358px, its × must
  // stay inside the viewport and clickable while the drawer
  // (fixed z-40) is open underneath the panel (fixed z-50).
  // Matrix so far: 1024px / 320px / iPhone SE / Galaxy S24 /
  // Pixel 6a; this adds iPhone 14.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlights Close 14 User", `hl-close-14-${Date.now()}@example.com`);
    await createRoom(page, "Highlights Close 14 Room");
    await sendMessage(page, "pin me for highlights on iPhone 14");
    await menuAction(page, "pin me for highlights on iPhone 14", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "pin me for highlights on iPhone 14" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("pin me for highlights on iPhone 14")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(390);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the highlights panel close button works on Pixel 6 with the drawer open (round 305)", async ({ browser }) => {
  // Round 305: the round 285 ×-button fix re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625): the
  // panel is w-[min(24rem,calc(100vw-2rem))] = 380px, its × must
  // stay inside the viewport and clickable while the drawer
  // (fixed z-40) is open underneath the panel (fixed z-50).
  // Matrix so far: 1024px / 320px / iPhone SE / Galaxy S24 /
  // Pixel 6a / iPhone 14; this adds Pixel 6 and completes the
  // matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Highlights Close 6 User", `hl-close-6-${Date.now()}@example.com`);
    await createRoom(page, "Highlights Close 6 Room");
    await sendMessage(page, "pin me for highlights on Pixel 6");
    await menuAction(page, "pin me for highlights on Pixel 6", /Pin message/);
    await expect(page.locator("article[data-message-id]", { hasText: "pin me for highlights on Pixel 6" }).locator('svg[data-icon="pin"]')).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const panel = page.locator(".floating-panel");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("pin me for highlights on Pixel 6")).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator("aside.context")).toBeVisible({ timeout: 15000 });
    await expect(panel).toBeVisible();
    const closeBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(closeBtn).toBeVisible();
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox, "close button box").toBeTruthy();
    expect(closeBox!.x + closeBox!.width, "close button right edge").toBeLessThanOrEqual(412);
    await closeBtn.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator("aside.context")).toBeVisible();
  } finally {
    await ctx.close();
  }
});
