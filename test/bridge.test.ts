// SPDX-License-Identifier: FSL-1.1-MIT
// 1.5.0: the Kumiban bridge for Claude Code (bridge/). The proxy, the hello `push` flag, wakes and their
// coalescing, the event stream's reconnect and replay, and the monitor hand-off helpers. No network: Kumiban is a fake
// fetch in this process, and sockets are fakes.
import "./net-guard.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type net from "node:net";
import { PLUGIN_VERSION, Proxy, SIGN_IN_INSTRUCTIONS, withChannel, withPush } from "../bridge/lib/proxy.ts";
import { BACKOFF_MS, Remote, sseEvents, type Json } from "../bridge/lib/remote.ts";
import { Coalescer, merge, wakeMeta, wakeOf, wakeText, type Clock, type Wake } from "../bridge/lib/wake.ts";
import { ancestors, claudePid, pushMode, socketPath, watch, type Ps } from "../bridge/lib/handoff.ts";

// ---- a fake Kumiban: /mcp over fetch, with event streams the test writes to ----
interface Stream { push(s: string): void; close(): void; headers: Headers }
function fakeKumiban(o: { tokens?: Set<string> } = {}) {
  const tokens = o.tokens ?? new Set(["t1"]);
  const posts: { headers: Headers; body: Json }[] = [];
  const streams: Stream[] = [];
  const opened: ((s: Stream) => void)[] = [];
  const nextStream = () => new Promise<Stream>((r) => opened.push(r));
  const fetch = async (url: string, init?: RequestInit) => {
    assert.equal(url, "https://kumiban.test/mcp");
    const headers = new Headers(init?.headers);
    if (!tokens.has((headers.get("authorization") ?? "").replace(/^Bearer /, ""))) return new Response(JSON.stringify({ error: "invalid_token" }), { status: 401 });
    if (init?.method === "GET") {
      let ctl!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start(c) { ctl = c; } });
      const enc = new TextEncoder();
      const s: Stream = { headers, push: (t) => ctl.enqueue(enc.encode(t)), close: () => ctl.close() };
      streams.push(s);
      init.signal?.addEventListener("abort", () => { try { ctl.error(new Error("aborted")); } catch { /* closed */ } });
      queueMicrotask(() => opened.shift()?.(s));
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    const body = JSON.parse(String(init?.body)) as Json;
    posts.push({ headers, body });
    if (body.id === undefined) return new Response(null, { status: 202 });
    const p = body.params as Json;
    if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: p.protocolVersion, capabilities: { tools: {}, resources: { subscribe: true } }, serverInfo: { name: "kumiban" }, instructions: "Remote instructions." } }, { headers: { "mcp-session-id": "s_remote" } });
    if (body.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: body.id, result: { tools: [{ name: "hello", inputSchema: { type: "object" } }] } });
    if (body.method === "tools/call") return Response.json({ jsonrpc: "2.0", id: body.id, result: { echo: p.arguments } });
    return Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "nope" } });
  };
  return { fetch, posts, streams, nextStream, tokens };
}

function fakeAuth(token = "t1") {
  let t = token;
  return { invalidated: [] as string[], token: async () => t, invalidate(x: string) { this.invalidated.push(x); }, set(x: string) { t = x; }, signedIn: true };
}

function setup(o: { mode?: "channel" | "monitor"; initWaitMs?: number; auth?: ReturnType<typeof fakeAuth> & { token(): Promise<string> } } = {}) {
  const k = fakeKumiban();
  const auth = o.auth ?? fakeAuth();
  const sleeps: number[] = [];
  const remote = new Remote("https://kumiban.test/", { fetch: k.fetch, auth, sleep: async (ms) => { sleeps.push(ms); await new Promise((r) => setImmediate(r)); }, now: () => 0, log: () => {} });
  const out: Json[] = [], wakes: Wake[] = [];
  const proxy = new Proxy({ remote, mode: o.mode ?? "channel", send: (m) => out.push(m), onWake: (w) => wakes.push(w), log: () => {}, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), initWaitMs: o.initWaitMs ?? 1000 });
  return { k, remote, proxy, out, wakes, sleeps, auth };
}
const tick = () => new Promise((r) => setImmediate(r));

test("hello gets push; other calls are forwarded untouched", () => {
  const hello = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "hello", arguments: { repo: "a/b" } } };
  assert.deepEqual((withPush(hello, "channel").params as Json).arguments, { repo: "a/b", push: "channel", plugin_version: PLUGIN_VERSION });
  assert.deepEqual((withPush({ ...hello, params: { name: "start_session" } }, "monitor").params as Json).arguments, { push: "monitor", plugin_version: PLUGIN_VERSION });
  const other = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_card", arguments: { card_id: "x" } } };
  assert.equal(withPush(other, "channel"), other);
  assert.deepEqual(withChannel({ capabilities: { tools: {} } }), { capabilities: { tools: {}, experimental: { "claude/channel": {} } } });
});

test("the proxy forwards initialize and tools with the session id, declares the channel and never offers 2026-07-28", async () => {
  const { k, proxy, out } = setup();
  await proxy.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2026-07-28", capabilities: {}, clientInfo: { name: "claude-code" } } });
  const init = out.shift() as { id: number; result: Json };
  assert.equal(init.id, 1);
  assert.equal(init.result.instructions, "Remote instructions.", "instructions unchanged");
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.deepEqual((init.result.capabilities as Json).experimental, { "claude/channel": {} });
  assert.equal((k.posts[0]!.body.params as Json).protocolVersion, "2025-06-18");
  assert.deepEqual((k.posts[0]!.body.params as Json).clientInfo, { name: "claude-code" });

  await proxy.handle({ jsonrpc: "2.0", method: "notifications/initialized" });
  await proxy.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(out.shift(), { jsonrpc: "2.0", id: 2, result: { tools: [{ name: "hello", inputSchema: { type: "object" } }] } });
  await proxy.handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "hello", arguments: { repo: "o/r" } } });
  assert.deepEqual(out.shift(), { jsonrpc: "2.0", id: 3, result: { echo: { repo: "o/r", push: "channel", plugin_version: PLUGIN_VERSION } } });
  const later = k.posts.slice(1);
  assert.equal(later[0]!.body.method, "notifications/initialized");
  for (const p of later) { assert.equal(p.headers.get("mcp-session-id"), "s_remote"); assert.equal(p.headers.get("mcp-protocol-version"), "2025-06-18"); }

  await proxy.handle({ jsonrpc: "2.0", id: 4, method: "ping" });
  assert.deepEqual(out.shift(), { jsonrpc: "2.0", id: 4, result: {} });
  await proxy.close();
});

test("wakes on the event stream reach onWake, ids only; other stream messages don't reach Claude Code", async () => {
  const { k, proxy, out, wakes } = setup();
  const opened = k.nextStream();
  await proxy.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  const s = await opened;
  assert.equal(s.headers.get("mcp-session-id"), "s_remote");
  assert.equal(s.headers.get("accept"), "text/event-stream");
  s.push(`id: 7\nevent: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/resources/updated", params: { uri: "kumiban://inbox" } })}\n\n`);
  s.push(`: ping\n\nevent: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", logger: "kumiban", data: { event: "wake", seq: 7, count: 2, kinds: ["decision.answered", "chat"], decision_ids: ["d1"], text: "a person's words" } } })}\n\n`);
  await tick(); await tick();
  assert.equal(wakes.length, 1);
  assert.deepEqual(wakes[0], { seq: 7, count: 2, kinds: ["decision.answered", "chat"], decisionIds: ["d1"], cardIds: [] });
  assert.equal(out.length, 1, "only the initialize reply went to Claude Code");
  await proxy.close();
});

test("the stream reconnects with backoff and Last-Event-ID, and a 401 gets a fresh token", async () => {
  const auth = fakeAuth("old");
  const { k, proxy, sleeps } = setup({ auth });
  k.tokens.add("old");
  const first = k.nextStream();
  await proxy.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  const s1 = await first;
  assert.equal(s1.headers.get("last-event-id"), null);
  s1.push("id: 41\nevent: message\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/resources/updated\",\"params\":{}}\n\n");
  await tick();
  // the token expires while the stream is down: the reconnect is refused once, then goes through with the new one
  k.tokens.delete("old"); auth.set("new"); k.tokens.add("new");
  const origToken = auth.token; let calls = 0;
  auth.token = async () => (++calls === 1 ? "old" : origToken());
  const second = k.nextStream();
  s1.close();
  const s2 = await second;
  assert.equal(s2.headers.get("last-event-id"), "41");
  assert.equal(s2.headers.get("authorization"), "Bearer new");
  assert.deepEqual(auth.invalidated, ["old"]);
  assert.deepEqual(sleeps, [BACKOFF_MS[0]]);
  const third = k.nextStream();
  s2.close();
  await third;
  assert.deepEqual(sleeps, [BACKOFF_MS[0], BACKOFF_MS[1]], "failures in a row back off further");
  await proxy.close();
});

test("initialize answers on its own while sign-in is pending, then says the lists changed", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const auth = { ...fakeAuth(), token: async () => { await gate; return "t1"; }, invalidate() {}, signedIn: false };
  const { proxy, out } = setup({ auth: auth as ReturnType<typeof fakeAuth>, initWaitMs: 5 });
  await proxy.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  const r = out.shift() as { result: Json };
  assert.equal(r.result.instructions, SIGN_IN_INSTRUCTIONS);
  assert.deepEqual((r.result.capabilities as Json).experimental, { "claude/channel": {} });
  assert.deepEqual((r.result.capabilities as { tools: Json }).tools, { listChanged: true });
  release();
  await tick(); await tick(); await tick();
  assert.deepEqual(out.map((m) => m.method), ["notifications/tools/list_changed", "notifications/prompts/list_changed", "notifications/resources/list_changed"]);
  await proxy.close();
});

test("a failed request is answered with a JSON-RPC error, not dropped", async () => {
  const auth = { ...fakeAuth(), token: async () => { throw new Error("Sign-in was cancelled."); }, invalidate() {}, signedIn: false };
  const { proxy, out } = setup({ auth: auth as ReturnType<typeof fakeAuth>, initWaitMs: 5 });
  await proxy.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  out.length = 0;
  await proxy.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(out, [{ jsonrpc: "2.0", id: 2, error: { code: -32000, message: "Sign-in was cancelled." } }]);
});

test("an error Kumiban couldn't tie to a request (down for maintenance) still answers it", async () => {
  const { proxy, out, k } = setup();
  await proxy.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  out.length = 0;
  const real = k.fetch;
  const remote = (proxy as unknown as { d: { remote: { d: { fetch: typeof real } } } }).d.remote.d;
  remote.fetch = async (u, init) => init?.method === "POST" ? Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Kumiban is down for maintenance. Try again shortly." } }, { status: 503 }) : real(u, init);
  await proxy.handle({ jsonrpc: "2.0", id: 9, method: "tools/list" });
  assert.deepEqual(out, [{ jsonrpc: "2.0", id: 9, error: { code: -32000, message: "Kumiban is down for maintenance. Try again shortly." } }]);
  await proxy.close();
});

// ---- wakes ----
test("wake parsing keeps counts, kinds and ids only; older per-event messages count as one", () => {
  const w = wakeOf({ method: "notifications/message", params: { data: { event: "wake", seq: 3, count: 4, kinds: ["chat", "<b>x</b>", "mention", "chat"], card_ids: ["c-1", "bad id!"] } } });
  assert.deepEqual(w, { seq: 3, count: 4, kinds: ["chat", "mention"], decisionIds: [], cardIds: ["c-1"] });
  assert.deepEqual(wakeOf({ method: "notifications/message", params: { data: { event: "decision.answered", seq: 9, decision_id: "d9", hint: "Call read_messages." } } }), { seq: 9, count: 1, kinds: ["decision.answered"], decisionIds: ["d9"], cardIds: [] });
  assert.equal(wakeOf({ method: "notifications/message", params: { data: { event: "something.else" } } }), null);
  assert.equal(wakeOf({ method: "notifications/resources/updated", params: {} }), null);
  assert.equal(wakeText(w!), "4 new in Kumiban: a chat message, a mention. Call read_messages.");
  assert.equal(wakeText({ seq: null, count: 1, kinds: ["memory_updated"], decisionIds: [], cardIds: [] }), "1 new in Kumiban: a memory update. Re-read memory with list_memories.");
  assert.deepEqual(wakeMeta(w!), { count: "4", kinds: "chat,mention", seq: "3", card_ids: "c-1" });
  for (const k of Object.keys(wakeMeta(merge(w!, { seq: 5, count: 1, kinds: ["decision.answered"], decisionIds: ["d"], cardIds: [] })))) assert.match(k, /^[A-Za-z0-9_]+$/);
});

function fakeClock() {
  let now = 0;
  let timers: { at: number; fn: () => void }[] = [];
  const clock: Clock = { now: () => now, setTimeout: (fn, ms) => { const t = { at: now + ms, fn }; timers.push(t); return t; }, clearTimeout: (t) => { timers = timers.filter((x) => x !== t); } };
  const advance = (ms: number) => {
    now += ms;
    for (const t of timers.filter((x) => x.at <= now)) { timers = timers.filter((x) => x !== t); t.fn(); }
  };
  return { clock, advance };
}
const one = (kind: string, seq: number): Wake => ({ seq, count: 1, kinds: [kind], decisionIds: [], cardIds: [] });

test("at most one message per 30 s: the first at once, the rest as one at the end of the window", () => {
  const { clock, advance } = fakeClock();
  const sent: Wake[] = [];
  const c = new Coalescer((w) => sent.push(w), clock);
  for (let i = 1; i <= 10; i++) { c.add(one(i % 2 ? "chat" : "mention", i)); advance(2e3); }
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.count, 1);
  advance(10e3); // 30 s after the first
  assert.equal(sent.length, 2);
  assert.deepEqual({ count: sent[1]!.count, seq: sent[1]!.seq, kinds: sent[1]!.kinds }, { count: 9, seq: 10, kinds: ["mention", "chat"] });
  advance(60e3);
  c.add(one("chat", 11));
  assert.equal(sent.length, 3, "after a quiet window the next goes at once");
  c.add(one("chat", 12));
  c.stop();
  advance(60e3);
  assert.equal(sent.length, 3, "stopped: nothing more");
});

test("SSE parsing: multi-line data, ids, comments and CRLF", async () => {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(enc.encode(": hi\r\nid: 1\r\ndata: a\r\n")); c.enqueue(enc.encode("data: b\r\n\r\nevent: x\ndata: c\n\n")); c.close(); } });
  const got = [];
  for await (const e of sseEvents(body)) got.push(e);
  assert.deepEqual(got, [{ id: "1", data: "a\nb" }, { event: "x", data: "c" }]);
});

// ---- monitor hand-off ----
test("push mode comes from the Claude Code command line, KUMIBAN_PUSH overrides it", () => {
  assert.equal(pushMode({}, "claude --channels plugin:kumiban@kumiban"), "channel");
  assert.equal(pushMode({}, "node /x/claude --dangerously-load-development-channels plugin:other@m plugin:kumiban@kumiban --verbose"), "channel");
  assert.equal(pushMode({}, "claude --channels=plugin:kumiban@kumiban"), "channel");
  assert.equal(pushMode({}, "claude --channels plugin:telegram@x --resume plugin:kumiban@kumiban"), "monitor");
  assert.equal(pushMode({}, "claude"), "monitor");
  assert.equal(pushMode({}, null), "monitor");
  assert.equal(pushMode({ KUMIBAN_PUSH: "channel" }, "claude"), "channel");
  assert.equal(pushMode({ KUMIBAN_PUSH: "monitor" }, "claude --channels plugin:kumiban@kumiban"), "monitor");
});

const table: Record<number, { ppid: string; args: string; lstart?: string }> = { 500: { ppid: "400", args: "/bin/zsh -c node kumiban.ts watch" }, 400: { ppid: "300", args: "claude --channels plugin:kumiban@kumiban" }, 300: { ppid: "1", args: "-zsh" } };
const look: Ps = (pid, f) => table[pid]?.[f] ?? null;

test("the proxy keys its socket by the Claude Code process, the watcher finds it among its ancestors", () => {
  assert.equal(claudePid(400, look), 400);
  assert.equal(claudePid(500, look), 400, "started through a shell: the shell's parent");
  assert.deepEqual(ancestors(500, look), [500, 400, 300]);
  assert.equal(socketPath("/cfg", 400), "/cfg/run/400.sock");
});

test("the watcher prints one line per wake and looks again when the proxy goes away", async () => {
  const lines: string[] = [];
  const sockets: EventEmitter[] = [];
  let rounds = 0;
  await watch({
    configDir: "/cfg", ppid: 500, look, out: (l) => lines.push(l),
    exists: (p) => p === "/cfg/run/400.sock",
    connect: (p) => {
      assert.equal(p, "/cfg/run/400.sock");
      const s = Object.assign(new EventEmitter(), { setEncoding() {} });
      sockets.push(s);
      queueMicrotask(() => { s.emit("data", "2 new in Kumiban: a chat message. Call read_messages.\n1 new"); s.emit("data", " in Kumiban: a mention. Call read_messages.\n"); s.emit("close"); });
      return s as unknown as net.Socket;
    },
    sleep: async () => { rounds++; },
    stopped: () => rounds >= 2,
  });
  assert.equal(sockets.length, 2);
  assert.deepEqual(lines.slice(0, 2), ["2 new in Kumiban: a chat message. Call read_messages.", "1 new in Kumiban: a mention. Call read_messages."]);
});
