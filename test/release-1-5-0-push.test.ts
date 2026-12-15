// SPDX-License-Identifier: FSL-1.1-MIT
// 1.5.0 push first (SPEC §6.2 hello, §6.2f, §6.3 "Real-time delivery" and Callback URL): hello's push flag, no
// listen_required, one wake per 30 s window on MCP streams and agent callbacks (card.changed alone never wakes), 60
// callback POSTs an hour with nothing dropped, and the instructions within 600 words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, asc, eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentEvents, agentSessions, webhookDeliveries } from "../src/server/db/schema.ts";
import { agentEvent, flushCallbacks, CALLBACK_PER_HOUR } from "../src/server/agent-inbox.ts";
import { WakeCoalescer, pushStatsLine, wakeOf } from "../src/server/agents/push.ts";
import type { Wake } from "../src/server/agents/push.ts";
import { instructionsText, listenInstruction, wordCount } from "../src/server/agents/playbook.ts";
import type { InstructionsInput } from "../src/server/agents/playbook.ts";
import { sessionChecks, sessionStatus } from "../src/server/sessions.ts";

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
  return { rpc, call };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  assert.equal((await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).status, 201);
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Lena", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  return { h, owner, ws, user, agentId: a.json.agent.id as string, token: a.json.token as string };
}
async function session(w: Awaited<ReturnType<typeof world>>, client: string, args: Record<string, unknown> = {}) {
  const m = mcp(w.h, w.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: client } });
  const hello = await m.call("hello", { repo: "acme/payments", board_id: "PAY", ...args });
  return { ...m, hello };
}

test("hello push: stored on the session, carried over by resume_session, refused when not channel or monitor", async () => {
  const w = await world();
  const bad = await session(w, "claude-code", { push: "carrier-pigeon" });
  assert.match(bad.hello.error ?? "", /push/);
  const a = await session(w, "claude-code", { push: "channel" });
  assert.equal(a.hello.error, null, a.hello.error ?? "");
  assert.equal(a.hello.out.listen.push, "channel");
  assert.match(a.hello.out.listen.instruction, /^Kumiban wakes this session/);
  assert.equal(a.hello.out.push_hint, undefined, "a pushed session needs no hint");
  const id = a.hello.out.session as string;
  const [row] = await w.h.db.select().from(agentSessions).where(eq(agentSessions.id, id));
  assert.equal(row!.push, "channel");
  // a restart without push: the resumed session's push carries over
  const b = await session(w, "claude-code", { resume_session: id });
  assert.equal(b.hello.out.listen.push, "channel");
  const [rb] = await w.h.db.select().from(agentSessions).where(eq(agentSessions.id, b.hello.out.session as string));
  assert.equal(rb!.push, "channel");
  // no listen_required on a push session's tool results (nor on any other since 1.5.0)
  assert.equal((await b.call("list_my_cards", {})).out.listen_required, undefined);
  await w.h.close();
});

test("hello push_hint: once, on a Claude Code session's first hello without push, while listening is automatic", async () => {
  const w = await world();
  const a = await session(w, "claude-code");
  assert.match(a.hello.out.push_hint, /^For real-time updates instead of the recurring check, install the Kumiban plugin for Claude Code \(one more install step\)/);
  assert.match(a.hello.out.push_hint, /docs\/connect-your-agent\.md#push$/);
  assert.match(a.hello.out.listen.instruction, /^Start the listen prompt now/);
  assert.equal((await a.call("hello", { repo: "acme/payments", board_id: "PAY" })).out.push_hint, undefined, "one time");
  assert.equal((await session(w, "codex")).hello.out.push_hint, undefined, "other clients get no hint");
  assert.equal((await w.owner.put(`/api/agents/${w.agentId}/listen`, { mode: "off" })).status, 200);
  assert.equal((await session(w, "claude-code")).hello.out.push_hint, undefined);
  await w.h.close();
});

test("a push session checks (Listening) while its MCP stream is open, not after it closes", () => {
  const now = new Date("2026-12-12T10:00:00Z"), ago = (ms: number) => new Date(now.getTime() - ms);
  const base = { endedAt: null, lastSeenAt: ago(5e3), streamedAt: ago(600e3), listenedAt: null, workedAt: null };
  assert.equal(sessionChecks({ ...base, push: "monitor", streamSeenAt: ago(20e3) }, now, 5), true);
  assert.equal(sessionStatus({ ...base, push: "monitor", streamSeenAt: ago(20e3) }, now, 5), "listening");
  assert.equal(sessionChecks({ ...base, push: "monitor", streamSeenAt: null }, now, 5), false, "stream closed");
  assert.equal(sessionChecks({ ...base, push: "monitor", streamSeenAt: ago(120e3) }, now, 5), false, "no ping for 2 minutes");
  assert.equal(sessionChecks({ ...base, push: null, streamSeenAt: ago(20e3) }, now, 5), false, "a stream without push isn't checking");
  assert.equal(sessionStatus({ ...base, push: "channel", streamSeenAt: ago(20e3), workedAt: ago(10e3) }, now, 5), "working");
});

function fakeTimers() {
  let t = 0;
  const timers: { at: number; fn: () => void; on: boolean }[] = [];
  return {
    now: () => t,
    later: (fn: () => void, ms: number) => { const x = { at: t + ms, fn, on: true }; timers.push(x); return () => { x.on = false; }; },
    advance(ms: number) { t += ms; for (const x of timers) if (x.on && x.at <= t) { x.on = false; x.fn(); } },
  };
}

test("coalescing: 10 events within 30 s make 2 wakes, the second at the window's end with the latest seq", () => {
  const ft = fakeTimers(), out: Wake[] = [];
  const c = new WakeCoalescer({ now: ft.now, later: ft.later, send: (w) => out.push(w) });
  for (let i = 1; i <= 10; i++) { c.add({ seq: i, event: i % 2 ? "chat" : "decision.answered", decision: i % 2 ? null : `d${i}` }); ft.advance(2e3); }
  assert.equal(out.length, 1, "the first goes at once, the rest are held");
  assert.deepEqual(out[0], { event: "wake", seq: 1, count: 1, kinds: ["chat"], hint: "Call read_messages." });
  ft.advance(30e3);
  assert.equal(out.length, 2);
  assert.equal(out[1]!.seq, 10);
  assert.equal(out[1]!.count, 9);
  assert.deepEqual(out[1]!.kinds, ["decision.answered", "chat"]);
  assert.deepEqual(out[1]!.decision_ids, ["d2", "d4", "d6", "d8", "d10"]);
  ft.advance(120e3);
  assert.equal(out.length, 2, "nothing more without events");
});

test("coalescing: card.changed alone never wakes; it rides with the next wake", () => {
  const ft = fakeTimers(), out: Wake[] = [];
  const c = new WakeCoalescer({ now: ft.now, later: ft.later, send: (w) => out.push(w) });
  c.add({ seq: 1, event: "card.changed", card: "k1" });
  c.add({ seq: 2, event: "card.changed", card: "k2" });
  ft.advance(300e3);
  assert.equal(out.length, 0);
  c.add({ seq: 3, event: "mention", card: "k1" });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { event: "wake", seq: 3, count: 3, kinds: ["card.changed", "mention"], card_ids: ["k1", "k2"], hint: "Call read_messages." });
  // a replay flushes now; card.changed alone in it still doesn't
  c.add({ seq: 4, event: "card.changed", card: "k3" });
  c.flushNow();
  assert.equal(out.length, 1);
  assert.match(wakeOf([{ event: "memory_updated", seq: 9 }]).hint, /list_memories/);
  assert.match(pushStatsLine(new Date()) ?? "", /"msg":"agent push stats"/);
  assert.equal(pushStatsLine(new Date()), null, "nothing changed: no line");
});

test("callback URL: one POST per 30 s window with every event, card.changed rides along, 60 an hour, nothing dropped", async () => {
  const w = await world();
  assert.equal((await w.owner.put(`/api/agents/${w.agentId}/callback`, { url: "https://hooks.example.com/robo" })).status, 201);
  const ev = (type: "mention" | "card.changed" | "chat") => agentEvent(w.h.db, { ws: w.ws, agentId: w.agentId, type, actor: { type: "user", id: w.user.id }, now: w.h.clock.now() });
  const rows = () => w.h.db.select().from(webhookDeliveries).where(and(eq(webhookDeliveries.workspaceId, w.ws))).orderBy(asc(webhookDeliveries.createdAt));
  const evsOf = (r: { payload: Record<string, unknown> }) => (r.payload.data as { events: { seq: number; event: string }[] }).events;

  await ev("card.changed");
  assert.equal((await rows()).length, 0, "card.changed alone sends nothing");
  const first = await ev("mention");
  let rs = await rows();
  assert.equal(rs.length, 1, "the first waking event goes at once");
  assert.deepEqual(evsOf(rs[0]!).map((e) => e.event), ["card.changed", "mention"]);
  assert.equal((rs[0]!.payload.data as { seq: number }).seq, first!.seq, "the latest event's fields stay at the top");
  for (let i = 0; i < 9; i++) { w.h.clock.advance(2e3); await ev(i === 4 ? "card.changed" : "chat"); }
  assert.equal((await rows()).length, 1, "held inside the window");
  assert.equal(await flushCallbacks(w.h.db, w.h.clock.now()), 0, "the sweep waits for the window too");
  w.h.clock.advance(15e3);
  assert.equal(await flushCallbacks(w.h.db, w.h.clock.now()), 1);
  rs = await rows();
  assert.equal(rs.length, 2);
  assert.equal(evsOf(rs[1]!).length, 9, "one POST with all nine");
  const item = evsOf(rs[1]!)[0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(item).sort(), ["event", "event_id", "seq", "session_id"], "ids only");

  // the hourly limit: fill it, then events wait for the next allowed POST
  for (let i = rs.length; i < CALLBACK_PER_HOUR; i++) { w.h.clock.advance(31e3); await ev("chat"); }
  assert.equal((await rows()).length, CALLBACK_PER_HOUR);
  w.h.clock.advance(31e3);
  await ev("chat"); await ev("mention");
  assert.equal((await rows()).length, CALLBACK_PER_HOUR, "over the limit: held");
  w.h.clock.advance(60e3);
  assert.equal(await flushCallbacks(w.h.db, w.h.clock.now()), 0);
  // an hour after the first POST, one slot frees: both held events go together
  w.h.clock.advance(3600e3 - (31e3 * (CALLBACK_PER_HOUR - 2) + 2e3 * 9 + 15e3 + 31e3 + 60e3) + 1e3);
  assert.equal(await flushCallbacks(w.h.db, w.h.clock.now()), 1);
  rs = await rows();
  assert.deepEqual(evsOf(rs[rs.length - 1]!).map((e) => e.event), ["chat", "mention"]);
  // nothing dropped: every waking event appears in exactly one POST
  const seqs = rs.flatMap((r) => evsOf(r).map((e) => e.seq));
  assert.equal(new Set(seqs).size, seqs.length);
  assert.equal(seqs.length, 2 + 9 + (CALLBACK_PER_HOUR - 2) + 2);
  // an event no POST took yet (its transaction committed late) goes in the next one: events are claimed row by row
  const lateAt = new Date(w.h.clock.now().getTime() - 5e3);
  const [late] = await w.h.db.insert(agentEvents).values({ workspaceId: w.ws, agentId: w.agentId, type: "chat", actorType: "user", actorId: w.user.id, createdAt: lateAt }).returning();
  w.h.clock.advance(3600e3);
  assert.equal(await flushCallbacks(w.h.db, w.h.clock.now()), 1);
  rs = await rows();
  assert.deepEqual(evsOf(rs[rs.length - 1]!).map((e) => e.seq), [late!.seq]);
  await w.h.close();
});

const fake = (x: Partial<InstructionsInput> = {}): InstructionsInput => ({ name: "Robo · Lena", owner: "Lena Park", boards: [{ name: "Payments", prefix: "PAY" }],
  perms: { create: true, move: true, edit: true, post: true, archive: true, lists: true }, paused: true, instructions: null, ...x });
test("instructions: how you hear things, within 600 words in every mode", () => {
  for (const mode of ["automatic", "ask", "off"] as const) {
    const t = instructionsText(fake({ listen: { mode, every: 30 } }));
    assert.ok(wordCount(t) <= 600, `${mode}: ${wordCount(t)} words`);
    assert.match(t, /How you hear things: Kumiban wakes you, your recurring check finds it, or tool results carry inbox; then call read_messages\./);
    assert.match(t, /Wait with read_messages \{wait: 50\} only on a decision\. Acknowledge/);
  }
  assert.equal(listenInstruction({ mode: "off", every: 5 }, true), null);
});
