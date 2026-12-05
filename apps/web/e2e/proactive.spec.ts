import { expect, test, type Page } from "@playwright/test";

async function register(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Proactive Tester");
  await page.getByPlaceholder("Email").fill(`proactive-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
}

async function createRoomAndHelper(page: Page) {
  await page.getByRole("button", { name: "Create empty room" }).click();
  await page.getByPlaceholder("Room name").fill("Proactive Room");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.locator("header").getByRole("button", { name: /Add helper/ }).click();
  await page.route("**/agents/new", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const data = route.request().postDataJSON();
    await route.continue({ postData: JSON.stringify({ ...data, provider: "mock", model: "deterministic" }) });
  });
  await page.getByPlaceholder("Name, e.g. Planner").fill("Nomi");
  await page.getByPlaceholder("What should this helper help with?").fill("A thoughtful family helper");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByText(/A thoughtful family helper/)).toBeVisible();
}

test("proactive setting saves and a useful non-mention message gets a reply", async ({ page }) => {
  await register(page);
  await createRoomAndHelper(page);

  const proactive = page.getByRole("checkbox", { name: /Occasional proactive replies/ });
  await proactive.check();
  await expect(proactive).toBeChecked();
  await expect(page.getByText("Active", { exact: true })).toBeVisible();

  await page.getByPlaceholder(/Share a thought/).fill("Can you suggest a simple dinner plan for tonight?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator("article").getByText(/I received your request: Can you suggest a simple dinner plan/)).toBeVisible();
});

test("agent progress uses the compact thinking pill", async ({ page }) => {
  await register(page);
  await createRoomAndHelper(page);

  await page.route("**/groups/*/messages", async (route) => {
    if (route.request().method() === "POST") {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
    await route.continue();
  });
  await page.getByPlaceholder(/Share a thought/).fill("@Nomi help with dinner");
  await page.getByRole("button", { name: "Send" }).click();

  // The optimistic run card is up while the POST is still delayed, so
  // this deterministically catches the Generating state: the compact
  // pill in the UI's light sage card palette, not a dark chip.
  const card = page.locator(".agent-run-card.agent-run-generating");
  await expect(card).toBeVisible();
  await expect(card.getByText("Thinking")).toBeVisible();
  const colors = await card.evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, color: style.color };
  });
  expect(colors.background).toBe("rgb(241, 247, 239)");
  expect(colors.color).toBe("rgb(29, 40, 34)");
  const stopColor = await card.getByRole("button", { name: "Stop" }).evaluate((element) => getComputedStyle(element).color);
  expect(stopColor).toBe("rgb(70, 110, 78)");
});
