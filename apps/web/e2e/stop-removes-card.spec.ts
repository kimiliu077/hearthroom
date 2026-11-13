import { devices, expect, test } from "@playwright/test";

test("stopping a Thinking run removes its card", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Stop Tester");
  await page.getByPlaceholder("Email").fill(`stop-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("CommonRoom Demo")).toBeVisible();

  // The run card is only created when the @-mention matches a loaded agent,
  // and ctx.agents arrives with the first /context refresh after room
  // entry. Sending before that loads silently drops the mention (no card
  // ever appears) — on a slow runner the test raced the fetch and flaked
  // on the toHaveCount(1) below. Wait for the Planner chip first.
  await expect(page.locator(".agent-strip").getByRole("button", { name: "Planner" })).toBeVisible();

  // Hold the message POST so the optimistic Thinking card stays up
  // long enough to Stop it; the DELETE cancel endpoint always succeeds
  // and emits agent.cancelled even with no server task yet.
  await page.route("**/groups/*/messages", async (route) => {
    await new Promise((r) => setTimeout(r, 15000));
    await route.continue();
  });
  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.click();
  await composer.fill("@Planner hi");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const card = page.locator(".agent-run-card");
  await expect(card).toHaveCount(1);
  await expect(card.getByText("Thinking")).toBeVisible();
  // Scoped to the run card: the sidebar display-name button is
  // "◎ Stop Tester", which a bare { name: "Stop" } also matches.
  await card.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(card).toHaveCount(0);
});

test("stopping a Thinking run removes its card at 390px (round 166)", async ({ browser }) => {
  // Round 166: the desktop Stop flow re-checked at 390px with the
  // iPhone 15 device profile. The desktop test uses the demo room;
  // here a real room + Ollama helper is used instead (the demo entry
  // sits behind the welcome hero, hidden at phone widths). Same
  // route-hold trick: the message POST is delayed 15s so the
  // optimistic Thinking card stays up long enough to Stop it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop Narrow Tester");
    await page.getByPlaceholder("Email").fill(`stop-narrow-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Stop Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Stop Narrow Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("StopHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("test helper");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "StopHelper" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@StopHelper hi");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("stopping a Thinking run removes its card at 320px (round 188)", async ({ browser }) => {
  // Round 188: the round-166 Stop flow re-checked at 320px. Same
  // route-hold trick: the message POST is delayed 15s so the
  // optimistic Thinking card stays up long enough to Stop it. The
  // card and its Stop button must fit in 320px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop 320 Tester");
    await page.getByPlaceholder("Email").fill(`stop-320-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Stop 320 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Stop 320 Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("StopHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("test helper");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "StopHelper" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@StopHelper hi");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    const cardBox = await card.boundingBox();
    expect(cardBox, "run card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "run card right edge").toBeLessThanOrEqual(320);
    const stopBtn = card.getByRole("button", { name: "Stop", exact: true });
    const stopBox = await stopBtn.boundingBox();
    expect(stopBox, "stop button box").toBeTruthy();
    expect(stopBox!.x + stopBox!.width, "stop button right edge").toBeLessThanOrEqual(320);
    await stopBtn.click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("stopping a Thinking run removes its card on Pixel 6a (round 239)", async ({ browser }) => {
  // Round 239: the round-166/188 Stop flow re-checked on the Pixel 6a
  // device profile (412x892, touch + mobile UA + DSF 2.625). Same
  // route-hold trick: the message POST is delayed 15s so the
  // optimistic Thinking card stays up long enough to Stop it. The
  // card and its Stop button must fit in 412px.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop P6a Tester");
    await page.getByPlaceholder("Email").fill(`stop-p6a-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Stop P6a Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Stop P6a Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("StopHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("test helper");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "StopHelper" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@StopHelper hi");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    const cardBox = await card.boundingBox();
    expect(cardBox, "run card box").toBeTruthy();
    expect(cardBox!.x + cardBox!.width, "run card right edge").toBeLessThanOrEqual(412);
    const stopBtn = card.getByRole("button", { name: "Stop", exact: true });
    const stopBox = await stopBtn.boundingBox();
    expect(stopBox, "stop button box").toBeTruthy();
    expect(stopBox!.x + stopBox!.width, "stop button right edge").toBeLessThanOrEqual(412);
    await stopBtn.click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("stopping a Thinking run removes its card on Galaxy S24 (round 539)", async ({ browser }) => {
  // Round 539: the round-166 Stop flow (iPhone 15) re-checked on
  // the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). A real room + Ollama helper
  // is used (the demo entry sits behind the welcome hero, hidden at
  // phone widths). Same route-hold trick: the message POST is
  // delayed 15s so the optimistic Thinking card stays up long enough
  // to Stop it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop S24 Tester");
    await page.getByPlaceholder("Email").fill(`stop-s24-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Stop S24 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Stop S24 Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("StopHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("test helper");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "StopHelper" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@StopHelper hi");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("stopping a Thinking run removes its card on iPhone SE (round 540)", async ({ browser }) => {
  // Round 540: the round-166 Stop flow (iPhone 15) and round 539
  // (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). A real room + Ollama
  // helper is used (the demo entry sits behind the welcome hero,
  // hidden at phone widths). Same route-hold trick: the message
  // POST is delayed 15s so the optimistic Thinking card stays up
  // long enough to Stop it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop SE Tester");
    await page.getByPlaceholder("Email").fill(`stop-se-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Stop SE Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Stop SE Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("StopHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("test helper");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "StopHelper" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@StopHelper hi");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("stopping a Thinking run removes its card on iPhone 14 (round 541)", async ({ browser }) => {
  // Round 541: the round-166 Stop flow (iPhone 15), round 539
  // (Galaxy S24) and round 540 (iPhone SE) re-checked on the iPhone
  // 14 device profile (390x844, touch + mobile UA + DSF 3). A real
  // room + Ollama helper is used (the demo entry sits behind the
  // welcome hero, hidden at phone widths). Same route-hold trick:
  // the message POST is delayed 15s so the optimistic Thinking card
  // stays up long enough to Stop it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop 14 Tester");
    await page.getByPlaceholder("Email").fill(`stop-14-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Stop 14 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Stop 14 Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("StopHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("test helper");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "StopHelper" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@StopHelper hi");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test("stopping a Thinking run removes its card on Pixel 6 (round 542)", async ({ browser }) => {
  // Round 542: the round-166 Stop flow (iPhone 15), round 539
  // (Galaxy S24), round 540 (iPhone SE) and round 541 (iPhone 14)
  // re-checked on the Pixel 6 device profile (412x915, touch +
  // mobile UA + DSF 2.625). A real room + Ollama helper is used
  // (the demo entry sits behind the welcome hero, hidden at phone
  // widths). Same route-hold trick: the message POST is delayed 15s
  // so the optimistic Thinking card stays up long enough to Stop it.
  // This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Stop 6 Tester");
    await page.getByPlaceholder("Email").fill(`stop-6-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Stop 6 Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Stop 6 Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("StopHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("test helper");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.locator(".agent-strip").getByRole("button", { name: "StopHelper" })).toBeVisible();
    await page.route("**/groups/*/messages", async (route) => {
      await new Promise((r) => setTimeout(r, 15000));
      await route.continue();
    });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@StopHelper hi");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const card = page.locator(".agent-run-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Thinking")).toBeVisible();
    await card.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
