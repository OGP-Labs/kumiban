// SPDX-License-Identifier: FSL-1.1-MIT
// Shared agent memory (v1.3.0; SPEC §6.2d, §11e item 25): short entries (a type, a title and a why) for the whole
// workspace or one board, handed to every agent in hello. Agents read them (list_memories, get_memory) and propose new
// ones (propose_memory); only people write them: directly with editMemory (§3.1), or by approving a proposal. Nothing
// here ever copies card, comment or chat text into memory. Every change is one audit_log row; board entries also
// write a board activity event.
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "./db/index.ts";
import type { MemoryProposal, MemoryScope, MemoryType } from "./db/schema.ts";
import { MEMORY_TYPES, auditLog, boards, decisions, dmMessages, memories } from "./db/schema.ts";
type Board = typeof boards.$inferSelect;
import type { Ag } from "./agents/core.ts";
import { AgentError, boardRef, boardsFor, notPaused } from "./agents/core.ts";
import { publish } from "./events.ts";
import type { Decision } from "./decisions.ts";
import { emit } from "./live.ts";
import { log as boardLog } from "./routes/boards.ts";
import { OWNER_OR_ADMIN, PROPOSAL_DAYS, expiresAt, memoryProposalRights, settle, sweepProposals } from "./proposals.ts";
import { UUID_RE as UUID } from "../shared/ids.ts";
import { TITLE_MAX, WHY_MAX } from "../shared/memory.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Memory = typeof memories.$inferSelect;
export const MEMORY_BUDGET = 4000; // characters of memory in hello (decided 2026-12-11)
export { TITLE_MAX, WHY_MAX };
export const PENDING_MAX = 5; // open memory proposals per agent
export const TYPE_LABEL: Record<MemoryType, string> = { rule: "Rule", convention: "Convention", lesson: "Lesson", feedback: "Feedback", fact: "Fact", preference: "Preference" };
// SPEC §11g item 10: Rule, Convention, Lesson, Feedback, Fact, Preference
const ORDER = Object.fromEntries(MEMORY_TYPES.map((t, i) => [t, i])) as Record<MemoryType, number>;

// input: the type is stored lower-case; "Rule" and "rule" both work
export const memoryType = z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(MEMORY_TYPES));
const oneLine = (max: number, msg?: string) => z.string().transform((v) => v.replace(/\s+/g, " ").trim()).pipe(msg ? z.string().min(1, msg).max(max) : z.string().max(max));
export const memoryTitle = oneLine(TITLE_MAX, "Give it a title.");
export const memoryWhy = z.string().transform((v) => v.trim()).pipe(z.string().max(WHY_MAX));
export const memoryIn = z.object({ title: memoryTitle, type: memoryType, why: memoryWhy.optional(), scope: z.enum(["workspace", "board"]), boardId: z.string().uuid().nullable().optional() });
export const memoryPatch = z.object({ title: memoryTitle.optional(), type: memoryType.optional(), why: memoryWhy.optional(), on: z.boolean().optional(), scope: z.enum(["workspace", "board"]).optional(), boardId: z.string().uuid().nullable().optional() });

/* ---------- the budget in hello (pure) ---------- */
export const entryCost = (e: { title: string; why: string; type: string }) => e.title.length + e.why.length + e.type.length + 8;
// workspace entries first, then the board's; rules first within each, then oldest first. Stops at the first entry that
// doesn't fit, so a lower-priority entry never jumps ahead of a higher one.
export function budgetMemories<T extends { scope: MemoryScope; type: MemoryType; title: string; why: string; createdAt: Date }>(rows: T[], budget = MEMORY_BUDGET) {
  const sorted = [...rows].sort((a, b) => (a.scope === b.scope ? 0 : a.scope === "workspace" ? -1 : 1) || ORDER[a.type] - ORDER[b.type] || a.createdAt.getTime() - b.createdAt.getTime());
  const entries: T[] = [];
  let used = 0;
  for (const r of sorted) {
    const cost = entryCost(r);
    if (used + cost > budget) return { entries, truncated: true };
    used += cost;
    entries.push(r);
  }
  return { entries, truncated: false };
}

/* ---------- the agent's side ---------- */
const agentEntry = (m: Memory, prefix: Map<string, string>) => ({ id: m.id, scope: m.scope, board: m.boardId ? prefix.get(m.boardId) ?? null : null, type: m.type, title: m.title, why: m.why });
export const MEMORY_NOTE = "Kumiban memory is your team's process and product knowledge, shared by every agent here; your repository's CLAUDE.md or AGENTS.md stays the place for code rules.";

// hello: the entries that are on for the workspace and this session's board, within the budget
export async function memoriesFor(ag: Pick<Ag, "d" | "agent">, b: Pick<Board, "id" | "prefix"> | null) {
  const a = ag.agent;
  const rows = await ag.d.db.select().from(memories).where(and(eq(memories.workspaceId, a.workspaceId), eq(memories.on, true),
    b ? or(eq(memories.scope, "workspace"), and(eq(memories.scope, "board"), eq(memories.boardId, b.id))) : eq(memories.scope, "workspace")))
    // the budget's order (workspace first, then type, then oldest), in SQL so the cap keeps the entries that count most
    .orderBy(sql`case when ${memories.scope} = 'workspace' then 0 else 1 end`, sql`array_position(${sql.raw(`array[${MEMORY_TYPES.map((t) => `'${t}'`).join(",")}]`)}, ${memories.type}::text)`, asc(memories.createdAt)).limit(500);
  const { entries, truncated } = budgetMemories(rows);
  const prefix = new Map(b ? [[b.id, b.prefix]] : []);
  return { entries: entries.map((m) => agentEntry(m, prefix)), truncated, note: truncated ? `More entries than fit in ${MEMORY_BUDGET} characters: call list_memories for all of them. ${MEMORY_NOTE}` : MEMORY_NOTE };
}

// list_memories {board_id?}: every entry that is on for the workspace and the boards this agent sees (or one board)
export async function listMemories(ag: Ag, x: { board_id?: unknown }) {
  const a = ag.agent;
  const bs = x.board_id ? [await boardRef(ag, x.board_id)] : await boardsFor(ag);
  const ids = bs.map((b) => b.id);
  const rows = await ag.d.db.select().from(memories).where(and(eq(memories.workspaceId, a.workspaceId), eq(memories.on, true),
    or(x.board_id ? undefined : eq(memories.scope, "workspace"), ids.length ? and(eq(memories.scope, "board"), inArray(memories.boardId, ids)) : undefined)))
    .orderBy(asc(memories.createdAt)).limit(1000);
  const prefix = new Map(bs.map((b) => [b.id, b.prefix]));
  const sorted = budgetMemories(rows, Number.POSITIVE_INFINITY).entries;
  return { memories: sorted.map((m) => ({ ...agentEntry(m, prefix), updated_at: m.updatedAt.toISOString() })), note: MEMORY_NOTE };
}

// get_memory {memory_id}: one entry, if it is on and on a scope this agent sees
export async function getMemory(ag: Ag, x: { memory_id?: unknown }) {
  const r = String(x.memory_id ?? "").trim(), gone = () => new AgentError(404, `Memory ${r} not found or not visible to this agent.`);
  if (!UUID.test(r)) throw gone();
  const [m] = await ag.d.db.select().from(memories).where(and(eq(memories.id, r.toLowerCase()), eq(memories.workspaceId, ag.agent.workspaceId), eq(memories.on, true)));
  if (!m) throw gone();
  const prefix = new Map<string, string>();
  if (m.boardId) {
    const [b] = await boardsFor(ag, { ids: [m.boardId] });
    if (!b) throw gone();
    prefix.set(b.id, b.prefix);
  }
  return { ...agentEntry(m, prefix), updated_at: m.updatedAt.toISOString() };
}

// propose_memory {title, type, why?, scope?, board_id?}: a memory proposal in the owner's main chat (never a session thread)
export async function proposeMemory(ag: Ag, x: Record<string, unknown>) {
  notPaused(ag);
  const d = ag.d, db = d.db, a = ag.agent, now = d.now();
  const v = z.object({ title: memoryTitle, type: memoryType, why: memoryWhy.optional() }).safeParse(x);
  if (!v.success) { const i = v.error.issues[0]; throw new AgentError(400, `${i?.path.join(".") || "input"}: ${i?.message ?? "invalid"}`); }
  const scope: MemoryScope = x.scope === "board" || x.scope === "workspace" ? x.scope : x.board_id ? "board" : "workspace";
  if (scope === "workspace" && x.board_id) throw new AgentError(400, "board_id is only for scope board.");
  const b = scope === "board" ? await boardRef(ag, x.board_id ?? ag.session?.boardId ?? "") : null;
  await sweepProposals(d, now, { agentId: a.id });
  const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(decisions).where(and(eq(decisions.workspaceId, a.workspaceId), eq(decisions.kind, "memory"), eq(decisions.fromId, a.id), eq(decisions.status, "open")));
  if ((n?.n ?? 0) >= PENDING_MAX) throw new AgentError(409, `conflict: you already have ${PENDING_MAX} memory proposals waiting on ${ag.owner.name}. Wait for answers with get_decision before proposing more.`);
  const proposal: MemoryProposal = { title: v.data.title, type: v.data.type, why: v.data.why ?? "", scope, boardId: b?.id ?? null };
  const dec = await db.transaction(async (tx) => {
    // board_id stays null: the scope board is in the proposal, so it never shows in Decisions, counts or exports
    const [dec] = await tx.insert(decisions).values({ workspaceId: a.workspaceId, kind: "memory", boardId: null, cardId: null, fromType: "agent", fromId: a.id, toId: a.ownerId, title: proposal.title, context: proposal.why, proposal,
      origin: ag.session ? { session_id: ag.session.id, repo: ag.session.repo, branch: ag.session.branch } : null, lastActivityAt: now, createdAt: now, updatedAt: now }).returning();
    if (!dec) throw new Error("memory proposal insert returned nothing");
    // the card in the owner's main chat with this agent (thread_session_id null), and the bell; no email or Slack
    await tx.insert(dmMessages).values({ workspaceId: a.workspaceId, agentId: a.id, userId: a.ownerId, sender: "agent", body: `Proposed a memory entry: ${proposal.title}`, decisionId: dec.id, fromSessionId: ag.session?.id ?? null, threadSessionId: null, createdAt: now });
    // the bell, the chat and the Memory tab's pending list (src/server/events.ts "proposal.created")
    await publish(tx, { type: "proposal.created", ws: a.workspaceId, actor: { type: "agent", id: a.id }, decisionId: dec.id, now });
    return dec;
  });
  const r = await memoryProposalRights(db, dec, { userId: a.ownerId, role: ag.owner.role });
  return {
    status: "pending", proposal_id: dec.id, expires_at: expiresAt(dec).toISOString(),
    note: `${r.canAdd ? `${ag.owner.name} decides` : `${OWNER_OR_ADMIN}; ${ag.owner.name} sees it`} in Kumiban (it expires after ${PROPOSAL_DAYS} days). Carry on with your work; pick the answer up with get_decision {decision_id: "${dec.id}"} or read_messages. Don't act as if it were added until it is.`,
  };
}

/* ---------- the person's side (src/server/routes/memory.ts, src/server/routes/proposals.ts) ---------- */
export type MemoryAction = "memory.created" | "memory.edited" | "memory.turned_on" | "memory.turned_off" | "memory.deleted";
type Actor = { id: string };
// one audit row per change, and a board activity event for board entries
export async function recordMemory(tx: Tx, m: Pick<Memory, "id" | "workspaceId" | "title" | "scope">, board: Board | null, by: Actor, action: MemoryAction, now: Date) {
  await tx.insert(auditLog).values({ workspaceId: m.workspaceId, actorType: "user", actorId: by.id, action, target: m.id, createdAt: now });
  if (board) await boardLog(tx, { board, user: by }, `memory_${action.slice("memory.".length)}`, { title: m.title, memoryId: m.id }, null, now);
  await emit(tx, { type: "agents", ws: m.workspaceId });
}

// memory_updated to the agents told about this entry (1.3.2): where it was (before) and where it is now; an entry that
// is off before and after changes nothing agents see
type Where = Pick<Memory, "scope" | "boardId" | "on">;
export async function syncMemory(tx: Tx, m: Pick<Memory, "id" | "workspaceId">, before: Where | null, after: Where | null, by: Actor, now: Date) {
  const scopes = [before, after].filter((w): w is Where => !!w && w.on).map((w) => (w.scope === "workspace" ? null : w.boardId));
  if (scopes.length) await publish(tx, { type: "memory.updated", ws: m.workspaceId, actor: { type: "user", id: by.id }, memoryId: m.id, payload: { scopes: [...new Set(scopes)] }, now });
}

export interface MemoryFields { title: string; type: MemoryType; why: string; scope: MemoryScope; boardId: string | null }
export async function insertMemory(tx: Tx, ws: string, f: MemoryFields, board: Board | null, by: Actor, author: { type: "user" | "agent"; id: string | null }, proposalId: string | null, now: Date) {
  const [m] = await tx.insert(memories).values({ workspaceId: ws, scope: f.scope, boardId: f.scope === "board" ? f.boardId : null, title: f.title, type: f.type, why: f.why, on: true,
    authorType: author.type, authorId: author.id, addedById: by.id, proposalId, updatedById: by.id, createdAt: now, updatedAt: now }).returning();
  if (!m) throw new Error("memory insert returned nothing");
  await recordMemory(tx, m, board, by, "memory.created", now);
  await syncMemory(tx, m, null, m, by, now);
  return m;
}

// Add to memory (as proposed, or after Edit first): the entry, then the outcome to the agent; null if already answered
export async function addFromProposal(tx: Tx, dec: Decision, f: MemoryFields, board: Board | null, by: Actor, edited: boolean, now: Date) {
  const m = await insertMemory(tx, dec.workspaceId, f, board, by, { type: "agent", id: dec.fromId }, dec.id, now);
  const ok = await settle(tx, dec, { status: "resolved", answer: "added", by: by.id, memoryId: m.id, edited, entry: { title: f.title, type: f.type, why: f.why, scope: f.scope, boardId: f.boardId } }, now);
  if (!ok) throw new AgentError(409, "This proposal was already answered."); // rolls the entry back
  return m;
}

export const memoryOpen = (ws: string) => and(eq(decisions.workspaceId, ws), eq(decisions.kind, "memory"), eq(decisions.status, "open"), isNull(decisions.boardId));
