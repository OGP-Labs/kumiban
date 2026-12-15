// SPDX-License-Identifier: FSL-1.1-MIT
// Boards, lists, labels and cards end to end (SPEC §4 card numbers, §3.1 capabilities, §3.2 canSee).
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, auditLog, cards } from "../src/server/db/schema.ts";
import { prefixFrom } from "../src/server/routes/boards.ts";

type B = ReturnType<typeof browser>;

async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return b;
}

async function newBoard(b: B, ws: string, name: string, extra: Record<string, unknown> = {}) {
  const r = await b.post(`/api/workspaces/${ws}/boards`, { name, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const full = (await b.get(`/api/boards/${r.json.board.id}`)).json;
  return { id: r.json.board.id as string, lists: full.lists as { id: string; name: string }[], prefix: r.json.board.prefix as string };
}

test("prefix from the name: initials, or the first three letters of one word", () => {
  assert.equal(prefixFrom("Mobile app v3"), "MAV");
  assert.equal(prefixFrom("Payments"), "PAY");
  assert.equal(prefixFrom("  !! "), "B");
});

test("new board: three lists, prefix, activity with the actor; outsiders get 404", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const bd = await newBoard(owner, ws, "Mobile app v3");
  assert.equal(bd.prefix, "MAV");
  // 1.15.0: Simple flow by default, with its Agent workflow saved; Blank is To do, Doing, Done; Code review flow is a template
  assert.deepEqual(bd.lists.map((l) => l.name), ["Backlog", "To do", "In progress", "Review", "Done"]);
  assert.equal((await owner.get(`/api/boards/${bd.id}`)).json.board.workflow?.on, true);
  assert.deepEqual((await newBoard(owner, ws, "Blank one", { template: "blank" })).lists.map((l) => l.name), ["To do", "Doing", "Done"]);
  const cr = await newBoard(owner, ws, "Review one", { template: "code_review" });
  assert.deepEqual(cr.lists.map((l) => l.name), ["Backlog", "To Do Next", "Doing", "AI Review", "PR Review", "Prod Review", "Done"]);
  assert.equal((await owner.get(`/api/boards/${cr.id}`)).json.board.workflow?.on, true);
  const ev = await h.db.select().from(activityEvents).where(eq(activityEvents.boardId, bd.id));
  assert.deepEqual(ev.map((e) => [e.type, e.actorId]), [["board_created", user.id]]);

  // someone from another workspace sees nothing, and can't tell the board exists
  const other = await setUpOther(h);
  for (const r of [await other.get(`/api/boards/${bd.id}`), await other.patch(`/api/boards/${bd.id}`, { name: "x" }), await other.post(`/api/lists/${bd.lists[0]!.id}/cards`, { title: "x" }), await other.get("/api/boards/not-a-uuid")]) assert.equal(r.status, 404);
  await h.close();
});

async function setUpOther(h: H) {
  const b = browser(h, "198.51.100.9");
  await b.post("/api/auth/signup", { name: "Eve Out", email: "eve@example.test", password: "a long passphrase" });
  await b.post("/api/workspaces", { name: "Elsewhere" });
  return b;
}

test("card numbers stay unique under concurrent inserts; display id PREFIX-number", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const bd = await newBoard(owner, ws, "Payments");
  const rs = await Promise.all(Array.from({ length: 25 }, (_, i) => owner.post(`/api/lists/${bd.lists[i % 3]!.id}/cards`, { title: `Card ${i}` })));
  assert.ok(rs.every((r) => r.status === 201), JSON.stringify(rs.find((r) => r.status !== 201)?.json));
  const nums = rs.map((r) => r.json.card.number as number).sort((a, b) => a - b);
  assert.deepEqual(nums, Array.from({ length: 25 }, (_, i) => i + 1));
  assert.ok(rs.every((r) => r.json.card.ref === `PAY-${r.json.card.number}`));
  await h.close();
});

test("moving a card to another board keeps its number if free, else takes the next; the old ref still resolves", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const a = await newBoard(owner, ws, "Alpha"), z = await newBoard(owner, ws, "Zulu");
  const add = async (bd: { lists: { id: string }[] }, title: string) => (await owner.post(`/api/lists/${bd.lists[0]!.id}/cards`, { title })).json.card;
  const a1 = await add(a, "a1"), a2 = await add(a, "a2"), a3 = await add(a, "a3");
  await add(z, "z1");
  // ALP-3 → ZUL: 3 is free there, so it stays 3
  const m1 = await owner.patch(`/api/cards/${a3.id}`, { boardId: z.id, listId: z.lists[1]!.id });
  assert.equal(m1.status, 200, JSON.stringify(m1.json));
  assert.deepEqual([m1.json.card.ref, m1.json.card.boardId, m1.json.card.listId], ["ZUL-3", z.id, z.lists[1]!.id]);
  // the next new card on Zulu doesn't collide with the 3 it now holds
  assert.equal((await add(z, "z next")).number, 4);
  // ALP-1 → ZUL: 1 is taken, so it gets the next number (5)
  const m2 = await owner.patch(`/api/cards/${a1.id}`, { boardId: z.id, listId: z.lists[0]!.id });
  assert.equal(m2.json.card.ref, "ZUL-5");
  // old links redirect
  const old = await owner.get(`/api/boards/${a.id}/cards/1`);
  assert.deepEqual([old.status, old.json.card.id, old.json.card.ref, old.json.moved], [200, a1.id, "ZUL-5", true]);
  assert.equal((await owner.get(`/api/boards/${a.id}/cards/2`)).json.card.id, a2.id);
  // a list from a different board than the one named is refused
  assert.equal((await owner.patch(`/api/cards/${a2.id}`, { boardId: z.id, listId: a.lists[0]!.id })).status, 404);
  const ev = (await owner.get(`/api/boards/${z.id}/activity`)).json.events.map((e: { type: string }) => e.type);
  assert.ok(ev.includes("card_moved_board"));
  await h.close();
});

test("a member can't delete someone else's board but can delete their own; admins can; guests can't edit lists", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const mine = await newBoard(owner, ws, "Owner's board");
  const priya = await join(h, owner, ws, "priya@example.test", "member");
  assert.equal((await priya.del(`/api/boards/${mine.id}`)).status, 403);
  const hers = await newBoard(priya, ws, "Priya's board");
  assert.equal((await priya.del(`/api/boards/${hers.id}`)).status, 200);
  assert.equal((await priya.get(`/api/boards/${hers.id}`)).status, 404);
  const ana = await join(h, owner, ws, "admin@example.test", "admin");
  const p2 = await newBoard(priya, ws, "Another");
  assert.equal((await ana.del(`/api/boards/${p2.id}`)).status, 200);

  const lena = await join(h, owner, ws, "lena@example.test", "guest", mine.id);
  assert.equal((await lena.post(`/api/boards/${mine.id}/lists`, { name: "Mine" })).status, 403);
  assert.equal((await lena.patch(`/api/lists/${mine.lists[0]!.id}`, { name: "x" })).status, 403);
  assert.equal((await lena.post(`/api/workspaces/${ws}/boards`, { name: "x" })).status, 403);
  // but guests create and move cards on boards they're on (§3.1)
  const k = await lena.post(`/api/lists/${mine.lists[0]!.id}/cards`, { title: "From a guest" });
  assert.equal(k.status, 201);
  assert.equal((await lena.patch(`/api/cards/${k.json.card.id}`, { listId: mine.lists[2]!.id, done: true })).status, 200);
  await h.close();
});

test("a guest sees only the boards they're on; private boards only for their members", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const shared = await newBoard(owner, ws, "Shared");
  const other = await newBoard(owner, ws, "Other");
  const secret = await newBoard(owner, ws, "Secret", { visibility: "private" });
  const lena = await join(h, owner, ws, "lena@example.test", "guest", shared.id);
  const names = (await lena.get(`/api/workspaces/${ws}/boards`)).json.boards.map((b: { name: string }) => b.name);
  assert.deepEqual(names, ["Shared"]);
  assert.equal((await lena.get(`/api/boards/${other.id}`)).status, 404);
  const k = (await owner.post(`/api/lists/${other.lists[0]!.id}/cards`, { title: "hidden" })).json.card;
  assert.equal((await lena.patch(`/api/cards/${k.id}`, { title: "mine now" })).status, 404);
  // a guest can't be made owner of a card on a board they can't see
  assert.equal((await owner.patch(`/api/cards/${k.id}`, { ownerId: (await lena.get("/api/me")).json.user.id })).status, 400);

  const priya = await join(h, owner, ws, "priya@example.test", "member");
  const pn = (await priya.get(`/api/workspaces/${ws}/boards`)).json.boards.map((b: { name: string }) => b.name);
  assert.ok(!pn.includes("Secret") && pn.includes("Other"));
  assert.equal((await priya.get(`/api/boards/${secret.id}`)).status, 404);
  // moving a card onto a board you can't see is a 404
  const pk = (await priya.post(`/api/lists/${other.lists[0]!.id}/cards`, { title: "x" })).json.card;
  assert.equal((await priya.patch(`/api/cards/${pk.id}`, { boardId: secret.id, listId: secret.lists[0]!.id })).status, 404);
  await h.close();
});

test("drag order persists: a move names its neighbours, the server picks the key, reload keeps the order", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const bd = await newBoard(owner, ws, "Order", { template: "blank" });
  const [todo, doing] = bd.lists;
  const ids: string[] = [];
  for (const t of ["one", "two", "three"]) ids.push((await owner.post(`/api/lists/${todo!.id}/cards`, { title: t })).json.card.id);
  // drag "three" between "one" and "two"; the answer carries the key the server chose
  const moved = await owner.patch(`/api/cards/${ids[2]}`, { afterId: ids[0] });
  assert.equal(moved.status, 200);
  assert.deepEqual(moved.json.renumbered, []);
  // drag "one" into Doing (no neighbour named: the end of that list)
  assert.equal((await owner.patch(`/api/cards/${ids[0]}`, { listId: doing!.id })).status, 200);
  // drag the Doing list before To do
  assert.equal((await owner.patch(`/api/lists/${doing!.id}`, { beforeId: todo!.id })).status, 200);
  const full = (await owner.get(`/api/boards/${bd.id}`)).json;
  assert.equal(full.cards.find((k: { id: string }) => k.id === ids[2]).position, moved.json.card.position);
  const inList = (l: string) => full.cards.filter((k: { listId: string }) => k.listId === l).map((k: { title: string }) => k.title);
  assert.deepEqual(inList(todo!.id), ["three", "two"]);
  assert.deepEqual(inList(doing!.id), ["one"]);
  assert.deepEqual(full.lists.map((l: { name: string }) => l.name), ["Doing", "To do", "Done"]);
  assert.equal((await owner.patch(`/api/cards/${ids[1]}`, { afterId: "<bad>" })).status, 400);
  // a neighbour that isn't in that list (moved or deleted meanwhile) is refused, not guessed
  assert.equal((await owner.patch(`/api/cards/${ids[1]}`, { afterId: ids[0] })).status, 409);
  // the sidebar order works the same way
  const z = await newBoard(owner, ws, "Zed");
  const bs = (await owner.get(`/api/workspaces/${ws}/boards`)).json.boards;
  await owner.patch(`/api/boards/${z.id}`, { beforeId: bs[0].id });
  assert.equal((await owner.get(`/api/workspaces/${ws}/boards`)).json.boards[0].name, "Zed");
  await h.close();
});

test("card fields, labels, stars, archive and restore; every change logs an event", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const bd = await newBoard(owner, ws, "Fields");
  const other = await newBoard(owner, ws, "Other");
  const lab = (await owner.post(`/api/boards/${bd.id}/labels`, { name: "Bug", color: "#BE123C" })).json.label;
  const foreign = (await owner.post(`/api/boards/${other.id}/labels`, { name: "X", color: "#BE123C" })).json.label;
  const k = (await owner.post(`/api/lists/${bd.lists[0]!.id}/cards`, { title: "Fix it" })).json.card;
  const r = await owner.patch(`/api/cards/${k.id}`, { dueDate: "2026-12-10", priority: "high", labelIds: [lab.id], done: true, title: "Fix it now" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.card.dueDate, r.json.card.priority, r.json.card.labelIds, r.json.card.done, r.json.card.title], ["2026-12-10", "high", [lab.id], true, "Fix it now"]);
  assert.equal((await owner.patch(`/api/cards/${k.id}`, { labelIds: [foreign.id] })).status, 400);
  assert.equal((await owner.patch(`/api/cards/${k.id}`, { dueDate: "tomorrow" })).status, 400);
  assert.equal((await owner.put(`/api/boards/${bd.id}/star`)).status, 200);
  assert.equal((await owner.get(`/api/workspaces/${ws}/boards`)).json.boards.find((b: { id: string }) => b.id === bd.id).starred, true);
  await owner.patch(`/api/cards/${k.id}`, { archived: true });
  assert.equal((await owner.get(`/api/boards/${bd.id}`)).json.cards.length, 0);
  assert.equal((await owner.get(`/api/boards/${bd.id}/archived`)).json.cards.length, 1);
  await owner.patch(`/api/cards/${k.id}`, { archived: false });
  assert.equal((await owner.get(`/api/boards/${bd.id}`)).json.cards.length, 1);
  await owner.patch(`/api/boards/${bd.id}`, { background: { kind: "preset", value: "ocean" }, color: "#0F766E" });
  assert.equal((await owner.patch(`/api/boards/${bd.id}`, { background: { kind: "image", value: "x" } })).status, 400);
  await owner.patch(`/api/boards/${bd.id}`, { archived: true });
  assert.equal((await owner.get(`/api/workspaces/${ws}/boards`)).json.boards.some((b: { id: string }) => b.id === bd.id), false);
  const types = (await h.db.select().from(activityEvents).where(eq(activityEvents.boardId, bd.id))).map((e) => e.type);
  for (const t of ["card_created", "card_due_set", "card_priority", "card_labels", "card_done", "card_renamed", "card_archived", "card_restored", "label_added", "board_updated", "board_archived"]) assert.ok(types.includes(t), t);
  const [row] = await h.db.select().from(cards).where(eq(cards.id, k.id));
  assert.equal(row?.workspaceId, ws);
  await h.close();
});

test("deleting a board is audited; a no-op board patch logs nothing", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const bd = await newBoard(owner, ws, "Gone soon");
  assert.equal((await owner.patch(`/api/boards/${bd.id}`, {})).status, 200);
  const types = (await h.db.select().from(activityEvents).where(eq(activityEvents.boardId, bd.id))).map((e) => e.type);
  assert.deepEqual(types, ["board_created"]);
  assert.equal((await owner.del(`/api/boards/${bd.id}`)).status, 200);
  const rows = await h.db.select().from(auditLog).where(eq(auditLog.action, "board_deleted"));
  assert.equal(rows.length, 1);
  await h.close();
});
