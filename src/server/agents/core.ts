// SPDX-License-Identifier: FSL-1.1-MIT
// What an agent can do (SPEC §3.3, §6.2), shared by the MCP server and the REST API. Every read and write goes
// through boardsFor/boardRef/cardRef, which apply agentSees with the owner's current role: an agent never sees
// more than its owner, and loses access the moment the owner does.
import { readFileSync } from "node:fs";
import { boardReadOnly, uploadLimitMb } from "../billing.ts";
import { READ_ONLY_MESSAGE } from "../../shared/billing.ts";
import { peopleWhoSee, rerouteCard } from "../decisions.ts";
import { publish } from "../events.ts";
import { addCardPeople, cardPeopleWhoSee, removeCardPeople } from "../card-people.ts";
import { mailAgentConnected } from "./mail.ts";
import crypto from "node:crypto";
import net from "node:net";
import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { place, siblings } from "../positions.ts";
import { z } from "zod";
import type { Deps } from "../http.ts";
import type { DB } from "../db/index.ts";
import type { Role } from "../db/schema.ts";
import { MEMORY_TYPES } from "../db/schema.ts";
import { agentSessions, agentTokens, agents, attachments, decisionMessages, sessionCards, boardMembers, boardPrefixAliases, boards, cardAgents, cardAliases, cardLabels, cards, checklistItems, checklists, comments, activityEvents, decisions, labels, lists, oauthTokens, users, workspaceMembers } from "../db/schema.ts";
import { agentSees, canSee } from "../access.ts";
import { UUID_RE } from "../../shared/ids.ts";
import { FREE_BOARDS, MAX_LISTS } from "../../shared/boards.ts";
import { TITLE_MAX, WHY_MAX } from "../../shared/memory.ts";
import { LABEL_KEYS } from "../../shared/palette.ts";
import { emit } from "../live.ts";
import { copyCards, moveCardToBoard, nextNumber } from "../routes/boards.ts";
import { BLOCKED, extOf } from "../routes/cards.ts";
import { replyProgress } from "../chat.ts";
import { askPerson, getDecision, openDecisionsOf, readMessages, sendMessage, sessionInbox, updateDecision } from "./decisions.ts";
import { reportLimit } from "./limit.ts";
import { reportUsage, TOKENS_MAX, USAGE_MODELS_MAX } from "../usage.ts";
import type { UsageReport } from "../usage.ts";
import { proposeBoard } from "../proposals.ts";
import { getMemory, listMemories, memoriesFor, proposeMemory } from "../memory.ts";
import { checkedAddress, pinnedFetch } from "../netsafe.ts";
import { cardLink } from "../addresses.ts";
import { wsSlugOf } from "../ws-slugs.ts";
import { boardWorkflow, stageMove } from "../workflow.ts";
import { adoptOnHello, handedAway, resumeSession } from "../pickup.ts";
import { cardNotDone } from "../done.ts";
import { HOW_TO, instructionsText, listenInstruction, promptsFor } from "./playbook.ts";
import type { ListenSetting } from "./playbook.ts";
import { DEFAULT_BOARD_LISTS, PR_LINK, WORKFLOW_BLOCKED, WORKFLOW_OFF, afterMerge, stepRules, workflowProblem } from "../../shared/workflow.ts";
import { prMerged, stepsFor } from "../steps.ts";
import { addLinks, linksOf, removeLinks, tooMany } from "../card-links.ts";
import { CARD_LINKS_MAX, LINK_TITLE_MAX, LINK_URL_MAX, cardLinkOf, cardRefsIn, githubPr, parseLinkUrl } from "../../shared/card-links.ts";
import type { LinkKind } from "../../shared/card-links.ts";
import type { AgentStage } from "../../shared/workflow.ts";
import { archiveList, createLabel, createList, moveList, moveListCards, renameLabel, renameList, sortList, updateBoard } from "./structure.ts";

export type Agent = typeof agents.$inferSelect;
export type Session = typeof agentSessions.$inferSelect;
type Board = typeof boards.$inferSelect;
type Card = typeof cards.$inferSelect;

export { LIVE_MS, ENDED_MS, sessionState, sessionStatus } from "../sessions.ts";
export type { SessionState, SessionStatus } from "../sessions.ts";
import { ENDED_MS, LIVE_MS, STREAM_GONE_MS, hasHello, sessionNow, sessionState } from "../sessions.ts";
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

// an error the agent reads: a tool error over MCP, a JSON error over REST
export class AgentError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 413 | 429;
  extra: Record<string, unknown> | undefined; // more fields for the REST error (e.g. the pending proposal_id)
  constructor(status: AgentError["status"], message: string, extra?: Record<string, unknown>) { super(message); this.status = status; this.extra = extra; }
}
const need: (ok: unknown, status: AgentError["status"], msg: string) => asserts ok = (ok, status, msg) => { if (!ok) throw new AgentError(status, msg); };

// cache: set on the Ag of one MCP or REST request (never on a long-lived stream's), so the request reads the agent's
// boards once (boardsFor); spreads of the Ag share it
export interface AgCache { boards?: Promise<Board[]> }
export interface Ag { d: Deps; agent: Agent; owner: { userId: string; role: Role; name: string; title: string | null }; session: Session | null; cache?: AgCache }

/* ---------- tokens ---------- */
const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
export function newAgentToken() {
  let s = "";
  for (const b of crypto.randomBytes(64)) { if (b < 248) s += B62[b % 62]; if (s.length === 32) break; }
  while (s.length < 32) s += B62[crypto.randomInt(62)];
  return "kbn_" + s;
}

// Bearer token -> agent with its owner's current membership, or null (unknown, revoked, expired, owner gone)
export async function agentForToken(d: Deps, token: string | undefined): Promise<Omit<Ag, "session"> | null> {
  if (!token || token.length > 200) return null;
  const now = d.now(), h = sha256(token);
  // 1.23.3: one query (token, agent, owner's membership) instead of three; every MCP request and stream ping runs it
  const tok = token.startsWith("kbn_")
    ? d.db.select({ a: agentTokens.agentId }).from(agentTokens).where(and(eq(agentTokens.tokenHash, h), isNull(agentTokens.revokedAt)))
    : d.db.select({ a: oauthTokens.agentId }).from(oauthTokens).where(and(eq(oauthTokens.id, h), eq(oauthTokens.kind, "access"), gt(oauthTokens.expiresAt, now)));
  const [r] = await d.db.select({ a: agents, role: workspaceMembers.role, title: workspaceMembers.title, name: users.name }).from(agents)
    // the owner left the workspace: the agent goes with them
    .innerJoin(workspaceMembers, and(eq(workspaceMembers.workspaceId, agents.workspaceId), eq(workspaceMembers.userId, agents.ownerId)))
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(and(inArray(agents.id, tok), isNull(agents.removedAt))).limit(1);
  if (!r) return null;
  return { d, agent: r.a, owner: { userId: r.a.ownerId, role: r.role, name: r.name, title: r.title } };
}

// first call flips the agent to connected; last_seen_at is written at most once a minute (1.23.3; was 30 s)
export const SEEN_WRITE_MS = 60e3;
export async function touch(ag: Omit<Ag, "session">) {
  const now = ag.d.now(), a = ag.agent;
  if (a.status === "connected" && a.lastSeenAt && now.getTime() - a.lastSeenAt.getTime() < SEEN_WRITE_MS) return;
  const set = a.status === "connected" ? { lastSeenAt: now } : { lastSeenAt: now, status: "connected" as const, connectedAt: now };
  await ag.d.db.update(agents).set(set).where(and(eq(agents.id, a.id), eq(agents.workspaceId, a.workspaceId)));
  const first = a.status !== "connected";
  Object.assign(a, set);
  await emit(ag.d.db, { type: "agents", ws: a.workspaceId, agent: a.id });
  // a token's first call connects the agent (browser sign-ins mail on Allow, src/server/agents/oauth.ts)
  if (first && a.auth === "token") await mailAgentConnected(ag.d, a.id);
}

/* ---------- sessions (SPEC "Sessions, repositories and boards") ---------- */
import { normRepo } from "../../shared/repo.ts";
import { labelChange } from "../activity-names.ts";
import { findSecretIn, secretMessage } from "../secret-scan.ts";
export { normRepo };

export async function openSession(d: Deps, a: Agent, key: string, client: string | null, stamp: { listened: boolean; worked: boolean; calls?: number } = { listened: false, worked: false }): Promise<Session> {
  const now = d.now(), n = stamp.calls ?? 0;
  const marks = { ...(stamp.listened ? { listenedAt: now } : {}), ...(stamp.worked ? { workedAt: now } : {}) };
  // 1.3.3: a client without Mcp-Session-Id reuses keys like "<agent>:<repo>"; once that row's session has ended,
  // the next call starts a new session instead of reopening it (with its board and decisions). The old row keeps its id.
  if (key.startsWith(`${a.id}:`)) {
    await d.db.update(agentSessions).set({ mcpSessionId: sql`left(${agentSessions.mcpSessionId}, 150) || '~' || ${agentSessions.id}::text`, endedAt: sql`coalesce(${agentSessions.endedAt}, ${agentSessions.lastSeenAt})` })
      .where(and(eq(agentSessions.agentId, a.id), eq(agentSessions.workspaceId, a.workspaceId), eq(agentSessions.mcpSessionId, key.slice(0, 200)),
        sql`(${agentSessions.endedAt} is not null or ${agentSessions.lastSeenAt} < ${new Date(now.getTime() - ENDED_MS).toISOString()}::timestamptz or (${agentSessions.streamedAt} is not null and ${agentSessions.lastSeenAt} < ${new Date(now.getTime() - STREAM_GONE_MS).toISOString()}::timestamptz))`));
  }
  const [s] = await d.db.insert(agentSessions).values({ workspaceId: a.workspaceId, agentId: a.id, mcpSessionId: key.slice(0, 200), client, startedAt: now, lastSeenAt: now, calls: n, ...marks })
    .onConflictDoUpdate({ target: [agentSessions.agentId, agentSessions.mcpSessionId], set: { lastSeenAt: now, endedAt: null, closedBy: null, ...(n ? { calls: sql`${agentSessions.calls} + ${n}` } : {}), ...marks } }).returning();
  if (!s) throw new Error("session upsert returned nothing");
  return s;
}
// an open GET stream's ping keeps its session live too, so the session and the agent never disagree; stream_seen_at says
// the stream is still open (1.5.0: a push session checks while it is)
// 1.23.3: a ping writes at most once a minute per session (pings come every 25 s, so every third one writes, at most
// 75 s apart): stream_seen_at stays inside the 90 s that count a stream as open (PUSH_STREAM_MS), last_seen_at well
// inside the 5 minutes of Live. streamMark (open, close) always writes and restarts the minute.
const pinged = new WeakMap<object, Map<string, number>>();
const pingKey = (a: Pick<Agent, "id">, key: string) => `${a.id}\n${key}`;
export async function touchSession(d: Deps, a: Pick<Agent, "id" | "workspaceId">, key: string) {
  const now = d.now(), seen = pinged.get(d.db) ?? new Map<string, number>(), k = pingKey(a, key), last = seen.get(k);
  if (last !== undefined && now.getTime() - last >= 0 && now.getTime() - last < SEEN_WRITE_MS) return;
  if (!pinged.has(d.db)) pinged.set(d.db, seen);
  if (seen.size >= 10_000) seen.clear(); // streams whose close was never marked: forgetting them only costs a write
  seen.set(k, now.getTime());
  await d.db.update(agentSessions).set({ lastSeenAt: now, streamSeenAt: now }).where(and(eq(agentSessions.agentId, a.id), eq(agentSessions.workspaceId, a.workspaceId), eq(agentSessions.mcpSessionId, key), isNull(agentSessions.endedAt)));
}
// an MCP GET stream opened (streamed_at) or closed for this session; both count as seen now
export async function streamMark(d: Deps, a: Pick<Agent, "id" | "workspaceId">, key: string, open: boolean) {
  const now = d.now(), seen = pinged.get(d.db);
  if (open) { if (seen) seen.set(pingKey(a, key), now.getTime()); else pinged.set(d.db, new Map([[pingKey(a, key), now.getTime()]])); }
  else seen?.delete(pingKey(a, key));
  await d.db.update(agentSessions).set({ lastSeenAt: now, ...(open ? { streamedAt: now, streamSeenAt: now } : { streamSeenAt: null }) }).where(and(eq(agentSessions.agentId, a.id), eq(agentSessions.workspaceId, a.workspaceId), eq(agentSessions.mcpSessionId, key), isNull(agentSessions.endedAt)));
}
export async function endSession(d: Deps, a: Agent, key: string) {
  await d.db.update(agentSessions).set({ endedAt: d.now(), closedBy: "client" }).where(and(eq(agentSessions.agentId, a.id), eq(agentSessions.workspaceId, a.workspaceId), eq(agentSessions.mcpSessionId, key)));
  await emit(d.db, { type: "agents", ws: a.workspaceId, agent: a.id });
}
// 1.21.5 (SPEC §6 "Sessions, repositories and boards"): a session's board comes only from its repository's linked board,
// hello board_id, or set_working on a card (this). Creating, editing, commenting on or copying a card gives no board.
// 1.23.2: a session whose board didn't come from its repository (none, "picked" or "working") follows the card it works
// on from board to board, so a session started outside a repository shows on the board it's working on now. A session
// on its repository's board ("repo", or an older row with no source) stays put.
async function workingBoard(ag: Ag, b: Board) {
  const s = ag.session;
  if (!s || s.boardId === b.id) return;
  if (s.boardId && s.boardFrom !== "picked" && s.boardFrom !== "working") return;
  await ag.d.db.update(agentSessions).set({ boardId: b.id, boardFrom: "working" }).where(and(eq(agentSessions.id, s.id), eq(agentSessions.workspaceId, s.workspaceId)));
  s.boardId = b.id; s.boardFrom = "working";
}

/* ---------- what the agent can see ---------- */
// 1.23.3: with ag.cache (one request) the visible boards are read once and o.ids filters them; the same rows in the same
// order as reading by ids (the ids query has the same conditions and order)
export async function boardsFor(ag: Pick<Ag, "d" | "agent" | "owner" | "cache">, o: { ids?: string[] } = {}): Promise<Board[]> {
  if (!ag.cache) return readBoardsFor(ag, o);
  const all = await (ag.cache.boards ??= readBoardsFor(ag).catch((e: unknown) => { delete ag.cache!.boards; throw e; }));
  if (!o.ids) return all;
  const ids = new Set(o.ids);
  return all.filter((b) => ids.has(b.id));
}
// a write to a board's row in this request (update_board): the next boardsFor reads them again
export function forgetBoards(ag: Pick<Ag, "cache">) { if (ag.cache) delete ag.cache.boards; }
async function readBoardsFor(ag: Pick<Ag, "d" | "agent" | "owner">, o: { ids?: string[] } = {}) {
  const db = ag.d.db, a = ag.agent;
  const rows = await db.select().from(boards).where(and(eq(boards.workspaceId, a.workspaceId), isNull(boards.deletedAt), isNull(boards.archivedAt), o.ids ? inArray(boards.id, o.ids.length ? o.ids : ["00000000-0000-0000-0000-000000000000"]) : undefined))
    .orderBy(sql`${boards.position} collate "C", ${boards.id}`);
  const mem = rows.length ? await db.select({ boardId: boardMembers.boardId, userId: boardMembers.userId }).from(boardMembers).where(inArray(boardMembers.boardId, rows.map((b) => b.id))) : [];
  return rows.filter((b) => agentSees({ visibility: b.visibility, memberIds: mem.filter((m) => m.boardId === b.id).map((m) => m.userId) }, ag.owner, a.boardScope, b.id));
}

const notVisible = (what: string) => new AgentError(404, `${what} not found or not visible to this agent.`);

// a board by id or prefix, if the agent can see it
export async function boardRef(ag: Ag, ref: unknown): Promise<Board> {
  const r = String(ref ?? "").trim();
  need(r, 400, "board_id is required (or call hello first so this session has a board).");
  const bs = await boardsFor(ag);
  const b = bs.find((x) => (UUID_RE.test(r) ? x.id === r.toLowerCase() : x.prefix.toLowerCase() === r.toLowerCase()));
  if (!b) throw notVisible(`Board ${r}`);
  return b;
}

// a card by uuid or "PAY-142", if the agent can see its board (archived cards included; deleted ones never)
export async function cardRef(ag: Ag, ref: unknown): Promise<{ card: Card; board: Board }> {
  const r = String(ref ?? "").trim();
  need(r, 400, "card_id is required.");
  const db = ag.d.db, ws = ag.agent.workspaceId;
  let k: Card | undefined;
  if (UUID_RE.test(r)) [k] = await db.select().from(cards).where(and(eq(cards.id, r.toLowerCase()), eq(cards.workspaceId, ws), isNull(cards.deletedAt)));
  else {
    const m = /^([A-Za-z0-9]{1,5})-(\d{1,9})$/.exec(r);
    if (m) {
      // prefixes aren't unique in a workspace: look among the boards with that prefix the agent can see
      const same = await db.select({ id: boards.id }).from(boards).where(and(eq(boards.workspaceId, ws), sql`upper(${boards.prefix}) = ${m[1]!.toUpperCase()}`, isNull(boards.deletedAt)));
      // then a board that moved here and had to change that prefix
      same.push(...(await db.select({ id: boardPrefixAliases.boardId }).from(boardPrefixAliases).where(and(eq(boardPrefixAliases.workspaceId, ws), eq(boardPrefixAliases.prefix, m[1]!.toUpperCase())))));
      const order = same.map((x) => x.id);
      for (const b of same.length ? (await boardsFor(ag, { ids: order })).sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id)) : []) {
        if (k) break;
        const n = Number(m[2]);
        [k] = await db.select().from(cards).where(and(eq(cards.boardId, b.id), eq(cards.number, n), eq(cards.workspaceId, ws), isNull(cards.deletedAt)));
        if (!k) {
          const [al] = await db.select().from(cardAliases).where(and(eq(cardAliases.boardId, b.id), eq(cardAliases.number, n)));
          if (al) [k] = await db.select().from(cards).where(and(eq(cards.id, al.cardId), eq(cards.workspaceId, ws), isNull(cards.deletedAt)));
        }
      }
    }
  }
  if (!k) throw notVisible(`Card ${r}`);
  const [b] = await boardsFor(ag, { ids: [k.boardId] });
  if (!b) throw notVisible(`Card ${r}`);
  return { card: k, board: b };
}

/* ---------- permissions ---------- */
export type Perm = "create" | "move" | "edit" | "post" | "archive" | "lists";
const PERM_WHAT: Record<Perm, string> = { create: "create cards", move: "move cards", edit: "edit cards and checklists", post: "post comments", archive: "archive cards", lists: "edit lists and labels" };
export function perm(ag: Ag, p: Perm) {
  const a = ag.agent, on = { create: a.permCreate, move: a.permMove, edit: a.permEdit, post: a.permPost, archive: a.permArchive, lists: a.permLists }[p];
  if (!on) throw new AgentError(403, `${a.name} isn't allowed to ${PERM_WHAT[p]} without asking. Ask a person to do it instead (your owner is ${ag.owner.name}), or ask them to allow it in this agent's settings.`);
}
// 1.19.0: no writes on a board that is read-only on the Free plan (SPEC §6b scenario 7)
export async function writable(ag: Pick<Ag, "d">, b: Board) {
  if (await boardReadOnly(ag.d, b)) throw new AgentError(403, `${READ_ONLY_MESSAGE}: ${b.name} can be read but not changed. Ask the workspace owner or an admin to upgrade to Pro, or to make it one of the ${FREE_BOARDS} editable boards.`);
}
export function notPaused(ag: Ag) {
  if (ag.agent.paused) throw new AgentError(403, `${ag.agent.name} is paused by its owner. Reading still works; ask ${ag.owner.name} to resume it.`);
}

/* ---------- output ---------- */
const ref = (b: Board, k: Card) => `${b.prefix}-${k.number}`;
export async function log(ag: Ag, db: DB | Parameters<Parameters<DB["transaction"]>[0]>[0], b: Board, cardId: string | null, type: string, payload: Record<string, unknown> = {}) {
  await db.insert(activityEvents).values({ workspaceId: b.workspaceId, boardId: b.id, cardId, actorType: "agent", actorId: ag.agent.id, type, payload, createdAt: ag.d.now() });
  // workspace webhooks and the board's live hint (src/server/events.ts "activity")
  await publish(db, { type: "activity", ws: b.workspaceId, actor: { type: "agent", id: ag.agent.id }, boardId: b.id, cardId, payload: { activity: type, data: payload, live: true }, now: ag.d.now() });
}

export async function cardSummary(ag: Ag, ks: { card: Card; board: Board }[]) {
  const db = ag.d.db, ws = ag.agent.workspaceId, ids = ks.map((x) => x.card.id);
  if (!ids.length) return [];
  const [ls, cls, lbs] = await Promise.all([
    db.select({ id: lists.id, name: lists.name }).from(lists).where(inArray(lists.boardId, [...new Set(ks.map((x) => x.board.id))])),
    db.select({ id: checklists.id, cardId: checklists.cardId }).from(checklists).where(and(inArray(checklists.cardId, ids), eq(checklists.workspaceId, ws), isNull(checklists.deletedAt))),
    // 1.3.3: label names beside priority
    db.select({ cardId: cardLabels.cardId, name: labels.name }).from(cardLabels).innerJoin(labels, eq(labels.id, cardLabels.labelId)).where(inArray(cardLabels.cardId, ids)).orderBy(sql`${labels.position} collate "C", ${labels.id}`),
  ]);
  const open = await openDecisionsOf(ag, { cardIds: ids });
  const slug = await wsSlugOf(db, ws); // 1.3.2: each card's readable url (never a uuid)
  const items = cls.length ? await db.select({ c: checklistItems.checklistId, done: checklistItems.done }).from(checklistItems).where(and(inArray(checklistItems.checklistId, cls.map((l) => l.id)), eq(checklistItems.workspaceId, ws), isNull(checklistItems.deletedAt))) : [];
  return ks.map(({ card: k, board: b }) => {
    const mine = new Set(cls.filter((l) => l.cardId === k.id).map((l) => l.id)), its = items.filter((i) => mine.has(i.c));
    return { id: ref(b, k), uuid: k.id, url: cardLink(ag.d.env.appUrl, slug, b, k.number), title: k.title, board: { id: b.prefix, name: b.name }, list: ls.find((l) => l.id === k.listId)?.name ?? null, due: k.dueDate, priority: k.priority, labels: lbs.filter((x) => x.cardId === k.id).map((x) => x.name), done: k.done, archived: !!k.archivedAt,
      checklist: its.length ? { done: its.filter((i) => i.done).length, total: its.length } : null, open_decisions: open.filter((x) => x.cardId === k.id).map((x) => ({ id: x.id, question: x.title })) };
  });
}

export async function cardFull(ag: Ag, k: Card, b: Board) {
  const db = ag.d.db, ws = ag.agent.workspaceId;
  const [[summary], cls, cms, files, ags, [owner], lks, made] = await Promise.all([
    cardSummary(ag, [{ card: k, board: b }]),
    db.select().from(checklists).where(and(eq(checklists.cardId, k.id), eq(checklists.workspaceId, ws), isNull(checklists.deletedAt))).orderBy(sql`${checklists.position} collate "C", ${checklists.id}`),
    db.select().from(comments).where(and(eq(comments.cardId, k.id), eq(comments.workspaceId, ws), isNull(comments.deletedAt))).orderBy(desc(comments.createdAt)).limit(50),
    db.select().from(attachments).where(and(eq(attachments.cardId, k.id), eq(attachments.workspaceId, ws), eq(attachments.status, "ready"), isNull(attachments.deletedAt))).orderBy(desc(attachments.createdAt)),
    db.select({ id: agents.id, name: agents.name }).from(cardAgents).innerJoin(agents, eq(agents.id, cardAgents.agentId)).where(and(eq(cardAgents.cardId, k.id), eq(cardAgents.workspaceId, ws))),
    k.ownerId ? db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, k.ownerId)) : Promise.resolve([]),
    linksOf(db, ws, [k.id]),
    creatorsOf(db, ws, [k]), // 1.6.1; 1.6.3: alongside the other reads
  ]);
  const people = await cardPeopleWhoSee(db, b, k.id);
  const items = cls.length ? await db.select().from(checklistItems).where(and(inArray(checklistItems.checklistId, cls.map((l) => l.id)), eq(checklistItems.workspaceId, ws), isNull(checklistItems.deletedAt))).orderBy(sql`${checklistItems.position} collate "C", ${checklistItems.id}`) : [];
  const names = await nameMap(db, ws, cms.map((m) => ({ type: m.authorType, id: m.authorId })));
  return {
    ...summary,
    description: k.description,
    owner: owner ? { id: owner.id, name: owner.name } : null,
    people: people.map((p) => p.name),
    agents: ags.map((x) => x.name),
    checklists: cls.map((l) => ({ id: l.id, title: l.title, items: items.filter((i) => i.checklistId === l.id).map((i) => ({ id: i.id, text: i.text, done: i.done, waiting_on_decision: i.blockedByDecisionId })) })),
    comments: cms.reverse().map((m) => ({ id: m.id, by: names.get(`${m.authorType as "user" | "agent"}:${m.authorId}`) ?? "Someone", by_type: m.authorType, body: m.body, at: m.createdAt.toISOString() })),
    attachments: files.map((f) => ({ id: f.id, name: f.fileName, mime: f.mime, size: f.size })),
    links: lks.map((l) => ({ id: l.id, url: l.url, title: l.title, kind: l.kind })), // external links (SPEC §5.6); never fetched
    created_by: made.get(k.id) ?? null,
    instructions: ag.agent.instructions || null,
  };
}

async function nameMap(db: DB, ws: string, who: { type: string; id: string | null }[]) {
  const u = [...new Set(who.filter((w) => w.type === "user" && w.id).map((w) => w.id as string))], a = [...new Set(who.filter((w) => w.type === "agent" && w.id).map((w) => w.id as string))];
  const [us, as] = await Promise.all([
    u.length ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, u)) : Promise.resolve([]),
    a.length ? db.select({ id: agents.id, name: agents.name }).from(agents).where(and(inArray(agents.id, a), eq(agents.workspaceId, ws))) : Promise.resolve([]),
  ]);
  return new Map([...us.map((x) => [`user:${x.id}`, x.name] as const), ...as.map((x) => [`agent:${x.id}`, x.name] as const)]);
}

// the people who can see a board, for `hello` (who to ask)
async function peopleOn(ag: Ag, b: Board) {
  const db = ag.d.db;
  const [rows, mem] = await Promise.all([
    db.select({ id: users.id, name: users.name, role: workspaceMembers.role, title: workspaceMembers.title, timeZone: users.timeZone }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, b.workspaceId)),
    db.select({ u: boardMembers.userId }).from(boardMembers).where(eq(boardMembers.boardId, b.id)),
  ]);
  const ids = mem.map((m) => m.u);
  return rows.filter((p) => canSee({ visibility: b.visibility, memberIds: ids }, { userId: p.id, role: p.role })).map((p) => ({ id: p.id, name: p.name, role: p.role, title: p.title, time_zone: p.timeZone ?? null, your_owner: p.id === ag.agent.ownerId }));
}

/* ---------- working status (SPEC "Agent working status") ---------- */
// 1.6.0 (D-30): only set_working says what an agent works on (the session's card holds are what every screen
// reads). agents.working_* is still written here for set_working alone; nothing is inferred from other writes.
async function working(ag: Ag, k: Card | null, note: string | null) {
  const a = ag.agent, now = ag.d.now();
  const set = { workingCardId: k?.id ?? null, workingNote: k ? note : null, workingAt: k ? now : null, workingSessionId: k ? ag.session?.id ?? null : null };
  await ag.d.db.update(agents).set(set).where(and(eq(agents.id, a.id), eq(agents.workspaceId, a.workspaceId)));
  Object.assign(a, set);
  await emit(ag.d.db, { type: "agents", ws: a.workspaceId, agent: a.id });
}

/* ---------- the operations ---------- */
const s = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const bool = (v: unknown) => v === true || v === "true";

export const listenOf = (a: Pick<Agent, "listenMode" | "listenEvery">): ListenSetting => ({ mode: a.listenMode ?? "automatic", every: a.listenEvery ?? 5 });
// hello's resume_session: a session of this agent other than the current one, or a clear refusal. Only the id the
// conversation got from its own earlier hello counts: sessions are never matched by repository, branch or folder.
async function resumable(ag: Ag, raw: unknown): Promise<Session | null> {
  const r = s(raw, 100);
  if (!r) return null;
  const sess = ag.session!;
  need(UUID_RE.test(r), 400, "resume_session must be the session id from this conversation's earlier hello reply.");
  need(r.toLowerCase() !== sess.id, 400, "resume_session is this session already: leave it out.");
  const [old] = await ag.d.db.select().from(agentSessions).where(and(eq(agentSessions.id, r.toLowerCase()), eq(agentSessions.workspaceId, ag.agent.workspaceId), eq(agentSessions.agentId, ag.agent.id)));
  need(old, 404, "resume_session isn't a session of this agent. Leave it out to start fresh.");
  return old;
}

// 1.21.1 (SPEC §6.2 hello parent_session): a subagent names the session that started it. Only an open session of
// this agent in this workspace counts; anything else is ignored with a note, never a failed hello, so old clients and
// stale ids keep working.
// 1.21.6: `self` when it names this session: a subagent that shares its parent's connection (hello then keeps the session)
async function parentOf(ag: Ag, raw: unknown): Promise<{ id: string } | { note: string; self?: true } | null> {
  const r = s(raw, 100).toLowerCase();
  if (!r) return null;
  const ignored = (why: string) => ({ note: `parent_session ignored: ${why}` });
  if (!UUID_RE.test(r)) return ignored("not a session id.");
  if (r === ag.session!.id) return { ...ignored("it is this session (a subagent that shares its parent's connection is part of that session)."), self: true };
  const [p] = await ag.d.db.select().from(agentSessions).where(and(eq(agentSessions.id, r), eq(agentSessions.workspaceId, ag.agent.workspaceId), eq(agentSessions.agentId, ag.agent.id)));
  if (!p) return ignored("not a session of this agent.");
  if (sessionState(p, ag.d.now()) === "ended") return ignored("that session has ended.");
  if (p.parentSessionId === ag.session!.id) return ignored("that session is a subagent of this one.");
  return { id: p.id };
}

// 1.5.0 (SPEC §6.2 hello, §6.3 "Real-time delivery"): the Claude Code plugin wakes a session through the bridge; a
// Claude Code session without it hears once, on its first hello, where to get it
export const pushDocsUrl = (sourceUrl: string) => `${sourceUrl.replace(/\/+$/, "")}/blob/main/docs/connect-your-agent.md#push`;
// 1.5.3: the plugin is the real-time option next to the recurring check, with its cost: one more install step
export const pushHint = (sourceUrl: string) => `For real-time updates instead of the recurring check, install the Kumiban plugin for Claude Code (one more install step): ${pushDocsUrl(sourceUrl)}`;
const CLAUDE_CODE_RE = /claude[\s_-]?code/i;
// 1.25.1 (SPEC §6.2 hello plugin_version): the newest plugin is the one bundled with this server's release, read once at
// start, so a self-hosted server never asks for a newer plugin than it supports. Missing or unreadable: no notices.
export const BUNDLED_PLUGIN_VERSION: string | null = (() => {
  try { const v = (JSON.parse(readFileSync(new URL("../../../bridge/.claude-plugin/plugin.json", import.meta.url), "utf8")) as { version?: unknown }).version; return typeof v === "string" && semver(v) ? v : null; } catch { return null; }
})();
// major.minor.patch, anything after (a pre-release or build tag) ignored; null when it isn't one
export function semver(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
export function olderVersion(a: string, b: string): boolean {
  const x = semver(a), y = semver(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]!;
  return false;
}
// a plugin session (push) whose version is lower than the bundled one, or unknown (plugins before 1.9.0 send none)
export function pluginUpdate(push: string | null, current: string | null, latest: string | null = BUNDLED_PLUGIN_VERSION) {
  if (!push || !latest) return null;
  if (current && (!semver(current) || !olderVersion(current, latest))) return null;
  return { current, latest, note: `The Kumiban plugin ${latest} is out; this session runs ${current ?? "an older version"}. To update: /plugin, Installed, kumiban, Update, then restart Claude Code (a running session keeps the old version).` };
}
export async function hello(ag: Ag, x: { repo?: unknown; branch?: unknown; cwd?: unknown; task?: unknown; board_id?: unknown; resume_session?: unknown; parent_session?: unknown; push?: "channel" | "monitor"; plugin_version?: string }) {
  const asked = normRepo(x.repo);
  need(asked, 400, "repo is required: your git remote (git remote get-url origin) or owner/name.");
  need(ag.session, 400, "This call has no session.");
  const db = ag.d.db, a = ag.agent, sess = ag.session;
  const parent = await parentOf(ag, x.parent_session);
  // 1.21.6 (SPEC §6.2 hello parent_session): a subagent sharing its parent's connection says hello on the parent's own
  // session, often from its worktree; that hello changes nothing, so the session keeps its repository, branch and board
  const keep = !!parent && "self" in parent && hasHello(sess);
  const repo = keep ? sess.repo! : asked;
  const old = keep ? null : await resumable(ag, x.resume_session);
  const visible = await boardsFor(ag);
  const [linked] = keep ? [] : await db.select().from(boards).where(and(eq(boards.workspaceId, a.workspaceId), eq(boards.repo, repo), isNull(boards.deletedAt)));
  let b: Board | null = keep ? visible.find((v) => v.id === sess.boardId) ?? null : linked ? visible.find((v) => v.id === linked.id) ?? null : null;
  let from: Session["boardFrom"] = b ? "repo" : null, note = "";
  if (linked && !b) note = `${repo} is linked to a board this agent can't see. Ask your owner to give it access.`;
  if (keep) { /* nothing below changes the session */ }
  else if (x.board_id && !linked) { b = await boardRef(ag, x.board_id); from = "picked"; }
  else if (x.board_id && b) need(String(x.board_id).toLowerCase() === b.prefix.toLowerCase() || String(x.board_id).toLowerCase() === b.id, 400, `${repo} is linked to ${b.name}. A person can change that in its board settings.`);
  // push: this hello's, else the resumed session's, else what this session said before
  const firstHello = !hasHello(sess), push = keep ? sess.push ?? null : x.push ?? old?.push ?? sess.push ?? null;
  // 1.25.1: the plugin's version, kept like push
  const pluginVersion = keep ? sess.pluginVersion ?? null : x.plugin_version ?? old?.pluginVersion ?? sess.pluginVersion ?? null;
  if (!keep) {
    const set = { repo, branch: s(x.branch, 120) || null, task: s(x.task, 200) || null, cwd: s(x.cwd, 300) || null, boardId: b?.id ?? null, boardFrom: from, endedAt: null, push, pluginVersion, listenEvery: ag.agent.listenEvery ?? null, ...(parent && "id" in parent ? { parentSessionId: parent.id } : {}) };
    await db.update(agentSessions).set(set).where(and(eq(agentSessions.id, sess.id), eq(agentSessions.workspaceId, a.workspaceId)));
    Object.assign(sess, set);
  }
  // the restarted conversation takes its old session's cards, decisions and session chat; the old one ends
  const moved = old ? await resumeSession(db, { agent: a, from: old, to: sess, now: ag.d.now() }) : null;
  await emit(db, { type: "agents", ws: a.workspaceId, agent: a.id });
  // v1.3.0: server time (UTC) and the owner's zone, so the agent writes times for people in theirs
  const [ownerTz] = await db.select({ tz: users.timeZone }).from(users).where(eq(users.id, a.ownerId));
  const out: Record<string, unknown> = { session: sess.id, repo, board: b ? { id: b.prefix, name: b.name } : null, now: ag.d.now().toISOString(), owner_time_zone: ownerTz?.tz ?? null };
  if (parent) Object.assign(out, "id" in parent ? { parent_session: parent.id } : { parent_session_note: keep ? `${parent.note} This session keeps its repository, branch and board.` : parent.note });
  if (old && moved) {
    const ks = moved.cards.length ? await db.select({ n: cards.number, p: boards.prefix }).from(cards).innerJoin(boards, eq(boards.id, cards.boardId)).where(and(inArray(cards.id, moved.cards), eq(cards.workspaceId, a.workspaceId))) : [];
    out.resumed = { from_session: old.id, cards: ks.map((k) => `${k.p}-${k.n}`), decisions: moved.decisions, session_messages: moved.messages, note: "Your earlier session ended; its cards, decisions and session chat are this session's now." };
  }
  if (b) {
    // v1.3.0: no silent failure when stages move nothing
    const { wf, lists: wls } = await boardWorkflow(db, b);
    // v1.3.1: a mapping that blocks review moves says so too
    // 1.5.2: after_merge names where a merged card goes (the instructions' after-merge rule)
    const am = afterMerge(wf, wls);
    // 1.7.0: the steps per mapped list, so an agent sees the flow up front (the before rules, unchecked)
    const rules = stepRules(b.workflow, wls);
    // 1.6.1: the board's live lists and its labels, so an agent can name them without a person
    const [bls, blb] = await Promise.all([
      db.select({ id: lists.id, name: lists.name, position: lists.position }).from(lists).where(and(eq(lists.boardId, b.id), isNull(lists.archivedAt), isNull(lists.deletedAt))).orderBy(sql`${lists.position} collate "C", ${lists.id}`),
      db.select({ id: labels.id, name: labels.name, color: labels.color }).from(labels).where(eq(labels.boardId, b.id)).orderBy(sql`${labels.position} collate "C", ${labels.id}`),
    ]);
    out.board = { id: b.prefix, name: b.name, lists: bls, labels: blb, agent_workflow: wf.on, ...(wf.on ? (workflowProblem(wf, wls) ? { agent_workflow_note: WORKFLOW_BLOCKED } : {}) : { agent_workflow_note: WORKFLOW_OFF }), ...(am ? { after_merge: am } : {}), ...(rules.length ? { steps: rules } : {}) };
    const mine = await db.select({ card: cards }).from(cardAgents).innerJoin(cards, eq(cards.id, cardAgents.cardId))
      .where(and(eq(cardAgents.agentId, a.id), eq(cardAgents.workspaceId, a.workspaceId), eq(cards.boardId, b.id), cardNotDone(), isNull(cards.archivedAt), isNull(cards.deletedAt)));
    out.open_cards = await cardSummary(ag, mine.map((r) => ({ card: r.card, board: b })));
    out.open_decisions = (await openDecisionsOf(ag, { boardId: b.id })).map((x) => ({ id: x.id, question: x.title }));
    out.people = await peopleOn(ag, b);
  }
  // a board proposal of this agent for this repository that was created since its last session (1.2.0)
  const made = b && b.repo === repo ? await createdSince(ag, b, sess) : null;
  if (made) out.board_created = { id: b!.prefix, name: b!.name, note: `Your board ${b!.prefix} (${b!.name}) was created from your proposal; add your cards there.` };
  // the board's unpicked decisions: this agent's answered ones are picked up, others' adopted when allowed
  if (b && !a.paused) {
    const ad = await adoptOnHello({ agent: a, session: ag.session, db: ag.d.db, now: ag.d.now(), ownerId: a.ownerId }, b);
    if (ad.picked_up.length || ad.adopted.length) out.picked_up = { decisions: [...ad.picked_up, ...ad.adopted], adopted: ad.adopted, note: "Answered or adopted decisions are yours now: read each with get_decision and act on it." };
  }
  const away = await handedAway(ag.d.db, a, ag.d.now());
  if (away.length) out.handed_away = away;
  out.unread_messages = (await sessionInbox(ag, { take: false })).messages.length; // 1.6.3: the one inbox subset
  // v1.3.0: shared memory (workspace, then this board), then the agent level: the owner's instructions
  out.memory = await memoriesFor(ag, b);
  out.owner_instructions = a.instructions || null;
  out.your_owner = { id: ag.owner.userId, name: ag.owner.name, title: ag.owner.title };
  // the owner's "Listen for messages" (1.5.0; 1.5.3): automatic = woken (push), else start the recurring check,
  // and in Claude Code push_hint offers the plugin; ask = ask the user once before starting one; off = nothing
  const l = listenOf(a), say = listenInstruction(l, !!push);
  out.listen = { mode: l.mode, every_minutes: l.every, prompt: "listen", ...(push ? { push } : {}), ...(say ? { instruction: say } : {}) };
  if (firstHello && !push && !old && l.mode === "automatic" && CLAUDE_CODE_RE.test(sess.client ?? "")) out.push_hint = pushHint(ag.d.env.sourceUrl);
  // 1.25.1: an out-of-date plugin is named once per session, on its first hello
  const update = firstHello ? pluginUpdate(push, pluginVersion) : null;
  if (update) out.plugin_update = update;
  // v1.3.0: the playbook's prompts and where the full playbook is
  out.prompts = promptsFor(a).map((p) => ({ name: p.name, description: p.description }));
  out.how_to = HOW_TO;
  out.note = note || (b ? `${made ? `Your board ${b.prefix} was created; add your cards there. ` : ""}You are working on ${b.name}. People see that, and create_card defaults to it.`
    : `No board is linked to ${repo}. Pass board_id to work on one (${visible.map((v) => `${v.prefix} (${v.name})`).join(", ") || "none visible"}), or propose a new one with propose_board; don't ask the person to create it. Started outside a repository, such as a folder holding several? Propose nothing: you join the board of each card you call set_working on.`);
  return out;
}

// the board came from this agent's proposal and was created after this agent's previous session started
async function createdSince(ag: Ag, b: Board, sess: Session) {
  const db = ag.d.db, a = ag.agent;
  const [p] = await db.select({ at: decisions.answeredAt, proposal: decisions.proposal }).from(decisions)
    .where(and(eq(decisions.workspaceId, a.workspaceId), eq(decisions.kind, "board"), eq(decisions.fromId, a.id), eq(decisions.status, "resolved"), eq(decisions.answerOption, "created"), sql`${decisions.proposal}->>'boardId' = ${b.id}`)).limit(1);
  if (!p?.at) return false;
  const [prev] = await db.select({ at: agentSessions.startedAt }).from(agentSessions)
    .where(and(eq(agentSessions.agentId, a.id), eq(agentSessions.workspaceId, a.workspaceId), sql`${agentSessions.id} <> ${sess.id}`, sql`${agentSessions.startedAt} <= ${sess.startedAt.toISOString()}::timestamptz`)).orderBy(desc(agentSessions.startedAt)).limit(1);
  // the first hello after it was made: no other session of this agent started after the board was created
  return !prev || prev.at.getTime() < p.at.getTime();
}

export async function listMyCards(ag: Ag, x: { board_id?: unknown; include_done?: unknown }) {
  const db = ag.d.db, a = ag.agent;
  const visible = await boardsFor(ag);
  const only = x.board_id ? await boardRef(ag, x.board_id) : null;
  const rows = await db.select({ card: cards }).from(cardAgents).innerJoin(cards, eq(cards.id, cardAgents.cardId))
    .where(and(eq(cardAgents.agentId, a.id), eq(cardAgents.workspaceId, a.workspaceId), isNull(cards.archivedAt), isNull(cards.deletedAt), bool(x.include_done) ? undefined : cardNotDone()))
    .orderBy(asc(cards.createdAt)).limit(500);
  const ks = rows.map((r) => ({ card: r.card, board: visible.find((b) => b.id === r.card.boardId) })).filter((r): r is { card: Card; board: Board } => !!r.board && (!only || r.board.id === only.id));
  return { cards: await cardSummary(ag, ks) };
}

export async function getCard(ag: Ag, x: { card_id?: unknown }) {
  const { card, board } = await cardRef(ag, x.card_id);
  return cardFull(ag, card, board);
}

// 1.6.1 (SPEC §6.2 list_cards): every card on one board the agent sees, not only its own: planning and triage
// start from a whole list. Read-only; the board comes from boardRef (agentSees with the owner's current role and the
// agent's board scope), else this session's board, else a refusal. Archived cards and cards in archived lists never;
// done ones (src/server/done.ts) only with include_done. Board order (list, then card position), capped.
export const LIST_CARDS_MAX = 200;
export async function listCards(ag: Ag, x: { board_id?: unknown; list?: unknown; include_done?: unknown; labels?: unknown }) {
  const db = ag.d.db, ws = ag.agent.workspaceId;
  const b = x.board_id ? await boardRef(ag, x.board_id) : ag.session?.boardId ? (await boardsFor(ag, { ids: [ag.session.boardId] }))[0] : null;
  // 1.6.3: a session whose board it no longer sees is told so, not asked for a board_id
  if (!b && !x.board_id && ag.session?.boardId) throw notVisible("This session's board");
  need(b, 400, "board_id is required (or call hello first so this session has a board).");
  const l = x.list === undefined || x.list === null || x.list === "" ? null : await listOn(ag, b, x.list);
  const lbs = await labelsOn(db, b, strs(x.labels));
  const rows = await db.select({ card: cards }).from(cards).innerJoin(lists, eq(lists.id, cards.listId))
    .where(and(eq(cards.workspaceId, ws), eq(cards.boardId, b.id), isNull(cards.archivedAt), isNull(cards.deletedAt), isNull(lists.archivedAt), isNull(lists.deletedAt),
      l ? eq(cards.listId, l.id) : undefined, bool(x.include_done) ? undefined : cardNotDone(),
      lbs.length ? sql`${cards.id} in (select ${cardLabels.cardId} from ${cardLabels} where ${inArray(cardLabels.labelId, lbs.map((y) => y.id))} group by ${cardLabels.cardId} having count(distinct ${cardLabels.labelId}) = ${lbs.length})` : undefined))
    .orderBy(sql`${lists.position} collate "C", ${lists.id}, ${cards.position} collate "C", ${cards.id}`).limit(LIST_CARDS_MAX + 1);
  const ks = rows.slice(0, LIST_CARDS_MAX).map((r) => r.card), ids = ks.map((k) => k.id);
  const ownerIds = [...new Set(ks.map((k) => k.ownerId).filter((v): v is string => !!v))];
  const [sum, owners, lks, made] = await Promise.all([
    cardSummary(ag, ks.map((k) => ({ card: k, board: b }))),
    ownerIds.length ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ownerIds)) : Promise.resolve([]),
    linksOf(db, ws, ids),
    creatorsOf(db, ws, ks),
  ]);
  const out = sum.map((c, i) => {
    const k = ks[i]!, o = owners.find((u) => u.id === k.ownerId);
    return { ...c, owner: o ? { id: o.id, name: o.name } : null, links: lks.filter((y) => y.cardId === k.id).map((y) => ({ id: y.id, url: y.url, title: y.title, kind: y.kind })), created_by: made.get(k.id) ?? null, updated_at: k.updatedAt.toISOString() };
  });
  return { board: { id: b.prefix, name: b.name }, ...(l ? { list: { id: l.id, name: l.name } } : {}), cards: out, truncated: rows.length > LIST_CARDS_MAX };
}

// 1.6.1: who created each card, person or agent: the card's card_created activity row (people, agents and
// copies all write one), else cards.created_by (a person; imported cards), else null
export interface Creator { type: "person" | "agent"; id: string; name: string }
async function creatorsOf(db: DB, ws: string, ks: Card[]): Promise<Map<string, Creator | null>> {
  const out = new Map<string, Creator | null>();
  if (!ks.length) return out;
  const ev = await db.select({ cardId: activityEvents.cardId, type: activityEvents.actorType, id: activityEvents.actorId }).from(activityEvents)
    .where(and(eq(activityEvents.workspaceId, ws), eq(activityEvents.type, "card_created"), inArray(activityEvents.cardId, ks.map((k) => k.id))));
  const who = ks.map((k) => {
    const e = ev.find((y) => y.cardId === k.id && (y.type === "user" || y.type === "agent") && y.id);
    return { card: k.id, type: e ? (e.type as "user" | "agent") : "user", id: e ? e.id : k.createdBy };
  });
  const names = await nameMap(db, ws, who);
  for (const w of who) {
    const name = w.id ? names.get(`${w.type}:${w.id}`) : undefined;
    out.set(w.card, w.id && name ? { type: w.type === "user" ? "person" : "agent", id: w.id, name } : null);
  }
  return out;
}


async function listOn(ag: Ag, b: Board, want: unknown) {
  const ls = await ag.d.db.select().from(lists).where(and(eq(lists.boardId, b.id), isNull(lists.archivedAt), isNull(lists.deletedAt))).orderBy(sql`${lists.position} collate "C", ${lists.id}`);
  need(ls.length, 400, `${b.name} has no lists.`);
  if (want === undefined || want === null || want === "") return ls[0]!;
  const w = String(want).trim().toLowerCase(), l = ls.find((y) => y.id === w || y.name.toLowerCase() === w);
  need(l, 400, `No list "${String(want)}" on ${b.name}. Lists: ${ls.map((y) => y.name).join(", ")}.`);
  return l;
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/* ---------- card fields like a person's (1.3.3): priority, labels, due date, owner ---------- */
export const PRIORITIES = ["none", "low", "high", "urgent"] as const;
const strs = (v: unknown, max = 50) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))].slice(0, max) : []);
// labels by id or exact name (any case) on the board; an unknown one is an error that lists the board's labels
async function labelsOn(db: DB, b: Board, refs: string[]) {
  if (!refs.length) return [];
  const all = await db.select().from(labels).where(eq(labels.boardId, b.id)).orderBy(sql`${labels.position} collate "C", ${labels.id}`);
  const out = new Map<string, typeof labels.$inferSelect>();
  for (const v of refs) {
    const w = v.toLowerCase(), l = all.find((y) => y.id === w) ?? all.find((y) => y.name.toLowerCase() === w);
    need(l, 400, `No label "${v}" on ${b.name}. Labels: ${all.map((y) => y.name || "(no name)").join(", ") || "none"} (a person, or an agent with "Edit lists and labels", adds labels).`);
    out.set(l.id, l);
  }
  return [...out.values()];
}
// the card owner: a person who can see the board, by id or exact name (as hello lists them), like the people route
async function ownerOn(db: DB, b: Board, v: string) {
  const ps = await peopleWhoSee(db, b), w = v.toLowerCase();
  const p = ps.find((y) => y.id === v) ?? ps.find((y) => y.name.toLowerCase() === w);
  need(p, 400, `No person "${v}" who can see ${b.name}. People who can: ${ps.map((y) => y.name).join(", ") || "nobody"}.`);
  return p;
}
const isPriority = (v: unknown): v is (typeof PRIORITIES)[number] => (PRIORITIES as readonly unknown[]).includes(v);
// a due date as YYYY-MM-DD (an ISO time is cut to its date), or null to clear
function dueOf(v: unknown): string | null {
  if (v === null || v === "") return null;
  const d = String(v).trim().slice(0, 10);
  need(/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 400, "due is an ISO date (YYYY-MM-DD) or null.");
  return d;
}
type AddItem = { checklist_id?: unknown; checklist_title?: unknown; text?: unknown };
export const CHECKLIST_TITLE_MAX = 200;
// add_items for create_card and update_card: into the checklist named by id, or by exact title (made if the card has
// none with that title, 1.2.1), else the card's first, else a new "Checklist"
async function addItems(ag: Ag, tx: Tx, b: Board, k: Card, cls: { id: string; title: string; position: string }[], adds: AddItem[], now: Date, defaultTitle?: string) {
  const ws = ag.agent.workspaceId;
  const all = [...cls].sort((x, y) => (x.position < y.position ? -1 : x.position > y.position ? 1 : 0)); // the first is the card's first
  const make = async (title: string) => {
    const { position } = await place(tx, siblings.checklists(k.id), null, {}, now);
    const [c] = await tx.insert(checklists).values({ workspaceId: ws, cardId: k.id, title, position, createdAt: now, updatedAt: now }).returning();
    all.push(c!);
    await log(ag, tx, b, k.id, "checklist_added", { checklistId: c!.id, title });
    return c!.id;
  };
  for (const ai of adds) {
    const want = s(ai.checklist_title, CHECKLIST_TITLE_MAX) || (ai.checklist_id ? "" : defaultTitle ?? "");
    let cid = ai.checklist_id ? String(ai.checklist_id) : want ? all.find((c) => c.title === want)?.id ?? null : all[0]?.id ?? null;
    if (!cid) cid = await make(want || "Checklist");
    const { position } = await place(tx, siblings.items(cid), null, {}, now);
    const [i] = await tx.insert(checklistItems).values({ workspaceId: ws, checklistId: cid, text: s(ai.text, 500), position, createdAt: now, updatedAt: now }).returning();
    await log(ag, tx, b, k.id, "checklist_item_added", { itemId: i!.id, text: i!.text });
  }
}

type LinkIn = { url?: unknown; title?: unknown; card_ids?: unknown };
type NewLink = { url: string; title: string; kind: LinkKind; cardIds: string[] };
// links on create_card and update_card (SPEC §5.6, §6.2): https only, max 20 per call; the title from the URL unless given;
// card_ids (v1.3.0): more cards to put the same link on
function linksIn(v: unknown): NewLink[] {
  const xs = Array.isArray(v) ? (v as LinkIn[]).slice(0, 20) : [];
  return xs.map((l) => {
    const r = cardLinkOf(l?.url, l?.title);
    need(r, 400, `links: ${String(l?.url ?? "")} isn't an https:// URL.`);
    return { ...r, cardIds: Array.isArray(l?.card_ids) ? [...new Set(l.card_ids.map((c) => String(c).trim()).filter(Boolean))].slice(0, 20) : [] };
  });
}

/* ---------- one pull request, many cards (v1.3.0) ---------- */
type Also = { card: Card; board: Board; links: NewLink[] };
// the other cards a call's links go on: card_ids, each a card this agent sees and may edit, on any board it sees
// (resolved before anything is written, so an unknown id fails the whole call); and the cards of this board a pull
// request link's own title names, silently skipping ids that aren't cards here
async function alsoCards(ag: Ag, b: Board, k: Card | null, links: NewLink[]): Promise<Map<string, Also>> {
  const out = new Map<string, Also>();
  const put = (card: Card, board: Board, l: NewLink) => {
    if (k && card.id === k.id) return;
    const x = out.get(card.id) ?? { card, board, links: [] };
    if (!x.links.some((y) => y.url === l.url)) x.links.push(l);
    out.set(card.id, x);
  };
  if (links.some((l) => l.cardIds.length)) perm(ag, "edit");
  for (const l of links) for (const id of l.cardIds) { const r = await cardRef(ag, id); put(r.card, r.board, l); }
  for (const l of links.filter((x) => githubPr(x.url))) {
    const nums = cardRefsIn(l.title).filter((r) => r.prefix === b.prefix.toUpperCase()).map((r) => r.number);
    if (!nums.length) continue;
    const ks = await ag.d.db.select().from(cards).where(and(eq(cards.boardId, b.id), eq(cards.workspaceId, b.workspaceId), inArray(cards.number, nums), isNull(cards.deletedAt)));
    for (const c of ks) put(c, b, l);
  }
  for (const [id, x] of out) if (x.card.archivedAt || x.card.deletedAt) out.delete(id);
  // other cards are edited, whichever way they were named (create_card itself only needs perm_create)
  if (out.size) perm(ag, "edit");
  return out;
}
// puts the links on those cards (skipping a card that would pass CARD_LINKS_MAX) and moves each that got a new pull
// request link to the review stage, like the card itself
async function linkAlso(ag: Ag, also: Map<string, Also>) {
  const db = ag.d.db, ws = ag.agent.workspaceId, now = ag.d.now(), out: Record<string, unknown>[] = [];
  for (const { card: c, board: cb, links } of also.values()) {
    const made = await db.transaction(async (tx) => {
      if (await tooMany(tx, ws, c.id, links.map((l) => l.url))) return null;
      const rows = await addLinks(tx, { workspaceId: ws, cardId: c.id, actor: { type: "agent", id: ag.agent.id }, links, now });
      await logLinks(ag, tx, cb, c, rows, "link_added");
      return rows;
    });
    if (!made) { out.push({ card_id: ref(cb, c), linked: 0, note: `${ref(cb, c)} already has ${CARD_LINKS_MAX} links; nothing added.` }); continue; }
    const wf = made.some((l) => githubPr(l.url)) ? await followStage(ag, cb, c, "review") : null;
    out.push({ card_id: ref(cb, c), linked: made.length, ...(wf ? { workflow: wf } : {}), ...(wf?.moved ? await stepsOut(ag, cb, c) : {}) });
  }
  return out;
}
async function logLinks(ag: Ag, tx: Tx, b: Board, k: Card, rows: { id: string; url: string; title: string; kind: string }[], type: "link_added" | "link_removed") {
  for (const r of rows) await log(ag, tx, b, k.id, type, { linkId: r.id, url: r.url, title: r.title, kind: r.kind });
}

export async function createCard(ag: Ag, x: { board_id?: unknown; list_id?: unknown; title?: unknown; description?: unknown; add_items?: unknown; checklist_title?: unknown; links?: unknown; priority?: unknown; labels?: unknown; due?: unknown; owner?: unknown }) {
  notPaused(ag); perm(ag, "create");
  const db = ag.d.db, a = ag.agent, now = ag.d.now();
  const b = x.board_id ? await boardRef(ag, x.board_id) : ag.session?.boardId ? (await boardsFor(ag, { ids: [ag.session.boardId] }))[0] : null;
  need(b, x.board_id ? 404 : 400, x.board_id ? `Board ${String(x.board_id)} not found or not visible to this agent.` : "board_id is required (or call hello first so this session has a board).");
  await writable(ag, b);
  const title = s(x.title, 500);
  need(title, 400, "title is required.");
  const l = await listOn(ag, b, x.list_id);
  // a new card has no checklist yet: add_items go into a new checklist, named checklist_title (default "Checklist"),
  // or into the checklist an item's own checklist_title names (checklist_id can't name one)
  const adds = Array.isArray(x.add_items) ? (x.add_items as AddItem[]).slice(0, 100) : [];
  for (const ai of adds) { need(s(ai.text, 500), 400, "add_items needs text."); need(!ai.checklist_id, 400, "A new card has no checklists yet: leave out checklist_id."); }
  const newLinks = linksIn(x.links);
  // 1.3.3: priority, labels, due date and owner, checked before anything is written
  const lbs = await labelsOn(db, b, strs(x.labels));
  const owner = x.owner !== undefined && x.owner !== null && x.owner !== "" ? await ownerOn(db, b, String(x.owner).trim()) : null;
  const due = x.due !== undefined ? dueOf(x.due) : null, priority = isPriority(x.priority) ? x.priority : "none";
  const also = await alsoCards(ag, b, null, newLinks);
  let prAdded = false;
  const k = await db.transaction(async (tx) => {
    const number = await nextNumber(tx, b.id);
    const { position } = await place(tx, siblings.cards(l.id), null, {}, now);
    const [k] = await tx.insert(cards).values({ workspaceId: a.workspaceId, boardId: b.id, listId: l.id, number, title, description: s(x.description, 20000), ownerId: owner?.id ?? a.ownerId, dueDate: due, priority, position, createdBy: null, createdAt: now, updatedAt: now }).returning();
    if (!k) throw new Error("card insert returned nothing");
    await tx.delete(cardAliases).where(and(eq(cardAliases.boardId, b.id), eq(cardAliases.number, number)));
    await tx.insert(cardAgents).values({ cardId: k.id, agentId: a.id, workspaceId: a.workspaceId, createdAt: now });
    await log(ag, tx, b, k.id, "card_created", { title, listId: l.id });
    if (lbs.length) { await tx.insert(cardLabels).values(lbs.map((y) => ({ cardId: k.id, labelId: y.id }))); await log(ag, tx, b, k.id, "card_labels", { labelIds: lbs.map((y) => y.id), added: lbs.map((y) => y.name), removed: [] }); }
    if (owner && owner.id !== a.ownerId) await publish(tx, { type: "card.assigned", ws: a.workspaceId, actor: { type: "agent", id: a.id }, cardId: k.id, payload: { ownerId: owner.id, ref: ref(b, k), rerouted: [] }, now });
    if (adds.length) await addItems(ag, tx, b, k, [], adds, now, s(x.checklist_title, CHECKLIST_TITLE_MAX) || undefined);
    if (newLinks.length) {
      const made = await addLinks(tx, { workspaceId: a.workspaceId, cardId: k.id, actor: { type: "agent", id: a.id }, links: newLinks, now });
      prAdded = made.some((l) => githubPr(l.url));
      await logLinks(ag, tx, b, k, made, "link_added");
    }
    return k;
  });
  // v1.3.0: a pull request link counts as the review stage, here and on every other card it went on
  const wf = prAdded ? await followStage(ag, b, k, "review") : null;
  const others = also.size ? await linkAlso(ag, also) : [];
  return { ...(await cardFull(ag, k, b)), ...(wf ? { workflow: wf } : {}), ...(wf?.moved ? await stepsOut(ag, b, k) : {}), ...(others.length ? { also_linked: others } : {}) };
}

export async function updateCard(ag: Ag, x: { card_id?: unknown; move_to_list?: unknown; move_to_board?: unknown; title?: unknown; description?: unknown; done?: unknown; archived?: unknown; restore?: unknown; check_items?: unknown; add_items?: unknown; edit_items?: unknown; rename_checklists?: unknown; add_people?: unknown; remove_people?: unknown; links?: unknown; remove_links?: unknown; priority?: unknown; labels?: unknown; remove_labels?: unknown; due?: unknown; owner?: unknown }) {
  notPaused(ag);
  const { card: k, board: b } = await cardRef(ag, x.card_id);
  const db = ag.d.db, a = ag.agent, now = ag.d.now(), ws = a.workspaceId;
  const checks = Array.isArray(x.check_items) ? (x.check_items as { item_id?: unknown; done?: unknown }[]).slice(0, 200) : [];
  const adds = Array.isArray(x.add_items) ? (x.add_items as AddItem[]).slice(0, 100) : [];
  const edits = Array.isArray(x.edit_items) ? (x.edit_items as { item_id?: unknown; text?: unknown }[]).slice(0, 200) : [];
  const renames = Array.isArray(x.rename_checklists) ? (x.rename_checklists as { checklist_id?: unknown; title?: unknown }[]).slice(0, 50) : [];
  const given = (v: unknown) => v !== undefined && v !== null && v !== "";
  const moving = given(x.move_to_list), boardMove = given(x.move_to_board), restore = bool(x.restore);
  if (moving || boardMove) perm(ag, "move");
  if (x.archived !== undefined || restore) perm(ag, "archive");
  const addP = Array.isArray(x.add_people) ? x.add_people.map(String).slice(0, 50) : [], removeP = Array.isArray(x.remove_people) ? x.remove_people.map(String).slice(0, 50) : [];
  const newLinks = linksIn(x.links), dropLinks = Array.isArray(x.remove_links) ? x.remove_links.map((v) => String(v).trim()).slice(0, 20) : [];
  const addL = strs(x.labels), dropL = strs(x.remove_labels);
  const fields = x.priority !== undefined || x.due !== undefined || given(x.owner) || addL.length || dropL.length || edits.length || renames.length;
  if (x.title !== undefined || x.description !== undefined || x.done !== undefined || checks.length || adds.length || addP.length || removeP.length || newLinks.length || dropLinks.length || fields) perm(ag, "edit");
  // move_to_board (1.3.3): a board this agent sees, like a person's "Move to another board"; move_to_list then
  // names the list there (default its first)
  const tb = boardMove ? await boardRef(ag, x.move_to_board) : b, toBoard = tb.id !== b.id;
  await writable(ag, b);
  if (toBoard) await writable(ag, tb);
  // people on the card (1.2.1): like a person adding them, so never for an agent of a guest; only people who can see the
  // board (an agent sees no more than its owner), by id or exact name as hello lists them
  let pAdd: { id: string; name: string }[] = [], pRemove: { id: string; name: string }[] = [];
  if (addP.length || removeP.length) {
    need(ag.owner.role !== "guest", 403, "Your owner is a guest here, and guests can't change who is on a card.");
    const ps = await peopleWhoSee(db, tb);
    const find = (v: string) => { const w = v.trim().toLowerCase(); const p = ps.find((y) => y.id === v.trim()) ?? ps.find((y) => y.name.toLowerCase() === w); need(p, 400, `No person "${v}" who can see ${tb.name}. People who can: ${ps.map((y) => y.name).join(", ") || "nobody"}.`); return p; };
    pAdd = addP.map(find); pRemove = removeP.map(find);
  }
  let l = moving || toBoard ? await listOn(ag, tb, x.move_to_list) : null;
  // restoring a card whose list was deleted puts it in the board's first list, as for people
  if ((restore || x.archived === false) && !l && k.archivedAt) {
    const [cur] = await db.select({ deletedAt: lists.deletedAt }).from(lists).where(eq(lists.id, k.listId));
    if (cur?.deletedAt) l = await listOn(ag, b, undefined);
  }
  const title = x.title !== undefined ? s(x.title, 500) : undefined;
  if (title !== undefined) need(title, 400, "title can't be empty.");
  // priority, labels (on the board the card ends up on), due date, owner (who can see that board)
  const priority = x.priority !== undefined ? (isPriority(x.priority) ? x.priority : null) : undefined;
  need(priority !== null, 400, `priority is one of ${PRIORITIES.join(", ")}.`);
  const due = x.due !== undefined ? dueOf(x.due) : undefined;
  const lbAdd = await labelsOn(db, tb, addL), lbDrop = await labelsOn(db, b, dropL);
  let owner: { id: string } | null = given(x.owner) ? await ownerOn(db, tb, String(x.owner).trim()) : null;
  // moved where the owner can't see it: the agent's owner (who sees it, like the agent) takes it, as the mover does for people
  if (!owner && toBoard && k.ownerId && !(await peopleWhoSee(db, tb)).some((p) => p.id === k.ownerId)) owner = { id: a.ownerId };
  const curLabels = (await db.select({ id: cardLabels.labelId }).from(cardLabels).where(eq(cardLabels.cardId, k.id))).map((r) => r.id);
  const nextLabels = toBoard ? lbAdd.map((y) => y.id) : [...new Set([...curLabels, ...lbAdd.map((y) => y.id)])].filter((id) => !lbDrop.some((y) => y.id === id));
  const labelsChanged = toBoard ? curLabels.length > 0 || nextLabels.length > 0 : nextLabels.length !== curLabels.length || nextLabels.some((id) => !curLabels.includes(id));
  const cls = checks.length || adds.length || edits.length || renames.length ? await db.select().from(checklists).where(and(eq(checklists.cardId, k.id), eq(checklists.workspaceId, ws), isNull(checklists.deletedAt))) : [];
  const items = cls.length ? await db.select().from(checklistItems).where(and(inArray(checklistItems.checklistId, cls.map((c) => c.id)), eq(checklistItems.workspaceId, ws), isNull(checklistItems.deletedAt))) : [];
  for (const ci of checks) need(items.some((i) => i.id === String(ci.item_id)), 400, `No checklist item ${String(ci.item_id)} on ${ref(b, k)} (get_card lists item ids).`);
  for (const ei of edits) { need(items.some((i) => i.id === String(ei.item_id)), 400, `No checklist item ${String(ei.item_id)} on ${ref(b, k)} (get_card lists item ids).`); need(s(ei.text, 500), 400, "edit_items needs text."); }
  for (const rc of renames) { need(cls.some((c) => c.id === String(rc.checklist_id)), 400, `No checklist ${String(rc.checklist_id)} on ${ref(b, k)} (get_card lists checklist ids).`); need(s(rc.title, CHECKLIST_TITLE_MAX), 400, "rename_checklists needs a title."); }
  for (const ai of adds) {
    need(s(ai.text, 500), 400, "add_items needs text.");
    if (ai.checklist_id) need(cls.some((c) => c.id === String(ai.checklist_id)), 400, `No checklist ${String(ai.checklist_id)} on ${ref(b, k)}.`);
  }
  // remove_links: link ids or exact URLs as get_card lists them; an unknown one is an error, like check_items
  const had = newLinks.length || dropLinks.length ? await linksOf(db, ws, [k.id]) : [];
  const dropUrl = (v: string) => parseLinkUrl(v)?.toString() ?? v;
  for (const v of dropLinks) need(had.some((l) => l.id === v || l.url === dropUrl(v)), 400, `No link ${v} on ${ref(b, k)} (get_card lists links).`);
  const also = await alsoCards(ag, tb, k, newLinks);
  // 1.7.0: the one hard check of the list steps: an agent moves a card into the after-merge stop list only once
  // its pull request is merged (Kumiban can see it isn't: refused; can't tell, without GitHub: a warning in steps)
  const listMove = (moving || toBoard) && !!l && (l.id !== k.listId || toBoard);
  if (listMove) {
    const { wf: twf, lists: tls } = await boardWorkflow(db, tb);
    if (twf.on && twf.people_only === l!.id && afterMerge(twf, tls)?.stop)
      need((await prMerged(ag.d, ws, k, [...(await linksOf(db, ws, [k.id])).map((x) => x.url), ...newLinks.map((x) => x.url)])) !== false, 409, `${ref(b, k)} can't move into ${l!.name} yet: its pull request isn't merged. Agents move a card there only after a person merges it (a merge moves it by itself where GitHub is connected).`);
  }
  let prAdded = false;
  // after a move, events and the reply are on the new board
  const eb = tb;
  let num = k.number;
  await db.transaction(async (tx) => {
    const set: Partial<Card> = { updatedAt: now };
    if (toBoard) {
      num = await moveCardToBoard(tx, k, tb, { keepLabels: false });
      set.boardId = tb.id; set.number = num;
    }
    // the card row's own changes are logged after it is updated (1.10.1), so each activity row's webhook snapshot
    // (card.moved, card.updated, card.assigned) shows the card as it now is; same rows, same order
    const logs: [string, Record<string, unknown>][] = [];
    if (title !== undefined && title !== k.title) { set.title = title; logs.push(["card_renamed", { from: k.title, to: title }]); }
    if (x.description !== undefined) { set.description = s(x.description, 20000); logs.push(["description_changed", {}]); }
    if (x.done !== undefined && bool(x.done) !== k.done) { set.done = bool(x.done); logs.push([set.done ? "card_done" : "card_undone", {}]); }
    if (l && (l.id !== k.listId || toBoard)) {
      set.listId = l.id; set.position = (await place(tx, siblings.cards(l.id), k.id, {}, now)).position;
      if (toBoard) logs.push(["card_moved_board", { fromBoardId: b.id, from: ref(b, k), to: `${tb.prefix}-${num}`, fromName: b.name, toName: tb.name }]);
      else logs.push(["card_moved", { fromListId: k.listId, toListId: l.id }]);
    }
    const archive = restore ? false : x.archived !== undefined ? bool(x.archived) : undefined;
    if (archive !== undefined && archive !== !!k.archivedAt) { set.archivedAt = archive ? now : null; logs.push([archive ? "card_archived" : "card_restored", {}]); }
    if (priority && priority !== k.priority) { set.priority = priority; logs.push(["card_priority", { priority }]); }
    if (due !== undefined && due !== k.dueDate) { set.dueDate = due; logs.push([due ? "card_due_set" : "card_due_removed", { dueDate: due }]); }
    let assigned: { ownerId: string; rerouted: string[] } | null = null;
    if (owner && owner.id !== k.ownerId) {
      set.ownerId = owner.id;
      logs.push(["card_owner", { ownerId: owner.id }]);
      assigned = { ownerId: owner.id, rerouted: await rerouteCard(tx, { workspaceId: ws, cardId: k.id, toId: owner.id, now }) };
    }
    await tx.update(cards).set(set).where(and(eq(cards.id, k.id), eq(cards.workspaceId, ws)));
    for (const [t, p] of logs) await log(ag, tx, eb, k.id, t, p);
    if (assigned) await publish(tx, { type: "card.assigned", ws, actor: { type: "agent", id: a.id }, cardId: k.id, payload: { ownerId: assigned.ownerId, ref: `${tb.prefix}-${num}`, rerouted: assigned.rerouted }, now });
    if (labelsChanged) {
      await tx.delete(cardLabels).where(eq(cardLabels.cardId, k.id));
      if (nextLabels.length) await tx.insert(cardLabels).values(nextLabels.map((labelId) => ({ cardId: k.id, labelId })));
      await log(ag, tx, eb, k.id, "card_labels", { labelIds: nextLabels, ...(await labelChange(tx, curLabels, nextLabels)) });
    }
    for (const rc of renames) {
      const c = cls.find((y) => y.id === String(rc.checklist_id))!, t = s(rc.title, CHECKLIST_TITLE_MAX);
      if (t === c.title) continue;
      await tx.update(checklists).set({ title: t, updatedAt: now }).where(and(eq(checklists.id, c.id), eq(checklists.workspaceId, ws)));
      await log(ag, tx, eb, k.id, "checklist_renamed", { from: c.title, to: t });
      c.title = t; // add_items by checklist_title below sees the new name
    }
    for (const ei of edits) {
      const i = items.find((y) => y.id === String(ei.item_id))!, t = s(ei.text, 500);
      if (t === i.text) continue;
      await tx.update(checklistItems).set({ text: t, updatedAt: now }).where(and(eq(checklistItems.id, i.id), eq(checklistItems.workspaceId, ws)));
      await log(ag, tx, eb, k.id, "checklist_item_edited", { itemId: i.id, from: i.text, to: t });
      i.text = t;
    }
    for (const ci of checks) {
      const i = items.find((y) => y.id === String(ci.item_id))!;
      if (i.done === bool(ci.done)) continue;
      await tx.update(checklistItems).set({ done: bool(ci.done), updatedAt: now }).where(and(eq(checklistItems.id, i.id), eq(checklistItems.workspaceId, ws)));
      // the same event names a person's tick writes (routes/cards.ts); before 1.21.9 agents wrote checklist_item_checked/unchecked
      await log(ag, tx, eb, k.id, bool(ci.done) ? "checklist_item_done" : "checklist_item_reopened", { itemId: i.id, text: i.text });
    }
    await addItems(ag, tx, eb, k, cls, adds, now);
    if (dropLinks.length) await logLinks(ag, tx, eb, k, await removeLinks(tx, { workspaceId: ws, cardId: k.id, ids: dropLinks, urls: dropLinks.map(dropUrl) }), "link_removed");
    if (newLinks.length) {
      need(!(await tooMany(tx, ws, k.id, newLinks.map((l) => l.url))), 400, `A card can have up to ${CARD_LINKS_MAX} links; remove some with remove_links.`);
      const made = await addLinks(tx, { workspaceId: ws, cardId: k.id, actor: { type: "agent", id: a.id }, links: newLinks, now });
      prAdded = made.some((l) => githubPr(l.url));
      await logLinks(ag, tx, eb, k, made, "link_added");
    }
    const added = await addCardPeople(tx, { workspaceId: ws, cardId: k.id, userIds: [...new Set(pAdd.map((p) => p.id))], by: null, now });
    for (const u of added) await log(ag, tx, eb, k.id, "person_added", { userId: u, name: pAdd.find((p) => p.id === u)!.name });
    const gone = await removeCardPeople(tx, { workspaceId: ws, cardId: k.id, userIds: [...new Set(pRemove.map((p) => p.id))] });
    for (const u of gone) await log(ag, tx, eb, k.id, "person_removed", { userId: u, name: pRemove.find((p) => p.id === u)!.name });
    if (added.length) await publish(tx, { type: "card.people_added", ws, actor: { type: "agent", id: a.id }, cardId: k.id, payload: { userIds: added, ref: `${tb.prefix}-${num}` }, now });
  });
  const [k2] = await db.select().from(cards).where(and(eq(cards.id, k.id), eq(cards.workspaceId, ws)));
  // a pull request link newly in the description means "ready for review" (agent workflow, 1.2.0); so does a pull
  // request link newly added with links (1.3.0: any new one, not only the first; the move is right-only anyway)
  const prNew = x.move_to_list === undefined && !toBoard && ((x.description !== undefined && PR_LINK.test(k2!.description) && !PR_LINK.test(k.description)) || prAdded);
  const wf = prNew && !k2!.archivedAt && !k2!.done ? await followStage(ag, eb, k2!, "review") : null;
  const others = also.size ? await linkAlso(ag, also) : [];
  // 1.7.0: a move (asked for, or by a pull request link) returns the steps for the list it landed in
  const steps = listMove || wf?.moved ? await stepsOut(ag, eb, k2!) : {};
  return { ...(await cardFull(ag, k2!, eb)), ...(wf ? { workflow: wf } : {}), ...steps, ...(others.length ? { also_linked: others } : {}) };
}

export async function addComment(ag: Ag, x: { card_id?: unknown; body?: unknown }) {
  notPaused(ag); perm(ag, "post");
  const { card: k, board: b } = await cardRef(ag, x.card_id);
  await writable(ag, b);
  const text = s(x.body, 10000);
  need(text, 400, "body is required.");
  const now = ag.d.now();
  const m = await ag.d.db.transaction(async (tx) => {
    const [m] = await tx.insert(comments).values({ workspaceId: k.workspaceId, cardId: k.id, authorType: "agent", authorId: ag.agent.id, authorSessionId: ag.session?.id ?? null, body: text, createdAt: now }).returning();
    await log(ag, tx, b, k.id, "comment_added", { commentId: m!.id });
    // the owner and the card's people (src/server/events.ts "comment.created")
    await publish(tx, { type: "comment.created", ws: k.workspaceId, actor: { type: "agent", id: ag.agent.id }, cardId: k.id, commentId: m!.id, now });
    return m!;
  });
  // a GitHub pull request link means "ready for review" (agent workflow, 1.2.0)
  const wf = PR_LINK.test(text) && !k.archivedAt ? await followStage(ag, b, k, "review") : null;
  return { id: m.id, card_id: ref(b, k), body: m.body, at: m.createdAt.toISOString(), ...(wf ? { workflow: wf } : {}), ...(wf?.moved ? await stepsOut(ag, b, k) : {}) };
}

// copy_card (1.3.3): like a person's Copy card (title, description, owner, due date, priority, labels, checklists,
// people and links; not comments, files, agents, decisions or done), to this board or another one the agent sees. The
// agent is on the copy (it made it); the Free plan's card limit applies as for people.
export async function copyCard(ag: Ag, x: { card_id?: unknown; board_id?: unknown; list_id?: unknown; title?: unknown }) {
  notPaused(ag); perm(ag, "create");
  const { card: k0, board: b0 } = await cardRef(ag, x.card_id);
  const db = ag.d.db, a = ag.agent, now = ag.d.now(), ws = a.workspaceId;
  const tb = x.board_id !== undefined && x.board_id !== null && x.board_id !== "" ? await boardRef(ag, x.board_id) : b0;
  await writable(ag, tb);
  const same = tb.id === b0.id, named = x.list_id !== undefined && x.list_id !== null && x.list_id !== "";
  const l = named || !same ? await listOn(ag, tb, x.list_id) : null; // null: right after the original
  const title = x.title !== undefined ? s(x.title, 500) : `${k0.title} (copy)`.slice(0, 500);
  need(title, 400, "title can't be empty.");
  // labels go by name onto the other board's labels; the owner stays if they can see it, else your owner owns the copy
  let labelMap: Map<string, string> | undefined;
  let seers: Set<string> | null = null;
  if (!same) {
    const [from, to] = await Promise.all([db.select().from(labels).where(eq(labels.boardId, b0.id)), db.select().from(labels).where(eq(labels.boardId, tb.id))]);
    labelMap = new Map(from.flatMap((f) => { const t = to.find((y) => y.name.toLowerCase() === f.name.toLowerCase() && f.name); return t ? [[f.id, t.id] as const] : []; }));
    seers = new Set((await peopleWhoSee(db, tb)).map((p) => p.id));
  }
  const made = await db.transaction(async (tx) => {
    // another list: its end; same list: right after the original
    const { position } = l ? await place(tx, siblings.cards(l.id), null, {}, now) : await place(tx, siblings.cards(k0.listId), null, { afterId: k0.id }, now);
    const [m] = await copyCards(tx, { board: tb, user: null }, [k0], { srcPrefix: b0.prefix, place: () => ({ listId: l?.id ?? k0.listId, position }), title: () => title, labelMap, owner: (id) => (id && (!seers || seers.has(id)) ? id : a.ownerId), now,
      agent: { id: a.id, log: (t, type, payload, cardId) => log(ag, t, tb, cardId, type, payload) } });
    if (!m) throw new Error("card copy returned nothing");
    await tx.insert(cardAgents).values({ cardId: m.card.id, agentId: a.id, workspaceId: ws, createdAt: now });
    return m.card;
  });
  return { ...(await cardFull(ag, made, tb)), copied_from: ref(b0, k0) };
}

// the agent's own comment (by id), on a card it can see
async function ownComment(ag: Ag, id: unknown) {
  const r = String(id ?? "").trim().toLowerCase();
  need(UUID_RE.test(r), 400, "comment_id is a comment id (get_card lists them).");
  const [m] = await ag.d.db.select().from(comments).where(and(eq(comments.id, r), eq(comments.workspaceId, ag.agent.workspaceId), isNull(comments.deletedAt)));
  if (!m || !m.cardId) throw notVisible(`Comment ${r}`);
  const { card, board } = await cardRef(ag, m.cardId);
  need(m.authorType === "agent" && m.authorId === ag.agent.id, 403, "You can only edit or delete your own comments. Ask a person to change someone else's.");
  return { m, card, board };
}
// update_comment / delete_comment (1.3.3): the agent's own comments only, as people edit only their own
export async function updateComment(ag: Ag, x: { comment_id?: unknown; body?: unknown }) {
  notPaused(ag); perm(ag, "post");
  const { m, card: k, board: b } = await ownComment(ag, x.comment_id);
  await writable(ag, b);
  const text = s(x.body, 10000);
  need(text, 400, "body is required (delete_comment removes a comment).");
  const now = ag.d.now();
  const [r] = await ag.d.db.transaction(async (tx) => {
    const r = await tx.update(comments).set({ body: text, editedAt: now }).where(and(eq(comments.id, m.id), eq(comments.workspaceId, k.workspaceId))).returning();
    await log(ag, tx, b, k.id, "comment_edited", { commentId: m.id });
    return r;
  });
  return { id: m.id, card_id: ref(b, k), body: r?.body ?? text, edited_at: now.toISOString() };
}
export async function deleteComment(ag: Ag, x: { comment_id?: unknown }) {
  notPaused(ag); perm(ag, "post");
  const { m, card: k, board: b } = await ownComment(ag, x.comment_id);
  await writable(ag, b);
  const now = ag.d.now();
  await ag.d.db.transaction(async (tx) => {
    await tx.update(comments).set({ deletedAt: now }).where(and(eq(comments.id, m.id), eq(comments.workspaceId, k.workspaceId)));
    await log(ag, tx, b, k.id, "comment_deleted", { commentId: m.id });
  });
  return { ok: true, deleted: m.id, card_id: ref(b, k), note: "Deleted. A person can restore it from the card for a short while." };
}

// delete_attachment (1.3.3): a file this agent uploaded to a card; other files stay a person's job
export async function deleteAttachment(ag: Ag, x: { attachment_id?: unknown }) {
  notPaused(ag); perm(ag, "edit");
  const r = String(x.attachment_id ?? "").trim().toLowerCase();
  need(UUID_RE.test(r), 400, "attachment_id is a file id (get_card lists them).");
  const [f] = await ag.d.db.select().from(attachments).where(and(eq(attachments.id, r), eq(attachments.workspaceId, ag.agent.workspaceId), eq(attachments.status, "ready"), isNull(attachments.deletedAt)));
  if (!f || !f.cardId) throw notVisible(`File ${r}`);
  const { card: k, board: b } = await cardRef(ag, f.cardId);
  await writable(ag, b);
  need(f.uploaderType === "agent" && f.uploaderId === ag.agent.id, 403, "You can only delete files you uploaded. Ask a person to remove someone else's.");
  const now = ag.d.now();
  await ag.d.db.transaction(async (tx) => {
    await tx.update(attachments).set({ deletedAt: now }).where(and(eq(attachments.id, f.id), eq(attachments.workspaceId, f.workspaceId)));
    await log(ag, tx, b, k.id, "attachment_removed", { attachmentId: f.id, fileName: f.fileName });
  });
  return { ok: true, deleted: f.id, card_id: ref(b, k), name: f.fileName };
}

// a note over 80 characters is cut at a word with "…", and the answer says so (truncated: true)
export const NOTE_MAX = 80;
export function cutNote(v: string, max = NOTE_MAX): { note: string; truncated: boolean } {
  const t = v.trim().replace(/\s+/g, " ");
  if (t.length <= max) return { note: t, truncated: false };
  const head = t.slice(0, max - 1), sp = head.lastIndexOf(" ");
  return { note: (sp > max / 2 ? head.slice(0, sp) : head).replace(/[\s,.;:–—-]+$/, "") + "…", truncated: true };
}
// Agent workflow (1.2.0): the card follows the agent's stage when the board's workflow is on (src/server/workflow.ts)
async function followStage(ag: Ag, b: Board, k: Card, stage: AgentStage) {
  if (k.archivedAt || k.done) return { moved: false as const, reason: "The card is archived or done; it stays." };
  if (ag.agent.paused || !ag.agent.permMove) return { moved: false as const, reason: ag.agent.paused ? "You are paused." : `${ag.agent.name} isn't allowed to move cards.` };
  const r = await stageMove(ag.d.db, b, k, stage, ag.d.now(), (tx, card, payload) => log(ag, tx, b, card.id, "card_moved", payload));
  return r.moved ? { moved: true as const, to: r.to, note: `Moved ${ref(b, k)} to ${r.to} (agent workflow).` } : r;
}
// 1.7.0: `{steps}` for the list the card is in now, or nothing when that list has none (src/server/steps.ts)
async function stepsOut(ag: Ag, b: Board, k: Card) {
  const st = await stepsFor(ag.d, ag.agent.workspaceId, b, k, k.listId, { agentId: ag.agent.id, mover: "agent" });
  return st ? { steps: st } : {};
}
export async function setWorking(ag: Ag, x: { card_id?: unknown; note?: unknown; stage?: unknown }) {
  const cut = x.note === undefined || x.note === null ? null : cutNote(String(x.note));
  const note = cut?.note || null;
  if (x.card_id === undefined || x.card_id === null || x.card_id === "") {
    await working(ag, null, null);
    // the session stops: its card holds go (v1.3.0)
    if (ag.session) { await ag.d.db.delete(sessionCards).where(and(eq(sessionCards.sessionId, ag.session.id), eq(sessionCards.workspaceId, ag.agent.workspaceId))); await emit(ag.d.db, { type: "agents", ws: ag.agent.workspaceId, agent: ag.agent.id }); }
    return { ok: true, working: null };
  }
  const { card: k, board: b } = await cardRef(ag, x.card_id);
  await writable(ag, b); // working on a card moves it through the workflow: not on a read-only board
  const stage: AgentStage = x.stage === "self_review" || x.stage === "review" ? x.stage : "working";
  const resumed = await holdCard(ag, b, k, note);
  await working(ag, k, note);
  await workingBoard(ag, b);
  const wf = await followStage(ag, b, k, stage);
  const holding = await heldBy(ag);
  return { ok: true, working: { card_id: ref(b, k), note }, stage, workflow: wf, ...(wf.moved ? await stepsOut(ag, b, k) : {}), ...(holding.length > 1 ? { holding } : {}), ...(resumed ? { resumed } : {}),
    ...(cut?.truncated ? { truncated: true, note_limit: NOTE_MAX, hint: `The note was over ${NOTE_MAX} characters, so it was cut. Keep notes short.` } : {}) };
}

/* ---------- card holds (v1.3.0; SPEC §3 "Agents and sessions", §6.2a) ---------- */
// A card belongs to the session that set_working on it. Another session's set_working is refused while the holder is
// open (live or idle). Once the holder has ended, a session of the same agent on the same board and repository resumes
// it (taking the card and the old session's decisions on it); otherwise only a person hands it over. Holds of another
// agent's ended session lapse: between agents, people decide by adding agents to cards. REST agents hold nothing.
export const holdRefusal = (code: string, agent: string, board: string, ended = false) =>
  ended ? `${code} was being worked on by ${agent} · ${board}, a session that has ended. Ask a person to hand it over, or pick another card.`
    : `${code} is being worked on by ${agent} · ${board}. Ask a person to hand it over, or pick another card.`;
export const canResume = (mine: Pick<Session, "repo" | "boardId">, held: Pick<Session, "repo" | "boardId">, boardId: string) =>
  !!mine.repo && mine.repo === held.repo && (mine.boardId ?? boardId) === boardId && (held.boardId ?? boardId) === boardId;
async function holdCard(ag: Ag, b: Board, k: Card, note: string | null) {
  const s = ag.session;
  if (!s) return null;
  const db = ag.d.db, a = ag.agent, now = ag.d.now();
  const [h] = await db.select({ hold: sessionCards, sess: agentSessions, agent: agents.name }).from(sessionCards)
    .innerJoin(agentSessions, eq(agentSessions.id, sessionCards.sessionId)).innerJoin(agents, eq(agents.id, sessionCards.agentId))
    .where(and(eq(sessionCards.cardId, k.id), eq(sessionCards.workspaceId, a.workspaceId)));
  let resumed: { from_session: string; decisions: string[] } | null = null;
  // the holder can no longer see the card (removed, its owner lost the board, its board scope changed): the hold lapses
  if (h && h.hold.sessionId !== s.id && h.hold.agentId !== a.id && !(await holderSees(db, h.hold.agentId, a.workspaceId, b))) {
    await db.delete(sessionCards).where(and(eq(sessionCards.cardId, k.id), eq(sessionCards.workspaceId, a.workspaceId), eq(sessionCards.sessionId, h.hold.sessionId)));
    return holdCard(ag, b, k, note);
  }
  if (h && h.hold.sessionId !== s.id) {
    const ended = sessionNow(h.sess, now).status === "ended", same = h.hold.agentId === a.id;
    if (!ended) throw new AgentError(409, holdRefusal(ref(b, k), h.agent, b.name));
    if (same && !canResume(s, h.sess, b.id)) throw new AgentError(409, holdRefusal(ref(b, k), h.agent, b.name, true));
    if (same) {
      // the resume: the old session's open or unpicked decisions on this card come along
      const line = `Resumed by ${a.name}${s.repo ? ` in ${[s.repo, s.branch].filter(Boolean).join(" · ")}` : ""} (the session that was working on ${ref(b, k)} has ended)`;
      const moved = await db.transaction(async (tx) => {
        const rows = await tx.update(decisions).set({ ownerSessionId: s.id, handledBy: { session_id: s.id, repo: s.repo, branch: s.branch, at: now.toISOString() }, updatedAt: now })
          .where(and(eq(decisions.workspaceId, a.workspaceId), eq(decisions.cardId, k.id), eq(decisions.ownerSessionId, h.hold.sessionId), eq(decisions.fromId, a.id), inArray(decisions.status, ["open", "resolved"]))).returning({ id: decisions.id });
        if (rows.length) await tx.insert(decisionMessages).values(rows.map((r) => ({ workspaceId: a.workspaceId, decisionId: r.id, authorType: "system" as const, authorId: null, kind: "system" as const, body: line, createdAt: now })));
        return rows.map((r) => r.id);
      });
      for (const id of moved) await emit(db, { type: "decision", ws: a.workspaceId, decision: id });
      resumed = { from_session: h.hold.sessionId, decisions: moved };
    }
  }
  const prev = h?.hold.sessionId ?? null;
  const got = await db.insert(sessionCards).values({ cardId: k.id, sessionId: s.id, agentId: a.id, workspaceId: a.workspaceId, note, since: now, setAt: now })
    .onConflictDoUpdate({ target: sessionCards.cardId, set: { sessionId: s.id, agentId: a.id, note, setAt: now, ...(prev === s.id ? {} : { since: now }) }, setWhere: prev ? inArray(sessionCards.sessionId, [prev, s.id]) : eq(sessionCards.sessionId, s.id) }).returning();
  // another session took it between the check and the write
  if (!got.length) throw new AgentError(409, holdRefusal(ref(b, k), "another session", b.name));
  return resumed;
}
// whether the agent holding a card still sees its board (not removed, its owner still in the workspace and on the board)
async function holderSees(db: DB, agentId: string, ws: string, b: Board) {
  const [x] = await db.select({ ag: agents, role: workspaceMembers.role }).from(agents).innerJoin(workspaceMembers, and(eq(workspaceMembers.workspaceId, agents.workspaceId), eq(workspaceMembers.userId, agents.ownerId)))
    .where(and(eq(agents.id, agentId), eq(agents.workspaceId, ws), isNull(agents.removedAt)));
  if (!x) return false;
  const mem = await db.select({ u: boardMembers.userId }).from(boardMembers).where(eq(boardMembers.boardId, b.id));
  return agentSees({ visibility: b.visibility, memberIds: mem.map((m) => m.u) }, { userId: x.ag.ownerId, role: x.role }, x.ag.boardScope, b.id);
}
// this session's cards ("Working on PAY-7 · PAY-9"), done and archived ones left out
async function heldBy(ag: Ag) {
  if (!ag.session) return [];
  const rows = await ag.d.db.select({ number: cards.number, prefix: boards.prefix }).from(sessionCards).innerJoin(cards, eq(cards.id, sessionCards.cardId)).innerJoin(boards, eq(boards.id, cards.boardId))
    .where(and(eq(sessionCards.sessionId, ag.session.id), eq(sessionCards.workspaceId, ag.agent.workspaceId), cardNotDone(), isNull(cards.archivedAt), isNull(cards.deletedAt))).orderBy(sessionCards.since);
  return rows.map((r) => `${r.prefix}-${r.number}`);
}

/* ---------- uploads (SPEC §6c: same limits as people) ---------- */
const PRIVATE = new net.BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) PRIVATE.addSubnet(a, n, "ipv4");
for (const [a, n] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96]] as const) PRIVATE.addSubnet(a, n, "ipv6");
export function privateAddress(ip: string) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return PRIVATE.check(mapped[1]!, "ipv4");
  return PRIVATE.check(ip, net.isIP(ip) === 6 ? "ipv6" : "ipv4");
}

// fetch a public https URL with a size cap; never an internal address, never a redirect
async function fetchPublic(d: Deps, url: string, max: number): Promise<{ bytes: Uint8Array; mime: string }> {
  let u: URL;
  try { u = new URL(url); } catch { throw new AgentError(400, "url isn't a valid URL."); }
  need(u.protocol === "https:" && !u.username && !u.password, 400, "url must be a public https:// address.");
  // resolve once, check, and connect to that address (no second lookup: DNS rebinding, src/server/netsafe.ts)
  const addr = await checkedAddress(u.hostname, privateAddress, d.resolve).catch(() => null);
  need(addr, 400, "url must be a public https:// address.");
  const r = await (d.fetchImpl ?? pinnedFetch(addr))(u.toString(), { redirect: "manual", signal: AbortSignal.timeout(20e3) }).catch(() => null);
  need(r && r.ok, 400, `Couldn't download ${u.host}${u.pathname} (${r ? r.status : "no answer"}).`);
  const len = Number(r.headers.get("content-length") || 0);
  if (len > max) throw new AgentError(413, `The file is ${Math.ceil(len / 1048576)} MB, over the ${Math.ceil(max / 1048576)} MB limit per file.`);
  const parts: Uint8Array[] = [];
  let n = 0;
  for await (const chunk of r.body ?? []) { n += chunk.byteLength; if (n > max) throw new AgentError(413, `The file is over the ${Math.ceil(max / 1048576)} MB limit per file.`); parts.push(chunk); }
  return { bytes: Buffer.concat(parts), mime: (r.headers.get("content-type") || "").split(";")[0]!.trim() };
}

export async function uploadFile(ag: Ag, x: { card_id?: unknown; name?: unknown; mime?: unknown; base64?: unknown; url?: unknown }) {
  notPaused(ag); perm(ag, "edit");
  const { card: k, board: b } = await cardRef(ag, x.card_id);
  await writable(ag, b);
  const d = ag.d, limitMb = await uploadLimitMb(d, b.workspaceId), max = limitMb * 1048576;
  const name = s(x.name, 255).replace(/[\u0000-\u001f/\\]/g, "_");
  need(name, 400, "name is required (the file name, with its extension).");
  if (BLOCKED.has(extOf(name))) throw new AgentError(400, `“${name}” can't be attached: Windows programs and scripts are blocked for safety. Zip it if it really needs sharing.`);
  need(!!x.base64 !== !!x.url, 400, "Pass either base64 or url.");
  let bytes: Uint8Array, mime = s(x.mime, 200);
  if (x.base64) {
    const b64 = String(x.base64);
    if (b64.length * 0.75 > max + 4) throw new AgentError(413, `“${name}” is over the ${limitMb} MB limit per file.`);
    need(/^[A-Za-z0-9+/=_-]*$/.test(b64.replace(/\s+/g, "")), 400, "base64 isn't valid base64.");
    bytes = Buffer.from(b64, "base64");
  } else {
    const got = await fetchPublic(d, String(x.url), max);
    bytes = got.bytes; mime ||= got.mime;
  }
  need(bytes.byteLength > 0, 400, "The file is empty.");
  if (bytes.byteLength > max) throw new AgentError(413, `“${name}” is over the ${limitMb} MB limit per file.`);
  mime = /^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime.toLowerCase() : "application/octet-stream";
  const key = `${b.workspaceId}/${b.id}/${crypto.randomUUID()}`;
  await d.storage.put(key, bytes, mime);
  const now = d.now();
  const f = await d.db.transaction(async (tx) => {
    const [f] = await tx.insert(attachments).values({ workspaceId: b.workspaceId, boardId: b.id, cardId: k.id, purpose: "card", uploaderType: "agent", uploaderId: ag.agent.id, uploaderSessionId: ag.session?.id ?? null, fileName: name, mime, size: bytes.byteLength, storageKey: key, status: "ready", createdAt: now }).returning();
    await log(ag, tx, b, k.id, "attachment_added", { attachmentId: f!.id, fileName: name });
    return f!;
  });
  return { id: f.id, card_id: ref(b, k), name: f.fileName, mime: f.mime, size: f.size };
}

/* ---------- server instructions (SPEC §6.2; v1.3.0: the default playbook lives in playbook.ts) ---------- */
export { CARD_LINE, CHATS_LINE, CHECKLIST_LINE, HOW_TO, LISTEN_PROMPT, MEMORY_LINE, PLAYBOOK, PLAYBOOK_URI, PROMPTS, SESSION_LINE, instructionsText, listenInstruction, listenLine, listenPrompt, playbookText, promptsFor } from "./playbook.ts";
export async function instructionsFor(ag: Ag) {
  const a = ag.agent, bs = await boardsFor(ag);
  return instructionsText({
    name: a.name, owner: ag.owner.name, boards: bs.map((b) => ({ name: b.name, prefix: b.prefix })),
    perms: { create: a.permCreate, move: a.permMove, edit: a.permEdit, post: a.permPost, archive: a.permArchive, lists: a.permLists },
    paused: a.paused, instructions: a.instructions || null, listen: listenOf(a),
  });
}

/* ---------- tool table (MCP tools/list; the chat milestone adds chat to send_message and read_messages) ---------- */
type Json = Record<string, unknown>;
const obj = (properties: Json, required: string[] = []) => ({ type: "object", properties, required });
const str = (description?: string) => (description ? { type: "string", description } : { type: "string" });
const FILES_SCHEMA = { type: "array", description: "files (max 10), base64; same size limit as people's uploads; Windows programs and scripts are refused", items: obj({ name: str("file name with extension"), mime: str(), base64: str() }, ["name", "base64"]) };
const CARD_LINKS_SCHEMA = { type: "array", description: "links to put on the card (max 20; https only; a URL it already has is skipped). Title optional: a GitHub pull request shows as owner/repo #123. Kumiban never opens them", items: obj({ url: str("https:// URL"), title: str(), card_ids: { type: "array", description: "more cards to put this link on (any board you see; you need edit). A pull request link moves each card to the review stage where Agent workflow is on; card ids in a pull request link's title (PAY-17) on this board count too", items: str() } }, ["url"]) };
const LINKS_SCHEMA = { type: "array", description: "links (max 10) shown to the person as links; Kumiban never opens them", items: obj({ title: str(), url: str("http(s) URL") }, ["title", "url"]) };
const CARD_FIELDS_SCHEMA = {
  priority: { type: "string", enum: [...PRIORITIES], description: "none (default), low, high or urgent" },
  labels: { type: "array", description: "names or ids of labels on the board (an unknown one is refused and the reply lists the board's labels)", items: str() },
  due: { type: ["string", "null"], description: "due date, YYYY-MM-DD (UTC); null clears it" },
  owner: str("person id or exact name who can see the board (hello lists them); a new card defaults to your owner"),
};
export interface Tool { name: string; description: string; inputSchema: Json; run: (ag: Ag, x: Json) => Promise<unknown> }
// input validation for every tool and REST body (CLAUDE.md): types and sizes here, meaning in the operations
const id = z.union([z.string().max(100), z.number()]).transform(String);
const text = (max: number) => z.string().max(max);
// files and links an agent sends with ask_person or send_message: files have people's limits (§6c);
// links are http(s) only, shown as links and never fetched by the server
const ATTACHMENTS = z.array(z.object({ name: text(255), mime: text(200).optional(), base64: z.string() })).max(10).optional();
// card links (SPEC §5.6): https only; the server makes the title from the URL when none is given
const CARD_LINKS = z.array(z.object({ url: text(LINK_URL_MAX).refine((u) => !!parseLinkUrl(u), "must be an https:// URL"), title: text(LINK_TITLE_MAX).optional(), card_ids: z.array(text(60)).max(20).optional() })).max(20).optional();
const LINKS = z.array(z.object({ title: text(200), url: text(2000).refine((u) => { try { const x = new URL(u); return (x.protocol === "https:" || x.protocol === "http:") && !x.username && !x.password; } catch { return false; } }, "must be an http(s) URL") })).max(10).optional();
// 1.3.3: the card fields people set (priority, labels, due date, owner)
const CARD_FIELDS = { priority: z.enum(PRIORITIES).optional(), labels: z.array(text(100)).max(50).optional(), due: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).nullable().optional(), owner: text(200).optional() };
export const INPUT: Record<string, z.ZodType<Json>> = {
  hello: z.object({ repo: text(300), branch: text(200).optional(), cwd: text(500).optional(), task: text(500).optional(), board_id: id.optional(), resume_session: text(100).optional(), parent_session: text(100).optional(), push: z.enum(["channel", "monitor"]).optional(), plugin_version: text(40).optional() }),
  list_my_cards: z.object({ board_id: id.optional(), include_done: z.boolean().optional() }),
  list_cards: z.object({ board_id: id.optional(), list: id.optional(), include_done: z.boolean().optional(), labels: z.array(text(100)).max(20).optional() }),
  get_card: z.object({ card_id: id }),
  create_card: z.object({ board_id: id.optional(), list_id: id.optional(), title: text(500), description: text(20000).optional(), checklist_title: text(200).optional(), add_items: z.array(z.object({ checklist_id: id.optional(), checklist_title: text(200).optional(), text: text(500) })).max(100).optional(), links: CARD_LINKS, ...CARD_FIELDS }),
  update_card: z.object({ card_id: id, move_to_list: id.nullable().optional(), title: text(500).optional(), description: text(20000).optional(), done: z.boolean().optional(), archived: z.boolean().optional(),
    check_items: z.array(z.object({ item_id: id, done: z.boolean() })).max(200).optional(), add_items: z.array(z.object({ checklist_id: id.optional(), checklist_title: text(200).optional(), text: text(500) })).max(100).optional(),
    add_people: z.array(text(200)).max(50).optional(), remove_people: z.array(text(200)).max(50).optional(), links: CARD_LINKS, remove_links: z.array(text(LINK_URL_MAX)).max(20).optional(),
    ...CARD_FIELDS, remove_labels: z.array(text(100)).max(50).optional(), move_to_board: id.optional(), restore: z.boolean().optional(),
    edit_items: z.array(z.object({ item_id: id, text: text(500) })).max(200).optional(), rename_checklists: z.array(z.object({ checklist_id: id, title: text(200) })).max(50).optional() }),
  copy_card: z.object({ card_id: id, board_id: id.optional(), list_id: id.optional(), title: text(500).optional() }),
  update_comment: z.object({ comment_id: id, body: text(10000) }),
  delete_comment: z.object({ comment_id: id }),
  delete_attachment: z.object({ attachment_id: id }),
  add_comment: z.object({ card_id: id, body: text(10000) }),
  upload_file: z.object({ card_id: id, name: text(255), mime: text(200).optional(), base64: z.string().optional(), url: text(2000).optional() }),
  set_working: z.object({ card_id: id.nullable().optional(), note: text(200).nullable().optional(), stage: z.enum(["working", "self_review", "review"]).optional() }),
  ask_person: z.object({ card_id: id.optional(), board_id: id.optional(), question: text(500), to: text(200).optional(), context: text(20000).optional(), blocks: z.array(z.record(z.string(), z.unknown())).max(50).optional(),
    columns: z.array(z.object({ key: text(40), name: text(60) })).max(5).optional(), options: z.array(z.object({ label: text(300), values: z.record(z.string(), z.unknown()).optional(), recommended: z.boolean().optional() }).passthrough()).max(8).optional(),
    attachments: ATTACHMENTS, links: LINKS, pr: text(2000).optional(), blocks_items: z.array(id).max(100).optional(), wait_seconds: z.number().min(0).max(55).optional() }),
  get_decision: z.object({ decision_id: id, wait_seconds: z.number().min(0).max(55).optional() }),
  send_message: z.object({ body: text(10000), decision_id: id.optional(), reply_to: id.optional(), user_id: id.optional(), attachments: ATTACHMENTS, links: LINKS }),
  update_decision: z.object({ decision_id: id, status: z.enum(["withdrawn", "resolved", "open"]).optional(), note: text(5000).optional(), pr: text(2000).nullable().optional() }).refine((v) => v.status !== undefined || v.pr !== undefined, "status or pr is required"),
  reply_progress: z.object({ note: text(200).nullable().optional() }),
  propose_board: z.object({ name: text(60).refine((v) => v.trim().length > 0, "name is required"), prefix: z.string().regex(/^[A-Za-z0-9]{2,5}$/, "use 2 to 5 letters or digits").optional(),
    lists: z.array(text(40)).max(MAX_LISTS).optional(), repo: text(300).optional(), reason: text(200).optional() }),
  list_memories: z.object({ board_id: id.optional() }),
  get_memory: z.object({ memory_id: id }),
  propose_memory: z.object({ title: text(TITLE_MAX).refine((v) => v.trim().length > 0, "title is required"), type: z.string().max(20).refine((v) => (MEMORY_TYPES as readonly string[]).includes(v.trim().toLowerCase()), `type is one of ${MEMORY_TYPES.join(", ")}`),
    why: text(WHY_MAX).optional(), scope: z.enum(["workspace", "board"]).optional(), board_id: id.optional() }),
  read_messages: z.object({ since: z.union([z.number(), z.string().max(40)]).optional(), cards_since: z.union([z.number(), z.string().max(40)]).optional(), wait: z.number().min(0).max(50).optional(), board_id: id.optional(), history_before: id.optional(), person_id: id.optional() }),
  report_limit: z.object({ resets_at: text(40).nullable().optional(), note: text(120).nullable().optional() }),
  report_usage: z.object({ run: text(200).optional(), effort: text(20).nullable().optional(), tool_calls: z.number().int().min(0).max(1e7).optional(), subagents: z.number().int().min(0).max(1e5).optional(),
    models: z.array(z.object({ model: text(100), ...Object.fromEntries(["input_tokens", "output_tokens", "cache_write_tokens", "cache_write_1h_tokens", "cache_read_tokens"].map((k) => [k, z.number().int().min(0).max(TOKENS_MAX).optional()])) })).min(1).max(USAGE_MODELS_MAX) }),
  // lists, labels and the board description (1.2.0, permission "Edit lists and labels")
  create_list: z.object({ board_id: id.optional(), name: text(80).refine((v) => v.trim().length > 0, "name is required"), after_list: id.optional() }),
  rename_list: z.object({ board_id: id.optional(), list_id: id, name: text(80).refine((v) => v.trim().length > 0, "name is required") }),
  move_list: z.object({ board_id: id.optional(), list_id: id, to: z.number().int().min(1).max(100) }),
  archive_list: z.object({ board_id: id.optional(), list_id: id }),
  create_label: z.object({ board_id: id.optional(), name: text(40).refine((v) => v.trim().length > 0, "name is required"), color: z.enum(LABEL_KEYS as unknown as [string, ...string[]]).optional() }),
  rename_label: z.object({ board_id: id.optional(), label_id: id, name: text(40).optional(), color: z.enum(LABEL_KEYS as unknown as [string, ...string[]]).optional() }),
  update_board: z.object({ board_id: id.optional(), description: text(2000) }),
  sort_list: z.object({ board_id: id.optional(), list_id: id, by: z.enum(["due", "created", "title"]) }),
  move_list_cards: z.object({ board_id: id.optional(), list_id: id, to_list: id }),
};
export function parseInput(name: string, x: unknown): Json {
  const r = (INPUT[name] ?? z.object({}).passthrough()).safeParse(x ?? {});
  if (!r.success) { const i = r.error.issues[0]; throw new AgentError(400, `${i?.path.join(".") || "input"}: ${i?.message ?? "invalid"}`); }
  const s = findSecretIn(r.data); // 1.23.6: never save a secret an agent pasted
  if (s) throw new AgentError(400, `${s.field}: ${secretMessage(s.kind)}`);
  return r.data;
}
export const TOOLS: Tool[] = [
  { name: "hello", description: "Call this first in every session: your repository (git remote or owner/name), branch, working directory, a few words on your task and your time zone. Kumiban puts the session on the board linked to that repository and tells you who you can ask there, with each person's time zone, and the time now (UTC).",
    inputSchema: obj({ repo: str("git remote URL or owner/name"), branch: str(), cwd: str("working directory, shown to people"), task: str("a few words on what you are doing"), board_id: str("board id or prefix to work on when no board is linked to the repository"), resume_session: str("the session id from this conversation's earlier hello reply, after a restart: that session's cards, decisions and session chat move here and it ends"), parent_session: str("when you are a subagent: the session id your parent session gave you; you are listed under it"), push: { type: "string", enum: ["channel", "monitor"], description: "Set by the Kumiban bridge; leave it out otherwise." }, plugin_version: { type: "string", description: "Set by the Kumiban bridge; leave it out otherwise." } }, ["repo"]), run: hello },
  { name: "list_my_cards", description: "Cards this agent is on: list, due date, checklist progress.", inputSchema: obj({ board_id: str("board id or prefix"), include_done: { type: "boolean" } }), run: listMyCards },
  { name: "list_cards", description: `Every card on a board you can see (default: this session's board), in board order: list, labels, owner, checklist progress, links, who created it. Filter by list (id or name) and labels (all must match). Done cards only with include_done; archived never. At most ${LIST_CARDS_MAX}; truncated says when there are more.`,
    inputSchema: obj({ board_id: str("board id or prefix"), list: str("list id or name"), labels: { type: "array", description: "label ids or names; a card must have all of them", items: str() }, include_done: { type: "boolean" } }), run: listCards },
  { name: "get_card", description: "One card: description, owner, people on it, agents, checklists with item ids, the last 50 comments, attachments, links and your owner's instructions.", inputSchema: obj({ card_id: str("e.g. PAY-142, or the card's uuid") }, ["card_id"]), run: getCard },
  { name: "create_card", description: "Add a card (to the board's first list unless list_id), optionally with checklist items (add_items) and links (a pull request, a design, a doc). You are added to it; its owner is your owner.", inputSchema: obj({ board_id: str("board id or prefix; default: this session's board"), list_id: str("list id or name"), title: str(), description: str("Markdown"),
    checklist_title: str("title of the checklist add_items go into; default \"Checklist\""),
    add_items: { type: "array", description: "checklist items (max 100), added to a new checklist on the card; an item's checklist_title puts it in another named checklist (made if needed), for separate phases", items: obj({ text: str(), checklist_title: str() }, ["text"]) },
    links: CARD_LINKS_SCHEMA, ...CARD_FIELDS_SCHEMA }, ["title"]), run: createCard },
  { name: "update_card", description: "Move a card (to another list or board), edit it, set its priority, labels, due date or owner, tick, add or edit checklist items, rename checklists, add or remove people or links on it, mark it done, archive or restore it. A move into a list with steps returns them (steps.before warnings, steps.after); moving a card into the after-merge stop list needs its pull request merged.",
    inputSchema: obj({ card_id: str(), move_to_list: str("list id or name"), title: str(), description: str(), done: { type: "boolean" }, archived: { type: "boolean" },
      check_items: { type: "array", items: obj({ item_id: str(), done: { type: "boolean" } }, ["item_id", "done"]) },
      add_items: { type: "array", items: obj({ checklist_id: str("default: the card's first checklist, or a new one"), checklist_title: str("instead of checklist_id: the checklist with this exact title, made if the card has none"), text: str() }, ["text"]) },
      add_people: { type: "array", description: "people to put on the card besides its owner: person ids or exact names (hello lists who can see the board); not when your owner is a guest", items: str() },
      remove_people: { type: "array", description: "people to take off the card: ids or exact names", items: str() },
      links: CARD_LINKS_SCHEMA, remove_links: { type: "array", description: "links to take off the card: link ids or URLs (get_card lists them)", items: str() },
      ...CARD_FIELDS_SCHEMA, labels: { type: "array", description: "labels to add: names or ids of labels on the board (an unknown one is refused and the reply lists the board's labels). With move_to_board, the labels it gets there; its old labels stay behind", items: str() },
      remove_labels: { type: "array", description: "labels to take off: names or ids", items: str() },
      move_to_board: str("board id or prefix you see: moves the card there, into move_to_list or that board's first list. It keeps its number if free; the old id keeps working. Needs move"),
      restore: { type: "boolean", description: "true brings an archived card back (like archived: false). Needs archive" },
      edit_items: { type: "array", description: "change checklist items' text", items: obj({ item_id: str(), text: str() }, ["item_id", "text"]) },
      rename_checklists: { type: "array", description: "rename checklists (get_card lists their ids)", items: obj({ checklist_id: str(), title: str() }, ["checklist_id", "title"]) } }, ["card_id"]), run: updateCard },
  { name: "copy_card", description: "Copy a card, like a person's Copy card: title, description, owner, due date, priority, labels, checklists, people and links (not comments, files, agents or decisions). Default: right after it, titled \"<title> (copy)\". On another board, labels match by name and an owner who can't see it is replaced by your owner. You are on the copy. Needs create.",
    inputSchema: obj({ card_id: str(), board_id: str("board id or prefix you see; default the card's board"), list_id: str("list id or name; default right after the card, or the other board's first list"), title: str("default \"<title> (copy)\"") }, ["card_id"]), run: (a, x) => copyCard(a, x) },
  { name: "add_comment", description: "Comment on a card (Markdown).", inputSchema: obj({ card_id: str(), body: str() }, ["card_id", "body"]), run: addComment },
  { name: "update_comment", description: "Edit one of your own comments (get_card lists comment ids). Other people's and agents' comments are refused.", inputSchema: obj({ comment_id: str(), body: str("the new text, Markdown") }, ["comment_id", "body"]), run: (a, x) => updateComment(a, x) },
  { name: "delete_comment", description: "Delete one of your own comments; a person can restore it for a short while. Other comments are refused.", inputSchema: obj({ comment_id: str() }, ["comment_id"]), run: (a, x) => deleteComment(a, x) },
  { name: "upload_file", description: "Attach a file to a card, from base64 or a public https URL. Same size limit as people; Windows programs and scripts are refused.",
    inputSchema: obj({ card_id: str(), name: str("file name with extension"), mime: str(), base64: str(), url: str("public https:// URL") }, ["card_id", "name"]), run: uploadFile },
  { name: "delete_attachment", description: "Delete a file you uploaded to a card (get_card lists file ids). Files others attached are refused: ask a person.", inputSchema: obj({ attachment_id: str() }, ["attachment_id"]), run: (a, x) => deleteAttachment(a, x) },
  { name: "ask_person", description: "Ask a person for a decision on a card (card_id) or a board (board_id; default: this session's board). `to` picks the person (hello lists people with their titles); without it the question goes to the card owner, else to your owner, who can reassign it. Then waits for the answer (wait_seconds, default 50, max 55; 0 = don't wait). If it is still open, keep working on unblocked items and call get_decision later. Do not guess.",
    inputSchema: obj({ card_id: str("e.g. PAY-142"), board_id: str("board id or prefix"), question: str("one line"), to: str("person id or name"), context: str("Markdown shown to the person"),
      blocks: { type: "array", description: "optional rich context, in order (max 20): text {md,title?} · metrics {items:[{value,label,note?}]} · chart {kind:'bar'|'line',title,sub?,unit?,data:[{x,y}],highlight?} · table {title?,cols:[],rows:[[]]} · images {items:[{url (https) or attachment (a file id on this board from upload_file), caption?, alt}]} · code {title?,lang?,text} · callout {tone:'info'|'warn',text}", items: { type: "object" } },
      columns: { type: "array", description: "option columns (max 5), filled by options[].values", items: obj({ key: str(), name: str() }, ["key", "name"]) },
      options: { type: "array", description: "the person can always answer \"Something else\" with a note (answer_option 'other')", items: obj({ label: str(), values: { type: "object", description: "column key -> text (inline Markdown)" }, recommended: { type: "boolean" } }, ["label"]) },
      attachments: FILES_SCHEMA, links: LINKS_SCHEMA, pr: str("the GitHub pull request URL this decision is about; people see its status"),
      blocks_items: { type: "array", description: "checklist item ids on the card that wait on this decision", items: str() }, wait_seconds: { type: "number" } }, ["question"]), run: askPerson },
  { name: "get_decision", description: "A decision's status, answer, context and thread, with where it was asked (origin) and which of your sessions handles it (handled_by). Waits up to wait_seconds (max 55) while it is open.",
    inputSchema: obj({ decision_id: str(), wait_seconds: { type: "number" } }, ["decision_id"]), run: getDecision },
  { name: "send_message", description: "Reply in your Kumiban chat: reply_to is the id of the person's message you answer (from read_messages), or user_id (id or name) starts a message to someone; without either it goes to your owner when nobody has written to you, otherwise to the person who wrote to this session last (else whoever wrote to you last); pass user_id to be sure. With decision_id it comments on one of your decisions instead (the person sees it in the decision's discussion; only the session that owns the decision can).",
    inputSchema: obj({ body: str(), reply_to: str("id of the person's message you answer"), user_id: str("person id or name"), decision_id: str(), attachments: FILES_SCHEMA, links: LINKS_SCHEMA }, ["body"]), run: sendMessage },
  { name: "update_decision", description: "Change one of your decisions: status withdrawn (no longer needed), resolved (you close it yourself; note says why) or open (reopen it, routed to the same person); or set its pr (a GitHub pull request URL, null to clear) alone.",
    inputSchema: obj({ decision_id: str(), status: { type: "string", enum: ["withdrawn", "resolved", "open"] }, note: str(), pr: { type: ["string", "null"], description: "GitHub pull request URL; people see its status" } }, ["decision_id"]), run: updateDecision },
  { name: "read_messages", description: "Your inbox. direct_messages: chat messages people sent you, for this session's board (or about no board); each person's message goes to one session only, except one marked `to: \"all_sessions\"` (a broadcast to every open session on the board, for \"stop\" or \"status\": answer for this session, briefly, with reply_to). Each has `context` (what the person was viewing, a reference: resolve it with get_card or get_decision if relevant), `refs` (attached items; only ones you can see) and attachment URLs, and `conversations` holds the chat so far with each person, newest last; `thread: \"session\"` marks a message sent in this session's own chat (only this session gets it; reply with reply_to and the reply stays there). Answer with send_message {reply_to}. Also needs_agent (this session's decisions where a person acted last: answered or commented), decision_comments since `since` (epoch ms), and waiting_on_people. wait (seconds, max 50) holds until something new arrives. Pass the returned `now` as `since` next time. history_before + person_id pages back through an older conversation.",
    inputSchema: obj({ since: { type: "number" }, wait: { type: "number" }, board_id: str(), history_before: str("message id: return the 50 messages before it"), person_id: str(), cards_since: str("card_events after this time (the last reply's cards_cursor): moves, comments and reassignments by others on your cards") }), run: readMessages },
  { name: "reply_progress", description: "While you work on a chat reply that takes more than a few seconds, say what you are doing in one line (max 80 characters, e.g. \"Reading src/webhooks/retry.ts\"). The person sees it under the typing bubble. Only the latest note shows; sending your reply clears it.",
    inputSchema: obj({ note: str("one line, max 80 characters; empty clears it") }), run: (ag, x) => replyProgress(ag, x) },
  { name: "report_limit", description: "Call this when the spending limit your owner set where you run (your provider's daily cap, not Kumiban) stops you. People see that you're capped and, with resets_at, when you expect to carry on; their messages wait. Any other call clears it; without resets_at it clears after 24 hours.",
    inputSchema: obj({ resets_at: str("ISO time with a zone when the limit resets, e.g. 2026-12-10T18:08:00Z"), note: str("one line, max 120 characters, e.g. \"Daily budget of $20 used\"") }), run: (ag, x) => reportLimit(ag, x) },
  { name: "report_usage", description: "Optional: report the tokens this conversation has used so far, per model, so people see what each card cost (an estimate from list prices). Send running totals since the conversation started, not the change: a repeat stores nothing new. Usage counts for the card you set_working on. Kept on hosted Pro workspaces only; elsewhere the call succeeds and stores nothing. The Kumiban plugin for Claude Code sends this itself.",
    inputSchema: obj({ run: str("an id for this conversation, max 200; totals are per run (default: one run per session)"),
      models: { type: "array", description: `totals per model (max ${USAGE_MODELS_MAX})`, items: obj({ model: str("model id, e.g. claude-sonnet-5-5"), input_tokens: { type: "integer", minimum: 0 }, output_tokens: { type: "integer", minimum: 0 },
        cache_write_tokens: { type: "integer", minimum: 0, description: "all cache writes" }, cache_write_1h_tokens: { type: "integer", minimum: 0, description: "the part of cache_write_tokens cached for 1 hour" }, cache_read_tokens: { type: "integer", minimum: 0 } }, ["model"]) },
      tool_calls: { type: "integer", minimum: 0, description: "tool calls so far" }, subagents: { type: "integer", minimum: 0, description: "subagents started so far" }, effort: str("reasoning effort, if your client has one (e.g. low, medium, high)") }, ["models"]),
    run: (ag, x) => reportUsage(ag, x as unknown as UsageReport) },
  { name: "propose_board", description: "Ask your owner to create a board, when no board is linked to your repository (hello says so). Agents can't create boards: your owner gets the proposal in their chat with you and creates it, edits it first or declines. Returns {status:'pending', proposal_id} at once (or {status:'exists', board_id} when the repository already has a board you can see). Pick up the outcome with get_decision {decision_id: proposal_id, wait_seconds}: resolved with answer 'created' (board_id, prefix) or 'declined' (note), expired after 7 days, or closed. One pending proposal at a time.",
    inputSchema: obj({ name: str("board name, max 60"), prefix: str("card id prefix, 2-5 letters or digits; default: the name's initials"), lists: { type: "array", description: `list names (max ${MAX_LISTS}, each max 40); default ${DEFAULT_BOARD_LISTS.join(", ")} (with its Agent workflow)`, items: str() },
      repo: str("git remote or owner/name to link; default: this session's repository"), reason: str("one line for the person, max 200") }, ["name"]), run: proposeBoard },
  // shared memory (v1.3.0): read it; propose entries, which a person adds
  { name: "list_memories", description: "Every memory entry that is on for this workspace and the boards you see (or one board): your team's rules, conventions, lessons, feedback, facts and preferences. hello already gives you those for your board within a size budget; call this when hello says truncated.",
    inputSchema: obj({ board_id: str("board id or prefix: only that board's entries") }), run: (a, x) => listMemories(a, x) },
  { name: "get_memory", description: "One memory entry by id.", inputSchema: obj({ memory_id: str() }, ["memory_id"]), run: (a, x) => getMemory(a, x) },
  { name: "propose_memory", description: "Suggest a memory entry every agent here will be told (a rule, convention, lesson, feedback, fact or preference). lesson: something that went wrong; why says what happened and what to do instead. feedback: how a person wants agents to work, from their correction or confirmation. You can't write memory: your owner (or an owner or admin) adds it, edits it first or declines it in their main chat with you. Returns {status:'pending', proposal_id}; pick up the outcome with get_decision {decision_id: proposal_id}: resolved with answer 'added' (memory_id) or 'declined', expired after 7 days, or closed. At most 5 pending.",
    inputSchema: obj({ title: str("one line, max 120"), type: { type: "string", enum: [...MEMORY_TYPES] }, why: str("one or two sentences agents can act on, max 400"),
      scope: { type: "string", enum: ["workspace", "board"], description: "default: board when board_id is given, else workspace" }, board_id: str("board id or prefix for a board entry; default: this session's board") }, ["title", "type"]), run: proposeMemory },
  { name: "set_working", description: "Say which card you are working on now, with an optional short note (max 80 characters, e.g. \"7 of 12 test files\"; a longer note is cut at a word and the answer has truncated: true). The card is this session's until you stop: a session can hold several, and another open session's card is refused (ask a person to hand it over). Omit card_id to clear all of this session's cards.", inputSchema: obj({ card_id: str(), note: str(), stage: { type: "string", enum: ["working", "self_review", "review"], description: "default working; self_review when you review your own work, review when it is ready for a person (a pull request link in add_comment, or as a card link, counts too). On boards with Agent workflow on, the card moves to that stage's list; where it is off, nothing moves and the reply says so." } }), run: setWorking },
  // lists, labels, board description (1.2.0): need the permission "Edit lists and labels" (off by default)
  { name: "create_list", description: "Add a list to a board (at the end, or after another list). Needs the permission \"Edit lists and labels\".",
    inputSchema: obj({ board_id: str("board id or prefix; default: this session's board"), name: str("list name, max 80"), after_list: str("list id or name to put it after; default: last") }, ["name"]), run: (a, x) => createList(a, x) },
  { name: "rename_list", description: "Rename a list. Needs \"Edit lists and labels\".",
    inputSchema: obj({ board_id: str("board id or prefix; default: the list's board or this session's"), list_id: str("list id or name"), name: str("new name, max 80") }, ["list_id", "name"]), run: (a, x) => renameList(a, x) },
  { name: "move_list", description: "Move a list to a new position on its board (1 = leftmost). Needs \"Edit lists and labels\".",
    inputSchema: obj({ board_id: str("board id or prefix"), list_id: str("list id or name"), to: { type: "integer", minimum: 1, description: "new position, 1-based" } }, ["list_id", "to"]), run: (a, x) => moveList(a, x) },
  { name: "archive_list", description: "Archive a list with its cards (a person can restore it; agents can't delete lists). Needs \"Edit lists and labels\".",
    inputSchema: obj({ board_id: str("board id or prefix"), list_id: str("list id or name") }, ["list_id"]), run: (a, x) => archiveList(a, x) },
  { name: "sort_list", description: "Sort a list's open cards by due date (soonest first, none last), created (newest first) or title. Needs \"Edit lists and labels\".",
    inputSchema: obj({ board_id: str("board id or prefix"), list_id: str("list id or name"), by: { type: "string", enum: ["due", "created", "title"] } }, ["list_id", "by"]), run: (a, x) => sortList(a, x) },
  { name: "move_list_cards", description: "Move every open card in a list to the end of another list on the same board, in order. Needs \"Edit lists and labels\".",
    inputSchema: obj({ board_id: str("board id or prefix"), list_id: str("list id or name to empty"), to_list: str("list id or name") }, ["list_id", "to_list"]), run: (a, x) => moveListCards(a, x) },
  { name: "create_label", description: "Add a label to a board. Needs \"Edit lists and labels\".",
    inputSchema: obj({ board_id: str("board id or prefix"), name: str("label name, max 40"), color: { type: "string", enum: [...LABEL_KEYS], description: "default: one the board's labels don't use yet" } }, ["name"]), run: (a, x) => createLabel(a, x) },
  { name: "rename_label", description: "Rename a label or change its colour. Needs \"Edit lists and labels\".",
    inputSchema: obj({ board_id: str("board id or prefix"), label_id: str("label id or name"), name: str("new name, max 40"), color: { type: "string", enum: [...LABEL_KEYS] } }, ["label_id"]), run: (a, x) => renameLabel(a, x) },
  { name: "update_board", description: "Edit a board's description (what the board is for). Only the description: names, prefixes, visibility and people stay a person's job. Needs \"Edit lists and labels\".",
    inputSchema: obj({ board_id: str("board id or prefix"), description: str("max 2000 characters; \"\" clears it") }, ["description"]), run: (a, x) => updateBoard(a, x) },
];
// an older name some clients use
const ALIASES: Record<string, string> = { start_session: "hello", resolve_decision: "update_decision" };
// 1.22.1: MCP tool annotations (spec 2025-06-18): a human title and behaviour hints for every tool in tools/list.
// Clients and directories show them; they change nothing the server does. ro = reads only; destructive = may
// overwrite, archive or delete what people made; idempotent = calling again with the same input changes nothing more;
// openWorld = reaches outside Kumiban (only upload_file, which can fetch a public URL).
type ToolMeta = { title: string; ro?: true; destructive?: true; idempotent?: true; openWorld?: true };
export const TOOL_META: Record<string, ToolMeta> = {
  hello: { title: "Start session", idempotent: true },
  list_my_cards: { title: "List my cards", ro: true },
  list_cards: { title: "List board cards", ro: true },
  get_card: { title: "Get card", ro: true },
  create_card: { title: "Create card" },
  update_card: { title: "Update card", destructive: true },
  copy_card: { title: "Copy card" },
  add_comment: { title: "Add comment" },
  update_comment: { title: "Edit comment", destructive: true, idempotent: true },
  delete_comment: { title: "Delete comment", destructive: true, idempotent: true },
  upload_file: { title: "Upload file", openWorld: true },
  delete_attachment: { title: "Delete attachment", destructive: true, idempotent: true },
  ask_person: { title: "Ask a person" },
  get_decision: { title: "Get decision", ro: true },
  send_message: { title: "Send message" },
  update_decision: { title: "Update decision", destructive: true },
  read_messages: { title: "Read messages", ro: true },
  reply_progress: { title: "Show reply progress", idempotent: true },
  report_limit: { title: "Report usage limit", idempotent: true },
  report_usage: { title: "Report token usage", idempotent: true },
  propose_board: { title: "Propose board" },
  list_memories: { title: "List memories", ro: true },
  get_memory: { title: "Get memory", ro: true },
  propose_memory: { title: "Propose memory" },
  set_working: { title: "Set working card", idempotent: true },
  create_list: { title: "Create list" },
  rename_list: { title: "Rename list", idempotent: true },
  move_list: { title: "Move list", idempotent: true },
  archive_list: { title: "Archive list", destructive: true, idempotent: true },
  sort_list: { title: "Sort list", destructive: true, idempotent: true },
  move_list_cards: { title: "Move all cards in list", idempotent: true },
  create_label: { title: "Create label" },
  rename_label: { title: "Rename label", idempotent: true },
  update_board: { title: "Update board description", destructive: true, idempotent: true },
};
export function toolAnnotations(name: string) {
  const m = TOOL_META[name];
  if (!m) throw new Error(`tool ${name} has no TOOL_META entry`);
  return m.ro
    ? { title: m.title, readOnlyHint: true, openWorldHint: false }
    : { title: m.title, readOnlyHint: false, destructiveHint: !!m.destructive, idempotentHint: !!m.idempotent, openWorldHint: !!m.openWorld };
}
export const toolByName = (n: string) => TOOLS.find((t) => t.name === (ALIASES[n] ?? n));
