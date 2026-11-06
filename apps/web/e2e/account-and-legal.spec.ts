import { expect, test } from "@playwright/test";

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
