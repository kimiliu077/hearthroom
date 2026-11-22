import { devices, expect, test, type Page } from "@playwright/test";

// Admin overview (round 10 round 38): a user whose email is in the
// E2E harness ADMIN_EMAILS list sees the sidebar Admin link and the
// /admin overview with its tables. The deny path (normal user) was
// covered in account-and-legal.spec.ts; this is the allow path.
// The harness sets ADMIN_EMAILS=admin-e2e@example.com for the E2E API.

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

test("an admin user sees the admin overview with its tables (round 10 round 38)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Admin User", "admin-e2e@example.com");
  await expect(page.locator("aside").getByRole("link", { name: "Admin" })).toBeVisible();
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Admin overview" })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Rooms" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Agent usage" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Security and abuse events" })).toBeVisible();
  await expect(page.locator("table", { hasText: "admin-e2e@example.com" })).toBeVisible({ timeout: 15000 });
});

test("the admin tables scroll inside the page at 390px (round 69)", async ({ browser }) => {
  // Round 69: the /admin tables are min-w-[680px] inside an
  // overflow-x-auto wrapper with truncate cells — the table must scroll
  // inside its container instead of pushing the page wider than the
  // 393px viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    // The admin email is fixed by the harness (ADMIN_EMAILS), so the
    // 1280px test in this file may already have registered it in the
    // shared E2E database: sign in first, register only if the account
    // does not exist yet (standalone run).
    await page.goto("/");
    await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const sidebar = page.locator("aside").getByRole("button", { name: /New room/ });
    try {
      await expect(sidebar).toBeVisible({ timeout: 15000 });
    } catch {
      // Slow CI: the sign-in may have gone through while the sidebar was
      // still rendering. If the login form is gone, the session is up
      // and we just wait longer for the sidebar. If the form is still
      // showing, sign in again (retry); only if the account truly does
      // not exist (standalone run, fresh DB) do we fall back to
      // registering — in the shared-DB full run the account already
      // exists, so registering can never succeed there.
      if (await page.getByPlaceholder("Email").isVisible().catch(() => false)) {
        await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
        await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        try {
          await expect(sidebar).toBeVisible({ timeout: 30000 });
        } catch {
          await page.getByRole("button", { name: "Need an account? Register" }).click();
          await page.getByPlaceholder("Display name").fill("Admin Mobile");
          await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
          await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
          await page.getByRole("checkbox").check();
          await page.getByRole("button", { name: "Create account" }).click();
          await expect(sidebar).toBeVisible({ timeout: 60000 });
        }
      } else {
        await expect(sidebar).toBeVisible({ timeout: 60000 });
      }
    }
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin overview" })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
    const viewport = page.viewportSize()!;
    const pageOverflow = await page.evaluate(() => ({
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(pageOverflow.docScrollWidth, "page must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    expect(pageOverflow.bodyScrollWidth, "body must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const usersTable = page.locator("table", { hasText: "admin-e2e@example.com" });
    await expect(usersTable).toBeVisible({ timeout: 15000 });
    const wrapper = usersTable.locator("xpath=ancestor::div[contains(@class,'overflow-x-auto')][1]");
    const scroll = await wrapper.evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(scroll.scrollWidth, "the 680px table must be wider than its wrapper").toBeGreaterThan(scroll.clientWidth);
    await wrapper.evaluate((el: any) => { el.scrollLeft = el.scrollWidth; });
    const afterScroll = await wrapper.evaluate((el: any) => el.scrollLeft);
    expect(afterScroll, "the table wrapper must scroll horizontally").toBeGreaterThan(0);
  } finally {
    await ctx.close();
  }
});

test("the admin tables scroll inside the page at 320px (round 123)", async ({ browser }) => {
  // Round 123: the round-69 flow re-checked at 320px, where the
  // 680px tables are far wider than the viewport and must still
  // scroll inside their wrappers.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const sidebar = page.locator("aside").getByRole("button", { name: /New room/ });
    try {
      await expect(sidebar).toBeVisible({ timeout: 15000 });
    } catch {
      // Slow CI: the sign-in may have gone through while the sidebar was
      // still rendering. If the login form is gone, the session is up
      // and we just wait longer for the sidebar. If the form is still
      // showing, sign in again (retry); only if the account truly does
      // not exist (standalone run, fresh DB) do we fall back to
      // registering — in the shared-DB full run the account already
      // exists, so registering can never succeed there.
      if (await page.getByPlaceholder("Email").isVisible().catch(() => false)) {
        await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
        await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        try {
          await expect(sidebar).toBeVisible({ timeout: 30000 });
        } catch {
          await page.getByRole("button", { name: "Need an account? Register" }).click();
          await page.getByPlaceholder("Display name").fill("Admin Mobile");
          await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
          await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
          await page.getByRole("checkbox").check();
          await page.getByRole("button", { name: "Create account" }).click();
          await expect(sidebar).toBeVisible({ timeout: 60000 });
        }
      } else {
        await expect(sidebar).toBeVisible({ timeout: 60000 });
      }
    }
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin overview" })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
    const viewport = page.viewportSize()!;
    const pageOverflow = await page.evaluate(() => ({
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(pageOverflow.docScrollWidth, "page must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    expect(pageOverflow.bodyScrollWidth, "body must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const usersTable = page.locator("table", { hasText: "admin-e2e@example.com" });
    await expect(usersTable).toBeVisible({ timeout: 15000 });
    const wrapper = usersTable.locator("xpath=ancestor::div[contains(@class,'overflow-x-auto')][1]");
    const scroll = await wrapper.evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(scroll.scrollWidth, "the 680px table must be wider than its wrapper").toBeGreaterThan(scroll.clientWidth);
    await wrapper.evaluate((el: any) => { el.scrollLeft = el.scrollWidth; });
    const afterScroll = await wrapper.evaluate((el: any) => el.scrollLeft);
    expect(afterScroll, "the table wrapper must scroll horizontally").toBeGreaterThan(0);
  } finally {
    await ctx.close();
  }
});

test("the admin tables scroll inside the page on Galaxy S24 (round 515)", async ({ browser }) => {
  // Round 515: the round-69 flow (iPhone 15) re-checked on the
  // Galaxy S24 device profile (360x780, touch + mobile UA + DSF 3
  // — the narrowest real device). The /admin tables are
  // min-w-[680px] inside an overflow-x-auto wrapper with truncate
  // cells — the table must scroll inside its container instead of
  // pushing the page wider than the 360px viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    // The admin email is fixed by the harness (ADMIN_EMAILS), so the
    // 1280px test in this file may already have registered it in the
    // shared E2E database: sign in first, register only if the account
    // does not exist yet (standalone run).
    await page.goto("/");
    await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const sidebar = page.locator("aside").getByRole("button", { name: /New room/ });
    try {
      await expect(sidebar).toBeVisible({ timeout: 15000 });
    } catch {
      // Slow CI: the sign-in may have gone through while the sidebar was
      // still rendering. If the login form is gone, the session is up
      // and we just wait longer for the sidebar. If the form is still
      // showing, sign in again (retry); only if the account truly does
      // not exist (standalone run, fresh DB) do we fall back to
      // registering — in the shared-DB full run the account already
      // exists, so registering can never succeed there.
      if (await page.getByPlaceholder("Email").isVisible().catch(() => false)) {
        await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
        await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        try {
          await expect(sidebar).toBeVisible({ timeout: 30000 });
        } catch {
          await page.getByRole("button", { name: "Need an account? Register" }).click();
          await page.getByPlaceholder("Display name").fill("Admin Mobile");
          await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
          await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
          await page.getByRole("checkbox").check();
          await page.getByRole("button", { name: "Create account" }).click();
          await expect(sidebar).toBeVisible({ timeout: 60000 });
        }
      } else {
        await expect(sidebar).toBeVisible({ timeout: 60000 });
      }
    }
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin overview" })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
    const viewport = page.viewportSize()!;
    const pageOverflow = await page.evaluate(() => ({
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(pageOverflow.docScrollWidth, "page must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    expect(pageOverflow.bodyScrollWidth, "body must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const usersTable = page.locator("table", { hasText: "admin-e2e@example.com" });
    await expect(usersTable).toBeVisible({ timeout: 15000 });
    const wrapper = usersTable.locator("xpath=ancestor::div[contains(@class,'overflow-x-auto')][1]");
    const scroll = await wrapper.evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(scroll.scrollWidth, "the 680px table must be wider than its wrapper").toBeGreaterThan(scroll.clientWidth);
    await wrapper.evaluate((el: any) => { el.scrollLeft = el.scrollWidth; });
    const afterScroll = await wrapper.evaluate((el: any) => el.scrollLeft);
    expect(afterScroll, "the table wrapper must scroll horizontally").toBeGreaterThan(0);
  } finally {
    await ctx.close();
  }
});

test("the admin tables scroll inside the page on iPhone SE (round 516)", async ({ browser }) => {
  // Round 516: the round-69 flow (iPhone 15) and round 515 (Galaxy
  // S24) re-checked on the iPhone SE device profile (375x667, touch
  // + mobile UA + DSF 2). The /admin tables are min-w-[680px]
  // inside an overflow-x-auto wrapper with truncate cells — the
  // table must scroll inside its container instead of pushing the
  // page wider than the 375px viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    // The admin email is fixed by the harness (ADMIN_EMAILS), so the
    // 1280px test in this file may already have registered it in the
    // shared E2E database: sign in first, register only if the account
    // does not exist yet (standalone run).
    await page.goto("/");
    await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const sidebar = page.locator("aside").getByRole("button", { name: /New room/ });
    try {
      await expect(sidebar).toBeVisible({ timeout: 15000 });
    } catch {
      // Slow CI: the sign-in may have gone through while the sidebar was
      // still rendering. If the login form is gone, the session is up
      // and we just wait longer for the sidebar. If the form is still
      // showing, sign in again (retry); only if the account truly does
      // not exist (standalone run, fresh DB) do we fall back to
      // registering — in the shared-DB full run the account already
      // exists, so registering can never succeed there.
      if (await page.getByPlaceholder("Email").isVisible().catch(() => false)) {
        await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
        await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        try {
          await expect(sidebar).toBeVisible({ timeout: 30000 });
        } catch {
          await page.getByRole("button", { name: "Need an account? Register" }).click();
          await page.getByPlaceholder("Display name").fill("Admin Mobile");
          await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
          await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
          await page.getByRole("checkbox").check();
          await page.getByRole("button", { name: "Create account" }).click();
          await expect(sidebar).toBeVisible({ timeout: 60000 });
        }
      } else {
        await expect(sidebar).toBeVisible({ timeout: 60000 });
      }
    }
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin overview" })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
    const viewport = page.viewportSize()!;
    const pageOverflow = await page.evaluate(() => ({
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(pageOverflow.docScrollWidth, "page must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    expect(pageOverflow.bodyScrollWidth, "body must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const usersTable = page.locator("table", { hasText: "admin-e2e@example.com" });
    await expect(usersTable).toBeVisible({ timeout: 15000 });
    const wrapper = usersTable.locator("xpath=ancestor::div[contains(@class,'overflow-x-auto')][1]");
    const scroll = await wrapper.evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(scroll.scrollWidth, "the 680px table must be wider than its wrapper").toBeGreaterThan(scroll.clientWidth);
    await wrapper.evaluate((el: any) => { el.scrollLeft = el.scrollWidth; });
    const afterScroll = await wrapper.evaluate((el: any) => el.scrollLeft);
    expect(afterScroll, "the table wrapper must scroll horizontally").toBeGreaterThan(0);
  } finally {
    await ctx.close();
  }
});

test("the admin tables scroll inside the page on Pixel 6a (round 517)", async ({ browser }) => {
  // Round 517: the round-69 flow (iPhone 15), round 515 (Galaxy
  // S24) and round 516 (iPhone SE) re-checked on the Pixel 6a
  // device profile (412x892, touch + mobile UA + DSF 2.63). The
  // /admin tables are min-w-[680px] inside an overflow-x-auto
  // wrapper with truncate cells — the table must scroll inside its
  // container instead of pushing the page wider than the 412px
  // viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    // The admin email is fixed by the harness (ADMIN_EMAILS), so the
    // 1280px test in this file may already have registered it in the
    // shared E2E database: sign in first, register only if the account
    // does not exist yet (standalone run).
    await page.goto("/");
    await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const sidebar = page.locator("aside").getByRole("button", { name: /New room/ });
    try {
      await expect(sidebar).toBeVisible({ timeout: 15000 });
    } catch {
      // Slow CI: the sign-in may have gone through while the sidebar was
      // still rendering. If the login form is gone, the session is up
      // and we just wait longer for the sidebar. If the form is still
      // showing, sign in again (retry); only if the account truly does
      // not exist (standalone run, fresh DB) do we fall back to
      // registering — in the shared-DB full run the account already
      // exists, so registering can never succeed there.
      if (await page.getByPlaceholder("Email").isVisible().catch(() => false)) {
        await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
        await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        try {
          await expect(sidebar).toBeVisible({ timeout: 30000 });
        } catch {
          await page.getByRole("button", { name: "Need an account? Register" }).click();
          await page.getByPlaceholder("Display name").fill("Admin Mobile");
          await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
          await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
          await page.getByRole("checkbox").check();
          await page.getByRole("button", { name: "Create account" }).click();
          await expect(sidebar).toBeVisible({ timeout: 60000 });
        }
      } else {
        await expect(sidebar).toBeVisible({ timeout: 60000 });
      }
    }
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin overview" })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
    const viewport = page.viewportSize()!;
    const pageOverflow = await page.evaluate(() => ({
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(pageOverflow.docScrollWidth, "page must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    expect(pageOverflow.bodyScrollWidth, "body must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const usersTable = page.locator("table", { hasText: "admin-e2e@example.com" });
    await expect(usersTable).toBeVisible({ timeout: 15000 });
    const wrapper = usersTable.locator("xpath=ancestor::div[contains(@class,'overflow-x-auto')][1]");
    const scroll = await wrapper.evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(scroll.scrollWidth, "the 680px table must be wider than its wrapper").toBeGreaterThan(scroll.clientWidth);
    await wrapper.evaluate((el: any) => { el.scrollLeft = el.scrollWidth; });
    const afterScroll = await wrapper.evaluate((el: any) => el.scrollLeft);
    expect(afterScroll, "the table wrapper must scroll horizontally").toBeGreaterThan(0);
  } finally {
    await ctx.close();
  }
});

test("the admin tables scroll inside the page on iPhone 14 (round 518)", async ({ browser }) => {
  // Round 518: the round-69 flow (iPhone 15), round 515 (Galaxy
  // S24), round 516 (iPhone SE) and round 517 (Pixel 6a) re-checked
  // on the iPhone 14 device profile (390x844, touch + mobile UA +
  // DSF 3). The /admin tables are min-w-[680px] inside an
  // overflow-x-auto wrapper with truncate cells — the table must
  // scroll inside its container instead of pushing the page wider
  // than the 390px viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    // The admin email is fixed by the harness (ADMIN_EMAILS), so the
    // 1280px test in this file may already have registered it in the
    // shared E2E database: sign in first, register only if the account
    // does not exist yet (standalone run).
    await page.goto("/");
    await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const sidebar = page.locator("aside").getByRole("button", { name: /New room/ });
    try {
      await expect(sidebar).toBeVisible({ timeout: 15000 });
    } catch {
      // Slow CI: the sign-in may have gone through while the sidebar was
      // still rendering. If the login form is gone, the session is up
      // and we just wait longer for the sidebar. If the form is still
      // showing, sign in again (retry); only if the account truly does
      // not exist (standalone run, fresh DB) do we fall back to
      // registering — in the shared-DB full run the account already
      // exists, so registering can never succeed there.
      if (await page.getByPlaceholder("Email").isVisible().catch(() => false)) {
        await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
        await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        try {
          await expect(sidebar).toBeVisible({ timeout: 30000 });
        } catch {
          await page.getByRole("button", { name: "Need an account? Register" }).click();
          await page.getByPlaceholder("Display name").fill("Admin Mobile");
          await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
          await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
          await page.getByRole("checkbox").check();
          await page.getByRole("button", { name: "Create account" }).click();
          await expect(sidebar).toBeVisible({ timeout: 60000 });
        }
      } else {
        await expect(sidebar).toBeVisible({ timeout: 60000 });
      }
    }
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin overview" })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
    const viewport = page.viewportSize()!;
    const pageOverflow = await page.evaluate(() => ({
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(pageOverflow.docScrollWidth, "page must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    expect(pageOverflow.bodyScrollWidth, "body must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const usersTable = page.locator("table", { hasText: "admin-e2e@example.com" });
    await expect(usersTable).toBeVisible({ timeout: 15000 });
    const wrapper = usersTable.locator("xpath=ancestor::div[contains(@class,'overflow-x-auto')][1]");
    const scroll = await wrapper.evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(scroll.scrollWidth, "the 680px table must be wider than its wrapper").toBeGreaterThan(scroll.clientWidth);
    await wrapper.evaluate((el: any) => { el.scrollLeft = el.scrollWidth; });
    const afterScroll = await wrapper.evaluate((el: any) => el.scrollLeft);
    expect(afterScroll, "the table wrapper must scroll horizontally").toBeGreaterThan(0);
  } finally {
    await ctx.close();
  }
});

test("the admin tables scroll inside the page on Pixel 6 (round 519)", async ({ browser }) => {
  // Round 519: the round-69 flow (iPhone 15), round 515 (Galaxy
  // S24), round 516 (iPhone SE), round 517 (Pixel 6a) and round 518
  // (iPhone 14) re-checked on the Pixel 6 device profile (412x915,
  // touch + mobile UA + DSF 2.625). The /admin tables are
  // min-w-[680px] inside an overflow-x-auto wrapper with truncate
  // cells — the table must scroll inside its container instead of
  // pushing the page wider than the 412px viewport. This completes
  // the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    // The admin email is fixed by the harness (ADMIN_EMAILS), so the
    // 1280px test in this file may already have registered it in the
    // shared E2E database: sign in first, register only if the account
    // does not exist yet (standalone run).
    await page.goto("/");
    await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const sidebar = page.locator("aside").getByRole("button", { name: /New room/ });
    try {
      await expect(sidebar).toBeVisible({ timeout: 15000 });
    } catch {
      // Slow CI: the sign-in may have gone through while the sidebar was
      // still rendering. If the login form is gone, the session is up
      // and we just wait longer for the sidebar. If the form is still
      // showing, sign in again (retry); only if the account truly does
      // not exist (standalone run, fresh DB) do we fall back to
      // registering — in the shared-DB full run the account already
      // exists, so registering can never succeed there.
      if (await page.getByPlaceholder("Email").isVisible().catch(() => false)) {
        await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
        await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        try {
          await expect(sidebar).toBeVisible({ timeout: 30000 });
        } catch {
          await page.getByRole("button", { name: "Need an account? Register" }).click();
          await page.getByPlaceholder("Display name").fill("Admin Mobile");
          await page.getByPlaceholder("Email").fill("admin-e2e@example.com");
          await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
          await page.getByRole("checkbox").check();
          await page.getByRole("button", { name: "Create account" }).click();
          await expect(sidebar).toBeVisible({ timeout: 60000 });
        }
      } else {
        await expect(sidebar).toBeVisible({ timeout: 60000 });
      }
    }
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin overview" })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
    const viewport = page.viewportSize()!;
    const pageOverflow = await page.evaluate(() => ({
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(pageOverflow.docScrollWidth, "page must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    expect(pageOverflow.bodyScrollWidth, "body must not overflow horizontally").toBeLessThanOrEqual(viewport.width);
    const usersTable = page.locator("table", { hasText: "admin-e2e@example.com" });
    await expect(usersTable).toBeVisible({ timeout: 15000 });
    const wrapper = usersTable.locator("xpath=ancestor::div[contains(@class,'overflow-x-auto')][1]");
    const scroll = await wrapper.evaluate((el: any) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    expect(scroll.scrollWidth, "the 680px table must be wider than its wrapper").toBeGreaterThan(scroll.clientWidth);
    await wrapper.evaluate((el: any) => { el.scrollLeft = el.scrollWidth; });
    const afterScroll = await wrapper.evaluate((el: any) => el.scrollLeft);
    expect(afterScroll, "the table wrapper must scroll horizontally").toBeGreaterThan(0);
  } finally {
    await ctx.close();
  }
});
