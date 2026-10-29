import { expect, test } from "@playwright/test";

test("production supports a real room conversation with Ollama", async ({
  page,
}) => {
  test.skip(
    process.env.PRODUCTION_E2E !== "1",
    "opt-in test uses a dedicated production QA account",
  );
  test.setTimeout(180_000);

  const email = process.env.PRODUCTION_E2E_EMAIL;
  const password = process.env.PRODUCTION_E2E_PASSWORD;
  const appURL = process.env.E2E_BASE_URL;
  const apiURL = process.env.E2E_API_URL;
  expect(email, "PRODUCTION_E2E_EMAIL must identify a dedicated QA account").toBeTruthy();
  expect(password, "PRODUCTION_E2E_PASSWORD must be set for the QA account").toBeTruthy();
  expect(appURL, "E2E_BASE_URL must be set for CSRF-safe cleanup").toBeTruthy();
  expect(apiURL, "E2E_API_URL must be set for cleanup").toBeTruthy();
  const roomName = `Production Smoke ${Date.now()}`;

  let signedIn = false;
  let completed = false;
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Already registered? Sign in" }).click();
    await page.getByPlaceholder("Email").fill(email!);
    await page.getByPlaceholder("Password (10+ characters)").fill(password!);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("complementary", { name: "Rooms" })).toBeVisible();
    signedIn = true;

    page.once("dialog", (dialog) => dialog.accept(roomName));
    await page.getByRole("button", { name: "＋ New room" }).click();
    await expect(
      page.locator("header").getByText(roomName),
    ).toBeVisible();

    await page.locator("header").getByRole("button", { name: /Add helper/ }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("QwenSmoke");
    await page
      .getByPlaceholder("What should this helper help with?")
      .fill("Production health checks");
    await page.getByRole("button", { name: /Advanced settings/ }).click();
    await page.locator('select[name="provider"]').selectOption("ollama");
    await expect(page.locator('input[name="model"]')).toHaveValue("qwen3:1.7b");
    await page.getByRole("button", { name: "Create and add" }).click();

    await page
      .getByPlaceholder(/Share a thought/)
      .fill("@QwenSmoke Reply with exactly: PRODUCTION_OLLAMA_OK");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(
      page.getByText("@QwenSmoke Reply with exactly: PRODUCTION_OLLAMA_OK", {
        exact: true,
      }),
    ).toBeVisible();
    const agentMessages = page.locator('article[data-sender-type="agent"]');
    await expect(agentMessages).toHaveCount(1, { timeout: 120_000 });
    await expect(agentMessages.first()).toContainText("PRODUCTION_OLLAMA_OK");

    const proactive = page.getByRole("checkbox", { name: /Occasional proactive replies/ });
    await proactive.check();
    await expect(page.getByText("Active", { exact: true })).toBeVisible();
    await page
      .getByPlaceholder(/Share a thought/)
      .fill("What are three simple things our family can do this weekend?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(agentMessages).toHaveCount(2, { timeout: 120_000 });

    await page.reload();
    await page.getByRole("button", { name: `# ${roomName}` }).click();
    await expect(
      page.locator('article[data-sender-type="agent"]').filter({ hasText: "PRODUCTION_OLLAMA_OK" }).first(),
    ).toBeVisible();
    completed = true;
  } finally {
    if (signedIn && apiURL) {
      const groupsResponse = await page.request.get(`${apiURL}/groups`);
      const groups = groupsResponse.ok() ? await groupsResponse.json() : [];
      const room = groups.find((group: { id: string; name: string }) => group.name === roomName);
      const response = room
        ? await page.request.delete(`${apiURL}/groups/${room.id}`, {
            headers: { Origin: appURL! },
          })
        : groupsResponse;
      if (completed) {
        expect(
          response.ok(),
          `production smoke room cleanup failed (${response.status()})`,
        ).toBeTruthy();
      }
    }
  }
});
