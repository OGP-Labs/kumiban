// SPDX-License-Identifier: FSL-1.1-MIT
// Board and list actions from the screens audit (SPEC §7 Board menu, List menu, Quick edit, Card detail ⋯, "Board header
// people", Agent working status; §14 "every destructive action can be undone within 7 s"): Copy board, Copy card, Move all
// cards in a list, Archive all cards in a list with Undo, Undo for archiving a list or a board, and the agents on a board's
// cards. Permissions: guests can't copy boards; outsiders get 404; lists of another board are refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, boardMembers } from "../src/server/db/schema.ts";

type B = ReturnType<typeof browser>;
interface K { id: string; ref: string; number: number; listId: string; title: string; position: string; labelIds: string[]; ownerId: string | null; archivedAt: string | null; agentIds?: string[] }

async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}

async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const boardId = r.json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const lists = full.lists as { id: string; name: string }[];
  const add = async (title: string, listId = lists[0]!.id) => { const k = await owner.post(`/api/lists/${listId}/cards`, { title }); assert.equal(k.status, 201, JSON.stringify(k.json)); return k.json.card as K; };
  return { h, owner, ws, boardId, lists, labels: full.labels as { id: string; name: string }[], add };
}
const board = async (b: B, id: string) => (await b.get(`/api/boards/${id}`)).json as { board: { id: string; name: string; prefix: string; position: string; visibility: string }; lists: { id: string; name: string }[]; labels: { id: string; name: string }[]; cards: K[]; agents: { id: string; name: string }[] };

test("Copy card: '(copy)' right after it in the same list, with labels and checklists, a new number and an activity entry", async () => {
  const w = await world();
  const a = await w.add("Refund flow"), z = await w.add("Receipts");
  const bug = w.labels[0]!;
  assert.equal((await w.owner.patch(`/api/cards/${a.id}`, { labelIds: [bug.id], priority: "high", description: "Steps" })).status, 200);
  const cl = await w.owner.post(`/api/cards/${a.id}/checklists`, { title: "Todo" });
  assert.equal(cl.status, 201, JSON.stringify(cl.json));
  assert.equal((await w.owner.post(`/api/checklists/${cl.json.checklist.id}/items`, { text: "Write tests" })).status, 201);
  assert.equal((await w.owner.post(`/api/cards/${a.id}/comments`, { body: "not copied" })).status, 201);

  const r = await w.owner.post(`/api/cards/${a.id}/copy`);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const c = r.json.card as K & { priority: string; description: string };
  assert.equal(c.title, "Refund flow (copy)");
  assert.equal(c.listId, a.listId);
  assert.equal(c.number, z.number + 1);
  assert.deepEqual(c.labelIds, [bug.id]);
  assert.deepEqual([c.priority, c.description], ["high", "Steps"]);
  const order = (await board(w.owner, w.boardId)).cards.filter((k) => k.listId === a.listId).sort((x, y) => (x.position < y.position ? -1 : 1)).map((k) => k.id);
  assert.deepEqual(order, [a.id, c.id, z.id], "right after the original");
  const det = (await w.owner.get(`/api/cards/${c.id}`)).json;
  assert.equal(det.checklists.length, 1);
  assert.equal(det.checklists[0].items[0].text, "Write tests");
  assert.equal(det.comments.length, 0, "comments are not copied");
  const ev = await w.h.db.select().from(activityEvents).where(eq(activityEvents.cardId, c.id));
  assert.deepEqual(ev.map((e) => [e.type, (e.payload as { copiedFrom?: string }).copiedFrom]), [["card_created", a.ref]]);
  await w.h.close();
});

test("Copy board: lists, labels and open cards come along with fresh numbers; it sits after the original; guests can't, outsiders get 404", async () => {
  const w = await world();
  const a = await w.add("Refund flow"), b2 = await w.add("Payout", w.lists[1]!.id), gone = await w.add("Old");
  assert.equal((await w.owner.patch(`/api/cards/${a.id}`, { labelIds: [w.labels[1]!.id] })).status, 200);
  assert.equal((await w.owner.patch(`/api/cards/${gone.id}`, { archived: true })).status, 200);
  const other = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Onboarding" })).json.board;

  const r = await w.owner.post(`/api/boards/${w.boardId}/copy`);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const nb = await board(w.owner, r.json.board.id);
  assert.equal(nb.board.name, "Payments (copy)");
  assert.equal(nb.board.prefix, "PAYC");
  assert.deepEqual(nb.lists.map((l) => l.name), w.lists.map((l) => l.name));
  assert.deepEqual(nb.labels.map((l) => l.name), w.labels.map((l) => l.name));
  assert.equal(nb.labels.some((l) => w.labels.some((x) => x.id === l.id)), false, "new label rows");
  assert.deepEqual(nb.cards.map((k) => k.title).sort(), ["Payout", "Refund flow"], "archived cards stay behind");
  const ra = nb.cards.find((k) => k.title === "Refund flow")!, rb = nb.cards.find((k) => k.title === "Payout")!;
  assert.deepEqual(ra.labelIds, [nb.labels[1]!.id], "labels map to the copy's labels");
  assert.equal(rb.listId, nb.lists[1]!.id, "cards keep their list");
  assert.deepEqual(nb.cards.map((k) => k.number).sort(), [1, 2]);
  assert.ok(b2.number);
  const order = (await w.owner.get(`/api/workspaces/${w.ws}/boards`)).json.boards.map((x: { id: string }) => x.id).filter((id: string) => [w.boardId, nb.board.id, other.id].includes(id));
  assert.deepEqual(order, [w.boardId, nb.board.id, other.id]);

  const guest = await join(w.h, w.owner, w.ws, "gus@example.test", "guest", w.boardId);
  assert.equal((await guest.b.post(`/api/boards/${w.boardId}/copy`)).status, 403);
  const priv = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", visibility: "private" })).json.board;
  const mel = await join(w.h, w.owner, w.ws, "mel@example.test", "member");
  assert.equal((await mel.b.post(`/api/boards/${priv.id}/copy`)).status, 404, "a board you can't see");
  await w.h.close();
});

test("Copy board of a private board: only the person who copies it is a member, and they own cards others can't see", async () => {
  const w = await world();
  const mel = await join(w.h, w.owner, w.ws, "mel@example.test", "member");
  const priv = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", visibility: "private" })).json.board;
  assert.equal((await w.owner.put(`/api/boards/${priv.id}/members/${mel.id}`)).status, 200);
  const pl = (await board(w.owner, priv.id)).lists[0]!;
  const k = (await w.owner.post(`/api/lists/${pl.id}/cards`, { title: "Plan" })).json.card as K;
  assert.equal((await w.owner.patch(`/api/cards/${k.id}`, { ownerId: mel.id })).status, 200);
  const r = await w.owner.post(`/api/boards/${priv.id}/copy`);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.board.visibility, "private");
  const mem = await w.h.db.select().from(boardMembers).where(eq(boardMembers.boardId, r.json.board.id));
  assert.equal(mem.length, 1);
  assert.equal((await mel.b.get(`/api/boards/${r.json.board.id}`)).status, 404, "Mel isn't on the copy");
  const nb = await board(w.owner, r.json.board.id);
  assert.notEqual(nb.cards[0]!.ownerId, mel.id, "the copy's card is owned by someone who can see it");
  await w.h.close();
});

test("Move all cards in a list: to the end of another list in order; Undo data comes back; other boards' lists are refused", async () => {
  const w = await world();
  const [todo, doing] = [w.lists[0]!, w.lists[1]!];
  const x = await w.add("Already there", doing.id);
  const a = await w.add("A"), b = await w.add("B");
  const r = await w.owner.post(`/api/lists/${todo.id}/move-cards`, { toListId: doing.id });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.cards.map((k: { id: string }) => k.id), [a.id, b.id]);
  assert.equal(r.json.cards[0].from.listId, todo.id);
  const after = (await board(w.owner, w.boardId)).cards.filter((k) => k.listId === doing.id).sort((p, q) => (p.position < q.position ? -1 : 1)).map((k) => k.id);
  assert.deepEqual(after, [x.id, a.id, b.id]);

  const other = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Onboarding" })).json.board;
  const ol = (await board(w.owner, other.id)).lists[0]!;
  assert.equal((await w.owner.post(`/api/lists/${doing.id}/move-cards`, { toListId: ol.id })).status, 404);
  assert.equal((await w.owner.post(`/api/lists/${doing.id}/move-cards`, { toListId: doing.id })).status, 400);
  assert.equal((await w.owner.post(`/api/lists/${doing.id}/move-cards`, { toListId: "nope" })).status, 400);
  const mel = await join(w.h, w.owner, w.ws, "mel@example.test", "member");
  const priv = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", visibility: "private" })).json.board;
  const pl = (await board(w.owner, priv.id)).lists;
  assert.equal((await mel.b.post(`/api/lists/${pl[0]!.id}/move-cards`, { toListId: pl[1]!.id })).status, 404);
  await w.h.close();
});

test("Archive all cards in a list, then Undo: only those cards come back, and only on this board", async () => {
  const w = await world();
  const a = await w.add("A"), b = await w.add("B"), keep = await w.add("Elsewhere", w.lists[1]!.id);
  const before = await w.add("Archived before");
  assert.equal((await w.owner.patch(`/api/cards/${before.id}`, { archived: true })).status, 200);
  const r = await w.owner.post(`/api/lists/${w.lists[0]!.id}/archive-cards`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([...r.json.cardIds].sort(), [a.id, b.id].sort());
  let cs = (await board(w.owner, w.boardId)).cards.map((k) => k.id);
  assert.deepEqual(cs, [keep.id]);

  // a card from another board in the list of ids is ignored
  const other = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Onboarding" })).json.board;
  const ok = (await w.owner.post(`/api/lists/${(await board(w.owner, other.id)).lists[0]!.id}/cards`, { title: "Theirs" })).json.card as K;
  assert.equal((await w.owner.patch(`/api/cards/${ok.id}`, { archived: true })).status, 200);
  const u = await w.owner.post(`/api/lists/${w.lists[0]!.id}/restore-cards`, { cardIds: [...r.json.cardIds, ok.id] });
  assert.equal(u.status, 200, JSON.stringify(u.json));
  assert.deepEqual([...u.json.cardIds].sort(), [a.id, b.id].sort());
  cs = (await board(w.owner, w.boardId)).cards.map((k) => k.id);
  assert.deepEqual(cs.sort(), [a.id, b.id, keep.id].sort());
  assert.equal((await board(w.owner, other.id)).cards.length, 0, "the other board's card stays archived");
  const types = (await w.h.db.select().from(activityEvents).where(eq(activityEvents.cardId, a.id))).map((e) => e.type);
  for (const t of ["card_archived", "card_restored"]) assert.ok(types.includes(t), t);

  const guest = await join(w.h, w.owner, w.ws, "gus@example.test", "guest", w.boardId);
  assert.equal((await guest.b.post(`/api/lists/${w.lists[0]!.id}/archive-cards`)).status, 200, "guests edit cards on their board (§3.1)");
  const mel = await join(w.h, w.owner, w.ws, "mel@example.test", "member");
  const priv = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", visibility: "private" })).json.board;
  assert.equal((await mel.b.post(`/api/lists/${(await board(w.owner, priv.id)).lists[0]!.id}/archive-cards`)).status, 404);
  await w.h.close();
});

test("Undo for archiving a list and a board: unarchiving brings them back", async () => {
  const w = await world();
  const l = w.lists[2]!;
  assert.equal((await w.owner.patch(`/api/lists/${l.id}`, { archived: true })).status, 200);
  assert.equal((await board(w.owner, w.boardId)).lists.some((x) => x.id === l.id), false);
  assert.equal((await w.owner.patch(`/api/lists/${l.id}`, { archived: false })).status, 200);
  assert.equal((await board(w.owner, w.boardId)).lists.some((x) => x.id === l.id), true);

  const listed = async () => (await w.owner.get(`/api/workspaces/${w.ws}/boards`)).json.boards.some((x: { id: string }) => x.id === w.boardId);
  assert.equal((await w.owner.patch(`/api/boards/${w.boardId}`, { archived: true })).status, 200);
  assert.equal(await listed(), false);
  assert.equal((await w.owner.patch(`/api/boards/${w.boardId}`, { archived: false })).status, 200);
  assert.equal(await listed(), true);
  await w.h.close();
});

test("the board lists the agents on its cards (card agentIds and the header), only agents that can see the board", async () => {
  const w = await world();
  const k = await w.add("Refund flow");
  const a = (await w.owner.post(`/api/workspaces/${w.ws}/agents`, { name: "Claude Code", client: "claude_code" })).json.agent;
  assert.equal((await w.owner.put(`/api/cards/${k.id}/agents/${a.id}`)).status, 200);
  let b = await board(w.owner, w.boardId);
  assert.deepEqual(b.cards.find((x) => x.id === k.id)!.agentIds, [a.id]);
  assert.deepEqual(b.agents.map((x) => x.id), [a.id]);
  assert.equal(Object.keys(b.agents[0]!).sort().join(","), "id,initials,name,picture");

  // scoped to another board: it can't see this one any more, so it isn't shown here
  const other = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Onboarding" })).json.board;
  assert.equal((await w.owner.patch(`/api/agents/${a.id}`, { boardScope: [other.id] })).status, 200);
  b = await board(w.owner, w.boardId);
  assert.deepEqual(b.cards.find((x) => x.id === k.id)!.agentIds, []);
  assert.deepEqual(b.agents, []);
  await w.h.close();
});
