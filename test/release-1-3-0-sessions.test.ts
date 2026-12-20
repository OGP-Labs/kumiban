// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0 (SPEC §3 "Agents and sessions", §6.2a, §6.3a): session chats, session ownership of decisions and cards,
// the person's hand-off between sessions, and the Listening status across replicas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { decisions, sessionCards } from "../src/server/db/schema.ts";
import { canResume, holdRefusal } from "../src/server/agents/core.ts";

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
  // the client closes the session (MCP DELETE)
  const end = async () => { await h.app.request("/mcp", { method: "DELETE", headers: { authorization: `Bearer ${token}`, "mcp-session-id": sid } }); };
  return { rpc, call, end };
}
async function session(h: H, token: string, branch: string, repo = "northwind/payments") {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo, branch, board_id: "PAY" });
  assert.equal(r.error, null, r.error ?? "");
  return { ...m, id: r.out.session as string };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" });
  const boardId = r.json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const k1 = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  const k2 = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Retry worker" })).json.card as { id: string; ref: string };
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const agentId = a.json.agent.id as string;
  const base = `/api/workspaces/${ws}/chat/${agentId}`;
  return { h, owner, ws, user, boardId, k1, k2, agentId, token: a.json.token as string, base };
}
const texts = (r: { out: { direct_messages: { text: string }[] } }) => r.out.direct_messages.map((x) => x.text);

test("pure: the refusal names the holder; a resume needs the same repository and board", () => {
  assert.equal(holdRefusal("PAY-142", "Claude Code · Marek", "Payments v2"), "PAY-142 is being worked on by Claude Code · Marek · Payments v2. Ask a person to hand it over, or pick another card.");
  assert.match(holdRefusal("PAY-142", "Claude Code · Marek", "Payments v2", true), /a session that has ended\. Ask a person to hand it over/);
  assert.equal(canResume({ repo: "acme/pay", boardId: "b1" }, { repo: "acme/pay", boardId: "b1" }, "b1"), true);
  assert.equal(canResume({ repo: "acme/pay", boardId: null }, { repo: "acme/pay", boardId: "b1" }, "b1"), true);
  assert.equal(canResume({ repo: "acme/web", boardId: "b1" }, { repo: "acme/pay", boardId: "b1" }, "b1"), false);
  assert.equal(canResume({ repo: "acme/pay", boardId: "b2" }, { repo: "acme/pay", boardId: "b1" }, "b1"), false);
  assert.equal(canResume({ repo: null, boardId: "b1" }, { repo: null, boardId: "b1" }, "b1"), false);
});

test("session chat: only that session gets its messages, marked thread session; replies stay there; the main chat doesn't show them", async () => {
  const w = await world();
  const s1 = await session(w.h, w.token, "main");
  const s2 = await session(w.h, w.token, "fix-refunds");
  const sent = await w.owner.post(`${w.base}/sessions/${s1.id}/messages`, { body: "Only for you" });
  assert.equal(sent.status, 201, JSON.stringify(sent.json));
  assert.deepEqual(texts(await s2.call("read_messages", {})), [], "another session never gets it");
  const got = await s1.call("read_messages", {});
  assert.deepEqual(texts(got), ["Only for you"]);
  assert.equal(got.out.direct_messages[0].thread, "session");
  // another session can't answer it, even with its id
  assert.match((await s2.call("send_message", { body: "me?", reply_to: got.out.direct_messages[0].id })).error!, /another session's chat/);
  w.h.clock.advance(1000); // the reply comes after the read
  const rep = await s1.call("send_message", { body: "On it", reply_to: got.out.direct_messages[0].id });
  assert.equal(rep.error, null, rep.error ?? "");
  assert.equal(rep.out.chat, "session");
  // the thread holds both; the main chat neither
  const th = (await w.owner.get(`${w.base}/sessions/${s1.id}`)).json;
  assert.deepEqual(th.messages.map((m: { body: string }) => m.body), ["Only for you", "On it"]);
  assert.equal(th.readOnly, false);
  assert.equal(th.session.status, "working", "it replied after reading: the newer call wins");
  assert.ok(!(await w.owner.get(w.base)).json.messages.some((m: { body: string }) => m.body === "Only for you" || m.body === "On it"));
  // the conversation list shows the session chat under the agent
  const row = (await w.owner.get(`/api/workspaces/${w.ws}/chat`)).json.agents.find((a: { id: string }) => a.id === w.agentId);
  assert.deepEqual(row.threads.map((t: { sessionId: string }) => t.sessionId), [s1.id]);
  // 1.22.9: the agent's row is its main chat: no preview or unread from the session chat, which has its own row and
  // count; the list total counts the session reply once
  assert.equal(row.last, null, "the main chat has no messages, so no preview");
  assert.equal(row.unread, 0);
  assert.equal(row.threads[0].unread, 1);
  assert.equal(row.threads[0].title, null, "1.22.9: no task and no card: no title (the row shows board and repository)");
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/chat`)).json.unread, 1);
  // still never re-offered to s2 once s1 ends
  await s1.end();
  assert.deepEqual(texts(await s2.call("read_messages", {})), []);
  await w.h.close();
});

test("main chat: To an ended session falls back to the board; an ended session's chat is read-only (409)", async () => {
  const w = await world();
  const s1 = await session(w.h, w.token, "main");
  const s2 = await session(w.h, w.token, "fix-refunds");
  await s1.end();
  assert.equal((await w.owner.post(w.base + "/messages", { body: "Anyone?", sessionId: s1.id, boardId: w.boardId })).status, 201);
  assert.deepEqual(texts(await s2.call("read_messages", {})), ["Anyone?"]);
  const r = await w.owner.post(`${w.base}/sessions/${s1.id}/messages`, { body: "Still there?" });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "session_ended");
  const th = (await w.owner.get(`${w.base}/sessions/${s1.id}`)).json;
  assert.equal(th.readOnly, true);
  assert.equal(th.session.status, "ended");
  assert.equal(th.session.closedBy, "client");
  // a session of another agent isn't this agent's: 404
  const other = await w.owner.post(`/api/workspaces/${w.ws}/agents`, { name: "Codex · Ana", client: "claude_code" });
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/chat/${other.json.agent.id}/sessions/${s2.id}`)).status, 404);
  // a session on a private board the person can't see: 404 (its repository and task would show), as on the Agents page
  const sec = await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private" });
  assert.equal(sec.status, 201, JSON.stringify(sec.json));
  const hidden = mcp(w.h, w.token);
  await hidden.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const hs = await hidden.call("hello", { repo: "northwind/secret", branch: "main", board_id: "SEC" });
  assert.equal(hs.error, null, hs.error ?? "");
  const marek = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  assert.equal((await marek.b.get(`${w.base}/sessions/${hs.out.session}`)).status, 404);
  assert.equal((await marek.b.post(`${w.base}/sessions/${hs.out.session}/messages`, { body: "hi" })).status, 404);
  assert.equal((await w.owner.get(`${w.base}/sessions/${hs.out.session}`)).status, 200);
  await w.h.close();
});

test("card holds: another open session's set_working is refused; a session holds several cards", async () => {
  const w = await world();
  const s1 = await session(w.h, w.token, "main");
  const s2 = await session(w.h, w.token, "fix-refunds");
  assert.equal((await s1.call("set_working", { card_id: w.k1.ref, note: "tests" })).error, null);
  const two = await s1.call("set_working", { card_id: w.k2.ref });
  assert.deepEqual(two.out.holding, [w.k1.ref, w.k2.ref]);
  const no = await s2.call("set_working", { card_id: w.k1.ref });
  assert.equal(no.error, `${w.k1.ref} is being worked on by Claude Code · Ana · Payments. Ask a person to hand it over, or pick another card.`);
  // idle still holds it
  w.h.clock.advance(30 * 60e3);
  await s2.call("get_card", { card_id: w.k1.ref });
  assert.match((await s2.call("set_working", { card_id: w.k1.ref })).error!, /is being worked on by/);
  // the Agents page: the session's cards, status and hint
  const ag = (await w.owner.get(`/api/workspaces/${w.ws}/agents`)).json.agents.find((a: { id: string }) => a.id === w.agentId);
  const row = ag.sessions.find((s: { id: string }) => s.id === s1.id);
  assert.deepEqual(row.cards.map((k: { ref: string }) => k.ref), [w.k1.ref, w.k2.ref]);
  assert.equal(row.status, "idle");
  assert.equal(row.hint, "It reads this when it next checks");
  assert.equal(typeof row.live, "boolean", "live stays until the UI switches to status");
  // the card says who holds it
  const ca = (await w.owner.get(`/api/cards/${w.k1.id}/agents`)).json;
  assert.equal(ca.holder.sessionId, s1.id);
  assert.deepEqual(ca.holder.also, [w.k2.ref]);
  // set_working with no card lets them all go
  await s1.call("set_working", {});
  assert.equal((await w.h.db.select().from(sessionCards).where(eq(sessionCards.sessionId, s1.id))).length, 0);
  assert.equal((await s2.call("set_working", { card_id: w.k1.ref })).error, null);
  await w.h.close();
});

test("decisions: owned by the asking session; a new session on the same board and repository resumes the card and takes them", async () => {
  const w = await world();
  const s1 = await session(w.h, w.token, "main");
  await s1.call("set_working", { card_id: w.k1.ref });
  const q = await s1.call("ask_person", { card_id: w.k1.ref, question: "Retry cap?", wait_seconds: 0 });
  const id = q.out.decision_id as string;
  const [d0] = await w.h.db.select().from(decisions).where(eq(decisions.id, id));
  assert.equal(d0!.ownerSessionId, s1.id);
  const s2 = await session(w.h, w.token, "other-branch");
  // not in another session's hello or read_messages, and it can't act on it
  const r2 = await s2.call("read_messages", {});
  assert.ok(!JSON.stringify(r2.out.waiting_on_people).includes(id));
  assert.match((await s2.call("update_decision", { decision_id: id, status: "withdrawn" })).error!, /belongs to another session/);
  await s1.end();
  // a session in another repository can't resume it: only a person hands it over
  const elsewhere = await session(w.h, w.token, "main", "northwind/web");
  assert.match((await elsewhere.call("set_working", { card_id: w.k1.ref })).error!, /a session that has ended\. Ask a person to hand it over/);
  // the same board and repository: resumed, with the decision
  const res = await s2.call("set_working", { card_id: w.k1.ref });
  assert.equal(res.error, null, res.error ?? "");
  assert.deepEqual(res.out.resumed.decisions, [id]);
  const [d1] = await w.h.db.select().from(decisions).where(eq(decisions.id, id));
  assert.equal(d1!.ownerSessionId, s2.id);
  assert.ok(JSON.stringify((await s2.call("read_messages", {})).out.waiting_on_people).includes(id));
  assert.equal((await s2.call("send_message", { decision_id: id, body: "Picked up." })).error, null);
  const th = (await w.owner.get(`/api/decisions/${id}`)).json.decision;
  assert.ok(th.messages.some((m: { body: string }) => /^Resumed by Claude Code · Ana in northwind\/payments · other-branch/.test(m.body)));
  await w.h.close();
});

test("hand to another session: the agent's owner or an admin only; decisions, cards and unread session-chat messages move", async () => {
  const w = await world();
  const s1 = await session(w.h, w.token, "main");
  const s2 = await session(w.h, w.token, "fix-refunds");
  await s1.call("set_working", { card_id: w.k1.ref });
  const q = await s1.call("ask_person", { card_id: w.k1.ref, question: "Retry cap?", wait_seconds: 0 });
  assert.equal((await w.owner.post(`${w.base}/sessions/${s1.id}/messages`, { body: "Are you there?" })).status, 201);
  await s1.end();
  const hand = (b: B) => b.post(`${w.base}/sessions/${s1.id}/hand`, { sessionId: s2.id });
  // a member who doesn't own the agent: 403; a guest who can't see the agent: 404
  const marek = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  assert.equal((await hand(marek.b)).status, 403);
  const other = await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Other", prefix: "OTH" });
  const gus = await join(w.h, w.owner, w.ws, "gus@example.test", "guest", other.json.board.id);
  assert.equal((await hand(gus.b)).status, 404);
  // the targets are the agent's other open sessions
  const t = (await w.owner.get(`${w.base}/sessions/${s1.id}/hand-targets`)).json;
  assert.deepEqual(t.sessions.map((x: { id: string }) => x.id), [s2.id]);
  assert.equal((await w.owner.post(`${w.base}/sessions/${s1.id}/hand`, { sessionId: s1.id })).status, 400);
  const ok = await hand(w.owner);
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.deepEqual([ok.json.decisions, ok.json.cards, ok.json.messages], [1, 1, 1]);
  // s2 has them now: the decision, the card and the message, in its own chat
  const r = await s2.call("read_messages", {});
  assert.ok(JSON.stringify(r.out.waiting_on_people).includes(q.out.decision_id));
  assert.deepEqual(texts(r), ["Are you there?"]);
  assert.equal(r.out.direct_messages[0].thread, "session");
  assert.equal((await s2.call("set_working", { card_id: w.k1.ref })).error, null);
  const th = (await w.owner.get(`/api/decisions/${q.out.decision_id}`)).json.decision;
  assert.ok(th.messages.some((m: { body: string }) => /^Handed to Claude Code · Ana · northwind\/payments · fix-refunds by /.test(m.body)));
  // no email or Slack for a session hand-off: no takeover notification
  const n = (await w.owner.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications as { text: string }[];
  assert.ok(!n.some((x) => /: Picked up by /.test(x.text)));
  await w.h.close();
});

test("Listening is the session's listened_at, so another replica sees it (no per-process state)", async () => {
  const w = await world();
  const s1 = await session(w.h, w.token, "main");
  const rep = await w.h.replica();
  const onB = browser({ ...w.h, app: rep.app });
  onB.cookie = w.owner.cookie;
  const agentOnB = async () => (await onB.get(`/api/workspaces/${w.ws}/agents`)).json.agents.find((a: { id: string }) => a.id === w.agentId);
  await s1.call("read_messages", {});
  w.h.clock.advance(60e3);
  let ag = await agentOnB();
  assert.equal(ag.listening, true);
  assert.equal(ag.sessions[0].status, "listening");
  assert.equal(ag.sessions[0].hint, "Replies within 5 minutes");
  // a later tool call: Working (the newer call wins)
  await s1.call("get_card", { card_id: w.k1.ref });
  ag = await agentOnB();
  assert.equal(ag.sessions[0].status, "working");
  assert.equal(ag.listening, false);
  // quiet past both windows: Idle
  w.h.clock.advance(6 * 60e3);
  assert.equal((await agentOnB()).sessions[0].status, "idle");
  await w.h.close();
});

// a new session's first read_messages (no since) gets only what is new: a main-chat message another session of the
// agent already took and answered is not offered again; one it took and left unanswered still is (§6.2a)
test("main chat: a message another session took and answered is not replayed to a new session's first read", async () => {
  const w = await world();
  const s1 = await session(w.h, w.token, "main");
  assert.equal((await w.owner.post(w.base + "/messages", { body: "what are you waiting for?", boardId: w.boardId })).status, 201);
  const got = await s1.call("read_messages", {});
  assert.deepEqual(texts(got), ["what are you waiting for?"]);
  w.h.clock.advance(1000);
  assert.equal((await s1.call("send_message", { body: "On it", reply_to: got.out.direct_messages[0].id })).error, null);
  // the same session reading again from the start still sees what it took
  assert.deepEqual(texts(await s1.call("read_messages", {})), ["what are you waiting for?"]);
  w.h.clock.advance(86400e3);
  const s2 = await session(w.h, w.token, "next");
  assert.deepEqual(texts(await s2.call("read_messages", {})), [], "answered by a live session: not s2's");
  await s1.end();
  const s3 = await session(w.h, w.token, "later");
  assert.deepEqual(texts(await s3.call("read_messages", {})), [], "answered by an ended session: not replayed");
  assert.deepEqual(texts(await s2.call("read_messages", {})), []);
  // the agent answered first (no read): the message is read, so no later session gets it either
  assert.equal((await w.owner.post(w.base + "/messages", { body: "and this?", boardId: w.boardId })).status, 201);
  w.h.clock.advance(1000);
  assert.equal((await s3.call("send_message", { body: "Yes, that too" })).error, null);
  await s3.end();
  const s4 = await session(w.h, w.token, "last");
  assert.deepEqual(texts(await s4.call("read_messages", {})), []);
  // taken but never answered before its session ended: the next session still gets it
  assert.equal((await w.owner.post(w.base + "/messages", { body: "still there?", boardId: w.boardId })).status, 201);
  assert.deepEqual(texts(await s4.call("read_messages", {})), ["still there?"]);
  await s4.end();
  const s5 = await session(w.h, w.token, "after");
  assert.deepEqual(texts(await s5.call("read_messages", {})), ["still there?"]);
  await w.h.close();
});
