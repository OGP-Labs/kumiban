// SPDX-License-Identifier: FSL-1.1-MIT
// 1.24.2 (SPEC §6.3 "Real-time delivery"): a session's MCP stream is woken only for what its read_messages (or
// get_decision, for a proposal's outcome) shows it, for every kind, not only chat, answers, comments and mentions.
// A reconnect's Last-Event-ID replay no longer wakes a session for events written before its last read_messages, a
// decision update for a decision with no board wakes nothing, a proposal's outcome wakes as decision.resolved, and a card
// change rides along only while the agent is on the card. Database tests: CI runs them. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentEvents, cardAgents, sessionCards } from "../src/server/db/schema.ts";
import { WAKE_KINDS } from "../src/server/agents/push.ts";
import { agentEvent } from "../src/server/agent-inbox.ts";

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
async function session(h: { app: H["app"] }, token: string, repo = "acme/payments", extra: Record<string, unknown> = {}) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const hi = await ok(m.call("hello", { repo, branch: "main", board_id: "PAY", ...extra }));
  return Object.assign(m, { id: hi.session as string, hello: hi });
}

async function world() {
  const h = await harness();
  const { b: lena, workspaceId: ws } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  assert.equal((await lena.post(`/api/workspaces/${ws}/invitations`, { email: "marek@example.test", role: "member" })).status, 201);
  const marek = browser(h, "203.0.113.2");
  const j = await marek.post(`/api/invitations/${linkToken(h, "marek@example.test", "invite")}/accept`, { name: "Marek Nowak", password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  const boardId = (await lena.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).json.board.id as string;
  const lists = (await lena.get(`/api/boards/${boardId}`)).json.lists as { id: string; name: string }[];
  const card = (await lena.post(`/api/lists/${lists[0]!.id}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  const a = await lena.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Lena", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  return { h, lena, ws, boardId, lists, card, robo: { id: a.json.agent.id as string, token: a.json.token as string } };
}
type W = Awaited<ReturnType<typeof world>>;

async function readUntil(res: Response, re: RegExp, ms = 3000) {
  const reader = res.body!.getReader(), dec = new TextDecoder(), deadline = Date.now() + ms;
  let got = "";
  while (!re.test(got) && Date.now() < deadline) {
    const r = await Promise.race([reader.read(), new Promise<{ done: true; value: undefined }>((done) => setTimeout(() => done({ done: true, value: undefined }), Math.max(0, deadline - Date.now())))]);
    if (r.done) break;
    got += dec.decode(r.value);
  }
  await reader.cancel().catch(() => {});
  return got;
}
// the wake a Last-Event-ID replay sends this session (its kinds), or null when it sends none
async function replayKinds(w: W, sid: string, after: number): Promise<string[] | null> {
  const res = await w.h.app.request("/mcp", { method: "GET", headers: { authorization: `Bearer ${w.robo.token}`, accept: "text/event-stream", "mcp-session-id": sid, "last-event-id": String(after) } });
  assert.equal(res.status, 200);
  const m = /"kinds":(\[[^\]]*\])/.exec(await readUntil(res, /"kinds":\[/, 1500));
  return m ? (JSON.parse(m[1]!) as string[]) : null;
}
const evs = (w: W, type: string) => w.h.db.select().from(agentEvents).where(and(eq(agentEvents.agentId, w.robo.id), eq(agentEvents.type, type as never))).orderBy(agentEvents.seq);

test("wakes 1.24.2: every kind a wake carries is one read_messages or get_decision shows", () => {
  assert.deepEqual([...WAKE_KINDS].sort(), ["card.changed", "chat", "decision.answered", "decision.commented", "decision.handed", "decision.reassigned", "decision.reopened", "decision.resolved", "decision.withdrawn", "memory_updated", "mention"]);
  assert.ok(!WAKE_KINDS.includes("proposal.resolved"), "a proposal's outcome wakes as decision.resolved");
});

test("wakes 1.24.2: memory_updated wakes while read_messages has it; replayed after the session read it, it doesn't", async () => {
  const w = await world();
  const s = await session(w.h, w.robo.token);
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/workspaces/${w.ws}/memory`, { title: "Ask before schema changes", type: "lesson", why: "x", scope: "workspace" })).status, 201);
  const [ev] = await evs(w, "memory_updated");
  assert.ok(ev);
  assert.deepEqual(await replayKinds(w, s.sid, ev.seq - 1), ["memory_updated"]);
  w.h.clock.advance(1000);
  const r = await ok(s.call("read_messages", {}));
  assert.equal(r.memory_updated?.[0]?.memory_id, ev.memoryId, "read_messages shows it");
  // the stream's last id moves only with the events it was woken for: the same replay later must not wake it again
  w.h.clock.advance(60e3);
  assert.equal(await replayKinds(w, s.sid, ev.seq - 1), null);
  const again = await ok(s.call("read_messages", { since: r.now }));
  assert.equal(again.memory_updated, undefined, "and read_messages has nothing new either");
  await w.h.close();
});

test("wakes 1.24.2: decision.handed of a board decision wakes the receiving session; read_messages lists it", async () => {
  const w = await world();
  const s1 = await session(w.h, w.robo.token);
  const d1 = (await ok(s1.call("ask_person", { card_id: w.card.ref, question: "Card or credit?", to: "Lena Park", wait_seconds: 0 }))).decision_id as string;
  const s2 = await session(w.h, w.robo.token, "acme/other");
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/workspaces/${w.ws}/chat/${w.robo.id}/sessions/${s1.id}/hand`, { sessionId: s2.id })).status, 200);
  const ev = (await evs(w, "decision.handed")).find((e) => e.sessionId === s2.id);
  assert.ok(ev);
  assert.deepEqual(await replayKinds(w, s2.sid, ev.seq - 1), ["decision.handed"]);
  const r = await ok(s2.call("read_messages", {}));
  assert.deepEqual(r.decision_updates.map((u: { decision_id: string; change: string }) => [u.decision_id, u.change]), [[d1, "handed"]]);
  await w.h.close();
});

test("wakes 1.24.2: a decision update read_messages can't show (a decision with no board) wakes nothing", async () => {
  const w = await world();
  const s = await session(w.h, w.robo.token);
  const p = (await ok(s.call("propose_memory", { title: "Retry windows are 24 hours", type: "Fact", why: "Decided on the retry card." }))).proposal_id as string;
  w.h.clock.advance(1000);
  const ev = await agentEvent(w.h.db, { ws: w.ws, agentId: w.robo.id, sessionId: s.id, type: "decision.handed", decisionId: p, actor: { type: "system", id: null }, now: w.h.clock.now() });
  assert.ok(ev);
  assert.equal(await replayKinds(w, s.sid, ev.seq - 1), null);
  const r = await ok(s.call("read_messages", {}));
  assert.equal(r.decision_updates, undefined, "read_messages shows nothing for it");
  await w.h.close();
});

test("wakes 1.24.2: a proposal's outcome wakes as decision.resolved, once, never as proposal.resolved", async () => {
  const w = await world();
  const s = await session(w.h, w.robo.token);
  const p = (await ok(s.call("propose_memory", { title: "Retry windows are 24 hours", type: "Fact", why: "Decided on the retry card." }))).proposal_id as string;
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/proposals/${p}/decline`, {})).status, 200);
  const [ev] = await evs(w, "proposal.resolved");
  assert.ok(ev);
  assert.deepEqual(await replayKinds(w, s.sid, ev.seq - 1), ["decision.resolved"]);
  const r = await ok(s.call("read_messages", {}));
  assert.equal(r.board_proposals?.[0]?.proposal_id, p);
  assert.equal((await ok(s.call("get_decision", { decision_id: p }))).decision_id, p, "get_decision shows it");
  await w.h.close();
});

test("wakes 1.24.2: a card change rides along while the agent is on the card, not once it is off it", async () => {
  const w = await world();
  const s = await session(w.h, w.robo.token);
  await ok(s.call("set_working", { card_id: w.card.ref }));
  w.h.clock.advance(1000);
  assert.equal((await w.lena.post(`/api/cards/${w.card.id}/comments`, { body: "Please check the refund total" })).status, 201);
  assert.equal((await w.lena.post(`/api/workspaces/${w.ws}/memory`, { title: "Ask before schema changes", type: "lesson", why: "x", scope: "workspace" })).status, 201);
  const [cc] = await evs(w, "card.changed");
  assert.ok(cc);
  assert.deepEqual((await replayKinds(w, s.sid, cc.seq - 1))?.sort(), ["card.changed", "memory_updated"]);
  // off the card (no hold, not on its agents): card_events no longer reads it, and the wake doesn't name it
  await w.h.db.delete(sessionCards).where(eq(sessionCards.agentId, w.robo.id));
  await w.h.db.delete(cardAgents).where(eq(cardAgents.agentId, w.robo.id));
  assert.deepEqual(await replayKinds(w, s.sid, cc.seq - 1), ["memory_updated"]);
  const r = await ok(s.call("read_messages", { cards_since: 0 }));
  assert.deepEqual(r.card_events, []);
  await w.h.close();
});
