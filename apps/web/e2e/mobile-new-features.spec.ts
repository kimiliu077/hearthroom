import { devices, expect, test, type Page } from "@playwright/test";

// New features at phone width (round 46): the round 37–43
// specs all ran at 1280px, but testing is phone-first. Drawer
// features re-checked on an iPhone 15 (390px): the member-role select,
// the quiet-hours switch, and (round 47) the Add-helper Modal — the
// other Modal user besides the invite dialog fixed in round 46.
// The drawer starts closed below 1208px, so it is opened with the
// header "Room info" button first.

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
  // signal is the sidebar's "New room" button (layout-header-composer).
  await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: Page, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

async function openDrawer(page: Page) {
  await page.getByRole("button", { name: "Room info" }).click();
  await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
}

test("the member-role select works at 390px (round 46)", async ({ browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Mobile Role Owner", `r46-owner-${unique}@example.com`);
    await createRoom(owner, "Mobile Role Room");
    await register(member, "Mobile Role Member", `r46-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r46-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Mobile Role Room")).toBeVisible({ timeout: 30000 });
    await openDrawer(owner);
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    const panel = owner.locator(".context");
    const row = panel.locator("div.mb-2", { hasText: "● Mobile Role Member" });
    const select = row.locator("select");
    await expect(select).toHaveValue("member");
    await expect(row.locator("small")).toHaveText("Member");
    await select.selectOption("caregiver");
    await expect(row.locator("small")).toHaveText("Caregiver", { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the Add-helper dialog fits at 390px (round 47)", async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Mobile Helper Tester", `r47-helper-${Date.now()}@example.com`);
    await createRoom(page, "Mobile Helper Room");
    // The "Add helper" button lives in the room header's agent strip,
    // not in the drawer: it is the only "Add helper" on the page.
    const addHelper = page.getByRole("button", { name: "Add helper" });
    const dialog = page.locator("div.fixed.inset-0 > div"); // the Modal card, not the full-screen overlay
    const closeBtn = page.getByRole("button", { name: "×" });
    const assertDialogFits = async (label: string) => {
      const box = await dialog.boundingBox();
      expect(box, `${label}: dialog box`).toBeTruthy();
      expect(box!.width, `${label}: dialog width`).toBeLessThanOrEqual(393);
      // Round 48: the Modal card is capped at the viewport height and
      // scrolls internally, so the Create button stays reachable.
      expect(box!.height, `${label}: dialog height`).toBeLessThanOrEqual(659);
      const closeBox = await closeBtn.boundingBox();
      expect(closeBox, `${label}: close button box`).toBeTruthy();
      expect(closeBox!.x + closeBox!.width, `${label}: close button right edge`).toBeLessThanOrEqual(393);
    };
    await addHelper.click();
    await expect(page.getByPlaceholder(/Name, e.g. Planner/)).toBeVisible();
    await assertDialogFits("collapsed");
    await closeBtn.click();
    await expect(page.getByPlaceholder(/Name, e.g. Planner/)).toBeHidden();
    // Advanced section: long provider option text + key field.
    await addHelper.click();
    await expect(page.getByPlaceholder(/Name, e.g. Planner/)).toBeVisible();
    await page.getByRole("button", { name: /Advanced settings/ }).click();
    // The "AI source" label has no htmlFor, so assert the select itself.
    await expect(page.locator("select[name='provider']")).toBeVisible();
    await assertDialogFits("advanced");
    await closeBtn.click();
    await expect(page.getByPlaceholder(/Name, e.g. Planner/)).toBeHidden();
  } finally {
    await ctx.close();
  }
});

test("the quiet-hours switch works at 390px (round 46)", async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Mobile Quiet Tester", `r46-quiet-${Date.now()}@example.com`);
    await createRoom(page, "Mobile Quiet Room");
    await openDrawer(page);
    await page.getByRole("button", { name: "Events", exact: true }).click();
    const drawer = page.locator(".context");
    const enable = drawer.getByLabel("Enable quiet hours");
    await expect(enable).not.toBeChecked();
    await enable.check();
    await expect(drawer.getByLabel("Quiet hours start")).toBeVisible();
    await expect(drawer.getByLabel("Quiet hours start")).toHaveValue("22:00");
    await drawer.getByLabel("Quiet hours start").fill("23:00");
    await expect(drawer.getByText("Notification settings saved")).toBeVisible({ timeout: 15000 });
    await page.reload();
    await openDrawer(page);
    await page.getByRole("button", { name: "Events", exact: true }).click();
    const drawer2 = page.locator(".context");
    await expect(drawer2.getByLabel("Enable quiet hours")).toBeChecked();
    await expect(drawer2.getByLabel("Quiet hours start")).toHaveValue("23:00");
  } finally {
    await ctx.close();
  }
});

test("the message and room menus fit at 390px (round 50)", async ({ browser }) => {
  // Round 50: the message menu is absolute right-0 top-full (min-width
  // 10rem) and the room menu is fixed right-4 top-20 w-48. Both must stay
  // inside a 393px viewport. On the last message of a long list the
  // message menu starts below the fold; the list must scroll it into
  // view (the menu hangs below the message inside the scroll area).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Mobile Menu Tester", `r50-menu-${Date.now()}@example.com`);
    await createRoom(page, "Mobile Menu Room");
    for (let i = 1; i <= 10; i++) {
      await page.getByPlaceholder(/Share a thought/).fill(`R50FILLER${i} lorem ipsum dolor sit amet`);
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.locator("article[data-message-id]", { hasText: `R50FILLER${i}` }).first()).toBeVisible({ timeout: 15000 });
    }
    await page.getByPlaceholder(/Share a thought/).fill("R50MENU hello");
    await page.getByRole("button", { name: "Send" }).click();
    const article = page.locator("article[data-message-id]", { hasText: "R50MENU hello" }).first();
    await expect(article).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    const menu = page.locator("[role='menu']");
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box, "message menu box").toBeTruthy();
    expect(box!.x, "message menu left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "message menu right").toBeLessThanOrEqual(viewport.width);
    if (box!.y + box!.height > viewport.height) {
      await menu.evaluate((el) => el.scrollIntoView({ block: "end" }));
      const box2 = await menu.boundingBox();
      expect(box2!.y + box2!.height, "message menu bottom after scroll").toBeLessThanOrEqual(viewport.height);
    }
    // Every item must be clickable: Save toggles and closes the menu.
    await menu.getByRole("button", { name: /Save message/ }).click();
    await expect(menu).toBeHidden();
    await page.getByRole("button", { name: "More room actions" }).click();
    const roomMenu = page.locator(".room-more-menu");
    await expect(roomMenu).toBeVisible();
    const roomBox = await roomMenu.boundingBox();
    expect(roomBox, "room menu box").toBeTruthy();
    expect(roomBox!.x, "room menu left").toBeGreaterThanOrEqual(0);
    expect(roomBox!.x + roomBox!.width, "room menu right").toBeLessThanOrEqual(viewport.width);
    expect(roomBox!.y + roomBox!.height, "room menu bottom").toBeLessThanOrEqual(viewport.height);
    await page.keyboard.press("Escape");
    await expect(roomMenu).toBeHidden();
  } finally {
    await ctx.close();
  }
});

test("the invite dialog scrolls with 8 pending invites at 390px (round 51)", async ({ browser }) => {
  // Round 51: the invite dialog went through two fixes — round 46
  // (grid-cols-1 + pending-row truncate) and round 48 (card max-height
  // + internal scroll). With 8 pending invites the card must stay
  // within the viewport, scroll internally, and keep its close button
  // reachable. Pending invites need no accept: 8 fresh emails suffice.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Mobile Invite Tester", `r51-invite-${unique}@example.com`);
    await createRoom(page, "Mobile Invite Room");
    await page.getByRole("button", { name: "Invite people" }).click();
    const dialog = page.locator("div.fixed.inset-0");
    await expect(page.getByPlaceholder("Their email")).toBeVisible();
    for (let i = 1; i <= 8; i++) {
      const email = `r51-pending-${i}-${unique}@example.com`;
      await page.getByPlaceholder("Their email").fill(email);
      await page.getByRole("button", { name: "Invite", exact: true }).click();
      await expect(dialog.getByText(email)).toBeVisible({ timeout: 15000 });
    }
    const card = page.locator("div.fixed.inset-0 > div");
    const viewport = page.viewportSize()!;
    const box = await card.boundingBox();
    expect(box, "invite dialog card box").toBeTruthy();
    expect(box!.width, "invite dialog card width").toBeLessThanOrEqual(viewport.width);
    expect(box!.height, "invite dialog card height").toBeLessThanOrEqual(viewport.height);
    // The last pending row's Revoke button must be reachable by
    // scrolling the card.
    await card.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const lastRow = dialog.locator("div", { hasText: `r51-pending-8-${unique}@example.com` }).last();
    const lastRevoke = lastRow.getByRole("button", { name: "Revoke" });
    await expect(lastRevoke).toBeVisible();
    const revokeBox = await lastRevoke.boundingBox();
    expect(revokeBox!.y + revokeBox!.height, "last revoke button bottom").toBeLessThanOrEqual(viewport.height);
    await page.getByRole("button", { name: "×" }).click();
    await expect(page.getByPlaceholder("Their email")).toBeHidden();
  } finally {
    await ctx.close();
  }
});

test("the layout fits at 320px (round 52)", async ({ browser }) => {
  // Round 52: the narrowest phone width in the user's test rule. At
  // ≤850px the layout collapses to one column and the drawer becomes a
  // fixed overlay min(92vw, 380px). The header action row is
  // intentionally ONE scrollable row (nowrap + overflow-x, PR #30
  // batch), so buttons past the right edge are reachable by swiping
  // the row — the oracle is scroll-reachability, not initial position.
  // After the round-771 label shortening the row fits at 320px, so
  // overflow itself is not asserted; the per-button loop below is the
  // reachability oracle.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Narrow Tester", `r52-narrow-${Date.now()}@example.com`);
    await createRoom(page, "Narrow Room");
    const viewport = page.viewportSize()!;
    // (No overflow assertion: after the round-771 label shortening
    // the row fits at 320px. The loop below is the oracle.)
    // Highlights is not a bar button since the header-hierarchy
    // round (1293): it lives in the … menu, checked right after
    // the loop so its 320px reachability coverage is kept.
    for (const name of ["Room info", "Invite people", "Search messages", "Add helper", "Notifications", "More room actions"]) {
      const btn = page.getByRole("button", { name, exact: true });
      await btn.scrollIntoViewIfNeeded();
      const b = await btn.boundingBox();
      expect(b, `${name} box`).toBeTruthy();
      expect(b!.x, `${name} left`).toBeGreaterThanOrEqual(0);
      expect(b!.x + b!.width, `${name} right edge after scroll`).toBeLessThanOrEqual(viewport.width);
    }
    await page.getByRole("button", { name: "More room actions" }).click();
    const highlights = page.locator(".room-more-menu").getByRole("button", { name: "Highlights", exact: true });
    await expect(highlights).toBeVisible({ timeout: 15000 });
    const hb = await highlights.boundingBox();
    expect(hb, "Highlights menu item box").toBeTruthy();
    expect(hb!.x, "Highlights menu item left").toBeGreaterThanOrEqual(0);
    expect(hb!.x + hb!.width, "Highlights menu item right edge").toBeLessThanOrEqual(viewport.width);
    await page.getByRole("button", { name: "More room actions" }).click();
    await expect(highlights).toBeHidden();
    await page.getByRole("button", { name: "Room info" }).click();
    const drawer = page.locator(".context");
    await expect(drawer).toBeVisible({ timeout: 15000 });
    const drawerBox = await drawer.boundingBox();
    expect(drawerBox!.width, "drawer width").toBeLessThanOrEqual(viewport.width);
    const drawerOverflow = await drawer.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(drawerOverflow, "drawer horizontal overflow").toBe(0);
    // The drawer closes with its own collapse button, not Escape.
    await page.getByRole("button", { name: "Collapse side panel" }).click();
    await expect(drawer).toBeHidden();
    await page.getByPlaceholder(/Share a thought/).fill("R52NARROW hello");
    const composer = page.locator("form", { has: page.getByPlaceholder(/Share a thought/) });
    const composerBox = await composer.boundingBox();
    expect(composerBox!.x + composerBox!.width, "composer right edge").toBeLessThanOrEqual(viewport.width);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("article[data-message-id]", { hasText: "R52NARROW hello" }).first()).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Invite people" }).click();
    await expect(page.getByPlaceholder("Their email")).toBeVisible();
    const card = page.locator("div.fixed.inset-0 > div");
    const cardBox = await card.boundingBox();
    expect(cardBox!.width, "invite card width").toBeLessThanOrEqual(viewport.width);
    const closeBox = await page.getByRole("button", { name: "×" }).boundingBox();
    expect(closeBox!.x + closeBox!.width, "invite close right edge").toBeLessThanOrEqual(viewport.width);
    await page.getByRole("button", { name: "×" }).click();
    await expect(page.getByPlaceholder("Their email")).toBeHidden();
  } finally {
    await ctx.close();
  }
});

test("a long unbroken message and display name fit at 390px (round 61)", async ({ browser }) => {
  // Round 61: the message body container is min-w-0 flex-1 with
  // break-words, so a 200-char unbroken message should wrap, and an
  // 80-char unbroken display name must not push the ⋯ menu button
  // out of the viewport. Own messages carry no name since the
  // right-alignment round, so the head is time + tick + menu; the
  // long name still stresses the room header and member rows.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    const longName = "N".repeat(80);
    await register(page, longName, `r61-longname-${Date.now()}@example.com`);
    await createRoom(page, "Long Name Room");
    const viewport = page.viewportSize()!;
    const longMessage = "M".repeat(200);
    await page.getByPlaceholder(/Share a thought/).fill(longMessage);
    await page.keyboard.press("Enter");
    const article = page.locator("article[data-message-id]").filter({ hasText: longMessage.slice(0, 20) }).first();
    await expect(article).toBeVisible({ timeout: 15000 });
    const articleBox = await article.boundingBox();
    expect(articleBox, "message article box").toBeTruthy();
    expect(articleBox!.x + articleBox!.width, "article right edge").toBeLessThanOrEqual(viewport.width);
    const bodyBox = await article.locator(".message-body").boundingBox();
    expect(bodyBox, "message body box").toBeTruthy();
    expect(bodyBox!.x + bodyBox!.width, "message body right edge").toBeLessThanOrEqual(viewport.width);
    await expect(article.locator(".msg-head b"), "own message carries no sender name").toHaveCount(0);
    const headBox = await article.locator(".msg-head").boundingBox();
    expect(headBox, "message head box").toBeTruthy();
    expect(headBox!.x, "head left").toBeGreaterThanOrEqual(0);
    expect(headBox!.x + headBox!.width, "message head right edge").toBeLessThanOrEqual(viewport.width);
    const moreBtn = article.getByRole("button", { name: "More actions" });
    const moreBox = await moreBtn.boundingBox();
    expect(moreBox, "more-actions button box").toBeTruthy();
    expect(moreBox!.x + moreBox!.width, "more-actions right edge").toBeLessThanOrEqual(viewport.width);
    await moreBtn.click();
    await expect(article.locator("[role='menu']")).toBeVisible({ timeout: 10000 });
  } finally {
    await ctx.close();
  }
});

test("a member row with a long name fits at 390px (round 62)", async ({ browser }) => {
  // Round 62: the People member row is flex-wrap, so the role select
  // can drop to the next line — but the name Chip is a block div whose
  // min-content is the longest unbroken word. An 80-char unbroken
  // display name must not paint outside the 361px drawer, and the
  // role select must stay reachable.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    const longName = "M".repeat(80);
    await register(owner, "People Owner", `r62-owner-${unique}@example.com`);
    await createRoom(owner, "People Long Name Room");
    await register(member, longName, `r62-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r62-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("People Long Name Room")).toBeVisible({ timeout: 30000 });
    await openDrawer(owner);
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    const viewport = owner.viewportSize()!;
    const panel = owner.locator(".context");
    const chip = panel.getByText(new RegExp(longName.slice(0, 20)));
    await expect(chip).toBeVisible({ timeout: 15000 });
    const chipBox = await chip.boundingBox();
    expect(chipBox, "member chip box").toBeTruthy();
    expect(chipBox!.x, "chip left").toBeGreaterThanOrEqual(0);
    expect(chipBox!.x + chipBox!.width, "member chip right edge").toBeLessThanOrEqual(viewport.width);
    const row = panel.locator("div.mb-2", { hasText: longName.slice(0, 20) });
    const select = row.locator("select");
    const selectBox = await select.boundingBox();
    expect(selectBox, "role select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "role select right edge").toBeLessThanOrEqual(viewport.width);
    await select.selectOption("caregiver");
    await expect(row.locator("small")).toHaveText("Caregiver", { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an agent card with a long name fits at 390px (round 62)", async ({ browser }) => {
  // Round 62: the agent card name is a bare <b> inside a <span> that
  // is a flex item with no min-w-0, next to shrink-0 Edit/Delete
  // buttons — the same shape as the round-59 decision bug. An 80-char
  // unbroken agent name must not push the buttons out of the drawer.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Agent Card Owner", `r62-agent-${Date.now()}@example.com`);
    await createRoom(page, "Agent Card Room");
    const longName = "H".repeat(80);
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill(longName);
    await page.getByPlaceholder("What should this helper help with?").fill("Long name role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await openDrawer(page);
    await page.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    const viewport = page.viewportSize()!;
    const panel = page.locator(".context");
    const nameEl = panel.getByText(new RegExp(longName.slice(0, 20)));
    await expect(nameEl).toBeVisible({ timeout: 15000 });
    const nameBox = await nameEl.boundingBox();
    expect(nameBox, "agent name box").toBeTruthy();
    expect(nameBox!.x, "agent name left").toBeGreaterThanOrEqual(0);
    expect(nameBox!.x + nameBox!.width, "agent name right edge").toBeLessThanOrEqual(viewport.width);
    const card = panel.locator(".rounded-xl", { hasText: longName.slice(0, 20) }).first();
    const editBtn = card.getByRole("button", { name: "Edit", exact: true });
    const editBox = await editBtn.boundingBox();
    expect(editBox, "agent edit button box").toBeTruthy();
    expect(editBox!.x + editBox!.width, "agent edit button right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("long decision and event titles fit at 320px (round 65)", async ({ browser }) => {
  // Round 65: the round 59/60 fixes (min-w-0 break-words on the
  // decision/event title containers) were verified at 390px; at 320px
  // the drawer is only 294px wide. A 60-char unbroken title must still
  // wrap inside the card, not push the badge/buttons out.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Narrow Titles", `r65-narrow-${Date.now()}@example.com`);
    await createRoom(page, "Narrow Titles Room");
    await openDrawer(page);
    const viewport = page.viewportSize()!;
    const panel = page.locator(".context");
    // Decision first.
    await panel.locator("nav").getByRole("button", { name: "Plans", exact: true }).click();
    await expect(page.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    const longDecision = "D".repeat(60);
    await page.getByPlaceholder("What are we planning?").fill(longDecision);
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText(longDecision)).toBeVisible({ timeout: 15000 });
    const decisionBox = await page.getByText(longDecision).boundingBox();
    expect(decisionBox, "decision title box").toBeTruthy();
    expect(decisionBox!.x + decisionBox!.width, "decision title right edge").toBeLessThanOrEqual(viewport.width);
    const confirmBadge = page.getByText("0/1 confirmed");
    const confirmBox = await confirmBadge.boundingBox();
    expect(confirmBox, "confirmed badge box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "confirmed badge right edge").toBeLessThanOrEqual(viewport.width);
    // Then an event in the same room.
    await panel.locator("nav").getByRole("button", { name: "Events" }).click();
    await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
    const longEvent = "E".repeat(60);
    await page.getByPlaceholder("Event name").fill(longEvent);
    const d = new Date(Date.now() + 120 * 60_000);
    const p = (n: number) => String(n).padStart(2, "0");
    await page.locator('input[name="starts_at"]').fill(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`);
    await page.getByRole("button", { name: "Add reminder" }).click();
    await expect(page.getByText(longEvent)).toBeVisible({ timeout: 15000 });
    const eventBox = await page.getByText(longEvent).boundingBox();
    expect(eventBox, "event title box").toBeTruthy();
    expect(eventBox!.x + eventBox!.width, "event title right edge").toBeLessThanOrEqual(viewport.width);
    const deleteBtn = panel.getByRole("button", { name: "×", exact: true });
    await expect(deleteBtn).toHaveCount(1);
    const deleteBox = await deleteBtn.boundingBox();
    expect(deleteBox, "event delete button box").toBeTruthy();
    expect(deleteBox!.x + deleteBox!.width, "event delete right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("the invite dialog scrolls with 8 pending invites at 320px (round 77)", async ({ browser }) => {
  // Round 77: the round-51 invite-dialog test re-checked at 320px,
  // where the card is only ~288px wide and the 8 pending rows must
  // still scroll inside it with the last Revoke reachable.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Narrow Invite Tester", `r77-invite-${unique}@example.com`);
    await createRoom(page, "Narrow Invite Room");
    await page.getByRole("button", { name: "Invite people" }).click();
    const dialog = page.locator("div.fixed.inset-0");
    await expect(page.getByPlaceholder("Their email")).toBeVisible();
    for (let i = 1; i <= 8; i++) {
      const email = `r77-pending-${i}-${unique}@example.com`;
      await page.getByPlaceholder("Their email").fill(email);
      await page.getByRole("button", { name: "Invite", exact: true }).click();
      await expect(dialog.getByText(email)).toBeVisible({ timeout: 15000 });
    }
    const card = page.locator("div.fixed.inset-0 > div");
    const viewport = page.viewportSize()!;
    const box = await card.boundingBox();
    expect(box, "invite dialog card box").toBeTruthy();
    expect(box!.width, "invite dialog card width").toBeLessThanOrEqual(viewport.width);
    expect(box!.height, "invite dialog card height").toBeLessThanOrEqual(viewport.height);
    await card.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const lastRow = dialog.locator("div", { hasText: `r77-pending-8-${unique}@example.com` }).last();
    const lastRevoke = lastRow.getByRole("button", { name: "Revoke" });
    await expect(lastRevoke).toBeVisible();
    const revokeBox = await lastRevoke.boundingBox();
    expect(revokeBox!.y + revokeBox!.height, "last revoke button bottom").toBeLessThanOrEqual(viewport.height);
    await page.getByRole("button", { name: "×" }).click();
    await expect(page.getByPlaceholder("Their email")).toBeHidden();
  } finally {
    await ctx.close();
  }
});

test("the Add-helper dialog fits at 320px (round 80)", async ({ browser }) => {
  // Round 80: the round-47 Add-helper dialog test re-checked at 320px,
  // where the Modal card is only ~288px wide.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Narrow Helper Tester", `r80-helper-${Date.now()}@example.com`);
    await createRoom(page, "Narrow Helper Room");
    const addHelper = page.getByRole("button", { name: "Add helper" });
    const dialog = page.locator("div.fixed.inset-0 > div");
    const closeBtn = page.getByRole("button", { name: "×" });
    const assertDialogFits = async (label: string) => {
      const box = await dialog.boundingBox();
      expect(box, `${label}: dialog box`).toBeTruthy();
      expect(box!.width, `${label}: dialog width`).toBeLessThanOrEqual(320);
      expect(box!.height, `${label}: dialog height`).toBeLessThanOrEqual(568);
      const closeBox = await closeBtn.boundingBox();
      expect(closeBox, `${label}: close button box`).toBeTruthy();
      expect(closeBox!.x + closeBox!.width, `${label}: close button right edge`).toBeLessThanOrEqual(320);
    };
    await addHelper.click();
    await expect(page.getByPlaceholder(/Name, e.g. Planner/)).toBeVisible();
    await assertDialogFits("collapsed");
    await closeBtn.click();
    await expect(page.getByPlaceholder(/Name, e.g. Planner/)).toBeHidden();
    await addHelper.click();
    await expect(page.getByPlaceholder(/Name, e.g. Planner/)).toBeVisible();
    await page.getByRole("button", { name: /Advanced settings/ }).click();
    await expect(page.locator("select[name='provider']")).toBeVisible();
    await assertDialogFits("advanced");
    await closeBtn.click();
    await expect(page.getByPlaceholder(/Name, e.g. Planner/)).toBeHidden();
  } finally {
    await ctx.close();
  }
});

test("a member row with a long name fits at 320px (round 81)", async ({ browser }) => {
  // Round 81: the round-62 member-row fix re-checked at 320px, where
  // the drawer is only 294px wide.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    const longName = "M".repeat(80);
    await register(owner, "People Narrow Owner", `r81-owner-${unique}@example.com`);
    await createRoom(owner, "People Narrow Name Room");
    await register(member, longName, `r81-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r81-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("People Narrow Name Room")).toBeVisible({ timeout: 30000 });
    await openDrawer(owner);
    await owner.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    const viewport = owner.viewportSize()!;
    const panel = owner.locator(".context");
    const chip = panel.getByText(new RegExp(longName.slice(0, 20)));
    await expect(chip).toBeVisible({ timeout: 15000 });
    const chipBox = await chip.boundingBox();
    expect(chipBox, "member chip box").toBeTruthy();
    expect(chipBox!.x, "chip left").toBeGreaterThanOrEqual(0);
    expect(chipBox!.x + chipBox!.width, "member chip right edge").toBeLessThanOrEqual(viewport.width);
    const row = panel.locator("div.mb-2", { hasText: longName.slice(0, 20) });
    const select = row.locator("select");
    const selectBox = await select.boundingBox();
    expect(selectBox, "role select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "role select right edge").toBeLessThanOrEqual(viewport.width);
    await select.selectOption("caregiver");
    await expect(row.locator("small")).toHaveText("Caregiver", { timeout: 15000 });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("an agent card with a long name fits at 320px (round 81)", async ({ browser }) => {
  // Round 81: the round-62 agent-card fix re-checked at 320px, where
  // the drawer is only 294px wide.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Agent Narrow Owner", `r81-agent-${Date.now()}@example.com`);
    await createRoom(page, "Agent Narrow Card Room");
    const longName = "H".repeat(80);
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill(longName);
    await page.getByPlaceholder("What should this helper help with?").fill("Long name role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await openDrawer(page);
    await page.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    const viewport = page.viewportSize()!;
    const panel = page.locator(".context");
    const nameEl = panel.getByText(new RegExp(longName.slice(0, 20)));
    await expect(nameEl).toBeVisible({ timeout: 15000 });
    const nameBox = await nameEl.boundingBox();
    expect(nameBox, "agent name box").toBeTruthy();
    expect(nameBox!.x, "agent name left").toBeGreaterThanOrEqual(0);
    expect(nameBox!.x + nameBox!.width, "agent name right edge").toBeLessThanOrEqual(viewport.width);
    const card = panel.locator(".rounded-xl", { hasText: longName.slice(0, 20) }).first();
    const editBtn = card.getByRole("button", { name: "Edit", exact: true });
    const editBox = await editBtn.boundingBox();
    expect(editBox, "agent edit button box").toBeTruthy();
    expect(editBox!.x + editBox!.width, "agent edit button right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});

test("the message and room menus fit at 320px (round 82)", async ({ browser }) => {
  // Round 82: the round-50 menu test re-checked at 320px, where the
  // message menu (min-width 10rem) and the room menu (w-48) must stay
  // inside a 320px viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Narrow Menu Tester", `r82-menu-${Date.now()}@example.com`);
    await createRoom(page, "Narrow Menu Room");
    for (let i = 1; i <= 10; i++) {
      await page.getByPlaceholder(/Share a thought/).fill(`R82FILLER${i} lorem ipsum dolor sit amet`);
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.locator("article[data-message-id]", { hasText: `R82FILLER${i}` }).first()).toBeVisible({ timeout: 15000 });
    }
    await page.getByPlaceholder(/Share a thought/).fill("R82MENU hello");
    await page.getByRole("button", { name: "Send" }).click();
    const article = page.locator("article[data-message-id]", { hasText: "R82MENU hello" }).first();
    await expect(article).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    await article.hover();
    await article.getByRole("button", { name: "More actions" }).click();
    const menu = page.locator("[role='menu']");
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box, "message menu box").toBeTruthy();
    expect(box!.x, "message menu left").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "message menu right").toBeLessThanOrEqual(viewport.width);
    if (box!.y + box!.height > viewport.height) {
      await menu.evaluate((el) => el.scrollIntoView({ block: "end" }));
      const box2 = await menu.boundingBox();
      expect(box2!.y + box2!.height, "message menu bottom after scroll").toBeLessThanOrEqual(viewport.height);
    }
    await menu.getByRole("button", { name: /Save message/ }).click();
    await expect(menu).toBeHidden();
    await page.getByRole("button", { name: "More room actions" }).click();
    const roomMenu = page.locator(".room-more-menu");
    await expect(roomMenu).toBeVisible();
    const roomBox = await roomMenu.boundingBox();
    expect(roomBox, "room menu box").toBeTruthy();
    expect(roomBox!.x, "room menu left").toBeGreaterThanOrEqual(0);
    expect(roomBox!.x + roomBox!.width, "room menu right").toBeLessThanOrEqual(viewport.width);
    expect(roomBox!.y + roomBox!.height, "room menu bottom").toBeLessThanOrEqual(viewport.height);
    await page.keyboard.press("Escape");
    await expect(roomMenu).toBeHidden();
  } finally {
    await ctx.close();
  }
});
