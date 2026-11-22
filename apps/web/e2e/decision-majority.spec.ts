import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Decision majority policy (round 10 round 5): the API already accepted
// approval_policy=majority (2 of 3 agreeing approves), but the Plans form
// hardcoded all_humans and the APPROVED badge always read "Everyone
// agreed". The form now offers the rule, majority cards carry a
// "Majority rule" tag, and a majority approval reads "Majority agreed".

async function register(page: Page, name: string, email?: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `r5-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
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

async function invite(page: Page, email: string) {
  await page.getByRole("button", { name: "Invite people" }).click();
  await page.getByPlaceholder("Their email").fill(email);
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  const url = await page.locator("text=/\\?invite=/").first().textContent();
  expect(url).toBeTruthy();
  await page.getByRole("button", { name: "×" }).click();
  return url!;
}

async function setup3(browser: Browser, roomName: string) {
  const unique = Date.now();
  const bEmail = `r5-b-${unique}@example.com`;
  const cEmail = `r5-c-${unique}@example.com`;
  const ownerContext = await browser.newContext();
  const bContext = await browser.newContext();
  const cContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const b = await bContext.newPage();
  const c = await cContext.newPage();
  await register(b, "Majority B", bEmail);
  await register(c, "Majority C", cEmail);
  await register(owner, "Majority Owner", `r5-owner-${unique}@example.com`);
  await createRoom(owner, roomName);
  await b.goto(await invite(owner, bEmail));
  await expect(b.locator("header").getByText(roomName)).toBeVisible();
  await c.goto(await invite(owner, cEmail));
  await expect(c.locator("header").getByText(roomName)).toBeVisible();
  return { ownerContext, bContext, cContext, owner, b, c };
}

async function openPlans(page: Page) {
  await page.getByRole("button", { name: "Plans", exact: true }).click();
  await expect(page.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
}

async function createDecision(page: Page, title: string, policy?: string) {
  await openPlans(page);
  await page.getByPlaceholder("What are we planning?").fill(title);
  await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
  if (policy) await page.getByLabel("Approval rule").selectOption({ label: policy });
  await page.getByRole("button", { name: "Create plan" }).click();
  await expect(page.getByText(title)).toBeVisible({ timeout: 15000 });
}

test("a majority decision approves at 2 of 3 without the owner (round 10 round 5)", async ({ browser }) => {
  test.setTimeout(300_000);
  const { ownerContext, bContext, cContext, owner, b, c } = await setup3(browser, "Majority Room");
  try {
    await createDecision(owner, "Majority trip", "Majority is enough");
    await expect(owner.getByText("Majority rule")).toBeVisible();
    await expect(owner.getByText("0/3 confirmed")).toBeVisible();
    await expect(owner.getByText("Still discussing")).toBeVisible();
    // B agrees: 1/3, still discussing.
    await openPlans(b);
    await b.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(b.getByText("1/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(b.getByText("Still discussing")).toBeVisible();
    // C agrees: 2/3 tips a majority — approved without the owner.
    await openPlans(c);
    await c.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(c.getByText("2/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(c.getByText("Majority agreed")).toBeVisible();
    await expect(owner.getByText("Majority agreed")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("2/3 confirmed")).toBeVisible();
  } finally {
    await ownerContext.close();
    await bContext.close();
    await cContext.close();
  }
});

test("the default decision still needs everyone (round 10 round 5)", async ({ browser }) => {
  test.setTimeout(300_000);
  const { ownerContext, bContext, cContext, owner, b, c } = await setup3(browser, "Unanimous Room");
  try {
    await createDecision(owner, "Unanimous trip");
    await expect(owner.getByText("Majority rule")).toHaveCount(0);
    await expect(owner.getByText("0/3 confirmed")).toBeVisible();
    await openPlans(b);
    await b.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(b.getByText("1/3 confirmed")).toBeVisible({ timeout: 15000 });
    await openPlans(c);
    await c.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(c.getByText("2/3 confirmed")).toBeVisible({ timeout: 15000 });
    // 2/3 is not enough for the default rule: still discussing.
    await expect(c.getByText("Still discussing")).toBeVisible();
    await expect(c.getByText("Majority agreed")).toHaveCount(0);
    // The owner tips it to 3/3: everyone agreed.
    await openPlans(owner);
    await owner.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(owner.getByText("3/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("Everyone agreed")).toBeVisible();
  } finally {
    await ownerContext.close();
    await bContext.close();
    await cContext.close();
  }
});

test("a decision card fits at 390px with a long title (round 59)", async ({ browser }) => {
  // Round 59: the decision card title is a bare <b> in a flex row
  // with the confirmed-count badge — unlike the poll question it has
  // no min-w-0 break-words. A long unbroken title must wrap inside
  // the 361px drawer, not push the badge out of reach.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Decision Mobile", `r59-decision-${Date.now()}@example.com`);
    await createRoom(page, "Decision Mobile Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
    await expect(page.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const longTitle = "W".repeat(60);
    const longDesc = "V".repeat(60);
    await page.getByPlaceholder("What are we planning?").fill(longTitle);
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill(longDesc);
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    const titleBox = await page.getByText(longTitle).boundingBox();
    expect(titleBox, "decision title box").toBeTruthy();
    expect(titleBox!.x, "title left").toBeGreaterThanOrEqual(0);
    expect(titleBox!.x + titleBox!.width, "title right edge").toBeLessThanOrEqual(viewport.width);
    const descBox = await page.getByText(longDesc).boundingBox();
    expect(descBox, "decision description box").toBeTruthy();
    expect(descBox!.x + descBox!.width, "description right edge").toBeLessThanOrEqual(viewport.width);
    const badge = page.getByText("0/1 confirmed");
    const badgeBox = await badge.boundingBox();
    expect(badgeBox, "confirmed badge box").toBeTruthy();
    expect(badgeBox!.x + badgeBox!.width, "badge right edge").toBeLessThanOrEqual(viewport.width);
    await page.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(page.getByText("1/1 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Everyone agreed")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("a decision card fits and votes at 320px (round 102)", async ({ browser }) => {
  // Round 102: the round-59 flow re-checked at 320px, where the drawer
  // is only 294px wide — the title, badge and the "I agree" button
  // must stay inside the viewport and the vote must persist.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Decision Narrow", `r102-decision-${Date.now()}@example.com`);
    await createRoom(page, "Decision Narrow Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
    await expect(page.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const longTitle = "W".repeat(60);
    await page.getByPlaceholder("What are we planning?").fill(longTitle);
    await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("V".repeat(60));
    await page.getByRole("button", { name: "Create plan" }).click();
    await expect(page.getByText(longTitle)).toBeVisible({ timeout: 15000 });
    const titleBox = await page.getByText(longTitle).boundingBox();
    expect(titleBox, "decision title box").toBeTruthy();
    expect(titleBox!.x + titleBox!.width, "title right edge").toBeLessThanOrEqual(viewport.width);
    const badgeBox = await page.getByText("0/1 confirmed").boundingBox();
    expect(badgeBox, "confirmed badge box").toBeTruthy();
    expect(badgeBox!.x + badgeBox!.width, "badge right edge").toBeLessThanOrEqual(viewport.width);
    const agreeBtn = page.getByRole("button", { name: "I agree", exact: true });
    const agreeBox = await agreeBtn.boundingBox();
    expect(agreeBox, "I agree button box").toBeTruthy();
    expect(agreeBox!.x + agreeBox!.width, "I agree right edge").toBeLessThanOrEqual(viewport.width);
    await agreeBtn.click();
    await expect(page.getByText("1/1 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Everyone agreed")).toBeVisible();
    await page.reload();
    // The drawer is closed after a reload, so the decision card is not
    // in view until it is opened again.
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
    await expect(page.getByText("1/1 confirmed")).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("a majority decision approves at 2 of 3 on iPhone 15 (round 175)", async ({ browser }) => {
  // Round 175: the desktop majority-approve flow (round 10 round 5)
  // re-checked at 390px with all three users on iPhone 15. At phone
  // widths the drawer starts closed, so openPlans opens it via
  // "Room info" first; the drawer stays open across tab switches.
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const bContext = await browser.newContext({ ...devices["iPhone 15"] });
  const cContext = await browser.newContext({ ...devices["iPhone 15"] });
  const owner = await ownerContext.newPage();
  const b = await bContext.newPage();
  const c = await cContext.newPage();
  const unique = Date.now();
  const roomName = "Majority Mobile Room";
  try {
    await register(b, "Majority Mobile B", `r175-b-${unique}@example.com`);
    await register(c, "Majority Mobile C", `r175-c-${unique}@example.com`);
    await register(owner, "Majority Mobile Owner", `r175-owner-${unique}@example.com`);
    await createRoom(owner, roomName);
    await b.goto(await invite(owner, `r175-b-${unique}@example.com`));
    await expect(b.locator("header").getByText(roomName)).toBeVisible();
    await c.goto(await invite(owner, `r175-c-${unique}@example.com`));
    await expect(c.locator("header").getByText(roomName)).toBeVisible();

    const openPlansMobile = async (page: Page) => {
      if ((await page.locator(".context nav").count()) === 0) {
        await page.getByRole("button", { name: "Room info" }).click();
        await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
      }
      await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
      await expect(page.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    };

    await openPlansMobile(owner);
    await owner.getByPlaceholder("What are we planning?").fill("Majority mobile trip");
    await owner.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await owner.getByLabel("Approval rule").selectOption({ label: "Majority is enough" });
    await owner.getByRole("button", { name: "Create plan" }).click();
    await expect(owner.getByText("Majority mobile trip")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("Majority rule")).toBeVisible();
    await expect(owner.getByText("0/3 confirmed")).toBeVisible();
    await expect(owner.getByText("Still discussing")).toBeVisible();
    // B agrees: 1/3, still discussing.
    await openPlansMobile(b);
    await b.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(b.getByText("1/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(b.getByText("Still discussing")).toBeVisible();
    // C agrees: 2/3 tips a majority — approved without the owner.
    await openPlansMobile(c);
    const agreeBox = await c.getByRole("button", { name: "I agree", exact: true }).boundingBox();
    expect(agreeBox, "I agree button box").toBeTruthy();
    expect(agreeBox!.x + agreeBox!.width, "I agree right edge").toBeLessThanOrEqual(393);
    await c.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(c.getByText("2/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(c.getByText("Majority agreed")).toBeVisible();
    await expect(owner.getByText("Majority agreed")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("2/3 confirmed")).toBeVisible();
  } finally {
    await ownerContext.close();
    await bContext.close();
    await cContext.close();
  }
});

test("a majority decision approves at 2 of 3 at 320px (round 197)", async ({ browser }) => {
  // Round 197: the round-175 majority-approve flow re-checked at
  // 320px with all three users on a 320px viewport. The drawer is
  // only 294px wide here; the "I agree" button and the "Majority
  // agreed" state must stay inside it.
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const bContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const cContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const owner = await ownerContext.newPage();
  const b = await bContext.newPage();
  const c = await cContext.newPage();
  const unique = Date.now();
  const roomName = "Majority 320 Room";
  try {
    await register(b, "Majority 320 B", `r197-b-${unique}@example.com`);
    await register(c, "Majority 320 C", `r197-c-${unique}@example.com`);
    await register(owner, "Majority 320 Owner", `r197-owner-${unique}@example.com`);
    await createRoom(owner, roomName);
    await b.goto(await invite(owner, `r197-b-${unique}@example.com`));
    await expect(b.locator("header").getByText(roomName)).toBeVisible();
    await c.goto(await invite(owner, `r197-c-${unique}@example.com`));
    await expect(c.locator("header").getByText(roomName)).toBeVisible();

    const openPlansMobile = async (page: Page) => {
      if ((await page.locator(".context nav").count()) === 0) {
        await page.getByRole("button", { name: "Room info" }).click();
        await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
      }
      await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
      await expect(page.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    };

    await openPlansMobile(owner);
    await owner.getByPlaceholder("What are we planning?").fill("Majority 320 trip");
    await owner.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await owner.getByLabel("Approval rule").selectOption({ label: "Majority is enough" });
    await owner.getByRole("button", { name: "Create plan" }).click();
    await expect(owner.getByText("Majority 320 trip")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("Majority rule")).toBeVisible();
    await expect(owner.getByText("0/3 confirmed")).toBeVisible();
    await expect(owner.getByText("Still discussing")).toBeVisible();
    await openPlansMobile(b);
    await b.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(b.getByText("1/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(b.getByText("Still discussing")).toBeVisible();
    await openPlansMobile(c);
    const agreeBox = await c.getByRole("button", { name: "I agree", exact: true }).boundingBox();
    expect(agreeBox, "I agree button box").toBeTruthy();
    expect(agreeBox!.x + agreeBox!.width, "I agree right edge").toBeLessThanOrEqual(320);
    await c.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(c.getByText("2/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(c.getByText("Majority agreed")).toBeVisible();
    await expect(owner.getByText("Majority agreed")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("2/3 confirmed")).toBeVisible();
  } finally {
    await ownerContext.close();
    await bContext.close();
    await cContext.close();
  }
});

test("a majority decision approves at 2 of 3 on Pixel 6a (round 243)", async ({ browser }) => {
  // Round 243: the round-175/197 majority-approve flow re-checked on
  // the Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.625) with all three users on it. The "I agree" button and the
  // "Majority agreed" state must stay inside the drawer.
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const bContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const cContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const owner = await ownerContext.newPage();
  const b = await bContext.newPage();
  const c = await cContext.newPage();
  const unique = Date.now();
  const roomName = "Majority P6a Room";
  try {
    await register(b, "Majority P6a B", `r243-b-${unique}@example.com`);
    await register(c, "Majority P6a C", `r243-c-${unique}@example.com`);
    await register(owner, "Majority P6a Owner", `r243-owner-${unique}@example.com`);
    await createRoom(owner, roomName);
    await b.goto(await invite(owner, `r243-b-${unique}@example.com`));
    await expect(b.locator("header").getByText(roomName)).toBeVisible();
    await c.goto(await invite(owner, `r243-c-${unique}@example.com`));
    await expect(c.locator("header").getByText(roomName)).toBeVisible();

    const openPlansMobile = async (page: Page) => {
      if ((await page.locator(".context nav").count()) === 0) {
        await page.getByRole("button", { name: "Room info" }).click();
        await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
      }
      await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
      await expect(page.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    };

    await openPlansMobile(owner);
    await owner.getByPlaceholder("What are we planning?").fill("Majority P6a trip");
    await owner.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await owner.getByLabel("Approval rule").selectOption({ label: "Majority is enough" });
    await owner.getByRole("button", { name: "Create plan" }).click();
    await expect(owner.getByText("Majority P6a trip")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("Majority rule")).toBeVisible();
    await expect(owner.getByText("0/3 confirmed")).toBeVisible();
    await expect(owner.getByText("Still discussing")).toBeVisible();
    await openPlansMobile(b);
    await b.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(b.getByText("1/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(b.getByText("Still discussing")).toBeVisible();
    await openPlansMobile(c);
    const agreeBox = await c.getByRole("button", { name: "I agree", exact: true }).boundingBox();
    expect(agreeBox, "I agree button box").toBeTruthy();
    expect(agreeBox!.x + agreeBox!.width, "I agree right edge").toBeLessThanOrEqual(412);
    await c.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(c.getByText("2/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(c.getByText("Majority agreed")).toBeVisible();
    await expect(owner.getByText("Majority agreed")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("2/3 confirmed")).toBeVisible();
  } finally {
    await ownerContext.close();
    await bContext.close();
    await cContext.close();
  }
});

test("a majority decision approves at 2 of 3 on Galaxy S24 (round 417)", async ({ browser }) => {
  // Round 417: the round-175 majority-approve flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device), all three
  // users on the profile. At phone widths the drawer starts
  // closed, so openPlans opens it via "Room info" first; the
  // drawer stays open across tab switches. 2 of 3 agreeing must
  // approve without the owner.
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const bContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const cContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const owner = await ownerContext.newPage();
  const b = await bContext.newPage();
  const c = await cContext.newPage();
  const unique = Date.now();
  const roomName = "Majority S24 Room";
  try {
    await register(b, "Majority S24 B", `r417-b-${unique}@example.com`);
    await register(c, "Majority S24 C", `r417-c-${unique}@example.com`);
    await register(owner, "Majority S24 Owner", `r417-owner-${unique}@example.com`);
    await createRoom(owner, roomName);
    await b.goto(await invite(owner, `r417-b-${unique}@example.com`));
    await expect(b.locator("header").getByText(roomName)).toBeVisible();
    await c.goto(await invite(owner, `r417-c-${unique}@example.com`));
    await expect(c.locator("header").getByText(roomName)).toBeVisible();

    const openPlansMobile = async (page: Page) => {
      if ((await page.locator(".context nav").count()) === 0) {
        await page.getByRole("button", { name: "Room info" }).click();
        await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
      }
      await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
      await expect(page.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    };

    await openPlansMobile(owner);
    await owner.getByPlaceholder("What are we planning?").fill("Majority S24 trip");
    await owner.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await owner.getByLabel("Approval rule").selectOption({ label: "Majority is enough" });
    await owner.getByRole("button", { name: "Create plan" }).click();
    await expect(owner.getByText("Majority S24 trip")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("Majority rule")).toBeVisible();
    await expect(owner.getByText("0/3 confirmed")).toBeVisible();
    await expect(owner.getByText("Still discussing")).toBeVisible();
    // B agrees: 1/3, still discussing.
    await openPlansMobile(b);
    await b.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(b.getByText("1/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(b.getByText("Still discussing")).toBeVisible();
    // C agrees: 2/3 tips a majority — approved without the owner.
    await openPlansMobile(c);
    const agreeBox = await c.getByRole("button", { name: "I agree", exact: true }).boundingBox();
    expect(agreeBox, "I agree button box").toBeTruthy();
    expect(agreeBox!.x + agreeBox!.width, "I agree right edge").toBeLessThanOrEqual(360);
    await c.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(c.getByText("2/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(c.getByText("Majority agreed")).toBeVisible();
    await expect(owner.getByText("Majority agreed")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("2/3 confirmed")).toBeVisible();
  } finally {
    await ownerContext.close();
    await bContext.close();
    await cContext.close();
  }
});

test("a majority decision approves at 2 of 3 on iPhone SE (round 418)", async ({ browser }) => {
  // Round 418: the round-175 majority-approve flow (iPhone 15)
  // and round 417 (Galaxy S24) re-checked on the iPhone SE
  // device profile (375x667, touch + mobile UA + DSF 2), all
  // three users on the profile. At phone widths the drawer
  // starts closed, so openPlans opens it via "Room info" first;
  // the drawer stays open across tab switches. 2 of 3 agreeing
  // must approve without the owner.
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const bContext = await browser.newContext({ ...devices["iPhone SE"] });
  const cContext = await browser.newContext({ ...devices["iPhone SE"] });
  const owner = await ownerContext.newPage();
  const b = await bContext.newPage();
  const c = await cContext.newPage();
  const unique = Date.now();
  const roomName = "Majority SE Room";
  try {
    await register(b, "Majority SE B", `r418-b-${unique}@example.com`);
    await register(c, "Majority SE C", `r418-c-${unique}@example.com`);
    await register(owner, "Majority SE Owner", `r418-owner-${unique}@example.com`);
    await createRoom(owner, roomName);
    await b.goto(await invite(owner, `r418-b-${unique}@example.com`));
    await expect(b.locator("header").getByText(roomName)).toBeVisible();
    await c.goto(await invite(owner, `r418-c-${unique}@example.com`));
    await expect(c.locator("header").getByText(roomName)).toBeVisible();

    const openPlansMobile = async (page: Page) => {
      if ((await page.locator(".context nav").count()) === 0) {
        await page.getByRole("button", { name: "Room info" }).click();
        await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
      }
      await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
      await expect(page.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    };

    await openPlansMobile(owner);
    await owner.getByPlaceholder("What are we planning?").fill("Majority SE trip");
    await owner.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await owner.getByLabel("Approval rule").selectOption({ label: "Majority is enough" });
    await owner.getByRole("button", { name: "Create plan" }).click();
    await expect(owner.getByText("Majority SE trip")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("Majority rule")).toBeVisible();
    await expect(owner.getByText("0/3 confirmed")).toBeVisible();
    await expect(owner.getByText("Still discussing")).toBeVisible();
    // B agrees: 1/3, still discussing.
    await openPlansMobile(b);
    await b.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(b.getByText("1/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(b.getByText("Still discussing")).toBeVisible();
    // C agrees: 2/3 tips a majority — approved without the owner.
    await openPlansMobile(c);
    const agreeBox = await c.getByRole("button", { name: "I agree", exact: true }).boundingBox();
    expect(agreeBox, "I agree button box").toBeTruthy();
    expect(agreeBox!.x + agreeBox!.width, "I agree right edge").toBeLessThanOrEqual(375);
    await c.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(c.getByText("2/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(c.getByText("Majority agreed")).toBeVisible();
    await expect(owner.getByText("Majority agreed")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("2/3 confirmed")).toBeVisible();
  } finally {
    await ownerContext.close();
    await bContext.close();
    await cContext.close();
  }
});

test("a majority decision approves at 2 of 3 on iPhone 14 (round 419)", async ({ browser }) => {
  // Round 419: the round-175 majority-approve flow (iPhone 15),
  // round 417 (Galaxy S24) and round 418 (iPhone SE) re-checked
  // on the iPhone 14 device profile (390x844, touch + mobile UA
  // + DSF 3), all three users on the profile. At phone widths
  // the drawer starts closed, so openPlans opens it via "Room
  // info" first; the drawer stays open across tab switches. 2 of
  // 3 agreeing must approve without the owner.
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const bContext = await browser.newContext({ ...devices["iPhone 14"] });
  const cContext = await browser.newContext({ ...devices["iPhone 14"] });
  const owner = await ownerContext.newPage();
  const b = await bContext.newPage();
  const c = await cContext.newPage();
  const unique = Date.now();
  const roomName = "Majority 14 Room";
  try {
    await register(b, "Majority 14 B", `r419-b-${unique}@example.com`);
    await register(c, "Majority 14 C", `r419-c-${unique}@example.com`);
    await register(owner, "Majority 14 Owner", `r419-owner-${unique}@example.com`);
    await createRoom(owner, roomName);
    await b.goto(await invite(owner, `r419-b-${unique}@example.com`));
    await expect(b.locator("header").getByText(roomName)).toBeVisible();
    await c.goto(await invite(owner, `r419-c-${unique}@example.com`));
    await expect(c.locator("header").getByText(roomName)).toBeVisible();

    const openPlansMobile = async (page: Page) => {
      if ((await page.locator(".context nav").count()) === 0) {
        await page.getByRole("button", { name: "Room info" }).click();
        await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
      }
      await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
      await expect(page.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    };

    await openPlansMobile(owner);
    await owner.getByPlaceholder("What are we planning?").fill("Majority 14 trip");
    await owner.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await owner.getByLabel("Approval rule").selectOption({ label: "Majority is enough" });
    await owner.getByRole("button", { name: "Create plan" }).click();
    await expect(owner.getByText("Majority 14 trip")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("Majority rule")).toBeVisible();
    await expect(owner.getByText("0/3 confirmed")).toBeVisible();
    await expect(owner.getByText("Still discussing")).toBeVisible();
    // B agrees: 1/3, still discussing.
    await openPlansMobile(b);
    await b.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(b.getByText("1/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(b.getByText("Still discussing")).toBeVisible();
    // C agrees: 2/3 tips a majority — approved without the owner.
    await openPlansMobile(c);
    const agreeBox = await c.getByRole("button", { name: "I agree", exact: true }).boundingBox();
    expect(agreeBox, "I agree button box").toBeTruthy();
    expect(agreeBox!.x + agreeBox!.width, "I agree right edge").toBeLessThanOrEqual(390);
    await c.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(c.getByText("2/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(c.getByText("Majority agreed")).toBeVisible();
    await expect(owner.getByText("Majority agreed")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("2/3 confirmed")).toBeVisible();
  } finally {
    await ownerContext.close();
    await bContext.close();
    await cContext.close();
  }
});

test("a majority decision approves at 2 of 3 on Pixel 6 (round 420)", async ({ browser }) => {
  // Round 420: the round-175 majority-approve flow (iPhone 15),
  // round 417 (Galaxy S24), round 418 (iPhone SE) and round 419
  // (iPhone 14) re-checked on the Pixel 6 device profile
  // (412x915, touch + mobile UA + DSF 2.625), all three users on
  // the profile. At phone widths the drawer starts closed, so
  // openPlans opens it via "Room info" first; the drawer stays
  // open across tab switches. 2 of 3 agreeing must approve
  // without the owner. This completes the matrix.
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const bContext = await browser.newContext({ ...devices["Pixel 6"] });
  const cContext = await browser.newContext({ ...devices["Pixel 6"] });
  const owner = await ownerContext.newPage();
  const b = await bContext.newPage();
  const c = await cContext.newPage();
  const unique = Date.now();
  const roomName = "Majority 6 Room";
  try {
    await register(b, "Majority 6 B", `r420-b-${unique}@example.com`);
    await register(c, "Majority 6 C", `r420-c-${unique}@example.com`);
    await register(owner, "Majority 6 Owner", `r420-owner-${unique}@example.com`);
    await createRoom(owner, roomName);
    await b.goto(await invite(owner, `r420-b-${unique}@example.com`));
    await expect(b.locator("header").getByText(roomName)).toBeVisible();
    await c.goto(await invite(owner, `r420-c-${unique}@example.com`));
    await expect(c.locator("header").getByText(roomName)).toBeVisible();

    const openPlansMobile = async (page: Page) => {
      if ((await page.locator(".context nav").count()) === 0) {
        await page.getByRole("button", { name: "Room info" }).click();
        await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
      }
      await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
      await expect(page.getByPlaceholder("What are we planning?")).toBeVisible({ timeout: 15000 });
    };

    await openPlansMobile(owner);
    await owner.getByPlaceholder("What are we planning?").fill("Majority 6 trip");
    await owner.getByPlaceholder("Add details, options, or what still needs deciding").fill("Beach or mountains?");
    await owner.getByLabel("Approval rule").selectOption({ label: "Majority is enough" });
    await owner.getByRole("button", { name: "Create plan" }).click();
    await expect(owner.getByText("Majority 6 trip")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("Majority rule")).toBeVisible();
    await expect(owner.getByText("0/3 confirmed")).toBeVisible();
    await expect(owner.getByText("Still discussing")).toBeVisible();
    // B agrees: 1/3, still discussing.
    await openPlansMobile(b);
    await b.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(b.getByText("1/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(b.getByText("Still discussing")).toBeVisible();
    // C agrees: 2/3 tips a majority — approved without the owner.
    await openPlansMobile(c);
    const agreeBox = await c.getByRole("button", { name: "I agree", exact: true }).boundingBox();
    expect(agreeBox, "I agree button box").toBeTruthy();
    expect(agreeBox!.x + agreeBox!.width, "I agree right edge").toBeLessThanOrEqual(412);
    await c.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(c.getByText("2/3 confirmed")).toBeVisible({ timeout: 15000 });
    await expect(c.getByText("Majority agreed")).toBeVisible();
    await expect(owner.getByText("Majority agreed")).toBeVisible({ timeout: 15000 });
    await expect(owner.getByText("2/3 confirmed")).toBeVisible();
  } finally {
    await ownerContext.close();
    await bContext.close();
    await cContext.close();
  }
});
