// SPDX-License-Identifier: FSL-1.1-MIT
// Close-out of earlier follow-ups: list delete/copy/sort, card-face counts, members managing their own invites,
// moving a card to another board, files on a comment, image thumbnails, and the workspace start page.
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { browser, harness, linkToken, setUp, APP_URL } from "./helpers.ts";
import type { H } from "./helpers.ts";

type B = ReturnType<typeof browser>;

async function join(h: H, by: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await by.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return b;
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", template: "blank" })).json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  return { h, owner, ws, boardId, lists: full.lists as { id: string; name: string }[] };
}
const addCard = async (b: B, listId: string, title: string) => (await b.post(`/api/lists/${listId}/cards`, { title })).json.card as { id: string; number: number; ref: string };
const putFile = (h: H, url: string, bytes: Uint8Array<ArrayBuffer>, mime: string) =>
  h.app.request(url, { method: "PUT", headers: { origin: APP_URL, "content-type": mime, "content-length": String(bytes.byteLength) }, body: bytes });
async function upload(h: H, b: B, cardId: string, name: string, bytes: Uint8Array<ArrayBuffer>, mime: string, extra: Record<string, unknown> = {}) {
  const s = await b.post(`/api/cards/${cardId}/attachments`, { fileName: name, mime, size: bytes.byteLength, ...extra });
  assert.equal(s.status, 201, JSON.stringify(s.json));
  assert.equal((await putFile(h, s.json.upload.url, bytes, mime)).status, 204);
  const done = await b.post(`/api/attachments/${s.json.attachment.id}/complete`);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  return done.json.attachment as { id: string; previewUrl: string | null; commentId: string | null };
}

test("delete a list: its cards are archived (or moved), Undo puts them back; the last list stays", async () => {
  const { h, owner, boardId, lists } = await world();
  const [todo, doing, done] = lists as unknown as [{ id: string }, { id: string }, { id: string }];
  const a = await addCard(owner, todo.id, "One"), b = await addCard(owner, todo.id, "Two");
  assert.equal((await owner.del(`/api/lists/${todo.id}`, { moveTo: todo.id })).status, 404, "not into itself");
  assert.equal((await owner.del(`/api/lists/${todo.id}`, {})).status, 200);
  let board = (await owner.get(`/api/boards/${boardId}`)).json;
  assert.ok(!board.lists.some((l: { id: string }) => l.id === todo.id));
  assert.ok(!board.cards.some((k: { id: string }) => k.id === a.id), "archived with the list");
  assert.equal((await owner.post(`/api/lists/${todo.id}/cards`, { title: "x" })).status, 404, "a deleted list takes no cards");
  assert.equal((await owner.post(`/api/lists/${todo.id}/restore`)).status, 200);
  board = (await owner.get(`/api/boards/${boardId}`)).json;
  assert.deepEqual(board.cards.filter((k: { listId: string }) => k.listId === todo.id).map((k: { id: string }) => k.id).sort(), [a.id, b.id].sort());

  // move the cards instead; undo brings them back to this list
  h.clock.advance(1000);
  assert.equal((await owner.del(`/api/lists/${todo.id}`, { moveTo: doing.id })).status, 200);
  board = (await owner.get(`/api/boards/${boardId}`)).json;
  assert.equal(board.cards.filter((k: { listId: string }) => k.listId === doing.id).length, 2);
  await owner.post(`/api/lists/${todo.id}/restore`);
  board = (await owner.get(`/api/boards/${boardId}`)).json;
  assert.equal(board.cards.filter((k: { listId: string }) => k.listId === todo.id).length, 2);

  // a card archived with its list, restored on its own, lands on a list that exists
  await owner.del(`/api/lists/${todo.id}`, {});
  const r = await owner.patch(`/api/cards/${a.id}`, { archived: false });
  assert.equal(r.status, 200);
  assert.notEqual(r.json.card.listId, todo.id);

  await owner.del(`/api/lists/${doing.id}`, {});
  const last = await owner.del(`/api/lists/${done.id}`, {});
  assert.equal(last.status, 400, "a board keeps at least one list");
});

test("copy a list (cards, labels, checklists; new numbers) and sort it; guests can't change lists", async () => {
  const { h, owner, ws, boardId, lists } = await world();
  const l = lists[0] as { id: string; name: string };
  const label = (await owner.post(`/api/boards/${boardId}/labels`, { name: "Bug", color: "#D93A3F" })).json.label;
  const z = await addCard(owner, l.id, "zeta"), al = await addCard(owner, l.id, "Alpha");
  await owner.patch(`/api/cards/${z.id}`, { labelIds: [label.id], dueDate: "2026-12-20" });
  await owner.patch(`/api/cards/${al.id}`, { dueDate: "2026-12-10", priority: "urgent" });
  const cl = (await owner.post(`/api/cards/${z.id}/checklists`, { title: "Steps" })).json.checklist;
  await owner.post(`/api/checklists/${cl.id}/items`, { text: "Write it" });

  const c = await owner.post(`/api/lists/${l.id}/copy`);
  assert.equal(c.status, 201, JSON.stringify(c.json));
  assert.equal(c.json.list.name, `${l.name} (copy)`);
  assert.equal(c.json.cards.length, 2);
  assert.ok(c.json.cards.every((k: { number: number }) => k.number > al.number), "copies get new numbers");
  const zc = c.json.cards.find((k: { title: string }) => k.title === "zeta");
  assert.deepEqual(zc.labelIds, [label.id]);
  const zd = (await owner.get(`/api/cards/${zc.id}`)).json;
  assert.equal(zd.checklists[0].items[0].text, "Write it");
  const board = (await owner.get(`/api/boards/${boardId}`)).json;
  const pos = (id: string) => board.lists.findIndex((x: { id: string }) => x.id === id);
  assert.equal(pos(c.json.list.id), pos(l.id) + 1, "the copy sits right after the original");

  const order = async () => (await owner.get(`/api/boards/${boardId}`)).json.cards.filter((k: { listId: string }) => k.listId === l.id)
    .sort((x: { position: string }, y: { position: string }) => (x.position < y.position ? -1 : 1)).map((k: { title: string }) => k.title);
  assert.equal((await owner.post(`/api/lists/${l.id}/sort`, { by: "title" })).status, 200);
  assert.deepEqual(await order(), ["Alpha", "zeta"]);
  await owner.post(`/api/lists/${l.id}/sort`, { by: "created" });
  assert.deepEqual(await order(), ["Alpha", "zeta"], "newest first");
  await owner.post(`/api/lists/${l.id}/sort`, { by: "priority" });
  assert.deepEqual(await order(), ["Alpha", "zeta"]);
  await owner.post(`/api/lists/${l.id}/sort`, { by: "due" });
  assert.deepEqual(await order(), ["Alpha", "zeta"]);
  assert.equal((await owner.post(`/api/lists/${l.id}/sort`, { by: "colour" })).status, 400);

  const guest = await join(h, owner, ws, "gus@example.test", "guest", boardId);
  assert.equal((await guest.post(`/api/lists/${l.id}/copy`)).status, 403);
  assert.deepEqual((await guest.get(`/api/cards/${z.id}`)).json.agents, [], "guests don't get the agent list");
  assert.equal((await guest.del(`/api/lists/${l.id}`, {})).status, 403);
  const priv = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Hidden", visibility: "private" })).json.board.id;
  const pl = (await owner.get(`/api/boards/${priv}`)).json.lists[0].id;
  const mem = await join(h, owner, ws, "mem@example.test", "member");
  assert.equal((await mem.post(`/api/lists/${pl}/sort`, { by: "title" })).status, 404, "a list on a board you can't see");
  assert.equal((await mem.post(`/api/lists/${pl}/copy`)).status, 404);
});

test("card-face counts match the card: comments, files (card and comment), checklist items done", async () => {
  const { h, owner, boardId, lists } = await world();
  const k = await addCard(owner, (lists[0] as { id: string }).id, "Counted");
  const other = await addCard(owner, (lists[0] as { id: string }).id, "Empty");
  await owner.post(`/api/cards/${k.id}/comments`, { body: "one" });
  const gone = (await owner.post(`/api/cards/${k.id}/comments`, { body: "two" })).json.comment;
  await owner.del(`/api/comments/${gone.id}`);
  await upload(h, owner, k.id, "a.csv", new TextEncoder().encode("a,b\n"), "text/csv");
  const staged = await upload(h, owner, k.id, "b.csv", new TextEncoder().encode("c,d\n"), "text/csv", { forComment: true });
  const cl = (await owner.post(`/api/cards/${k.id}/checklists`, {})).json.checklist;
  const i1 = (await owner.post(`/api/checklists/${cl.id}/items`, { text: "x" })).json.item;
  await owner.post(`/api/checklists/${cl.id}/items`, { text: "y" });
  await owner.patch(`/api/checklist-items/${i1.id}`, { done: true });
  let cards = (await owner.get(`/api/boards/${boardId}`)).json.cards;
  assert.deepEqual(cards.find((c: { id: string }) => c.id === k.id).counts, { comments: 1, files: 1, items: 2, done: 1, links: 0 }, "a staged file isn't counted yet");
  assert.deepEqual(cards.find((c: { id: string }) => c.id === other.id).counts, { comments: 0, files: 0, items: 0, done: 0, links: 0 });
  await owner.post(`/api/cards/${k.id}/comments`, { body: "", attachmentIds: [staged.id] });
  cards = (await owner.get(`/api/boards/${boardId}`)).json.cards;
  assert.deepEqual(cards.find((c: { id: string }) => c.id === k.id).counts, { comments: 2, files: 2, items: 2, done: 1, links: 0 });
  const withFile = (await owner.get(`/api/cards/${k.id}`)).json.comments.find((c: { files: unknown[] }) => c.files.length);
  await owner.del(`/api/comments/${withFile.id}`);
  cards = (await owner.get(`/api/boards/${boardId}`)).json.cards;
  assert.deepEqual(cards.find((c: { id: string }) => c.id === k.id).counts, { comments: 1, files: 1, items: 2, done: 1, links: 0 }, "a deleted comment's files don't count");
});

test("files on a comment: staged by the commenter, attached on save, shown under it; refused across cards and people", async () => {
  const { h, owner, ws, boardId, lists } = await world();
  const listId = (lists[0] as { id: string }).id;
  const k = await addCard(owner, listId, "Discussed"), k2 = await addCard(owner, listId, "Elsewhere");
  const mem = await join(h, owner, ws, "mia@example.test", "member");
  const f = await upload(h, owner, k.id, "notes.txt", new TextEncoder().encode("hi"), "text/plain", { forComment: true });
  assert.equal(f.commentId, null);
  assert.equal((await owner.post(`/api/cards/${k2.id}/comments`, { body: "wrong card", attachmentIds: [f.id] })).status, 400);
  assert.equal((await mem.post(`/api/cards/${k.id}/comments`, { body: "not mine", attachmentIds: [f.id] })).status, 400);
  const c = await owner.post(`/api/cards/${k.id}/comments`, { body: "see file", attachmentIds: [f.id] });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  assert.equal(c.json.comment.files[0].id, f.id);
  assert.equal((await owner.post(`/api/cards/${k.id}/comments`, { body: "again", attachmentIds: [f.id] })).status, 400, "a file goes on one comment");
  const d = (await owner.get(`/api/cards/${k.id}`)).json;
  assert.equal(d.attachments.length, 0, "a comment's files aren't the card's own");
  assert.equal(d.comments[0].files[0].fileName, "notes.txt");
  assert.ok(Array.isArray(d.agents));
  assert.equal((await owner.post(`/api/cards/${k.id}/comments`, { body: "  " })).status, 400);

  // a private board the member can't see: no uploads to its cards, no comments
  const priv = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Secret", visibility: "private" })).json.board.id;
  const pl = (await owner.get(`/api/boards/${priv}`)).json.lists[0].id;
  const pk = await addCard(owner, pl, "Hidden");
  assert.equal((await mem.post(`/api/cards/${pk.id}/attachments`, { fileName: "x.txt", mime: "text/plain", size: 2, forComment: true })).status, 404);
  assert.equal((await mem.post(`/api/cards/${pk.id}/comments`, { body: "hi" })).status, 404);
  void boardId;
});

test("image uploads get a 640 px thumbnail; the original is kept", async () => {
  const { h, owner, lists } = await world();
  const k = await addCard(owner, (lists[0] as { id: string }).id, "Photos");
  const big = new Uint8Array(await sharp({ create: { width: 1600, height: 900, channels: 3, background: "#3366aa" } }).png().toBuffer());
  const a = await upload(h, owner, k.id, "wide.png", big, "image/png");
  const blobs = (h.storage as unknown as { blobs: { map: Map<string, Uint8Array> } }).blobs.map;
  const thumbKey = [...blobs.keys()].find((x) => x.endsWith(".thumb"));
  assert.ok(thumbKey, "a thumbnail was stored");
  const m = await sharp(blobs.get(thumbKey as string)).metadata();
  assert.equal(m.width, 640);
  assert.equal(m.height, 360);
  assert.ok(a.previewUrl);
  const full = await owner.get(`/api/attachments/${a.id}/url?inline=1`);
  assert.equal(full.status, 200);
  const small = new Uint8Array(await sharp({ create: { width: 200, height: 100, channels: 3, background: "#000" } }).png().toBuffer());
  await upload(h, owner, k.id, "small.png", small, "image/png");
  assert.equal([...blobs.keys()].filter((x) => x.endsWith(".thumb")).length, 1, "small images show as they are");
  await upload(h, owner, k.id, "broken.png", new TextEncoder().encode("not a png"), "image/png"); // best effort: no thumbnail, no error
});

test("move a card to another board from the detail: both boards must be visible; number, alias, labels, owner", async () => {
  const { h, owner, ws, boardId, lists } = await world();
  const k = await addCard(owner, (lists[0] as { id: string }).id, "Travels");
  const label = (await owner.post(`/api/boards/${boardId}/labels`, { name: "x", color: "#D93A3F" })).json.label;
  await owner.patch(`/api/cards/${k.id}`, { labelIds: [label.id] });
  const priv = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Private", visibility: "private" })).json.board.id;
  const pl = (await owner.get(`/api/boards/${priv}`)).json.lists[0].id;
  const mem = await join(h, owner, ws, "max@example.test", "member");
  assert.equal((await mem.patch(`/api/cards/${k.id}`, { boardId: priv, listId: pl })).status, 404, "can't move onto a board you can't see");
  const pk = await addCard(owner, pl, "Hidden");
  assert.equal((await mem.patch(`/api/cards/${pk.id}`, { boardId, listId: (lists[0] as { id: string }).id })).status, 404, "can't move a card you can't see");
  const r = await owner.patch(`/api/cards/${k.id}`, { boardId: priv, listId: pl });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.card.boardId, priv);
  assert.deepEqual(r.json.card.labelIds, [], "labels stay behind");
  assert.notEqual(r.json.card.number, k.number, "PRI-1 is taken by Hidden, so it gets the next number");
  const old = await owner.get(`/api/boards/${boardId}/cards/${k.number}`);
  assert.equal(old.json.moved, true, "the old reference still finds it");
  assert.equal((await mem.get(`/api/boards/${boardId}/cards/${k.number}`)).status, 404, "but not for someone who can't see where it went");
});

test("members resend and revoke the invites they sent; not someone else's; staff manage all", async () => {
  const { h, owner, ws, boardId } = await world();
  const mem = await join(h, owner, ws, "meg@example.test", "member");
  const mine = await mem.post(`/api/workspaces/${ws}/invitations`, { email: "guest1@example.test", role: "guest", boardId });
  assert.equal(mine.status, 201, JSON.stringify(mine.json));
  const theirs = (await owner.post(`/api/workspaces/${ws}/invitations`, { email: "guest2@example.test", role: "guest", boardId })).json.invitation;
  const list = (await mem.get(`/api/workspaces/${ws}/members`)).json.invitations.map((i: { email: string }) => i.email);
  assert.deepEqual(list, ["guest1@example.test"], "members see the invites they sent");
  const share = (await mem.get(`/api/boards/${boardId}/members`)).json.invitations;
  assert.equal(share.find((i: { id: string }) => i.id === mine.json.invitation.id).canManage, true);
  assert.equal(share.find((i: { id: string }) => i.id === theirs.id).canManage, false);
  assert.equal((await mem.post(`/api/workspaces/${ws}/invitations/${theirs.id}/resend`)).status, 403);
  assert.equal((await mem.del(`/api/workspaces/${ws}/invitations/${theirs.id}`)).status, 403);
  assert.equal((await mem.post(`/api/workspaces/${ws}/invitations/${mine.json.invitation.id}/resend`)).status, 200);
  assert.equal((await mem.del(`/api/workspaces/${ws}/invitations/${mine.json.invitation.id}`)).status, 200);
  assert.equal((await owner.del(`/api/workspaces/${ws}/invitations/${theirs.id}`)).status, 200);
  assert.equal((await owner.get(`/api/workspaces/${ws}/members`)).json.invitations.length, 0);
});

test("Layout › Open the workspace on: admins set it, everyone gets it", async () => {
  const { h, owner, ws } = await world();
  const mem = await join(h, owner, ws, "mo@example.test", "member");
  assert.equal((await mem.patch(`/api/workspaces/${ws}`, { startPage: "decisions" })).status, 403);
  assert.equal((await owner.patch(`/api/workspaces/${ws}`, { startPage: "board" })).status, 400);
  assert.equal((await owner.patch(`/api/workspaces/${ws}`, { startPage: "decisions" })).status, 200);
  const me = (await mem.get("/api/me")).json;
  assert.equal(me.workspaces.find((w: { id: string }) => w.id === ws).startPage, "decisions");
});
