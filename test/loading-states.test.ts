// SPDX-License-Identifier: FSL-1.1-MIT
// SPEC §11d item 31, §11e item 32: skeleton timing and the rollback toast.
// Pure, with a fake clock: no database, no timers left running.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SK_TIMING, createLoadTimer, type Clock, type LoadPhase } from "../src/web/integration/load-timing.ts";
import { rollbackMsg, rollbackReason } from "../src/web/ui/lib/rollback-copy.ts";
import { ApiErr } from "../src/web/integration/errors.ts";

// a manual clock: tick(ms) runs every timer that comes due, in order
function fakeClock() {
  let now = 0, seq = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  const clock: Clock = { set: (fn, ms) => { const id = ++seq; due.set(id, { at: now + ms, fn }); return id; }, clear: (h) => { due.delete(h as number); }, now: () => now };
  const tick = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = [...due.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      due.delete(next[0]); now = next[1].at; next[1].fn();
    }
    now = end;
  };
  return { clock, tick, pending: () => due.size };
}
function timer() {
  const f = fakeClock(), seen: LoadPhase[] = [];
  const t = createLoadTimer((p) => seen.push(p), SK_TIMING, f.clock);
  return { t, seen, ...f };
}

test("tokens: 300 ms delay, 300 ms minimum, 10 s slow line", () => {
  assert.deepEqual(SK_TIMING, { delay: 300, min: 300, slow: 10_000 });
});

test("a fast load never shows the skeleton", () => {
  const { t, seen, tick, pending } = timer();
  t.start(); tick(299); t.finish();
  assert.deepEqual(seen, ["wait", "done"]);
  assert.equal(pending(), 0);
});

test("the skeleton appears at 300 ms and stays at least 300 ms", () => {
  const { t, seen, tick } = timer();
  t.start(); tick(300);
  assert.equal(t.phase, "skeleton");
  tick(50); t.finish(); // data after 350 ms: the skeleton has been up 50 ms
  assert.equal(t.phase, "skeleton");
  tick(249);
  assert.equal(t.phase, "skeleton");
  tick(1);
  assert.deepEqual(seen, ["wait", "skeleton", "done"]);
});

test("a skeleton seen long enough goes at once", () => {
  const { t, tick } = timer();
  t.start(); tick(900); t.finish();
  assert.equal(t.phase, "done");
});

test("Still loading… at 10 s, and Try again starts over", () => {
  const { t, seen, tick, pending } = timer();
  t.start(); tick(9_999);
  assert.equal(t.phase, "skeleton");
  tick(1);
  assert.equal(t.phase, "slow");
  t.finish(); // the error arrives: the skeleton was up long enough
  assert.equal(t.phase, "done");
  t.start(); // Try again
  assert.equal(t.phase, "wait");
  tick(300);
  assert.equal(t.phase, "skeleton");
  t.dispose();
  assert.equal(pending(), 0);
  assert.deepEqual(seen, ["wait", "skeleton", "slow", "done", "wait", "skeleton"]);
});

test("rollback toast says what failed and why", () => {
  assert.equal(rollbackMsg(new ApiErr(403, { message: "Forbidden" }), "move PAY-142"), "Couldn’t move PAY-142. You don’t have access any more.");
  assert.equal(rollbackMsg(new ApiErr(404, {})), "Couldn’t save that. It was deleted or moved.");
  assert.equal(rollbackReason(new ApiErr(0, { code: "offline" })), "Check your connection and try again.");
  assert.equal(rollbackReason(new ApiErr(422, { message: "That list is full." })), "That list is full.");
  assert.equal(rollbackReason(new Error("x")), "Try again.");
});
