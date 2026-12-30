import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Agent edit UI (round 10 round 14): PATCH /agents already accepted
// name/model/role/system_instructions/temperature/max_output_tokens/
// api_key (owner-only; provider switching is deliberately 422), but the
// app had zero edit buttons. The People panel now has an Edit button
// (agent owner only) opening an inline form in the card.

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

async function addMockHelper(page: Page, name: string, role: string) {
  await page.getByRole("button", { name: "Add helper" }).click();
  await page.getByPlaceholder("Name, e.g. Planner").fill(name);
  await page.getByPlaceholder("What should this helper help with?").fill(role);
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
  await expect(page.getByRole("button", { name: new RegExp(name) }).first()).toBeVisible();
}

async function openPeople(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
  await expect(page.locator(".context").getByText("AI helpers", { exact: true })).toBeVisible({ timeout: 15000 });
}

test("the agent owner can edit name, role and model from the People panel (round 10 round 14)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Edit Owner", `r14-edit-${Date.now()}@example.com`);
  await createRoom(page, "Agent Edit Room");
  await addMockHelper(page, "EditMe", "Original role");
  await openPeople(page);
  const panel = page.locator(".context");
  await expect(panel.getByText("EditMe")).toBeVisible();
  await panel.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(panel.getByLabel("Helper name")).toHaveValue("EditMe");
  await panel.getByLabel("Helper name").fill("EditedHelper");
  await panel.getByLabel("Helper role").fill("Edited role");
  await panel.getByLabel("Model", { exact: true }).fill("qwen3:8b");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByText("EditedHelper")).toBeVisible({ timeout: 15000 });
  await expect(panel.getByText("Edited role")).toBeVisible();
  await expect(panel.getByText("EditMe")).toHaveCount(0);
  const agents = await page.evaluate(async () => {
    // The API base in E2E is the API server itself (8100), not the web
    // origin: a relative fetch would hit Next and return HTML.
    const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
    return res.json();
  });
  const edited = agents.find((a: any) => a.name === "EditedHelper");
  expect(edited).toBeTruthy();
  expect(edited.model).toBe("qwen3:8b");
  expect(edited.role_description).toBe("Edited role");
  // Cancel discards the draft: reopen, type a different name, cancel.
  await panel.getByRole("button", { name: "Edit", exact: true }).click();
  await panel.getByLabel("Helper name").fill("DiscardedName");
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel.getByText("EditedHelper")).toBeVisible();
  await expect(panel.getByText("DiscardedName")).toHaveCount(0);
});

test("a member who does not own the helper sees no Edit button (round 10 round 14)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Edit Owner", `r14-owner-${unique}@example.com`);
    await createRoom(owner, "Agent Edit Scope Room");
    await register(member, "Edit Member", `r14-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r14-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Agent Edit Scope Room")).toBeVisible({ timeout: 30000 });
    await addMockHelper(owner, "OwnerHelper", "Owner role");
    await openPeople(member);
    const panel = member.locator(".context");
    await expect(panel.getByText("OwnerHelper")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the agent owner can edit name, role and model from the People panel at 390px (round 87)", async ({ browser }) => {
  // Round 87: the round-14 agent edit flow re-checked at 390px, where
  // the drawer is only 361px wide. The inline edit form (name, role,
  // model, Save/Cancel) must fit and save. "Add helper" lives in the
  // header agent strip, not the drawer (round 47).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Agent Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r87-agent-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent Narrow Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent Narrow Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("EditMe");
    await page.getByPlaceholder("What should this helper help with?").fill("Original role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("AI helpers", { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("EditMe")).toBeVisible();
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Helper name")).toHaveValue("EditMe");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Helper name").fill("EditedHelper");
    await panel.getByLabel("Helper role").fill("Edited role");
    await panel.getByLabel("Model", { exact: true }).fill("qwen3:8b");
    await saveBtn.click();
    await expect(panel.getByText("EditedHelper")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Edited role")).toBeVisible();
    await expect(panel.getByText("EditMe")).toHaveCount(0);
    const agents = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return res.json();
    });
    const edited = agents.find((a: any) => a.name === "EditedHelper");
    expect(edited).toBeTruthy();
    expect(edited.model).toBe("qwen3:8b");
    expect(edited.role_description).toBe("Edited role");
  } finally {
    await ctx.close();
  }
});

test("the agent owner can edit name, role and model from the People panel at 320px (round 105)", async ({ browser }) => {
  // Round 105: the round-87 flow re-checked at 320px, where the drawer
  // is only 294px wide. The inline edit form (name, role, model,
  // Save/Cancel) must fit and save.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Agent Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r105-agent-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent Narrow Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent Narrow Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("EditMe");
    await page.getByPlaceholder("What should this helper help with?").fill("Original role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("AI helpers", { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("EditMe")).toBeVisible();
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Helper name")).toHaveValue("EditMe");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Helper name").fill("EditedHelper");
    await panel.getByLabel("Helper role").fill("Edited role");
    await panel.getByLabel("Model", { exact: true }).fill("qwen3:8b");
    await saveBtn.click();
    await expect(panel.getByText("EditedHelper")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Edited role")).toBeVisible();
    await expect(panel.getByText("EditMe")).toHaveCount(0);
    const agents = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return res.json();
    });
    const edited = agents.find((a: any) => a.name === "EditedHelper");
    expect(edited).toBeTruthy();
    expect(edited.model).toBe("qwen3:8b");
    expect(edited.role_description).toBe("Edited role");
  } finally {
    await ctx.close();
  }
});

test("the agent owner can edit name, role and model from the People panel on Galaxy S24 (round 461)", async ({ browser }) => {
  // Round 461: the round-87 agent edit flow (iPhone 15) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3 — the narrowest real device). The drawer is only
  // 331px wide; the inline edit form (name, role, model,
  // Save/Cancel) must fit and save. "Add helper" lives in the
  // header agent strip, not the drawer (round 47).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Agent S24 Owner");
    await page.getByPlaceholder("Email").fill(`r461-agent-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent S24 Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent S24 Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("EditMe");
    await page.getByPlaceholder("What should this helper help with?").fill("Original role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("AI helpers", { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("EditMe")).toBeVisible();
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Helper name")).toHaveValue("EditMe");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Helper name").fill("EditedHelper");
    await panel.getByLabel("Helper role").fill("Edited role");
    await panel.getByLabel("Model", { exact: true }).fill("qwen3:8b");
    await saveBtn.click();
    await expect(panel.getByText("EditedHelper")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Edited role")).toBeVisible();
    await expect(panel.getByText("EditMe")).toHaveCount(0);
    const agents = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return res.json();
    });
    const edited = agents.find((a: any) => a.name === "EditedHelper");
    expect(edited).toBeTruthy();
    expect(edited.model).toBe("qwen3:8b");
    expect(edited.role_description).toBe("Edited role");
  } finally {
    await ctx.close();
  }
});

test("the agent owner can edit name, role and model from the People panel on iPhone SE (round 462)", async ({ browser }) => {
  // Round 462: the round-87 agent edit flow (iPhone 15) and round
  // 461 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The inline edit form
  // (name, role, model, Save/Cancel) must fit and save. "Add
  // helper" lives in the header agent strip, not the drawer
  // (round 47).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Agent SE Owner");
    await page.getByPlaceholder("Email").fill(`r462-agent-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent SE Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent SE Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("EditMe");
    await page.getByPlaceholder("What should this helper help with?").fill("Original role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("AI helpers", { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("EditMe")).toBeVisible();
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Helper name")).toHaveValue("EditMe");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Helper name").fill("EditedHelper");
    await panel.getByLabel("Helper role").fill("Edited role");
    await panel.getByLabel("Model", { exact: true }).fill("qwen3:8b");
    await saveBtn.click();
    await expect(panel.getByText("EditedHelper")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Edited role")).toBeVisible();
    await expect(panel.getByText("EditMe")).toHaveCount(0);
    const agents = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return res.json();
    });
    const edited = agents.find((a: any) => a.name === "EditedHelper");
    expect(edited).toBeTruthy();
    expect(edited.model).toBe("qwen3:8b");
    expect(edited.role_description).toBe("Edited role");
  } finally {
    await ctx.close();
  }
});

test("the agent owner can edit name, role and model from the People panel on Pixel 6a (round 463)", async ({ browser }) => {
  // Round 463: the round-87 agent edit flow (iPhone 15), round 461
  // (Galaxy S24) and round 462 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The inline edit form (name, role, model, Save/Cancel)
  // must fit and save. "Add helper" lives in the header agent
  // strip, not the drawer (round 47).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Agent 6a Owner");
    await page.getByPlaceholder("Email").fill(`r463-agent-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent 6a Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent 6a Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("EditMe");
    await page.getByPlaceholder("What should this helper help with?").fill("Original role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("AI helpers", { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("EditMe")).toBeVisible();
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Helper name")).toHaveValue("EditMe");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Helper name").fill("EditedHelper");
    await panel.getByLabel("Helper role").fill("Edited role");
    await panel.getByLabel("Model", { exact: true }).fill("qwen3:8b");
    await saveBtn.click();
    await expect(panel.getByText("EditedHelper")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Edited role")).toBeVisible();
    await expect(panel.getByText("EditMe")).toHaveCount(0);
    const agents = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return res.json();
    });
    const edited = agents.find((a: any) => a.name === "EditedHelper");
    expect(edited).toBeTruthy();
    expect(edited.model).toBe("qwen3:8b");
    expect(edited.role_description).toBe("Edited role");
  } finally {
    await ctx.close();
  }
});

test("the agent owner can edit name, role and model from the People panel on iPhone 14 (round 464)", async ({ browser }) => {
  // Round 464: the round-87 agent edit flow (iPhone 15), round 461
  // (Galaxy S24), round 462 (iPhone SE) and round 463 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The inline edit form (name, role, model,
  // Save/Cancel) must fit and save. "Add helper" lives in the
  // header agent strip, not the drawer (round 47).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Agent 14 Owner");
    await page.getByPlaceholder("Email").fill(`r464-agent-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent 14 Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent 14 Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("EditMe");
    await page.getByPlaceholder("What should this helper help with?").fill("Original role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("AI helpers", { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("EditMe")).toBeVisible();
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Helper name")).toHaveValue("EditMe");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Helper name").fill("EditedHelper");
    await panel.getByLabel("Helper role").fill("Edited role");
    await panel.getByLabel("Model", { exact: true }).fill("qwen3:8b");
    await saveBtn.click();
    await expect(panel.getByText("EditedHelper")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Edited role")).toBeVisible();
    await expect(panel.getByText("EditMe")).toHaveCount(0);
    const agents = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return res.json();
    });
    const edited = agents.find((a: any) => a.name === "EditedHelper");
    expect(edited).toBeTruthy();
    expect(edited.model).toBe("qwen3:8b");
    expect(edited.role_description).toBe("Edited role");
  } finally {
    await ctx.close();
  }
});

test("the agent owner can edit name, role and model from the People panel on Pixel 6 (round 465)", async ({ browser }) => {
  // Round 465: the round-87 agent edit flow (iPhone 15), round 461
  // (Galaxy S24), round 462 (iPhone SE), round 463 (Pixel 6a)
  // and round 464 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The inline
  // edit form (name, role, model, Save/Cancel) must fit and save.
  // "Add helper" lives in the header agent strip, not the drawer
  // (round 47). This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Agent 6 Owner");
    await page.getByPlaceholder("Email").fill(`r465-agent-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent 6 Edit Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent 6 Edit Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("EditMe");
    await page.getByPlaceholder("What should this helper help with?").fill("Original role");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("AI helpers", { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("EditMe")).toBeVisible();
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(panel.getByLabel("Helper name")).toHaveValue("EditMe");
    const viewport = page.viewportSize()!;
    const saveBtn = panel.getByRole("button", { name: "Save", exact: true });
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox, "edit save button box").toBeTruthy();
    expect(saveBox!.x + saveBox!.width, "edit save button right edge").toBeLessThanOrEqual(viewport.width);
    await panel.getByLabel("Helper name").fill("EditedHelper");
    await panel.getByLabel("Helper role").fill("Edited role");
    await panel.getByLabel("Model", { exact: true }).fill("qwen3:8b");
    await saveBtn.click();
    await expect(panel.getByText("EditedHelper")).toBeVisible({ timeout: 15000 });
    await expect(panel.getByText("Edited role")).toBeVisible();
    await expect(panel.getByText("EditMe")).toHaveCount(0);
    const agents = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return res.json();
    });
    const edited = agents.find((a: any) => a.name === "EditedHelper");
    expect(edited).toBeTruthy();
    expect(edited.model).toBe("qwen3:8b");
    expect(edited.role_description).toBe("Edited role");
  } finally {
    await ctx.close();
  }
});
