// SPDX-License-Identifier: FSL-1.1-MIT
// Golden deliveries (1.9.0): for each thing that notifies, the exact rows it writes today in
// notifications (type, person, text), agent_events (type, agent, session) and webhook_deliveries (event, endpoint), and
// the live events it emits. The notification engine (src/server/events.ts) must keep every row the same; a change in
// who hears what is a behaviour change, not a refactor. Each case starts from a fresh world.
import { test } from "node:test";
import assert from "node:assert/strict";
import { notInArray } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentEvents, agentSessions, events, notifications, slackChannels, slackInstallations, slackPosts, slackWorkspaces, webhookDeliveries, webhooks } from "../src/server/db/schema.ts";
import { SLACK_EVENTS } from "../src/server/slack-channels.ts";
import { CHANNEL } from "../src/server/db/index.ts";
import type { LiveEvent } from "../src/server/live.ts";
import { sweepUnpicked, UNPICKED_MS } from "../src/server/pickup.ts";
import { finishRemovals, UNDO_MS } from "../src/server/removals.ts";
import type { Hub } from "../src/server/realtime.ts";
import { WEBHOOK_EVENTS } from "../src/server/webhooks.ts";
import { GOLDEN } from "./notification-table.ts";
import { sweepDueDates } from "../src/server/due-dates.ts";

type B = ReturnType<typeof browser>;
type Out = { error: string | null; out: any };

function mcp(h: H, token: string) {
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
async function okHttp(p: Promise<{ status: number; json: any }>) { const r = await p; assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.json)}`); return r.json; }

// the world: Ana owns the workspace, Marek is a member on the card; agent One (Ana's) has a session holding the card and
// a callback URL; agent Two (Ana's) sees the board, no session; one workspace webhook takes every event offered
// (1.10.1: including decision.reassigned, .withdrawn, .handed and card.assigned)
async function world() {
  const h = await harness();
  const { b: ana, workspaceId: ws, user } = await setUp(h);
  const inv = await ana.post(`/api/workspaces/${ws}/invitations`, { email: "marek@example.test", role: "member" });
  assert.equal(inv.status, 201);
  const marek = browser(h, "203.0.113.2");
  const j = await marek.post(`/api/invitations/${linkToken(h, "marek@example.test", "invite")}/accept`, { name: "Marek Nowak", password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  const marekId = j.json.user.id as string;
  const boardId = (await okHttp(ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" }))).board.id as string;
  const lists = (await okHttp(ana.get(`/api/boards/${boardId}`))).lists as { id: string; name: string }[];
  const cardId = (await okHttp(ana.post(`/api/lists/${lists[0]!.id}/cards`, { title: "Refund flow" }))).card.id as string;
  await okHttp(ana.put(`/api/cards/${cardId}/people/${marekId}`));
  const one = await okHttp(ana.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code", boardScope: [boardId] }));
  const two = await okHttp(ana.post(`/api/workspaces/${ws}/agents`, { name: "Codex Helper", client: "codex", boardScope: [boardId] }));
  await okHttp(ana.post(`/api/workspaces/${ws}/webhooks`, { url: "https://hooks.example.test/in", events: WEBHOOK_EVENTS }));
  await okHttp(ana.put(`/api/agents/${one.agent.id}/callback`, { url: "https://agent.example.test/cb" }));
  // 1.12.0: the workspace's Slack connection and one workspace-wide channel taking every event a channel can take
  const [inst] = await h.db.insert(slackInstallations).values({ teamId: "T0GOLDEN", teamName: "Golden", botTokenEnc: "sealed" }).returning();
  await h.db.insert(slackWorkspaces).values({ workspaceId: ws, installationId: inst!.id });
  await h.db.insert(slackChannels).values({ workspaceId: ws, boardId: null, channelId: "C0GOLDEN", channelName: "golden", events: SLACK_EVENTS });
  const m1 = mcp(h, one.token);
  await m1.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const hi = await ok(m1.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" }));
  await ok(m1.call("set_working", { card_id: "PAY-1", note: "on it" }));
  const m2 = mcp(h, two.token);
  h.clock.advance(60e3); // the callback's 30 s window is open at the start of every case
  return { h, ana, marek, ws, user, marekId, boardId, lists, cardId, one: { id: one.agent.id as string, ...m1, session: hi.session as string }, two: { id: two.agent.id as string, ...m2 } };
}
type W = Awaited<ReturnType<typeof world>>;

// every row the action wrote, in words: names instead of ids, sorted (order within one change is not pinned)
async function delta(w: W, act: () => Promise<unknown>) {
  const db = w.h.db, hub = w.h.hub as Hub;
  const [n0, e0, d0, s0] = await Promise.all([db.select({ id: notifications.id }).from(notifications), db.select({ id: agentEvents.id }).from(agentEvents), db.select({ id: webhookDeliveries.id }).from(webhookDeliveries), db.select({ id: slackPosts.id }).from(slackPosts)]);
  const live: LiveEvent[] = [];
  let done!: () => void;
  const end = new Promise<void>((r) => { done = r; });
  const sub = (_id: string, e: LiveEvent) => { if (e.ws === "__end") done(); else live.push(e); };
  hub.subs.add(sub);
  await act();
  await db.execute(`select pg_notify('${CHANNEL}', '{"ws":"__end"}')`);
  await end;
  hub.subs.delete(sub);
  const not = (ids: { id: string }[], col: typeof notifications.id | typeof agentEvents.id | typeof webhookDeliveries.id | typeof slackPosts.id) => (ids.length ? notInArray(col, ids.map((x) => x.id)) : undefined);
  const [ns, es, ds, hooks, sess, ps] = await Promise.all([
    db.select().from(notifications).where(not(n0, notifications.id)), db.select().from(agentEvents).where(not(e0, agentEvents.id)),
    db.select().from(webhookDeliveries).where(not(d0, webhookDeliveries.id)), db.select().from(webhooks), db.select().from(agentSessions),
    db.select().from(slackPosts).where(not(s0, slackPosts.id)),
  ]);
  const who = (id: string | null | undefined) => (id === w.user.id ? "Ana" : id === w.marekId ? "Marek" : id === w.one.id ? "One" : id === w.two.id ? "Two" : id ? (sess.some((s) => s.id === id) ? (id === w.one.session ? "S1" : "S?") : "?") : "-");
  const users = (u?: string[]) => (u ? `>${u.map(who).sort().join(",") || "none"}` : "");
  return {
    people: ns.map((n) => `${n.type} ${who(n.userId)}: ${n.text}`).sort(),
    agents: es.map((e) => `${e.type} ${who(e.agentId)} ${e.sessionId ? who(e.sessionId) : "agent-wide"}`).sort(),
    webhooks: ds.map((d) => `${d.event} ${hooks.find((x) => x.id === d.webhookId)?.agentId ? "callback" : "workspace"}`).sort(),
    slack: ps.map((p) => `${p.event} channel`).sort(),
    live: live.map((e) => [e.type, e.agent ? who(e.agent) : "", users(e.users), e.event ?? "", e.status ?? "", e.session !== undefined ? (e.session ? who(e.session) : "agent-wide") : ""].filter(Boolean).join(" ")).sort(),
  };
}
type Expect = Awaited<ReturnType<typeof delta>>;

const ask = (w: W, o: Record<string, unknown> = {}) => ok(w.one.call("ask_person", { question: "Ship the refund?", card_id: "PAY-1", to: "Ana", wait_seconds: 0, ...o }));
const answer = (w: W, id: string, b: B = w.ana) => okHttp(b.post(`/api/decisions/${id}/answer`, { note: "Yes, ship it" }));

interface Case { name: string; prep?: (w: W) => Promise<Record<string, any>>; act: (w: W, p: Record<string, any>) => Promise<unknown> }
const decided = async (w: W, o: Record<string, unknown> = {}) => ({ dec: (await ask(w, o)).decision_id as string });
const answered = async (w: W) => { const { dec } = await decided(w); await answer(w, dec); return { dec }; };
// the board made private first, with Marek a member, so everyone in the world still sees it
const privately = (prep: (w: W) => Promise<Record<string, any>>) => async (w: W) => {
  await okHttp(w.ana.patch(`/api/boards/${w.boardId}`, { visibility: "private" }));
  await okHttp(w.ana.put(`/api/boards/${w.boardId}/members/${w.marekId}`));
  return prep(w);
};
const cases: Case[] = [
  /* ---------- decisions ---------- */
  { name: "ask_person on a card", act: (w) => ask(w) },
  { name: "ask_person on a board, no card", act: (w) => ask(w, { card_id: undefined, board_id: "PAY" }) },
  { name: "a person answers", prep: decided, act: (w, p) => answer(w, p.dec) },
  { name: "a person comments on a decision, @mentioning agent Two", prep: decided, act: (w, p) => okHttp(w.marek.post(`/api/decisions/${p.dec}/messages`, { body: "Over to @Codex Helper for this" })) },
  { name: "a person comments on a decision, @mentioning Ana and the asking agent", prep: decided, act: (w, p) => okHttp(w.marek.post(`/api/decisions/${p.dec}/messages`, { body: "@Ana and @Claude Code · Ana, see this" })) },
  { name: "the asking agent comments on its decision, @mentioning Marek", prep: decided, act: (w, p) => ok(w.one.call("send_message", { decision_id: p.dec, body: "Also @Marek please check" })) },
  { name: "a person reassigns a decision", prep: decided, act: (w, p) => okHttp(w.ana.patch(`/api/decisions/${p.dec}`, { toId: w.marekId })) },
  { name: "a person reopens a decision", prep: answered, act: (w, p) => okHttp(w.marek.post(`/api/decisions/${p.dec}/reopen`)) },
  { name: "the agent reopens its decision", prep: answered, act: (w, p) => ok(w.one.call("update_decision", { decision_id: p.dec, status: "open" })) },
  { name: "a person withdraws a decision", prep: decided, act: (w, p) => okHttp(w.ana.post(`/api/decisions/${p.dec}/withdraw`)) },
  { name: "a person's withdraw passes its Undo window", prep: async (w) => { const p = await decided(w); await okHttp(w.ana.post(`/api/decisions/${p.dec}/withdraw`)); return p; }, act: (w) => { w.h.clock.advance(UNDO_MS); return finishRemovals({ db: w.h.db, mailer: w.h.mailer, env: w.h.env, now: w.h.clock.now, hub: w.h.hub }, w.h.clock.now()); } },
  { name: "the agent withdraws its decision", prep: decided, act: (w, p) => ok(w.one.call("update_decision", { decision_id: p.dec, status: "withdrawn" })) },
  { name: "the agent closes its decision with a note", prep: decided, act: (w, p) => ok(w.one.call("update_decision", { decision_id: p.dec, status: "resolved", note: "Done another way" })) },
  { name: "a person archives a decision", prep: decided, act: (w, p) => okHttp(w.ana.post(`/api/decisions/${p.dec}/archive`, { archived: true })) },
  /* ---------- card comments ---------- */
  { name: "a person comments on a card, @mentioning Ana and both agents", act: (w) => okHttp(w.marek.post(`/api/cards/${w.cardId}/comments`, { body: "@Ana @Claude Code · Ana @Codex Helper look" })) },
  { name: "a person comments on a card, no mentions", act: (w) => okHttp(w.marek.post(`/api/cards/${w.cardId}/comments`, { body: "Looks fine" })) },
  { name: "an agent comments on a card, @mentioning Marek and agent Two", act: (w) => ok(w.one.call("add_comment", { card_id: "PAY-1", body: "Done. @Marek @Codex Helper FYI" })) },
  { name: "an agent comments on a card agent Two is on", prep: async (w) => { await okHttp(w.ana.put(`/api/cards/${w.cardId}/agents/${w.two.id}`)); return {}; }, act: (w) => ok(w.one.call("add_comment", { card_id: "PAY-1", body: "Done" })) },
  /* ---------- card changes ---------- */
  { name: "a person makes Marek the card's owner, with an open agent decision on it", prep: decided, act: (w) => okHttp(w.ana.patch(`/api/cards/${w.cardId}`, { ownerId: w.marekId })) },
  { name: "a person moves a card", act: (w) => okHttp(w.ana.patch(`/api/cards/${w.cardId}`, { listId: w.lists[1]!.id })) },
  { name: "a person renames a card", act: (w) => okHttp(w.ana.patch(`/api/cards/${w.cardId}`, { title: "Refund flow v2" })) },
  { name: "a person adds Ana to a card", act: (w) => okHttp(w.marek.put(`/api/cards/${w.cardId}/people/${w.user.id}`)) },
  { name: "an agent creates a card owned by Marek", act: (w) => ok(w.one.call("create_card", { title: "Payout report", owner: "Marek Nowak" })) },
  { name: "an agent makes Marek owner and moves the card", prep: decided, act: (w) => ok(w.one.call("update_card", { card_id: "PAY-1", owner: "Marek Nowak", move_to_list: w.lists[1]!.name })) },
  { name: "an agent adds Ana to a card", act: (w) => ok(w.one.call("update_card", { card_id: "PAY-1", add_people: ["Ana Ruiz"] })) },
  { name: "a person puts agent Two on the card", act: (w) => okHttp(w.ana.put(`/api/cards/${w.cardId}/agents/${w.two.id}`)) },
  { name: "a person takes agent One off the card", act: (w) => okHttp(w.ana.del(`/api/cards/${w.cardId}/agents/${w.one.id}`)) },
  { name: "a person releases the card's hold", act: (w) => okHttp(w.ana.del(`/api/cards/${w.cardId}/hold`)) },
  /* ---------- chat ---------- */
  { name: "a person chats to an agent", act: (w) => okHttp(w.ana.post(`/api/workspaces/${w.ws}/chat/${w.one.id}/messages`, { body: "Status?" })) },
  { name: "an agent replies in chat", prep: async (w) => ({ m: (await okHttp(w.ana.post(`/api/workspaces/${w.ws}/chat/${w.one.id}/messages`, { body: "Status?" }))).message.id }), act: (w, p) => ok(w.one.call("send_message", { body: "Halfway there", reply_to: p.m })) },
  /* ---------- proposals and memory ---------- */
  { name: "an agent proposes a board", act: (w) => ok(w.one.call("propose_board", { name: "Northwind API", prefix: "NW" })) },
  { name: "an agent proposes a memory entry", act: (w) => ok(w.one.call("propose_memory", { title: "Retry windows are 24 hours", type: "Fact", why: "Decided on the retry card." })) },
  { name: "a person declines a board proposal", prep: async (w) => ({ p: (await ok(w.one.call("propose_board", { name: "Northwind API", prefix: "NW" }))).proposal_id }), act: (w, p) => okHttp(w.ana.post(`/api/proposals/${p.p}/decline`, {})) },
  { name: "a person declines a memory proposal", prep: async (w) => ({ p: (await ok(w.one.call("propose_memory", { title: "Retry windows are 24 hours", type: "Fact", why: "x" }))).proposal_id }), act: (w, p) => okHttp(w.ana.post(`/api/proposals/${p.p}/decline`, {})) },
  { name: "a person adds a workspace memory entry", act: (w) => okHttp(w.ana.post(`/api/workspaces/${w.ws}/memory`, { title: "Use UTC in logs", type: "rule", why: "Shared", scope: "workspace" })) },
  { name: "a person adds a board memory entry", act: (w) => okHttp(w.ana.post(`/api/workspaces/${w.ws}/memory`, { title: "Use UTC in logs", type: "rule", why: "Shared", scope: "board", boardId: w.boardId })) },
  /* ---------- pickup and hand-off ---------- */
  { name: "the agent picks up an answer", prep: answered, act: (w) => ok(w.one.call("read_messages", {})) },
  { name: "the agent picks up a chat message", prep: async (w) => { await okHttp(w.ana.post(`/api/workspaces/${w.ws}/chat/${w.one.id}/messages`, { body: "Status?" })); return {}; }, act: (w) => ok(w.one.call("read_messages", {})) },
  { name: "nobody picks up an answer or a chat message in 15 minutes", prep: async (w) => { const p = await answered(w); await okHttp(w.marek.post(`/api/workspaces/${w.ws}/chat/${w.one.id}/messages`, { body: "Ping" })); return p; }, act: (w) => { w.h.clock.advance(UNPICKED_MS + 60e3); return sweepUnpicked(w.h.db, w.h.clock.now()); } },
  { name: "a person hands a decision to agent Two", prep: decided, act: (w, p) => okHttp(w.ana.post(`/api/decisions/${p.dec}/hand`, { agentId: w.two.id })) },
  /* ---------- private boards never produce webhook events (1.10.1) ---------- */
  { name: "on a private board: a person reassigns a decision", prep: privately(decided), act: (w, p) => okHttp(w.ana.patch(`/api/decisions/${p.dec}`, { toId: w.marekId })) },
  { name: "on a private board: a person's withdraw passes its Undo window", prep: privately(async (w) => { const p = await decided(w); await okHttp(w.ana.post(`/api/decisions/${p.dec}/withdraw`)); return p; }), act: (w) => { w.h.clock.advance(UNDO_MS); return finishRemovals({ db: w.h.db, mailer: w.h.mailer, env: w.h.env, now: w.h.clock.now, hub: w.h.hub }, w.h.clock.now()); } },
  { name: "on a private board: a person hands a decision to agent Two", prep: privately(decided), act: (w, p) => okHttp(w.ana.post(`/api/decisions/${p.dec}/hand`, { agentId: w.two.id })) },
  { name: "on a private board: a person makes Marek the card's owner", prep: privately(async () => ({})), act: (w) => okHttp(w.ana.patch(`/api/cards/${w.cardId}`, { ownerId: w.marekId })) },
  /* ---------- 1.12.0: spending limit and due dates ---------- */
  { name: "an agent hits its spending limit", act: (w) => ok(w.one.call("report_limit", {})) },
  { name: "a card's due date is tomorrow", prep: async (w) => { await okHttp(w.ana.patch(`/api/cards/${w.cardId}`, { dueDate: "2026-12-09" })); return {}; }, act: (w) => sweepDueDates(w.h.db, w.h.clock.now()) },
  { name: "a card's due date passed", prep: async (w) => { await okHttp(w.ana.patch(`/api/cards/${w.cardId}`, { dueDate: "2026-12-07" })); return {}; }, act: (w) => sweepDueDates(w.h.db, w.h.clock.now()) },
];

for (const c of cases) {
  test(`golden: ${c.name}`, async () => {
    const w = await world();
    const p = c.prep ? await c.prep(w) : {};
    w.h.clock.advance(60e3);
    const got = await delta(w, () => c.act(w, p));
    const row = GOLDEN[c.name];
    if (process.env.GOLDEN_PRINT || !row) console.log(`GOLDEN ${JSON.stringify({ name: c.name, got })}`);
    assert.ok(row, "every case has its row in test/notification-table.ts");
    const { event: _event, ...rest } = row;
    const want: Expect = rest;
    assert.deepEqual(got, want);
  });
}


// the table and the cases are the same list, in the same order (SPEC.md's table follows it)
test("golden: every row of the notification table is a case", () => {
  assert.deepEqual(Object.keys(GOLDEN), cases.map((c) => c.name));
});

// every delivery above goes through the outbox: one event per thing that happened, delivered in the same transaction
test("golden: the outbox has the events, routed when written", async () => {
  const w = await world();
  const before = (await w.h.db.select({ id: events.id }).from(events)).length;
  await ask(w);
  const rows = (await w.h.db.select().from(events).orderBy(events.seq)).slice(before);
  assert.deepEqual(rows.map((r) => (r.type === "activity" ? `activity ${(r.payload as { activity: string }).activity}` : r.type)), ["activity decision_asked", "decision.asked"]);
  assert.ok(rows.every((r) => r.routedAt && r.workspaceId === w.ws && r.actorType === "agent" && r.actorId === w.one.id));
});
