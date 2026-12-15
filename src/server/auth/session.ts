// SPDX-License-Identifier: FSL-1.1-MIT
// Sessions (SPEC §11): httpOnly, Secure, SameSite=Lax cookie, 30 days, a new session on every sign-in,
// sign-out revokes it. The cookie holds a random token; the database holds its hash.
import { and, eq, gt, ne } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { sessions, users } from "../db/schema.ts";
import { hashToken, newToken } from "./tokens.ts";

export const SESSION_MS = 30 * 24 * 3600e3;
const TOUCH_MS = 5 * 60e3; // last_seen_at is written at most every 5 minutes

export type User = typeof users.$inferSelect;

export async function createSession(db: DB, userId: string, now: Date, meta: { ip?: string; ua?: string }): Promise<string> {
  const token = newToken();
  await db.insert(sessions).values({ id: hashToken(token), userId, createdAt: now, lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_MS), ip: meta.ip ?? null, userAgent: meta.ua?.slice(0, 300) ?? null });
  return token;
}

export async function readSession(db: DB, token: string | undefined, now: Date): Promise<{ user: User; sessionId: string } | null> {
  if (!token) return null;
  const id = hashToken(token);
  const [row] = await db.select({ s: sessions, u: users }).from(sessions).innerJoin(users, eq(users.id, sessions.userId)).where(and(eq(sessions.id, id), gt(sessions.expiresAt, now)));
  if (!row) return null;
  if (now.getTime() - row.s.lastSeenAt.getTime() > TOUCH_MS) await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, id));
  return { user: row.u, sessionId: id };
}

export const revokeSession = (db: DB, sessionId: string) => db.delete(sessions).where(eq(sessions.id, sessionId));
export const revokeAllSessions = (db: DB, userId: string, keep?: string) =>
  db.delete(sessions).where(keep ? and(eq(sessions.userId, userId), ne(sessions.id, keep)) : eq(sessions.userId, userId));
