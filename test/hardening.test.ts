// SPDX-License-Identifier: FSL-1.1-MIT
// Hardening (SPEC §11): the Postgres rate limiter, per-IP and per-agent limits, maintenance on MCP, idempotency on
// agent writes, the audit log and its view, per-agent metrics, scheduled jobs, request ids and opt-in error tracking.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { memory } from "../src/server/db/index.ts";
import { MemoryRateLimiter, PgRateLimiter, pruneRateLimits } from "../src/server/ratelimit.ts";
import { claim, defaultJobs, runDue } from "../src/server/jobs.ts";
import { dsnReporter, logPath } from "../src/server/observe.ts";
import { ip } from "../src/server/http.ts";
import { agentRequestStats, auditLog, boards } from "../src/server/db/schema.ts";
import { eq } from "drizzle-orm";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h, "198.51.100.7");
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
async function world(over: Parameters<typeof harness>[0] = {}) {
  const h = await harness(over);
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" })).json.board;
  const full = (await owner.get(`/api/boards/${board.id}`)).json;
  const card = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card;
  const a = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" })).json;
  return { h, owner, ws, user, board, listId: full.lists[0].id as string, card, agentId: a.agent.id as string, token: a.token as string };
}
const mcpPost = (h: H, token: string, body: unknown, headers: Record<string, string> = {}) =>
  h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });
const rest = (h: H, token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  h.app.request(`/api/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });

test("Postgres rate limiter: two processes share one window; it resets; expired windows are pruned", async () => {
  const { db, close } = await memory();
  let t = Date.parse("2026-12-09T10:00:00Z");
  const p1 = new PgRateLimiter(db, () => t), p2 = new PgRateLimiter(db, () => t);
  assert.equal(await p1.take("k", 3, 60e3), true);
  assert.equal(await p2.take("k", 3, 60e3), true);
  assert.equal(await p1.take("k", 3, 60e3), true);
  assert.equal(await p2.take("k", 3, 60e3), false, "the 4th call in the window is refused whichever process takes it");
  assert.equal(await p1.take("other", 3, 60e3), true, "keys are independent");
  // concurrent takes don't lose counts
  const rs = await Promise.all(Array.from({ length: 10 }, () => p1.take("burst", 5, 60e3)));
  assert.equal(rs.filter(Boolean).length, 5);
  t += 61e3;
  assert.equal(await p2.take("k", 3, 60e3), true, "a new window starts after the old one ends");
  assert.equal(await pruneRateLimits(db, new Date(t)), 2, "the expired 'other' and 'burst' windows go");
  const m = new MemoryRateLimiter(() => t);
  assert.equal(await m.take("x", 1, 1000), true);
  assert.equal(await m.take("x", 1, 1000), false);
  await close();
});

test("the session API is limited per IP; agents per agent and per IP; MAINTENANCE covers MCP", async () => {
  const w = await world({ rate: { apiPerIp: 40, agent: 3, agentPerIp: 5 } });
  let last = 0;
  for (let i = 0; i < 45 && last !== 429; i++) last = (await w.owner.get(`/api/boards/${w.board.id}`)).status;
  assert.equal(last, 429);
  const other = browser(w.h, "192.0.2.50");
  assert.equal((await other.get("/api/me")).status, 401, "another address still gets through");
  // per agent: 3 calls a minute
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await rest(w.h, w.token, "GET", "/me")).status);
  assert.deepEqual(codes, [200, 200, 200, 429]);
  // per IP: bad tokens count too, so guessing is slowed
  const bad = [];
  for (let i = 0; i < 3; i++) bad.push((await mcpPost(w.h, "kbn_wrong", { jsonrpc: "2.0", id: 1, method: "ping" })).status);
  assert.deepEqual(bad, [401, 429, 429], "5 agent calls a minute from this address: 4 REST + 1 MCP, then refused");
  w.h.clock.advance(61e3);
  // the agent's metrics count its calls, including the refused one
  const [s] = await w.h.db.select().from(agentRequestStats).where(eq(agentRequestStats.agentId, w.agentId));
  assert.equal(s?.requests, 4);
  assert.equal(s?.rateLimited, 1);
  const d = await w.owner.get(`/api/agents/${w.agentId}`);
  assert.equal(d.json.metrics.requests, 4);
  assert.equal(d.json.metrics.rateLimited, 1);
  // "Calls, last 7 days": seven days, oldest first, today last with today's calls; refused calls count as errors
  assert.equal(d.json.metrics.daily.length, 7);
  assert.equal(d.json.metrics.daily[6].day, w.h.clock.now().toISOString().slice(0, 10));
  assert.equal(d.json.metrics.daily[6].calls, 4);
  assert.equal(d.json.metrics.daily[6].errors, 1);
  assert.equal(d.json.metrics.daily[0].calls, 0);

  const m = await world();
  m.h.env.maintenance = true;
  const r = await mcpPost(m.h, m.token, { jsonrpc: "2.0", id: 1, method: "ping" });
  assert.equal(r.status, 503);
  assert.equal(r.headers.get("retry-after"), "600");
  assert.equal((await rest(m.h, m.token, "GET", "/me")).status, 503);
});

test("idempotency keys: REST writes and MCP tool calls replay the first answer; a different request is a conflict", async () => {
  const w = await world();
  // REST: create, update and comment all honour the key
  const c1 = await rest(w.h, w.token, "POST", "/cards", { board_id: w.board.prefix, title: "Retry me" }, { "idempotency-key": "k-create" });
  const c2 = await rest(w.h, w.token, "POST", "/cards", { board_id: w.board.prefix, title: "Retry me" }, { "idempotency-key": "k-create" });
  assert.equal(c1.status, 201);
  assert.equal(c2.headers.get("idempotent-replayed"), "true");
  const j1 = await c1.json(), j2 = await c2.json();
  assert.deepEqual(j2, j1);
  const ref = j1.card?.id ?? j1.id ?? j1.card_id;
  assert.ok(ref, JSON.stringify(j1));
  for (const [method, path, body] of [["PATCH", `/cards/${ref}`, { title: "Renamed" }], ["POST", `/cards/${ref}/comments`, { body: "Once" }]] as const) {
    const a = await rest(w.h, w.token, method, path, body, { "idempotency-key": `k-${method}` });
    const b = await rest(w.h, w.token, method, path, body, { "idempotency-key": `k-${method}` });
    assert.ok(a.status < 300, `${method} ${path} ${a.status}`);
    assert.equal(b.headers.get("idempotent-replayed"), "true", `${method} ${path} replays`);
    assert.equal((await rest(w.h, w.token, method, path, { ...body, x: 1 }, { "idempotency-key": `k-${method}` })).status, 409);
  }
  // MCP: same key + same calls = one card; ids follow the retry
  const call = (id: number, title: string) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "create_card", arguments: { board_id: w.board.prefix, title } } });
  const before = (await w.owner.get(`/api/boards/${w.board.id}`)).json.cards.length;
  const m1 = await (await mcpPost(w.h, w.token, call(1, "From MCP"), { "idempotency-key": "m-1" })).json();
  const r2 = await mcpPost(w.h, w.token, call(7, "From MCP"), { "idempotency-key": "m-1" });
  const m2 = await r2.json();
  assert.equal(r2.headers.get("idempotent-replayed"), "true");
  assert.equal(m2.id, 7);
  assert.deepEqual(m2.result, m1.result);
  assert.equal((await w.owner.get(`/api/boards/${w.board.id}`)).json.cards.length, before + 1, "the retry made no second card");
  assert.equal((await mcpPost(w.h, w.token, call(8, "Something else"), { "idempotency-key": "m-1" })).status, 409);
});

test("audit log: security actions are recorded; owners and admins see them; private boards stay private", async () => {
  const w = await world();
  const admin = await join(w.h, w.owner, w.ws, "marek@example.test", "admin");
  const mem = await join(w.h, w.owner, w.ws, "lee@example.test", "member");
  // a private board the admin is not on
  const priv = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret plans" })).json.board;
  assert.equal((await w.owner.patch(`/api/boards/${priv.id}`, { visibility: "private" })).status, 200);
  assert.equal((await w.owner.put(`/api/boards/${w.board.id}/members/${mem.id}`)).status, 200);
  assert.equal((await w.owner.patch(`/api/workspaces/${w.ws}/members/${mem.id}`, { role: "guest" })).status, 200);
  assert.equal((await w.owner.post(`/api/agents/${w.agentId}/rotate`)).status, 200);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/export`)).status, 200);
  assert.equal((await w.owner.del(`/api/agents/${w.agentId}`)).status, 200);
  const acts = (await w.h.db.select({ a: auditLog.action }).from(auditLog).where(eq(auditLog.workspaceId, w.ws))).map((r) => r.a);
  for (const a of ["board_visibility_changed", "board_member_added", "role_changed", "agent_token.rotated", "workspace_exported", "agent.removed", "invited", "invite_accepted"]) assert.ok(acts.includes(a), `${a} in ${acts.join(",")}`);

  assert.equal((await w.owner.del(`/api/workspaces/${w.ws}/invitations/not-a-uuid`)).status, 404, "a malformed invite id is a 404, not a database error");
  assert.equal((await mem.b.get(`/api/workspaces/${w.ws}/audit`)).status, 403, "guests and members can't read it");
  const outsider = await setUp(await harness(), {});
  assert.equal((await outsider.b.get(`/api/workspaces/${w.ws}/audit`)).status, 404);
  const own = (await w.owner.get(`/api/workspaces/${w.ws}/audit`)).json.entries;
  const vis = own.find((e: { action: string }) => e.action === "board_visibility_changed");
  assert.equal(vis.board.name, "Secret plans");
  assert.equal(vis.actor.name, "Ana Ruiz");
  const adm = (await admin.b.get(`/api/workspaces/${w.ws}/audit`)).json.entries;
  const hidden = adm.find((e: { action: string }) => e.action === "board_visibility_changed");
  assert.deepEqual(hidden.board, { id: null, name: null, hidden: true });
  assert.equal(hidden.target, null);
  assert.ok(!JSON.stringify(adm).includes("Secret plans"));
  // once a deleted board is purged its entries can't be checked, so they show no board name to anyone
  await w.h.db.insert(auditLog).values({ workspaceId: w.ws, actorType: "user", actorId: w.user.id, action: "board_deleted", target: "0b7c3f0e-1a2b-4c3d-8e9f-001122334455:Gone board", createdAt: w.h.clock.now() });
  assert.ok(!JSON.stringify((await w.owner.get(`/api/workspaces/${w.ws}/audit`)).json).includes("Gone board"));
  // pagination: 60 entries in the same instant come back over two pages with none lost
  await w.h.db.insert(auditLog).values(Array.from({ length: 60 }, (_, i) => ({ workspaceId: w.ws, actorType: "system" as const, action: `test_${i}`, createdAt: w.h.clock.now() })));
  const p1 = (await w.owner.get(`/api/workspaces/${w.ws}/audit`)).json;
  assert.equal(p1.entries.length, 50);
  const p2 = (await w.owner.get(`/api/workspaces/${w.ws}/audit?before=${encodeURIComponent(p1.next)}`)).json;
  const total = (await w.h.db.select().from(auditLog).where(eq(auditLog.workspaceId, w.ws))).length;
  assert.equal(new Set([...p1.entries, ...p2.entries].map((e: { id: string }) => e.id)).size, Math.min(total, 100));
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/audit?before=nonsense`)).status, 400);
});

test("linking a repository to a board: owners and admins only (pending confirmation)", async () => {
  const w = await world();
  const admin = await join(w.h, w.owner, w.ws, "marek@example.test", "admin");
  const mem = await join(w.h, w.owner, w.ws, "lee@example.test", "member");
  const r = await mem.b.patch(`/api/boards/${w.board.id}`, { repo: "northwind/payments" });
  assert.equal(r.status, 403);
  assert.equal((await mem.b.patch(`/api/boards/${w.board.id}`, { name: "Payments 2" })).status, 200, "members still edit the board");
  assert.equal((await admin.b.patch(`/api/boards/${w.board.id}`, { repo: "northwind/payments" })).json.board.repo, "northwind/payments");
  assert.equal((await mem.b.patch(`/api/boards/${w.board.id}`, { repo: null })).status, 403, "nor unlink it");
  assert.equal((await mem.b.patch(`/api/boards/${w.board.id}`, { repo: "northwind/payments", name: "Same repo" })).status, 200, "sending the current value is not a change");
  assert.ok((await w.h.db.select().from(auditLog).where(eq(auditLog.action, "board_repo_linked"))).length === 1);
});

test("jobs: one process claims a due job; the purge job removes old soft-deleted boards", async () => {
  const w = await world();
  const now = w.h.clock.now();
  assert.equal(await claim(w.h.db, "x", 3600e3, now), true);
  assert.equal(await claim(w.h.db, "x", 3600e3, now), false, "a second process finds it already claimed");
  assert.equal(await claim(w.h.db, "x", 3600e3, new Date(now.getTime() + 3601e3)), true);
  await w.h.db.update(boards).set({ deletedAt: new Date(now.getTime() - 31 * 86400e3) }).where(eq(boards.id, w.board.id));
  const jobs = defaultJobs(w.h.db);
  assert.deepEqual(await runDue(w.h.db, jobs, now), ["board-proposals", "unpicked", "purge-deleted", "purge-audit-ips", "prune-limits", "retention", "due-dates"]);
  assert.equal((await w.h.db.select().from(boards).where(eq(boards.id, w.board.id))).length, 0);
  assert.deepEqual(await runDue(w.h.db, jobs, new Date(now.getTime() + 60e3)), [], "nothing is due a minute later");
});

test("request ids, log paths, opt-in error tracking", async () => {
  const h = await harness();
  const r = await h.app.request("/api/me", { headers: { "x-request-id": "edge-1234abcd" } });
  assert.equal(r.headers.get("x-request-id"), "edge-1234abcd");
  const r2 = await h.app.request("/api/me", { headers: { "x-request-id": "bad id with spaces" } });
  assert.match(r2.headers.get("x-request-id") ?? "", /^[0-9a-f-]{36}$/);
  // the client address is the entry the trusted proxy appended, not whatever the client put first
  const fakeC = (xff: string, hops?: number) => ({ req: { header: () => xff }, get: () => (hops ? { env: { proxyHops: hops } } : undefined) }) as never;
  assert.equal(ip(fakeC("6.6.6.6, 203.0.113.9")), "203.0.113.9");
  assert.equal(ip(fakeC("6.6.6.6, 203.0.113.9, 10.0.0.1", 2)), "203.0.113.9");
  assert.equal(ip(fakeC("")), "local");
  assert.equal(logPath("/api/invitations/AbCdEfGhIjKlMnOpQrStUvWxYz012345/accept"), "/api/invitations/:token/accept");
  assert.equal(logPath("/api/boards/0b7c3f0e-1a2b-4c3d-8e9f-001122334455"), "/api/boards/0b7c3f0e-1a2b-4c3d-8e9f-001122334455");
  const sent: { url: string; body: string; auth: string }[] = [];
  const fake = (async (u: string, init: RequestInit) => { sent.push({ url: String(u), body: String(init.body), auth: String((init.headers as Record<string, string>)["x-sentry-auth"]) }); return new Response("{}"); }) as unknown as typeof fetch;
  dsnReporter("https://abc123@errors.example.test/42", fake).report(new Error("boom"), { requestId: "r1" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.url, "https://errors.example.test/api/42/envelope/");
  assert.match(sent[0]!.auth, /sentry_key=abc123/);
  assert.match(sent[0]!.body, /"value":"boom"/);
  assert.throws(() => dsnReporter("https://errors.example.test/", fake));
  assert.equal(h.env.sentryDsn, "", "off by default");
  await h.close();
});
