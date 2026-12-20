// SPDX-License-Identifier: FSL-1.1-MIT
// Agent workflow (1.2.0): a board maps stages to lists so an agent's
// work moves its card. The default is inferred from list names and can be turned off or edited in the board menu.
export const STAGES = ["working", "self_review", "review", "people_only"] as const;
export type Stage = (typeof STAGES)[number];
export type AgentStage = Exclude<Stage, "people_only">;
export interface Workflow { on: boolean; working: string | null; self_review: string | null; review: string | null; people_only: string | null }
export const STAGE_NAME: Record<Stage, string> = { working: "Working", self_review: "Self-review", review: "Review", people_only: "Agents stop before" };

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const NAMES: Record<Stage, string[]> = {
  working: ["doing", "in progress"],
  self_review: ["ai review"],
  review: ["pr review", "review"], // "PR Review" wins over a plain "Review"
  people_only: ["prod review", "done", "shipped"],
};

// the mapping a board's list names suggest; lists in board order. people_only is the leftmost matching list.
export function inferWorkflow(lists: readonly { id: string; name: string }[]): Workflow {
  const w: Workflow = { on: false, working: null, self_review: null, review: null, people_only: null };
  for (const st of STAGES) {
    for (const n of NAMES[st]) {
      const l = lists.find((x) => norm(x.name) === n);
      if (l) { w[st] = l.id; break; }
    }
  }
  w.on = !!(w.working || w.self_review || w.review);
  return w;
}

// what applies: the stored mapping (lists that are gone count as unset), else the inferred one
export function effectiveWorkflow(stored: Workflow | null | undefined, lists: readonly { id: string; name: string }[]): Workflow {
  if (!stored) return inferWorkflow(lists);
  const has = (id: string | null) => (id && lists.some((l) => l.id === id) ? id : null);
  return { on: !!stored.on, working: has(stored.working), self_review: has(stored.self_review), review: has(stored.review), people_only: has(stored.people_only) };
}

// the Agent workflow dialog's map: each list in board order, "wa" when an agent stage moves cards into
// it (outlined), "po" when it is the people-only list or right of it (dashed), else "" (plain); title names the stage
export function flowMap(w: Workflow, lists: readonly { id: string; name: string }[]): { id: string; name: string; kind: "wa" | "po" | ""; title: string }[] {
  const stop = w.people_only ? lists.findIndex((l) => l.id === w.people_only) : -1;
  return lists.map((l, i) => {
    const st = STAGES.find((k) => k !== "people_only" && w[k] === l.id);
    if (st) return { id: l.id, name: l.name, kind: "wa", title: STAGE_NAME[st] };
    if (stop >= 0 && i >= stop) return { id: l.id, name: l.name, kind: "po", title: "People only" };
    return { id: l.id, name: l.name, kind: "", title: "" };
  });
}

// 1.5.2 (SPEC §6.2 hello): where a card goes after a person merges its pull request. The lists right of the review list,
// in board order, up to and including "Agents stop before" (the merge is the person's approval, as GitHub's merged event
// moves it there too); with no stop list, every list to the last. null when Agent workflow is off, has no review list,
// or its stop list sits at or left of review.
export function afterMerge(w: Workflow, lists: readonly { id: string; name: string }[]): { lists: string[]; stop: string | null } | null {
  if (!w.on || !w.review) return null;
  const r = lists.findIndex((l) => l.id === w.review);
  if (r < 0) return null;
  const s = w.people_only ? lists.findIndex((l) => l.id === w.people_only) : -1;
  if (w.people_only && s >= 0 && s <= r) return null; // a broken mapping (hello warns): never read as "no stop"
  const after = lists.slice(r + 1, s > r ? s + 1 : undefined);
  return { lists: after.map((l) => l.name), stop: s > r ? lists[s]!.name : null };
}

// what an agent hears when a board's Agent workflow is off (the stage reply, hello's board; v1.3.0)
export const WORKFLOW_OFF = "This board doesn't move cards for agents; ask a person to turn on Agent workflow.";

// v1.3.1: what an agent hears when the board's stored mapping puts Agents stop before at or left of an agent stage
export const WORKFLOW_BLOCKED = "This board's Agent workflow stops agents at or before the Review list, so they can't move cards to review; ask a person to change “Agents stop before” in Board settings.";

// why this mapping can't work, or null: Agents stop before must sit right of every agent stage's list (lists in board
// order). Off, or Agents stop before unset, is fine. Saving refuses it; a stored one (lists reordered later) gives the note.
// names the rightmost agent stage's list, as the prototype's flowProblem.
export function workflowProblem(w: Workflow, lists: readonly { id: string; name?: string }[]): string | null {
  if (!w.on || !w.people_only) return null;
  const at = (id: string | null) => (id ? lists.findIndex((l) => l.id === id) : -1);
  const stop = at(w.people_only);
  if (stop < 0) return null;
  let last = -1, stage: Stage = "review";
  for (const st of ["working", "self_review", "review"] as const) { const i = at(w[st]); if (i > last) { last = i; stage = st; } }
  if (last < 0 || stop > last) return null;
  return `‘Agents stop before’ has to be a list to the right of the ${lists[last]?.name || STAGE_NAME[stage]} list. Agents couldn’t move cards to review until it is.`;
}

// a GitHub pull request link in text counts as "ready for review"
export const PR_LINK = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/i;

// New board templates (generic names). `mapped`: a board made from it stores the mapping its list names infer
// (1.15.0: Simple flow infers In progress = working, Review = review, Done = Agents stop before)
export const TEMPLATES = {
  simple: { name: "Simple flow", lists: ["Backlog", "To do", "In progress", "Review", "Done"], mapped: true },
  blank: { name: "Blank", lists: ["To do", "Doing", "Done"], mapped: false },
  code_review: { name: "Code review flow", lists: ["Backlog", "To Do Next", "Doing", "AI Review", "PR Review", "Prod Review", "Done"], mapped: true },
} as const;
export type TemplateKey = keyof typeof TEMPLATES;
export const TEMPLATE_KEYS = Object.keys(TEMPLATES) as [TemplateKey, ...TemplateKey[]];
// 1.15.0 (decided 2026-12-14): new boards start from Simple flow (the New board dialog, POST boards without lists or a
// template, propose_board without lists); Code review flow is a template to pick. One constant, so the default is easy to change.
export const DEFAULT_TEMPLATE: TemplateKey = "simple";
export const DEFAULT_BOARD_LISTS: readonly string[] = TEMPLATES[DEFAULT_TEMPLATE].lists;
const sameLists = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((l, i) => l.trim().toLowerCase() === b[i]!.toLowerCase());
// lists exactly the default template's
export const isDefaultLists = (ls: readonly string[]) => sameLists(ls, DEFAULT_BOARD_LISTS);
// the mapped template whose lists these are exactly (in order, any case): a board made with them (a proposal) stores its mapping too
export const mappedTemplateOf = (ls: readonly string[]): TemplateKey | null => TEMPLATE_KEYS.find((k) => TEMPLATES[k].mapped && sameLists(ls, TEMPLATES[k].lists)) ?? null;

const andList = (xs: readonly string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");
// New board's line under a mapped template, from the mapping its lists infer: "Agents move cards through In progress
// and Review; only people move them to Done. …". null for a template without a mapping.
export function templateNote(k: TemplateKey): string | null {
  if (!TEMPLATES[k].mapped) return null;
  // 1.22.0 (SPEC §11m.5): Simple flow's hint as drawn
  if (k === "simple") return "Agents work in In progress and move cards to Review; only people move them to Done. Change it later in the board menu › Agent workflow.";
  const lists = TEMPLATES[k].lists.map((name, i) => ({ id: String(i), name }));
  const m = flowMap(inferWorkflow(lists), lists);
  const wa = m.filter((x) => x.kind === "wa").map((x) => x.name), po = m.filter((x) => x.kind === "po").map((x) => x.name);
  return `Agents move cards through ${andList(wa)}${po.length ? `; only people move them to ${andList(po)}` : ""}. Change it later in the board menu › Agent workflow.`;
}

// 1.7.0 (list steps): each list of an Agent workflow mapping carries two short rule sets an agent gets when a
// card moves into it. `before`: what should be true (the server checks what it can and returns only the unmet ones, as
// warnings: they never refuse a move, except an agent's update_card into the after-merge stop list without a merged
// pull request). `after`: what the agent does next. Keyed by the mapped stage, never by list names; "live" is the list
// right after the stop list (Done in the Code review flow; Simple flow has none), where a person puts work once it is live. Only a stored mapping (a template's,
// or one a person saved) has steps: lists it doesn't map, and boards that only infer one (Blank, imports), have none.
// Fixed per template until editing them gets a design.
export type StepStage = Stage | "live";
export type StepCheck = "checklist" | "pushed" | "pr_linked" | "commented" | "pr_merged" | "person_moves";
// warn: the unmet rule; unknown: what the agent hears when Kumiban can't check it (no GitHub connection)
export const STEP_CHECKS: Record<StepCheck, { rule: string; warn: string; unknown?: string }> = {
  checklist: { rule: "The card has a checklist.", warn: "The card has no checklist: put its steps on one (update_card add_items)." },
  pushed: { rule: "Your work is pushed (a pull request or GitHub link on the card).", warn: "Push your work first: the card has no pull request or GitHub link yet." },
  pr_linked: { rule: "A pull request is linked.", warn: "No pull request is linked: add it with update_card links." },
  commented: { rule: "You commented what your self-review checked.", warn: "You haven't commented on this card: say what your self-review checked." },
  pr_merged: { rule: "Its pull request is merged.", warn: "Its pull request isn't merged yet.", unknown: "Kumiban can't see whether its pull request is merged: move it here only once a person has merged it." },
  person_moves: { rule: "A person confirms it's live.", warn: "Only a person moves a card here, once it's live." },
};
export const LIST_STEPS: Record<StepStage, { before: StepCheck[]; after: string[] }> = {
  working: { before: ["checklist"], after: ["Call set_working with this card."] },
  self_review: { before: ["pushed"], after: ["Review your own work.", "Comment what you checked."] },
  review: { before: ["pr_linked", "commented"], after: ["Wait for a person to review and merge."] },
  people_only: { before: ["pr_merged"], after: ["Tick what the merged code does.", "Comment what's left.", "Clean up anything you made for this card.", "Clear working: set_working with no card."] },
  live: { before: ["person_moves"], after: [] },
};
export interface Steps { list: string; stage: StepStage; before: string[]; after: string[] }

// the lists that have steps, in board order: the stored mapping's stages, plus "live". Off still has steps (an agent
// moving a card, or a person's move it hears about); a list the mapping names twice takes the first stage.
export function stepLists(stored: Workflow | null | undefined, lists: readonly { id: string; name: string }[]): { id: string; name: string; stage: StepStage }[] {
  if (!stored) return [];
  const w = effectiveWorkflow(stored, lists);
  const out: { id: string; name: string; stage: StepStage }[] = [];
  for (const l of lists) {
    const st = STAGES.find((k) => w[k] === l.id);
    if (st) out.push({ id: l.id, name: l.name, stage: st });
  }
  const stop = w.people_only ? lists.findIndex((l) => l.id === w.people_only) : -1;
  const next = stop >= 0 ? lists[stop + 1] : undefined;
  if (next && !out.some((x) => x.id === next.id)) out.push({ id: next.id, name: next.name, stage: "live" });
  return out;
}
// every list's rules, for hello's board (the before rules, not checked)
export const stepRules = (stored: Workflow | null | undefined, lists: readonly { id: string; name: string }[]): Steps[] =>
  stepLists(stored, lists).map((x) => ({ list: x.name, stage: x.stage, before: LIST_STEPS[x.stage].before.map((c) => STEP_CHECKS[c].rule), after: [...LIST_STEPS[x.stage].after] }));
