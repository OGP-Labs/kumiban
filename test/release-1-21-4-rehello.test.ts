// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.4: no half-connected sessions. The Kumiban bridge says the conversation's hello again on a new Kumiban session
// (a restarted bridge, a resumed conversation), with resume_session, without Claude Code seeing it, and only for the
// same conversation. On the server, a session that hasn't said hello takes no chat message, isn't offered in To, and
// each tool result tells it to call hello first; sessions that went quiet get no memory events. No network.
import "./net-guard.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PLUGIN_VERSION, Proxy, helloSession } from "../bridge/lib/proxy.ts";
import { Remote, type Json } from "../bridge/lib/remote.ts";
import { HelloStore, conversationPath, helloArgs, processStart, readConversation, writeConversation } from "../bridge/lib/conversation.ts";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { HELLO_FIRST } from "../src/server/agents/mcp.ts";
import { memoryUpdatedTo } from "../src/server/agent-inbox.ts";

/* ---------- the bridge ---------- */
// a fake Kumiban: every initialize issues a new Mcp-Session-Id; hello answers with a session id per Mcp-Session-Id
function fakeKumiban(o: { refuseResume?: boolean } = {}) {
  const posts: { sid: string | null; body: Json }[] = [];
  let n = 0;
  const fetch = async (_url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (init?.method === "GET") return new Response(new ReadableStream({ start() { /* stays open */ } }), { headers: { "content-type": "text/event-stream" } });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    const body = JSON.parse(String(init?.body)) as Json;
    const sid = headers.get("mcp-session-id");
    posts.push({ sid, body });
    if (body.id === undefined) return new Response(null, { status: 202 });
    if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18", capabilities: {} } }, { headers: { "mcp-session-id": `s_${++n}` } });
    const p = body.params as { name: string; arguments: Json };
    if (p.name === "hello") {
      if (o.refuseResume && p.arguments.resume_session) return Response.json({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "resume_session isn't a session of this agent." }], isError: true } });
      const out = { session: `0000000${sid!.slice(2)}-0000-4000-8000-000000000000`, repo: p.arguments.repo };
      return Response.json({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out } });
    }
    return Response.json({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "{}" }], structuredContent: {} } });
  };
  const hellos = () => posts.filter((p) => (p.body.params as { name?: string } | undefined)?.name === "hello");
  return { fetch, posts, hellos };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "kumiban-rehello-"));
const tick = () => new Promise((r) => setImmediate(r));

// one bridge process: a proxy over a fresh Remote (so a fresh Kumiban session), for the conversation `conv()`
function bridge(k: ReturnType<typeof fakeKumiban>, store: HelloStore, conv: () => string | null) {
  const out: Json[] = [];
  const auth = { token: async () => "t", invalidate() {}, signedIn: true };
  const remote = new Remote("https://kumiban.test", { fetch: k.fetch, auth, sleep: async () => {}, now: () => 0, log: () => {} });
  const proxy = new Proxy({ remote, mode: "monitor", send: (m) => out.push(m), onWake: () => {}, log: () => {}, sleep: () => tick() as Promise<void>, initWaitMs: 1000, conversation: conv, hellos: store, retryHelloMs: 1 });
  const start = async () => { await proxy.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "claude-code" } } }); await tick(); await tick(); };
  const call = (id: number, name: string, args: Json = {}) => proxy.handle({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  return { proxy, out, remote, start, call };
}
const HELLO = { repo: "acme/api", branch: "main", cwd: "/work/api", board_id: "PAY", task: "refunds" };

test("bridge 1.21.4: after a restart the bridge says the conversation's hello again, resuming the earlier session, unseen", async () => {
  const k = fakeKumiban(), store = new HelloStore(tmp(), "https://kumiban.test");
  const first = bridge(k, store, () => "conv-a");
  await first.start();
  assert.equal(k.hellos().length, 0, "a conversation that never said hello: the bridge says nothing");
  await first.call(2, "hello", HELLO);
  const earlier = helloSession(first.out.find((m) => m.id === 2));
  assert.ok(earlier);
  await first.proxy.close();

  // Claude Code starts the plugin's server again (new process, new Kumiban session); the conversation goes on
  const second = bridge(k, store, () => "conv-a");
  await second.start();
  const again = k.hellos().slice(1);
  assert.equal(again.length, 1, "one hello on the new session");
  assert.equal(again[0]!.sid, "s_2");
  assert.deepEqual((again[0]!.body.params as Json).arguments, { ...HELLO, resume_session: earlier, push: "monitor", plugin_version: PLUGIN_VERSION });
  assert.deepEqual(second.out.map((m) => m.id), [1], "Claude Code sees only its own initialize");

  // its tool calls go on without another hello; the reply is Claude's own
  await second.call(3, "get_card", { card_id: "PAY-1" });
  assert.equal(k.hellos().length, 2);
  assert.deepEqual(second.out.map((m) => m.id), [1, 3]);
  // and a third restart resumes the second session, not the first
  await second.proxy.close();
  const third = bridge(k, store, () => "conv-a");
  await third.start();
  assert.equal(((k.hellos()[2]!.body.params as Json).arguments as Json).resume_session, "00000002-0000-4000-8000-000000000000");
  await third.proxy.close();
});

test("bridge 1.21.4: two conversations in one folder never resume each other; an unknown conversation says nothing", async () => {
  const k = fakeKumiban(), dir = tmp(), store = new HelloStore(dir, "https://kumiban.test");
  const a = bridge(k, store, () => "conv-a");
  await a.start();
  await a.call(2, "hello", HELLO);
  // another conversation in the same folder (same repo, branch, cwd), and one whose conversation isn't known
  for (const conv of [() => "conv-b", () => null]) {
    const b = bridge(k, store, conv);
    await b.start();
    await b.call(3, "get_card", { card_id: "PAY-1" });
    assert.equal(k.hellos().length, 1, "no hello for a different or unknown conversation");
    await b.proxy.close();
  }
  // the same conversation in another Kumiban address: its own record
  const other = bridge(k, new HelloStore(dir, "https://other.test"), () => "conv-a");
  await other.start();
  assert.equal(k.hellos().length, 1);
  await other.proxy.close(); await a.proxy.close();
});

test("bridge 1.21.4: the conversation may become known later; the hello goes before Claude's next call", async () => {
  const k = fakeKumiban(), store = new HelloStore(tmp(), "https://kumiban.test");
  store.save("conv-a", { args: helloArgs(HELLO)!, session: "00000009-0000-4000-8000-000000000000" });
  let conv: string | null = null;
  const b = bridge(k, store, () => conv);
  await b.start();
  assert.equal(k.hellos().length, 0);
  conv = "conv-a";
  await b.call(2, "list_my_cards");
  const posts = k.posts.filter((p) => p.body.method === "tools/call").map((p) => (p.body.params as { name: string }).name);
  assert.deepEqual(posts, ["hello", "list_my_cards"]);
  await b.proxy.close();
});

test("bridge 1.21.4: a refused resume falls back to a plain hello; a subagent's hello isn't the conversation's", async () => {
  const k = fakeKumiban({ refuseResume: true }), store = new HelloStore(tmp(), "https://kumiban.test");
  store.save("conv-a", { args: helloArgs(HELLO)!, session: "00000009-0000-4000-8000-000000000000" });
  const b = bridge(k, store, () => "conv-a");
  await b.start();
  const hs = k.hellos();
  assert.equal(hs.length, 2);
  assert.ok(((hs[1]!.body.params as Json).arguments as Json).resume_session === undefined);
  assert.equal(store.load("conv-a")!.session, "00000001-0000-4000-8000-000000000000", "the new session is remembered");
  await b.call(2, "hello", { repo: "acme/web", parent_session: "00000001-0000-4000-8000-000000000000" });
  assert.equal(store.load("conv-a")!.args.repo, "acme/api", "a hello with parent_session is a subagent's: not recorded");
  await b.proxy.close();
});

test("bridge 1.21.4: the hook's conversation file counts only for the Claude Code process that wrote it", () => {
  const dir = tmp();
  assert.equal(writeConversation(dir, 4242, "not a valid id!", () => true), false);
  assert.ok(writeConversation(dir, 4242, "3f2a-conv_1", () => true));
  assert.equal((fs.statSync(conversationPath(dir, 4242)).mode & 0o777).toString(8), "600");
  assert.equal(readConversation(dir, 4242, null), "3f2a-conv_1");
  assert.equal(readConversation(dir, 4242, Date.now() - 60e3), "3f2a-conv_1", "written after the process started");
  assert.equal(readConversation(dir, 4242, Date.now() + 60e3), null, "written before it started: a reused pid");
  assert.equal(readConversation(dir, 4343, null), null);
  // a new conversation in the same process (/clear) replaces it; files of processes that are gone are removed
  writeConversation(dir, 4343, "other", () => true);
  assert.ok(writeConversation(dir, 4242, "after-clear", (pid) => pid !== 4343));
  assert.equal(readConversation(dir, 4242, null), "after-clear");
  assert.equal(fs.existsSync(conversationPath(dir, 4343)), false);
  assert.equal(processStart(1, () => "Sat Dec 19 10:01:02 2026"), new Date(2026, 11, 19, 10, 1, 2).getTime());
  assert.equal(processStart(1, () => null), null);
});

/* ---------- the server ---------- */
function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return r.json();
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await rpc("tools/call", { name, arguments: args })).result;
    assert.ok(!res.isError, String(res.content?.[0]?.text));
    return res.structuredContent as Record<string, unknown>;
  };
  return { rpc, call };
}

test("server 1.21.4: a session that hasn't said hello is told to, takes no chat message and isn't offered in To", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const list = (await owner.get(`/api/boards/${pay}`)).json.lists[0].id as string;
  const card = (await owner.post(`/api/lists/${list}/cards`, { title: "Refund flow" })).json.card as { ref: string };
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const agentId = a.json.agent.id as string, token = a.json.token as string;

  // a reconnect nobody followed with hello: it works on the board (set_working infers it) but never said hello
  const quiet = mcp(h, token);
  await quiet.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } });
  const w = await quiet.call("set_working", { card_id: card.ref });
  assert.equal(w.hello_first, HELLO_FIRST);
  assert.ok(HELLO_FIRST.split(/\s+/).length <= 30, "short");
  assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "Status?", context: { type: "board", id: pay } })).status, 201);
  const r = await quiet.call("read_messages", {});
  assert.deepEqual(r.direct_messages, [], "no chat message for it");
  assert.equal(r.hello_first, HELLO_FIRST);
  const conv = (await owner.get(`/api/workspaces/${ws}/chat/${agentId}`)).json as { targets: { sessionId: string }[] };
  assert.deepEqual(conv.targets, [], "not offered in To");

  // once it says hello, the message is its and the note goes
  const hi = await quiet.call("hello", { repo: "acme/api", board_id: "PAY" });
  assert.equal(hi.hello_first, undefined);
  const r2 = await quiet.call("read_messages", {});
  assert.deepEqual((r2.direct_messages as { text: string }[]).map((m) => m.text), ["Status?"]);
  assert.equal(r2.hello_first, undefined);
  assert.equal(((await owner.get(`/api/workspaces/${ws}/chat/${agentId}`)).json as { targets: unknown[] }).targets.length, 1);
  await h.close();
});

test("server 1.21.4: a session that went quiet is ended for memory events though ended_at was never stored", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const agentId = a.json.agent.id as string, token = a.json.token as string;
  const s = mcp(h, token);
  await s.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } });
  await s.call("list_my_cards");
  const actor = { type: "user" as const, id: (await owner.get("/api/me")).json.user.id as string };
  const to = (now: Date) => memoryUpdatedTo(h.db, { ws, memoryId: "00000000-0000-4000-8000-000000000001", scopes: [null], actor, now });
  assert.deepEqual((await to(h.clock.now())).map((e) => e.agentId), [agentId], "open: it hears a workspace memory change");
  h.clock.advance(2 * 3600e3 + 60e3);
  assert.deepEqual(await to(h.clock.now()), [], "2 hours quiet: ended, though nothing stored it");
  await h.close();
});
