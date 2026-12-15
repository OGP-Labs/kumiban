// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0 (SPEC §6.2): the default playbook over MCP. The playbook resource, the listen prompt, hello's pointer,
// and a scripted agent that follows the playbook (hello → set_working → ask_person → read_messages →
// propose_memory), checked against the board state it leaves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { cards, checklistItems, checklists, decisions, sessionCards } from "../src/server/db/schema.ts";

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
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  return { h, owner, ws, boardId: r.json.board.id as string, agentId: a.json.agent.id as string, m: mcp(h, a.json.token) };
}

test("initialize: version 1.3.0, the instructions point at the playbook; resources/list and read serve it as Markdown", async () => {
  const w = await world();
  const init = await w.m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "t" } });
  assert.equal(init.json.result.serverInfo.version, "1.3.0");
  assert.match(init.json.result.instructions, /The full playbook is the resource kumiban:\/\/playbook/);
  const list = (await w.m.rpc("resources/list")).json.result.resources as { uri: string; mimeType: string }[];
  assert.deepEqual(list.map((r) => r.uri), ["kumiban://inbox", "kumiban://playbook"]);
  assert.equal(list[1]!.mimeType, "text/markdown");
  const read = (await w.m.rpc("resources/read", { uri: "kumiban://playbook" })).json.result.contents[0];
  assert.equal(read.mimeType, "text/markdown");
  assert.match(read.text, /^# Agent playbook/);
  assert.match(read.text, /A good decision/);
  assert.equal((await w.m.rpc("resources/read", { uri: "kumiban://nope" })).json.error.code, -32002);
  await w.h.close();
});

test("a scripted agent follows the playbook and leaves the board in the expected state", async () => {
  const w = await world();
  await w.m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "t" } });
  // hello lists the prompts and says where the playbook is
  const hi = await w.m.call("hello", { repo: "acme/pay", branch: "main", task: "retry webhooks", board_id: "PAY" });
  assert.equal(hi.error, null, hi.error ?? "");
  assert.deepEqual(hi.out.prompts.map((p: { name: string }) => p.name), ["listen"]);
  assert.match(hi.out.how_to, /kumiban:\/\/playbook/);
  // listen is the only prompt; the methodology prompts are gone
  const names = (await w.m.rpc("prompts/list")).json.result.prompts as { name: string; arguments: unknown[] }[];
  assert.deepEqual(names.map((p) => [p.name, p.arguments.length]), [["listen", 0]]);
  for (const n of ["triage", "plan", "status"]) assert.equal((await w.m.rpc("prompts/get", { name: n })).json.error.code, -32602, n);
  // a card with its steps on a named checklist, then set_working on it
  const c = await w.m.call("create_card", { title: "Retry failed webhooks", add_items: [{ text: "Retry queue", checklist_title: "Server" }, { text: "Last error", checklist_title: "Web" }] });
  assert.equal(c.error, null, c.error ?? "");
  const sw = await w.m.call("set_working", { card_id: c.out.id, note: "retry queue" });
  assert.equal(sw.error, null, sw.error ?? "");
  // one decision on the card, with a recommendation; the owner answers it
  const ask = await w.m.call("ask_person", { card_id: c.out.id, question: "Retry for 24 or 72 hours?", context: "I recommend 24 hours.",
    options: [{ label: "24 hours", recommended: true }, { label: "72 hours" }], wait_seconds: 0 });
  assert.equal(ask.error, null, ask.error ?? "");
  const decId = ask.out.decision_id as string;
  assert.equal((await w.owner.post(`/api/decisions/${decId}/answer`, { option: "A" })).status, 200);
  // read_messages brings the answer
  const rm = await w.m.call("read_messages", {});
  assert.ok((rm.out.needs_agent as { decision_id: string }[]).some((d) => d.decision_id === decId));
  // and the agent proposes what it learned as memory
  const pm = await w.m.call("propose_memory", { title: "Retry windows are 24 hours", type: "Fact", why: "Decided on the retry card." });
  assert.equal(pm.error, null, pm.error ?? "");
  assert.equal(pm.out.status, "pending");

  // the board state
  const [card] = await w.h.db.select().from(cards).where(and(eq(cards.boardId, w.boardId), eq(cards.title, "Retry failed webhooks")));
  assert.ok(card);
  const items = await w.h.db.select({ text: checklistItems.text, done: checklistItems.done }).from(checklistItems)
    .innerJoin(checklists, eq(checklists.id, checklistItems.checklistId)).where(eq(checklists.cardId, card.id));
  assert.deepEqual(items.map((i) => i.text).sort(), ["Last error", "Retry queue"]);
  assert.ok(items.every((i) => !i.done), "nothing ticked that isn't done");
  const [held] = await w.h.db.select().from(sessionCards).where(eq(sessionCards.cardId, card.id));
  assert.equal(held?.agentId, w.agentId, "this session holds the card");
  const [dec] = await w.h.db.select().from(decisions).where(eq(decisions.id, decId));
  assert.equal(dec!.status, "resolved");
  assert.equal(dec!.cardId, card.id);
  const [prop] = await w.h.db.select().from(decisions).where(eq(decisions.id, pm.out.proposal_id as string));
  assert.equal(prop!.kind, "memory");
  assert.equal(prop!.status, "open");
  await w.h.close();
});

