// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.0 app screens (SPEC §11m): shortcut caps, the card face due chip, archived card rows and who archived them,
// Simple flow's hint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyCaps } from "../src/web/ui/lib/shortcuts.ts";
import { cardFaceDue } from "../src/web/ui/lib/home-view.ts";
import { archivedMeta } from "../src/web/ui/lib/card-copy.ts";
import { templateNote } from "../src/shared/workflow.ts";
import { harness, setUp } from "./helpers.ts";

test("shortcut caps: one key per cap, alternatives joined by or, a range and a pair, Ctrl off a Mac (§11m.16)", () => {
  assert.deepEqual(keyCaps("← ↑ → ↓ or J / K"), { groups: [["←", "↑", "→", "↓"], ["J", "K"]], sep: "or" });
  assert.deepEqual(keyCaps("⌘K or /"), { groups: [["⌘", "K"], ["/"]], sep: "or" });
  assert.deepEqual(keyCaps("⌘K or /", false), { groups: [["Ctrl", "K"], ["/"]], sep: "or" });
  assert.deepEqual(keyCaps("1 – 9"), { groups: [["1"], ["9"]], sep: "–" });
  assert.deepEqual(keyCaps(", and .  (or < >)"), { groups: [[","], ["."]], sep: "/" });
  assert.deepEqual(keyCaps("Esc"), { groups: [["Esc"]], sep: "or" });
});

test("card face due chip: due soon is neutral and says Today / Tomorrow; overdue --bad; done --ok (§11m.5)", () => {
  const now = new Date("2026-12-20T10:00:00");
  assert.deepEqual(cardFaceDue("2026-12-20", false, now), { text: "Today", title: "Due today · Dec 20", cls: "" });
  assert.deepEqual(cardFaceDue("2026-12-21", false, now), { text: "Tomorrow", title: "Due tomorrow · Dec 21", cls: "" });
  assert.equal(cardFaceDue("2026-12-19", false, now).cls, " pill b-bad");
  assert.equal(cardFaceDue("2026-12-19", true, now).cls, " pill b-ok");
  assert.deepEqual(cardFaceDue("2026-12-28", false, now), { text: "Dec 28", title: "Due", cls: "" });
});

test("archived card row: from its list, when and by whom; a deleted list says so (§11m.11)", () => {
  assert.equal(archivedMeta("Doing", "2026-12-18T09:00:00Z", "Ana Ruiz"), "From Doing · archived Dec 18 by Ana Ruiz");
  assert.equal(archivedMeta("", "2026-12-18T09:00:00Z", ""), "From a deleted list · archived Dec 18");
});

test("Simple flow's hint as drawn (§11m.5)", () => {
  assert.equal(templateNote("simple"), "Agents work in In progress and move cards to Review; only people move them to Done. Change it later in the board menu › Agent workflow.");
});

test("the archived route says who archived each card (§11m.11)", async () => {
  const h = await harness();
  const { b, workspaceId, user } = await setUp(h);
  const bd = (await b.post(`/api/workspaces/${workspaceId}/boards`, { name: "Arch" })).json.board;
  const full = (await b.get(`/api/boards/${bd.id}`)).json;
  const k = (await b.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Old" })).json.card;
  assert.equal((await b.patch(`/api/cards/${k.id}`, { archived: true })).status, 200);
  const r = (await b.get(`/api/boards/${bd.id}/archived`)).json;
  assert.deepEqual(r.cards[0].archivedBy, { type: "user", id: user.id });

});
