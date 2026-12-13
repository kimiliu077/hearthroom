import { devices, test, expect } from "@playwright/test";
test("new user completes the interactive collaboration demo", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("E2E User");
  await page.getByPlaceholder("Email").fill(`e2e-${Date.now()}@example.com`);
  await page
    .getByPlaceholder("Password (7+ characters)")
    .fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Try a shared plan" }).click();
  await expect(
    page.locator("header").getByText("Hearthroom Demo"),
  ).toBeVisible();
  await expect(page.locator("article").getByText(/Welcome! Try:/)).toBeVisible();
  await page
    .getByPlaceholder(/Share a thought/)
    .fill("@Planner propose three next steps");
  await page.getByRole("button", { name: "Send" }).click();
  // Scope to articles: with realtime delivery the message can arrive
  // via WebSocket before the sender's own POST response clears the
  // composer, and a page-wide getByText would then also match the
  // textarea still holding the text (strict-mode violation).
  await expect(
    page.locator("article").getByText("@Planner propose three next steps", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("article").getByText(/I received your request/)).toBeVisible();
  await page.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
  await page
    .getByPlaceholder("e.g. Mom does not eat spicy food")
    .fill("The beta starts Monday.");
  await page.getByRole("button", { name: "Add memory" }).click();
  await expect(page.getByText("The beta starts Monday.")).toBeVisible();
  await page.locator(".context nav").getByRole("button", { name: "Plans", exact: true }).click();
  await page.getByPlaceholder("What are we planning?").fill("Ship the beta");
  await page
    .getByPlaceholder("Add details, options, or what still needs deciding")
    .fill("Begin with invited design partners.");
  await page.getByRole("button", { name: "Create plan" }).click();
  await expect(page.getByText("Ship the beta")).toBeVisible();
  await page.getByRole("button", { name: "I agree" }).last().click();
  await expect(page.getByText("Everyone agreed", { exact: true })).toBeVisible();
});

test("new user completes the interactive collaboration demo at 390px (round 91)", async ({ browser }) => {
  // Round 91: the demo bootstrap re-checked at 390px. In list view the
  // Welcome card (with its own "Try a shared plan" button) is hidden
  // by CSS at <=850px, so the sidebar's mobile-demo button is the only
  // way in — it must open the seeded demo room and the mock helper
  // must still answer.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Demo Narrow User");
    await page.getByPlaceholder("Email").fill(`r91-demo-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/Welcome! Try:/)).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("@Planner propose three next steps");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(
      page.locator("article").getByText("@Planner propose three next steps", { exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/I received your request/)).toBeVisible({ timeout: 60000 });
  } finally {
    await ctx.close();
  }
});

test("new user completes the interactive collaboration demo at 320px (round 117)", async ({ browser }) => {
  // Round 117: the round-91 flow re-checked at 320px, where the
  // sidebar's mobile-demo button is still the only way into the demo
  // room (the Welcome card is hidden at <=850px).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Demo Narrow User");
    await page.getByPlaceholder("Email").fill(`r117-demo-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/Welcome! Try:/)).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("@Planner propose three next steps");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(
      page.locator("article").getByText("@Planner propose three next steps", { exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/I received your request/)).toBeVisible({ timeout: 60000 });
  } finally {
    await ctx.close();
  }
});

test("new user completes the interactive collaboration demo on Galaxy S24 (round 520)", async ({ browser }) => {
  // Round 520: the round-91 demo bootstrap (iPhone 15) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). In list view the Welcome
  // card (with its own "Try a shared plan" button) is hidden by CSS
  // at <=850px, so the sidebar's mobile-demo button is the only way
  // in — it must open the seeded demo room and the mock helper must
  // still answer.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Demo S24 User");
    await page.getByPlaceholder("Email").fill(`r520-demo-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/Welcome! Try:/)).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("@Planner propose three next steps");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(
      page.locator("article").getByText("@Planner propose three next steps", { exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/I received your request/)).toBeVisible({ timeout: 60000 });
  } finally {
    await ctx.close();
  }
});

test("new user completes the interactive collaboration demo on iPhone SE (round 521)", async ({ browser }) => {
  // Round 521: the round-91 demo bootstrap (iPhone 15) and round
  // 520 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). In list view the Welcome
  // card (with its own "Try a shared plan" button) is hidden by CSS
  // at <=850px, so the sidebar's mobile-demo button is the only way
  // in — it must open the seeded demo room and the mock helper must
  // still answer.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Demo SE User");
    await page.getByPlaceholder("Email").fill(`r521-demo-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/Welcome! Try:/)).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("@Planner propose three next steps");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(
      page.locator("article").getByText("@Planner propose three next steps", { exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/I received your request/)).toBeVisible({ timeout: 60000 });
  } finally {
    await ctx.close();
  }
});

test("new user completes the interactive collaboration demo on Pixel 6a (round 522)", async ({ browser }) => {
  // Round 522: the round-91 demo bootstrap (iPhone 15), round 520
  // (Galaxy S24) and round 521 (iPhone SE) re-checked on the Pixel
  // 6a device profile (412x892, touch + mobile UA + DSF 2.63). In
  // list view the Welcome card (with its own "Try a shared plan"
  // button) is hidden by CSS at <=850px, so the sidebar's
  // mobile-demo button is the only way in — it must open the seeded
  // demo room and the mock helper must still answer.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Demo 6a User");
    await page.getByPlaceholder("Email").fill(`r522-demo-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/Welcome! Try:/)).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("@Planner propose three next steps");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(
      page.locator("article").getByText("@Planner propose three next steps", { exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/I received your request/)).toBeVisible({ timeout: 60000 });
  } finally {
    await ctx.close();
  }
});

test("new user completes the interactive collaboration demo on iPhone 14 (round 523)", async ({ browser }) => {
  // Round 523: the round-91 demo bootstrap (iPhone 15), round 520
  // (Galaxy S24), round 521 (iPhone SE) and round 522 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). In list view the Welcome card (with its own
  // "Try a shared plan" button) is hidden by CSS at <=850px, so the
  // sidebar's mobile-demo button is the only way in — it must open
  // the seeded demo room and the mock helper must still answer.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Demo 14 User");
    await page.getByPlaceholder("Email").fill(`r523-demo-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/Welcome! Try:/)).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("@Planner propose three next steps");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(
      page.locator("article").getByText("@Planner propose three next steps", { exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/I received your request/)).toBeVisible({ timeout: 60000 });
  } finally {
    await ctx.close();
  }
});

test("new user completes the interactive collaboration demo on Pixel 6 (round 524)", async ({ browser }) => {
  // Round 524: the round-91 demo bootstrap (iPhone 15), round 520
  // (Galaxy S24), round 521 (iPhone SE), round 522 (Pixel 6a) and
  // round 523 (iPhone 14) re-checked on the Pixel 6 device profile
  // (412x915, touch + mobile UA + DSF 2.625). In list view the
  // Welcome card (with its own "Try a shared plan" button) is
  // hidden by CSS at <=850px, so the sidebar's mobile-demo button
  // is the only way in — it must open the seeded demo room and the
  // mock helper must still answer. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Demo 6 User");
    await page.getByPlaceholder("Email").fill(`r524-demo-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: "Try a shared plan" }).click();
    await expect(page.locator("header").getByText("Hearthroom Demo")).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/Welcome! Try:/)).toBeVisible();
    await page.getByPlaceholder(/Share a thought/).fill("@Planner propose three next steps");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(
      page.locator("article").getByText("@Planner propose three next steps", { exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await expect(page.locator("article").getByText(/I received your request/)).toBeVisible({ timeout: 60000 });
  } finally {
    await ctx.close();
  }
});
