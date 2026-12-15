// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: the Memory tab's pure helpers (src/web/ui/lib/memory-view.ts) and the board activity wording for memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MEMORY_TYPES, TYPE_HINT, TYPE_LABEL, draftBody, typesInUse, filterMemories, filterOf, filterKey, onCount, proposalResult, scopeBody, scopeName, scopeValue, typeLabel, whoLine } from "../src/web/ui/lib/memory-view.ts";
import { MEMORY_TYPES as SERVER_TYPES } from "../src/server/db/schema.ts";
import { TYPE_LABEL as SERVER_LABEL, TITLE_MAX, WHY_MAX } from "../src/server/memory.ts";
import { TITLE_MAX as WEB_TITLE, WHY_MAX as WEB_WHY } from "../src/web/ui/lib/memory-view.ts";
import { describe } from "../src/web/ui/lib/activity-text.ts";
import type { ActivityEvent } from "../src/web/integration/types.ts";

const pay = { id: "b1", name: "Payments", prefix: "PAY" }, web = { id: "b2", name: "Web", prefix: "WEB" };
const rows = [
  { id: "1", scope: "workspace" as const, board: null, on: true },
  { id: "2", scope: "board" as const, board: pay, on: true },
  { id: "3", scope: "board" as const, board: pay, on: false },
  { id: "4", scope: "board" as const, board: web, on: true },
];

test("the types and labels match the server (SPEC §11e item 25)", () => {
  assert.deepEqual([...MEMORY_TYPES], [...SERVER_TYPES]);
  assert.deepEqual(TYPE_LABEL, SERVER_LABEL);
  assert.deepEqual([WEB_TITLE, WEB_WHY], [TITLE_MAX, WHY_MAX]);
  assert.deepEqual(MEMORY_TYPES.map(typeLabel), ["Rule", "Convention", "Lesson", "Feedback", "Fact", "Preference"]);
  assert.equal(typeLabel("other"), "other");
});

test("filter chips: All, Whole workspace, one board; ?show= round-trips", () => {
  assert.deepEqual(filterMemories(rows, filterOf(null)).map((r) => r.id), ["1", "2", "3", "4"]);
  assert.deepEqual(filterMemories(rows, filterOf("all")).map((r) => r.id), ["1", "2", "3", "4"]);
  assert.deepEqual(filterMemories(rows, filterOf("workspace")).map((r) => r.id), ["1"]);
  assert.deepEqual(filterMemories(rows, filterOf("b1")).map((r) => r.id), ["2", "3"]);
  assert.deepEqual(filterMemories(rows, filterOf("nope")).map((r) => r.id), []);
  for (const k of ["all", "workspace", "b1"]) assert.equal(filterKey(filterOf(k)), k);
});

test("Agent memory · N counts the board's entries that are on", () => {
  assert.equal(onCount(filterMemories(rows, filterOf("b1"))), 1);
  assert.equal(onCount([]), 0);
});

test("scope names and form values", () => {
  assert.equal(scopeName({ scope: "workspace", board: null }), "Whole workspace");
  assert.equal(scopeName({ scope: "board", board: pay }), "Payments");
  assert.equal(scopeName({ scope: "board", board: null }), "A board");
  assert.equal(scopeValue({ scope: "board", board: pay }), "b1");
  assert.equal(scopeValue({ scope: "workspace", board: null }), "workspace");
  assert.deepEqual(scopeBody("workspace"), { scope: "workspace", boardId: null });
  assert.deepEqual(scopeBody("b1"), { scope: "board", boardId: "b1" });
});

test("the form body: trimmed, one-line title, capped; no title, no body", () => {
  assert.equal(draftBody({ title: "  ", type: "rule", why: "x", scope: "workspace" }), null);
  assert.deepEqual(draftBody({ title: " Ask\n before  schema changes ", type: "fact", why: " Because. ", scope: "b1" }), { title: "Ask before schema changes", type: "fact", why: "Because.", scope: "board", boardId: "b1" });
  assert.equal(draftBody({ title: "t".repeat(300), type: "rule", why: "w".repeat(900), scope: "workspace" })?.title.length, 120);
  assert.equal(draftBody({ title: "t", type: "rule", why: "w".repeat(900), scope: "workspace" })?.why.length, 400);
});

test("who added it: a person, or an agent's proposal and who approved it", () => {
  assert.equal(whoLine({ author: { type: "user", id: "u", name: "Lena" }, addedBy: { id: "u", name: "Lena" } }), "added by Lena");
  assert.equal(whoLine({ author: { type: "agent", id: "a", name: "Claude Code · Lena" }, addedBy: { id: "u", name: "Ana Novak" } }), "proposed by Claude Code · Lena, approved by Ana");
  assert.equal(whoLine({ author: { type: "agent", id: "a", name: "Cursor" }, addedBy: null }), "proposed by Cursor, approved");
});

test("an answered memory proposal's result line", () => {
  const base = { edited: false, note: null, scope: "board" as const, board: pay };
  assert.equal(proposalResult({ ...base, status: "added" }, "Cursor"), "Added to memory. Agents on Payments see it from their next start.");
  assert.equal(proposalResult({ ...base, status: "added", edited: true, scope: "workspace", board: null }, "Cursor"), "Added to memory after editing. Agents on Whole workspace see it from their next start.");
  assert.equal(proposalResult({ ...base, status: "declined" }, "Cursor"), "Declined. Cursor was told.");
  assert.equal(proposalResult({ ...base, status: "declined", note: "Code rule" }, "Cursor"), "Declined: “Code rule”. Cursor was told.");
  assert.match(proposalResult({ ...base, status: "expired" }, "Cursor"), /^No answer in 7 days/);
  assert.equal(proposalResult({ ...base, status: "pending" }, "Cursor"), "");
});

test("board activity wording for memory changes", () => {
  const ev = (type: string) => ({ id: "e", type, payload: { title: "Prices stay unset", memoryId: "m" }, actorType: "user", actorId: "u", createdAt: new Date().toISOString() }) as unknown as ActivityEvent;
  assert.equal(describe(ev("memory_created")), "added “Prices stay unset” to agent memory");
  assert.equal(describe(ev("memory_edited")), "edited the agent memory entry “Prices stay unset”");
  assert.equal(describe(ev("memory_turned_on")), "turned on the agent memory entry “Prices stay unset”");
  assert.equal(describe(ev("memory_turned_off")), "turned off the agent memory entry “Prices stay unset”");
  assert.equal(describe(ev("memory_deleted")), "deleted “Prices stay unset” from agent memory");
  assert.equal(describe(ev("memory_moved")), "moved the agent memory entry “Prices stay unset” to another scope");
});

test("type chips and hints (SPEC §11g item 10)", () => {
  assert.deepEqual(Object.keys(TYPE_HINT), [...MEMORY_TYPES]);
  assert.equal(TYPE_HINT.lesson, "What went wrong once, and how to avoid it.");
  assert.deepEqual(typesInUse([{ type: "fact" }, { type: "rule" }, { type: "fact" }, { type: "lesson" }]), ["rule", "lesson", "fact"]);
  assert.deepEqual(typesInUse([{ type: "fact" }]), ["fact"]);
});
