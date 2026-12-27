// SPDX-License-Identifier: FSL-1.1-MIT
// 1.24.0 (SPEC §6.2g): agent usage and cost per card, on hosted Pro only.
// - report_usage: a client sends the running totals of one conversation (`run`) per model. Kumiban stores the change
//   since that conversation's last report (per agent: a conversation whose client reconnected on a new session isn't
//   counted again; without run, one per session), one row per model, against the card the session holds now
//   (set_working). Sending the same totals again stores nothing, so a client may repeat a report safely.
// - Without billing (self-hosted) or on Free the call succeeds and nothing is stored.
// - People read it by card, board or agent, and one card by session: owners and admins see every agent's usage,
//   members their own agents', guests none. Card and board rows only cover boards the viewer can see.
import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Deps } from "./http.ts";
import type { Role } from "./db/schema.ts";
import { agentSessions, agentUsage, agents, boards, cards, sessionCards } from "./db/schema.ts";
import { planOf } from "./billing.ts";
import { estimateCost } from "./usage-prices.ts";
import { AgentError } from "./agents/core.ts";
import type { Ag } from "./agents/core.ts";

export const USAGE_MODELS_MAX = 20;
export const TOKENS_MAX = 1e12;

export interface ModelTotals { model: string; input_tokens?: number; output_tokens?: number; cache_write_tokens?: number; cache_write_1h_tokens?: number; cache_read_tokens?: number }
export interface UsageReport { run?: string; models: ModelTotals[]; tool_calls?: number; subagents?: number; effort?: string | null }

type Totals = { input: number; output: number; cacheWrite: number; cacheWrite1h: number; cacheRead: number };
const ZERO: Totals = { input: 0, output: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0 };
const n = (v: unknown) => Number(v ?? 0) || 0;

// why nothing was kept, or null when this workspace keeps usage (Pro, or exempt from billing)
export async function usageOff(d: Pick<Deps, "db" | "env">, workspaceId: string): Promise<"no_billing" | "free" | null> {
  const p = await planOf(d, workspaceId);
  return !p ? "no_billing" : p.plan === "pro" ? null : "free";
}

export async function reportUsage(ag: Ag, x: UsageReport) {
  const d = ag.d, a = ag.agent;
  const off = await usageOff(d, a.workspaceId);
  if (off) return { ok: true, stored: false, reason: off === "free" ? "Usage is kept on the Pro plan; this workspace is on Free. Nothing was stored." : "This Kumiban doesn't keep usage. Nothing was stored." };
  const s = ag.session;
  if (!s) throw new AgentError(400, "Call hello first: usage is kept per session.");
  const run = (x.run ?? "").trim() || `session:${s.id}`;
  const effort = x.effort?.trim() || null;
  // the reported totals, one entry per model (a model named twice is added up)
  const want = new Map<string, Totals>();
  for (const m of x.models) {
    const model = m.model.trim();
    if (!model) continue;
    const t = want.get(model) ?? { ...ZERO };
    t.input += n(m.input_tokens); t.output += n(m.output_tokens); t.cacheWrite += n(m.cache_write_tokens); t.cacheWrite1h += n(m.cache_write_1h_tokens); t.cacheRead += n(m.cache_read_tokens);
    want.set(model, t);
  }
  if (!want.size) throw new AgentError(400, "models needs at least one model with a name.");
  // the card this session works on now (the one it named last when it holds several)
  const [held] = await d.db.select({ cardId: sessionCards.cardId, boardId: cards.boardId, number: cards.number, prefix: boards.prefix }).from(sessionCards)
    .innerJoin(cards, eq(cards.id, sessionCards.cardId)).innerJoin(boards, eq(boards.id, cards.boardId))
    .where(and(eq(sessionCards.sessionId, s.id), eq(sessionCards.workspaceId, a.workspaceId))).orderBy(desc(sql`coalesce(${sessionCards.setAt}, ${sessionCards.since})`)).limit(1);
  const now = d.now();
  const out = await d.db.transaction(async (tx) => {
    // one report at a time per agent and conversation, so two at once can't both store the same change
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`usage:${a.id}:${run}`}))`);
    const prev = await tx.select({
      model: agentUsage.model, input: sql<string>`sum(${agentUsage.inputTokens})`, output: sql<string>`sum(${agentUsage.outputTokens})`,
      cacheWrite: sql<string>`sum(${agentUsage.cacheWriteTokens})`, cacheWrite1h: sql<string>`sum(${agentUsage.cacheWrite1hTokens})`, cacheRead: sql<string>`sum(${agentUsage.cacheReadTokens})`,
      tools: sql<string>`sum(${agentUsage.toolCalls})`, subs: sql<string>`sum(${agentUsage.subagents})`,
    }).from(agentUsage).where(and(eq(agentUsage.agentId, a.id), eq(agentUsage.run, run))).groupBy(agentUsage.model);
    const had = new Map(prev.map((r) => [r.model, r]));
    // a total that went down (a client that restarted its count) stores nothing until it passes the stored one
    const up = (now: number, was: unknown) => Math.max(0, now - n(was));
    const tools = up(n(x.tool_calls), prev.reduce((t, r) => t + n(r.tools), 0));
    const subs = up(n(x.subagents), prev.reduce((t, r) => t + n(r.subs), 0));
    const rows: (typeof agentUsage.$inferInsert)[] = [];
    for (const [model, t] of want) {
      const p = had.get(model);
      const dt: Totals = { input: up(t.input, p?.input), output: up(t.output, p?.output), cacheWrite: up(t.cacheWrite, p?.cacheWrite), cacheWrite1h: up(t.cacheWrite1h, p?.cacheWrite1h), cacheRead: up(t.cacheRead, p?.cacheRead) };
      if (!dt.input && !dt.output && !dt.cacheWrite && !dt.cacheWrite1h && !dt.cacheRead) continue;
      rows.push(rowOf(model, dt));
    }
    // tool calls and subagents are per conversation, not per model: they ride on the first row
    if ((tools || subs) && !rows.length) rows.push(rowOf([...want.keys()][0]!, ZERO));
    if (rows[0]) { rows[0].toolCalls = tools; rows[0].subagents = subs; }
    if (rows.length) await tx.insert(agentUsage).values(rows);
    return rows;
  });
  function rowOf(model: string, t: Totals): typeof agentUsage.$inferInsert {
    return { workspaceId: a.workspaceId, agentId: a.id, sessionId: s!.id, run, cardId: held?.cardId ?? null, boardId: held?.boardId ?? null, model, effort,
      inputTokens: t.input, outputTokens: t.output, cacheWriteTokens: t.cacheWrite, cacheWrite1hTokens: Math.min(t.cacheWrite1h, t.cacheWrite), cacheReadTokens: t.cacheRead,
      toolCalls: 0, subagents: 0, costUsd: estimateCost(model, t), createdAt: now };
  }
  const priced = out.filter((r) => r.costUsd !== null);
  return {
    ok: true, stored: out.length > 0, card_id: held ? `${held.prefix}-${held.number}` : null,
    ...(out.length ? { estimated_cost_usd: priced.length ? round(priced.reduce((t, r) => t + (r.costUsd ?? 0), 0)) : null } : { reason: "Nothing new since your last report." }),
  };
}
const round = (x: number) => Math.round(x * 1e6) / 1e6;

/* ---------- reading it (people) ---------- */

export type UsageBy = "card" | "board" | "agent";
export interface Viewer { userId: string; role: Role; workspaceId: string }
export interface Range { from: Date; to: Date }

// the sums every view shows; cost_usd adds up the priced rows, unpriced_models says some rows had no list price
const SUMS = {
  input_tokens: sql<string>`coalesce(sum(${agentUsage.inputTokens}), 0)`,
  output_tokens: sql<string>`coalesce(sum(${agentUsage.outputTokens}), 0)`,
  cache_write_tokens: sql<string>`coalesce(sum(${agentUsage.cacheWriteTokens}), 0)`,
  cache_read_tokens: sql<string>`coalesce(sum(${agentUsage.cacheReadTokens}), 0)`,
  tool_calls: sql<string>`coalesce(sum(${agentUsage.toolCalls}), 0)`,
  subagents: sql<string>`coalesce(sum(${agentUsage.subagents}), 0)`,
  cost: sql<number | null>`sum(${agentUsage.costUsd})`,
  unpriced: sql<string>`count(*) filter (where ${agentUsage.costUsd} is null and (${agentUsage.inputTokens} + ${agentUsage.outputTokens} + ${agentUsage.cacheWriteTokens} + ${agentUsage.cacheReadTokens}) > 0)`,
  sessions: sql<string>`count(distinct ${agentUsage.sessionId})`,
  models: sql<string[]>`array_agg(distinct ${agentUsage.model})`,
};
type SumRow = { [K in keyof typeof SUMS]: unknown };
export function sumsOut(r: SumRow) {
  const cost = r.cost === null || r.cost === undefined ? null : round(Number(r.cost));
  return {
    input_tokens: n(r.input_tokens), output_tokens: n(r.output_tokens), cache_write_tokens: n(r.cache_write_tokens), cache_read_tokens: n(r.cache_read_tokens),
    tool_calls: n(r.tool_calls), subagents: n(r.subagents), sessions: n(r.sessions), models: ((r.models as (string | null)[] | null) ?? []).filter((m): m is string => !!m).sort(),
    estimated_cost_usd: cost, cost_complete: n(r.unpriced) === 0,
  };
}

// whose usage the viewer sees: every agent (owner, admin), their own agents (member), nobody (guest: null)
export function agentScope(v: Viewer): SQL | null | undefined {
  if (v.role === "owner" || v.role === "admin") return undefined;
  if (v.role === "member") return sql`${agentUsage.agentId} in (select ${agents.id} from ${agents} where ${agents.ownerId} = ${v.userId} and ${agents.workspaceId} = ${v.workspaceId})`;
  return null;
}

export async function usageBy(db: Deps["db"], v: Viewer, by: UsageBy, range: Range, seen: string[], o: { boardId?: string } = {}) {
  const scope = agentScope(v);
  if (scope === null) return [];
  const base = [eq(agentUsage.workspaceId, v.workspaceId), gte(agentUsage.createdAt, range.from), lt(agentUsage.createdAt, range.to), scope];
  if (by === "agent") {
    const rows = await db.select({ id: agents.id, name: agents.name, ...SUMS }).from(agentUsage).innerJoin(agents, eq(agents.id, agentUsage.agentId))
      .where(and(...base)).groupBy(agents.id, agents.name).orderBy(sql`sum(${agentUsage.costUsd}) desc nulls last`, agents.name);
    return rows.map((r) => ({ agent: { id: r.id, name: r.name }, ...sumsOut(r) }));
  }
  const boardsSeen = o.boardId ? seen.filter((b) => b === o.boardId) : seen;
  if (!boardsSeen.length) return [];
  if (by === "board") {
    const rows = await db.select({ id: boards.id, name: boards.name, prefix: boards.prefix, ...SUMS }).from(agentUsage).innerJoin(boards, eq(boards.id, agentUsage.boardId))
      .where(and(...base, inArray(agentUsage.boardId, boardsSeen))).groupBy(boards.id, boards.name, boards.prefix).orderBy(sql`sum(${agentUsage.costUsd}) desc nulls last`, boards.name);
    return rows.map((r) => ({ board: { id: r.id, name: r.name, prefix: r.prefix }, ...sumsOut(r) }));
  }
  // by card: the card's board now must be one the viewer sees (a card moved since keeps its usage)
  const rows = await db.select({ id: cards.id, number: cards.number, title: cards.title, boardId: cards.boardId, prefix: boards.prefix, ...SUMS }).from(agentUsage)
    .innerJoin(cards, eq(cards.id, agentUsage.cardId)).innerJoin(boards, eq(boards.id, cards.boardId))
    .where(and(...base, inArray(cards.boardId, boardsSeen), sql`${cards.deletedAt} is null`)).groupBy(cards.id, cards.number, cards.title, cards.boardId, boards.prefix)
    .orderBy(sql`sum(${agentUsage.costUsd}) desc nulls last`, cards.number).limit(500);
  return rows.map((r) => ({ card: { id: r.id, ref: `${r.prefix}-${r.number}`, title: r.title, boardId: r.boardId }, ...sumsOut(r) }));
}

// one card's usage, by session (the viewer can already see the card)
export async function cardUsage(db: Deps["db"], v: Viewer, cardId: string) {
  const scope = agentScope(v);
  if (scope === null) return { sessions: [], totals: sumsOut({ ...emptySums }) };
  const where = and(eq(agentUsage.workspaceId, v.workspaceId), eq(agentUsage.cardId, cardId), scope);
  const rows = await db.select({ sessionId: agentUsage.sessionId, agentId: agents.id, agent: agents.name, repo: agentSessions.repo, branch: agentSessions.branch, startedAt: agentSessions.startedAt,
    first: sql<string>`min(${agentUsage.createdAt})`, last: sql<string>`max(${agentUsage.createdAt})`, effort: sql<string | null>`max(${agentUsage.effort})`, ...SUMS })
    .from(agentUsage).innerJoin(agents, eq(agents.id, agentUsage.agentId)).leftJoin(agentSessions, eq(agentSessions.id, agentUsage.sessionId))
    .where(where).groupBy(agentUsage.sessionId, agents.id, agents.name, agentSessions.repo, agentSessions.branch, agentSessions.startedAt).orderBy(sql`min(${agentUsage.createdAt})`).limit(200);
  const [tot] = await db.select(SUMS).from(agentUsage).where(where);
  return {
    sessions: rows.map((r) => ({ session: r.sessionId ? { id: r.sessionId, repo: r.repo, branch: r.branch, started_at: r.startedAt?.toISOString() ?? null } : null, agent: { id: r.agentId, name: r.agent }, effort: r.effort, first_report_at: new Date(r.first).toISOString(), last_report_at: new Date(r.last).toISOString(), ...sumsOut(r) })),
    totals: sumsOut(tot ?? emptySums),
  };
}
const emptySums: SumRow = { input_tokens: 0, output_tokens: 0, cache_write_tokens: 0, cache_read_tokens: 0, tool_calls: 0, subagents: 0, cost: null, unpriced: 0, sessions: 0, models: [] };
