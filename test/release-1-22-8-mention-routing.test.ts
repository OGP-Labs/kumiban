// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.8 (SPEC §6.3): an @mention of an agent on a card nobody holds goes to one open session on the card's board,
// chosen like a chat message; with none open there it stays agent-wide. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";

/* ---------- end to end: send, route, read ---------- */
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
async function session(h: H, token: string, repo: string, board?: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo, ...(board ? { board_id: board } : {}) });
  assert.equal(r.error, null, r.error ?? "");
  // what is new since this session's last read
  let since = 0;
  const texts = async () => { const r = (await m.call("read_messages", { since })).out; since = r.now; return ((r.mentions ?? []) as { text: string }[]).map((x) => x.text); };
  return { rpc: m.rpc, call: m.call, sid: m.sid, id: r.out.session as string, texts };
}

test("mentions 1.22.8: a card mention reaches one session on the card's board, never one on another board", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const board = async (name: string, prefix: string) => (await owner.post(`/api/workspaces/${ws}/boards`, { name, prefix })).json.board.id as string;
  const pay = await board("Payments", "PAY"), doc = await board("Docs", "DOC");
  const card = async (b: string, title: string) => { const list = (await owner.get(`/api/boards/${b}`)).json.lists[0].id as string; return (await owner.post(`/api/lists/${list}/cards`, { title })).json.card as { id: string; ref: string }; };
  const k = await card(pay, "Refund flow"), d = await card(doc, "Write the guide");
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const token = a.json.token as string;
  const comment = async (id: string, text: string) => assert.equal((await owner.post(`/api/cards/${id}/comments`, { body: text })).status, 201);

  const p1 = await session(h, token, "northwind/payments", "PAY");
  h.clock.advance(1e3);
  const p2 = await session(h, token, "northwind/payments-api", "PAY");
  const o1 = await session(h, token, "northwind/ops");
  await comment(k.id, "@Claude Code · Ana can you check this?");
  assert.deepEqual(await o1.texts(), [], "a session not on the board doesn't get it");
  assert.deepEqual(await p1.texts(), [], "only one session on the board: the most recently active");
  assert.deepEqual(await p2.texts(), ["@Claude Code · Ana can you check this?"]);

  // a board with no open session: agent-wide, as before (every session hears it, so whichever comes first can answer)
  h.clock.advance(1e3); // the test clock: after each session's last read
  await comment(d.id, "@Claude Code · Ana anyone?");
  for (const s of [p1, p2, o1]) assert.deepEqual(await s.texts(), ["@Claude Code · Ana anyone?"]);
  await h.close();
});
