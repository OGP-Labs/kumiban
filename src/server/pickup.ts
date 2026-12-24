// SPDX-License-Identifier: FSL-1.1-MIT
// 1.2.0 (SPEC §6.3b "Picked up"): agents say they picked up chat messages and
// decision answers; nobody picking one up in 15 minutes alerts the person once; a person can hand an unpicked decision
// or chat to another agent that can see the board; a new session adopts the board's unpicked decisions.
import { and, asc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { agentSessions, agents, boards, cardAgents, activityEvents, decisionMessages, decisions, dmMessages, sessionCards } from "./db/schema.ts";
import type { SessionRef } from "./db/schema.ts";
import { boardAccess, optionLabel, takeoverLine, takeoverWhy } from "./decisions.ts";
import { publish } from "./events.ts";
import { agentsWhoSee } from "./routes/boards.ts";
import { emit } from "./live.ts";
import { sessionState } from "./sessions.ts";
import { ago } from "../shared/ago.ts";
import { pictureUrl } from "./http.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Decision = typeof decisions.$inferSelect;
type Dm = typeof dmMessages.$inferSelect;
type Board = typeof boards.$inferSelect;
type Session = typeof agentSessions.$inferSelect;
export const UNPICKED_MS = 15 * 60e3;

export const where = (s: Pick<Session, "repo" | "branch"> | null | undefined) => (s?.repo ? `${s.repo}${s.branch ? ` · ${s.branch}` : ""}` : "");
// "Picked up by <agent> · <board> · <repo> · <branch>" (the decision thread line); the board is left
// out when unknown. Chat shows the short form (chatPicked) with the repo and branch on hover.
export const pickedLine = (agent: string, s: Pick<Session, "repo" | "branch"> | null | undefined, board?: string | null) => `Picked up by ${[agent, board, where(s)].filter(Boolean).join(" · ")}`;
export const chatPicked = (agent: string, board?: string | null) => `Picked up by ${[agent, board].filter(Boolean).join(" · ")}`;
const ref = (s: Session | null, at: Date): SessionRef | null => (s ? { session_id: s.id, repo: s.repo, branch: s.branch, at: at.toISOString() } : null);
// 1.6.1 (D-31): a session that takes a decision owns it. Every take (get_decision, read_messages and hello picking up an
// answer, send_message and update_decision on an agent-wide one) writes this one pair: owner_session_id, and handled_by
// derived from it.
export const ownedBy = (s: Session, at: Date) => ({ ownerSessionId: s.id, handledBy: ref(s, at)! });
// "last seen 14 min ago" (the one time wording, src/shared/ago.ts)
export const agoText = (from: Date | null, now: Date) => (from ? `last seen ${ago(from, now)}` : "never seen");

interface Who { agent: { id: string; name: string; workspaceId: string }; session: Session | null; db: DB; now: Date }

// answered decisions of this agent read for the first time: mark, say so in the thread, tell the answerer once
export async function pickUpDecisions(w: Who, decs: Pick<Decision, "id" | "status" | "answeredByType" | "pickedUpAt">[]) {
  const ids = decs.filter((d) => d.status === "resolved" && d.answeredByType === "user" && !d.pickedUpAt).map((d) => d.id);
  if (!ids.length) return [];
  const got = await w.db.update(decisions).set({ pickedUpAt: w.now, ...(w.session ? ownedBy(w.session, w.now) : {}) })
    // 1.3.3: a session picks up only its own (or agent-wide) decisions, never another session's, ended or not
    .where(and(inArray(decisions.id, ids), eq(decisions.workspaceId, w.agent.workspaceId), eq(decisions.fromId, w.agent.id), isNull(decisions.pickedUpAt),
      w.session ? or(isNull(decisions.ownerSessionId), eq(decisions.ownerSessionId, w.session.id)) : undefined)).returning();
  // the decision's own board names the line: everyone who reads the thread can see it
  const bIds = [...new Set(got.map((d) => d.boardId).filter((x): x is string => !!x))];
  const bs = bIds.length ? await w.db.select({ id: boards.id, name: boards.name }).from(boards).where(and(inArray(boards.id, bIds), eq(boards.workspaceId, w.agent.workspaceId))) : [];
  for (const d of got) {
    const line = pickedLine(w.agent.name, w.session, bs.find((b) => b.id === d.boardId)?.name);
    await w.db.insert(decisionMessages).values({ workspaceId: d.workspaceId, decisionId: d.id, authorType: "system", authorId: null, kind: "system", body: line, createdAt: w.now });
    await publish(w.db, { type: "pickup.decision", ws: d.workspaceId, actor: { type: "agent", id: w.agent.id }, decisionId: d.id, payload: { line }, now: w.now });
  }
  return got.map((d) => d.id);
}

// chat messages read for the first time: the message shows "Picked up by …" (its claiming session) and each person gets one note
// 1.6.3: "first time" is chatInbox's firstRead (fetched_at was null when it took them); no column of its own
export async function pickUpChat(w: Who, taken: (Pick<Dm, "id" | "userId"> & { firstRead?: boolean })[]) {
  const got = taken.filter((m) => m.firstRead);
  if (!got.length) return 0;
  for (const u of new Set(got.map((m) => m.userId))) {
    const n = got.filter((m) => m.userId === u).length, line = pickedLine(w.agent.name, w.session);
    await publish(w.db, { type: "pickup.chat", ws: w.agent.workspaceId, actor: { type: "agent", id: w.agent.id }, payload: { agentId: w.agent.id, userId: u, line, count: n }, now: w.now });
  }
  return got.length;
}

// the job: one alert per answer or message no session picked up within 15 minutes. It is its own notification type,
// `unpicked`: the bell row, the unpicked email and the Slack DM; the email and DM follow the Answers
// setting for a decision and Chat replies for a chat (src/server/notify/deliver.ts). unpicked_alert_at makes it once.
export const unpickedText = (agent: string, decision: boolean) => `No session of ${agent} has picked up your ${decision ? "answer" : "message"}`;
export const answerText = (d: Pick<Decision, "options" | "answerOption" | "answerNote">) => {
  const label = optionLabel(d);
  return [label ? `${d.answerOption === "other" ? "" : `${d.answerOption} · `}${label}` : null, d.answerNote].filter(Boolean).join(". ");
};
export async function sweepUnpicked(db: DB, now: Date) {
  const cut = new Date(now.getTime() - UNPICKED_MS);
  const decs = await db.update(decisions).set({ unpickedAlertAt: now })
    .where(and(eq(decisions.status, "resolved"), eq(decisions.answeredByType, "user"), eq(decisions.fromType, "agent"), eq(decisions.kind, "card"), isNull(decisions.pickedUpAt), isNull(decisions.unpickedAlertAt), isNull(decisions.archivedAt), lt(decisions.answeredAt, cut))).returning();
  const dms = await db.update(dmMessages).set({ unpickedAlertAt: now })
    .where(and(eq(dmMessages.sender, "user"), isNull(dmMessages.fetchedAt), isNull(dmMessages.unpickedAlertAt), isNull(dmMessages.handedToId), lt(dmMessages.createdAt, cut))).returning();
  const ids = [...new Set([...decs.map((d) => d.fromId), ...dms.map((m) => m.agentId)].filter((x): x is string => !!x))];
  const ags = ids.length ? await db.select({ id: agents.id }).from(agents).where(inArray(agents.id, ids)) : [];
  const actor = (id: string | null) => (id && ags.some((x) => x.id === id) ? { type: "agent" as const, id } : { type: "system" as const, id: null });
  // the person who answered or wrote (src/server/events.ts "unpicked.decision", "unpicked.chat")
  for (const d of decs) await publish(db, { type: "unpicked.decision", ws: d.workspaceId, actor: actor(d.fromId), decisionId: d.id, now });
  const seen = new Set<string>();
  for (const m of [...dms].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())) {
    const k = `${m.agentId}:${m.userId}`;
    if (seen.has(k)) continue; // several messages in one conversation: one alert, quoting the newest
    seen.add(k);
    await publish(db, { type: "unpicked.chat", ws: m.workspaceId, actor: actor(m.agentId), messageId: m.id, now });
  }
  return { decisions: decs.length, messages: dms.length };
}

// the agents that may take a decision on this board: not removed, and they see it (agentSees with the owner's role)
export async function agentsForBoard(db: DB, b: Board) {
  const acc = await boardAccess(db, b);
  return agentsWhoSee(db, b, acc.memberIds);
}

// the hand-off dialog's rows: only agents the person already sees in the workspace (routes/agents.ts
// listFor), each saying whether it can see the board (agentSees; the hand route refuses the others, the dialog shows them
// disabled) and whether it has a live session ("Has a live session" / "Will see it next time it runs")
export interface HandRow { id: string; name: string; initials: string; picture: string | null; canSee: boolean; live: boolean }
export async function handRows(db: DB, ws: string, list: Pick<typeof agents.$inferSelect, "id" | "name" | "initials" | "pictureKey">[], sees: (id: string) => boolean, now: Date): Promise<HandRow[]> {
  if (!list.length) return [];
  const ss = await db.select({ agentId: agentSessions.agentId, endedAt: agentSessions.endedAt, lastSeenAt: agentSessions.lastSeenAt, streamedAt: agentSessions.streamedAt }).from(agentSessions)
    .where(and(eq(agentSessions.workspaceId, ws), inArray(agentSessions.agentId, list.map((a) => a.id)), isNull(agentSessions.endedAt)));
  const rows = list.map((a) => ({ id: a.id, name: a.name, initials: a.initials, picture: pictureUrl(a), canSee: sees(a.id), live: ss.some((s) => s.agentId === a.id && sessionState(s, now) === "live") }));
  return [...rows.filter((r) => r.canSee), ...rows.filter((r) => !r.canSee)];
}

// hand a decision to another agent (a person, or a session adopting it): the thread and the old agent are told
// (v1.3.0: a person's hand-off leaves it agent-wide, owner_session_id null, until one of the new agent's sessions acts
// on it; an adopting session owns it at once)
// 1.10.0: by = the person handing it (the agents hear who did); both agents get decision.handed
export async function handDecision(db: DB | Tx, d: Decision, to: { id: string; name: string }, line: string, now: Date, session: Session | null = null, by: { id: string } | null = null) {
  await db.update(decisions).set({ fromId: to.id, handedFromId: d.fromId, handedNoticeAt: null, handledBy: ref(session, now), ownerSessionId: session?.id ?? null, pickedUpAt: null, unpickedAlertAt: now, updatedAt: now, lastActivityAt: now })
    .where(and(eq(decisions.id, d.id), eq(decisions.workspaceId, d.workspaceId)));
  await db.insert(decisionMessages).values({ workspaceId: d.workspaceId, decisionId: d.id, authorType: "system", authorId: null, kind: "system", body: line, createdAt: now });
  // the decision page, the Agents page and both agents (src/server/events.ts "decision.handed")
  await publish(db, { type: "decision.handed", ws: d.workspaceId, actor: by ? { type: "user", id: by.id } : session ? { type: "agent", id: to.id } : { type: "system", id: null }, decisionId: d.id, payload: { to: to.id, from: d.fromId, fromSession: d.ownerSessionId }, now });
}

// v1.3.0: a person hands one session's work to another open session of the same agent: its decisions (open or
// answered), its card holds and the unread messages in its session chat. Thread lines say so; nobody is notified.
export async function handSession(db: DB, o: { agent: { id: string; name: string; workspaceId: string }; from: Session; to: Session; by: { id: string; name: string }; now: Date }) {
  const { agent: a, from, to, now } = o;
  const label = [a.name, where(to)].filter(Boolean).join(" · ");
  const line = `Handed to ${label} by ${o.by.name}`;
  const out = await db.transaction(async (tx) => {
    const decs = await tx.update(decisions).set({ ...ownedBy(to, now), updatedAt: now })
      .where(and(eq(decisions.workspaceId, a.workspaceId), eq(decisions.fromId, a.id), eq(decisions.ownerSessionId, from.id), inArray(decisions.status, ["open", "resolved"]), isNull(decisions.archivedAt))).returning({ id: decisions.id });
    if (decs.length) await tx.insert(decisionMessages).values(decs.map((d) => ({ workspaceId: a.workspaceId, decisionId: d.id, authorType: "system" as const, authorId: null, kind: "system" as const, body: line, createdAt: now })));
    // 1.10.0: each decision moved tells the receiving session, and the giving one while it is live
    for (const d of decs) await publish(tx, { type: "decision.handed", ws: a.workspaceId, actor: { type: "user", id: o.by.id }, decisionId: d.id, payload: { to: a.id, from: a.id, fromSession: from.id }, now });
    const holds = await tx.update(sessionCards).set({ sessionId: to.id }).where(and(eq(sessionCards.workspaceId, a.workspaceId), eq(sessionCards.sessionId, from.id))).returning({ cardId: sessionCards.cardId });
    const msgs = await tx.update(dmMessages).set({ threadSessionId: to.id, targetSessionId: to.id, claimedSessionId: null })
      .where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.threadSessionId, from.id), eq(dmMessages.sender, "user"), isNull(dmMessages.fetchedAt))).returning({ userId: dmMessages.userId });
    const users = [...new Set([o.by.id, ...msgs.map((m) => m.userId)])];
    // the old thread (now history) and the new one both say what happened
    await tx.insert(dmMessages).values(users.flatMap((u) => [from.id, to.id].map((sid) => ({ workspaceId: a.workspaceId, agentId: a.id, userId: u, sender: "system" as const, body: line, boardId: to.boardId, threadSessionId: sid, createdAt: now, fetchedAt: now }))));
    return { decisions: decs.map((d) => d.id), cards: holds.map((h) => h.cardId), messages: msgs.length, users };
  });
  await emit(db, { type: "dm", ws: a.workspaceId, agent: a.id, users: out.users });
  await emit(db, { type: "agents", ws: a.workspaceId, agent: a.id });
  return out;
}

// hello's resume_session: a restarted conversation names the session it had before. The old session ends (closed_by
// 'resumed') and its card holds, its decisions (open or answered) and its session chat (history and unread) move to the
// new one. The caller checks it is the same agent and another session; nothing is ever merged by repository or folder.
export async function resumeSession(db: DB, o: { agent: { id: string; name: string; workspaceId: string }; from: Session; to: Session; now: Date }) {
  const { agent: a, from, to, now } = o;
  const line = `Resumed by ${[a.name, where(to)].filter(Boolean).join(" · ")} (the same conversation, restarted)`;
  const out = await db.transaction(async (tx) => {
    await tx.update(agentSessions).set({ endedAt: from.endedAt ?? now, closedBy: "resumed" }).where(and(eq(agentSessions.id, from.id), eq(agentSessions.workspaceId, a.workspaceId)));
    const decs = await tx.update(decisions).set({ ...ownedBy(to, now), updatedAt: now })
      .where(and(eq(decisions.workspaceId, a.workspaceId), eq(decisions.fromId, a.id), eq(decisions.ownerSessionId, from.id), inArray(decisions.status, ["open", "resolved"]), isNull(decisions.archivedAt))).returning({ id: decisions.id });
    if (decs.length) await tx.insert(decisionMessages).values(decs.map((d) => ({ workspaceId: a.workspaceId, decisionId: d.id, authorType: "system" as const, authorId: null, kind: "system" as const, body: line, createdAt: now })));
    // 1.10.0: each decision moved tells the new session (system: the agent's own action would never reach it);
    // the old session has just ended, so it hears nothing
    for (const d of decs) await publish(tx, { type: "decision.handed", ws: a.workspaceId, actor: { type: "system", id: null }, decisionId: d.id, payload: { to: a.id, from: a.id, fromSession: from.id }, now });
    const holds = await tx.update(sessionCards).set({ sessionId: to.id }).where(and(eq(sessionCards.workspaceId, a.workspaceId), eq(sessionCards.sessionId, from.id))).returning({ cardId: sessionCards.cardId });
    await tx.update(agents).set({ workingSessionId: to.id }).where(and(eq(agents.id, a.id), eq(agents.workspaceId, a.workspaceId), eq(agents.workingSessionId, from.id)));
    const msgs = await tx.update(dmMessages).set({ threadSessionId: to.id }).where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), eq(dmMessages.threadSessionId, from.id))).returning({ userId: dmMessages.userId });
    // unread messages aimed at the old session (or claimed by it) go to the new one
    await tx.update(dmMessages).set({ targetSessionId: to.id, claimedSessionId: null }).where(and(eq(dmMessages.workspaceId, a.workspaceId), eq(dmMessages.agentId, a.id), or(eq(dmMessages.targetSessionId, from.id), eq(dmMessages.claimedSessionId, from.id)), eq(dmMessages.sender, "user"), isNull(dmMessages.fetchedAt)));
    if (!to.boardId && from.boardId) await tx.update(agentSessions).set({ boardId: from.boardId, boardFrom: from.boardFrom }).where(and(eq(agentSessions.id, to.id), eq(agentSessions.workspaceId, a.workspaceId)));
    return { decisions: decs.map((d) => d.id), cards: holds.map((h) => h.cardId), messages: msgs.length, users: [...new Set(msgs.map((m) => m.userId))] };
  });
  if (out.users.length) await emit(db, { type: "dm", ws: a.workspaceId, agent: a.id, users: out.users });
  await emit(db, { type: "agents", ws: a.workspaceId, agent: a.id });
  return out;
}

// the old agent hears once that a decision went to another agent
export async function handedAway(db: DB, agent: { id: string; workspaceId: string }, now: Date) {
  const rows = await db.update(decisions).set({ handedNoticeAt: now })
    .where(and(eq(decisions.workspaceId, agent.workspaceId), eq(decisions.handedFromId, agent.id), ne(decisions.fromId, agent.id), isNull(decisions.handedNoticeAt))).returning();
  if (!rows.length) return [];
  const to = await db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, rows.map((r) => r.fromId!).filter(Boolean)));
  return rows.map((r) => ({ decision_id: r.id, ref: r.number ? `D-${r.number}` : null, question: r.title, now_with: to.find((x) => x.id === r.fromId)?.name ?? "another agent", note: "A person handed this to another agent (or one adopted it); don't act on it." }));
}

// this agent's decisions on board b (open, or answered and not picked up) whose owner session has ended move to this
// session: the thread says "Adopted by …", and the move is conditional on the old owner, so across replicas only the
// first session to get there takes each one. hello (1.3.3) asks for the same repository too; read_messages (1.10.0)
// takes them for any session of the agent on that board. Live sessions keep theirs.
const unpicked = () => or(eq(decisions.status, "open"), and(eq(decisions.status, "resolved"), eq(decisions.answeredByType, "user"), isNull(decisions.pickedUpAt)));
// 1.23.3: read_messages runs this on every call, so it reads only the columns it decides with (not a decision's context
// and options); the rows it moves come back whole from the UPDATE
type AdoptRow = Pick<Decision, "id" | "workspaceId" | "fromId" | "ownerSessionId">;
export async function adoptEndedOwn(w: Who, b: Board, rows: AdoptRow[] | null, o: { sameRepo: boolean }): Promise<Decision[]> {
  const s = w.session;
  if (!s || !b.adoptSameOwner) return [];
  const all = rows ?? await w.db.select({ id: decisions.id, workspaceId: decisions.workspaceId, fromId: decisions.fromId, ownerSessionId: decisions.ownerSessionId }).from(decisions).where(and(eq(decisions.workspaceId, b.workspaceId), eq(decisions.boardId, b.id), eq(decisions.kind, "card"), eq(decisions.fromType, "agent"), eq(decisions.fromId, w.agent.id),
    isNull(decisions.archivedAt), ne(decisions.ownerSessionId, s.id), unpicked())).limit(200);
  const theirs = all.filter((d) => d.fromId === w.agent.id && d.ownerSessionId && d.ownerSessionId !== s.id);
  if (!theirs.length) return [];
  const was = await w.db.select().from(agentSessions).where(and(inArray(agentSessions.id, [...new Set(theirs.map((d) => d.ownerSessionId!))]), eq(agentSessions.workspaceId, b.workspaceId)));
  const out: Decision[] = [];
  for (const d of theirs) {
    const old = was.find((x) => x.id === d.ownerSessionId);
    // same board (and, for hello, the same repository, as a resume of its card asks): another repository needs a person
    if (old && (sessionState(old, w.now) !== "ended" || (o.sameRepo && (old.repo ?? null) !== (s.repo ?? null)))) continue;
    const [won] = await w.db.update(decisions).set({ ...ownedBy(s, w.now), updatedAt: w.now }).where(and(eq(decisions.id, d.id), eq(decisions.workspaceId, d.workspaceId), eq(decisions.ownerSessionId, d.ownerSessionId!))).returning();
    if (!won) continue; // another session took it first
    await w.db.insert(decisionMessages).values({ workspaceId: d.workspaceId, decisionId: d.id, authorType: "system", authorId: null, kind: "system", body: `Adopted by ${[w.agent.name, where(s)].filter(Boolean).join(" · ")} (its session had ended)`, createdAt: w.now });
    await emit(w.db, { type: "decision", ws: d.workspaceId, decision: d.id });
    out.push(won);
  }
  return out;
}

// hello: the board's unpicked decisions. This agent's own answered ones are picked up; other agents' whose sessions are
// all gone are adopted when the board allows it (same owner: adopt_same_owner; other people's agents: adopt_others)
export async function adoptOnHello(w: Who & { ownerId: string }, b: Board) {
  const rows = await w.db.select().from(decisions).where(and(eq(decisions.workspaceId, b.workspaceId), eq(decisions.boardId, b.id), eq(decisions.kind, "card"), eq(decisions.fromType, "agent"), isNull(decisions.archivedAt),
    or(eq(decisions.status, "open"), and(eq(decisions.status, "resolved"), eq(decisions.answeredByType, "user"), isNull(decisions.pickedUpAt))))).orderBy(asc(decisions.createdAt)).limit(200);
  // v1.3.0: only this session's own (or agent-wide) ones; another session's cross over through a person or a resume
  const own = rows.filter((d) => d.fromId === w.agent.id && (!w.session || !d.ownerSessionId || d.ownerSessionId === w.session.id));
  // 1.3.3: this agent's decisions on this board whose session has ended, from the same repository, move to the
  // new session (the board's "same owner" adoption setting); a live session's stay with it
  const adoptedOwn = await adoptEndedOwn(w, b, rows, { sameRepo: true });
  const picked = await pickUpDecisions(w, [...own, ...adoptedOwn]);
  const others = rows.filter((d) => d.fromId && d.fromId !== w.agent.id);
  if (!others.length || (!b.adoptSameOwner && !b.adoptOthers)) return { picked_up: picked, adopted: adoptedOwn.map((d) => d.id) };
  const fromIds = [...new Set(others.map((d) => d.fromId!))];
  const [owners, sess] = await Promise.all([
    w.db.select({ id: agents.id, ownerId: agents.ownerId, removedAt: agents.removedAt }).from(agents).where(and(inArray(agents.id, fromIds), eq(agents.workspaceId, b.workspaceId))),
    w.db.select().from(agentSessions).where(and(inArray(agentSessions.agentId, fromIds), eq(agentSessions.workspaceId, b.workspaceId), isNull(agentSessions.endedAt))),
  ]);
  const gone = (agentId: string) => !sess.some((s) => s.agentId === agentId && sessionState(s, w.now) !== "ended");
  const allowed = (agentId: string) => { const o = owners.find((x) => x.id === agentId); if (!o) return false; return o.ownerId === w.ownerId ? b.adoptSameOwner : b.adoptOthers; };
  const adopted: string[] = adoptedOwn.map((d) => d.id);
  for (const d of others) {
    if (!gone(d.fromId!) || !allowed(d.fromId!)) continue;
    await handDecision(w.db, d, w.agent, `Adopted by ${w.agent.name}${where(w.session) ? ` · ${where(w.session)}` : ""} (the asking agent's sessions had ended)`, w.now, w.session);
    adopted.push(d.id);
    // an agent-to-agent takeover is the one that tells the person asked (bell, and the takeover email and Slack DM);
    // a hand-off between sessions of one agent only writes the thread line (decided 2026-12-11)
    if (d.status === "open" && w.session) {
      const cur: SessionRef = { session_id: w.session.id, repo: w.session.repo, branch: w.session.branch, at: w.now.toISOString() };
      const prev = { wasOrigin: true, ended: true, live: false };
      await publish(w.db, { type: "pickup.takeover", ws: d.workspaceId, actor: { type: "agent", id: w.agent.id }, decisionId: d.id, payload: { text: `${w.agent.name}: ${takeoverLine(w.agent.name, cur, prev)}`, excerpt: takeoverWhy(d.handledBy ?? d.origin ?? cur, prev) }, now: w.now });
    }
    if (d.status === "resolved") await pickUpDecisions(w, [{ ...d, pickedUpAt: null }]);
  }
  return { picked_up: picked, adopted };
}

// read_messages' card events: changes by others on the cards this agent is on, after a cursor
const CARD_EVENTS = ["card_moved", "card_moved_board", "comment_added", "card_owner", "agent_added", "agent_removed", "card_renamed", "card_description"];
export async function cardEvents(db: DB, agent: { id: string; workspaceId: string }, since: Date) {
  const rows = await db.select({ id: activityEvents.id, type: activityEvents.type, boardId: activityEvents.boardId, cardId: activityEvents.cardId, actorType: activityEvents.actorType, actorId: activityEvents.actorId, payload: activityEvents.payload, at: activityEvents.createdAt })
    .from(activityEvents)
    // the cards it is on (card_agents) and the cards a session of its holds (session_cards, set_working), as cardHolders
    .where(and(eq(activityEvents.workspaceId, agent.workspaceId), inArray(activityEvents.type, CARD_EVENTS),
      or(inArray(activityEvents.cardId, db.select({ c: cardAgents.cardId }).from(cardAgents).where(and(eq(cardAgents.agentId, agent.id), eq(cardAgents.workspaceId, agent.workspaceId)))),
        inArray(activityEvents.cardId, db.select({ c: sessionCards.cardId }).from(sessionCards).where(and(eq(sessionCards.agentId, agent.id), eq(sessionCards.workspaceId, agent.workspaceId))))), sql`${activityEvents.createdAt} > ${since.toISOString()}::timestamptz`,
      sql`not (${activityEvents.actorType} = 'agent' and ${activityEvents.actorId} = ${agent.id})`)).orderBy(activityEvents.createdAt).limit(100);
  return rows;
}
