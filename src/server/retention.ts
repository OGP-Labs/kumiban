// SPDX-License-Identifier: FSL-1.1-MIT
// Data retention: rows that have done their job are deleted on a schedule (the "retention" job, src/server/jobs.ts).
// Each period is a named constant here and is listed in docs/self-hosting.md "Data retention" and, in plain words, in
// Settings › Data and privacy and on /privacy. Chat with agents goes 12 months after each message and
// activity history after 24 months; self-hosters can change those two (CHAT_KEEP_DAYS, ACTIVITY_KEEP_DAYS). Soft-deleted
// content (boards, cards, comments, decision-thread messages) follows its own 30 days in src/server/purge.ts.
import { and, asc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { isForeignKeyViolation } from "./db/errors.ts";
import { log, safeError } from "./observe.ts";
import type { SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { DB } from "./db/index.ts";
import { activityEvents, agentEvents, events, githubDeliveries, auditLog, inviteRequests, dmMessages, emailTokens, imports, invitations, notifications, sessions, users, webhookDeliveries, workspaceExports, workspaceMembers } from "./db/schema.ts";
import { deleteWorkspaces, queueFiles } from "./storage-deletions.ts";
import { AGENT_EVENT_DAYS } from "./agent-inbox.ts";
export const GITHUB_DELIVERY_DAYS = 30;

const DAY = 86400e3;
export const SESSION_GRACE_MS = DAY; // expired sessions (they last 30 days) go a day after they end
export const EMAIL_TOKEN_GRACE_MS = DAY; // verify, reset and email-change links: a day after they were used or expired
export const INVITE_KEEP_MS = 30 * DAY; // invitations: 30 days after they were accepted, revoked or expired
export const NOTIFICATION_READ_KEEP_MS = 90 * DAY; // in-app notifications that were read
export const NOTIFICATION_KEEP_MS = 180 * DAY; // every in-app notification, read or not
export const WEBHOOK_DELIVERY_KEEP_MS = 30 * DAY; // finished webhook deliveries (delivered or given up)
export const AUDIT_KEEP_MS = 365 * DAY; // audit log entries ("entries kept 1 year"), a deleted workspace's included
export const IMPORT_KEEP_MS = 30 * DAY; // finished imports (done or stopped), with what a stopped one kept to retry
export const EXPORT_KEEP_MS = 30 * DAY; // finished export requests (their files already go after 7 days)
export const INVITE_REQUEST_KEEP_MS = 90 * DAY; // 1.18.0: "Request an invite" addresses, 90 days after the request
export const UNVERIFIED_KEEP_MS = 30 * DAY; // accounts never verified that hold nothing (see unverifiedEmpty)
export const CHAT_KEEP_DAYS = 365; // chat messages with agents, from each message (CHAT_KEEP_DAYS overrides)
export const ACTIVITY_KEEP_DAYS = 730; // activity history on cards and boards (ACTIVITY_KEEP_DAYS overrides)
const BATCH = 5000;

// delete in batches, so one run never holds a long lock on a big table
async function sweep(db: DB, table: PgTable, where: SQL): Promise<number> {
  let n = 0;
  for (let i = 0; i < 100; i++) {
    const r = await db.execute(sql`delete from ${table} where id in (select id from ${table} where ${where} limit ${BATCH}) returning id`);
    const got = (r as unknown as { rows?: unknown[] }).rows?.length ?? (Array.isArray(r) ? r.length : 0);
    n += got;
    if (got < BATCH) break;
  }
  return n;
}

// An account that never verified its address, older than UNVERIFIED_KEEP_MS, is deleted only when it holds nothing:
// every workspace it is in is one it created and is alone in, and that workspace has nothing in it but at most one
// board (the starter board); nothing it wrote or owns exists anywhere else. Anything more and the account stays.
const unverifiedEmpty = (cutoff: Date) => and(
  isNull(users.emailVerifiedAt), isNull(users.deletedAt), lt(users.createdAt, cutoff),
  sql`not exists (select 1 from workspace_members m join workspaces w on w.id = m.workspace_id where m.user_id = ${users.id} and (
    m.role <> 'owner' or w.created_by <> ${users.id}
    or exists (select 1 from workspace_members o where o.workspace_id = w.id and o.user_id <> ${users.id})
    or (select count(*) from boards b where b.workspace_id = w.id) > 1
    or exists (select 1 from cards x where x.workspace_id = w.id) or exists (select 1 from decisions x where x.workspace_id = w.id)
    or exists (select 1 from agents x where x.workspace_id = w.id) or exists (select 1 from attachments x where x.workspace_id = w.id)
    or exists (select 1 from invitations x where x.workspace_id = w.id) or exists (select 1 from imports x where x.workspace_id = w.id)
    or exists (select 1 from webhooks x where x.workspace_id = w.id) or exists (select 1 from workspace_exports x where x.workspace_id = w.id)))`,
  sql`not exists (select 1 from workspaces w where w.created_by = ${users.id} and not exists (select 1 from workspace_members m where m.workspace_id = w.id and m.user_id = ${users.id}))`,
  sql`not exists (select 1 from cards x where x.created_by = ${users.id}) and not exists (select 1 from comments x where x.author_id = ${users.id})
    and not exists (select 1 from decisions x where x.to_id = ${users.id} or x.from_id = ${users.id}) and not exists (select 1 from decision_messages x where x.author_id = ${users.id})
    and not exists (select 1 from dm_messages x where x.user_id = ${users.id}) and not exists (select 1 from attachments x where x.uploader_id = ${users.id})
    and not exists (select 1 from agents x where x.owner_id = ${users.id}) and not exists (select 1 from invitations x where x.invited_by = ${users.id} and x.workspace_id not in (select workspace_id from workspace_members where user_id = ${users.id}))`,
);

const RETENTION_PAGE = 100;
export async function deleteUnverifiedAccounts(db: DB, now: Date, page = RETENTION_PAGE): Promise<number> {
  const cutoff = new Date(now.getTime() - UNVERIFIED_KEEP_MS);
  let n = 0;
  // pages of 100 in id order, each after the last: an account that can't be deleted never holds back the ones after it
  for (let after: string | null = null, due: { id: string }[] = []; after === null || due.length === page;) {
    due = await db.select({ id: users.id }).from(users).where(after ? and(unverifiedEmpty(cutoff), gt(users.id, after)) : unverifiedEmpty(cutoff)).orderBy(asc(users.id)).limit(page);
    if (!due.length) break;
    after = due[due.length - 1]!.id;
    for (const u of due) {
    try {
      const gone = await db.transaction(async (tx) => {
        // checked again inside the transaction: they may have verified or added something since
        const [still] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, u.id), unverifiedEmpty(cutoff))).for("update");
        if (!still) return false;
        const ws = (await tx.select({ id: workspaceMembers.workspaceId }).from(workspaceMembers).where(eq(workspaceMembers.userId, u.id))).map((r) => r.id);
        await deleteWorkspaces(tx, ws, now);
        await tx.delete(users).where(eq(users.id, u.id)); // sessions, tokens and preferences cascade
        return true;
      });
      if (gone) n++;
    } catch (e) {
      // something still points at the account (a foreign key): it stays. Anything else is a real failure.
      if (!isForeignKeyViolation(e)) throw e;
      log("info", "unverified account kept: still referenced", { error: safeError(e) });
    }
    }
  }
  return n;
}

export interface RetentionOptions { unverifiedAccounts: boolean; chatKeepDays?: number; activityKeepDays?: number }
export async function runRetention(db: DB, now: Date, o: RetentionOptions): Promise<Record<string, number>> {
  const ago = (ms: number) => sql`${new Date(now.getTime() - ms).toISOString()}::timestamptz`;
  const out: Record<string, number> = {};
  out.sessions = await sweep(db, sessions, sql`${sessions.expiresAt} < ${ago(SESSION_GRACE_MS)}`);
  out.emailTokens = await sweep(db, emailTokens, sql`(${emailTokens.expiresAt} < ${ago(EMAIL_TOKEN_GRACE_MS)} or ${emailTokens.usedAt} < ${ago(EMAIL_TOKEN_GRACE_MS)})`);
  out.invitations = await sweep(db, invitations, sql`coalesce(${invitations.acceptedAt}, ${invitations.revokedAt}, ${invitations.expiresAt}) < ${ago(INVITE_KEEP_MS)}`);
  out.notifications = await sweep(db, notifications, sql`((${notifications.readAt} is not null and ${notifications.createdAt} < ${ago(NOTIFICATION_READ_KEEP_MS)}) or ${notifications.createdAt} < ${ago(NOTIFICATION_KEEP_MS)})`);
  out.webhookDeliveries = await sweep(db, webhookDeliveries, sql`${webhookDeliveries.status} <> 'pending' and ${webhookDeliveries.createdAt} < ${ago(WEBHOOK_DELIVERY_KEEP_MS)}`);
  out.auditLog = await sweep(db, auditLog, sql`${auditLog.createdAt} < ${ago(AUDIT_KEEP_MS)}`);
  out.imports = await sweep(db, imports, sql`${imports.status} in ('done', 'failed') and ${imports.finishedAt} < ${ago(IMPORT_KEEP_MS)}`);
  // export rows: a file still listed (its 7 days not yet swept) is queued with the row
  const exps = await db.select({ id: workspaceExports.id, key: workspaceExports.fileKey }).from(workspaceExports)
    .where(and(inArray(workspaceExports.status, ["done", "failed"]), lt(workspaceExports.finishedAt, new Date(now.getTime() - EXPORT_KEEP_MS)))).limit(BATCH);
  if (exps.length) await db.transaction(async (tx) => {
    await queueFiles(tx, exps.map((x) => x.key), now);
    await tx.delete(workspaceExports).where(inArray(workspaceExports.id, exps.map((x) => x.id)));
  });
  out.exports = exps.length;
  // chat with agents and activity history. A chat message's files go at the next daily purge
  // (src/server/purge.ts: files whose chat message is gone).
  out.chat = await sweep(db, dmMessages, sql`${dmMessages.createdAt} < ${ago((o.chatKeepDays ?? CHAT_KEEP_DAYS) * DAY)}`);
  // agent inbox events (v1.3.0): ids only, read_messages looks back 30 days at most
  out.agentEvents = await sweep(db, agentEvents, sql`${agentEvents.createdAt} < ${ago(AGENT_EVENT_DAYS * DAY)}`);
  // the notification engine's outbox (1.9.0): delivered at once, kept as long as the agent events it made
  out.events = await sweep(db, events, sql`${events.createdAt} < ${ago(AGENT_EVENT_DAYS * DAY)}`);
  // GitHub webhook delivery ids (v1.3.0): GitHub redelivers within days, not weeks
  // (keyed by delivery id, no id column, and small: one delete)
  out.githubDeliveries = (await db.delete(githubDeliveries).where(sql`${githubDeliveries.createdAt} < ${ago(GITHUB_DELIVERY_DAYS * DAY)}`).returning({ d: githubDeliveries.deliveryId })).length;
  out.activity = await sweep(db, activityEvents, sql`${activityEvents.createdAt} < ${ago((o.activityKeepDays ?? ACTIVITY_KEEP_DAYS) * DAY)}`);
  out.inviteRequests = await sweep(db, inviteRequests, sql`${inviteRequests.createdAt} < ${ago(INVITE_REQUEST_KEEP_MS)}`);
  out.unverifiedAccounts = o.unverifiedAccounts ? await deleteUnverifiedAccounts(db, now) : 0;
  return out;
}
