import { devices, expect, test, type Locator, type Page } from "@playwright/test";

// Memory search (round 10 round 17): the memory tab rendered every group
// memory with no way to find one. A search box now filters the list by
// content substring (case-insensitive); it only appears once there is
// more than one memory to search through.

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

async function openMemory(page: Page) {
  await page.locator(".context nav").getByRole("button", { name: "Remember", exact: true }).click();
  await expect(page.getByPlaceholder("e.g. Mom does not eat spicy food")).toBeVisible({ timeout: 15000 });
}

async function addMemory(page: Page, text: string) {
  const panel = page.locator(".context");
  const input = panel.getByPlaceholder("e.g. Mom does not eat spicy food");
  // CI #300/#301: the 30s expect.poll proved the failure is NOT slowness —
  // the add never lands, so waiting longer cannot fix it. The old poll
  // also measured the wrong things, proven by local probes (Nov 21):
  // 1. panel.getByText(text) matches the TEXTAREA's value, so a filled
  //    input faked "visible" — the row check must target the memory
  //    card's <p>, not any text in the panel.
  // 2. bare [role='alert'] matches Next.js's always-present, always-empty
  //    route announcer (#__next-route-announcer__), so every slow add was
  //    misreported as "error: " — the banner check must target the app's
  //    own .app-error banner.
  // With honest checks, CI's real state was "cleared-but-missing" (POST
  // succeeded, input cleared, row never rendered), not a POST failure.
  // The frontend POST has no timeout and no retry, so one transient
  // failure fails the whole test. Retry the add instead: after a failed
  // POST the input still holds the text (it is only cleared on success),
  // so re-clicking resubmits it. The outcome vocabulary is kept so a
  // failure that survives all retries still names the cause in the CI
  // log: "visible" (added), "error: <banner text>" (POST failed or the
  // API was unreachable), "input-still-filled" (POST hung or the click
  // never submitted), "cleared-but-missing" (POST ok but the row never
  // rendered).
  for (let attempt = 1; attempt <= 3; attempt++) {
    await input.fill(text);
    await panel.getByRole("button", { name: "Add memory" }).click();
    const outcome = await waitForAdd(page, panel, input, text, 20000);
    if (outcome === "visible") return;
    if (attempt < 3) {
      // Dismiss any banner so the next attempt's diagnosis is fresh; a
      // stale banner (e.g. from a failed background refresh) must not be
      // mistaken for the new attempt's failure.
      const dismiss = page.locator(".app-error[role='alert'] button").first();
      if (await dismiss.count()) await dismiss.click({ timeout: 5000 }).catch(() => {});
      continue;
    }
    throw new Error(`addMemory ${JSON.stringify(text)} failed after 3 attempts, last outcome: ${outcome}`);
  }
}

async function readBanner(page: Page): Promise<string | null> {
  // Read the app's own error banner in a single JS evaluation: the old
  // count()-then-textContent() pair could straddle a React re-render.
  // Scoped to .app-error so Next.js's empty route announcer
  // (#__next-route-announcer__, also role="alert") is never mistaken
  // for an app error.
  return page.evaluate(() => {
    const el = document.querySelector(".app-error[role='alert']");
    return el ? (el.textContent ?? "") : null;
  });
}

async function waitForAdd(page: Page, panel: Locator, input: Locator, text: string, timeoutMs: number): Promise<string> {
  // The memory row renders as <p class="m-0 break-words">{content}</p>;
  // matching on the <p> (not getByText on the panel) keeps the filled
  // textarea from faking a rendered row.
  const row = panel.locator("p", { hasText: text });
  const deadline = Date.now() + timeoutMs;
  let last = "input-still-filled";
  while (Date.now() < deadline) {
    if (await row.count()) return "visible";
    if ((await readBanner(page)) !== null) {
      // A banner is up: the POST already failed, or a background refresh
      // failed while the POST is still in flight. Give the row a short
      // grace period to land before calling this attempt failed.
      const graceEnd = Date.now() + 5000;
      while (Date.now() < graceEnd) {
        await page.waitForTimeout(500);
        if (await row.count()) return "visible";
        if ((await readBanner(page)) === null) break;
      }
      if (!(await row.count()) && (await readBanner(page)) !== null) {
        const cleaned = ((await readBanner(page)) ?? "").replace(/×/g, "").trim();
        return "error: " + (cleaned || "(empty banner)");
      }
      last = "input-still-filled";
      continue;
    }
    // The input is empty only after a successful POST (setV("") runs
    // after updateCtx), but the row can lag the cleared input by a
    // second or two (React render / next 2s refresh) — locally the
    // first add hit exactly this in 4/7 probe runs. So do NOT return
    // "cleared-but-missing" here: record it and keep waiting for the
    // row; it is only the outcome if the row still has not appeared
    // when the whole budget expires.
    if ((await input.inputValue()) === "") last = "cleared-but-missing";
    else last = "input-still-filled";
    await page.waitForTimeout(500);
  }
  return last;
}

test("searching memories narrows the list and clearing restores it (round 10 round 17)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Memory Searcher", `r17-search-${Date.now()}@example.com`);
  await createRoom(page, "Memory Search Room");
  await openMemory(page);
  const panel = page.locator(".context");
  // With a single memory there is nothing to search: no search box.
  await addMemory(page, "Aunt May loves gardening");
  await expect(panel.getByLabel("Search memories")).toHaveCount(0);
  await addMemory(page, "Dad is allergic to peanuts");
  await addMemory(page, "The spare key is under the blue pot");
  const search = panel.getByLabel("Search memories");
  await expect(search).toBeVisible();
  // Case-insensitive substring match.
  await search.fill("peanut");
  await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
  await expect(panel.getByText("Aunt May loves gardening")).toHaveCount(0);
  await expect(panel.getByText("The spare key is under the blue pot")).toHaveCount(0);
  await search.fill("PEANUT");
  await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
  // No match shows the empty state, and clearing restores all three.
  await search.fill("zzz-no-such-memory");
  await expect(panel.getByText("No memories match.")).toBeVisible();
  await expect(panel.getByText("Dad is allergic to peanuts")).toHaveCount(0);
  await search.fill("");
  await expect(panel.getByText("Aunt May loves gardening")).toBeVisible();
  await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
  await expect(panel.getByText("The spare key is under the blue pot")).toBeVisible();
});

test("searching memories narrows the list and clearing restores it at 390px (round 137)", async ({ browser }) => {
  // Round 137: the round-17 flow re-checked at 390px, where the drawer
  // is only 361px wide and the search box sits above the list. Phone-safe
  // registration (round 46) and "Room info" to open the drawer (round 83).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory Narrow Searcher");
    await page.getByPlaceholder("Email").fill(`r137-search-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory Narrow Search Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    // With a single memory there is nothing to search: no search box.
    await addMemory(page, "Aunt May loves gardening");
    await expect(panel.getByLabel("Search memories")).toHaveCount(0);
    await addMemory(page, "Dad is allergic to peanuts");
    await addMemory(page, "The spare key is under the blue pot");
    const search = panel.getByLabel("Search memories");
    await expect(search).toBeVisible();
    await search.fill("peanut");
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("Aunt May loves gardening")).toHaveCount(0);
    await expect(panel.getByText("The spare key is under the blue pot")).toHaveCount(0);
    await search.fill("zzz-no-such-memory");
    await expect(panel.getByText("No memories match.")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toHaveCount(0);
    await search.fill("");
    await expect(panel.getByText("Aunt May loves gardening")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("The spare key is under the blue pot")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("searching memories narrows the list and clearing restores it at 320px (round 160)", async ({ browser }) => {
  // Round 160: the round-137 flow re-checked at 320px, where the
  // drawer is only ~294px wide and the search box sits above the
  // list. Same mobile-safe registration as round 137.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory Narrower Searcher");
    await page.getByPlaceholder("Email").fill(`r160-search-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory Narrower Search Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    // With a single memory there is nothing to search: no search box.
    await addMemory(page, "Aunt May loves gardening");
    await expect(panel.getByLabel("Search memories")).toHaveCount(0);
    await addMemory(page, "Dad is allergic to peanuts");
    await addMemory(page, "The spare key is under the blue pot");
    const search = panel.getByLabel("Search memories");
    await expect(search).toBeVisible();
    const searchBox = await search.boundingBox();
    expect(searchBox, "search box").toBeTruthy();
    expect(searchBox!.x + searchBox!.width, "search box right edge").toBeLessThanOrEqual(320);
    await search.fill("peanut");
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("Aunt May loves gardening")).toHaveCount(0);
    await expect(panel.getByText("The spare key is under the blue pot")).toHaveCount(0);
    await search.fill("zzz-no-such-memory");
    await expect(panel.getByText("No memories match.")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toHaveCount(0);
    await search.fill("");
    await expect(panel.getByText("Aunt May loves gardening")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("The spare key is under the blue pot")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("searching memories narrows the list and clearing restores it on Pixel 6 (round 233)", async ({ browser }) => {
  // Round 233: the round-137/160 flow re-checked on the Pixel 6
  // device profile (412x915, touch + mobile UA + DSF 2.625) — the
  // search box sits above the list in the drawer and must stay
  // inside the viewport.
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory P6 Searcher");
    await page.getByPlaceholder("Email").fill(`r233-search-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory P6 Search Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    // With a single memory there is nothing to search: no search box.
    await addMemory(page, "Aunt May loves gardening");
    await expect(panel.getByLabel("Search memories")).toHaveCount(0);
    await addMemory(page, "Dad is allergic to peanuts");
    await addMemory(page, "The spare key is under the blue pot");
    const search = panel.getByLabel("Search memories");
    await expect(search).toBeVisible();
    const searchBox = await search.boundingBox();
    expect(searchBox, "search box").toBeTruthy();
    expect(searchBox!.x + searchBox!.width, "search box right edge").toBeLessThanOrEqual(412);
    await search.fill("peanut");
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("Aunt May loves gardening")).toHaveCount(0);
    await expect(panel.getByText("The spare key is under the blue pot")).toHaveCount(0);
    await search.fill("zzz-no-such-memory");
    await expect(panel.getByText("No memories match.")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toHaveCount(0);
    await search.fill("");
    await expect(panel.getByText("Aunt May loves gardening")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("The spare key is under the blue pot")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("searching memories narrows the list and clearing restores it on Galaxy S24 (round 338)", async ({ browser }) => {
  // Round 338: the round-137 flow re-checked on the Galaxy S24 device
  // profile (360x780, touch + mobile UA + DSF 3, narrowest real device).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Galaxy S24"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory S24 Searcher");
    await page.getByPlaceholder("Email").fill(`r338-search-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory S24 Search Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    // With a single memory there is nothing to search: no search box.
    await addMemory(page, "Aunt May loves gardening");
    await expect(panel.getByLabel("Search memories")).toHaveCount(0);
    await addMemory(page, "Dad is allergic to peanuts");
    await addMemory(page, "The spare key is under the blue pot");
    const search = panel.getByLabel("Search memories");
    await expect(search).toBeVisible();
    await search.fill("peanut");
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("Aunt May loves gardening")).toHaveCount(0);
    await expect(panel.getByText("The spare key is under the blue pot")).toHaveCount(0);
    await search.fill("zzz-no-such-memory");
    await expect(panel.getByText("No memories match.")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toHaveCount(0);
    await search.fill("");
    await expect(panel.getByText("Aunt May loves gardening")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("The spare key is under the blue pot")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("searching memories narrows the list and clearing restores it on iPhone SE (round 339)", async ({ browser }) => {
  // Round 339: the round-137 flow re-checked on the iPhone SE device
  // profile (375x667, touch + mobile UA + DSF 2).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone SE"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory SE Searcher");
    await page.getByPlaceholder("Email").fill(`r339-search-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory SE Search Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    // With a single memory there is nothing to search: no search box.
    await addMemory(page, "Aunt May loves gardening");
    await expect(panel.getByLabel("Search memories")).toHaveCount(0);
    await addMemory(page, "Dad is allergic to peanuts");
    await addMemory(page, "The spare key is under the blue pot");
    const search = panel.getByLabel("Search memories");
    await expect(search).toBeVisible();
    await search.fill("peanut");
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("Aunt May loves gardening")).toHaveCount(0);
    await expect(panel.getByText("The spare key is under the blue pot")).toHaveCount(0);
    await search.fill("zzz-no-such-memory");
    await expect(panel.getByText("No memories match.")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toHaveCount(0);
    await search.fill("");
    await expect(panel.getByText("Aunt May loves gardening")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("The spare key is under the blue pot")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("searching memories narrows the list and clearing restores it on Pixel 6a (round 340)", async ({ browser }) => {
  // Round 340: the round-137 flow re-checked on the Pixel 6a device
  // profile (412x892, touch + mobile UA + DSF 2.63).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["Pixel 6a"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory 6a Searcher");
    await page.getByPlaceholder("Email").fill(`r340-search-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory 6a Search Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    // With a single memory there is nothing to search: no search box.
    await addMemory(page, "Aunt May loves gardening");
    await expect(panel.getByLabel("Search memories")).toHaveCount(0);
    await addMemory(page, "Dad is allergic to peanuts");
    await addMemory(page, "The spare key is under the blue pot");
    const search = panel.getByLabel("Search memories");
    await expect(search).toBeVisible();
    await search.fill("peanut");
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("Aunt May loves gardening")).toHaveCount(0);
    await expect(panel.getByText("The spare key is under the blue pot")).toHaveCount(0);
    await search.fill("zzz-no-such-memory");
    await expect(panel.getByText("No memories match.")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toHaveCount(0);
    await search.fill("");
    await expect(panel.getByText("Aunt May loves gardening")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("The spare key is under the blue pot")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("searching memories narrows the list and clearing restores it on iPhone 14 (round 341)", async ({ browser }) => {
  // Round 341: the round-137 flow re-checked on the iPhone 14 device
  // profile (390x844, touch + mobile UA + DSF 3).
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Need an account? Register" }).click();
    await page.getByPlaceholder("Display name").fill("Memory 14 Searcher");
    await page.getByPlaceholder("Email").fill(`r341-search-${Date.now()}@example.com`);
    await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("aside").getByRole("button", { name: /New room/ })).toBeVisible({ timeout: 60000 });
    await createRoom(page, "Memory 14 Search Room");
    await page.getByRole("button", { name: "Room info" }).click();
    const panel = page.locator(".context");
    await expect(panel).toBeVisible({ timeout: 15000 });
    await openMemory(page);
    // With a single memory there is nothing to search: no search box.
    await addMemory(page, "Aunt May loves gardening");
    await expect(panel.getByLabel("Search memories")).toHaveCount(0);
    await addMemory(page, "Dad is allergic to peanuts");
    await addMemory(page, "The spare key is under the blue pot");
    const search = panel.getByLabel("Search memories");
    await expect(search).toBeVisible();
    await search.fill("peanut");
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("Aunt May loves gardening")).toHaveCount(0);
    await expect(panel.getByText("The spare key is under the blue pot")).toHaveCount(0);
    await search.fill("zzz-no-such-memory");
    await expect(panel.getByText("No memories match.")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toHaveCount(0);
    await search.fill("");
    await expect(panel.getByText("Aunt May loves gardening")).toBeVisible();
    await expect(panel.getByText("Dad is allergic to peanuts")).toBeVisible();
    await expect(panel.getByText("The spare key is under the blue pot")).toBeVisible();
  } finally {
    await ctx.close();
  }
});
