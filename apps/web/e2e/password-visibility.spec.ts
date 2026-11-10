import { devices, expect, test } from "@playwright/test";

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

test("password field has a show/hide toggle on register at 390px (round 142)", async ({ browser }) => {
  // Round 142: the register toggle re-checked at 390px, where the auth
  // form is narrower and the toggle button sits inside the password
  // field. The toggle must stay inside the viewport and actually flip
  // the input type both ways.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const password = page.getByPlaceholder("Password (7+ characters)");
    await expect(password).toBeVisible();
    await expect(password).toHaveAttribute("type", "password");
    await password.fill("secret-123");
    const viewport = page.viewportSize()!;
    const toggle = page.getByRole("button", { name: "Show password" });
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "show-password toggle box").toBeTruthy();
    expect(toggleBox!.x, "toggle left").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge").toBeLessThanOrEqual(viewport.width);
    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("secret-123");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("secret-123");
  } finally {
    await ctx.close();
  }
});
