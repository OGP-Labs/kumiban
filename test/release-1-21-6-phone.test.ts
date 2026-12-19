// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.6: a subagent's hello on its parent's own session (it shares the parent's MCP connection) leaves that session's
// repository, branch and board alone (SPEC §6.2 hello parent_session); the chat's To row reads a session the Kumiban
// plugin wakes the way the session chat and the Agents page do (SPEC §11l).
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentSessions } from "../src/server/db/schema.ts";
import { PUSH_LINE, chatStatus, restatus } from "../src/shared/session-status.ts";
import type { SessionClock, SessionStatus } from "../src/shared/session-status.ts";

type Out = { error: string | null; out: any };
function mcp(h: { app: H["app"] }, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return { status: r.status, json: r.status === 200 ? await r.json() : await r.text() };
  };
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Out> => {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const res = r.json.result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
  return { rpc, call };
}
async function ok(p: Promise<Out>) { const r = await p; assert.equal(r.error, null, r.error ?? ""); return r.out; }
async function session(h: H, token: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  return m;
}
const row = async (h: H, id: string) => (await h.db.select().from(agentSessions).where(eq(agentSessions.id, id)))[0]!;

async function world() {
  const h = await harness();
  const { b: lena, workspaceId: ws } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  assert.equal((await lena.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).status, 201);
  assert.equal((await lena.post(`/api/workspaces/${ws}/boards`, { name: "Web", prefix: "WEB", template: "blank" })).status, 201);
  const a = await lena.post(`/api/workspaces/${ws}/agents`, { name: "Robo", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  return { h, token: a.json.token as string };
}

test("hello naming its own session (a subagent on its parent's connection) keeps the session's repository, branch and board", async () => {
  const w = await world();
  const me = await session(w.h, w.token);
  const first = await ok(me.call("hello", { repo: "acme/payments", branch: "main", cwd: "/work/payments", task: "Retries", board_id: "PAY", push: "channel" }));
  const id = first.session as string;
  // the subagent, from its worktree: same repository, its own branch; then another repository and board
  for (const args of [{ repo: "acme/payments", branch: "worktree-agent-1", cwd: "/work/payments/.worktrees/agent-1", task: "Run the tests" }, { repo: "acme/web", branch: "feat/x", board_id: "WEB" }]) {
    const sub = await ok(me.call("hello", { ...args, parent_session: id }));
    assert.equal(sub.session, id);
    assert.equal(sub.repo, "acme/payments");
    assert.equal(sub.board?.id, "PAY");
    assert.match(sub.parent_session_note, /this session/);
    assert.match(sub.parent_session_note, /keeps its repository, branch and board/);
    const r = await row(w.h, id);
    assert.deepEqual([r.repo, r.branch, r.cwd, r.task, r.push, r.parentSessionId], ["acme/payments", "main", "/work/payments", "Retries", "channel", null]);
    assert.equal(r.boardFrom, "picked");
  }
  await w.h.close();
});

test("hello without parent_session, with an unknown parent, and a restart's hello still set the session", async () => {
  const w = await world();
  const me = await session(w.h, w.token);
  const id = (await ok(me.call("hello", { repo: "acme/payments", branch: "main", board_id: "PAY" }))).session as string;
  // the conversation moved on deliberately: a plain hello changes it
  await ok(me.call("hello", { repo: "acme/payments", branch: "feat/retries", board_id: "PAY" }));
  assert.equal((await row(w.h, id)).branch, "feat/retries");
  const fresh = await session(w.h, w.token);
  const fid = (await ok(fresh.call("hello", { repo: "acme/web", branch: "main", board_id: "WEB" }))).session as string;
  const again = await session(w.h, w.token);
  const aid = (await ok(again.call("hello", { repo: "acme/web", branch: "dev", board_id: "WEB", parent_session: "00000000-0000-4000-8000-000000000000" }))).session as string;
  assert.equal((await row(w.h, aid)).branch, "dev", "an unknown parent is ignored and the hello still sets the session");
  // a restart: a new MCP session resumes the old one with the conversation's hello
  const restarted = await session(w.h, w.token);
  const out = await ok(restarted.call("hello", { repo: "acme/web", branch: "main", board_id: "WEB", resume_session: fid }));
  assert.equal(out.resumed?.from_session, fid);
  assert.deepEqual([(await row(w.h, out.session)).repo, (await row(w.h, out.session)).branch], ["acme/web", "main"]);
  await w.h.close();
});

test("chat status: a Listening session the plugin wakes reads the push line; others the status text", () => {
  const now = Date.parse("2026-12-19T12:00:00Z"), iso = (ms: number) => new Date(now - ms).toISOString();
  type Row = { clock: SessionClock; status?: SessionStatus; woken?: boolean };
  const pushed = restatus<Row>({ clock: { lastSeenAt: iso(10e3), push: "channel", streamSeenAt: iso(5e3), streamedAt: iso(600e3), listenedAt: iso(3600e3) } }, now);
  assert.equal(pushed.woken, true);
  assert.deepEqual(chatStatus(pushed, now), { text: "Listening", push: true });
  assert.equal(PUSH_LINE, "Woken when something arrives");
  // its stream closed: no longer woken, so no push line
  const gone = restatus<Row>({ clock: { lastSeenAt: iso(10e3), push: "channel", streamSeenAt: iso(200e3), streamedAt: iso(600e3), listenedAt: iso(30e3) } }, now);
  assert.equal(gone.woken, false);
  assert.deepEqual(chatStatus(gone, now), { text: "Listening · Replies at its next check", push: false });
  // a session that checks by polling, and an idle one
  assert.deepEqual(chatStatus({ status: "listening" }, now), { text: "Listening · Replies at its next check", push: false });
  assert.equal(chatStatus({ status: "idle", lastSeenAt: iso(3 * 3600e3) }, now).text, "Idle · last seen 3 h ago · It reads this when it next checks");
  assert.equal(chatStatus({ status: "working", woken: true }, now).push, false, "only Listening gets the push line");
});
