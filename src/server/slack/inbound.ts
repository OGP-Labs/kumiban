// SPDX-License-Identifier: FSL-1.1-MIT
// Two-way Slack DMs (1.12.0): who a Slack user is in Kumiban, and the replies to what people type in their DM
// with the Kumiban app. Plain keyword matching, no AI model: "help", "decisions" ("waiting", "what's waiting on me"),
// "my cards", "mentions" and "unread". Every list holds only what that person can see (visibleBoards, canSee), in one
// workspace: the one their Slack link was made from, else the first they joined. At most 10 items, then "…and N more".
// Everything people or agents wrote is escaped (mx), so it can't become a link, a mention or @channel.
//
// The events route (src/server/routes/slack-inbound.ts) stores each DM as a slack_inbound row and answers Slack at
// once; the slack-inbound job (src/server/handlers.ts) claims rows here and replies, under every JOBS_DRIVER.
import { and, asc, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import type { Env } from "../env.ts";
import type { Role } from "../db/schema.ts";
import { boards, cards, decisions, notifications, slackInbound, slackInstallations, slackLinks, users, workspaceMembers, workspaces } from "../db/schema.ts";
import type { SlackApi, SlackMessage } from "../notify/slack.ts";
import { mx, open } from "../notify/slack.ts";
import { visibleBoards } from "../routes/boards.ts";
import { decisionStats, decisionsOn } from "../decisions.ts";
import { visibility, minimalIn } from "../notify/deliver.ts";
import { cardLink, chatLink, decisionLink, wsLink } from "../addresses.ts";
import { PgRateLimiter } from "../ratelimit.ts";
import { safeError } from "../observe.ts";
import { secretMessage } from "../secret-scan.ts";

export const MAX_ITEMS = 10;
export const MAX_TEXT = 4000; // longer DMs are cut before they are stored; commands are a few words
// replies per person (or per unlinked Slack user): beyond this, messages get no reply until the window ends
export const REPLY_LIMIT = { n: 20, windowMs: 10 * 60e3 };
const KEEP_MS = 86400e3; // event ids are kept a day: Slack retries within the hour

/* ---------- who is this Slack user ---------- */
export interface Linked { userId: string; name: string; deletedAt: Date | null; linkWorkspaceId: string | null; slackUserId: string; botToken: string }
// the Kumiban people linked to this Slack user in this Slack workspace (normally one; two accounts can link the same
// Slack user). Without the Slack app on this server, or a token that no longer opens, nobody.
export async function linkedPeople(db: DB, env: Pick<Env, "slack">, teamId: string, slackUserId: string): Promise<Linked[]> {
  if (!env.slack) return [];
  const rows = await db.select({ userId: slackLinks.userId, name: users.name, deletedAt: users.deletedAt, ws: slackLinks.workspaceId, enc: slackInstallations.botTokenEnc })
    .from(slackLinks).innerJoin(slackInstallations, eq(slackInstallations.id, slackLinks.installationId)).innerJoin(users, eq(users.id, slackLinks.userId))
    .where(and(eq(slackInstallations.teamId, teamId), eq(slackLinks.slackUserId, slackUserId)));
  const key = env.slack.tokenKey;
  return rows.flatMap((r) => { try { return [{ userId: r.userId, name: r.name, deletedAt: r.deletedAt, linkWorkspaceId: r.ws, slackUserId, botToken: open(key, r.enc) }]; } catch { return []; } });
}
// the bot token of a Slack workspace, to reply to someone who isn't linked
export async function teamToken(db: DB, env: Pick<Env, "slack">, teamId: string): Promise<string | null> {
  if (!env.slack) return null;
  const [r] = await db.select({ enc: slackInstallations.botTokenEnc }).from(slackInstallations).where(eq(slackInstallations.teamId, teamId));
  if (!r) return null;
  try { return open(env.slack.tokenKey, r.enc); } catch { return null; }
}
// the workspace a DM is answered from: the link's, while the person is still a member there; else the first they joined
export async function workspaceFor(db: DB, userId: string, linkWorkspaceId: string | null) {
  const rows = await db.select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug, role: workspaceMembers.role }).from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId)).where(eq(workspaceMembers.userId, userId)).orderBy(asc(workspaceMembers.createdAt), asc(workspaces.id));
  return rows.find((w) => w.id === linkWorkspaceId) ?? rows[0] ?? null;
}

/* ---------- secrets (1.23.7) ---------- */
// A DM that looks like it holds a secret is stored as this marker (the kind only, never the text) and answered with
// secretMessage. Slack escapes "<" in what people type (as &lt;), so a DM's own text can never start with it.
const SECRET_MARK = "<secret:";
export const secretMarker = (kind: string) => `${SECRET_MARK}${kind}>`;
export const secretKind = (text: string) => (text.startsWith(SECRET_MARK) && text.endsWith(">") ? text.slice(SECRET_MARK.length, -1) : null);
export const secretReply = (kind: string): SlackMessage => msg(mx(secretMessage(kind)));

/* ---------- commands ---------- */
export type Command = "help" | "decisions" | "cards" | "mentions" | "unread";
// the first command word wins; anything else gets the help reply
export function parseCommand(text: string): Command {
  const t = ` ${text.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
  if (/ (decisions?|waiting|questions?|whats waiting) /.test(t)) return "decisions";
  if (/ (my )?cards? /.test(t)) return "cards";
  if (/ (mentions?|mentioned|replies) /.test(t)) return "mentions";
  if (/ (unread|notifications?|inbox) /.test(t)) return "unread";
  return "help";
}

// mrkdwn: escaped text, and a link whose label can't close it early
const label = (s: string) => mx(s.replace(/\s+/g, " ").trim()).replace(/\|/g, "¦");
const link = (url: string, text: string) => `<${url}|${label(text)}>`;
const msg = (text: string): SlackMessage => ({ text, blocks: [{ type: "section", text: { type: "mrkdwn", text } }] });
const more = (n: number, url: string) => (n > 0 ? [link(url, `…and ${n} more in Kumiban`)] : []);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

type Ws = { id: string; name: string; slug: string; role: Role };
export function helpReply(ws: Pick<Ws, "name"> | null): SlackMessage {
  return msg([
    "Ask me:",
    "• *decisions*: what’s waiting on you",
    "• *my cards*: cards you own",
    "• *mentions*: unread mentions and replies",
    "• *unread*: everything unread",
    ws ? `Answers come from ${mx(ws.name)} and only show what you can see there.` : "Answers only show what you can see in Kumiban.",
  ].join("\n"));
}
export const connectReply = (appUrl: string): SlackMessage =>
  msg(`Connect Slack in Kumiban first, then ask me again: ${link(`${appUrl}/settings/notifications`, "Notification settings")}`);
export const ambiguousReply = (appUrl: string): SlackMessage =>
  msg(`This Slack account is connected to more than one Kumiban account. Disconnect Slack from the one you don’t use here: ${link(`${appUrl}/settings/notifications`, "Notification settings")}`);
export const noWorkspaceReply = (): SlackMessage => msg("You aren’t in a Kumiban workspace any more, so there’s nothing to show.");

// what the person asked, answered from one workspace and only from boards they can see
export async function replyFor(db: DB, appUrl: string, userId: string, ws: Ws, cmd: Command): Promise<SlackMessage> {
  if (cmd === "help") return helpReply(ws);
  const minimal = (await minimalIn(db, userId, [ws.id])).get(ws.id) ?? false;
  const visible = await visibleBoards(db, ws.id, { userId, role: ws.role });
  const boardIds = visible.map((b) => b.id), boardOf = new Map(visible.map((b) => [b.id, b]));
  const where = mx(ws.name);
  if (cmd === "decisions") {
    const f = { status: "open" as const, waitingOn: "me" };
    const [{ rows }, stats] = await Promise.all([decisionsOn(db, ws.id, boardIds, userId, f, { limit: MAX_ITEMS, sort: "waiting" }), decisionStats(db, ws.id, boardIds, userId, f)]);
    if (!rows.length) return msg(`Nothing is waiting on you in ${where}.`);
    const lines = rows.map((r) => {
      const b = boardOf.get(r.dec.boardId ?? ""), ref = r.card && b ? `${b.prefix}-${r.card.number}` : null, num = r.dec.number ? `D-${r.dec.number}` : "";
      const url = decisionLink(appUrl, ws.slug, r.dec);
      return minimal ? `• ${link(url, [num, ref ? `on ${ref}` : ""].filter(Boolean).join(" ") || "A decision")}` : `• ${link(url, r.dec.title)}${[num, b?.name].filter(Boolean).length ? `  ${mx([num, b?.name].filter(Boolean).join(" · "))}` : ""}`;
    });
    const head = `*${stats.total} ${plural(stats.total, "decision is", "decisions are")} waiting on you* in ${where}`;
    return msg([head, ...lines, ...more(stats.total - rows.length, wsLink(appUrl, ws.slug, "decisions"))].join("\n"));
  }
  if (cmd === "cards") {
    const mine = and(eq(cards.workspaceId, ws.id), eq(cards.ownerId, userId), boardIds.length ? inArray(cards.boardId, boardIds) : sql`false`, eq(cards.done, false), isNull(cards.archivedAt), isNull(cards.deletedAt));
    const [rows, [n]] = await Promise.all([
      db.select({ number: cards.number, title: cards.title, boardId: cards.boardId }).from(cards).where(mine).orderBy(desc(cards.updatedAt), asc(cards.id)).limit(MAX_ITEMS),
      db.select({ n: sql<number>`count(*)::int` }).from(cards).where(mine),
    ]);
    if (!rows.length) return msg(`You don’t own any open cards in ${where}.`);
    const total = n?.n ?? rows.length;
    const lines = rows.map((k) => {
      const b = boardOf.get(k.boardId) as (typeof visible)[number], ref = `${b.prefix}-${k.number}`, url = cardLink(appUrl, ws.slug, b, k.number);
      return minimal ? `• ${link(url, ref)}` : `• ${link(url, `${ref} ${k.title}`)}  ${mx(b.name)}`;
    });
    return msg([`*Your open cards* in ${where} (${total})`, ...lines, ...more(total - rows.length, wsLink(appUrl, ws.slug))].join("\n"));
  }
  // mentions and replies, or everything unread: the bell's rows, rechecked against what the person can see now
  const types = cmd === "mentions" ? ["mention", "reply"] as const : null;
  const rows = await db.select({ n: notifications, dec: { number: decisions.number, boardId: decisions.boardId }, card: { number: cards.number, boardId: cards.boardId } }).from(notifications)
    .leftJoin(decisions, and(eq(decisions.id, notifications.decisionId), eq(decisions.workspaceId, ws.id)))
    .leftJoin(cards, and(eq(cards.id, notifications.cardId), eq(cards.workspaceId, ws.id), isNull(cards.deletedAt)))
    .where(and(eq(notifications.workspaceId, ws.id), eq(notifications.userId, userId), isNull(notifications.readAt), types ? inArray(notifications.type, [...types]) : undefined))
    .orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(500);
  const sees = visibility(db, userId), shown: typeof rows = [];
  for (const r of rows) {
    if (types && r.n.type === "reply" && r.n.agentId && !r.n.decisionId && !r.n.cardId) continue; // a chat reply isn't a mention
    if (r.n.decisionId && !r.dec) continue;
    if (r.n.cardId && !r.card) continue;
    const boardId = r.dec?.boardId ?? r.card?.boardId ?? null;
    if (boardId && (!boardOf.has(boardId) || !(await sees(ws.id, boardId)))) continue;
    shown.push(r);
  }
  const what = cmd === "mentions" ? "unread mentions or replies" : "unread notifications";
  if (!shown.length) return msg(`No ${what} in ${where}.`);
  const lines = shown.slice(0, MAX_ITEMS).map(({ n: x, dec, card }) => {
    const b = boardOf.get(dec?.boardId ?? card?.boardId ?? "");
    const url = dec && x.decisionId ? decisionLink(appUrl, ws.slug, dec) : card && b ? cardLink(appUrl, ws.slug, b, card.number) : x.agentId ? chatLink(appUrl, ws.slug) : wsLink(appUrl, ws.slug);
    const ref = card && b ? `${b.prefix}-${card.number}` : dec?.number ? `D-${dec.number}` : x.agentId ? "Chat" : "Kumiban";
    return `• ${link(url, minimal ? ref : x.text)}`;
  });
  const head = cmd === "mentions" ? `*Unread mentions and replies* in ${where} (${shown.length})` : `*Unread* in ${where} (${shown.length})`;
  return msg([head, ...lines, ...more(shown.length - MAX_ITEMS, wsLink(appUrl, ws.slug))].join("\n"));
}

/* ---------- the job: reply to stored DMs ---------- */
export interface InboundDeps { db: DB; env: Pick<Env, "slack" | "appUrl">; slack: SlackApi | null | undefined }
// claims pending rows (FOR UPDATE SKIP LOCKED, so two processes never reply twice), clears their text, replies.
// id: just that row (an Inngest event); none: everything pending. A failed reply is logged, not retried.
export async function runSlackInbound(d: InboundDeps, now: Date, id?: string) {
  const due = await d.db.transaction(async (tx) => {
    const rows = await tx.select().from(slackInbound).where(and(isNull(slackInbound.doneAt), id ? eq(slackInbound.eventId, id) : undefined)).orderBy(asc(slackInbound.createdAt)).limit(50).for("update", { skipLocked: true });
    if (rows.length) await tx.update(slackInbound).set({ doneAt: now, text: "" }).where(inArray(slackInbound.eventId, rows.map((r) => r.eventId)));
    return rows;
  });
  let replies = 0, limited = 0;
  const limiter = new PgRateLimiter(d.db, () => now.getTime());
  for (const r of due) {
    try {
      const out = await replyTo(d, r.teamId, r.slackUserId, r.text, limiter);
      if (out === "limited") limited++;
      else if (out === "sent") replies++;
    } catch (e) { console.error(JSON.stringify({ level: "error", msg: "slack dm reply failed", error: safeError(e) })); }
  }
  const pruned = (await d.db.delete(slackInbound).where(lt(slackInbound.createdAt, new Date(now.getTime() - KEEP_MS))).returning({ id: slackInbound.eventId })).length;
  return { replies, limited, pruned };
}

async function replyTo(d: InboundDeps, teamId: string, slackUserId: string, text: string, limiter: PgRateLimiter): Promise<"sent" | "limited" | "skipped"> {
  if (!d.slack || !d.env.slack) return "skipped";
  const people = (await linkedPeople(d.db, d.env, teamId, slackUserId)).filter((p) => !p.deletedAt);
  const key = people.length === 1 ? `slackdm:${(people[0] as Linked).userId}` : `slackdm:${teamId}:${slackUserId}`;
  if (!(await limiter.take(key, REPLY_LIMIT.n, REPLY_LIMIT.windowMs))) return "limited";
  const token = people[0]?.botToken ?? (await teamToken(d.db, d.env, teamId));
  if (!token) return "skipped";
  let reply: SlackMessage;
  const kind = secretKind(text);
  if (kind) reply = secretReply(kind);
  else if (!people.length) reply = connectReply(d.env.appUrl);
  else if (people.length > 1) reply = ambiguousReply(d.env.appUrl);
  else {
    const p = people[0] as Linked, ws = await workspaceFor(d.db, p.userId, p.linkWorkspaceId);
    reply = ws ? await replyFor(d.db, d.env.appUrl, p.userId, ws, parseCommand(text)) : noWorkspaceReply();
  }
  await d.slack.postDm(token, slackUserId, reply);
  return "sent";
}
