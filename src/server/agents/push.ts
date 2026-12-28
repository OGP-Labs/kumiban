// SPDX-License-Identifier: FSL-1.1-MIT
// Waking agents less (1.5.0, SPEC §6.3 "Real-time delivery"). An agent's open MCP stream and its callback URL are woken
// at most once per window: the first event goes at once, events within the window after it are held and go as ONE
// wake at its end (trailing edge) with the latest seq. card.changed alone never wakes; it rides along with the next
// wake. Ids only, never content. Pure (no database), so the window runs on a fake clock in tests.
// Also the per-process push counters, logged every 10 minutes when anything changed (no endpoint, no UI).

export const WAKE_WINDOW_MS = 30e3;
// events that wake on their own; card.changed waits for one of these
export const QUIET_KINDS = new Set(["card.changed"]);

export interface WakeEvent { seq?: number | null; event: string; decision?: string | null; card?: string | null }
export interface Wake { event: "wake"; seq: number | null; count: number; kinds: string[]; decision_ids?: string[]; card_ids?: string[]; hint: string }

// one wake from the held events: the latest seq, how many, which kinds, and the ids (each once)
export function wakeOf(evs: WakeEvent[]): Wake {
  const seqs = evs.map((e) => e.seq).filter((x): x is number => typeof x === "number");
  const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
  const kinds = uniq(evs.map((e) => e.event)), decisions = uniq(evs.map((e) => e.decision)), cards = uniq(evs.map((e) => e.card));
  const hint = kinds.includes("memory_updated") ? "Call read_messages; re-read memory with list_memories." : kinds.length === 1 && kinds[0] === "decision.resolved" ? "Call get_decision with these decision_ids." : "Call read_messages.";
  return { event: "wake", seq: seqs.length ? Math.max(...seqs) : null, count: evs.length, kinds, ...(decisions.length ? { decision_ids: decisions } : {}), ...(cards.length ? { card_ids: cards } : {}), hint };
}

// 1.21.3 (SPEC §6.3 "Real-time delivery"): the kinds a session's inbox (sessionInbox) can show. A stream of a session
// is woken for one of these only when that session's inbox really has something, and the wake names what it has, so
// a chat message taken by (or waiting for) another session wakes nothing here and "an answer to your question" means
// one is waiting. 1.24.2: the other kinds are checked too (decisions.ts shownEvents), so no kind wakes a session for
// something its read_messages doesn't show.
export const CHECKED_KINDS = new Set(["chat", "decision.answered", "decision.commented", "mention"]);
// 1.24.2: every kind a wake's `kinds` can carry (proposal.resolved goes as decision.resolved); the bridge has a word for each
export const WAKE_KINDS = [...CHECKED_KINDS, "decision.reopened", "decision.reassigned", "decision.withdrawn", "decision.handed", "memory_updated", "card.changed", "decision.resolved"];
export function inboxKinds(r: { messages: unknown[]; answered: unknown[]; mentions: unknown[]; comments: unknown[] }): string[] {
  return [r.messages.length ? "chat" : "", r.answered.length ? "decision.answered" : "", r.comments.length ? "decision.commented" : "", r.mentions.length ? "mention" : ""].filter(Boolean);
}

export interface CoalescerOpts {
  send: (w: Wake) => void;
  now: () => number;
  windowMs?: number;
  // a one-shot timer; returns a cancel function
  later?: (fn: () => void, ms: number) => () => void;
}
const realLater = (fn: () => void, ms: number) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); };

export class WakeCoalescer {
  private held: WakeEvent[] = [];
  private lastWake = -Infinity;
  private cancel: (() => void) | null = null;
  private readonly windowMs: number;
  private readonly later: (fn: () => void, ms: number) => () => void;
  private readonly o: CoalescerOpts;
  constructor(o: CoalescerOpts) { this.o = o; this.windowMs = o.windowMs ?? WAKE_WINDOW_MS; this.later = o.later ?? realLater; }
  add(e: WakeEvent) {
    this.held.push(e);
    if (this.held.length > 1000) this.held.splice(0, this.held.length - 1000);
    if (QUIET_KINDS.has(e.event) || this.cancel) return;
    const since = this.o.now() - this.lastWake;
    if (since >= this.windowMs) return this.flush();
    this.cancel = this.later(() => { this.cancel = null; this.flush(); }, this.windowMs - since);
  }
  // a reconnect's replay: what it missed goes as one wake now, when any of it wakes
  flushNow() { if (this.held.some((e) => !QUIET_KINDS.has(e.event))) { this.cancel?.(); this.cancel = null; this.flush(); } }
  close() { this.cancel?.(); this.cancel = null; this.held = []; }
  private flush() {
    if (!this.held.length) return;
    const w = wakeOf(this.held);
    this.held = [];
    this.lastWake = this.o.now();
    this.o.send(w);
  }
}

/* ---------- counters (per process) ---------- */
export const PUSH_STATS_MS = 10 * 60e3;
export const pushStats = { streams: 0, wakes: 0, callbackPosts: 0, streamBytes: 0 };
let lastLogged = "";
// the line to log, or null when nothing changed since the last one
export function pushStatsLine(now: Date): string | null {
  const key = JSON.stringify(pushStats);
  if (key === lastLogged) return null;
  lastLogged = key;
  return JSON.stringify({ level: "info", msg: "agent push stats", open_streams: pushStats.streams, wakes_sent: pushStats.wakes, callback_posts: pushStats.callbackPosts, stream_bytes: pushStats.streamBytes, at: now.toISOString() });
}
export function startPushStats(log: (line: string) => void = console.log, now: () => Date = () => new Date()) {
  const t = setInterval(() => { const l = pushStatsLine(now()); if (l) log(l); }, PUSH_STATS_MS);
  t.unref?.();
  return () => clearInterval(t);
}
