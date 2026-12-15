// SPDX-License-Identifier: FSL-1.1-MIT
// 1.13.0 (SPEC §11i item 1): Pass to someone else uses the existing reassign; the decision's people carry
// their job title for the dialog, and passing back (the toast's Undo) is the same call.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeMemoryDatabases } from "../src/server/db/index.ts";
import { ok, world } from "./release-1-12-0-notify-world.ts";

after(() => closeMemoryDatabases());

test("pass to someone else: people carry titles; pass and pass back with the reassign API", async () => {
  const w = await world();
  await ok(w.ana.patch(`/api/workspaces/${w.ws}/members/${w.marekId}`, { title: "Designer" }));
  const asked = await w.one.call("ask_person", { card_id: "PAY-1", question: "Which refund window?", to: "Ana", options: [{ label: "14 days" }, { label: "30 days" }], wait_seconds: 0 });
  const id = asked.decision_id as string;
  const d = (await ok(w.ana.get(`/api/decisions/${id}`))).decision;
  assert.equal(d.to.id, w.anaId);
  const marek = d.people.find((p: { id: string }) => p.id === w.marekId);
  assert.equal(marek.title, "Designer");
  assert.equal(d.can.reassign, true);
  const passed = (await ok(w.ana.patch(`/api/decisions/${id}`, { toId: w.marekId }))).decision;
  assert.equal(passed.to.id, w.marekId);
  const back = (await ok(w.ana.patch(`/api/decisions/${id}`, { toId: w.anaId }))).decision; // Undo
  assert.equal(back.to.id, w.anaId);
  await w.h.close();
});
