import { expect, test, type Page } from "@playwright/test";

async function register(page: Page, name: string, email?: string, gotoUrl?: string) {
  await page.goto(gotoUrl || "/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `r3-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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

async function sendMessage(page: Page, text: string) {
  await page.getByPlaceholder(/Share a thought/).fill(text);
  await page.keyboard.press("Enter");
  await expect(page.locator("article[data-message-id]").filter({ hasText: text }).first()).toBeVisible();
}

async function addHelper(page: Page, name: string) {
  await page.getByRole("button", { name: "Add helper" }).click();
  await page.getByPlaceholder("Name, e.g. Planner").fill(name);
  await page.getByPlaceholder("What should this helper help with?").fill("Help with plans");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.locator(".agent-strip").getByRole("button", { name })).toBeVisible();
}

async function scrollMetrics(page: Page) {
  return page.evaluate(() => {
    const area = [...document.querySelectorAll(".scroll")].find((el) => el.querySelector("article[data-message-id]")) as HTMLElement | undefined;
    if (!area) return null;
    return { scrollTop: area.scrollTop, scrollHeight: area.scrollHeight, clientHeight: area.clientHeight, gap: area.scrollHeight - area.scrollTop - area.clientHeight };
  });
}

test("helper strip shows every helper, not just the first three", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Strip Tester");
  await createRoom(page, "Strip Room");
  for (const name of ["HelperOne", "HelperTwo", "HelperThree", "HelperFour", "HelperFive"]) {
    await addHelper(page, name);
  }
  for (const name of ["HelperOne", "HelperTwo", "HelperThree", "HelperFour", "HelperFive"]) {
    await expect(page.locator(".agent-strip").getByRole("button", { name })).toBeVisible();
  }
});

test("a very long helper name truncates in the strip", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Chip Tester");
  await createRoom(page, "Chip Room");
  await addHelper(page, "HelperWithAVeryLongName123");
  await page.setViewportSize({ width: 320, height: 844 });
  const chip = page.locator(".agent-strip").getByRole("button", { name: "HelperWithAVeryLongName123" });
  const box = await chip.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeLessThanOrEqual(200);
});

test("an edited message shows an edited marker", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Edit Tester");
  await createRoom(page, "Edit Room");
  await sendMessage(page, "edit me please");
  const article = page.locator("article[data-message-id]").filter({ hasText: "edit me please" }).first();
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByPlaceholder(/Share a thought/).fill("edit me please (changed)");
  await page.keyboard.press("Enter");
  await expect(article).toContainText("(edited)");
});

test("a reply shows the original once, with a clamped quote", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Reply Tester");
  await createRoom(page, "Reply Room");
  const original = "ORIGINAL-" + "x".repeat(180);
  await sendMessage(page, original);
  const source = page.locator("article[data-message-id]").filter({ hasText: original }).first();
  await source.hover();
  await source.getByRole("button", { name: "More actions" }).click();
  await source.getByRole("button", { name: "Reply" }).click();
  await sendMessage(page, "my reply here");
  const reply = page.locator("article[data-message-id]").filter({ hasText: "my reply here" }).first();
  await expect(reply).toBeVisible();
  await expect(reply).not.toContainText("> Replying to");
  const text = (await reply.textContent()) || "";
  expect(text.split("ORIGINAL-").length - 1).toBe(1);
  const quote = reply.locator("div.border-l-2");
  const box = await quote.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeLessThanOrEqual(60);
});

test("a reply to a multi-paragraph message shows the original once", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "MultiPara Tester");
  await createRoom(page, "MultiPara Room");
  // The blank line between paragraphs sits inside the first 160 chars, so
  // the baked "> Replying to …" quote contains a blank line of its own.
  // A non-greedy strip used to stop at that inner blank line and leave
  // the rest of the quote rendered in the body (seen live 2026-11-05).
  const original = "PARA-A-" + "a".repeat(70) + "\n\n" + "PARA-B-" + "b".repeat(70) + "\n\n" + "PARA-C-" + "c".repeat(70);
  await sendMessage(page, original);
  const source = page.locator("article[data-message-id]").filter({ hasText: "PARA-A-" }).first();
  await source.hover();
  await source.getByRole("button", { name: "More actions" }).click();
  await source.getByRole("button", { name: "Reply" }).click();
  await sendMessage(page, "my multi-para reply");
  const reply = page.locator("article[data-message-id]").filter({ hasText: "my multi-para reply" }).first();
  await expect(reply).toBeVisible();
  await expect(reply).not.toContainText("> Replying to");
  const text = (await reply.textContent()) || "";
  expect(text.split("PARA-B-").length - 1).toBe(1);
  expect(text.split("PARA-C-").length - 1).toBe(1);
  const quote = reply.locator("div.border-l-2");
  const box = await quote.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeLessThanOrEqual(60);
});

test("live arrivals while reading history get an unread divider without yanking", async ({ browser }) => {
  test.setTimeout(300_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  await pageA.setViewportSize({ width: 1280, height: 600 });
  await pageB.setViewportSize({ width: 1280, height: 600 });
  const inviteEmail = `live-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  try {
    await register(pageA, "Reader");
    await createRoom(pageA, "Live Unread Room");
    for (let i = 1; i <= 15; i++) await sendMessage(pageA, `history ${i}`);
    await pageA.locator("header").getByRole("button", { name: "Invite people" }).click();
    await pageA.getByPlaceholder("Their email").fill(inviteEmail);
    await pageA.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await pageA.locator(".rounded-xl p.break-all").textContent();
    expect(inviteUrl).toContain("?invite=");
    await pageA.locator(".fixed.inset-0").getByRole("button", { name: "×" }).click();
    await pageA.evaluate(() => {
      const area = [...document.querySelectorAll(".scroll")].find((el) => el.querySelector("article[data-message-id]")) as HTMLElement;
      area.scrollTo({ top: 0 });
    });
    await pageA.waitForTimeout(300);
    expect((await scrollMetrics(pageA))!.scrollTop).toBeLessThan(50);

    await register(pageB, "Newcomer", inviteEmail);
    await pageB.goto(inviteUrl!);
    await expect(pageB.locator("header").getByText("Live Unread Room")).toBeVisible();
    for (let i = 1; i <= 3; i++) await sendMessage(pageB, `live fresh ${i}`);

    const divider = pageA.locator("[data-unread-divider]");
    await expect.poll(async () => divider.count(), { timeout: 15000 }).toBe(1);
    await expect(divider).toContainText("3 new messages");
    // The view must stay where the user left it (top), not jump to the divider.
    expect((await scrollMetrics(pageA))!.scrollTop).toBeLessThan(50);
    await expect(pageA.getByRole("button", { name: "Latest messages" })).toBeVisible();
    await pageA.getByRole("button", { name: "Latest messages" }).click();
    await expect(divider).toHaveCount(0);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("sending then scrolling up immediately stays at the top", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 600 });
  await register(page, "Race Tester");
  await createRoom(page, "Race Room");
  for (let i = 1; i <= 15; i++) await sendMessage(page, `race msg ${i}`);
  await sendMessage(page, "race trigger");
  await page.evaluate(() => {
    const area = [...document.querySelectorAll(".scroll")].find((el) => el.querySelector("article[data-message-id]")) as HTMLElement;
    area.scrollTo({ top: 0 });
  });
  await page.waitForTimeout(1500);
  expect((await scrollMetrics(page))!.scrollTop).toBeLessThan(50);
});

test("sending while reading history jumps to the bottom", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 600 });
  await register(page, "Send Tester");
  await createRoom(page, "Send Room");
  for (let i = 1; i <= 15; i++) await sendMessage(page, `history ${i}`);
  await page.evaluate(() => {
    const area = [...document.querySelectorAll(".scroll")].find((el) => el.querySelector("article[data-message-id]")) as HTMLElement;
    area.scrollTo({ top: 0 });
  });
  await page.waitForTimeout(300);
  expect((await scrollMetrics(page))!.scrollTop).toBeLessThan(50);
  await sendMessage(page, "from history");
  await expect.poll(async () => (await scrollMetrics(page))!.gap, { timeout: 15000 }).toBeLessThan(120);
});

test("Escape cancels reply mode", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Escape Tester");
  await createRoom(page, "Escape Room");
  await sendMessage(page, "escape source");
  const source = page.locator("article[data-message-id]").filter({ hasText: "escape source" }).first();
  await source.hover();
  await source.getByRole("button", { name: "More actions" }).click();
  await source.getByRole("button", { name: "Reply" }).click();
  await expect(page.getByText(/Replying to/)).toBeVisible();
  await page.getByPlaceholder(/Share a thought/).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText(/Replying to/)).toHaveCount(0);
});

test("Plans panel shows guidance when empty", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Plans Tester");
  await createRoom(page, "Plans Room");
  // The drawer is open by default on desktop; Room info toggles it, so
  // only click when it is closed.
  if ((await page.locator(".context").count()) === 0) {
    await page.getByRole("button", { name: "Room info" }).click();
  }
  await page.locator(".context").getByRole("button", { name: "Plans" }).click();
  await expect(page.getByText("No plans yet")).toBeVisible();
});

test("removing a helper asks for confirmation first", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Remove Tester");
  await createRoom(page, "Remove Room");
  await addHelper(page, "DoomedHelper");
  // The drawer is open by default on desktop; Room info toggles it, so
  // only click when it is closed.
  if ((await page.locator(".context").count()) === 0) {
    await page.getByRole("button", { name: "Room info" }).click();
  }
  const people = page.locator(".context");
  await expect(people.getByText("DoomedHelper")).toBeVisible();
  await people.getByRole("button", { name: "Remove" }).click();
  await expect(people.getByRole("button", { name: "Confirm remove?" })).toBeVisible();
  await expect(people.getByText("DoomedHelper")).toBeVisible();
  await people.getByRole("button", { name: "Confirm remove?" }).click();
  await expect(people.getByText("DoomedHelper")).toHaveCount(0);
});
