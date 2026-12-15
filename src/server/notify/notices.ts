// SPDX-License-Identifier: FSL-1.1-MIT
// Email and Slack for the 1.12.0 notices: a card made yours (assign), a card you're on moving list (moved), a due
// date tomorrow or passed (due) and your agent hitting its spending limit (limit). deliverFor (deliver.ts) decides each
// row as for every other type (settings, active hours, away from the app, read, visibility); this file groups what is
// due into one email and one Slack DM per kind and workspace:
// - moved waits for a burst to end: nothing goes while the newest pending move is under 2 minutes old (at most 15
//   minutes in all), and a card that moved several times shows once, at its latest list;
// - due skips a card that is done, archived or deleted by the time it would go out.
import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import type { NotifyEvent } from "../db/schema.ts";
import { cards } from "../db/schema.ts";
import { wsLink } from "../addresses.ts";
import type { NoticeEmail, NoticeLine } from "../email/notifications.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type NoticeEvent = "assign" | "moved" | "due" | "limit";
export const NOTICE_EMAIL: Record<NoticeEvent, NoticeEmail> = { assign: "card-assigned", moved: "card-moved", due: "card-due", limit: "agent-limit" };
export const isNotice = (ev: NotifyEvent | null): ev is NoticeEvent => !!ev && ev in NOTICE_EMAIL;
const MIN = 60e3;
export const MOVE_QUIET_MS = 2 * MIN, MOVE_HOLD_MAX_MS = 15 * MIN;

// what deliver.ts knows about one row (its Ctx, narrowed to what a notice needs)
export interface NoticeRow {
  r: { id: string; text: string; createdAt: Date; cardId: string | null; workspaceId: string };
  x: { ws: string; workspace: string; minimal: boolean; actor: { name: string; slug: string | null }; card: { ref: string; title: string; url: string } | null };
  ev: NotifyEvent;
}
export interface NoticeGroup { ev: NoticeEvent; workspace: string; minimal: boolean; headline: string; url: string; items: NoticeLine[]; ids: string[] }

// rows not to send at all (a due date on a card done, archived or deleted since)
export async function staleNotices(db: DB | Tx, list: NoticeRow[]): Promise<Set<string>> {
  const ids = [...new Set(list.filter((e) => e.ev === "due" && e.r.cardId).map((e) => e.r.cardId as string))];
  if (!ids.length) return new Set();
  const gone = new Set((await db.select({ id: cards.id }).from(cards).where(and(inArray(cards.id, ids), or(eq(cards.done, true), isNotNull(cards.archivedAt), isNotNull(cards.deletedAt))))).map((k) => k.id));
  return new Set(list.filter((e) => e.ev === "due" && e.r.cardId && gone.has(e.r.cardId)).map((e) => e.r.id));
}

// the groups to send now; moved rows wait while their burst goes on
export function noticeGroups<T extends NoticeRow>(appUrl: string, list: T[], now: Date): (NoticeGroup & { rows: T[] })[] {
  const moves = list.filter((e) => e.ev === "moved");
  const newest = Math.max(0, ...moves.map((e) => e.r.createdAt.getTime())), oldest = Math.min(Infinity, ...moves.map((e) => e.r.createdAt.getTime()));
  const holdMoves = moves.length > 0 && now.getTime() - newest < MOVE_QUIET_MS && now.getTime() - oldest < MOVE_HOLD_MAX_MS;
  const by = new Map<string, T[]>();
  for (const e of list) {
    if (!isNotice(e.ev) || (e.ev === "moved" && holdMoves)) continue;
    const k = `${e.ev}:${e.r.workspaceId}`;
    by.set(k, [...(by.get(k) ?? []), e]);
  }
  const out: (NoticeGroup & { rows: T[] })[] = [];
  for (const rows of by.values()) {
    const first = rows[0] as T, ev = first.ev as NoticeEvent, x = first.x;
    // one line per card for moves (the latest), one per row otherwise
    const shown = ev === "moved" ? [...new Map(rows.map((e) => [e.r.cardId ?? e.r.id, e])).values()] : rows;
    const items = shown.map((e) => line(appUrl, ev, e));
    const one = shown.length === 1;
    const minimal = rows.some((e) => e.x.minimal);
    const headline = one ? (minimal && ev === "moved" ? movedShort(first) : (items[0] as NoticeLine).text) : HEADLINE[ev](shown.length);
    // several agents: the email's and DM's Open Agents (SPEC §11i item 9)
    out.push({ ev, workspace: x.workspace, minimal, headline, url: one ? (items[0] as NoticeLine).url : wsLink(appUrl, x.ws, ev === "limit" ? "agents" : undefined), items, ids: rows.map((e) => e.r.id), rows });
  }
  return out;
}
const HEADLINE: Record<NoticeEvent, (n: number) => string> = {
  assign: (n) => `${n} cards assigned to you`,
  moved: (n) => `${n} cards you’re on moved`,
  due: (n) => `${n} cards are due soon or overdue`,
  limit: (n) => `${n} agents hit their spending limit`, // SPEC §11i item 9; the agent-limit-several sample
};
// "Ana Ruiz moved PAY-1" (minimal content names no list)
const movedShort = (e: NoticeRow) => (e.x.card ? `${e.x.actor.name} moved ${e.x.card.ref}` : e.r.text.replace(/ to .*$/, ""));
function line(appUrl: string, ev: NoticeEvent, e: NoticeRow): NoticeLine {
  if (ev === "limit") return { text: e.r.text, title: "", url: e.x.actor.slug ? wsLink(appUrl, e.x.ws, `agents/${e.x.actor.slug}`) : wsLink(appUrl, e.x.ws, "agents") };
  // a due row's text ends with ": <card title>"; the line keeps the title apart (minimal content leaves it out)
  const text = ev === "due" ? e.r.text.replace(/: .*$/, "") : e.r.text;
  return { text, title: e.x.card?.title ?? "", url: e.x.card?.url ?? wsLink(appUrl, e.x.ws) };
}
