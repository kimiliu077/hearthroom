import { devices, expect, test } from "@playwright/test";

test("a manually entered dead invitation code is called out, not confirmed", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  const invitation = page.getByLabel("Invitation code");
  await expect(invitation).toBeVisible();
  await invitation.fill("a".repeat(48));
  await expect(invitation).toHaveValue("a".repeat(48));
  // A code that does not inspect successfully used to show a false
  // "✓ Invitation loaded" confirmation (round-6 P1-2): the dead link
  // must be called out instead, with no confirmation anywhere.
  await expect(page.getByText("This invitation link is invalid or expired.")).toBeVisible();
  await expect(page.getByText("Invitation loaded")).toHaveCount(0);
});

test("verified accounts return to sign in instead of registration", async ({ page }) => {
  await page.goto("/?mode=signin&verified=1");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page.getByText("Email verified. Sign in to continue.")).toBeVisible();
  await expect(page.getByPlaceholder("Display name")).toHaveCount(0);
  await expect(page).not.toHaveURL(/verified|mode=signin/);
});

test("registration requires terms and public legal pages are readable", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Legal Tester");
  await page.getByPlaceholder("Email").fill(`legal-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("checkbox")).not.toBeChecked();
  await expect(page.getByText("Make plans together")).not.toBeVisible();
  await page.getByRole("link", { name: "Privacy Policy" }).click();
  await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
  await expect(page.getByText("CommonRoom is not end-to-end encrypted.")).toBeVisible();
  await page.goto("/terms");
  await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
  await page.goto("/data-deletion");
  await expect(page.getByRole("heading", { name: "Data deletion" })).toBeVisible();
});

test("forgot password response does not disclose account existence", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  // The forgot-password form only shows its message via the React submit
  // handler. Clicking Send before hydration lets the browser do a native
  // GET submit (?email=...) and the message never appears, which is what
  // failed once in CI. Wait for the page to settle first.
  await page.waitForLoadState("networkidle");
  await page.locator('input[name="email"]').fill(`missing-${Date.now()}@example.com`);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status")).toHaveText("If an account exists, a reset link has been sent.");
});

test("admin page is denied to a normal signed-in user", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Normal User");
  await page.getByPlaceholder("Email").fill(`normal-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.goto("/admin");
  await expect(page.getByText("Administrator access is required.", { exact: true })).toBeVisible();
});

test("forgot password request works at 390px (round 92)", async ({ browser }) => {
  // Round 92: the forgot-password request flow re-checked at 390px.
  // The form lives on its own /forgot-password page (not inside the
  // hidden Welcome section), so the link, the input and the Send
  // button must all fit and the non-disclosing status must appear.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await page.waitForLoadState("networkidle");
    const viewport = page.viewportSize()!;
    const sendBtn = page.getByRole("button", { name: "Send reset link" });
    await expect(sendBtn).toBeVisible({ timeout: 15000 });
    const sendBox = await sendBtn.boundingBox();
    expect(sendBox, "send button box").toBeTruthy();
    expect(sendBox!.x + sendBox!.width, "send button right edge").toBeLessThanOrEqual(viewport.width);
    await page.locator('input[name="email"]').fill(`missing-${Date.now()}@example.com`);
    await sendBtn.click();
    await expect(page.getByRole("status")).toHaveText("If an account exists, a reset link has been sent.");
  } finally {
    await ctx.close();
  }
});

test("forgot password request works at 320px (round 118)", async ({ browser }) => {
  // Round 118: the round-92 flow re-checked at 320px. The form lives
  // on its own /forgot-password page (not inside the hidden Welcome
  // section), so the link, the input and the Send button must all fit
  // and the non-disclosing status must appear.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await page.waitForLoadState("networkidle");
    const viewport = page.viewportSize()!;
    const sendBtn = page.getByRole("button", { name: "Send reset link" });
    await expect(sendBtn).toBeVisible({ timeout: 15000 });
    const sendBox = await sendBtn.boundingBox();
    expect(sendBox, "send button box").toBeTruthy();
    expect(sendBox!.x + sendBox!.width, "send button right edge").toBeLessThanOrEqual(viewport.width);
    await page.locator('input[name="email"]').fill(`missing-${Date.now()}@example.com`);
    await sendBtn.click();
    await expect(page.getByRole("status")).toHaveText("If an account exists, a reset link has been sent.");
  } finally {
    await ctx.close();
  }
});

test("terms and public legal pages are readable at 390px (round 176)", async ({ browser }) => {
  // Round 176: the desktop legal-pages flow re-checked at 390px.
  // The register form must still block submission without the terms
  // checkbox, the Privacy Policy link must open the policy (with the
  // not-end-to-end-encrypted disclosure), and /terms and
  // /data-deletion must render without horizontal overflow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Legal Narrow");
    await page.getByPlaceholder("Email").fill(`legal-narrow-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("checkbox")).not.toBeChecked();
    const viewport = page.viewportSize()!;
    const noOverflow = async () => {
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth, "no horizontal overflow").toBeLessThanOrEqual(viewport.width);
    };
    await page.getByRole("link", { name: "Privacy Policy" }).click();
    await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByText("CommonRoom is not end-to-end encrypted.")).toBeVisible();
    await noOverflow();
    await page.goto("/terms");
    await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
    await noOverflow();
    await page.goto("/data-deletion");
    await expect(page.getByRole("heading", { name: "Data deletion" })).toBeVisible();
    await noOverflow();
  } finally {
    await ctx.close();
  }
});

test("terms and public legal pages are readable at 320px (round 196)", async ({ browser }) => {
  // Round 196: the round-176 legal-pages flow re-checked at 320px.
  // The register form must still block submission without the terms
  // checkbox, the Privacy Policy link must open the policy (with the
  // not-end-to-end-encrypted disclosure), and /terms and
  // /data-deletion must render without horizontal overflow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Legal 320");
    await page.getByPlaceholder("Email").fill(`legal-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("checkbox")).not.toBeChecked();
    const viewport = page.viewportSize()!;
    const noOverflow = async () => {
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth, "no horizontal overflow").toBeLessThanOrEqual(viewport.width);
    };
    await page.getByRole("link", { name: "Privacy Policy" }).click();
    await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByText("CommonRoom is not end-to-end encrypted.")).toBeVisible();
    await noOverflow();
    await page.goto("/terms");
    await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
    await noOverflow();
    await page.goto("/data-deletion");
    await expect(page.getByRole("heading", { name: "Data deletion" })).toBeVisible();
    await noOverflow();
  } finally {
    await ctx.close();
  }
});

test("terms and public legal pages are readable on Pixel 6a (round 248)", async ({ browser }) => {
  // Round 248: the round-176/196 legal-pages flow re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF 2.625).
  // The register form must still block submission without the terms
  // checkbox, the Privacy Policy link must open the policy (with the
  // not-end-to-end-encrypted disclosure), and /terms and
  // /data-deletion must render without horizontal overflow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Legal P6a");
    await page.getByPlaceholder("Email").fill(`legal-p6a-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("checkbox")).not.toBeChecked();
    const viewport = page.viewportSize()!;
    const noOverflow = async () => {
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth, "no horizontal overflow").toBeLessThanOrEqual(viewport.width);
    };
    await page.getByRole("link", { name: "Privacy Policy" }).click();
    await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByText("CommonRoom is not end-to-end encrypted.")).toBeVisible();
    await noOverflow();
    await page.goto("/terms");
    await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
    await noOverflow();
    await page.goto("/data-deletion");
    await expect(page.getByRole("heading", { name: "Data deletion" })).toBeVisible();
    await noOverflow();
  } finally {
    await ctx.close();
  }
});

test("terms and public legal pages are readable on Galaxy S24 (round 431)", async ({ browser }) => {
  // Round 431: the round-176 legal-pages flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3 — the narrowest real device). The
  // register form must still block submission without the terms
  // checkbox, the Privacy Policy link must open the policy (with
  // the not-end-to-end-encrypted disclosure), and /terms and
  // /data-deletion must render without horizontal overflow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Legal S24");
    await page.getByPlaceholder("Email").fill(`legal-s24-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("checkbox")).not.toBeChecked();
    const viewport = page.viewportSize()!;
    const noOverflow = async () => {
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth, "no horizontal overflow").toBeLessThanOrEqual(viewport.width);
    };
    await page.getByRole("link", { name: "Privacy Policy" }).click();
    await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByText("CommonRoom is not end-to-end encrypted.")).toBeVisible();
    await noOverflow();
    await page.goto("/terms");
    await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
    await noOverflow();
    await page.goto("/data-deletion");
    await expect(page.getByRole("heading", { name: "Data deletion" })).toBeVisible();
    await noOverflow();
  } finally {
    await ctx.close();
  }
});

test("terms and public legal pages are readable on iPhone SE (round 432)", async ({ browser }) => {
  // Round 432: the round-176 legal-pages flow (iPhone 15) and
  // round 431 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). The register
  // form must still block submission without the terms checkbox,
  // the Privacy Policy link must open the policy (with the
  // not-end-to-end-encrypted disclosure), and /terms and
  // /data-deletion must render without horizontal overflow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Legal SE");
    await page.getByPlaceholder("Email").fill(`legal-se-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("checkbox")).not.toBeChecked();
    const viewport = page.viewportSize()!;
    const noOverflow = async () => {
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth, "no horizontal overflow").toBeLessThanOrEqual(viewport.width);
    };
    await page.getByRole("link", { name: "Privacy Policy" }).click();
    await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByText("CommonRoom is not end-to-end encrypted.")).toBeVisible();
    await noOverflow();
    await page.goto("/terms");
    await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
    await noOverflow();
    await page.goto("/data-deletion");
    await expect(page.getByRole("heading", { name: "Data deletion" })).toBeVisible();
    await noOverflow();
  } finally {
    await ctx.close();
  }
});

test("terms and public legal pages are readable on iPhone 14 (round 433)", async ({ browser }) => {
  // Round 433: the round-176 legal-pages flow (iPhone 15), round
  // 431 (Galaxy S24) and round 432 (iPhone SE) re-checked on the
  // iPhone 14 device profile (390x844, touch + mobile UA + DSF
  // 3). The register form must still block submission without the
  // terms checkbox, the Privacy Policy link must open the policy
  // (with the not-end-to-end-encrypted disclosure), and /terms
  // and /data-deletion must render without horizontal overflow.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Legal 14");
    await page.getByPlaceholder("Email").fill(`legal-14-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("checkbox")).not.toBeChecked();
    const viewport = page.viewportSize()!;
    const noOverflow = async () => {
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth, "no horizontal overflow").toBeLessThanOrEqual(viewport.width);
    };
    await page.getByRole("link", { name: "Privacy Policy" }).click();
    await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByText("CommonRoom is not end-to-end encrypted.")).toBeVisible();
    await noOverflow();
    await page.goto("/terms");
    await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
    await noOverflow();
    await page.goto("/data-deletion");
    await expect(page.getByRole("heading", { name: "Data deletion" })).toBeVisible();
    await noOverflow();
  } finally {
    await ctx.close();
  }
});

test("terms and public legal pages are readable on Pixel 6 (round 434)", async ({ browser }) => {
  // Round 434: the round-176 legal-pages flow (iPhone 15), round
  // 431 (Galaxy S24), round 432 (iPhone SE) and round 433
  // (iPhone 14) re-checked on the Pixel 6 device profile
  // (412x915, touch + mobile UA + DSF 2.625). The register form
  // must still block submission without the terms checkbox, the
  // Privacy Policy link must open the policy (with the
  // not-end-to-end-encrypted disclosure), and /terms and
  // /data-deletion must render without horizontal overflow. This
  // completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Legal 6");
    await page.getByPlaceholder("Email").fill(`legal-6-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("checkbox")).not.toBeChecked();
    const viewport = page.viewportSize()!;
    const noOverflow = async () => {
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth, "no horizontal overflow").toBeLessThanOrEqual(viewport.width);
    };
    await page.getByRole("link", { name: "Privacy Policy" }).click();
    await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByText("CommonRoom is not end-to-end encrypted.")).toBeVisible();
    await noOverflow();
    await page.goto("/terms");
    await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
    await noOverflow();
    await page.goto("/data-deletion");
    await expect(page.getByRole("heading", { name: "Data deletion" })).toBeVisible();
    await noOverflow();
  } finally {
    await ctx.close();
  }
});
