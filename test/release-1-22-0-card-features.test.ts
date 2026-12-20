// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.0 card features (SPEC §11m items 2 and 4): the preview of card ids in text (POST /api/workspaces/:id/resolve/cards)
// answers only for cards on boards the viewer can see, and Convert to card makes the card and rewrites the item in one go.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { excerpt } from "../src/server/routes/short.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) })).status, 201);
  const b = browser(h);
  assert.equal((await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" })).status, 200);
  return b;
}
async function board(owner: B, ws: string, name: string, prefix: string, visibility?: string) {
  const b = (await owner.post(`/api/workspaces/${ws}/boards`, { name, prefix, ...(visibility ? { visibility } : {}) })).json.board;
  const lists = (await owner.get(`/api/boards/${b.id}`)).json.lists as { id: string; name: string }[];
  return { ...b, lists } as { id: string; lists: { id: string; name: string }[] };
}

test("excerpt: the description's first words as plain text", () => {
  assert.equal(excerpt("# Retry\n\n**Back off** and `retry` [docs](x)"), "Retry Back off and retry docsx");
  assert.equal(excerpt(null), "");
  assert.equal(excerpt("a".repeat(300)).length, 180);
});

test("card previews: what the preview shows, archived and missing cards, nothing from boards the viewer can't see", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = await board(owner, ws, "Payments", "PAY");
  const sec = await board(owner, ws, "Secret", "SEC", "private");
  const k = (await owner.post(`/api/lists/${pay.lists[0]!.id}/cards`, { title: "Retries" })).json.card;
  assert.equal((await owner.patch(`/api/cards/${k.id}`, { description: "Back **off** on failures", dueDate: "2030-01-02" })).status, 200);
  const l = (await owner.post(`/api/cards/${k.id}/checklists`, {})).json.checklist;
  const i1 = (await owner.post(`/api/checklists/${l.id}/items`, { text: "one" })).json.item;
  await owner.post(`/api/checklists/${l.id}/items`, { text: "two" });
  await owner.patch(`/api/checklist-items/${i1.id}`, { done: true });
  const old = (await owner.post(`/api/lists/${pay.lists[0]!.id}/cards`, { title: "Old" })).json.card;
  await owner.patch(`/api/cards/${old.id}`, { archived: true });
  await owner.post(`/api/lists/${sec.lists[0]!.id}/cards`, { title: "Plans" });

  const member = await join(h, owner, ws, "omar@example.test", "member");
  const r = await member.post(`/api/workspaces/${ws}/resolve/cards`, { refs: ["PAY-1", "PAY-2", "PAY-99", "SEC-1", "NOPE-1", "junk"] });
  assert.equal(r.status, 200);
  const by = new Map((r.json.cards as { ref: string; board: unknown; card: Record<string, unknown> | null }[]).map((x) => [x.ref, x]));
  const p1 = by.get("PAY-1")!;
  assert.deepEqual(p1.board, { name: "Payments", color: (p1.board as { color: string }).color });
  assert.equal(p1.card!.title, "Retries");
  assert.equal(p1.card!.list, pay.lists[0]!.name);
  assert.equal(p1.card!.excerpt, "Back off on failures");
  assert.equal(p1.card!.dueDate, "2030-01-02");
  assert.deepEqual(p1.card!.items, { done: 1, total: 2 });
  assert.equal(p1.card!.openDecisions, 0);
  assert.equal((p1.card!.owner as { name: string }).name, "Ana Ruiz");
  assert.ok(!("description" in p1.card!), "only what the preview shows");
  assert.ok(by.get("PAY-2")!.card!.archivedAt, "archived cards preview as archived");
  assert.equal(by.get("PAY-2")!.card!.archivedBy, "Ana Ruiz");
  assert.deepEqual(by.get("PAY-99"), { ref: "PAY-99", board: { name: "Payments", color: (p1.board as { color: string }).color }, card: null }, "no such card on a board you see");
  assert.deepEqual(by.get("SEC-1"), { ref: "SEC-1", board: null, card: null }, "a private board's card and name never leak");
  assert.deepEqual(by.get("NOPE-1"), { ref: "NOPE-1", board: null, card: null });
  assert.deepEqual(by.get("junk"), { ref: "junk", board: null, card: null });
  // the owner of the private board sees its card
  assert.equal((await owner.post(`/api/workspaces/${ws}/resolve/cards`, { refs: ["SEC-1"] })).json.cards[0].card.title, "Plans");
  // a deleted card is missing
  await owner.del(`/api/cards/${k.id}`);
  assert.equal((await member.post(`/api/workspaces/${ws}/resolve/cards`, { refs: ["PAY-1"] })).json.cards[0].card, null);
  // at most 30 refs; someone outside the workspace gets nothing
  assert.equal((await member.post(`/api/workspaces/${ws}/resolve/cards`, { refs: Array.from({ length: 31 }, (_, n) => `PAY-${n}`) })).status, 400);
  const ow = (await owner.post("/api/workspaces", { name: "Elsewhere" })).json;
  const zed = await join(h, owner, (ow.workspace?.id ?? ow.id) as string, "zed@example.test", "member");
  assert.equal((await zed.post(`/api/workspaces/${ws}/resolve/cards`, { refs: ["PAY-1"] })).status, 404);
  await h.close();
});

test("convert a checklist item to a card: one transaction, the item keeps its place and tick, activity on both cards", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const pay = await board(owner, ws, "Payments", "PAY");
  const sec = await board(owner, ws, "Secret", "SEC", "private");
  const k = (await owner.post(`/api/lists/${pay.lists[0]!.id}/cards`, { title: "Parent" })).json.card;
  const last = pay.lists[1]!.id;
  await owner.post(`/api/lists/${last}/cards`, { title: "Already there" });
  const l = (await owner.post(`/api/cards/${k.id}/checklists`, {})).json.checklist;
  const i = (await owner.post(`/api/checklists/${l.id}/items`, { text: "Write the docs" })).json.item;
  await owner.post(`/api/checklists/${l.id}/items`, { text: "after" });
  await owner.patch(`/api/checklist-items/${i.id}`, { done: true });

  // refused: a list on another board, an owner who can't see the board, a guest who isn't on it
  assert.equal((await owner.post(`/api/checklist-items/${i.id}/convert`, { title: "X", listId: sec.lists[0]!.id })).status, 400);
  const guest = await join(h, owner, ws, "gil@example.test", "guest", pay.id);
  const gid = (await guest.get("/api/me")).json.user.id as string;
  const sk = (await owner.post(`/api/lists/${sec.lists[0]!.id}/cards`, { title: "Hidden" })).json.card;
  const sl = (await owner.post(`/api/cards/${sk.id}/checklists`, {})).json.checklist;
  const si = (await owner.post(`/api/checklists/${sl.id}/items`, { text: "secret" })).json.item;
  assert.equal((await owner.post(`/api/checklist-items/${si.id}/convert`, { title: "X", listId: sec.lists[0]!.id, ownerId: gid })).status, 400, "the owner must see the board");
  assert.equal((await guest.post(`/api/checklist-items/${si.id}/convert`, { title: "X", listId: sec.lists[0]!.id })).status, 404, "a board you can't see is not found");

  const r = await owner.post(`/api/checklist-items/${i.id}/convert`, { title: "Docs for retries", listId: last, ownerId: user.id, dueDate: "2030-03-04" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.card.ref, "PAY-3");
  assert.equal(r.json.card.listId, last);
  assert.equal(r.json.card.ownerId, user.id);
  assert.equal(r.json.card.dueDate, "2030-03-04");
  assert.deepEqual([r.json.item.text, r.json.item.done, r.json.item.position], ["PAY-3 Docs for retries", true, i.position], "the item keeps its place and tick; its text is the new card's id and title");
  // at the bottom of that list
  const cards = ((await owner.get(`/api/boards/${pay.id}`)).json.cards as { id: string; listId: string; position: string }[]).filter((c) => c.listId === last).sort((a, b) => (a.position < b.position ? -1 : 1));
  assert.equal(cards.at(-1)!.id, r.json.card.id);
  // activity: "made this from a checklist item on PAY-1" and "converted … to PAY-3"
  const made = (await owner.get(`/api/cards/${r.json.card.id}`)).json.activity as { type: string; payload: Record<string, unknown> }[];
  assert.ok(made.some((e) => e.type === "card_created" && e.payload.fromItem === "PAY-1"));
  const parent = (await owner.get(`/api/cards/${k.id}`)).json;
  assert.ok(parent.activity.some((e: { type: string; payload: Record<string, unknown> }) => e.type === "checklist_item_converted" && e.payload.ref === "PAY-3" && e.payload.text === "Write the docs"));
  // no owner and no due date are fine
  const j = (await owner.post(`/api/checklists/${l.id}/items`, { text: "plain" })).json.item;
  const r2 = await owner.post(`/api/checklist-items/${j.id}/convert`, { title: "plain", listId: pay.lists[0]!.id });
  assert.equal(r2.status, 201);
  assert.equal(r2.json.card.ownerId, null);
  await h.close();
});
