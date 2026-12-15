// SPDX-License-Identifier: FSL-1.1-MIT
// Release 1.3.3, SPEC §11g items 5 and 6: Manage › Callback URL (last delivery with its HTTP status, Send
// test with its result, a read-only view for other members that never carries the secret) and Release (the session
// label in hold_released, the card's "Free to pick up" line, and a session row's Release for owners and admins).
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, sessionCards, webhookDeliveries } from "../src/server/db/schema.ts";
import { FakeWebhooks, deliverWebhooks } from "../src/server/webhooks.ts";
import { describe as activityText } from "../src/web/ui/lib/activity-text.ts";
type B = ReturnType<typeof browser>;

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
async function session(h: H, token: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  assert.equal(r.error, null, r.error ?? "");
  return { ...m, id: r.out.session as string };
}
// the endpoint's answer, set per test: a status, or an error to throw (no network: the harness's fetch is this)
let reply: number | Error = 200;
const fakeFetch = (async () => { if (reply instanceof Error) throw reply; return new Response(null, { status: reply }); }) as unknown as typeof fetch;
async function world() {
  const h = await harness({ webhooksAllowPrivate: true }, fakeFetch);
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const mkCard = async (title: string) => (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title })).json.card as { id: string; ref: string };
  const k1 = await mkCard("Refund flow"), k2 = await mkCard("Fee table");
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  return { h, owner, ws, user, boardId, k1, k2, agentId: a.json.agent.id as string, token: a.json.token as string };
}

test("callback: last delivery carries the HTTP status and host; Send test returns its result and is sent once", async () => {
  const w = await world();
  const url = `/api/agents/${w.agentId}/callback`;
  assert.equal((await w.owner.put(url, { url: "https://ci.example.com/kumiban" })).status, 201);
  let g = (await w.owner.get(url)).json.callback;
  assert.equal(g.host, "ci.example.com");
  assert.equal(g.last, null, "nothing sent yet");

  reply = 200;
  const ok = await w.owner.post(`${url}/test`);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.test.ok, true);
  assert.equal(ok.json.test.status, 200);
  assert.equal(typeof ok.json.test.ms, "number");
  g = (await w.owner.get(url)).json.callback;
  assert.equal(g.last.ok, true);
  assert.equal(g.last.status, 200);
  // the sweep doesn't send the test delivery a second time
  const fake = new FakeWebhooks();
  await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, new Date(w.h.clock.now().getTime() + 60e3), w.h.env.webhookKey);
  assert.equal(fake.sent.length, 0);
  const rows = await w.h.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.event, "webhook.test"));
  assert.deepEqual(rows.map((r) => [r.status, r.attempts, r.responseStatus]), [["ok", 1, 200]]);

  w.h.clock.advance(1000);
  reply = 502;
  const bad = (await w.owner.post(`${url}/test`)).json.test;
  assert.deepEqual(bad, { ok: false, status: 502, reason: "502 from ci.example.com" });
  g = (await w.owner.get(url)).json.callback;
  assert.equal(g.last.ok, false);
  assert.equal(g.last.reason, "502 from ci.example.com");

  w.h.clock.advance(1000);
  reply = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  assert.equal((await w.owner.post(`${url}/test`)).json.test.reason, "couldn’t connect (no answer after 10 s)");
  reply = 200;
  await w.h.close();
});

test("callback: other members see the URL and its state read-only, never the secret; guests and unset see nothing", async () => {
  const w = await world();
  const url = `/api/agents/${w.agentId}/callback`;
  const mem = await join(w.h, w.owner, w.ws, "omar@example.test", "member");
  const guest = await join(w.h, w.owner, w.ws, "gia@example.test", "guest", w.boardId);
  assert.equal((await mem.b.get(url)).json.callback, null, "not set: nothing to show");
  const secret = (await w.owner.put(url, { url: "https://ci.example.com/kumiban" })).json.secret as string;
  const r = await mem.b.get(url);
  assert.equal(r.status, 200);
  assert.equal(r.json.readOnly, true);
  assert.equal(r.json.callback.url, "https://ci.example.com/kumiban");
  assert.equal(r.json.callback.active, true);
  assert.equal(r.json.callback.secretLast4, undefined);
  assert.ok(!JSON.stringify(r.json).includes(secret.slice(-4)), "no part of the secret");
  assert.equal((await guest.b.get(url)).status, 404);
  // still the owner's alone to change or test
  assert.equal((await mem.b.post(`${url}/test`)).status, 403);
  assert.equal((await mem.b.put(url, { url: "https://evil.example.com/x" })).status, 403);
  await w.h.close();
});

test("release: a session row's Release frees all its cards (owners and admins only), one activity each, naming the session", async () => {
  const w = await world();
  const s = await session(w.h, w.token);
  assert.equal((await s.call("set_working", { card_id: w.k1.ref })).error, null);
  assert.equal((await s.call("set_working", { card_id: w.k2.ref })).error, null);
  const held = await w.h.db.select().from(sessionCards).where(eq(sessionCards.sessionId, s.id));
  assert.equal(held.length, 2, "the session holds both cards");
  const route = `/api/agents/${w.agentId}/sessions/${s.id}/holds`;
  const mem = await join(w.h, w.owner, w.ws, "omar@example.test", "member");
  // a card's owner releases their card on the card, not a whole session
  assert.ok((await w.owner.patch(`/api/cards/${w.k1.id}`, { ownerId: mem.id })).status < 300);
  assert.equal((await mem.b.del(route)).status, 403);
  const admin = await join(w.h, w.owner, w.ws, "ada@example.test", "admin");
  const r = await admin.b.del(route);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.released.map((x: { ref: string }) => x.ref).sort(), [w.k1.ref, w.k2.ref].sort());
  assert.equal((await w.h.db.select().from(sessionCards).where(eq(sessionCards.sessionId, s.id))).length, 0);
  const evs = await w.h.db.select().from(activityEvents).where(eq(activityEvents.type, "hold_released"));
  assert.equal(evs.length, 2);
  for (const e of evs) {
    assert.equal(e.actorId, admin.id);
    assert.equal((e.payload as { session?: string }).session, "Claude Code · Ana · Payments");
  }
  assert.equal(activityText({ id: evs[0]!.id, cardId: evs[0]!.cardId, actorType: "user", actorId: evs[0]!.actorId, type: "hold_released", payload: evs[0]!.payload as Record<string, unknown>, createdAt: "" }), "released the card from Claude Code · Ana · Payments");
  assert.deepEqual((await admin.b.del(route)).json, { ok: true, released: [] });
  await w.h.close();
});

test("release: the card shows who released it from which session for 24 h, or until a session takes it", async () => {
  const w = await world();
  const s = await session(w.h, w.token);
  assert.equal((await s.call("set_working", { card_id: w.k1.ref })).error, null);
  assert.equal((await w.owner.get(`/api/cards/${w.k1.id}/agents`)).json.released, null, "held: no released line");
  assert.equal((await w.owner.del(`/api/cards/${w.k1.id}/hold`)).json.released, true);
  const [ev] = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, w.k1.id), eq(activityEvents.type, "hold_released")));
  assert.equal((ev!.payload as { session?: string }).session, "Claude Code · Ana · Payments");
  let rel = (await w.owner.get(`/api/cards/${w.k1.id}/agents`)).json.released;
  assert.equal(rel.session, "Claude Code · Ana · Payments");
  assert.equal(rel.by.id, w.user.id);
  assert.equal(rel.by.name, "Ana Ruiz");
  // a session takes it: the line goes
  assert.equal((await s.call("set_working", { card_id: w.k1.ref })).error, null);
  assert.equal((await w.owner.get(`/api/cards/${w.k1.id}/agents`)).json.released, null);
  // released again, then 24 h pass
  await w.owner.del(`/api/cards/${w.k1.id}/hold`);
  assert.ok((await w.owner.get(`/api/cards/${w.k1.id}/agents`)).json.released);
  w.h.clock.advance(24 * 3600e3 + 1000);
  rel = (await w.owner.get(`/api/cards/${w.k1.id}/agents`)).json.released;
  assert.equal(rel, null);
  await w.h.close();
});
