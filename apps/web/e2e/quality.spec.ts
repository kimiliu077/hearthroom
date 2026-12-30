import { devices, expect, test, type Page } from "@playwright/test";

async function register(page: Page, name: string, email: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: Page, name: string) {
  await page.getByRole("button", { name: "Create empty room" }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

test("saved and pinned messages survive reload and appear in Highlights", async ({ page }) => {
  await register(page, "Highlights User", `highlights-${Date.now()}@example.com`);
  await createRoom(page, "Family Highlights");
  const composer = page.getByPlaceholder(/Share a thought/);

  await composer.fill("Save grandma's recipe");
  await page.getByRole("button", { name: "Send" }).click();
  const savedArticle = page.getByText("Save grandma's recipe", { exact: true }).locator("xpath=ancestor::article");
  await savedArticle.hover();
  await savedArticle.getByRole("button", { name: "More actions" }).click();
  await savedArticle.getByRole("button", { name: "Save message" }).click();

  await composer.fill("Pin the dinner address");
  await page.getByRole("button", { name: "Send" }).click();
  const pinnedArticle = page.getByText("Pin the dinner address", { exact: true }).locator("xpath=ancestor::article");
  await pinnedArticle.hover();
  await pinnedArticle.getByRole("button", { name: "More actions" }).click();
  await pinnedArticle.getByRole("button", { name: "Pin message" }).click();

  await page.reload();
  await page.getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: "Highlights", exact: true }).click();
  const highlights = page.locator(".floating-panel");
  await expect(highlights.getByText("Save grandma's recipe", { exact: true })).toBeVisible();
  await expect(highlights.getByText("Pin the dinner address", { exact: true })).toBeVisible();
});

test("room actions are grouped and quiet hours persist", async ({ page }) => {
  await register(page, "Quiet User", `quiet-${Date.now()}@example.com`);
  await createRoom(page, "Quiet Family");

  await page.getByRole("button", { name: "More room actions" }).click();
  // No helper at all yet, so there is nothing real that can summarize:
  // the Room summary entry is not offered instead of 503'ing when
  // clicked (round 9 round 7), and Reduce noise is likewise hidden
  // without a real helper (round 9 round 9); digest needs no helper.
  await expect(page.getByRole("button", { name: "Summarize room" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Today digest" })).toBeVisible();
  await page.getByRole("button", { name: "More room actions" }).click();

  await page.locator(".context nav").getByRole("button", { name: "Events" }).click();
  await page.getByRole("checkbox", { name: "Enable quiet hours" }).check();
  await expect(page.getByLabel("Quiet hours start")).toHaveValue("22:00");
  await page.getByLabel("Quiet hours start").fill("21:30");
  await expect(page.getByLabel("Quiet hours start")).toHaveValue("21:30");
  await expect(page.getByRole("status")).toHaveText("Notification settings saved");

  await page.reload();
  await page.locator(".context nav").getByRole("button", { name: "Events" }).click();
  await expect(page.getByRole("checkbox", { name: "Enable quiet hours" })).toBeChecked();
  await expect(page.getByLabel("Quiet hours start")).toHaveValue("21:30");
});

test("read receipt changes only after the recipient opens the message", async ({ browser }) => {
  const unique = Date.now();
  const recipientEmail = `recipient-${unique}@example.com`;
  const senderContext = await browser.newContext();
  const recipientContext = await browser.newContext();
  const sender = await senderContext.newPage();
  const recipient = await recipientContext.newPage();

  try {
    await register(recipient, "Recipient", recipientEmail);
    await register(sender, "Sender", `sender-${unique}@example.com`);
    await createRoom(sender, "Receipt Room");

    await sender.getByRole("button", { name: "Invite people" }).click();
    await sender.getByPlaceholder("Their email").fill(recipientEmail);
    await sender.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl=await sender.locator('text=/\\?invite=/').first().textContent();
    expect(inviteUrl).toBeTruthy();
    await recipient.goto(inviteUrl!);
    await expect(recipient.locator("header").getByText("Receipt Room")).toBeVisible();
    await sender.getByRole("button", { name: "×" }).click();

    await sender.getByPlaceholder(/Share a thought/).fill("Please read this update");
    await sender.getByRole("button", { name: "Send", exact: true }).click();
    const senderArticle = sender.getByText("Please read this update", { exact: true }).locator("xpath=ancestor::article");
    await expect(senderArticle.locator('[title="Sent"]')).toBeVisible();

    await recipient.reload();
    await expect(recipient.getByText("Please read this update", { exact: true })).toBeVisible();
    await expect(senderArticle.locator('[title="Seen"]')).toBeVisible({ timeout: 10_000 });
  } finally {
    await senderContext.close();
    await recipientContext.close();
  }
});

test("saved and pinned messages survive reload and appear in Highlights at 390px (round 171)", async ({ browser }) => {
  // Round 171: the desktop reload-survival flow re-checked at 390px.
  // Same adaptations as round 170: mobile-safe registration and the
  // sidebar "New room" entry (the welcome "Create empty room" button
  // is hidden below 850px).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights Narrow User");
    await page.getByPlaceholder("Email").fill(`highlights-narrow-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Family Narrow Highlights");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Family Narrow Highlights")).toBeVisible();
    const composer = page.getByPlaceholder(/Share a thought/);

    await composer.fill("Save grandma's recipe");
    await page.getByRole("button", { name: "Send" }).click();
    const savedArticle = page.getByText("Save grandma's recipe", { exact: true }).locator("xpath=ancestor::article");
    await savedArticle.hover();
    await savedArticle.getByRole("button", { name: "More actions" }).click();
    await savedArticle.getByRole("button", { name: "Save message" }).click();

    await composer.fill("Pin the dinner address");
    await page.getByRole("button", { name: "Send" }).click();
    const pinnedArticle = page.getByText("Pin the dinner address", { exact: true }).locator("xpath=ancestor::article");
    await pinnedArticle.hover();
    await pinnedArticle.getByRole("button", { name: "More actions" }).click();
    await pinnedArticle.getByRole("button", { name: "Pin message" }).click();

    await page.reload();
    await expect(page.locator("header").getByText("Family Narrow Highlights")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const highlights = page.locator(".floating-panel");
    await expect(highlights.getByText("Save grandma's recipe", { exact: true })).toBeVisible();
    await expect(highlights.getByText("Pin the dinner address", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("read receipt changes only after the recipient opens the message at 390px (round 172)", async ({ browser }) => {
  // Round 172: the desktop read-receipt flow re-checked with the
  // recipient on an iPhone 15. The sender stays on desktop; the
  // recipient opens the room on a phone, and the sender's article
  // must flip from Sent to Seen only after the recipient's page
  // loads the message in view.
  test.setTimeout(180_000);
  const unique = Date.now();
  const recipientEmail = `recipient-narrow-${unique}@example.com`;
  const senderContext = await browser.newContext();
  const recipientContext = await browser.newContext({ ...devices["iPhone 15"] });
  const sender = await senderContext.newPage();
  const recipient = await recipientContext.newPage();
  try {
    await sender.setViewportSize({ width: 1280, height: 800 });
    // The file's register() waits for the welcome hero, hidden at
    // phone widths — the recipient registers with the mobile-safe
    // landing signal instead.
    await recipient.goto("/");
    await recipient.getByRole("button", { name: "Need an account? Register" }).click();
    await recipient.getByPlaceholder("Display name").fill("Recipient");
    await recipient.getByPlaceholder("Email").fill(recipientEmail);
    await recipient.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await recipient.getByRole("checkbox").check();
    await recipient.getByRole("button", { name: "Create account" }).click();
    await expect(recipient.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(sender, "Sender", `sender-narrow-${unique}@example.com`);
    await sender.locator("aside").getByRole("button", { name: /New room/ }).click();
    await sender.getByPlaceholder("Room name").fill("Receipt Narrow Room");
    await sender.getByRole("button", { name: "Create", exact: true }).click();
    await expect(sender.locator("header").getByText("Receipt Narrow Room")).toBeVisible();
    await sender.getByRole("button", { name: "Invite people" }).click();
    await sender.getByPlaceholder("Their email").fill(recipientEmail);
    await sender.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await sender.locator('text=/\\?invite=/').first().textContent();
    expect(inviteUrl).toBeTruthy();
    await recipient.goto(inviteUrl!);
    await expect(recipient.locator("header").getByText("Receipt Narrow Room")).toBeVisible();
    await sender.getByRole("button", { name: "×" }).click();
    await sender.getByPlaceholder(/Share a thought/).fill("Please read this update");
    await sender.getByRole("button", { name: "Send", exact: true }).click();
    const senderArticle = sender.getByText("Please read this update", { exact: true }).locator("xpath=ancestor::article");
    await expect(senderArticle.locator('[title="Sent"]')).toBeVisible();
    await recipient.reload();
    await expect(recipient.getByText("Please read this update", { exact: true })).toBeVisible();
    await expect(senderArticle.locator('[title="Seen"]')).toBeVisible({ timeout: 10_000 });
  } finally {
    await senderContext.close();
    await recipientContext.close();
  }
});

test("room actions are grouped and quiet hours persist at 390px (round 177)", async ({ browser }) => {
  // Round 177: the desktop grouped-actions + quiet-hours flow
  // re-checked at 390px. At phone widths the drawer starts closed,
  // so the Events tab is reached via "Room info" first, and the
  // quiet-hours input must fit inside the 361px drawer.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Quiet Narrow");
    await page.getByPlaceholder("Email").fill(`quiet-narrow-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Quiet Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Quiet Narrow Room")).toBeVisible();

    await page.getByRole("button", { name: "More room actions" }).click();
    await expect(page.getByRole("button", { name: "Summarize room" })).toHaveCount(0);
    const digestBtn = page.getByRole("button", { name: "Today digest" });
    await expect(digestBtn).toBeVisible();
    const digestBox = await digestBtn.boundingBox();
    expect(digestBox, "digest menu item box").toBeTruthy();
    expect(digestBox!.x + digestBox!.width, "digest menu item right edge").toBeLessThanOrEqual(393);
    // The menu must close when its own ⋯ toggle is tapped again: at
    // 390px the fixed top-20 menu used to cover the toggle (round 177
    // P2), so the second tap fired a menu item instead of closing.
    await page.getByRole("button", { name: "More room actions" }).click();
    await expect(page.getByRole("button", { name: "Today digest" })).toHaveCount(0);

    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events" }).click();
    await page.getByRole("checkbox", { name: "Enable quiet hours" }).check();
    await expect(page.getByLabel("Quiet hours start")).toHaveValue("22:00");
    const startInput = page.getByLabel("Quiet hours start");
    const startBox = await startInput.boundingBox();
    expect(startBox, "quiet hours start box").toBeTruthy();
    expect(startBox!.x + startBox!.width, "quiet hours start right edge").toBeLessThanOrEqual(393);
    await startInput.fill("21:30");
    await expect(page.getByLabel("Quiet hours start")).toHaveValue("21:30");
    await expect(page.getByRole("status")).toHaveText("Notification settings saved");

    await page.reload();
    await expect(page.locator("header").getByText("Quiet Narrow Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Events" }).click();
    await expect(page.getByRole("checkbox", { name: "Enable quiet hours" })).toBeChecked();
    await expect(page.getByLabel("Quiet hours start")).toHaveValue("21:30");
  } finally {
    await ctx.close();
  }
});

test("read receipt changes only after the recipient opens the message at 320px (round 193)", async ({ browser }) => {
  // Round 193: the round-172 read-receipt flow re-checked with the
  // recipient on a 320px viewport. The sender stays on desktop; the
  // recipient opens the room on a phone, and the sender's article
  // must flip from Sent to Seen only after the recipient's page
  // loads the message in view.
  test.setTimeout(180_000);
  const unique = Date.now();
  const recipientEmail = `recipient-320-${unique}@example.com`;
  const senderContext = await browser.newContext();
  const recipientContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const sender = await senderContext.newPage();
  const recipient = await recipientContext.newPage();
  try {
    await sender.setViewportSize({ width: 1280, height: 800 });
    await recipient.goto("/");
    await recipient.getByRole("button", { name: "Need an account? Register" }).click();
    await recipient.getByPlaceholder("Display name").fill("Recipient");
    await recipient.getByPlaceholder("Email").fill(recipientEmail);
    await recipient.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await recipient.getByRole("checkbox").check();
    await recipient.getByRole("button", { name: "Create account" }).click();
    await expect(recipient.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(sender, "Sender", `sender-320-${unique}@example.com`);
    await sender.locator("aside").getByRole("button", { name: /New room/ }).click();
    await sender.getByPlaceholder("Room name").fill("Receipt 320 Room");
    await sender.getByRole("button", { name: "Create", exact: true }).click();
    await expect(sender.locator("header").getByText("Receipt 320 Room")).toBeVisible();
    await sender.getByRole("button", { name: "Invite people" }).click();
    await sender.getByPlaceholder("Their email").fill(recipientEmail);
    await sender.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await sender.locator('text=/\\?invite=/').first().textContent();
    expect(inviteUrl).toBeTruthy();
    await recipient.goto(inviteUrl!);
    await expect(recipient.locator("header").getByText("Receipt 320 Room")).toBeVisible();
    await sender.getByRole("button", { name: "×" }).click();
    await sender.getByPlaceholder(/Share a thought/).fill("Please read this update");
    await sender.getByRole("button", { name: "Send", exact: true }).click();
    const senderArticle = sender.getByText("Please read this update", { exact: true }).locator("xpath=ancestor::article");
    await expect(senderArticle.locator('[title="Sent"]')).toBeVisible();
    await recipient.reload();
    await expect(recipient.getByText("Please read this update", { exact: true })).toBeVisible();
    await expect(senderArticle.locator('[title="Seen"]')).toBeVisible({ timeout: 10_000 });
  } finally {
    await senderContext.close();
    await recipientContext.close();
  }
});

test("saved and pinned messages survive reload and appear in Highlights at 320px (round 194)", async ({ browser }) => {
  // Round 194: the round-171 reload-survival flow re-checked at
  // 320px. Same adaptations: mobile-safe registration and the
  // sidebar "New room" entry.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights 320 User");
    await page.getByPlaceholder("Email").fill(`highlights-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Family 320 Highlights");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Family 320 Highlights")).toBeVisible();
    const composer = page.getByPlaceholder(/Share a thought/);

    await composer.fill("Save grandma's recipe");
    await page.getByRole("button", { name: "Send" }).click();
    const savedArticle = page.getByText("Save grandma's recipe", { exact: true }).locator("xpath=ancestor::article");
    await savedArticle.hover();
    await savedArticle.getByRole("button", { name: "More actions" }).click();
    await savedArticle.getByRole("button", { name: "Save message" }).click();

    await composer.fill("Pin the dinner address");
    await page.getByRole("button", { name: "Send" }).click();
    const pinnedArticle = page.getByText("Pin the dinner address", { exact: true }).locator("xpath=ancestor::article");
    await pinnedArticle.hover();
    await pinnedArticle.getByRole("button", { name: "More actions" }).click();
    await pinnedArticle.getByRole("button", { name: "Pin message" }).click();

    await page.reload();
    await expect(page.locator("header").getByText("Family 320 Highlights")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const highlights = page.locator(".floating-panel");
    await expect(highlights.getByText("Save grandma's recipe", { exact: true })).toBeVisible();
    await expect(highlights.getByText("Pin the dinner address", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("the room menu clears its toggle at 768px and 1024px (round 199)", async ({ browser }) => {
  // Round 199: the round-177 fix moved .room-more-menu below the
  // header in three bands (≤480px top 232px, 481–850px top 180px,
  // 851–1207px top 132px), but only the ≤480px band was probed.
  // At 768px and 1024px the header wraps taller, so the same
  // overlap defect would hide the ⋯ toggle under its own menu.
  // For each band: the menu top must sit at or below the toggle
  // bottom, and tapping ⋯ again must close the menu.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu Bands User");
    await page.getByPlaceholder("Email").fill(`menu-bands-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Create empty room" }).click();
    await page.getByPlaceholder("Room name").fill("Menu Bands Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu Bands Room")).toBeVisible();
    for (const width of [768, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(500);
      const toggle = page.getByRole("button", { name: "More room actions" });
      await toggle.scrollIntoViewIfNeeded();
      await toggle.click();
      const digestBtn = page.getByRole("button", { name: "Today digest" });
      await expect(digestBtn).toBeVisible();
      const geo = await page.evaluate(() => {
        const t = document.querySelector('button[aria-label="More room actions"]')!.getBoundingClientRect();
        const m = document.querySelector(".room-more-menu")!.getBoundingClientRect();
        return { toggleBottom: Math.round(t.bottom), menuTop: Math.round(m.top) };
      });
      expect(geo.menuTop, `menu top clears toggle bottom at ${width}px`).toBeGreaterThanOrEqual(geo.toggleBottom);
      await toggle.click();
      await expect(page.getByRole("button", { name: "Today digest" })).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
});

test("the room menu toggle still closes the menu at desktop width (round 205)", async ({ browser }) => {
  // Round 205: regression check for the round-177 fix — the
  // .room-more-menu media queries only apply at ≤1207px, so the
  // desktop (≥1208px) menu must be untouched: it opens below the
  // one-row header at top 80px and the ⋯ toggle still closes it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu Desktop User");
    await page.getByPlaceholder("Email").fill(`menu-desktop-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Create empty room" }).click();
    await page.getByPlaceholder("Room name").fill("Menu Desktop Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu Desktop Room")).toBeVisible();
    const toggle = page.getByRole("button", { name: "More room actions" });
    await toggle.click();
    const digestBtn = page.getByRole("button", { name: "Today digest" });
    await expect(digestBtn).toBeVisible();
    // At desktop the header wraps to two rows with the drawer open,
    // so the menu top (80px) sits above the toggle bottom — but the
    // menu hangs over the drawer, far right of the toggle: what
    // matters is that the two rectangles do not intersect.
    const geo = await page.evaluate(() => {
      const t = document.querySelector('button[aria-label="More room actions"]')!.getBoundingClientRect();
      const m = document.querySelector(".room-more-menu")!.getBoundingClientRect();
      const overlap =
        t.left < m.right && m.left < t.right && t.top < m.bottom && m.top < t.bottom;
      return { overlap };
    });
    expect(geo.overlap, "menu does not cover its toggle at desktop").toBe(false);
    await toggle.click();
    await expect(page.getByRole("button", { name: "Today digest" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("the room menu clears its toggle at the 1207/1208px band edge (round 210)", async ({ browser }) => {
  // Round 210: the .room-more-menu 851–1207px band ends at 1207px;
  // at 1208px the media query no longer applies and the menu snaps
  // back to top 80px — and 1208px is also the drawer threshold
  // (the drawer starts open at ≥1208px). Both sides of the edge
  // must keep the menu off its ⋯ toggle, and the toggle must close
  // the menu.
  // Round 424: round 289 removed the 1207px cap — the 132px band
  // now applies at all widths ≥851px, so the menu top is 132 on
  // both sides of the edge (the same update round 289 made to the
  // notifications/highlights band-edge tests). The overlap
  // assertion below is the real safety property; the top value
  // pins the band rule.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu Edge User");
    await page.getByPlaceholder("Email").fill(`menu-edge-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Create empty room" }).click();
    await page.getByPlaceholder("Room name").fill("Menu Edge Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu Edge Room")).toBeVisible();
    for (const [width, expectedTop] of [[1207, 132], [1208, 132]] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(500);
      const toggle = page.getByRole("button", { name: "More room actions" });
      await toggle.scrollIntoViewIfNeeded();
      await toggle.click();
      const digestBtn = page.getByRole("button", { name: "Today digest" });
      await expect(digestBtn).toBeVisible();
      const geo = await page.evaluate(() => {
        const t = document.querySelector('button[aria-label="More room actions"]')!.getBoundingClientRect();
        const m = document.querySelector(".room-more-menu")!.getBoundingClientRect();
        const overlap =
          t.left < m.right && m.left < t.right && t.top < m.bottom && m.top < t.bottom;
        return { overlap, menuTop: Math.round(m.top) };
      });
      expect(geo.overlap, `menu does not cover its toggle at ${width}px`).toBe(false);
      expect(geo.menuTop, `menu top at ${width}px`).toBe(expectedTop);
      await toggle.click();
      await expect(page.getByRole("button", { name: "Today digest" })).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
});

test("the room menu clears its toggle at the 480/481px band edge (round 211)", async ({ browser }) => {
  // Round 211: the .room-more-menu ≤480px band ends at 480px (top
  // 232px); at 481px the 481–850px band takes over (top 180px).
  // The header is two rows at both widths, so both tops must keep
  // the menu off its ⋯ toggle, and the toggle must close the menu.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu Edge 480 User");
    await page.getByPlaceholder("Email").fill(`menu-edge480-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Menu Edge 480 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu Edge 480 Room")).toBeVisible();
    for (const [width, expectedTop] of [[480, 232], [481, 180]] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(500);
      const toggle = page.getByRole("button", { name: "More room actions" });
      await toggle.scrollIntoViewIfNeeded();
      await toggle.click();
      const digestBtn = page.getByRole("button", { name: "Today digest" });
      await expect(digestBtn).toBeVisible();
      const geo = await page.evaluate(() => {
        const t = document.querySelector('button[aria-label="More room actions"]')!.getBoundingClientRect();
        const m = document.querySelector(".room-more-menu")!.getBoundingClientRect();
        const overlap =
          t.left < m.right && m.left < t.right && t.top < m.bottom && m.top < t.bottom;
        return { overlap, menuTop: Math.round(m.top) };
      });
      expect(geo.overlap, `menu does not cover its toggle at ${width}px`).toBe(false);
      expect(geo.menuTop, `menu top at ${width}px`).toBe(expectedTop);
      await toggle.click();
      await expect(page.getByRole("button", { name: "Today digest" })).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
});

test("the room menu clears its toggle at the 850/851px band edge (round 212)", async ({ browser }) => {
  // Round 212: the .room-more-menu 481–850px band ends at 850px
  // (top 180px); at 851px the 851–1207px band takes over (top
  // 132px). Both tops must keep the menu off its ⋯ toggle, and the
  // toggle must close the menu.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu Edge 850 User");
    await page.getByPlaceholder("Email").fill(`menu-edge850-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Menu Edge 850 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu Edge 850 Room")).toBeVisible();
    for (const [width, expectedTop] of [[850, 180], [851, 132]] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(500);
      const toggle = page.getByRole("button", { name: "More room actions" });
      await toggle.scrollIntoViewIfNeeded();
      await toggle.click();
      const digestBtn = page.getByRole("button", { name: "Today digest" });
      await expect(digestBtn).toBeVisible();
      const geo = await page.evaluate(() => {
        const t = document.querySelector('button[aria-label="More room actions"]')!.getBoundingClientRect();
        const m = document.querySelector(".room-more-menu")!.getBoundingClientRect();
        const overlap =
          t.left < m.right && m.left < t.right && t.top < m.bottom && m.top < t.bottom;
        return { overlap, menuTop: Math.round(m.top) };
      });
      expect(geo.overlap, `menu does not cover its toggle at ${width}px`).toBe(false);
      expect(geo.menuTop, `menu top at ${width}px`).toBe(expectedTop);
      await toggle.click();
      await expect(page.getByRole("button", { name: "Today digest" })).toHaveCount(0);
    }
  } finally {
    await ctx.close();
  }
});

test("the room menu clears its toggle at 1207px after the drawer closes (round 228)", async ({ browser }) => {
  // Round 228: rounds 199/210 checked the .room-more-menu bands with
  // the drawer closed (1207px) or auto-open (1208px), but 1207px with
  // the drawer manually opened was never probed. The first version of
  // this test clicked ⋯ with the drawer open and hung for the full
  // 180s: the trace proves the open drawer (a fixed overlay below
  // 1208px, `inset: 0 0 0 auto`, 380px wide) covers the ⋯ toggle
  // (x 841-885, y 83-117) — `<div class="p-4">` inside
  // `aside.context` intercepts pointer events at the toggle center.
  // That is the documented overlay design, not a bug: page.tsx
  // (lines 164-168) and globals.css (851-1207px band comment) both
  // say the drawer overlays the thread below 1208px, and it only
  // opens by default where it does not cover the thread. The real
  // user flow is: close the drawer, then use ⋯. So this test asserts
  // the overlay covers the toggle while open, closes the drawer via
  // its own Collapse button, and then checks the menu clears the
  // toggle and closes on a second click.
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Menu Drawer User");
    await page.getByPlaceholder("Email").fill(`menu-drawer-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Create empty room" }).click();
    await page.getByPlaceholder("Room name").fill("Menu Drawer Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Menu Drawer Room")).toBeVisible();
    await page.setViewportSize({ width: 1207, height: 800 });
    await page.waitForTimeout(500);
    // The drawer starts closed at 1207px (threshold is >1207): open
    // it via Room info, the round-174 toggle rule.
    await expect(page.locator(".context")).toHaveCount(0);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    // While the overlay drawer is open it covers the ⋯ toggle: the
    // element at the toggle center sits inside aside.context.
    const covered = await page.evaluate(() => {
      const t = document.querySelector('button[aria-label="More room actions"]')!.getBoundingClientRect();
      const el = document.elementFromPoint(t.x + t.width / 2, t.y + t.height / 2);
      return !!el?.closest("aside.context");
    });
    expect(covered, "open overlay drawer covers the toggle at 1207px").toBe(true);
    // Close the drawer via its own button, then the ⋯ menu must
    // clear its toggle (top 132px, 851-1207px band) and close.
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(page.locator(".context")).toHaveCount(0);
    const toggle = page.getByRole("button", { name: "More room actions" });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click({ timeout: 15000 });
    const digestBtn = page.getByRole("button", { name: "Today digest" });
    await expect(digestBtn).toBeVisible();
    const geo = await page.evaluate(() => {
      const t = document.querySelector('button[aria-label="More room actions"]')!.getBoundingClientRect();
      const m = document.querySelector(".room-more-menu")!.getBoundingClientRect();
      const overlap =
        t.left < m.right && m.left < t.right && t.top < m.bottom && m.top < t.bottom;
      return { overlap, menuTop: Math.round(m.top), toggleBottom: Math.round(t.bottom) };
    });
    expect(geo.overlap, "menu does not cover its toggle at 1207px after drawer closes").toBe(false);
    expect(geo.menuTop, "menu top at 1207px after drawer closes").toBe(132);
    await toggle.click({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Today digest" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("saved and pinned messages survive reload and appear in Highlights on iPhone 14 (round 245)", async ({ browser }) => {
  // Round 245: the round-171/194 reload-survival flow re-checked on
  // the iPhone 14 device profile (390x844, touch + mobile UA + DSF
  // 3). Same adaptations: mobile-safe registration and the sidebar
  // "New room" entry.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights iPhone 14 User");
    await page.getByPlaceholder("Email").fill(`highlights-iphone14-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Family iPhone 14 Highlights");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Family iPhone 14 Highlights")).toBeVisible();
    const composer = page.getByPlaceholder(/Share a thought/);

    await composer.fill("Save grandma's recipe");
    await page.getByRole("button", { name: "Send" }).click();
    const savedArticle = page.getByText("Save grandma's recipe", { exact: true }).locator("xpath=ancestor::article");
    await savedArticle.hover();
    await savedArticle.getByRole("button", { name: "More actions" }).click();
    await savedArticle.getByRole("button", { name: "Save message" }).click();

    await composer.fill("Pin the dinner address");
    await page.getByRole("button", { name: "Send" }).click();
    const pinnedArticle = page.getByText("Pin the dinner address", { exact: true }).locator("xpath=ancestor::article");
    await pinnedArticle.hover();
    await pinnedArticle.getByRole("button", { name: "More actions" }).click();
    await pinnedArticle.getByRole("button", { name: "Pin message" }).click();

    await page.reload();
    await expect(page.locator("header").getByText("Family iPhone 14 Highlights")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const highlights = page.locator(".floating-panel");
    await expect(highlights.getByText("Save grandma's recipe", { exact: true })).toBeVisible();
    await expect(highlights.getByText("Pin the dinner address", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("read receipt changes only after the recipient opens the message on Pixel 6a (round 246)", async ({ browser }) => {
  // Round 246: the round-172/193 read-receipt flow re-checked with
  // the recipient on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.625). The sender stays on desktop; the
  // recipient opens the room on a phone, and the sender's article
  // must flip from Sent to Seen only after the recipient's page
  // loads the message in view.
  test.setTimeout(180_000);
  const unique = Date.now();
  const recipientEmail = `recipient-p6a-${unique}@example.com`;
  const senderContext = await browser.newContext();
  const recipientContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const sender = await senderContext.newPage();
  const recipient = await recipientContext.newPage();
  try {
    await sender.setViewportSize({ width: 1280, height: 800 });
    await recipient.goto("/");
    await recipient.getByRole("button", { name: "Need an account? Register" }).click();
    await recipient.getByPlaceholder("Display name").fill("Recipient");
    await recipient.getByPlaceholder("Email").fill(recipientEmail);
    await recipient.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await recipient.getByRole("checkbox").check();
    await recipient.getByRole("button", { name: "Create account" }).click();
    await expect(recipient.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await register(sender, "Sender", `sender-p6a-${unique}@example.com`);
    await sender.locator("aside").getByRole("button", { name: /New room/ }).click();
    await sender.getByPlaceholder("Room name").fill("Receipt P6a Room");
    await sender.getByRole("button", { name: "Create", exact: true }).click();
    await expect(sender.locator("header").getByText("Receipt P6a Room")).toBeVisible();
    await sender.getByRole("button", { name: "Invite people" }).click();
    await sender.getByPlaceholder("Their email").fill(recipientEmail);
    await sender.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await sender.locator('text=/\\?invite=/').first().textContent();
    expect(inviteUrl).toBeTruthy();
    await recipient.goto(inviteUrl!);
    await expect(recipient.locator("header").getByText("Receipt P6a Room")).toBeVisible();
    await sender.getByRole("button", { name: "×" }).click();
    await sender.getByPlaceholder(/Share a thought/).fill("Please read this update");
    await sender.getByRole("button", { name: "Send", exact: true }).click();
    const senderArticle = sender.getByText("Please read this update", { exact: true }).locator("xpath=ancestor::article");
    await expect(senderArticle.locator('[title="Sent"]')).toBeVisible();
    await recipient.reload();
    await expect(recipient.getByText("Please read this update", { exact: true })).toBeVisible();
    await expect(senderArticle.locator('[title="Seen"]')).toBeVisible({ timeout: 10_000 });
  } finally {
    await senderContext.close();
    await recipientContext.close();
  }
});

test("saved and pinned messages survive reload and appear in Highlights on Galaxy S24 (round 424)", async ({ browser }) => {
  // Round 424: the round-171 saved+pinned flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3 — the narrowest real device). Save one
  // message and pin another via the article ⋯ menu, reload, open
  // the Highlights panel — both must still be listed there.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights S24 User");
    await page.getByPlaceholder("Email").fill(`highlights-s24-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Family S24 Highlights");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Family S24 Highlights")).toBeVisible();
    const composer = page.getByPlaceholder(/Share a thought/);

    await composer.fill("Save grandma's recipe");
    await page.getByRole("button", { name: "Send" }).click();
    const savedArticle = page.getByText("Save grandma's recipe", { exact: true }).locator("xpath=ancestor::article");
    await savedArticle.hover();
    await savedArticle.getByRole("button", { name: "More actions" }).click();
    await savedArticle.getByRole("button", { name: "Save message" }).click();

    await composer.fill("Pin the dinner address");
    await page.getByRole("button", { name: "Send" }).click();
    const pinnedArticle = page.getByText("Pin the dinner address", { exact: true }).locator("xpath=ancestor::article");
    await pinnedArticle.hover();
    await pinnedArticle.getByRole("button", { name: "More actions" }).click();
    await pinnedArticle.getByRole("button", { name: "Pin message" }).click();

    await page.reload();
    await expect(page.locator("header").getByText("Family S24 Highlights")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const highlights = page.locator(".floating-panel");
    await expect(highlights.getByText("Save grandma's recipe", { exact: true })).toBeVisible();
    await expect(highlights.getByText("Pin the dinner address", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("saved and pinned messages survive reload and appear in Highlights on iPhone SE (round 425)", async ({ browser }) => {
  // Round 425: the round-171 saved+pinned flow (iPhone 15) and
  // round 424 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). Save one
  // message and pin another via the article ⋯ menu, reload, open
  // the Highlights panel — both must still be listed there.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights SE User");
    await page.getByPlaceholder("Email").fill(`highlights-se-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Family SE Highlights");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Family SE Highlights")).toBeVisible();
    const composer = page.getByPlaceholder(/Share a thought/);

    await composer.fill("Save grandma's recipe");
    await page.getByRole("button", { name: "Send" }).click();
    const savedArticle = page.getByText("Save grandma's recipe", { exact: true }).locator("xpath=ancestor::article");
    await savedArticle.hover();
    await savedArticle.getByRole("button", { name: "More actions" }).click();
    await savedArticle.getByRole("button", { name: "Save message" }).click();

    await composer.fill("Pin the dinner address");
    await page.getByRole("button", { name: "Send" }).click();
    const pinnedArticle = page.getByText("Pin the dinner address", { exact: true }).locator("xpath=ancestor::article");
    await pinnedArticle.hover();
    await pinnedArticle.getByRole("button", { name: "More actions" }).click();
    await pinnedArticle.getByRole("button", { name: "Pin message" }).click();

    await page.reload();
    await expect(page.locator("header").getByText("Family SE Highlights")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const highlights = page.locator(".floating-panel");
    await expect(highlights.getByText("Save grandma's recipe", { exact: true })).toBeVisible();
    await expect(highlights.getByText("Pin the dinner address", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("saved and pinned messages survive reload and appear in Highlights on Pixel 6a (round 426)", async ({ browser }) => {
  // Round 426: the round-171 saved+pinned flow (iPhone 15),
  // round 424 (Galaxy S24) and round 425 (iPhone SE) re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). Save one message and pin another via the article
  // ⋯ menu, reload, open the Highlights panel — both must still
  // be listed there.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights 6a User");
    await page.getByPlaceholder("Email").fill(`highlights-6a-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Family 6a Highlights");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Family 6a Highlights")).toBeVisible();
    const composer = page.getByPlaceholder(/Share a thought/);

    await composer.fill("Save grandma's recipe");
    await page.getByRole("button", { name: "Send" }).click();
    const savedArticle = page.getByText("Save grandma's recipe", { exact: true }).locator("xpath=ancestor::article");
    await savedArticle.hover();
    await savedArticle.getByRole("button", { name: "More actions" }).click();
    await savedArticle.getByRole("button", { name: "Save message" }).click();

    await composer.fill("Pin the dinner address");
    await page.getByRole("button", { name: "Send" }).click();
    const pinnedArticle = page.getByText("Pin the dinner address", { exact: true }).locator("xpath=ancestor::article");
    await pinnedArticle.hover();
    await pinnedArticle.getByRole("button", { name: "More actions" }).click();
    await pinnedArticle.getByRole("button", { name: "Pin message" }).click();

    await page.reload();
    await expect(page.locator("header").getByText("Family 6a Highlights")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const highlights = page.locator(".floating-panel");
    await expect(highlights.getByText("Save grandma's recipe", { exact: true })).toBeVisible();
    await expect(highlights.getByText("Pin the dinner address", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("saved and pinned messages survive reload and appear in Highlights on Pixel 6 (round 427)", async ({ browser }) => {
  // Round 427: the round-171 saved+pinned flow (iPhone 15),
  // round 424 (Galaxy S24), round 425 (iPhone SE) and round 426
  // (Pixel 6a) re-checked on the Pixel 6 device profile
  // (412x915, touch + mobile UA + DSF 2.625). Save one message
  // and pin another via the article ⋯ menu, reload, open the
  // Highlights panel — both must still be listed there. This
  // completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Highlights 6 User");
    await page.getByPlaceholder("Email").fill(`highlights-6-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Family 6 Highlights");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Family 6 Highlights")).toBeVisible();
    const composer = page.getByPlaceholder(/Share a thought/);

    await composer.fill("Save grandma's recipe");
    await page.getByRole("button", { name: "Send" }).click();
    const savedArticle = page.getByText("Save grandma's recipe", { exact: true }).locator("xpath=ancestor::article");
    await savedArticle.hover();
    await savedArticle.getByRole("button", { name: "More actions" }).click();
    await savedArticle.getByRole("button", { name: "Save message" }).click();

    await composer.fill("Pin the dinner address");
    await page.getByRole("button", { name: "Send" }).click();
    const pinnedArticle = page.getByText("Pin the dinner address", { exact: true }).locator("xpath=ancestor::article");
    await pinnedArticle.hover();
    await pinnedArticle.getByRole("button", { name: "More actions" }).click();
    await pinnedArticle.getByRole("button", { name: "Pin message" }).click();

    await page.reload();
    await expect(page.locator("header").getByText("Family 6 Highlights")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "More room actions" }).click();
    await page.getByRole("button", { name: "Highlights", exact: true }).click();
    const highlights = page.locator(".floating-panel");
    await expect(highlights.getByText("Save grandma's recipe", { exact: true })).toBeVisible();
    await expect(highlights.getByText("Pin the dinner address", { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});
