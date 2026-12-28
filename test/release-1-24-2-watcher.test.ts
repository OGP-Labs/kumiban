// SPDX-License-Identifier: FSL-1.1-MIT
// 1.24.2 (plugin 1.8.1): the bridge has a word for every kind a wake can carry, so no wake says "an update"; and the
// plugin's monitor (`kumiban.ts watch`) exits with its session and is the only one for its Claude Code process.
// No network: sockets are fakes; the lock file lives in a temporary folder.
import "./net-guard.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type net from "node:net";
import { WORDS, wakeOf, wakeText } from "../bridge/lib/wake.ts";
import { claimWatcher, ownsWatcher, releaseWatcher, watch, watcherAlive, watcherPath, type Ps } from "../bridge/lib/handoff.ts";
import { AGENT_EVENT_TYPES } from "../src/server/agent-inbox.ts";
import { WAKE_KINDS } from "../src/server/agents/push.ts";

test("wake words 1.8.1: every kind the server stores or wakes with has a word, never 'an update'", () => {
  for (const k of new Set([...AGENT_EVENT_TYPES, ...WAKE_KINDS])) {
    assert.ok(Object.hasOwn(WORDS, k), `no word for ${k}`);
    assert.doesNotMatch(wakeText({ seq: 1, count: 1, kinds: [k], decisionIds: [], cardIds: [] }), /an update/, k);
  }
  assert.equal(wakeText({ seq: 1, count: 2, kinds: ["decision.handed", "decision.withdrawn"], decisionIds: [], cardIds: [] }), "2 new in Kumiban: a question handed over, a withdrawn question. Call read_messages.");
  // an older server's proposal.resolved next to decision.resolved: one phrase, not two
  assert.equal(wakeText({ seq: 1, count: 2, kinds: ["decision.resolved", "proposal.resolved"], decisionIds: [], cardIds: [] }), "2 new in Kumiban: an outcome on a proposal. Call read_messages.");
  // the per-event messages of servers before the coalesced wake are understood for the new kinds too
  assert.deepEqual(wakeOf({ jsonrpc: "2.0", method: "notifications/message", params: { data: { event: "decision.handed", seq: 4, decision_id: "d1" } } })?.kinds, ["decision.handed"]);
});

test("watcher 1.8.1: alive only while its parent, its Claude Code process and its lock are all still its own", () => {
  const base = { startPpid: 400, ppid: () => 400, owner: 400, alive: () => true, owns: () => true };
  assert.equal(watcherAlive(base), true);
  assert.equal(watcherAlive({ ...base, ppid: () => 1 }), false, "re-parented: its parent is gone");
  assert.equal(watcherAlive({ ...base, alive: () => false }), false, "the Claude Code process is gone");
  assert.equal(watcherAlive({ ...base, owns: () => false }), false, "a newer watcher took over");
});

test("watcher 1.8.1: a newer watcher for the same Claude Code process takes over the lock; the older one lets it be", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kumiban-watch-"));
  try {
    claimWatcher(dir, 400, 1001);
    assert.equal(ownsWatcher(dir, 400, 1001), true);
    claimWatcher(dir, 400, 1002);
    assert.equal(ownsWatcher(dir, 400, 1001), false, "the older one sees it lost");
    assert.equal(ownsWatcher(dir, 400, 1002), true);
    assert.equal(ownsWatcher(dir, 401, 1002), false, "another Claude Code process has its own");
    releaseWatcher(dir, 400, 1001);
    assert.ok(fs.existsSync(watcherPath(dir, 400)), "the older one's exit leaves the newer one's lock");
    assert.equal((fs.statSync(watcherPath(dir, 400)).mode & 0o777).toString(8), "600");
    releaseWatcher(dir, 400, 1002);
    assert.ok(!fs.existsSync(watcherPath(dir, 400)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const table: Record<number, { ppid: string; args: string }> = { 500: { ppid: "400", args: "/bin/zsh -c node kumiban.ts watch" }, 400: { ppid: "300", args: "claude" }, 300: { ppid: "1", args: "-zsh" } };
const look: Ps = (pid, f) => (f === "lstart" ? null : table[pid]?.[f] ?? null);

test("watcher 1.8.1: while connected, it drops the socket and returns once its session is over", async () => {
  let alive = true, destroyed = false, tick: () => void = () => {};
  const lines: string[] = [];
  const done = watch({
    configDir: "/cfg", ppid: 500, look, out: (l) => lines.push(l), exists: (p) => p === "/cfg/run/400.sock",
    connect: () => {
      const s = Object.assign(new EventEmitter(), { setEncoding() {}, destroy() { destroyed = true; queueMicrotask(() => s.emit("close")); } });
      queueMicrotask(() => s.emit("data", "1 new in Kumiban: a chat message. Call read_messages.\n"));
      return s as unknown as net.Socket;
    },
    every: (fn) => { tick = fn; return () => {}; },
    sleep: async () => { throw new Error("it should not look again"); },
    alive: () => alive,
  });
  await new Promise((r) => setTimeout(r, 5));
  tick();
  assert.equal(destroyed, false, "still alive: stays connected");
  alive = false;
  tick();
  await done;
  assert.equal(destroyed, true);
  assert.deepEqual(lines, ["1 new in Kumiban: a chat message. Call read_messages."]);
});

test("watcher 1.8.1: with no socket to find, it stops looking once its session is over", async () => {
  let rounds = 0;
  await watch({ configDir: "/cfg", ppid: 500, look, out: () => {}, exists: () => false, sleep: async () => { rounds++; }, alive: () => rounds < 3 });
  assert.equal(rounds, 3);
});
