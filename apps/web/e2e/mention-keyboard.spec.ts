import { devices, expect, test } from "@playwright/test";

test("mention dropdown is keyboard-selectable", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Mention Tester");
  await page.getByPlaceholder("Email").fill(`mention-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible();

  const composer = page.getByPlaceholder(/Share a thought/);
  await composer.click();
  await composer.fill("@");
  // Two demo agents in the listbox, order is whatever the API returns.
  // ArrowDown must move the highlight from the first to the second one,
  // and Enter must pick the highlighted one instead of sending.
  const options = page.locator('[role="listbox"] button');
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
  const secondLabel = await options.nth(1).locator("b").innerText();
  const secondName = secondLabel.replace("✦ ", "").trim();
  await composer.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await composer.press("Enter");
  await expect(composer).toHaveValue(`@${secondName} `);
  // If Enter had sent instead of choosing, the composer would be cleared.

  // Escape dismisses the dropdown, then Enter sends normally.
  await composer.fill("@Pl");
  await expect(page.locator('[role="listbox"] button')).toHaveCount(1);
  await composer.press("Escape");
  await expect(page.locator('[role="listbox"]')).toHaveCount(0);
});

test("a long agent name in the mention dropdown wraps at 390px (round 68)", async ({ browser }) => {
  // Round 68: the @ dropdown is a fixed w-64 box whose item buttons
  // carry a bare <b> with the agent name (up to 80 chars) and a <small>
  // role description, neither with break-words. An 80-char unbroken
  // name must wrap inside the 256px dropdown, not paint past it
  // (round 66 lesson: for block buttons the oracle is scrollWidth vs
  // clientWidth).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention Long");
    await page.getByPlaceholder("Email").fill(`r68-mention-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Mention Long Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Mention Long Room")).toBeVisible();
    const longName = "H".repeat(80);
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill(longName);
    await page.getByPlaceholder("What should this helper help with?").fill("Long name role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@HH");
    const options = page.locator('[role="listbox"] button');
    await expect(options).toHaveCount(1, { timeout: 15000 });
    const viewport = page.viewportSize()!;
    const optionBox = await options.first().boundingBox();
    expect(optionBox, "mention option box").toBeTruthy();
    expect(optionBox!.x, "option left").toBeGreaterThanOrEqual(0);
    expect(optionBox!.x + optionBox!.width, "mention option right edge").toBeLessThanOrEqual(viewport.width);
    const overflow = await options.first().evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(overflow.scrollWidth, "mention option text must not overflow its box").toBeLessThanOrEqual(overflow.clientWidth);
    // Picking it still fills the composer with the full name.
    await options.first().click();
    await expect(composer).toHaveValue(`@${longName} `);
  } finally {
    await ctx.close();
  }
});

test("a long agent name in the mention dropdown wraps at 320px (round 70)", async ({ browser }) => {
  // Round 70: the round-68 break-words fix re-checked at 320px. The
  // dropdown is a fixed w-64 (256px) box, so at 320px it still fits —
  // the check is that the 80-char name wraps inside it.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention Narrow");
    await page.getByPlaceholder("Email").fill(`r70-mention-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Mention Narrow Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Mention Narrow Room")).toBeVisible();
    const longName = "H".repeat(80);
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill(longName);
    await page.getByPlaceholder("What should this helper help with?").fill("Long name role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@HH");
    const options = page.locator('[role="listbox"] button');
    await expect(options).toHaveCount(1, { timeout: 15000 });
    const viewport = page.viewportSize()!;
    const optionBox = await options.first().boundingBox();
    expect(optionBox, "mention option box").toBeTruthy();
    expect(optionBox!.x, "option left").toBeGreaterThanOrEqual(0);
    expect(optionBox!.x + optionBox!.width, "mention option right edge").toBeLessThanOrEqual(viewport.width);
    const overflow = await options.first().evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(overflow.scrollWidth, "mention option text must not overflow its box").toBeLessThanOrEqual(overflow.clientWidth);
    await options.first().click();
    await expect(composer).toHaveValue(`@${longName} `);
  } finally {
    await ctx.close();
  }
});

test("a long agent name in the mention dropdown wraps on Galaxy S24 (round 505)", async ({ browser }) => {
  // Round 505: the round-68 @ dropdown wrap check (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). The @ dropdown
  // is a fixed w-64 box whose item buttons carry a bare <b> with
  // the agent name (up to 80 chars) and a <small> role description,
  // neither with break-words. An 80-char unbroken name must wrap
  // inside the 256px dropdown, not paint past it (round 66 lesson:
  // for block buttons the oracle is scrollWidth vs clientWidth).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention Long");
    await page.getByPlaceholder("Email").fill(`r505-mention-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Mention Long Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Mention Long Room")).toBeVisible();
    const longName = "H".repeat(80);
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill(longName);
    await page.getByPlaceholder("What should this helper help with?").fill("Long name role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@HH");
    const options = page.locator('[role="listbox"] button');
    await expect(options).toHaveCount(1, { timeout: 15000 });
    const viewport = page.viewportSize()!;
    const optionBox = await options.first().boundingBox();
    expect(optionBox, "mention option box").toBeTruthy();
    expect(optionBox!.x, "option left").toBeGreaterThanOrEqual(0);
    expect(optionBox!.x + optionBox!.width, "mention option right edge").toBeLessThanOrEqual(viewport.width);
    const overflow = await options.first().evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(overflow.scrollWidth, "mention option text must not overflow its box").toBeLessThanOrEqual(overflow.clientWidth);
    // Picking it still fills the composer with the full name.
    await options.first().click();
    await expect(composer).toHaveValue(`@${longName} `);
  } finally {
    await ctx.close();
  }
});

test("a long agent name in the mention dropdown wraps on iPhone SE (round 506)", async ({ browser }) => {
  // Round 506: the round-68 @ dropdown wrap check (iPhone 15)
  // and round 505 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). The @ dropdown
  // is a fixed w-64 box whose item buttons carry a bare <b> with
  // the agent name (up to 80 chars) and a <small> role description,
  // neither with break-words. An 80-char unbroken name must wrap
  // inside the 256px dropdown, not paint past it (round 66 lesson:
  // for block buttons the oracle is scrollWidth vs clientWidth).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention Long");
    await page.getByPlaceholder("Email").fill(`r506-mention-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Mention Long Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Mention Long Room")).toBeVisible();
    const longName = "H".repeat(80);
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill(longName);
    await page.getByPlaceholder("What should this helper help with?").fill("Long name role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@HH");
    const options = page.locator('[role="listbox"] button');
    await expect(options).toHaveCount(1, { timeout: 15000 });
    const viewport = page.viewportSize()!;
    const optionBox = await options.first().boundingBox();
    expect(optionBox, "mention option box").toBeTruthy();
    expect(optionBox!.x, "option left").toBeGreaterThanOrEqual(0);
    expect(optionBox!.x + optionBox!.width, "mention option right edge").toBeLessThanOrEqual(viewport.width);
    const overflow = await options.first().evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(overflow.scrollWidth, "mention option text must not overflow its box").toBeLessThanOrEqual(overflow.clientWidth);
    // Picking it still fills the composer with the full name.
    await options.first().click();
    await expect(composer).toHaveValue(`@${longName} `);
  } finally {
    await ctx.close();
  }
});

test("a long agent name in the mention dropdown wraps on Pixel 6a (round 507)", async ({ browser }) => {
  // Round 507: the round-68 @ dropdown wrap check (iPhone 15),
  // round 505 (Galaxy S24) and round 506 (iPhone SE) re-checked
  // on the Pixel 6a device profile (412x892, touch + mobile UA +
  // DSF 2.63). The @ dropdown is a fixed w-64 box whose item
  // buttons carry a bare <b> with the agent name (up to 80 chars)
  // and a <small> role description, neither with break-words. An
  // 80-char unbroken name must wrap inside the 256px dropdown, not
  // paint past it (round 66 lesson: for block buttons the oracle
  // is scrollWidth vs clientWidth).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention Long");
    await page.getByPlaceholder("Email").fill(`r507-mention-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Mention Long Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Mention Long Room")).toBeVisible();
    const longName = "H".repeat(80);
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill(longName);
    await page.getByPlaceholder("What should this helper help with?").fill("Long name role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@HH");
    const options = page.locator('[role="listbox"] button');
    await expect(options).toHaveCount(1, { timeout: 15000 });
    const viewport = page.viewportSize()!;
    const optionBox = await options.first().boundingBox();
    expect(optionBox, "mention option box").toBeTruthy();
    expect(optionBox!.x, "option left").toBeGreaterThanOrEqual(0);
    expect(optionBox!.x + optionBox!.width, "mention option right edge").toBeLessThanOrEqual(viewport.width);
    const overflow = await options.first().evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(overflow.scrollWidth, "mention option text must not overflow its box").toBeLessThanOrEqual(overflow.clientWidth);
    // Picking it still fills the composer with the full name.
    await options.first().click();
    await expect(composer).toHaveValue(`@${longName} `);
  } finally {
    await ctx.close();
  }
});

test("a long agent name in the mention dropdown wraps on iPhone 14 (round 508)", async ({ browser }) => {
  // Round 508: the round-68 @ dropdown wrap check (iPhone 15),
  // round 505 (Galaxy S24), round 506 (iPhone SE) and round 507
  // (Pixel 6a) re-checked on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). The @ dropdown is a
  // fixed w-64 box whose item buttons carry a bare <b> with the
  // agent name (up to 80 chars) and a <small> role description,
  // neither with break-words. An 80-char unbroken name must wrap
  // inside the 256px dropdown, not paint past it (round 66 lesson:
  // for block buttons the oracle is scrollWidth vs clientWidth).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention Long");
    await page.getByPlaceholder("Email").fill(`r508-mention-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Mention Long Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Mention Long Room")).toBeVisible();
    const longName = "H".repeat(80);
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill(longName);
    await page.getByPlaceholder("What should this helper help with?").fill("Long name role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@HH");
    const options = page.locator('[role="listbox"] button');
    await expect(options).toHaveCount(1, { timeout: 15000 });
    const viewport = page.viewportSize()!;
    const optionBox = await options.first().boundingBox();
    expect(optionBox, "mention option box").toBeTruthy();
    expect(optionBox!.x, "option left").toBeGreaterThanOrEqual(0);
    expect(optionBox!.x + optionBox!.width, "mention option right edge").toBeLessThanOrEqual(viewport.width);
    const overflow = await options.first().evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(overflow.scrollWidth, "mention option text must not overflow its box").toBeLessThanOrEqual(overflow.clientWidth);
    // Picking it still fills the composer with the full name.
    await options.first().click();
    await expect(composer).toHaveValue(`@${longName} `);
  } finally {
    await ctx.close();
  }
});

test("a long agent name in the mention dropdown wraps on Pixel 6 (round 509)", async ({ browser }) => {
  // Round 509: the round-68 @ dropdown wrap check (iPhone 15),
  // round 505 (Galaxy S24), round 506 (iPhone SE), round 507
  // (Pixel 6a) and round 508 (iPhone 14) re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). The @
  // dropdown is a fixed w-64 box whose item buttons carry a bare
  // <b> with the agent name (up to 80 chars) and a <small> role
  // description, neither with break-words. An 80-char unbroken name
  // must wrap inside the 256px dropdown, not paint past it (round
  // 66 lesson: for block buttons the oracle is scrollWidth vs
  // clientWidth). This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Mention Long");
    await page.getByPlaceholder("Email").fill(`r509-mention-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Mention Long Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Mention Long Room")).toBeVisible();
    const longName = "H".repeat(80);
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill(longName);
    await page.getByPlaceholder("What should this helper help with?").fill("Long name role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    const composer = page.getByPlaceholder(/Share a thought/);
    await composer.click();
    await composer.fill("@HH");
    const options = page.locator('[role="listbox"] button');
    await expect(options).toHaveCount(1, { timeout: 15000 });
    const viewport = page.viewportSize()!;
    const optionBox = await options.first().boundingBox();
    expect(optionBox, "mention option box").toBeTruthy();
    expect(optionBox!.x, "option left").toBeGreaterThanOrEqual(0);
    expect(optionBox!.x + optionBox!.width, "mention option right edge").toBeLessThanOrEqual(viewport.width);
    const overflow = await options.first().evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(overflow.scrollWidth, "mention option text must not overflow its box").toBeLessThanOrEqual(overflow.clientWidth);
    // Picking it still fills the composer with the full name.
    await options.first().click();
    await expect(composer).toHaveValue(`@${longName} `);
  } finally {
    await ctx.close();
  }
});
