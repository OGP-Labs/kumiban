// SPDX-License-Identifier: FSL-1.1-MIT
// Idempotency-Key on agent writes (SPEC §11), shared by REST and MCP: the first answer to a key is kept for 24 h and
// replayed for a retry of the same request; the same key on a different request is a conflict.
import { and, eq, gt, lt } from "drizzle-orm";
import type { Deps } from "../http.ts";
import { idempotencyKeys } from "../db/schema.ts";

export const IDEM_MS = 24 * 3600e3;
type A = { id: string; workspaceId: string };
export type Idem = { kind: "none" } | { kind: "conflict" } | { kind: "replay"; status: number; response: unknown };

export async function idemLookup(d: Pick<Deps, "db" | "now">, a: A, key: string, fingerprint: string): Promise<Idem> {
  const now = d.now();
  const [hit] = await d.db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.agentId, a.id), eq(idempotencyKeys.workspaceId, a.workspaceId), eq(idempotencyKeys.key, key), gt(idempotencyKeys.createdAt, new Date(now.getTime() - IDEM_MS))));
  if (!hit) return { kind: "none" };
  return hit.fingerprint === fingerprint ? { kind: "replay", status: hit.status, response: hit.response } : { kind: "conflict" };
}

export async function idemStore(d: Pick<Deps, "db" | "now">, a: A, key: string, fingerprint: string, status: number, response: unknown) {
  // an expired key with the same name is replaced, so a key can be reused after a day
  await d.db.delete(idempotencyKeys).where(and(eq(idempotencyKeys.agentId, a.id), eq(idempotencyKeys.key, key), lt(idempotencyKeys.createdAt, new Date(d.now().getTime() - IDEM_MS))));
  await d.db.insert(idempotencyKeys).values({ agentId: a.id, workspaceId: a.workspaceId, key, fingerprint, status, response, createdAt: d.now() }).onConflictDoNothing();
}

// expired keys: dropped by the hourly job (src/server/jobs.ts)
export async function pruneIdempotency(db: Deps["db"], now: Date) {
  const r = await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, new Date(now.getTime() - IDEM_MS))).returning({ k: idempotencyKeys.key });
  return r.length;
}
