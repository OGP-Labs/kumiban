// SPDX-License-Identifier: FSL-1.1-MIT
// 1.12.0: card assigned to me (email and Slack DM now), card moved (the owner and the people on it, never the
// mover nor the mover's agent's owner), the four new preference rows (stored, defaults, enforced), visibility.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeMemoryDatabases } from "../src/server/db/index.ts";
import { DEFAULT_MATRIX } from "../src/server/notify/prefs.ts";
import { MOVE_QUIET_MS } from "../src/server/notify/notices.ts";
import { ok, world } from "./release-1-12-0-notify-world.ts";
import type { W } from "./release-1-12-0-notify-world.ts";

after(() => closeMemoryDatabases());
const ANA = "ana@example.test", MAREK = "marek@example.test";
const prefsOf = async (w: W, b: W["ana"]) => (await ok<{ prefs: { events: Record<string, { email: boolean; slack: boolean }> } }>(b.get("/api/me/notifications"))).prefs;
async function setPref(w: W, b: W["ana"], ev: string, v: { email: boolean; slack: boolean }) {
  const p = await ok<{ prefs: Record<string, unknown> & { events: Record<string, unknown> } }>(b.get("/api/me/notifications"));
  await ok(b.put("/api/me/notifications", { ...p.prefs, timeZone: undefined, events: { ...p.prefs.events, [ev]: v } }));
}

test("defaults: assign email and Slack on; moved off; due Slack only; limit on (1.13.0); the settings show all four", async () => {
  assert.deepEqual({ assign: DEFAULT_MATRIX.assign, moved: DEFAULT_MATRIX.moved, due: DEFAULT_MATRIX.due, limit: DEFAULT_MATRIX.limit }, {
    assign: { email: true, slack: true, push: true }, moved: { email: false, slack: false, push: false }, due: { email: false, slack: true, push: true }, limit: { email: true, slack: true, push: true }, // 1.25.0: push copies Slack
  });
  const w = await world();
  const ev = (await prefsOf(w, w.ana)).events;
  assert.deepEqual([ev.assign, ev.moved, ev.due, ev.limit], [DEFAULT_MATRIX.assign, DEFAULT_MATRIX.moved, DEFAULT_MATRIX.due, DEFAULT_MATRIX.limit]);
});

test("settings: the server stores the new rows, and a client that leaves them out keeps what was saved", async () => {
  const w = await world();
  await setPref(w, w.ana, "moved", { email: true, slack: true });
  assert.deepEqual((await prefsOf(w, w.ana)).events.moved, { email: true, slack: true, push: false }); // 1.25.0: push left out keeps the saved value
  const p = await prefsOf(w, w.ana) as unknown as { events: Record<string, unknown>; activeFrom: number; activeTo: number; weekdaysOnly: boolean };
  const { assign: _a, moved: _m, due: _d, limit: _l, ...older } = p.events;
  await ok(w.ana.put("/api/me/notifications", { events: older, activeFrom: p.activeFrom, activeTo: p.activeTo, weekdaysOnly: p.weekdaysOnly }));
  assert.deepEqual((await prefsOf(w, w.ana)).events.moved, { email: true, slack: true, push: false }, "left out: kept");
  const bad = await w.ana.put("/api/me/notifications", { events: { ...p.events, moved: { email: "yes", slack: true } }, activeFrom: 9, activeTo: 18, weekdaysOnly: false });
  assert.equal(bad.status, 400, "zod checks the new rows too");
});

test("card assigned to me: bell, then email and Slack DM by default; never the person who assigned it", async () => {
  const w = await world();
  // Marek makes Ana the owner (she is already; reassign to Marek then back as Marek)
  await ok(w.ana.patch(`/api/cards/${w.cardId}`, { ownerId: w.marekId }));
  assert.equal((await w.notes(w.marekId, "assign")).length, 1);
  assert.equal((await w.notes(w.anaId, "assign")).length, 0, "not the actor");
  await w.sweep();
  const m = w.mailsTo(MAREK);
  assert.equal(m.length, 1);
  assert.match(m[0]!.subject, /Ana Ruiz made you the owner of PAY-1/);
  assert.match(m[0]!.text, /Refund flow/);
  // Marek hands it back: Ana has Slack, so she gets the DM too
  await ok(w.marek.patch(`/api/cards/${w.cardId}`, { ownerId: w.anaId }));
  await w.sweep();
  assert.equal(w.mailsTo(ANA).length, 1);
  assert.equal(w.fake.dms.length, 1);
  assert.match(w.fake.dms[0]!.msg.text, /Marek Nowak made you the owner of PAY-1/);
});

test("card assigned: preferences off means bell only; your own agent's assignment never emails", async () => {
  const w = await world();
  await setPref(w, w.marek, "assign", { email: false, slack: false });
  await ok(w.ana.patch(`/api/cards/${w.cardId}`, { ownerId: w.marekId }));
  await w.sweep();
  assert.equal(w.mailsTo(MAREK).length, 0);
  assert.equal((await w.notes(w.marekId, "assign")).length, 1, "the bell keeps it");
  // Ana's own agent adds Ana to a card: bell only (your agent's actions are yours)
  await ok(w.ana.patch(`/api/cards/${w.cardId}`, { ownerId: null }));
  await w.one.call("update_card", { card_id: "PAY-1", owner: "Ana Ruiz" });
  assert.equal((await w.notes(w.anaId, "assign")).length, 1);
  await w.sweep();
  assert.equal(w.mailsTo(ANA).length, 0);
  assert.equal(w.fake.dms.length, 0);
});

test("card moved: the owner and the people on it hear it, never the mover; bell on, email off by default", async () => {
  const w = await world();
  await ok(w.marek.patch(`/api/cards/${w.cardId}`, { listId: w.lists[1]!.id }));
  const a = await w.notes(w.anaId, "card_moved");
  assert.equal(a.length, 1);
  assert.equal(a[0]!.text, `Marek Nowak moved PAY-1 to ${w.lists[1]!.name}`);
  assert.equal((await w.notes(w.marekId, "card_moved")).length, 0, "not the mover");
  await w.sweep();
  assert.equal(w.mailsTo(ANA).length, 0, "email off by default");
  assert.equal(w.fake.dms.length, 0, "Slack off by default");
});

test("card moved by an agent: its owner doesn't hear it; the others do", async () => {
  const w = await world();
  await w.one.call("update_card", { card_id: "PAY-1", move_to_list: w.lists[1]!.name });
  assert.equal((await w.notes(w.anaId, "card_moved")).length, 0, "the agent's owner");
  assert.equal((await w.notes(w.marekId, "card_moved")).length, 1);
});

test("card moved, turned on: a burst waits, then goes as one email and one DM, each card once at its latest list", async () => {
  const w = await world();
  await setPref(w, w.ana, "moved", { email: true, slack: true });
  const second = (await ok(w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Payout report" }))).card.id as string;
  await ok(w.ana.put(`/api/cards/${second}/people/${w.marekId}`));
  w.h.clock.advance(11 * 60e3); // Ana has been away
  await ok(w.marek.patch(`/api/cards/${w.cardId}`, { listId: w.lists[1]!.id }));
  await ok(w.marek.patch(`/api/cards/${w.cardId}`, { listId: w.lists[2]!.id }));
  await ok(w.marek.patch(`/api/cards/${second}`, { listId: w.lists[1]!.id }));
  await w.sweep(30e3);
  assert.equal(w.mailsTo(ANA).length, 0, "still moving: held");
  assert.equal(w.fake.dms.length, 0);
  await w.sweep(MOVE_QUIET_MS);
  const m = w.mailsTo(ANA);
  assert.equal(m.length, 1);
  assert.equal(m[0]!.subject, "2 cards you’re on moved");
  assert.match(m[0]!.text, new RegExp(`moved PAY-1 to ${w.lists[2]!.name}`));
  assert.doesNotMatch(m[0]!.text, new RegExp(`moved PAY-1 to ${w.lists[1]!.name}`), "PAY-1 once, at its latest list");
  assert.equal(w.fake.dms.length, 1);
  assert.equal(w.fake.dms[0]!.msg.text, "2 cards you’re on moved");
  await w.sweep();
  assert.equal(w.mailsTo(ANA).length, 1, "sent once");
});

test("visibility: someone on the card who can no longer see the private board hears nothing", async () => {
  const w = await world();
  await ok(w.ana.patch(`/api/boards/${w.boardId}`, { visibility: "private" })); // Marek isn't a board member
  await ok(w.ana.patch(`/api/cards/${w.cardId}`, { listId: w.lists[1]!.id }));
  assert.equal((await w.notes(w.marekId)).filter((n) => n.type === "card_moved").length, 0);
  // and a guest who isn't on the board is never told (the owner of an agent's move aside, nobody else is on the card)
  await ok(w.ana.put(`/api/boards/${w.boardId}/members/${w.marekId}`));
  await ok(w.ana.patch(`/api/cards/${w.cardId}`, { listId: w.lists[0]!.id }));
  assert.equal((await w.notes(w.marekId, "card_moved")).length, 1, "a board member again: hears it");
});
