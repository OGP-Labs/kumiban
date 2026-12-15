// SPDX-License-Identifier: FSL-1.1-MIT
// Files leave storage through a queue. A storage_deletions row is written in the same transaction that deletes the rows
// pointing at the file, so a crash in between never leaves the file behind; the job runner (src/server/jobs.ts) then
// removes it, retrying with backoff until the store confirms. A file some row still points at is never removed: its
// queue row is dropped instead. Deleting a workspace also queues its folders ("<id>/", "agents/<id>/", "exports/<id>/"),
// which catches files no row knew about (an import that stopped half-way, an export written as the workspace went).
import { jobEvents } from "./job-events.ts";
import { and, asc, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { agents, attachments, removals, storageDeletions, workspaceExports, workspaces } from "./db/schema.ts";
import type { Storage } from "./storage.ts";
import { log, safeError } from "./observe.ts";
import { UUID_RE as UUID } from "../shared/ids.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Q = DB | Tx;

export const DELETE_BATCH = 200;
// 1, 2, 4 … minutes between tries, at most a day; it keeps trying until the store answers
export const retryAfterMs = (attempts: number) => Math.min(2 ** Math.min(attempts, 20) * 60e3, 86400e3);
// a deleted workspace's folders are swept again a day later, for files an import or export still running wrote after it
export const LATE_SWEEP_MS = 86400e3;

// queue files for removal; returns the queued row ids (to remove them now with removeQueued)
export async function queueFiles(q: Q, keys: (string | null | undefined)[], now: Date, o: { prefix?: boolean; at?: Date } = {}): Promise<string[]> {
  const uniq = [...new Set(keys.filter((k): k is string => !!k))];
  const ids: string[] = [];
  for (let i = 0; i < uniq.length; i += 500) {
    const rows = await q.insert(storageDeletions).values(uniq.slice(i, i + 500).map((key) => ({ key, prefix: !!o.prefix, nextAt: o.at ?? now, createdAt: now }))).returning({ id: storageDeletions.id });
    ids.push(...rows.map((r) => r.id));
  }
  await jobEvents(q, "storage.delete", ids.map((id) => ({ id })));
  return ids;
}

// every stored file of these workspaces: attachments and their thumbnails (board backgrounds are attachments too),
// agent pictures (also ones waiting out an undo), export files
export async function workspaceFiles(q: Q, wsIds: string[]): Promise<string[]> {
  if (!wsIds.length) return [];
  const [files, pics, exps, undo] = await Promise.all([
    q.select({ a: attachments.storageKey, b: attachments.previewKey }).from(attachments).where(inArray(attachments.workspaceId, wsIds)),
    q.select({ k: agents.pictureKey }).from(agents).where(inArray(agents.workspaceId, wsIds)),
    q.select({ k: workspaceExports.fileKey }).from(workspaceExports).where(inArray(workspaceExports.workspaceId, wsIds)),
    q.select({ k: sql<string | null>`${removals.data}->>'key'` }).from(removals).where(and(inArray(removals.workspaceId, wsIds), sql`${removals.data}->>'kind' = 'agent_picture'`)),
  ]);
  return [...files.flatMap((f) => [f.a, f.b]), ...pics.map((r) => r.k), ...exps.map((r) => r.k), ...undo.map((r) => r.k)].filter((k): k is string => !!k);
}
export const workspacePrefixes = (wsId: string) => [`${wsId}/`, `agents/${wsId}/`, `exports/${wsId}/`];

// Delete workspaces for good (inside the caller's transaction): their files are queued first, then the rows go (every
// table cascades from workspaces). Returns the queue rows due now, for removeQueued once the transaction has committed.
export async function deleteWorkspaces(tx: Tx, wsIds: string[], now: Date): Promise<string[]> {
  if (!wsIds.length) return [];
  const due = await queueFiles(tx, await workspaceFiles(tx, wsIds), now);
  const folders = wsIds.flatMap(workspacePrefixes);
  due.push(...await queueFiles(tx, folders, now, { prefix: true }));
  await queueFiles(tx, folders, now, { prefix: true, at: new Date(now.getTime() + LATE_SWEEP_MS) });
  await tx.delete(workspaces).where(inArray(workspaces.id, wsIds));
  return due;
}

// keys some row still points at
async function inUse(db: DB, keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const [a, g, x, r] = await Promise.all([
    db.select({ a: attachments.storageKey, b: attachments.previewKey }).from(attachments).where(or(inArray(attachments.storageKey, keys), inArray(attachments.previewKey, keys))),
    db.select({ k: agents.pictureKey }).from(agents).where(inArray(agents.pictureKey, keys)),
    db.select({ k: workspaceExports.fileKey }).from(workspaceExports).where(inArray(workspaceExports.fileKey, keys)),
    db.select({ k: sql<string | null>`${removals.data}->>'key'` }).from(removals).where(and(sql`${removals.data}->>'kind' = 'agent_picture'`, inArray(sql`${removals.data}->>'key'`, keys))),
  ]);
  return new Set([...a.flatMap((f) => [f.a, f.b]), ...g.map((y) => y.k), ...x.map((y) => y.k), ...r.map((y) => y.k)].filter((k): k is string => !!k));
}

// A folder is only swept for a workspace that is really gone
async function liveWorkspaces(db: DB, prefixes: string[]): Promise<Set<string>> {
  const ids = [...new Set(prefixes.map((p) => p.split("/").find((s) => UUID.test(s))).filter((s): s is string => !!s))];
  if (!ids.length) return new Set();
  return new Set((await db.select({ id: workspaces.id }).from(workspaces).where(inArray(workspaces.id, ids))).map((w) => w.id));
}

// The job: remove what is due (or just the given rows). Removed and no-longer-needed rows go; a failure is retried later.
export async function removeQueued(db: DB, storage: Storage | undefined, now: Date, only?: string[]): Promise<{ filesRemoved: number; fileRemovalsFailed: number }> {
  if (!storage || (only && !only.length)) return { filesRemoved: 0, fileRemovalsFailed: 0 };
  const due = await db.select().from(storageDeletions).where(and(lte(storageDeletions.nextAt, now), only ? inArray(storageDeletions.id, only) : undefined)).orderBy(asc(storageDeletions.nextAt)).limit(only ? Math.max(only.length, 1) : DELETE_BATCH);
  if (!due.length) return { filesRemoved: 0, fileRemovalsFailed: 0 };
  const used = await inUse(db, due.filter((r) => !r.prefix).map((r) => r.key));
  const live = await liveWorkspaces(db, due.filter((r) => r.prefix).map((r) => r.key));
  let removed = 0, failed = 0;
  for (const r of due) {
    const keep = r.prefix ? r.key.split("/").some((s) => live.has(s)) : used.has(r.key);
    try {
      if (!keep) {
        if (r.prefix) await storage.removePrefix(r.key); else await storage.remove(r.key);
        removed++;
      }
      await db.delete(storageDeletions).where(eq(storageDeletions.id, r.id));
    } catch (e) {
      failed++;
      const attempts = r.attempts + 1;
      // the key is a server-made path of ids; the error is the store's, without content (safeError)
      log(attempts > 5 ? "error" : "warn", "file not removed from storage yet", { key: r.key, attempts, error: safeError(e) });
      await db.update(storageDeletions).set({ attempts, nextAt: new Date(now.getTime() + retryAfterMs(attempts)), lastError: safeError(e).slice(0, 500) }).where(eq(storageDeletions.id, r.id));
    }
  }
  return { filesRemoved: removed, fileRemovalsFailed: failed };
}

// queue and remove at once: the common case for one or two files (a replaced picture, an expired export). The queue
// row stays if the store fails, and the job tries again.
export async function removeFiles(db: DB, storage: Storage | undefined, keys: (string | null | undefined)[], now: Date) {
  const ids = await queueFiles(db, keys, now);
  return removeQueued(db, storage, now, ids);
}
