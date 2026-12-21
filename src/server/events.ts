// SPDX-License-Identifier: FSL-1.1-MIT
// The notification engine (1.9.0; docs/notification-engine.md). A change that someone may hear about calls
// publish(tx, event) once per thing that happened, inside the change's own transaction. publish writes the event to the
// `events` outbox, asks the router who hears it, and hands each delivery to its channel's adapter:
//   person  → notify(): a notifications row (the bell) and the "notify" live event; email and Slack follow from the
//             row through the existing sweep (src/server/notify/deliver.ts), with today's preferences and batching
//   agent   → agentEvent(): an agent_events row, the MCP push, the long-poll wake and the callback POST
//   webhook → webhookFromActivity() / queueWebhook(): workspace webhook deliveries
//   live    → emit(): a hint for browser tabs and agents' MCP streams
// Phase 1 changed no delivery: every route resolved exactly the recipients the old direct calls had (test/
// notification-golden.test.ts pins them). 1.10.0 (phase 2) closes the agent gaps: an agent's @mentions, reassign,
// withdraw, hand-off and proposal outcomes reach agents. Routing runs inline, in the publishing transaction.
import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { SlackEvent, WebhookEvent } from "./db/schema.ts";
import { agentSessions, agents, boards, cards, comments, decisionMessages, decisions, dmMessages, dmRecipients, events, lists, workspaceMembers } from "./db/schema.ts";
import { sessionState } from "../shared/session-status.ts";
import { boardAccess, commentRecipients, names, notify, peopleWhoSee } from "./decisions.ts";
import { agentEvent, cardChangedTo, decisionEventTo, memoryUpdatedTo, mentionEventsTo } from "./agent-inbox.ts";
import type { AgentEventIn } from "./agent-inbox.ts";
import { queueWebhook, webhookFromActivity } from "./webhooks.ts";
import { emit } from "./live.ts";
import type { LiveEvent } from "./live.ts";
import { cardPeopleWhoSee } from "./card-people.ts";
import { agentsWhoSee } from "./routes/boards.ts";
import { mentionedAgents, mentionedPeople } from "./mentions.ts";
import { UNPICKED_MS, answerText, unpickedText } from "./pickup.ts";
import { expiresAt } from "./proposals.ts";
import { jobEvent, relaysTo } from "./job-events.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type EventActor = { type: "user" | "agent" | "system"; id: string | null };
interface Base { ws: string; actor: EventActor; now: Date }

// every event type and what it carries. Subjects are ids; the router reads their rows inside the same transaction.
export type EventIn = Base & (
  // an activity row (the card and board history): workspace webhooks, agents on the card, the board's live hint
  | { type: "activity"; boardId: string; cardId: string | null; payload: { activity: string; data: Record<string, unknown>; live: boolean } }
  | { type: "decision.asked"; decisionId: string }
  | { type: "decision.answered"; decisionId: string }
  | { type: "decision.reassigned"; decisionId: string }
  | { type: "decision.reopened"; decisionId: string }
  // 1.10.0: a person's withdraw whose Undo window passed (src/server/removals.ts finishRemovals)
  | { type: "decision.withdrawn"; decisionId: string }
  | { type: "decision.commented"; decisionId: string; commentId: string }
  | { type: "comment.created"; cardId: string; commentId: string }
  | { type: "card.assigned"; cardId: string; payload: { ownerId: string; ref: string; rerouted: string[] } }
  | { type: "card.people_added"; cardId: string; payload: { userIds: string[]; ref: string } }
  | { type: "card.agent_removed"; cardId: string; payload: { agentId: string } }
  | { type: "card.released"; cardId: string; payload: { agentId: string; sessionId: string | null } }
  | { type: "chat.message"; messageId: string }
  | { type: "proposal.created"; decisionId: string }
  | { type: "proposal.resolved"; decisionId: string; payload: { status: string } }
  | { type: "memory.updated"; memoryId: string; payload: { scopes: (string | null)[] } }
  | { type: "decision.handed"; decisionId: string; payload: { to: string; from?: string | null; fromSession?: string | null } }
  | { type: "pickup.decision"; decisionId: string; payload: { line: string } }
  | { type: "pickup.chat"; payload: { agentId: string; userId: string; line: string; count: number } }
  | { type: "pickup.takeover"; decisionId: string; payload: { text: string; excerpt: string } }
  | { type: "unpicked.decision"; decisionId: string }
  | { type: "unpicked.chat"; messageId: string }
  // 1.12.0: an agent reported its spending limit (src/server/agents/limit.ts), once per limit period
  | { type: "agent.limit"; payload: { agentId: string } }
  // 1.12.0: a card's due date is today or tomorrow, or passed, for these people in their time zone (src/server/due-dates.ts)
  | { type: "card.due"; cardId: string; payload: { when: DueWhen; due: string; userIds: string[] } }
);
export type DueWhen = "today" | "tomorrow" | "overdue";
export type EventType = EventIn["type"];
type Ev<T extends EventType> = Extract<EventIn, { type: T }>;

/* ---------- deliveries and their adapters ---------- */
type NotifyIn = Parameters<typeof notify>[1];
export type Delivery =
  | { to: "person"; note: NotifyIn }
  | { to: "agent"; event: AgentEventIn }
  | { to: "webhook"; activity: Parameters<typeof webhookFromActivity>[1] }
  | { to: "webhook"; ws: string; event: WebhookEvent; data: Record<string, unknown> }
  | { to: "live"; event: LiveEvent };

async function deliver(db: DB | Tx, d: Delivery, now: Date) {
  if (d.to === "person") await notify(db, d.note);
  else if (d.to === "agent") await agentEvent(db, d.event);
  else if (d.to === "live") await emit(db, d.event);
  else if ("activity" in d) await webhookFromActivity(db, d.activity, now);
  else await queueWebhook(db, d.ws, d.event, d.data, now);
}

// write the event and deliver it, together: a savepoint inside the caller's transaction, or a transaction of its own
export async function publish(db: DB | Tx, e: EventIn) {
  const sub = (k: "boardId" | "cardId" | "decisionId" | "commentId" | "messageId" | "memoryId") => (k in e ? ((e as unknown as Record<string, string | null>)[k] ?? null) : null);
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(events).values({
      workspaceId: e.ws, type: e.type, actorType: e.actor.type, actorId: e.actor.id,
      boardId: sub("boardId"), cardId: sub("cardId"), decisionId: sub("decisionId"), commentId: sub("commentId"), messageId: sub("messageId"), memoryId: sub("memoryId"),
      payload: "payload" in e ? e.payload : {}, createdAt: e.now, routedAt: e.now,
    }).returning({ id: events.id, seq: events.seq });
    for (const d of await route(tx, e)) await deliver(tx, d, e.now);
    await timerEvents(tx, e);
    return row;
  });
}
// with the inngest driver, the timers these events start or cancel (src/server/inngest.ts; a no-op otherwise)
async function timerEvents(tx: DB | Tx, e: EventIn) {
  const at = (ms: number) => new Date(e.now.getTime() + ms).toISOString();
  if (e.type === "decision.answered") await jobEvent(tx, "unpicked.due", { id: e.decisionId, ws: e.ws, key: e.decisionId, at: at(UNPICKED_MS) });
  else if (e.type === "pickup.decision") await jobEvent(tx, "unpicked.picked", { id: e.decisionId, ws: e.ws, key: e.decisionId });
  else if (e.type === "pickup.chat") await jobEvent(tx, "unpicked.picked", { id: `${e.payload.agentId}:${e.payload.userId}`, ws: e.ws, key: `${e.payload.agentId}:${e.payload.userId}` });
  else if (e.type === "proposal.created") await jobEvent(tx, "proposal.created", { id: e.decisionId, ws: e.ws, at: expiresAt({ createdAt: e.now }).toISOString() });
  else if (e.type === "proposal.resolved") await jobEvent(tx, "proposal.settled", { id: e.decisionId, ws: e.ws });
  else if (e.type === "chat.message" && relaysTo("unpicked.due")) {
    const [m] = await tx.select({ sender: dmMessages.sender, agentId: dmMessages.agentId, userId: dmMessages.userId }).from(dmMessages).where(and(eq(dmMessages.id, e.messageId), eq(dmMessages.workspaceId, e.ws)));
    if (m?.sender === "user") await jobEvent(tx, "unpicked.due", { id: e.messageId, ws: e.ws, key: `${m.agentId}:${m.userId}`, at: at(UNPICKED_MS) });
  }
}
export const route = (db: DB | Tx, e: EventIn): Promise<Delivery[]> => (ROUTES[e.type] as (db: DB | Tx, e: EventIn) => Promise<Delivery[]>)(db, e);

/* ---------- reading the subjects ---------- */
const person = (note: NotifyIn): Delivery => ({ to: "person", note });
const toAgents = (evs: AgentEventIn[]): Delivery[] => evs.map((event) => ({ to: "agent", event }));
const live = (event: LiveEvent): Delivery => ({ to: "live", event });
// notify's actor: a person or an agent; system events have none
const who = (a: EventActor) => (a.type === "system" || !a.id ? null : { type: a.type, id: a.id });
const agentOf = (a: EventActor) => (a.type === "agent" ? a.id : null);
// 1.10.1: a workspace webhook through the activity adapter (webhookFromActivity): the same card and decision
// snapshot as decision.answered and card.moved, and the same rules (private boards send nothing; ids, not text)
function hook(e: EventIn, event: SlackEvent, s: { boardId: string | null; cardId: string | null; change: string; decisionId?: string; extra?: Record<string, unknown> }): Delivery[] {
  if (!s.boardId) return [];
  return [{ to: "webhook", activity: { workspaceId: e.ws, boardId: s.boardId, cardId: s.cardId, type: s.change, actorType: e.actor.type, actorId: e.actor.id, payload: s.decisionId ? { decisionId: s.decisionId } : {}, event, ...(s.extra ? { extra: s.extra } : {}) } }];
}
const decisionHook = (e: EventIn, event: SlackEvent, dec: typeof decisions.$inferSelect, extra?: Record<string, unknown>) => hook(e, event, { boardId: dec.boardId, cardId: dec.cardId, change: event, decisionId: dec.id, extra });
async function decisionOf(db: DB | Tx, ws: string, id: string) {
  const [d] = await db.select().from(decisions).where(and(eq(decisions.id, id), eq(decisions.workspaceId, ws)));
  if (!d) throw new Error("an event's decision is missing");
  return d;
}
async function boardOf(db: DB | Tx, ws: string, id: string) {
  const [b] = await db.select().from(boards).where(and(eq(boards.id, id), eq(boards.workspaceId, ws)));
  if (!b) throw new Error("an event's board is missing");
  return b;
}
async function cardOf(db: DB | Tx, ws: string, id: string) {
  const [k] = await db.select().from(cards).where(and(eq(cards.id, id), eq(cards.workspaceId, ws)));
  if (!k) throw new Error("an event's card is missing");
  return k;
}
async function nameOf(db: DB | Tx, ws: string, a: EventActor) {
  if (a.type === "system" || !a.id) return "";
  return (await names(db, ws, [a])).get(`${a.type}:${a.id}`)?.name ?? "";
}
async function agentRow(db: DB | Tx, ws: string, id: string | null) {
  if (!id) return null;
  const [a] = await db.select({ id: agents.id, name: agents.name, ownerId: agents.ownerId }).from(agents).where(and(eq(agents.id, id), eq(agents.workspaceId, ws)));
  return a ?? null;
}
async function taggedAgents(db: DB | Tx, b: typeof boards.$inferSelect, body: string) {
  const acc = await boardAccess(db, b);
  return mentionedAgents(body, await agentsWhoSee(db, b, acc.memberIds)).map((x) => x.id);
}

/* ---------- the router: who hears each event type ---------- */
const ROUTES: { [T in EventType]: (db: DB | Tx, e: Ev<T>) => Promise<Delivery[]> } = {
  async activity(db, e) {
    const { activity, data } = e.payload;
    const out: Delivery[] = [{ to: "webhook", activity: { workspaceId: e.ws, boardId: e.boardId, cardId: e.cardId, type: activity, actorType: e.actor.type, actorId: e.actor.id, payload: data } }];
    // a person's change on a card an agent is on reaches that agent (v1.3.0)
    if (e.cardId) out.push(...toAgents(await cardChangedTo(db, { ws: e.ws, cardId: e.cardId, type: activity, actor: e.actor, commentId: typeof data.commentId === "string" ? data.commentId : null, now: e.now })));
    if (e.payload.live) out.push(live({ type: "board", ws: e.ws, board: e.boardId, card: e.cardId }));
    // 1.12.0: a card moving to another list tells its owner and the people on it
    if (activity === "card_moved" && e.cardId) out.push(...(await cardMoved(db, e, e.cardId, data)));
    return out;
  },

  // the person asked; the card's people hear a decision was asked on it (1.2.1), bell only, except the person asked and
  // the owner
  async "decision.asked"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId), name = await nameOf(db, e.ws, e.actor), actor = who(e.actor);
    const out = [person({ workspaceId: e.ws, userIds: [dec.toId], type: "ask", actor, text: `${name} is waiting on you: ${dec.title}`, decisionId: dec.id, cardId: dec.cardId, agentId: agentOf(e.actor), now: e.now })];
    if (dec.cardId && dec.boardId) {
      const b = await boardOf(db, e.ws, dec.boardId), k = await cardOf(db, e.ws, dec.cardId);
      const people = await peopleWhoSee(db, b), onCard = (await cardPeopleWhoSee(db, b, k.id)).map((p) => p.id);
      out.push(person({ workspaceId: e.ws, userIds: onCard.filter((u) => u !== dec.toId && u !== k.ownerId && people.some((p) => p.id === u)), type: "decision_on_card", actor, text: `${name} asked a decision on ${b.prefix}-${k.number}`, excerpt: dec.title, decisionId: dec.id, cardId: k.id, agentId: agentOf(e.actor), now: e.now }));
    }
    return out;
  },

  // "a question you or your agent asked was answered"; the asking agent's owner session
  async "decision.answered"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId), name = await nameOf(db, e.ws, e.actor);
    const asker = dec.fromType === "agent" ? (await agentRow(db, e.ws, dec.fromId))?.ownerId : dec.fromId;
    return [
      person({ workspaceId: e.ws, userIds: [asker], type: "answer", actor: who(e.actor), text: `${name} answered: ${dec.title}`, decisionId: dec.id, cardId: dec.cardId, now: e.now }),
      ...toAgents(decisionEventTo(dec, "decision.answered", e.actor, e.now)),
    ];
  },

  // a comment in a decision's discussion. A person's: the asking agent (decision.commented), other @mentioned agents,
  // @mentioned people, and the person it waits on. The asking agent's own (1.10.0): @mentioned people and agents, the
  // person it waits on, and the decision's live hint so its page refreshes.
  async "decision.commented"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId), name = await nameOf(db, e.ws, e.actor), actor = who(e.actor);
    const [m] = await db.select({ body: decisionMessages.body }).from(decisionMessages).where(and(eq(decisionMessages.id, e.commentId), eq(decisionMessages.workspaceId, e.ws)));
    if (!dec.boardId || !m || !actor) return [];
    const b = await boardOf(db, e.ws, dec.boardId), where = `“${dec.title}”`;
    const hit = mentionedPeople(m.body, await peopleWhoSee(db, b));
    const mention = person({ workspaceId: e.ws, userIds: hit.map((p) => p.id), type: "mention", actor, text: `${name} mentioned you on ${where}`, excerpt: m.body, decisionId: dec.id, cardId: dec.cardId, agentId: agentOf(e.actor), now: e.now });
    const tagged = await taggedAgents(db, b, m.body);
    const comment = person({ workspaceId: e.ws, userIds: commentRecipients({ ownerId: dec.toId, actor, mentioned: hit }), type: "comment", actor, text: `${name} commented on ${where}`, excerpt: m.body, decisionId: dec.id, cardId: dec.cardId, agentId: agentOf(e.actor), now: e.now });
    // 1.14.0: workspace Slack channels that take decision.commented (channel-only: no webhook delivery)
    const channels = decisionHook(e, "decision.commented", dec, { comment_id: e.commentId });
    if (actor.type !== "user") {
      return [
        ...toAgents(await mentionEventsTo(db, { ws: e.ws, agentIds: tagged, decisionId: dec.id, cardId: dec.cardId, commentId: e.commentId, actor: e.actor, now: e.now })),
        mention, comment, live({ type: "decision", ws: e.ws, decision: dec.id }), ...channels,
      ];
    }
    return [
      ...toAgents(decisionEventTo(dec, "decision.commented", e.actor, e.now)),
      ...toAgents(await mentionEventsTo(db, { ws: e.ws, agentIds: tagged, decisionId: dec.id, cardId: dec.cardId, skipAgent: dec.fromType === "agent" ? dec.fromId : null, commentId: e.commentId, actor: e.actor, now: e.now })),
      mention, comment, ...channels,
    ];
  },

  // the new person; 1.10.0: and the asking agent (its owner session, else agent-wide)
  async "decision.reassigned"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId), name = await nameOf(db, e.ws, e.actor);
    return [
      person({ workspaceId: e.ws, userIds: [dec.toId], type: "ask", actor: who(e.actor), text: `${name} passed you a decision: ${dec.title}`, decisionId: dec.id, cardId: dec.cardId, now: e.now }),
      ...toAgents(decisionEventTo(dec, "decision.reassigned", e.actor, e.now)),
      // 1.10.1: the decision.reassigned workspace webhook (decision.to_user_id is the new person)
      ...decisionHook(e, "decision.reassigned", dec),
    ];
  },

  // 1.10.0: a person withdrew it and nobody undid it in time: the asking agent; an Undo or the agent's own change since
  // (it is no longer withdrawn) tells nobody. 1.10.1: and the decision.withdrawn workspace webhook, also when the
  // asking agent withdraws its own (at once: an agent's withdraw has no Undo; agentEvent drops the acting agent)
  async "decision.withdrawn"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId);
    return dec.status === "withdrawn" ? [...toAgents(decisionEventTo(dec, "decision.withdrawn", e.actor, e.now)), ...decisionHook(e, "decision.withdrawn", dec)] : [];
  },

  // a person reopening: the asking agent hears it; the asking agent reopening: the person it is routed to
  async "decision.reopened"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId);
    if (e.actor.type === "user") return toAgents(decisionEventTo(dec, "decision.reopened", e.actor, e.now));
    const name = await nameOf(db, e.ws, e.actor);
    return [person({ workspaceId: e.ws, userIds: [dec.toId], type: "ask", actor: who(e.actor), text: `${name} needs you again: ${dec.title}`, decisionId: dec.id, cardId: dec.cardId, agentId: agentOf(e.actor), now: e.now })];
  },

  // a card comment, a person's or (1.10.0) an agent's: @mentioned people, @mentioned agents (the session holding the
  // card; never the author), then the owner and the card's people. Agents on the card hear it through its activity row.
  async "comment.created"(db, e) {
    const k = await cardOf(db, e.ws, e.cardId), b = await boardOf(db, e.ws, k.boardId), name = await nameOf(db, e.ws, e.actor), actor = who(e.actor);
    const [m] = await db.select({ body: comments.body }).from(comments).where(and(eq(comments.id, e.commentId), eq(comments.workspaceId, e.ws)));
    if (!m || !actor) return [];
    // 1.21.9: the card's title, as a decision comment names the decision (the row's meta line already shows the card id)
    const where = `“${k.title}”`, out: Delivery[] = [];
    const hit = mentionedPeople(m.body, await peopleWhoSee(db, b));
    out.push(person({ workspaceId: e.ws, userIds: hit.map((p) => p.id), type: "mention", actor, text: `${name} mentioned you on ${where}`, excerpt: m.body, commentId: e.commentId, cardId: k.id, agentId: agentOf(e.actor), now: e.now }));
    out.push(...toAgents(await mentionEventsTo(db, { ws: e.ws, agentIds: await taggedAgents(db, b, m.body), cardId: k.id, commentId: e.commentId, actor: e.actor, now: e.now })));
    const onCard = (await cardPeopleWhoSee(db, b, k.id)).map((p) => p.id);
    out.push(person({ workspaceId: e.ws, userIds: commentRecipients({ ownerId: k.ownerId, people: onCard, actor, mentioned: hit }), type: "comment", actor, text: `${name} commented on ${where}`, excerpt: m.body, cardId: k.id, commentId: e.commentId, agentId: agentOf(e.actor), now: e.now }));
    return out;
  },

  // a new owner: the card's open agent decisions rerouted to them (SPEC §3.4), each as an ask from its agent, then the assignment
  async "card.assigned"(db, e) {
    const { ownerId, ref, rerouted } = e.payload;
    const decs = rerouted.length ? await db.select().from(decisions).where(and(inArray(decisions.id, rerouted), eq(decisions.workspaceId, e.ws))) : [];
    const nm = await names(db, e.ws, decs.map((x) => ({ type: "agent", id: x.fromId })));
    const out: Delivery[] = [];
    for (const x of rerouted.map((id) => decs.find((d) => d.id === id)).filter((d): d is (typeof decs)[number] => !!d)) {
      out.push(person({ workspaceId: e.ws, userIds: [ownerId], type: "ask", actor: x.fromId ? { type: "agent", id: x.fromId } : null, text: `${nm.get(`agent:${x.fromId}`)?.name ?? "An agent"} is waiting on you: ${x.title}`, decisionId: x.id, cardId: e.cardId, agentId: x.fromId, now: e.now }));
    }
    out.push(person({ workspaceId: e.ws, userIds: [ownerId], type: "assign", actor: who(e.actor), text: `${await nameOf(db, e.ws, e.actor)} made you the owner of ${ref}`, cardId: e.cardId, agentId: agentOf(e.actor), now: e.now }));
    // 1.10.1: the card.assigned workspace webhook, the card.moved shape plus the new owner's id
    out.push(...hook(e, "card.assigned", { boardId: (await cardOf(db, e.ws, e.cardId)).boardId, cardId: e.cardId, change: "card_owner", extra: { owner_user_id: ownerId } }));
    return out;
  },

  async "card.people_added"(db, e) {
    return [person({ workspaceId: e.ws, userIds: e.payload.userIds, type: "assign", actor: who(e.actor), text: `${await nameOf(db, e.ws, e.actor)} added you to ${e.payload.ref}`, cardId: e.cardId, agentId: agentOf(e.actor), now: e.now })];
  },

  // the agent taken off hears it too (it is no longer on the card, so the card change wouldn't reach it), then the rest
  async "card.agent_removed"(db, e) {
    return [
      ...toAgents([{ ws: e.ws, agentId: e.payload.agentId, type: "card.changed", cardId: e.cardId, actor: e.actor, now: e.now }]),
      ...toAgents(await cardChangedTo(db, { ws: e.ws, cardId: e.cardId, type: "agent_removed", actor: e.actor, now: e.now })),
    ];
  },

  // a released hold: the session that held the card
  async "card.released"(_db, e) {
    return toAgents([{ ws: e.ws, agentId: e.payload.agentId, sessionId: e.payload.sessionId, type: "card.changed", cardId: e.cardId, actor: e.actor, now: e.now }]);
  },

  // chat (SPEC §6.3a). A person's message: the chat tabs, workspace webhooks, and the agent (a session's own chat, or
  // "To" one session, goes to that session). An agent's reply: the person (bell, then email or Slack), the chat tabs, webhooks.
  async "chat.message"(db, e) {
    const [m] = await db.select().from(dmMessages).where(and(eq(dmMessages.id, e.messageId), eq(dmMessages.workspaceId, e.ws)));
    if (!m) throw new Error("an event's chat message is missing");
    const hook = (sender: "user" | "agent"): Delivery => ({ to: "webhook", ws: e.ws, event: "message.created", data: { message: { id: m.id, agent_id: m.agentId, user_id: m.userId, sender, board_id: m.boardId, created_at: m.createdAt.toISOString() } } });
    const dm = live({ type: "dm", ws: e.ws, agent: m.agentId, users: [m.userId] });
    // 1.23.1: a broadcast reaches each of its recipient sessions (an ended one's event goes agent-wide, where the stream
    // check wakes only sessions whose inbox has it)
    const to = m.sender === "user" && m.broadcast ? (await db.select({ s: dmRecipients.sessionId }).from(dmRecipients).where(and(eq(dmRecipients.messageId, m.id), eq(dmRecipients.workspaceId, e.ws)))).map((r) => r.s) : [m.targetSessionId];
    if (m.sender === "user") return [dm, hook("user"), ...toAgents(to.map((sessionId) => ({ ws: e.ws, agentId: m.agentId, sessionId, type: "chat" as const, messageId: m.id, actor: e.actor, now: e.now })))];
    return [
      person({ workspaceId: e.ws, userIds: [m.userId], type: "reply", actor: who(e.actor), text: `${await nameOf(db, e.ws, e.actor)} replied to you: ${m.body.slice(0, 120)}`, excerpt: m.body, agentId: m.agentId, now: e.now }),
      dm, hook("agent"),
    ];
  },

  // a board or memory proposal: the owner's bell and chat; a memory one also the Memory tab
  async "proposal.created"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId), name = await nameOf(db, e.ws, e.actor), agentId = agentOf(e.actor) ?? undefined;
    const memory = dec.kind === "memory";
    return [
      person({ workspaceId: e.ws, userIds: [dec.toId], type: "ask", actor: who(e.actor), text: `${name} proposes ${memory ? "a memory entry" : "a new board"}: ${dec.title}`, decisionId: dec.id, agentId: agentOf(e.actor), now: e.now }),
      live({ type: "dm", ws: e.ws, agent: agentId, users: dec.toId ? [dec.toId] : [] }),
      ...(memory ? [live({ type: "agents", ws: e.ws, agent: agentId })] : []),
    ];
  },

  // its outcome: the owner's chat, and decision.resolved on the agent's MCP stream (no browser hears it: users []);
  // 1.10.0: and a proposal.resolved agent event, so the callback and a stream's replay have it too
  async "proposal.resolved"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId), a = await agentRow(db, e.ws, dec.fromId);
    if (!a) return [];
    return [
      ...(dec.toId ? [live({ type: "dm", ws: e.ws, agent: a.id, users: [dec.toId] })] : []),
      live({ type: "decision", ws: e.ws, agent: a.id, decision: dec.id, status: e.payload.status, users: [] }),
      ...toAgents(decisionEventTo(dec, "proposal.resolved", e.actor, e.now)),
    ];
  },

  async "memory.updated"(db, e) {
    return toAgents(await memoryUpdatedTo(db, { ws: e.ws, memoryId: e.memoryId, scopes: e.payload.scopes, actor: e.actor, now: e.now }));
  },

  // handed to another agent (a person, or a session adopting it): the decision page and the Agents page refresh;
  // 1.10.0: the agent it went to (its new owner session, else agent-wide) and the agent it left (the session that had it)
  // each get decision.handed. An adopting session is the actor, so it gets nothing back.
  // Between sessions of one agent (a person's session hand-over, a resume; 1.10.0): the receiving session, and the
  // giving one only while it is live (an ended one would fall back to agent-wide and hear it twice).
  async "decision.handed"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId), { to, from, fromSession } = e.payload;
    const ev = (agentId: string, sessionId: string | null): AgentEventIn => ({ ws: e.ws, agentId, sessionId, type: "decision.handed", decisionId: dec.id, cardId: dec.cardId, actor: e.actor, now: e.now });
    const out: AgentEventIn[] = [ev(to, dec.fromId === to ? dec.ownerSessionId : null)];
    if (from && from !== to) out.push(ev(from, fromSession ?? null));
    else if (from === to && fromSession && fromSession !== dec.ownerSessionId) {
      const [s] = await db.select({ endedAt: agentSessions.endedAt, lastSeenAt: agentSessions.lastSeenAt, streamedAt: agentSessions.streamedAt }).from(agentSessions).where(and(eq(agentSessions.id, fromSession), eq(agentSessions.workspaceId, e.ws)));
      if (s && sessionState(s, e.now) !== "ended") out.push(ev(from, fromSession));
    }
    // 1.10.1: the decision.handed workspace webhook when it goes to another agent (decision.from is the new one);
    // a move between sessions of one agent changes nothing a webhook carries, so it sends none
    const hooked = from && from !== to ? decisionHook(e, "decision.handed", dec, { from_agent_id: from }) : [];
    return [live({ type: "decision", ws: e.ws, decision: e.decisionId }), live({ type: "agents", ws: e.ws, agent: to }), ...toAgents(out), ...hooked];
  },

  // "Picked up by …" (SPEC §6.3b): the person who answered, or who sent the chat messages, once
  async "pickup.decision"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId);
    return [
      person({ workspaceId: e.ws, userIds: [dec.answeredById], type: "reply", actor: who(e.actor), text: `${e.payload.line}: ${dec.title}`, decisionId: dec.id, agentId: agentOf(e.actor), now: e.now }),
      live({ type: "decision", ws: e.ws, decision: dec.id }),
    ];
  },
  async "pickup.chat"(_db, e) {
    const { agentId, userId, line, count } = e.payload;
    return [
      person({ workspaceId: e.ws, userIds: [userId], type: "reply", actor: who(e.actor), text: `${line}: ${count === 1 ? "your message" : `${count} messages`}`, agentId, now: e.now }),
      live({ type: "dm", ws: e.ws, agent: agentId, users: [userId] }),
    ];
  },
  // an agent-to-agent takeover tells the person asked (bell, and the takeover email and Slack DM)
  async "pickup.takeover"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId);
    return [person({ workspaceId: e.ws, userIds: [dec.toId], type: "reply", actor: who(e.actor), text: e.payload.text, excerpt: e.payload.excerpt, decisionId: dec.id, cardId: dec.cardId, agentId: agentOf(e.actor), now: e.now })];
  },

  // no session picked it up within 15 minutes: the person who answered or wrote
  async "unpicked.decision"(db, e) {
    const dec = await decisionOf(db, e.ws, e.decisionId), a = await agentRow(db, e.ws, dec.fromId);
    return [person({ workspaceId: e.ws, userIds: [dec.answeredById], type: "unpicked", actor: a ? { type: "agent", id: a.id } : null, text: `${unpickedText(a?.name ?? "the agent", true)}: ${dec.title}`, excerpt: answerText(dec) || null, decisionId: dec.id, agentId: dec.fromId, now: e.now })];
  },
  async "unpicked.chat"(db, e) {
    const [m] = await db.select().from(dmMessages).where(and(eq(dmMessages.id, e.messageId), eq(dmMessages.workspaceId, e.ws)));
    if (!m) throw new Error("an event's chat message is missing");
    const a = await agentRow(db, e.ws, m.agentId);
    return [person({ workspaceId: e.ws, userIds: [m.userId], type: "unpicked", actor: a ? { type: "agent", id: a.id } : null, text: unpickedText(a?.name ?? "the agent", false), excerpt: m.body || null, agentId: m.agentId, now: e.now })];
  },

  // 1.12.0: the agent's owner, while still in the workspace (bell; email and Slack per the Spending limit row)
  async "agent.limit"(db, e) {
    const a = await agentRow(db, e.ws, e.payload.agentId);
    if (!a?.ownerId) return [];
    const [m] = await db.select({ u: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, e.ws), eq(workspaceMembers.userId, a.ownerId)));
    if (!m) return [];
    return [person({ workspaceId: e.ws, userIds: [a.ownerId], type: "limit", actor: { type: "agent", id: a.id }, text: `${a.name} hit its spending limit`, agentId: a.id, now: e.now })];
  },

  // 1.12.0: the people the job found due, if they are still the owner or on the card and can see the board; a
  // card done, archived or deleted since, or with another due date now, tells nobody
  async "card.due"(db, e) {
    const k = await cardOf(db, e.ws, e.cardId), b = await boardOf(db, e.ws, k.boardId);
    if (k.done || k.archivedAt || k.deletedAt || b.archivedAt || b.deletedAt || k.dueDate !== e.payload.due) return [];
    const ids = await cardAudience(db, b, k);
    const ref = `${b.prefix}-${k.number}`, when = e.payload.when;
    return [person({ workspaceId: e.ws, userIds: e.payload.userIds.filter((u) => ids.includes(u)), type: "due", actor: null, text: when === "overdue" ? `${ref} is overdue: ${k.title}` : `${ref} is due ${when}: ${k.title}`, cardId: k.id, now: e.now })];
  },
};

/* ---------- 1.12.0: card owners and the people on a card ---------- */
// the card's owner and its people, each only while they can see the board (canSee)
export async function cardAudience(db: DB | Tx, b: typeof boards.$inferSelect, k: Pick<typeof cards.$inferSelect, "id" | "ownerId">) {
  const people = await peopleWhoSee(db, b), onCard = (await cardPeopleWhoSee(db, b, k.id)).map((p) => p.id);
  return [...new Set([k.ownerId, ...onCard])].filter((u): u is string => !!u && people.some((p) => p.id === u));
}
// a card moved to another list: its owner and people, never the person who moved it (notify drops them) nor, for an
// agent's move, that agent's owner: your agent's actions are yours (the 1.10.2 rule for its mentions)
async function cardMoved(db: DB | Tx, e: Ev<"activity">, cardId: string, data: Record<string, unknown>): Promise<Delivery[]> {
  const k = await cardOf(db, e.ws, cardId), b = await boardOf(db, e.ws, k.boardId);
  if (k.archivedAt || k.deletedAt || b.deletedAt) return [];
  const toId = typeof data.toListId === "string" ? data.toListId : k.listId;
  const [l] = await db.select({ name: lists.name }).from(lists).where(and(eq(lists.id, toId), eq(lists.boardId, b.id)));
  const owner = e.actor.type === "agent" ? (await agentRow(db, e.ws, e.actor.id))?.ownerId ?? null : null;
  const ids = (await cardAudience(db, b, k)).filter((u) => u !== owner);
  const name = (await nameOf(db, e.ws, e.actor)) || (typeof data.by === "string" ? data.by : "Kumiban");
  return [person({ workspaceId: e.ws, userIds: ids, type: "card_moved", actor: who(e.actor), text: `${name} moved ${b.prefix}-${k.number} to ${l?.name ?? "another list"}`, cardId: k.id, agentId: agentOf(e.actor), now: e.now })];
}
