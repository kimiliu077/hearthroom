import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Share-links list UI (round 10 round 13): the room ⋯ menu used to offer
// only a blind bulk revoke, and opening a share URL showed raw API JSON.
// The ⋯ menu now opens a list dialog (snippet, expiry, status, per-link
// revoke), and the copied link points at the web /shared route.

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
  await page.getByPlaceholder(/Share a thought/).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  // Scope to the message list: the composer textarea holds the same text
  // until send() clears it, so a bare getByText matches twice.
  await expect(page.locator("article[data-message-id]", { hasText: text }).first()).toBeVisible({ timeout: 15000 });
}

async function shareMessage(page: Page, text: string) {
  const article = page.locator("article[data-message-id]", { hasText: text }).first();
  await expect(article).toBeVisible();
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await article.getByRole("button", { name: /Share message link/ }).click();
  // Per-article URL: the "expires in 72 hours" banner accumulates
  // across shares and stops being unique after the first one (round 48).
  await expect(article.locator("p.break-all")).toBeVisible({ timeout: 15000 });
  const url = await article.locator("p.break-all").textContent();
  expect(url).toBeTruthy();
  return url!;
}

async function openShareLinksDialog(page: Page) {
  await page.getByRole("button", { name: "More room actions" }).click();
  // Scope to the room menu: the sidebar room button's accessible name
  // ("# Share Links Room") also contains "Share links" as a substring.
  await page.locator(".room-more-menu").getByRole("button", { name: "Share links" }).click();
  await expect(page.getByRole("heading", { name: "Share links" })).toBeVisible({ timeout: 15000 });
}

test("a share link opens as a web page, lists in the dialog, and revokes per link (round 10 round 13)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Share Lister", `r13-share-${Date.now()}@example.com`);
  await createRoom(page, "Share Links Room");
  await sendMessage(page, "SHAREME hello world");
  const url = await shareMessage(page, "SHAREME hello world");
  // The copied link is a web URL now, not the raw API URL.
  expect(url).toContain("/shared/messages/");
  expect(url).not.toContain("/api/");
  // The shared page renders the message instead of raw JSON.
  await page.goto(url);
  await expect(page.getByText("SHAREME hello world")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/From a room member/)).toBeVisible();
  await page.goBack();
  await expect(page.locator("header").getByText("Share Links Room")).toBeVisible({ timeout: 15000 });
  // The dialog lists the link with its snippet, expiry and status.
  await openShareLinksDialog(page);
  const dialog = page.locator(".fixed.inset-0.z-50");
  await expect(dialog.getByText("SHAREME hello world")).toBeVisible();
  await expect(dialog.getByText(/Active/)).toBeVisible();
  await expect(dialog.getByText(/Expires/)).toBeVisible();
  await dialog.getByRole("button", { name: "Revoke this link" }).click();
  await expect(dialog.getByText(/Revoked/)).toBeVisible({ timeout: 15000 });
  await dialog.getByRole("button", { name: "Close" }).click();
  // After revoking, the shared page reports the link as unavailable.
  await page.goto(url);
  await expect(page.getByText(/has expired or is unavailable/)).toBeVisible({ timeout: 15000 });
});

test("members only see their own share links in the dialog (round 10 round 13)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Share Owner", `r13-owner-${unique}@example.com`);
    await createRoom(owner, "Share Scope Room");
    await register(member, "Share Member", `r13-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r13-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Share Scope Room")).toBeVisible({ timeout: 30000 });
    await sendMessage(owner, "OWNERLINK note");
    await shareMessage(owner, "OWNERLINK note");
    await sendMessage(member, "MEMBERLINK note");
    await shareMessage(member, "MEMBERLINK note");
    await openShareLinksDialog(owner);
    const ownerDialog = owner.locator(".fixed.inset-0.z-50");
    await expect(ownerDialog.locator("li")).toHaveCount(2);
    await ownerDialog.getByRole("button", { name: "Close" }).click();
    await openShareLinksDialog(member);
    const memberDialog = member.locator(".fixed.inset-0.z-50");
    await expect(memberDialog.locator("li")).toHaveCount(1);
    await expect(memberDialog.getByText("MEMBERLINK note")).toBeVisible();
    await expect(memberDialog.getByText("OWNERLINK note")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the share-links dialog stays usable with 8 links at 390px (round 48)", async ({ browser }) => {
  // Round 48: the dialog card had no max-height and its overlay had no
  // scroll, so with 8 links the card measured 1220px tall in a 659px
  // viewport and the last links + Revoke-all were below the fold with
  // no way to reach them. The card is now capped at the viewport height
  // and scrolls internally. Uses an iPhone 15 context (393x659).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Mobile Share Lister", `r48-share-${Date.now()}@example.com`);
    await createRoom(page, "Mobile Share Room");
    for (let i = 1; i <= 8; i++) {
      const text = `R48LINK${i} ` + "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod ".slice(0, 60);
      await sendMessage(page, text);
      await shareMessage(page, text);
    }
    await openShareLinksDialog(page);
    const card = page.locator(".fixed.inset-0.z-50 > div");
    const viewport = page.viewportSize()!;
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.height, "dialog card height").toBeLessThanOrEqual(viewport.height);
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(viewport.width);
    // The last link's Revoke button must be reachable by scrolling the card.
    await card.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const lastRevoke = card.locator("li", { hasText: "R48LINK8" }).getByRole("button", { name: "Revoke this link" });
    await expect(lastRevoke).toBeVisible();
    const revokeBox = await lastRevoke.boundingBox();
    expect(revokeBox!.y + revokeBox!.height, "last revoke button bottom").toBeLessThanOrEqual(viewport.height);
    // Close still works (Playwright scrolls the button into view).
    await card.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("heading", { name: "Share links" })).toBeHidden();
  } finally {
    await ctx.close();
  }
});

test("the share-links dialog stays usable with 8 links at 320px (round 78)", async ({ browser }) => {
  // Round 78: the round-48 share-links test re-checked at 320px, where
  // the card is only ~288px wide and the 8 links must still scroll
  // inside it with the last Revoke reachable.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Narrow Share Lister", `r78-share-${Date.now()}@example.com`);
    await createRoom(page, "Narrow Share Room");
    for (let i = 1; i <= 8; i++) {
      const text = `R78LINK${i} ` + "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod ".slice(0, 60);
      await sendMessage(page, text);
      await shareMessage(page, text);
    }
    await openShareLinksDialog(page);
    const card = page.locator(".fixed.inset-0.z-50 > div");
    const viewport = page.viewportSize()!;
    const box = await card.boundingBox();
    expect(box, "dialog card box").toBeTruthy();
    expect(box!.height, "dialog card height").toBeLessThanOrEqual(viewport.height);
    expect(box!.width, "dialog card width").toBeLessThanOrEqual(viewport.width);
    await card.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const lastRevoke = card.locator("li", { hasText: "R78LINK8" }).getByRole("button", { name: "Revoke this link" });
    await expect(lastRevoke).toBeVisible();
    const revokeBox = await lastRevoke.boundingBox();
    expect(revokeBox!.y + revokeBox!.height, "last revoke button bottom").toBeLessThanOrEqual(viewport.height);
    await card.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("heading", { name: "Share links" })).toBeHidden();
  } finally {
    await ctx.close();
  }
});

test("a share link can be created from a message at 390px (round 99)", async ({ browser }) => {
  // Round 99: the round-13 share creation flow re-checked at 390px.
  // The dialog bounds were covered in rounds 48/78; this covers the
  // creation action itself at phone widths: the per-message link
  // appears under the article and lists in the Share links dialog.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Share Narrow Lister", `r99-share-${Date.now()}@example.com`);
    await createRoom(page, "Share Narrow Links Room");
    await sendMessage(page, "SHAREME narrow hello");
    const url = await shareMessage(page, "SHAREME narrow hello");
    expect(url).toContain("/shared/messages/");
    expect(url).not.toContain("/api/");
    await openShareLinksDialog(page);
    await expect(page.locator("p.break-all", { hasText: "/shared/messages/" }).first()).toBeVisible({ timeout: 15000 });
    // Scope to the dialog's list item: the room's message list behind
    // the dialog holds the same text.
    await expect(page.getByRole("listitem").getByText("SHAREME narrow hello")).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Share links" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("a share link can be created from a message at 320px (round 112)", async ({ browser }) => {
  // Round 112: the round-99 flow re-checked at 320px, where the •••
  // menu's Share entry and the Share links dialog must still work
  // (dialog bounds were covered at 320px in round 78).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await register(page, "Share Narrow Lister", `r112-share-${Date.now()}@example.com`);
    await createRoom(page, "Share Narrow Links Room");
    await sendMessage(page, "SHAREME narrow hello");
    const url = await shareMessage(page, "SHAREME narrow hello");
    expect(url).toContain("/shared/messages/");
    expect(url).not.toContain("/api/");
    await openShareLinksDialog(page);
    await expect(page.locator("p.break-all", { hasText: "/shared/messages/" }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("listitem").getByText("SHAREME narrow hello")).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Share links" })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
