// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.5 (SPEC §6.3 "Peek"): GET /api/v1/inbox?peek=1 says what is new without taking anything. It lists what the
// session's read_messages would then return, read_messages still returns it afterwards, nothing is marked read or
// picked up, and another board's session never sees it. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { decisions, dmMessages } from "../src/server/db/schema.ts";

function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return r.status === 200 ? await r.json() as any : null;
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await rpc("tools/call", { name, arguments: args })).result;
    assert.ok(!res.isError, String(res.content?.[0]?.text));
    return JSON.parse(res.content[0].text);
  };
  return { rpc, call };
}
async function session(h: H, token: string, repo: string, board: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const out = await m.call("hello", { repo, board_id: board });
  return { ...m, id: out.session as string };
}
const peek = async (h: H, token: string, repo?: string) => {
  const r = await h.app.request(`/api/v1/inbox?peek=1${repo ? `&repo=${encodeURIComponent(repo)}` : ""}`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(r.status, 200);
  return r.json() as Promise<any>;
};

test("peek 1.22.5: lists what read_messages will return, takes nothing, and keeps to the session's board", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const board = async (name: string, prefix: string) => (await owner.post(`/api/workspaces/${ws}/boards`, { name, prefix })).json.board.id as string;
  const pay = await board("Payments", "PAY");
  await board("Operations", "OPS");
  const list = (await owner.get(`/api/boards/${pay}`)).json.lists[0].id as string;
  const card = (await owner.post(`/api/lists/${list}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Codex · Ana", client: "codex" });
  const agentId = a.json.agent.id as string, token = a.json.token as string;

  const p = await session(h, token, "northwind/payments", "PAY");
  const o = await session(h, token, "northwind/ops", "OPS");
  assert.equal((await peek(h, token, "northwind/payments")).count, 0, "nothing yet");

  // a chat message on PAY and an answer to the PAY session's question
  await p.call("set_working", { card_id: card.ref });
  const q = await p.call("ask_person", { card_id: card.ref, question: "Retry cap?", options: [{ label: "Three" }, { label: "Five" }], wait_seconds: 0 });
  assert.equal((await owner.post(`/api/decisions/${q.decision_id}/answer`, { option: "A" })).status, 200);
  // after the session's tool calls, which carry `inbox` and would take it
  assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "About refunds", context: { type: "board", id: pay } })).status, 201);

  const first = await peek(h, token, "northwind/payments");
  assert.equal(first.session, p.id, "read as the repository's open session");
  assert.equal(first.count, 2);
  assert.equal(first.direct_messages.length, 1);
  assert.equal(first.direct_messages[0].from.length > 0, true);
  assert.equal("text" in first.direct_messages[0], false, "never message text");
  assert.deepEqual(first.decisions.map((d: any) => d.decision_id), [q.decision_id]);

  // peeking again finds the same: nothing was taken, read or picked up
  const again = await peek(h, token, "northwind/payments");
  assert.deepEqual(again.direct_messages.map((m: any) => m.id), first.direct_messages.map((m: any) => m.id));
  const [dm] = await h.db.select().from(dmMessages).where(eq(dmMessages.id, first.direct_messages[0].id));
  assert.equal(dm!.fetchedAt, null, "not marked read");
  assert.equal(dm!.claimedSessionId, null, "not claimed");
  const [dec] = await h.db.select().from(decisions).where(eq(decisions.id, q.decision_id));
  assert.equal(dec!.pickedUpAt, null, "not picked up");
  assert.equal(dec!.handledBy, null, "no handled_by");

  // another board's session never sees PAY's items
  const ops = await peek(h, token, "northwind/ops");
  assert.equal(ops.session, o.id);
  assert.equal(ops.count, 0);
  assert.deepEqual((await o.call("read_messages", {})).direct_messages, []);

  // read_messages on the PAY session still returns what the peek listed, and then the peek is empty
  const r = await p.call("read_messages", {});
  assert.deepEqual(r.direct_messages.map((m: any) => m.id), first.direct_messages.map((m: any) => m.id));
  assert.ok(JSON.stringify(r.needs_agent).includes(q.decision_id), "the answer is still there for the session");
  assert.equal((await peek(h, token, "northwind/payments")).direct_messages.length, 0, "taken by read_messages now");
});

test("peek 1.22.5: without a repository it reads as a client without sessions, still taking nothing; a repository with no open session gets nothing", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Script", client: "codex" });
  const agentId = a.json.agent.id as string, token = a.json.token as string;
  assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "Hello" })).status, 201);
  const out = await peek(h, token);
  assert.equal(out.session, null);
  assert.equal(out.direct_messages.length, 1);
  const elsewhere = await peek(h, token, "nobody/here");
  assert.equal(elsewhere.count, 0, "a repository with no open session: nothing yet, never another board's items");
  const [dm] = await h.db.select().from(dmMessages).where(eq(dmMessages.id, out.direct_messages[0].id));
  assert.equal(dm!.fetchedAt, null);
  // the taking read is unchanged without peek=1
  const r = await h.app.request("/api/v1/inbox", { headers: { authorization: `Bearer ${token}` } });
  assert.equal(((await r.json()) as any).direct_messages.length, 1);
  assert.equal((await peek(h, token)).direct_messages.length, 0);
});
