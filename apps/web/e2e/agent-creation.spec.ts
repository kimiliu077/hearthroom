import { expect, test, type Page } from "@playwright/test";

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
