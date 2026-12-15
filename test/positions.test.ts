// SPDX-License-Identifier: FSL-1.1-MIT
// Order keys are picked by the server (SPEC "Ordering"): moves name their neighbours, appends race safely, equal keys
// left by older versions are spread out in their shown order before a move lands, and Undo of a sort or a "move all"
// names the order instead of sending keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { browser, harness, setUp } from "./helpers.ts";
import { cards } from "../src/server/db/schema.ts";
import { place, siblings } from "../src/server/positions.ts";

type B = ReturnType<typeof browser>;
type K = { id: string; listId: string; title: string; position: string };

async function setup() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Order", template: "blank" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id = r.json.board.id as string;
  const lists = (await owner.get(`/api/boards/${id}`)).json.lists as { id: string; name: string }[];
  return { h, owner, ws, id, lists };
}
const add = async (b: B, list: string, title: string) => (await b.post(`/api/lists/${list}/cards`, { title })).json.card as K;
const inList = async (b: B, board: string, list: string) => ((await b.get(`/api/boards/${board}`)).json.cards as K[])
  .filter((k) => k.listId === list).sort((x, y) => (x.position < y.position ? -1 : x.position > y.position ? 1 : 0));

test("a move between two cards with equal keys renumbers the list in its shown order, then lands right after its neighbour", async () => {
  const { h, owner, id, lists } = await setup();
  const l = lists[0]!.id;
  const [a, b, c] = [await add(owner, l, "A"), await add(owner, l, "B"), await add(owner, l, "C")];
  await h.db.update(cards).set({ position: a.position }).where(eq(cards.id, b.id)); // an old race left A and B tied
  const [first, second] = [a, b].sort((x, y) => (x.id < y.id ? -1 : 1)); // ties show by id
  const r = await owner.patch(`/api/cards/${c.id}`, { afterId: first!.id }); // into the gap between the tied pair
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.renumbered.length, 2);
  const after = await inList(owner, id, l);
  assert.equal(new Set(after.map((k) => k.position)).size, 3, "every key distinct now");
  assert.deepEqual(after.map((k) => k.id), [first!.id, c.id, second!.id]);
  assert.equal(after.find((k) => k.id === c.id)?.position, r.json.card.position);
  await h.close();
});

test("concurrent appends to one list get distinct keys in order", async () => {
  const { h, owner, id, lists } = await setup();
  const l = lists[0]!.id;
  const made = await Promise.all(Array.from({ length: 8 }, (_, i) => add(owner, l, `Card ${i}`)));
  assert.equal(new Set(made.map((k) => k.position)).size, 8);
  // the same through two transactions racing on the helper itself, each inserting what it placed
  const now = new Date();
  const [k0] = await h.db.select().from(cards).where(eq(cards.id, made[0]!.id));
  const ps = await Promise.all([0, 1].map((i) => h.db.transaction(async (tx) => {
    const { position } = await place(tx, siblings.cards(l), null, {}, now);
    await tx.insert(cards).values({ workspaceId: k0!.workspaceId, boardId: k0!.boardId, listId: l, number: 900 + i, title: `Raced ${i}`, position, createdAt: now, updatedAt: now });
    return position;
  })));
  assert.notEqual(ps[0], ps[1]);
  const all = await inList(owner, id, l);
  assert.equal(all.length, 10);
  assert.equal(new Set(all.map((k) => k.position)).size, 10);
  await h.close();
});

test("lists, checklist items and boards move by naming a neighbour; a missing neighbour is refused", async () => {
  const { h, owner, ws, id, lists } = await setup();
  const [todo, , done] = lists;
  assert.equal((await owner.patch(`/api/lists/${done!.id}`, { afterId: todo!.id })).status, 200);
  const names = ((await owner.get(`/api/boards/${id}`)).json.lists as { name: string; position: string }[]).sort((x, y) => (x.position < y.position ? -1 : 1)).map((x) => x.name);
  assert.deepEqual(names, [todo!.name, done!.name, lists[1]!.name]);
  const k = await add(owner, todo!.id, "Steps");
  const cl = (await owner.post(`/api/cards/${k.id}/checklists`, { title: "Do" })).json.checklist as { id: string };
  const its: { id: string; position: string }[] = [];
  for (const t of ["one", "two", "three"]) its.push((await owner.post(`/api/checklists/${cl.id}/items`, { text: t })).json.item);
  const mv = await owner.patch(`/api/checklist-items/${its[2]!.id}`, { beforeId: its[0]!.id });
  assert.equal(mv.status, 200);
  assert.ok(mv.json.item.position < its[0]!.position);
  assert.equal((await owner.patch(`/api/checklist-items/${its[1]!.id}`, { afterId: k.id })).status, 409);
  const other = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Other" })).json.board as { id: string };
  assert.equal((await owner.patch(`/api/boards/${other.id}`, { beforeId: id })).status, 200);
  await h.close();
});

test("Undo of a sort and of a move-all names the old order; the server picks the keys", async () => {
  const { h, owner, id, lists } = await setup();
  const [from, to] = [lists[0]!.id, lists[1]!.id];
  for (const t of ["Charlie", "Alpha", "Bravo"]) await add(owner, from, t);
  const before = (await inList(owner, id, from)).map((k) => k.id);
  assert.equal((await owner.post(`/api/lists/${from}/sort`, { by: "title" })).status, 200);
  assert.deepEqual((await inList(owner, id, from)).map((k) => k.title), ["Alpha", "Bravo", "Charlie"]);
  const u = await owner.post(`/api/lists/${from}/order`, { cardIds: before });
  assert.equal(u.status, 200, JSON.stringify(u.json));
  assert.deepEqual((await inList(owner, id, from)).map((k) => k.id), before);
  // move all, a new card arrives in the emptied list, then Undo: the moved cards come back first, the newcomer after
  const moved = (await owner.post(`/api/lists/${from}/move-cards`, { toListId: to })).json.cards as { id: string }[];
  assert.equal(moved.length, 3);
  const late = await add(owner, from, "Late");
  assert.equal((await owner.post(`/api/lists/${from}/order`, { cardIds: moved.map((k) => k.id) })).status, 200);
  assert.deepEqual((await inList(owner, id, from)).map((k) => k.id), [...before, late.id]);
  assert.equal((await inList(owner, id, to)).length, 0);
  await h.close();
});

test("board reads list equal keys by id, the order a move renumbers them in", async () => {
  const { h, owner, id, lists } = await setup();
  const l = lists[0]!.id;
  const made = [await add(owner, l, "A"), await add(owner, l, "B"), await add(owner, l, "C")];
  await h.db.update(cards).set({ position: made[0]!.position }).where(eq(cards.listId, l)); // all three tied
  const read = ((await owner.get(`/api/boards/${id}`)).json.cards as K[]).filter((k) => k.listId === l).map((k) => k.id);
  assert.deepEqual(read, made.map((k) => k.id).sort());
  await h.close();
});

test("sort never gives an open card an archived card's key; the archived card comes back at the end", async () => {
  const { h, owner, id, lists } = await setup();
  const l = lists[0]!.id;
  const [first] = [await add(owner, l, "Zulu"), await add(owner, l, "Mike"), await add(owner, l, "Alpha")];
  assert.equal((await owner.patch(`/api/cards/${first!.id}`, { archived: true })).status, 200);
  const sorted = await owner.post(`/api/lists/${l}/sort`, { by: "title" });
  assert.equal(sorted.status, 200);
  const all = await h.db.select({ id: cards.id, position: cards.position }).from(cards).where(eq(cards.listId, l));
  assert.equal(new Set(all.map((k) => k.position)).size, 3, "the archived card's key is not reused");
  assert.equal((await owner.patch(`/api/cards/${first!.id}`, { archived: false })).status, 200);
  assert.deepEqual((await inList(owner, id, l)).map((k) => k.title), ["Alpha", "Mike", "Zulu"]);
  await h.close();
});
