// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.5: the bridge notices when its wakes don't reach the session (no tool call follows them) and tells the user once,
// through the plugin's UserPromptSubmit hook. Fake clock, temporary folder, no network.
import "./net-guard.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ACK_MS, DeliveryCheck, MISSES, STUCK_TEXT, notePath, removeNote, takeNote, writeNote } from "../bridge/lib/delivery.ts";
import { printMode } from "../bridge/lib/handoff.ts";
import type { Clock } from "../bridge/lib/wake.ts";

function fakeClock() {
  let t = 0, n = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: Clock = {
    now: () => t,
    setTimeout: (fn, ms) => { const id = ++n; timers.set(id, { at: t + ms, fn }); return id; },
    clearTimeout: (id) => { timers.delete(id as number); },
  };
  const advance = (ms: number) => {
    t += ms;
    for (const [id, x] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (x.at <= t) { timers.delete(id); x.fn(); }
  };
  return { clock, advance, pending: () => timers.size };
}

test("two wakes in a row with no tool call after either: told once", () => {
  const c = fakeClock();
  let told = 0;
  const d = new DeliveryCheck(() => told++, c.clock);
  assert.equal(MISSES, 2);
  d.wakeSent();
  c.advance(ACK_MS);
  assert.equal(told, 0, "one missed wake can be a busy moment");
  d.wakeSent();
  c.advance(ACK_MS - 1);
  assert.equal(told, 0);
  c.advance(1);
  assert.equal(told, 1);
  assert.equal(d.stuck, true);
  // never again for this bridge, however many wakes follow
  for (let i = 0; i < 5; i++) { d.wakeSent(); c.advance(ACK_MS); }
  assert.equal(told, 1);
  assert.equal(c.pending(), 0);
});

test("a tool call after a wake acknowledges it and starts the count over", () => {
  const c = fakeClock();
  let told = 0;
  const d = new DeliveryCheck(() => told++, c.clock);
  d.wakeSent(); c.advance(ACK_MS); // miss 1
  d.wakeSent(); c.advance(60e3); d.toolCall(); // woken: Claude called read_messages
  c.advance(ACK_MS);
  assert.equal(told, 0);
  d.wakeSent(); c.advance(ACK_MS); // miss 1 again, not 2
  assert.equal(told, 0);
  d.wakeSent(); c.advance(ACK_MS);
  assert.equal(told, 1);
});

test("a second wake while one waits doesn't restart the wait", () => {
  const c = fakeClock();
  let told = 0;
  const d = new DeliveryCheck(() => told++, c.clock, 1000, 1);
  d.wakeSent(); c.advance(600);
  d.wakeSent(); c.advance(400);
  assert.equal(told, 1);
});

test("stop clears the timer", () => {
  const c = fakeClock();
  let told = 0;
  const d = new DeliveryCheck(() => told++, c.clock, 1000, 1);
  d.wakeSent(); d.stop(); c.advance(5000);
  assert.equal(told, 0);
});

test("the hook shows the note once, as a systemMessage, and prints nothing without one", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kumiban-push-"));
  try {
    assert.equal(takeNote(dir, 4242), "");
    writeNote(dir, 4242);
    assert.equal(fs.statSync(notePath(dir, 4242)).mode & 0o777, 0o600);
    const out = JSON.parse(takeNote(dir, 4242)) as { systemMessage: string };
    assert.equal(out.systemMessage, STUCK_TEXT);
    assert.match(out.systemMessage, /Update Claude Code and restart it/);
    assert.equal(takeNote(dir, 4242), "", "once");
    writeNote(dir, 7, "x");
    assert.equal(takeNote(dir, 8), "", "another Claude Code process's note isn't shown");
    removeNote(dir, 7);
    assert.equal(fs.existsSync(notePath(dir, 7)), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("claude -p runs no monitors, so no check there", () => {
  assert.equal(printMode("claude -p hello"), true);
  assert.equal(printMode("node /usr/bin/claude --print"), true);
  assert.equal(printMode("claude --resume abc"), false);
  assert.equal(printMode(null), false);
});

test("the plugin runs prompt-check on UserPromptSubmit", () => {
  const p = JSON.parse(fs.readFileSync(new URL("../bridge/.claude-plugin/plugin.json", import.meta.url), "utf8")) as { version: string; hooks: Record<string, { hooks: { command: string }[] }[]> };
  assert.match(p.hooks.UserPromptSubmit![0]!.hooks[0]!.command, /kumiban\.ts" prompt-check$/);
  assert.match(p.hooks.SessionStart![0]!.hooks[0]!.command, /session-start$/);
});

test("the proxy reports each tool call Claude makes, and nothing else", async () => {
  const { Proxy } = await import("../bridge/lib/proxy.ts");
  type Json = Record<string, unknown>;
  const remote = {
    sessionId: null, protocolVersion: null,
    post: async (m: Json): Promise<Json[]> => m.method === "initialize" ? [{ jsonrpc: "2.0", id: "kumiban-bridge-init", result: {} }] : m.id === undefined ? [] : [{ jsonrpc: "2.0", id: m.id, result: {} }],
    stream: async () => {}, stop: async () => {},
  };
  let calls = 0;
  const proxy = new Proxy({ remote: remote as never, mode: "monitor", send: () => {}, onWake: () => {}, onToolCall: () => calls++, log: () => {}, sleep: async () => {} });
  await proxy.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.equal(calls, 0);
  await proxy.handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "read_messages", arguments: {} } });
  assert.equal(calls, 1);
});
