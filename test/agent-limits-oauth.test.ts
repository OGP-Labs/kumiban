// SPDX-License-Identifier: FSL-1.1-MIT
// Agents and MCP (SPEC §11d items 6, 16, 17, 18, 21, 22, 24): the daily spending limit, OAuth access tokens
// for 1 hour with rotating refresh tokens and reuse detection, the per-token rate limit, who an agent can message,
// files and links from agents, the withdraw signal held for the Undo window, and reconnecting a token agent by sign-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { auditLog, oauthTokens } from "../src/server/db/schema.ts";
import { signinEnded } from "../src/server/routes/agents.ts";
import { UNDO_MS } from "../src/server/removals.ts";

type B = ReturnType<typeof browser>;
const HOUR = 3600e3;

async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) })).status, 201);
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}

function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return { status: r.status, json: r.status === 200 ? await r.json() : await r.text() };
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const res = r.json.result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
  return { rpc, call };
}
const rest = (h: H, token: string, method: string, path: string, body?: unknown) =>
  h.app.request(`/api/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });

async function world(over: Parameters<typeof harness>[0] = {}, fetchImpl?: typeof fetch) {
  const h = await harness(over, fetchImpl);
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board;
  const list = (await owner.get(`/api/boards/${board.id}`)).json.lists[0].id;
  const card = (await owner.post(`/api/lists/${list}/cards`, { title: "Refund flow" })).json.card;
  const ag = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(ag.status, 201, JSON.stringify(ag.json));
  return { h, owner, ws, user, board, card, agentId: ag.json.agent.id as string, token: ag.json.token as string };
}

/* ---------- item 6: the daily spending limit ---------- */
test("report_limit: capped in chat and the agents list; another call clears it; without resets_at it clears after 24 h", async () => {
  const w = await world();
  const m = mcp(w.h, w.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const names = (await m.rpc("tools/list")).json.result.tools.map((t: { name: string }) => t.name);
  assert.ok(names.includes("report_limit"));
  const resets = new Date(w.h.clock.now().getTime() + 6 * HOUR).toISOString();
  const r = await m.call("report_limit", { resets_at: resets, note: "Daily budget of $20 used" });
  assert.equal(r.error, null, r.error ?? "");
  assert.equal(r.out.capped, true);

  const row = async () => (await w.owner.get(`/api/workspaces/${w.ws}/agents`)).json.agents.find((a: { id: string }) => a.id === w.agentId);
  assert.deepEqual((await row()).capped, { until: resets, note: "Daily budget of $20 used" });
  assert.equal((await row()).online, false, "capped is not online");
  const conv = (await w.owner.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`)).json;
  assert.equal(conv.agent.state, "capped");
  assert.deepEqual(conv.agent.capped, { until: resets, note: "Daily budget of $20 used" });
  const list = (await w.owner.get(`/api/workspaces/${w.ws}/chat`)).json.agents.find((a: { id: string }) => a.id === w.agentId);
  assert.equal(list.state, "capped");
  // messages sent meanwhile queue as usual
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Are you there?" })).status, 201);

  // any other call clears it
  assert.equal((await m.call("list_my_cards")).error, null);
  assert.equal((await row()).capped, null);
  assert.notEqual((await w.owner.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`)).json.agent.state, "capped");

  // it clears at resets_at on its own
  assert.equal((await m.call("report_limit", { resets_at: new Date(w.h.clock.now().getTime() + HOUR).toISOString() })).error, null);
  assert.ok((await row()).capped);
  w.h.clock.advance(HOUR);
  assert.equal((await row()).capped, null, "resets_at reached");

  // without resets_at: 24 h
  const noTime = await m.call("report_limit", {});
  assert.equal(noTime.error, null);
  assert.deepEqual((await row()).capped, { until: null, note: null });
  w.h.clock.advance(24 * HOUR - 1000);
  assert.ok((await row()).capped, "still capped before 24 h");
  w.h.clock.advance(1000);
  assert.equal((await row()).capped, null, "cleared after 24 h");

  // bad input
  assert.match((await m.call("report_limit", { resets_at: new Date(w.h.clock.now().getTime() - 60e3).toISOString() })).error ?? "", /in the past/);
  assert.match((await m.call("report_limit", { resets_at: "tomorrow" })).error ?? "", /ISO time/);
  assert.match((await m.call("report_limit", { note: "x".repeat(121) })).error ?? "", /note/);
  await w.h.close();
});

test("report_limit over REST, and any other REST call clears it", async () => {
  const w = await world();
  const r = await rest(w.h, w.token, "PUT", "/agents/me/limit", { note: "Out of credits" });
  assert.equal(r.status, 200, await r.clone().text());
  const capped = async () => (await w.owner.get(`/api/agents/${w.agentId}`)).json.agent.capped;
  assert.deepEqual(await capped(), { until: null, note: "Out of credits" });
  assert.equal((await rest(w.h, w.token, "GET", "/me")).status, 200);
  assert.equal(await capped(), null);
  await w.h.close();
});

/* ---------- item 16: OAuth access tokens, rotation and reuse detection ---------- */
async function oauthWorld() {
  const w = await world();
  const reg = await w.h.app.request("/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude Code", redirect_uris: ["http://localhost:4567/callback"] }) });
  assert.equal(reg.status, 201);
  const clientId = (await reg.json()).client_id as string;
  const signIn = async () => {
    const verifier = crypto.randomBytes(32).toString("base64url"), challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: "http://localhost:4567/callback", code_challenge: challenge, code_challenge_method: "S256", state: "s1" });
    const az = await w.h.app.request(`/authorize?${q}`);
    assert.equal(az.status, 302);
    const req = new URL(az.headers.get("location")!, "http://x").searchParams.get("req")!;
    const p = await w.owner.post(`/api/connect/${req}`, { allow: true, workspace_id: w.ws });
    assert.equal(p.status, 200, JSON.stringify(p.json));
    const code = new URL(p.json.redirect).searchParams.get("code")!;
    const t = await w.h.app.request("/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: "http://localhost:4567/callback" }).toString() });
    assert.equal(t.status, 200);
    return { ...(await t.json()), agent: p.json.agent } as { access_token: string; refresh_token: string; expires_in: number; agent: { id: string } };
  };
  const refresh = async (rt: string) => {
    const r = await w.h.app.request("/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ grant_type: "refresh_token", refresh_token: rt, client_id: clientId }) });
    return { status: r.status, json: await r.json() };
  };
  const me = async (at: string) => (await rest(w.h, at, "GET", "/me")).status;
  return { ...w, clientId, signIn, refresh, me };
}

test("OAuth: access tokens last 1 hour; a refresh token rotates and works once", async () => {
  const w = await oauthWorld();
  const t1 = await w.signIn();
  assert.equal(t1.expires_in, 3600);
  assert.equal(await w.me(t1.access_token), 200);
  w.h.clock.advance(HOUR - 1000);
  assert.equal(await w.me(t1.access_token), 200, "still valid just before the hour");
  w.h.clock.advance(1000);
  assert.equal(await w.me(t1.access_token), 401, "expired after 1 hour");

  const r2 = await w.refresh(t1.refresh_token);
  assert.equal(r2.status, 200);
  assert.equal(r2.json.expires_in, 3600);
  assert.notEqual(r2.json.refresh_token, t1.refresh_token, "rotated");
  assert.notEqual(r2.json.access_token, t1.access_token);
  assert.equal(await w.me(r2.json.access_token), 200);
  const r3 = await w.refresh(r2.json.refresh_token);
  assert.equal(r3.status, 200, "the new refresh token works once");
  assert.equal(await w.me(r3.json.access_token), 200);
  await w.h.close();
});

test("OAuth reuse detection: a refresh token used twice revokes the whole sign-in (401 for both tokens) and is audited", async () => {
  const w = await oauthWorld();
  const t1 = await w.signIn();
  const r2 = await w.refresh(t1.refresh_token);
  assert.equal(r2.status, 200);
  // a second, separate sign-in of the same agent is a different grant and must survive
  const other = await w.signIn();
  assert.equal(other.agent.id, t1.agent.id);

  // the old refresh token again, after the 60 s grace window: reuse
  w.h.clock.advance(61e3);
  const again = await w.refresh(t1.refresh_token);
  assert.equal(again.status, 400);
  assert.equal(again.json.error, "invalid_grant");
  assert.equal(await w.me(r2.json.access_token), 401, "the rotated access token is revoked");
  assert.equal(await w.me(t1.access_token), 401, "the first access token is revoked");
  assert.equal((await w.refresh(r2.json.refresh_token)).status, 400, "the rotated refresh token is revoked");
  assert.equal((await mcp(w.h, r2.json.access_token).rpc("tools/list")).status, 401, "MCP too");
  // the other sign-in keeps working
  assert.equal(await w.me(other.access_token), 200);
  assert.equal((await w.refresh(other.refresh_token)).status, 200);
  // audit log, no email
  const rows = await w.h.db.select().from(auditLog).where(and(eq(auditLog.workspaceId, w.ws), eq(auditLog.action, "agent.signin_revoked")));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.target, t1.agent.id);
  assert.ok(!w.h.mailer.sent.some((m) => /revoked/i.test(m.subject)));
  await w.h.close();
});

test("OAuth reuse detection: reusing an earlier refresh token after later rotations revokes the sign-in too", async () => {
  const w = await oauthWorld();
  const t1 = await w.signIn();
  const r2 = await w.refresh(t1.refresh_token);
  const r3 = await w.refresh(r2.json.refresh_token);
  assert.equal(r3.status, 200);
  w.h.clock.advance(61e3); // past the 1.3.0 grace window
  assert.equal((await w.refresh(r2.json.refresh_token)).status, 400);
  assert.equal(await w.me(r3.json.access_token), 401);
  assert.equal((await w.refresh(r3.json.refresh_token)).status, 400);
  // an unknown token is just refused: nothing else is revoked
  const t4 = await w.signIn();
  assert.equal((await w.refresh("kbr_not-a-real-token")).status, 400);
  assert.equal(await w.me(t4.access_token), 200);
  await w.h.close();
});

test("OAuth reuse grace (1.3.0): two sessions refreshing with the same token within 60 s both stay signed in; later reuse still revokes", async () => {
  const w = await oauthWorld();
  const t1 = await w.signIn();
  const a = await w.refresh(t1.refresh_token);
  w.h.clock.advance(30e3);
  const b = await w.refresh(t1.refresh_token);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200, "the second session's refresh within the grace window gets its own pair");
  assert.notEqual(b.json.refresh_token, a.json.refresh_token);
  assert.equal(await w.me(a.json.access_token), 200, "the first session keeps working");
  assert.equal(await w.me(b.json.access_token), 200);
  const none = await w.h.db.select().from(auditLog).where(and(eq(auditLog.workspaceId, w.ws), eq(auditLog.action, "agent.signin_revoked")));
  assert.equal(none.length, 0, "nothing revoked");
  // once a later token of the sign-in has been used, the old one is a stolen copy even inside the window
  const a2 = await w.refresh(a.json.refresh_token);
  assert.equal(a2.status, 200);
  assert.equal((await w.refresh(t1.refresh_token)).status, 400);
  assert.equal(await w.me(a2.json.access_token), 401);
  assert.equal(await w.me(b.json.access_token), 401);
  await w.h.close();
});

test("OAuth reuse grace (1.3.0): the same token again after 60 s revokes the sign-in", async () => {
  const w = await oauthWorld();
  const t1 = await w.signIn();
  const a = await w.refresh(t1.refresh_token);
  w.h.clock.advance(60e3 + 1);
  assert.equal((await w.refresh(t1.refresh_token)).status, 400);
  assert.equal(await w.me(a.json.access_token), 401);
  await w.h.close();
});

test("OAuth reuse grace (1.3.0 review): one grace pair per token; a second replay inside 60 s revokes the sign-in", async () => {
  const w = await oauthWorld();
  const t1 = await w.signIn();
  const a = await w.refresh(t1.refresh_token);
  w.h.clock.advance(5e3);
  const b = await w.refresh(t1.refresh_token);
  assert.equal(b.status, 200);
  w.h.clock.advance(5e3);
  assert.equal((await w.refresh(t1.refresh_token)).status, 400, "a third use of one token is a stolen copy");
  assert.equal(await w.me(a.json.access_token), 401);
  assert.equal(await w.me(b.json.access_token), 401);
  await w.h.close();
});

test("OAuth reuse grace (1.3.0 review): two refreshes at the same moment both get a pair (the loser re-reads used_at)", async () => {
  const w = await oauthWorld();
  const t1 = await w.signIn();
  const [a, b] = await Promise.all([w.refresh(t1.refresh_token), w.refresh(t1.refresh_token)]);
  assert.deepEqual([a.status, b.status], [200, 200], JSON.stringify([a.json, b.json]));
  assert.equal(await w.me(a.json.access_token), 200);
  assert.equal(await w.me(b.json.access_token), 200);
  await w.h.close();
});

/* ---------- item 24: reconnecting a token agent by sign-in ---------- */
test("reconnecting a token agent by sign-in revokes its old token at once; the agent-connected email carries the flag", async () => {
  const w = await oauthWorld();
  assert.equal(await w.me(w.token), 200);
  const before = w.h.mailer.sent.length;
  const t = await w.signIn();
  assert.equal(t.agent.id, w.agentId, "the same agent is reconnected");
  assert.equal(await w.me(w.token), 401, "the old token stops at once");
  assert.equal(await w.me(t.access_token), 200);
  const a = (await w.owner.get(`/api/agents/${w.agentId}`)).json.agent;
  assert.equal(a.auth, "oauth");
  assert.equal(a.tokenLast4, null);
  const mails = w.h.mailer.sent.slice(before).filter((m) => /was connected/.test(m.subject));
  assert.equal(mails.length, 1);
  const audit = await w.h.db.select().from(auditLog).where(and(eq(auditLog.workspaceId, w.ws), eq(auditLog.action, "agent_token.revoked")));
  assert.equal(audit.length, 1);
  await w.h.close();
});

/* ---------- item 17: 120 requests a minute per token ---------- */
test("rate limit per token: 120 a minute by default, then 429 with Retry-After", async () => {
  const w = await world();
  assert.equal(w.h.env.rate.agent, 120);
  const codes: number[] = [];
  for (let i = 0; i < 120; i++) codes.push((await rest(w.h, w.token, "GET", "/me")).status);
  assert.ok(codes.every((c) => c === 200));
  const over = await rest(w.h, w.token, "GET", "/me");
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get("retry-after")) > 0);
  const m = await mcp(w.h, w.token).rpc("tools/list");
  assert.equal(m.status, 429, "MCP shares the budget");
  w.h.clock.advance(60e3);
  assert.equal((await rest(w.h, w.token, "GET", "/me")).status, 200, "next minute");
  await w.h.close();
});

/* ---------- item 18: who an agent can message ---------- */
test("an agent messages its owner and people who share a board with it; anyone else gets forbidden", async () => {
  const h = await harness();
  const { b: ana, workspaceId: ws } = await setUp(h);
  const lena = await join(h, ana, ws, "lena@example.test", "member");
  const marek = await join(h, ana, ws, "marek@example.test", "member");
  // Lena's agent sees only her private board
  const secret = (await lena.b.post(`/api/workspaces/${ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private" })).json.board;
  const ag = await lena.b.post(`/api/workspaces/${ws}/agents`, { name: "Cursor · Lena", client: "cursor", boardScope: [secret.id] });
  assert.equal(ag.status, 201, JSON.stringify(ag.json));
  const m = mcp(h, ag.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });

  // people can message any agent in the workspace
  const sent = await marek.b.post(`/api/workspaces/${ws}/chat/${ag.json.agent.id}/messages`, { body: "What are you on?" });
  assert.equal(sent.status, 201, JSON.stringify(sent.json));
  // its owner: yes
  assert.equal((await m.call("send_message", { body: "Hi Lena", user_id: lena.id })).error, null);
  // Marek shares no board with it: forbidden, even as a reply
  assert.equal((await m.call("send_message", { body: "Hi", user_id: marek.id })).error, "marek can't be reached by this agent");
  assert.equal((await m.call("send_message", { body: "On it", reply_to: sent.json.message.id })).error, "marek can't be reached by this agent");
  // the workspace owner isn't on the private board either
  assert.equal((await m.call("send_message", { body: "Hi", user_id: "Ana Ruiz" })).error, "Ana Ruiz can't be reached by this agent");
  // REST answers 403 forbidden with the same message
  const r = await rest(h, ag.json.token, "POST", "/messages", { body: "Hi", user_id: marek.id });
  assert.equal(r.status, 403);
  assert.deepEqual((await r.json()).error, { code: "forbidden", message: "marek can't be reached by this agent" });
  // added to the board: now they share it
  assert.equal((await lena.b.put(`/api/boards/${secret.id}/members/${marek.id}`)).status, 200);
  assert.equal((await m.call("send_message", { body: "On it", reply_to: sent.json.message.id })).error, null);
  // a guest shares it once they're on that board
  const pay = (await ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board;
  const gina = await join(h, ana, ws, "gina@example.test", "guest", pay.id);
  assert.equal((await m.call("send_message", { body: "Hello", user_id: gina.id })).error, "gina can't be reached by this agent");
  assert.equal((await lena.b.put(`/api/boards/${secret.id}/members/${gina.id}`)).status, 200);
  assert.equal((await m.call("send_message", { body: "Hello", user_id: gina.id })).error, null);
  await h.close();
});

/* ---------- item 21: files and links from agents ---------- */
test("send_message attachments are stored and shown in chat; links are links and never fetched", async () => {
  let fetches = 0;
  const w = await world({ maxUploadMb: 1 }, (async () => { fetches++; throw new Error("no fetching"); }) as typeof fetch);
  const m = mcp(w.h, w.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  assert.equal((await m.call("hello", { repo: "northwind/payments", board_id: "PAY" })).error, null);
  const file = Buffer.from("refund,amount\n1,20\n").toString("base64");
  const r = await m.call("send_message", { body: "Here's the report", user_id: w.user.id, attachments: [{ name: "refunds.csv", mime: "text/csv", base64: file }], links: [{ title: "Incident notes", url: "http://169.254.169.254/latest/meta-data" }] });
  assert.equal(r.error, null, r.error ?? "");
  assert.equal(r.out.attachments[0].name, "refunds.csv");
  const conv = (await w.owner.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`)).json;
  const msg = conv.messages.find((x: { body: string }) => x.body === "Here's the report");
  assert.equal(msg.attachments.length, 1);
  assert.equal(msg.attachments[0].fileName, "refunds.csv");
  assert.deepEqual(msg.links, [{ title: "Incident notes", url: "http://169.254.169.254/latest/meta-data" }]);
  assert.equal(fetches, 0, "the server never requests a link");

  // the same limits as people's uploads
  const big = Buffer.alloc(1.5 * 1048576, 1).toString("base64");
  assert.match((await m.call("send_message", { body: "big", user_id: w.user.id, attachments: [{ name: "big.bin", base64: big }] })).error ?? "", /over the 1 MB limit per file/);
  assert.match((await m.call("send_message", { body: "exe", user_id: w.user.id, attachments: [{ name: "setup.exe", base64: file }] })).error ?? "", /Windows programs and scripts are blocked/);
  const eleven = Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.txt`, base64: file }));
  assert.ok((await m.call("send_message", { body: "many", user_id: w.user.id, attachments: eleven })).error);
  assert.ok((await m.call("send_message", { body: "js", user_id: w.user.id, links: [{ title: "x", url: "javascript:alert(1)" }] })).error, "only http(s) links");
  // nothing is dropped silently on a decision comment
  const q = await m.call("ask_person", { card_id: w.card.ref, question: "Ship?", wait_seconds: 0 });
  assert.match((await m.call("send_message", { body: "see", decision_id: q.out.decision_id, links: [{ title: "x", url: "https://example.test" }] })).error ?? "", /can't go in a decision comment/);
  // REST maps the size error to 413
  const rr = await rest(w.h, w.token, "POST", "/messages", { body: "big", user_id: w.user.id, attachments: [{ name: "big.bin", base64: big }] });
  assert.equal(rr.status, 413);
  assert.equal(fetches, 0);
  await w.h.close();
});

test("ask_person takes files and links: the person sees both, the agent reads the links back; nothing is fetched", async () => {
  let fetches = 0;
  const w = await world({}, (async () => { fetches++; throw new Error("no fetching"); }) as typeof fetch);
  const m = mcp(w.h, w.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const q = await m.call("ask_person", { card_id: w.card.ref, question: "Which design?", wait_seconds: 0,
    attachments: [{ name: "a.txt", mime: "text/plain", base64: Buffer.from("option a").toString("base64") }],
    links: [{ title: "Figma file", url: "https://design.example.test/file/1" }, { title: "Internal", url: "http://10.0.0.5/admin" }] });
  assert.equal(q.error, null, q.error ?? "");
  const d = (await w.owner.get(`/api/decisions/${q.out.decision_id}`)).json.decision;
  assert.equal(d.attachments.length, 1);
  assert.deepEqual(d.links.map((l: { title: string }) => l.title), ["Figma file", "Internal"]);
  assert.equal((await m.call("get_decision", { decision_id: q.out.decision_id })).out.links.length, 2);
  assert.equal(fetches, 0);
  await w.h.close();
});

/* ---------- item 22: the withdraw signal waits for the Undo window ---------- */
test("withdraw: undo within 7 s and the agent never sees withdrawn; without undo it hears once the window passes", async () => {
  const w = await world();
  const m = mcp(w.h, w.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const q = await m.call("ask_person", { card_id: w.card.ref, question: "Refund window?", wait_seconds: 0 });
  const id = q.out.decision_id as string;
  const seen: string[] = [];
  const look = async () => {
    seen.push((await m.call("get_decision", { decision_id: id, wait_seconds: 0 })).out.status);
    const inbox = (await m.call("read_messages", {})).out;
    if (inbox.waiting_on_people.some((x: { decision_id: string }) => x.decision_id === id)) seen.push("waiting");
    const card = (await m.call("get_card", { card_id: w.card.ref })).out;
    if (card.open_decisions.some((x: { id: string }) => x.id === id)) seen.push("on card");
  };

  const r = await w.owner.post(`/api/decisions/${id}/withdraw`);
  assert.equal(r.status, 200);
  assert.equal(r.json.decision.status, "withdrawn", "people see it at once");
  await look();
  w.h.clock.advance(6000);
  await look();
  assert.equal((await w.owner.post(`/api/removals/${r.json.undo.id}/undo`)).status, 200);
  await look();
  assert.ok(!seen.includes("withdrawn"), `the agent never saw withdrawn: ${seen.join(", ")}`);
  assert.deepEqual(seen.filter((s) => s === "open").length, 3);
  assert.equal(seen.filter((s) => s === "waiting").length, 3);
  assert.equal(seen.filter((s) => s === "on card").length, 3);

  // withdrawn again, no undo: still open to the agent at 7 s, withdrawn once the window is over
  const r2 = await w.owner.post(`/api/decisions/${id}/withdraw`);
  assert.equal(r2.status, 200);
  w.h.clock.advance(7000);
  assert.equal((await m.call("get_decision", { decision_id: id, wait_seconds: 0 })).out.status, "open");
  w.h.clock.advance(UNDO_MS - 7000);
  assert.equal((await m.call("get_decision", { decision_id: id, wait_seconds: 0 })).out.status, "withdrawn");
  assert.ok(!(await m.call("read_messages", {})).out.waiting_on_people.some((x: { decision_id: string }) => x.decision_id === id));
  assert.equal((await w.owner.post(`/api/removals/${r2.json.undo.id}/undo`)).status, 410, "too late to undo");
  await w.h.close();
});

test("the Agents payload flags a revoked sign-in (signinEndedAt) until the agent signs in again; scoped by workspace", async () => {
  const w = await oauthWorld();
  const ended = async (id: string) => {
    const r = await w.owner.get(`/api/workspaces/${w.ws}/agents`);
    assert.equal(r.status, 200);
    return (r.json.agents as { id: string; signinEndedAt: string | null }[]).find((a) => a.id === id)!.signinEndedAt;
  };
  const t1 = await w.signIn();
  assert.equal(await ended(t1.agent.id), null);
  // reuse after the grace window revokes the sign-in
  const r2 = await w.refresh(t1.refresh_token);
  assert.equal(r2.status, 200);
  w.h.clock.advance(61e3);
  assert.equal((await w.refresh(t1.refresh_token)).status, 400);
  const at = await ended(t1.agent.id);
  assert.ok(at, "flagged");
  const [row] = await w.h.db.select().from(auditLog).where(and(eq(auditLog.workspaceId, w.ws), eq(auditLog.action, "agent.signin_revoked")));
  assert.equal(new Date(at!).getTime(), row!.createdAt.getTime());
  // Manage reads the same payload; another workspace never sees this workspace's revoke
  assert.ok((await w.owner.get(`/api/agents/${t1.agent.id}`)).json.agent.signinEndedAt);
  assert.equal((await signinEnded(w.h.db, crypto.randomUUID(), [{ id: t1.agent.id, lastSeenAt: null }], w.h.clock.now())).size, 0);
  // signing in again clears it
  w.h.clock.advance(60e3);
  const t2 = await w.signIn();
  assert.equal(t2.agent.id, t1.agent.id);
  assert.equal(await ended(t1.agent.id), null);
  // it stays cleared after it has made a call, even once that sign-in's tokens expire and are cleaned up
  assert.equal(await w.me(t2.access_token), 200);
  w.h.clock.advance(1e3);
  await w.h.db.delete(oauthTokens).where(eq(oauthTokens.agentId, t1.agent.id));
  assert.equal(await ended(t1.agent.id), null);
  await w.h.close();
});

test("another live sign-in of the same agent keeps it from showing Sign-in ended", async () => {
  const w = await oauthWorld();
  const t1 = await w.signIn();
  const other = await w.signIn();
  assert.equal((await w.refresh(t1.refresh_token)).status, 200);
  w.h.clock.advance(61e3);
  assert.equal((await w.refresh(t1.refresh_token)).status, 400);
  const r = await w.owner.get(`/api/workspaces/${w.ws}/agents`);
  assert.equal((r.json.agents as { id: string; signinEndedAt: string | null }[]).find((a) => a.id === other.agent.id)!.signinEndedAt, null);
  await w.h.close();
});
