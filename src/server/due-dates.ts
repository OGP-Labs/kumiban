// SPDX-License-Identifier: FSL-1.1-MIT
// Due-date notices (1.12.0): the owner of a card and the people on it hear once when its due date is tomorrow
// (or today, when the card got its date late or tomorrow fell outside their active hours) and once when it is overdue,
// in each person's own time zone and only inside their active hours. A background job in the crons group runs this
// sweep under every JOBS_DRIVER (src/server/handlers.ts "due-dates"). Each notice is written to due_notices before it is
// published, in one transaction: the primary key (card, person, kind, due date) makes it fire once however often or
// wherever the job runs, a new due date is a new key, and rows for a date the card no longer has are dropped first, so
// changing the date resets it. Cards that are done, archived or deleted, on an archived or deleted list or board, never
// notify; visibility is the board's (cardAudience: the owner and people who can see the board now).
import { and, between, eq, isNull, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { boards, cards, dueNotices, lists } from "./db/schema.ts";
import { cardAudience, publish } from "./events.ts";
import type { DueWhen } from "./events.ts";
import { isActive, prefsOf } from "./notify/prefs.ts";
import type { Prefs } from "./notify/prefs.ts";

const DAY = 86400e3;
// an overdue notice only within this many days of the due date, so an install's old overdue cards don't all notify the
// day this ships; three days also covers a weekend outside "Weekdays only"
export const OVERDUE_DAYS = 3;
const SWEEP_MAX = 5000;

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
// the calendar date in a time zone, YYYY-MM-DD (an unknown zone counts as UTC)
export function localDate(now: Date, tz: string) {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now); }
  catch { return now.toISOString().slice(0, 10); }
}
// today, tomorrow or overdue for this person, or nothing to say yet
export function dueWhen(due: string, today: string): DueWhen | null {
  const days = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
  return days === 1 ? "tomorrow" : days === 0 ? "today" : days < 0 && -days <= OVERDUE_DAYS ? "overdue" : null;
}

export async function sweepDueDates(db: DB, now: Date) {
  // a date the card no longer has (changed or removed): its notices go, so a later change back notifies again
  await db.delete(dueNotices).where(sql`not exists (select 1 from ${cards} where ${cards.id} = ${dueNotices.cardId} and ${cards.dueDate} = ${dueNotices.dueDate})`);
  // every zone is within a day of UTC: the window covers tomorrow anywhere and the overdue days anywhere
  const utc = now.toISOString().slice(0, 10);
  const rows = await db.select({ card: cards, board: boards }).from(cards)
    .innerJoin(boards, and(eq(boards.id, cards.boardId), eq(boards.workspaceId, cards.workspaceId)))
    .innerJoin(lists, eq(lists.id, cards.listId))
    .where(and(between(cards.dueDate, addDays(utc, -(OVERDUE_DAYS + 1)), addDays(utc, 2)), eq(cards.done, false), isNull(cards.archivedAt), isNull(cards.deletedAt),
      isNull(lists.archivedAt), isNull(lists.deletedAt), isNull(boards.archivedAt), isNull(boards.deletedAt)))
    .orderBy(cards.dueDate, cards.id).limit(SWEEP_MAX);
  const prefs = new Map<string, Prefs>();
  const prefsFor = async (u: string) => { let p = prefs.get(u); if (!p) { p = (await prefsOf(db, u)).prefs; prefs.set(u, p); } return p; };
  let sent = 0;
  for (const { card: k, board: b } of rows) {
    const due = k.dueDate as string;
    const want = new Map<DueWhen, string[]>();
    for (const u of await cardAudience(db, b, k)) {
      const p = await prefsFor(u), when = dueWhen(due, localDate(now, p.timeZone));
      if (when && isActive(p, now)) want.set(when, [...(want.get(when) ?? []), u]);
    }
    if (!want.size) continue;
    await db.transaction(async (tx) => {
      for (const [when, ids] of want) {
        const kind: "soon" | "overdue" = when === "overdue" ? "overdue" : "soon";
        const fresh = (await tx.insert(dueNotices).values(ids.map((userId) => ({ cardId: k.id, userId, workspaceId: k.workspaceId, kind, dueDate: due, createdAt: now }))).onConflictDoNothing().returning({ u: dueNotices.userId })).map((r) => r.u);
        if (!fresh.length) continue;
        await publish(tx, { type: "card.due", ws: k.workspaceId, actor: { type: "system", id: null }, cardId: k.id, payload: { when, due, userIds: fresh }, now });
        sent += fresh.length;
      }
    });
  }
  return { dueNotices: sent };
}
