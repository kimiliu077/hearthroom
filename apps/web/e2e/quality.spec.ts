import { expect, test, type Page } from "@playwright/test";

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
  await expect(page.getByRole("button", { name: "Room summary" })).toHaveCount(0);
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
