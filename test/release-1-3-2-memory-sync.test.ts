// SPDX-License-Identifier: FSL-1.1-MIT
// 1.3.2 (SPEC §6.2d, §6.3 "Real-time delivery"): memory sync. A memory entry added, edited, turned on or off,
// or deleted sends memory_updated (ids only) to every open session it applies to: workspace entries to every agent here,
// board entries to the sessions on that board.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentEvents } from "../src/server/db/schema.ts";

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
  return { rpc, call, get sid() { return sid; } };
}
async function session(h: { app: H["app"] }, token: string, board: string) {
  const m = mcp(h, token);
  const init = await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo: "acme/payments", branch: "main", board_id: board });
  assert.equal(r.error, null, r.error ?? "");
  return Object.assign(m, { id: r.out.session as string, instructions: String(init.json.result?.instructions ?? "") });
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).json.board.id as string;
  const ops = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Ops", prefix: "OPS", template: "blank" })).json.board.id as string;
  const agent = async (name: string) => { const a = await owner.post(`/api/workspaces/${ws}/agents`, { name, client: "claude_code" }); assert.equal(a.status, 201, JSON.stringify(a.json)); return { id: a.json.agent.id as string, token: a.json.token as string }; };
  return { h, owner, ws, pay, ops, a: await agent("Robo · Lena"), b: await agent("Other · Lena"), c: await agent("Idle · Lena"), base: `/api/workspaces/${ws}/memory` };
}
const evs = (h: H, agentId: string) => h.db.select().from(agentEvents).where(and(eq(agentEvents.agentId, agentId), eq(agentEvents.type, "memory_updated"))).orderBy(agentEvents.seq);
// read an SSE body until a match, at most ms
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
const stream = (app: H["app"], token: string, sid: string, last?: string) => app.request("/mcp", { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "text/event-stream", "mcp-session-id": sid, ...(last ? { "last-event-id": last } : {}) } });


test("workspace entries reach every agent with an open session; board entries only the sessions on that board", async () => {
  const w = await world();
  const sa = await session(w.h, w.a.token, "PAY"), sb = await session(w.h, w.b.token, "OPS");
  assert.match(sa.instructions, /on memory_updated, re-read memory with list_memories/);
  const ws = await w.owner.post(w.base, { title: "Stop at review", type: "rule", why: "People merge.", scope: "workspace" });
  assert.equal(ws.status, 201);
  const wid = ws.json.memory.id as string;
  for (const ag of [w.a, w.b]) {
    const e = await evs(w.h, ag.id);
    assert.equal(e.length, 1);
    assert.equal(e[0]!.memoryId, wid);
    assert.equal(e[0]!.sessionId, null, "agent-wide: every session of the agent hears it");
  }
  assert.equal((await evs(w.h, w.c.id)).length, 0, "an agent with no open session gets nothing");

  const bd = await w.owner.post(w.base, { title: "Prices unset", type: "fact", scope: "board", boardId: w.pay });
  const bid = bd.json.memory.id as string;
  const ea = await evs(w.h, w.a.id);
  assert.equal(ea.length, 2);
  assert.equal(ea[1]!.memoryId, bid);
  assert.equal(ea[1]!.sessionId, sa.id, "the session on that board");
  assert.equal((await evs(w.h, w.b.id)).length, 1, "a session on another board hears nothing");

  // edit, off, edit while off (nothing), on, move to OPS (both boards), delete
  assert.equal((await w.owner.patch(`${w.base}/${bid}`, { title: "Prices still unset" })).status, 200);
  assert.equal((await w.owner.patch(`${w.base}/${bid}`, { on: false })).status, 200);
  assert.equal((await w.owner.patch(`${w.base}/${bid}`, { why: "Waiting on sales." })).status, 200);
  assert.equal((await evs(w.h, w.a.id)).length, 4, "an off entry edited changes nothing agents see");
  assert.equal((await w.owner.patch(`${w.base}/${bid}`, { on: true })).status, 200);
  assert.equal((await evs(w.h, w.a.id)).length, 5);
  assert.equal((await w.owner.patch(`${w.base}/${bid}`, { boardId: w.ops })).status, 200);
  assert.equal((await evs(w.h, w.a.id)).length, 6, "moved off PAY");
  assert.equal((await evs(w.h, w.b.id)).length, 2, "moved onto OPS");
  assert.equal((await w.owner.del(`${w.base}/${bid}`)).status, 200);
  assert.equal((await evs(w.h, w.b.id)).length, 3);
  assert.equal((await evs(w.h, w.a.id)).length, 6);

  // read_messages: ids only, the newest per entry, and the hint
  const r = await sa.call("read_messages", {});
  assert.equal(r.error, null, r.error ?? "");
  assert.deepEqual((r.out.memory_updated as { memory_id: string }[]).map((x) => x.memory_id).sort(), [wid, bid].sort());
  assert.match(r.out.memory_hint, /list_memories/);
  assert.doesNotMatch(JSON.stringify(r.out.memory_updated), /Stop at review|Prices/, "ids only");
  await w.h.close();
});

test("MCP push: an open stream hears memory_updated (1.5.0: a wake with its kind; the ids are in read_messages)", async () => {
  const w = await world();
  const sa = await session(w.h, w.a.token, "PAY");
  const res = await stream(w.h.app, w.a.token, sa.sid);
  assert.equal(res.status, 200);
  const reading = readUntil(res, /"kinds":\["memory_updated"\]/);
  await new Promise((r) => setTimeout(r, 100));
  const m = await w.owner.post(w.base, { title: "Ask before schema changes", type: "lesson", why: "x", scope: "workspace" });
  const got = await reading;
  assert.equal(m.status, 201);
  assert.match(got, /"kinds":\["memory_updated"\]/);
  assert.match(got, /re-read memory with list_memories/);
  assert.doesNotMatch(got, /Ask before schema changes/, "ids only");
  await w.h.close();
});
