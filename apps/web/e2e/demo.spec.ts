import { test, expect } from "@playwright/test";
test("new user completes the interactive collaboration demo", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByPlaceholder("Display name").fill("E2E User");
  await page.getByPlaceholder("Email").fill(`e2e-${Date.now()}@example.com`);
  await page
    .getByPlaceholder("Password (10+ characters)")
    .fill("safe-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Start collaborating")).toBeVisible();
  await page.getByRole("button", { name: "Try interactive demo" }).click();
  await expect(
    page.locator("header").getByText("CommonRoom Demo"),
  ).toBeVisible();
  await expect(
    page.getByText(/Turns discussion into a concrete plan/),
  ).toBeVisible();
  await page
    .getByPlaceholder(/Message the room/)
    .fill("@Planner propose three next steps");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(
    page.getByText("@Planner propose three next steps", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/I received your request/)).toBeVisible();
  await page.getByRole("button", { name: "Memory" }).click();
  await page
    .getByPlaceholder("Add an intentional shared fact")
    .fill("The beta starts Monday.");
  await page.getByRole("button", { name: "Add memory" }).click();
  await expect(page.getByText("The beta starts Monday.")).toBeVisible();
  await page.getByRole("button", { name: "Decisions" }).click();
  await page.getByPlaceholder("Decision title").fill("Ship the beta");
  await page
    .getByPlaceholder("What is being decided?")
    .fill("Begin with invited design partners.");
  await page.getByRole("button", { name: "Propose" }).click();
  await expect(page.getByText("Ship the beta")).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).last().click();
  await expect(page.getByText("APPROVED", { exact: true })).toBeVisible();
});
