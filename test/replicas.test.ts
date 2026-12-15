// SPDX-License-Identifier: FSL-1.1-MIT
// Long-poll wake-ups across replicas (SPEC §6, §9): an agent waiting on one app server returns within moments when the
// answer or the chat message is written on another. Two apps share one in-memory Postgres; each has its own Hub and
// LISTEN, so the only way the waiting one hears early is the wake-up sent through NOTIFY (otherwise its 5 s re-check).
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { Hub } from "../src/server/realtime.ts";
import { finishRemovals, UNDO_MS } from "../src/server/removals.ts";

function mcp(h: H, token: string) {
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
  return { rpc, call };
}
async function session(h: H, token: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  assert.equal(r.error, null);
  return { ...m, id: r.out.session as string };
}
// server A runs the agent's session; the person's browser talks to server B with the same sign-in
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" });
  const boardId = r.json.board.id as string;
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const rep = await h.replica();
  const onB = browser({ ...h, app: rep.app });
  onB.cookie = owner.cookie;
  return { h, ws, boardId, agentId: a.json.agent.id as string, token: a.json.token as string, onB };
}

test("get_decision wait on one replica returns within moments of an answer on another", async () => {
  const w = await world();
  const m = await session(w.h, w.token);
  const q = await m.call("ask_person", { board_id: "PAY", question: "Ship it?", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
  assert.equal(q.error, null, q.error ?? "");
  const id = q.out.decision_id as string;
  const pending = m.call("get_decision", { decision_id: id, wait_seconds: 20 });
  await new Promise((r) => setTimeout(r, 200)); // the long-poll is asleep on A
  const t0 = Date.now();
  assert.equal((await w.onB.post(`/api/decisions/${id}/answer`, { option: "A" })).status, 200);
  const r = await pending;
  assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms`);
  assert.equal(r.out.status, "resolved");
  assert.equal(r.out.answer_label, "Yes");
  // a withdraw on B reaches a second wait on A once its Undo window has passed (SPEC §11d item 22): the job that
  // finishes the withdraw wakes it
  assert.equal((await w.onB.post(`/api/decisions/${id}/reopen`)).status, 200);
  const again = m.call("get_decision", { decision_id: id, wait_seconds: 20 });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await w.onB.post(`/api/decisions/${id}/withdraw`)).status, 200);
  await new Promise((r) => setTimeout(r, 300)); // still waiting: inside the window the agent sees it open
  w.h.clock.advance(UNDO_MS);
  const t1 = Date.now();
  await finishRemovals({ db: w.h.db, env: w.h.env, mailer: w.h.mailer, now: w.h.clock.now, storage: w.h.storage }, w.h.clock.now());
  assert.equal((await again).out.status, "withdrawn");
  assert.ok(Date.now() - t1 < 1500, `took ${Date.now() - t1} ms`);
  await w.h.close();
});

test("read_messages wait on one replica returns within moments of a person's chat message on another", async () => {
  const w = await world();
  const s = await session(w.h, w.token);
  const waiting = s.call("read_messages", { wait: 20, since: Date.parse("2030-01-01") });
  await new Promise((r) => setTimeout(r, 200));
  const t0 = Date.now();
  const sent = await w.onB.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "ping", sessionId: s.id, boardId: w.boardId });
  assert.equal(sent.status, 201, JSON.stringify(sent.json));
  const woke = await waiting;
  assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms`);
  assert.deepEqual(woke.out.direct_messages.map((x: { text: string }) => x.text), ["ping"]);
  await w.h.close();
});

test("the hub wakes its waiters for a wake message, ignores junk, and wakes everyone after a reconnect", async () => {
  const hub = new Hub();
  const woken: string[] = [];
  const nap = (k: string) => hub.wakes.sleep([k], 10e3).then(() => { woken.push(k); });
  const a = nap("d:1"), b = nap("a:2"), c = nap("d:3");
  hub.receive(JSON.stringify({ wake: ["d:1", "a:2", 7] }));
  hub.receive("not json");
  hub.receive("null");
  await Promise.all([a, b]);
  assert.deepEqual(woken.sort(), ["a:2", "d:1"]);
  assert.equal(hub.seq, 0, "wake messages are not browser events");
  hub.reconnected();
  await c;
  assert.deepEqual(woken.sort(), ["a:2", "d:1", "d:3"]);
});
