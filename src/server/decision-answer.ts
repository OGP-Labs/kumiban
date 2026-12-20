// SPDX-License-Identifier: FSL-1.1-MIT
// Answering a decision (SPEC §5.1): the one write path behind POST /api/decisions/:id/answer and, since 1.12.0,
// the option buttons in Slack DMs (src/server/routes/slack-inbound.ts). Both callers first load the decision with the
// same access rule (canSee on its board, a member of its workspace, card not deleted); answerDecision then applies the
// rest: open, not archived, a board that is not read-only, waiting on this person, a valid option. One activity row with the person as actor.
import { and, desc, eq, isNull } from "drizzle-orm";
import type { Deps } from "./http.ts";
import { fail } from "./http.ts";
import type { User } from "./auth/session.ts";
import type { DB } from "./db/index.ts";
import type { Role } from "./db/schema.ts";
import { boards, cards, decisionMessages, decisions, workspaceMembers } from "./db/schema.ts";
import type { Decision } from "./decisions.ts";
import { boardAccess, decisionKeys, logDecision, readDecisionNotifications, sendWake, unblockItems, wakeDecision } from "./decisions.ts";
import { canSee } from "./access.ts";
import { assertWritable } from "./billing.ts";
import { publish } from "./events.ts";
import { UUID_RE } from "../shared/ids.ts";

const notFound = (): never => fail(404, "not_found", "Decision not found.");
const forbid = (m: string): never => fail(403, "forbidden", m);

type Board = typeof boards.$inferSelect;
type Card = typeof cards.$inferSelect;
export interface DecisionAccess { dec: Decision; card: Card | null; board: Board; user: Pick<User, "id">; role: Role; memberIds: string[] }

// the decision, if this person can see its board: the rule routes/decisions.ts decisionFor applies through boardFor,
// for callers without a browser session (Slack). 404 for everything else, so nothing reveals that it exists.
export async function decisionAccess(db: DB, user: Pick<User, "id" | "deletedAt">, id: string): Promise<DecisionAccess> {
  if (user.deletedAt || !UUID_RE.test(id)) return notFound();
  const [dec] = await db.select().from(decisions).where(eq(decisions.id, id));
  if (!dec || !dec.boardId) return notFound(); // board proposals are answered in the owner's chat only
  const [board] = await db.select().from(boards).where(and(eq(boards.id, dec.boardId), isNull(boards.deletedAt)));
  if (!board || board.workspaceId !== dec.workspaceId) return notFound();
  const [m] = await db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, board.workspaceId), eq(workspaceMembers.userId, user.id)));
  if (!m) return notFound();
  const acc = await boardAccess(db, board);
  if (!canSee(acc, { userId: user.id, role: m.role })) return notFound();
  let card: Card | undefined;
  if (dec.cardId) { [card] = await db.select().from(cards).where(and(eq(cards.id, dec.cardId), eq(cards.workspaceId, dec.workspaceId))); if (!card || card.deletedAt) return notFound(); }
  return { dec, card: card ?? null, board, user: { id: user.id }, role: m.role, memberIds: acc.memberIds };
}

// only the person it is routed to answers: an option, "other" with a note, or (no options) Mark as answered.
// source: where the answer came from when it wasn't the app ("slack"), kept on the activity row's payload.
export async function answerDecision(d: Pick<Deps, "db" | "now" | "hub" | "env">, a: Pick<DecisionAccess, "dec" | "card" | "user" | "board">, v: { option?: string | undefined; note?: string | undefined }, o: { source?: "slack" } = {}) {
  const dec = a.dec, now = d.now();
  if (dec.status !== "open" || dec.archivedAt || a.card?.archivedAt) return fail(409, "not_open", "This decision isn't open any more.");
  if (dec.toId !== a.user.id) forbid("Only the person it's waiting on can answer it. Reassign it to yourself first.");
  // a read-only board (Free, over the board limit) takes no answer, from the app or from Slack's option buttons
  await assertWritable(d, a.board);
  let option: string | null = null, note = v.note || null;
  if (dec.options.length) {
    if (!v.option) return fail(400, "invalid", "Pick an option.", "option");
    if (v.option === "other") { if (!note) return fail(400, "invalid", "Say what to do instead.", "note"); option = "other"; }
    else if (dec.options.some((x) => x.key === v.option)) option = v.option;
    else return fail(400, "invalid", "That option isn't on this decision.", "option");
  } else if (!note) {
    // without options the answer note is that person's latest comment
    const [last] = await d.db.select({ body: decisionMessages.body }).from(decisionMessages).where(and(eq(decisionMessages.decisionId, dec.id), eq(decisionMessages.workspaceId, dec.workspaceId), eq(decisionMessages.authorType, "user"), eq(decisionMessages.authorId, a.user.id), isNull(decisionMessages.deletedAt))).orderBy(desc(decisionMessages.createdAt)).limit(1);
    note = last?.body ?? null;
  }
  const actor = { type: "user" as const, id: a.user.id };
  await d.db.transaction(async (tx) => {
    const [u] = await tx.update(decisions).set({ status: "resolved", answerOption: option, answerNote: note, answeredByType: "user", answeredById: a.user.id, answeredAt: now, lastActivityAt: now, updatedAt: now })
      .where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, dec.workspaceId), eq(decisions.status, "open"))).returning({ id: decisions.id });
    if (!u) fail(409, "not_open", "This decision isn't open any more.");
    if (option === "other" && note) await tx.insert(decisionMessages).values({ workspaceId: dec.workspaceId, decisionId: dec.id, authorType: "user", authorId: a.user.id, body: note, createdAt: now });
    await logDecision(tx, dec, actor, "decision_answered", { option, label: option === "other" ? "Something else" : dec.options.find((x) => x.key === option)?.label ?? null, ...(o.source ? { source: o.source } : {}) }, now);
    await readDecisionNotifications(tx, dec, now);
    await unblockItems(tx, dec, now);
    // the asker (or the asking agent's owner) and the asking agent (src/server/events.ts "decision.answered")
    await publish(tx, { type: "decision.answered", ws: dec.workspaceId, actor, decisionId: dec.id, now });
    await sendWake(tx, decisionKeys(dec));
  });
  wakeDecision(d, dec);
}
