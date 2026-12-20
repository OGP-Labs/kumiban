// SPDX-License-Identifier: FSL-1.1-MIT
// 1.15.0: new boards default to Simple flow (Backlog, To do, In progress, Review, Done) with the mapping its
// names infer; Code review flow stays a template. Plus the after-merge list step wording. Pure.
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_BOARD_LISTS, DEFAULT_TEMPLATE, LIST_STEPS, TEMPLATES, afterMerge, inferWorkflow, isDefaultLists, mappedTemplateOf, stepLists, templateNote, workflowProblem } from "../src/shared/workflow.ts";

const L = (names: readonly string[]) => names.map((name, i) => ({ id: `l${i}`, name }));

test("the default template is Simple flow, with exactly its five lists", () => {
  assert.equal(DEFAULT_TEMPLATE, "simple");
  assert.deepEqual([...DEFAULT_BOARD_LISTS], ["Backlog", "To do", "In progress", "Review", "Done"]);
  assert.ok(isDefaultLists(["backlog", "To Do", "in progress", "review", " Done "]));
  assert.ok(!isDefaultLists([...TEMPLATES.code_review.lists]));
  assert.deepEqual(Object.keys(TEMPLATES), ["simple", "blank", "code_review"], "Code review flow is still a template");
});

test("Simple flow's inferred mapping: In progress works, Review reviews, Done is the after-merge stop", () => {
  const lists = L(TEMPLATES.simple.lists);
  const w = inferWorkflow(lists);
  assert.deepEqual(w, { on: true, working: "l2", self_review: null, review: "l3", people_only: "l4" });
  assert.equal(workflowProblem(w, lists), null);
  assert.deepEqual(afterMerge(w, lists), { lists: ["Done"], stop: "Done" });
  assert.deepEqual(stepLists(w, lists).map((x) => [x.name, x.stage]), [["In progress", "working"], ["Review", "review"], ["Done", "people_only"]]);
});

test("a proposal's lists keep a mapping only when they are exactly a mapped template's", () => {
  assert.equal(mappedTemplateOf([...DEFAULT_BOARD_LISTS]), "simple");
  assert.equal(mappedTemplateOf([...TEMPLATES.code_review.lists]), "code_review");
  assert.equal(mappedTemplateOf([...TEMPLATES.blank.lists]), null);
  assert.equal(mappedTemplateOf(["Backlog", "In progress", "Done"]), null);
});

test("New board's line follows the chosen template's mapping", () => {
  assert.equal(templateNote("simple"), "Agents work in In progress and move cards to Review; only people move them to Done. Change it later in the board menu › Agent workflow.");
  assert.equal(templateNote("code_review"), "Agents move cards through Doing, AI Review and PR Review; only people move them to Prod Review and Done. Change it later in the board menu › Agent workflow.");
  assert.equal(templateNote("blank"), null);
});

test("after-merge steps say to clean up", () => {
  assert.ok(LIST_STEPS.people_only.after.includes("Clean up anything you made for this card."));
  assert.ok(!LIST_STEPS.people_only.after.some((s) => /worktree|branch/i.test(s)));
});
