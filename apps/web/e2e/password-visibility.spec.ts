import { expect, test } from "@playwright/test";

test("password field has a show/hide toggle on sign-in", async ({ page }) => {
  await page.goto("/");
  const password = page.getByPlaceholder("Password (7+ characters)");
  await expect(password).toBeVisible();
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toHaveAttribute("minlength", "7");

  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveAttribute("minlength", "7");

  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("password field has a show/hide toggle on register", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  const password = page.getByPlaceholder("Password (7+ characters)");
  await expect(password).toBeVisible();
  await expect(password).toHaveAttribute("type", "password");

  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
});
