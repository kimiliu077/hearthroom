import { expect, test, type Page } from "@playwright/test";

// Event end time (round 10 round 18): FamilyEvent had no end time (new
// migration 0016 adds a nullable ends_at). The create and edit forms
// take an optional end time, the card shows it, and an end at or before
// the start is rejected.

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
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
}

async function createRoom(page: Page, name: string) {
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText(name)).toBeVisible();
}

async function openEvents(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "Events", exact: true }).click();
  await expect(page.getByPlaceholder("Event name")).toBeVisible({ timeout: 15000 });
}

async function eventsEnd(page: Page) {
  return page.evaluate(async () => {
    const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
    const events = await (await fetch(`http://127.0.0.1:8100/groups/${groups[0].id}/events`, { credentials: "include" })).json();
    return events[0]?.ends_at ?? null;
  });
}

test("an event can be created and edited with an end time (round 10 round 18)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "End Time Owner", `r18-end-${Date.now()}@example.com`);
  await createRoom(page, "Event End Room");
  await openEvents(page);
  const panel = page.locator(".context");
  await panel.getByPlaceholder("Event name").fill("Movie night");
  await panel.locator('input[name="starts_at"]').fill("2030-01-02T18:00");
  await panel.locator('input[name="ends_at"]').fill("2030-01-02T20:30");
  await panel.getByPlaceholder("Location (optional)").fill("Cinema");
  await panel.getByRole("button", { name: "Add reminder" }).click();
  await expect(panel.getByText("Movie night")).toBeVisible({ timeout: 15000 });
  // The card shows the end time after the start ("… to …").
  await expect(panel.locator("small", { hasText: "to" })).toBeVisible();
  await expect.poll(() => eventsEnd(page), { timeout: 15000 }).toMatch(/^2030-01-02T20:30:00/);
  // Edit the end time later, then clear it.
  await panel.getByRole("button", { name: "Edit event" }).click();
  await expect(panel.getByLabel("End time", { exact: true })).toHaveValue("2030-01-02T20:30");
  await panel.getByLabel("End time", { exact: true }).fill("2030-01-02T21:00");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => eventsEnd(page), { timeout: 15000 }).toMatch(/^2030-01-02T21:00:00/);
  await panel.getByRole("button", { name: "Edit event" }).click();
  await panel.getByLabel("End time", { exact: true }).fill("");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => eventsEnd(page), { timeout: 15000 }).toBe(null);
  await expect(panel.locator("small", { hasText: "to" })).toHaveCount(0);
});
