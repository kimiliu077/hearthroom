import { execSync, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";

// Audit-fix regressions: one spec per fixed finding. F-21 is covered by
// backend pytest (services/api/tests/test_audit_fix_f21.py) instead: E2E
// cannot forge a valid ID token, so the import/refresh flow is verified
// there with a monkeypatched validator and a fake token endpoint.

const API = "http://127.0.0.1:8100";
const DB = "/tmp/commonroom-e2e.db";
const REPO = path.resolve(process.cwd(), "..", "..");

async function register(page: Page, name: string, email: string) {
  await page.goto("/");
  await expect(
    page
      .getByPlaceholder("Display name")
      .or(page.getByRole("button", { name: "Need an account? Register" })),
  ).toBeVisible();
  if (
    await page
      .getByRole("button", { name: "Need an account? Register" })
      .count()
  ) {
    await page
      .getByRole("button", { name: "Need an account? Register" })
      .click({ timeout: 5000 })
      .catch(() => {});
  }
  await expect(page.getByPlaceholder("Display name")).toBeVisible();
  await page.getByPlaceholder("Display name").fill(name);
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password (7+ characters)").fill("safe-password-123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Make plans together")).toBeVisible({ timeout: 60000 });
}

// Authenticated API call from the page (the app authenticates with the
// session cookie, so credentials:include carries the login).
async function api(page: Page, method: string, url: string, body?: unknown) {
  return (await page.evaluate(
    async ({ method, url, body }) => {
      const res = await fetch(`http://127.0.0.1:8100${url}`, {
        method,
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      let json: any = null;
      try {
        json = await res.json();
      } catch {
        // Empty body (e.g. some 200s) is fine.
      }
      return { status: res.status, json };
    },
    { method, url, body },
  )) as { status: number; json: any };
}

async function me(page: Page) {
  const r = await api(page, "GET", "/auth/me");
  expect(r.status).toBe(200);
  return r.json as { id: string; email: string };
}

async function createRoom(page: Page, name: string) {
  const r = await api(page, "POST", "/groups", { name });
  expect(r.status).toBe(201);
  return r.json as { id: string; name: string };
}

async function inviteAndAccept(owner: Page, member: Page, gid: string, email: string) {
  const r = await api(owner, "POST", `/groups/${gid}/members`, { email });
  expect(r.status).toBe(200);
  if (r.json.pending) {
    const a = await api(member, "POST", "/groups/invites/accept", {
      invite_token: r.json.invite_token,
    });
    expect(a.status).toBe(200);
  }
}

async function sendMessage(page: Page, gid: string, content: string) {
  const r = await api(page, "POST", `/groups/${gid}/messages`, { content });
  expect(r.status).toBe(201);
  return r.json as { id: string };
}

function dbOne(sql: string): string {
  if (/["$`\\]/.test(sql)) throw new Error("unsafe characters in test SQL");
  // busy timeout: F-24 polls this while the API is writing agent replies;
  // without it a concurrent write fails the poll with "database is locked"
  // (seen twice on GitHub-hosted runners).
  return execSync(`sqlite3 -cmd ".timeout 5000" ${DB} "${sql}"`, {
    encoding: "utf8",
  }).trim();
}

function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

function sqliteTs(date: Date): string {
  return date.toISOString().replace("T", " ").slice(0, 19);
}

// ---------------------------------------------------------------- F-19 ---

test("F-19: production rejects the example bootstrap placeholder, accepts real values, dev stays open", async () => {
  const example = fs.readFileSync(path.join(REPO, ".env.production.example"), "utf8");
  const exampleEmail = example.match(/^BOOTSTRAP_ADMIN_EMAIL=(.*)$/m)?.[1]?.trim();
  const exampleToken = example.match(/^BOOTSTRAP_ADMIN_TOKEN=(.*)$/m)?.[1]?.trim();
  expect(exampleEmail).toBeTruthy();
  expect(exampleToken).toBeTruthy();
  expect(exampleToken!.startsWith("replace-with-")).toBe(true);

  const script = [
    "import sys",
    "try:",
    "    import hearthroom.config",
    "    print('OK')",
    "except ValueError as e:",
    "    print('REJECTED ' + ' | '.join(str(e).splitlines())[:400])",
  ].join("\n");
  const runSettings = (env: Record<string, string>) => {
    const res = spawnSync(path.join(REPO, ".venv/bin/python"), ["-c", script], {
      cwd: REPO,
      env: { ...process.env, PYTHONPATH: "services/api", ...env },
      encoding: "utf8",
    });
    expect(res.error).toBeUndefined();
    return (res.stdout as string).trim();
  };
  const fresh = () => randomBytes(32).toString("hex");
  const prodBase = () => ({
    ENVIRONMENT: "production",
    JWT_SECRET: fresh(),
    CREDENTIAL_KEY: fresh(),
    POSTGRES_PASSWORD: fresh(),
    DATABASE_URL: `sqlite:///${DB}`,
    DEMO_MODE: "false",
    REGISTRATION_MODE: "invite_only",
    REQUIRE_ATTACHMENT_SCAN: "true",
    ATTACHMENT_SCANNER_ADDRESS: "clamd:3310",
    PUBLIC_APP_URL: "https://example.com",
    MAX_CONCURRENT_AI_RUNS: "1",
    EMAIL_VERIFICATION_REQUIRED: "false",
    CHATGPT_SUBSCRIPTION_OAUTH_ENABLED: "false",
  });

  // The committed example values must fail production startup.
  const rejected = runSettings({
    ...prodBase(),
    BOOTSTRAP_ADMIN_EMAIL: exampleEmail!,
    BOOTSTRAP_ADMIN_TOKEN: exampleToken!,
  });
  expect(rejected).toContain("REJECTED");
  expect(rejected).toContain("BOOTSTRAP_ADMIN_TOKEN");

  // Real random values must pass every production check.
  const ok = runSettings({
    ...prodBase(),
    BOOTSTRAP_ADMIN_EMAIL: `owner-${Date.now()}@audit-fix.test`,
    BOOTSTRAP_ADMIN_TOKEN: fresh(),
  });
  expect(ok).toBe("OK");

  // Development still starts with empty bootstrap values.
  const devOk = runSettings({
    ...prodBase(),
    ENVIRONMENT: "development",
    BOOTSTRAP_ADMIN_EMAIL: "",
    BOOTSTRAP_ADMIN_TOKEN: "",
  });
  expect(devOk).toBe("OK");
});

// ------------------------------------------------------- list item 8 -----

test("licence notices: package.json declares Apache-2.0 and the notice files carry the LGPL-3.0 text", async () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(REPO, "apps/web/package.json"), "utf8"),
  );
  expect(pkg.license).toBe("Apache-2.0");
  const notice = fs.readFileSync(path.join(REPO, "NOTICE"), "utf8");
  expect(notice.length).toBeGreaterThan(0);
  expect(notice).toContain("THIRD-PARTY-NOTICES.md");
  const thirdParty = fs.readFileSync(
    path.join(REPO, "THIRD-PARTY-NOTICES.md"),
    "utf8",
  );
  expect(thirdParty.length).toBeGreaterThan(1000);
  // The full LGPL-3.0 text, not just a name-drop.
  expect(thirdParty).toContain("GNU LESSER GENERAL PUBLIC LICENSE");
  expect(thirdParty).toContain("Version 3, 29 June 2007");
  // And the compliance-method section saying how this project fulfils it.
  expect(thirdParty).toContain("LGPL-3.0 compliance method");
  expect(thirdParty).toContain("ISC");
  expect(thirdParty).toContain("MIT");
  expect(thirdParty).toContain("Lucide");
  expect(thirdParty).toContain("Feather");
});

// ------------------------------------------------------ list item 10 -----

test("gitignore: secrets, uploads and logs are ignored while the examples stay tracked", async () => {
  const gitignore = fs.readFileSync(path.join(REPO, ".gitignore"), "utf8");
  for (const rule of [".env.*", "uploads/", "*.pem", "*.key", "*.log"]) {
    expect(gitignore).toContain(rule);
  }
  // Negations keep the committed templates visible.
  expect(gitignore).toContain("!.env.example");
  expect(gitignore).toContain("!.env.production.example");
});

// ---------------------------------------------------------------- F-04 ---

test("F-04: the E2E config and the backend test fixture carry no committed signing secret", async () => {
  const config = fs.readFileSync(
    path.join(REPO, "apps/web/playwright.config.ts"),
    "utf8",
  );
  expect(config).toContain("process.env.E2E_JWT_SECRET");
  expect(config).toContain("randomBytes(32)");
  expect(config).not.toMatch(/["'][0-9a-f]{32,}["']/);
  expect(config).not.toContain("test-secret");
  const conftest = fs.readFileSync(
    path.join(REPO, "services/api/tests/conftest.py"),
    "utf8",
  );
  expect(conftest).not.toContain("test-secret-not-for-production-at-least-32-bytes");
  expect(conftest).toContain("token_hex");
});

// ---------------------------------------------------------------- F-17 ---

test("F-17: deleting a message also deletes its Remember copy from room context", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerCtx = await browser.newContext();
  const memberCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  const member = await memberCtx.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "F17 Owner", `f17-owner-${unique}@example.com`);
    await register(member, "F17 Member", `f17-member-${unique}@example.com`);
    const room = await createRoom(owner, "F17 Remember Room");
    await inviteAndAccept(owner, member, room.id, `f17-member-${unique}@example.com`);
    const text = `F17-REMEMBER-ME-${unique}`;
    const msg = await sendMessage(owner, room.id, text);
    const rem = await api(member, "POST", `/groups/${room.id}/messages/${msg.id}/remember`, {
      visibility: "group",
    });
    expect(rem.status).toBe(201);
    const before = await api(owner, "GET", `/groups/${room.id}/context`);
    expect(before.status).toBe(200);
    expect(
      (before.json.memories as any[]).some((m) => m.content === text),
    ).toBe(true);
    const del = await api(owner, "DELETE", `/groups/${room.id}/messages/${msg.id}`);
    expect(del.status).toBe(200);
    const after = await api(owner, "GET", `/groups/${room.id}/context`);
    expect(after.status).toBe(200);
    expect(
      (after.json.memories as any[]).some((m) => m.content === text),
    ).toBe(false);
    expect(
      dbOne(`SELECT COUNT(*) FROM memories WHERE source_message_id='${msg.id}'`),
    ).toBe("0");
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

test("F-17: retention deletes the Remember copy of an expired message", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerCtx = await browser.newContext();
  const memberCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  const member = await memberCtx.newPage();
  try {
    await owner.setViewportSize({ width: 1280, height: 800 });
    await member.setViewportSize({ width: 1280, height: 800 });
    await register(owner, "F17R Owner", `f17r-owner-${unique}@example.com`);
    await register(member, "F17R Member", `f17r-member-${unique}@example.com`);
    const room = await createRoom(owner, "F17 Retention Room");
    const ret = await api(owner, "PATCH", `/groups/${room.id}/retention`, {
      retention_days: 30,
    });
    expect(ret.status).toBe(200);
    await inviteAndAccept(owner, member, room.id, `f17r-member-${unique}@example.com`);
    const text = `F17-RETENTION-ME-${unique}`;
    const msg = await sendMessage(owner, room.id, text);
    const rem = await api(member, "POST", `/groups/${room.id}/messages/${msg.id}/remember`, {
      visibility: "group",
    });
    expect(rem.status).toBe(201);
    // Backdate the source message 31 days so retention treats it as expired.
    const old = sqliteTs(new Date(Date.now() - 31 * 86400 * 1000));
    execSync(`sqlite3 ${DB} "UPDATE messages SET created_at='${old}' WHERE id='${msg.id}'"`);
    const before = await api(owner, "GET", `/groups/${room.id}/context`);
    expect(
      (before.json.memories as any[]).some((m) => m.content === text),
    ).toBe(true);
    const run = spawnSync(path.join(REPO, ".venv/bin/python"), ["scripts/apply-retention.py"], {
      cwd: REPO,
      env: {
        ...process.env,
        PYTHONPATH: "services/api",
        DATABASE_URL: `sqlite:///${DB}`,
      },
      encoding: "utf8",
    });
    expect(run.error).toBeUndefined();
    expect(run.status).toBe(0);
    expect(run.stdout as string).toMatch(/removed 1 messages/);
    const after = await api(owner, "GET", `/groups/${room.id}/context`);
    expect(after.status).toBe(200);
    expect(
      (after.json.memories as any[]).some((m) => m.content === text),
    ).toBe(false);
    expect(
      dbOne(`SELECT COUNT(*) FROM memories WHERE source_message_id='${msg.id}'`),
    ).toBe("0");
    expect(dbOne(`SELECT COUNT(*) FROM messages WHERE id='${msg.id}'`)).toBe("0");
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

// ---------------------------------------------------------------- F-22 ---

test("F-22: a room owner cannot re-attach or reconfigure another user's agent; the agent owner can", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerCtx = await browser.newContext();
  const memberCtx = await browser.newContext();
  const a = await ownerCtx.newPage();
  const b = await memberCtx.newPage();
  try {
    await a.setViewportSize({ width: 1280, height: 800 });
    await b.setViewportSize({ width: 1280, height: 800 });
    await register(a, "F22 Owner", `f22-owner-${unique}@example.com`);
    await register(b, "F22 Agent Owner", `f22-agent-${unique}@example.com`);
    const meA = await me(a);
    const meB = await me(b);
    const room = await createRoom(a, "F22 Attach Room");
    await inviteAndAccept(a, b, room.id, `f22-agent-${unique}@example.com`);
    // Members may add helpers, so B can attach their own agent here.
    const perm = await api(a, "PATCH", `/groups/${room.id}/agent-permissions`, {
      members_can_add_agents: true,
    });
    expect(perm.status).toBe(200);
    const created = await api(b, "POST", `/groups/${room.id}/agents/new`, {
      name: "F22Agent",
      provider: "mock",
      model: "deterministic",
      role_description: "F22 helper",
      system_instructions: "Be helpful.",
    });
    expect(created.status).toBe(201);
    const aid = created.json.id as string;
    // The agent owner detaches their own agent.
    const detached = await api(b, "DELETE", `/groups/${room.id}/agents/${aid}`);
    expect(detached.status).toBe(200);
    // The room owner (not the agent owner) cannot re-activate it.
    const reattachByRoomOwner = await api(a, "POST", `/groups/${room.id}/agents`, {
      agent_id: aid,
    });
    expect(reattachByRoomOwner.status).toBe(403);
    // Re-attaching needs both roles in one caller: hand the room to B
    // first, then B (room owner AND agent owner) re-attaches.
    const transfer = await api(a, "POST", `/groups/${room.id}/transfer`, {
      user_id: meB.id,
    });
    expect(transfer.status).toBe(200);
    const reattach = await api(b, "POST", `/groups/${room.id}/agents`, {
      agent_id: aid,
    });
    expect(reattach.status).toBe(200);
    expect(
      dbOne(
        `SELECT COUNT(*) FROM audit_logs WHERE action='agent.attached' AND resource_id='${aid}' AND actor_id='${meB.id}'`,
      ),
    ).not.toBe("0");
    // Hand the room back; A still cannot flip B's live link settings.
    const transferBack = await api(b, "POST", `/groups/${room.id}/transfer`, {
      user_id: meA.id,
    });
    expect(transferBack.status).toBe(200);
    const reconfigure = await api(a, "POST", `/groups/${room.id}/agents`, {
      agent_id: aid,
      proactive_enabled: true,
    });
    expect(reconfigure.status).toBe(403);
    expect(
      dbOne(
        `SELECT proactive_enabled FROM group_agents WHERE group_id='${room.id}' AND agent_id='${aid}'`,
      ),
    ).toBe("0");
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }
});

// ---------------------------------------------------------------- F-27 ---

test("F-27: removing a member (or the member leaving) revokes their share links in that room only", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ownerCtx = await browser.newContext();
  const memberCtx = await browser.newContext();
  const anonCtx = await browser.newContext();
  const a = await ownerCtx.newPage();
  const b = await memberCtx.newPage();
  const anon = await anonCtx.newPage();
  try {
    await a.setViewportSize({ width: 1280, height: 800 });
    await b.setViewportSize({ width: 1280, height: 800 });
    await register(a, "F27 Owner", `f27-owner-${unique}@example.com`);
    await register(b, "F27 Member", `f27-member-${unique}@example.com`);
    const meB = await me(b);
    const room1 = await createRoom(a, "F27 Room One");
    const room2 = await createRoom(a, "F27 Room Two");
    await inviteAndAccept(a, b, room1.id, `f27-member-${unique}@example.com`);
    await inviteAndAccept(a, b, room2.id, `f27-member-${unique}@example.com`);
    const m1 = await sendMessage(b, room1.id, `F27-LINK-ONE-${unique}`);
    const m2 = await sendMessage(b, room2.id, `F27-LINK-TWO-${unique}`);
    const link1 = await api(b, "POST", `/groups/${room1.id}/messages/${m1.id}/share`, {
      expires_hours: 72,
    });
    expect(link1.status).toBe(200);
    const token1 = (link1.json.url as string).split("/shared/messages/")[1];
    const link2 = await api(b, "POST", `/groups/${room2.id}/messages/${m2.id}/share`, {
      expires_hours: 72,
    });
    expect(link2.status).toBe(200);
    const token2 = (link2.json.url as string).split("/shared/messages/")[1];
    const readAnon = async (token: string) => {
      const res = await anon.request.get(`${API}/shared/messages/${token}`);
      return res.status();
    };
    expect(await readAnon(token1)).toBe(200);
    expect(await readAnon(token2)).toBe(200);
    // A removes B from room 1: only room 1's link dies.
    const removed = await api(a, "DELETE", `/groups/${room1.id}/members/${meB.id}`);
    expect(removed.status).toBe(200);
    expect(await readAnon(token1)).toBe(404);
    expect(await readAnon(token2)).toBe(200);
    const noLongerMember = await api(b, "GET", `/groups/${room1.id}/messages`);
    expect(noLongerMember.status).toBe(403);
    // B leaves room 2 themselves: room 2's link dies too.
    const left = await api(b, "DELETE", `/groups/${room2.id}/members/${meB.id}`);
    expect(left.status).toBe(200);
    expect(await readAnon(token2)).toBe(404);
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
    await anonCtx.close();
  }
});

// ---------------------------------------------------------------- F-25 ---

function seedAgents(ownerId: string, count: number) {
  const values = Array.from({ length: count }, (_, i) => {
    const id = randomUUID();
    return `('${id}','${ownerId}','SeedAgent${i}','mock','deterministic','Seed helper','Be helpful.','mention',512,0.2)`;
  }).join(",");
  execSync(
    `sqlite3 ${DB} "INSERT INTO agents (id,owner_id,name,provider,model,role_description,system_instructions,invocation_policy,max_output_tokens,temperature) VALUES ${values}"`,
  );
}

function seedRooms(ownerId: string, count: number) {
  const now = sqliteTs(new Date());
  const groups = Array.from({ length: count }, (_, i) => {
    const id = randomUUID();
    return `('${id}','SeedRoom${i}','${ownerId}',NULL,0,'${now}')`;
  }).join(",");
  execSync(
    `sqlite3 ${DB} "INSERT INTO groups (id,name,created_by,retention_days,members_can_add_agents,created_at) VALUES ${groups}"`,
  );
  const ids = dbOne(`SELECT group_concat(id) FROM groups WHERE created_by='${ownerId}'`).split(",");
  expect(ids.length).toBe(count);
  const memberships = ids
    .map((gid) => `('${randomUUID()}','${gid}','${ownerId}','owner',1)`)
    .join(",");
  execSync(
    `sqlite3 ${DB} "INSERT INTO memberships (id,group_id,user_id,role,active) VALUES ${memberships}"`,
  );
}

test("F-25: demo bootstrap refuses a user who already has 50 agents", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await register(page, "F25 Agents", `f25-agents-${unique}@example.com`);
    const user = await me(page);
    seedAgents(user.id, 50);
    const listed = await api(page, "GET", "/agents");
    expect(listed.status).toBe(200);
    expect((listed.json as any[]).length).toBe(50);
    const r = await api(page, "POST", "/demo/bootstrap", {});
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.json)).toContain("Agent limit reached");
  } finally {
    await ctx.close();
  }
});

test("F-25: demo bootstrap refuses a user who already has 50 rooms", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await register(page, "F25 Rooms", `f25-rooms-${unique}@example.com`);
    const user = await me(page);
    seedRooms(user.id, 50);
    const listed = await api(page, "GET", "/groups");
    expect(listed.status).toBe(200);
    expect((listed.json as any[]).length).toBe(50);
    const r = await api(page, "POST", "/demo/bootstrap", {});
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.json)).toContain("Room limit reached");
  } finally {
    await ctx.close();
  }
});

test("F-25: demo bootstrap is rate-limited to 5 calls per minute", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await register(page, "F25 Rate", `f25-rate-${unique}@example.com`);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await api(page, "POST", "/demo/bootstrap", {});
      statuses.push(r.status);
    }
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
  } finally {
    await ctx.close();
  }
});

test("F-25: delete-and-re-bootstrap mints exactly two agents per bootstrap", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const unique = Date.now();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await register(page, "F25 Normal", `f25-normal-${unique}@example.com`);
    const first = await api(page, "POST", "/demo/bootstrap", {});
    expect(first.status).toBe(201);
    const demoId = first.json.id as string;
    const agents1 = await api(page, "GET", "/agents");
    expect((agents1.json as any[]).length).toBe(2);
    const ids1 = new Set((agents1.json as any[]).map((a) => a.id as string));
    const del = await api(page, "DELETE", `/groups/${demoId}`);
    expect(del.status).toBe(200);
    const second = await api(page, "POST", "/demo/bootstrap", {});
    expect(second.status).toBe(201);
    const agents2 = await api(page, "GET", "/agents");
    expect((agents2.json as any[]).length).toBe(4);
    const fresh = (agents2.json as any[]).filter((a) => !ids1.has(a.id as string));
    expect(fresh.length).toBe(2);
    const groups = await api(page, "GET", "/groups");
    expect(
      (groups.json as any[]).some((g) => g.name === "Hearthroom Demo"),
    ).toBe(true);
  } finally {
    await ctx.close();
  }
});

// ---------------------------------------------------------------- F-24 ---

// The E2E API points Ollama at 127.0.0.1:11435 (see playwright.config.ts).
// A local stub there answers each /api/chat call after a fixed delay, so a
// generation is genuinely in flight while the follow-up mentions arrive.
function startSlowOllama(delayMs: number): http.Server {
  const server = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/api/chat") {
      req.resume();
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/x-ndjson" });
        res.end(
          JSON.stringify({ message: { content: "Slow F24 reply." }, done: true }) + "\n",
        );
      }, delayMs);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return server;
}

async function listenOn(server: http.Server, port: number) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
}

async function bucket(page: Page, scope: string) {
  const day = utcDay();
  const row = dbOne(
    `SELECT requests || '/' || reserved_tokens FROM ai_usage_buckets WHERE scope_key='${scope}' AND day='${day}'`,
  );
  return row || "0/0";
}

async function agentReplyCount(gid: string) {
  return Number(
    dbOne(
      `SELECT COUNT(*) FROM messages WHERE group_id='${gid}' AND sender_type='agent'`,
    ),
  );
}

test("F-24: queued mentions are charged once each and the per-agent queue caps at 5", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(300_000);
  const unique = Date.now();
  const stub = startSlowOllama(6000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await listenOn(stub, 11435);
    await page.setViewportSize({ width: 1280, height: 800 });
    await register(page, "F24 User", `f24-user-${unique}@example.com`);
    const user = await me(page);

    // Leg 1: 1 running + 3 queued mentions -> 4 charged generations.
    const room1 = await createRoom(page, "F24 Queue Room");
    const agent1 = await api(page, "POST", "/agents", {
      name: "SlowF24",
      provider: "ollama",
      model: "qwen3:1.7b",
      role_description: "Slow helper",
      system_instructions: "Be helpful.",
    });
    expect(agent1.status).toBe(201);
    const aid1 = agent1.json.id as string;
    const attach1 = await api(page, "POST", `/groups/${room1.id}/agents`, {
      agent_id: aid1,
    });
    expect(attach1.status).toBe(200);
    await sendMessage(page, room1.id, "@SlowF24 first please");
    await Promise.all([
      sendMessage(page, room1.id, "@SlowF24 second please"),
      sendMessage(page, room1.id, "@SlowF24 third please"),
      sendMessage(page, room1.id, "@SlowF24 fourth please"),
    ]);
    await expect
      .poll(() => agentReplyCount(room1.id), { timeout: 120_000 })
      .toBe(4);
    const userAfterLeg1 = await bucket(page, `user:${user.id}`);
    const room1After = await bucket(page, `room:${room1.id}`);
    expect(userAfterLeg1.split("/")[0]).toBe("4");
    expect(room1After.split("/")[0]).toBe("4");
    expect(Number(room1After.split("/")[1])).toBeGreaterThan(0);

    // Leg 2: 1 running + 7 mentions -> only 5 queue, 2 are dropped.
    const room2 = await createRoom(page, "F24 Cap Room");
    const agent2 = await api(page, "POST", "/agents", {
      name: "SlowF24B",
      provider: "ollama",
      model: "qwen3:1.7b",
      role_description: "Slow helper",
      system_instructions: "Be helpful.",
    });
    expect(agent2.status).toBe(201);
    const aid2 = agent2.json.id as string;
    const attach2 = await api(page, "POST", `/groups/${room2.id}/agents`, {
      agent_id: aid2,
    });
    expect(attach2.status).toBe(200);
    await sendMessage(page, room2.id, "@SlowF24B first please");
    await Promise.all(
      Array.from({ length: 7 }, (_, i) =>
        sendMessage(page, room2.id, `@SlowF24B queued ${i + 1}`),
      ),
    );
    await expect
      .poll(() => agentReplyCount(room2.id), { timeout: 150_000 })
      .toBe(6);
    // No further generation lands after the drain finishes.
    await page.waitForTimeout(10_000);
    expect(await agentReplyCount(room2.id)).toBe(6);
    const userAfterLeg2 = await bucket(page, `user:${user.id}`);
    const room2After = await bucket(page, `room:${room2.id}`);
    expect(room2After.split("/")[0]).toBe("6");
    expect(userAfterLeg2.split("/")[0]).toBe("10");
    expect(Number(userAfterLeg2.split("/")[1])).toBeGreaterThan(
      Number(userAfterLeg1.split("/")[1]),
    );
  } finally {
    await ctx.close();
    await new Promise<void>((resolve) => stub.close(() => resolve()));
  }
});
