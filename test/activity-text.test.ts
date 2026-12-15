// SPDX-License-Identifier: FSL-1.1-MIT
// Activity sentences (src/web/ui/lib/activity-text.ts): decision events name the agent and the person asked, and every
// activity type the server writes gets a sentence of its own rather than the raw type name.
import assert from "node:assert/strict";
import test from "node:test";
import { actorName, describe } from "../src/web/ui/lib/activity-text.ts";
import type { ActivityEvent, Person } from "../src/web/integration/types.ts";

const people = [{ id: "u-ana", name: "Ana Ruiz" }, { id: "u-marek", name: "Marek Novak" }] as Person[];
const agents = [{ id: "a-cc", name: "Claude Code · Marek" }];
const ev = (type: string, payload: Record<string, unknown> = {}, actorType: ActivityEvent["actorType"] = "user", actorId: string | null = "u-ana"): ActivityEvent =>
  ({ id: "e1", cardId: "c1", actorType, actorId, type, payload, createdAt: "2026-12-10T08:00:00Z" });

test("a decision asked by an agent reads: <agent> asked <person>: <title>", () => {
  const e = ev("decision_asked", { title: "Which retry strategy?", toId: "u-ana" }, "agent", "a-cc");
  assert.equal(`${actorName(e, people, agents)} ${describe(e, people)}`, "Claude Code · Marek asked Ana: Which retry strategy?");
});

test("other decision events say what happened to which decision", () => {
  assert.equal(describe(ev("decision_answered", { title: "Retries", label: "Capped" }), people), "answered: Retries");
  assert.equal(describe(ev("decision_reassigned", { title: "Retries", toId: "u-marek" }), people), "passed “Retries” to Marek");
  for (const t of ["decision_reopened", "decision_withdrawn", "decision_closed", "decision_archived", "decision_restored"]) {
    const out = describe(ev(t, { title: "Retries" }), people);
    assert.match(out, /“Retries”/, t);
    assert.doesNotMatch(out, /decision /, `${t} reads as a sentence, not the type name`);
  }
});

test("actors: an agent is never 'Someone'; unknown agents and system events still read", () => {
  assert.equal(actorName(ev("x", {}, "agent", "a-cc"), people, agents), "Claude Code · Marek");
  assert.equal(actorName(ev("x", {}, "agent", "a-gone"), people, agents), "An agent");
  assert.equal(actorName(ev("x", {}, "system", null), people), "Kumiban");
  assert.equal(actorName(ev("x", {}, "user", "u-marek"), people), "Marek Novak");
});

test("every card and board activity type the server writes has its own sentence", () => {
  const types = ["card_created", "card_moved", "card_moved_board", "card_renamed", "card_description", "card_done", "card_reopened", "card_due_set", "card_due_removed",
    "card_priority", "card_owner", "card_labels", "card_archived", "card_restored", "card_deleted", "card_undeleted", "checklist_added", "checklist_renamed", "checklist_deleted",
    "checklist_restored", "checklist_item_added", "checklist_item_done", "checklist_item_reopened", "checklist_item_edited", "checklist_item_moved", "checklist_item_deleted",
    "checklist_item_restored", "attachment_added", "attachment_removed", "attachment_restored", "comment_added", "comment_deleted", "comment_restored", "agent_added", "agent_removed",
    "list_added", "list_archived", "list_restored", "list_updated", "list_deleted", "list_undeleted", "list_sorted", "label_added", "label_deleted", "label_restored", "label_updated",
    "board_created", "board_imported", "board_updated", "board_archived", "board_restored", "board_moved", "member_added", "member_removed"];
  for (const t of types) assert.notEqual(describe(ev(t, { name: "X", title: "X", text: "X", to: "X", fileName: "x.png" }), people), t.replace(/_/g, " "), t);
});

test("card sentences use the prototype's card log wording", () => {
  assert.equal(describe(ev("card_done")), "marked it complete");
  assert.equal(describe(ev("card_reopened")), "marked it incomplete");
  assert.equal(describe(ev("card_description")), "updated the description");
  assert.equal(describe(ev("checklist_added", { title: "Launch" })), "added checklist “Launch”");
  assert.equal(describe(ev("checklist_item_deleted", { text: "Ship" })), "deleted checklist item “Ship”");
  assert.equal(describe(ev("card_owner", { ownerId: "u-marek" }), people), "Owner set to Marek Novak");
  assert.equal(describe(ev("card_priority", { priority: "high" })), "Priority set to High");
  assert.equal(describe(ev("card_priority", { priority: "none" })), "Priority set to none");
  assert.equal(describe(ev("card_due_set", { dueDate: "2026-12-20" })), "Due date set to 2026-12-20");
});

test("labels and board moves use the names saved on the event; older events keep their wording", () => {
  assert.equal(describe(ev("card_labels", { labelIds: ["l1"], added: ["Bug"], removed: [] })), "added label Bug");
  assert.equal(describe(ev("card_labels", { labelIds: [], added: [], removed: ["Bug"] })), "removed label Bug");
  assert.equal(describe(ev("card_labels", { labelIds: ["l2", "l3"], added: ["Design", "Docs"], removed: ["Bug"] })), "added labels Design, Docs and removed label Bug");
  assert.equal(describe(ev("card_labels", { labelIds: ["l1"] })), "changed the labels");
  assert.equal(describe(ev("card_moved_board", { from: "PAY-142", to: "OPS-7", fromName: "Payments", toName: "Ops" })), "moved this from Payments to Ops (was PAY-142)");
  assert.equal(describe(ev("card_moved_board", { from: "PAY-142", to: "PAY-142", fromName: "Payments", toName: "Payments two" })), "moved this from Payments to Payments two");
  assert.equal(describe(ev("card_moved_board", { from: "PAY-142", to: "OPS-7" })), "moved the card from PAY-142 to OPS-7");
});
