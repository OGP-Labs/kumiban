// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.0 (SPEC §11l): one session count everywhere, the chat's To picker labels, Home's neutral due chip.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mainChatLine, sessCountText } from "../src/shared/session-status.ts";
import { toLabel, toSub } from "../src/web/ui/lib/session-rows.ts";
import { dueChip } from "../src/web/ui/lib/home-view.ts";

test("one count: open sessions that said hello, by status, zero parts left out", () => {
  assert.equal(sessCountText([{ status: "working" }, { status: "listening" }, { status: "idle" }, { status: "idle" }, { status: "ended" }]), "1 working · 1 listening · 2 idle");
  assert.equal(sessCountText([{ status: "idle" }, { status: "working", hello: false }]), "1 idle", "a session that hasn't said hello isn't counted");
  assert.equal(sessCountText([{ status: "ended" }]), "No open sessions");
  assert.equal(mainChatLine([{ status: "working" }, { status: "working" }]), "Main chat · 2 working", "the chat header uses the same words");
});

test("To picker: the branch only when another open session has the same board; cards, else task, then the start", () => {
  const base = { status: "working" as const, task: null, cards: [] as { ref: string }[], startedAt: null as string | null };
  const a = { ...base, sessionId: "a", boardName: "Payments", branch: "feat/retries" };
  const b = { ...base, sessionId: "b", boardName: "Payments", branch: "main" };
  const c = { ...base, sessionId: "c", boardName: "Web", branch: "x" };
  assert.equal(toLabel(a, [a, b, c]), "Payments · feat/retries");
  assert.equal(toLabel(c, [a, b, c]), "Web");
  assert.equal(toLabel(a, [a, { ...b, status: "ended" as const }]), "Payments", "an ended session doesn't count");
  const now = Date.parse("2031-01-10T12:00:00");
  const at = new Date(2031, 0, 10, 10, 24).toISOString();
  assert.equal(toSub({ ...a, cards: [{ ref: "PAY-142" }], startedAt: at }, now, () => "3d ago"), "On PAY-142 · started 10:24");
  assert.equal(toSub({ ...a, task: "Running tests", startedAt: "2031-01-07T10:00:00Z" }, now, () => "3d ago"), "Running tests · started 3d ago");
  assert.equal(toSub(a, now, () => ""), "");
});

test("Home due chip: neutral unless overdue; Today and Tomorrow in words", () => {
  const now = new Date(2031, 0, 10, 15);
  assert.deepEqual(dueChip("2031-01-11", now), { text: "Tomorrow · Jan 11", cls: "c-n" });
  assert.deepEqual(dueChip("2031-01-09", now), { text: "Overdue · Jan 9", cls: "c-bad" });
});
