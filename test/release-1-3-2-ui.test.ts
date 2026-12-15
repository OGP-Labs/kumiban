// SPDX-License-Identifier: FSL-1.1-MIT
// 1.3.2 design gaps: the board list's `can` for the sidebar and Home tile ⋯ menus (SPEC §10 "Board menu
// everywhere"), a card id prefix another board uses (Edit board), and new decisions in other workspaces (the workspace
// switcher's dot).
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";

type B = ReturnType<typeof browser>;

async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return b;
}
const listed = async (b: B, ws: string) => new Map(((await b.get(`/api/workspaces/${ws}/boards`)).json.boards as { id: string; can: { edit: boolean; delete: boolean } }[]).map((x) => [x.id, x.can]));

test("board list: each board says what its menu may offer, by the board page's rules", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const theirs = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Owner board" })).json.board.id as string;
  const member = await join(h, owner, ws, "mia@example.test", "member");
  const mine = (await member.post(`/api/workspaces/${ws}/boards`, { name: "Member board" })).json.board.id as string;
  const guest = await join(h, owner, ws, "gus@example.test", "guest", theirs);

  const o = await listed(owner, ws);
  assert.deepEqual(o.get(theirs), { edit: true, delete: true });
  assert.deepEqual(o.get(mine), { edit: true, delete: true });
  const m = await listed(member, ws);
  assert.deepEqual(m.get(theirs), { edit: true, delete: false }); // members delete only boards they made
  assert.deepEqual(m.get(mine), { edit: true, delete: true });
  const g = await listed(guest, ws);
  assert.deepEqual(g.get(theirs), { edit: false, delete: false });
  // the same answer as the board page's own `can`, and the server still refuses what the menu hides
  for (const [b, id] of [[member, theirs], [guest, theirs]] as const) {
    const page = (await b.get(`/api/boards/${id}`)).json.can as { edit: boolean; delete: boolean };
    assert.deepEqual({ edit: page.edit, delete: page.delete }, (await listed(b, ws)).get(id));
  }
  assert.equal((await member.del(`/api/boards/${theirs}`)).status, 403);
  // the ?stats=1 list (Home) carries it too
  assert.deepEqual(((await owner.get(`/api/workspaces/${ws}/boards?stats=1`)).json.boards as { can: unknown }[])[0]!.can, { edit: true, delete: true });
  await h.close();
});

test("Edit board: a card id prefix another board uses, or used, is refused on the field", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const mob = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Mobile", prefix: "MOB" })).json.board.id as string;
  const r = await owner.patch(`/api/boards/${mob}`, { prefix: "pay" });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal(r.json.error?.field ?? r.json.field, "prefix");
  assert.match(JSON.stringify(r.json), /Another board in this workspace uses PAY\. Pick another prefix\./);
  // its own prefix (any case) and a free one are fine; the old one stays an alias of that board, so it's taken too
  assert.equal((await owner.patch(`/api/boards/${pay}`, { prefix: "pay", name: "Payments v2" })).status, 200);
  assert.equal((await owner.patch(`/api/boards/${pay}`, { prefix: "PAYS" })).status, 200);
  assert.equal((await owner.patch(`/api/boards/${mob}`, { prefix: "PAY" })).status, 409);
  assert.equal((await owner.patch(`/api/boards/${pay}`, { prefix: "PAY" })).status, 200); // a board may take its own old prefix back
  assert.equal((await owner.patch(`/api/boards/${mob}`, { prefix: "APP" })).status, 200);
  // a deleted board's prefix is free
  assert.equal((await owner.del(`/api/boards/${pay}`)).status, 200);
  assert.equal((await owner.patch(`/api/boards/${mob}`, { prefix: "PAY" })).status, 200);
  await h.close();
});

test("workspace switcher: new decisions waiting on you, per workspace you're in", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const other = (await owner.post("/api/workspaces", { name: "Second" })).json;
  const ws2 = (other.workspace?.id ?? other.id) as string;
  assert.ok(ws2);
  const sum = async () => (await owner.get("/api/me/decisions/summary")).json.workspaces as { id: string; new: number }[];
  assert.deepEqual(await sum(), []);
  // an agent in the second workspace asks the owner
  const bd = (await owner.post(`/api/workspaces/${ws2}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const full = (await owner.get(`/api/boards/${bd}`)).json;
  const k = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card;
  const a = (await owner.post(`/api/workspaces/${ws2}/agents`, { name: "Claude Code · Ana", client: "claude_code" })).json;
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return (await r.json()) as { result: { isError?: boolean; content: { text: string }[] } };
  };
  await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await rpc("tools/call", { name: "hello", arguments: { repo: "northwind/payments", branch: "main", board_id: "PAY" } });
  const asked = await rpc("tools/call", { name: "ask_person", arguments: { card_id: k.ref, question: "Which refund window?", options: [{ label: "14 days" }, { label: "30 days" }], wait_seconds: 0 } });
  assert.ok(!asked.result.isError, asked.result.content[0]!.text);
  const id = JSON.parse(asked.result.content[0]!.text).decision_id as string;
  assert.deepEqual(await sum(), [{ id: ws2, new: 1 }]);
  assert.ok(!(await sum()).some((w) => w.id === ws));
  // read: nothing new anywhere; someone else (or signed out) doesn't get it
  assert.equal((await owner.post(`/api/decisions/${id}/read`, { read: true })).status, 200);
  assert.deepEqual(await sum(), []);
  assert.equal((await browser(h).get("/api/me/decisions/summary")).status, 401);
  await h.close();
});
