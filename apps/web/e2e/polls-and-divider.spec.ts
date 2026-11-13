import { devices, expect, test } from "@playwright/test";

async function register(page: any, name: string, email?: string, gotoUrl?: string) {
  await page.goto(gotoUrl || "/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `regress-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  // The welcome hero is hidden by CSS at phone widths, so the landing
  // signal is the sidebar's "New room" button (round 46).
  await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: any, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

async function sendMessage(page: any, text: string) {
  await page.getByPlaceholder(/Share a thought/).fill(text);
  await page.keyboard.press("Enter");
  await expect(page.locator("article[data-message-id]").filter({ hasText: text }).first()).toBeVisible();
}

test("poll creation and voting works", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await register(page, "Poll Tester");
  await createRoom(page, "Poll Room");
  await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
  await page.getByPlaceholder("What should we choose?").fill("Dinner this week?");
  await page.getByPlaceholder(/One option per line/).fill("Friday night\nSaturday noon\nSunday noon");
  await page.getByRole("button", { name: "Start a vote" }).click();
  await expect(page.getByText("Dinner this week?")).toBeVisible();
  await page.getByRole("button", { name: /Friday night/ }).click();
  await page.getByRole("button", { name: "Save my choice" }).click();
  await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
});

test("a single unread message keeps its divider on re-entry", async ({ browser }) => {
  test.setTimeout(300_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  await pageA.setViewportSize({ width: 1280, height: 600 });
  await pageB.setViewportSize({ width: 1280, height: 600 });
  const inviteEmail = `single-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;

  await register(pageA, "Reader");
  await createRoom(pageA, "Single Room");
  await sendMessage(pageA, "old message");

  await pageA.locator("header").getByRole("button", { name: "Invite people" }).click();
  await pageA.getByPlaceholder("Their email").fill(inviteEmail);
  await pageA.getByRole("button", { name: "Invite", exact: true }).click();
  const inviteUrl = await pageA.locator(".rounded-xl p.break-all").textContent();
  expect(inviteUrl).toContain("?invite=");
  await pageA.locator(".fixed.inset-0").getByRole("button", { name: "×" }).click();
  await createRoom(pageA, "Other Room");

  // Open-mode registration ignores invite_token, so B registers plain
  // (with the invited email) and accepts the invite afterwards.
  await register(pageB, "Newcomer", inviteEmail);
  await pageB.goto(inviteUrl!);
  await expect(pageB.locator("header").getByText("Single Room")).toBeVisible();
  await sendMessage(pageB, "fresh single");

  // A re-enters: lands on the single unread message with its divider.
  await pageA.locator("aside").getByRole("button", { name: /Single Room/ }).click();
  const divider = pageA.locator("[data-unread-divider]");
  await expect(divider).toBeVisible();
  await expect(divider).toContainText("1 new message");
  await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();

  // Poll cycles must NOT clear the divider: with a single unread message
  // the divider lands within the near-bottom threshold, and the old code
  // read its own programmatic scroll as "the user reached the bottom"
  // and cleared it immediately.
  await pageA.waitForTimeout(5000);
  await expect(divider).toHaveCount(1);
  await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();

  await ctxA.close();
  await ctxB.close();
});

test("poll creation and voting fits at 390px (round 58)", async ({ browser }) => {
  // Round 58: the poll form and option buttons live in the drawer,
  // which is a 361px overlay at 390px. The question and option labels
  // already carry min-w-0 break-words; verify empirically, including
  // a 60-char unbroken option label that must wrap, not widen the card.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Poll Mobile", `r58-poll-${Date.now()}@example.com`);
    await createRoom(page, "Poll Mobile Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    const viewport = page.viewportSize()!;
    const question = page.getByPlaceholder("What should we choose?");
    await expect(question).toBeVisible();
    const questionBox = await question.boundingBox();
    expect(questionBox!.x + questionBox!.width, "question input right edge").toBeLessThanOrEqual(viewport.width);
    await question.fill("Dinner this week?");
    const longOption = "Z".repeat(60);
    await page.getByPlaceholder(/One option per line/).fill(`Friday night\n${longOption}\nSunday noon`);
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Dinner this week?")).toBeVisible();
    const longBtn = page.getByRole("button", { name: new RegExp(longOption.slice(0, 20)) });
    const longBox = await longBtn.boundingBox();
    expect(longBox, "long option button box").toBeTruthy();
    expect(longBox!.x, "long option left").toBeGreaterThanOrEqual(0);
    expect(longBox!.x + longBox!.width, "long option right edge").toBeLessThanOrEqual(viewport.width);
    await longBtn.click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("poll creation and voting fits at 320px (round 102)", async ({ browser }) => {
  // Round 102: the round-58 flow re-checked at 320px, where the drawer
  // is only 294px wide — the option buttons must stay inside the
  // viewport and the vote must still register and persist.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Poll Narrow", `r102-poll-${Date.now()}@example.com`);
    await createRoom(page, "Poll Narrow Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    const viewport = page.viewportSize()!;
    await page.getByPlaceholder("What should we choose?").fill("Dinner this week?");
    const longOption = "Z".repeat(60);
    await page.getByPlaceholder(/One option per line/).fill(`Friday night\n${longOption}\nSunday noon`);
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Dinner this week?")).toBeVisible();
    const longBtn = page.getByRole("button", { name: new RegExp(longOption.slice(0, 20)) });
    const longBox = await longBtn.boundingBox();
    expect(longBox, "long option button box").toBeTruthy();
    expect(longBox!.x, "long option left").toBeGreaterThanOrEqual(0);
    expect(longBox!.x + longBox!.width, "long option right edge").toBeLessThanOrEqual(viewport.width);
    await longBtn.click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await page.reload();
    // The drawer is closed after a reload, so the poll card is not in
    // view until it is opened again.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("a single unread message keeps its divider on re-entry at 390px (round 168)", async ({ browser }) => {
  // Round 168: the desktop divider test re-checked at 390px. The
  // divider is the PR #14 flagship: on re-entry the view jumps to
  // the single unread message with its divider, and poll cycles must
  // not clear it. At 390px the sidebar collapses once inside a room,
  // so room switches go via "Back to rooms" (rounds 133/162).
  test.setTimeout(300_000);
  const ctxA = await browser.newContext({ ...devices["iPhone 15"] });
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  try {
    await pageB.setViewportSize({ width: 1280, height: 600 });
    const inviteEmail = `single-narrow-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    await register(pageA, "Reader");
    await createRoom(pageA, "Single Room");
    await sendMessage(pageA, "old message");
    await pageA.locator("header").getByRole("button", { name: "Invite people" }).click();
    await pageA.getByPlaceholder("Their email").fill(inviteEmail);
    await pageA.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await pageA.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toContain("?invite=");
    await pageA.locator(".fixed.inset-0").getByRole("button", { name: "×" }).click();
    await pageA.getByRole("button", { name: "Back to rooms" }).click();
    await createRoom(pageA, "Other Room");
    // Open-mode registration ignores invite_token, so B registers
    // plain (with the invited email) and accepts the invite afterwards.
    await register(pageB, "Newcomer", inviteEmail);
    await pageB.goto(inviteUrl!);
    await expect(pageB.locator("header").getByText("Single Room")).toBeVisible();
    await sendMessage(pageB, "fresh single");
    // A re-enters: lands on the single unread message with its divider.
    await pageA.getByRole("button", { name: "Back to rooms" }).click();
    await pageA.locator("aside").getByRole("button", { name: /Single Room/ }).click();
    const divider = pageA.locator("[data-unread-divider]");
    await expect(divider).toBeVisible();
    await expect(divider).toContainText("1 new message");
    await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();
    // Poll cycles must NOT clear the divider.
    await pageA.waitForTimeout(5000);
    await expect(divider).toHaveCount(1);
    await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("a single unread message keeps its divider on re-entry at 320px (round 190)", async ({ browser }) => {
  // Round 190: the round-168 divider flow re-checked at 320px. The
  // divider is the PR #14 flagship: on re-entry the view jumps to
  // the single unread message with its divider, and poll cycles must
  // not clear it. The owner is on 320px; the member stays desktop.
  test.setTimeout(300_000);
  const ctxA = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  try {
    await pageB.setViewportSize({ width: 1280, height: 600 });
    const inviteEmail = `single-320-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    await register(pageA, "Reader");
    await createRoom(pageA, "Single Room");
    await sendMessage(pageA, "old message");
    await pageA.locator("header").getByRole("button", { name: "Invite people" }).click();
    await pageA.getByPlaceholder("Their email").fill(inviteEmail);
    await pageA.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await pageA.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toContain("?invite=");
    await pageA.locator(".fixed.inset-0").getByRole("button", { name: "×" }).click();
    await pageA.getByRole("button", { name: "Back to rooms" }).click();
    await createRoom(pageA, "Other Room");
    await register(pageB, "Newcomer", inviteEmail);
    await pageB.goto(inviteUrl!);
    await expect(pageB.locator("header").getByText("Single Room")).toBeVisible();
    await sendMessage(pageB, "fresh single");
    await pageA.getByRole("button", { name: "Back to rooms" }).click();
    await pageA.locator("aside").getByRole("button", { name: /Single Room/ }).click();
    const divider = pageA.locator("[data-unread-divider]");
    await expect(divider).toBeVisible();
    await expect(divider).toContainText("1 new message");
    const dividerBox = await divider.boundingBox();
    expect(dividerBox, "divider box").toBeTruthy();
    expect(dividerBox!.x + dividerBox!.width, "divider right edge").toBeLessThanOrEqual(320);
    await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();
    await pageA.waitForTimeout(5000);
    await expect(divider).toHaveCount(1);
    await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("a single unread message keeps its divider on re-entry on Pixel 6 (round 241)", async ({ browser }) => {
  // Round 241: the round-168/190 divider flow re-checked on the Pixel
  // 6 device profile (412x915, touch + mobile UA + DSF 2.625). The
  // divider is the PR #14 flagship: on re-entry the view jumps to
  // the single unread message with its divider, and poll cycles must
  // not clear it. The owner is on Pixel 6; the member stays desktop.
  test.setTimeout(300_000);
  const ctxA = await browser.newContext({ ...devices["Pixel 6"] });
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  try {
    await pageB.setViewportSize({ width: 1280, height: 600 });
    const inviteEmail = `single-p6-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    await register(pageA, "Reader");
    await createRoom(pageA, "Single Room");
    await sendMessage(pageA, "old message");
    await pageA.locator("header").getByRole("button", { name: "Invite people" }).click();
    await pageA.getByPlaceholder("Their email").fill(inviteEmail);
    await pageA.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await pageA.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toContain("?invite=");
    await pageA.locator(".fixed.inset-0").getByRole("button", { name: "×" }).click();
    await pageA.getByRole("button", { name: "Back to rooms" }).click();
    await createRoom(pageA, "Other Room");
    await register(pageB, "Newcomer", inviteEmail);
    await pageB.goto(inviteUrl!);
    await expect(pageB.locator("header").getByText("Single Room")).toBeVisible();
    await sendMessage(pageB, "fresh single");
    await pageA.getByRole("button", { name: "Back to rooms" }).click();
    await pageA.locator("aside").getByRole("button", { name: /Single Room/ }).click();
    const divider = pageA.locator("[data-unread-divider]");
    await expect(divider).toBeVisible();
    await expect(divider).toContainText("1 new message");
    const dividerBox = await divider.boundingBox();
    expect(dividerBox, "divider box").toBeTruthy();
    expect(dividerBox!.x + dividerBox!.width, "divider right edge").toBeLessThanOrEqual(412);
    await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();
    await pageA.waitForTimeout(5000);
    await expect(divider).toHaveCount(1);
    await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("poll creation and voting fits on Galaxy S24 (round 324)", async ({ browser }) => {
  // Round 324: the round-58 poll flow (iPhone 15) and round 102
  // (320px) re-checked on the Galaxy S24 device profile (360x780,
  // touch + mobile UA + DSF 3 — the narrowest real device). The
  // poll form and option buttons live in the drawer, which is a
  // 331px overlay at 360px; the 60-char unbroken option label
  // must wrap, not widen the card, and the vote must register and
  // persist across a reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Poll S24", `r324-poll-${Date.now()}@example.com`);
    await createRoom(page, "Poll S24 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    const viewport = page.viewportSize()!;
    const question = page.getByPlaceholder("What should we choose?");
    await expect(question).toBeVisible();
    const questionBox = await question.boundingBox();
    expect(questionBox!.x + questionBox!.width, "question input right edge").toBeLessThanOrEqual(viewport.width);
    await question.fill("Dinner this week?");
    const longOption = "Z".repeat(60);
    await page.getByPlaceholder(/One option per line/).fill(`Friday night\n${longOption}\nSunday noon`);
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Dinner this week?")).toBeVisible();
    const longBtn = page.getByRole("button", { name: new RegExp(longOption.slice(0, 20)) });
    const longBox = await longBtn.boundingBox();
    expect(longBox, "long option button box").toBeTruthy();
    expect(longBox!.x, "long option left").toBeGreaterThanOrEqual(0);
    expect(longBox!.x + longBox!.width, "long option right edge").toBeLessThanOrEqual(viewport.width);
    await longBtn.click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await page.reload();
    // The drawer is closed after a reload, so the poll card is not in
    // view until it is opened again.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("poll creation and voting fits on iPhone SE (round 325)", async ({ browser }) => {
  // Round 325: the round-58 poll flow (iPhone 15), round 102
  // (320px) and round 324 (Galaxy S24) re-checked on the iPhone SE
  // device profile (375x667, touch + mobile UA + DSF 2). The poll
  // form and option buttons live in the drawer; the 60-char
  // unbroken option label must wrap, not widen the card, and the
  // vote must register and persist across a reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Poll SE", `r325-poll-${Date.now()}@example.com`);
    await createRoom(page, "Poll SE Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    const viewport = page.viewportSize()!;
    const question = page.getByPlaceholder("What should we choose?");
    await expect(question).toBeVisible();
    const questionBox = await question.boundingBox();
    expect(questionBox!.x + questionBox!.width, "question input right edge").toBeLessThanOrEqual(viewport.width);
    await question.fill("Dinner this week?");
    const longOption = "Z".repeat(60);
    await page.getByPlaceholder(/One option per line/).fill(`Friday night\n${longOption}\nSunday noon`);
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Dinner this week?")).toBeVisible();
    const longBtn = page.getByRole("button", { name: new RegExp(longOption.slice(0, 20)) });
    const longBox = await longBtn.boundingBox();
    expect(longBox, "long option button box").toBeTruthy();
    expect(longBox!.x, "long option left").toBeGreaterThanOrEqual(0);
    expect(longBox!.x + longBox!.width, "long option right edge").toBeLessThanOrEqual(viewport.width);
    await longBtn.click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await page.reload();
    // The drawer is closed after a reload, so the poll card is not in
    // view until it is opened again.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("poll creation and voting fits on Pixel 6a (round 326)", async ({ browser }) => {
  // Round 326: the round-58 poll flow (iPhone 15), round 102
  // (320px), round 324 (Galaxy S24) and round 325 (iPhone SE)
  // re-checked on the Pixel 6a device profile (412x892, touch +
  // mobile UA + DSF 2.63). The poll form and option buttons live
  // in the drawer; the 60-char unbroken option label must wrap,
  // not widen the card, and the vote must register and persist
  // across a reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Poll 6a", `r326-poll-${Date.now()}@example.com`);
    await createRoom(page, "Poll 6a Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    const viewport = page.viewportSize()!;
    const question = page.getByPlaceholder("What should we choose?");
    await expect(question).toBeVisible();
    const questionBox = await question.boundingBox();
    expect(questionBox!.x + questionBox!.width, "question input right edge").toBeLessThanOrEqual(viewport.width);
    await question.fill("Dinner this week?");
    const longOption = "Z".repeat(60);
    await page.getByPlaceholder(/One option per line/).fill(`Friday night\n${longOption}\nSunday noon`);
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Dinner this week?")).toBeVisible();
    const longBtn = page.getByRole("button", { name: new RegExp(longOption.slice(0, 20)) });
    const longBox = await longBtn.boundingBox();
    expect(longBox, "long option button box").toBeTruthy();
    expect(longBox!.x, "long option left").toBeGreaterThanOrEqual(0);
    expect(longBox!.x + longBox!.width, "long option right edge").toBeLessThanOrEqual(viewport.width);
    await longBtn.click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await page.reload();
    // The drawer is closed after a reload, so the poll card is not in
    // view until it is opened again.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("poll creation and voting fits on iPhone 14 (round 327)", async ({ browser }) => {
  // Round 327: the round-58 poll flow (iPhone 15), round 102
  // (320px), round 324 (Galaxy S24), round 325 (iPhone SE) and
  // round 326 (Pixel 6a) re-checked on the iPhone 14 device
  // profile (390x844, touch + mobile UA + DSF 3). The poll form
  // and option buttons live in the drawer; the 60-char unbroken
  // option label must wrap, not widen the card, and the vote must
  // register and persist across a reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Poll 14", `r327-poll-${Date.now()}@example.com`);
    await createRoom(page, "Poll 14 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    const viewport = page.viewportSize()!;
    const question = page.getByPlaceholder("What should we choose?");
    await expect(question).toBeVisible();
    const questionBox = await question.boundingBox();
    expect(questionBox!.x + questionBox!.width, "question input right edge").toBeLessThanOrEqual(viewport.width);
    await question.fill("Dinner this week?");
    const longOption = "Z".repeat(60);
    await page.getByPlaceholder(/One option per line/).fill(`Friday night\n${longOption}\nSunday noon`);
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Dinner this week?")).toBeVisible();
    const longBtn = page.getByRole("button", { name: new RegExp(longOption.slice(0, 20)) });
    const longBox = await longBtn.boundingBox();
    expect(longBox, "long option button box").toBeTruthy();
    expect(longBox!.x, "long option left").toBeGreaterThanOrEqual(0);
    expect(longBox!.x + longBox!.width, "long option right edge").toBeLessThanOrEqual(viewport.width);
    await longBtn.click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await page.reload();
    // The drawer is closed after a reload, so the poll card is not in
    // view until it is opened again.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("poll creation and voting fits on Pixel 6 (round 328)", async ({ browser }) => {
  // Round 328: the round-58 poll flow (iPhone 15), round 102
  // (320px), round 324 (Galaxy S24), round 325 (iPhone SE), round
  // 326 (Pixel 6a) and round 327 (iPhone 14) re-checked on the
  // Pixel 6 device profile (412x915, touch + mobile UA + DSF
  // 2.625). The poll form and option buttons live in the drawer;
  // the 60-char unbroken option label must wrap, not widen the
  // card, and the vote must register and persist across a reload.
  // This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Poll 6", `r328-poll-${Date.now()}@example.com`);
    await createRoom(page, "Poll 6 Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    const viewport = page.viewportSize()!;
    const question = page.getByPlaceholder("What should we choose?");
    await expect(question).toBeVisible();
    const questionBox = await question.boundingBox();
    expect(questionBox!.x + questionBox!.width, "question input right edge").toBeLessThanOrEqual(viewport.width);
    await question.fill("Dinner this week?");
    const longOption = "Z".repeat(60);
    await page.getByPlaceholder(/One option per line/).fill(`Friday night\n${longOption}\nSunday noon`);
    await page.getByRole("button", { name: "Start a vote" }).click();
    await expect(page.getByText("Dinner this week?")).toBeVisible();
    const longBtn = page.getByRole("button", { name: new RegExp(longOption.slice(0, 20)) });
    const longBox = await longBtn.boundingBox();
    expect(longBox, "long option button box").toBeTruthy();
    expect(longBox!.x, "long option left").toBeGreaterThanOrEqual(0);
    expect(longBox!.x + longBox!.width, "long option right edge").toBeLessThanOrEqual(viewport.width);
    await longBtn.click();
    await page.getByRole("button", { name: "Save my choice" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
    await page.reload();
    // The drawer is closed after a reload, so the poll card is not in
    // view until it is opened again.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Vote" }).click();
    await expect(page.getByText("1 voted")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});
