// SPDX-License-Identifier: FSL-1.1-MIT
// The card detail (milestone 3): checklists with undo, comments, attachments through signed URLs, Markdown, activity.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, APP_URL } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { setUp } from "./helpers.ts";
import { renderMarkdown, splitRecommendation } from "../src/web/ui/lib/markdown.ts";
import { purgeDeleted } from "../src/server/purge.ts";

type B = ReturnType<typeof browser>;

async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return b;
}

// a board with one card; `private` boards are seen only by the people added to them
async function world(o: { visibility?: "workspace" | "private" } = {}) {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", visibility: o.visibility ?? "workspace" });
  const boardId = r.json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const k = await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" });
  assert.equal(k.status, 201);
  return { h, owner, ws, boardId, cardId: k.json.card.id as string };
}

// PUT the bytes to a signed upload URL (the memory driver serves it from this app)
const putFile = (h: H, url: string, bytes: Uint8Array<ArrayBuffer>, mime: string) =>
  h.app.request(url, { method: "PUT", headers: { origin: APP_URL, "content-type": mime, "content-length": String(bytes.byteLength) }, body: bytes });

test("Markdown renders safely: raw HTML is text, javascript: links are dropped, links open in a new tab", () => {
  const out = renderMarkdown("<script>alert(1)</script>\n\n**bold** [x](javascript:alert(1)) https://example.test\n\n- [ ] todo\n- [x] done\n\n<img src=x onerror=alert(1)>");
  assert.ok(!out.includes("<script"), out);
  assert.ok(out.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), out);
  assert.ok(!out.includes("<img"), out);
  assert.ok(!/href="javascript:/i.test(out), out);
  assert.ok(out.includes("<strong>bold</strong>"));
  assert.ok(out.includes('href="https://example.test" target="_blank" rel="noopener noreferrer nofollow"'), out);
  assert.ok(out.includes('<ul class="mdtask">') && out.includes('<li><span class="mdck"></span>todo</li>') && out.includes('<li class="on"><span class="mdck">✓</span>done</li>'), out);
});

test("Markdown links only real URLs: file names like CHANGELOG.md stay text", () => {
  const out = renderMarkdown("Write it into CHANGELOG.md and DECISIONS.md, see https://example.test/x");
  assert.ok(!out.includes('href="http://CHANGELOG.md"'));
  assert.equal((out.match(/<a /g) ?? []).length, 1);
  assert.ok(out.includes('href="https://example.test/x"'));
});

test("checklists: add, tick, move between checklists, delete and undo an item, activity is logged", async () => {
  const { h, owner, cardId } = await world();
  const a = await owner.post(`/api/cards/${cardId}/checklists`, { title: "Launch" });
  assert.equal(a.status, 201);
  const b = await owner.post(`/api/cards/${cardId}/checklists`, {});
  assert.equal(b.json.checklist.title, "Checklist");
  const i1 = (await owner.post(`/api/checklists/${a.json.checklist.id}/items`, { text: "Write tests" })).json.item;
  const i2 = (await owner.post(`/api/checklists/${a.json.checklist.id}/items`, { text: "Ship it" })).json.item;
  assert.ok(i1.position < i2.position);
  assert.equal((await owner.patch(`/api/checklist-items/${i1.id}`, { done: true })).json.item.done, true);
  assert.equal((await owner.patch(`/api/checklist-items/${i2.id}`, { checklistId: b.json.checklist.id })).json.item.checklistId, b.json.checklist.id);

  // delete, then Undo restores the row
  assert.equal((await owner.del(`/api/checklist-items/${i1.id}`)).status, 200);
  let d = (await owner.get(`/api/cards/${cardId}`)).json;
  assert.deepEqual(d.checklists.find((l: { id: string }) => l.id === a.json.checklist.id).items, []);
  assert.equal((await owner.patch(`/api/checklist-items/${i1.id}`, { done: false })).status, 404, "a deleted item can't be edited");
  assert.equal((await owner.post(`/api/checklist-items/${i1.id}/restore`)).status, 200);
  d = (await owner.get(`/api/cards/${cardId}`)).json;
  const back = d.checklists.find((l: { id: string }) => l.id === a.json.checklist.id).items;
  assert.deepEqual(back.map((i: { text: string; done: boolean }) => [i.text, i.done]), [["Write tests", true]]);
  assert.equal((await owner.post(`/api/checklist-items/${i1.id}/restore`)).status, 404, "restoring twice finds nothing deleted");

  // a whole checklist: delete and undo
  assert.equal((await owner.del(`/api/checklists/${b.json.checklist.id}`)).status, 200);
  assert.equal((await owner.get(`/api/cards/${cardId}`)).json.checklists.length, 1);
  assert.equal((await owner.post(`/api/checklists/${b.json.checklist.id}/restore`)).status, 200);
  d = (await owner.get(`/api/cards/${cardId}`)).json;
  assert.equal(d.checklists.length, 2);
  const types = d.activity.map((e: { type: string }) => e.type);
  for (const t of ["checklist_added", "checklist_item_done", "checklist_item_deleted", "checklist_item_restored", "checklist_deleted"]) assert.ok(types.includes(t), t);

  // purge drops what stayed deleted for 30 days
  await owner.del(`/api/checklist-items/${i1.id}`);
  assert.equal((await purgeDeleted(h.db, new Date(h.clock.now().getTime() + 31 * 86400e3), h.storage)).rows, 1);
});

test("comments: author edits, others can't; owner deletes with undo; the Activity drawer lists them", async () => {
  const { h, owner, ws, boardId, cardId } = await world();
  const mem = await join(h, owner, ws, "ben@example.test", "member");
  const c1 = await mem.post(`/api/cards/${cardId}/comments`, { body: "Looks good @Ana Ruiz <b>hi</b>" });
  assert.equal(c1.status, 201);
  assert.equal(c1.json.comment.body, "Looks good @Ana Ruiz <b>hi</b>", "stored as text; the client renders it as text");
  assert.equal((await owner.patch(`/api/comments/${c1.json.comment.id}`, { body: "hijack" })).status, 403);
  const e = await mem.patch(`/api/comments/${c1.json.comment.id}`, { body: "Looks great" });
  assert.equal(e.json.comment.body, "Looks great");
  assert.ok(e.json.comment.editedAt);
  const c2 = await owner.post(`/api/cards/${cardId}/comments`, { body: "x".repeat(200) });
  assert.equal((await mem.del(`/api/comments/${c2.json.comment.id}`)).status, 403, "members delete only their own");
  assert.equal((await owner.del(`/api/comments/${c1.json.comment.id}`)).status, 200, "owners and admins may delete any");
  assert.equal((await owner.get(`/api/cards/${cardId}`)).json.comments.length, 1);
  assert.equal((await owner.post(`/api/comments/${c1.json.comment.id}/restore`)).status, 200);
  const act = (await owner.get(`/api/boards/${boardId}/activity`)).json;
  assert.equal(act.comments.length, 2);
  assert.deepEqual(act.comments.map((x: { excerpt: string }) => x.excerpt.length).sort(), [11, 90]);
  assert.equal(act.cards[0].ref, "PAY-1");
  // the people who can be @mentioned are the people who can see the board
  assert.deepEqual((await mem.get(`/api/cards/${cardId}`)).json.people.map((p: { name: string }) => p.name).sort(), ["Ana Ruiz", "ben"]);
});

test("attachments: upload through a signed URL, refused for a board you can't see and over the size limit", async () => {
  const { h, owner, ws, cardId } = await world({ visibility: "private" });
  const mem = await join(h, owner, ws, "ben@example.test", "member"); // not on the private board
  const bytes = new TextEncoder().encode("a,b\n1,2\n");

  assert.equal((await mem.post(`/api/cards/${cardId}/attachments`, { fileName: "x.csv", mime: "text/csv", size: bytes.byteLength })).status, 404, "can't see the board: 404");
  const big = await owner.post(`/api/cards/${cardId}/attachments`, { fileName: "huge.csv", mime: "text/csv", size: 251 * 1024 * 1024 });
  assert.equal(big.status, 413);
  assert.match(big.json.error.message, /“huge.csv” is 251 MB, over the 250 MB limit/);
  const exe = await owner.post(`/api/cards/${cardId}/attachments`, { fileName: "setup.EXE", size: 10 });
  assert.equal(exe.status, 400);
  assert.match(exe.json.error.message, /Zip it/);

  const s = await owner.post(`/api/cards/${cardId}/attachments`, { fileName: "data.csv", mime: "text/csv", size: bytes.byteLength });
  assert.equal(s.status, 201);
  const id = s.json.attachment.id as string;
  assert.equal((await owner.get(`/api/cards/${cardId}`)).json.attachments.length, 0, "pending until confirmed");
  // more bytes than announced are refused by the upload URL itself
  assert.equal((await putFile(h, s.json.upload.url, new Uint8Array(bytes.byteLength + 5), "text/csv")).status, 413);
  assert.equal((await owner.post(`/api/attachments/${id}/complete`)).status, 409, "nothing stored yet");
  assert.equal((await putFile(h, s.json.upload.url, bytes, "text/csv")).status, 204);
  const done = await owner.post(`/api/attachments/${id}/complete`);
  assert.equal(done.status, 200);
  assert.equal(done.json.attachment.status, "ready");

  // signed download URLs only for people who can see the card; the file downloads, never renders
  assert.equal((await mem.get(`/api/attachments/${id}/url`)).status, 404);
  const u = await owner.get(`/api/attachments/${id}/url`);
  assert.equal(u.status, 200);
  const f = await h.app.request(u.json.url);
  assert.equal(f.status, 200);
  assert.equal(await f.text(), "a,b\n1,2\n");
  assert.match(f.headers.get("content-disposition") ?? "", /^attachment; filename="data.csv"/);
  assert.equal(f.headers.get("content-type"), "application/octet-stream");
  assert.equal(f.headers.get("x-content-type-options"), "nosniff");
  // a tampered or expired token is refused
  assert.equal((await h.app.request(u.json.url.replace(/.(.{5})$/, (_m: string, rest: string) => (_m[0] === "A" ? "B" : "A") + rest))).status, 403);
  h.clock.advance(10 * 60e3);
  assert.equal((await h.app.request(u.json.url)).status, 403);

  // the file moves with its card to another board
  const other = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Archive", visibility: "private" });
  const otherList = (await owner.get(`/api/boards/${other.json.board.id}`)).json.lists[0].id;
  assert.equal((await owner.patch(`/api/cards/${cardId}`, { boardId: other.json.board.id, listId: otherList })).status, 200);
  assert.equal((await owner.get(`/api/attachments/${id}/url`)).status, 200);
  assert.equal((await owner.get(`/api/cards/${cardId}`)).json.attachments.length, 1);

  // delete and undo
  assert.equal((await owner.del(`/api/attachments/${id}`)).status, 200);
  assert.equal((await owner.get(`/api/attachments/${id}/url`)).status, 404);
  assert.equal((await owner.post(`/api/attachments/${id}/restore`)).status, 200);
  assert.equal((await owner.get(`/api/cards/${cardId}`)).json.attachments.length, 1);
});

test("an upload larger than its limit is refused when confirmed, and a SVG never previews inline", async () => {
  const { h, owner, boardId, cardId } = await world();
  const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
  const s = await owner.post(`/api/cards/${cardId}/attachments`, { fileName: "a.svg", mime: "image/svg+xml", size: svg.byteLength });
  await putFile(h, s.json.upload.url, svg, "image/svg+xml");
  const done = await owner.post(`/api/attachments/${s.json.attachment.id}/complete`);
  assert.equal(done.json.attachment.previewUrl, null);
  const u = (await owner.get(`/api/attachments/${s.json.attachment.id}/url?inline=1`)).json.url;
  assert.equal((await h.app.request(u)).headers.get("content-type"), "application/octet-stream");

  // board photo: images only, max 5 MB, then usable as the background
  assert.equal((await owner.post(`/api/boards/${boardId}/background-photo`, { fileName: "bg.png", mime: "image/png", size: 6 * 1024 * 1024 })).status, 413);
  assert.equal((await owner.post(`/api/boards/${boardId}/background-photo`, { fileName: "bg.pdf", mime: "application/pdf", size: 10 })).status, 400);
  const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  const bg = await owner.post(`/api/boards/${boardId}/background-photo`, { fileName: "bg.png", mime: "image/png", size: png.byteLength });
  assert.equal((await owner.patch(`/api/boards/${boardId}`, { background: { kind: "image", value: bg.json.attachment.id } })).status, 400, "not uploaded yet");
  await putFile(h, bg.json.upload.url, png, "image/png");
  assert.equal((await owner.post(`/api/attachments/${bg.json.attachment.id}/complete`)).status, 200);
  assert.equal((await owner.patch(`/api/boards/${boardId}`, { background: { kind: "image", value: bg.json.attachment.id } })).status, 200);
  const board = (await owner.get(`/api/boards/${boardId}`)).json;
  const img = await h.app.request(board.backgroundUrl);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.match(img.headers.get("content-disposition") ?? "", /^inline/);
});

test("the card detail is 404 for people who can't see the board; guests edit cards but not the board photo", async () => {
  const { h, owner, ws, boardId, cardId } = await world({ visibility: "private" });
  const mem = await join(h, owner, ws, "ben@example.test", "member");
  assert.equal((await mem.get(`/api/cards/${cardId}`)).status, 404);
  assert.equal((await mem.post(`/api/cards/${cardId}/comments`, { body: "hi" })).status, 404);
  assert.equal((await mem.post(`/api/cards/${cardId}/checklists`, {})).status, 404);
  const guest = await join(h, owner, ws, "gil@example.test", "guest", boardId);
  const asGuest = await guest.get(`/api/cards/${cardId}`);
  assert.equal(asGuest.status, 200);
  // the @ picker's role and job title go only to people who aren't guests
  assert.ok((asGuest.json.people as Record<string, unknown>[]).every((p) => p.role === undefined && p.title === undefined));
  const asOwner = (await owner.get(`/api/cards/${cardId}`)).json.people as { role?: string; guest?: boolean }[];
  assert.ok(asOwner.some((p) => p.role === "owner"));
  assert.ok(asOwner.some((p) => p.guest && p.role === "guest"));
  assert.equal((await guest.post(`/api/cards/${cardId}/checklists`, { title: "Guest list" })).status, 201);
  assert.equal((await guest.post(`/api/boards/${boardId}/background-photo`, { fileName: "bg.png", mime: "image/png", size: 10 })).status, 403);
});

test("decision context: a line starting Recommendation: becomes its own block; code and the rest stay Markdown (CD-2)", () => {
  assert.deepEqual(splitRecommendation("Two ways to go.\n\nRecommendation: A. Capped retries.\nRunbook: https://example.test/r\n\nMore notes."), [
    { rec: false, md: "Two ways to go.\n" },
    { rec: true, md: "A. Capped retries.\nRunbook: https://example.test/r" },
    { rec: false, md: "\nMore notes." },
  ]);
  assert.deepEqual(splitRecommendation("**Recommendation:** ship it\n- but watch errors"), [{ rec: true, md: "ship it" }, { rec: false, md: "- but watch errors" }]);
  assert.deepEqual(splitRecommendation("```\nRecommendation: not this one\n```"), [{ rec: false, md: "```\nRecommendation: not this one\n```" }]);
  assert.deepEqual(splitRecommendation("No recommendation here."), [{ rec: false, md: "No recommendation here." }]);
  // each part still goes through the safe renderer: raw HTML stays text
  const [rec] = splitRecommendation("Recommendation: <img src=x onerror=alert(1)> **B**");
  assert.ok(rec?.rec);
  assert.ok(!renderMarkdown(rec!.md).includes("<img"));
});
