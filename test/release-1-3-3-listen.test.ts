// SPDX-License-Identifier: FSL-1.1-MIT
// 1.3.3 (SPEC §6.2, §11g items 1-3): one "checks" signal, the inbox on every tool result, listen_required, and
// sessions of one agent on two boards keeping their decisions apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { browser, harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { decisions } from "../src/server/db/schema.ts";
import { sessionChecks, sessionStatus } from "../src/server/sessions.ts";
import { STATUS_HINT, statusHint } from "../src/shared/session-status.ts";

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
  const end = async () => { await h.app.request("/mcp", { method: "DELETE", headers: { authorization: `Bearer ${token}`, "mcp-session-id": sid } }); };
  return { rpc, call, end };
}
async function session(h: H, token: string, board: string, repo: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo, branch: "main", board_id: board });
  assert.equal(r.error, null, r.error ?? "");
  return { ...m, id: r.out.session as string, hello: r.out };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const mk = async (name: string, prefix: string) => {
    const id = (await owner.post(`/api/workspaces/${ws}/boards`, { name, prefix })).json.board.id as string;
    const full = (await owner.get(`/api/boards/${id}`)).json;
    const card = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: `${name} task` })).json.card as { id: string; ref: string };
    return { id, card };
  };
  const one = await mk("Payments", "PAY"), two = await mk("Website", "WEB");
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const agentId = a.json.agent.id as string;
  return { h, owner, ws, one, two, agentId, token: a.json.token as string, base: `/api/workspaces/${ws}/chat/${agentId}` };
}

test("pure: checks within the agent's interval plus a minute, Working included; the Listening hint names the interval", () => {
  const now = new Date("2026-12-11T12:00:00Z"), ago = (ms: number) => new Date(now.getTime() - ms);
  const s = (listened: number | null, worked: number | null) => ({ endedAt: null, lastSeenAt: ago(Math.min(listened ?? 1e9, worked ?? 1e9)), listenedAt: listened === null ? null : ago(listened), workedAt: worked === null ? null : ago(worked) });
  // checked 5 minutes ago, busy since: Working, and it still checks
  assert.equal(sessionStatus(s(5 * 60e3, 60e3), now, 5), "working");
  assert.equal(sessionChecks(s(5 * 60e3, 60e3), now, 5), true);
  assert.equal(sessionChecks(s(6 * 60e3 + 1, 60e3), now, 5), false);
  // a 10-minute interval: 8 minutes since the last check is still on time
  assert.equal(sessionChecks(s(8 * 60e3, null), now, 10), true);
  assert.equal(sessionStatus(s(8 * 60e3, null), now, 10), "listening");
  assert.equal(sessionStatus(s(8 * 60e3, null), now, 5), "idle");
  assert.equal(sessionChecks(s(null, 60e3), now, 5), false);
  assert.equal(sessionChecks({ ...s(60e3, null), endedAt: now }, now, 5), false);
  assert.equal(statusHint("listening", 5), "Replies within 5 minutes");
  assert.equal(statusHint("listening", 30), "Replies within 30 minutes");
  assert.equal(statusHint("listening", null), "Replies at its next check");
  assert.equal(STATUS_HINT.listening, "Replies at its next check");
  assert.equal(statusHint("working", 5), STATUS_HINT.working);
});

test("two boards: a board-1 session reads none of board 2's decisions and changes nothing; hello on board 2 adopts them once their session ended", async () => {
  const w = await world();
  const s1 = await session(w.h, w.token, "PAY", "northwind/payments");
  const s2 = await session(w.h, w.token, "WEB", "northwind/web");
  const q = await s2.call("ask_person", { card_id: w.two.card.ref, question: "Which hero image?", options: [{ label: "Photo", recommended: true }, { label: "Illustration" }], wait_seconds: 0 });
  assert.equal(q.error, null, q.error ?? "");
  const id = q.out.decision_id as string;
  assert.equal((await w.owner.post(`/api/decisions/${id}/answer`, { option: "A" })).status, 200);
  // board 1: nothing in read_messages, nothing in a tool result's inbox, and the decision is untouched
  const r1 = await s1.call("read_messages", {});
  assert.equal(r1.error, null, r1.error ?? "");
  assert.deepEqual(r1.out.needs_agent, []);
  assert.ok(!JSON.stringify(r1.out).includes(id));
  assert.ok(!JSON.stringify((await s1.call("list_my_cards", {})).out?.inbox ?? {}).includes(id));
  const [d0] = await w.h.db.select().from(decisions).where(eq(decisions.id, id));
  assert.equal(d0!.pickedUpAt, null);
  assert.equal(d0!.ownerSessionId, s2.id);
  assert.equal(d0!.returnedAt, null);
  // board 2's session ends; a new session's hello on board 1 doesn't take it, one on board 2 does
  await s2.end();
  const other = await session(w.h, w.token, "PAY", "northwind/payments");
  assert.ok(!JSON.stringify(other.hello).includes(id));
  const s3 = await session(w.h, w.token, "WEB", "northwind/web");
  assert.ok(s3.hello.picked_up?.decisions?.includes(id), JSON.stringify(s3.hello.picked_up));
  const [d1] = await w.h.db.select().from(decisions).where(eq(decisions.id, id));
  assert.equal(d1!.ownerSessionId, s3.id);
  assert.ok(d1!.pickedUpAt);
  const th = (await w.owner.get(`/api/decisions/${id}`)).json.decision;
  assert.ok(th.messages.some((m: { body: string }) => /^Adopted by Claude Code · Ana · northwind\/web · main \(its session had ended\)/.test(m.body)), JSON.stringify(th.messages.map((m: { body: string }) => m.body)));
  assert.deepEqual((await s3.call("read_messages", {})).out.needs_agent.map((d: { decision_id: string }) => d.decision_id), [id]);
  await w.h.close();
});

test("inbox: a non-read tool call delivers a chat message once and points at an answered decision until it is read; read_messages doesn't repeat the message", async () => {
  const w = await world();
  const s = await session(w.h, w.token, "PAY", "northwind/payments");
  const r0 = await s.call("read_messages", {});
  assert.equal((await w.owner.post(`${w.base}/messages`, { body: "Can you check the refunds?" })).status, 201);
  const first = await s.call("list_my_cards", {});
  assert.equal(first.error, null, first.error ?? "");
  assert.deepEqual(first.out.inbox.direct_messages.map((m: { text: string }) => m.text), ["Can you check the refunds?"]);
  assert.ok(first.out.inbox.direct_messages[0].id && first.out.inbox.direct_messages[0].from && first.out.inbox.direct_messages[0].at);
  assert.equal(first.out.inbox.hint, "Answer with send_message reply_to; call read_messages for the full context");
  assert.equal((await s.call("list_my_cards", {})).out.inbox, undefined);
  assert.deepEqual((await s.call("read_messages", { since: r0.out.now })).out.direct_messages, []);
  // the person's message shows it was picked up by this session
  const conv = (await w.owner.get(w.base)).json;
  assert.match(conv.messages.find((m: { body: string }) => m.body === "Can you check the refunds?").pickedUp, /^Picked up by Claude Code · Ana/);
  // an answered decision of its own: pointed at, with its label, until the agent reads the answer; the pointer is not
  // a pickup (no "Picked up" line, no note) until read_messages hands the answer over
  const q = await s.call("ask_person", { card_id: w.one.card.ref, question: "Retry cap?", options: [{ label: "Three", recommended: true }, { label: "Five" }], wait_seconds: 0 });
  assert.equal((await w.owner.post(`/api/decisions/${q.out.decision_id}/answer`, { option: "A" })).status, 200);
  const got = await s.call("list_my_cards", {});
  assert.deepEqual(got.out.inbox.decisions.map((d: { decision_id: string; answer_label: string }) => [d.decision_id, d.answer_label]), [[q.out.decision_id, "Three"]]);
  assert.equal((await s.call("list_my_cards", {})).out.inbox.decisions.length, 1);
  const [unread] = await w.h.db.select().from(decisions).where(eq(decisions.id, q.out.decision_id));
  assert.equal(unread!.pickedUpAt, null);
  assert.deepEqual((await s.call("read_messages", {})).out.needs_agent.map((d: { decision_id: string }) => d.decision_id), [q.out.decision_id]);
  assert.equal((await s.call("list_my_cards", {})).out.inbox, undefined);
  const th = (await w.owner.get(`/api/decisions/${q.out.decision_id}`)).json.decision;
  assert.equal(th.messages.filter((m: { body: string }) => /^Picked up by/.test(m.body)).length, 1);
  await w.h.close();
});

test("listen_required: 1.5.0 never sends it, in any mode", async () => {
  const w = await world();
  const s = await session(w.h, w.token, "PAY", "northwind/payments");
  assert.equal(s.hello.listen_required, undefined);
  const a = await s.call("list_my_cards", {});
  assert.equal(a.out.listen_required, undefined);
  assert.equal((await s.call("read_messages", {})).out.listen_required, undefined);
  assert.equal((await s.call("list_my_cards", {})).out.listen_required, undefined);
  // Off: never
  assert.equal((await w.owner.put(`/api/agents/${w.agentId}/listen`, { mode: "off" })).status, 200);
  const t = await session(w.h, w.token, "PAY", "northwind/payments");
  assert.equal((await t.call("list_my_cards", {})).out.listen_required, undefined);
  await w.h.close();
});

test("the Agents page and chat carry checks and the interval: a Working session that checks stays green", async () => {
  const w = await world();
  assert.equal((await w.owner.put(`/api/agents/${w.agentId}/listen`, { everyMinutes: 10 })).status, 200);
  const s = await session(w.h, w.token, "PAY", "northwind/payments");
  const list = async () => (await w.owner.get(`/api/workspaces/${w.ws}/agents`)).json.agents.find((x: { id: string }) => x.id === w.agentId);
  let a = await list();
  assert.equal(a.checks, false);
  assert.equal(a.sessions[0].checks, false);
  assert.equal((await w.owner.get(w.base)).json.agent.state, "connected");
  await s.call("read_messages", {});
  w.h.clock.advance(7 * 60e3);
  await s.call("list_my_cards", {});
  a = await list();
  assert.equal(a.sessions[0].status, "working");
  assert.equal(a.sessions[0].checks, true);
  assert.equal(a.checks, true);
  assert.deepEqual(a.listen, { mode: "automatic", everyMinutes: 10 });
  const chat = (await w.owner.get(w.base)).json;
  assert.equal(chat.agent.state, "online");
  assert.equal(chat.targets[0].checks, true);
  w.h.clock.advance(5 * 60e3);
  a = await list();
  assert.equal(a.sessions[0].checks, false);
  await s.call("read_messages", {});
  a = await list();
  assert.equal(a.sessions[0].status, "listening");
  assert.equal(a.sessions[0].hint, "Replies within 10 minutes");
  await w.h.close();
});

test("a client without a session id starts a new session once its old one has ended", async () => {
  const w = await world();
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await w.h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${w.token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    return JSON.parse((await r.json()).result.content[0].text);
  };
  const a = await call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  w.h.clock.advance(3 * 3600e3);
  const b = await call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  assert.notEqual(a.session, b.session);
  void browser;
  await w.h.close();
});

test("pure (web): session rows, counts and the chat banner follow checks and the owner's mode", async () => {
  const { listenSub, listenCount, listenBanner, LISTEN_BANNER, connectedIdle } = await import("../src/shared/session-status.ts");
  const now = "2026-12-11T12:00:00Z", six = "2026-12-11T11:54:00Z";
  const L = { mode: "automatic" as const, everyMinutes: 5 };
  assert.deepEqual(listenSub({ status: "working", checks: true }, L, now), { text: "now · checks every 5 min", not: null });
  assert.deepEqual(listenSub({ status: "idle", lastSeenAt: six, live: true }, L, now), { text: "last seen 6 min ago", not: null });
  assert.deepEqual(listenSub({ status: "working", checks: false }, { mode: "off", everyMinutes: 5 }, now).not?.word, "Not listening · Off");
  assert.match(listenSub({ status: "idle", lastSeenAt: six }, { mode: "ask", everyMinutes: 5 }, now).not!.tip, /asks the person running it once/);
  assert.equal(listenSub({ status: "idle", lastSeenAt: six }, L, now).not!.word, "Not listening · Not started");
  assert.equal(listenSub({ status: "ended", lastSeenAt: six }, L, now).text, "last seen 6 min ago");
  assert.equal(listenCount([{ status: "working", checks: true }, { status: "listening", checks: true }, { status: "idle" }]), "3 sessions · 2 live · 2 listening");
  assert.equal(listenCount([{ status: "working" }, { status: "idle" }]), "2 sessions · 1 live · not listening");
  assert.equal(listenCount([{ status: "ended" }]), "1 session · 0 live");
  assert.equal(connectedIdle({ status: "idle", live: true, checks: true }), false);
  // the banner: Claude Code only, open, not checking (Working that checks gets none)
  assert.equal(listenBanner("Claude Code", { status: "working", checks: true }, "automatic"), null);
  assert.equal(listenBanner("Claude Code", { status: "ended" }, "off"), null);
  assert.equal(listenBanner("Cursor", { status: "idle" }, "off"), null);
  assert.equal(listenBanner("Claude Code", { status: "working", checks: false }, "off"), "off");
  assert.equal(listenBanner("Claude Code", { status: "idle" }, "ask"), "ask");
  assert.equal(listenBanner("Claude Code", { status: "idle" }, null), "automatic");
  assert.equal(LISTEN_BANNER.off.lead, "Listening is off for this agent, so replies wait for its next turn.");
});

test("one answer, one pickup note: reading one answer with get_decision doesn't pick up another through the inbox", async () => {
  const w = await world();
  const s = await session(w.h, w.token, "PAY", "northwind/payments");
  const ask = async (question: string) => (await s.call("ask_person", { card_id: w.one.card.ref, question, options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 })).out.decision_id as string;
  const a = await ask("Ship it?"), b = await ask("Which bank?");
  for (const id of [a, b]) assert.equal((await w.owner.post(`/api/decisions/${id}/answer`, { option: "A" })).status, 200);
  const r = await s.call("get_decision", { decision_id: a });
  assert.equal(r.error, null, r.error ?? "");
  // the inbox points at b only (a was just read), and marks nothing
  assert.deepEqual(r.out.inbox.decisions.map((d: { decision_id: string }) => d.decision_id), [b]);
  await s.call("get_decision", { decision_id: a });
  const picked = async (id: string) => (await w.owner.get(`/api/decisions/${id}`)).json.decision.messages.filter((m: { body: string }) => /^Picked up by/.test(m.body)).length;
  assert.equal(await picked(a), 1);
  assert.equal(await picked(b), 0);
  const [db] = await w.h.db.select().from(decisions).where(eq(decisions.id, b));
  assert.equal(db!.pickedUpAt, null);
  const notes = (await w.owner.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications as { text: string }[];
  assert.equal(notes.filter((n) => /^Picked up by/.test(n.text)).length, 1);
  await w.h.close();
});
