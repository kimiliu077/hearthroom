import { devices, expect, test } from "@playwright/test";

test("password field has a show/hide toggle on sign-in", async ({ page }) => {
  await page.goto("/");
  const password = page.getByPlaceholder("Password (7+ characters)");
  await expect(password).toBeVisible();
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toHaveAttribute("minlength", "7");

  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveAttribute("minlength", "7");

  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("password field has a show/hide toggle on register", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  const password = page.getByPlaceholder("Password (7+ characters)");
  await expect(password).toBeVisible();
  await expect(password).toHaveAttribute("type", "password");

  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
});

test("password field has a show/hide toggle on register at 390px (round 142)", async ({ browser }) => {
  // Round 142: the register toggle re-checked at 390px, where the auth
  // form is narrower and the toggle button sits inside the password
  // field. The toggle must stay inside the viewport and actually flip
  // the input type both ways.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const password = page.getByPlaceholder("Password (7+ characters)");
    await expect(password).toBeVisible();
    await expect(password).toHaveAttribute("type", "password");
    await password.fill("secret-123");
    const viewport = page.viewportSize()!;
    const toggle = page.getByRole("button", { name: "Show password" });
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "show-password toggle box").toBeTruthy();
    expect(toggleBox!.x, "toggle left").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge").toBeLessThanOrEqual(viewport.width);
    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("secret-123");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("secret-123");
  } finally {
    await ctx.close();
  }
});

test("password field has a show/hide toggle on register on Galaxy S24 (round 499)", async ({ browser }) => {
  // Round 499: the round-142 register toggle (iPhone 15) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). The auth form is narrower
  // and the toggle button sits inside the password field. The
  // toggle must stay inside the viewport and actually flip the
  // input type both ways.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const password = page.getByPlaceholder("Password (7+ characters)");
    await expect(password).toBeVisible();
    await expect(password).toHaveAttribute("type", "password");
    await password.fill("secret-123");
    const viewport = page.viewportSize()!;
    const toggle = page.getByRole("button", { name: "Show password" });
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "show-password toggle box").toBeTruthy();
    expect(toggleBox!.x, "toggle left").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge").toBeLessThanOrEqual(viewport.width);
    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("secret-123");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("secret-123");
  } finally {
    await ctx.close();
  }
});

test("password field has a show/hide toggle on register on iPhone SE (round 500)", async ({ browser }) => {
  // Round 500: the round-142 register toggle (iPhone 15) and round
  // 499 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The auth form is
  // narrower and the toggle button sits inside the password field.
  // The toggle must stay inside the viewport and actually flip the
  // input type both ways.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const password = page.getByPlaceholder("Password (7+ characters)");
    await expect(password).toBeVisible();
    await expect(password).toHaveAttribute("type", "password");
    await password.fill("secret-123");
    const viewport = page.viewportSize()!;
    const toggle = page.getByRole("button", { name: "Show password" });
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "show-password toggle box").toBeTruthy();
    expect(toggleBox!.x, "toggle left").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge").toBeLessThanOrEqual(viewport.width);
    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("secret-123");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("secret-123");
  } finally {
    await ctx.close();
  }
});

test("password field has a show/hide toggle on register on Pixel 6a (round 501)", async ({ browser }) => {
  // Round 501: the round-142 register toggle (iPhone 15), round
  // 499 (Galaxy S24) and round 500 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The auth form is narrower and the toggle button sits
  // inside the password field. The toggle must stay inside the
  // viewport and actually flip the input type both ways.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const password = page.getByPlaceholder("Password (7+ characters)");
    await expect(password).toBeVisible();
    await expect(password).toHaveAttribute("type", "password");
    await password.fill("secret-123");
    const viewport = page.viewportSize()!;
    const toggle = page.getByRole("button", { name: "Show password" });
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "show-password toggle box").toBeTruthy();
    expect(toggleBox!.x, "toggle left").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge").toBeLessThanOrEqual(viewport.width);
    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("secret-123");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("secret-123");
  } finally {
    await ctx.close();
  }
});

test("password field has a show/hide toggle on register on iPhone 14 (round 502)", async ({ browser }) => {
  // Round 502: the round-142 register toggle (iPhone 15), round
  // 499 (Galaxy S24), round 500 (iPhone SE) and round 501 (Pixel
  // 6a) re-checked on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3). The auth form is narrower and the
  // toggle button sits inside the password field. The toggle must
  // stay inside the viewport and actually flip the input type both
  // ways.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const password = page.getByPlaceholder("Password (7+ characters)");
    await expect(password).toBeVisible();
    await expect(password).toHaveAttribute("type", "password");
    await password.fill("secret-123");
    const viewport = page.viewportSize()!;
    const toggle = page.getByRole("button", { name: "Show password" });
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "show-password toggle box").toBeTruthy();
    expect(toggleBox!.x, "toggle left").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge").toBeLessThanOrEqual(viewport.width);
    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("secret-123");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("secret-123");
  } finally {
    await ctx.close();
  }
});

test("password field has a show/hide toggle on register on Pixel 6 (round 503)", async ({ browser }) => {
  // Round 503: the round-142 register toggle (iPhone 15), round
  // 499 (Galaxy S24), round 500 (iPhone SE), round 501 (Pixel 6a)
  // and round 502 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The auth
  // form is narrower and the toggle button sits inside the password
  // field. The toggle must stay inside the viewport and actually
  // flip the input type both ways.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const password = page.getByPlaceholder("Password (7+ characters)");
    await expect(password).toBeVisible();
    await expect(password).toHaveAttribute("type", "password");
    await password.fill("secret-123");
    const viewport = page.viewportSize()!;
    const toggle = page.getByRole("button", { name: "Show password" });
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "show-password toggle box").toBeTruthy();
    expect(toggleBox!.x, "toggle left").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge").toBeLessThanOrEqual(viewport.width);
    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("secret-123");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("secret-123");
  } finally {
    await ctx.close();
  }
});

test("password field has a show/hide toggle on register at 320px (round 504)", async ({ browser }) => {
  // Round 504: the round-142 register toggle (iPhone 15) and rounds
  // 499–503 (Galaxy S24 / iPhone SE / Pixel 6a / iPhone 14 / Pixel
  // 6) re-checked at 320px, the narrowest viewport (no device
  // profile exists for 320px). The auth form is at its narrowest
  // and the toggle button sits inside the password field. The
  // toggle must stay inside the viewport and actually flip the
  // input type both ways. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    const password = page.getByPlaceholder("Password (7+ characters)");
    await expect(password).toBeVisible();
    await expect(password).toHaveAttribute("type", "password");
    await password.fill("secret-123");
    const viewport = page.viewportSize()!;
    const toggle = page.getByRole("button", { name: "Show password" });
    const toggleBox = await toggle.boundingBox();
    expect(toggleBox, "show-password toggle box").toBeTruthy();
    expect(toggleBox!.x, "toggle left").toBeGreaterThanOrEqual(0);
    expect(toggleBox!.x + toggleBox!.width, "toggle right edge").toBeLessThanOrEqual(viewport.width);
    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("secret-123");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("secret-123");
  } finally {
    await ctx.close();
  }
});
