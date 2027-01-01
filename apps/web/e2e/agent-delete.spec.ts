import { devices, expect, test, type Page } from "@playwright/test";

// Agent delete (round 10 round 19): there was no way to delete an
// agent at all — detach only removed it from one room. The People
// panel now has a Delete button (owner only, two-step confirm) that
// removes the agent everywhere, while Remove still only detaches it
// from this room.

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

async function addHelper(page: Page, name: string) {
  await page.getByRole("button", { name: "Add helper" }).click();
  await page.getByPlaceholder("Name, e.g. Planner").fill(name);
  await page.getByPlaceholder("What should this helper help with?").fill("test helper");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByRole("button", { name: new RegExp(name) }).first()).toBeVisible();
}

async function openPeople(page: Page, helperName: string) {
  await page.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
  // The panel's agent section is headed "AI helpers" ("AI helpers" only
  // appears in the room header strip, not in this panel).
  await expect(page.locator(".context").getByText(helperName)).toBeVisible({ timeout: 15000 });
}

test("an agent can be deleted from the People panel, and Remove only detaches it (round 10 round 19)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Delete Owner", `r19-del-${Date.now()}@example.com`);
  await createRoom(page, "Agent Delete Room");
  await addHelper(page, "DoomedHelper");
  await openPeople(page, "DoomedHelper");
  const panel = page.locator(".context");
  // First click only arms the confirm; the agent is still there.
  await panel.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Confirm delete?" })).toBeVisible();
  await expect(panel.getByText("DoomedHelper")).toBeVisible();
  await panel.getByRole("button", { name: "Confirm delete?" }).click();
  await expect(panel.getByText("DoomedHelper")).toHaveCount(0, { timeout: 15000 });
  // A second helper proves Remove is different: it detaches from this
  // room (card gone) but the agent still exists — the owner's agent
  // list still has it, while the deleted one is gone everywhere.
  await addHelper(page, "KeptHelper");
  await openPeople(page, "KeptHelper");
  await panel.getByRole("button", { name: "Remove", exact: true }).click();
  await panel.getByRole("button", { name: "Confirm remove?" }).click();
  await expect(panel.getByText("KeptHelper")).toHaveCount(0, { timeout: 15000 });
  const agentNames = await page.evaluate(async () => {
    const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
    return (await res.json()).map((a: { name: string }) => a.name);
  });
  expect(agentNames).toContain("KeptHelper");
  expect(agentNames).not.toContain("DoomedHelper");
});

test("an agent can be deleted from the People panel at 390px (round 135)", async ({ browser }) => {
  // Round 135: the round-19 delete flow re-checked at 390px, where the
  // drawer is only 361px wide and the two-step Delete/Confirm delete?
  // buttons must stay reachable. Phone-safe registration (round 46)
  // and "Room info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r135-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Agent Narrow Delete Room");
    await addHelper(page, "DoomedNarrowHelper");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page, "DoomedNarrowHelper");
    // First click only arms the confirm; the agent is still there.
    await panel.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Confirm delete?" })).toBeVisible();
    await expect(panel.getByText("DoomedNarrowHelper")).toBeVisible();
    await panel.getByRole("button", { name: "Confirm delete?" }).click();
    await expect(panel.getByText("DoomedNarrowHelper")).toHaveCount(0, { timeout: 15000 });
    const agentNames = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return (await res.json()).map((a: { name: string }) => a.name);
    });
    expect(agentNames).not.toContain("DoomedNarrowHelper");
    // Reload: the agent stays gone (server truth, not a UI flicker).
    await page.reload();
    await expect(page.locator("header").getByText("Agent Narrow Delete Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("DoomedNarrowHelper")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("an agent can be deleted from the People panel at 320px (round 159)", async ({ browser }) => {
  // Round 159: the round-135 delete flow re-checked at 320px, where
  // the drawer is only ~294px wide (min(92vw, 380px)) and the two-step
  // Delete / Confirm delete? buttons must stay inside the viewport.
  // Same mobile-safe registration as round 135.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete Narrower Owner");
    await page.getByPlaceholder("Email").fill(`r159-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Agent Narrower Delete Room");
    await addHelper(page, "DoomedNarrowerHelper");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page, "DoomedNarrowerHelper");
    // First click only arms the confirm; the agent is still there.
    const deleteBtn = panel.getByRole("button", { name: "Delete", exact: true });
    const deleteBox = await deleteBtn.boundingBox();
    expect(deleteBox, "Delete button box").toBeTruthy();
    expect(deleteBox!.x + deleteBox!.width, "Delete button right edge").toBeLessThanOrEqual(320);
    await deleteBtn.click();
    const confirmBtn = panel.getByRole("button", { name: "Confirm delete?" });
    await expect(confirmBtn).toBeVisible();
    const confirmBox = await confirmBtn.boundingBox();
    expect(confirmBox, "Confirm delete button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "Confirm delete button right edge").toBeLessThanOrEqual(320);
    await expect(panel.getByText("DoomedNarrowerHelper")).toBeVisible();
    await confirmBtn.click();
    await expect(panel.getByText("DoomedNarrowerHelper")).toHaveCount(0, { timeout: 15000 });
    const agentNames = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return (await res.json()).map((a: { name: string }) => a.name);
    });
    expect(agentNames).not.toContain("DoomedNarrowerHelper");
  } finally {
    await ctx.close();
  }
});

test("an agent can be deleted from the People panel on Pixel 6 (round 232)", async ({ browser }) => {
  // Round 232: the round-135/159 delete flow re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625) — the
  // two-step Delete / Confirm delete? buttons must stay inside the
  // viewport, and the agent must be gone from the panel and the API.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete P6 Owner");
    await page.getByPlaceholder("Email").fill(`r232-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Agent P6 Delete Room");
    await addHelper(page, "DoomedP6Helper");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page, "DoomedP6Helper");
    // First click only arms the confirm; the agent is still there.
    const deleteBtn = panel.getByRole("button", { name: "Delete", exact: true });
    const deleteBox = await deleteBtn.boundingBox();
    expect(deleteBox, "Delete button box").toBeTruthy();
    expect(deleteBox!.x + deleteBox!.width, "Delete button right edge").toBeLessThanOrEqual(412);
    await deleteBtn.click();
    const confirmBtn = panel.getByRole("button", { name: "Confirm delete?" });
    await expect(confirmBtn).toBeVisible();
    const confirmBox = await confirmBtn.boundingBox();
    expect(confirmBox, "Confirm delete button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "Confirm delete button right edge").toBeLessThanOrEqual(412);
    await expect(panel.getByText("DoomedP6Helper")).toBeVisible();
    await confirmBtn.click();
    await expect(panel.getByText("DoomedP6Helper")).toHaveCount(0, { timeout: 15000 });
    const agentNames = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return (await res.json()).map((a: { name: string }) => a.name);
    });
    expect(agentNames).not.toContain("DoomedP6Helper");
  } finally {
    await ctx.close();
  }
});

test("an agent can be deleted from the People panel on Galaxy S24 (round 466)", async ({ browser }) => {
  // Round 466: the round-135 delete flow (iPhone 15) re-checked on
  // the Galaxy S24 device profile (360x780, touch + mobile UA +
  // DSF 3 — the narrowest real device). The drawer is only 331px
  // wide; the two-step Delete / Confirm delete? buttons must stay
  // reachable, and the delete must persist (server truth + reload).
  // Phone-safe registration (round 46) and "Room info" to open
  // the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete S24 Owner");
    await page.getByPlaceholder("Email").fill(`r466-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Agent S24 Delete Room");
    await addHelper(page, "DoomedS24Helper");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page, "DoomedS24Helper");
    // First click only arms the confirm; the agent is still there.
    await panel.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Confirm delete?" })).toBeVisible();
    await expect(panel.getByText("DoomedS24Helper")).toBeVisible();
    const confirmBox = await panel.getByRole("button", { name: "Confirm delete?" }).boundingBox();
    expect(confirmBox, "confirm delete button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "confirm delete button right edge").toBeLessThanOrEqual(360);
    await panel.getByRole("button", { name: "Confirm delete?" }).click();
    await expect(panel.getByText("DoomedS24Helper")).toHaveCount(0, { timeout: 15000 });
    const agentNames = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return (await res.json()).map((a: { name: string }) => a.name);
    });
    expect(agentNames).not.toContain("DoomedS24Helper");
    // Reload: the agent stays gone (server truth, not a UI flicker).
    await page.reload();
    await expect(page.locator("header").getByText("Agent S24 Delete Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("DoomedS24Helper")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("an agent can be deleted from the People panel on iPhone SE (round 467)", async ({ browser }) => {
  // Round 467: the round-135 delete flow (iPhone 15) and round 466
  // (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The two-step Delete /
  // Confirm delete? buttons must stay reachable, and the delete
  // must persist (server truth + reload). Phone-safe registration
  // (round 46) and "Room info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete SE Owner");
    await page.getByPlaceholder("Email").fill(`r467-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Agent SE Delete Room");
    await addHelper(page, "DoomedSEHelper");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page, "DoomedSEHelper");
    // First click only arms the confirm; the agent is still there.
    await panel.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Confirm delete?" })).toBeVisible();
    await expect(panel.getByText("DoomedSEHelper")).toBeVisible();
    const confirmBox = await panel.getByRole("button", { name: "Confirm delete?" }).boundingBox();
    expect(confirmBox, "confirm delete button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "confirm delete button right edge").toBeLessThanOrEqual(375);
    await panel.getByRole("button", { name: "Confirm delete?" }).click();
    await expect(panel.getByText("DoomedSEHelper")).toHaveCount(0, { timeout: 15000 });
    const agentNames = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return (await res.json()).map((a: { name: string }) => a.name);
    });
    expect(agentNames).not.toContain("DoomedSEHelper");
    // Reload: the agent stays gone (server truth, not a UI flicker).
    await page.reload();
    await expect(page.locator("header").getByText("Agent SE Delete Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("DoomedSEHelper")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("an agent can be deleted from the People panel on Pixel 6a (round 468)", async ({ browser }) => {
  // Round 468: the round-135 delete flow (iPhone 15), round 466
  // (Galaxy S24) and round 467 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The two-step Delete / Confirm delete? buttons must
  // stay reachable, and the delete must persist (server truth +
  // reload). Phone-safe registration (round 46) and "Room info"
  // to open the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 6a Owner");
    await page.getByPlaceholder("Email").fill(`r468-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Agent 6a Delete Room");
    await addHelper(page, "Doomed6aHelper");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page, "Doomed6aHelper");
    // First click only arms the confirm; the agent is still there.
    await panel.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Confirm delete?" })).toBeVisible();
    await expect(panel.getByText("Doomed6aHelper")).toBeVisible();
    const confirmBox = await panel.getByRole("button", { name: "Confirm delete?" }).boundingBox();
    expect(confirmBox, "confirm delete button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "confirm delete button right edge").toBeLessThanOrEqual(412);
    await panel.getByRole("button", { name: "Confirm delete?" }).click();
    await expect(panel.getByText("Doomed6aHelper")).toHaveCount(0, { timeout: 15000 });
    const agentNames = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return (await res.json()).map((a: { name: string }) => a.name);
    });
    expect(agentNames).not.toContain("Doomed6aHelper");
    // Reload: the agent stays gone (server truth, not a UI flicker).
    await page.reload();
    await expect(page.locator("header").getByText("Agent 6a Delete Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("Doomed6aHelper")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("an agent can be deleted from the People panel on iPhone 14 (round 469)", async ({ browser }) => {
  // Round 469: the round-135 delete flow (iPhone 15), round 466
  // (Galaxy S24), round 467 (iPhone SE) and round 468 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The two-step Delete / Confirm delete?
  // buttons must stay reachable, and the delete must persist
  // (server truth + reload). Phone-safe registration (round 46)
  // and "Room info" to open the drawer (round 83). This
  // completes the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Delete 14 Owner");
    await page.getByPlaceholder("Email").fill(`r469-del-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Agent 14 Delete Room");
    await addHelper(page, "Doomed14Helper");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openPeople(page, "Doomed14Helper");
    // First click only arms the confirm; the agent is still there.
    await panel.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Confirm delete?" })).toBeVisible();
    await expect(panel.getByText("Doomed14Helper")).toBeVisible();
    const confirmBox = await panel.getByRole("button", { name: "Confirm delete?" }).boundingBox();
    expect(confirmBox, "confirm delete button box").toBeTruthy();
    expect(confirmBox!.x + confirmBox!.width, "confirm delete button right edge").toBeLessThanOrEqual(390);
    await panel.getByRole("button", { name: "Confirm delete?" }).click();
    await expect(panel.getByText("Doomed14Helper")).toHaveCount(0, { timeout: 15000 });
    const agentNames = await page.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/agents", { credentials: "include" });
      return (await res.json()).map((a: { name: string }) => a.name);
    });
    expect(agentNames).not.toContain("Doomed14Helper");
    // Reload: the agent stays gone (server truth, not a UI flicker).
    await page.reload();
    await expect(page.locator("header").getByText("Agent 14 Delete Room")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Room info" }).click();
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("Doomed14Helper")).toHaveCount(0, { timeout: 15000 });
  } finally {
    await ctx.close();
  }
});
