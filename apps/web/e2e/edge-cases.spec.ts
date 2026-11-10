import { expect, test } from "@playwright/test";

async function register(page: any) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  const email = "edge-" + Date.now() + "-" + Math.random().toString(36).slice(2) + "@example.com";
  await page.getByPlaceholder("Display name").fill("Edge Case User");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  return { email, password: "safe-password-123" };
}

test("registration errors and login survive a page reload", async ({ page }) => {
  const account = await register(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  // Sign out resets the auth mode to sign-in (round 10 round 42): after
  // registering, the form must NOT stay in Create account mode.
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
  await page.getByPlaceholder("Email").fill(account.email);
  await page.getByPlaceholder("Password (7+ characters)").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid credentials")).toBeVisible();

  await page.getByPlaceholder("Password (7+ characters)").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cr_access_token"))).toBeNull();
  await page.reload();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
});

test("empty rooms handle whitespace, editing, deleting, replies, search, and refresh", async ({ page }) => {
  await register(page);
  await page.getByRole("button", { name: "Create empty room" }).click();
  await page.getByPlaceholder("Room name").fill("Edge Room");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText("Edge Room")).toBeVisible();

  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.fill("   ");
  // Whitespace-only input shows the mic, not Send (mic/Send share one
  // slot since the 2026-11-08 composer rework): there is nothing to
  // send, so no message can be created.
  await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0);
  await expect(page.locator("form.composer button", { hasText: "🎙️" })).toBeVisible();
  await expect(page.getByText("Start the conversation")).toBeVisible();

  await composer.fill("Original edge message");
  await page.getByRole("button", { name: "Send" }).click();
  const message = page.locator("article").getByText("Original edge message", { exact: true });
  await expect(message).toBeVisible({ timeout: 15000 });

  const article = message.locator("xpath=ancestor::article");
  await article.hover();
  await article.getByRole("button", { name: "More actions" }).click();
  await article.getByRole("button", { name: "Edit" }).click();
  await composer.fill("Edited edge message");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("article").getByText("Edited edge message", { exact: true })).toBeVisible();
  await expect(page.getByText("Original edge message", { exact: true })).toHaveCount(0);

  const edited = page.getByText("Edited edge message", { exact: true });
  const editedArticle = edited.locator("xpath=ancestor::article");
  await editedArticle.hover();
  await editedArticle.getByRole("button", { name: "Reply" }).click();
  await expect(page.getByText(/Replying to/)).toBeVisible();
  await composer.fill("A threaded follow-up");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator("article").getByText("A threaded follow-up")).toBeVisible();

  await page.getByPlaceholder("Search messages").fill("does-not-exist");
  await expect(page.getByText("No matching messages")).toBeVisible();
  await page.getByPlaceholder("Search messages").fill("Edited edge message");
  await expect(page.getByText("Edited edge message", { exact: true })).toBeVisible();

  await page.getByPlaceholder("Search messages").fill("");
  const current = page.getByText("Edited edge message", { exact: true });
  const currentArticle = current.locator("xpath=ancestor::article");
  await currentArticle.hover();
  page.once("dialog", (dialog) => dialog.accept());
  await currentArticle.getByRole("button", { name: "More actions" }).click();
  await currentArticle.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("A threaded follow-up")).toBeVisible();
  await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
});

test("memory, decisions, actions, and context visibility persist", async ({ page }) => {
  await register(page);
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();

  await page.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
  await page.getByPlaceholder("e.g. Mom does not eat spicy food").fill("Revoke me later");
  const memoryCreated = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith("/memories"),
  );
  await page.getByRole("button", { name: "Add memory" }).click();
  expect((await memoryCreated).status()).toBe(201);
  const memory = page.getByText("Revoke me later", { exact: true });
  await expect(memory).toBeVisible();
  await page.getByRole("button", { name: "Revoke" }).last().click();
  await expect(page.getByText("Revoke me later", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Plans" }).click();
  await page.getByPlaceholder("What are we planning?").fill("Edge decision");
  await page.getByPlaceholder("Add details, options, or what still needs deciding").fill("A reversible decision");
  await page.getByRole("button", { name: "Create plan" }).click();
  const decision = page.getByText("Edge decision", { exact: true });
  await expect(decision).toBeVisible();
  await page.getByRole("button", { name: "I agree" }).last().click();
  await expect(page.getByText("Everyone agreed", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByPlaceholder("What needs to happen next?").fill("Move me to done");
  await page.getByRole("button", { name: "Add next step" }).click();
  const action = page.getByText("Move me to done");
  await expect(action).toBeVisible();
  // The card carries two selects since round 12 (status first, owner
  // second): .last() used to be the status select and now picks the
  // owner one, which has no DONE option and times out. Scope to the
  // card's first select, like action-status.spec.ts does.
  await page.locator(".context").locator(".rounded-xl", { hasText: "Move me to done" }).locator("select").first().selectOption("DONE");
  await expect(action.locator("..").getByText("✓")).toBeVisible();

  await page.getByRole("button", { name: "Room info" }).click();
  await expect(page.locator(".context nav")).toHaveCount(0);
  await page.getByRole("button", { name: "Room info" }).click();
  await expect(page.locator(".context nav").getByRole("button", { name: "Remember", exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("Move me to done")).toBeVisible();
  await page.getByRole("button", { name: "Plans" }).click();
  await expect(page.getByText("Everyone agreed", { exact: true })).toBeVisible();
});
