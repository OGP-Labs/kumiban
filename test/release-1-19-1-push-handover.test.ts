// SPDX-License-Identifier: FSL-1.1-MIT
// 1.19.1 (SPEC §6.3a, §6.3 "Real-time delivery"): a message sent "To" a session that uses push (an MCP stream) is held
// for it only while its stream is open. When its process goes away (the stream closed) and a new session of the agent
// connects, the new session can read it, and a stream that opens with something already waiting is woken at once,
// instead of waiting for the old session to time out and a later tool call to carry `inbox`. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentSessions } from "../src/server/db/schema.ts";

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

async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const agentId = a.json.agent.id as string, token = a.json.token as string;
  // the first process: hello, then its stream is open (as the plugin's bridge holds it)
  const old = mcp(h, token);
  await old.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const id = (await old.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY", push: "channel" })).out.session as string;
  const now = h.clock.now();
  await h.db.update(agentSessions).set({ streamedAt: now, streamSeenAt: now }).where(eq(agentSessions.id, id));
  const send = (body: string) => owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body, sessionId: id, boardId });
  const streamGone = () => h.db.update(agentSessions).set({ streamSeenAt: null }).where(and(eq(agentSessions.id, id), eq(agentSessions.agentId, agentId)));
  return { h, token, id, send, streamGone };
}
// the restarted process: a new session on the same board (1.21.3: a board message never goes to a session with no board,
// so it reads the message once it has said hello there)
const fresh = async (h: H, token: string) => { const m = mcp(h, token); await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } }); const hi = await m.call("hello", { repo: "northwind/payments", branch: "restart", board_id: "PAY", push: "channel" }); assert.equal(hi.error, null); return Object.assign(m, { hello: hi.out as { inbox?: { direct_messages?: { text: string }[] } } }); };
const texts = (r: { out: { direct_messages: { text: string }[] } }) => r.out.direct_messages.map((x) => x.text);

test("push 1.19.1: To a push session: held while its stream is open; once it closed, the next session on its board reads it", async () => {
  const w = await world();
  assert.equal((await w.send("Look at the screenshot")).status, 201);
  const next = await fresh(w.h, w.token);
  assert.deepEqual(texts(await next.call("read_messages")), [], "the chosen session's stream is open: it's held for it");
  await w.streamGone();
  w.h.clock.advance(30e3);
  assert.deepEqual(texts(await next.call("read_messages")), ["Look at the screenshot"], "its process went away: the new session gets it");
  await w.h.close();
});

test("push 1.19.1: a stream that opens with a message already waiting is woken at once; with nothing waiting it isn't", async () => {
  const w = await world();
  await w.streamGone();
  const idle = await fresh(w.h, w.token);
  await idle.call("list_my_cards");
  assert.doesNotMatch(await readUntil(await stream(w.h, w.token, idle.sid), /notifications\/message/, 600), /notifications\/message/, "nothing waiting, no wake");
  // a stream whose session is on the board, opened with a message waiting for that board: woken at once, for a chat
  // message (1.21.3: the wake names what waits)
  const watcher = mcp(w.h, w.token);
  await watcher.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await watcher.call("list_my_cards");
  const sid = watcher.sid;
  // 1.21.4: and it has said hello (a repository), or it takes no chat message
  await w.h.db.update(agentSessions).set({ repo: "acme/watch", boardId: (await w.h.db.select({ b: agentSessions.boardId }).from(agentSessions).where(eq(agentSessions.id, w.id)))[0]!.b }).where(eq(agentSessions.mcpSessionId, sid));
  assert.equal((await w.send("Look at the screenshot")).status, 201);
  const got = await readUntil(await stream(w.h, w.token, sid), /notifications\/message/, 3000);
  assert.match(got, /notifications\/resources\/updated/);
  assert.match(got, /"kinds":\["chat"\]/);
  // a session that starts on the board later gets it in its hello reply (1.21.3: never a session with no board)
  await w.h.db.update(agentSessions).set({ endedAt: w.h.clock.now() }).where(eq(agentSessions.mcpSessionId, sid));
  const next = await fresh(w.h, w.token);
  assert.deepEqual((next.hello.inbox?.direct_messages ?? []).map((x) => x.text), ["Look at the screenshot"]);
  await w.h.close();
});
