// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.2 (SPEC §6 "A session's board", way 3): a session whose board didn't come from its repository (none, picked or
// working) follows the card it calls set_working on from board to board, so a session started outside a repository
// shows on, and gets chat for, the board it's working on now. A session on its repository's board stays put.
// No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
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
    if (res.isError) assert.fail(`${name}: ${res.content[0].text}`);
    return JSON.parse(res.content[0].text);
  };
  return { rpc, call };
}
async function session(h: H, token: string, repo: string, board?: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const hi = await m.call("hello", { repo, ...(board ? { board_id: board } : {}) });
  let since = 0;
  const texts = async () => { const r = await m.call("read_messages", { since }); since = r.now; return (r.direct_messages as { text: string }[]).map((x) => x.text); };
  const row = async () => (await h.db.select().from(agentSessions).where(eq(agentSessions.id, hi.session)))[0]!;
  return { ...m, id: hi.session as string, hi, texts, row };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const board = async (name: string, prefix: string) => (await owner.post(`/api/workspaces/${ws}/boards`, { name, prefix })).json.board.id as string;
  const pay = await board("Payments", "PAY"), ops = await board("Operations", "OPS");
  const card = async (b: string, title: string) => (await owner.post(`/api/lists/${(await owner.get(`/api/boards/${b}`)).json.lists[0].id}/cards`, { title })).json.card as { ref: string };
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  return { h, owner, ws, pay, ops, payCard: await card(pay, "Refund flow"), opsCard: await card(ops, "Rotate keys"), agentId: a.json.agent.id as string, token: a.json.token as string };
}

test("1.23.2: a session with no repository follows the card it works on across boards", async () => {
  const w = await world();
  const s = await session(w.h, w.token, "someone/company-folder");
  assert.equal(s.hi.board, null);
  assert.match(JSON.stringify(s.hi), /Started outside a repository, such as a folder holding several\? Propose nothing: you join the board of each card you call set_working on\./);
  await s.call("set_working", { card_id: w.payCard.ref });
  assert.deepEqual([(await s.row()).boardId, (await s.row()).boardFrom], [w.pay, "working"]);
  await s.call("set_working", { card_id: w.opsCard.ref });
  assert.deepEqual([(await s.row()).boardId, (await s.row()).boardFrom], [w.ops, "working"]);
  // the Agents page shows it on the board it's on now
  const row = (await w.owner.get(`/api/workspaces/${w.ws}/agents`)).json.agents.find((a: { id: string }) => a.id === w.agentId);
  assert.equal(row.sessions.find((x: { id: string }) => x.id === s.id).boardId, w.ops);
  await w.h.close();
});

test("1.23.2: a hello board_id session follows the card too; a repository's session stays put", async () => {
  const w = await world();
  const picked = await session(w.h, w.token, "someone/pay-notes", "PAY");
  await picked.call("set_working", { card_id: w.opsCard.ref });
  assert.deepEqual([(await picked.row()).boardId, (await picked.row()).boardFrom], [w.ops, "working"]);
  assert.equal((await w.owner.patch(`/api/boards/${w.ops}`, { repo: "northwind/ops" })).status, 200);
  const linked = await session(w.h, w.token, "northwind/ops");
  await linked.call("set_working", { card_id: w.payCard.ref });
  assert.deepEqual([(await linked.row()).boardId, (await linked.row()).boardFrom], [w.ops, "repo"]);
  await w.h.close();
});

test("1.23.2: board chat reaches the no-repository session on the board it moved to, not the one it left", async () => {
  const w = await world();
  const s = await session(w.h, w.token, "someone/company-folder");
  await s.call("set_working", { card_id: w.payCard.ref });
  await s.call("set_working", { card_id: w.opsCard.ref });
  const send = async (body: string, board: string) => assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body, context: { type: "board", id: board } })).status, 201);
  await send("Operations question", w.ops);
  assert.deepEqual(await s.texts(), ["Operations question"]);
  await send("Payments question", w.pay);
  assert.deepEqual(await s.texts(), [], "it left Payments: that message waits for a session there");
  await w.h.close();
});
