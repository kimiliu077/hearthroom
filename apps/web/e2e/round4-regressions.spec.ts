import { expect, test, type Page } from "@playwright/test";

async function register(page: Page, name: string, email?: string, gotoUrl?: string) {
  await page.goto(gotoUrl || "/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email || `r4-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: Page, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

async function sendMessage(page: Page, text: string) {
  await page.getByPlaceholder(/Share a thought/).fill(text);
  await page.keyboard.press("Enter");
  await expect(page.locator("article[data-message-id]").filter({ hasText: text }).first()).toBeVisible();
}

async function addHelper(page: Page, name: string) {
  await page.getByRole("button", { name: "Add helper" }).click();
  await page.getByPlaceholder("Name, e.g. Planner").fill(name);
  await page.getByPlaceholder("What should this helper help with?").fill("Help with plans");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.locator(".agent-strip").getByRole("button", { name })).toBeVisible();
}

test("helper chips stay readable at 320px instead of squashing to the glyph", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Narrow Chip Tester");
  await createRoom(page, "Narrow Chip Room");
  for (const name of ["Alpha", "Beta", "Gamma", "Delta", "AVeryLongHelperNameForTesting12"]) {
    await addHelper(page, name);
  }
  await page.setViewportSize({ width: 320, height: 844 });
  // Before the fix the 5 chips + label + Add button squeezed onto one row
  // and every chip compressed to ~23px wide, showing only the ✦ glyph.
  // With flex-shrink: 0 they wrap to more rows and keep a readable width
  // (short names render at their natural ~57-78px; the long one caps at
  // the 192px max-width with an ellipsis).
  for (const name of ["Alpha", "Beta", "Gamma", "Delta", "AVeryLongHelperNameForTesting12"]) {
    const chip = page.locator(".agent-strip").getByRole("button", { name });
    await chip.scrollIntoViewIfNeeded();
    await expect(chip).toBeVisible();
    const box = await chip.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(50);
    expect(box!.width).toBeLessThanOrEqual(200);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  }
});

test("sending an @-mention closes the suggestion tray and leaves Stop clickable", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Tray Tester");
  await createRoom(page, "Tray Room");
  await addHelper(page, "TrayHelper");
  // Hold the message POST for 15s: send() creates the run card before the
  // POST resolves, so Stop stays clickable for the whole window. Without
  // this the card can vanish before the click lands (the E2E generation
  // fails fast with no Ollama) and the test flakes on Playwright's
  // stability check instead of testing anything.
  await page.route("**/groups/*/messages", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await new Promise((r) => setTimeout(r, 15000));
    await route.continue();
  });
  // Hover the composer so the suggestion tray opens over the message list,
  // exactly where the run card will appear.
  await page.locator("form.composer").hover();
  await expect(page.locator(".tray-panel")).toBeVisible();
  await page.getByPlaceholder(/Share a thought/).fill("@TrayHelper help with dinner");
  await page.keyboard.press("Enter");
  // The tray must be gone, or it covers the run card's Stop button.
  await expect(page.locator(".tray-panel")).toHaveCount(0);
  const runCard = page.locator(".agent-run-card").first();
  await expect(runCard).toBeVisible();
  // Clicking Stop must land on the run card, not be intercepted by the tray.
  await page.locator(".agent-run-stop").first().click();
  await expect(page.locator(".agent-run-card")).toHaveCount(0);
  // Let the held POST through and confirm the room still works.
  await expect(page.locator("article[data-message-id]").filter({ hasText: "help with dinner" }).first()).toBeVisible({ timeout: 30000 });
  await page.unroute("**/groups/*/messages");
  await sendMessage(page, "still usable after stop");
});

test("shrinking the window from desktop to 320px closes the overlay drawer", async ({ page }) => {
  test.setTimeout(180_000);
  await register(page, "Resize Tester");
  await createRoom(page, "Resize Room");
  // At 1280px the drawer is open in the grid by default.
  await expect(page.locator("aside.context")).toHaveCount(1);
  // Dragging the window narrow turns the drawer into a fixed overlay that
  // used to keep covering the thread and intercepting every click.
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(page.locator("aside.context")).toHaveCount(0);
  // The thread must be usable afterwards.
  await sendMessage(page, "still usable after resize");
});
