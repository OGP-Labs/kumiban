// SPDX-License-Identifier: FSL-1.1-MIT
// Activity sentences (card detail and the board's Activity drawer): who did it, and what happened without the actor.
// Plain strings, never HTML; user and agent text stays text. Kept free of React so it can be unit-tested.
import type { ActivityEvent, Person } from "../../integration/types.ts";

// "just now", "14 min ago", "3 h ago", then the date: the one helper (src/shared/ago.ts)
export { ago } from "../../../shared/ago.ts";

const s = (v: unknown) => (typeof v === "string" ? v : "");
const PRIO: Record<string, string> = { none: "none", low: "Low", high: "High", urgent: "Urgent" };

// an Agent workflow move: "moved this from Doing to AI Review (self-review, Agent workflow)";
// events stored before 1.2.3 have no fromName and read "moved this to AI Review (…)"
const STAGE_WORD: Record<string, string> = { working: "working", self_review: "self-review", review: "review", merged: "merged" };
function movedText(p: Record<string, unknown>): string {
  if (!s(p.toName)) return "moved it to another list";
  if (!p.stage) return `moved it to ${s(p.toName)}`;
  const from = s(p.fromName) ? `from ${s(p.fromName)} ` : "";
  const why = STAGE_WORD[s(p.stage)];
  return `moved this ${from}to ${s(p.toName)} (${why ? `${why}, ` : ""}Agent workflow)`;
}

// prototype card-detail.js: "added label Bug" / "removed label Bug"; events before 1.4.0 have no names
const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : []);
function labelsText(p: Record<string, unknown>): string {
  const add = names(p.added), drop = names(p.removed);
  const part = (verb: string, n: string[]) => `${verb} label${n.length > 1 ? "s" : ""} ${n.join(", ")}`;
  const out = [add.length ? part("added", add) : "", drop.length ? part("removed", drop) : ""].filter(Boolean);
  return out.length ? out.join(" and ") : "changed the labels";
}

// what happened, without the actor (the row shows who); decisions included. Wording follows the prototype's card log
// ("marked it complete", "moved it to Done", "updated the description", "added checklist “…”", "Owner set to Ana",
// "Priority set to High", "Due date set to …")
export function describe(e: ActivityEvent, people: Person[] = []): string {
  const p = e.payload;
  switch (e.type) {
    // 1.22.0: Convert to card (prototype convGo: "Made from a checklist item on PAY-142")
    case "card_created": return s(p.copiedFrom) ? `copied this card from ${s(p.copiedFrom)}` : s(p.fromItem) ? `made this from a checklist item on ${s(p.fromItem)}` : `created this card${s(p.title) ? ` “${s(p.title)}”` : ""}`;
    case "card_moved": return movedText(p);
    // prototype card-detail.js: "Moved from <board> to <board> (was PAY-142)"; events before 1.4.0 have no board names
    case "card_moved_board": return s(p.fromName) && s(p.toName) ? `moved this from ${s(p.fromName)} to ${s(p.toName)}${s(p.from) && s(p.from) !== s(p.to) ? ` (was ${s(p.from)})` : ""}` : `moved the card from ${s(p.from)} to ${s(p.to)}`;
    case "card_reordered": return "reordered the card";
    case "card_renamed": return `renamed the card to “${s(p.to)}”`;
    case "card_description": return "updated the description";
    case "card_done": return "marked it complete";
    case "card_reopened": return "marked it incomplete";
    case "card_due_set": return `Due date set to ${s(p.dueDate)}`;
    case "card_due_removed": return "removed the due date";
    case "card_priority": return `Priority set to ${PRIO[s(p.priority)] ?? s(p.priority)}`;
    case "card_owner": { const o = people.find((x) => x.id === p.ownerId); return o ? `Owner set to ${o.name}` : "changed the owner"; }
    case "card_labels": return labelsText(p);
    case "card_archived": return "archived the card";
    case "card_restored": return "restored the card";
    case "card_deleted": return `deleted ${s(p.ref)}`;
    case "card_undeleted": return "brought the card back";
    case "checklist_added": return `added checklist “${s(p.title)}”`;
    case "checklist_renamed": return `renamed a checklist to “${s(p.to)}”`;
    case "checklist_deleted": return `deleted the checklist “${s(p.title)}”`;
    case "checklist_restored": return `restored the checklist “${s(p.title)}”`;
    case "checklist_item_added": return `added “${s(p.text)}”`;
    // an agent's tick was stored as checklist_item_checked/unchecked before 1.21.9: those rows read the same
    case "checklist_item_done": case "checklist_item_checked": return `completed “${s(p.text)}”`;
    case "checklist_item_reopened": case "checklist_item_unchecked": return `reopened “${s(p.text)}”`;
    case "checklist_item_converted": return `converted “${s(p.text)}” to ${s(p.ref)}`;
    case "checklist_item_edited": return `changed an item to “${s(p.to)}”`;
    case "checklist_item_moved": return "moved a checklist item";
    case "checklist_item_deleted": return `deleted checklist item “${s(p.text)}”`;
    case "checklist_item_restored": return `restored “${s(p.text)}”`;
    case "attachment_added": return `attached ${s(p.fileName)}`;
    case "attachment_removed": return `removed ${s(p.fileName)}`;
    case "attachment_restored": return `restored ${s(p.fileName)}`;
    case "link_added": return `linked ${s(p.title) || "a link"}`;
    // v1.3.0: a pull request event that moved nothing
    case "github_pr": return `${s(p.repo)} #${typeof p.number === "number" ? p.number : ""} ${p.action === "merged" ? "was merged" : p.action === "closed" ? "was closed without merging" : "is ready for review"}${s(p.reason) ? ` · ${s(p.reason)}` : ""}`;
    case "link_removed": return `removed link ${s(p.title)}`.trimEnd();
    case "comment_added": return "commented";
    case "comment_edited": return "edited a comment";
    case "comment_deleted": return "deleted a comment";
    case "comment_restored": return "restored a comment";
    // a board an agent proposed: "created this board from <agent>’s proposal"
    case "board_created": return s(p.fromProposal) ? `created this board from ${s(p.fromProposal)}’s proposal` : "created the board";
    // (the Activity drawer shows it as "Moved to <workspace> by <name>")
    case "board_moved_workspace": return `moved the board to ${s(p.to) || "another workspace"}`;
    case "board_imported": return "imported the board from Trello";
    case "board_updated": return typeof p.description === "string" ? "changed the board description" : p.workflow !== undefined ? "changed the agent workflow" : "changed the board";
    case "board_archived": return "archived the board";
    case "board_restored": return "restored the board";
    case "list_added": return `added the list ${s(p.name)}`;
    case "list_archived": return "archived a list";
    case "list_restored": return "restored a list";
    case "list_updated": return s(p.name) ? `renamed a list to ${s(p.name)}` : "changed a list";
    case "label_added": return `added the label ${s(p.name)}`;
    case "label_deleted": return `deleted the label ${s(p.name)}`;
    case "label_restored": return `brought back the label ${s(p.name)}`;
    case "label_updated": return s(p.name) ? `renamed a label to ${s(p.name)}` : "changed a label";
    case "list_deleted": return `deleted the list ${s(p.name)}`;
    case "list_undeleted": return `brought back the list ${s(p.name)}`;
    case "list_sorted": return "sorted a list";
    case "list_moved": return "moved a list";
    case "board_moved": return "moved the board in the board list";
    case "agent_added": return s(p.name) ? `added ${s(p.name)} to the card` : "added an agent to the card";
    case "agent_removed": return "removed an agent from the card";
    // names the session ("Claude Code · Payments"); older events have the agent's name only
    case "hold_released": return s(p.session) ? `released the card from ${s(p.session)}` : s(p.name) ? `released the card from ${s(p.name)}` : "released the card from an agent";
    // 1.23.0: Undo on that Release
    case "hold_restored": return "put the card back with its session";
    case "person_added": return s(p.name) ? `added ${s(p.name)} to the card` : "added someone to the card";
    case "person_removed": return s(p.name) ? `removed ${s(p.name)} from the card` : "removed someone from the card";
    case "member_added": return "added someone to the board";
    case "member_removed": return "removed someone from the board";
    // v1.3.0: the board's agent memory (payload title = the entry's title)
    case "memory_created": return `added “${s(p.title)}” to agent memory`;
    case "memory_edited": return `edited the agent memory entry “${s(p.title)}”`;
    case "memory_turned_on": return `turned on the agent memory entry “${s(p.title)}”`;
    case "memory_turned_off": return `turned off the agent memory entry “${s(p.title)}”`;
    case "memory_deleted": return `deleted “${s(p.title)}” from agent memory`;
    case "memory_moved": return `moved the agent memory entry “${s(p.title)}” to another scope`;
    default: return e.type.startsWith("decision_") ? decisionText(e, people) : e.type.replace(/_/g, " ");
  }
}

const first = (people: Person[], id: unknown) => { const n = people.find((x) => x.id === id)?.name; return n ? n.split(/\s+/)[0] ?? n : ""; };

// decisions: asked, answered, reopened, reassigned, withdrawn, closed, archived/restored
export function decisionText(e: ActivityEvent, people: Person[] = []) {
  const title = String(e.payload.title ?? "a decision"), t = `“${title}”`; // prototype: "asked Ana: title", "answered: title"
  switch (e.type) {
    case "decision_asked": { const to = first(people, e.payload.toId); return to ? `asked ${to}: ${title}` : `asked: ${title}`; }
    case "decision_answered": return `answered: ${title}`;
    case "decision_reopened": return `reopened ${t}`;
    case "decision_comment_deleted": return `deleted a comment on ${t}`;
    case "decision_reassigned": { const to = first(people, e.payload.toId); return to ? `passed ${t} to ${to}` : `reassigned ${t}`; }
    case "decision_withdrawn": return `withdrew ${t}`;
    case "decision_closed": return `closed its own question: ${t}${e.payload.note ? ` · ${String(e.payload.note)}` : " · No answer needed"}`;
    case "decision_archived": return `archived ${t}`;
    case "decision_restored": return `restored ${t}`;
    default: return t;
  }
}


// who did it: a person by name, an agent by its name (never "Someone" for an agent), or Kumiban for system events
export function actorName(e: Pick<ActivityEvent, "actorType" | "actorId"> & { payload?: Record<string, unknown> }, people: Person[], agents: { id: string; name: string }[] = []) {
  if (e.actorType === "agent") return agents.find((a) => a.id === e.actorId)?.name ?? "An agent";
  // v1.3.0: pull request events arrive as the system actor with by: "GitHub"
  if (e.actorType === "system") return e.payload?.by === "GitHub" ? "GitHub" : "Kumiban";
  return people.find((x) => x.id === e.actorId)?.name ?? "Someone";
}
