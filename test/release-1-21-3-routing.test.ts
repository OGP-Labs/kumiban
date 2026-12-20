// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.3 (SPEC §6.3a "Which session gets it"): a main-chat message goes to a session on its board (the one working on
// its card first), waits for the next session on that board when none is open, never goes to a session with no board
// or on another board; with no board, to the session the person last chatted with, then the newest. "To" still wins,
// and the To picker preselects by the same rule. Only the session holding a message is woken, named by what it has.
// No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { routeSession } from "../src/shared/chat-route.ts";
import type { RouteSession } from "../src/shared/chat-route.ts";
import { chatTarget } from "../src/web/ui/lib/chat-to.ts";
import { CHECKED_KINDS, inboxKinds } from "../src/server/agents/push.ts";
import { listenBanner, sessionStatus } from "../src/shared/session-status.ts";

/* ---------- the rule, pure ---------- */
const rs = (id: string, boardId: string | null, lastSeenAt: number, o: { cards?: string[]; open?: boolean } = {}): RouteSession => ({ id, boardId, cardIds: o.cards ?? [], lastSeenAt, open: o.open ?? true });

test("routing 1.21.3: a board message goes to an open session on that board, the card's first, else the newest", () => {
  const ss = [rs("pay-old", "PAY", 1), rs("pay-new", "PAY", 5), rs("pay-card", "PAY", 2, { cards: ["k1"] }), rs("ops", "OPS", 9), rs("none", null, 10)];
  assert.equal(routeSession(ss, { boardId: "PAY" }), "pay-new", "the most recently active on the board");
  assert.equal(routeSession(ss, { boardId: "PAY", cardId: "k1" }), "pay-card", "the one working on that card first");
  assert.equal(routeSession(ss, { boardId: "PAY", cardId: "k9" }), "pay-new", "a card nobody works on: the newest on the board");
});

test("routing 1.21.3: a board message never goes to a session with no board or on another board; none open: it waits", () => {
  const ss = [rs("ops", "OPS", 9), rs("none", null, 10), rs("pay-ended", "PAY", 11, { open: false })];
  assert.equal(routeSession(ss, { boardId: "PAY" }), null);
  assert.equal(routeSession(ss, { boardId: "PAY", cardId: "k1", lastChatted: "none" }), null, "not even the one last chatted with");
});

test("routing 1.21.3: a message with no board goes to the session last chatted with if open, then the newest open", () => {
  const ss = [rs("a", "PAY", 1), rs("b", null, 7), rs("c", "OPS", 3), rs("gone", "OPS", 20, { open: false })];
  assert.equal(routeSession(ss, { boardId: null, lastChatted: "a" }), "a");
  assert.equal(routeSession(ss, { boardId: null, lastChatted: "gone" }), "b", "last chatted has ended: the newest open");
  assert.equal(routeSession(ss, { boardId: null }), "b");
  assert.equal(routeSession([], { boardId: null }), null);
});

/* ---------- the To picker preselects by the same rule ---------- */
type T = { sessionId: string; boardId: string; lastSeenAt: string; cards: { cardId: string }[]; open: boolean };
const t = (sessionId: string, boardId: string, at: number, o: { cards?: string[]; open?: boolean } = {}): T => ({ sessionId, boardId, lastSeenAt: new Date(at).toISOString(), cards: (o.cards ?? []).map((cardId) => ({ cardId })), open: o.open ?? true });
const pick = (targets: T[], o: { board?: string | null; card?: string | null; last?: string | null; to?: string | null } = {}) =>
  chatTarget({ targets, known: new Map(), to: o.to ?? null, viewedBoardId: o.board ?? null, viewedCardId: o.card ?? null, lastSessionId: o.last ?? null, held: null, isOpen: (x) => x.open }).target?.sessionId ?? null;

test("chat To 1.21.3: preselects the session the message will go to", () => {
  const ts = [t("ops", "OPS", 9e3), t("pay", "PAY", 5e3), t("pay-card", "PAY", 2e3, { cards: ["k1"] })];
  assert.equal(pick(ts, { board: "PAY" }), "pay");
  assert.equal(pick(ts, { board: "PAY", card: "k1" }), "pay-card");
  assert.equal(pick(ts, { board: "DOC" }), null, "a board with no session: no To, never a session on another board");
  assert.equal(pick([...ts, t("doc-ended", "DOC", 1e3, { open: false })], { board: "DOC" }), "doc-ended", "its ended session (goes to the next session there)");
  assert.equal(pick(ts, { last: "pay-card" }), "pay-card", "no board in view: the session last chatted with");
  assert.equal(pick(ts), "ops", "else the most recently active");
  assert.equal(pick(ts, { to: "ops" }), "ops", "a session picked in To wins");
  assert.equal(pick(ts, { board: "PAY", to: "ops" }), "pay", "1.21.11: but not one on another board than the one shared");
});

/* ---------- wake label, status, hint ---------- */
test("wake 1.21.3: the kinds a session is woken for are the ones its inbox has", () => {
  assert.deepEqual(inboxKinds({ messages: [], answered: [], mentions: [], comments: [] }), []);
  assert.deepEqual(inboxKinds({ messages: [1], answered: [], mentions: [], comments: [] }), ["chat"]);
  assert.deepEqual(inboxKinds({ messages: [], answered: [1], mentions: [1], comments: [1] }), ["decision.answered", "decision.commented", "mention"]);
  for (const k of ["chat", "decision.answered", "decision.commented", "mention"]) assert.ok(CHECKED_KINDS.has(k));
  assert.ok(!CHECKED_KINDS.has("memory_updated") && !CHECKED_KINDS.has("decision.handed"), "other kinds wake as before");
});

test("status 1.21.3: a session calling tools is Working; a plugin session with its stream open is Listening", () => {
  const now = Date.parse("2026-12-08T12:00:00Z"), ago = (ms: number) => new Date(now - ms).toISOString();
  assert.equal(sessionStatus({ lastSeenAt: ago(5e3), workedAt: ago(60e3) }, now), "working");
  assert.equal(sessionStatus({ lastSeenAt: ago(5e3), streamedAt: ago(600e3), streamSeenAt: ago(10e3), push: "monitor", workedAt: ago(30e3), listenedAt: ago(120e3) }, now), "working", "a tool call newer than its last check");
  assert.equal(sessionStatus({ lastSeenAt: ago(5e3), streamedAt: ago(600e3), streamSeenAt: ago(10e3), push: "monitor" }, now), "listening");
  assert.equal(sessionStatus({ lastSeenAt: ago(5e3), streamedAt: ago(600e3), streamSeenAt: ago(10e3) }, now), "idle", "an open stream without push (no plugin) is not a check");
  // the "Not listening" hint: only for an open Claude Code session that doesn't check; a plugin session whose stream is
  // open checks, so it gets none (the chat then shows the restart hint only while its stream is closed)
  assert.equal(listenBanner("Claude Code", { status: "idle", checks: false }, "automatic"), "automatic");
  assert.equal(listenBanner("Claude Code", { status: "listening", checks: true }, "automatic"), null);
});

/* ---------- end to end: send, route, read ---------- */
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
  return { rpc, call, get sid() { return sid; } };
}
async function session(h: H, token: string, repo: string, board?: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo, ...(board ? { board_id: board } : {}) });
  assert.equal(r.error, null, r.error ?? "");
  // what is new since this session's last read
  let since = 0;
  const texts = async () => { const r = (await m.call("read_messages", { since })).out; since = r.now; return (r.direct_messages as { text: string }[]).map((x) => x.text); };
  return { rpc: m.rpc, call: m.call, sid: m.sid, id: r.out.session as string, texts };
}

test("routing 1.21.3: messages reach the right session end to end", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const board = async (name: string, prefix: string) => (await owner.post(`/api/workspaces/${ws}/boards`, { name, prefix })).json.board.id as string;
  const pay = await board("Payments", "PAY"), ops = await board("Operations", "OPS"), doc = await board("Docs", "DOC");
  const list = (await owner.get(`/api/boards/${pay}`)).json.lists[0].id as string;
  const card = (await owner.post(`/api/lists/${list}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const agentId = a.json.agent.id as string, token = a.json.token as string;
  const send = async (body: Record<string, unknown>) => assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, body)).status, 201);

  const none = await session(h, token, "someone/notes");
  const p1 = await session(h, token, "northwind/payments", "PAY");
  h.clock.advance(1e3);
  const p2 = await session(h, token, "northwind/payments-api", "PAY");
  const o1 = await session(h, token, "northwind/ops", "OPS");
  assert.equal((await p1.call("set_working", { card_id: card.ref })).error, null);

  // from the card: the session working on it, though another session on the board was active more recently
  await send({ body: "About the refund card", context: { type: "card", id: card.id } });
  assert.deepEqual(await none.texts(), [], "a session with no board never gets a board message");
  assert.deepEqual(await o1.texts(), [], "nor a session on another board");
  assert.deepEqual(await p2.texts(), []);
  assert.deepEqual(await p1.texts(), ["About the refund card"]);

  // a board with no open session: it waits, and the next session on that board gets it
  await send({ body: "Docs question", context: { type: "board", id: doc } });
  for (const s of [none, p1, p2, o1]) assert.deepEqual(await s.texts(), []);
  const d1 = await session(h, token, "northwind/docs", "DOC");
  assert.deepEqual(await d1.texts(), ["Docs question"]);

  // 1.21.11: sharing a card on PAY, an explicit To on another board is refused and reaches no one
  const refused = await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "For ops", sessionId: o1.id, context: { type: "card", id: card.id } });
  assert.equal(refused.status, 400);
  assert.equal(refused.json.error.code, "session_not_on_board");
  assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "Board, explicit", sessionId: o1.id, context: { type: "board", id: pay } })).status, 400, "sharing the board refuses too");
  for (const s of [none, p1, p2, o1, d1]) assert.deepEqual(await s.texts(), []);
  // an explicit To on the shared board wins over the routing rule (p2, though p1 works on the card)
  await send({ body: "For p2", sessionId: p2.id, context: { type: "card", id: card.id } });
  assert.deepEqual(await p1.texts(), []);
  assert.deepEqual(await p2.texts(), ["For p2"]);
  // sharing off (no context): an explicit To wins, even for a session on another board
  await send({ body: "For ops", sessionId: o1.id });
  assert.deepEqual(await p1.texts(), []);
  assert.deepEqual(await o1.texts(), ["For ops"]);

  // no board: the session the person last chatted with (o1 took the last one), not the newest (d1)
  await send({ body: "Anything else?" });
  assert.deepEqual(await d1.texts(), []);
  assert.deepEqual(await o1.texts(), ["Anything else?"]);
  // and the To picker is told which session that is
  const conv = (await owner.get(`/api/workspaces/${ws}/chat/${agentId}`)).json;
  assert.equal(conv.lastSessionId, o1.id);
  void ops;
  await h.close();
});

async function readUntil(res: Response, re: RegExp, ms: number) {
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
const stream = (h: H, token: string, sid: string) => h.app.request("/mcp", { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "text/event-stream", "mcp-session-id": sid } });

test("wake 1.21.3: only the session that gets a chat message is woken, and a waiting one wakes no one", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const doc = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Docs", prefix: "DOC" })).json.board.id as string;
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const agentId = a.json.agent.id as string, token = a.json.token as string;
  const none = await session(h, token, "someone/notes");
  const p1 = await session(h, token, "northwind/payments", "PAY");
  const s1 = await stream(h, token, p1.sid), s0 = await stream(h, token, none.sid);
  const r1 = readUntil(s1, /notifications\/message/, 3000), r0 = readUntil(s0, /notifications\/message/, 1500);
  await new Promise((ok) => setTimeout(ok, 100));
  assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "Status?", context: { type: "board", id: pay } })).status, 201);
  const got = await r1;
  assert.match(got, /"kinds":\["chat"\]/, "the session on the board is woken for a chat message");
  assert.doesNotMatch(await r0, /notifications\/message/, "the session with no board is not woken");
  assert.deepEqual(await p1.texts(), ["Status?"]);
  // a message for a board with no open session wakes no one
  const s0b = await stream(h, token, none.sid), s1b = await stream(h, token, p1.sid);
  const w0 = readUntil(s0b, /notifications\/message/, 1500), w1 = readUntil(s1b, /notifications\/message/, 1500);
  await new Promise((ok) => setTimeout(ok, 100));
  assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "Docs?", context: { type: "board", id: doc } })).status, 201);
  assert.doesNotMatch(await w0, /notifications\/message/);
  assert.doesNotMatch(await w1, /"kinds":\["chat"\]/, "the PAY session isn't woken for a DOC message");
  await h.close();
});
