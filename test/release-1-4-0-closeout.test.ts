// SPDX-License-Identifier: FSL-1.1-MIT
// 1.4.0 close-out: activity events save the names their sentences need when they are written (label names on
// card_labels, board names on card_moved_board), so renaming or deleting the label or board later doesn't change them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, setUp } from "./helpers.ts";

type B = ReturnType<typeof browser>;
async function newBoard(b: B, ws: string, name: string) {
  const r = await b.post(`/api/workspaces/${ws}/boards`, { name });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const full = (await b.get(`/api/boards/${r.json.board.id}`)).json;
  return { id: r.json.board.id as string, lists: full.lists as { id: string }[], prefix: r.json.board.prefix as string };
}
type Ev = { type: string; cardId: string | null; payload: Record<string, unknown> };

test("activity: card_labels saves the added and removed label names; card_moved_board saves both board names", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const a = await newBoard(owner, ws, "Alpha"), z = await newBoard(owner, ws, "Zulu");
  const bug = (await owner.post(`/api/boards/${a.id}/labels`, { name: "Bug", color: "#BE123C" })).json.label;
  const ux = (await owner.post(`/api/boards/${a.id}/labels`, { name: "Design", color: "#BE123C" })).json.label;
  const k = (await owner.post(`/api/lists/${a.lists[0]!.id}/cards`, { title: "Fix it" })).json.card;
  const events = async (boardId: string) => ((await owner.get(`/api/boards/${boardId}/activity`)).json.events as Ev[]).filter((e) => e.cardId === k.id);

  assert.equal((await owner.patch(`/api/cards/${k.id}`, { labelIds: [bug.id] })).status, 200);
  assert.equal((await owner.patch(`/api/cards/${k.id}`, { labelIds: [ux.id] })).status, 200);
  const labs = (await events(a.id)).filter((e) => e.type === "card_labels").map((e) => [e.payload.added, e.payload.removed]);
  assert.deepEqual(labs.sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y))), [[["Bug"], []], [["Design"], ["Bug"]]]);

  const m = await owner.patch(`/api/cards/${k.id}`, { boardId: z.id, listId: z.lists[0]!.id });
  assert.equal(m.status, 200, JSON.stringify(m.json));
  const mv = (await events(z.id)).find((e) => e.type === "card_moved_board");
  assert.ok(mv, "move event on the new board");
  assert.equal(mv.payload.fromName, "Alpha");
  assert.equal(mv.payload.toName, "Zulu");
  assert.equal(mv.payload.from, `${a.prefix}-1`);
  await h.close();
});
