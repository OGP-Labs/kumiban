// SPDX-License-Identifier: FSL-1.1-MIT
// 1.10.1: chat messages have a stored order, dm_messages.seq. Lists order by (created_at, seq) and older pages
// page by that pair, so messages written in the same millisecond keep the order they were written in, and a page
// boundary inside such a tie loses nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { dmMessages } from "../src/server/db/schema.ts";

async function session(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return { status: r.status, json: r.status === 200 ? await r.json() : await r.text() };
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const res = r.json.result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
  await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await call("hello", { repo: "example/app", branch: "main", board_id: "APP" });
  assert.equal(r.error, null, r.error ?? "");
  return { call };
}

// 130 messages: 20 a millisecond apart, then 110 written in one instant, one insert each (the order they were written)
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const bd = await owner.post(`/api/workspaces/${ws}/boards`, { name: "App", prefix: "APP" });
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Test", client: "claude_code", boardScope: [bd.json.board.id] });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const agentId = a.json.agent.id as string;
  const at = h.clock.now().getTime() - 60_000;
  // the last one is unread, so the session's first read_messages has news and returns the conversation (read ones
  // aren't offered again)
  for (let i = 0; i < 130; i++) {
    await h.db.insert(dmMessages).values({ workspaceId: ws, agentId, userId: user.id, sender: "user", body: `m${i}`, createdAt: new Date(at + Math.min(i, 20)), fetchedAt: i === 129 ? null : new Date(at + 20) });
  }
  return { h, owner, ws, user, agentId, token: a.json.token as string };
}
const bodies = (xs: { body?: string; text?: string }[]) => xs.map((x) => x.body ?? x.text ?? "");
const all = Array.from({ length: 130 }, (_, i) => `m${i}`);

test("1.10.1: chat pages split inside a same-instant tie join up in written order, none lost or repeated", async () => {
  const w = await world();
  const p1 = (await w.owner.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`)).json;
  assert.equal(p1.messages.length, 100);
  assert.equal(p1.more, true);
  assert.deepEqual(bodies(p1.messages), all.slice(30));
  const p2 = (await w.owner.get(`/api/workspaces/${w.ws}/chat/${w.agentId}?before=${p1.messages[0].id}`)).json;
  assert.equal(p2.more, false);
  assert.deepEqual(bodies(p2.messages), all.slice(0, 30));
  assert.equal(new Set([...p2.messages, ...p1.messages].map((m: { id: string }) => m.id)).size, 130);
  await w.h.close();
});

test("1.10.1: the agent's conversation context and history_before keep written order inside a tie", async () => {
  const w = await world();
  const s = await session(w.h, w.token);
  const r = await s.call("read_messages", {});
  assert.equal(r.error, null, r.error ?? "");
  const conv = r.out.conversations.find((c: { person_id: string }) => c.person_id === w.user.id);
  const recent = bodies(conv.recent);
  assert.deepEqual(recent, all.slice(130 - recent.length));
  // page back to the start, 50 at a time: every message once, in order
  let got = recent, first = conv.recent[0].id as string, more = true;
  while (more) {
    const hst = await s.call("read_messages", { history_before: first, person_id: w.user.id });
    assert.equal(hst.error, null, hst.error ?? "");
    if (!hst.out.history.length) break;
    got = [...bodies(hst.out.history), ...got];
    first = hst.out.history[0].id; more = hst.out.more;
  }
  assert.deepEqual(got, all);
  await w.h.close();
});
