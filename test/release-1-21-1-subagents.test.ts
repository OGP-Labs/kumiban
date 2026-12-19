// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.1 (SPEC §6.2 hello parent_session, §11l): a subagent names the session that started it. Only an open session of
// the same agent in the same workspace counts; anything else is ignored with a note and hello still succeeds. The
// Agents page and the chat's To picker list a subagent under its open parent and count it apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentSessions } from "../src/server/db/schema.ts";
import { sessCountText } from "../src/shared/session-status.ts";
import { splitSessions, toLabel } from "../src/web/ui/lib/session-rows.ts";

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
async function hello(h: H, token: string, extra: Record<string, unknown> = {}) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const out = await ok(m.call("hello", { repo: "acme/payments", branch: "main", board_id: "PAY", ...extra }));
  return Object.assign(m, { id: out.session as string, out });
}
const parentOf = async (h: H, id: string) => (await h.db.select({ p: agentSessions.parentSessionId }).from(agentSessions).where(eq(agentSessions.id, id)))[0]?.p ?? null;

async function world() {
  const h = await harness();
  const { b: lena, workspaceId: ws } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  assert.equal((await lena.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).status, 201);
  const agent = async (w: string, name: string) => {
    const a = await lena.post(`/api/workspaces/${w}/agents`, { name, client: "claude_code" });
    assert.equal(a.status, 201, JSON.stringify(a.json));
    return { id: a.json.agent.id as string, token: a.json.token as string };
  };
  const two = (await lena.post("/api/workspaces", { name: "Acme Ops" })).json.workspace.id as string;
  assert.equal((await lena.post(`/api/workspaces/${two}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).status, 201);
  return { h, lena, ws, robo: await agent(ws, "Robo"), helper: await agent(ws, "Helper"), far: await agent(two, "Far") };
}

test("hello parent_session: an open session of the same agent and workspace is the parent; the web gets parentId", async () => {
  const w = await world();
  const top = await hello(w.h, w.robo.token, { branch: "feat/retries" });
  const sub = await hello(w.h, w.robo.token, { parent_session: top.id.toUpperCase(), task: "Running the tests" });
  assert.equal(sub.out.parent_session, top.id);
  assert.equal(sub.out.parent_session_note, undefined);
  assert.equal(await parentOf(w.h, sub.id), top.id);
  // a later hello without it keeps the parent
  await ok(sub.call("hello", { repo: "acme/payments", branch: "main", board_id: "PAY" }));
  assert.equal(await parentOf(w.h, sub.id), top.id);
  // the Agents page rows carry parentId
  const ag = (await w.lena.get(`/api/workspaces/${w.ws}/agents`)).json.agents.find((a: { id: string }) => a.id === w.robo.id);
  assert.equal(ag.sessions.find((s: { id: string }) => s.id === sub.id).parentId, top.id);
  assert.equal(ag.sessions.find((s: { id: string }) => s.id === top.id).parentId, null);
  // ON DELETE SET NULL: the parent row going clears the link, never the subagent
  await w.h.db.delete(agentSessions).where(eq(agentSessions.id, top.id));
  assert.equal(await parentOf(w.h, sub.id), null);
  await w.h.close();
});

test("hello parent_session: another agent, another workspace, an ended, unknown, malformed or own id is ignored with a note", async () => {
  const w = await world();
  const top = await hello(w.h, w.robo.token);
  const other = await hello(w.h, w.helper.token);
  const far = await hello(w.h, w.far.token);
  const ended = await hello(w.h, w.robo.token);
  await w.h.db.update(agentSessions).set({ endedAt: new Date(w.h.clock.now().getTime() - 1000) }).where(eq(agentSessions.id, ended.id));
  const cases: [string, string, RegExp][] = [
    [w.helper.token, top.id, /not a session of this agent/], // Helper names Robo's session
    [w.robo.token, other.id, /not a session of this agent/], // Robo names Helper's
    [w.robo.token, far.id, /not a session of this agent/], // another workspace
    [w.robo.token, ended.id, /has ended/],
    [w.robo.token, "00000000-0000-4000-8000-000000000000", /not a session of this agent/],
    [w.robo.token, "not-a-uuid", /not a session id/],
  ];
  for (const [token, parent, why] of cases) {
    const s = await hello(w.h, token, { parent_session: parent });
    assert.match(s.out.parent_session_note, /^parent_session ignored: /);
    assert.match(s.out.parent_session_note, why);
    assert.equal(s.out.parent_session, undefined);
    assert.equal(await parentOf(w.h, s.id), null, parent);
  }
  // its own id (a subagent sharing its parent's connection), and a parent that is this session's subagent
  const me = await hello(w.h, w.robo.token);
  assert.match((await ok(me.call("hello", { repo: "acme/payments", board_id: "PAY", parent_session: me.id }))).parent_session_note, /this session/);
  const kid = await hello(w.h, w.robo.token, { parent_session: me.id });
  assert.equal(kid.out.parent_session, me.id);
  assert.match((await ok(me.call("hello", { repo: "acme/payments", board_id: "PAY", parent_session: kid.id }))).parent_session_note, /subagent of this one/);
  assert.equal(await parentOf(w.h, me.id), null);
  await w.h.close();
});

test("hello without parent_session is unchanged: no parent, no note; REST hello takes it too", async () => {
  const w = await world();
  const s = await hello(w.h, w.robo.token);
  assert.equal("parent_session" in s.out, false);
  assert.equal("parent_session_note" in s.out, false);
  assert.equal(await parentOf(w.h, s.id), null);
  const r = await w.h.app.request("/v1/hello", { method: "POST", headers: { authorization: `Bearer ${w.robo.token}`, "content-type": "application/json" }, body: JSON.stringify({ repo: "acme/payments", board_id: "PAY", parent_session: "nope" }) });
  assert.equal(r.status, 200);
  assert.match((await r.json()).parent_session_note, /not a session id/);
  // zod: too long is a 400, like any other input
  const long = await w.h.app.request("/v1/hello", { method: "POST", headers: { authorization: `Bearer ${w.robo.token}`, "content-type": "application/json" }, body: JSON.stringify({ repo: "acme/payments", parent_session: "x".repeat(101) }) });
  assert.equal(long.status, 400);
  await w.h.close();
});

// pure: the Agents page order, the one count and the To picker label (prototype orderSess, sessCountText, sessToLabel)
test("subagents sit under their open parent, count apart, and read 'Subagent of <branch>'", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 11, 19, 10, m)).toISOString();
  const a = { id: "a", sessionId: "a", status: "idle" as const, startedAt: at(1), branch: "feat/retries", boardName: "Payments", repo: "acme/payments", task: null };
  const b = { id: "b", sessionId: "b", status: "working" as const, startedAt: at(2), branch: "main", boardName: "Payments", repo: "acme/payments", task: null };
  const c = { id: "c", sessionId: "c", parentId: "a", status: "working" as const, startedAt: at(3), branch: "feat/retries", boardName: "Payments", repo: "acme/payments", task: "tests" };
  const d = { id: "d", sessionId: "d", parentId: "c", status: "listening" as const, startedAt: at(4), branch: null, boardName: "Payments", repo: "acme/payments", task: null };
  const { open, parent } = splitSessions([d, c, b, a]);
  assert.deepEqual(open.map((s) => s.id), ["b", "a", "c", "d"], "live, then idle; each subagent right under its parent");
  assert.equal(parent.get(c), a);
  assert.equal(parent.get(d), c);
  assert.equal(sessCountText([a, b, c, d]), "1 working · 1 idle · 2 subagents");
  assert.equal(sessCountText([a, c]), "1 idle · 1 subagent");
  assert.equal(toLabel(c, [a, b, c, d]), "Subagent of feat/retries");
  assert.equal(toLabel(d, [a, b, c, d]), "Subagent of feat/retries", "the parent's branch");
  assert.equal(toLabel(b, [a, b, c, d]), "Payments · main", "another open top-level session on the board adds the branch");
  assert.equal(toLabel(a, [a, c]), "Payments", "a subagent doesn't make its parent add the branch");
  // the parent ended: a session of its own
  const gone = { ...a, status: "ended" as const };
  const s2 = splitSessions([gone, c]);
  assert.equal(s2.parent.size, 0);
  assert.deepEqual(s2.open.map((s) => s.id), ["c"]);
  assert.equal(sessCountText([gone, c]), "1 working");
  assert.equal(toLabel(c, [gone, c]), "Payments");
  // two sessions naming each other: one stays on top
  const x = { ...a, id: "x", sessionId: "x", parentId: "y" }, y = { ...b, id: "y", sessionId: "y", parentId: "x" };
  assert.equal(splitSessions([x, y]).open.length, 2);
  assert.equal(splitSessions([x, y]).parent.size, 1);
});
