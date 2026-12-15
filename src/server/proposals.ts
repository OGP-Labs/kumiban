// SPDX-License-Identifier: FSL-1.1-MIT
// Board proposals (SPEC §11d item 30): agents can't create boards; an agent proposes one with propose_board and its
// owner answers in their chat with that agent (Create board, Edit first, Decline). A proposal is a decision of kind
// 'board' with no board and no card, always to the agent's owner and seen by nobody else. Outcomes: resolved
// (answer_option 'created' or 'declined'), expired (7 days without an answer) or closed (the owner can no longer
// create boards). The agent reads the outcome with get_decision, read_messages and the MCP stream.
// v1.3.0: a memory proposal is the same machinery with kind 'memory' (src/server/memory.ts): outcomes added,
// declined, expired or closed (the agent was removed or changed hands, or its scope board is gone).
import { and, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import type { MemoryProposal, MemoryScope, MemoryType, Role } from "./db/schema.ts";
import { asBoardProposal, isMemoryProposal } from "./db/schema.ts";
import { generateNKeysBetween } from "fractional-indexing";
import { place, siblings } from "./positions.ts";
import type { DB } from "./db/index.ts";
import type { Deps } from "./http.ts";
import type { BoardProposal } from "./db/schema.ts";
import { agentSessions, agents, boardMembers, boards, decisions, dmMessages, labels, lists, workspaceMembers, workspaces } from "./db/schema.ts";
import { can, canSee } from "./access.ts";
import { emit } from "./live.ts";
import type { Decision } from "./decisions.ts";
import { publish } from "./events.ts";
import { decisionKeys, readDecisionNotifications, sendWake, sleepUntilWoken, wake } from "./decisions.ts";
import type { Ag } from "./agents/core.ts";
import { AgentError, boardsFor, normRepo, notPaused } from "./agents/core.ts";
import { DEFAULT_LABELS, DEFAULT_LISTS, log as boardLog, prefixFrom } from "./routes/boards.ts";
import { inferWorkflow, mappedTemplateOf } from "../shared/workflow.ts";
import { UUID_RE as UUID } from "../shared/ids.ts";
import { isUniqueViolation } from "./db/errors.ts";
import { PROPOSAL_DAYS } from "../shared/boards.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type D = Pick<Deps, "db"> & Partial<Pick<Deps, "hub">>;
export { PROPOSAL_DAYS };
const DAY = 86400e3;
const line = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
export const PROPOSAL_KINDS = ["board", "memory"] as const;
const anyProposal = () => inArray(decisions.kind, [...PROPOSAL_KINDS]);
export const expiresAt = (dec: Pick<Decision, "createdAt">) => new Date(dec.createdAt.getTime() + PROPOSAL_DAYS * DAY);

// §3.1 "Approve their own agent's board proposal": anyone who may create boards here (not a Guest), with boards on
export async function mayCreateBoards(db: DB | Tx, workspaceId: string, userId: string | null) {
  if (!userId) return false;
  const [r] = await db.select({ role: workspaceMembers.role, off: workspaces.decisionsOnly }).from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)));
  return !!r && can(r.role, "createBoard") && !r.off;
}

/* ---------- outcomes ---------- */
export type Outcome =
  | { status: "resolved"; answer: "created"; by: string; board: { id: string; name: string; prefix: string; lists: string[]; repo: string | null; visibility: "workspace" | "private" }; edited: boolean }
  | { status: "resolved"; answer: "added"; by: string; memoryId: string; edited: boolean; entry: Pick<MemoryProposal, "title" | "type" | "why" | "scope" | "boardId"> }
  | { status: "resolved"; answer: "declined"; by: string; note: string | null }
  | { status: "expired" }
  | { status: "closed" };

// the system line in the chat once the agent has been told (prototype propTell)
export function toldLine(agent: string, o: Outcome) {
  if (o.status === "expired") return `${agent} was told: the proposal expired`;
  if (o.status === "closed") return `${agent} was told: the proposal closed`;
  if (o.answer === "created") return `${agent} was told: ${o.board.name} is ready. It carries on there.`;
  if (o.answer === "added") return `${agent} was told: added to memory.`;
  return `${agent} was told: declined${o.note ? " with your reason" : ""}`;
}

// record the outcome once (false when it was already answered), tell the owner's chat and wake the agent
export async function settle(tx: Tx, dec: Decision, o: Outcome, now: Date) {
  const p = asBoardProposal(dec.proposal) ?? { name: dec.title, prefix: "", lists: [], repo: null, reason: null };
  const set: Partial<Decision> = { status: o.status, updatedAt: now, lastActivityAt: now };
  if (o.status === "resolved") Object.assign(set, { answerOption: o.answer, answerNote: o.answer === "declined" ? o.note : null, answeredByType: "user", answeredById: o.by, answeredAt: now });
  if (o.status === "resolved" && o.answer === "added") set.proposal = { ...o.entry, memoryId: o.memoryId, edited: o.edited };
  else if (o.status === "resolved" && o.answer === "created") set.proposal = { ...p, name: o.board.name, prefix: o.board.prefix, lists: o.board.lists, repo: o.board.repo, boardId: o.board.id, edited: o.edited, visibility: o.board.visibility, limit: false };
  else if (dec.kind === "board" && p.limit) set.proposal = { ...p, limit: false };
  const [done] = await tx.update(decisions).set(set).where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, dec.workspaceId), eq(decisions.kind, dec.kind === "memory" ? "memory" : "board"), eq(decisions.status, "open"))).returning({ id: decisions.id });
  if (!done) return false;
  const [a] = dec.fromId ? await tx.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.id, dec.fromId), eq(agents.workspaceId, dec.workspaceId))) : [];
  if (a && dec.toId) {
    await tx.insert(dmMessages).values({ workspaceId: dec.workspaceId, agentId: a.id, userId: dec.toId, sender: "system", body: toldLine(a.name, o), createdAt: now });
  }
  await readDecisionNotifications(tx, dec, now);
  // the owner's chat, and decision.resolved on the agent's MCP stream (src/server/events.ts "proposal.resolved")
  await publish(tx, { type: "proposal.resolved", ws: dec.workspaceId, actor: o.status === "resolved" ? { type: "user", id: o.by } : { type: "system", id: null }, decisionId: dec.id, payload: { status: o.status }, now });
  await sendWake(tx, decisionKeys(dec));
  return true;
}

// expire proposals older than 7 days and close those whose owner can no longer create boards; scoped by the filters.
// Runs as a job (src/server/jobs.ts) and lazily wherever a proposal is read or answered.
export async function sweepProposals(d: D, now: Date, o: { workspaceId?: string; agentId?: string; userId?: string; id?: string } = {}) {
  const open = await d.db.select().from(decisions).where(and(anyProposal(), eq(decisions.status, "open"),
    o.workspaceId ? eq(decisions.workspaceId, o.workspaceId) : undefined, o.agentId ? eq(decisions.fromId, o.agentId) : undefined,
    o.userId ? eq(decisions.toId, o.userId) : undefined, o.id ? eq(decisions.id, o.id) : undefined)).limit(500);
  let expired = 0, closed = 0;
  for (const dec of open) {
    const [ag] = dec.fromId ? await d.db.select({ ownerId: agents.ownerId, removedAt: agents.removedAt }).from(agents).where(and(eq(agents.id, dec.fromId), eq(agents.workspaceId, dec.workspaceId))) : [];
    const gone = !ag || !!ag.removedAt || ag.ownerId !== dec.toId; // the agent was removed or changed hands
    const still = dec.kind === "memory" ? await memoryScopeStands(d.db, dec) : await mayCreateBoards(d.db, dec.workspaceId, dec.toId);
    const out: Outcome | null = now.getTime() >= expiresAt(dec).getTime() ? { status: "expired" } : gone || !still ? { status: "closed" } : null;
    if (!out) continue;
    if (await d.db.transaction((tx) => settle(tx, dec, out, now))) { if (out.status === "expired") expired++; else closed++; wake(d, decisionKeys(dec)); }
  }
  return { expired, closed };
}
// a memory proposal stands while its scope board does (a workspace entry always does)
async function memoryScopeStands(db: DB, dec: Decision) {
  const p = isMemoryProposal(dec.proposal) ? dec.proposal : null;
  if (!p) return false;
  if (p.scope === "workspace") return true;
  const [b] = p.boardId ? await db.select({ id: boards.id }).from(boards).where(and(eq(boards.id, p.boardId), eq(boards.workspaceId, dec.workspaceId), isNull(boards.deletedAt))) : [];
  return !!b;
}
// a person became a Guest (src/server/routes/workspaces.ts): their agents' pending proposals close now
export const closeProposalsOf = (d: D & Pick<Deps, "now">, workspaceId: string, userId: string) => sweepProposals(d, d.now(), { workspaceId, userId });

/* ---------- the agent's side: propose_board, get_decision, read_messages ---------- */
// what the agent reads back (SPEC §11d item 30): pending, resolved created/declined, expired or closed
export function proposalOut(dec: Decision) {
  if (dec.kind === "memory") return memoryProposalOut(dec);
  const p = asBoardProposal(dec.proposal);
  const base = { decision_id: dec.id, proposal_id: dec.id, kind: "board", name: p?.name ?? dec.title };
  if (dec.status === "open") return { ...base, status: "pending", expires_at: expiresAt(dec).toISOString() };
  if (dec.status === "resolved" && dec.answerOption === "created") return { ...base, status: "resolved", answer: "created", board_id: p?.boardId ?? null, prefix: p?.prefix ?? null, name: p?.name ?? dec.title, edited: !!p?.edited, note: "The board is ready: call hello again (it finds the board through the linked repository) and carry on there." };
  if (dec.status === "resolved") return { ...base, status: "resolved", answer: "declined", ...(dec.answerNote ? { note: dec.answerNote } : {}) };
  if (dec.status === "expired") return { ...base, status: "expired", note: "No answer in 7 days. You can propose again." };
  return { ...base, status: "closed", note: "Your owner can't create boards in this workspace any more, so the answer is no." };
}

// what the agent reads back for a memory proposal: pending, resolved added/declined, expired or closed
export function memoryProposalOut(dec: Decision) {
  const p = isMemoryProposal(dec.proposal) ? dec.proposal : null;
  const base = { decision_id: dec.id, proposal_id: dec.id, kind: "memory", title: p?.title ?? dec.title, scope: p?.scope ?? "workspace" };
  if (dec.status === "open") return { ...base, status: "pending", expires_at: expiresAt(dec).toISOString() };
  if (dec.status === "resolved" && dec.answerOption === "added") return { ...base, status: "resolved", answer: "added", memory_id: p?.memoryId ?? null, edited: !!p?.edited, note: "Added to memory: agents on this scope get it in hello from their next start." };
  if (dec.status === "resolved") return { ...base, status: "resolved", answer: "declined", ...(dec.answerNote ? { note: dec.answerNote } : {}) };
  if (dec.status === "expired") return { ...base, status: "expired", note: "No answer in 7 days. You can propose it again." };
  return { ...base, status: "closed", note: "The proposal closed: its board is gone or this agent changed hands." };
}

// the board proposal behind a decision id, when it is one: null for ordinary decisions; another agent's is not visible
export async function proposalFor(ag: Ag, id: unknown): Promise<Decision | null> {
  const r = String(id ?? "").trim();
  if (!UUID.test(r)) return null;
  const [dec] = await ag.d.db.select().from(decisions).where(and(eq(decisions.id, r.toLowerCase()), eq(decisions.workspaceId, ag.agent.workspaceId), anyProposal()));
  if (!dec) return null;
  if (dec.fromId !== ag.agent.id) throw new AgentError(404, `Decision ${r} not found or not visible to this agent.`);
  return dec;
}

// get_decision on a proposal: long-polls while it is pending
export async function proposalWait(ag: Ag, dec: Decision, secs: number) {
  const end = Date.now() + Math.min(Math.max(secs || 0, 0), 55) * 1000;
  let cur = dec;
  for (;;) {
    await sweepProposals(ag.d, ag.d.now(), { id: cur.id });
    const [fresh] = await ag.d.db.select().from(decisions).where(and(eq(decisions.id, cur.id), eq(decisions.workspaceId, cur.workspaceId)));
    if (!fresh) throw new AgentError(404, `Decision ${cur.id} not found or not visible to this agent.`);
    cur = fresh;
    if (cur.status !== "open" || Date.now() >= end) return proposalOut(cur);
    await sleepUntilWoken(ag.d, [`d:${cur.id}`], Math.min(end - Date.now(), 5000));
  }
}

// read_messages: this agent's proposals that got an outcome since `since` (epoch ms)
export async function proposalNews(ag: Ag, since: number) {
  const rows = await ag.d.db.select().from(decisions).where(and(eq(decisions.workspaceId, ag.agent.workspaceId), anyProposal(), eq(decisions.fromId, ag.agent.id), ne(decisions.status, "open"), gt(decisions.updatedAt, new Date(since)))).orderBy(desc(decisions.updatedAt)).limit(20);
  return rows.map(proposalOut);
}

const NAME_MAX = 60, LIST_MAX = 40, LISTS_MAX = 10, REASON_MAX = 200;
// propose_board {name, prefix?, lists?, repo?, reason?} → {status:'pending', proposal_id} or {status:'exists', board_id}
// what propose_board tells the agent (1.2.0): a coding agent ends its turn after a tool call unless it is told to keep
// waiting, and nothing wakes it later, so it would never learn the board exists
export const proposalNote = (owner: string, id: string) =>
  `${owner} decides in Kumiban. Now (1) tell your user: "Approve it in your Kumiban chat with me." and (2) don't end your turn: keep calling get_decision {decision_id: "${id}", wait_seconds: 50} until it is no longer open (up to about 10 minutes). When it resolves with answer created, carry on and add your cards to the new board (board_id and prefix are in the answer). Don't ask them to create the board.`;

export async function proposeBoard(ag: Ag, x: Record<string, unknown>) {
  notPaused(ag);
  const d = ag.d, db = d.db, a = ag.agent, now = d.now();
  if (!(await mayCreateBoards(db, a.workspaceId, a.ownerId))) throw new AgentError(403, `${ag.owner.name} can't create boards here.`);
  const name = line(x.name, NAME_MAX);
  if (!name) throw new AgentError(400, "name is required (at most 60 characters).");
  const prefix = x.prefix ? String(x.prefix).trim().toUpperCase() : prefixFrom(name);
  if (!/^[A-Z0-9]{1,5}$/.test(prefix)) throw new AgentError(400, "prefix: use 2 to 5 letters or digits.");
  const given = Array.isArray(x.lists) ? x.lists.map((l) => line(l, LIST_MAX)).filter(Boolean).slice(0, LISTS_MAX) : [];
  const ls = given.length ? given : [...DEFAULT_LISTS];
  // the repository: the one given, else this session's (hello); the board gets linked to it when created
  const repoIn = x.repo !== undefined && x.repo !== null && x.repo !== "" ? x.repo : ag.session?.repo ?? null;
  const repo = repoIn ? normRepo(repoIn) : null;
  if (repoIn && !repo) throw new AgentError(400, "repo isn't a git remote or owner/name.");
  const reason = line(x.reason, REASON_MAX) || null;
  if (repo) {
    const [linked] = await db.select({ id: boards.id }).from(boards).where(and(eq(boards.workspaceId, a.workspaceId), eq(boards.repo, repo), isNull(boards.deletedAt)));
    if (linked) {
      const [b] = await boardsFor(ag, { ids: [linked.id] });
      if (!b) throw new AgentError(409, `${repo} is already linked to a board this agent can't see. Ask ${ag.owner.name} to give it access.`);
      return { status: "exists", board_id: b.id, prefix: b.prefix, name: b.name, note: `${repo} is already linked to ${b.name}. Call hello to work on it; nothing was proposed.` };
    }
  }
  await sweepProposals(d, now, { agentId: a.id });
  const pendingErr = (id: string) => new AgentError(409, `conflict: you already have a board proposal waiting on ${ag.owner.name} (proposal_id ${id}). Wait for it with get_decision.`, { proposal_id: id });
  const [pending] = await db.select({ id: decisions.id }).from(decisions).where(and(eq(decisions.workspaceId, a.workspaceId), eq(decisions.kind, "board"), eq(decisions.fromId, a.id), eq(decisions.status, "open")));
  if (pending) throw pendingErr(pending.id);
  const proposal: BoardProposal = { name, prefix, lists: ls, repo, reason };
  let dec: Decision;
  try {
    dec = await db.transaction(async (tx) => {
      const [dec] = await tx.insert(decisions).values({ workspaceId: a.workspaceId, kind: "board", boardId: null, cardId: null, fromType: "agent", fromId: a.id, toId: a.ownerId, title: name, context: reason ?? "", proposal,
        origin: ag.session ? { session_id: ag.session.id, repo: ag.session.repo, branch: ag.session.branch } : null, lastActivityAt: now, createdAt: now, updatedAt: now }).returning();
      if (!dec) throw new Error("proposal insert returned nothing");
      // the card in the owner's chat with this agent (unread until opened), and the bell (SPEC §11d item 30)
      await tx.insert(dmMessages).values({ workspaceId: a.workspaceId, agentId: a.id, userId: a.ownerId, sender: "agent", body: `Proposed a new board: ${name}`, decisionId: dec.id, fromSessionId: ag.session?.id ?? null, createdAt: now });
      await publish(tx, { type: "proposal.created", ws: a.workspaceId, actor: { type: "agent", id: a.id }, decisionId: dec.id, now });
      return dec;
    });
  } catch (e) {
    // two calls at once: the unique index keeps one pending proposal per agent
    if (isUniqueViolation(e)) {
      const [p] = await db.select({ id: decisions.id }).from(decisions).where(and(eq(decisions.workspaceId, a.workspaceId), eq(decisions.kind, "board"), eq(decisions.fromId, a.id), eq(decisions.status, "open")));
      if (p) throw pendingErr(p.id);
    }
    throw e;
  }
  return { status: "pending", proposal_id: dec.id, expires_at: expiresAt(dec).toISOString(), note: proposalNote(ag.owner.name, dec.id) };
}

/* ---------- the person's side: the card in the chat, Create board, Edit first, Decline ---------- */
export interface ProposalView {
  kind: "board"; id: string; workspaceId: string; status: "pending" | "created" | "declined" | "expired" | "closed"; name: string; prefix: string; lists: string[]; repo: string | null; reason: string | null;
  visibility: "workspace" | "private"; boardId: string | null; edited: boolean; note: string | null; limit: boolean; at: string; decidedAt: string | null; expiresAt: string;
}
export function proposalView(dec: Decision): ProposalView {
  const p = asBoardProposal(dec.proposal) ?? { name: dec.title, prefix: "", lists: [], repo: null, reason: null };
  const status = dec.status === "open" ? "pending" : dec.status === "resolved" ? (dec.answerOption === "created" ? "created" : "declined") : dec.status === "expired" ? "expired" : "closed";
  return {
    kind: "board", id: dec.id, workspaceId: dec.workspaceId, status, name: p.name, prefix: p.prefix, lists: p.lists, repo: p.repo, reason: p.reason, visibility: p.visibility ?? "workspace", boardId: p.boardId ?? null, edited: !!p.edited,
    note: status === "declined" ? dec.answerNote : null, limit: !!p.limit && status === "pending", at: dec.createdAt.toISOString(),
    decidedAt: status === "pending" ? null : (dec.answeredAt ?? dec.updatedAt).toISOString(), expiresAt: expiresAt(dec).toISOString(),
  };
}
/* ---------- memory proposals for people (v1.3.0): the card in the agent owner's main chat, the Memory tab ---------- */
export type MemoryStatus = "pending" | "added" | "declined" | "expired" | "closed";
export interface MemoryProposalView {
  kind: "memory"; id: string; workspaceId: string; status: MemoryStatus; title: string; type: MemoryType; why: string; scope: MemoryScope;
  board: { id: string; name: string; prefix: string } | null; memoryId: string | null; edited: boolean; note: string | null;
  agent: { id: string; name: string } | null; from: { sessionId: string; repo: string | null; branch: string | null; line: string } | null;
  // canAdd: the viewer has editMemory for this scope; otherwise addNote is "An owner or admin adds this". canDecline:
  // canAdd, or the viewer owns the agent that proposed it
  canAdd: boolean; canDecline: boolean; addNote: string | null; at: string; decidedAt: string | null; expiresAt: string;
}
export const OWNER_OR_ADMIN = "An owner or admin adds this";
export const fromLine = (o: { repo: string | null; branch: string | null }) => `from ${[o.repo, o.branch].filter(Boolean).join(" · ") || "a session"}`;
export interface MemoryViewer { userId: string; role: Role }
// may this person add (editMemory) or decline a memory proposal? Board scope also needs canSee on the board.
export async function memoryProposalRights(db: DB | Tx, dec: Decision, v: MemoryViewer) {
  const p = isMemoryProposal(dec.proposal) ? dec.proposal : null;
  const [a] = dec.fromId ? await db.select({ ownerId: agents.ownerId }).from(agents).where(and(eq(agents.id, dec.fromId), eq(agents.workspaceId, dec.workspaceId), isNull(agents.removedAt))) : [];
  const own = !!a && a.ownerId === v.userId;
  let sees = true;
  if (p?.scope === "board") {
    const [b] = p.boardId ? await db.select().from(boards).where(and(eq(boards.id, p.boardId), eq(boards.workspaceId, dec.workspaceId), isNull(boards.deletedAt))) : [];
    const mem = b ? (await db.select({ u: boardMembers.userId }).from(boardMembers).where(eq(boardMembers.boardId, b.id))).map((r) => r.u) : [];
    sees = !!b && canSee({ visibility: b.visibility, memberIds: mem }, v);
  }
  const canAdd = !!p && sees && can(v.role, "editMemory", { memoryScope: p.scope, isOwnAgent: own });
  return { canAdd, canDecline: canAdd || (own && dec.toId === v.userId), sees, own };
}
export async function memoryProposalView(db: DB | Tx, dec: Decision, v: MemoryViewer): Promise<MemoryProposalView> {
  const p: MemoryProposal = isMemoryProposal(dec.proposal) ? dec.proposal : { title: dec.title, type: "fact", why: dec.context, scope: "workspace", boardId: null };
  const status: MemoryStatus = dec.status === "open" ? "pending" : dec.status === "resolved" ? (dec.answerOption === "added" ? "added" : "declined") : dec.status === "expired" ? "expired" : "closed";
  const [b] = p.boardId ? await db.select({ id: boards.id, name: boards.name, prefix: boards.prefix }).from(boards).where(and(eq(boards.id, p.boardId), eq(boards.workspaceId, dec.workspaceId))) : [];
  const [a] = dec.fromId ? await db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.id, dec.fromId), eq(agents.workspaceId, dec.workspaceId))) : [];
  const r = await memoryProposalRights(db, dec, v);
  const o = dec.origin;
  return {
    kind: "memory", id: dec.id, workspaceId: dec.workspaceId, status, title: p.title, type: p.type, why: p.why, scope: p.scope, board: b ?? null,
    memoryId: p.memoryId ?? null, edited: !!p.edited, note: status === "declined" ? dec.answerNote : null, agent: a ?? null,
    from: o ? { sessionId: o.session_id, repo: o.repo, branch: o.branch, line: fromLine(o) } : null,
    canAdd: status === "pending" && r.canAdd, canDecline: status === "pending" && r.canDecline, addNote: status === "pending" && !r.canAdd ? OWNER_OR_ADMIN : null,
    at: dec.createdAt.toISOString(), decidedAt: status === "pending" ? null : (dec.answeredAt ?? dec.updatedAt).toISOString(), expiresAt: expiresAt(dec).toISOString(),
  };
}

// the proposals behind chat messages, for the person reading that chat: only the ones waiting on them (board or memory)
export async function proposalsForChat(db: DB, workspaceId: string, userId: string, ids: string[]) {
  const out = new Map<string, ProposalView | MemoryProposalView>();
  if (!ids.length) return out;
  const rows = await db.select().from(decisions).where(and(eq(decisions.workspaceId, workspaceId), anyProposal(), eq(decisions.toId, userId), inArray(decisions.id, ids)));
  const [m] = rows.some((r) => r.kind === "memory") ? await db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId))) : [];
  for (const r of rows) {
    if (r.kind !== "memory") out.set(r.id, proposalView(r));
    else if (m) out.set(r.id, await memoryProposalView(db, r, { userId, role: m.role }));
  }
  return out;
}

// Free plan: the board limit is checked when the person approves, never when the agent proposes (src/server/plan.ts)
export async function markLimit(db: DB, dec: Decision) {
  const bp = asBoardProposal(dec.proposal);
  if (bp?.limit) return;
  await db.update(decisions).set({ proposal: { ...(bp ?? { name: dec.title, prefix: "", lists: [], repo: null, reason: null }), limit: true } }).where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, dec.workspaceId)));
}

// Create board: the person is its creator, the repository is linked, the agent can work there (a limited board scope
// gets the new board), the board's activity says where it came from; then the outcome goes to the agent
export async function createFromProposal(tx: Tx, dec: Decision, by: { id: string; name: string }, agent: { id: string; name: string; boardScope: string[] | null }, v: { name: string; prefix: string; lists: string[]; visibility: "workspace" | "private"; repo: string | null; edited: boolean }, now: Date) {
  const { position } = await place(tx, siblings.boards(dec.workspaceId), null, {}, now);
  const [b] = await tx.insert(boards).values({ workspaceId: dec.workspaceId, name: v.name, prefix: v.prefix, color: "blue", visibility: v.visibility, createdBy: by.id, repo: v.repo, position, createdAt: now, updatedAt: now }).returning();
  if (!b) throw new Error("board insert returned nothing");
  if (v.visibility === "private") await tx.insert(boardMembers).values({ boardId: b.id, userId: by.id });
  const ps = generateNKeysBetween(null, null, v.lists.length);
  const made = await tx.insert(lists).values(v.lists.map((name, i) => ({ boardId: b.id, name, position: ps[i] as string, createdAt: now, updatedAt: now }))).returning({ id: lists.id, name: lists.name });
  // a mapped template's exact lists (the default, Simple flow, or Code review flow) keep its Agent workflow mapping, as New board does
  if (mappedTemplateOf(v.lists)) { b.workflow = inferWorkflow(made); await tx.update(boards).set({ workflow: b.workflow }).where(eq(boards.id, b.id)); }
  const lp = generateNKeysBetween(null, null, DEFAULT_LABELS.length);
  await tx.insert(labels).values(DEFAULT_LABELS.map(([name, color], i) => ({ boardId: b.id, name, color, position: lp[i] as string, createdAt: now })));
  if (agent.boardScope && agent.boardScope.length && !agent.boardScope.includes(b.id)) {
    await tx.update(agents).set({ boardScope: [...agent.boardScope, b.id], updatedAt: now }).where(and(eq(agents.id, agent.id), eq(agents.workspaceId, dec.workspaceId)));
    await emit(tx, { type: "agents", ws: dec.workspaceId, agent: agent.id });
  }
  await boardLog(tx, { board: b, user: by }, "board_created", { name: b.name, fromProposal: agent.name, agentId: agent.id, proposalId: dec.id, edited: v.edited }, null, now);
  // the session that proposed it works there now (SPEC §11d item 30, 1.2.0)
  if (dec.origin?.session_id) {
    const moved = await tx.update(agentSessions).set({ boardId: b.id, boardFrom: v.repo ? "repo" : "picked" }).where(and(eq(agentSessions.id, dec.origin.session_id), eq(agentSessions.workspaceId, dec.workspaceId), eq(agentSessions.agentId, agent.id))).returning({ id: agentSessions.id });
    if (moved.length) await emit(tx, { type: "agents", ws: dec.workspaceId, agent: agent.id });
  }
  await emit(tx, { type: "boards", ws: dec.workspaceId });
  const ok = await settle(tx, dec, { status: "resolved", answer: "created", by: by.id, edited: v.edited, board: { id: b.id, name: b.name, prefix: b.prefix, lists: v.lists, repo: v.repo, visibility: v.visibility } }, now);
  return ok ? b : null;
}
