// SPDX-License-Identifier: FSL-1.1-MIT
// Wakes from the Kumiban MCP stream: parse them, merge them, and say them in one short line built only from counts,
// kinds and ids (never text a person or agent wrote). At most one line per window (30 s), sent at the window's end.

export interface Wake { seq: number | null; count: number; kinds: string[]; decisionIds: string[]; cardIds: string[] }

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_KIND = /^[a-z][a-z_.]{0,39}$/;
const MAX_IDS = 10;

// event kinds the server sends (src/server/agent-inbox.ts AGENT_EVENT_TYPES, plus decision.resolved) -> words.
// 1.8.1: every kind has one (servers before 1.24.2 also send proposal.resolved, and the decision updates)
export const WORDS: Record<string, string> = {
  "decision.answered": "an answer to your question",
  "decision.commented": "a comment on your question",
  "decision.reopened": "a reopened question",
  "decision.reassigned": "a question passed to someone else",
  "decision.withdrawn": "a withdrawn question",
  "decision.handed": "a question handed over",
  "decision.resolved": "an outcome on a proposal",
  "proposal.resolved": "an outcome on a proposal",
  mention: "a mention",
  chat: "a chat message",
  "card.changed": "a change on your card",
  memory_updated: "a memory update",
};

const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && SAFE_ID.test(x)).slice(0, MAX_IDS) : []);
const one = (v: unknown) => (typeof v === "string" && SAFE_ID.test(v) ? [v] : []);

// a JSON-RPC message from the stream -> a wake, or null. Understands the coalesced wake
// (`notifications/message` data {event: "wake", seq, count, kinds, decision_ids?, card_ids?}) and, from servers before
// it, one `notifications/message` per event ({event: "<kind>", seq, decision_id?, card_id?}).
export function wakeOf(msg: unknown): Wake | null {
  if (!msg || typeof msg !== "object") return null;
  const m = msg as { method?: unknown; params?: unknown };
  if (m.method !== "notifications/message" || !m.params || typeof m.params !== "object") return null;
  const p = m.params as { data?: unknown; logger?: unknown };
  const d = (p.data && typeof p.data === "object" ? p.data : p) as Record<string, unknown>;
  const seq = typeof d.seq === "number" && Number.isFinite(d.seq) ? d.seq : null;
  if (d.event === "wake") {
    const kinds = Array.isArray(d.kinds) ? [...new Set(d.kinds.filter((k): k is string => typeof k === "string" && SAFE_KIND.test(k)))] : [];
    const count = typeof d.count === "number" && d.count >= 1 ? Math.min(Math.floor(d.count), 9999) : Math.max(1, kinds.length);
    return { seq, count, kinds, decisionIds: ids(d.decision_ids), cardIds: ids(d.card_ids) };
  }
  if (typeof d.event === "string" && Object.hasOwn(WORDS, d.event)) {
    return { seq, count: 1, kinds: [d.event], decisionIds: one(d.decision_id), cardIds: one(d.card_id) };
  }
  return null;
}

const union = (a: string[], b: string[], max: number) => [...new Set([...a, ...b])].slice(0, max);
export function merge(a: Wake, b: Wake): Wake {
  return {
    seq: a.seq === null ? b.seq : b.seq === null ? a.seq : Math.max(a.seq, b.seq),
    count: Math.min(a.count + b.count, 9999),
    kinds: union(a.kinds, b.kinds, 20),
    decisionIds: union(a.decisionIds, b.decisionIds, MAX_IDS),
    cardIds: union(a.cardIds, b.cardIds, MAX_IDS),
  };
}

// "2 new in Kumiban: an answer to your question, a chat message. Call read_messages."
export function wakeText(w: Wake) {
  const words = w.kinds.map((k) => WORDS[k] ?? "an update");
  const list = [...new Set(words)].join(", ") || "something new";
  const onlyMemory = w.kinds.length > 0 && w.kinds.every((k) => k === "memory_updated");
  const hint = onlyMemory ? "Re-read memory with list_memories." : w.kinds.includes("memory_updated") ? "Call read_messages, and re-read memory with list_memories." : "Call read_messages.";
  return `${w.count} new in Kumiban: ${list}. ${hint}`;
}

// channel meta: identifier keys, string values (channels reference, "Notification format")
export function wakeMeta(w: Wake): Record<string, string> {
  const m: Record<string, string> = { count: String(w.count) };
  if (w.kinds.length) m.kinds = w.kinds.join(",");
  if (w.seq !== null) m.seq = String(w.seq);
  if (w.decisionIds.length) m.decision_ids = w.decisionIds.join(",");
  if (w.cardIds.length) m.card_ids = w.cardIds.join(",");
  return m;
}

export interface Clock { now(): number; setTimeout(fn: () => void, ms: number): unknown; clearTimeout(t: unknown): void }
export const realClock: Clock = { now: () => Date.now(), setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

export const WINDOW_MS = 30e3;

// The first wake goes out at once; wakes within the next 30 s are held and go out as one at the end of the window.
export class Coalescer {
  private last = -Infinity;
  private pending: Wake | null = null;
  private timer: unknown = null;
  private readonly emit: (w: Wake) => void;
  private readonly clock: Clock;
  private readonly windowMs: number;
  constructor(emit: (w: Wake) => void, clock: Clock = realClock, windowMs = WINDOW_MS) {
    this.emit = emit; this.clock = clock; this.windowMs = windowMs;
  }
  add(w: Wake) {
    this.pending = this.pending ? merge(this.pending, w) : w;
    if (this.timer !== null) return;
    const wait = this.last + this.windowMs - this.clock.now();
    if (wait <= 0) this.flush();
    else this.timer = this.clock.setTimeout(() => { this.timer = null; this.flush(); }, wait);
  }
  private flush() {
    const w = this.pending;
    if (!w) return;
    this.pending = null;
    this.last = this.clock.now();
    this.emit(w);
  }
  stop() { if (this.timer !== null) this.clock.clearTimeout(this.timer); this.timer = null; this.pending = null; }
}
