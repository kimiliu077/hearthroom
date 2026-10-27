import { expect, test } from "@playwright/test";

test("production supports a real room conversation with Ollama", async ({
  page,
}) => {
  test.skip(
    process.env.PRODUCTION_E2E !== "1",
    "opt-in test creates and removes a production test account",
  );
  test.setTimeout(180_000);

  const password = "production-smoke-password-123";
  const email = `production-smoke-${Date.now()}@example.com`;
  const apiURL = process.env.E2E_API_URL;
  expect(apiURL, "E2E_API_URL must be set for cleanup").toBeTruthy();

  let registered = false;
  let completed = false;
  try {
    await page.goto("/");
    await page.getByPlaceholder("Display name").fill("Production Smoke Test");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (10+ characters)").fill(password);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Make plans together")).toBeVisible();
    registered = true;

    page.once("dialog", (dialog) => dialog.accept("Production Smoke Room"));
    await page.getByRole("button", { name: "Create empty room" }).click();
    await expect(
      page.locator("header").getByText("Production Smoke Room"),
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
    await expect(page.locator('article[data-sender-type="agent"]').first()).toContainText("PRODUCTION_OLLAMA_OK");
    completed = true;
  } finally {
    if (registered && apiURL) {
      await page.request.post(`${apiURL}/auth/login`, {
        data: { email, password },
      });
      const response = await page.request.delete(`${apiURL}/auth/account`, {
        data: { password },
      });
      if (completed) {
        expect(
          response.ok(),
          `production smoke account cleanup failed (${response.status()})`,
        ).toBeTruthy();
      }
    }
  }
});
