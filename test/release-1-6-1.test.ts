// SPDX-License-Identifier: FSL-1.1-MIT
// 1.6.1: list_cards (every card on a board the agent sees, REST GET /v1/boards/{id}/cards), get_card's
// created_by, hello's board lists and labels, and D-31: picking up an answer makes that session the owner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { cards, decisions, workspaceMembers } from "../src/server/db/schema.ts";
import { LIST_CARDS_MAX } from "../src/server/agents/core.ts";

type B = ReturnType<typeof browser>;
type Card = { id: string; uuid: string; title: string; list: string; labels: string[]; owner: { id: string; name: string } | null; links: unknown[]; created_by: { type: string; id: string; name: string } | null; updated_at: string; checklist: unknown };

async function join(h: H, owner: B, ws: string, email: string, role: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role })).status, 201);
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
    return r.json() as Promise<{ result: { isError?: boolean; content: { text: string }[] } }>;
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await rpc("tools/call", { name, arguments: args })).result;
    return { error: res.isError ? String(res.content[0]!.text) : null, out: res.isError ? null : JSON.parse(res.content[0]!.text) };
  };
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await call(name, args);
    assert.equal(r.error, null, `${name}: ${r.error}`);
    return r.out;
  };
  return { rpc, call, ok, init: () => rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } }) };
}

// an owner, a board PAY (To do, Doing, Done) with labels refunds and webhooks, and an agent of the owner
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", lists: ["To do", "Doing", "Done"] })).json.board;
  for (const name of ["refunds", "webhooks"]) assert.equal((await owner.post(`/api/boards/${pay.id}/labels`, { name, color: "blue" })).status, 201);
  const a = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Ana", client: "claude_code" })).json;
  const rest = async (path: string, token = a.token as string) => {
    const r = await h.app.request(`/api/v1${path}`, { headers: { authorization: `Bearer ${token}` } });
    return { status: r.status, json: await r.json() };
  };
  return { h, owner, ws, user: user as { id: string; name: string }, pay, token: a.token as string, agentId: a.agent.id as string, rest };
}

test("list_cards sees what the agent sees: a private board without its owner, its board scope, a guest owner", async () => {
  const w = await world();
  const marek = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  const secret = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private", lists: ["To do", "Done"] })).json.board;
  const ops = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Ops", prefix: "OPS", lists: ["To do", "Done"] })).json.board;
  for (const b of [secret, ops]) assert.equal((await w.owner.post(`/api/lists/${(await w.owner.get(`/api/boards/${b.id}`)).json.lists[0].id}/cards`, { title: `On ${b.prefix}` })).status, 201);
  const a = (await marek.b.post(`/api/workspaces/${w.ws}/agents`, { name: "Cursor · Marek", client: "cursor" })).json;
  const m = mcp(w.h, a.token);

  // without board_id and without a session board: a clear refusal
  assert.match((await m.call("list_cards")).error ?? "", /board_id is required/);
  // the private board Marek isn't on: not visible, by MCP and REST
  assert.match((await m.call("list_cards", { board_id: "SEC" })).error ?? "", /not found or not visible/);
  assert.equal((await w.rest(`/boards/${secret.id}/cards`, a.token)).status, 404);
  assert.deepEqual((await m.ok("list_cards", { board_id: "OPS" })).cards.map((k: Card) => k.title), ["On OPS"]);

  // board scope narrows it to PAY
  assert.equal((await marek.b.patch(`/api/agents/${a.agent.id}`, { boardScope: [w.pay.id] })).status, 200);
  assert.match((await m.call("list_cards", { board_id: "OPS" })).error ?? "", /not visible/);
  assert.equal((await m.call("list_cards", { board_id: "PAY" })).error, null);
  assert.equal((await marek.b.patch(`/api/agents/${a.agent.id}`, { boardScope: null })).status, 200);

  // the owner becomes a guest: only boards they are on, at once
  await w.h.db.update(workspaceMembers).set({ role: "guest" }).where(and(eq(workspaceMembers.workspaceId, w.ws), eq(workspaceMembers.userId, marek.id)));
  assert.match((await m.call("list_cards", { board_id: "OPS" })).error ?? "", /not visible/);
  assert.equal((await w.owner.put(`/api/boards/${ops.id}/members/${marek.id}`)).status, 200);
  assert.deepEqual((await m.ok("list_cards", { board_id: "OPS" })).cards.map((k: Card) => k.title), ["On OPS"]);
  assert.match((await m.call("list_cards", { board_id: "PAY" })).error ?? "", /not visible/);
  await w.h.close();
});

test("list_cards: list and label filters, done and archived cards, include_done, REST parity, created_by, the cap", async () => {
  const w = await world();
  const m = mcp(w.h, w.token);
  const hi = await m.ok("hello", { repo: "acme/payments", board_id: "PAY" });
  // hello's board: the lists in board order and the labels
  assert.deepEqual(hi.board.lists.map((l: { name: string }) => l.name), ["To do", "Doing", "Done"]);
  assert.ok(hi.board.lists.every((l: { id: string; position: string }) => l.id && l.position));
  const lab = hi.board.labels.map((l: { name: string; color: string }) => [l.name, l.color]);
  assert.deepEqual(lab.slice(-2), [["refunds", "blue"], ["webhooks", "blue"]], "the board's labels in order, the new ones last");
  assert.ok(hi.board.labels.every((l: { id: string }) => l.id));

  const k1 = await m.ok("create_card", { title: "Agent card", labels: ["refunds", "webhooks"], links: [{ url: "https://example.test/spec" }], add_items: [{ text: "one" }, { text: "two" }] });
  const doing = hi.board.lists[1].id as string;
  const k2 = (await w.owner.post(`/api/lists/${doing}/cards`, { title: "Person card" })).json.card;
  await m.ok("update_card", { card_id: k2.ref, labels: ["refunds"] });
  const k3 = await m.ok("create_card", { title: "Marked done" });
  await m.ok("update_card", { card_id: k3.id, done: true });
  const k4 = await m.ok("create_card", { title: "In the last list" });
  await m.ok("update_card", { card_id: k4.id, move_to_list: "Done" });
  const k5 = await m.ok("create_card", { title: "Archived" });
  await w.h.db.update(cards).set({ archivedAt: w.h.clock.now() }).where(eq(cards.id, k5.uuid));

  const all = await m.ok("list_cards");
  assert.deepEqual(all.board, { id: "PAY", name: "Payments" });
  assert.equal(all.truncated, false);
  assert.deepEqual(all.cards.map((k: Card) => k.id), [k1.id, k2.ref], "the session's board, board order, no done or archived cards");
  const c1 = all.cards[0] as Card, c2 = all.cards[1] as Card;
  assert.deepEqual(c1.labels, ["refunds", "webhooks"]);
  assert.deepEqual(c1.checklist, { done: 0, total: 2 });
  assert.equal(c1.links.length, 1);
  assert.deepEqual(c1.created_by, { type: "agent", id: w.agentId, name: "Robo · Ana" });
  assert.deepEqual(c1.owner, { id: w.user.id, name: w.user.name });
  assert.ok(Date.parse(c1.updated_at));
  assert.equal(c2.list, "Doing");
  assert.deepEqual(c2.created_by, { type: "person", id: w.user.id, name: w.user.name });
  assert.equal(c2.checklist, null);

  assert.deepEqual((await m.ok("list_cards", { list: "doing" })).cards.map((k: Card) => k.id), [k2.ref], "list by name, any case");
  assert.deepEqual((await m.ok("list_cards", { list: doing })).cards.map((k: Card) => k.id), [k2.ref], "list by id");
  assert.match((await m.call("list_cards", { list: "Nope" })).error ?? "", /No list "Nope".*To do, Doing, Done/);
  assert.deepEqual((await m.ok("list_cards", { labels: ["refunds"] })).cards.map((k: Card) => k.id), [k1.id, k2.ref]);
  assert.deepEqual((await m.ok("list_cards", { labels: ["refunds", "WEBHOOKS"] })).cards.map((k: Card) => k.id), [k1.id], "every label must match");
  assert.match((await m.call("list_cards", { labels: ["nope"] })).error ?? "", /No label "nope"/);
  assert.deepEqual((await m.ok("list_cards", { include_done: true })).cards.map((k: Card) => k.id).sort(), [k1.id, k2.ref, k3.id, k4.id].sort(), "done ones with include_done; archived never");

  // REST: the same cards as the tool
  const viaRest = await w.rest(`/boards/PAY/cards?list=Doing`);
  assert.equal(viaRest.status, 200);
  assert.deepEqual(viaRest.json, await m.ok("list_cards", { list: "Doing" }));
  assert.deepEqual((await w.rest(`/boards/${w.pay.id}/cards?labels=refunds,webhooks`)).json.cards.map((k: Card) => k.id), [k1.id]);
  assert.deepEqual((await w.rest(`/boards/PAY/cards?labels=refunds&labels=webhooks`)).json.cards.map((k: Card) => k.id), [k1.id]);
  assert.equal((await w.rest(`/boards/PAY/cards?include_done=true`)).json.cards.length, 4);

  // get_card's created_by: person or agent
  assert.deepEqual((await m.ok("get_card", { card_id: k2.ref })).created_by, { type: "person", id: w.user.id, name: w.user.name });
  assert.deepEqual((await m.ok("get_card", { card_id: k1.id })).created_by, { type: "agent", id: w.agentId, name: "Robo · Ana" });
  // a card with no creation record (made before activity rows, or by a script) has created_by null
  const [raw] = await w.h.db.select().from(cards).where(eq(cards.id, k1.uuid));
  const [bare] = await w.h.db.insert(cards).values({ workspaceId: raw!.workspaceId, boardId: raw!.boardId, listId: raw!.listId, number: 900, title: "No record", position: "zz", createdAt: w.h.clock.now(), updatedAt: w.h.clock.now() }).returning();
  assert.equal((await m.ok("get_card", { card_id: bare!.id })).created_by, null);

  // the cap: more than LIST_CARDS_MAX open cards says truncated
  const rows = Array.from({ length: LIST_CARDS_MAX }, (_, i) => ({ workspaceId: raw!.workspaceId, boardId: raw!.boardId, listId: raw!.listId, number: 1000 + i, title: `Bulk ${i}`, position: `zz${String(i).padStart(4, "0")}`, createdAt: w.h.clock.now(), updatedAt: w.h.clock.now() }));
  await w.h.db.insert(cards).values(rows);
  const capped = await m.ok("list_cards");
  assert.equal(capped.cards.length, LIST_CARDS_MAX);
  assert.equal(capped.truncated, true);
  await w.h.close();
});

test("D-31: picking up an answer makes that session the decision's owner; another session no longer gets it", async () => {
  const w = await world();
  const a = mcp(w.h, w.token);
  await a.init();
  const sa = (await a.ok("hello", { repo: "acme/payments", board_id: "PAY" })).session as string;
  // an agent-wide decision (as after a person's hand-off: no owner session), answered by the owner
  const ask = async (q: string) => {
    const d = await a.ok("ask_person", { question: q, to: w.user.name, options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
    const id = d.decision_id as string;
    await w.h.db.update(decisions).set({ ownerSessionId: null, handledBy: null }).where(eq(decisions.id, id));
    const [row] = await w.h.db.select().from(decisions).where(eq(decisions.id, id));
    assert.equal((await w.owner.post(`/api/decisions/${id}/answer`, { option: row!.options[0]!.key })).status, 200);
    return id;
  };
  const id = await ask("Ship it?");
  const row = async (x: string) => (await w.h.db.select().from(decisions).where(eq(decisions.id, x)))[0]!;

  // session A reads it: picked up, and A owns it
  const ra = await a.ok("read_messages");
  assert.ok(ra.needs_agent.some((d: { decision_id: string }) => d.decision_id === id));
  assert.equal((await row(id)).ownerSessionId, sa);
  assert.equal((await row(id)).handledBy?.session_id, sa, "handled_by follows the owner");

  // session B of the same agent, same board: not in its needs_agent, and get_decision leaves the owner alone
  const b = mcp(w.h, w.token);
  await b.init();
  await b.ok("hello", { repo: "acme/payments-b", board_id: "PAY" });
  const rb = await b.ok("read_messages");
  assert.ok(!rb.needs_agent.some((d: { decision_id: string }) => d.decision_id === id));
  await b.ok("get_decision", { decision_id: id });
  assert.equal((await row(id)).ownerSessionId, sa);
  // the web's owner is A
  assert.equal((await w.owner.get(`/api/decisions/${id}`)).json.decision.handledBy.session_id, sa);

  // hello's pickup does the same: session C picks up the next agent-wide answer and owns it
  const id2 = await ask("Retry it?");
  const c = mcp(w.h, w.token);
  await c.init();
  const hc = await c.ok("hello", { repo: "acme/payments-c", board_id: "PAY" });
  assert.ok(hc.picked_up.decisions.includes(id2));
  assert.equal((await row(id2)).ownerSessionId, hc.session);
  const ra2 = await a.ok("read_messages");
  assert.ok(!ra2.needs_agent.some((d: { decision_id: string }) => d.decision_id === id2));
  await w.h.close();
});
