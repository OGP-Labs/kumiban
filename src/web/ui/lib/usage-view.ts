// SPDX-License-Identifier: FSL-1.1-MIT
// Cost per card display helpers (SPEC §11o item 7, prototype screens/usage.js): number formats, the cost cell, one card's
// sessions as one row per agent, and the "This month" range. The sums come from the server; these only lay them out.
import type { CardUsageSession, UsageSums } from "../../integration/types.ts";

export const USAGE_NOTE = "Estimated from the model’s list price and the tokens the agent reported. Your provider’s bill may differ.";
export const USAGE_INCOMPLETE = "Some usage is from a model with no list price; it counts in tokens and not in the cost.";
export const USAGE_EMPTY = "No usage yet. Agents send it with report_usage after each turn; the Kumiban plugin does this for Claude Code.";
// the prototype's line also names time in Working, left out until the usage API has it (SPEC §11o item 7)
export const USAGE_UPSELL = "Cost per card is on Pro: tokens, tool calls and an estimated cost for every agent.";

export const fmtTok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
export const fmtUsd = (v: number) => `$${v < 10 ? v.toFixed(2) : Math.round(v).toLocaleString("en-US")}`;
export const tokens = (s: UsageSums) => `${fmtTok(s.input_tokens)} / ${fmtTok(s.output_tokens)} / ${fmtTok(s.cache_read_tokens)}`;

// the cost cell: "≈ $4.20", "≈ $4.20 + ?" when part of it has no list price, "No price" when none of it has one
export type CostCell = { kind: "cost"; text: string; partial: boolean } | { kind: "none" };
export function costCell(s: Pick<UsageSums, "estimated_cost_usd" | "cost_complete">): CostCell {
  if (s.estimated_cost_usd === null && !s.cost_complete) return { kind: "none" };
  return { kind: "cost", text: `≈ ${fmtUsd(s.estimated_cost_usd ?? 0)}`, partial: !s.cost_complete };
}
export const costLabel = (s: Pick<UsageSums, "cost_complete">) => (s.cost_complete ? "estimated" : "estimated, incomplete");

const ZERO: UsageSums = { input_tokens: 0, output_tokens: 0, cache_write_tokens: 0, cache_read_tokens: 0, tool_calls: 0, subagents: 0, sessions: 0, models: [], estimated_cost_usd: null, cost_complete: true };
export function addSums(a: UsageSums, b: UsageSums): UsageSums {
  return {
    input_tokens: a.input_tokens + b.input_tokens, output_tokens: a.output_tokens + b.output_tokens, cache_write_tokens: a.cache_write_tokens + b.cache_write_tokens,
    cache_read_tokens: a.cache_read_tokens + b.cache_read_tokens, tool_calls: a.tool_calls + b.tool_calls, subagents: a.subagents + b.subagents, sessions: a.sessions + b.sessions,
    models: [...new Set([...a.models, ...b.models])].sort(),
    estimated_cost_usd: a.estimated_cost_usd === null && b.estimated_cost_usd === null ? null : (a.estimated_cost_usd ?? 0) + (b.estimated_cost_usd ?? 0),
    cost_complete: a.cost_complete && b.cost_complete,
  };
}
export const sumAll = (rows: UsageSums[]) => rows.reduce(addSums, ZERO);

// one card's usage arrives by session; the card dialog shows one row per agent, in the order the agents first reported
export function byAgent(sessions: CardUsageSession[]): { agent: { id: string; name: string }; sums: UsageSums }[] {
  const out = new Map<string, { agent: { id: string; name: string }; sums: UsageSums }>();
  for (const s of sessions) {
    const cur = out.get(s.agent.id);
    out.set(s.agent.id, { agent: s.agent, sums: cur ? addSums(cur.sums, s) : addSums(ZERO, s) });
  }
  return [...out.values()];
}

// "This month": the first of this month (UTC) to today; "Last 30 days" is the server's default range
export function monthRange(now: Date): { from: string; to: string } {
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  return { from: ymd(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))), to: ymd(now) };
}

// "Cursor, Codex haven’t sent usage; their cards show no cost." (prototype usageView)
export function noUsageLine(names: string[]): string {
  if (!names.length) return "";
  return names.length === 1 ? `${names[0]} hasn’t sent usage; its cards show no cost.` : `${names.join(", ")} haven’t sent usage; their cards show no cost.`;
}
