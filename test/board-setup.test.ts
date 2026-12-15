// SPDX-License-Identifier: FSL-1.1-MIT
// Board setup (SPEC §11e items 7–10): the Agent workflow activity sentence
// and list map, the repository picker's row lines and errors, and the Move list Undo copy. Pure; no database.
import assert from "node:assert/strict";
import test from "node:test";
import { describe } from "../src/web/ui/lib/activity-text.ts";
import type { ActivityEvent } from "../src/web/integration/types.ts";
import { flowMap, inferWorkflow } from "../src/shared/workflow.ts";
import { repoOptions, repoProblem, repoSub, takenProblem } from "../src/web/ui/lib/repo-copy.ts";
import type { KnownRepo } from "../src/web/ui/lib/repo-copy.ts";
import { undoCopy } from "../src/web/ui/lib/undo-copy.ts";

const ev = (payload: Record<string, unknown>): ActivityEvent => ({ id: "e1", cardId: "c1", actorType: "agent", actorId: "a1", type: "card_moved", payload, createdAt: "2026-12-11T08:00:00Z" });

test("Agent workflow move: 'moved this from Doing to AI Review (self-review, Agent workflow)'", () => {
  assert.equal(describe(ev({ fromName: "Doing", toName: "AI Review", stage: "self_review" })), "moved this from Doing to AI Review (self-review, Agent workflow)");
  assert.equal(describe(ev({ fromName: "To Do Next", toName: "Doing", stage: "working" })), "moved this from To Do Next to Doing (working, Agent workflow)");
  // stored before 1.2.3: no fromName
  assert.equal(describe(ev({ toName: "PR Review", stage: "review" })), "moved this to PR Review (review, Agent workflow)");
  // a person's move is unchanged
  assert.equal(describe(ev({ toName: "Done" })), "moved it to Done");
  assert.equal(describe(ev({})), "moved it to another list");
});

test("list map: agent stages outlined, the people-only list and everything right of it dashed", () => {
  const names = ["Backlog", "To Do Next", "Doing", "AI Review", "PR Review", "Prod Review", "Done"];
  const lists = names.map((name, i) => ({ id: `l${i}`, name }));
  const m = flowMap(inferWorkflow(lists), lists);
  assert.deepEqual(m.map((x) => x.kind), ["", "", "wa", "wa", "wa", "po", "po"]);
  assert.deepEqual(m.filter((x) => x.kind === "wa").map((x) => x.title), ["Working", "Self-review", "Review"]);
  // no people-only list: nothing dashed
  const w = { on: true, working: "l2", self_review: null, review: null, people_only: null };
  assert.deepEqual(flowMap(w, lists).map((x) => x.kind), ["", "", "wa", "", "", "", ""]);
});

test("repository picker: 'Seen from <agent> · n min ago', 'Linked to <board>', and the SPEC's errors", () => {
  const at = new Date(Date.now() - 14 * 60e3).toISOString();
  const all: KnownRepo[] = [
    { repo: "northwind/api", lastSeenAt: at, board: null, seenBy: { name: "Claude Code · Marek", at } },
    { repo: "northwind/payments", lastSeenAt: at, board: { id: "b2", name: "Payments v2" }, seenBy: { name: "Claude Code · Marek", at } },
    { repo: "northwind/web", lastSeenAt: "", board: { id: "b3", name: "Web" }, seenBy: null },
  ];
  const rows = repoOptions(all, "", "b3");
  assert.equal(repoSub(rows[0]!), "Seen from Claude Code · Marek · 14 min ago");
  assert.equal(repoSub(rows[1]!), "Linked to Payments v2");
  assert.equal(repoSub(rows[2]!), "Linked earlier", "this board's own repository, never reported");
  assert.equal(repoProblem("not a repo"), "Type it as owner/name, like northwind/payments.");
  assert.equal(repoProblem(""), null);
  assert.equal(takenProblem(all, "northwind/payments", "b3"), "Already linked to Payments v2. One repository belongs to one board.");
  assert.equal(takenProblem(all, "https://github.com/northwind/payments.git", "b3"), "Already linked to Payments v2. One repository belongs to one board.");
  assert.equal(takenProblem(all, "northwind/web", "b3"), null, "its own board's repository is fine");
  assert.equal(takenProblem(all, "northwind/api", null), null);
});

test("Move list left / right: the Undo toast copy", () => {
  assert.equal(undoCopy.listMoved("Doing", "left"), "Moved “Doing” left");
  assert.equal(undoCopy.listMoved("Doing", "right"), "Moved “Doing” right");
  assert.equal(undoCopy.listDeletedMoved(3, "Done"), "List deleted. 3 cards moved to Done.");
  assert.equal(undoCopy.listDeletedArchived(1), "List deleted. 1 card archived.");
  // SPEC §11h item 4: the toasts name what went
  assert.equal(undoCopy.fileRemoved("retry.diff"), "“retry.diff” removed");
  assert.equal(undoCopy.itemDeleted(), "Checklist item deleted");
});
