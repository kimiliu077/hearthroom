import { devices, expect, test } from "@playwright/test";
import { collectRegisterResponses, dumpRegisterDiag } from "./helpers";

async function register(page: any, name: string) {
  const regResponses = collectRegisterResponses(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(`extra-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  try {
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
  } catch (err) {
    await dumpRegisterDiag(page, regResponses);
    throw err;
  }
}

test("mobile room layout stays usable and language survives reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, "Mobile Tester");

  // Narrow screens show the room list, not the welcome screen.
  await page.locator("aside").getByRole("button", { name: /New room/ }).click();
  await page.getByPlaceholder("Room name").fill("手机房间");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText("手机房间")).toBeVisible();

  // Switch language from the room ⋯ menu.
  await page.locator("header").getByRole("button", { name: "More room actions" }).click();
  await page.getByRole("button", { name: /中文/ }).click();
  await expect(page.getByPlaceholder("分享一个想法 · 输入 @ 邀请助手")).toBeVisible();

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);

  await page.reload();
  // After reload the user auto-enters the first room, still in Chinese.
  await expect(page.getByPlaceholder("分享一个想法 · 输入 @ 邀请助手")).toBeVisible();
  // Back to the list, and the room is there.
  await page.getByRole("button", { name: "返回房间列表" }).click();
  await expect(page.locator("aside").getByRole("button", { name: /手机房间/ })).toBeVisible();
});

test("a room can add a local demo helper from the header", async ({ page }) => {
  await register(page, "Helper Tester");
  await page.getByRole("button", { name: "Create empty room" }).click();
  await page.getByPlaceholder("Room name").fill("Helper Room");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("header").getByText("Helper Room")).toBeVisible();

  await page.locator("header").getByRole("button", { name: /Add helper/ }).click();
  await page.route("**/agents/new", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const data = route.request().postDataJSON();
    await route.continue({ postData: JSON.stringify({ ...data, provider: "mock", model: "deterministic" }) });
  });
  await page.getByPlaceholder("Name, e.g. Planner").fill("KindHelper");
  await page.getByPlaceholder("What should this helper help with?").fill("A friendly local helper");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByText(/A friendly local helper/)).toBeVisible();

  await page.locator("header").getByRole("button", { name: /KindHelper/ }).click();
  await expect(page.getByPlaceholder(/Share a thought/)).toHaveValue("@KindHelper ");
  await page.getByPlaceholder(/Share a thought/).fill("@KindHelper Say hello");
  await page.getByRole("button", { name: "Send" }).click();
  // Scope to the article: with realtime delivery the message can arrive
  // via WebSocket before the sender's own POST response clears the
  // composer, and a page-wide getByText would then also match the
  // textarea still holding the text (strict-mode violation).
  await expect(page.locator("article").getByText("@KindHelper Say hello", { exact: true })).toBeVisible();
  await expect(page.locator("article").getByText(/I received your request/)).toBeVisible();
});

test("language can be switched on the auth form at 390px and survives registration (round 93)", async ({ browser }) => {
  // Round 93: the auth form's own language switch re-checked at 390px.
  // The existing test switches language from inside a room; this one
  // switches before registering, so the form itself must render in
  // Chinese and the choice must stick after sign-up and reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await expect(page.getByRole("button", { name: "登录" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Need an account? Register" })).toHaveCount(0);
    await page.getByRole("button", { name: "还没有账号？注册" }).click();
    await expect(page.getByRole("button", { name: "创建账号" })).toBeVisible({ timeout: 15000 });
    // The auth placeholders are translated too (auth.name/email/
    // password): in Chinese they read 昵称 / 邮箱 / 密码（至少 7 个字符）.
    await page.getByPlaceholder("昵称").fill("语言窄用户");
    await page.getByPlaceholder("邮箱").fill(`r93-lang-${Date.now()}@example.com`);
    await page.getByPlaceholder("密码（至少 7 个字符）").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建账号" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 60000 });
    await page.reload();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 30000 });
  } finally {
    await ctx.close();
  }
});

test("language can be switched on the auth form at 320px and survives registration (round 119)", async ({ browser }) => {
  // Round 119: the round-93 flow re-checked at 320px. The auth form
  // must render in Chinese and the choice must stick after sign-up
  // and reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await expect(page.getByRole("button", { name: "登录" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Need an account? Register" })).toHaveCount(0);
    await page.getByRole("button", { name: "还没有账号？注册" }).click();
    await expect(page.getByRole("button", { name: "创建账号" })).toBeVisible({ timeout: 15000 });
    await page.getByPlaceholder("昵称").fill("语言窄用户");
    await page.getByPlaceholder("邮箱").fill(`r119-lang-${Date.now()}@example.com`);
    await page.getByPlaceholder("密码（至少 7 个字符）").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建账号" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 60000 });
    await page.reload();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 30000 });
  } finally {
    await ctx.close();
  }
});

test("language can be switched on the auth form on Galaxy S24 and survives registration (round 525)", async ({ browser }) => {
  // Round 525: the round-93 language-switch flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch +
  // mobile UA + DSF 3 — the narrowest real device). The auth form's
  // own language switch is used before registering, so the form
  // itself must render in Chinese and the choice must stick after
  // sign-up and reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await expect(page.getByRole("button", { name: "登录" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Need an account? Register" })).toHaveCount(0);
    await page.getByRole("button", { name: "还没有账号？注册" }).click();
    await expect(page.getByRole("button", { name: "创建账号" })).toBeVisible({ timeout: 15000 });
    // The auth placeholders are translated too (auth.name/email/
    // password): in Chinese they read 昵称 / 邮箱 / 密码（至少 7 个字符）.
    await page.getByPlaceholder("昵称").fill("语言 S24 用户");
    await page.getByPlaceholder("邮箱").fill(`r525-lang-${Date.now()}@example.com`);
    await page.getByPlaceholder("密码（至少 7 个字符）").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建账号" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 60000 });
    await page.reload();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 30000 });
  } finally {
    await ctx.close();
  }
});

test("language can be switched on the auth form on iPhone SE and survives registration (round 526)", async ({ browser }) => {
  // Round 526: the round-93 language-switch flow (iPhone 15) and
  // round 525 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). The auth form's
  // own language switch is used before registering, so the form
  // itself must render in Chinese and the choice must stick after
  // sign-up and reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await expect(page.getByRole("button", { name: "登录" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Need an account? Register" })).toHaveCount(0);
    await page.getByRole("button", { name: "还没有账号？注册" }).click();
    await expect(page.getByRole("button", { name: "创建账号" })).toBeVisible({ timeout: 15000 });
    // The auth placeholders are translated too (auth.name/email/
    // password): in Chinese they read 昵称 / 邮箱 / 密码（至少 7 个字符）.
    await page.getByPlaceholder("昵称").fill("语言 SE 用户");
    await page.getByPlaceholder("邮箱").fill(`r526-lang-${Date.now()}@example.com`);
    await page.getByPlaceholder("密码（至少 7 个字符）").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建账号" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 60000 });
    await page.reload();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 30000 });
  } finally {
    await ctx.close();
  }
});

test("language can be switched on the auth form on Pixel 6a and survives registration (round 527)", async ({ browser }) => {
  // Round 527: the round-93 language-switch flow (iPhone 15),
  // round 525 (Galaxy S24) and round 526 (iPhone SE) re-checked on
  // the Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The auth form's own language switch is used before
  // registering, so the form itself must render in Chinese and the
  // choice must stick after sign-up and reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await expect(page.getByRole("button", { name: "登录" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Need an account? Register" })).toHaveCount(0);
    await page.getByRole("button", { name: "还没有账号？注册" }).click();
    await expect(page.getByRole("button", { name: "创建账号" })).toBeVisible({ timeout: 15000 });
    // The auth placeholders are translated too (auth.name/email/
    // password): in Chinese they read 昵称 / 邮箱 / 密码（至少 7 个字符）.
    await page.getByPlaceholder("昵称").fill("语言 6a 用户");
    await page.getByPlaceholder("邮箱").fill(`r527-lang-${Date.now()}@example.com`);
    await page.getByPlaceholder("密码（至少 7 个字符）").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建账号" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 60000 });
    await page.reload();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 30000 });
  } finally {
    await ctx.close();
  }
});

test("language can be switched on the auth form on iPhone 14 and survives registration (round 528)", async ({ browser }) => {
  // Round 528: the round-93 language-switch flow (iPhone 15),
  // round 525 (Galaxy S24), round 526 (iPhone SE) and round 527
  // (Pixel 6a) re-checked on the iPhone 14 device profile
  // (390x844, touch + mobile UA + DSF 3). The auth form's own
  // language switch is used before registering, so the form itself
  // must render in Chinese and the choice must stick after sign-up
  // and reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await expect(page.getByRole("button", { name: "登录" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Need an account? Register" })).toHaveCount(0);
    await page.getByRole("button", { name: "还没有账号？注册" }).click();
    await expect(page.getByRole("button", { name: "创建账号" })).toBeVisible({ timeout: 15000 });
    // The auth placeholders are translated too (auth.name/email/
    // password): in Chinese they read 昵称 / 邮箱 / 密码（至少 7 个字符）.
    await page.getByPlaceholder("昵称").fill("语言 14 用户");
    await page.getByPlaceholder("邮箱").fill(`r528-lang-${Date.now()}@example.com`);
    await page.getByPlaceholder("密码（至少 7 个字符）").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建账号" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 60000 });
    await page.reload();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 30000 });
  } finally {
    await ctx.close();
  }
});

test("language can be switched on the auth form on Pixel 6 and survives registration (round 529)", async ({ browser }) => {
  // Round 529: the round-93 language-switch flow (iPhone 15),
  // round 525 (Galaxy S24), round 526 (iPhone SE), round 527
  // (Pixel 6a) and round 528 (iPhone 14) re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). The
  // auth form's own language switch is used before registering, so
  // the form itself must render in Chinese and the choice must
  // stick after sign-up and reload. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await expect(page.getByRole("button", { name: "登录" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Need an account? Register" })).toHaveCount(0);
    await page.getByRole("button", { name: "还没有账号？注册" }).click();
    await expect(page.getByRole("button", { name: "创建账号" })).toBeVisible({ timeout: 15000 });
    // The auth placeholders are translated too (auth.name/email/
    // password): in Chinese they read 昵称 / 邮箱 / 密码（至少 7 个字符）.
    await page.getByPlaceholder("昵称").fill("语言 6 用户");
    await page.getByPlaceholder("邮箱").fill(`r529-lang-${Date.now()}@example.com`);
    await page.getByPlaceholder("密码（至少 7 个字符）").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建账号" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 60000 });
    await page.reload();
    await expect(page.locator("aside").getByRole("button", { name: /新建房间/ })).toBeVisible({ timeout: 30000 });
  } finally {
    await ctx.close();
  }
});
