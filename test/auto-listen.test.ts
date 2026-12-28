// SPDX-License-Identifier: FSL-1.1-MIT
// Agents start listening themselves (SPEC §6.2 hello `listen`, `read_messages`, §6.2a, statuses): the owner's "Listen for
// messages" setting and its routes, hello per mode, the cheap no-news check, resume_session, and the 10-minute end of
// a session whose stream closed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentSessions, decisions, sessionCards } from "../src/server/db/schema.ts";
import { streamMark } from "../src/server/agents/core.ts";
import { instructionsText, listenInstruction, listenLine, listenPrompt, wordCount } from "../src/server/agents/playbook.ts";
import type { InstructionsInput } from "../src/server/agents/playbook.ts";
import { NO_CARD_NOTE } from "../src/server/agents/decisions.ts";
import { STREAM_GONE_MS, sessionState } from "../src/server/sessions.ts";
import { connectedIdle, notListening, sessCount, startingLine } from "../src/shared/session-status.ts";

type B = ReturnType<typeof browser>;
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
    const text = String(res.content[0].text);
    return { error: res.isError ? text : null, out: res.isError ? null : JSON.parse(text), size: text.length };
  };
  return { rpc, call, get sid() { return sid; } };
}
async function session(h: H, token: string, args: Record<string, unknown> = {}) {
  const m = mcp(h, token);
  const init = await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY", ...args });
  return { ...m, init: init.json.result, hello: r, id: r.out?.session as string };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" });
  const boardId = r.json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const k1 = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  return { h, owner, ws, boardId, k1, agentId: a.json.agent.id as string, token: a.json.token as string };
}
async function admin(h: H, owner: B, ws: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email: "sam@example.test", role: "admin" })).status, 201);
  const b = browser(h);
  assert.equal((await b.post(`/api/invitations/${linkToken(h, "sam@example.test", "invite")}/accept`, { name: "Sam", password: "a long passphrase" })).status, 200);
  return b;
}

const fake = (x: Partial<InstructionsInput> = {}): InstructionsInput => ({ name: "Robo · Lena", owner: "Lena Park", boards: [{ name: "Payments", prefix: "PAY" }],
  perms: { create: true, move: true, edit: true, post: true, archive: false, lists: false }, paused: false, instructions: null, ...x });

test("pure: the listen line and hello instruction follow the mode; the instructions stay within 650 words", () => {
  const auto = instructionsText(fake()), ask = instructionsText(fake({ listen: { mode: "ask", every: 10 } })), off = instructionsText(fake({ listen: { mode: "off", every: 5 } }));
  // 1.15.9: automatic defers to hello's listen.instruction (a plugin session starts no check); ask starts one only on a yes
  assert.match(auto, /After hello, follow its listen\.instruction: with the Kumiban plugin you are woken and start no check; otherwise start the listen prompt \(a recurring check\) every 5 minutes, saying how to stop it\. Not in subagents or one-off runs\./);
  assert.doesNotMatch(auto, /unless Kumiban wakes you/);
  assert.doesNotMatch(auto, /never start a recurring check/);
  assert.match(ask, /Ask your user once, after hello, whether to start the listen prompt \(a recurring check\) every 10 minutes; only on a yes\. Not in subagents or one-off runs\./);
  assert.doesNotMatch(off, /recurring check every/);
  assert.doesNotMatch(auto, /suggest to your user once/);
  assert.match(auto, /All work goes on a card: before starting anything, find or create its card, then call set_working\./);
  assert.match(auto, /Hand subagents and other sessions the card id/);
  assert.match(auto, /If this conversation already called hello, pass that session id as resume_session\./);
  for (const t of [auto, ask, off, instructionsText(fake({ paused: true, perms: { create: true, move: true, edit: true, post: true, archive: true, lists: true } }))]) assert.ok(wordCount(t) <= 650, `${wordCount(t)} words`);
  // about where 1.3.0 left it (578 words for this agent; 561 in 1.5.0; the loop line is back in 1.5.3; +41 for the reply-to-others rule in 1.17.2; +7 for the plugin_update line in 1.25.1)
  assert.ok(wordCount(auto) <= 640, `${wordCount(auto)} words`);
  assert.equal(listenInstruction({ mode: "off", every: 5 }), null);
  assert.match(listenInstruction({ mode: "automatic", every: 2 })!, /^Start the listen prompt now \(a recurring check every 2 minutes\) and tell your user in one line how to stop it\. If hello has push_hint, pass it on once\. Subagents and one-off non-interactive runs don't\.$/);
  assert.match(listenInstruction({ mode: "automatic", every: 2 }, true)!, /^Kumiban wakes this session when something arrives/);
  assert.match(listenInstruction({ mode: "ask", every: 30 })!, /^Ask your user once whether to start a recurring check every 30 minutes \(the listen prompt\), and start it only if they say yes/);
  assert.match(listenLine({ mode: "automatic", every: 5 }), /^After hello, follow its listen\.instruction: with the Kumiban plugin you are woken and start no check/);
  assert.equal(listenLine({ mode: "off", every: 5 }), "");
  assert.match(listenPrompt(10).text, /every 10 minutes/);
  assert.match(listenPrompt(10).text, /If hello's listen says Kumiban wakes this session \(the Kumiban plugin\), don't/);
  assert.match(listenPrompt(10).description, /every 10 minutes/);
});

test("pure: a session that held a stream ends 10 minutes after its last sign of life; without one, after 2 hours", () => {
  const now = new Date("2026-12-11T12:00:00Z"), at = (ms: number) => new Date(now.getTime() - ms);
  assert.equal(sessionState({ endedAt: null, lastSeenAt: at(STREAM_GONE_MS - 1000), streamedAt: at(3600e3) }, now), "idle");
  assert.equal(sessionState({ endedAt: null, lastSeenAt: at(STREAM_GONE_MS + 1000), streamedAt: at(3600e3) }, now), "ended");
  assert.equal(sessionState({ endedAt: null, lastSeenAt: at(STREAM_GONE_MS + 1000), streamedAt: null }, now), "idle");
  assert.equal(sessionState({ endedAt: null, lastSeenAt: at(2 * 3600e3 + 1000) }, now), "ended");
});

test("pure (web): N starting, Connected · not checking messages, listening count, and why it isn't listening", () => {
  assert.equal(startingLine([{ status: "idle", hello: false }, { status: "working", hello: false }, { status: "listening" }]), "2 starting");
  assert.equal(startingLine([{ status: "listening" }]), null);
  assert.equal(connectedIdle({ status: "idle", live: true }), true);
  assert.equal(connectedIdle({ status: "idle", live: false }), false);
  assert.equal(connectedIdle({ status: "working", live: true }), false);
  assert.equal(sessCount([{ status: "listening" }, { status: "working" }, { status: "idle" }]), "3 sessions · 2 live · 1 listening");
  assert.equal(notListening([{ status: "idle" }], "off"), "Not listening · Off");
  assert.equal(notListening([{ status: "working" }], "ask"), "Not listening · Asks its user first");
  assert.equal(notListening([{ status: "idle" }], "automatic"), "Not listening · Not started");
  assert.equal(notListening([{ status: "idle" }, { status: "listening" }], "off"), null);
  assert.equal(notListening([{ status: "ended" }, { status: "idle", hello: false }], "automatic"), null);
});

test("Listen for messages: the owner reads and sets it; an admin can't; values are checked; the Agents page has it", async () => {
  const w = await world();
  const get = await w.owner.get(`/api/agents/${w.agentId}/listen`);
  assert.equal(get.status, 200);
  assert.deepEqual(get.json.listen, { mode: "automatic", everyMinutes: 5 });
  const put = await w.owner.put(`/api/agents/${w.agentId}/listen`, { mode: "ask", everyMinutes: 10 });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.deepEqual(put.json.listen, { mode: "ask", everyMinutes: 10 });
  assert.equal((await w.owner.put(`/api/agents/${w.agentId}/listen`, { everyMinutes: 7 })).status, 400);
  assert.equal((await w.owner.put(`/api/agents/${w.agentId}/listen`, { mode: "sometimes" })).status, 400);
  // only the mode changes; the interval stays
  assert.deepEqual((await w.owner.put(`/api/agents/${w.agentId}/listen`, { mode: "off" })).json.listen, { mode: "off", everyMinutes: 10 });
  const sam = await admin(w.h, w.owner, w.ws);
  assert.equal((await sam.get(`/api/agents/${w.agentId}/listen`)).status, 403);
  assert.equal((await sam.put(`/api/agents/${w.agentId}/listen`, { mode: "automatic" })).status, 403);
  const list = (await sam.get(`/api/workspaces/${w.ws}/agents`)).json.agents as { id: string; listen: unknown }[];
  assert.deepEqual(list.find((a) => a.id === w.agentId)!.listen, { mode: "off", everyMinutes: 10 });
  await w.h.close();
});

test("hello per mode: listen {mode, every_minutes, prompt, instruction}; the instructions and the listen prompt use the interval", async () => {
  const w = await world();
  const a = await session(w.h, w.token);
  assert.deepEqual({ ...a.hello.out.listen, instruction: undefined }, { mode: "automatic", every_minutes: 5, prompt: "listen", instruction: undefined });
  assert.match(a.hello.out.listen.instruction, /^Start the listen prompt now \(a recurring check every 5 minutes\)/);
  assert.match(a.init.instructions, /recurring check\) every 5 minutes/);
  await w.owner.put(`/api/agents/${w.agentId}/listen`, { mode: "ask", everyMinutes: 2 });
  const b = await session(w.h, w.token);
  assert.equal(b.hello.out.listen.mode, "ask");
  assert.equal(b.hello.out.listen.every_minutes, 2);
  assert.match(b.hello.out.listen.instruction, /^Ask your user once/);
  assert.match(b.init.instructions, /whether to start the listen prompt \(a recurring check\) every 2 minutes; only on a yes/);
  const got = await b.rpc("prompts/get", { name: "listen" });
  assert.match(got.json.result.messages[0].content.text, /every 2 minutes/);
  assert.match((await b.rpc("prompts/list")).json.result.prompts[0].description, /every 2 minutes/);
  await w.owner.put(`/api/agents/${w.agentId}/listen`, { mode: "off" });
  const c = await session(w.h, w.token);
  assert.deepEqual(c.hello.out.listen, { mode: "off", every_minutes: 2, prompt: "listen" });
  assert.doesNotMatch(c.init.instructions, /recurring check every/);
  await w.h.close();
});

test("read_messages: a no-news check is tiny; needs_agent returns each answer once per session, again after a person acts, never another session's", async () => {
  const w = await world();
  const a = await session(w.h, w.token);
  assert.equal((await a.call("set_working", { card_id: w.k1.ref })).error, null);
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const d = await a.call("ask_person", { card_id: w.k1.ref, question: `Rounding rule ${i}?`, context: "Context. ".repeat(60), options: [{ label: "Half even", recommended: true }, { label: "Half up" }], wait_seconds: 0 });
    assert.equal(d.error, null, d.error ?? "");
    ids.push(d.out.decision_id);
    assert.equal((await w.owner.post(`/api/decisions/${d.out.decision_id}/answer`, { option: "A" })).status, 200);
  }
  const first = await a.call("read_messages", {});
  assert.deepEqual(first.out.needs_agent.map((d: { decision_id: string }) => d.decision_id).sort(), [...ids].sort());
  const quiet = await a.call("read_messages", { since: first.out.now });
  assert.deepEqual(quiet.out, { now: quiet.out.now, direct_messages: [], needs_agent: [], decision_comments: [] });
  assert.ok(quiet.size < 200, `${quiet.size} bytes`);
  // even without since, an answer it already got doesn't come back
  assert.equal((await a.call("read_messages", {})).out.needs_agent.length, 0);
  // a person comments: that decision comes back, once
  w.h.clock.advance(1000);
  assert.equal((await w.owner.post(`/api/decisions/${ids[0]}/messages`, { body: "One more thing" })).status, 201);
  const again = await a.call("read_messages", { since: quiet.out.now });
  assert.deepEqual(again.out.needs_agent.map((d: { decision_id: string }) => d.decision_id), [ids[0]]);
  assert.equal((await a.call("read_messages", { since: again.out.now })).out.needs_agent.length, 0);
  // an agent-wide decision another session picked up isn't this session's to handle
  const b = await session(w.h, w.token, { branch: "other" });
  await w.h.db.update(decisions).set({ ownerSessionId: null, handledBy: { session_id: b.id, repo: "northwind/payments", branch: "other" }, returnedAt: null }).where(eq(decisions.id, ids[1]!));
  assert.equal((await a.call("read_messages", {})).out.needs_agent.length, 0);
  assert.deepEqual((await b.call("read_messages", {})).out.needs_agent.map((d: { decision_id: string }) => d.decision_id), [ids[1]]);
  await w.h.close();
});

test("read_messages notes a session that made several calls and holds no card; set_working clears it", async () => {
  const w = await world();
  const a = await session(w.h, w.token);
  assert.equal((await a.call("read_messages", {})).out.note, undefined);
  for (let i = 0; i < 3; i++) await a.call("list_my_cards");
  assert.equal((await a.call("read_messages", {})).out.note, NO_CARD_NOTE);
  assert.equal((await a.call("set_working", { card_id: w.k1.ref })).error, null);
  assert.equal((await a.call("read_messages", {})).out.note, undefined);
  await w.h.close();
});

test("resume_session: the old session ends and its cards, decisions and session chat move; anything else is refused", async () => {
  const w = await world();
  const a = await session(w.h, w.token);
  assert.equal((await a.call("set_working", { card_id: w.k1.ref })).error, null);
  const d = await a.call("ask_person", { card_id: w.k1.ref, question: "Which rule?", options: [{ label: "A" }, { label: "B" }], wait_seconds: 0 });
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/sessions/${a.id}/messages`, { body: "Still there?" })).status, 201);
  // a new conversation in the same repository and branch isn't merged with it
  const other = await session(w.h, w.token);
  assert.notEqual(other.id, a.id);
  const [held] = await w.h.db.select().from(sessionCards).where(eq(sessionCards.cardId, w.k1.id));
  assert.equal(held!.sessionId, a.id);
  // the restarted conversation names its session
  const b = await session(w.h, w.token, { resume_session: a.id });
  assert.equal(b.hello.error, null, b.hello.error ?? "");
  assert.deepEqual(b.hello.out.resumed.cards, [w.k1.ref]);
  assert.deepEqual(b.hello.out.resumed.decisions, [d.out.decision_id]);
  assert.equal(b.hello.out.resumed.from_session, a.id);
  assert.ok(b.hello.out.resumed.session_messages >= 1);
  const [old] = await w.h.db.select().from(agentSessions).where(eq(agentSessions.id, a.id));
  assert.ok(old!.endedAt);
  assert.equal(old!.closedBy, "resumed");
  assert.equal((await w.h.db.select().from(sessionCards).where(eq(sessionCards.cardId, w.k1.id)))[0]!.sessionId, b.id);
  const [dec] = await w.h.db.select().from(decisions).where(eq(decisions.id, d.out.decision_id));
  assert.equal(dec!.ownerSessionId, b.id);
  assert.deepEqual(b.hello.out.open_decisions.map((x: { id: string }) => x.id), [d.out.decision_id]);
  // the session chat message reaches the new session
  const inbox = await b.call("read_messages", {});
  assert.ok(inbox.out.direct_messages.some((m: { text: string }) => m.text === "Still there?"), JSON.stringify(inbox.out.direct_messages));
  // refusals: this session, a session of another agent, an unknown id, not an id
  const own = await b.call("hello", { repo: "northwind/payments", resume_session: b.id });
  assert.match(own.error ?? "", /this session already/);
  const ag2 = await w.owner.post(`/api/workspaces/${w.ws}/agents`, { name: "Helper", client: "claude_code" });
  const x = await session(w.h, ag2.json.token);
  assert.match((await session(w.h, w.token, { resume_session: x.id })).hello.error ?? "", /isn't a session of this agent/);
  assert.match((await session(w.h, w.token, { resume_session: "00000000-0000-4000-8000-000000000000" })).hello.error ?? "", /isn't a session of this agent/);
  assert.match((await session(w.h, w.token, { resume_session: "yesterday" })).hello.error ?? "", /earlier hello reply/);
  await w.h.close();
});

test("a session whose stream closed ends after 10 quiet minutes; its card stays; an open stream keeps it", async () => {
  const w = await world();
  const a = await session(w.h, w.token);
  assert.equal((await a.call("set_working", { card_id: w.k1.ref })).error, null);
  const agentRef = { id: w.agentId, workspaceId: w.ws };
  const status = async () => {
    const list = (await w.owner.get(`/api/workspaces/${w.ws}/agents`)).json.agents as { id: string; sessions: { id: string; status: string; live: boolean }[] }[];
    return list.find((x) => x.id === w.agentId)!.sessions.find((s) => s.id === a.id)!;
  };
  const deps = { db: w.h.db, now: w.h.clock.now } as Parameters<typeof streamMark>[0];
  await streamMark(deps, agentRef, a.sid, true); // the stream opens
  // pings every 25 s (touchSession) keep it fresh for 20 minutes
  for (let i = 0; i < 48; i++) { w.h.clock.advance(25e3); await w.h.db.update(agentSessions).set({ lastSeenAt: w.h.clock.now() }).where(and(eq(agentSessions.id, a.id))); }
  assert.equal((await status()).status, "idle");
  assert.equal((await status()).live, true); // "Connected · not checking messages"
  await streamMark(deps, agentRef, a.sid, false); // the stream closes
  w.h.clock.advance(9 * 60e3);
  assert.equal((await status()).status, "idle");
  w.h.clock.advance(2 * 60e3);
  assert.equal((await status()).status, "ended");
  // its card stays with it until a resume or a person's hand-off
  assert.equal((await w.h.db.select().from(sessionCards).where(eq(sessionCards.cardId, w.k1.id)))[0]!.sessionId, a.id);
  await w.h.close();
});
