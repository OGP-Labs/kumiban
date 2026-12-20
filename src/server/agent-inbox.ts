// SPDX-License-Identifier: FSL-1.1-MIT
// Real-time delivery to agents (v1.3.0, SPEC §6.3 "Real-time delivery"). Every event addressed to an agent (an
// answer, comment or reopen on a decision it asked, an @mention, a person's chat message, a person's change on a card
// it is on) is written as one agent_events row inside the change's own transaction, then:
//   1. read_messages returns it (the inbox; mentions and reopens come from these rows, the rest from their own tables);
//   2. a NOTIFY carries it to every replica, where the agent's open MCP streams get notifications/resources/updated on
//      kumiban://inbox plus notifications/message with the event's ids (src/server/agents/mcp.ts);
//   3. the agent's own callback URL, if its owner set one, gets it POSTed, signed, ids only (src/server/webhooks.ts);
//      1.5.0: one POST per 30 s window and at most 60 an hour, each carrying every event since the last (flushCallback).
// An agent's own actions never come back to it.
import { jobEvent } from "./job-events.ts";
import { and, asc, count, eq, gt, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { AgentEventType } from "./db/schema.ts";
import { agentEvents, agentSessions, agents, cards, decisions, cardAgents, sessionCards, webhookDeliveries, webhooks } from "./db/schema.ts";
import { routeChat } from "./chat.ts";
import { emit, emitWake } from "./live.ts";
import { eventIds } from "./agent-mentions.ts";
import { ENDED_MS, STREAM_GONE_MS, sessionState } from "../shared/session-status.ts";

type Decision = typeof decisions.$inferSelect;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Actor = { type: "user" | "agent" | "system"; id: string | null };
export const AGENT_EVENT_TYPES: AgentEventType[] = ["decision.answered", "decision.commented", "decision.reopened", "mention", "chat", "card.changed", "memory_updated", "decision.reassigned", "decision.withdrawn", "decision.handed", "proposal.resolved"];
export const AGENT_EVENT_DAYS = 30;

export interface AgentEventIn { ws: string; agentId: string; sessionId?: string | null; type: AgentEventType; decisionId?: string | null; cardId?: string | null; commentId?: string | null; messageId?: string | null; memoryId?: string | null; actor: Actor; now: Date }

export async function agentEvent(db: DB | Tx, e: AgentEventIn) {
  if (e.actor.type === "agent" && e.actor.id === e.agentId) return null;
  // a removed agent (removed_at, inside the undo window too) hears nothing: no inbox row, no stream, no callback
  const [live] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.id, e.agentId), eq(agents.workspaceId, e.ws), isNull(agents.removedAt)));
  if (!live) return null;
  const [r] = await db.insert(agentEvents).values({ workspaceId: e.ws, agentId: e.agentId, sessionId: await liveTarget(db, e), type: e.type, decisionId: e.decisionId ?? null, cardId: e.cardId ?? null, commentId: e.commentId ?? null, messageId: e.messageId ?? null, memoryId: e.memoryId ?? null, actorType: e.actor.type, actorId: e.actor.id, createdAt: e.now }).returning();
  if (!r) return null;
  // users: [] keeps it from every browser tab; only this agent's MCP streams take it
  await emit(db, { type: "inbox", ws: e.ws, agent: e.agentId, session: r.sessionId, seq: r.seq, event: r.type, decision: r.decisionId ?? undefined, card: r.cardId, comment: r.commentId, message: r.messageId, memory: r.memoryId, users: [] });
  await emitWake(db, [`a:${e.agentId}`]);
  // the first event in a window is queued at once; later ones wait for the webhook sweep (flushCallbacks)
  if (!QUIET.has(r.type)) {
    const hooks = await db.select({ id: webhooks.id }).from(webhooks).where(and(eq(webhooks.agentId, e.agentId), eq(webhooks.workspaceId, e.ws), eq(webhooks.active, true)));
    // held (inside the window): with the inngest driver, one sweep when the window's 30 s slot ends (src/server/inngest.ts)
    for (const h of hooks) if (!(await flushCallback(db, h.id, e.now))) await jobEvent(db, "webhook.delivery", { id: h.id, ws: e.ws, key: "flush", at: new Date(Math.ceil((e.now.getTime() + CALLBACK_WINDOW_MS) / CALLBACK_WINDOW_MS) * CALLBACK_WINDOW_MS).toISOString() });
  }
  return r;
}

// 1.10.0: an event aimed at a session that has ended (sessionState) goes agent-wide, so the agent's other
// sessions hear it; read_messages also reads events aimed at sessions that ended after they were written (endedSessionSql)
async function liveTarget(db: DB | Tx, e: AgentEventIn) {
  if (!e.sessionId) return null;
  const [s] = await db.select({ endedAt: agentSessions.endedAt, lastSeenAt: agentSessions.lastSeenAt, streamedAt: agentSessions.streamedAt }).from(agentSessions)
    .where(and(eq(agentSessions.id, e.sessionId), eq(agentSessions.workspaceId, e.ws), eq(agentSessions.agentId, e.agentId)));
  return s && sessionState(s, e.now) !== "ended" ? e.sessionId : null;
}
// in SQL: an event's session has ended by now (ended_at set, or quiet for longer than sessionState allows)
export const endedSessionSql = (now: Date) => sql`exists (select 1 from ${agentSessions} s where s.id = ${agentEvents.sessionId} and (s.ended_at is not null
  or s.last_seen_at <= (case when s.streamed_at is not null then ${new Date(now.getTime() - STREAM_GONE_MS).toISOString()}::timestamptz else ${new Date(now.getTime() - ENDED_MS).toISOString()}::timestamptz end)))`;

// 1.21.4: in SQL, an agent_sessions row is still open by sessionState's quiet rule (ended_at is checked separately):
// a session that went quiet ended then, though nothing stored it
const openSql = (now: Date) => sql`${agentSessions.lastSeenAt} > (case when ${agentSessions.streamedAt} is not null then ${new Date(now.getTime() - STREAM_GONE_MS).toISOString()}::timestamptz else ${new Date(now.getTime() - ENDED_MS).toISOString()}::timestamptz end)`;

/* ---------- the callback URL's window (1.5.0, SPEC §6.3 Callback URL) ---------- */
export const CALLBACK_WINDOW_MS = 30e3;
export const CALLBACK_PER_HOUR = 60;
const CALLBACK_MAX_EVENTS = 100;
// card.changed alone never wakes; it goes with the next POST
const QUIET = new Set<string>(["card.changed"]);
const HINT = "Fetch the content with this agent's token: GET /api/v1/inbox (or read_messages).";
// queue one POST for an agent's callback with every event it hasn't posted yet, unless its window (30 s after the last
// POST) or its hourly limit says wait: then the sweep sends them later, together; nothing is dropped. Events are claimed
// row by row (agent_events.posted_at), so one that commits late still goes in the next POST. A callback starts at the
// events made after it was set.
export async function flushCallback(db: DB | Tx, hookId: string, now: Date) {
  const [h] = await db.select().from(webhooks).where(and(eq(webhooks.id, hookId), eq(webhooks.active, true), isNotNull(webhooks.agentId)));
  if (!h?.agentId) return false;
  const [live] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.id, h.agentId), eq(agents.workspaceId, h.workspaceId), isNull(agents.removedAt)));
  if (!live) return false;
  const open = new Date(now.getTime() - CALLBACK_WINDOW_MS);
  if (h.batchAt && h.batchAt > open) return false;
  const [n] = await db.select({ n: count() }).from(webhookDeliveries).where(and(eq(webhookDeliveries.webhookId, h.id), ne(webhookDeliveries.event, "webhook.test"), gt(webhookDeliveries.createdAt, new Date(now.getTime() - 3600e3))));
  if (Number(n?.n ?? 0) >= CALLBACK_PER_HOUR) return false;
  const unposted = and(eq(agentEvents.agentId, h.agentId), eq(agentEvents.workspaceId, h.workspaceId), isNull(agentEvents.postedAt), gte(agentEvents.createdAt, h.createdAt));
  const waiting = await db.select({ id: agentEvents.id, type: agentEvents.type }).from(agentEvents).where(unposted).orderBy(asc(agentEvents.seq)).limit(CALLBACK_MAX_EVENTS);
  if (!waiting.some((x) => !QUIET.has(x.type))) return false;
  // claim the window (another process that read the same batch_at loses), then the events
  const [won] = await db.update(webhooks).set({ batchAt: now }).where(and(eq(webhooks.id, h.id), h.batchAt ? eq(webhooks.batchAt, h.batchAt) : isNull(webhooks.batchAt))).returning({ id: webhooks.id });
  if (!won) return false;
  const evs = (await db.update(agentEvents).set({ postedAt: now }).where(and(unposted, inArray(agentEvents.id, waiting.map((x) => x.id)))).returning()).sort((x, y) => x.seq - y.seq);
  if (!evs.length) return false;
  const last = evs[evs.length - 1]!;
  const events = evs.map((x) => { const { agent_id: _a, at: _t, ...ids } = eventIds(x); return ids; });
  // the latest event's fields stay at the top, as before 1.5.0, for receivers that read one event per POST
  const data = { ...eventIds(last), hint: HINT, events };
  const [row] = await db.insert(webhookDeliveries).values({ webhookId: h.id, workspaceId: h.workspaceId, event: last.type, payload: { event: last.type, workspace_id: h.workspaceId, created_at: now.toISOString(), data }, nextAt: now, createdAt: now }).returning({ id: webhookDeliveries.id });
  if (row) await jobEvent(db, "webhook.delivery", { id: row.id, ws: h.workspaceId });
  return true;
}
// the webhook sweep: agent callbacks whose window has passed and that have a waking event they haven't posted
export async function flushCallbacks(db: DB, now: Date) {
  const due = await db.select({ id: webhooks.id }).from(webhooks).where(and(isNotNull(webhooks.agentId), eq(webhooks.active, true),
    or(isNull(webhooks.batchAt), lte(webhooks.batchAt, new Date(now.getTime() - CALLBACK_WINDOW_MS))),
    sql`exists (select 1 from ${agentEvents} e where e.agent_id = ${webhooks.agentId} and e.workspace_id = ${webhooks.workspaceId} and e.posted_at is null and e.type <> 'card.changed' and e.created_at >= ${webhooks.createdAt})`)).limit(200);
  let n = 0;
  for (const h of due) if (await flushCallback(db, h.id, now)) n++;
  return n;
}

/* ---------- who hears what (the notification engine's agent recipients, src/server/events.ts) ---------- */
// Each returns the agent events to write; the engine's agent adapter writes them with agentEvent (which drops the
// actor's own events and removed agents) in the change's transaction.
// a decision an agent asked: the session that owns it (none: any of the agent's sessions)
export function decisionEventTo(dec: Pick<Decision, "id" | "workspaceId" | "fromType" | "fromId" | "ownerSessionId" | "cardId">, type: "decision.answered" | "decision.commented" | "decision.reopened" | "decision.reassigned" | "decision.withdrawn" | "proposal.resolved", actor: Actor, now: Date): AgentEventIn[] {
  if (dec.fromType !== "agent" || !dec.fromId) return [];
  return [{ ws: dec.workspaceId, agentId: dec.fromId, sessionId: dec.ownerSessionId, type, decisionId: dec.id, cardId: dec.cardId, actor, now }];
}

// the agents on a card (removed ones left out), each with the session of theirs that holds it (session_cards), if any
export async function cardHolders(db: DB | Tx, ws: string, cardId: string) {
  const on = await db.select({ a: cardAgents.agentId }).from(cardAgents).innerJoin(agents, eq(agents.id, cardAgents.agentId))
    .where(and(eq(cardAgents.cardId, cardId), eq(cardAgents.workspaceId, ws), isNull(agents.removedAt)));
  const held = await db.select({ a: sessionCards.agentId, s: sessionCards.sessionId }).from(sessionCards).innerJoin(agents, eq(agents.id, sessionCards.agentId))
    .where(and(eq(sessionCards.cardId, cardId), eq(sessionCards.workspaceId, ws), isNull(agents.removedAt)));
  const out = new Map<string, string | null>(on.map((x) => [x.a, null]));
  for (const h of held) out.set(h.a, h.s);
  return [...out.entries()].map(([agentId, sessionId]) => ({ agentId, sessionId }));
}

// a person's change on a card: the same activity types read_messages lists as card_events (src/server/pickup.ts)
export const CARD_CHANGES = new Set(["card_moved", "card_moved_board", "comment_added", "card_owner", "agent_added", "agent_removed", "card_renamed", "card_description"]);
// 1.10.0: an agent's comment reaches the other agents on the card too (agentEvent drops the author's own)
export async function cardChangedTo(db: DB | Tx, o: { ws: string; cardId: string; type: string; actor: Actor; commentId?: string | null; now: Date }): Promise<AgentEventIn[]> {
  if (!CARD_CHANGES.has(o.type) || !(o.actor.type === "user" || (o.actor.type === "agent" && o.type === "comment_added"))) return [];
  return (await cardHolders(db, o.ws, o.cardId)).map((h) => ({ ws: o.ws, agentId: h.agentId, sessionId: h.sessionId, type: "card.changed" as const, cardId: o.cardId, commentId: o.commentId ?? null, actor: o.actor, now: o.now }));
}

// @mentions of agents (src/server/agent-mentions.ts): on a card, the session holding it hears it; in a decision's
// discussion, the agent that asked it already hears every comment (decision.commented), so it gets no second event
export async function mentionEventsTo(db: DB | Tx, o: { ws: string; agentIds: string[]; cardId?: string | null; decisionId?: string | null; skipAgent?: string | null; commentId?: string | null; actor: Actor; now: Date }): Promise<AgentEventIn[]> {
  const ids = o.agentIds.filter((x) => x !== o.skipAgent);
  if (!ids.length) return [];
  const held = o.cardId ? await db.select({ a: sessionCards.agentId, s: sessionCards.sessionId }).from(sessionCards).where(and(eq(sessionCards.cardId, o.cardId), eq(sessionCards.workspaceId, o.ws), inArray(sessionCards.agentId, ids))) : [];
  // 1.22.8 (SPEC §6.3): a card nobody holds goes to one open session on the card's board, by the chat rule
  // (src/server/chat.ts routeChat); only when none is open there does it stay agent-wide, for whichever session comes
  const [card] = o.cardId ? await db.select({ boardId: cards.boardId }).from(cards).where(and(eq(cards.id, o.cardId), eq(cards.workspaceId, o.ws))) : [];
  const out: AgentEventIn[] = [];
  for (const id of ids) {
    const sessionId = held.find((h) => h.a === id)?.s ?? (card ? await routeChat(db, { ws: o.ws, agentId: id, userId: o.actor.id ?? "", boardId: card.boardId, cardId: o.cardId ?? null, now: o.now }) : null);
    out.push({ ws: o.ws, agentId: id, sessionId, type: "mention" as const, cardId: o.cardId ?? null, decisionId: o.decisionId ?? null, commentId: o.commentId ?? null, actor: o.actor, now: o.now });
  }
  return out;
}

// memory sync (1.3.2; SPEC §6.2d): an entry added, edited, turned on or off, or deleted. scopes: where it was and
// is now (null = the whole workspace, else a board id). A workspace entry reaches every agent here with an open session
// (one agent-wide event, which all its sessions hear); a board entry reaches each open session on that board. Ids only:
// the agent re-reads memory with list_memories.
export async function memoryUpdatedTo(db: DB | Tx, o: { ws: string; memoryId: string; scopes: (string | null)[]; actor: Actor; now: Date }): Promise<AgentEventIn[]> {
  const open = await db.selectDistinct({ a: agentSessions.agentId, s: agentSessions.id, b: agentSessions.boardId }).from(agentSessions).innerJoin(agents, eq(agents.id, agentSessions.agentId))
    .where(and(eq(agentSessions.workspaceId, o.ws), isNull(agentSessions.endedAt), openSql(o.now), isNull(agents.removedAt), ...(o.scopes.includes(null) ? [] : [isNotNull(agentSessions.boardId)])));
  const boards = new Set(o.scopes.filter((x): x is string => !!x));
  const whole = o.scopes.includes(null) ? new Set(open.map((x) => x.a)) : new Set<string>();
  const out: AgentEventIn[] = [];
  for (const a of whole) out.push({ ws: o.ws, agentId: a, sessionId: null, type: "memory_updated", memoryId: o.memoryId, actor: o.actor, now: o.now });
  for (const x of open) if (!whole.has(x.a) && x.b && boards.has(x.b)) out.push({ ws: o.ws, agentId: x.a, sessionId: x.s, type: "memory_updated", memoryId: o.memoryId, actor: o.actor, now: o.now });
  return out;
}
