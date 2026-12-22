// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.1 (SPEC §6.3a "To: all sessions on a board", §11n item 5): a person's main-chat message to every open session of
// the agent on the board they're sharing. Delivered to those sessions only (not another board's, not subagents, not
// ended ones, not one that opens later), "Picked up by n of N", replies quote it and name their session, the stream
// replay wakes only recipients; fewer than two open sessions is refused. Plus the UI pieces. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentEvents, agentSessions } from "../src/server/db/schema.ts";
import { allSessionsItem, allSub, allTrigger, bcLine, bcQuote, bcReceipt } from "../src/web/ui/lib/chat-all.ts";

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
type DmOut = { id: string; text: string; to?: string; broadcast?: { sessions: number; note: string } };
async function session(h: H, token: string, repo: string, extra: Record<string, unknown> = {}) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo, ...extra });
  assert.equal(r.error, null, r.error ?? "");
  let since = 0;
  const read = async () => { const x = (await m.call("read_messages", { since })).out; since = x.now; return (x.direct_messages ?? []) as DmOut[]; };
  return { call: m.call, sid: m.sid, id: r.out.session as string, read };
}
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
const stream = (h: H, token: string, sid: string, last: string) => h.app.request("/mcp", { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "text/event-stream", "mcp-session-id": sid, "last-event-id": last } });

async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const board = async (name: string, prefix: string) => (await owner.post(`/api/workspaces/${ws}/boards`, { name, prefix })).json.board.id as string;
  const pay = await board("Payments", "PAY"), doc = await board("Docs", "DOC"), ops = await board("Ops", "OPS");
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  return { h, owner, ws, pay, doc, ops, agent: a.json.agent.id as string, token: a.json.token as string };
}

test("broadcast 1.23.1: every open session on the board gets it, nobody else; n of N; replies quote it and name their session", async () => {
  const w = await world();
  const { h, owner, ws, pay, agent, token } = w;
  const p1 = await session(h, token, "northwind/payments", { board_id: "PAY" });
  h.clock.advance(1e3);
  const p2 = await session(h, token, "northwind/payments-api", { board_id: "PAY" });
  const sub = await session(h, token, "northwind/payments-sub", { board_id: "PAY", parent_session: p1.id });
  const gone = await session(h, token, "northwind/payments-old", { board_id: "PAY" });
  await h.db.update(agentSessions).set({ endedAt: h.clock.now() }).where(eq(agentSessions.id, gone.id));
  const o1 = await session(h, token, "northwind/docs", { board_id: "DOC" });
  h.clock.advance(1e3);

  const sent = await owner.post(`/api/workspaces/${ws}/chat/${agent}/messages`, { body: "stop after this test", allOnBoard: pay, context: { type: "board", id: pay } });
  assert.equal(sent.status, 201, JSON.stringify(sent.json));
  const id = sent.json.message.id as string;
  assert.deepEqual(sent.json.message.toAll, { n: 2, picked: 0 }, "Sent to 2 sessions: the subagent and the ended session don't count");
  assert.equal(sent.json.message.pickedUp, null);

  // one chat event per recipient; a reconnecting stream's replay wakes a recipient, never a session on another board
  const evs = await h.db.select().from(agentEvents).where(and(eq(agentEvents.agentId, agent), eq(agentEvents.type, "chat")));
  assert.deepEqual(evs.map((e) => e.sessionId).sort(), [p1.id, p2.id].sort());
  const first = Math.min(...evs.map((e) => e.seq)), chat = /"kinds":\[[^\]]*"chat"/;
  assert.doesNotMatch(await readUntil(await stream(h, token, o1.sid, String(first - 1)), chat, 1500), chat, "another board's session stays quiet");
  assert.doesNotMatch(await readUntil(await stream(h, token, sub.sid, String(first - 1)), chat, 1500), chat, "a subagent stays quiet");
  assert.match(await readUntil(await stream(h, token, p2.sid, String(first - 1)), chat), chat, "a recipient is woken");

  // a session that opens after the send isn't a recipient
  const late = await session(h, token, "northwind/payments-late", { board_id: "PAY" });
  h.clock.advance(1e3);

  const r1 = await p1.read();
  assert.deepEqual(r1.map((m) => m.text), ["stop after this test"]);
  assert.equal(r1[0]!.to, "all_sessions");
  assert.equal(r1[0]!.broadcast?.sessions, 2);
  const conv = async () => (await owner.get(`/api/workspaces/${ws}/chat/${agent}`)).json.messages as { id: string; sender: string; body: string; toAll?: { n: number; picked: number }; quote?: { all: boolean; text: string }; fromSession?: { id: string; title: string | null } }[];
  assert.deepEqual((await conv()).find((m) => m.id === id)?.toAll, { n: 2, picked: 1 }, "Picked up by 1 of 2");
  assert.deepEqual((await p2.read()).map((m) => m.text), ["stop after this test"], "the one-session rule doesn't apply: the second session gets it too");
  assert.deepEqual((await conv()).find((m) => m.id === id)?.toAll, { n: 2, picked: 2 });
  for (const s of [sub, o1, late]) assert.deepEqual(await s.read(), [], "not a subagent, another board's session or one opened later");
  h.clock.advance(1e3);
  assert.deepEqual(await p1.read(), [], "read once");

  // replies: linked to the broadcast and to the session that sent each, no "Now replying from" line between them
  for (const [s, text] of [[p1, "Stopped."], [p2, "Stopping after this run."]] as const) {
    const r = await s.call("send_message", { body: text, reply_to: id });
    assert.equal(r.error, null, r.error ?? "");
    h.clock.advance(1e3);
  }
  const ms = await conv();
  const replies = ms.filter((m) => m.sender === "agent");
  assert.deepEqual(replies.map((m) => [m.body, m.quote, m.fromSession?.id]), [["Stopped.", { all: true, text: "stop after this test" }, p1.id], ["Stopping after this run.", { all: true, text: "stop after this test" }, p2.id]]);
  assert.equal(ms.filter((m) => m.sender === "system").length, 0, "no takeover line");

  await h.close();
});

test("broadcast 1.23.1: refused with fewer than two open sessions, with a session picked too, or for another board than the one shared", async () => {
  const w = await world();
  const { h, owner, ws, pay, doc, ops, agent, token } = w;
  await session(h, token, "northwind/payments", { board_id: "PAY" });
  const p2 = await session(h, token, "northwind/payments-api", { board_id: "PAY" });
  await session(h, token, "northwind/docs", { board_id: "DOC" });
  const send = (b: Record<string, unknown>) => owner.post(`/api/workspaces/${ws}/chat/${agent}/messages`, { body: "status?", ...b });
  const one = await send({ allOnBoard: doc });
  assert.equal(one.status, 400);
  assert.equal(one.json.error?.code ?? one.json.code, "too_few_sessions");
  assert.match(JSON.stringify(one.json), /only one open session on Docs/);
  const none = await send({ allOnBoard: ops });
  assert.equal(none.status, 400);
  assert.match(JSON.stringify(none.json), /no open session on Ops/);
  assert.equal((await send({ allOnBoard: pay, sessionId: p2.id })).status, 400, "all sessions or one, not both");
  const other = await send({ allOnBoard: pay, context: { type: "board", id: doc } });
  assert.equal(other.status, 400);
  assert.match(JSON.stringify(other.json), /session_not_on_board/);
  assert.equal((await send({ allOnBoard: "00000000-0000-4000-8000-000000000000" })).status, 404, "a board the person can't see");
  // nothing was stored or delivered by the refused sends
  assert.deepEqual((await h.db.select().from(agentEvents).where(and(eq(agentEvents.agentId, agent), eq(agentEvents.type, "chat")))).length, 0);
  // a session chat can't broadcast (the field isn't there): it goes to that session as before
  assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${agent}/sessions/${p2.id}/messages`, { body: "hi", allOnBoard: pay })).status, 201);
  assert.deepEqual((await h.db.select().from(agentEvents).where(and(eq(agentEvents.agentId, agent), eq(agentEvents.type, "chat")))).map((e) => e.sessionId), [p2.id]);
  await h.close();
});

/* ---------- the UI pieces ---------- */
const T = (boardId: string, status: "working" | "listening" | "idle" | "ended", parentId: string | null = null) => ({ sessionId: Math.random().toString(36), boardId, boardName: boardId === "b1" ? "Payments v2" : "Docs", status, parentId });
test("To picker 1.23.1: All sessions on <board> only for the shared board with two or more open sessions, subagents not counted", () => {
  assert.equal(allSessionsItem([T("b1", "working"), T("b1", "idle")], null), null, "sharing nothing: no item");
  assert.equal(allSessionsItem([T("b1", "working"), T("b1", "ended")], "b1"), null, "one open session: that session is the choice");
  assert.equal(allSessionsItem([T("b1", "working"), T("b1", "listening", "p")], "b1"), null, "a subagent doesn't count");
  assert.equal(allSessionsItem([T("b2", "working"), T("b2", "working"), T("b1", "idle")], "b1"), null, "another board's sessions don't count");
  assert.deepEqual(allSessionsItem([T("b1", "working"), T("b1", "idle"), T("b1", "listening")], "b1"), { boardId: "b1", boardName: "Payments v2", n: 3 });
  assert.equal(allSub(3), "3 open sessions · for “stop” or “status”, not for tasks");
  assert.equal(allTrigger(3, "Payments v2"), "All 3 sessions on Payments v2");
  assert.equal(bcLine(3, "Payments v2"), "To all 3 sessions on Payments v2");
  assert.equal(bcReceipt(0, 3), "Sent to 3 sessions");
  assert.equal(bcReceipt(2, 3), "Picked up by 2 of 3");
  assert.equal(bcQuote("stop after this test"), "To all sessions: stop after this test");
});

test("chat 1.23.1: the To item, the sent line and receipt, and a reply's quote and session line, ported from the prototype", () => {
  const src = readFileSync(new URL("../src/web/ui/chat.tsx", import.meta.url), "utf8");
  assert.match(src, /lead: <span className="toallic" aria-hidden="true"><Icon n="broadcast" size=\{13\} \/><\/span>, className: "toall", sep: true/, "first item, broadcast icon in its circle, a separator after");
  assert.match(src, /<span className="muted">To<\/span><Icon n="broadcast" size=\{13\} \/><b className="ell">\{allTrigger\(all\.n, all\.boardName\)\}<\/b>/);
  assert.match(src, /onPick=\{\(id\) => \{ setToAll\(null\); setTo\(id\);/, "picking one session clears it");
  assert.match(src, /<div className="bcline"><Icon n="broadcast" size=\{13\} \/><span>\{bcLine\(m\.toAll\.n, m\.board\?\.name \?\? ""\)\}<\/span><\/div>/);
  assert.match(src, /<div className="mtime mstat pickst bcpick"[^>]*><Icon n="check" size=\{12\} \/><span>\{bcReceipt\(m\.toAll\.picked, m\.toAll\.n\)\}<\/span><\/div>/);
  assert.match(src, /<div className="bcquote"><span className="bcqi" aria-hidden="true">↩<\/span><span className="ell">\{bcQuote\(m\.quote\.text\)\}<\/span><\/div>/);
  assert.match(src, /<div className="bcfrom"><StDot st=\{[^}]+\} \/><span className="ell">\{from\.title \?\? ""\}<\/span><\/div>/);
  assert.match(src, /allOnBoard: allItem\.boardId/, "the send carries the board");
  const inputs = readFileSync(new URL("../src/web/ui/components/inputs.tsx", import.meta.url), "utf8");
  assert.match(inputs, /\{o\.sep && <li role="separator" className="sep" \/>\}/);
  const css = readFileSync(new URL("../src/web/ui/chat.css", import.meta.url), "utf8");
  for (const r of [
    ".toall .toallic{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--sunk);color:var(--sub);flex:none}",
    ".bcline{display:inline-flex;align-items:center;gap:var(--s-3xs);align-self:flex-end;font-size:var(--fs-2xs);color:var(--sub);margin-bottom:2px}",
    ".bcline svg{color:var(--mut)}",
    ".bcquote{display:flex;align-items:center;gap:var(--s-3xs);max-width:100%;font-size:var(--fs-2xs);color:var(--sub);padding:2px var(--s-xs);border-left:2px solid var(--line-strong);margin-bottom:2px}",
    ".bcqi{color:var(--mut)}",
    ".bcfrom{display:flex;align-items:center;gap:var(--s-3xs);font-size:var(--fs-2xs);color:var(--sub);margin-bottom:2px;min-width:0}",
  ]) assert.ok(css.includes(r), r);
  const icons = readFileSync(new URL("../src/web/ui/components/icons.tsx", import.meta.url), "utf8");
  assert.match(icons, /broadcast: "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/, "the prototype's BC_IC");
});
