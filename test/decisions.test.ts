// SPDX-License-Identifier: FSL-1.1-MIT
// Decisions (milestone 5): the lifecycle through MCP and the people's API, long-poll answers, rerouting on owner change,
// read state and views per person, mentions and notifications, guests, and the session takeover rule (SPEC §6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { chatTakeoverLine, mentioned, takeoverLine } from "../src/server/decisions.ts";
import { cleanBlocks, cleanOptions } from "../src/server/agents/decisions.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0]!.replace(/^./, (x) => x.toUpperCase()) + " Example", password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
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
async function session(h: H, token: string, repo: string, branch: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo, branch, board_id: "PAY" });
  assert.equal(r.error, null);
  return m;
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" });
  const boardId = r.json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const k = await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" });
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  await owner.put(`/api/cards/${k.json.card.id}/agents/${a.json.agent.id}`);
  return { h, owner, ws, user, boardId, prefix: r.json.board.prefix as string, cardId: k.json.card.id as string, cardRef: k.json.card.ref as string, agentId: a.json.agent.id as string, token: a.json.token as string };
}

test("pure helpers: mentions, takeover lines, blocks and options", () => {
  const ps = [{ id: "1", name: "Ana Ruiz" }, { id: "2", name: "Marek Novak" }, { id: "3", name: "An Li" }];
  assert.deepEqual(mentioned("thanks @marek, and @Ana Ruiz", ps).map((p) => p.id).sort(), ["1", "2"]);
  assert.deepEqual(mentioned("email ana@example.test", ps), []);
  assert.deepEqual(mentioned("@Anabel please", ps), []);
  const now = { session_id: "s2", repo: "northwind/payments", branch: "fix-refunds" };
  assert.equal(takeoverLine("Claude Code · Ana", now, { wasOrigin: true, ended: false, live: false }), "Picked up by Claude Code · Ana in northwind/payments · fix-refunds (the session that asked went idle)");
  assert.equal(takeoverLine("Claude Code · Ana", now, { wasOrigin: true, ended: true, live: false }), "Picked up by Claude Code · Ana in northwind/payments · fix-refunds (the session that asked has ended)");
  assert.equal(chatTakeoverLine({ sessionId: "s1", live: false, ended: false }, { id: "s2", repo: "northwind/web", branch: "main" }), "Now replying from northwind/web · main");
  assert.equal(chatTakeoverLine({ sessionId: "s1", live: true, ended: false }, { id: "s2", repo: "northwind/web", branch: "main" }), null);
  assert.equal(chatTakeoverLine({ sessionId: "s2", live: false, ended: true }, { id: "s2", repo: "northwind/web", branch: "main" }), null);
  assert.deepEqual(cleanBlocks([{ type: "text", md: "hi" }, { type: "iframe", src: "x" }, { type: "images", items: [{ url: "javascript:alert(1)" }, { url: "https://example.test/a.png" }] }]),
    [{ type: "text", md: "hi" }, { type: "images", items: [{ url: "https://example.test/a.png" }] }]);
  assert.deepEqual(cleanOptions([{ label: "Ship", values: { risk: "low", x: "y" }, recommended: true }, { label: "Wait" }], [{ key: "risk" }]),
    [{ key: "A", label: "Ship", recommended: true, values: { risk: "low" } }, { key: "B", label: "Wait", recommended: false, values: {} }]);
});

test("lifecycle: ask, inbox and read state, answer, get_decision, reopen, reassign, withdraw, archive", async () => {
  const w = await world();
  const m = await session(w.h, w.token, "northwind/payments", "main");
  const bad = await m.call("ask_person", { card_id: w.cardRef, question: "Which refund window?", to: "Zed", wait_seconds: 0 });
  assert.match(bad.error!, /No person "Zed" who can see Payments\. People who can: Ana Ruiz/);
  const r = await m.call("ask_person", { card_id: w.cardRef, question: "Which refund window?", context: "Two options.", columns: [{ key: "risk", name: "Risk" }],
    options: [{ label: "14 days", values: { risk: "Low" }, recommended: true }, { label: "30 days", values: { risk: "Higher" } }], wait_seconds: 0 });
  assert.equal(r.error, null);
  assert.equal(r.out.status, "open");
  assert.equal(r.out.for, "Ana Ruiz"); // the card owner
  assert.equal(r.out.origin.repo, "northwind/payments");
  const id = r.out.decision_id as string;
  // the card shows it; the agent sees it as open on its card
  assert.equal((await m.call("get_card", { card_id: w.cardRef })).out.open_decisions[0].id, id);
  // inbox: unread until opened, for me only; summary counts new ones
  let inbox = (await w.owner.get(`/api/workspaces/${w.ws}/decisions`)).json;
  assert.equal(inbox.decisions.length, 1);
  assert.equal(inbox.decisions[0].unread, true);
  assert.deepEqual(inbox.views.map((v: { name: string }) => v.name), ["For me", "All open", "Resolved"]);
  assert.deepEqual((await w.owner.get(`/api/workspaces/${w.ws}/decisions/summary`)).json, { waiting: 1, new: 1 });
  assert.equal((await w.owner.post(`/api/decisions/${id}/read`, { read: true })).status, 200);
  assert.deepEqual((await w.owner.get(`/api/workspaces/${w.ws}/decisions/summary`)).json, { waiting: 1, new: 0 });
  await w.owner.post(`/api/decisions/${id}/read`, { read: false });
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/decisions`)).json.decisions[0].unread, true);
  // the bell has the ask
  const bell = (await w.owner.get(`/api/workspaces/${w.ws}/notifications`)).json;
  assert.equal(bell.notifications[0].type, "ask");
  assert.match(bell.notifications[0].text, /Claude Code · Ana is waiting on you: Which refund window\?/);
  // answering: needs an option; "other" needs a note
  assert.equal((await w.owner.post(`/api/decisions/${id}/answer`, {})).status, 400);
  assert.equal((await w.owner.post(`/api/decisions/${id}/answer`, { option: "other" })).status, 400);
  const ans = await w.owner.post(`/api/decisions/${id}/answer`, { option: "A" });
  assert.equal(ans.status, 200, JSON.stringify(ans.json));
  assert.equal(ans.json.decision.answer.label, "14 days");
  assert.equal((await w.owner.post(`/api/decisions/${id}/answer`, { option: "B" })).status, 409);
  const got = await m.call("get_decision", { decision_id: id });
  assert.equal(got.out.status, "resolved");
  assert.equal(got.out.answer_option, "A");
  assert.equal(got.out.answered_by, "Ana Ruiz");
  const inb = await m.call("read_messages", {});
  assert.equal(inb.out.needs_agent[0].decision_id, id);
  // reopen (routed to the person reopening), then answer with something else: the note lands in the thread
  assert.equal((await w.owner.post(`/api/decisions/${id}/reopen`)).json.decision.status, "open");
  const other = await w.owner.post(`/api/decisions/${id}/answer`, { option: "other", note: "Do 21 days." });
  assert.equal(other.json.decision.answer.label, "Something else");
  assert.equal(other.json.decision.messages.at(-1).body, "Do 21 days.");
  // the agent reopens it and then withdraws it
  assert.equal((await m.call("update_decision", { decision_id: id, status: "open", note: "Need one more detail." })).out.status, "open");
  const reas = await w.owner.patch(`/api/decisions/${id}`, { toId: w.user.id });
  assert.equal(reas.status, 200);
  assert.equal((await m.call("update_decision", { decision_id: id, status: "withdrawn" })).out.status, "withdrawn");
  // archive hides it; the agent sees archived
  await w.owner.post(`/api/decisions/${id}/archive`, { archived: true });
  assert.equal((await m.call("get_decision", { decision_id: id })).out.status, "archived");
  inbox = (await w.owner.get(`/api/workspaces/${w.ws}/decisions`)).json;
  assert.equal(inbox.decisions[0].archived, true);
  // activity: asked, answered, reopened… for the drawer's Decisions tab
  const act = (await w.owner.get(`/api/boards/${w.boardId}/activity`)).json;
  assert.ok(JSON.stringify(act).includes("decision_answered"));
  await w.h.close();
});

test("ask_person with wait_seconds returns the answer within 2 s of answering; closing it yourself", async () => {
  const w = await world();
  const m = await session(w.h, w.token, "northwind/payments", "main");
  const pending = m.call("ask_person", { board_id: "PAY", question: "Ship it?", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 20 });
  let id = "";
  for (let i = 0; i < 50 && !id; i++) { await new Promise((r) => setTimeout(r, 50)); id = (await w.owner.get(`/api/workspaces/${w.ws}/decisions`)).json.decisions[0]?.id ?? ""; }
  assert.ok(id, "decision created");
  const t0 = Date.now();
  await w.owner.post(`/api/decisions/${id}/answer`, { option: "A" });
  const r = await pending;
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  assert.equal(r.out.status, "resolved");
  assert.equal(r.out.answer_label, "Yes");
  // a board decision (no card), closed by the agent itself
  const q = await m.call("ask_person", { question: "Rename the queue?", wait_seconds: 0 });
  assert.equal(q.out.card_id, null);
  assert.equal(q.out.board, "PAY");
  const closed = await m.call("resolve_decision", { decision_id: q.out.decision_id, note: "Not needed after all." });
  assert.equal(closed.out.status, "resolved");
  assert.equal(closed.out.answer_note, "Not needed after all.");
  await w.h.close();
});

test("changing the card owner reroutes open agent decisions; mentions notify only people who can see the board", async () => {
  const w = await world();
  const marek = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  const priv = await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", visibility: "private" });
  const guest = await join(w.h, w.owner, w.ws, "gus@example.test", "guest", priv.json.board.id);
  const m = await session(w.h, w.token, "northwind/payments", "main");
  const r = await m.call("ask_person", { card_id: w.cardRef, question: "Who reviews?", wait_seconds: 0 });
  assert.equal(r.out.for, "Ana Ruiz");
  assert.equal((await w.owner.patch(`/api/cards/${w.cardId}`, { ownerId: marek.id })).status, 200);
  const d = (await marek.b.get(`/api/decisions/${r.out.decision_id}`)).json.decision;
  assert.equal(d.to.id, marek.id);
  assert.equal(d.can.answer, true);
  const types = (await marek.b.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications.map((n: { type: string }) => n.type).sort();
  assert.deepEqual(types, ["ask", "assign"]);
  // Ana can no longer answer; she can comment and mention
  assert.equal((await w.owner.post(`/api/decisions/${r.out.decision_id}/answer`, {})).status, 403);
  await w.owner.post(`/api/decisions/${r.out.decision_id}/messages`, { body: "@Marek can you take this? cc @Gus" });
  const mk = (await marek.b.get(`/api/workspaces/${w.ws}/notifications?unread=1`)).json;
  assert.ok(mk.notifications.some((n: { type: string }) => n.type === "mention"));
  // the guest can't see Payments: no notification, and the decision is invisible to them
  assert.equal((await guest.b.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications.length, 0);
  assert.equal((await guest.b.get(`/api/workspaces/${w.ws}/decisions`)).json.decisions.length, 0);
  assert.equal((await guest.b.get(`/api/decisions/${r.out.decision_id}`)).status, 404);
  // the agent reads the comment
  const inb = await m.call("read_messages", {});
  assert.equal(inb.out.decision_comments[0].text, "@Marek can you take this? cc @Gus");
  // no options: Mark as answered takes Marek's latest comment as the note
  await marek.b.post(`/api/decisions/${r.out.decision_id}/messages`, { body: "I'll review it." });
  const ans = await marek.b.post(`/api/decisions/${r.out.decision_id}/answer`, {});
  assert.equal(ans.json.decision.answer.note, "I'll review it.");
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/notifications?unread=1`)).json.notifications[0].type, "answer");
  await w.h.close();
});

test("views save per person per workspace and survive reload", async () => {
  const w = await world();
  const v = [{ name: "Mine", status: "open", waitingOn: "me", agentId: w.agentId, boardId: null }, { name: "", status: "any", waitingOn: "any", agentId: null, boardId: w.boardId }];
  assert.equal((await w.owner.put(`/api/workspaces/${w.ws}/decision-views`, { views: v })).status, 200);
  const again = (await w.owner.get(`/api/workspaces/${w.ws}/decisions`)).json.views;
  assert.deepEqual(again.map((x: { name: string }) => x.name), ["Mine", "Untitled view"]);
  assert.equal(again[0].agentId, w.agentId);
  const marek = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  assert.equal((await marek.b.get(`/api/workspaces/${w.ws}/decisions`)).json.views[0].name, "For me");
  await w.owner.put(`/api/workspaces/${w.ws}/decision-views`, { views: [] });
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/decisions`)).json.views[0].name, "For me");
  await w.h.close();
});

test("session ownership (v1.3.0): another session of the agent can't act on a decision; the asking one can; other agents can't", async () => {
  const w = await world();
  const s1 = await session(w.h, w.token, "northwind/payments", "main");
  const r = await s1.call("ask_person", { board_id: "PAY", question: "Feature flag on?", wait_seconds: 0 });
  const id = r.out.decision_id as string;
  // the first session goes quiet; a second session in another branch can't take it (only a person hands it over)
  w.h.clock.advance(10 * 60e3);
  const s2 = await session(w.h, w.token, "northwind/payments", "fix-flags");
  assert.match((await s2.call("send_message", { decision_id: id, body: "Picking this up." })).error!, /belongs to another session/);
  assert.match((await s2.call("update_decision", { decision_id: id, status: "withdrawn" })).error!, /belongs to another session/);
  // it doesn't show in the second session's read_messages either
  assert.ok(!JSON.stringify((await s2.call("read_messages", {})).out).includes(id));
  let d = (await w.owner.get(`/api/decisions/${id}`)).json.decision;
  assert.equal(d.messages.filter((x: { kind: string }) => x.kind === "system").length, 0, "no takeover line");
  assert.equal(d.origin.branch, "main");
  // the asking session still acts; handled_by is the owning session
  const c1 = await s1.call("send_message", { decision_id: id, body: "Still on it." });
  assert.equal(c1.error, null);
  assert.equal(c1.out.handled_by.branch, "main");
  const got = await s1.call("get_decision", { decision_id: id });
  assert.equal(got.out.origin.branch, "main");
  // another agent of the same owner sees the board but can't act on it
  const other = await w.owner.post(`/api/workspaces/${w.ws}/agents`, { name: "Cursor · Ana", client: "cursor" });
  const s3 = await session(w.h, other.json.token, "northwind/payments", "main");
  assert.match((await s3.call("send_message", { decision_id: id, body: "Mine now" })).error!, /Only the agent that asked/);
  assert.match((await s3.call("update_decision", { decision_id: id, status: "withdrawn" })).error!, /Only the agent that asked/);
  d = (await w.owner.get(`/api/decisions/${id}`)).json.decision;
  assert.equal(d.status, "open");
  await w.h.close();
});

test("REST: ask, wait, comment, inbox", async () => {
  const w = await world();
  const auth = { authorization: `Bearer ${w.token}`, "content-type": "application/json" };
  const req = async (method: string, p: string, b?: unknown) => { const r = await w.h.app.request(`/api/v1${p}`, { method, headers: auth, ...(b ? { body: JSON.stringify(b) } : {}) }); return { status: r.status, json: await r.json() }; };
  const a = await req("POST", "/decisions", { card_id: w.cardRef, question: "Copy OK?" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const id = a.json.decision_id;
  assert.equal((await req("POST", `/decisions/${id}/messages`, { body: "Draft attached in the card." })).status, 201);
  await w.owner.post(`/api/decisions/${id}/messages`, { body: "Looks good" });
  assert.equal((await req("GET", "/messages")).json.needs_agent[0].decision_id, id);
  await w.owner.post(`/api/decisions/${id}/answer`, { note: "Ship it" });
  const g = await req("GET", `/decisions/${id}?wait=1`);
  assert.equal(g.json.status, "resolved");
  assert.equal(g.json.answer_note, "Ship it");
  await w.h.close();
});

test("removing a member sends their open decisions to the person removing them", async () => {
  const w = await world();
  const marek = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  const m = await session(w.h, w.token, "northwind/payments", "main");
  const r = await m.call("ask_person", { board_id: "PAY", question: "Who signs off?", to: "Marek", wait_seconds: 0 });
  assert.equal(r.out.for, "Marek Example");
  assert.equal((await w.owner.del(`/api/workspaces/${w.ws}/members/${marek.id}`)).status, 200);
  assert.equal((await w.owner.get(`/api/decisions/${r.out.decision_id}`)).json.decision.to.id, w.user.id);
  await w.h.close();
});
