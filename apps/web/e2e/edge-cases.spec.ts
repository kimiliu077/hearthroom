import { expect, test } from "@playwright/test";

async function register(page: any) {
  await page.goto("/");
  const email = "edge-" + Date.now() + "-" + Math.random().toString(36).slice(2) + "@example.com";
  await page.getByPlaceholder("Display name").fill("Edge Case User");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (10+ characters)").fill("safe-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Start collaborating")).toBeVisible();
  return { email, password: "safe-password-123" };
}

test("registration errors and login survive a page reload", async ({ page }) => {
  const account = await register(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();

  await page.getByText("Already registered? Sign in").click();
  await page.getByPlaceholder("Email").fill(account.email);
  await page.getByPlaceholder("Password (10+ characters)").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid credentials")).toBeVisible();

  await page.getByPlaceholder("Password (10+ characters)").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Start collaborating")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Start collaborating")).toBeVisible();
});

test("empty rooms handle whitespace, editing, deleting, replies, search, and refresh", async ({ page }) => {
  await register(page);
  page.once("dialog", (dialog) => dialog.accept("Edge Room"));
  await page.getByRole("button", { name: "Create empty room" }).click();
  await expect(page.locator("header").getByText("Edge Room")).toBeVisible();

  const composer = page.getByPlaceholder(/Message the room/);
  await composer.fill("   ");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Start the conversation")).toBeVisible();

  await composer.fill("Original edge message");
  await page.getByRole("button", { name: "Send" }).click();
  const message = page.getByText("Original edge message", { exact: true });
  await expect(message).toBeVisible();

  const article = message.locator("xpath=ancestor::article");
  await article.hover();
  await article.getByRole("button", { name: "Edit" }).click();
  await composer.fill("Edited edge message");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Edited edge message", { exact: true })).toBeVisible();
  await expect(page.getByText("Original edge message", { exact: true })).toHaveCount(0);

  const edited = page.getByText("Edited edge message", { exact: true });
  const editedArticle = edited.locator("xpath=ancestor::article");
  await editedArticle.hover();
  await editedArticle.getByRole("button", { name: "Reply" }).click();
  await expect(page.getByText(/Replying to/)).toBeVisible();
  await composer.fill("A threaded follow-up");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("A threaded follow-up")).toBeVisible();

  await page.getByPlaceholder("Search messages").fill("does-not-exist");
  await expect(page.getByText("No matching messages")).toBeVisible();
  await page.getByPlaceholder("Search messages").fill("Edited edge message");
  await expect(page.getByText("Edited edge message", { exact: true })).toBeVisible();

  await page.getByPlaceholder("Search messages").fill("");
  const current = page.getByText("Edited edge message", { exact: true });
  const currentArticle = current.locator("xpath=ancestor::article");
  await currentArticle.hover();
  page.once("dialog", (dialog) => dialog.accept());
  await currentArticle.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("A threaded follow-up")).toBeVisible();
  await expect(page.getByText("Edited edge message", { exact: true })).toHaveCount(0);
});

test("memory, decisions, actions, and context visibility persist", async ({ page }) => {
  await register(page);
  await page.getByRole("button", { name: "Try interactive demo" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();

  await page.getByRole("button", { name: "Memory" }).click();
  await page.getByPlaceholder("Add an intentional shared fact").fill("Revoke me later");
  await page.getByRole("button", { name: "Add memory" }).click();
  const memory = page.getByText("Revoke me later", { exact: true });
  await expect(memory).toBeVisible();
  await page.getByRole("button", { name: "Revoke" }).last().click();
  await expect(page.getByText("Revoke me later", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Decisions" }).click();
  await page.getByPlaceholder("Decision title").fill("Edge decision");
  await page.getByPlaceholder("What is being decided?").fill("A reversible decision");
  await page.getByRole("button", { name: "Propose" }).click();
  const decision = page.getByText("Edge decision", { exact: true });
  await expect(decision).toBeVisible();
  await decision.locator("..").getByRole("button", { name: "Approve" }).click();
  await expect(decision.locator("..").getByText("APPROVED", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByPlaceholder("Add an action item").fill("Move me to done");
  await page.getByRole("button", { name: "Add task" }).click();
  const action = page.getByText("Move me to done");
  await expect(action).toBeVisible();
  await page.getByRole("combobox").last().selectOption("DONE");
  await expect(action.locator("..").getByText("✓")).toBeVisible();

  await page.getByRole("button", { name: "Context" }).click();
  await expect(page.getByRole("button", { name: "Memory" })).toHaveCount(0);
  await page.getByRole("button", { name: "Context" }).click();
  await expect(page.getByRole("button", { name: "Memory" })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Actions" }).click();
  await expect(page.getByText("Move me to done")).toBeVisible();
  await page.getByRole("button", { name: "Decisions" }).click();
  await expect(page.getByText("APPROVED", { exact: true })).toBeVisible();
});
