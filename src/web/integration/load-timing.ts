// SPDX-License-Identifier: FSL-1.1-MIT
// SPEC §11d item 31 / §11e item 32: when a loading area shows its skeleton. Nothing for the first 300 ms (the old
// screen stays), then the skeleton for at least 300 ms so a fast load never flashes, and "Still loading…" at 10 s.
// Pure, with the clock passed in, so the timing is unit-tested with fake timers (test/loading-states.test.ts).
export type LoadPhase = "wait" | "skeleton" | "slow" | "done";
export interface LoadTiming { delay: number; min: number; slow: number }
export const SK_TIMING: LoadTiming = { delay: 300, min: 300, slow: 10_000 }; // design/tokens.css --sk-delay/--sk-min/--sk-slow
export interface Clock { set: (fn: () => void, ms: number) => unknown; clear: (h: unknown) => void; now: () => number }
const realClock: Clock = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>), now: () => Date.now() };

export function createLoadTimer(onPhase: (p: LoadPhase) => void, t: LoadTiming = SK_TIMING, clock: Clock = realClock) {
  let phase: LoadPhase = "done";
  let shownAt = 0;
  let timers: unknown[] = [];
  const clear = () => { timers.forEach((h) => clock.clear(h)); timers = []; };
  const go = (p: LoadPhase) => { if (p !== phase) { phase = p; onPhase(p); } };
  return {
    get phase() { return phase; },
    // a load began (first load, or Try again)
    start() {
      clear();
      go("wait");
      timers.push(clock.set(() => { shownAt = clock.now(); go("skeleton"); }, t.delay));
      timers.push(clock.set(() => go("slow"), t.slow));
    },
    // it ended, with data or an error: a skeleton already on screen stays until it has been seen for `min`
    finish() {
      clear();
      if (phase === "wait" || phase === "done") { go("done"); return; }
      const left = t.min - (clock.now() - shownAt);
      if (left <= 0) go("done");
      else timers.push(clock.set(() => go("done"), left));
    },
    dispose: clear,
  };
}
