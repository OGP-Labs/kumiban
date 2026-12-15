// SPDX-License-Identifier: FSL-1.1-MIT
// 1.10.0 (SPEC §6.2 read_messages, §6.2f inbox, §6.3 "Real-time delivery"): what reaches agents now.
// An agent's @mentions, reassign, withdraw, hand-off and proposal outcomes are agent events, read through read_messages,
// the tool-result inbox and REST /v1/inbox; an event for an ended session is heard by the agent's other sessions; a
// session bound to one board still gets @mentions on the other boards its agent sees. Database tests: CI runs them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentEvents, agentSessions, decisionMessages, decisions, notifications } from "../src/server/db/schema.ts";
import { finishRemovals, UNDO_MS } from "../src/server/removals.ts";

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
  return { rpc, call };
}
async function ok(p: Promise<Out>) { const r = await p; assert.equal(r.error, null, r.error ?? ""); return r.out; }
async function session(h: { app: H["app"] }, token: string, board: string, repo = "acme/payments") {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const hi = await ok(m.call("hello", { repo, branch: "main", board_id: board }));
  return Object.assign(m, { id: hi.session as string });
}

// Lena owns the workspace, Marek is a member; boards PAY and OPS. Robo sees both, Helper sees PAY only, Opsy OPS only.
async function world() {
  const h = await harness();
  const { b: lena, workspaceId: ws, user } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  assert.equal((await lena.post(`/api/workspaces/${ws}/invitations`, { email: "marek@example.test", role: "member" })).status, 201);
  const marek = browser(h, "203.0.113.2");
  const j = await marek.post(`/api/invitations/${linkToken(h, "marek@example.test", "invite")}/accept`, { name: "Marek Nowak", password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  const board = async (name: string, prefix: string) => {
    const id = (await lena.post(`/api/workspaces/${ws}/boards`, { name, prefix, template: "blank" })).json.board.id as string;
    const lists = (await lena.get(`/api/boards/${id}`)).json.lists as { id: string }[];
    const card = (await lena.post(`/api/lists/${lists[0]!.id}/cards`, { title: `${name} card` })).json.card as { id: string; ref: string };
    return { id, card };
  };
  const pay = await board("Payments", "PAY"), ops = await board("Operations", "OPS");
  const agent = async (name: string, boardScope?: string[]) => {
    const a = await lena.post(`/api/workspaces/${ws}/agents`, { name, client: "claude_code", ...(boardScope ? { boardScope } : {}) });
    assert.equal(a.status, 201, JSON.stringify(a.json));
    return { id: a.json.agent.id as string, token: a.json.token as string };
  };
  const robo = await agent("Robo · Lena"), helper = await agent("Helper", [pay.id]), opsy = await agent("Opsy", [ops.id]);
  return { h, lena, marek, ws, user, marekId: j.json.user.id as string, pay, ops, robo, helper, opsy };
}
type W = Awaited<ReturnType<typeof world>>;
const evs = (w: W, agentId: string, type: string) => w.h.db.select().from(agentEvents).where(and(eq(agentEvents.agentId, agentId), eq(agentEvents.type, type as never))).orderBy(agentEvents.seq);
const rest = async (w: W, token: string) => (await w.h.app.request("/api/v1/inbox", { headers: { authorization: `Bearer ${token}` } })).json() as Promise<any>;

test("an agent's card comment @mentions people and agents who see the board; agents on the card hear it", async () => {
  const w = await world();
  const s = await session(w.h, w.robo.token, "PAY");
  assert.equal((await w.lena.put(`/api/cards/${w.pay.card.id}/agents/${w.helper.id}`)).status, 200);
  const put = (await evs(w, w.helper.id, "card.changed")).length; // being put on the card is one
  w.h.clock.advance(1000);
  await ok(s.call("add_comment", { card_id: w.pay.card.ref, body: "Done. @Marek @Helper @Opsy @Robo · Lena see this" }));
  // Marek: a mention, not a plain comment
  const notes = await w.h.db.select().from(notifications).where(eq(notifications.userId, w.marekId));
  assert.deepEqual(notes.map((n) => n.type), ["mention"]);
  // Helper: mentioned and on the card (both, as for a person's comment); Opsy can't see PAY; the author hears nothing
  assert.equal((await evs(w, w.helper.id, "mention")).length, 1);
  assert.equal((await evs(w, w.helper.id, "card.changed")).length, put + 1);
  assert.equal((await evs(w, w.opsy.id, "mention")).length, 0);
  assert.equal((await w.h.db.select().from(agentEvents).where(eq(agentEvents.agentId, w.robo.id))).length, 0);
  const h = await session(w.h, w.helper.token, "PAY", "acme/helper");
  const r = await ok(h.call("read_messages", { since: 0 }));
  assert.equal(r.mentions?.length, 1, JSON.stringify(r));
  assert.equal(r.mentions[0].from, "Robo · Lena");
  assert.equal(r.mentions[0].card_id, w.pay.card.ref);
  assert.equal(r.mentions[0].board, "PAY");
  assert.equal((await rest(w, w.helper.token)).mentions?.[0]?.board, "PAY", "REST /v1/inbox has it too");
  assert.equal((await ok(mcp(w.h, w.opsy.token).call("read_messages", { since: 0 }))).mentions, undefined);
  await w.h.close();
});

test("an agent's decision comment: the person asked gets the comment; @mentioned agents get a mention", async () => {
  const w = await world();
  const s = await session(w.h, w.robo.token, "PAY");
  const id = (await ok(s.call("ask_person", { card_id: w.pay.card.ref, question: "Refund to card?", to: "Marek Nowak", wait_seconds: 0 }))).decision_id as string;
  w.h.clock.advance(1000);
  await ok(s.call("send_message", { decision_id: id, body: "More context, @Helper has the logs" }));
  const notes = await w.h.db.select().from(notifications).where(and(eq(notifications.userId, w.marekId), eq(notifications.type, "comment")));
  assert.equal(notes.length, 1);
  assert.equal((await evs(w, w.helper.id, "mention")).length, 1);
  await w.h.close();
});

test("reassign, hand-off and a withdraw that passed its Undo reach the agent as decision_updates", async () => {
  const w = await world();
  const s = await session(w.h, w.robo.token, "PAY");
  const ask = async (q: string) => (await ok(s.call("ask_person", { card_id: w.pay.card.ref, question: q, to: "Lena Park", wait_seconds: 0 }))).decision_id as string;
  const d1 = await ask("Reassign me"), d2 = await ask("Withdraw me"), d3 = await ask("Hand me"), d4 = await ask("Undo me");
  const r0 = await ok(s.call("read_messages", { since: 0 }));
  w.h.clock.advance(1000);
  assert.equal((await w.lena.patch(`/api/decisions/${d1}`, { toId: w.marekId })).status, 200);
  const [re] = await evs(w, w.robo.id, "decision.reassigned");
  assert.equal(re?.sessionId, s.id, "the session that asked");
  // a withdraw is told only once its Undo window passes; an undone one never
  const wd = await w.lena.post(`/api/decisions/${d2}/withdraw`);
  assert.equal(wd.status, 200);
  const un = await w.lena.post(`/api/decisions/${d4}/withdraw`);
  assert.equal((await w.lena.post(`/api/removals/${un.json.undo.id}/undo`)).status, 200);
  const r1 = await ok(s.call("read_messages", { since: r0.now }));
  assert.deepEqual(r1.decision_updates.map((u: any) => [u.decision_id, u.change, u.by, u.to]), [[d1, "reassigned", "Lena Park", "Marek Nowak"]]);
  assert.equal(r1.decision_updates[0].board, "PAY");
  w.h.clock.advance(UNDO_MS + 1000);
  await finishRemovals({ db: w.h.db, mailer: w.h.mailer, env: w.h.env, now: w.h.clock.now, hub: w.h.hub }, w.h.clock.now());
  assert.equal((await evs(w, w.robo.id, "decision.withdrawn")).length, 1);
  const r2 = await ok(s.call("read_messages", { since: r1.now }));
  assert.deepEqual(r2.decision_updates.map((u: any) => [u.decision_id, u.change, u.by, u.to]), [[d2, "withdrawn", "Lena Park", undefined]]);
  // hand-off: the receiving agent (agent-wide) and the giving session both hear it
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/decisions/${d3}/hand`, { agentId: w.helper.id })).status, 200);
  const [got] = await evs(w, w.helper.id, "decision.handed");
  assert.equal(got?.sessionId, null);
  const [gave] = await evs(w, w.robo.id, "decision.handed");
  assert.equal(gave?.sessionId, s.id);
  const r3 = await ok(s.call("read_messages", { since: r2.now }));
  assert.deepEqual(r3.decision_updates.map((u: any) => [u.decision_id, u.change, u.by, u.to]), [[d3, "handed", "Lena Park", "Helper"]]);
  const hr = await rest(w, w.helper.token);
  assert.deepEqual(hr.decision_updates.map((u: any) => [u.decision_id, u.change, u.to]), [[d3, "handed", "Helper"]], "REST /v1/inbox");
  await w.h.close();
});

test("a proposal's outcome is an agent event; read_messages lists it in board_proposals", async () => {
  const w = await world();
  const s = await session(w.h, w.robo.token, "PAY");
  const p = (await ok(s.call("propose_memory", { title: "Retry windows are 24 hours", type: "Fact", why: "Decided on the retry card." }))).proposal_id as string;
  const r0 = await ok(s.call("read_messages", { since: 0 }));
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/proposals/${p}/decline`, {})).status, 200);
  const [e] = await evs(w, w.robo.id, "proposal.resolved");
  assert.equal(e?.decisionId, p);
  const r1 = await ok(s.call("read_messages", { since: r0.now }));
  assert.equal(r1.board_proposals?.[0]?.proposal_id, p);
  assert.equal(r1.board_proposals[0].answer, "declined");
  await w.h.close();
});

test("the tool-result inbox carries people's decision comments and @mentions", async () => {
  const w = await world();
  const s = await session(w.h, w.robo.token, "PAY");
  const id = (await ok(s.call("ask_person", { card_id: w.pay.card.ref, question: "Card or credit?", to: "Lena Park", wait_seconds: 0 }))).decision_id as string;
  await ok(s.call("read_messages", { since: 0 }));
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/decisions/${id}/messages`, { body: "Which card network?" })).status, 201);
  assert.equal((await w.lena.post(`/api/cards/${w.pay.card.id}/comments`, { body: "@Robo · Lena look" })).status, 201);
  const out = await ok(s.call("get_card", { card_id: w.pay.card.ref }));
  assert.deepEqual(out.inbox?.decision_comments?.map((c: any) => [c.decision_id, c.from, c.text]), [[id, "Lena Park", "Which card network?"]], JSON.stringify(out.inbox));
  assert.equal(out.inbox.mentions?.[0]?.board, "PAY");
  // read_messages moves the session's mark: the inbox stops repeating them
  await ok(s.call("read_messages", { since: 0 }));
  w.h.clock.advance(1000);
  assert.equal((await ok(s.call("get_card", { card_id: w.pay.card.ref }))).inbox, undefined);
  await w.h.close();
});

test("an event for a session that has ended is heard by the agent's other sessions", async () => {
  const w = await world();
  const s1 = await session(w.h, w.robo.token, "PAY");
  await ok(s1.call("set_working", { card_id: w.pay.card.ref }));
  const s2 = await session(w.h, w.robo.token, "PAY", "acme/other");
  const r0 = await ok(s2.call("read_messages", { since: 0 }));
  // written while S1 was live: aimed at S1; S2 reads it once S1 has ended
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/cards/${w.pay.card.id}/comments`, { body: "@Robo · Lena first" })).status, 201);
  assert.equal((await evs(w, w.robo.id, "mention"))[0]?.sessionId, s1.id);
  assert.equal((await ok(s2.call("read_messages", { since: r0.now }))).mentions, undefined, "not while S1 is open");
  await w.h.db.update(agentSessions).set({ endedAt: w.h.clock.now() }).where(eq(agentSessions.id, s1.id));
  const r1 = await ok(s2.call("read_messages", { since: r0.now }));
  assert.deepEqual(r1.mentions?.map((m: any) => m.text), ["@Robo · Lena first"]);
  // written after S1 ended: agent-wide
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/cards/${w.pay.card.id}/comments`, { body: "@Robo · Lena second" })).status, 201);
  assert.equal((await evs(w, w.robo.id, "mention"))[1]?.sessionId, null);
  assert.deepEqual((await ok(s2.call("read_messages", { since: r1.now }))).mentions?.map((m: any) => m.text), ["@Robo · Lena second"]);
  await w.h.close();
});

test("a session on one board gets @mentions on the other boards its agent sees, with their board; never on boards it can't see", async () => {
  const w = await world();
  const s = await session(w.h, w.robo.token, "PAY");
  const h = await session(w.h, w.helper.token, "PAY", "acme/helper");
  const r0 = await ok(s.call("read_messages", { since: 0 })), h0 = await ok(h.call("read_messages", { since: 0 }));
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/cards/${w.ops.card.id}/comments`, { body: "@Robo · Lena and @Helper, on ops" })).status, 201);
  const r1 = await ok(s.call("read_messages", { since: r0.now }));
  assert.deepEqual(r1.mentions?.map((m: any) => [m.card_id, m.board]), [[w.ops.card.ref, "OPS"]]);
  assert.equal(r1.board, "PAY", "the session stays on its board");
  assert.equal((await evs(w, w.helper.id, "mention")).length, 0, "Helper can't see OPS");
  assert.equal((await ok(h.call("read_messages", { since: h0.now }))).mentions, undefined);
  await w.h.close();
});

/* ---------- 1.10.0 follow-up: an ended session's decisions, session hand-overs ---------- */
const decRow = async (w: W, id: string) => (await w.h.db.select().from(decisions).where(eq(decisions.id, id)))[0]!;
const lines = async (w: W, id: string) => (await w.h.db.select().from(decisionMessages).where(eq(decisionMessages.decisionId, id)).orderBy(decisionMessages.createdAt)).map((m) => m.body);
const end = (w: W, sid: string) => w.h.db.update(agentSessions).set({ endedAt: w.h.clock.now() }).where(eq(agentSessions.id, sid));
const needs = (r: any) => (r.needs_agent as any[]).map((d) => d.decision_id ?? d.id);

test("a decision whose session ended is taken by a sibling session on the same board, picked up once", async () => {
  const w = await world();
  const s1 = await session(w.h, w.robo.token, "PAY");
  const id = (await ok(s1.call("ask_person", { card_id: w.pay.card.ref, question: "Card or credit?", to: "Lena Park", wait_seconds: 0 }))).decision_id as string;
  const s2 = await session(w.h, w.robo.token, "PAY", "acme/other");
  const r0 = await ok(s2.call("read_messages", { since: 0 }));
  await end(w, s1.id);
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/decisions/${id}/answer`, { note: "Card" })).status, 200);
  // the answer reaches every session (S1 has ended): S2 is woken
  assert.equal((await evs(w, w.robo.id, "decision.answered"))[0]?.sessionId, null);
  const r1 = await ok(s2.call("read_messages", { since: r0.now }));
  assert.deepEqual(needs(r1), [id]);
  const d = await decRow(w, id);
  assert.equal(d.ownerSessionId, s2.id);
  assert.ok(d.pickedUpAt);
  const ls = await lines(w, id);
  assert.ok(ls.some((l) => l.startsWith("Adopted by Robo · Lena · acme/other")), JSON.stringify(ls));
  assert.equal(ls.filter((l) => l.startsWith("Picked up by Robo · Lena")).length, 1);
  assert.ok(ls.some((l) => l.includes("acme/other") && l.startsWith("Picked up by")));
  const notes = await w.h.db.select().from(notifications).where(and(eq(notifications.userId, w.user.id), eq(notifications.type, "reply")));
  assert.equal(notes.length, 1, "the person sees Picked up once");
  await w.h.close();
});

test("a live owner session keeps its decision; a session on another board never takes it", async () => {
  const w = await world();
  const s1 = await session(w.h, w.robo.token, "PAY");
  const id = (await ok(s1.call("ask_person", { card_id: w.pay.card.ref, question: "Card or credit?", to: "Lena Park", wait_seconds: 0 }))).decision_id as string;
  const s2 = await session(w.h, w.robo.token, "PAY", "acme/other");
  const s3 = await session(w.h, w.robo.token, "OPS", "acme/ops");
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/decisions/${id}/answer`, { note: "Card" })).status, 200);
  assert.deepEqual(needs(await ok(s2.call("read_messages", { since: 0 }))), [], "S1 is live");
  await end(w, s1.id);
  assert.deepEqual(needs(await ok(s3.call("read_messages", { since: 0, board_id: "PAY" }))), [], "S3 is on OPS");
  assert.equal((await decRow(w, id)).ownerSessionId, s1.id);
  assert.deepEqual(needs(await ok(s2.call("read_messages", { since: 0 }))), [id]);
  await w.h.close();
});

test("two sibling sessions reading at once: one takes the ended session's decision", async () => {
  const w = await world();
  const s1 = await session(w.h, w.robo.token, "PAY");
  const id = (await ok(s1.call("ask_person", { card_id: w.pay.card.ref, question: "Card or credit?", to: "Lena Park", wait_seconds: 0 }))).decision_id as string;
  const s2 = await session(w.h, w.robo.token, "PAY", "acme/two"), s3 = await session(w.h, w.robo.token, "PAY", "acme/three");
  await end(w, s1.id);
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/decisions/${id}/answer`, { note: "Card" })).status, 200);
  const [a, b] = await Promise.all([ok(s2.call("read_messages", { since: 0 })), ok(s3.call("read_messages", { since: 0 }))]);
  assert.equal(needs(a).length + needs(b).length, 1, JSON.stringify([needs(a), needs(b)]));
  const owner = (await decRow(w, id)).ownerSessionId;
  assert.equal(owner, needs(a).length ? s2.id : s3.id);
  const ls = await lines(w, id);
  assert.equal(ls.filter((l) => l.startsWith("Adopted by")).length, 1);
  assert.equal(ls.filter((l) => l.startsWith("Picked up by")).length, 1);
  await w.h.close();
});

test("a person's session hand-over and a resume write decision.handed; decision_updates names the session", async () => {
  const w = await world();
  const s1 = await session(w.h, w.robo.token, "PAY");
  const d1 = (await ok(s1.call("ask_person", { card_id: w.pay.card.ref, question: "Handed over", to: "Lena Park", wait_seconds: 0 }))).decision_id as string;
  const s2 = await session(w.h, w.robo.token, "PAY", "acme/other");
  const r0 = await ok(s2.call("read_messages", { since: 0 })), q0 = await ok(s1.call("read_messages", { since: 0 }));
  w.h.clock.advance(1000);
  const hd = await w.lena.post(`/api/workspaces/${w.ws}/chat/${w.robo.id}/sessions/${s1.id}/hand`, { sessionId: s2.id });
  assert.equal(hd.status, 200, JSON.stringify(hd.json));
  const handed = await evs(w, w.robo.id, "decision.handed");
  assert.deepEqual(handed.map((e) => e.sessionId).sort(), [s1.id, s2.id].sort(), "the receiving session and the giving one (still live)");
  const r1 = await ok(s2.call("read_messages", { since: r0.now }));
  assert.deepEqual(r1.decision_updates.map((u: any) => [u.decision_id, u.change, u.by, u.to, u.session]), [[d1, "handed", "Lena Park", "Robo · Lena", "acme/other · main"]]);
  const q1 = await ok(s1.call("read_messages", { since: q0.now }));
  assert.deepEqual(q1.decision_updates.map((u: any) => [u.decision_id, u.change, u.session]), [[d1, "handed", "acme/other · main"]]);
  // a resume: the new session hears what moved; the old one has ended, so it gets nothing
  const s3 = mcp(w.h, w.robo.token);
  await s3.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  w.h.clock.advance(1000);
  const hi = await ok(s3.call("hello", { repo: "acme/third", branch: "main", board_id: "PAY", resume_session: s2.id }));
  assert.deepEqual(hi.resumed.decisions, [d1]);
  const after = (await evs(w, w.robo.id, "decision.handed")).slice(2);
  assert.deepEqual(after.map((e) => e.sessionId), [hi.session]);
  const r3 = await ok(s3.call("read_messages", { since: r1.now }));
  assert.deepEqual(r3.decision_updates.map((u: any) => [u.decision_id, u.change, u.session]), [[d1, "handed", "acme/third · main"]]);
  await w.h.close();
});
