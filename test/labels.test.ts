// SPDX-License-Identifier: FSL-1.1-MIT
// Board labels (SPEC §7 Board menu › Labels, card label picker; §3.1 "Edit board … labels": owner, admin, member, not
// guests; §14 undo): new boards get the default labels; create, rename, recolour, delete with Undo; permissions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, removals } from "../src/server/db/schema.ts";
import { DEFAULT_LABELS } from "../src/server/routes/boards.ts";
import { finishRemovals, UNDO_MS } from "../src/server/removals.ts";

type B = ReturnType<typeof browser>;
interface L { id: string; name: string; color: string; position: string }

async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return b;
}

async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const boardId = r.json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  return { h, owner, ws, boardId, listId: full.lists[0].id as string, labels: full.labels as L[] };
}

test("a new board starts with the default labels, in order, without extra activity", async () => {
  const w = await world();
  assert.deepEqual(w.labels.map((l) => [l.name, l.color]), DEFAULT_LABELS.map(([n, c]) => [n, c]));
  assert.deepEqual(w.labels.map((l) => l.name), ["Bug", "Feature", "Design", "Ops", "Research"]);
  const sorted = [...w.labels].sort((a, b) => (a.position < b.position ? -1 : 1));
  assert.deepEqual(sorted.map((l) => l.id), w.labels.map((l) => l.id));
  const ev = await w.h.db.select().from(activityEvents).where(eq(activityEvents.boardId, w.boardId));
  assert.deepEqual(ev.map((e) => e.type), ["board_created"]);
  await w.h.close();
});

test("create, rename and recolour a label; bad input is refused; every change logs an event", async () => {
  const w = await world();
  const c = await w.owner.post(`/api/boards/${w.boardId}/labels`, { name: "  Spec  ", color: "#0369A1" });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  assert.equal(c.json.label.name, "Spec");
  const all = (await w.owner.get(`/api/boards/${w.boardId}`)).json.labels as L[];
  assert.equal(all[all.length - 1]!.id, c.json.label.id, "a new label goes last");

  const r = await w.owner.patch(`/api/labels/${c.json.label.id}`, { name: "Specs", color: "#4D7C0F" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.label.name, r.json.label.color], ["Specs", "green"], "an old hex is stored as its palette key");

  for (const bad of [{ name: "x", color: "purple" }, { name: "x".repeat(41), color: "#0369A1" }]) assert.equal((await w.owner.post(`/api/boards/${w.boardId}/labels`, bad)).status, 400, JSON.stringify(bad));
  // 1.17.3: no colour is no longer refused; the server picks one (test/release-1-17-3-default-colors.test.ts)
  assert.equal((await w.owner.patch(`/api/labels/${c.json.label.id}`, { color: "#12345" })).status, 400);
  assert.equal((await w.owner.patch("/api/labels/not-a-uuid", { name: "x" })).status, 404);
  assert.equal((await w.owner.patch("/api/labels/00000000-0000-4000-8000-000000000000", { name: "x" })).status, 404);

  const types = (await w.h.db.select().from(activityEvents).where(eq(activityEvents.boardId, w.boardId))).map((e) => e.type);
  for (const t of ["label_added", "label_updated"]) assert.ok(types.includes(t), t);
  await w.h.close();
});

test("delete a label: it leaves its cards at once; Undo (only by whoever deleted it, inside the window) puts both back", async () => {
  const w = await world();
  const bug = w.labels.find((l) => l.name === "Bug")!;
  const k1 = (await w.owner.post(`/api/lists/${w.listId}/cards`, { title: "Refund fails" })).json.card;
  const k2 = (await w.owner.post(`/api/lists/${w.listId}/cards`, { title: "Receipt typo" })).json.card;
  for (const k of [k1, k2]) assert.equal((await w.owner.patch(`/api/cards/${k.id}`, { labelIds: [bug.id] })).status, 200);

  const d = await w.owner.del(`/api/labels/${bug.id}`);
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.ok(d.json.undo?.id);
  let b = (await w.owner.get(`/api/boards/${w.boardId}`)).json;
  assert.equal(b.labels.some((l: L) => l.id === bug.id), false);
  assert.ok(b.cards.every((k: { labelIds: string[] }) => !k.labelIds.includes(bug.id)));
  // the generic removals undo doesn't take labels
  assert.equal((await w.owner.post(`/api/removals/${d.json.undo.id}/undo`)).status, 404);

  // someone else who can edit the board can't undo your delete
  const mia = await join(w.h, w.owner, w.ws, "mia@example.test", "member");
  assert.equal((await mia.post(`/api/labels/${bug.id}/restore`)).status, 404);

  w.h.clock.advance(5e3);
  const u = await w.owner.post(`/api/labels/${bug.id}/restore`);
  assert.equal(u.status, 200, JSON.stringify(u.json));
  assert.deepEqual([u.json.label.id, u.json.label.name, u.json.label.color, u.json.label.position], [bug.id, bug.name, bug.color, bug.position]);
  assert.deepEqual([...u.json.cardIds].sort(), [k1.id, k2.id].sort());
  b = (await w.owner.get(`/api/boards/${w.boardId}`)).json;
  assert.deepEqual(b.labels.map((l: L) => l.id), w.labels.map((l) => l.id), "back in its place");
  assert.ok(b.cards.every((k: { labelIds: string[] }) => k.labelIds.includes(bug.id)));
  assert.equal((await w.owner.post(`/api/labels/${bug.id}/restore`)).status, 404, "a second undo finds nothing");
  const types = (await w.h.db.select().from(activityEvents).where(eq(activityEvents.boardId, w.boardId))).map((e) => e.type);
  for (const t of ["label_deleted", "label_restored"]) assert.ok(types.includes(t), t);
  await w.h.close();
});

test("a label delete can't be undone after the window; the job clears it without emails", async () => {
  const w = await world();
  const ops = w.labels.find((l) => l.name === "Ops")!;
  assert.equal((await w.owner.del(`/api/labels/${ops.id}`)).status, 200);
  w.h.clock.advance(UNDO_MS);
  assert.equal((await w.owner.post(`/api/labels/${ops.id}/restore`)).status, 410);
  const sent = w.h.mailer.sent.length;
  await finishRemovals({ db: w.h.db, env: w.h.env, mailer: w.h.mailer, now: w.h.clock.now }, w.h.clock.now());
  assert.equal((await w.h.db.select().from(removals)).length, 0);
  assert.equal(w.h.mailer.sent.length, sent);
  assert.equal((await w.owner.post(`/api/labels/${ops.id}/restore`)).status, 404);
  assert.equal((await w.owner.get(`/api/boards/${w.boardId}`)).json.labels.some((l: L) => l.id === ops.id), false);
  await w.h.close();
});

test("guests can't create, change, delete or restore labels; members can; outsiders get 404", async () => {
  const w = await world();
  const guest = await join(w.h, w.owner, w.ws, "gus@example.test", "guest", w.boardId);
  const member = await join(w.h, w.owner, w.ws, "mel@example.test", "member");
  const lab = w.labels[0]!;
  assert.equal((await guest.get(`/api/boards/${w.boardId}`)).status, 200, "the guest can see the board");
  assert.equal((await guest.post(`/api/boards/${w.boardId}/labels`, { name: "Mine", color: "#3343B8" })).status, 403);
  assert.equal((await guest.patch(`/api/labels/${lab.id}`, { name: "Renamed" })).status, 403);
  assert.equal((await guest.del(`/api/labels/${lab.id}`)).status, 403);

  const m = await member.post(`/api/boards/${w.boardId}/labels`, { name: "Member's", color: "#3343B8" });
  assert.equal(m.status, 201, JSON.stringify(m.json));
  assert.equal((await member.patch(`/api/labels/${m.json.label.id}`, { name: "Members" })).status, 200);
  assert.equal((await member.del(`/api/labels/${m.json.label.id}`)).status, 200);
  assert.equal((await guest.post(`/api/labels/${m.json.label.id}/restore`)).status, 404, "only whoever deleted it");

  // a private board the guest isn't on: 404, never 403
  const priv = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", visibility: "private" })).json.board;
  const pl = (await w.owner.get(`/api/boards/${priv.id}`)).json.labels[0] as L;
  assert.equal((await guest.post(`/api/boards/${priv.id}/labels`, { name: "x", color: "#3343B8" })).status, 404);
  assert.equal((await member.patch(`/api/labels/${pl.id}`, { name: "x" })).status, 404);
  assert.equal((await member.del(`/api/labels/${pl.id}`)).status, 404);

  // another workspace sees nothing
  const eve = browser(w.h, "198.51.100.9");
  await eve.post("/api/auth/signup", { name: "Eve Out", email: "eve@example.test", password: "a long passphrase" });
  await eve.post("/api/workspaces", { name: "Elsewhere" });
  assert.equal((await eve.post(`/api/boards/${w.boardId}/labels`, { name: "x", color: "#3343B8" })).status, 404);
  assert.equal((await eve.patch(`/api/labels/${lab.id}`, { name: "x" })).status, 404);
  assert.equal((await eve.del(`/api/labels/${lab.id}`)).status, 404);
  await w.h.close();
});
