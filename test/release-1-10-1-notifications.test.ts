// SPDX-License-Identifier: FSL-1.1-MIT
// 1.10.1 (SPEC "Webhooks", §6.3 "Real-time delivery"): the new workspace webhook events decision.reassigned,
// decision.withdrawn, decision.handed and card.assigned, with the decision and card snapshots the older events carry,
// opt-in per endpoint; and an MCP stream's Last-Event-ID replay includes events aimed at the agent's sessions that have
// ended since, as read_messages does. Database tests: CI runs them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentEvents, agentSessions, webhookDeliveries, webhooks } from "../src/server/db/schema.ts";
import { WEBHOOK_EVENTS } from "../src/server/webhooks.ts";

type Out = { error: string | null; out: any };
function mcp(h: { app: H["app"] }, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return { status: r.status, json: r.status === 200 ? await r.json() : await r.text() };
  };
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Out> => {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const res = r.json.result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
  return { rpc, call, get sid() { return sid; } };
}
async function ok(p: Promise<Out>) { const r = await p; assert.equal(r.error, null, r.error ?? ""); return r.out; }
async function session(h: { app: H["app"] }, token: string, repo = "acme/payments") {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const hi = await ok(m.call("hello", { repo, branch: "main", board_id: "PAY" }));
  return Object.assign(m, { id: hi.session as string });
}

// Lena owns the workspace, Marek is a member; board PAY with one card; agents Robo and Helper see it
async function world() {
  const h = await harness();
  const { b: lena, workspaceId: ws, user } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  assert.equal((await lena.post(`/api/workspaces/${ws}/invitations`, { email: "marek@example.test", role: "member" })).status, 201);
  const marek = browser(h, "203.0.113.2");
  const j = await marek.post(`/api/invitations/${linkToken(h, "marek@example.test", "invite")}/accept`, { name: "Marek Nowak", password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  const boardId = (await lena.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).json.board.id as string;
  const lists = (await lena.get(`/api/boards/${boardId}`)).json.lists as { id: string; name: string }[];
  const card = (await lena.post(`/api/lists/${lists[0]!.id}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  const agent = async (name: string) => {
    const a = await lena.post(`/api/workspaces/${ws}/agents`, { name, client: "claude_code" });
    assert.equal(a.status, 201, JSON.stringify(a.json));
    return { id: a.json.agent.id as string, token: a.json.token as string };
  };
  const robo = await agent("Robo · Lena"), helper = await agent("Helper");
  return { h, lena, ws, user, marekId: j.json.user.id as string, boardId, lists, card, robo, helper };
}
type W = Awaited<ReturnType<typeof world>>;
const hook = async (w: W, events: string[]) => {
  const r = await w.lena.post(`/api/workspaces/${w.ws}/webhooks`, { url: "https://hooks.example.test/in", events });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.webhook.id as string;
};
const sent = (w: W, hookId: string, event: string) => w.h.db.select().from(webhookDeliveries).where(and(eq(webhookDeliveries.webhookId, hookId), eq(webhookDeliveries.event, event as never)));

test("the new webhook events carry the decision or card snapshot, and only reach endpoints that ticked them", async () => {
  const w = await world();
  const all = await hook(w, WEBHOOK_EVENTS), old = await hook(w, ["decision.created", "decision.answered", "card.created", "card.moved", "comment.created", "message.created"]);
  const s = await session(w.h, w.robo.token);
  const ask = async () => (await ok(s.call("ask_person", { question: "Ship the refund?", card_id: w.card.ref, to: "Lena Park", wait_seconds: 0 }))).decision_id as string;
  const d1 = await ask();
  w.h.clock.advance(1000);
  assert.equal((await w.lena.patch(`/api/decisions/${d1}`, { toId: w.marekId })).status, 200);
  const [re] = await sent(w, all, "decision.reassigned");
  const p = re!.payload as { event: string; workspace_id: string; data: any };
  assert.equal(p.event, "decision.reassigned");
  assert.equal(p.workspace_id, w.ws);
  assert.deepEqual(Object.keys(p.data).sort(), ["actor", "board", "card", "decision"]);
  assert.equal(p.data.decision.id, d1);
  assert.equal(p.data.decision.to_user_id, w.marekId, "the person it waits on now");
  assert.deepEqual(p.data.decision.from, { type: "agent", id: w.robo.id });
  assert.deepEqual(p.data.actor, { type: "user", id: w.user.id });
  assert.equal(p.data.card.id, w.card.id);
  assert.deepEqual(p.data.board, { id: w.boardId, name: "Payments" });
  assert.doesNotMatch(JSON.stringify(p.data), /Lena Park|Marek Nowak/, "ids, not names");

  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/decisions/${d1}/hand`, { agentId: w.helper.id })).status, 200);
  const [ha] = await sent(w, all, "decision.handed");
  const hp = (ha!.payload as { data: any }).data;
  assert.deepEqual(hp.decision.from, { type: "agent", id: w.helper.id });
  assert.equal(hp.from_agent_id, w.robo.id);

  const d2 = await ask();
  w.h.clock.advance(1000);
  await ok(s.call("update_decision", { decision_id: d2, status: "withdrawn" }));
  const [wd] = await sent(w, all, "decision.withdrawn");
  assert.equal((wd!.payload as { data: any }).data.decision.status, "withdrawn");
  assert.deepEqual((wd!.payload as { data: any }).data.actor, { type: "agent", id: w.robo.id });

  w.h.clock.advance(1000);
  assert.equal((await w.lena.patch(`/api/cards/${w.card.id}`, { ownerId: w.marekId })).status, 200);
  const [as] = await sent(w, all, "card.assigned");
  const ap = (as!.payload as { data: any }).data;
  assert.deepEqual(Object.keys(ap).sort(), ["actor", "board", "card", "change", "owner_user_id"]);
  assert.equal(ap.owner_user_id, w.marekId);
  assert.equal(ap.card.ref, w.card.ref);
  assert.equal(ap.change, "card_owner");

  // an agent making someone owner while moving the card: the snapshot has the new list
  w.h.clock.advance(1000);
  await ok(s.call("update_card", { card_id: w.card.ref, owner: "Lena Park", move_to_list: w.lists[1]!.name }));
  const [, as2] = await sent(w, all, "card.assigned");
  assert.equal((as2!.payload as { data: any }).data.card.list.name, w.lists[1]!.name);
  assert.equal((as2!.payload as { data: any }).data.owner_user_id, w.user.id);

  // the endpoint that lists only the first six events got none of these
  for (const e of ["decision.reassigned", "decision.handed", "decision.withdrawn", "card.assigned"]) assert.equal((await sent(w, old, e)).length, 0, e);
  await w.h.close();
});

// read an SSE body until a match, at most ms
async function readUntil(res: Response, re: RegExp, ms = 3000) {
  const reader = res.body!.getReader(), dec = new TextDecoder(), deadline = Date.now() + ms;
  let got = "";
  while (!re.test(got) && Date.now() < deadline) {
    const r = await Promise.race([reader.read(), new Promise<{ done: true; value: undefined }>((ok) => setTimeout(() => ok({ done: true, value: undefined }), Math.max(0, deadline - Date.now())))]);
    if (r.done) break;
    got += dec.decode(r.value);
  }
  await reader.cancel().catch(() => {});
  return got;
}
const stream = (app: H["app"], token: string, sid: string, last: string) => app.request("/mcp", { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "text/event-stream", "mcp-session-id": sid, "last-event-id": last } });

test("MCP stream: a Last-Event-ID replay includes events aimed at the agent's sessions that have ended since", async () => {
  const w = await world();
  const s1 = await session(w.h, w.robo.token);
  await ok(s1.call("set_working", { card_id: w.card.ref }));
  const s2 = await session(w.h, w.robo.token, "acme/other");
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/cards/${w.card.id}/comments`, { body: "@Robo · Lena look" })).status, 201);
  const [ev] = await w.h.db.select().from(agentEvents).where(and(eq(agentEvents.agentId, w.robo.id), eq(agentEvents.type, "mention")));
  assert.equal(ev?.sessionId, s1.id, "aimed at the session holding the card");
  const mention = /"kinds":\[[^\]]*"mention"/;
  // while S1 is open, S2's replay leaves it to S1
  assert.doesNotMatch(await readUntil(await stream(w.h.app, w.robo.token, s2.sid, String(ev.seq - 1)), mention, 1500), mention);
  await w.h.db.update(agentSessions).set({ endedAt: w.h.clock.now() }).where(eq(agentSessions.id, s1.id));
  const again = await readUntil(await stream(w.h.app, w.robo.token, s2.sid, String(ev.seq - 1)), mention);
  assert.match(again, mention);
  assert.match(again, new RegExp(`id: ${ev.seq}\\n`));
  await w.h.close();
});

test("MCP stream (1.22.2): a replayed chat message of an ended session doesn't wake a session that never said hello", async () => {
  const w = await world();
  const s1 = await session(w.h, w.robo.token);
  const bare = mcp(w.h, w.robo.token);
  await bare.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  w.h.clock.advance(1000);
  const sent = await w.lena.post(`/api/workspaces/${w.ws}/chat/${w.robo.id}/messages`, { body: "for the payments session", sessionId: s1.id, boardId: w.boardId });
  assert.equal(sent.status, 201, JSON.stringify(sent.json));
  const [ev] = await w.h.db.select().from(agentEvents).where(and(eq(agentEvents.agentId, w.robo.id), eq(agentEvents.type, "chat")));
  assert.equal(ev?.sessionId, s1.id);
  await w.h.db.update(agentSessions).set({ endedAt: w.h.clock.now() }).where(eq(agentSessions.id, s1.id));
  const chat = /"kinds":\[[^\]]*"chat"/;
  // before 1.22.2 every reconnecting stream of the agent got it; one with nothing in its own inbox now stays quiet
  assert.doesNotMatch(await readUntil(await stream(w.h.app, w.robo.token, bare.sid, String(ev!.seq - 1)), chat, 1500), chat);
  await w.h.close();
});

// an agent's update_card logs its activity rows after the card row is updated, so card.moved (and the legacy
// card.updated) carry the card as it is now
test("an agent moving a card: the card.moved and card.updated webhooks have the new list", async () => {
  const w = await world();
  const moved = await hook(w, ["card.moved"]);
  const id = (await w.lena.post(`/api/workspaces/${w.ws}/webhooks`, { url: "https://hooks.example.test/legacy", events: ["card.moved"] })).json.webhook.id as string;
  await w.h.db.update(webhooks).set({ events: ["card.updated"] }).where(eq(webhooks.id, id)); // an endpoint made before 1.4.0
  const s = await session(w.h, w.robo.token);
  w.h.clock.advance(1000);
  await ok(s.call("update_card", { card_id: w.card.ref, move_to_list: w.lists[1]!.name, priority: "high" }));
  const [m] = await sent(w, moved, "card.moved");
  assert.equal((m!.payload as { data: any }).data.card.list.name, w.lists[1]!.name);
  const [u] = await sent(w, id, "card.updated");
  assert.equal((u!.payload as { data: any }).data.card.priority, "high");
  assert.equal((u!.payload as { data: any }).data.card.list.name, w.lists[1]!.name);
  await w.h.close();
});
