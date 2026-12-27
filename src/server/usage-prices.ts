// SPDX-License-Identifier: FSL-1.1-MIT
// 1.24.0 (SPEC §6.2g): list prices for the cost estimate on agent usage reports. USD per million tokens: input, a
// 5-minute cache write, a 1-hour cache write, a cache read, output. Taken from the Claude API pricing page
// (platform.claude.com/docs/en/about-claude/pricing), checked 2026-12-27. The estimate uses the standard global price:
// no Batch discount, no US-only data residency (x1.1), no fast mode, and Haiku 5.5 at its up-to-100k-token prompt tier.
// A model not listed here gets no cost (null); its tokens are still stored.
export interface Price { input: number; write5m: number; write1h: number; read: number; output: number }
const p = (input: number, write5m: number, write1h: number, read: number, output: number): Price => ({ input, write5m, write1h, read, output });

export const PRICES: Readonly<Record<string, Price>> = {
  "claude-fable-5-2": p(8, 10, 16, 0.2, 40),
  "claude-mythos-5-2": p(8, 10, 16, 0.2, 40),
  "claude-fable-5-1": p(10, 12.5, 20, 0.25, 50),
  "claude-mythos-5-1": p(10, 12.5, 20, 0.25, 50),
  "claude-fable-5": p(10, 12.5, 20, 1, 50),
  "claude-mythos-5": p(10, 12.5, 20, 1, 50),
  "claude-opus-5-6": p(4, 5, 8, 0.2, 20),
  "claude-opus-5-5": p(4, 5, 8, 0.2, 20),
  "claude-opus-5": p(5, 6.25, 10, 0.5, 25),
  "claude-opus-4-8": p(5, 6.25, 10, 0.5, 25),
  "claude-opus-4-7": p(5, 6.25, 10, 0.5, 25),
  "claude-opus-4-6": p(5, 6.25, 10, 0.5, 25),
  "claude-opus-4-5": p(5, 6.25, 10, 0.5, 25),
  "claude-opus-4-1": p(15, 18.75, 30, 1.5, 75),
  "claude-opus-4": p(15, 18.75, 30, 1.5, 75),
  "claude-sonnet-5-6": p(2, 2.5, 4, 0.1, 10),
  "claude-sonnet-5-5": p(2, 2.5, 4, 0.1, 10),
  "claude-sonnet-5": p(2, 2.5, 4, 0.2, 10),
  "claude-sonnet-4-6": p(3, 3.75, 6, 0.3, 15),
  "claude-sonnet-4-5": p(3, 3.75, 6, 0.3, 15),
  "claude-sonnet-4": p(3, 3.75, 6, 0.3, 15),
  "claude-haiku-5-5": p(0.1, 0.125, 0.2, 0.01, 0.5),
  "claude-haiku-4-5": p(1, 1.25, 2, 0.1, 5),
};

// the table's key for a model id as clients report it: lower case, without a provider prefix ("us.anthropic."), a
// context tag ("[1m]"), a snapshot date ("-20251101", "@20251101") or a version suffix ("-v1:0")
export function priceKey(model: string): string {
  let m = model.trim().toLowerCase().replace(/\[[^\]]*\]$/, "");
  const at = m.indexOf("claude-");
  if (at > 0) m = m.slice(at);
  return m.replace(/(-v\d+(:\d+)?)$/, "").replace(/[@-]\d{8}$/, "");
}
export const priceOf = (model: string): Price | null => PRICES[priceKey(model)] ?? null;

export interface Tokens { input: number; output: number; cacheWrite: number; cacheWrite1h: number; cacheRead: number }
// USD for these tokens at the model's list price, or null for a model without one. cacheWrite counts every cache
// write; cacheWrite1h is the part of it written for an hour (priced higher).
export function estimateCost(model: string, t: Tokens): number | null {
  const pr = priceOf(model);
  if (!pr) return null;
  const h1 = Math.min(t.cacheWrite1h, t.cacheWrite);
  const usd = (t.input * pr.input + (t.cacheWrite - h1) * pr.write5m + h1 * pr.write1h + t.cacheRead * pr.read + t.output * pr.output) / 1e6;
  return Math.round(usd * 1e6) / 1e6;
}
