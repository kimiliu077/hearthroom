import { expect, test } from "@playwright/test";

// Regression for: a message typed while an earlier send was still in
// flight got swallowed (the earlier send's unconditional composer clear
// erased it, and the next click then sent an empty composer).
//
// The race is in the frontend send path, not in the provider, so this
// test reproduces it without any real agent: it delays the first
// messages POST by 3s, types the second message while the first is
// still in flight, and requires the second message to survive the
// first send's completion. Deliberately provider-free so it runs in CI
// with no fake Ollama server.
test("message typed while a send is in flight is not swallowed", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill("Race Tester");
  await page.getByPlaceholder("Email").fill(`race-${Date.now()}@example.com`);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Create empty room" }).click();
  await page.getByPlaceholder("Room name").fill("Race Room");
  await page.getByRole("button", { name: "Create", exact: true }).click();

  const composer = page.getByPlaceholder(/Share a thought/);
  const sendBtn = page.getByRole("button", { name: "Send", exact: true });

  // Delay only the first messages POST, so the first send stays in
  // flight while the user types the second message.
  let delayed = false;
  await page.route("**/groups/*/messages", async (route) => {
    if (!delayed && route.request().method() === "POST") {
      delayed = true;
      await new Promise((r) => setTimeout(r, 3000));
    }
    await route.continue();
  });

  await composer.fill("first message");
  await sendBtn.click();
  // First send is in flight (POST delayed): type the second message now.
  await composer.fill("second message");
  // The send button is disabled while busy, so this click waits for the
  // first send to finish; with the bug, the first send's clear erased
  // "second message" and this click sent nothing.
  await sendBtn.click();
  // Scope to articles: with realtime delivery the second message can
  // arrive via WebSocket before the sender's own POST response clears
  // the composer, and a page-wide getByText would then also match the
  // textarea still holding the text (strict-mode violation).
  await expect(page.locator("article").getByText("second message", { exact: true })).toBeVisible();
  await expect(page.locator("article").getByText("first message", { exact: true })).toBeVisible();
});
