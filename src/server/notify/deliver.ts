// SPDX-License-Identifier: FSL-1.1-MIT
// Email and Slack delivery (SPEC §6.4, "Emails", "Slack"). In-app notifications are the source: every row starts with
// email_at and slack_at null, and a sweep (every 30 s inside the server, src/server/notify/runner.ts) decides each one:
// sent, held (outside active hours, still active in the app, inside a batching window) or skipped (setting off, Slack
// not connected, address not verified, already read, decision no longer open, a comment, mention or reply by the person's own agent). Rows are claimed with
// FOR UPDATE SKIP LOCKED, so two server processes never send the same notification.
//   Email: one per question and per answer; mentions and replies grouped (the first goes out, later ones within 5 min
//   wait and go together); only after 10 min away from the app. Slack: questions within 2 min of the last question DM
//   become one numbered message; answers and mentions one by one. Reminders: hourly, see sendReminders.
//   Push (1.25.0, src/server/notify/push.ts): push_at, the same rules as Slack; one push per row, what was held outside
//   active hours as one summary push per workspace, nothing while the person has Kumiban in front of them.
import { cardLink, chatLink, decisionLink, wsLink } from "../addresses.ts";
import { uniqueSlugs } from "../../shared/slug.ts";
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, max, or, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import type { Deps } from "../http.ts";
import type { NotifyEvent } from "../db/schema.ts";
import { asBoardProposal, agentSessions, agents, attachments, boards, cards, decisionMessages, decisionReminders, dmMessages, decisions, notifications, sessions, slackInstallations, slackLinks, unsubscribeTokens, userNotificationPrefs, users, workspaceMembers, workspaces } from "../db/schema.ts";
import { newToken, hashToken } from "../auth/tokens.ts";
import { TAKEOVER_TEXT, boardAccess, lastEventBy, optionLabel, projectNames, sessionLabel } from "../decisions.ts";
import { canSee } from "../access.ts";
import { agoMs } from "../../shared/ago.ts";
import { boardProposedEmail, decisionAnsweredEmail, decisionWaitingEmail, mentionEmail, reminderEmail, unpickedEmail } from "../email/notifications.ts";
import type { BoardProposalData } from "../email/notifications.ts";
import { expiresAt } from "../proposals.ts";
import { chatRepliesGroupedEmail, chatReplyEmail, commentEmail, commentsGroupedEmail } from "../email/account.ts";
import type { CommentGroup } from "../email/account.ts";
import type { MentionItem } from "../email/notifications.ts";
import { noticeEmail, summaryEmail } from "../email/notifications.ts";
import type { SummaryData } from "../email/notifications.ts";
import type { Prefs } from "./prefs.ts";
import { activeSince, isActive, prefsOf, wants } from "./prefs.ts";
import type { AskItem, SlackMessage } from "./slack.ts";
import { answerPost, boardProposalPost, chatReplyPost, commentPost, mentionPost, minimalAnswer, minimalChatReply, minimalComment, minimalMention, minimalQuestionOne, minimalQuestionSeveral, minimalReminder, minimalNoticePost, minimalUnpicked, limitPost, noticePost, open, questionOne, questionSeveral, reminderPost, takeoverPost, unpickedPost } from "./slack.ts";
import { safeError } from "../observe.ts";
import type { PushPayload } from "./push.ts";
import { enabledSubs, presentNow, pushTo } from "./push.ts";
import type { PushFacts } from "./push-format.ts";
import { pushFormat, summaryLine } from "./push-format.ts";
import { NOTICE_EMAIL, isNotice, noticeGroups, staleNotices } from "./notices.ts";

type D = Pick<Deps, "db" | "env" | "mailer" | "slack" | "push">;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Row = typeof notifications.$inferSelect;
const MIN = 60e3, HOUR = 60 * MIN;
export const AWAY_MS = 10 * MIN, MENTION_GROUP_MS = 5 * MIN, ASK_GROUP_MS = 2 * MIN, REMIND_AFTER_MS = HOUR, REMIND_SECOND_MS = 3 * HOUR, REMIND_DAILY_MS = 24 * HOUR;

// a reply with neither a decision nor a card is an agent's chat reply (src/server/chat.ts): its own setting and email
// unpicked follows Answers for a decision and Chat replies for a chat
// 1.12.0: assign (made owner of, or added to, a card), card_moved, due and limit have their own rows
export const eventOf = (t: Row["type"], r?: Pick<Row, "agentId" | "decisionId" | "cardId">): NotifyEvent | null =>
  t === "assign" ? "assign" : t === "card_moved" ? "moved" : t === "due" ? "due" : t === "limit" ? "limit" : t === "unpicked" ? (r?.decisionId ? "answer" : "chat") : t === "ask" ? "ask" : t === "answer" ? "answer" : t === "comment" ? "comment" : t === "reply" && r?.agentId && !r.decisionId && !r.cardId ? "chat" : t === "mention" || t === "reply" ? "mention" : null;
export const CHAT_EMAIL_MS = 10 * MIN; // chat-reply: one email per conversation per 10 minutes
// the one time wording (src/shared/ago.ts): "just now", "14 min ago", "3 h ago", then a date
export const ago = (ms: number, now?: Date) => agoMs(ms, now ? new Date(now.getTime() - ms) : undefined);
export const waited = (ms: number) => (ms < HOUR ? `${Math.max(1, Math.floor(ms / MIN))} min` : `${Math.floor(ms / HOUR)} h`);
const clock = (at: Date, tz: string) => { try { return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at); } catch { return at.toISOString().slice(11, 16); } };

// a person's Slack DM target, when the app is configured and they connected it
async function slackTarget(d: D, userId: string) {
  if (!d.slack || !d.env.slack) return null;
  const [r] = await d.db.select({ slackUserId: slackLinks.slackUserId, enc: slackInstallations.botTokenEnc }).from(slackLinks).innerJoin(slackInstallations, eq(slackInstallations.id, slackLinks.installationId)).where(eq(slackLinks.userId, userId));
  if (!r) return null;
  try { return { slackUserId: r.slackUserId, token: open(d.env.slack.tokenKey, r.enc) }; } catch { return null; }
}
export async function lastSeen(db: DB | Tx, userId: string) {
  const [r] = await db.select({ at: max(sessions.lastSeenAt) }).from(sessions).where(eq(sessions.userId, userId));
  return r?.at ?? null;
}
async function unsubscribeUrl(db: DB | Tx, appUrl: string, userId: string, event: NotifyEvent, now: Date) {
  const token = newToken(24);
  await db.insert(unsubscribeTokens).values({ userId, event, tokenHash: hashToken(token), createdAt: now });
  return `${appUrl}/unsubscribe/${token}`;
}
const savePrefs = async (db: DB | Tx, userId: string, p: Prefs, set: Partial<typeof userNotificationPrefs.$inferInsert>) => {
  const { timeZone: _zone, ...row } = p; // the zone lives on the person (users.time_zone)
  await db.insert(userNotificationPrefs).values({ userId, ...row, ...set }).onConflictDoUpdate({ target: userNotificationPrefs.userId, set });
};

// can this person still see the board? Checked again at send time: access may have changed since the notification
export function visibility(db: DB | Tx, userId: string) {
  const memo = new Map<string, Promise<boolean>>();
  return (ws: string, boardId: string | null | undefined) => {
    if (!boardId) return Promise.resolve(true);
    const k = `${ws}:${boardId}`;
    let p = memo.get(k);
    if (!p) {
      p = (async () => {
        const [m] = await db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, ws), eq(workspaceMembers.userId, userId)));
        const [b] = await db.select({ id: boards.id, visibility: boards.visibility }).from(boards).where(and(eq(boards.id, boardId), eq(boards.workspaceId, ws), isNull(boards.deletedAt)));
        return !!m && !!b && canSee(await boardAccess(db, b), { userId, role: m.role });
      })();
      memo.set(k, p);
    }
    return p;
  };
}
// Minimal email content: on for a workspace when an owner or admin turned it on for everyone there,
// or when this person turned it on for themselves there. Emails and Slack DMs about that workspace then carry no content.
export async function minimalIn(db: DB | Tx, userId: string, wsIds: string[]): Promise<Map<string, boolean>> {
  const ids = [...new Set(wsIds)];
  if (!ids.length) return new Map();
  const rows = await db.select({ id: workspaces.id, all: workspaces.minimalEmail, me: workspaceMembers.minimalEmail }).from(workspaces)
    .leftJoin(workspaceMembers, and(eq(workspaceMembers.workspaceId, workspaces.id), eq(workspaceMembers.userId, userId))).where(inArray(workspaces.id, ids));
  return new Map(rows.map((r) => [r.id, r.all || !!r.me]));
}

// Slack errors that won't fix themselves: stop retrying those DMs
const PERMANENT = /token_revoked|account_inactive|invalid_auth|not_authed|user_not_found|channel_not_found|cannot_dm_bot|user_disabled/;

/* ---------- what a notification is about ---------- */
async function context(db: DB | Tx, appUrl: string, rows: Row[], userId: string) {
  const wsIds = [...new Set(rows.map((r) => r.workspaceId))];
  const wss = await db.select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug }).from(workspaces).where(inArray(workspaces.id, wsIds));
  // links name the workspace by its short name (/w/<ws>/…)
  const slugOf = (ws: string) => wss.find((x) => x.id === ws)?.slug ?? ws;
  const decIds = [...new Set(rows.map((r) => r.decisionId).filter((x): x is string => !!x))];
  const decs = (decIds.length ? await db.select().from(decisions).where(inArray(decisions.id, decIds)) : []).map((x) => ({ ...x, ws: slugOf(x.workspaceId) }));
  const cardIds = [...new Set([...rows.map((r) => r.cardId), ...decs.map((x) => x.cardId)].filter((x): x is string => !!x))];
  const cs = cardIds.length ? await db.select({ id: cards.id, number: cards.number, title: cards.title, boardId: cards.boardId, workspaceId: cards.workspaceId }).from(cards).where(inArray(cards.id, cardIds)) : [];
  const boardIds = [...new Set([...cs.map((x) => x.boardId), ...decs.map((x) => x.boardId)].filter((x): x is string => !!x))];
  const bs = boardIds.length ? await db.select({ id: boards.id, name: boards.name, prefix: boards.prefix, workspaceId: boards.workspaceId }).from(boards).where(inArray(boards.id, boardIds)) : [];
  const minimal = await minimalIn(db, userId, wsIds);
  const agentIds = [...new Set([...rows.filter((r) => r.actorType === "agent").map((r) => r.actorId), ...decs.filter((x) => x.fromType === "agent").map((x) => x.fromId)].filter((x): x is string => !!x))];
  const userIds = [...new Set([...rows.filter((r) => r.actorType === "user").map((r) => r.actorId), ...decs.filter((x) => x.fromType === "user").map((x) => x.fromId), ...decs.map((x) => x.answeredById)].filter((x): x is string => !!x))];
  const [as, us] = await Promise.all([
    agentIds.length ? db.select({ id: agents.id, name: agents.name, initials: agents.initials, workspaceId: agents.workspaceId, ownerId: agents.ownerId }).from(agents).where(inArray(agents.id, agentIds)) : Promise.resolve([]),
    userIds.length ? db.select({ id: users.id, name: users.name, initials: users.initials }).from(users).where(inArray(users.id, userIds)) : Promise.resolve([]),
  ]);
  // agent slugs for chat links (/app/chat/<slug>), numbered per workspace like the app does
  const slugs = new Map<string, string>();
  for (const w of new Set(as.map((a) => a.workspaceId))) for (const [k, v] of uniqueSlugs(await db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.workspaceId, w), isNull(agents.removedAt))).orderBy(agents.createdAt, agents.id), "agent")) slugs.set(k, v);
  const who = (type: string | null, id: string | null, ws: string) => {
    if (type === "agent") { const a = as.find((x) => x.id === id && x.workspaceId === ws); return { name: a?.name ?? "An agent", initials: a?.initials ?? "AG", slug: a ? slugs.get(a.id) ?? null : null }; }
    const u = us.find((x) => x.id === id); return { name: u?.name ?? (type === "system" ? "Kumiban" : "Someone"), initials: u?.initials ?? "?", slug: null as string | null };
  };
  const cardOf = (id: string | null, ws: string) => {
    const k = cs.find((x) => x.id === id && x.workspaceId === ws), b = k && bs.find((x) => x.id === k.boardId);
    return k && b ? { id: k.id, boardId: k.boardId, ref: `${b.prefix}-${k.number}`, title: k.title, url: cardLink(appUrl, slugOf(ws), b, k.number) } : null;
  };
  return {
    of(r: Row) {
      const dec = decs.find((x) => x.id === r.decisionId && x.workspaceId === r.workspaceId) ?? null;
      const card = cardOf(r.cardId ?? dec?.cardId ?? null, r.workspaceId);
      const boardId = dec?.boardId ?? cs.find((x) => x.id === card?.id)?.boardId;
      const board = bs.find((x) => x.id === boardId && x.workspaceId === r.workspaceId)?.name ?? "";
      return { dec, card, board, ws: slugOf(r.workspaceId), workspace: wss.find((x) => x.id === r.workspaceId)?.name ?? "Kumiban", minimal: minimal.get(r.workspaceId) ?? false, actor: who(r.actorType, r.actorId, r.workspaceId), asker: dec ? who(dec.fromType, dec.fromId, r.workspaceId) : null, answerer: dec?.answeredById ? who("user", dec.answeredById, r.workspaceId) : null,
        // 1.6.3: written by this person's own agent
        byOwnAgent: r.actorType === "agent" && as.some((a) => a.id === r.actorId && a.workspaceId === r.workspaceId && a.ownerId === userId),
        // 1.15.7: the decision was asked by this person's own agent
        askedByOwnAgent: dec?.fromType === "agent" && as.some((a) => a.id === dec.fromId && a.workspaceId === r.workspaceId && a.ownerId === userId) };
    },
  };
}
type Ctx = ReturnType<Awaited<ReturnType<typeof context>>["of"]>;
// a board proposal from your own agent: email board-proposed, Slack board-proposal; both link to the
// proposal in the chat with that agent
const isProposal = (x: Ctx) => x.dec?.kind === "board";
const day = (at: Date, tz: string) => { try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(at); } catch { return at.toISOString().slice(0, 10); } };
export function proposalData(appUrl: string, x: Ctx, tz: string): BoardProposalData {
  const dec = x.dec as NonNullable<Ctx["dec"]>, p = asBoardProposal(dec.proposal);
  return { agent: x.asker?.name ?? x.actor.name, initials: x.asker?.initials ?? x.actor.initials, name: p?.name ?? dec.title, prefix: p?.prefix ?? "", lists: p?.lists ?? [], repo: p?.repo ?? null, reason: p?.reason ?? null,
    chatUrl: chatLink(appUrl, x.ws, x.asker?.slug ?? ""), time: clock(dec.createdAt, tz), expires: day(expiresAt(dec), tz) };
}
const decisionUrl = (appUrl: string, dec: { id: string; number: number | null; ws: string }) => decisionLink(appUrl, dec.ws, dec);
// "D-12" for Slack; the emails take the number itself as `num`
const dnum = (dec: { number: number | null }) => (dec.number ? `D-${dec.number}` : "");
function askItem(appUrl: string, r: Row, x: Ctx, now: Date, place: string | null): AskItem {
  const dec = x.dec as NonNullable<Ctx["dec"]>;
  const branch = dec.origin?.branch;
  return {
    id: dec.id, num: dnum(dec), url: decisionUrl(appUrl, dec), title: dec.title, asker: x.asker?.name ?? x.actor.name, board: [place ?? x.board, branch].filter(Boolean).join(" · "),
    card: x.card, options: dec.options.map((o) => ({ key: o.key, label: o.label, recommended: !!o.recommended })), ago: ago(now.getTime() - r.createdAt.getTime(), now),
  };
}
function mentionItem(appUrl: string, r: Row, x: Ctx, tz: string): MentionItem {
  const where = x.card ? x.card.ref : x.dec ? `“${x.dec.title}”` : x.actor.name;
  // 1.3.2: the card's short address (the app never read ?comment=<id>, and web addresses carry no uuid)
  const url = x.dec ? decisionUrl(appUrl, x.dec) : x.card ? x.card.url : chatLink(appUrl, x.ws);
  const place = [x.card ? `${x.card.ref} · ${x.card.title}` : x.dec ? `“${x.dec.title}”` : "Chat", x.board].filter(Boolean).join(" · ");
  const safeWhere = x.card ? x.card.ref : x.dec ? "a decision" : "chat";
  return { kind: r.type === "reply" ? "reply" : "mention", actor: x.actor.name, initials: x.actor.initials, where, safeWhere, place, time: clock(r.createdAt, tz), excerpt: r.excerpt ?? r.text, url };
}

/* ---------- the summary when active hours start ---------- */
const SUMMARY_EV = new Set<NotifyEvent>(["ask", "answer", "mention", "comment"]);
// "08:00", "yesterday 18:00", "Friday 18:00", then "Dec 4 18:00": when the person's last active hours ended
export function sinceLabel(at: Date, now: Date, tz: string) {
  const dayKey = (x: Date) => { try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(x); } catch { return x.toISOString().slice(0, 10); } };
  const days = Math.round((Date.parse(dayKey(now)) - Date.parse(dayKey(at))) / 864e5), t = clock(at, tz);
  if (days <= 0) return t;
  if (days === 1) return `yesterday ${t}`;
  if (days < 7) { try { return `${new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long" }).format(at)} ${t}`; } catch { return t; } }
  return `${day(at, tz)} ${t}`;
}
// rows newest first, all in one workspace
function summaryData(appUrl: string, rows: { r: Row; x: Ctx; ev: NotifyEvent }[], now: Date, tz: string, since: Date): SummaryData {
  const x0 = (rows[0] as (typeof rows)[number]).x;
  const decisions = rows.filter((e) => e.ev === "ask" && e.x.dec).map(({ r, x }) => {
    const dec = x.dec as NonNullable<Ctx["dec"]>;
    return { url: decisionUrl(appUrl, dec), title: dec.title, asker: x.asker?.name ?? x.actor.name, board: x.board, waiting: waited(now.getTime() - r.createdAt.getTime()) };
  });
  const answers = rows.filter((e) => e.ev === "answer" && e.x.dec).map(({ x }) => {
    const dec = x.dec as NonNullable<Ctx["dec"]>, label = optionLabel(dec);
    return { answerer: x.answerer?.name ?? x.actor.name, title: dec.title, option: label ? `${dec.answerOption === "other" ? "" : `${dec.answerOption} · `}${label}` : null, url: decisionUrl(appUrl, dec) };
  });
  const mentions = rows.filter((e) => e.ev === "mention").map(({ r, x }) => ({ actor: x.actor.name, initials: x.actor.initials, time: clock(r.createdAt, tz), text: r.excerpt ?? r.text }));
  const items = new Map<string, SummaryData["comments"][number]>();
  for (const { r, x } of rows.filter((e) => e.ev === "comment")) {
    const k = r.decisionId ? `d:${r.decisionId}` : `c:${r.cardId}`, dec = r.decisionId ? x.dec : null;
    const it = items.get(k) ?? { ref: dec ? "Decision" : x.card?.ref ?? "", title: dec ? dec.title : x.card?.title ?? "", url: dec ? decisionUrl(appUrl, dec) : x.card?.url ?? wsLink(appUrl, x.ws), count: 0, names: [] };
    it.count++;
    if (!it.names.includes(x.actor.name)) it.names.push(x.actor.name);
    items.set(k, it);
  }
  return { since: sinceLabel(since, now, tz), url: decisions.length ? wsLink(appUrl, x0.ws, "decisions") : wsLink(appUrl, x0.ws), decisions, answers, mentions, comments: [...items.values()] };
}

/* ---------- unpicked alerts ---------- */
interface UnpInfo { ref: string; num: string; lastSeen: string; at: Date; url: string }
type Unp = { r: Row; x: Ctx; ev: NotifyEvent; u: UnpInfo };
// still nobody picked it up (and it wasn't handed on)? Then what the email and DM say: the decision's number and card,
// when the answer or message was sent, when the agent was last seen, and the link (the decision, or the chat)
async function stillUnpicked(db: DB | Tx, appUrl: string, r: Row, x: Ctx, userId: string, now: Date): Promise<UnpInfo | null> {
  if (!r.agentId) return null;
  const [a] = await db.select({ lastSeenAt: agents.lastSeenAt }).from(agents).where(and(eq(agents.id, r.agentId), eq(agents.workspaceId, r.workspaceId)));
  if (!a) return null;
  const lastSeen = a.lastSeenAt ? ago(now.getTime() - a.lastSeenAt.getTime(), now) : "a while ago";
  if (r.decisionId) {
    const dec = x.dec;
    if (!dec || dec.pickedUpAt || dec.fromId !== r.agentId || dec.status !== "resolved") return null;
    const num = dnum(dec);
    return { num, ref: [num || null, x.card ? x.card.ref : null].filter(Boolean).join(" on ") || `“${dec.title}”`, lastSeen, at: dec.answeredAt ?? r.createdAt, url: decisionUrl(appUrl, dec) };
  }
  const [m] = await db.select({ at: dmMessages.createdAt }).from(dmMessages).where(and(eq(dmMessages.workspaceId, r.workspaceId), eq(dmMessages.agentId, r.agentId), eq(dmMessages.userId, userId), eq(dmMessages.sender, "user"), isNull(dmMessages.fetchedAt), isNull(dmMessages.handedToId))).orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(1);
  if (!m) return null;
  return { num: "", ref: "", lastSeen, at: m.at, url: chatLink(appUrl, x.ws, x.actor.slug ?? "") };
}

// an agent-to-agent takeover notice (pickup.takeover, design/slack/takeover.json)
const isTakeoverRow = (r: Row) => r.type === "reply" && !!r.decisionId && r.actorType === "agent" && r.text.includes(TAKEOVER_TEXT);

/* ---------- the sweep ---------- */
const DELIVER_PAGE = 500;
export async function deliverPending(d: D, now: Date, page = DELIVER_PAGE) {
  let emails = 0, dms = 0;
  // people with pending rows in pages of 500 in id order, each after the last: people outside their active hours keep
  // their rows pending, so a plain capped read could keep returning only them
  const pending = or(isNull(notifications.emailAt), isNull(notifications.slackAt), isNull(notifications.pushAt));
  for (let after: string | null = null, who: { u: string }[] = []; after === null || who.length === page;) {
    who = await d.db.selectDistinct({ u: notifications.userId }).from(notifications).where(after ? and(pending, gt(notifications.userId, after)) : pending).orderBy(asc(notifications.userId)).limit(page);
    if (!who.length) break;
    after = who[who.length - 1]!.u;
    for (const { u } of who) {
      try { const r = await deliverFor(d, u, now); emails += r.emails; dms += r.dms; }
      catch (e) { console.error(JSON.stringify({ level: "error", msg: "notification delivery failed", user: u, error: safeError(e) })); }
    }
  }
  return { emails, dms };
}

// 1.23.3: per person outside their active hours, the pending rows the last sweep already went through and held. The
// sweep runs every 30 s; while nothing new arrives and the hours haven't started, it checks the pending ids only, instead
// of reading every held row (text and all) again. Anything new, the hours starting, or another process: the full pass.
// What is held is decided when the hours start either way (read in the app, still open, still visible).
const heldIds = new WeakMap<object, Map<string, Set<string>>>();
async function deliverFor(d: D, userId: string, now: Date) {
  const [user] = await d.db.select({ id: users.id, email: users.email, verified: users.emailVerifiedAt, initials: users.initials }).from(users).where(eq(users.id, userId));
  if (!user) return { emails: 0, dms: 0 };
  const { prefs, row: pr } = await prefsOf(d.db, userId);
  const active = isActive(prefs, now);
  const held = heldIds.get(d.db) ?? new Map<string, Set<string>>();
  if (!heldIds.has(d.db)) heldIds.set(d.db, held);
  if (active) held.delete(userId);
  else {
    const was = held.get(userId);
    if (was && (await d.db.select({ id: notifications.id }).from(notifications).where(and(eq(notifications.userId, userId), or(isNull(notifications.emailAt), isNull(notifications.slackAt), isNull(notifications.pushAt))))).every((r) => was.has(r.id))) return { emails: 0, dms: 0 };
  }
  const seen = await lastSeen(d.db, userId);
  const slack = await slackTarget(d, userId);
  // 1.25.0: push needs the keys, a sender and at least one device turned on; never while Kumiban is in front of them
  const vapid = d.push && d.env.push ? d.env.push : null;
  const subs = vapid ? await enabledSubs(d.db, userId) : [];
  const present = subs.length ? await presentNow(d.db, userId, now) : false;
  let emails = 0, dms = 0;
  await d.db.transaction(async (tx) => {
    const rows = await tx.select().from(notifications).where(and(eq(notifications.userId, userId), or(isNull(notifications.emailAt), isNull(notifications.slackAt), isNull(notifications.pushAt)))).orderBy(asc(notifications.createdAt)).for("update", { skipLocked: true });
    if (!rows.length) return;
    if (!active) held.set(userId, new Set(rows.map((r) => r.id)));
    const ctx = await context(tx, d.env.appUrl, rows, userId);
    const mark = async (ids: string[], ch: "email" | "slack" | "push") => { if (ids.length) await tx.update(notifications).set(ch === "email" ? { emailAt: now } : ch === "slack" ? { slackAt: now } : { pushAt: now }).where(and(inArray(notifications.id, ids), eq(notifications.userId, userId))); };
    const email: { r: Row; x: Ctx; ev: NotifyEvent }[] = [], dm: { r: Row; x: Ctx; ev: NotifyEvent }[] = [], pu: { r: Row; x: Ctx; ev: NotifyEvent }[] = [];
    const skipE: string[] = [], skipS: string[] = [], skipP: string[] = [];
    const noPush = !subs.length || present;
    const unpE: Unp[] = [], unpS: Unp[] = [];
    const sees = visibility(tx, userId);
    for (const r of rows) {
      const ev = eventOf(r.type, r), x = ctx.of(r);
      const boardId = x.dec?.boardId ?? x.card?.boardId ?? null;
      // unpicked alerts: their own email and DM, and only while still nobody has picked it up
      if (r.type === "unpicked") {
        const u = ev && !r.readAt && (await sees(r.workspaceId, boardId)) ? await stillUnpicked(tx, d.env.appUrl, r, x, userId, now) : null;
        if (r.emailAt === null) { if (!u || !user.verified || !wants(prefs, ev as NotifyEvent, "email")) skipE.push(r.id); else unpE.push({ r, x, ev: ev as NotifyEvent, u }); }
        if (r.slackAt === null) { if (!u || !slack || !wants(prefs, ev as NotifyEvent, "slack")) skipS.push(r.id); else unpS.push({ r, x, ev: ev as NotifyEvent, u }); }
        if (r.pushAt === null) { if (!u || noPush || !wants(prefs, ev as NotifyEvent, "push")) skipP.push(r.id); else pu.push({ r, x, ev: ev as NotifyEvent }); }
        continue;
      }
      // nothing to send: not an email/Slack event, already read in the app, a memory proposal (bell and chat only, v1.3.0),
      // or a question that is no longer open for this person
      // 1.6.3: only what the person hasn't attended to: a comment by their own agent never emails or DMs (the
      // bell keeps it). 1.10.2: nor a mention or reply by it (your agent's actions are yours). Two kinds stay: an agent's
      // chat reply (its own Chat replies setting) and the takeover notice (always between one person's agents).
      // 1.12.0: nor a card it made yours or moved (its spending limit, about the agent itself, does go out)
      // 1.15.7: nor the answer to a question their agent asked, or a comment on it: the agent gets the answer, the
      // workspace channel posts it, the bell keeps it (unpicked, the agent not acting on it, is handled above and still goes out)
      const ownAgent = (x.byOwnAgent && (r.type === "comment" || r.type === "assign" || r.type === "card_moved" || (ev === "mention" && !isTakeoverRow(r))))
        || (x.askedByOwnAgent && (r.type === "answer" || (r.type === "comment" && !!r.decisionId)));
      const stale = !ev || !!r.readAt || x.dec?.kind === "memory" || ownAgent || (r.type === "ask" && (!x.dec || x.dec.status !== "open" || x.dec.toId !== userId)) || ((r.type === "answer") && !x.dec) || !(await sees(r.workspaceId, boardId));
      if (r.emailAt === null) { if (stale || !user.verified || !wants(prefs, ev as NotifyEvent, "email")) skipE.push(r.id); else email.push({ r, x, ev: ev as NotifyEvent }); }
      if (r.slackAt === null) { if (stale || !slack || !wants(prefs, ev as NotifyEvent, "slack")) skipS.push(r.id); else dm.push({ r, x, ev: ev as NotifyEvent }); }
      if (r.pushAt === null) { if (stale || noPush || !wants(prefs, ev as NotifyEvent, "push")) skipP.push(r.id); else pu.push({ r, x, ev: ev as NotifyEvent }); }
    }
    // 1.12.0: a due date on a card done, archived or deleted since goes nowhere
    const staleN = await staleNotices(tx, [...email, ...dm, ...pu]);
    if (staleN.size) {
      for (const [list, skip] of [[email, skipE], [dm, skipS], [pu, skipP]] as const) for (let i = list.length - 1; i >= 0; i--) if (staleN.has((list[i] as (typeof list)[number]).r.id)) { skip.push((list[i] as (typeof list)[number]).r.id); list.splice(i, 1); }
    }
    await mark(skipE, "email"); await mark(skipS, "slack"); await mark(skipP, "push");
    if (!active) return; // held: sent together when the active hours start
    const common = async (ev: NotifyEvent, ws: string, minimal: boolean) => ({ appUrl: d.env.appUrl, to: user.email, workspace: ws, minimal, unsubscribeUrl: await unsubscribeUrl(tx, d.env.appUrl, userId, ev, now) });

    /* email: only once the person has been away from the app for 10 minutes */
    if ((email.length || unpE.length) && !(seen && now.getTime() - seen.getTime() < AWAY_MS)) {
      const sent: string[] = [];
      // a failed send stays pending for the next sweep; the ones already sent are still marked
      const mail = async (e: Parameters<D["mailer"]["send"]>[0]) => {
        try { await d.mailer.send(e); emails++; return true; }
        catch (err) { console.error(JSON.stringify({ level: "error", msg: "notification email failed", user: userId, error: safeError(err) })); return false; }
      };
      // decisions, answers, mentions and comments that arrived before these active hours
      // started go as one summary per workspace instead of one email each; the rest below is what arrived since
      const win = email.some((e) => SUMMARY_EV.has(e.ev)) ? activeSince(prefs, now) : null;
      if (win) {
        const held = email.filter((e) => SUMMARY_EV.has(e.ev) && !isProposal(e.x) && e.r.createdAt < win.start);
        const ids = new Set(held.map((e) => e.r.id));
        for (let i = email.length - 1; i >= 0; i--) if (ids.has((email[i] as (typeof email)[number]).r.id)) email.splice(i, 1);
        const byWs = new Map<string, typeof held>();
        for (const e of held) byWs.set(e.r.workspaceId, [...(byWs.get(e.r.workspaceId) ?? []), e]);
        for (const g of byWs.values()) {
          const s = summaryData(d.env.appUrl, [...g].sort((p, q) => q.r.createdAt.getTime() - p.r.createdAt.getTime()), now, prefs.timeZone, win.since ?? (g[0] as (typeof g)[number]).r.createdAt);
          const x0 = (g[0] as (typeof g)[number]).x, ev0 = (["ask", "answer", "mention", "comment"] as const).find((k) => g.some((e) => e.ev === k)) ?? "ask";
          if (await mail(summaryEmail(await common(ev0, x0.workspace, g.some((e) => e.x.minimal)), s))) sent.push(...g.map((e) => e.r.id));
        }
      }
      for (const { r, x } of email.filter((e) => e.ev === "ask")) {
        const dec = x.dec as NonNullable<Ctx["dec"]>;
        if (isProposal(x)) { if (await mail(boardProposedEmail(await common("ask", x.workspace, x.minimal), proposalData(d.env.appUrl, x, prefs.timeZone)))) sent.push(r.id); continue; }
        if (await mail(decisionWaitingEmail(await common("ask", x.workspace, x.minimal), { num: dec.number, decisionUrl: decisionUrl(d.env.appUrl, dec), title: dec.title, asker: x.asker?.name ?? x.actor.name, board: x.board, card: x.card, options: dec.options.map((o) => ({ key: o.key, label: o.label, recommended: !!o.recommended })), byAgent: dec.fromType === "agent" }))) sent.push(r.id);
      }
      for (const { r, x, ev, u } of unpE) {
        if (await mail(unpickedEmail(await common(ev, x.workspace, x.minimal), { agent: x.actor.name, decision: !!r.decisionId, ref: u.ref, lastSeen: u.lastSeen, you: "You", initials: user.initials, time: clock(u.at, prefs.timeZone), text: r.excerpt ?? "", url: u.url }))) sent.push(r.id);
      }
      for (const { r, x } of email.filter((e) => e.ev === "answer")) {
        const dec = x.dec as NonNullable<Ctx["dec"]>;
        if (await mail(decisionAnsweredEmail(await common("answer", x.workspace, x.minimal), { num: dec.number, decisionUrl: decisionUrl(d.env.appUrl, dec), title: dec.title, answerer: x.answerer?.name ?? x.actor.name, asker: x.asker?.name ?? "you", agentName: dec.fromType === "agent" ? x.asker?.name ?? null : null, board: x.board, card: x.card, option: optionLabel(dec) ? `${dec.answerOption === "other" ? "" : `${dec.answerOption} · `}${optionLabel(dec)}` : null, note: dec.answerNote }))) sent.push(r.id);
      }
      const ms = email.filter((e) => e.ev === "mention");
      if (ms.length && !(pr?.emailMentionAt && now.getTime() - pr.emailMentionAt.getTime() < MENTION_GROUP_MS)) {
        if (await mail(mentionEmail(await common("mention", (ms[0] as (typeof ms)[number]).x.workspace, ms.some((e) => e.x.minimal)), ms.map(({ r, x }) => mentionItem(d.env.appUrl, r, x, prefs.timeZone))))) {
          await savePrefs(tx, userId, prefs, { emailMentionAt: now });
          sent.push(...ms.map((m) => m.r.id));
        }
      }
      // the last email of this kind about the same item (card, decision or agent), for the grouping windows
      const lastSent = async (type: Row["type"], col: "cardId" | "decisionId" | "agentId", id: string) => {
        const [z] = await tx.select({ at: max(notifications.emailAt) }).from(notifications).where(and(eq(notifications.userId, userId), eq(notifications.type, type), eq(notifications[col], id), sql`${notifications.emailAt} is not null`));
        return z?.at ?? null;
      };
      // comments on things you own: one email per card or decision, several within 5 minutes together
      const byItem = new Map<string, typeof email>();
      for (const e of email.filter((e) => e.ev === "comment")) { const k = e.r.decisionId ? `d:${e.r.decisionId}` : `c:${e.r.cardId}`; byItem.set(k, [...(byItem.get(k) ?? []), e]); }
      const due: { list: typeof email; group: CommentGroup; board: string; workspace: string; wsId: string; minimal: boolean }[] = [];
      for (const [k, list] of byItem) {
        const col = k.startsWith("d:") ? "decisionId" : "cardId", id = k.slice(2), x = (list[0] as (typeof list)[number]).x;
        const prev = await lastSent("comment", col, id);
        if (prev && now.getTime() - prev.getTime() < MENTION_GROUP_MS) continue;
        const dec = col === "decisionId" ? x.dec : null;
        const items = list.map(({ r, x: y }) => ({ actor: y.actor.name, initials: y.actor.initials, time: clock(r.createdAt, prefs.timeZone), text: r.excerpt ?? r.text, url: dec ? decisionUrl(d.env.appUrl, dec) : y.card?.url ?? wsLink(d.env.appUrl, y.ws) }));
        const itemUrl = dec ? decisionUrl(d.env.appUrl, dec) : x.card?.url ?? wsLink(d.env.appUrl, x.ws);
        due.push({ list, board: x.board, workspace: x.workspace, minimal: x.minimal, wsId: (list[0] as (typeof list)[number]).r.workspaceId, group: { ref: dec ? "Decision" : x.card?.ref ?? "", title: dec ? dec.title : x.card?.title ?? "", kind: dec ? "decision" : "card", url: itemUrl, items } });
      }
      // several items at once (comments-grouped): one email per workspace, grouped under each item
      const byWs = new Map<string, typeof due>();
      for (const g of due) byWs.set(g.wsId, [...(byWs.get(g.wsId) ?? []), g]); // by id: two workspaces may share a name
      for (const all of byWs.values()) {
        // 1.6.3: newest item first (its latest comment), so the capped summary shows the newest
        const newest = (g: (typeof all)[number]) => Math.max(...g.list.map((e) => e.r.createdAt.getTime()));
        const gs = [...all].sort((p, q) => newest(q) - newest(p));
        const ws = (gs[0] as (typeof gs)[number]).workspace;
        const g0 = gs[0] as (typeof gs)[number], minimal = g0.minimal, unsub = (await common("comment", ws, minimal)).unsubscribeUrl;
        const e = gs.length === 1
          ? commentEmail(d.env.appUrl, user.email, { workspace: ws, unsubscribeUrl: unsub, minimal, ref: g0.group.ref, title: g0.group.title, board: g0.board, kind: g0.group.kind, itemUrl: g0.group.url, items: g0.group.items })
          : commentsGroupedEmail(d.env.appUrl, user.email, { workspace: ws, unsubscribeUrl: unsub, minimal, groups: gs.map((g) => g.group), moreUrl: wsLink(d.env.appUrl, ((g0.list[0] as (typeof g0.list)[number]).x).ws) });
        if (await mail(e)) sent.push(...gs.flatMap((g) => g.list.map((x) => x.r.id)));
      }
      // agents' chat replies while you're away: one email per conversation per 10 minutes, the newest reply quoted
      const byAgent = new Map<string, typeof email>();
      for (const e of email.filter((e) => e.ev === "chat")) byAgent.set(e.r.agentId as string, [...(byAgent.get(e.r.agentId as string) ?? []), e]);
      const chats = new Map<string, (typeof email)[]>(); // per workspace, the agents due an email
      for (const [agentId, list] of byAgent) {
        const prev = await lastSent("reply", "agentId", agentId);
        if (prev && now.getTime() - prev.getTime() < CHAT_EMAIL_MS) continue;
        const wsId = (list[0] as (typeof list)[number]).r.workspaceId;
        chats.set(wsId, [...(chats.get(wsId) ?? []), list]);
      }
      for (const lists of chats.values()) {
        const x0 = ((lists[0] as typeof email)[0] as (typeof email)[number]).x, ws = x0.workspace, minimal = x0.minimal;
        const unsub = (await common("chat", ws, minimal)).unsubscribeUrl, url = chatLink(d.env.appUrl, x0.ws);
        const latest = (l: typeof email) => l[l.length - 1] as (typeof l)[number];
        const one = lists.length === 1 ? latest(lists[0] as typeof email) : null;
        // chat-replies-grouped: more than one agent replied while you were away
        const e = one
          ? chatReplyEmail(d.env.appUrl, user.email, { workspace: ws, unsubscribeUrl: unsub, minimal, agent: one.x.actor.name, initials: one.x.actor.initials, time: clock(one.r.createdAt, prefs.timeZone), text: one.r.excerpt ?? one.r.text, from: null, url, more: (lists[0] as typeof email).length - 1 })
          : chatRepliesGroupedEmail(d.env.appUrl, user.email, { workspace: ws, unsubscribeUrl: unsub, minimal, url, agents: lists.map((l) => { const z = latest(l); return { agent: z.x.actor.name, initials: z.x.actor.initials, count: l.length, time: clock(z.r.createdAt, prefs.timeZone), text: z.r.excerpt ?? z.r.text }; }) });
        if (await mail(e)) sent.push(...lists.flatMap((l) => l.map((x) => x.r.id)));
      }
      // 1.12.0: one email per notice kind and workspace (src/server/notify/notices.ts)
      for (const g of noticeGroups(d.env.appUrl, email.filter((e) => isNotice(e.ev)), now)) {
        if (await mail(noticeEmail(await common(g.ev, g.workspace, g.minimal), NOTICE_EMAIL[g.ev], g))) sent.push(...g.ids);
      }
      await mark(sent, "email");
    }

    /* Slack */
    if (slack && (dm.length || unpS.length) && d.slack) {
      // a failed DM stays pending for the next sweep; it never undoes the emails already sent
      const post = async (m: SlackMessage) => {
        try { await (d.slack as NonNullable<D["slack"]>).postDm(slack.token, slack.slackUserId, m); dms++; return true; }
        catch (e) {
          const msg = String((e as Error)?.message ?? e);
          console.error(JSON.stringify({ level: "error", msg: "slack dm failed", user: userId, error: safeError(e) }));
          return PERMANENT.test(msg); // a dead token or user: mark it done instead of retrying every sweep
        }
      };
      const sent: string[] = [];
      for (const { r, x } of dm.filter((e) => e.ev === "ask" && isProposal(e.x))) {
        const pd = proposalData(d.env.appUrl, x, prefs.timeZone);
        if (await post(boardProposalPost({ agent: pd.agent, name: pd.name, prefix: pd.prefix, reason: pd.reason, lists: pd.lists, repo: pd.repo, expires: pd.expires, url: pd.chatUrl, workspace: x.workspace, minimal: x.minimal }))) sent.push(r.id);
      }
      const asks = dm.filter((e) => e.ev === "ask" && !isProposal(e.x));
      if (asks.length && !(pr?.slackAskAt && now.getTime() - pr.slackAskAt.getTime() < ASK_GROUP_MS)) {
        const places = await Promise.all(asks.map(async ({ x }) => (x.dec?.origin?.repo ? (await projectNames(tx, x.dec.workspaceId, [x.dec.origin.repo]))(x.dec.origin.repo) : null)));
        const items = asks.map(({ r, x }, i) => askItem(d.env.appUrl, r, x, now, places[i] ?? null));
        // minimal: who asked, the card id or the count, and a link; nothing from the decision
        const min = asks.find((a) => a.x.minimal)?.x;
        const decisionsUrl = wsLink(d.env.appUrl, (asks[0] as (typeof asks)[number]).x.ws, "decisions");
        const msg = min
          ? (items.length === 1 ? minimalQuestionOne({ num: (items[0] as AskItem).num, asker: (items[0] as AskItem).asker, ref: (items[0] as AskItem).card?.ref ?? null, url: (items[0] as AskItem).url, workspace: min.workspace }) : minimalQuestionSeveral({ count: items.length, askers: items.map((q) => q.asker), url: decisionsUrl, workspace: min.workspace }))
          : items.length === 1 ? questionOne(items[0] as AskItem) : questionSeveral(items, decisionsUrl);
        if (await post(msg)) {
          await savePrefs(tx, userId, prefs, { slackAskAt: now });
          sent.push(...asks.map((a) => a.r.id));
        }
      }
      for (const { r, x, u } of unpS) {
        const m = x.minimal
          ? minimalUnpicked({ agent: x.actor.name, decision: !!r.decisionId, ref: u.num || (x.card?.ref ?? ""), url: u.url, workspace: x.workspace })
          : unpickedPost({ agent: x.actor.name, decision: !!r.decisionId, num: u.num, card: x.card?.ref ?? null, since: ago(now.getTime() - u.at.getTime(), now), lastSeen: u.lastSeen, text: r.excerpt ?? "", url: u.url });
        if (await post(m)) sent.push(r.id);
      }
      for (const { r, x } of dm.filter((e) => e.ev === "answer")) {
        const dec = x.dec as NonNullable<Ctx["dec"]>;
        const label = optionLabel(dec);
        if (x.minimal) { if (await post(minimalAnswer({ num: dnum(dec), answerer: x.answerer?.name ?? x.actor.name, agent: dec.fromType === "agent", ref: x.card?.ref ?? null, url: decisionUrl(d.env.appUrl, dec), workspace: x.workspace }))) sent.push(r.id); continue; }
        if (await post(answerPost({ num: dnum(dec), answerer: x.answerer?.name ?? x.actor.name, url: decisionUrl(d.env.appUrl, dec), title: dec.title, option: label ? `${dec.answerOption === "other" ? "" : `${dec.answerOption} · `}${label}` : null, note: dec.answerNote, asker: x.asker?.name ?? "you", board: x.board, card: x.card }))) sent.push(r.id);
      }
      // a decision changing hands (src/server/decisions.ts takeOver): its own message, only to the person asked, only while
      // the decision is open, once per decision (design/slack/takeover.json)
      const isTakeover = (e: (typeof dm)[number]) => isTakeoverRow(e.r);
      const takeovers = dm.filter(isTakeover), latestTakeover = new Map<string, (typeof dm)[number]>();
      for (const e of takeovers) latestTakeover.set(e.r.decisionId as string, e);
      for (const e of takeovers) {
        const dec = e.x.dec;
        // not sent at all with minimal content: its point is naming the session's repository (design/slack/README.md)
        if (e.x.minimal || latestTakeover.get(e.r.decisionId as string) !== e || !dec || dec.status !== "open" || dec.toId !== userId) { sent.push(e.r.id); continue; }
        const [before] = await tx.select({ id: notifications.id }).from(notifications).where(and(eq(notifications.userId, userId), eq(notifications.decisionId, dec.id), eq(notifications.type, "reply"), eq(notifications.actorType, "agent"), sql`${notifications.text} like ${"%" + TAKEOVER_TEXT + "%"}`, sql`${notifications.slackAt} is not null`)).limit(1);
        if (before) { sent.push(e.r.id); continue; }
        if (await post(takeoverPost({ agent: e.x.actor.name, url: decisionUrl(d.env.appUrl, dec), title: dec.title, where: sessionLabel(dec.handledBy) ?? "another session", why: e.r.excerpt ?? "" }))) sent.push(e.r.id);
      }
      // the last DM about the same item, for the grouping windows (rows skipped as already read don't count)
      // (a chat reply is a "reply" with an agent and neither a decision nor a card)
      const lastDm = async (type: Row["type"], col: "cardId" | "decisionId" | "agentId", id: string) => {
        const chatOnly = col === "agentId" ? [isNull(notifications.decisionId), isNull(notifications.cardId)] : [];
        const [z] = await tx.select({ at: max(notifications.slackAt) }).from(notifications).where(and(eq(notifications.userId, userId), eq(notifications.type, type), eq(notifications[col], id), sql`${notifications.slackAt} is not null`, isNull(notifications.readAt), ...chatOnly));
        return z?.at ?? null;
      };
      // comments on things you own: one message per card or decision, several within 5 minutes together (design/slack/comment.json)
      const byItem = new Map<string, typeof dm>();
      for (const e of dm.filter((e) => e.ev === "comment")) { const k = e.r.decisionId ? `d:${e.r.decisionId}` : `c:${e.r.cardId}`; byItem.set(k, [...(byItem.get(k) ?? []), e]); }
      for (const [k, list] of byItem) {
        const col = k.startsWith("d:") ? "decisionId" : "cardId", first = list[0] as (typeof list)[number], lastOne = list[list.length - 1] as (typeof list)[number], x = first.x;
        const prev = await lastDm("comment", col, k.slice(2));
        if (prev && now.getTime() - prev.getTime() < MENTION_GROUP_MS) continue; // held: goes with the next ones
        const dec = col === "decisionId" ? x.dec : null;
        if (x.minimal) {
          const url = dec ? decisionUrl(d.env.appUrl, dec) : x.card?.url ?? wsLink(d.env.appUrl, x.ws);
          if (await post(minimalComment({ actors: list.map((e) => e.x.actor.name), ref: dec ? null : x.card?.ref ?? null, url: !dec && x.card ? x.card.url : url, workspace: x.workspace }))) sent.push(...list.map((e) => e.r.id));
          continue;
        }
        const ids = list.map((e) => e.r.commentId).filter((c): c is string => !!c);
        const [f] = ids.length ? await tx.select({ n: sql<number>`count(*)::int` }).from(attachments).where(and(inArray(attachments.commentId, ids), eq(attachments.workspaceId, first.r.workspaceId))) : [];
        const url = dec ? decisionUrl(d.env.appUrl, dec) : x.card?.url ?? wsLink(d.env.appUrl, x.ws);
        const m = commentPost({ items: list.map((e) => ({ actor: e.x.actor.name, excerpt: e.r.excerpt ?? e.r.text })), where: dec ? dec.title : x.card ? `${x.card.ref} ${x.card.title}` : "a card", url, replyUrl: !dec && x.card ? x.card.url : url, board: x.board, files: Number(f?.n ?? 0), ago: ago(now.getTime() - lastOne.r.createdAt.getTime(), now), card: !dec });
        if (await post(m)) sent.push(...list.map((e) => e.r.id));
      }
      // an agent's chat replies while you're away from the app: one message per conversation per 10 minutes, the newest
      // reply quoted, naming the session it came from; "Now replying from …" when another session answered last time
      const away = !(seen && now.getTime() - seen.getTime() < AWAY_MS);
      const byAgent = new Map<string, typeof dm>();
      for (const e of dm.filter((e) => e.ev === "chat")) byAgent.set(e.r.agentId as string, [...(byAgent.get(e.r.agentId as string) ?? []), e]);
      for (const [agentId, list] of away ? byAgent : new Map<string, typeof dm>()) {
        const prev = await lastDm("reply", "agentId", agentId);
        if (prev && now.getTime() - prev.getTime() < CHAT_EMAIL_MS) continue;
        const z = list[list.length - 1] as (typeof list)[number];
        // minimal: who replied and a link; no quote, and no "Now replying from" (chat-session-switch names repositories)
        if (z.x.minimal) { if (await post(minimalChatReply({ agent: z.x.actor.name, url: chatLink(d.env.appUrl, z.x.ws, z.x.actor.slug ?? ""), workspace: z.x.workspace }))) sent.push(...list.map((e) => e.r.id)); continue; }
        const [msg] = await tx.select({ s: dmMessages.fromSessionId, at: dmMessages.createdAt }).from(dmMessages).where(and(eq(dmMessages.workspaceId, z.r.workspaceId), eq(dmMessages.agentId, agentId), eq(dmMessages.userId, userId), eq(dmMessages.sender, "agent"), eq(dmMessages.createdAt, z.r.createdAt))).limit(1);
        const [earlier] = msg?.s ? await tx.select({ s: dmMessages.fromSessionId }).from(dmMessages).where(and(eq(dmMessages.workspaceId, z.r.workspaceId), eq(dmMessages.agentId, agentId), eq(dmMessages.userId, userId), eq(dmMessages.sender, "agent"), lt(dmMessages.createdAt, msg.at), sql`${dmMessages.fromSessionId} is not null`)).orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(1) : [];
        const sids = [msg?.s, earlier?.s].filter((v): v is string => !!v);
        const ss = sids.length ? await tx.select({ id: agentSessions.id, repo: agentSessions.repo, branch: agentSessions.branch }).from(agentSessions).where(and(inArray(agentSessions.id, sids), eq(agentSessions.workspaceId, z.r.workspaceId))) : [];
        const label = (sid: string | null | undefined) => { const s0 = ss.find((v) => v.id === sid); return s0 ? sessionLabel({ session_id: s0.id, repo: s0.repo, branch: s0.branch }) : null; };
        const from = label(msg?.s), before = earlier?.s && earlier.s !== msg?.s ? label(earlier.s) : null;
        if (await post(chatReplyPost({ agent: z.x.actor.name, excerpt: z.r.excerpt ?? z.r.text, from, before, ago: ago(now.getTime() - z.r.createdAt.getTime(), now), url: chatLink(d.env.appUrl, z.x.ws, z.x.actor.slug ?? "") }))) sent.push(...list.map((e) => e.r.id));
      }
      for (const { r, x } of dm.filter((e) => e.ev === "mention" && !isTakeover(e))) {
        const it = mentionItem(d.env.appUrl, r, x, prefs.timeZone);
        if (x.minimal) { if (await post(minimalMention({ actor: it.actor, reply: r.type === "reply", ref: x.card?.ref ?? null, decision: !x.card && !!x.dec, url: it.url, workspace: x.workspace }))) sent.push(r.id); continue; }
        if (await post(mentionPost({ actor: it.actor, verb: r.type === "reply" ? (x.dec ? "replied on" : "replied to you on") : "mentioned you on", where: x.card ? `${x.card.ref} ${x.card.title}` : it.where === it.actor ? "Chat" : it.where, url: x.dec ? decisionUrl(d.env.appUrl, x.dec) : x.card?.url ?? it.url, excerpt: it.excerpt, board: x.board, ago: ago(now.getTime() - r.createdAt.getTime(), now), replyUrl: it.url }))) sent.push(r.id);
      }
      // 1.12.0: one DM per notice kind and workspace (src/server/notify/notices.ts)
      for (const g of noticeGroups(d.env.appUrl, dm.filter((e) => isNotice(e.ev)), now)) {
        if (await post(g.minimal ? minimalNoticePost({ headline: g.headline, url: g.url, workspace: g.workspace }) : g.ev === "limit" ? limitPost(g) : noticePost(g))) sent.push(...g.ids);
      }
      await mark(sent, "slack");
    }

    /* push (1.25.0): one per row; what arrived before these active hours started goes as one summary per workspace */
    if (pu.length && vapid && d.push) {
      const pd = { db: tx, push: d.push, vapid }, sent: string[] = [];
      // a row is done once a device took it, or when nothing is worth retrying (pushTo: retry only while unreachable)
      const go = async (ids: string[], p: PushPayload) => { const r = await pushTo(pd, subs, p, now); if (r.sent || !r.retry) sent.push(...ids); };
      const win = activeSince(prefs, now);
      const held = win ? pu.filter((e) => e.r.createdAt < win.start) : [];
      const byWs = new Map<string, typeof held>();
      for (const e of held) byWs.set(e.r.workspaceId, [...(byWs.get(e.r.workspaceId) ?? []), e]);
      for (const g of byWs.values()) {
        const x0 = (g[0] as (typeof g)[number]).x, n = g.length;
        const f = pushFormat({ kind: "summary", workspace: x0.workspace, count: n, item: summaryLine(g.map((e) => e.ev)), minimal: g.some((e) => e.x.minimal) });
        await go(g.map((e) => e.r.id), { ...f, url: wsLink(d.env.appUrl, x0.ws, g.some((e) => e.ev === "ask") ? "decisions" : ""), tag: `summary:${(g[0] as (typeof g)[number]).r.workspaceId}` });
      }
      const heldRows = new Set(held.map((e) => e.r.id));
      for (const e of pu.filter((e) => !heldRows.has(e.r.id))) {
        await go([e.r.id], { ...pushFormat(pushFacts(e.r, e.x, e.ev)), url: pushUrl(d.env.appUrl, e.r, e.x), tag: e.x.dec?.id ?? e.x.card?.id ?? e.r.id });
      }
      await mark(sent, "push");
    }
  });
  return { emails, dms };
}

// where tapping a push goes: the board proposal's chat, the decision, the card, the agent's chat, else the workspace
const pushUrl = (appUrl: string, r: Row, x: Ctx) =>
  isProposal(x) ? chatLink(appUrl, x.ws, x.asker?.slug ?? "") : x.dec ? decisionUrl(appUrl, x.dec) : x.card ? x.card.url : r.agentId && x.actor.slug ? chatLink(appUrl, x.ws, x.actor.slug) : wsLink(appUrl, x.ws);
// 1.25.3: what the push says (push-format.ts), from the row and what it is about. The list a card moved to and whether
// it is due or overdue come from the bell row's own text (written when it happened; the card may have moved again since).
export function pushFacts(r: Pick<Row, "type" | "text" | "excerpt">, x: Pick<Ctx, "dec" | "card" | "board" | "workspace" | "minimal" | "actor" | "asker" | "answerer">, ev: NotifyEvent): PushFacts {
  const base = { workspace: x.workspace, board: x.board || null, card: x.card?.ref ?? null, who: x.actor.name, minimal: x.minimal };
  const title = x.card?.title ?? null;
  if (r.type === "unpicked") return { ...base, kind: "unpicked", item: x.dec?.title ?? null };
  switch (ev) {
    case "ask": return { ...base, kind: "ask", who: x.asker?.name ?? x.actor.name, item: x.dec?.title ?? r.text };
    case "answer": return { ...base, kind: "answer", who: x.answerer?.name ?? x.actor.name, item: x.dec?.title ?? r.text, option: x.dec ? optionLabel(x.dec) : null };
    case "mention": return { ...base, kind: r.type === "reply" ? "reply" : "mention", item: r.excerpt ?? r.text };
    case "comment": return { ...base, kind: "comment", item: x.dec?.title ?? title ?? r.excerpt ?? r.text };
    case "chat": return { ...base, kind: "chat", board: null, card: null, item: r.excerpt ?? r.text };
    case "assign": return { ...base, kind: "assign", item: title };
    case "moved": return { ...base, kind: "moved", list: / moved \S+ to (.+)$/s.exec(r.text)?.[1] ?? null, item: title };
    case "due": { const m = /^\S+ is (overdue|due (\S+)):/.exec(r.text); return { ...base, kind: m?.[1] === "overdue" ? "overdue" : "due", when: m?.[2] ?? "tomorrow", item: title }; }
    case "limit": return { ...base, kind: "limit", board: null, card: null };
    case "reminder": return { ...base, kind: "reminder", item: x.dec?.title ?? null };
  }
}

/* ---------- decision reminders ---------- */
// Open decisions waiting on a person, where the person hasn't acted last and hasn't opened Kumiban in the last hour,
// inside their active hours. Each decision and person backs off on its own (decision_reminders): the first reminder
// after 1 h waiting, the second 3 h after the first, then one a day. One held outside active hours goes out when they
// start and keeps its step. The decisions due in one run go in one message per channel (1.25.0: push too).
export function reminderDue(waitFrom: Date, row: { waitFrom: Date; sent: number; lastAt: Date } | undefined) {
  if (!row || row.waitFrom.getTime() !== waitFrom.getTime() || row.sent < 1) return { at: new Date(waitFrom.getTime() + REMIND_AFTER_MS), sent: 0 };
  return { at: new Date(row.lastAt.getTime() + (row.sent === 1 ? REMIND_SECOND_MS : REMIND_DAILY_MS)), sent: row.sent };
}
export async function sendReminders(d: D, now: Date) {
  const cutoff = new Date(now.getTime() - REMIND_AFTER_MS);
  const open = await d.db.select({ dec: decisions, card: { id: cards.id, number: cards.number, title: cards.title, deletedAt: cards.deletedAt, archivedAt: cards.archivedAt }, board: { name: boards.name, prefix: boards.prefix, deletedAt: boards.deletedAt } })
    .from(decisions).innerJoin(boards, eq(boards.id, decisions.boardId)).leftJoin(cards, eq(cards.id, decisions.cardId))
    .where(and(eq(decisions.status, "open"), isNull(decisions.archivedAt), sql`${decisions.toId} is not null`, lte(sql`coalesce(${decisions.reopenedAt}, ${decisions.createdAt})`, cutoff), eq(boards.workspaceId, decisions.workspaceId), isNull(boards.deletedAt), sql`(${cards.id} is null or ${cards.deletedAt} is null)`))
    .limit(5000);
  if (!open.length) return { emails: 0, dms: 0 };
  const thread = await d.db.select({ decisionId: decisionMessages.decisionId, authorType: decisionMessages.authorType, kind: decisionMessages.kind, createdAt: decisionMessages.createdAt }).from(decisionMessages)
    .where(and(inArray(decisionMessages.decisionId, open.map((o) => o.dec.id)), isNull(decisionMessages.deletedAt)));
  const waiting = open.filter((o) => lastEventBy(o.dec, thread.filter((m) => m.decisionId === o.dec.id)).by !== "user");
  const byUser = new Map<string, typeof waiting>();
  for (const o of waiting) { const k = o.dec.toId as string; byUser.set(k, [...(byUser.get(k) ?? []), o]); }
  let emails = 0, dms = 0;
  for (const [userId, list] of byUser) {
    try {
      const { prefs } = await prefsOf(d.db, userId);
      if (!isActive(prefs, now)) continue;
      const seen = await lastSeen(d.db, userId);
      if (seen && now.getTime() - seen.getTime() < HOUR) continue; // opened Kumiban this hour
      const steps = new Map((await d.db.select().from(decisionReminders).where(and(eq(decisionReminders.userId, userId), inArray(decisionReminders.decisionId, list.map((o) => o.dec.id))))).map((r) => [r.decisionId, r]));
      const dueNow = list.map((o) => ({ o, waitFrom: o.dec.reopenedAt ?? o.dec.createdAt })).map((x) => ({ ...x, step: reminderDue(x.waitFrom, steps.get(x.o.dec.id)) })).filter((x) => x.step.at <= now);
      if (!dueNow.length) continue;
      const [user] = await d.db.select({ email: users.email, verified: users.emailVerifiedAt }).from(users).where(eq(users.id, userId));
      if (!user) continue;
      const doEmail = !!user.verified && wants(prefs, "reminder", "email");
      const slack = wants(prefs, "reminder", "slack") ? await slackTarget(d, userId) : null;
      // 1.25.0: push, the same backoff; one push per run covering the decisions due
      const vapid = d.push && d.env.push && wants(prefs, "reminder", "push") ? d.env.push : null;
      const subs = vapid ? await enabledSubs(d.db, userId) : [];
      if (!doEmail && !(slack && d.slack) && !subs.length) continue;
      const sees = visibility(d.db, userId);
      const visibleDue = [];
      for (const x of dueNow) if (await sees(x.o.dec.workspaceId, x.o.dec.boardId)) visibleDue.push(x);
      if (!visibleDue.length) continue;
      const visible = visibleDue.map((x) => x.o);
      // the next step for each decision sent; written after the first channel goes out, the same values either time
      const rows = visibleDue.map((x) => ({ decisionId: x.o.dec.id, userId, workspaceId: x.o.dec.workspaceId, waitFrom: x.waitFrom, sent: x.step.sent + 1, lastAt: now }));
      const advance = () => d.db.insert(decisionReminders).values(rows).onConflictDoUpdate({ target: [decisionReminders.decisionId, decisionReminders.userId], set: { waitFrom: sql`excluded.wait_from`, sent: sql`excluded.sent`, lastAt: sql`excluded.last_at` } });
      const sorted = [...visible].sort((a, b) => (a.dec.reopenedAt ?? a.dec.createdAt).getTime() - (b.dec.reopenedAt ?? b.dec.createdAt).getTime());
      const nm = await namesFor(d.db, sorted.map((o) => o.dec));
      const slugs = new Map((await d.db.select({ id: workspaces.id, slug: workspaces.slug }).from(workspaces).where(inArray(workspaces.id, [...new Set(sorted.map((o) => o.dec.workspaceId))]))).map((w) => [w.id, w.slug]));
      // id and options: the Slack reminder's option buttons (1.12.0); the email ignores them
      const items = sorted.map((o) => ({ id: o.dec.id, options: o.dec.options.map((x) => ({ key: x.key, label: x.label })), url: decisionUrl(d.env.appUrl, { ...o.dec, ws: slugs.get(o.dec.workspaceId) ?? o.dec.workspaceId }), title: o.dec.title, asker: nm(o.dec), board: o.board.name, waiting: waited(now.getTime() - (o.dec.reopenedAt ?? o.dec.createdAt).getTime()) }));
      const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, (sorted[0] as (typeof sorted)[number]).dec.workspaceId));
      // one reminder covers every workspace: minimal when any of them asks for it
      const minimal = [...(await minimalIn(d.db, userId, sorted.map((o) => o.dec.workspaceId))).values()].some(Boolean);
      if (doEmail) {
        await d.mailer.send(reminderEmail({ appUrl: d.env.appUrl, to: user.email, workspace: w?.name ?? "Kumiban", minimal, unsubscribeUrl: await unsubscribeUrl(d.db, d.env.appUrl, userId, "reminder", now) }, items, (items[0] as (typeof items)[number]).waiting));
        await advance(); emails++;
      }
      if (slack && d.slack) {
        // one reminder covers every workspace: Open Decisions goes to the oldest question's workspace
        const first = (sorted[0] as (typeof sorted)[number]).dec.workspaceId, decisionsUrl = wsLink(d.env.appUrl, slugs.get(first) ?? first, "decisions");
        await d.slack.postDm(slack.token, slack.slackUserId, minimal ? minimalReminder({ count: items.length, oldest: (items[0] as (typeof items)[number]).waiting, url: decisionsUrl, workspace: w?.name ?? "Kumiban" }) : reminderPost(items, d.env.appUrl, decisionsUrl));
        await advance(); dms++;
      }
      if (subs.length && vapid && d.push) {
        const first = (sorted[0] as (typeof sorted)[number]).dec.workspaceId, one = items.length === 1 ? (items[0] as (typeof items)[number]) : null;
        const oldest = items[0] as (typeof items)[number];
        const f = pushFormat({ kind: "reminder", workspace: w?.name ?? "Kumiban", board: one ? one.board : null, count: items.length, when: oldest.waiting, item: oldest.title, minimal });
        const r = await pushTo({ db: d.db, push: d.push, vapid }, subs, { ...f, url: one ? one.url : wsLink(d.env.appUrl, slugs.get(first) ?? first, "decisions"), tag: "reminder" }, now);
        if (r.sent) await advance();
      }
    } catch (e) { console.error(JSON.stringify({ level: "error", msg: "reminder failed", user: userId, error: safeError(e) })); }
  }
  return { emails, dms };
}
async function namesFor(db: DB, decs: (typeof decisions.$inferSelect)[]) {
  const aIds = decs.filter((x) => x.fromType === "agent" && x.fromId).map((x) => x.fromId as string), uIds = decs.filter((x) => x.fromType === "user" && x.fromId).map((x) => x.fromId as string);
  const [as, us] = await Promise.all([
    aIds.length ? db.select({ id: agents.id, name: agents.name, ws: agents.workspaceId }).from(agents).where(inArray(agents.id, aIds)) : Promise.resolve([]),
    uIds.length ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, uIds)) : Promise.resolve([]),
  ]);
  return (x: typeof decisions.$inferSelect) => (x.fromType === "agent" ? as.find((a) => a.id === x.fromId && a.ws === x.workspaceId)?.name : us.find((u) => u.id === x.fromId)?.name) ?? "Someone";
}
