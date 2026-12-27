// SPDX-License-Identifier: FSL-1.1-MIT
// Realtime in the browser (SPEC §9): one EventSource per tab on /api/events for the open workspace. Events are hints
// ("board X changed"); screens refetch through the normal API. The browser reconnects by itself with Last-Event-ID;
// "reset" (events missed) and a reconnect make every listener refetch. Also: what the person is viewing, for chat.
import { useEffect, useRef, useSyncExternalStore } from "react";

export interface LiveEvent { type: "board" | "access" | "boards" | "notify" | "dm" | "agents" | "webhooks" | "decision" | "reset"; ws?: string; board?: string | null; card?: string | null; agent?: string; decision?: string }
type Fn = (e: LiveEvent) => void;
const subs = new Set<Fn>();
let es: EventSource | null = null, cur = "";
// 1.6.0: "decision" too (a decision was picked up, answered or changed), so the Decisions views refresh
const TYPES = ["board", "access", "boards", "notify", "dm", "agents", "webhooks", "decision", "reset"] as const;

export function connectLive(ws: string) {
  if (cur === ws && es) return;
  es?.close();
  cur = ws;
  if (typeof EventSource === "undefined") return;
  es = new EventSource(`/api/events?ws=${encodeURIComponent(ws)}`);
  let opened = false;
  // after a dropped connection comes back, refetch: something may have changed in between
  es.addEventListener("hello", () => { if (opened) fire({ type: "reset" }); opened = true; });
  for (const t of TYPES) es.addEventListener(t, (m) => { fire({ ...(JSON.parse((m as MessageEvent).data || "{}") as object), type: t }) });
  es.addEventListener("gone", () => { es?.close(); es = null; cur = ""; });
}
// 1.8.2: back to a tab that was hidden or asleep for a while: refetch like after a reconnect. A sleeping laptop or a
// throttled background tab can keep a stream that looks open but delivered nothing, so events may have been missed.
let hiddenAt = 0;
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (es && hiddenAt && Date.now() - hiddenAt > 30e3) fire({ type: "reset" });
  hiddenAt = 0;
});
export function disconnectLive() { es?.close(); es = null; cur = ""; }
const fire = (e: LiveEvent) => { for (const f of subs) f(e); };

// run fn (debounced) when an event matches; "reset" always matches. 1.24.1: fn gets the events that matched since its
// last run, so a screen can refresh only what they say changed
export function useLive(match: (e: LiveEvent) => boolean, fn: (events: LiveEvent[]) => void, ms = 150) {
  const m = useRef(match), f = useRef(fn);
  m.current = match; f.current = fn;
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null, got: LiveEvent[] = [];
    const on = (e: LiveEvent) => {
      if (e.type !== "reset" && !m.current(e)) return;
      got.push(e);
      if (t) clearTimeout(t);
      t = setTimeout(() => { t = null; const es = got; got = []; f.current(es); }, ms);
    };
    subs.add(on);
    return () => { subs.delete(on); if (t) clearTimeout(t); };
  }, [ms]);
}

/* ---------- what the person is looking at (chat context line) ---------- */
export interface Viewing { type: "card" | "decision" | "board"; id: string; label: string; code: string; boardId: string; boardName: string }
let viewing: { board: Viewing | null; card: Viewing | null; decision: Viewing | null } = { board: null, card: null, decision: null };
const vsubs = new Set<() => void>();
export function setViewing(k: "board" | "card" | "decision", v: Viewing | null) {
  if (JSON.stringify(viewing[k]) === JSON.stringify(v)) return;
  viewing = { ...viewing, [k]: v };
  for (const f of vsubs) f();
}
// the open card, else the open decision, else the board
export function useViewing(): Viewing | null {
  const v = useSyncExternalStore((f) => { vsubs.add(f); return () => { vsubs.delete(f); }; }, () => viewing);
  return v.card ?? v.decision ?? v.board;
}
// set while mounted
export function useSetViewing(k: "board" | "card" | "decision", v: Viewing | null) {
  const key = JSON.stringify(v);
  useEffect(() => { setViewing(k, v); return () => setViewing(k, null); }, [k, key]); // eslint-disable-line react-hooks/exhaustive-deps
}
