import { devices, expect, test, type Page } from "@playwright/test";

async function register(page: Page, name: string, email: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
}

test("an authorized member can add their own helper and the dialog closes", async ({ browser }) => {
  const unique=Date.now();
  const memberEmail=`agent-member-${unique}@example.com`;
  const ownerContext=await browser.newContext();
  const memberContext=await browser.newContext();
  const owner=await ownerContext.newPage();
  const member=await memberContext.newPage();
  try {
    await register(member,"Agent Member",memberEmail);
    await register(owner,"Room Owner",`agent-owner-${unique}@example.com`);
    await owner.getByRole("button",{name:"Create empty room"}).click();
    await owner.getByPlaceholder("Room name").fill("Agent Permission Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await owner.getByRole("button",{name:"Invite people"}).click();
    await owner.getByPlaceholder("Their email").fill(memberEmail);
    await owner.getByRole("button",{name:"Invite",exact:true}).click();
    const inviteUrl=await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Agent Permission Room")).toBeVisible();
    await expect(member.getByRole("button",{name:"Add helper"})).toHaveCount(0);

    await owner.getByRole("button",{name:"×"}).click();
    await owner.getByRole("checkbox",{name:/Let members add their own helpers/}).check();
    await member.reload();
    await member.getByRole("button",{name:"Add helper"}).click();
    await member.getByPlaceholder("Name, e.g. Planner").fill("MemberHelper");
    await member.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await member.getByRole("button",{name:"Create and add"}).click();
    await expect(member.getByText("Add a helpful AI")).toBeHidden();
    await expect(member.getByRole("button",{name:/MemberHelper/}).first()).toBeVisible();
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the room owner can create a helper at 390px (round 136)", async ({ browser }) => {
  // Round 136: the owner-side creation flow re-checked at 390px, where
  // the Add helper dialog and the room helper strip are narrower. The
  // helper must land in the strip and in the People panel, and survive
  // a reload. Phone-safe registration (round 46).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Create Narrow Owner");
    await page.getByPlaceholder("Email").fill(`r136-create-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent Narrow Create Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent Narrow Create Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("NarrowHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /NarrowHelper/ }).first()).toBeVisible();
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("NarrowHelper")).toBeVisible({ timeout: 15000 });
    await page.reload();
    await expect(page.locator("header").getByText("Agent Narrow Create Room")).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: /NarrowHelper/ }).first()).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("ChatGPT authorization completion is detected without refreshing the form", async ({ page }) => {
  await register(page,"OAuth Owner",`oauth-owner-${Date.now()}@example.com`);
  await page.getByRole("button",{name:"Create empty room"}).click();
  await page.getByPlaceholder("Room name").fill("OAuth Room");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  let statusCalls=0;
  await page.route("**/model-connections/chatgpt",async route=>{
    if (route.request().method()==="DELETE") return route.fulfill({json:{disconnected:true,revocation_confirmed:true}});
    statusCalls+=1;
    return route.fulfill({json:statusCalls===1
      ? {enabled:true,connected:false,scope_authorized:false}
      : {enabled:true,connected:true,scope_authorized:true,account:"te***@example.com"}});
  });
  await page.route("**/model-connections/chatgpt/connect",route=>route.fulfill({json:{import_code:"test-import-code",expires_at:new Date(Date.now()+600000).toISOString()}}));
  await page.route("**/model-connections/chatgpt/models",route=>route.fulfill({json:{models:[{id:"gpt-test",name:"GPT Test"}]}}));

  await page.getByRole("button",{name:"Add helper"}).click();
  await page.getByRole("button",{name:/Advanced settings/}).click();
  await page.locator('select[name="provider"]').selectOption("chatgpt_subscription");
  await page.getByRole("button",{name:"Continue with ChatGPT"}).click();
  await expect(page.getByText(/ChatGPT connected\. You can continue creating your helper\./)).toBeVisible();
  await expect(page.locator('select[name="model"]')).toHaveValue("gpt-test");
  await expect(page.getByRole("button",{name:"Create and add"})).toBeEnabled();
});

test("the room owner can create a helper on Galaxy S24 (round 455)", async ({ browser }) => {
  // Round 455: the round-136 creation flow (iPhone 15) re-checked
  // on the Galaxy S24 device profile (360x780, touch + mobile UA
  // + DSF 3 — the narrowest real device). The Add helper dialog
  // and the room helper strip are narrower still; the helper must
  // land in the strip and in the People panel, and survive a
  // reload. Phone-safe registration (round 46).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Create S24 Owner");
    await page.getByPlaceholder("Email").fill(`r455-create-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent S24 Create Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent S24 Create Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("S24Helper");
    await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /S24Helper/ }).first()).toBeVisible();
    const stripBox = await page.locator(".agent-strip").boundingBox();
    expect(stripBox, "agent strip box").toBeTruthy();
    expect(stripBox!.x + stripBox!.width, "agent strip right edge").toBeLessThanOrEqual(360);
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("S24Helper")).toBeVisible({ timeout: 15000 });
    await page.reload();
    await expect(page.locator("header").getByText("Agent S24 Create Room")).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: /S24Helper/ }).first()).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the room owner can create a helper on iPhone SE (round 456)", async ({ browser }) => {
  // Round 456: the round-136 creation flow (iPhone 15) and round
  // 455 (Galaxy S24) re-checked on the iPhone SE device profile
  // (375x667, touch + mobile UA + DSF 2). The Add helper dialog
  // and the room helper strip are narrower; the helper must land
  // in the strip and in the People panel, and survive a reload.
  // Phone-safe registration (round 46).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Create SE Owner");
    await page.getByPlaceholder("Email").fill(`r456-create-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent SE Create Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent SE Create Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("SEHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /SEHelper/ }).first()).toBeVisible();
    const stripBox = await page.locator(".agent-strip").boundingBox();
    expect(stripBox, "agent strip box").toBeTruthy();
    expect(stripBox!.x + stripBox!.width, "agent strip right edge").toBeLessThanOrEqual(375);
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("SEHelper")).toBeVisible({ timeout: 15000 });
    await page.reload();
    await expect(page.locator("header").getByText("Agent SE Create Room")).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: /SEHelper/ }).first()).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the room owner can create a helper on Pixel 6a (round 457)", async ({ browser }) => {
  // Round 457: the round-136 creation flow (iPhone 15), round 455
  // (Galaxy S24) and round 456 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The Add helper dialog and the room helper strip are
  // narrower; the helper must land in the strip and in the People
  // panel, and survive a reload. Phone-safe registration (round
  // 46).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Create 6a Owner");
    await page.getByPlaceholder("Email").fill(`r457-create-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent 6a Create Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent 6a Create Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("SixAHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /SixAHelper/ }).first()).toBeVisible();
    const stripBox = await page.locator(".agent-strip").boundingBox();
    expect(stripBox, "agent strip box").toBeTruthy();
    expect(stripBox!.x + stripBox!.width, "agent strip right edge").toBeLessThanOrEqual(412);
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("SixAHelper")).toBeVisible({ timeout: 15000 });
    await page.reload();
    await expect(page.locator("header").getByText("Agent 6a Create Room")).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: /SixAHelper/ }).first()).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the room owner can create a helper on iPhone 14 (round 458)", async ({ browser }) => {
  // Round 458: the round-136 creation flow (iPhone 15), round 455
  // (Galaxy S24), round 456 (iPhone SE) and round 457 (Pixel 6a)
  // re-checked on the iPhone 14 device profile (390x844, touch +
  // mobile UA + DSF 3). The Add helper dialog and the room helper
  // strip are narrower; the helper must land in the strip and in
  // the People panel, and survive a reload. Phone-safe
  // registration (round 46).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Create 14 Owner");
    await page.getByPlaceholder("Email").fill(`r458-create-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent 14 Create Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent 14 Create Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("FourteenHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /FourteenHelper/ }).first()).toBeVisible();
    const stripBox = await page.locator(".agent-strip").boundingBox();
    expect(stripBox, "agent strip box").toBeTruthy();
    expect(stripBox!.x + stripBox!.width, "agent strip right edge").toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("FourteenHelper")).toBeVisible({ timeout: 15000 });
    await page.reload();
    await expect(page.locator("header").getByText("Agent 14 Create Room")).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: /FourteenHelper/ }).first()).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the room owner can create a helper on Pixel 6 (round 459)", async ({ browser }) => {
  // Round 459: the round-136 creation flow (iPhone 15), round 455
  // (Galaxy S24), round 456 (iPhone SE), round 457 (Pixel 6a)
  // and round 458 (iPhone 14) re-checked on the Pixel 6 device
  // profile (412x915, touch + mobile UA + DSF 2.625). The Add
  // helper dialog and the room helper strip are narrower; the
  // helper must land in the strip and in the People panel, and
  // survive a reload. Phone-safe registration (round 46).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Create 6 Owner");
    await page.getByPlaceholder("Email").fill(`r459-create-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent 6 Create Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent 6 Create Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("SixHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /SixHelper/ }).first()).toBeVisible();
    const stripBox = await page.locator(".agent-strip").boundingBox();
    expect(stripBox, "agent strip box").toBeTruthy();
    expect(stripBox!.x + stripBox!.width, "agent strip right edge").toBeLessThanOrEqual(412);
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("SixHelper")).toBeVisible({ timeout: 15000 });
    await page.reload();
    await expect(page.locator("header").getByText("Agent 6 Create Room")).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: /SixHelper/ }).first()).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});

test("the room owner can create a helper at 320px (round 460)", async ({ browser }) => {
  // Round 460: the round-136 creation flow (iPhone 15) and rounds
  // 455-459 (Galaxy S24 / iPhone SE / Pixel 6a / iPhone 14 /
  // Pixel 6) re-checked at 320px (320x568 viewport — the
  // narrowest width the loop covers). The Add helper dialog and
  // the room helper strip are at their narrowest; the helper must
  // land in the strip and in the People panel, and survive a
  // reload. Phone-safe registration (round 46). This completes
  // the matrix.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Create 320 Owner");
    await page.getByPlaceholder("Email").fill(`r460-create-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await page.locator("aside").getByRole("button", { name: /New room/ }).click();
    await page.getByPlaceholder("Room name").fill("Agent 320 Create Room");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator("header").getByText("Agent 320 Create Room")).toBeVisible();
    await page.getByRole("button", { name: "Add helper" }).click();
    await page.getByPlaceholder("Name, e.g. Planner").fill("TinyHelper");
    await page.getByPlaceholder("What should this helper help with?").fill("Help plan family activities");
    await page.getByRole("button", { name: "Create and add" }).click();
    await expect(page.getByText("Add a helpful AI")).toBeHidden({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /TinyHelper/ }).first()).toBeVisible();
    const stripBox = await page.locator(".agent-strip").boundingBox();
    expect(stripBox, "agent strip box").toBeTruthy();
    expect(stripBox!.x + stripBox!.width, "agent strip right edge").toBeLessThanOrEqual(320);
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await panel.locator("nav").getByRole("button", { name: "People", exact: true }).click();
    await expect(panel.getByText("TinyHelper")).toBeVisible({ timeout: 15000 });
    await page.reload();
    await expect(page.locator("header").getByText("Agent 320 Create Room")).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("button", { name: /TinyHelper/ }).first()).toBeVisible({ timeout: 15000 });
  } finally {
    await ctx.close();
  }
});
