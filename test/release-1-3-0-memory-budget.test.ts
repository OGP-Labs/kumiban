// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: the memory budget in hello (pure): workspace first, then the board; rules first; stops at the first
// entry that doesn't fit, with truncated: true.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MEMORY_BUDGET, TYPE_LABEL, budgetMemories, entryCost, memoryIn, memoryType } from "../src/server/memory.ts";
import type { MemoryScope, MemoryType } from "../src/server/db/schema.ts";

const e = (title: string, scope: MemoryScope, type: MemoryType, at: number, why = "") => ({ title, scope, type, why, createdAt: new Date(at) });

test("order: workspace before board, rules first, then convention, fact, preference, oldest first", () => {
  const rows = [e("b-fact", "board", "fact", 1), e("w-pref", "workspace", "preference", 1), e("b-rule", "board", "rule", 5), e("w-rule-new", "workspace", "rule", 9), e("w-rule-old", "workspace", "rule", 2), e("w-conv", "workspace", "convention", 1)];
  const r = budgetMemories(rows);
  assert.deepEqual(r.entries.map((x) => x.title), ["w-rule-old", "w-rule-new", "w-conv", "w-pref", "b-rule", "b-fact"]);
  assert.equal(r.truncated, false);
});

test("budget: 4,000 characters; stops at the first entry over it and says truncated", () => {
  assert.equal(MEMORY_BUDGET, 4000);
  const big = "x".repeat(1500);
  const rows = [e("a", "workspace", "rule", 1, big), e("b", "workspace", "rule", 2, big), e("c", "workspace", "rule", 3, big), e("d", "workspace", "fact", 4)];
  const r = budgetMemories(rows);
  assert.deepEqual(r.entries.map((x) => x.title), ["a", "b"], "c doesn't fit, and d (lower priority) never jumps ahead of it");
  assert.equal(r.truncated, true);
  assert.ok(r.entries.reduce((n, x) => n + entryCost(x), 0) <= MEMORY_BUDGET);
  assert.deepEqual(budgetMemories([]), { entries: [], truncated: false });
});

test("types: six (feedback and lesson since 1.3.2), stored lower-case, labels for people; input accepts either case", () => {
  assert.deepEqual(Object.values(TYPE_LABEL), ["Rule", "Convention", "Lesson", "Feedback", "Fact", "Preference"]);
  assert.equal(memoryType.parse("Rule"), "rule");
  assert.equal(memoryType.safeParse("note").success, false);
  assert.equal(memoryIn.safeParse({ title: "  ", type: "rule", scope: "workspace" }).success, false, "a title is required");
  assert.equal(memoryIn.safeParse({ title: "x".repeat(121), type: "rule", scope: "workspace" }).success, false);
  assert.equal(memoryIn.safeParse({ title: "Ask first", type: "fact", why: "y".repeat(401), scope: "workspace" }).success, false);
  assert.equal(memoryIn.safeParse({ title: "Ask first", type: "fact", scope: "agent" }).success, false, "no agent scope");
  assert.equal(memoryIn.parse({ title: " Ask   first ", type: "Fact", scope: "board", boardId: "00000000-0000-4000-8000-000000000000" }).title, "Ask first");
});

test("order since §11g: rule, convention, lesson, feedback, fact, preference (SPEC §11g item 10)", () => {
  const rows = (["preference", "fact", "feedback", "lesson", "convention", "rule"] as const).map((t, i) => e(t, "workspace", t, i));
  assert.deepEqual(budgetMemories(rows).entries.map((x) => x.title), ["rule", "convention", "lesson", "feedback", "fact", "preference"]);
  assert.deepEqual(Object.keys(TYPE_LABEL), ["rule", "convention", "lesson", "feedback", "fact", "preference"]);
});
