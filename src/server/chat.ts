// SPDX-License-Identifier: FSL-1.1-MIT
// Chat between people and agents (SPEC §6.3a, §7.2, "Chat panel", "Sessions, repositories and boards"). One
// conversation per agent and person. Routing: a person's message is about a board (picked, or from what they were
// viewing); it goes to the agent's live session on that board, or waits for the next session there. Sent "To" one
// live session, only that session reads it; once that session ends it falls back to the board. Each message is taken
// by one session (claimed_session_id); another session gets it only if that one stops before answering.
// v1.3.0 (SPEC §6.3a): a message sent in a session's own chat (thread_session_id) goes to that session only, is
// never re-offered to another, and the session's replies to it stay in that chat. Everything else is the main chat.
import { uploadLimitMb } from "./billing.ts";
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { ChatRef } from "./db/schema.ts";
import { agentSessions, agents, attachments, boards, cards, decisions, dmMessages, dmRecipients, lists, sessionCards, users, workspaceMembers } from "./db/schema.ts";
import type { Ag, Session } from "./agents/core.ts";
import { STREAM_GONE_MS, hasHello } from "./sessions.ts";
import { holdsTo } from "../shared/session-status.ts";
import { routeSession } from "../shared/chat-route.ts";
import { AgentError, ENDED_MS, boardsFor, sessionState, notPaused, perm } from "./agents/core.ts";
import { boardAccess, chatTakeoverLine, wake } from "./decisions.ts";
import { canSee } from "./access.ts";
import { agentFiles, agentLinks, storeFiles } from "./agents/files.ts";
import { asAgentSees } from "./agents/decisions.ts";
import type { Deps } from "./http.ts";
import { emit } from "./live.ts";
import { publish } from "./events.ts";
import { UUID_RE as UUID } from "../shared/ids.ts";

type Board = typeof boards.$inferSelect;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Dm = typeof dmMessages.$inferSelect;
const need: (ok: unknown, status: AgentError["status"], msg: string) => asserts ok = (ok, status, msg) => { if (!ok) throw new AgentError(status, msg); };

export const CTX_MESSAGES = 30, CTX_CHARS = 24e3; // conversation context: the last 30 messages, about 6k tokens
export const CLAIM_DAYS = 7; // unread messages older than this are no longer offered to new sessions
export const isLive = (s: Pick<Session, "endedAt" | "lastSeenAt"> & { streamedAt?: Date | null } | null | undefined, now: Date) => sessionState(s, now) === "live";
// not ended: live or idle. An idle session keeps the messages sent to it and the ones it took (1.2.0)
export const isOpen = (s: Pick<Session, "endedAt" | "lastSeenAt"> & { streamedAt?: Date | null } | null | undefined, now: Date) => sessionState(s, now) !== "ended";

/* ---------- references: cards, boards and decisions attached to a message ---------- */
export interface Resolved { ref: ChatRef; board: Board; label: string; code: string; card?: typeof cards.$inferSelect; decision?: typeof decisions.$inferSelect }
// the item behind a ref, in this workspace, or null when it's gone; callers decide who may see it (by its board)
export async function resolveRef(db: DB, ws: string, r: ChatRef, cache = new Map<string, Resolved | null>()): Promise<Resolved | null> {
  const key = `${r.type}:${r.id}`;
  if (cache.has(key)) return cache.get(key)!;
  let out: Resolved | null = null;
  if (r.type === "board") {
    const [b] = await db.select().from(boards).where(and(eq(boards.id, r.id), eq(boards.workspaceId, ws), isNull(boards.deletedAt)));
    if (b) out = { ref: r, board: b, label: b.name, code: b.prefix };
  } else if (r.type === "card") {
    const [x] = await db.select({ k: cards, b: boards }).from(cards).innerJoin(boards, eq(boards.id, cards.boardId)).where(and(eq(cards.id, r.id), eq(cards.workspaceId, ws), isNull(cards.deletedAt), isNull(boards.deletedAt)));
    if (x) out = { ref: r, board: x.b, card: x.k, label: x.k.title, code: `${x.b.prefix}-${x.k.number}` };
  } else {
    const [x] = await db.select({ d: decisions, b: boards }).from(decisions).innerJoin(boards, eq(boards.id, decisions.boardId)).where(and(eq(decisions.id, r.id), eq(decisions.workspaceId, ws), isNull(boards.deletedAt)));
    if (x) out = { ref: r, board: x.b, decision: x.d, label: x.d.title, code: "Decision" };
  }
  cache.set(key, out);
  return out;
}
// the board a message is about: picked, else what the person was viewing, else the first reference
export function messageBoard(picked: string | null | undefined, rs: (Resolved | null)[]) {
  return picked ?? rs.find((x) => x)?.board.id ?? null;
}

// 1.21.3 (SPEC §6.3a "Which session gets it"): the session a main-chat message goes to when the person didn't pick one
// (src/shared/chat-route.ts): an open session on the message's board (the one working on its card first), else null
// (it waits for the next session there); with no board, the session this person last chatted with, then the newest
export async function lastChatted(db: DB | Tx, ws: string, agentId: string, userId: string) {
  const [r] = await db.select({ sid: sql<string | null>`coalesce(${dmMessages.fromSessionId}, ${dmMessages.claimedSessionId})` }).from(dmMessages)
    .where(and(eq(dmMessages.workspaceId, ws), eq(dmMessages.agentId, agentId), eq(dmMessages.userId, userId), isNull(dmMessages.threadSessionId), sql`coalesce(${dmMessages.fromSessionId}, ${dmMessages.claimedSessionId}) is not null`))
    .orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(1);
  return r?.sid ?? null;
}
export async function routeChat(db: DB | Tx, o: { ws: string; agentId: string; userId: string; boardId: string | null; cardId: string | null; now: Date }) {
  const ss = await db.select().from(agentSessions).where(and(eq(agentSessions.agentId, o.agentId), eq(agentSessions.workspaceId, o.ws), isNull(agentSessions.endedAt), gt(agentSessions.lastSeenAt, new Date(o.now.getTime() - ENDED_MS))));
  // 1.21.4: never a session that hasn't said hello
  const open = ss.filter((s) => isOpen(s, o.now) && hasHello(s));
  if (!open.length) return null;
  const held = await db.select({ cardId: sessionCards.cardId, sessionId: sessionCards.sessionId }).from(sessionCards).where(and(eq(sessionCards.workspaceId, o.ws), inArray(sessionCards.sessionId, open.map((s) => s.id))));
  return routeSession(open.map((s) => ({ id: s.id, boardId: s.boardId, cardIds: held.filter((h) => h.sessionId === s.id).map((h) => h.cardId), lastSeenAt: s.lastSeenAt.getTime(), open: true })),
    { boardId: o.boardId, cardId: o.cardId, lastChatted: o.boardId ? null : await lastChatted(db, o.ws, o.agentId, o.userId) });
}

// 1.23.1 (SPEC §6.3a "To: all sessions on a board"): who a broadcast goes to, read when it is sent: every open session
// of the agent on that board that said hello, subagents left out
export async function boardSessions(db: DB | Tx, o: { ws: string; agentId: string; boardId: string; now: Date }) {
  const ss = await db.select().from(agentSessions).where(and(eq(agentSessions.agentId, o.agentId), eq(agentSessions.workspaceId, o.ws), eq(agentSessions.boardId, o.boardId), isNull(agentSessions.endedAt), isNull(agentSessions.parentSessionId), gt(agentSessions.lastSeenAt, new Date(o.now.getTime() - ENDED_MS))));
  return ss.filter((s) => isOpen(s, o.now) && hasHello(s));
}
export const BROADCAST_NOTE = "Sent to every open session of yours on this board, this one included. Answer for this session only, briefly, with send_message reply_to.";

/* ---------- the agent's side: read_messages and send_message ---------- */
async function names(db: DB, ids: string[]) {
  const u = [...new Set(ids)];
  return new Map((u.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, u)) : []).map((x) => [x.id, x.name]));
}
// with each person's IANA zone (v1.3.0), for read_messages
async function people(db: DB, ids: string[]) {
  const u = [...new Set(ids)];
  return new Map((u.length ? await db.select({ id: users.id, name: users.name, tz: users.timeZone }).from(users).where(inArray(users.id, u)) : []).map((x) => [x.id, x]));
}
async function agentRef(ag: Ag, vis: Map<string, Board>, r: ChatRef | null, cache: Map<string, Resolved | null>) {
  if (!r) return null;
  const x = await resolveRef(ag.d.db, ag.agent.workspaceId, r, cache);
  // a snapshot only when the agent can see it; otherwise only that something was attached
  if (!x || !vis.has(x.board.id) || x.card?.archivedAt) return { type: r.type, note: "not visible to this agent" };
  if (x.card) {
    const [l] = await ag.d.db.select({ name: lists.name }).from(lists).where(eq(lists.id, x.card.listId));
    return { type: "card", id: x.code, title: x.card.title, board: x.board.prefix, list: l?.name ?? null, done: x.card.done, hint: "read it with get_card" };
  }
  if (x.decision) return { type: "decision", id: x.decision.id, question: x.decision.title, status: (await asAgentSees(ag, x.decision)).status, board: x.board.prefix, hint: "read it with get_decision" };
  return { type: "board", id: x.board.prefix, name: x.board.name };
}
async function messagesOut(ag: Ag, ms: Dm[]) {
  const db = ag.d.db, vis = new Map((await boardsFor(ag)).map((b) => [b.id, b])), cache = new Map<string, Resolved | null>();
  const nm = await people(db, ms.map((m) => m.userId));
  const files = ms.length ? await db.select().from(attachments).where(and(inArray(attachments.dmMessageId, ms.map((m) => m.id)), eq(attachments.workspaceId, ag.agent.workspaceId), isNull(attachments.deletedAt), eq(attachments.status, "ready"))) : [];
  const bc = await recipientCounts(db, ag.agent.workspaceId, ms);
  const out = [];
  for (const m of ms) {
    const b = m.boardId ? vis.get(m.boardId) : undefined;
    const fs = await Promise.all(files.filter((f) => f.dmMessageId === m.id).map(async (f) => ({ name: f.fileName, mime: f.mime, size: f.size, url: await ag.d.storage.downloadUrl(f.storageKey, { fileName: f.fileName, mime: f.mime, inline: false }) })));
    out.push({
      id: m.id, from: m.sender === "agent" ? "you" : m.sender === "system" ? "Kumiban" : nm.get(m.userId)?.name ?? "Someone", person_id: m.userId,
      ...(m.sender === "user" ? { time_zone: nm.get(m.userId)?.tz ?? null } : {}), text: m.body, at: m.createdAt.toISOString(), at_ms: m.createdAt.getTime(),
      // sent in this session's own chat: only this session gets it, and a reply_to reply stays there
      ...(m.threadSessionId ? { thread: "session" as const } : {}),
      // 1.23.1: sent to all of this agent's open sessions on the board
      ...(m.broadcast ? { to: "all_sessions" as const, broadcast: { sessions: bc.get(m.id)?.n ?? 0, note: BROADCAST_NOTE } } : {}),
      ...(b ? { board: { id: b.prefix, name: b.name } } : {}),
      ...(m.context ? { context: { ...(await agentRef(ag, vis, m.context, cache)), note: "sent while the person was viewing this" } } : {}),
      ...(m.refs.length ? { refs: await Promise.all(m.refs.map((r) => agentRef(ag, vis, r, cache))) } : {}),
      ...(fs.length ? { attachments: fs } : {}),
      ...(m.links.length ? { links: m.links } : {}),
    });
  }
  return out;
}

// 1.10.1: messages before the given one in the stored order, (created_at, seq) < the cursor's. The cursor's
// values are read in SQL so its microseconds are compared as stored. The caller has checked the cursor is in this chat.
export const beforeMessage = (ws: string, id: string) =>
  sql`(${dmMessages.createdAt}, ${dmMessages.seq}) < (select x.created_at, x.seq from dm_messages x where x.id = ${id} and x.workspace_id = ${ws})`;

// the conversation so far with each person: the latest messages verbatim, newest last, within the budget
// v1.3.0: a session's context is the main chat plus its own session chat, never another session's
const threadsOf = (ag: Pick<Ag, "session">) => (ag.session ? sql`(${dmMessages.threadSessionId} is null or ${dmMessages.threadSessionId} = ${ag.session.id})` : isNull(dmMessages.threadSessionId));
async function conversationWith(ag: Ag, userId: string) {
  const db = ag.d.db, a = ag.agent;
  const rows = await db.select().from(dmMessages).where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, userId), threadsOf(ag))).orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(CTX_MESSAGES);
  const [cnt] = await db.select({ n: sql<number>`count(*)::int` }).from(dmMessages).where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, userId), threadsOf(ag)));
  const all = await messagesOut(ag, rows.reverse());
  const recent: typeof all = [];
  let chars = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    const size = JSON.stringify(all[i]).length;
    if (recent.length && chars + size > CTX_CHARS) break;
    recent.unshift(all[i]!); chars += size;
  }
  const older = (cnt?.n ?? 0) - recent.length;
  return { person_id: userId, recent, older_messages: older, ...(older > 0 ? { history: `older messages: read_messages {history_before: "${recent[0]?.id}", person_id: "${userId}"}` } : {}) };
}

// SQL: the session with this id is open (not ended: isOpen), the same rule as sessionState
const openSessionSql = (id: typeof dmMessages.claimedSessionId, now: Date) =>
  sql`exists (select 1 from ${agentSessions} s where s.id = ${id} and s.ended_at is null and s.last_seen_at > (case when s.streamed_at is null then ${new Date(now.getTime() - ENDED_MS).toISOString()}::timestamptz else ${new Date(now.getTime() - STREAM_GONE_MS).toISOString()}::timestamptz end))`;

// person messages this session may take now (and, with take, takes them: one session per message)
export async function chatInbox(ag: Ag, since: number, o: { take: boolean }) {
  const db = ag.d.db, a = ag.agent, sess = ag.session, now = ag.d.now();
  const recent = and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.sender, "user"), isNull(dmMessages.handedToId),
    gt(dmMessages.createdAt, new Date(now.getTime() - CLAIM_DAYS * 86400e3)));
  // 1.23.1: a broadcast goes to its recipients only (below), never by the one-session rules
  const base = and(recent, eq(dmMessages.broadcast, false));
  const bc = await broadcastInbox(ag, since, recent);
  // 1.19.1: unread messages are read on their own, so messages already read can never push them past the 300 rows
  // (before, every message a session had taken this week was in the same oldest-first window, and a busy agent's new
  // message, even one sent "To" a live session, waited until older ones aged out of it)
  const fresh = await db.select().from(dmMessages).where(and(base, isNull(dmMessages.fetchedAt))).orderBy(asc(dmMessages.createdAt), asc(dmMessages.seq)).limit(300);
  // read ones only in the cases the filter below can return: this caller's own after `since`, a session chat's after
  // `since`, and ones taken by a session that is no longer open and wasn't answered (orphans), newest first
  const answeredSql = sql`exists (select 1 from dm_messages r where r.workspace_id = ${dmMessages.workspaceId} and r.agent_id = ${dmMessages.agentId} and r.user_id = ${dmMessages.userId} and r.sender = 'agent' and r.thread_session_id is null and r.created_at > ${dmMessages.createdAt})`;
  const read = await db.select().from(dmMessages).where(and(base, sql`${dmMessages.fetchedAt} is not null`, or(
    and(gt(dmMessages.createdAt, new Date(since)), sess ? or(eq(dmMessages.threadSessionId, sess.id), eq(dmMessages.claimedSessionId, sess.id)) : isNull(dmMessages.claimedSessionId)),
    and(sql`${dmMessages.claimedSessionId} is not null`, isNull(dmMessages.threadSessionId), sql`not ${openSessionSql(dmMessages.claimedSessionId, now)}`, sql`not ${answeredSql}`),
  ))).orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(300);
  const rows = [...fresh, ...read].sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime() || x.seq - y.seq);
  if (!rows.length && !bc.length) return [];
  const sids = [...new Set(rows.flatMap((m) => [m.targetSessionId, m.claimedSessionId]).filter((x): x is string => !!x))];
  const ss = sids.length ? await db.select().from(agentSessions).where(and(inArray(agentSessions.id, sids), eq(agentSessions.agentId, a.id))) : [];
  const live = (id: string | null) => !!id && isOpen(ss.find((s) => s.id === id), now);
  const holds = (id: string | null) => !!id && holdsTo(ss.find((s) => s.id === id), now);
  const replies = await db.select({ u: dmMessages.userId, at: sql<string>`max(${dmMessages.createdAt})` }).from(dmMessages)
    .where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.sender, "agent"), isNull(dmMessages.threadSessionId))).groupBy(dmMessages.userId);
  const answered = (m: Dm) => { const r = replies.find((x) => x.u === m.userId); return !!r && new Date(r.at).getTime() > m.createdAt.getTime(); };
  const mine = (m: Dm) => !!sess && m.claimedSessionId === sess.id;
  const ok = rows.filter((m) => {
    // a session chat's message: that session only, never re-offered (the chat is read-only once it ends)
    if (m.threadSessionId) return !!sess && m.threadSessionId === sess.id && (m.createdAt.getTime() > since || !m.fetchedAt);
    // sent "To" an open session: only that one reads it (1.19.1: a push session only while its stream is open)
    if (m.targetSessionId && holds(m.targetSessionId) && sess?.id !== m.targetSessionId) return false;
    // 1.21.4: a session that hasn't said hello takes no main-chat message (its tool results say to call hello first)
    if (sess && !hasHello(sess) && !mine(m)) return false;
    // 1.21.3: a message with a board goes only to a session on that board (or the one it was sent "To"); never to a
    // session with no board or on another board. Without a session (a custom agent) it is read as before
    if (sess && m.boardId && m.boardId !== sess.boardId && m.targetSessionId !== sess.id) return false;
    if (m.claimedSessionId && !mine(m) && live(m.claimedSessionId)) return false;
    // new: never read by any session; `since` only repeats what this caller itself took (a session its own claims,
    // a client without sessions what it fetched), never a message another session read or answered
    const isNew = !m.fetchedAt || (m.createdAt.getTime() > since && (mine(m) || (!sess && !m.claimedSessionId)));
    // taken by a session that stopped before answering: the next session gets it
    const orphan = !!m.claimedSessionId && !mine(m) && !live(m.claimedSessionId) && !answered(m);
    return isNew || orphan;
  });
  const order = <T extends Dm>(xs: T[]) => xs.sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime() || x.seq - y.seq);
  if (!o.take) return order([...ok, ...bc.map((r) => r.m)]);
  const bcTaken = await takeBroadcast(ag, bc);
  if (!ok.length) return bcTaken;
  const ids = ok.map((m) => m.id);
  // 1.6.3: fetched_at is the receipt's one column; a message taken for the first time (unread until now) is
  // the one that gets "Picked up" noted (pickUpChat)
  const unread = new Set(ok.filter((m) => !m.fetchedAt).map((m) => m.id));
  const taken = sess
    ? await db.update(dmMessages).set({ claimedSessionId: sess.id, fetchedAt: sql`coalesce(${dmMessages.fetchedAt}, ${now.toISOString()}::timestamptz)` })
      .where(and(inArray(dmMessages.id, ids), eq(dmMessages.workspaceId, a.workspaceId), sql`(${dmMessages.claimedSessionId} is null or ${dmMessages.claimedSessionId} = ${sess.id} or not ${openSessionSql(dmMessages.claimedSessionId, now)})`)).returning()
    : await db.update(dmMessages).set({ fetchedAt: sql`coalesce(${dmMessages.fetchedAt}, ${now.toISOString()}::timestamptz)` }).where(and(inArray(dmMessages.id, ids), eq(dmMessages.workspaceId, a.workspaceId))).returning();
  if (taken.length) for (const u of new Set(taken.map((m) => m.userId))) await emit(db, { type: "dm", ws: a.workspaceId, agent: a.id, users: [u] });
  return order([...taken.map((m) => ({ ...m, firstRead: unread.has(m.id) })), ...bcTaken]);
}

// 1.23.1: broadcasts this session is a recipient of and hasn't picked up, plus (like its own claims) the ones it picked up
// after `since`
async function broadcastInbox(ag: Ag, since: number, recent: ReturnType<typeof and>) {
  const sess = ag.session;
  if (!sess || !hasHello(sess)) return [];
  return ag.d.db.select({ m: dmMessages, at: dmRecipients.fetchedAt }).from(dmRecipients).innerJoin(dmMessages, eq(dmMessages.id, dmRecipients.messageId))
    .where(and(eq(dmRecipients.sessionId, sess.id), eq(dmRecipients.workspaceId, ag.agent.workspaceId), recent, eq(dmMessages.broadcast, true), or(isNull(dmRecipients.fetchedAt), gt(dmMessages.createdAt, new Date(since)))))
    .orderBy(asc(dmMessages.createdAt), asc(dmMessages.seq)).limit(100);
}
// takes them for this session: its own receipt (dm_recipients.fetched_at), and the message's fetched_at on the first
// pick-up of all, which is the one that gets "Picked up" noted (pickUpChat): one note per message, not one per session
async function takeBroadcast(ag: Ag, bc: { m: Dm; at: Date | null }[]) {
  if (!bc.length) return [];
  const db = ag.d.db, a = ag.agent, now = ag.d.now(), ids = bc.map((r) => r.m.id);
  const got = await db.update(dmRecipients).set({ fetchedAt: now }).where(and(eq(dmRecipients.sessionId, ag.session!.id), eq(dmRecipients.workspaceId, a.workspaceId), inArray(dmRecipients.messageId, ids), isNull(dmRecipients.fetchedAt))).returning({ id: dmRecipients.messageId });
  const first = got.length ? new Set((await db.update(dmMessages).set({ fetchedAt: now }).where(and(inArray(dmMessages.id, got.map((g) => g.id)), eq(dmMessages.workspaceId, a.workspaceId), isNull(dmMessages.fetchedAt))).returning({ id: dmMessages.id })).map((x) => x.id)) : new Set<string>();
  if (got.length) for (const u of new Set(bc.filter((r) => got.some((g) => g.id === r.m.id)).map((r) => r.m.userId))) await emit(db, { type: "dm", ws: a.workspaceId, agent: a.id, users: [u] });
  return bc.map((r) => ({ ...r.m, fetchedAt: r.m.fetchedAt ?? now, firstRead: first.has(r.m.id) }));
}

// a broadcast's recipients and how many of them picked it up, per message
export async function recipientCounts(db: DB | Tx, ws: string, ms: Pick<Dm, "id" | "broadcast">[]) {
  const ids = ms.filter((m) => m.broadcast).map((m) => m.id);
  const rows = ids.length ? await db.select({ id: dmRecipients.messageId, n: sql<number>`count(*)::int`, picked: sql<number>`(count(*) filter (where ${dmRecipients.fetchedAt} is not null))::int` }).from(dmRecipients)
    .where(and(inArray(dmRecipients.messageId, ids), eq(dmRecipients.workspaceId, ws))).groupBy(dmRecipients.messageId) : [];
  return new Map(rows.map((r) => [r.id, { n: r.n, picked: r.picked }]));
}

// read_messages' chat part: new messages, then the conversation with each person who wrote
export async function chatForAgent(ag: Ag, taken: Dm[]) {
  if (!taken.length) return { direct_messages: [], conversations: [] };
  const direct = await messagesOut(ag, taken);
  const people = [...new Set(taken.map((m) => m.userId))];
  return { direct_messages: direct, conversations: await Promise.all(people.map((u) => conversationWith(ag, u))) };
}
// older messages of one conversation (retrieval over history instead of a generated summary; see DECISIONS.md)
export async function chatHistory(ag: Ag, personId: string, before: string) {
  const db = ag.d.db, a = ag.agent;
  need(UUID.test(before) && UUID.test(personId), 404, `No message ${before} in your chat with that person.`);
  const [b] = await db.select().from(dmMessages).where(and(eq(dmMessages.id, before), eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, personId)));
  need(b, 404, `No message ${before} in your chat with that person.`);
  const rows = await db.select().from(dmMessages).where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, personId), threadsOf(ag), beforeMessage(a.workspaceId, b.id))).orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(50);
  return { person_id: personId, history: await messagesOut(ag, rows.reverse()), more: rows.length === 50 };
}

// an agent may message its owner and people who share a board with it (can see a board the agent
// can see). People can message any agent in the workspace; that doesn't widen who the agent can reach.
export async function canReach(ag: Pick<Ag, "d" | "agent" | "owner">, userId: string) {
  if (userId === ag.owner.userId) return true;
  const db = ag.d.db, a = ag.agent;
  const [p] = await db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, a.workspaceId), eq(workspaceMembers.userId, userId)));
  if (!p) return false;
  for (const b of await boardsFor(ag)) if (canSee(await boardAccess(db, b), { userId, role: p.role })) return true;
  return false;
}

// send_message without decision_id: a reply in the chat, with files and links
export async function chatSend(ag: Ag, x: { body: string; reply_to?: unknown; user_id?: unknown; attachments?: unknown; links?: unknown }) {
  notPaused(ag); perm(ag, "post");
  const db = ag.d.db, a = ag.agent, sess = ag.session, now = ag.d.now();
  let q: Dm | undefined;
  if (x.reply_to) {
    need(UUID.test(String(x.reply_to)), 404, `No message ${String(x.reply_to)} in your chat. Use the id from read_messages.`);
    [q] = await db.select().from(dmMessages).where(and(eq(dmMessages.id, String(x.reply_to)), eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.sender, "user")));
    need(q, 404, `No message ${String(x.reply_to)} in your chat. Use the id from read_messages.`);
    // another session's own chat isn't this session's to answer (v1.3.0)
    need(!q.threadSessionId || q.threadSessionId === sess?.id, 403, "That message was sent in another session's chat. Only that session answers it; a person can hand it over.");
  }
  let to = q?.userId ?? null;
  if (!to && x.user_id) {
    const who = String(x.user_id).trim().toLowerCase();
    const ps = await db.select({ id: users.id, name: users.name }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, a.workspaceId));
    to = (ps.find((p) => p.id === who) ?? ps.find((p) => p.name.toLowerCase() === who) ?? ps.find((p) => p.name.split(/\s+/)[0]!.toLowerCase() === who))?.id ?? null;
    need(to, 404, `No one called ${String(x.user_id)} in this workspace.`);
  }
  if (!to) {
    // whoever this session last heard from, else whoever wrote last, else the owner
    const [m] = await db.select({ u: dmMessages.userId }).from(dmMessages).where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.sender, "user"), sess ? eq(dmMessages.claimedSessionId, sess.id) : undefined)).orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(1);
    const [n] = m ? [] : await db.select({ u: dmMessages.userId }).from(dmMessages).where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.sender, "user"))).orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(1);
    to = m?.u ?? n?.u ?? ag.owner.userId;
  }
  // the reply stays in this session's own chat when it answers one of its messages, or when the person's latest message
  // this session took was sent there (v1.3.0); otherwise it goes to the main chat
  let thread: string | null = null;
  if (sess) {
    if (q) thread = q.threadSessionId;
    else {
      const [last] = await db.select({ t: dmMessages.threadSessionId }).from(dmMessages).where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, to), eq(dmMessages.sender, "user"), eq(dmMessages.claimedSessionId, sess.id))).orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(1);
      thread = last?.t === sess.id ? sess.id : null;
    }
  }
  const [member] = await db.select({ u: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, a.workspaceId), eq(workspaceMembers.userId, to)));
  need(member, 404, "That person is no longer in this workspace.");
  if (!(await canReach(ag, to))) {
    const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, to));
    throw new AgentError(403, `${u?.name ?? "That person"} can't be reached by this agent`);
  }
  const board = q?.boardId ?? sess?.boardId ?? null;
  // files are kept on a board, like people's chat files: the message's board, else the first board both can see
  const links = agentLinks(x.links);
  let fileBoard: Board | null = null;
  if (Array.isArray(x.attachments) && x.attachments.length) {
    const vis = await boardsFor(ag);
    const [p] = await db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, a.workspaceId), eq(workspaceMembers.userId, to)));
    const both: Board[] = [];
    for (const b of vis) if (p && canSee(await boardAccess(db, b), { userId: to, role: p.role })) both.push(b);
    fileBoard = both.find((b) => b.id === board) ?? both[0] ?? null;
    need(fileBoard, 400, "Files in chat are kept on a board you and that person can both see, and there is none. Send a link instead.");
  }
  const blobs = fileBoard ? agentFiles(ag, x.attachments, fileBoard, await uploadLimitMb(ag.d, fileBoard.workspaceId)) : [];
  await storeFiles(ag, blobs);
  // "Now replying from …" when another session answered before and has gone idle or ended (SPEC §6.2a)
  let line: string | null = null;
  // 1.23.1: replies to a broadcast come from several sessions by design, each tagged with its session, so no takeover line
  if (sess && !thread && !q?.broadcast) {
    const [prev] = await db.select().from(dmMessages).where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, to), eq(dmMessages.sender, "agent"), isNull(dmMessages.threadSessionId), sql`${dmMessages.fromSessionId} is not null`)).orderBy(desc(dmMessages.createdAt), desc(dmMessages.seq)).limit(1);
    if (prev?.fromSessionId && prev.fromSessionId !== sess.id) {
      const [ps] = await db.select().from(agentSessions).where(and(eq(agentSessions.id, prev.fromSessionId), eq(agentSessions.agentId, a.id)));
      line = chatTakeoverLine({ sessionId: prev.fromSessionId, live: isLive(ps, now), ended: !isOpen(ps, now) }, sess);
    }
  }
  const m = await db.transaction(async (tx) => {
    if (line) await tx.insert(dmMessages).values({ workspaceId: a.workspaceId, agentId: a.id, userId: to, sender: "system", body: line, boardId: board, fromSessionId: sess?.id ?? null, createdAt: new Date(now.getTime() - 1) });
    if (a.replyNote) await tx.update(agents).set({ replyNote: null, replyNoteAt: null }).where(and(eq(agents.id, a.id), eq(agents.workspaceId, a.workspaceId)));
    const [m] = await tx.insert(dmMessages).values({ workspaceId: a.workspaceId, agentId: a.id, userId: to, sender: "agent", body: x.body, links, boardId: board, fromSessionId: sess?.id ?? null, threadSessionId: thread, replyToId: q?.id ?? null, createdAt: now }).returning();
    for (const f of blobs) await tx.insert(attachments).values({ workspaceId: a.workspaceId, boardId: fileBoard!.id, dmMessageId: m!.id, purpose: "chat", uploaderType: "agent", uploaderId: a.id, fileName: f.name, mime: f.mime, size: f.bytes.byteLength, storageKey: f.key, status: "ready", createdAt: now });
    // a reply means the person's earlier messages were read (1.23.1: and a broadcast it answers, by this session)
    if (q?.broadcast && sess) await tx.update(dmRecipients).set({ fetchedAt: now }).where(and(eq(dmRecipients.messageId, q.id), eq(dmRecipients.sessionId, sess.id), isNull(dmRecipients.fetchedAt)));
    await tx.update(dmMessages).set({ fetchedAt: now }).where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.userId, to), eq(dmMessages.sender, "user"), isNull(dmMessages.fetchedAt), lt(dmMessages.createdAt, now)));
    // the person (bell, then email or Slack), the chat tabs, workspace webhooks (src/server/events.ts "chat.message")
    await publish(tx, { type: "chat.message", ws: a.workspaceId, actor: { type: "agent", id: a.id }, messageId: m!.id, now });
    return m!;
  });
  const nm = await names(db, [to]);
  return { id: m.id, to: { id: to, name: nm.get(to) ?? null }, body: m.body, at: m.createdAt.toISOString(), chat: thread ? "session" : "main", ...(blobs.length ? { attachments: blobs.map((f) => ({ name: f.name, mime: f.mime, size: f.bytes.byteLength })) } : {}), ...(links.length ? { links } : {}), ...(line ? { note: line } : {}) };
}

/* ---------- working on a reply (SPEC "Waiting for a slow reply") ---------- */
// The agent is working on a reply to a person while it has fetched a message of theirs and not answered since. busy
// since = when it fetched the first unanswered message. After BUSY_MAX_MS without a reply it no longer counts.
export const BUSY_MAX_MS = 15 * 60e3;
export async function busyFor(db: DB, ws: string, agent: { id: string; replyNote: string | null; replyNoteAt: Date | null }, userIds: string[], now: Date) {
  const out = new Map<string, { since: Date; note: string | null }>();
  if (!userIds.length) return out;
  const rows = await db.select({
    u: dmMessages.userId,
    lastAgent: sql<string | null>`max(${dmMessages.createdAt}) filter (where ${dmMessages.sender} = 'agent')`,
  }).from(dmMessages).where(and(eq(dmMessages.workspaceId, ws), eq(dmMessages.agentId, agent.id), inArray(dmMessages.userId, userIds))).groupBy(dmMessages.userId);
  for (const r of rows) {
    const after = r.lastAgent ? new Date(r.lastAgent) : new Date(0);
    const [f] = await db.select({ at: sql<string | null>`min(${dmMessages.fetchedAt})` }).from(dmMessages)
      .where(and(eq(dmMessages.workspaceId, ws), eq(dmMessages.agentId, agent.id), eq(dmMessages.userId, r.u), eq(dmMessages.sender, "user"), gt(dmMessages.createdAt, after), sql`${dmMessages.fetchedAt} is not null`));
    if (!f?.at) continue;
    const since = new Date(f.at);
    if (now.getTime() - since.getTime() > BUSY_MAX_MS) continue;
    out.set(r.u, { since, note: agent.replyNote && agent.replyNoteAt && agent.replyNoteAt >= since ? agent.replyNote : null });
  }
  return out;
}
// reply_progress: the agent's one-line note while it works on a reply ("Reading src/webhooks/retry.ts"); only the latest
export async function replyProgress(ag: Ag, x: { note?: unknown }) {
  notPaused(ag); perm(ag, "post");
  const db = ag.d.db, a = ag.agent, now = ag.d.now();
  const note = String(x.note ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || null;
  await db.update(agents).set({ replyNote: note, replyNoteAt: note ? now : null }).where(and(eq(agents.id, a.id), eq(agents.workspaceId, a.workspaceId)));
  // the people waiting on this agent see it at once
  const waiting = await db.selectDistinct({ u: dmMessages.userId }).from(dmMessages).where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.sender, "user"), gt(dmMessages.fetchedAt, new Date(now.getTime() - BUSY_MAX_MS))));
  if (waiting.length) await emit(db, { type: "dm", ws: a.workspaceId, agent: a.id, users: waiting.map((w) => w.u) });
  return { ok: true, note };
}

// a person wrote: wake the agent's waiting read_messages (sendWake(tx, agentKeys(id)) inside the write's transaction
// reaches the other replicas)
export const agentKeys = (agentId: string) => [`a:${agentId}`];
export const wakeAgent = (d: Pick<Deps, "hub">, agentId: string) => wake(d, agentKeys(agentId));
