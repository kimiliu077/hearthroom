import { expect, test, type Page } from "@playwright/test";

// Room owner transfer (round 10 round 20): there was no way to hand a
// room to another member — the role endpoint refuses "owner" by
// schema. The owner can now transfer to a member (two-step confirm);
// both owner tracks move (Group.created_by + Membership.role) and the
// old owner drops to member.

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

async function inviteAndAccept(page: Page, email: string) {
  const gid = await page.evaluate(async () => {
    const groups = await (await fetch("http://127.0.0.1:8100/groups", { credentials: "include" })).json();
    return groups[0].id as string;
  });
  await page.evaluate(async ({ gid, email }) => {
    const user2 = await (await fetch("http://127.0.0.1:8100/auth/register", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, display_name: "TransferTarget", password: "safe-password-123", accept_terms: true }),
    })).json();
    const invite = await (await fetch(`http://127.0.0.1:8100/groups/${gid}/members`, {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
      body: JSON.stringify({ email }),
    })).json();
    const accepted = await fetch("http://127.0.0.1:8100/groups/invites/accept", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${user2.access_token}` },
      body: JSON.stringify({ invite_token: invite.invite_token }),
    });
    if (!accepted.ok) throw new Error(`accept failed: ${accepted.status}`);
  }, { gid, email });
}

test("the room owner can transfer ownership to a member (round 10 round 20)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "TransferOwner", `r20-owner-${Date.now()}@example.com`);
  await createRoom(page, "Transfer Room");
  await inviteAndAccept(page, `r20-target-${Date.now()}@example.com`);
  const panel = page.locator(".context");
  await page.locator(".context nav").getByRole("button", { name: "People", exact: true }).click();
  // The name (Chip) and the role (<small>) are sibling elements, so no
  // single text node holds "TransferTarget Member". The Chip itself is
  // the deepest div with the name — its parent div holds both the name
  // and the role label, so scope to that parent and read its text.
  const targetRow = panel.locator("div", { hasText: "TransferTarget" }).last().locator("xpath=..");
  const ownerRow = panel.locator("div", { hasText: "TransferOwner" }).last().locator("xpath=..");
  await expect(targetRow).toContainText("Member", { timeout: 15000 });
  await expect(ownerRow).toContainText("Owner");
  // First click only arms the confirm; ownership has not moved.
  await panel.getByRole("button", { name: "Transfer", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Confirm transfer?" })).toBeVisible();
  await expect(targetRow).toContainText("Member");
  await panel.getByRole("button", { name: "Confirm transfer?" }).click();
  await expect(targetRow).toContainText("Owner", { timeout: 15000 });
  await expect(ownerRow).toContainText("Member", { timeout: 15000 });
  // The old owner is now a member: no Transfer button is offered.
  await expect(panel.getByRole("button", { name: "Transfer", exact: true })).toHaveCount(0);
});
