// SPDX-License-Identifier: FSL-1.1-MIT
// 1.24.1: the chat panel's background refreshes read less. An agent's presence ping (once a minute) and its session
// changes refresh only the header and the To picker (?part=agent: no messages, no proposal sweep); a new message or
// receipt reads the thread. Counted from the request log's queries and rows, which tests meter like production.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import { agents, workspaceMembers } from "../src/server/db/schema.ts";
import type { Role } from "../src/server/db/schema.ts";
import { boardsFor } from "../src/server/agents/core.ts";
import { visibleBoards } from "../src/server/routes/boards.ts";
import type { H } from "./helpers.ts";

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
    assert.ok(!res.isError, String(res.content[0].text));
    return JSON.parse(res.content[0].text);
  };
  return { rpc, call };
}

// the request log line's counters for one call
async function counted<T>(fn: () => Promise<T>): Promise<{ out: T; queries: number; rows: number }> {
  const lines: string[] = [], orig = console.log;
  console.log = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
  let out: T;
  try { out = await fn(); } finally { console.log = orig; }
  const reqs = lines.map((l) => { try { return JSON.parse(l) as { msg?: string; queries?: number; rows?: number }; } catch { return {}; } }).filter((l) => l.msg === "request");
  assert.equal(reqs.length, 1, lines.join("\n"));
  return { out, queries: reqs[0]!.queries!, rows: reqs[0]!.rows! };
}

async function world() {
  const h = await harness({ logRequests: true });
  const { b: owner, workspaceId: ws } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const card = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card;
  const a = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code", boardScope: [boardId] })).json;
  const agent = mcp(h, a.token);
  await agent.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await agent.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  await agent.call("set_working", { card_id: card.id });
  const url = `/api/workspaces/${ws}/chat/${a.agent.id}`;
  for (let i = 0; i < 12; i++) assert.equal((await owner.post(`${url}/messages`, { body: `note ${i}`, refs: [{ type: "card", id: card.id }] })).status, 201);
  await agent.call("read_messages");
  return { h, owner, ws, url };
}

test("chat: the presence refresh (?part=agent) reads far less than a full load and leaves the messages out", async () => {
  const w = await world();
  const fullLoad = await counted(() => w.owner.get(w.url));
  assert.equal(fullLoad.out.status, 200);
  const part = await counted(() => w.owner.get(`${w.url}?part=agent`));
  assert.equal(part.out.status, 200);
  const f = fullLoad.out.json, p = part.out.json;
  assert.equal(p.messages, undefined, "no messages in a presence refresh");
  // everything else is the same as a full load
  for (const k of ["agent", "busy", "boards", "targets", "lastSessionId"]) assert.deepEqual(p[k], f[k], k);
  assert.ok(f.messages.length >= 12);
  // measured in this world: 1.24.0's full load ran 29 queries for 36 rows. The shared boards are now read once (26 / 33),
  // and the presence refresh skips the sweep and the thread (18 / 17)
  assert.ok(fullLoad.queries <= 26, `a full load ran ${fullLoad.queries} queries (1.24.0: 29)`);
  assert.ok(part.queries <= 18, `part=agent ran ${part.queries} queries (a full load: ${fullLoad.queries})`);
  assert.ok(part.rows <= fullLoad.rows - f.messages.length, `part=agent read ${part.rows} rows, none of the thread's (a full load: ${fullLoad.rows})`);
  await w.h.close();
});

test("chat: the shared boards are still the agent's boards the person can see, when the agent belongs to someone else", async () => {
  const w = await world();
  const inv = await w.owner.post(`/api/workspaces/${w.ws}/invitations`, { email: "marek@example.test", role: "member" });
  assert.equal(inv.status, 201, JSON.stringify(inv.json));
  const member = browser(w.h);
  assert.equal((await member.post(`/api/invitations/${linkToken(w.h, "marek@example.test", "invite")}/accept`, { name: "Marek Example", password: "a long passphrase" })).status, 200);
  // the owner's private board (the member's agent can't see it) and the member's own private board
  await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private" });
  await member.post(`/api/workspaces/${w.ws}/boards`, { name: "Notes", prefix: "NOT", visibility: "private" });
  await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Growth", prefix: "GRO" });
  const a = (await member.post(`/api/workspaces/${w.ws}/agents`, { name: "Claude Code · Marek", client: "claude_code" })).json.agent;
  const [agent] = await w.h.db.select().from(agents).where(eq(agents.id, a.id));
  const [me] = await w.h.db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, w.ws), eq(workspaceMembers.userId, agent!.ownerId)));
  const [ownerRow] = await w.h.db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, w.ws), eq(workspaceMembers.role, "owner")));
  // 1.24.0's two reads: the agent's boards (agentSees with its owner's role), kept where the person can see them
  const agentSide = await boardsFor({ d: { db: w.h.db } as never, agent: agent!, owner: { userId: agent!.ownerId, role: me!.role as Role, name: "", title: null } });
  const mine = new Set((await visibleBoards(w.h.db, w.ws, { userId: ownerRow!.userId, role: ownerRow!.role as Role })).map((b) => b.id));
  const want = agentSide.filter((b) => mine.has(b.id)).map((b) => b.prefix);
  const got = (await w.owner.get(`/api/workspaces/${w.ws}/chat/${a.id}`)).json.boards.map((b: { prefix: string }) => b.prefix);
  assert.deepEqual(got, want);
  assert.ok(got.includes("PAY") && got.includes("GRO") && !got.includes("SEC"), JSON.stringify(got));
  await w.h.close();
});

test("the web refreshes only what an event says changed", async () => {
  const fs = await import("node:fs"), path = await import("node:path");
  const read = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "..", f), "utf8");
  const chat = read("src/web/ui/chat.tsx"), boards = read("src/web/ui/boards.tsx"), live = read("src/web/integration/live.ts");
  assert.match(live, /fn: \(events: LiveEvent\[\]\) => void/, "useLive hands over the events that matched");
  assert.match(chat, /es\.every\(\(e\) => e\.type === "agents"\) \? loadAgent\(\) : load\(\)/, "an agent event alone refreshes the agent, not the thread");
  assert.match(chat, /loadConversationAgent<.+?>\(ws\.id, agentId\)\.then\(\(c\) => \{ setConv\(\(prev\) => \(prev \? \{ \.\.\.prev, \.\.\.c \} : prev\)\)/, "the thread on screen is kept");
  assert.match(boards, /if \(es\.some\(\(e\) => e\.type !== "agents"\)\) void reload\(\)/, "an agent event doesn't reload the board list");
});
