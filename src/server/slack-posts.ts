// SPDX-License-Identifier: FSL-1.1-MIT
// Sending workspace Slack channel posts (1.12.0; queued by src/server/slack-channels.ts). The sweep claims due
// slack_posts rows with FOR UPDATE SKIP LOCKED and a lease (like webhook deliveries), renders each from its snapshot and
// the rows it names, and posts it with the workspace's bot token. Retries: a 429 waits for Slack's Retry-After; a 5xx,
// a timeout or a network error backs off (1 min, 5 min, 30 min, 2 h, 6 h, 15 h), then gives up. A channel Slack refuses
// for good (deleted, archived, the app not in a private channel, the token revoked) marks the mapping broken, fails its
// waiting posts and posts nothing more there until someone saves it again in Settings › Slack.
//   Text people or agents wrote never becomes Slack markup: &, < and > are escaped (mx in notify/slack.ts; in the blocks
//   and in the notification text), every "@" gets
//   a word joiner after it so @channel, @here and @names stay plain text, and chat.postMessage goes with parse "none"
//   and link_names off.
import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { Deps } from "./http.ts";
import type { SlackEvent } from "./db/schema.ts";
import { attachments, auditLog, boards, cards, comments, decisionMessages, decisions, slackChannels, slackInstallations, slackPosts, slackWorkspaces, workspaces } from "./db/schema.ts";
import { names } from "./decisions.ts";
import { cardLink, decisionLink } from "./addresses.ts";
import { EVENT_LABEL } from "../shared/webhook-events.ts";
import type { SlackMessage } from "./notify/slack.ts";
import { SlackError, answerPost, channelPost, commentPost, minimalChannelPost, mx, open, questionOne } from "./notify/slack.ts";
import { ago } from "./notify/deliver.ts";
import { BACKOFF_MS, MAX_ATTEMPTS } from "./webhooks.ts";
import { log, safeError } from "./observe.ts";

type D = Pick<Deps, "db" | "env" | "slack">;
type Post = typeof slackPosts.$inferSelect;
const LEASE_MS = 2 * 60e3, BATCH = 50;

// "@" followed by a word joiner (U+2060): Slack shows it as written and never pings anyone
export const noPing = (s: string) => s.replace(/@/g, "@⁠");

// Slack's answers that won't fix themselves, and what Settings › Slack says about the broken channel
const BROKEN: Record<string, string> = {
  channel_not_found: "The channel was deleted, or Kumiban can’t see it.",
  is_archived: "The channel was archived.",
  channel_is_archived: "The channel was archived.",
  not_in_channel: "The Kumiban app isn’t in this private channel. Invite it, then save the channel again.",
  restricted_action: "This channel doesn’t let apps post.",
  token_revoked: "Slack disconnected the Kumiban app. Connect Slack again.",
  token_expired: "Slack disconnected the Kumiban app. Connect Slack again.",
  invalid_auth: "Slack disconnected the Kumiban app. Connect Slack again.",
  not_authed: "Slack disconnected the Kumiban app. Connect Slack again.",
  account_inactive: "Slack disconnected the Kumiban app. Connect Slack again.",
  team_access_not_granted: "Slack disconnected the Kumiban app. Connect Slack again.",
  missing_scope: "The Kumiban app is missing a permission. Connect Slack again.",
};
// worth trying again: Slack was busy or down, or the request never got an answer
const RETRY = /^(ratelimited|http_5\d\d|internal_error|fatal_error|service_unavailable|request_timeout)$/;
export const brokenReason = (code: string) => BROKEN[code] ?? null;

/* ---------- what a post says ---------- */
interface Ref { type: string; id: string | null }
type Data = {
  actor?: Ref; board?: { id?: string; name?: string }; board_id?: string; card_id?: string; comment_id?: string; owner_user_id?: string;
  card?: { id?: string; ref?: string; title?: string; path?: string; list?: { name?: string } } | null;
  decision?: { id?: string; title?: string; from?: Ref; to_user_id?: string | null; options?: { key: string; label: string }[]; answer?: { option?: string; label?: string | null; note?: string | null; by_user_id?: string | null } | null };
};
// the message for one post, or why it can't go out any more (its board became private or was deleted, its card or
// comment is gone). Everything is read in the post's workspace.
export async function renderPost(db: DB, appUrl: string, p: Post, now: Date): Promise<SlackMessage | { skip: string }> {
  const ws = p.workspaceId, data = ((p.payload as { data?: Data }).data ?? {}) as Data, event = p.event;
  const boardId = data.board?.id ?? data.board_id;
  const [b] = boardId ? await db.select({ id: boards.id, name: boards.name, prefix: boards.prefix, visibility: boards.visibility, deletedAt: boards.deletedAt }).from(boards).where(and(eq(boards.id, boardId), eq(boards.workspaceId, ws))) : [];
  if (!b || b.deletedAt || b.visibility === "private") return { skip: "The board is private or deleted now." };
  const [w] = await db.select({ name: workspaces.name, slug: workspaces.slug, minimal: workspaces.minimalEmail }).from(workspaces).where(eq(workspaces.id, ws));
  if (!w) return { skip: "The workspace is gone." };
  const toRef: Ref | undefined = data.decision?.to_user_id ? { type: "user", id: data.decision.to_user_id } : undefined;
  const who = [data.actor, data.decision?.from, toRef, data.decision?.answer?.by_user_id ? { type: "user", id: data.decision.answer.by_user_id } : undefined].filter((x): x is Ref => !!x && !!x.id);
  const nm = await names(db, ws, who);
  const nameOf = (r: Ref | undefined, fallback: string) => noPing((r?.id ? nm.get(`${r.type}:${r.id}`)?.name : null) ?? (r?.type === "system" ? "Kumiban" : fallback));
  const label = EVENT_LABEL[event] ?? event, board = noPing(b.name);
  // the card: from the snapshot, or (a comment) read by id
  let card: { ref: string; title: string; url: string } | null = null;
  if (data.card?.ref && data.card.path) card = { ref: data.card.ref, title: noPing(data.card.title ?? ""), url: appUrl + data.card.path };
  else if (data.card_id) {
    const [k] = await db.select({ number: cards.number, title: cards.title, deletedAt: cards.deletedAt }).from(cards).where(and(eq(cards.id, data.card_id), eq(cards.workspaceId, ws)));
    if (!k || k.deletedAt) return { skip: "The card is deleted." };
    card = { ref: `${b.prefix}-${k.number}`, title: noPing(k.title), url: cardLink(appUrl, w.slug, b, k.number) };
  }
  // the decision: the snapshot's words, the row's number for its short link
  const dec = data.decision?.id ? data.decision : null;
  const [row] = dec?.id ? await db.select({ number: decisions.number }).from(decisions).where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, ws))) : [];
  const decUrl = dec ? decisionLink(appUrl, w.slug, { number: row?.number ?? null }) : null, num = row?.number ? `D-${row.number}` : "";
  const url = decUrl ?? card?.url;
  if (!url) return { skip: "Nothing to link to." };
  // 1.14.1: a channel is everyone, so a new decision names the person it waits on, never "you" ("someone" if unknown)
  const waitingOn = nameOf(toRef, "someone");
  if (w.minimal) return minimalChannelPost({ label: event === "decision.created" && dec ? `A decision is waiting on ${waitingOn}` : label, ref: card?.ref ?? (num || null), url, workspace: noPing(w.name) });
  const title = noPing(dec?.title ?? "");
  if (event === "decision.created" && dec) {
    return questionOne({ waitingOn, num, url, title, asker: nameOf(dec.from, "An agent"), board, card, options: (dec.options ?? []).map((o) => ({ key: noPing(o.key), label: noPing(o.label) })), ago: ago(now.getTime() - p.createdAt.getTime(), now) });
  }
  if (event === "decision.answered" && dec) {
    const a = dec.answer, option = a?.label ? `${a.option === "other" ? "" : `${noPing(a.option ?? "")} · `}${noPing(a.label)}` : null;
    return answerPost({ num, answerer: a?.by_user_id ? nameOf({ type: "user", id: a.by_user_id }, "Someone") : nameOf(data.actor, "Someone"), url, title, option, note: a?.note ? noPing(a.note) : null, asker: nameOf(dec.from, "an agent"), board, card: card ? { ref: card.ref, url: card.url } : null });
  }
  if (event === "comment.created" && card && data.comment_id) {
    const [c] = await db.select({ body: comments.body, deletedAt: comments.deletedAt }).from(comments).where(and(eq(comments.id, data.comment_id), eq(comments.workspaceId, ws)));
    if (!c || c.deletedAt) return { skip: "The comment is deleted." };
    const [f] = await db.select({ n: sql<number>`count(*)::int` }).from(attachments).where(and(eq(attachments.commentId, data.comment_id), eq(attachments.workspaceId, ws)));
    return commentPost({ items: [{ actor: nameOf(data.actor, "Someone"), excerpt: noPing(c.body) }], where: `${card.ref} ${card.title}`, url: card.url, replyUrl: card.url, board, files: Number(f?.n ?? 0), ago: ago(now.getTime() - p.createdAt.getTime(), now), card: true });
  }
  // 1.14.0: a comment on a decision: the comment layout, as a card comment, linked to the decision
  if (event === "decision.commented" && dec?.id && decUrl && data.comment_id) {
    const [c] = await db.select({ body: decisionMessages.body, deletedAt: decisionMessages.deletedAt }).from(decisionMessages).where(and(eq(decisionMessages.id, data.comment_id), eq(decisionMessages.decisionId, dec.id), eq(decisionMessages.workspaceId, ws)));
    if (!c || c.deletedAt) return { skip: "The comment is deleted." };
    const [f] = await db.select({ n: sql<number>`count(*)::int` }).from(attachments).where(and(eq(attachments.commentId, data.comment_id), eq(attachments.decisionId, dec.id), eq(attachments.workspaceId, ws)));
    return commentPost({ items: [{ actor: nameOf(data.actor, "Someone"), excerpt: noPing(c.body) }], where: num ? `${num} ${title}` : title, url: decUrl, replyUrl: decUrl, board, files: Number(f?.n ?? 0), ago: ago(now.getTime() - p.createdAt.getTime(), now), card: false });
  }
  // the events with no DM of their own: card created, moved or given an owner; a decision passed on, withdrawn or handed
  const owner = data.owner_user_id ? (await names(db, ws, [{ type: "user", id: data.owner_user_id }])).get(`user:${data.owner_user_id}`)?.name : null;
  const ctx = [num, board, event === "card.moved" && data.card?.list?.name ? noPing(data.card.list.name) : "", owner ? noPing(owner) : "", nameOf(data.actor, "")].filter(Boolean);
  return dec
    ? channelPost({ label, where: title, url, context: [...ctx, ...(card ? [card.ref] : [])] })
    : channelPost({ label, where: card ? `${card.ref} ${card.title}` : label, url, context: ctx });
}

/* ---------- the sweep ---------- */
// ids: the posts an event named (the inngest driver); without them, everything due
export async function deliverSlackPosts(d: D, now: Date, ids?: string[]) {
  if (!d.slack || !d.env.slack) return { posted: 0, failed: 0 };
  const api = d.slack, key = d.env.slack.tokenKey;
  const claimed = await d.db.transaction(async (tx) => {
    const rows = await tx.select({ id: slackPosts.id }).from(slackPosts).where(and(eq(slackPosts.status, "pending"), lte(slackPosts.nextAt, now), ...(ids?.length ? [inArray(slackPosts.id, ids)] : []))).orderBy(asc(slackPosts.nextAt)).limit(BATCH).for("update", { skipLocked: true });
    if (!rows.length) return [];
    return tx.update(slackPosts).set({ nextAt: new Date(now.getTime() + LEASE_MS) }).where(inArray(slackPosts.id, rows.map((r) => r.id))).returning();
  });
  let posted = 0, failed = 0;
  const fail = (p: Post, error: string, attempts = p.attempts) => d.db.update(slackPosts).set({ status: "failed", attempts, error }).where(and(eq(slackPosts.id, p.id), eq(slackPosts.workspaceId, p.workspaceId)));
  for (const p of claimed) {
    const [m] = await d.db.select().from(slackChannels).where(and(eq(slackChannels.id, p.channelMapId), eq(slackChannels.workspaceId, p.workspaceId)));
    if (!m || m.brokenAt) { await fail(p, "The channel is broken."); failed++; continue; }
    const [conn] = await d.db.select({ enc: slackInstallations.botTokenEnc }).from(slackWorkspaces).innerJoin(slackInstallations, eq(slackInstallations.id, slackWorkspaces.installationId)).where(eq(slackWorkspaces.workspaceId, p.workspaceId));
    if (!conn) { await fail(p, "Slack isn’t connected."); failed++; continue; }
    let token: string;
    try { token = open(key, conn.enc); } catch { await fail(p, "The bot token can’t be read: check ENCRYPTION_KEY (and SLACK_TOKEN_KEY for tokens from before 1.17.0)."); failed++; continue; }
    const msg = await renderPost(d.db, d.env.appUrl, p, now);
    if ("skip" in msg) { await fail(p, msg.skip); failed++; continue; }
    msg.text = mx(msg.text); // the notification text is mrkdwn too: escaped like the blocks
    const attempts = p.attempts + 1;
    try {
      await api.postMessage(token, m.channelId, msg);
      await d.db.update(slackPosts).set({ status: "ok", attempts, error: null, sentAt: now }).where(eq(slackPosts.id, p.id));
      posted++;
    } catch (e) {
      failed++;
      const code = e instanceof SlackError ? e.code : "network_error", reason = brokenReason(code);
      if (reason) { await fail(p, code, attempts); await markBroken(d.db, m, reason, now); continue; }
      const retry = !(e instanceof SlackError) || RETRY.test(code);
      if (!retry || attempts >= MAX_ATTEMPTS) { await fail(p, code, attempts); continue; }
      const wait = e instanceof SlackError && e.retryAfter !== null ? Math.max(1, e.retryAfter) * 1000 : BACKOFF_MS[attempts - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1]!;
      await d.db.update(slackPosts).set({ attempts, error: code, nextAt: new Date(now.getTime() + wait) }).where(eq(slackPosts.id, p.id));
      if (!(e instanceof SlackError)) log("warn", "slack post failed", { post: p.id, error: safeError(e) });
    }
  }
  return { posted, failed };
}

// a channel Slack refuses for good: broken, its waiting posts failed, and an audit row (Settings › Audit log)
async function markBroken(db: DB, m: typeof slackChannels.$inferSelect, reason: string, now: Date) {
  const [x] = await db.update(slackChannels).set({ brokenAt: now, brokenReason: reason, updatedAt: now }).where(and(eq(slackChannels.id, m.id), eq(slackChannels.workspaceId, m.workspaceId), isNull(slackChannels.brokenAt))).returning({ id: slackChannels.id });
  if (!x) return; // another process got there first
  await db.update(slackPosts).set({ status: "failed", error: "The channel is broken." }).where(and(eq(slackPosts.channelMapId, m.id), eq(slackPosts.workspaceId, m.workspaceId), eq(slackPosts.status, "pending")));
  await db.insert(auditLog).values({ workspaceId: m.workspaceId, actorType: "system", actorId: null, action: "slack_channel_broken", target: `${m.id}:#${m.channelName}`, ip: null, createdAt: now });
  log("warn", "slack channel broken", { channel: m.id, workspace: m.workspaceId });
}
