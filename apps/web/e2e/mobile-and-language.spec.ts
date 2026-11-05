import { expect, test } from "@playwright/test";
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
  await expect(page.getByText(/I received your request/)).toBeVisible();
});
