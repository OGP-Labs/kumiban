// SPDX-License-Identifier: FSL-1.1-MIT
// Decisions (SPEC §5), shared by the people's API (routes/decisions.ts) and the agents' tools (agents/decisions.ts):
// output shapes, notifications, @mentions, long-poll wake-ups, rerouting, and the session takeover rule (SPEC §6).
import { jobEvents } from "./job-events.ts";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { Deps } from "./http.ts";
import type { NotificationType, Role, SessionRef } from "./db/schema.ts";
import { activityEvents, checklistItems, agents, boardMembers, boardMutes, boards, cards, decisionMessages, decisionReads, decisions, notifications, users, workspaceMembers, workspaces } from "./db/schema.ts";
import { canSee } from "./access.ts";
import { Wakes, emit, emitWake } from "./live.ts";

type DbOrTx = DB | Parameters<Parameters<DB["transaction"]>[0]>[0];
// decision numbers (1.2.0): one counter per workspace, shown as D-12; board proposals get none
export async function nextDecisionNumber(db: DbOrTx, workspaceId: string): Promise<number> {
  const [r] = await db.update(workspaces).set({ decisionSeq: sql`${workspaces.decisionSeq} + 1` }).where(eq(workspaces.id, workspaceId)).returning({ n: workspaces.decisionSeq });
  if (!r) throw new Error("workspace not found for a decision number");
  return r.n;
}
export const decisionCode = (n: number | null | undefined) => (n ? `D-${n}` : null);
import { publish } from "./events.ts";
import { pictureUrl } from "./http.ts";

export type Decision = typeof decisions.$inferSelect;
export type DecisionMessage = typeof decisionMessages.$inferSelect;
type Board = typeof boards.$inferSelect;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Actor = { type: "user" | "agent"; id: string };

/* ---------- long-poll wake-ups (across replicas: src/server/live.ts Wakes) ---------- */
// keys: "d:<decision id>" (ask_person / get_decision) and "a:<agent id>" (read_messages). A write that should wake
// waiters calls sendWake inside its transaction (every process hears it once committed) and wake right after the
// commit (this process at once). Deps without a hub (scripts, jobs) only have the 5 s re-check.
const noHub = new Wakes();
const wakesOf = (d: Pick<Deps, "hub">) => d.hub?.wakes ?? noHub;
export const wake = (d: Pick<Deps, "hub">, keys: string[]) => wakesOf(d).wake(...keys);
export const sendWake = (tx: DB | Tx, keys: string[]) => emitWake(tx, keys);
export const sleepUntilWoken = (d: Pick<Deps, "hub">, keys: string[], ms: number) => wakesOf(d).sleep(keys, ms);
export const decisionKeys = (dec: Pick<Decision, "id" | "fromType" | "fromId">) => [`d:${dec.id}`, ...(dec.fromType === "agent" && dec.fromId ? [`a:${dec.fromId}`] : [])];
export const wakeDecision = (d: Pick<Deps, "hub">, dec: Pick<Decision, "id" | "fromType" | "fromId">) => wake(d, decisionKeys(dec));

/* ---------- who can see what ---------- */
export async function boardAccess(db: DB | Tx, b: Pick<Board, "id" | "visibility">) {
  const mem = (await db.select({ u: boardMembers.userId }).from(boardMembers).where(eq(boardMembers.boardId, b.id))).map((r) => r.u);
  return { visibility: b.visibility, memberIds: mem };
}
// the people who can see a board: id, name, first name, role, title
export async function peopleWhoSee(db: DB | Tx, b: Board) {
  const [rows, acc] = await Promise.all([
    db.select({ id: users.id, name: users.name, initials: users.initials, avatarColor: users.avatarColor, role: workspaceMembers.role, title: workspaceMembers.title })
      .from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, b.workspaceId)),
    boardAccess(db, b),
  ]);
  return rows.filter((p) => canSee(acc, { userId: p.id, role: p.role as Role }));
}
export const peopleLine = (ps: { name: string; title: string | null }[]) => ps.map((p) => p.name + (p.title ? ` (${p.title})` : "")).join(", ") || "nobody";

// a person by id, full name or first name, among those who can see the board
export function findPerson<P extends { id: string; name: string }>(ps: P[], q: string): P | undefined {
  const s = q.trim().toLowerCase();
  return ps.find((p) => p.id === s) ?? ps.find((p) => p.name.toLowerCase() === s) ?? ps.find((p) => p.name.split(/\s+/)[0]!.toLowerCase() === s);
}

// @mentions in a comment: people who can see the board, by "@Full Name" or "@First"; longest names first
export function mentioned<P extends { id: string; name: string }>(body: string, ps: P[]): P[] {
  const low = body.toLowerCase(), out = new Map<string, P>();
  const at = (needle: string) => { let i = low.indexOf("@" + needle); while (i >= 0) { const next = low[i + 1 + needle.length]; if (next === undefined || !/[\p{L}\p{N}_]/u.test(next)) return true; i = low.indexOf("@" + needle, i + 1); } return false; };
  for (const p of ps) {
    const full = p.name.toLowerCase(), first = full.split(/\s+/)[0]!;
    if (at(full) || (first && at(first))) out.set(p.id, p);
  }
  return [...out.values()];
}

/* ---------- notifications (seven types: the five of SPEC §5.2 plus comment and import) ---------- */
// 1.20.0: what a muted board still sends a person, because it is addressed to them: a decision waiting on them (its
// reminders come from the decision, not from here), an @mention, a reply to them or an agent answering them in chat,
// and a note that their own answer or message wasn't picked up. Everything else from that board stops for them, in the
// bell and so in email and Slack DMs (both follow from these rows). Workspace Slack channels don't come from here.
export const MUTE_KEEPS: readonly NotificationType[] = ["ask", "mention", "reply", "unpicked"];
async function mutedFor(db: DB | Tx, n: { workspaceId: string; decisionId?: string | null; cardId?: string | null }, ids: string[]) {
  let boardId = n.decisionId ? (await db.select({ b: decisions.boardId }).from(decisions).where(and(eq(decisions.id, n.decisionId), eq(decisions.workspaceId, n.workspaceId))))[0]?.b ?? null : null;
  if (!boardId && n.cardId) boardId = (await db.select({ b: cards.boardId }).from(cards).where(and(eq(cards.id, n.cardId), eq(cards.workspaceId, n.workspaceId))))[0]?.b ?? null;
  if (!boardId) return new Set<string>();
  return new Set((await db.select({ u: boardMutes.userId }).from(boardMutes).where(and(eq(boardMutes.boardId, boardId), inArray(boardMutes.userId, ids)))).map((r) => r.u));
}
export async function notify(db: DB | Tx, n: { workspaceId: string; userIds: (string | null | undefined)[]; type: Exclude<NotificationType, "import">; actor: Actor | null; text: string; excerpt?: string | null; commentId?: string | null; decisionId?: string | null; cardId?: string | null; agentId?: string | null; now: Date }) {
  let ids = [...new Set(n.userIds.filter((u): u is string => !!u && !(n.actor?.type === "user" && n.actor.id === u)))];
  if (ids.length && !MUTE_KEEPS.includes(n.type)) { const muted = await mutedFor(db, n, ids); ids = ids.filter((u) => !muted.has(u)); }
  if (!ids.length) return;
  const rows = await db.insert(notifications).values(ids.map((userId) => ({ workspaceId: n.workspaceId, userId, type: n.type, actorType: (n.actor?.type ?? "system") as "user" | "agent" | "system", actorId: n.actor?.id ?? null, decisionId: n.decisionId ?? null, cardId: n.cardId ?? null, agentId: n.agentId ?? null, text: n.text.slice(0, 300), excerpt: n.excerpt ? n.excerpt.slice(0, 2000) : null, commentId: n.commentId ?? null, createdAt: n.now }))).returning({ id: notifications.id });
  await jobEvents(db, "notification.created", rows.map((r) => ({ id: r.id, ws: n.workspaceId })));
  await emit(db, { type: "notify", ws: n.workspaceId, users: ids });
}
// the decision's ask notifications are done once it is answered (SPEC §5.1 "On answer")
export async function readDecisionNotifications(db: DB | Tx, dec: Decision, now: Date) {
  return (await db.update(notifications).set({ readAt: now }).where(and(eq(notifications.decisionId, dec.id), eq(notifications.workspaceId, dec.workspaceId), eq(notifications.type, "ask"), isNull(notifications.readAt))).returning({ id: notifications.id })).map((r) => r.id);
}

// 1.6.0: one "waiting on a person" rule for every count (the sidebar badge, the Home tile, the Agents page):
// open, not archived, and its card (if any) not archived or deleted
export const waitingOnPerson = () => and(eq(decisions.status, "open"), isNull(decisions.archivedAt),
  sql`(${decisions.cardId} is null or exists (select 1 from ${cards} where ${cards.id} = ${decisions.cardId} and ${cards.deletedAt} is null and ${cards.archivedAt} is null))`);

// 1.6.0: one read marker. A person reading a decision also reads its notifications (1.6.0: only "ask"); reading a chat
// also reads that agent's chat "reply" notifications (not ones about a decision). The bell hears it ("notify").
// 1.6.3: opening a card reads its comment notifications (comments, and mentions and replies in its comments;
// not ones about a decision on it), so they never go out by email or Slack afterwards.
// 1.10.2: reading a decision reads every notification about it for that person (question, answer, comments,
// mentions, a reassignment), not only its "ask", so an answer already seen in the app never emails.
export async function readNotesFor(db: DB | Tx, n: { workspaceId: string; userId: string; now: Date } & ({ decisionId: string } | { agentId: string } | { cardId: string })) {
  const what = "decisionId" in n ? eq(notifications.decisionId, n.decisionId)
    : "cardId" in n ? and(inArray(notifications.type, ["comment", "mention", "reply"]), eq(notifications.cardId, n.cardId), isNull(notifications.decisionId))
    : and(eq(notifications.type, "reply"), eq(notifications.agentId, n.agentId), isNull(notifications.decisionId));
  const r = await db.update(notifications).set({ readAt: n.now }).where(and(eq(notifications.workspaceId, n.workspaceId), eq(notifications.userId, n.userId), isNull(notifications.readAt), what)).returning({ id: notifications.id });
  if (r.length) await emit(db, { type: "notify", ws: n.workspaceId, users: [n.userId] });
  return r.length;
}

// who hears about a comment: the owner and the card's people, de-duplicated, never the writer or anyone @mentioned
export function commentRecipients(o: { ownerId: string | null; people?: string[]; actor: Actor; mentioned: { id: string }[] }) {
  const ids = [o.ownerId, ...(o.people ?? [])].filter((u): u is string => !!u);
  return [...new Set(ids)].filter((u) => !(o.actor.type === "user" && o.actor.id === u) && !o.mentioned.some((p) => p.id === u));
}

/* ---------- names, project labels ---------- */
export async function names(db: DB | Tx, ws: string, who: { type: string; id: string | null }[]) {
  const u = [...new Set(who.filter((w) => w.type === "user" && w.id).map((w) => w.id as string))], a = [...new Set(who.filter((w) => w.type === "agent" && w.id).map((w) => w.id as string))];
  const [us, as] = await Promise.all([
    u.length ? db.select({ id: users.id, name: users.name, initials: users.initials, avatarColor: users.avatarColor, timeZone: users.timeZone }).from(users).where(inArray(users.id, u)) : Promise.resolve([]),
    a.length ? db.select({ id: agents.id, name: agents.name, initials: agents.initials, pictureKey: agents.pictureKey, paused: agents.paused, ownerId: agents.ownerId }).from(agents).where(and(inArray(agents.id, a), eq(agents.workspaceId, ws))) : Promise.resolve([]),
  ]);
  const m = new Map<string, { name: string; initials: string; avatarColor: string | null; timeZone?: string | null; picture?: string | null; paused?: boolean; ownerId?: string }>();
  for (const x of us) m.set(`user:${x.id}`, { name: x.name, initials: x.initials, avatarColor: x.avatarColor, timeZone: x.timeZone ?? null });
  for (const x of as) m.set(`agent:${x.id}`, { name: x.name, initials: x.initials, avatarColor: null, picture: pictureUrl({ id: x.id, pictureKey: x.pictureKey }), paused: x.paused, ownerId: x.ownerId });
  return m;
}
// "project" in session labels: the board linked to the repository, else the repository's name
export async function projectNames(db: DB | Tx, ws: string, repos: (string | null | undefined)[]) {
  const rs = [...new Set(repos.filter((r): r is string => !!r))];
  const linked = rs.length ? await db.select({ repo: boards.repo, name: boards.name }).from(boards).where(and(eq(boards.workspaceId, ws), inArray(boards.repo, rs), isNull(boards.deletedAt))) : [];
  return (repo: string | null | undefined) => (repo ? linked.find((b) => b.repo === repo)?.name ?? repo : null);
}
export const sessionLabel = (s: SessionRef | null) => (s ? [s.repo ?? "an unknown repository", s.branch].filter(Boolean).join(" · ") : null);

/* ---------- takeover lines (SPEC §6.2a) ---------- */
// v1.3.0: a decision belongs to the session that asked it, so sessions of one agent no longer take each other's
// decisions over (a person hands them, src/server/pickup.ts handSession). These lines remain for agent-to-agent
// adoption (pickup.ts adoptOnHello), the one takeover that notifies the person asked.
// SPEC "Takeover line, all cases": the asker, or a previous taker named by its branch; idle, ended or still running
export function takeoverLine(agent: string, now: SessionRef, prev: { wasOrigin: boolean; ended: boolean; live: boolean; branch?: string | null }) {
  const who = prev.wasOrigin ? "the session that asked" : prev.branch ? `the session on ${prev.branch} that picked it up` : "the session that picked it up";
  const why = ` (${who} ${prev.ended ? "has ended" : prev.live ? "is still running, on other work" : "went idle"})`;
  return `Picked up by ${agent} in ${sessionLabel(now)}${why}`;
}
// the Slack takeover message's second line (design/slack/takeover.json), also the quote in the email
export function takeoverWhy(cur: SessionRef, prev: { wasOrigin: boolean; ended: boolean; live: boolean }) {
  const state = prev.ended ? "has ended" : prev.live ? "is still running, on other work" : "went idle";
  return `The session that ${prev.wasOrigin ? "asked" : "picked it up"} (${sessionLabel(cur)}) ${state}. Your answer goes to the new session; nothing to do.`;
}
export const TAKEOVER_TEXT = ": Picked up by ";
// the chat's version: one line when a session first replies after the previously replying one went idle or ended
export function chatTakeoverLine(prev: { sessionId: string; live: boolean; ended: boolean } | null, now: { id: string; repo: string | null; branch: string | null }) {
  if (!prev || prev.sessionId === now.id || (prev.live && !prev.ended)) return null;
  return `Now replying from ${sessionLabel({ session_id: now.id, repo: now.repo, branch: now.branch })}`;
}

// blocked checklist items show "Waiting on a decision" until it is resolved or withdrawn (SPEC §5.1 Blocking)
export async function unblockItems(db: DB | Tx, dec: Pick<Decision, "id" | "workspaceId">, now: Date) {
  return (await db.update(checklistItems).set({ blockedByDecisionId: null, updatedAt: now }).where(and(eq(checklistItems.blockedByDecisionId, dec.id), eq(checklistItems.workspaceId, dec.workspaceId))).returning({ id: checklistItems.id })).map((r) => r.id);
}

/* ---------- activity ---------- */
export async function logDecision(db: DB | Tx, dec: Pick<Decision, "id" | "workspaceId" | "boardId" | "cardId" | "title">, actor: Actor, type: string, payload: Record<string, unknown>, now: Date) {
  if (!dec.boardId) return; // a board proposal has no board yet (src/server/proposals.ts logs on the board it creates)
  const data = { decisionId: dec.id, title: dec.title, ...payload };
  await db.insert(activityEvents).values({ workspaceId: dec.workspaceId, boardId: dec.boardId, cardId: dec.cardId, actorType: actor.type, actorId: actor.id, type, payload: data, createdAt: now });
  // workspace webhooks and the board's live hint (src/server/events.ts)
  await publish(db, { type: "activity", ws: dec.workspaceId, actor, boardId: dec.boardId, cardId: dec.cardId, payload: { activity: type, data, live: true }, now });
}

/* ---------- rerouting (SPEC §3.4: changing the card owner re-routes its open agent decisions) ---------- */
// returns the rerouted decisions' ids; the new owner hears each through the card.assigned event (src/server/events.ts)
export async function rerouteCard(db: DB | Tx, o: { workspaceId: string; cardId: string; toId: string; now: Date }): Promise<string[]> {
  const moved = await db.update(decisions).set({ toId: o.toId, updatedAt: o.now })
    .where(and(eq(decisions.workspaceId, o.workspaceId), eq(decisions.cardId, o.cardId), eq(decisions.status, "open"), eq(decisions.fromType, "agent"), sql`${decisions.toId} is distinct from ${o.toId}`)).returning({ id: decisions.id });
  if (!moved.length) return [];
  await db.delete(decisionReads).where(and(inArray(decisionReads.decisionId, moved.map((x) => x.id)), eq(decisionReads.userId, o.toId)));
  return moved.map((x) => x.id);
}

/* ---------- reading the thread ---------- */
export async function threadOf(db: DB | Tx, dec: Pick<Decision, "id" | "workspaceId">) {
  return db.select().from(decisionMessages).where(and(eq(decisionMessages.decisionId, dec.id), eq(decisionMessages.workspaceId, dec.workspaceId), isNull(decisionMessages.deletedAt))).orderBy(decisionMessages.createdAt);
}

// who acted last: a person (answer, comment), or the asking agent (asked, reopened, commented). System lines don't count.
export function lastEventBy(dec: Pick<Decision, "createdAt" | "reopenedAt" | "answeredAt" | "answeredByType" | "fromType">, thread: Pick<DecisionMessage, "authorType" | "kind" | "createdAt">[]) {
  const ev: { at: number; by: string }[] = [{ at: (dec.reopenedAt ?? dec.createdAt).getTime(), by: dec.fromType }];
  if (dec.answeredAt) ev.push({ at: dec.answeredAt.getTime(), by: dec.answeredByType ?? "user" });
  for (const m of thread) if (m.kind === "comment") ev.push({ at: m.createdAt.getTime(), by: m.authorType });
  return ev.reduce((a, b) => (b.at >= a.at ? b : a));
}

export const optionLabel = (dec: Pick<Decision, "options" | "answerOption">) => (dec.answerOption === "other" ? "Something else" : dec.options.find((o) => o.key === dec.answerOption)?.label ?? null);

// a decision view's filter (SPEC §5.2), applied in SQL: status (archived means the decision or its card is archived;
// every other status leaves archived ones out), waiting on (me, anyone or one person), the asking agent, boards, and
// search over the title, the card id (or board prefix) and who asked. Omitted fields don't filter.
export interface DecisionFilter { status?: "open" | "resolved" | "any" | "archived"; waitingOn?: string; agentId?: string | null; boardIds?: string[]; q?: string }
export const decisionArchived = sql`(${decisions.archivedAt} is not null or ${cards.archivedAt} is not null)`;
export function decisionWhere(ws: string, boardIds: string[], userId: string, f: DecisionFilter) {
  const like = f.q ? `%${f.q.replace(/[\\%_]/g, (x) => `\\${x}`)}%` : null;
  return and(
    eq(decisions.workspaceId, ws), inArray(decisions.boardId, boardIds), sql`(${decisions.cardId} is null or ${cards.deletedAt} is null)`,
    f.boardIds ? inArray(decisions.boardId, f.boardIds.length ? f.boardIds : ["00000000-0000-0000-0000-000000000000"]) : undefined,
    f.status === "archived" ? decisionArchived : f.status ? sql`not ${decisionArchived}` : undefined,
    f.status === "open" ? eq(decisions.status, "open") : f.status === "resolved" ? sql`${decisions.status} <> 'open'` : undefined,
    !f.waitingOn || f.waitingOn === "any" ? undefined : eq(decisions.toId, f.waitingOn === "me" ? userId : f.waitingOn),
    f.agentId ? and(eq(decisions.fromType, "agent"), eq(decisions.fromId, f.agentId)) : undefined,
    like ? sql`(${decisions.title} ilike ${like} or (case when ${cards.id} is null then ${boards.prefix} else ${boards.prefix} || '-' || ${cards.number} end) ilike ${like}
      or (${decisions.fromType} = 'agent' and exists (select 1 from ${agents} where ${agents.id} = ${decisions.fromId} and ${agents.name} ilike ${like}))
      or (${decisions.fromType} = 'user' and exists (select 1 from ${users} where ${users.id} = ${decisions.fromId} and ${users.name} ilike ${like})))` : undefined,
  );
}
const unreadBy = (userId: string) => sql`not exists (select 1 from ${decisionReads} where ${decisionReads.decisionId} = ${decisions.id} and ${decisionReads.userId} = ${userId})`;
const waitedFrom = sql`coalesce(${decisions.reopenedAt}, ${decisions.createdAt})`;

// one page of the decisions matching a filter on these boards. "activity": newest activity first, paged by the cursor
// (the last row's activity time and id). "waiting" (Home): unread first, then the longest waiting; first page only.
export async function decisionsOn(db: DB, ws: string, boardIds: string[], userId: string, f: DecisionFilter, o: { limit: number; sort?: "activity" | "waiting"; after?: { at: Date; id: string } | null }) {
  if (!boardIds.length) return { rows: [], next: null };
  const after = o.after && o.sort !== "waiting" ? sql`(${decisions.lastActivityAt}, ${decisions.id}) < (${o.after.at.toISOString()}::timestamptz, ${o.after.id}::uuid)` : undefined;
  const rows = await db.select({ dec: decisions, card: { id: cards.id, number: cards.number, title: cards.title, archivedAt: cards.archivedAt, ownerId: cards.ownerId } })
    .from(decisions).leftJoin(cards, eq(cards.id, decisions.cardId)).innerJoin(boards, eq(boards.id, decisions.boardId))
    .where(and(decisionWhere(ws, boardIds, userId, f), after))
    .orderBy(...(o.sort === "waiting" ? [desc(unreadBy(userId)), waitedFrom, decisions.id] : [desc(decisions.lastActivityAt), desc(decisions.id)])).limit(o.limit + 1);
  const more = rows.length > o.limit, page = rows.slice(0, o.limit), last = page[page.length - 1];
  return { rows: page, next: more && last && o.sort !== "waiting" ? `${last.dec.lastActivityAt.toISOString()}_${last.dec.id}` : null };
}

// how many decisions match, how many of those the person hasn't opened, and when the longest-waiting one was asked
export async function decisionStats(db: DB, ws: string, boardIds: string[], userId: string, f: DecisionFilter) {
  if (!boardIds.length) return { total: 0, unread: 0, oldestWaiting: null };
  const [r] = await db.select({ total: sql<number>`count(*)::int`, unread: sql<number>`count(*) filter (where ${unreadBy(userId)})::int`, oldest: sql<string | null>`min(${waitedFrom})` })
    .from(decisions).leftJoin(cards, eq(cards.id, decisions.cardId)).innerJoin(boards, eq(boards.id, decisions.boardId)).where(decisionWhere(ws, boardIds, userId, f));
  return { total: r?.total ?? 0, unread: r?.unread ?? 0, oldestWaiting: r?.oldest ? new Date(r.oldest).toISOString() : null };
}

// 1.6.0: one "who handles this decision". owner_session_id is authoritative (mayTake, ownsDecision, adoption,
// hand-off and the agent events all read it); the web's "Handled in" is derived from it here: the owner session's
// repository and branch, or nothing for an agent-wide decision. 1.6.1 (D-31): every take, picking up an answer
// included, writes both (src/server/pickup.ts ownedBy), so handled_by always follows the owner.
export function handlerOf(dec: { ownerSessionId: string | null; handledBy: SessionRef | null }, s: { id: string; repo: string | null; branch: string | null; startedAt: Date } | undefined): SessionRef | null {
  if (!dec.ownerSessionId || !s || s.id !== dec.ownerSessionId) return null;
  return { session_id: s.id, repo: s.repo, branch: s.branch, at: dec.handledBy?.session_id === s.id ? dec.handledBy.at : s.startedAt.toISOString() };
}
