// SPDX-License-Identifier: FSL-1.1-MIT
// Agent workflow moves (1.2.0, SPEC §6 "Agent workflow"): when an agent reports a stage
// (set_working = working, set_working {stage}, or a GitHub pull request link = review), its card moves to that
// stage's list. Never backwards (a card further right stays), never into or past the board's people-only list, and
// never a card a person moved back in the last 10 minutes.
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { place, siblings } from "./positions.ts";
import { activityEvents, cards, lists } from "./db/schema.ts";
import type { boards } from "./db/schema.ts";
import { WORKFLOW_BLOCKED, WORKFLOW_OFF, effectiveWorkflow, workflowProblem } from "../shared/workflow.ts";
import type { AgentStage, Workflow } from "../shared/workflow.ts";
import type { DB } from "./db/index.ts";

type Board = typeof boards.$inferSelect;
type Card = typeof cards.$inferSelect;
export const MOVED_BACK_MS = 10 * 60e3;
export type StageResult = { moved: true; to: string; listId: string } | { moved: false; reason: string };

export async function boardWorkflow(db: DB, b: Pick<Board, "id" | "workflow">): Promise<{ wf: Workflow; lists: { id: string; name: string; position: string }[] }> {
  const ls = await db.select({ id: lists.id, name: lists.name, position: lists.position }).from(lists)
    .where(and(eq(lists.boardId, b.id), isNull(lists.archivedAt), isNull(lists.deletedAt))).orderBy(sql`${lists.position} collate "C", ${lists.id}`);
  return { wf: effectiveWorkflow(b.workflow ?? null, ls), lists: ls };
}

// where the card should go for this stage, or why it stays; `log` writes the activity (the caller's actor)
export async function stageMove(db: DB, b: Board, k: Card, stage: AgentStage, now: Date, log: (tx: Parameters<Parameters<DB["transaction"]>[0]>[0], k: Card, payload: Record<string, unknown>) => Promise<void>): Promise<StageResult> {
  const { wf, lists: ls } = await boardWorkflow(db, b);
  if (!wf.on) return { moved: false, reason: WORKFLOW_OFF };
  const target = wf[stage];
  if (!target) return { moved: false, reason: `This board has no list for the ${stage.replace("_", "-")} stage.` };
  const idx = (id: string | null) => (id ? ls.findIndex((l) => l.id === id) : -1);
  const at = idx(k.listId), to = idx(target), stop = idx(wf.people_only);
  if (at < 0 || to < 0) return { moved: false, reason: "The card's list is archived." };
  if (at === to) return { moved: false, reason: "The card is already there." };
  if (at > to) return { moved: false, reason: "The card is already further along; it stays." };
  // v1.3.1: a stored mapping with Agents stop before at or left of an agent stage says what to fix
  if (stop >= 0 && (to >= stop || at >= stop)) return { moved: false, reason: workflowProblem(wf, ls) ? WORKFLOW_BLOCKED : "Only people move cards into that list." };
  // a person moved it back (to the left) lately: respect that
  const since = new Date(now.getTime() - MOVED_BACK_MS);
  const recent = await db.select({ p: activityEvents.payload }).from(activityEvents)
    .where(and(eq(activityEvents.cardId, k.id), eq(activityEvents.workspaceId, k.workspaceId), eq(activityEvents.actorType, "user"), eq(activityEvents.type, "card_moved"), gt(activityEvents.createdAt, since)))
    .orderBy(desc(activityEvents.createdAt)).limit(20);
  if (recent.some(({ p }) => { const x = p as { fromListId?: string; toListId?: string }; return idx(x.toListId ?? null) < idx(x.fromListId ?? null); }))
    return { moved: false, reason: "A person moved this card back in the last 10 minutes; it stays." };
  return moveTo(db, k, ls, at, to, now, (tx, card, payload) => log(tx, card, { ...payload, stage }));
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
// the move itself: to the end of list `to` (indexes into `ls`), with the activity row the caller's `log` writes
async function moveTo(db: DB, k: Card, ls: { id: string; name: string }[], at: number, to: number, now: Date, log: (tx: Tx, k: Card, payload: Record<string, unknown>) => Promise<void>): Promise<StageResult> {
  const target = ls[to]!.id, name = ls[to]!.name, fromName = ls[at]!.name;
  await db.transaction(async (tx) => {
    const { position } = await place(tx, siblings.cards(target), k.id, {}, now);
    await tx.update(cards).set({ listId: target, position, updatedAt: now }).where(and(eq(cards.id, k.id), eq(cards.workspaceId, k.workspaceId)));
    await log(tx, k, { fromListId: k.listId, toListId: target, fromName, toName: name });
  });
  k.listId = target;
  return { moved: true, to: name, listId: target };
}

// v1.3.0: a merged pull request moves its cards to the list right after the review stage's list: a person
// merged, so that is the approval, and this may enter the people-only list. Only right, never left; only where the
// board's Agent workflow is on and has a review list with a list after it.
export async function mergedMove(db: DB, b: Board, k: Card, now: Date, log: (tx: Tx, k: Card, payload: Record<string, unknown>) => Promise<void>): Promise<StageResult> {
  const { wf, lists: ls } = await boardWorkflow(db, b);
  if (!wf.on) return { moved: false, reason: WORKFLOW_OFF };
  const r = wf.review ? ls.findIndex((l) => l.id === wf.review) : -1;
  if (r < 0 || r + 1 >= ls.length) return { moved: false, reason: "This board's Agent workflow has no list after review." };
  const at = ls.findIndex((l) => l.id === k.listId), to = r + 1;
  if (at < 0) return { moved: false, reason: "The card's list is archived." };
  if (at >= to) return { moved: false, reason: at === to ? "The card is already there." : "The card is already further along; it stays." };
  return moveTo(db, k, ls, at, to, now, (tx, card, payload) => log(tx, card, { ...payload, stage: "merged" }));
}
