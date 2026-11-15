import { devices, expect, test } from "@playwright/test";

// Regression for: run cards used to sit at the end of the message list,
// above the composer, instead of under the message they reply to.
// A Failed card is used because it persists (a Generating pill with a
// mock agent would vanish in milliseconds): an agent with a cloud
// provider and no key fails, and its Failed card must be the element
// immediately following its triggering message in the DOM.
test("run card attaches under its triggering message", async ({ page }) => {
  // The Failed card normally appears in under a second (the no-key
  // provider fails instantly). If the page's WebSocket misses the
  // agent.error burst, the card only appears via the send path's 180s
  // fallback — so the wait must outlast 180s (CI #263: 60s was not
  // enough when the WS event was lost).
  test.setTimeout(300_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Attach Tester");
  await page.getByPlaceholder("Email").fill(`attach-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Create empty room" }).click();
  await page.getByPlaceholder("Room name").fill("Attach Room");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("button", { name: "Add helper" }).click();
  // A Failed card is used because it persists (a Generating pill with a
  // mock agent would vanish in milliseconds): an agent with a cloud
  // provider and no key fails instantly inside the adapter (no network
  // call), and its Failed card (with Retry) stays up. The form submits
  // without a key because the route below rewrites the provider after
  // the form's own validation. (An Ollama agent used to be used here,
  // but on the Mac runner the run stayed "Thinking" for 59s: something
  // accepts connections on 11435 without responding, so the
  // connection-refused fast fail never happened.)
  await page.route("**/agents/new", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const data = route.request().postDataJSON();
    await route.continue({ postData: JSON.stringify({ ...data, provider: "openai", model: "gpt-4o-mini" }) });
  });
  await page.getByPlaceholder("Name, e.g. Planner").fill("Cloudy");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByText("Add a helpful AI")).toBeHidden();

  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.fill("a plain first message");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("article").getByText("a plain first message", { exact: true })).toBeVisible();
  await composer.fill("@Cloudy hello");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const failed = page.locator(".agent-run-card.agent-run-failed");
  await expect(failed).toBeVisible({ timeout: 200_000 });

  const attached = await page.evaluate(() => {
    const articles = [...document.querySelectorAll("article[data-message-id]")];
    const trigger = articles.find((a) => a.textContent?.includes("@Cloudy hello"));
    if (!trigger) return "trigger not found";
    const next = trigger.nextElementSibling;
    return next ? next.className : "no next sibling";
  });
  expect(attached).toContain("agent-run-failed");
});

test("run card attaches under its triggering message at 390px (round 147)", async ({ browser }) => {
  // Round 147: the run-card attachment oracle re-checked at 390px, where
  // the message list is narrower. Phone-safe registration (round 46) and
  // the round-136 sidebar "New room" flow. A Failed card is used because
  // it persists (a Generating pill with a mock agent would vanish in
  // milliseconds): an Ollama agent with no server listening fails fast.
  test.setTimeout(300_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Attach Narrow Tester");
    await page.getByPlaceholder("Email").fill(`attach-narrow-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Attach Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Attach Narrow Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    // Same no-key cloud provider as the first test: it fails instantly
    // in the adapter with no network call (see the comment above).
    await page.route("**/agents/new", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const data = route.request().postDataJSON();
      await route.continue({ postData: JSON.stringify({ ...data, provider: "openai", model: "gpt-4o-mini" }) });
    });
    await page.getByPlaceholder("Name, e.g. Planner").fill("CloudyNarrow");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden();

    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.fill("a plain first message");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("article").getByText("a plain first message", { exact: true })).toBeVisible();
    await composer.fill("@CloudyNarrow hello");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const failed = page.locator(".agent-run-card.agent-run-failed");
    await expect(failed).toBeVisible({ timeout: 200_000 });

    const attached = await page.evaluate(() => {
      const articles = [...document.querySelectorAll("article[data-message-id]")];
      const trigger = articles.find((a) => a.textContent?.includes("@CloudyNarrow hello"));
      if (!trigger) return "trigger not found";
      const next = trigger.nextElementSibling;
      return next ? next.className : "no next sibling";
    });
    expect(attached).toContain("agent-run-failed");
  } finally {
    await ctx.close();
  }
});
