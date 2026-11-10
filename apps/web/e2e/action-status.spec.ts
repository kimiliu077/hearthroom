import { devices, expect, test, type Page } from "@playwright/test";

// Action status (round 10 round 21): the "Next steps" flow — create an
// action, see it flagged overdue past its due date, mark it DONE — had
// no E2E coverage at all (only the owner dropdown was covered, round
// 12). The probe found the implementation complete (create form,
// OPEN/IN_PROGRESS/DONE/CANCELLED select matching the backend pattern
// exactly, overdue styling); this spec pins the behaviour down.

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

test("an action shows overdue past its due date until marked DONE (round 10 round 21)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Action Owner", `r21-action-${Date.now()}@example.com`);
  await createRoom(page, "Action Status Room");
  const panel = page.locator(".context");
  await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
  await expect(panel.getByPlaceholder("What needs to happen next?")).toBeVisible({ timeout: 15000 });
  await panel.getByPlaceholder("What needs to happen next?").fill("Buy milk");
  await panel.getByLabel("Optional reminder").fill("2020-01-01T09:00");
  await panel.getByRole("button", { name: "Add next step" }).click();
  await expect(panel.getByText(/○ Buy milk/)).toBeVisible({ timeout: 15000 });
  await expect(panel.getByText(/Overdue/)).toBeVisible();
  const card = panel.locator(".rounded-xl", { hasText: "Buy milk" });
  await card.locator("select").first().selectOption("DONE");
  await expect(panel.getByText(/✓ Buy milk/)).toBeVisible({ timeout: 15000 });
  await expect(panel.getByText(/Overdue/)).toHaveCount(0);
});

test("an action card fits at 390px with a long title (round 60)", async ({ browser }) => {
  // Round 60: the action card title sits in a bare <span> that is a
  // flex item with no min-w-0 and no break-words — the same shape as
  // the round-59 decision bug. A 60-char unbroken title must wrap
  // inside the 361px drawer, not push the status select out.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await register(page, "Action Mobile", `r60-action-${Date.now()}@example.com`);
    await createRoom(page, "Action Mobile Room");
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    const panel = page.locator(".context");
    await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await expect(panel.getByPlaceholder("What needs to happen next?")).toBeVisible({ timeout: 15000 });
    const viewport = page.viewportSize()!;
    const longTitle = "A".repeat(60);
    await panel.getByPlaceholder("What needs to happen next?").fill(longTitle);
    await panel.getByRole("button", { name: "Add next step" }).click();
    await expect(panel.getByText(new RegExp(longTitle.slice(0, 20)))).toBeVisible({ timeout: 15000 });
    const titleBox = await panel.getByText(new RegExp(longTitle.slice(0, 20))).boundingBox();
    expect(titleBox, "action title box").toBeTruthy();
    expect(titleBox!.x, "title left").toBeGreaterThanOrEqual(0);
    expect(titleBox!.x + titleBox!.width, "title right edge").toBeLessThanOrEqual(viewport.width);
    const card = panel.locator(".rounded-xl", { hasText: longTitle.slice(0, 20) });
    const statusSelect = card.locator("select").first();
    const selectBox = await statusSelect.boundingBox();
    expect(selectBox, "status select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "status select right edge").toBeLessThanOrEqual(viewport.width);
  } finally {
    await ctx.close();
  }
});
