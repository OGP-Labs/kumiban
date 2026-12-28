// SPDX-License-Identifier: FSL-1.1-MIT
// Each person's email, Slack and push settings (SPEC §6.4): the event × channel matrix and active hours.
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "../db/index.ts";
import type { NotifyChannel, NotifyEvent, NotifyMatrix } from "../db/schema.ts";
import { userNotificationPrefs, users } from "../db/schema.ts";

export const EVENTS: NotifyEvent[] = ["ask", "answer", "mention", "reminder", "comment", "chat", "assign", "moved", "due", "limit"];
// SPEC §6.4 defaults
export const DEFAULT_MATRIX: Record<NotifyEvent, { email: boolean; slack: boolean; push: boolean }> = {
  ask: { email: true, slack: true, push: true },
  answer: { email: false, slack: true, push: true },
  mention: { email: true, slack: true, push: true },
  reminder: { email: false, slack: true, push: true },
  // emails: comments on cards and decisions you own, and agents' chat replies while you're away
  comment: { email: true, slack: false, push: false },
  chat: { email: true, slack: true, push: true },
  // 1.12.0 (DECISIONS.md): a card made yours is direct work, on like questions; cards you are on moving list stay
  // in the bell unless you turn them on; due dates arrive like reminders (Slack only). 1.13.0:
  // your agent's spending limit is on for email and Slack (the agent has stopped; its owner should hear it)
  // 1.25.0: push copies the Slack column (SPEC §6.4)
  assign: { email: true, slack: true, push: true },
  moved: { email: false, slack: false, push: false },
  due: { email: false, slack: true, push: true },
  limit: { email: true, slack: true, push: true },
};
// timeZone is the person's zone (users.time_zone, set in Settings › Account; null = UTC): read here, never saved with the prefs
export interface Prefs { events: NotifyMatrix; activeFrom: number; activeTo: number; timeZone: string; weekdaysOnly: boolean }
export type PrefsRow = typeof userNotificationPrefs.$inferSelect;

const flag = z.boolean();
// 1.25.0: push is optional, so a client that doesn't send it keeps what the person saved (withSaved)
const pair = z.object({ email: flag, slack: flag, push: flag.optional() });
export const prefsInput = z.object({
  events: z.object({
    ask: pair, answer: pair, mention: pair, reminder: pair, comment: pair.default(DEFAULT_MATRIX.comment), chat: pair.default(DEFAULT_MATRIX.chat),
    // 1.12.0: optional, so a client that doesn't send them keeps what the person saved (withSaved)
    assign: pair.optional(), moved: pair.optional(), due: pair.optional(), limit: pair.optional(),
  }),
  activeFrom: z.number().int().min(0).max(23),
  activeTo: z.number().int().min(0).max(23),
  weekdaysOnly: z.boolean(),
});

// a saved settings write: rows the client left out keep the person's current value
export function withSaved(v: z.infer<typeof prefsInput>, cur: Prefs): Omit<Prefs, "timeZone"> {
  const ev = v.events;
  const events = { ...ev, assign: ev.assign ?? cur.events.assign, moved: ev.moved ?? cur.events.moved, due: ev.due ?? cur.events.due, limit: ev.limit ?? cur.events.limit };
  // a row without push keeps the saved push value (or the default)
  const out = Object.fromEntries(EVENTS.map((k) => { const x = events[k]; return [k, { email: x.email, slack: x.slack, push: x.push ?? cur.events[k].push ?? DEFAULT_MATRIX[k].push }]; })) as NotifyMatrix;
  return { ...v, events: out };
}
// rows saved before 1.25.0 have no push value (and a missing event takes the defaults): fill each from DEFAULT_MATRIX
const filled = (m: Partial<NotifyMatrix>): NotifyMatrix => Object.fromEntries(EVENTS.map((k) => [k, { ...DEFAULT_MATRIX[k], ...m[k] }])) as NotifyMatrix;

export async function prefsOf(db: DB, userId: string): Promise<{ row: PrefsRow | null; prefs: Prefs }> {
  const [r] = await db.select({ row: userNotificationPrefs, tz: users.timeZone }).from(users).leftJoin(userNotificationPrefs, eq(userNotificationPrefs.userId, users.id)).where(eq(users.id, userId));
  const row = r?.row ?? null, tz = r?.tz || "UTC";
  return { row, prefs: row ? { events: filled(row.events), activeFrom: row.activeFrom, activeTo: row.activeTo, timeZone: tz, weekdaysOnly: row.weekdaysOnly } : defaults(tz) };
}
export const defaults = (timeZone = "UTC"): Prefs => ({ events: structuredClone(DEFAULT_MATRIX), activeFrom: 9, activeTo: 18, timeZone, weekdaysOnly: false });
export const wants = (p: Prefs, ev: NotifyEvent, ch: NotifyChannel) => !!(p.events[ev]?.[ch] ?? (ch === "push" ? DEFAULT_MATRIX[ev]?.push : false));

// the local hour, minute and weekday in a time zone
const fmts = new Map<string, Intl.DateTimeFormat>(); // one formatter per zone: activeSince asks hundreds of times
export function localTime(now: Date, tz: string) {
  let parts: Record<string, string>;
  try {
    let f = fmts.get(tz);
    if (!f) { f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "numeric", minute: "numeric", hourCycle: "h23", weekday: "short" }); fmts.set(tz, f); }
    parts = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  } catch {
    parts = { hour: String(now.getUTCHours()), minute: String(now.getUTCMinutes()), weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][now.getUTCDay()] as string };
  }
  return { hour: Number(parts.hour), minute: Number(parts.minute), day: parts.weekday as string };
}

// inside active hours? from == to means all day; from > to wraps past midnight (e.g. 22 to 6)
export function isActive(p: Pick<Prefs, "activeFrom" | "activeTo" | "timeZone" | "weekdaysOnly">, now: Date) {
  const { hour, minute, day } = localTime(now, p.timeZone);
  if (p.weekdaysOnly && (day === "Sat" || day === "Sun")) return false;
  const h = hour + minute / 60, from = p.activeFrom, to = p.activeTo;
  if (from === to) return true;
  return from < to ? h >= from && h < to : h >= from || h < to;
}

// when the current active hours started (`start`) and when the ones before ended (`since`,
// null if none in 8 days), or null outside active hours or when they never end (all day, every day). Active hours start
// on whole local hours and zones are offset by quarter hours, so 15-minute steps find both exactly.
const STEP = 15 * 60e3, STEPS = 8 * 24 * 4;
export function activeSince(p: Pick<Prefs, "activeFrom" | "activeTo" | "timeZone" | "weekdaysOnly">, now: Date): { start: Date; since: Date | null } | null {
  if (!isActive(p, now)) return null;
  let t = Math.floor(now.getTime() / STEP) * STEP, i = 0;
  while (i < STEPS && isActive(p, new Date(t - STEP))) { t -= STEP; i++; }
  if (i >= STEPS) return null;
  let e = t - STEP, j = 0;
  while (j < STEPS && !isActive(p, new Date(e - STEP))) { e -= STEP; j++; }
  return { start: new Date(t), since: j < STEPS ? new Date(e) : null };
}
