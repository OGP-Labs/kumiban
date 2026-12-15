// SPDX-License-Identifier: FSL-1.1-MIT
// 1.4.0 board: the card-face decision chip gets the decision's number and title (a click opens it, the tooltip
// names it), and the link badge gets the links' addresses (its tooltip names each link), only for people who can see
// the board.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";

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
  return { rpc, call };
}

test("board decisions carry number and title; board cards carry their link addresses", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const k = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  await owner.put(`/api/cards/${k.id}/agents/${a.json.agent.id}`);
  const m = mcp(h, a.json.token as string);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  assert.equal((await m.call("hello", { repo: "acme/payments", branch: "main", board_id: "PAY" })).error, null);
  const asked = await m.call("ask_person", { card_id: k.ref, question: "Which refund window?", wait_seconds: 0 });
  assert.equal(asked.error, null);

  const ds = (await owner.get(`/api/boards/${boardId}/decisions`)).json.decisions as { id: string; number: number; title: string; cardId: string }[];
  assert.equal(ds.length, 1);
  assert.equal(ds[0]!.id, asked.out.decision_id);
  assert.equal(ds[0]!.cardId, k.id);
  assert.equal(ds[0]!.title, "Which refund window?");
  assert.equal(typeof ds[0]!.number, "number");

  assert.equal((await owner.post(`/api/cards/${k.id}/links`, { url: "https://github.com/acme/payments/pull/7" })).status, 201);
  assert.equal((await owner.post(`/api/cards/${k.id}/links`, { url: "https://example.test/spec" })).status, 201);
  const card = (await owner.get(`/api/boards/${boardId}`)).json.cards.find((c: { id: string }) => c.id === k.id);
  assert.deepEqual(card.linkUrls, ["https://github.com/acme/payments/pull/7", "https://example.test/spec"]);
  assert.equal(card.counts.links, 2);

  // a member who can't see a private board gets neither
  const priv = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Hidden", visibility: "private" })).json.board.id as string;
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email: "mem@example.test", role: "member" })).status, 201);
  const mem = browser(h);
  assert.equal((await mem.post(`/api/invitations/${linkToken(h, "mem@example.test", "invite")}/accept`, { name: "Mem", password: "a long passphrase" })).status, 200);
  assert.equal((await mem.get(`/api/boards/${priv}/decisions`)).status, 404);
  assert.equal((await mem.get(`/api/boards/${priv}`)).status, 404);
});
