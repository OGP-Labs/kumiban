// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0 (SPEC §3.1 editMemory, §6.2d, §11e item 25): shared agent memory. People write it (editMemory), agents
// read it (hello, list_memories, get_memory) and propose entries (propose_memory) that a person adds, edits first or
// declines in the agent owner's main chat. Proposals never show as decisions; every change is one audit row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, auditLog, decisions, dmMessages, memories, notifications } from "../src/server/db/schema.ts";
import { deliverPending } from "../src/server/notify/deliver.ts";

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
const audits = (h: H, target: string) => h.db.select({ action: auditLog.action, actorId: auditLog.actorId }).from(auditLog).where(eq(auditLog.target, target));

test("editMemory: owners and admins add workspace and board entries; members and guests can't; every change is one audit row", async () => {
  const w = await world();
  const add = (b: B, x: Record<string, unknown>) => b.post(w.base, { title: "Stop at PR Review", type: "Rule", why: "People merge.", scope: "workspace", ...x });
  const o = await add(w.owner, {});
  assert.equal(o.status, 201, JSON.stringify(o.json));
  assert.equal(o.json.memory.type, "rule", "stored lower-case");
  assert.equal((await add(w.admin.b, { scope: "board", boardId: w.boardId, title: "Prices unset" })).status, 201);
  assert.equal((await add(w.member.b, {})).status, 403);
  assert.equal((await add(w.member.b, { scope: "board", boardId: w.boardId })).status, 403, "a member adds board entries only through their own agent's proposal");
  assert.equal((await add(w.guest.b, { scope: "board", boardId: w.boardId })).status, 403);
  assert.equal((await add(w.owner, { type: "note" })).status, 400, "four types only");
  assert.equal((await add(w.owner, { scope: "agent" })).status, 400, "no agent scope");

  // everyone in the workspace reads it; canEdit says who may change it
  const l = await w.member.b.get(w.base);
  assert.equal(l.status, 200);
  assert.equal(l.json.memories.length, 2);
  assert.ok(l.json.memories.every((m: { canEdit: boolean }) => !m.canEdit));
  assert.equal(l.json.canAdd, false);
  assert.equal((await w.owner.get(w.base)).json.canAdd, true);
  // a guest sees the board they're on, plus the workspace entries
  assert.equal((await w.guest.b.get(`${w.base}?board=${w.boardId}`)).json.memories.length, 1);

  const id = o.json.memory.id as string;
  assert.equal((await w.member.b.patch(`${w.base}/${id}`, { on: false })).status, 403);
  assert.equal((await w.admin.b.patch(`${w.base}/${id}`, { on: false })).status, 200);
  assert.equal((await w.admin.b.patch(`${w.base}/${id}`, { title: "Stop at PR Review, always" })).status, 200);
  assert.equal((await w.member.b.del(`${w.base}/${id}`)).status, 403);
  assert.equal((await w.owner.del(`${w.base}/${id}`)).status, 200);
  assert.deepEqual((await audits(w.h, id)).map((x) => x.action).sort(), ["memory.created", "memory.deleted", "memory.edited", "memory.turned_off"]);
  // board entries also write a board activity event
  const ev = await w.h.db.select({ type: activityEvents.type }).from(activityEvents).where(eq(activityEvents.boardId, w.boardId));
  assert.ok(ev.some((e) => e.type === "memory_created"));
});

test("cross-workspace and private boards: reads and writes are refused, never revealed", async () => {
  const w = await world();
  const sec = await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private" });
  const secId = sec.json.board.id as string;
  const e = await w.owner.post(w.base, { title: "Secret fact", type: "fact", scope: "board", boardId: secId });
  assert.equal(e.status, 201);
  // an admin who isn't on the private board: not listed, 404 on it, and can't add to it
  assert.ok(!(await w.admin.b.get(w.base)).json.memories.some((m: { id: string }) => m.id === e.json.memory.id));
  assert.equal((await w.admin.b.get(`${w.base}?board=${secId}`)).status, 404);
  assert.equal((await w.admin.b.patch(`${w.base}/${e.json.memory.id}`, { on: false })).status, 404);
  assert.equal((await w.admin.b.post(w.base, { title: "x", type: "fact", scope: "board", boardId: secId })).status, 404);

  // another workspace: its people and agents never reach this one's memory
  const ws2 = (await w.owner.post("/api/workspaces", { name: "Acme" })).json;
  const ws2Id = (ws2.workspace?.id ?? ws2.id) as string;
  const zed = await join(w.h, w.owner, ws2Id, "zed@example.test", "admin");
  assert.equal((await zed.b.get(w.base)).status, 404);
  assert.equal((await zed.b.patch(`${w.base}/${e.json.memory.id}`, { on: false })).status, 404);
  assert.equal((await zed.b.patch(`/api/workspaces/${ws2Id}/memory/${e.json.memory.id}`, { on: false })).status, 404, "scoped by workspace");
  assert.equal((await zed.b.del(`/api/workspaces/${ws2Id}/memory/${e.json.memory.id}`)).status, 404);
  assert.equal((await w.owner.del(`/api/workspaces/${ws2Id}/memory/${e.json.memory.id}`)).status, 404, "not even the owner of both, through the other workspace");
  const ag2 = await zed.b.post(`/api/workspaces/${ws2Id}/agents`, { name: "Other agent", client: "claude_code" });
  assert.equal(ag2.status, 201, JSON.stringify(ag2.json));
  const m2 = mcp(w.h, ag2.json.token);
  await m2.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  assert.match((await m2.call("get_memory", { memory_id: e.json.memory.id })).error ?? "", /not found/);
  assert.equal(((await m2.call("list_memories")).out.memories as unknown[]).length, 0);
  // an agent whose owner can't see the private board doesn't get its entries
  const ag = await agentOf(w.h, w.admin.b, w.ws, "Admin agent");
  assert.ok(!(ag.hello.memory.entries as { id: string }[]).some((x) => x.id === e.json.memory.id));
  assert.match((await ag.call("get_memory", { memory_id: e.json.memory.id })).error ?? "", /not found/);
});

test("hello: workspace entries, then the board's, rules first; off entries left out; the owner's instructions after", async () => {
  const w = await world();
  const add = async (x: Record<string, unknown>) => { const r = await w.owner.post(w.base, { why: "", ...x }); assert.equal(r.status, 201); return r.json.memory.id as string; };
  await add({ title: "B fact", type: "fact", scope: "board", boardId: w.boardId });
  await add({ title: "W pref", type: "preference", scope: "workspace" });
  await add({ title: "W rule", type: "rule", scope: "workspace" });
  const off = await add({ title: "Off", type: "rule", scope: "workspace" });
  await w.owner.patch(`${w.base}/${off}`, { on: false });
  const a = await agentOf(w.h, w.owner, w.ws, "Claude Code · Ana");
  assert.deepEqual((a.hello.memory.entries as { title: string }[]).map((x) => x.title), ["W rule", "W pref", "B fact"]);
  assert.equal(a.hello.memory.truncated, false);
  assert.match(a.hello.memory.note, /CLAUDE\.md or AGENTS\.md/);
  const keys = Object.keys(a.hello);
  assert.ok(keys.indexOf("memory") < keys.indexOf("owner_instructions"), "memory first, then the agent level");
  assert.match(a.instructions, /hello returns memory/);
  assert.match(a.instructions, /CLAUDE\.md or AGENTS\.md stays the place for code rules/);
  const l = await a.call("list_memories", { board_id: "PAY" });
  assert.deepEqual((l.out.memories as { title: string }[]).map((x) => x.title), ["B fact"]);

  // over 4,000 characters: truncated, and the note says call list_memories
  for (let i = 0; i < 12; i++) await add({ title: `Long ${i}`, type: "convention", scope: "workspace", why: "w".repeat(380) });
  const b = await agentOf(w.h, w.owner, w.ws, "Claude Code · Ana 2");
  assert.equal(b.hello.memory.truncated, true);
  assert.match(b.hello.memory.note, /list_memories/);
  assert.equal(b.hello.memory.entries[0].title, "W rule");
  assert.ok(JSON.stringify(b.hello.memory.entries).length < 6000);
  assert.equal(((await b.call("list_memories")).out.memories as unknown[]).length, 15);
});

test("propose_memory → Add to memory: main chat card with the session, bell only, never a decision, audit as the approver", async () => {
  const w = await world();
  const a = await agentOf(w.h, w.owner, w.ws, "Claude Code · Ana");
  const names = (await a.rpc("tools/list")).json.result.tools.map((t: { name: string }) => t.name);
  for (const n of ["list_memories", "get_memory", "propose_memory"]) assert.ok(names.includes(n), n);
  const r = await a.call("propose_memory", { title: "Ask before schema changes", type: "Rule", why: "Migrations are shared.", board_id: "PAY" });
  assert.equal(r.error, null, r.error ?? "");
  assert.equal(r.out.status, "pending");
  const id = r.out.proposal_id as string;
  const [dec] = await w.h.db.select().from(decisions).where(eq(decisions.id, id));
  assert.equal(dec!.kind, "memory");
  assert.equal(dec!.boardId, null, "never on a board");
  assert.equal(dec!.number, null, "no D-number");
  assert.deepEqual(dec!.proposal, { title: "Ask before schema changes", type: "rule", why: "Migrations are shared.", scope: "board", boardId: w.boardId });
  // the main chat (no session thread), with the "from <session>" line
  const [msg] = await w.h.db.select().from(dmMessages).where(eq(dmMessages.decisionId, id));
  assert.equal(msg!.threadSessionId, null);
  const chat = (await w.owner.get(`/api/workspaces/${w.ws}/chat/${a.id}`)).json.messages as { proposal?: Record<string, unknown> }[];
  const p = chat.find((x) => x.proposal)!.proposal!;
  assert.equal(p.kind, "memory");
  assert.equal(p.canAdd, true);
  assert.match(String((p.from as { line: string }).line), /^from northwind\/payments · main$/);
  // not in Decisions lists or counts
  const list = (await w.owner.get(`/api/workspaces/${w.ws}/decisions`)).json;
  assert.ok(!JSON.stringify(list).includes(id));
  const sum = (await w.owner.get(`/api/workspaces/${w.ws}/decisions/summary`)).json;
  assert.ok(!JSON.stringify(sum).includes(id));
  // bell yes; email and Slack never
  const [n] = await w.h.db.select().from(notifications).where(eq(notifications.decisionId, id));
  assert.ok(n);
  const deps = { db: w.h.db, env: w.h.env, mailer: w.h.mailer };
  w.h.clock.advance(11 * 60e3);
  await deliverPending(deps, w.h.clock.now());
  assert.ok(!w.h.mailer.sent.some((m) => /schema change|memory/i.test(m.subject + m.text)), "no email for a memory proposal");

  // Edit first, then add: the approver is the person; the author is the agent
  const add = await w.owner.post(`/api/proposals/${id}/add-memory`, { title: "Ask before any schema change" });
  assert.equal(add.status, 201, JSON.stringify(add.json));
  assert.equal(add.json.proposal.status, "added");
  assert.equal(add.json.proposal.edited, true);
  const [m] = await w.h.db.select().from(memories).where(eq(memories.id, add.json.memory.id));
  assert.equal(m!.authorType, "agent");
  assert.equal(m!.authorId, a.id);
  assert.equal(m!.addedById, w.user.id);
  assert.equal(m!.proposalId, id);
  assert.deepEqual((await audits(w.h, m!.id)).map((x) => [x.action, x.actorId]), [["memory.created", w.user.id]]);
  assert.equal((await w.owner.post(`/api/proposals/${id}/add-memory`, {})).status, 409);
  const g = await a.call("get_decision", { decision_id: id });
  assert.equal(g.out.answer, "added");
  assert.equal(g.out.memory_id, m!.id);
  const rm = await a.call("read_messages", {});
  assert.ok(JSON.stringify(rm.out).includes(id));
});

test("propose_memory: decline, the owner-or-admin rule, the member's own board entries, the cap", async () => {
  const w = await world();
  // a member's agent proposes a workspace entry: the member can't add it, an admin can; the member may decline
  const a = await agentOf(w.h, w.member.b, w.ws, "Claude Code · Omar");
  const ws1 = await a.call("propose_memory", { title: "Write like a person", type: "convention", scope: "workspace" });
  assert.equal(ws1.error, null, ws1.error ?? "");
  assert.match(ws1.out.note, /An owner or admin adds this/);
  const card = (await w.member.b.get(`/api/workspaces/${w.ws}/chat/${a.id}`)).json.messages.find((x: { proposal?: unknown }) => x.proposal).proposal;
  assert.equal(card.canAdd, false);
  assert.equal(card.addNote, "An owner or admin adds this");
  assert.equal((await w.member.b.post(`/api/proposals/${ws1.out.proposal_id}/add-memory`, {})).status, 403);
  const pend = (await w.admin.b.get(w.base)).json.pending as { id: string; canAdd: boolean }[];
  assert.ok(pend.some((x) => x.id === ws1.out.proposal_id && x.canAdd), "listed for admins");
  assert.ok(!((await w.guest.b.get(w.base)).json.pending as { id: string }[]).some((x) => x.id === ws1.out.proposal_id));
  assert.equal((await w.guest.b.post(`/api/proposals/${ws1.out.proposal_id}/decline`, {})).status, 404);
  assert.equal((await w.admin.b.post(`/api/proposals/${ws1.out.proposal_id}/add-memory`, {})).status, 201);

  // the same member adds their own agent's board entry
  const b1 = await a.call("propose_memory", { title: "PAY deploys on Tuesdays", type: "fact", board_id: "PAY" });
  assert.equal((await w.member.b.post(`/api/proposals/${b1.out.proposal_id}/add-memory`, {})).status, 201);
  // and may edit that entry (their own agent's), but not move it to the workspace
  const mine = ((await w.member.b.get(w.base)).json.memories as { id: string; title: string; canEdit: boolean }[]).find((x) => x.title === "PAY deploys on Tuesdays")!;
  assert.equal(mine.canEdit, true);
  assert.equal((await w.member.b.patch(`${w.base}/${mine.id}`, { why: "Release train." })).status, 200);
  assert.equal((await w.member.b.patch(`${w.base}/${mine.id}`, { scope: "workspace" })).status, 403);

  // decline with a reason: the agent reads it
  const d1 = await a.call("propose_memory", { title: "Tabs not spaces", type: "preference", board_id: "PAY" });
  const dec = await w.member.b.post(`/api/proposals/${d1.out.proposal_id}/decline`, { note: "Repo rule, not team rule" });
  assert.equal(dec.status, 200);
  assert.equal(dec.json.proposal.status, "declined");
  const g = await a.call("get_decision", { decision_id: d1.out.proposal_id });
  assert.equal(g.out.answer, "declined");
  assert.equal(g.out.note, "Repo rule, not team rule");
  assert.equal((await w.h.db.select().from(memories).where(and(eq(memories.workspaceId, w.ws), eq(memories.title, "Tabs not spaces")))).length, 0);

  // at most 5 pending per agent
  for (let i = 0; i < 5; i++) assert.equal((await a.call("propose_memory", { title: `P${i}`, type: "fact" })).error, null);
  assert.match((await a.call("propose_memory", { title: "P6", type: "fact" })).error ?? "", /5 memory proposals/);
  // an agent can't propose for a board it can't see, or with an unknown type
  assert.match((await a.call("propose_memory", { title: "x", type: "fact", board_id: "NOPE" })).error ?? "", /not found|not visible/);
  assert.ok((await a.call("propose_memory", { title: "x", type: "note" })).error);
});
