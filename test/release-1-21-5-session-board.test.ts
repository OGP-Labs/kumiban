// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.5 (SPEC §6 "Sessions, repositories and boards"): a session's board comes only from its repository's linked board,
// hello board_id, or set_working on a card. Creating, editing, commenting on or copying a card gives no board, so chat
// for that board never goes to a session that only wrote a card there. Migration 0054 clears boards adopted that way.
// No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { eq, sql } from "drizzle-orm";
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
  const list = (await owner.get(`/api/boards/${pay}`)).json.lists[0].id as string;
  const card = (await owner.post(`/api/lists/${list}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  return { h, owner, ws, pay, ops, card, agentId: a.json.agent.id as string, token: a.json.token as string };
}

test("1.21.5: creating, editing, commenting on or copying a card gives the session no board", async () => {
  const w = await world();
  const s = await session(w.h, w.token, "someone/notes");
  assert.equal(s.hi.board, null);
  const made = await s.call("create_card", { board_id: "PAY", title: "Bug report" });
  await s.call("update_card", { card_id: made.id, description: "Steps to reproduce" });
  await s.call("add_comment", { card_id: w.card.ref, body: "Seen it too" });
  await s.call("copy_card", { card_id: w.card.ref, board_id: "OPS" });
  await s.call("update_card", { card_id: made.id, move_to_board: "OPS" });
  const r = await s.row();
  assert.equal(r.boardId, null, "still no board");
  assert.equal(r.boardFrom, null);
  // the Agents page shows it with no board
  const row = (await w.owner.get(`/api/workspaces/${w.ws}/agents`)).json.agents.find((a: { id: string }) => a.id === w.agentId);
  assert.equal(row.sessions.find((x: { id: string }) => x.id === s.id).boardId, null);
  await w.h.close();
});

test("1.21.5: a session's board comes from its linked repository, hello board_id, or set_working", async () => {
  const w = await world();
  assert.equal((await w.owner.patch(`/api/boards/${w.ops}`, { repo: "northwind/ops" })).status, 200);
  const linked = await session(w.h, w.token, "northwind/ops");
  assert.deepEqual([(await linked.row()).boardId, (await linked.row()).boardFrom], [w.ops, "repo"]);
  const picked = await session(w.h, w.token, "someone/pay-notes", "PAY");
  assert.deepEqual([(await picked.row()).boardId, (await picked.row()).boardFrom], [w.pay, "picked"]);
  const free = await session(w.h, w.token, "someone/notes");
  await free.call("set_working", { card_id: w.card.ref });
  assert.deepEqual([(await free.row()).boardId, (await free.row()).boardFrom], [w.pay, "working"]);
  // set_working never moves a session off its repository's board (1.23.2: a picked or working board follows the card,
  // test/release-1-23-2-follow-card.test.ts)
  const pcard = (await w.owner.post(`/api/lists/${(await w.owner.get(`/api/boards/${w.pay}`)).json.lists[0].id}/cards`, { title: "Payout report" })).json.card as { ref: string };
  await linked.call("set_working", { card_id: pcard.ref });
  assert.deepEqual([(await linked.row()).boardId, (await linked.row()).boardFrom], [w.ops, "repo"]);
  await w.h.close();
});

test("1.21.5: chat for a board never goes to a session that only wrote a card there", async () => {
  const w = await world();
  const writer = await session(w.h, w.token, "someone/notes");
  await writer.call("create_card", { board_id: "PAY", title: "Bug report" });
  await writer.call("add_comment", { card_id: w.card.ref, body: "Seen it too" });
  const send = async (body: string) => assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body, context: { type: "board", id: w.pay } })).status, 201);
  await send("Payments question");
  assert.deepEqual(await writer.texts(), [], "no board: it waits for a session on Payments");
  const pay = await session(w.h, w.token, "northwind/payments", "PAY");
  assert.deepEqual(await pay.texts(), ["Payments question"]);
  await w.h.close();
});

test("migration 0054: boards stored as 'inferred' are cleared; repo, picked and working stay", async () => {
  const w = await world();
  const file = fs.readFileSync(new URL("../drizzle/0054_release_1_21_5_session_board.sql", import.meta.url), "utf8");
  const run = () => w.h.db.execute(sql.raw(file.split("\n").filter((l) => !l.startsWith("--")).join("\n")));
  await run(); // safe on an empty table
  const ss = [await session(w.h, w.token, "a/one"), await session(w.h, w.token, "a/two"), await session(w.h, w.token, "a/three"), await session(w.h, w.token, "a/four")];
  const from = ["inferred", "picked", "working", "inferred"] as const;
  for (const [i, s] of ss.entries()) await w.h.db.update(agentSessions).set({ boardId: w.pay, boardFrom: from[i] as never, ...(i === 3 ? { endedAt: w.h.clock.now() } : {}) }).where(eq(agentSessions.id, s.id));
  await run();
  await run(); // idempotent
  const rows = await Promise.all(ss.map((s) => s.row()));
  assert.deepEqual(rows.map((r) => [r.boardId, r.boardFrom]), [[null, null], [w.pay, "picked"], [w.pay, "working"], [null, null]]);
  await w.h.close();
});
