// SPDX-License-Identifier: FSL-1.1-MIT
// 1.3.2 (SPEC §6.2d): memory types feedback and lesson.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) })).status, 201);
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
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
async function agentOf(h: H, b: B, ws: string, name: string, board = "PAY") {
  const a = await b.post(`/api/workspaces/${ws}/agents`, { name, client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const m = mcp(h, a.json.token);
  const init = await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const hi = await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: board });
  assert.equal(hi.error, null, hi.error ?? "");
  return { ...m, id: a.json.agent.id as string, hello: hi.out, instructions: String(init.json.result?.instructions ?? "") };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" });
  const boardId = r.json.board.id as string;
  const admin = await join(h, owner, ws, "lena@example.test", "admin");
  const member = await join(h, owner, ws, "omar@example.test", "member");
  const guest = await join(h, owner, ws, "gus@example.test", "guest", boardId);
  return { h, owner, ws, user, boardId, admin, member, guest, base: `/api/workspaces/${ws}/memory` };
}

test("feedback and lesson: people add them, hello and list_memories return them, propose_memory takes them", async () => {
  const w = await world();
  const fb = await w.owner.post(w.base, { title: "Short PR descriptions", type: "Feedback", why: "Ana prefers three lines.", scope: "workspace" });
  assert.equal(fb.status, 201, JSON.stringify(fb.json));
  assert.equal(fb.json.memory.type, "feedback");
  const ls = await w.owner.post(w.base, { title: "Run migrations in order", type: "lesson", why: "A migration ran before its parent. Generate them one at a time.", scope: "board", boardId: w.boardId });
  assert.equal(ls.status, 201, JSON.stringify(ls.json));
  assert.equal((await w.owner.patch(`${w.base}/${fb.json.memory.id}`, { type: "lesson" })).status, 200, "an entry can change to a new type");
  assert.equal((await w.owner.patch(`${w.base}/${fb.json.memory.id}`, { type: "feedback" })).status, 200);
  const l = (await w.member.b.get(w.base)).json.memories as { type: string; typeLabel?: string }[];
  assert.deepEqual(l.map((m) => m.type).sort(), ["feedback", "lesson"]);

  const a = await agentOf(w.h, w.owner, w.ws, "Claude Code · Ana");
  assert.deepEqual((a.hello.memory.entries as { type: string }[]).map((x) => x.type), ["feedback", "lesson"], "workspace first, then the board");
  const lm = await a.call("list_memories");
  assert.deepEqual((lm.out.memories as { type: string; why: string }[]).map((x) => x.type).sort(), ["feedback", "lesson"]);
  const tools = (await a.rpc("tools/list")).json.result.tools as { name: string; description: string; inputSchema: { properties: { type?: { enum?: string[] } } } }[];
  const pm = tools.find((t) => t.name === "propose_memory")!;
  assert.deepEqual(pm.inputSchema.properties.type!.enum, ["rule", "convention", "lesson", "feedback", "fact", "preference"]);
  assert.match(pm.description, /lesson: something that went wrong; why says what happened and what to do instead/);
  const p = await a.call("propose_memory", { title: "Check the stash is ours", type: "Lesson", why: "Popped another session's stash. Use a WIP commit instead." });
  assert.equal(p.error, null, p.error ?? "");
  const bad = await a.call("propose_memory", { title: "x", type: "note" });
  assert.match(String(bad.error), /type is one of rule, convention, lesson, feedback, fact, preference/);
  const pb = String((await a.rpc("resources/read", { uri: "kumiban://playbook" })).json.result.contents[0].text);
  assert.match(pb, /Use `feedback` for/);
  assert.match(pb, /Use `lesson` after something went wrong/);
});
