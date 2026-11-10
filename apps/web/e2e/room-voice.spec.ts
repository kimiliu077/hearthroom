import { expect, test, type Page } from "@playwright/test";

// Room voice notes (round 10 round 31): the room composer has a mic
// button; recording, stopping, sending and playing a voice note had
// no spec (DM voice was covered in round 4). A fake media device
// stands in for a microphone, same as dm-voice.spec.ts.
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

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

test("recording a room voice note sends it and it plays back (round 10 round 31)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Room Voice Owner", `r31-voice-${Date.now()}@example.com`);
  await createRoom(page, "Room Voice Room");
  const mic = page.locator('button[title="Record voice"]');
  await expect(mic).toBeVisible();
  await mic.click();
  await expect(page.locator(".recording-active")).toHaveCount(1);
  await page.waitForTimeout(2500);
  // The stop toggle keeps the "Record voice" title.
  await mic.click();
  await expect(page.locator(".recording-active")).toHaveCount(0);
  await expect(page.locator("article[data-message-id]", { hasText: "🎙️ Voice message" })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("button", { name: "Play voice note" })).toBeVisible();
  await page.getByRole("button", { name: "Play voice note" }).click();
  const audio = page.locator("article[data-message-id] audio");
  await expect(audio).toBeVisible();
  await expect(audio).toHaveAttribute("src", /^blob:/);
});
