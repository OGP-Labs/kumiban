// SPDX-License-Identifier: FSL-1.1-MIT
// List steps (1.7.0; SPEC §6 "Agent workflow" › List steps): the steps for the list a card landed in, with the
// `before` rules checked against the card now (cheap reads: its checklist items, links, this agent's comments, the pull
// request status cache) and only the unmet ones returned, as warnings. The texts live in src/shared/workflow.ts.
import { and, eq, isNull, sql } from "drizzle-orm";
import { checklistItems, checklists, comments, githubInstallations } from "./db/schema.ts";
import type { boards } from "./db/schema.ts";
import type { Deps } from "./http.ts";
import { linksOf } from "./card-links.ts";
import { prStatuses } from "./github-pr.ts";
import { boardWorkflow } from "./workflow.ts";
import { githubPr } from "../shared/card-links.ts";
import { LIST_STEPS, STEP_CHECKS, stepLists } from "../shared/workflow.ts";
import type { Steps } from "../shared/workflow.ts";

type D = Pick<Deps, "db" | "env" | "github" | "now">;
type Board = Pick<typeof boards.$inferSelect, "id" | "workflow">;
export type Mover = "user" | "agent" | "system";
const PR_LINKS = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/gi;
const GITHUB_LINK = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+/i;

// whether the card's pull request is merged: true when any linked one is (the status cache, refreshed as for the chip),
// false when Kumiban can see none is (or none is linked), null when it can't tell (GitHub isn't connected here, or
// the installation doesn't cover the repository)
export async function prMerged(d: D, ws: string, card: { id: string; description: string }, urls?: string[]): Promise<boolean | null> {
  const prs = [...new Set([...(urls ?? (await linksOf(d.db, ws, [card.id])).map((l) => l.url)), ...(card.description.match(PR_LINKS) ?? [])])].filter((u) => githubPr(u));
  if (!prs.length) {
    if (!d.env.github || !d.github) return null;
    const [row] = await d.db.select({ id: githubInstallations.id }).from(githubInstallations).where(eq(githubInstallations.workspaceId, ws));
    return row ? false : null;
  }
  const st = await prStatuses(d, ws, prs);
  if (!st.github) return null;
  const known = Object.values(st.statuses).filter((x) => !!x);
  if (known.some((x) => x.state === "merged")) return true;
  return known.length ? false : null;
}

// the steps for `listId` on this board, or null when the board's mapping gives that list none. `agentId`: whose
// comment counts as the self-review; `mover`: who moved it (a person's move is the "person confirms" rule).
export async function stepsFor(d: D, ws: string, b: Board, card: { id: string; description: string }, listId: string, o: { agentId: string; mover: Mover; lists?: { id: string; name: string }[] }): Promise<Steps | null> {
  const ls = o.lists ?? (await boardWorkflow(d.db, b)).lists;
  const at = stepLists(b.workflow ?? null, ls).find((x) => x.id === listId);
  if (!at) return null;
  const rule = LIST_STEPS[at.stage];
  let links: string[] | null = null;
  const urls = async () => (links ??= (await linksOf(d.db, ws, [card.id])).map((l) => l.url));
  const before: string[] = [];
  for (const c of rule.before) {
    const t = STEP_CHECKS[c];
    if (c === "checklist") {
      const [i] = await d.db.select({ id: checklistItems.id }).from(checklistItems).innerJoin(checklists, eq(checklists.id, checklistItems.checklistId))
        .where(and(eq(checklists.cardId, card.id), eq(checklists.workspaceId, ws), isNull(checklists.deletedAt), isNull(checklistItems.deletedAt))).limit(1);
      if (!i) before.push(t.warn);
    } else if (c === "pushed") {
      if (!(await urls()).some((u) => GITHUB_LINK.test(u)) && !GITHUB_LINK.test(card.description)) before.push(t.warn);
    } else if (c === "pr_linked") {
      // a card link, the description, or a comment (a pull request link posted with add_comment counts as review)
      if (!(await urls()).some((u) => githubPr(u)) && !card.description.match(PR_LINKS)) {
        const [m] = await d.db.select({ id: comments.id }).from(comments)
          .where(and(eq(comments.cardId, card.id), eq(comments.workspaceId, ws), isNull(comments.deletedAt), sql`${comments.body} ~* ${PR_LINKS.source}`)).limit(1);
        if (!m) before.push(t.warn);
      }
    } else if (c === "commented") {
      const [m] = await d.db.select({ id: comments.id }).from(comments)
        .where(and(eq(comments.cardId, card.id), eq(comments.workspaceId, ws), eq(comments.authorType, "agent"), eq(comments.authorId, o.agentId), isNull(comments.deletedAt))).limit(1);
      if (!m) before.push(t.warn);
    } else if (c === "pr_merged") {
      const m = await prMerged(d, ws, card, await urls());
      if (m === false) before.push(t.warn);
      else if (m === null) before.push(t.unknown ?? t.warn);
    } else if (c === "person_moves") {
      if (o.mover !== "user") before.push(t.warn);
    }
  }
  return { list: at.name, stage: at.stage, before, after: [...rule.after] };
}
