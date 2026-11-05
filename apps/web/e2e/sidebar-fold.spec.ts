import { expect, test } from "@playwright/test";

test("sidebar folds and expands with the chevron", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Sidebar Tester");
  await page.getByPlaceholder("Email").fill(`sidebar-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });

  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "＋ New room" })).toHaveCount(0);

  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(page.getByRole("button", { name: "＋ New room" })).toBeVisible();
});

test("right side panel folds and reopens with Room info", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Panel Tester");
  await page.getByPlaceholder("Email").fill(`panel-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator(".context nav")).toBeVisible();

  await page.getByRole("button", { name: "Collapse side panel" }).click();
  await expect(page.locator(".context nav")).toHaveCount(0);

  await page.getByRole("button", { name: "Room info" }).click();
  await expect(page.locator(".context nav")).toBeVisible();
});
