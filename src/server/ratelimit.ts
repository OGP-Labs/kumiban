// SPDX-License-Identifier: FSL-1.1-MIT
// Fixed-window rate limits (SPEC §11): sign-in, sign-up, reset and invites per IP and per email, every API call per IP,
// agent calls per agent and per IP. The server keeps the windows in Postgres so several processes share one count;
// MemoryRateLimiter is for scripts and single-process tools.
import { lt, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { rateLimits } from "./db/schema.ts";

export interface RateLimiter {
  // true when allowed
  take(key: string, limit: number, windowMs: number): Promise<boolean>;
}

export class MemoryRateLimiter implements RateLimiter {
  private hits = new Map<string, { n: number; until: number }>();
  private now: () => number;
  constructor(now: () => number = Date.now) { this.now = now; }
  async take(key: string, limit: number, windowMs: number): Promise<boolean> {
    const t = this.now(), h = this.hits.get(key);
    if (!h || h.until <= t) { this.hits.set(key, { n: 1, until: t + windowMs }); this.sweep(t); return true; }
    h.n += 1;
    return h.n <= limit;
  }
  private sweep(t: number) {
    if (this.hits.size < 10000) return;
    for (const [k, v] of this.hits) if (v.until <= t) this.hits.delete(k);
  }
}

// One upsert per call: a new or expired window starts at 1, otherwise the count goes up. Atomic in Postgres, so
// concurrent requests from different processes can't both see the last free slot.
export class PgRateLimiter implements RateLimiter {
  private db: DB;
  private now: () => number;
  constructor(db: DB, now: () => number = Date.now) { this.db = db; this.now = now; }
  async take(key: string, limit: number, windowMs: number): Promise<boolean> {
    const t = new Date(this.now()), until = new Date(t.getTime() + windowMs);
    const [r] = await this.db.insert(rateLimits).values({ key: key.slice(0, 300), hits: 1, resetAt: until })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          hits: sql`case when ${rateLimits.resetAt} <= ${t.toISOString()}::timestamptz then 1 else ${rateLimits.hits} + 1 end`,
          resetAt: sql`case when ${rateLimits.resetAt} <= ${t.toISOString()}::timestamptz then excluded.reset_at else ${rateLimits.resetAt} end`,
        },
      }).returning({ hits: rateLimits.hits });
    return (r?.hits ?? 1) <= limit;
  }
}

// expired windows: dropped by the hourly job (src/server/jobs.ts)
export async function pruneRateLimits(db: DB, now: Date) {
  const r = await db.delete(rateLimits).where(lt(rateLimits.resetAt, now)).returning({ key: rateLimits.key });
  return r.length;
}
