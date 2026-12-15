// SPDX-License-Identifier: FSL-1.1-MIT
// Soft delete (SPEC §11): deleted boards, lists, cards, checklists, items, comments and attachments keep deleted_at for 30 days
// (undo restores them), then go for good; so do deleted decision-thread messages. Attachment files (and their thumbnails)
// leave storage with their rows: they are queued in the same transaction (src/server/storage-deletions.ts) and removed
// right after, or by the job if the store fails.
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { attachments, auditLog, boards, cards, checklistItems, checklists, comments, decisionMessages, lists } from "./db/schema.ts";
import type { Storage } from "./storage.ts";
import { queueFiles, removeQueued } from "./storage-deletions.ts";

export const KEEP_DELETED_MS = 30 * 86400e3;
export const KEEP_AUDIT_IP_MS = 90 * 86400e3; // SPEC §11c: IPs in the audit log are deleted after 90 days
const PENDING_MS = 86400e3; // an upload never confirmed within a day is abandoned

export async function purgeDeleted(db: DB, now: Date, storage?: Storage): Promise<{ boards: number; cards: number; rows: number }> {
  const cutoff = new Date(now.getTime() - KEEP_DELETED_MS);
  // files first: of deleted attachments, abandoned uploads, and everything on cards and boards about to go
  const deadCards = db.select({ id: cards.id }).from(cards).where(lt(cards.deletedAt, cutoff));
  const deadListCards = db.select({ id: cards.id }).from(cards).where(inArray(cards.listId, db.select({ id: lists.id }).from(lists).where(lt(lists.deletedAt, cutoff))));
  const deadBoards = db.select({ id: boards.id }).from(boards).where(lt(boards.deletedAt, cutoff));
  const deadComments = db.select({ id: comments.id }).from(comments).where(lt(comments.deletedAt, cutoff));
  const files = await db.select({ id: attachments.id, key: attachments.storageKey, thumb: attachments.previewKey }).from(attachments).where(or(
    lt(attachments.deletedAt, cutoff),
    and(eq(attachments.status, "pending"), lt(attachments.createdAt, new Date(now.getTime() - PENDING_MS))),
    // staged in a comment box but the comment was never saved
    and(eq(attachments.purpose, "comment"), isNull(attachments.commentId), lt(attachments.createdAt, new Date(now.getTime() - PENDING_MS))),
    inArray(attachments.cardId, deadCards), inArray(attachments.cardId, deadListCards), inArray(attachments.boardId, deadBoards),
    inArray(attachments.commentId, deadComments),
    // files whose comment, decision or chat message is gone (those links have no foreign key to cascade)
    and(isNotNull(attachments.commentId), isNull(attachments.decisionId), sql`not exists (select 1 from comments x where x.id = ${attachments.commentId})`),
    // a file on a decision comment (1.4.0): its comment id is a decision message's (deleting the message soft-deletes its files)
    and(isNotNull(attachments.commentId), isNotNull(attachments.decisionId), sql`not exists (select 1 from decision_messages x where x.id = ${attachments.commentId})`),
    and(isNotNull(attachments.decisionId), sql`not exists (select 1 from decisions x where x.id = ${attachments.decisionId})`),
    and(isNotNull(attachments.dmMessageId), sql`not exists (select 1 from dm_messages x where x.id = ${attachments.dmMessageId})`),
    // a board photo that is no longer the board's background (replaced or switched to a preset), after the same 30 days
    and(eq(attachments.purpose, "background"), lt(attachments.createdAt, cutoff), sql`not exists (select 1 from boards x where x.id = ${attachments.boardId} and x.background->>'value' = ${attachments.id}::text)`),
  ));
  const queued: string[] = [];
  for (let i = 0; i < files.length; i += 500) {
    const part = files.slice(i, i + 500);
    queued.push(...await db.transaction(async (tx) => {
      const q = await queueFiles(tx, part.flatMap((f) => [f.key, f.thumb]), now);
      await tx.delete(attachments).where(inArray(attachments.id, part.map((f) => f.id)));
      return q;
    }));
  }
  await removeQueued(db, storage, now, queued);
  const i = await db.delete(checklistItems).where(and(isNotNull(checklistItems.deletedAt), lt(checklistItems.deletedAt, cutoff))).returning({ id: checklistItems.id });
  const l = await db.delete(checklists).where(lt(checklists.deletedAt, cutoff)).returning({ id: checklists.id });
  const m = await db.delete(comments).where(lt(comments.deletedAt, cutoff)).returning({ id: comments.id });
  const dm = await db.delete(decisionMessages).where(lt(decisionMessages.deletedAt, cutoff)).returning({ id: decisionMessages.id });
  const k = await db.delete(cards).where(lt(cards.deletedAt, cutoff)).returning({ id: cards.id });
  const dl = await db.delete(lists).where(lt(lists.deletedAt, cutoff)).returning({ id: lists.id }); // their archived cards go with them
  const b = await db.delete(boards).where(lt(boards.deletedAt, cutoff)).returning({ id: boards.id }); // cascades to their lists and cards
  return { boards: b.length, cards: k.length, rows: i.length + l.length + m.length + dm.length + dl.length + files.length };
}

// the entry stays; only its IP goes
export async function purgeAuditIps(db: DB, now: Date): Promise<number> {
  const r = await db.update(auditLog).set({ ip: null }).where(and(isNotNull(auditLog.ip), lt(auditLog.createdAt, new Date(now.getTime() - KEEP_AUDIT_IP_MS)))).returning({ id: auditLog.id });
  return r.length;
}
