import { devices, expect, test, type Browser, type Page } from "@playwright/test";

// Action owner change (round 10 round 12): ActionPatch only accepted
// status, so the owner picked at creation could never change. The
// action card now has an owner dropdown (PATCH /actions/{aid} accepts
// owner_id, alone or with status).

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

async function openActions(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByPlaceholder("What needs to happen next?")).toBeVisible({ timeout: 15000 });
}

async function contextOwner(page: Page, gid: string) {
  return page.evaluate(async ({ gid }: any) => {
    const res = await fetch(`http://127.0.0.1:8100/groups/${gid}/context`, { credentials: "include" });
    const ctx = await res.json();
    return { ownerId: ctx.actions[0]?.owner_id ?? null, members: ctx.members.map((m: any) => ({ id: m.id, name: m.display_name })) };
  }, { gid });
}

test("the owner of an action can be changed from its card (round 10 round 12)", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "Action Owner", `r12-action-owner-${unique}@example.com`);
    await createRoom(owner, "Action Owner Room");
    await register(member, "Action Member", `r12-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r12-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Action Owner Room")).toBeVisible({ timeout: 30000 });
    const gid = await owner.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
      const groups = await res.json();
      return groups[0].id;
    });
    const memberId = (await contextOwner(owner, gid)).members.find((m: any) => m.name === "Action Member")!.id;
    await openActions(owner);
    await owner.getByPlaceholder("What needs to happen next?").fill("Book the hotel");
    await owner.getByRole("button", { name: "Add next step" }).click();
    await expect(owner.getByText("Book the hotel")).toBeVisible({ timeout: 15000 });
    // Before the fix there was no owner control on the card at all.
    // getByLabel("Owner", { exact: true }) matches two selects: index 0 is the create
    // form's label-wrapped owner select, index 1 is the card's.
    const ownerSelect = owner.getByLabel("Owner", { exact: true });
    await expect(ownerSelect).toBeVisible({ timeout: 15000 });
    await ownerSelect.selectOption({ label: "Action Member" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(memberId);
    await expect(ownerSelect).toHaveValue(memberId);
    // And back to unassigned: the owner clears.
    await ownerSelect.selectOption({ label: "Unassigned" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(null);
    await expect(ownerSelect).toHaveValue("");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner of an action can be changed from its card at 390px (round 85)", async ({ browser }: { browser: Browser }) => {
  // Round 85: the round-12 action owner flow re-checked at 390px, where
  // the drawer is only 361px wide. The card's owner select must fit
  // and the change must persist.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 15"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Action Narrow Owner");
    await owner.getByPlaceholder("Email").fill(`r85-action-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Action Narrow Owner Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Action Narrow Owner Room")).toBeVisible();
    await register(member, "Action Narrow Member", `r85-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r85-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Action Narrow Owner Room")).toBeVisible({ timeout: 30000 });
    const gid = await owner.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
      const groups = await res.json();
      return groups[0].id;
    });
    const memberId = (await contextOwner(owner, gid)).members.find((m: any) => m.name === "Action Narrow Member")!.id;
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await expect(owner.getByPlaceholder("What needs to happen next?")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("What needs to happen next?").fill("Book the hotel");
    await owner.getByRole("button", { name: "Add next step" }).click();
    await expect(owner.getByText("Book the hotel")).toBeVisible({ timeout: 15000 });
    const ownerSelect = owner.getByLabel("Owner", { exact: true });
    await expect(ownerSelect).toBeVisible({ timeout: 15000 });
    const viewport = owner.viewportSize()!;
    const selectBox = await ownerSelect.boundingBox();
    expect(selectBox, "owner select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "owner select right edge").toBeLessThanOrEqual(viewport.width);
    await ownerSelect.selectOption({ label: "Action Narrow Member" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(memberId);
    await expect(ownerSelect).toHaveValue(memberId);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner of an action can be changed from its card at 320px (round 106)", async ({ browser }: { browser: Browser }) => {
  // Round 106: the round-85 flow re-checked at 320px, where the drawer
  // is only 294px wide. The card's owner select must fit and the
  // change must persist.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Action Narrow Owner");
    await owner.getByPlaceholder("Email").fill(`r106-action-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Action Narrow Owner Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Action Narrow Owner Room")).toBeVisible();
    await register(member, "Action Narrow Member", `r106-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r106-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Action Narrow Owner Room")).toBeVisible({ timeout: 30000 });
    const gid = await owner.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
      const groups = await res.json();
      return groups[0].id;
    });
    const memberId = (await contextOwner(owner, gid)).members.find((m: any) => m.name === "Action Narrow Member")!.id;
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await owner.locator(".context nav").getByRole("button", { name: "Next", exact: true }).click();
    await expect(owner.getByPlaceholder("What needs to happen next?")).toBeVisible({ timeout: 15000 });
    await owner.getByPlaceholder("What needs to happen next?").fill("Book the hotel");
    await owner.getByRole("button", { name: "Add next step" }).click();
    await expect(owner.getByText("Book the hotel")).toBeVisible({ timeout: 15000 });
    const ownerSelect = owner.getByLabel("Owner", { exact: true });
    await expect(ownerSelect).toBeVisible({ timeout: 15000 });
    const viewport = owner.viewportSize()!;
    const selectBox = await ownerSelect.boundingBox();
    expect(selectBox, "owner select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "owner select right edge").toBeLessThanOrEqual(viewport.width);
    await ownerSelect.selectOption({ label: "Action Narrow Member" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(memberId);
    await expect(ownerSelect).toHaveValue(memberId);
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner of an action can be changed from its card on Galaxy S24 (round 440)", async ({ browser }: { browser: Browser }) => {
  // Round 440: the round-85 action owner flow (iPhone 15)
  // re-checked on the Galaxy S24 device profile (360x780, touch
  // + mobile UA + DSF 3 — the narrowest real device). The owner
  // is on the device profile, the member on desktop. The card's
  // owner select must fit in the 331px drawer and the change must
  // persist (server truth), including clearing back to
  // unassigned.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Galaxy S24"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Action S24 Owner");
    await owner.getByPlaceholder("Email").fill(`r440-action-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Action S24 Owner Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Action S24 Owner Room")).toBeVisible();
    await register(member, "Action S24 Member", `r440-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r440-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Action S24 Owner Room")).toBeVisible({ timeout: 30000 });
    const gid = await owner.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
      const groups = await res.json();
      return groups[0].id;
    });
    const memberId = (await contextOwner(owner, gid)).members.find((m: any) => m.name === "Action S24 Member")!.id;
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openActions(owner);
    await owner.getByPlaceholder("What needs to happen next?").fill("Book the hotel");
    await owner.getByRole("button", { name: "Add next step" }).click();
    await expect(owner.getByText("Book the hotel")).toBeVisible({ timeout: 15000 });
    // getByLabel("Owner", { exact: true }) matches two selects: index 0 is the create
    // form's label-wrapped owner select, index 1 is the card's.
    const ownerSelect = owner.getByLabel("Owner", { exact: true });
    await expect(ownerSelect).toBeVisible({ timeout: 15000 });
    const selectBox = await ownerSelect.boundingBox();
    expect(selectBox, "owner select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "owner select right edge").toBeLessThanOrEqual(360);
    await ownerSelect.selectOption({ label: "Action S24 Member" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(memberId);
    await expect(ownerSelect).toHaveValue(memberId);
    // And back to unassigned: the owner clears.
    await ownerSelect.selectOption({ label: "Unassigned" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(null);
    await expect(ownerSelect).toHaveValue("");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner of an action can be changed from its card on iPhone SE (round 441)", async ({ browser }: { browser: Browser }) => {
  // Round 441: the round-85 action owner flow (iPhone 15) and
  // round 440 (Galaxy S24) re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2). The owner is
  // on the device profile, the member on desktop. The card's
  // owner select must fit in the drawer and the change must
  // persist (server truth), including clearing back to
  // unassigned.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone SE"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Action SE Owner");
    await owner.getByPlaceholder("Email").fill(`r441-action-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Action SE Owner Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Action SE Owner Room")).toBeVisible();
    await register(member, "Action SE Member", `r441-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r441-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Action SE Owner Room")).toBeVisible({ timeout: 30000 });
    const gid = await owner.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
      const groups = await res.json();
      return groups[0].id;
    });
    const memberId = (await contextOwner(owner, gid)).members.find((m: any) => m.name === "Action SE Member")!.id;
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openActions(owner);
    await owner.getByPlaceholder("What needs to happen next?").fill("Book the hotel");
    await owner.getByRole("button", { name: "Add next step" }).click();
    await expect(owner.getByText("Book the hotel")).toBeVisible({ timeout: 15000 });
    // getByLabel("Owner", { exact: true }) matches two selects: index 0 is the create
    // form's label-wrapped owner select, index 1 is the card's.
    const ownerSelect = owner.getByLabel("Owner", { exact: true });
    await expect(ownerSelect).toBeVisible({ timeout: 15000 });
    const selectBox = await ownerSelect.boundingBox();
    expect(selectBox, "owner select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "owner select right edge").toBeLessThanOrEqual(375);
    await ownerSelect.selectOption({ label: "Action SE Member" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(memberId);
    await expect(ownerSelect).toHaveValue(memberId);
    // And back to unassigned: the owner clears.
    await ownerSelect.selectOption({ label: "Unassigned" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(null);
    await expect(ownerSelect).toHaveValue("");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner of an action can be changed from its card on Pixel 6a (round 442)", async ({ browser }: { browser: Browser }) => {
  // Round 442: the round-85 action owner flow (iPhone 15), round
  // 440 (Galaxy S24) and round 441 (iPhone SE) re-checked on the
  // Pixel 6a device profile (412x892, touch + mobile UA + DSF
  // 2.63). The owner is on the device profile, the member on
  // desktop. The card's owner select must fit in the drawer and
  // the change must persist (server truth), including clearing
  // back to unassigned.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6a"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Action 6a Owner");
    await owner.getByPlaceholder("Email").fill(`r442-action-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Action 6a Owner Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Action 6a Owner Room")).toBeVisible();
    await register(member, "Action 6a Member", `r442-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r442-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Action 6a Owner Room")).toBeVisible({ timeout: 30000 });
    const gid = await owner.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
      const groups = await res.json();
      return groups[0].id;
    });
    const memberId = (await contextOwner(owner, gid)).members.find((m: any) => m.name === "Action 6a Member")!.id;
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openActions(owner);
    await owner.getByPlaceholder("What needs to happen next?").fill("Book the hotel");
    await owner.getByRole("button", { name: "Add next step" }).click();
    await expect(owner.getByText("Book the hotel")).toBeVisible({ timeout: 15000 });
    // getByLabel("Owner", { exact: true }) matches two selects: index 0 is the create
    // form's label-wrapped owner select, index 1 is the card's.
    const ownerSelect = owner.getByLabel("Owner", { exact: true });
    await expect(ownerSelect).toBeVisible({ timeout: 15000 });
    const selectBox = await ownerSelect.boundingBox();
    expect(selectBox, "owner select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "owner select right edge").toBeLessThanOrEqual(412);
    await ownerSelect.selectOption({ label: "Action 6a Member" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(memberId);
    await expect(ownerSelect).toHaveValue(memberId);
    // And back to unassigned: the owner clears.
    await ownerSelect.selectOption({ label: "Unassigned" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(null);
    await expect(ownerSelect).toHaveValue("");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner of an action can be changed from its card on iPhone 14 (round 443)", async ({ browser }: { browser: Browser }) => {
  // Round 443: the round-85 action owner flow (iPhone 15), round
  // 440 (Galaxy S24), round 441 (iPhone SE) and round 442 (Pixel
  // 6a) re-checked on the iPhone 14 device profile (390x844,
  // touch + mobile UA + DSF 3). The owner is on the device
  // profile, the member on desktop. The card's owner select must
  // fit in the drawer and the change must persist (server truth),
  // including clearing back to unassigned.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["iPhone 14"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Action 14 Owner");
    await owner.getByPlaceholder("Email").fill(`r443-action-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Action 14 Owner Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Action 14 Owner Room")).toBeVisible();
    await register(member, "Action 14 Member", `r443-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r443-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Action 14 Owner Room")).toBeVisible({ timeout: 30000 });
    const gid = await owner.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
      const groups = await res.json();
      return groups[0].id;
    });
    const memberId = (await contextOwner(owner, gid)).members.find((m: any) => m.name === "Action 14 Member")!.id;
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openActions(owner);
    await owner.getByPlaceholder("What needs to happen next?").fill("Book the hotel");
    await owner.getByRole("button", { name: "Add next step" }).click();
    await expect(owner.getByText("Book the hotel")).toBeVisible({ timeout: 15000 });
    // getByLabel("Owner", { exact: true }) matches two selects: index 0 is the create
    // form's label-wrapped owner select, index 1 is the card's.
    const ownerSelect = owner.getByLabel("Owner", { exact: true });
    await expect(ownerSelect).toBeVisible({ timeout: 15000 });
    const selectBox = await ownerSelect.boundingBox();
    expect(selectBox, "owner select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "owner select right edge").toBeLessThanOrEqual(390);
    await ownerSelect.selectOption({ label: "Action 14 Member" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(memberId);
    await expect(ownerSelect).toHaveValue(memberId);
    // And back to unassigned: the owner clears.
    await ownerSelect.selectOption({ label: "Unassigned" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(null);
    await expect(ownerSelect).toHaveValue("");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});

test("the owner of an action can be changed from its card on Pixel 6 (round 444)", async ({ browser }: { browser: Browser }) => {
  // Round 444: the round-85 action owner flow (iPhone 15), round
  // 440 (Galaxy S24), round 441 (iPhone SE), round 442 (Pixel
  // 6a) and round 443 (iPhone 14) re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625). The
  // owner is on the device profile, the member on desktop. The
  // card's owner select must fit in the drawer and the change
  // must persist (server truth), including clearing back to
  // unassigned. This completes the matrix.
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerContext = await browser.newContext({ ...devices["Pixel 6"] });
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  try {
    await member.setViewportSize({ width: 1280, height: 800 });
    await owner.goto("/");
    await owner.getByRole("button", { name: "Need an account? Register" }).click();
    await owner.getByPlaceholder("Display name").fill("Action 6 Owner");
    await owner.getByPlaceholder("Email").fill(`r444-action-owner-${unique}@example.com`);
    await owner.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await owner.getByRole("checkbox").check();
    await owner.getByRole("button", { name: "Create account" }).click();
    await expect(owner.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await owner.locator("aside").getByRole("button", { name: /New room/ }).click();
    await owner.getByPlaceholder("Room name").fill("Action 6 Owner Room");
    await owner.getByRole("button", { name: "Create", exact: true }).click();
    await expect(owner.locator("header").getByText("Action 6 Owner Room")).toBeVisible();
    await register(member, "Action 6 Member", `r444-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite people" }).click();
    await owner.getByPlaceholder("Their email").fill(`r444-action-member-${unique}@example.com`);
    await owner.getByRole("button", { name: "Invite", exact: true }).click();
    const inviteUrl = await owner.locator("text=/\\?invite=/").first().textContent();
    expect(inviteUrl).toBeTruthy();
    await owner.getByRole("button", { name: "×" }).click();
    await member.goto(inviteUrl!);
    await expect(member.locator("header").getByText("Action 6 Owner Room")).toBeVisible({ timeout: 30000 });
    const gid = await owner.evaluate(async () => {
      const res = await fetch("http://127.0.0.1:8100/groups", { credentials: "include" });
      const groups = await res.json();
      return groups[0].id;
    });
    const memberId = (await contextOwner(owner, gid)).members.find((m: any) => m.name === "Action 6 Member")!.id;
    await owner.getByRole("button", { name: "Room info" }).click();
    await expect(owner.locator(".context")).toBeVisible({ timeout: 15000 });
    await openActions(owner);
    await owner.getByPlaceholder("What needs to happen next?").fill("Book the hotel");
    await owner.getByRole("button", { name: "Add next step" }).click();
    await expect(owner.getByText("Book the hotel")).toBeVisible({ timeout: 15000 });
    // getByLabel("Owner", { exact: true }) matches two selects: index 0 is the create
    // form's label-wrapped owner select, index 1 is the card's.
    const ownerSelect = owner.getByLabel("Owner", { exact: true });
    await expect(ownerSelect).toBeVisible({ timeout: 15000 });
    const selectBox = await ownerSelect.boundingBox();
    expect(selectBox, "owner select box").toBeTruthy();
    expect(selectBox!.x + selectBox!.width, "owner select right edge").toBeLessThanOrEqual(412);
    await ownerSelect.selectOption({ label: "Action 6 Member" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(memberId);
    await expect(ownerSelect).toHaveValue(memberId);
    // And back to unassigned: the owner clears.
    await ownerSelect.selectOption({ label: "Unassigned" });
    await expect.poll(() => contextOwner(owner, gid).then((c) => c.ownerId), { timeout: 15000 }).toBe(null);
    await expect(ownerSelect).toHaveValue("");
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});
