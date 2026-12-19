// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0 (SPEC §6.3 "Real-time delivery"): every event addressed to an agent reaches its inbox (read_messages)
// for the owning session, its open MCP streams on any replica (with ids and Last-Event-ID), and its owner's callback URL
// (signed, ids only). Database tests: CI runs them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentEvents } from "../src/server/db/schema.ts";
import { FakeWebhooks, deliverWebhooks, verifySignature } from "../src/server/webhooks.ts";

type B = ReturnType<typeof browser>;
function mcp(h: { app: H["app"] }, token: string) {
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
  return { rpc, call, get sid() { return sid; } };
}
async function session(h: { app: H["app"] }, token: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo: "acme/payments", branch: "main", board_id: "PAY" });
  assert.equal(r.error, null, r.error ?? "");
  return Object.assign(m, { id: r.out.session as string });
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).json.board.id as string;
  const lists = (await owner.get(`/api/boards/${boardId}`)).json.lists as { id: string }[];
  const card = (await owner.post(`/api/lists/${lists[0]!.id}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Lena", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  return { h, owner, ws, user, boardId, lists, card, agentId: a.json.agent.id as string, token: a.json.token as string };
}
type W = Awaited<ReturnType<typeof world>>;
const events = (w: W, type?: string) => w.h.db.select().from(agentEvents).where(and(eq(agentEvents.agentId, w.agentId), type ? eq(agentEvents.type, type as never) : undefined)).orderBy(agentEvents.seq);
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
const stream = (app: H["app"], token: string, sid: string, last?: string) => app.request("/mcp", { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "text/event-stream", "mcp-session-id": sid, ...(last ? { "last-event-id": last } : {}) } });

test("answer, comment and reopen on an agent's decision reach the owning session's inbox", async () => {
  const w = await world();
  const s = await session(w.h, w.token);
  const q = await s.call("ask_person", { card_id: w.card.ref, question: "Refund to card or credit?", options: [{ label: "Card" }, { label: "Credit" }], wait_seconds: 0 });
  assert.equal(q.error, null, q.error ?? "");
  const id = q.out.decision_id as string;
  w.h.clock.advance(1000);
  assert.equal((await w.owner.post(`/api/decisions/${id}/answer`, { option: "A" })).status, 200);
  const [ans] = await events(w, "decision.answered");
  assert.equal(ans?.decisionId, id);
  assert.equal(ans?.sessionId, s.id, "for the session that asked");
  const r1 = (await s.call("read_messages", { since: 0 })).out;
  assert.ok(r1.needs_agent.some((d: { decision_id?: string; id?: string }) => (d.decision_id ?? d.id) === id), JSON.stringify(r1.needs_agent));
  w.h.clock.advance(1000);
  assert.equal((await w.owner.post(`/api/decisions/${id}/reopen`)).status, 200);
  assert.equal((await events(w, "decision.reopened")).length, 1);
  const r2 = (await s.call("read_messages", { since: r1.now })).out;
  assert.equal(r2.decisions_reopened?.[0]?.decision_id, id);
  assert.equal(r2.decisions_reopened[0].by, "Lena Park");
  w.h.clock.advance(1000);
  assert.equal((await w.owner.post(`/api/decisions/${id}/messages`, { body: "@Robo · Lena card please" })).status, 201);
  assert.equal((await events(w, "decision.commented")).length, 1);
  assert.equal((await events(w, "mention")).length, 0, "the asking agent hears the comment once");
  const r3 = (await s.call("read_messages", { since: r2.now })).out;
  assert.equal(r3.decision_comments[0].text, "@Robo · Lena card please");
  // another session of the same agent doesn't get this session's decision events
  const other = mcp(w.h, w.token);
  await other.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await other.call("hello", { repo: "acme/other", branch: "main", board_id: "PAY" });
  assert.equal((await other.call("read_messages", { since: 0 })).out.decisions_reopened, undefined);
  await w.h.close();
});

test("an @mention of the agent in a card comment reaches it; a first word or another agent's name doesn't", async () => {
  const w = await world();
  const s = await session(w.h, w.token);
  const other = await w.owner.post(`/api/workspaces/${w.ws}/agents`, { name: "Robo · Lena 2", client: "cursor" });
  assert.equal((await w.owner.post(`/api/cards/${w.card.id}/comments`, { body: "@Robo can you look?" })).status, 201);
  assert.equal((await events(w, "mention")).length, 0, "a first word isn't a mention");
  assert.equal((await w.owner.post(`/api/cards/${w.card.id}/comments`, { body: "@Robo · Lena 2 over to you" })).status, 201);
  assert.equal((await events(w, "mention")).length, 0, "a longer agent name isn't this agent");
  const ev2 = await w.h.db.select().from(agentEvents).where(and(eq(agentEvents.agentId, other.json.agent.id), eq(agentEvents.type, "mention")));
  assert.equal(ev2.length, 1);
  w.h.clock.advance(1000);
  const c = await w.owner.post(`/api/cards/${w.card.id}/comments`, { body: "@Robo · Lena can you look at the refund rounding?" });
  assert.equal(c.status, 201);
  const [m] = await events(w, "mention");
  assert.equal(m?.cardId, w.card.id);
  assert.equal(m?.commentId, c.json.comment.id);
  const r = (await s.call("read_messages", { since: 0 })).out;
  assert.equal(r.mentions.length, 1);
  assert.equal(r.mentions[0].card_id, w.card.ref);
  assert.equal(r.mentions[0].from, "Lena Park");
  assert.match(r.mentions[0].text, /refund rounding/);
  await w.h.close();
});

test("an @mention in another agent's decision discussion reaches the mentioned agent", async () => {
  const w = await world();
  const s = await session(w.h, w.token);
  const b = await w.owner.post(`/api/workspaces/${w.ws}/agents`, { name: "Helper · Lena", client: "cursor" });
  const hs = await session(w.h, b.json.token);
  const q = await hs.call("ask_person", { card_id: w.card.ref, question: "Which currency first?", options: [{ label: "EUR" }, { label: "USD" }], wait_seconds: 0 });
  assert.equal(q.error, null, q.error ?? "");
  assert.equal((await w.owner.post(`/api/decisions/${q.out.decision_id}/messages`, { body: "Ask @Robo · Lena, it wrote the rates code" })).status, 201);
  const r = (await s.call("read_messages", { since: 0 })).out;
  assert.equal(r.mentions?.[0]?.decision_id, q.out.decision_id);
  assert.match(r.mentions[0].text, /rates code/);
  await w.h.close();
});

test("chat in the main chat and in a session's chat reaches the agent, for the right session", async () => {
  const w = await world();
  const s = await session(w.h, w.token);
  const main = await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Can you look at PAY-1?" });
  assert.ok(main.status < 300, JSON.stringify(main.json));
  const ev = await events(w, "chat");
  assert.equal(ev.length, 1);
  assert.equal(ev[0]!.sessionId, s.id, "main chat, no board: routed to the newest open session (1.21.3)");
  assert.ok(ev[0]!.messageId);
  const toS = await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "This one is for you", sessionId: s.id });
  assert.ok(toS.status < 300, JSON.stringify(toS.json));
  assert.equal((await events(w, "chat"))[1]?.sessionId, s.id);
  const r = (await s.call("read_messages", { since: 0 })).out;
  assert.equal(r.direct_messages.length, 2);
  await w.h.close();
});

test("a person's change on a card the session holds reaches that session", async () => {
  const w = await world();
  const s = await session(w.h, w.token);
  assert.equal((await s.call("set_working", { card_id: w.card.ref, note: "Rounding" })).error, null);
  w.h.clock.advance(1000);
  assert.equal((await w.owner.patch(`/api/cards/${w.card.id}`, { title: "Refund flow v2" })).status, 200);
  const ev = await events(w, "card.changed");
  assert.equal(ev.length, 1);
  assert.equal(ev[0]!.cardId, w.card.id);
  assert.equal(ev[0]!.sessionId, s.id);
  // set_working already moved it to Doing (Agent workflow): a person moves it on to Done
  assert.equal((await w.owner.patch(`/api/cards/${w.card.id}`, { listId: w.lists[2]!.id })).status, 200);
  assert.equal((await events(w, "card.changed")).length, 2);
  const r = (await s.call("read_messages", { since: 0, cards_since: 0 })).out;
  assert.ok(r.card_events.some((e: { event: string }) => e.event === "renamed"), JSON.stringify(r.card_events));
  // the agent's own changes never come back to it
  assert.equal((await s.call("update_card", { card_id: w.card.ref, title: "Refund flow v3" })).error, null);
  assert.equal((await events(w, "card.changed")).length, 2);
  await w.h.close();
});

test("MCP push: a stream on replica B hears an answer made on replica A, with an id, and Last-Event-ID replays", async () => {
  const w = await world();
  const s = await session(w.h, w.token);
  const rep = await w.h.replica();
  const q = await s.call("ask_person", { card_id: w.card.ref, question: "Ship the refund fix?", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
  const id = q.out.decision_id as string;
  const res = await stream(rep.app, w.token, s.sid);
  assert.equal(res.status, 200);
  const reading = readUntil(res, /"kinds":\["decision\.answered"\]/);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await w.owner.post(`/api/decisions/${id}/answer`, { option: "A" })).status, 200); // on A
  const got = await reading;
  const [ev] = await events(w, "decision.answered");
  assert.ok(ev);
  assert.match(got, new RegExp(`id: ${ev.seq}\\n`));
  assert.match(got, /"method":"notifications\/resources\/updated","params":\{"uri":"kumiban:\/\/inbox"\}/);
  assert.match(got, new RegExp(`"decision_ids":\\["${id}"\\]`));
  assert.doesNotMatch(got, /Ship the refund fix/, "ids only");
  // a reconnect with the id before it gets it again, from the database
  const again = await readUntil(await stream(rep.app, w.token, s.sid, String(ev.seq - 1)), /"kinds":\["decision\.answered"\]/);
  assert.match(again, /"kinds":\["decision\.answered"\]/);
  // a stream of another session doesn't hear this session's events
  const other = await session(w.h, w.token);
  const quiet = readUntil(await stream(rep.app, w.token, other.sid), /"kinds":\[[^\]]*"chat"/, 1500);
  await new Promise((r) => setTimeout(r, 100));
  await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Only for the first one", sessionId: s.id });
  assert.doesNotMatch(await quiet, /"kinds":\[[^\]]*"chat"/);
  await w.h.close();
});

async function join(h: H, owner: B, ws: string, email: string, role: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role })).status, 201);
  const b = browser(h, "203.0.113.9");
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.ok(j.status < 300, JSON.stringify(j.json));
  return b;
}

test("callback URL: the owner sets it; events are POSTed signed with ids only; it isn't a workspace webhook", async () => {
  const w = await world();
  const admin = await join(w.h, w.owner, w.ws, "omar@example.test", "admin");
  const url = `/api/agents/${w.agentId}/callback`;
  assert.equal((await admin.put(url, { url: "https://hooks.example.com/robo" })).status, 403, "admins don't set an agent's callback");
  assert.equal((await w.owner.put(url, { url: "http://hooks.example.com/robo" })).status, 400);
  assert.equal((await w.owner.put(url, { url: "https://10.0.0.5/robo" })).status, 400);
  const set = await w.owner.put(url, { url: "https://hooks.example.com/robo" });
  assert.equal(set.status, 201, JSON.stringify(set.json));
  const secret = set.json.secret as string;
  assert.match(secret, /^whsec_/);
  assert.equal((await w.owner.get(url)).json.callback.secret, undefined, "the secret is shown once");
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/webhooks`)).json.webhooks.length, 0);

  assert.ok((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Private plan details" })).status < 300);
  const fake = new FakeWebhooks();
  const out = await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, w.h.clock.now(), w.h.env.webhookKey);
  assert.equal(out.ok, 1);
  const sent = fake.sent[0]!;
  assert.equal(sent.url, "https://hooks.example.com/robo");
  assert.equal(sent.headers["x-kumiban-event"], "chat");
  assert.doesNotMatch(sent.body, /Private plan details/, "ids only");
  const body = JSON.parse(sent.body);
  assert.equal(body.data.agent_id, w.agentId);
  assert.ok(body.data.message_id);
  assert.ok(verifySignature(secret, sent.headers["x-kumiban-signature"]!, sent.body, Math.floor(w.h.clock.now().getTime() / 1000)));

  // the owner's Send test (sent in the request, with its result) is in test/release-1-3-3-agents.test.ts
  assert.equal((await admin.post(`${url}/test`)).status, 403);
  assert.equal((await w.owner.del(url)).status, 200);
  assert.equal((await w.owner.get(url)).json.callback, null);
  await w.h.close();
});

test("REST GET /api/v1/inbox returns the same inbox as read_messages", async () => {
  const w = await world();
  await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Hello from chat" });
  const r = await w.h.app.request("/api/v1/inbox?since=0", { headers: { authorization: `Bearer ${w.token}` } });
  assert.equal(r.status, 200);
  const j = await r.json() as { direct_messages: { text: string }[] };
  assert.equal(j.direct_messages[0]?.text, "Hello from chat");
  await w.h.close();
});
