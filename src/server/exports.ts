// SPDX-License-Identifier: FSL-1.1-MIT
// Export workspace (SPEC §7 Settings modal › Workspace): owners and admins ask for it, a job prepares the JSON of every
// board they can see, stores it as a file and emails a link that only they can open, for 7 days.
import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { Deps } from "./http.ts";
import type { Role } from "./db/schema.ts";
import { activityEvents, agents, memories, attachments, cardLabels, cardLinks, cards, checklistItems, checklists, comments, decisionMessages, decisions, dmMessages, labels, lists, users, workspaceExports, workspaceMembers, workspaces } from "./db/schema.ts";
import { can } from "./access.ts";
import { visibleBoards } from "./routes/boards.ts";
import { exportFailedEmail, exportReadyEmail } from "./email/account.ts";
import { sendQuiet } from "./email/send.ts";
import { log, safeError } from "./observe.ts";
import { queueFiles, removeQueued } from "./storage-deletions.ts";

export const EXPORT_DAYS = 7;
const LEASE_MS = 10 * 60e3;
const NONE = "00000000-0000-0000-0000-000000000000";

// everything the viewer can see in the workspace, as one JSON document (format "kumiban-export", version 1)
export async function buildExport(db: DB, ws: string, viewer: { userId: string; name: string; role: Role }, now: Date) {
  const bs = await visibleBoards(db, ws, viewer);
  const archived = await visibleBoards(db, ws, viewer, true);
  const all = [...bs, ...archived], ids = all.length ? all.map((b) => b.id) : [NONE];
  const [w] = await db.select({ id: workspaces.id, name: workspaces.name, color: workspaces.color, createdAt: workspaces.createdAt }).from(workspaces).where(eq(workspaces.id, ws));
  const ks = await db.select().from(cards).where(and(eq(cards.workspaceId, ws), inArray(cards.boardId, ids), isNull(cards.deletedAt)));
  const kids = ks.length ? ks.map((k) => k.id) : [NONE];
  const cls = await db.select().from(checklists).where(and(eq(checklists.workspaceId, ws), inArray(checklists.cardId, kids), isNull(checklists.deletedAt)));
  const decs = await db.select().from(decisions).where(and(eq(decisions.workspaceId, ws), inArray(decisions.boardId, ids)));
  // v1.3.0: memory entries for the workspace and the boards the viewer sees
  const mems = await db.select().from(memories).where(and(eq(memories.workspaceId, ws), or(eq(memories.scope, "workspace"), inArray(memories.boardId, ids))));
  // v1.3.0: the cards' external links (SPEC §5.6)
  const lks = await db.select().from(cardLinks).where(and(eq(cardLinks.workspaceId, ws), inArray(cardLinks.cardId, kids)));
  const [members, ls, lbs, kl, items, cms, files, acts, dms, ags, mine] = await Promise.all([
    db.select({ id: users.id, name: users.name, email: users.email, role: workspaceMembers.role, title: workspaceMembers.title }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, ws)),
    db.select().from(lists).where(inArray(lists.boardId, ids)),
    db.select().from(labels).where(inArray(labels.boardId, ids)),
    db.select().from(cardLabels).where(inArray(cardLabels.cardId, kids)),
    cls.length ? db.select().from(checklistItems).where(and(eq(checklistItems.workspaceId, ws), inArray(checklistItems.checklistId, cls.map((x) => x.id)), isNull(checklistItems.deletedAt))) : Promise.resolve([]),
    db.select().from(comments).where(and(eq(comments.workspaceId, ws), inArray(comments.cardId, kids), isNull(comments.deletedAt))),
    db.select({ id: attachments.id, boardId: attachments.boardId, cardId: attachments.cardId, decisionId: attachments.decisionId, fileName: attachments.fileName, mime: attachments.mime, size: attachments.size, createdAt: attachments.createdAt }).from(attachments).where(and(eq(attachments.workspaceId, ws), inArray(attachments.boardId, ids), isNull(attachments.deletedAt))),
    db.select().from(activityEvents).where(and(eq(activityEvents.workspaceId, ws), inArray(activityEvents.boardId, ids))).orderBy(asc(activityEvents.createdAt)).limit(50000),
    decs.length ? db.select().from(decisionMessages).where(and(eq(decisionMessages.workspaceId, ws), inArray(decisionMessages.decisionId, decs.map((x) => x.id)), isNull(decisionMessages.deletedAt))) : Promise.resolve([]),
    db.select().from(agents).where(and(eq(agents.workspaceId, ws), isNull(agents.removedAt))).orderBy(agents.name),
    db.select().from(dmMessages).where(and(eq(dmMessages.workspaceId, ws), eq(dmMessages.userId, viewer.userId))).orderBy(asc(dmMessages.createdAt), asc(dmMessages.seq)),
  ]);
  return {
    format: "kumiban-export", version: 1, exportedAt: now, exportedBy: { id: viewer.userId, name: viewer.name },
    workspace: w, members, boards: all.map((b) => ({ ...b, canEdit: can(viewer.role, "editBoard") })), lists: ls, labels: lbs, cards: ks, cardLabels: kl, cardLinks: lks, checklists: cls, checklistItems: items, comments: cms, attachments: files, activity: acts,
    decisions: decs, decisionMessages: dms,
    agents: ags.map((a) => ({ id: a.id, name: a.name, client: a.client, ownerId: a.ownerId, paused: a.paused, instructions: a.instructions, boardScope: a.boardScope, createdAt: a.createdAt })),
    chat: mine,
    memories: mems.map((m) => ({ id: m.id, scope: m.scope, boardId: m.boardId, title: m.title, type: m.type, why: m.why, on: m.on, authorType: m.authorType, authorId: m.authorId, addedById: m.addedById, createdAt: m.createdAt, updatedAt: m.updatedAt })),
  };
}

type ExportDeps = Pick<Deps, "db" | "storage" | "mailer" | "env">;
// one sweep: claim queued (or stale running) exports with SKIP LOCKED, build and store each, email the link; then
// drop files whose link expired. Safe to run from every process.
export async function runExports(d: ExportDeps, now: Date) {
  let done = 0, failed = 0;
  const claimed = await d.db.transaction(async (tx) => {
    const due = await tx.select({ id: workspaceExports.id }).from(workspaceExports)
      .where(or(eq(workspaceExports.status, "queued"), and(eq(workspaceExports.status, "running"), lt(workspaceExports.claimedAt, new Date(now.getTime() - LEASE_MS)))))
      .orderBy(asc(workspaceExports.createdAt)).limit(5).for("update", { skipLocked: true });
    if (!due.length) return [];
    return tx.update(workspaceExports).set({ status: "running", claimedAt: now }).where(inArray(workspaceExports.id, due.map((r) => r.id))).returning();
  });
  for (const x of claimed) {
    const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, x.workspaceId));
    const [m] = await d.db.select({ role: workspaceMembers.role, name: users.name, email: users.email, verified: users.emailVerifiedAt }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(and(eq(workspaceMembers.workspaceId, x.workspaceId), eq(workspaceMembers.userId, x.userId)));
    // they lost owner/admin (or left) since asking: nothing is prepared or sent
    if (!w || !m || (m.role !== "owner" && m.role !== "admin")) { await d.db.update(workspaceExports).set({ status: "failed", error: "no_access", finishedAt: now }).where(eq(workspaceExports.id, x.id)); failed++; continue; }
    try {
      const out = await buildExport(d.db, x.workspaceId, { userId: x.userId, name: m.name, role: m.role }, now);
      const bytes = new TextEncoder().encode(JSON.stringify(out));
      const key = `exports/${x.workspaceId}/${x.id}.json`;
      await d.storage.put(key, bytes, "application/json");
      const expiresAt = new Date(now.getTime() + EXPORT_DAYS * 86400e3);
      await d.db.update(workspaceExports).set({ status: "done", fileKey: key, size: bytes.length, finishedAt: now, expiresAt }).where(eq(workspaceExports.id, x.id));
      // SPEC §11 Auth: no email to an unverified address (the export still shows in Settings › Workspace › Export)
      if (m.verified) await sendQuiet(d.mailer, exportReadyEmail(d.env.appUrl, m.email, { workspace: w.name, url: `${d.env.appUrl}/exports/${x.id}`, expiresAt, boards: out.boards.length }));
      done++;
    } catch (e) {
      log("error", "export failed", { exportId: x.id, error: safeError(e) });
      await d.db.update(workspaceExports).set({ status: "failed", error: "failed", finishedAt: now }).where(eq(workspaceExports.id, x.id));
      if (m.verified) await sendQuiet(d.mailer, exportFailedEmail(d.env.appUrl, m.email, { workspace: w.name }));
      failed++;
    }
  }
  // expired links: the file goes, the row stays as history
  const old = await d.db.select({ id: workspaceExports.id, key: workspaceExports.fileKey }).from(workspaceExports).where(and(eq(workspaceExports.status, "done"), lt(workspaceExports.expiresAt, now), sql`${workspaceExports.fileKey} is not null`)).limit(100);
  // the key is queued with the change, so a store that fails now is retried by the job (src/server/storage-deletions.ts)
  for (const r of old) {
    const files = await d.db.transaction(async (tx) => {
      await tx.update(workspaceExports).set({ fileKey: null }).where(eq(workspaceExports.id, r.id));
      return queueFiles(tx, [r.key], now);
    });
    await removeQueued(d.db, d.storage, now, files);
  }
  return { done, failed, expired: old.length };
}
