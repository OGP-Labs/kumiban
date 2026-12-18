// SPDX-License-Identifier: FSL-1.1-MIT
// Release 1.3.3: Home › Cards that need you (open cards you own on boards you see, not
// done, not in the board's last list, soonest due then most recently changed, with the total; hidden for guests and
// in a workspace with no cards) and Recently opened (up to 4, only with more than 4 boards and 2 or more opened).
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { NEEDS_YOU_MAX } from "../src/server/routes/search.ts";
import { NY_CAP, RECENT_MAX, dueChip, recentToShow } from "../src/web/ui/lib/home-view.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h, `203.0.113.${Math.floor(Math.random() * 200) + 20}`);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return b;
}
async function newBoard(b: B, ws: string, name: string, extra: Record<string, unknown> = {}) {
  const r = await b.post(`/api/workspaces/${ws}/boards`, { name, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const full = (await b.get(`/api/boards/${r.json.board.id}`)).json;
  return { id: r.json.board.id as string, lists: (full.lists as { id: string; name: string }[]) };
}
async function card(b: B, list: string, title: string, dueDate?: string) {
  const r = await b.post(`/api/lists/${list}/cards`, { title });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  if (dueDate) assert.equal((await b.patch(`/api/cards/${r.json.card.id}`, { dueDate })).status, 200);
  return r.json.card as { id: string; ref: string };
}
type Home = { recent: string[]; needsYou: { ref: string; title: string; listName: string; board: { name: string } }[]; needsYouTotal: number; hasCards: boolean };
const home = async (b: B, ws: string) => (await b.get(`/api/workspaces/${ws}/home`)).json as Home;

test("cards that need you: yours, open, not done, not in the last list, on boards you see; due first, then latest change", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const member = await join(h, owner, ws, "mo@example.test", "member");
  let r = await home(member, ws);
  assert.deepEqual([r.needsYou.length, r.needsYouTotal, r.hasCards], [0, 0, false], "no cards yet: the section stays hidden");

  const bd = await newBoard(owner, ws, "Payments");
  const [first, second] = bd.lists, last = bd.lists[bd.lists.length - 1]!;
  assert.ok(first && second && bd.lists.length > 2);
  await card(owner, first.id, "Someone else's card");
  r = await home(member, ws);
  assert.deepEqual([r.needsYouTotal, r.hasCards], [0, true], "cards exist but none of them are yours: the empty box");

  const later = await card(member, first.id, "Due later", "2031-03-01");
  const sooner = await card(member, second.id, "Due sooner", "2031-01-01");
  const newer = await card(member, first.id, "No date, changed last");
  h.clock.advance(60e3);
  const older = await card(member, first.id, "No date, changed first");
  h.clock.advance(60e3);
  await member.patch(`/api/cards/${newer.id}`, { title: "No date, changed last" });
  const doneCard = await card(member, first.id, "Done one");
  await member.patch(`/api/cards/${doneCard.id}`, { done: true });
  const inLast = await card(member, first.id, "Shipped");
  assert.equal((await member.patch(`/api/cards/${inLast.id}`, { listId: last.id })).status, 200);
  // a private board the member can't see: the owner's card there never counts, and neither would the member's
  const secret = await newBoard(owner, ws, "Secret", { visibility: "private" });
  await card(owner, secret.lists[0]!.id, "Hidden");

  r = await home(member, ws);
  assert.deepEqual(r.needsYou.map((k) => k.ref), [sooner.ref, later.ref, newer.ref, older.ref]);
  assert.equal(r.needsYouTotal, 4);
  assert.equal(r.needsYou[0]!.listName, second.name);
  assert.equal(r.needsYou[0]!.board.name, "Payments");

  // archiving the last list makes the one before it the last
  const beforeLast = bd.lists[bd.lists.length - 2]!;
  assert.equal((await member.patch(`/api/cards/${older.id}`, { listId: beforeLast.id })).status, 200);
  assert.equal((await home(member, ws)).needsYouTotal, 4, "not the last list yet");
  assert.equal((await owner.patch(`/api/lists/${last.id}`, { archived: true })).status, 200);
  r = await home(member, ws);
  assert.deepEqual(r.needsYou.map((k) => k.ref), [sooner.ref, later.ref, newer.ref]);
  await h.close();
});

test("cards that need you: hidden for guests", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const bd = await newBoard(owner, ws, "Shared");
  const guest = await join(h, owner, ws, "gus@example.test", "guest", bd.id);
  await card(owner, bd.lists[0]!.id, "A card");
  const r = await home(guest, ws);
  assert.deepEqual([r.needsYou.length, r.needsYouTotal, r.hasCards], [0, 0, false]);
  await h.close();
});

test("recently opened: at most 4 from the server", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  for (const n of ["A", "B", "C", "D", "E", "F"]) { const bd = await newBoard(owner, ws, `Board ${n}`); await owner.get(`/api/boards/${bd.id}`); }
  assert.equal((await home(owner, ws)).recent.length, RECENT_MAX);
  await h.close();
});

test("pure: due chip, Recently opened rule, caps", () => {
  const now = new Date(2031, 0, 10, 15);
  assert.deepEqual(dueChip("2031-01-09", now), { text: "Overdue · Jan 9", cls: "c-bad" });
  assert.deepEqual(dueChip("2031-01-10", now), { text: "Today · Jan 10", cls: "c-n" });
  assert.deepEqual(dueChip("2031-01-11", now), { text: "Tomorrow · Jan 11", cls: "c-n" });
  assert.deepEqual(dueChip("2031-01-12", now), { text: "Jan 12", cls: "c-n" });
  assert.deepEqual(dueChip("2031-01-20", now), { text: "Jan 20", cls: "c-n" });
  const five = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
  assert.deepEqual(recentToShow(["a", "b"], five.slice(0, 4)), [], "4 boards or fewer: not shown");
  assert.deepEqual(recentToShow(["a"], five), [], "only one opened: not shown");
  assert.deepEqual(recentToShow(["e", "gone", "a"], five).map((b) => b.id), ["e", "a"]);
  assert.equal(recentToShow(["a", "b", "c", "d", "e"], five).length, 4);
  assert.deepEqual([NY_CAP, NEEDS_YOU_MAX], [5, 100]);
});
