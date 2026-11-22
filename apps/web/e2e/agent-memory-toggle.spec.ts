import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Memory permission toggle (round 10 round 7): the People panel used to
// offer no way to change a helper's can_read_group_memory after attach —
// the only path was remove + re-add. The attach endpoint already
// overwrote the grant on re-POST, but the frontend re-sent the old
// value. There is now a checkbox in the agent card (owner only).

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

async function attachMockHelper(page: Page) {
  const gid = await page.evaluate(async () => {
    const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
    const groups = await res.json();
    return groups[0].id;
  });
  const attached = await page.evaluate(async ({ gid }: any) => {
    const mk = async (path: string, method: string, body: any) => {
      const res = await fetch(`http://127.0.0.1:8100${path}`, {
        method, credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    };
    const agent = await mk("/agents", "POST", { name: "ToggleHelper", provider: "mock" });
    const attach = await mk(`/groups/${gid}/agents`, "POST", { agent_id: agent.json.id, can_read_group_memory: true });
    return { agentStatus: agent.status, attachStatus: attach.status };
  }, { gid });
  expect(attached).toEqual({ agentStatus: 201, attachStatus: 200 });
  return gid;
}

async function openPeople(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
  // The name also appears in the header agent strip, so scope to the drawer.
  await expect(page.locator(".context").getByText("ToggleHelper")).toBeVisible({ timeout: 15000 });
}

async function memoryFlag(page: Page, gid: string) {
  return page.evaluate(async ({ gid }: any) => {
    const res = await fetch(`http://127.0.0.1:8100/groups/${gid}/context`, { credentials: "include" });
    const ctx = await res.json();
    return ctx.agents[0].can_read_group_memory;
  }, { gid });
}

test("the owner can flip a helper's memory permission from the People panel, and it persists (round 10 round 7)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Toggle Owner", `r7-toggle-owner-${Date.now()}@example.com`);
  await createRoom(page, "Memory Toggle Room");
  const gid = await attachMockHelper(page);
  await openPeople(page);
  const box = page.getByLabel("Let this helper use the room's shared memories");
  await expect(box).toBeVisible({ timeout: 15000 });
  await expect(box).toBeChecked();
  // Flip it off: before the fix there was no control at all.
  await box.uncheck();
  await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(false);
  await page.reload();
  await openPeople(page);
  await expect(page.getByLabel("Let this helper use the room's shared memories")).not.toBeChecked();
  // And back on.
  await page.getByLabel("Let this helper use the room's shared memories").check();
  await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(true);
});

test("a member does not see the memory permission toggle (round 10 round 7)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Toggle Owner B", `r7-toggle-owner-b-${unique}@example.com`);
    await createRoom(owner, "Memory Toggle Room B");
    await attachMockHelper(owner);
    // Member registers first, then accepts the invite link.
    await register(member, "Toggle Member", `r7-toggle-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r7-toggle-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Memory Toggle Room B")).toBeVisible({ timeout: 30000 });
    await member.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(member.locator(".context").getByText("ToggleHelper")).toBeVisible({ timeout: 15000 });
    // The whole owner-only block (including the toggle) is absent.
    await expect(member.getByLabel("Let this helper use the room's shared memories")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner can flip a helper's memory permission from the People panel at 390px (round 144)", async ({ browser }) => {
  // Round 144: the round-7 flip flow re-checked at 390px, where the
  // owner opens the People panel from the 361px drawer. Phone-safe
  // registration (round 46) and "Room info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Toggle Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r144-toggle-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory Narrow Toggle Room");
    const gid = await attachMockHelper(page);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const box = page.getByLabel("Let this helper use the room's shared memories");
    await expect(box).toBeVisible({ timeout: 15000 });
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(false);
    await page.reload();
    await expect(page.locator("header").getByText("Memory Narrow Toggle Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(page.getByLabel("Let this helper use the room's shared memories")).not.toBeChecked();
    await page.getByLabel("Let this helper use the room's shared memories").check();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(true);
  } finally {
    await ctx.close();
  }
});

test("the owner can flip a helper's memory permission from the People panel on Galaxy S24 (round 377)", async ({ browser }) => {
  // Round 377: the round-144 flip flow (iPhone 15) re-checked on
  // the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). The owner opens the
  // People panel from the 331px drawer; the memory-permission
  // checkbox must flip the server flag and persist across reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Toggle S24 Owner");
    await page.getByPlaceholder("Email").fill(`r377-toggle-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory S24 Toggle Room");
    const gid = await attachMockHelper(page);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const box = page.getByLabel("Let this helper use the room's shared memories");
    await expect(box).toBeVisible({ timeout: 15000 });
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(false);
    await page.reload();
    await expect(page.locator("header").getByText("Memory S24 Toggle Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(page.getByLabel("Let this helper use the room's shared memories")).not.toBeChecked();
    await page.getByLabel("Let this helper use the room's shared memories").check();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(true);
  } finally {
    await ctx.close();
  }
});

test("the owner can flip a helper's memory permission from the People panel on iPhone SE (round 378)", async ({ browser }) => {
  // Round 378: the round-144 flip flow (iPhone 15) and round 377
  // (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The owner opens the
  // People panel from the drawer; the memory-permission checkbox
  // must flip the server flag and persist across reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Toggle SE Owner");
    await page.getByPlaceholder("Email").fill(`r378-toggle-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory SE Toggle Room");
    const gid = await attachMockHelper(page);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const box = page.getByLabel("Let this helper use the room's shared memories");
    await expect(box).toBeVisible({ timeout: 15000 });
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(false);
    await page.reload();
    await expect(page.locator("header").getByText("Memory SE Toggle Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(page.getByLabel("Let this helper use the room's shared memories")).not.toBeChecked();
    await page.getByLabel("Let this helper use the room's shared memories").check();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(true);
  } finally {
    await ctx.close();
  }
});

test("the owner can flip a helper's memory permission from the People panel on Pixel 6a (round 379)", async ({ browser }) => {
  // Round 379: the round-144 flip flow (iPhone 15), round 377
  // (Galaxy S24) and round 378 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The owner opens the People panel from the drawer; the
  // memory-permission checkbox must flip the server flag and
  // persist across reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Toggle 6a Owner");
    await page.getByPlaceholder("Email").fill(`r379-toggle-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory 6a Toggle Room");
    const gid = await attachMockHelper(page);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const box = page.getByLabel("Let this helper use the room's shared memories");
    await expect(box).toBeVisible({ timeout: 15000 });
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(false);
    await page.reload();
    await expect(page.locator("header").getByText("Memory 6a Toggle Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(page.getByLabel("Let this helper use the room's shared memories")).not.toBeChecked();
    await page.getByLabel("Let this helper use the room's shared memories").check();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(true);
  } finally {
    await ctx.close();
  }
});

test("the owner can flip a helper's memory permission from the People panel on iPhone 14 (round 380)", async ({ browser }) => {
  // Round 380: the round-144 flip flow (iPhone 15), round 377
  // (Galaxy S24), round 378 (iPhone SE) and round 379 (Pixel
  // 6a) re-checked on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3). The owner opens the People panel
  // from the drawer; the memory-permission checkbox must flip the
  // server flag and persist across reload.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Toggle 14 Owner");
    await page.getByPlaceholder("Email").fill(`r380-toggle-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory 14 Toggle Room");
    const gid = await attachMockHelper(page);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const box = page.getByLabel("Let this helper use the room's shared memories");
    await expect(box).toBeVisible({ timeout: 15000 });
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(false);
    await page.reload();
    await expect(page.locator("header").getByText("Memory 14 Toggle Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(page.getByLabel("Let this helper use the room's shared memories")).not.toBeChecked();
    await page.getByLabel("Let this helper use the room's shared memories").check();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(true);
  } finally {
    await ctx.close();
  }
});

test("the owner can flip a helper's memory permission from the People panel on Pixel 6 (round 381)", async ({ browser }) => {
  // Round 381: the round-144 flip flow (iPhone 15), round 377
  // (Galaxy S24), round 378 (iPhone SE), round 379 (Pixel 6a)
  // and round 380 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The owner
  // opens the People panel from the drawer; the
  // memory-permission checkbox must flip the server flag and
  // persist across reload. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Toggle 6 Owner");
    await page.getByPlaceholder("Email").fill(`r381-toggle-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory 6 Toggle Room");
    const gid = await attachMockHelper(page);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const box = page.getByLabel("Let this helper use the room's shared memories");
    await expect(box).toBeVisible({ timeout: 15000 });
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(false);
    await page.reload();
    await expect(page.locator("header").getByText("Memory 6 Toggle Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(page.getByLabel("Let this helper use the room's shared memories")).not.toBeChecked();
    await page.getByLabel("Let this helper use the room's shared memories").check();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(true);
  } finally {
    await ctx.close();
  }
});

test("the owner can flip a helper's memory permission from the People panel at 320px (round 447)", async ({ browser }) => {
  // Round 447: the round-144 flip flow (iPhone 15) and rounds
  // 377-381 (Galaxy S24 / iPhone SE / Pixel 6a / iPhone 14 /
  // Pixel 6) re-checked at 320px (320x568 viewport — the
  // narrowest width the loop covers). The owner opens the People
  // panel from the 294px drawer, flips the checkbox off, reloads
  // and finds it still off (server truth), then flips it back
  // on. This completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Toggle 320 Owner");
    await page.getByPlaceholder("Email").fill(`r447-toggle-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory 320 Toggle Room");
    const gid = await attachMockHelper(page);
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    const box = page.getByLabel("Let this helper use the room's shared memories");
    await expect(box).toBeVisible({ timeout: 15000 });
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(false);
    await page.reload();
    await expect(page.locator("header").getByText("Memory 320 Toggle Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(page.locator(".context")).toBeVisible({ timeout: 15000 });
    await openPeople(page);
    await expect(page.getByLabel("Let this helper use the room's shared memories")).not.toBeChecked();
    await page.getByLabel("Let this helper use the room's shared memories").check();
    await expect.poll(() => memoryFlag(page, gid), { timeout: 15000 }).toBe(true);
  } finally {
    await ctx.close();
  }
});
