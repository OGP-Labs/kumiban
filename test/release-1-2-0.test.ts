// SPDX-License-Identifier: FSL-1.1-MIT
// Release 1.2.0: fixes (sessions, DNS pinning, uploads, set_working, create_card add_items, bell, New board fields,
// proposals, agent workflow), agent tools for lists, labels and the board description, and short addresses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, agentSessions, agents, boardMembers, boards, decisions, workspaceMembers, workspaces } from "../src/server/db/schema.ts";
import { BlockedAddress, checkedAddress, pinnedLookup } from "../src/server/netsafe.ts";
import { ENDED_MS, LIVE_MS, sessionState } from "../src/server/sessions.ts";
import { BLOCKED } from "../src/server/routes/cards.ts";
import { privateAddress } from "../src/server/agents/core.ts";
import { proposalNote } from "../src/server/proposals.ts";
import { decisionLink } from "../src/server/addresses.ts";
import { askText } from "../src/server/routes/decisions.ts";
import { MOVED_BACK_MS } from "../src/server/workflow.ts";
import { TEMPLATES, WORKFLOW_BLOCKED, effectiveWorkflow, inferWorkflow, PR_LINK } from "../src/shared/workflow.ts";
import { slugify, uniqueSlugs } from "../src/shared/slug.ts";
import { addListAfter, enterAction, moveList, removeList } from "../src/web/ui/lib/board-draft.ts";
import { listTarget, moveIndex } from "../src/web/ui/lib/board-dnd.ts";
import { placeTip } from "../src/web/ui/lib/tip-place.ts";

type B = ReturnType<typeof browser>;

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
async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) })).status, 201);
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
async function world(boardBody: Record<string, unknown> = { name: "Payments", prefix: "PAY", template: "blank" }) {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, boardBody)).json.board;
  const full = (await owner.get(`/api/boards/${board.id}`)).json;
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  return { h, owner, ws, user, board, lists: full.lists as { id: string; name: string }[], m, agentId: a.json.agent.id as string, token: a.json.token as string };
}
type W = Awaited<ReturnType<typeof world>>;
const listId = (w: W, name: string) => w.lists.find((l) => l.name === name)!.id;
const newCard = async (w: W, list: string, title = "Refund flow") => (await w.owner.post(`/api/lists/${listId(w, list)}/cards`, { title })).json.card as { id: string; ref: string };
const listOf = async (w: W, id: string) => ((await w.owner.get(`/api/boards/${w.board.id}`)).json.cards as { id: string; listId: string }[]).find((k) => k.id === id)!.listId;

/* ---------- pure helpers ---------- */
test("sessions: Live under 5 minutes, Idle until 2 hours, Ended when closed or silent", () => {
  const now = new Date("2026-12-10T12:00:00Z"), at = (ms: number) => new Date(now.getTime() - ms);
  assert.equal(sessionState({ lastSeenAt: at(LIVE_MS - 1), endedAt: null }, now), "live");
  assert.equal(sessionState({ lastSeenAt: at(LIVE_MS + 1), endedAt: null }, now), "idle");
  assert.equal(sessionState({ lastSeenAt: at(ENDED_MS + 1), endedAt: null }, now), "ended");
  assert.equal(sessionState({ lastSeenAt: at(1000), endedAt: at(500) }, now), "ended");
  assert.equal(sessionState(null, now), "ended");
});

test("DNS pinning: one lookup, private answers refused, the connection uses the checked address", async () => {
  let calls = 0;
  const resolve = async () => { calls++; return ["93.184.216.34"]; };
  assert.equal(await checkedAddress("example.com", privateAddress, resolve), "93.184.216.34");
  assert.equal(calls, 1);
  await assert.rejects(checkedAddress("rebind.test", privateAddress, async () => ["127.0.0.1"]), BlockedAddress);
  await assert.rejects(checkedAddress("mixed.test", privateAddress, async () => ["93.184.216.34", "10.0.0.1"]), BlockedAddress);
  const lk = pinnedLookup("93.184.216.34");
  await new Promise<void>((done) => lk("evil.test", {}, (err, addr, fam) => { assert.equal(err, null); assert.equal(addr, "93.184.216.34"); assert.equal(fam, 4); done(); }));
  await new Promise<void>((done) => lk("evil.test", { all: true }, (err, addrs) => { assert.equal(err, null); assert.deepEqual(addrs, [{ address: "93.184.216.34", family: 4 }]); done(); }));
});

test("uploads refuse PowerShell and app installer files", () => {
  for (const x of ["ps1", "psm1", "msix", "msixbundle", "appx", "appxbundle", "application"]) assert.ok(BLOCKED.has(x), x);
});

test("New board and Edit first helpers: Enter adds a list after, Cmd/Ctrl+Enter creates, lists reorder", () => {
  const k = (o: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; isComposing: boolean }>) => ({ key: "Enter", metaKey: false, ctrlKey: false, shiftKey: false, isComposing: false, ...o });
  assert.equal(enterAction(k({}), "list"), "addList");
  assert.equal(enterAction(k({}), "input"), "ignore");
  assert.equal(enterAction(k({ metaKey: true }), "list"), "create");
  assert.equal(enterAction(k({ ctrlKey: true }), "input"), "create");
  assert.equal(enterAction(k({ key: "a" }), "input"), null);
  assert.deepEqual(addListAfter(["A", "B"], 0), ["A", "", "B"]);
  assert.deepEqual(moveList(["A", "B", "C"], 2, -1), ["A", "C", "B"]);
  assert.deepEqual(moveList(["A", "B"], 0, -1), ["A", "B"]);
  assert.deepEqual(removeList(["A", "B"], 0), ["B"]);
});

test("list drag: a list dropped over a card or a list body targets that list; Move list left/right", () => {
  const cardList = (id: string) => ({ k1: "L2" } as Record<string, string>)[id];
  assert.equal(listTarget("l:L3", cardList, ["L1", "L2", "L3"]), "L3");
  assert.equal(listTarget("c:k1", cardList, ["L1", "L2", "L3"]), "L2");
  assert.equal(listTarget("L1", cardList, ["L1", "L2", "L3"]), "L1");
  assert.equal(listTarget("c:gone", cardList, ["L1"]), null);
  assert.equal(moveIndex(3, 1, 0), 0);
  assert.equal(moveIndex(3, 2, 3), null);
  assert.equal(moveIndex(3, 0, 0), null);
});

test("tooltips stay inside the viewport: shifted at the edges, flipped above when there is no room below", () => {
  const view = { width: 400, height: 300 }, tip = { width: 200, height: 60 };
  assert.equal(placeTip({ left: 0, top: 10, width: 20, height: 20 }, tip, view).left, 8);
  assert.equal(placeTip({ left: 390, top: 10, width: 10, height: 20 }, tip, view).left, 192);
  const low = placeTip({ left: 100, top: 260, width: 20, height: 20 }, tip, view);
  assert.equal(low.side, "above"); assert.equal(low.top, 260 - 8 - 60);
});

test("short addresses: slugs numbered on clash, decision links", () => {
  assert.equal(slugify("Claude Code · Ana"), "claude-code-ana");
  assert.deepEqual([...uniqueSlugs([{ id: "a", name: "Bot" }, { id: "b", name: "bot" }, { id: "c", name: "Bot" }], "agent")], [["a", "bot"], ["b", "bot-2"], ["c", "bot-3"]]);
  // 1.3.0: links name the workspace by short name
  assert.equal(decisionLink("https://k.test", "acme", { number: 12 }), "https://k.test/w/acme/decisions/D-12");
  assert.equal(decisionLink("https://k.test", "acme", { number: null }), "https://k.test/w/acme/decisions", "1.3.2: never a uuid");
});

test("bell: a question that no longer waits stops saying it is waiting on you", () => {
  assert.equal(askText("Ana is waiting on you: Ship it?", "open"), "Ana is waiting on you: Ship it?");
  assert.equal(askText("Ana is waiting on you: Ship it?", "withdrawn"), "Ana withdrew: Ship it?");
  assert.equal(askText("Ana is waiting on you: Ship it?", "resolved"), "Ana asked (answered): Ship it?");
});

test("proposal reply tells the agent to send its user to the chat and keep waiting with get_decision", () => {
  const n = proposalNote("Lena", "abc");
  assert.match(n, /Approve it in your Kumiban chat with me/);
  assert.match(n, /get_decision \{decision_id: "abc", wait_seconds: 50\}/);
  assert.match(n, /10 minutes/);
});

test("agent workflow inference: names, case, PR Review over Review, people-only, unmatched", () => {
  const L = (...n: string[]) => n.map((name, i) => ({ id: `l${i}`, name }));
  const w = inferWorkflow(L(...TEMPLATES.code_review.lists));
  assert.deepEqual({ ...w }, { on: true, working: "l2", self_review: "l3", review: "l4", people_only: "l5" });
  assert.deepEqual(inferWorkflow(L("todo", "IN PROGRESS", "Review", "Shipped")), { on: true, working: "l1", self_review: null, review: "l2", people_only: "l3" });
  assert.equal(inferWorkflow(L("Review", "PR Review")).review, "l1");
  assert.deepEqual(inferWorkflow(L("Ideas", "Later")), { on: false, working: null, self_review: null, review: null, people_only: null });
  assert.equal(effectiveWorkflow({ on: true, working: "gone", self_review: null, review: "l1", people_only: null }, L("a", "b")).working, null);
  assert.equal(effectiveWorkflow({ on: false, working: "l0", self_review: null, review: null, people_only: null }, L("Doing")).on, false);
  assert.ok(PR_LINK.test("PR: https://github.com/acme/api/pull/42"));
  assert.ok(!PR_LINK.test("https://github.com/acme/api/issues/42"));
});

/* ---------- MCP: set_working, create_card, send_message ---------- */
test("set_working cuts a long note at a word with an ellipsis and says so; create_card honours add_items", async () => {
  const w = await world();
  await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  const k = await w.m.call("create_card", { board_id: "PAY", title: "Ship refunds", add_items: [{ text: "Write tests" }, { text: "Docs" }] });
  assert.equal(k.error, null, k.error ?? "");
  const card = await w.m.call("get_card", { card_id: k.out.ref ?? k.out.card_id ?? k.out.id });
  assert.deepEqual(card.out.checklists[0].items.map((i: { text: string }) => i.text), ["Write tests", "Docs"]);
  assert.match((await w.m.call("create_card", { board_id: "PAY", title: "x", add_items: [{ checklist_id: "nope", text: "a" }] })).error!, /checklist_id/);
  const long = "Running the whole integration suite against the new migration and then the end to end specs too";
  const r = await w.m.call("set_working", { card_id: k.out.ref ?? k.out.id, note: long });
  assert.equal(r.out.truncated, true);
  assert.ok(r.out.working.note.endsWith("…") && r.out.working.note.length <= 81, r.out.working.note);
  const tools = (await w.m.rpc("tools/list")).json.result.tools as { name: string; description: string }[];
  assert.match(tools.find((t) => t.name === "send_message")!.description, /goes to your owner/);
});

/* ---------- lists, labels, board description ---------- */
test("list and label tools need \"Edit lists and labels\"", async () => {
  const w = await world();
  // on for new agents since 1.8.1: turn it off to see the refusals
  assert.equal((await w.owner.patch(`/api/agents/${w.agentId}`, { perms: { lists: false } })).status, 200);
  const names = ((await w.m.rpc("tools/list")).json.result.tools as { name: string }[]).map((t) => t.name);
  for (const t of ["create_list", "rename_list", "move_list", "archive_list", "create_label", "rename_label", "update_board"]) assert.ok(names.includes(t), t);
  const init = await w.m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "t" } });
  assert.match(init.json.result.instructions, /Edit lists and labels/);
  for (const [t, a] of [["create_list", { board_id: "PAY", name: "QA" }], ["rename_list", { board_id: "PAY", list_id: "Doing", name: "Doing now" }], ["move_list", { board_id: "PAY", list_id: "Done", to: 1 }],
    ["archive_list", { board_id: "PAY", list_id: "Done" }], ["create_label", { board_id: "PAY", name: "Infra" }], ["rename_label", { board_id: "PAY", label_id: "x", name: "y" }], ["update_board", { board_id: "PAY", description: "d" }]] as const) {
    assert.match((await w.m.call(t, a)).error!, /isn't allowed to edit lists and labels/, t);
  }
});

test("with the permission, every tool works and writes activity as the agent", async () => {
  const w = await world();
  assert.equal((await w.owner.patch(`/api/agents/${w.agentId}`, { perms: { lists: true } })).status, 200);
  const c = await w.m.call("create_list", { board_id: "PAY", name: "QA", after_list: "Doing" });
  assert.equal(c.error, null, c.error ?? "");
  let ls = (await w.owner.get(`/api/boards/${w.board.id}`)).json.lists.filter((l: { archivedAt: string | null }) => !l.archivedAt).sort((a: { position: string }, b: { position: string }) => (a.position < b.position ? -1 : 1)).map((l: { name: string }) => l.name);
  assert.deepEqual(ls, ["To do", "Doing", "QA", "Done"]);
  assert.equal((await w.m.call("rename_list", { list_id: c.out.list.id, name: "Testing" })).out.list.name, "Testing");
  assert.equal((await w.m.call("move_list", { board_id: "PAY", list_id: "Testing", to: 1 })).out.position, 1);
  assert.match((await w.m.call("move_list", { board_id: "PAY", list_id: "Testing", to: 0 })).error!, /to/);
  assert.equal((await w.m.call("archive_list", { board_id: "PAY", list_id: "Testing" })).error, null);
  assert.match((await w.m.call("rename_list", { board_id: "PAY", list_id: "Testing", name: "x" })).error!, /No list/);
  const lb = await w.m.call("create_label", { board_id: "PAY", name: "Infra", color: "teal" });
  assert.equal(lb.out.label.color, "teal");
  assert.match((await w.m.call("create_label", { board_id: "PAY", name: "infra" })).error!, /already has a label/);
  assert.match((await w.m.call("create_label", { board_id: "PAY", name: "Pink", color: "pink" })).error!, /color/);
  assert.equal((await w.m.call("rename_label", { label_id: lb.out.label.id, name: "Platform", color: "slate" })).out.label.name, "Platform");
  assert.equal((await w.m.call("update_board", { board_id: "PAY", description: "Refunds and payouts" })).out.board.description, "Refunds and payouts");
  assert.equal((await w.owner.get(`/api/boards/${w.board.id}`)).json.board.description, "Refunds and payouts");
  const acts = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.boardId, w.board.id), eq(activityEvents.actorType, "agent")));
  for (const t of ["list_added", "list_updated", "list_moved", "list_archived", "label_added", "label_updated", "board_updated"]) assert.ok(acts.some((a) => a.type === t && a.actorId === w.agentId), t);
  ls = [];
  // boards stay a person's job: no tool changes names, prefixes, visibility or the agent workflow
  const ub = await w.m.call("update_board", { board_id: "PAY", description: "x", name: "Hacked", visibility: "private", workflow: { on: false } });
  assert.equal(ub.error, null);
  const [b] = await w.h.db.select().from(boards).where(eq(boards.id, w.board.id));
  assert.equal(b!.name, "Payments"); assert.equal(b!.visibility, "workspace"); assert.equal(b!.workflow, null);
});

test("a guest owner's agent is read-only; a paused agent can't change lists", async () => {
  const w = await world();
  const g = await join(w.h, w.owner, w.ws, "gina@example.com", "guest", w.board.id);
  const ga = await g.b.post(`/api/workspaces/${w.ws}/agents`, { name: "Gina's agent", client: "claude_code" });
  assert.equal(ga.status, 403); // guests can't connect agents: the API refuses
  // an agent whose owner became a guest keeps its token but is read-only for lists and labels
  await w.owner.patch(`/api/agents/${w.agentId}`, { perms: { lists: true } });
  assert.equal((await w.m.call("create_list", { board_id: "PAY", name: "QA" })).error, null);
  await w.h.db.update(workspaceMembers).set({ role: "guest" }).where(and(eq(workspaceMembers.workspaceId, w.ws), eq(workspaceMembers.userId, w.user.id)));
  await w.h.db.insert(boardMembers).values({ boardId: w.board.id, userId: w.user.id }).onConflictDoNothing();
  const ro = await w.m.call("rename_list", { board_id: "PAY", list_id: "QA", name: "Testing" });
  assert.match(ro.error!, /read-only/);
  await w.h.db.update(workspaceMembers).set({ role: "owner" }).where(and(eq(workspaceMembers.workspaceId, w.ws), eq(workspaceMembers.userId, w.user.id)));
  await w.h.db.update(agents).set({ paused: true }).where(eq(agents.id, w.agentId));
  assert.match((await w.m.call("create_list", { board_id: "PAY", name: "QB" })).error!, /paused/);
});

/* ---------- agent workflow ---------- */
test("agent workflow: set_working moves to the working list, stages move right only, never into people-only", async () => {
  const w = await world({ name: "Payments", prefix: "PAY", template: "code_review" });
  assert.ok(w.board.workflow?.on, "the Code review flow template stores its mapping");
  assert.deepEqual(w.lists.map((l) => l.name), [...TEMPLATES.code_review.lists]);
  const k = await newCard(w, "To Do Next");
  const s1 = await w.m.call("set_working", { card_id: k.ref });
  assert.equal(s1.out.workflow.moved, true); assert.equal(s1.out.workflow.to, "Doing");
  assert.equal(await listOf(w, k.id), listId(w, "Doing"));
  const act = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, k.id), eq(activityEvents.type, "card_moved")));
  // 1.2.3: the from-list is logged too, for "moved this from To Do Next to Doing (working, Agent workflow)"
  assert.ok(act.some((a) => a.actorType === "agent" && (a.payload as { toName?: string; fromName?: string }).toName === "Doing" && (a.payload as { fromName?: string }).fromName === "To Do Next"));
  assert.equal((await w.m.call("set_working", { card_id: k.ref, stage: "self_review" })).out.workflow.to, "AI Review");
  // a PR link in a comment = review
  const c = await w.m.call("add_comment", { card_id: k.ref, body: "PR: https://github.com/acme/pay/pull/7" });
  assert.equal(c.out.workflow.to, "PR Review");
  // further right stays: back to "working" doesn't move it left
  const back = await w.m.call("set_working", { card_id: k.ref });
  assert.equal(back.out.workflow.moved, false); assert.match(back.out.workflow.reason, /further along/);
  // a card in Prod Review (people-only) or Done never moves
  const shipped = await newCard(w, "Prod Review", "Live");
  assert.equal((await w.m.call("set_working", { card_id: shipped.ref, stage: "review" })).out.workflow.moved, false);
  // an archived card never moves
  const old = await newCard(w, "Backlog", "Old");
  await w.owner.patch(`/api/cards/${old.id}`, { archived: true });
  const ar = await w.m.call("set_working", { card_id: old.ref });
  assert.equal(ar.out.workflow.moved, false); assert.match(ar.out.workflow.reason, /archived or done/);
  // review into a people-only list: saving that mapping is refused (v1.3.1); one already stored says how to fix it
  const bad = { ...w.board.workflow, review: listId(w, "Done") };
  assert.equal((await w.owner.patch(`/api/boards/${w.board.id}`, { workflow: bad })).status, 400);
  await w.h.db.update(boards).set({ workflow: bad }).where(eq(boards.id, w.board.id));
  const k2 = await newCard(w, "Doing", "Other");
  const r2 = await w.m.call("set_working", { card_id: k2.ref, stage: "review" });
  assert.equal(r2.out.workflow.moved, false); assert.equal(r2.out.workflow.reason, WORKFLOW_BLOCKED);
});

test("agent workflow: a person moving a card back holds it for 10 minutes; off means no moves; archived target", async () => {
  const w = await world({ name: "Payments", prefix: "PAY", template: "code_review" });
  const k = await newCard(w, "To Do Next");
  await w.m.call("set_working", { card_id: k.ref });
  assert.equal((await w.owner.patch(`/api/cards/${k.id}`, { listId: listId(w, "To Do Next") })).status, 200);
  const held = await w.m.call("set_working", { card_id: k.ref });
  assert.equal(held.out.workflow.moved, false); assert.match(held.out.workflow.reason, /moved this card back/);
  w.h.clock.advance(MOVED_BACK_MS + 1000);
  assert.equal((await w.m.call("set_working", { card_id: k.ref })).out.workflow.to, "Doing");
  // turned off
  assert.equal((await w.owner.patch(`/api/boards/${w.board.id}`, { workflow: { ...w.board.workflow, on: false } })).status, 200);
  const k2 = await newCard(w, "Backlog", "Two");
  const off = await w.m.call("set_working", { card_id: k2.ref });
  assert.equal(off.out.workflow.moved, false); assert.match(off.out.workflow.reason, /doesn.t move cards for agents; ask a person to turn on Agent workflow/);
  // back to the inferred default, then the working list archived: nothing to move to
  await w.owner.patch(`/api/boards/${w.board.id}`, { workflow: null });
  await w.owner.patch(`/api/lists/${listId(w, "Doing")}`, { archived: true });
  const gone = await w.m.call("set_working", { card_id: k2.ref });
  assert.equal(gone.out.workflow.moved, false);
});

test("agent workflow: owners and admins edit it, members can't; an unmatched board moves nothing", async () => {
  const w = await world({ name: "Ideas", prefix: "IDE", lists: ["Someday", "Maybe"] });
  const k = await newCard(w, "Someday");
  assert.equal((await w.m.call("set_working", { card_id: k.ref })).out.workflow.moved, false);
  const mem = await join(w.h, w.owner, w.ws, "mo@example.com", "member");
  const wf = { on: true, working: listId(w, "Maybe"), self_review: null, review: null, people_only: null };
  assert.equal((await mem.b.patch(`/api/boards/${w.board.id}`, { workflow: wf })).status, 403);
  assert.equal((await w.owner.patch(`/api/boards/${w.board.id}`, { workflow: { ...wf, working: "00000000-0000-4000-8000-000000000000" } })).status, 400);
  assert.equal((await w.owner.patch(`/api/boards/${w.board.id}`, { workflow: wf })).status, 200);
  assert.equal((await w.m.call("set_working", { card_id: k.ref })).out.workflow.to, "Maybe");
});

/* ---------- decision numbers and short addresses ---------- */
test("decisions numbered per workspace; D-n resolves inside the workspace only", async () => {
  const w = await world();
  await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  const a1 = await w.m.call("ask_person", { board_id: "PAY", question: "Ship it?", wait_seconds: 0 });
  const a2 = await w.m.call("ask_person", { board_id: "PAY", question: "Which bank?", wait_seconds: 0 });
  assert.equal(a1.out.ref, "D-1"); assert.equal(a2.out.ref, "D-2");
  assert.match(a2.out.url, /\/w\/[a-z0-9-]+\/decisions\/D-2$/);
  const r = await w.owner.get(`/api/workspaces/${w.ws}/resolve/decision/D-2`);
  assert.equal(r.status, 200); assert.equal(r.json.decision.id, a2.out.decision_id);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/resolve/decision/D-9`)).status, 404);
  assert.equal((await w.m.call("get_decision", { decision_id: "D-1" })).out.decision_id, a1.out.decision_id);
  const [ws] = await w.h.db.select().from(workspaces).where(eq(workspaces.id, w.ws));
  assert.equal(ws!.decisionSeq, 2);
  // another workspace can't resolve this one's numbers or ids
  const h2 = browser(w.h);
  const other = await setUp(w.h, { email: "zed@example.com", workspace: "Zed" }).catch(() => null);
  if (other) assert.equal((await other.b.get(`/api/workspaces/${w.ws}/resolve/decision/D-1`)).status, 404);
  void h2;
  // bell: unread equals the rows shown unread; a withdrawn question stops waiting
  await w.m.call("update_decision", { decision_id: "D-1", status: "withdrawn" });
  const n = (await w.owner.get(`/api/workspaces/${w.ws}/notifications`)).json;
  const unreadRows = n.notifications.filter((x: { read: boolean }) => !x.read).length;
  assert.equal(n.unread, unreadRows);
  assert.ok(!n.notifications.some((x: { decisionId: string; text: string }) => x.decisionId === a1.out.decision_id && /waiting on you/.test(x.text)));
});

test("boards resolve by prefix (old prefix kept as an alias); agents by slug", async () => {
  const w = await world();
  const r = await w.owner.get(`/api/workspaces/${w.ws}/resolve/board/PAY?slug=payments`);
  assert.equal(r.status, 200); assert.equal(r.json.board.id, w.board.id);
  assert.equal((await w.owner.patch(`/api/boards/${w.board.id}`, { prefix: "PAYS" })).status, 200);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/resolve/board/PAY`)).json.board.id, w.board.id);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/resolve/board/NOPE`)).status, 404);
  const ag = await w.owner.get(`/api/workspaces/${w.ws}/resolve/agent/claude-code-ana`);
  assert.equal(ag.status, 200); assert.equal(ag.json.agent.id, w.agentId);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/resolve/agent/${w.agentId}`)).status, 404, "1.3.2: by slug only, never a uuid");
});

/* ---------- New board fields, linked repositories, proposals ---------- */
test("New board: lists, prefix and repository; one repository per board; members can't link one", async () => {
  const w = await world();
  const b = await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Web", prefix: "WEB", lists: ["Inbox", "Now"], repo: "https://github.com/acme/web.git" });
  assert.equal(b.status, 201, JSON.stringify(b.json));
  assert.equal(b.json.board.repo, "acme/web");
  assert.deepEqual((await w.owner.get(`/api/boards/${b.json.board.id}`)).json.lists.map((l: { name: string }) => l.name), ["Inbox", "Now"]);
  const dup = await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Web 2", repo: "acme/web" });
  assert.equal(dup.status, 409);
  // 1.2.3 (SPEC §11e item 9): the SPEC's inline error copy, naming the board the person can see
  assert.equal(dup.json.error.message, "Already linked to Web. One repository belongs to one board.");
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Bad", repo: "not a repo" })).json.error.message, "Type it as owner/name, like northwind/payments.");
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Empty", lists: [""] })).status, 400);
  const mem = await join(w.h, w.owner, w.ws, "mo@example.com", "member");
  assert.equal((await mem.b.post(`/api/workspaces/${w.ws}/boards`, { name: "Mine", repo: "acme/mine" })).status, 403);
  // the repository picker: repos sessions reported, newest first, and which board each is linked to
  await w.m.call("hello", { repo: "acme/api" });
  const repos = (await w.owner.get(`/api/workspaces/${w.ws}/repos`)).json.repos as { repo: string; board: { id: string; name: string } | null }[];
  assert.ok(repos.some((x) => x.repo === "acme/api" && !x.board));
  assert.ok(repos.some((x) => x.repo === "acme/web" && x.board?.name === "Web"));
  // "Seen from <agent> · 14 min ago": the agent of the repository's latest session, only one the viewer can see
  type Seen = { repo: string; seenBy: { name: string; at: string } | null };
  const seen = (await w.owner.get(`/api/workspaces/${w.ws}/repos`)).json.repos as Seen[];
  assert.equal(seen.find((x) => x.repo === "acme/api")?.seenBy?.name, "Claude Code · Ana");
  assert.equal(seen.find((x) => x.repo === "acme/web")?.seenBy, null, "linked, never reported: no agent");
  await w.h.db.update(agents).set({ removedAt: new Date() }).where(eq(agents.id, w.agentId));
  const gone = (await w.owner.get(`/api/workspaces/${w.ws}/repos`)).json.repos as Seen[];
  assert.equal(gone.find((x) => x.repo === "acme/api")?.seenBy, null, "a removed agent is not named");
  assert.deepEqual((await mem.b.get(`/api/workspaces/${w.ws}/repos`)).json.repos.find((x: Seen) => x.repo === "acme/api")?.seenBy ?? null, null);
});

test("proposal approved: the session moves to the new board, hello says so, sessions keep Idle state", async () => {
  const w = await world();
  await w.m.call("hello", { repo: "northwind/api", branch: "main" });
  const p = await w.m.call("propose_board", { name: "Northwind API", prefix: "NW" });
  assert.equal(p.out.status, "pending");
  assert.match(p.out.note, /get_decision/);
  w.h.clock.advance(60e3); // the owner answers a minute later
  assert.equal((await w.owner.post(`/api/proposals/${p.out.proposal_id}/create`, {})).status, 201);
  const [s] = await w.h.db.select().from(agentSessions).where(eq(agentSessions.agentId, w.agentId));
  const [nb] = await w.h.db.select().from(boards).where(and(eq(boards.workspaceId, w.ws), eq(boards.prefix, "NW")));
  assert.equal(s!.boardId, nb!.id);
  // a new session: hello points at the board made from the proposal
  // a new session of the same agent: hello says the proposal's board was created
  const m2 = mcp(w.h, w.token);
  await m2.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "second" } });
  const hi = await m2.call("hello", { repo: "northwind/api", branch: "main" });
  assert.equal(hi.error, null, hi.error ?? "");
  assert.match(JSON.stringify(hi.out), /Your board NW was created; add your cards there/);
  const [d] = await w.h.db.select().from(decisions).where(eq(decisions.id, p.out.proposal_id));
  assert.equal(d!.status, "resolved");
});

/* ---------- listening, picked up, unpicked alert, hand-off, adoption, card events ---------- */
const pickupNotes = async (w: W) => ((await w.owner.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications as { text: string }[]).filter((n) => /^Picked up by/.test(n.text));
async function second(w: W, name: string, body: Record<string, unknown> = {}) {
  const a = await w.owner.post(`/api/workspaces/${w.ws}/agents`, { name, client: "claude_code", ...body });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const m = mcp(w.h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name } });
  return { id: a.json.agent.id as string, m };
}

test("instructions say keep listening and acknowledge; a chat message is picked up once, with one note", async () => {
  const w = await world();
  const init = await w.m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "t" } });
  assert.match(init.json.result.instructions, /your recurring check finds it/);
  assert.match(init.json.result.instructions, /Acknowledge each new message at once/);
  await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Status?", board: w.board.id })).status, 201);
  const r1 = await w.m.call("read_messages", {});
  assert.equal(r1.out.direct_messages.length, 1);
  await w.m.call("read_messages", {});
  const conv = (await w.owner.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`)).json.messages as { sender: string; pickedUp: string | null; pickedWhere: string | null }[];
  // SPEC §11e item 12: "Picked up by <agent> · <board>", the repo and branch on hover
  assert.equal(conv.find((m) => m.sender === "user")!.pickedUp, "Picked up by Claude Code · Ana · Payments");
  assert.equal(conv.find((m) => m.sender === "user")!.pickedWhere, "acme/pay");
  assert.equal((await pickupNotes(w)).length, 1);
});

test("an answer is picked up on the first read; nobody picking up alerts once after 15 minutes", async () => {
  const { sweepUnpicked } = await import("../src/server/pickup.ts");
  const w = await world();
  await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  const a = await w.m.call("ask_person", { board_id: "PAY", question: "Ship it?", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
  const b = await w.m.call("ask_person", { board_id: "PAY", question: "Which bank?", options: [{ label: "A" }, { label: "B" }], wait_seconds: 0 });
  assert.equal((await w.owner.post(`/api/decisions/${a.out.decision_id}/answer`, { option: "A" })).status, 200);
  assert.equal((await w.owner.post(`/api/decisions/${b.out.decision_id}/answer`, { option: "A" })).status, 200);
  await w.m.call("get_decision", { decision_id: a.out.decision_id });
  await w.m.call("get_decision", { decision_id: a.out.decision_id });
  const th = (await w.owner.get(`/api/decisions/${a.out.decision_id}`)).json.decision;
  assert.ok(th.pickedUpAt);
  assert.deepEqual(th.messages.filter((m: { body: string }) => /^Picked up by/.test(m.body)).map((m: { body: string }) => m.body), ["Picked up by Claude Code · Ana · Payments · acme/pay"]);
  assert.equal((await pickupNotes(w)).length, 1);
  // b: nobody reads it
  w.h.clock.advance(10 * 60e3);
  assert.equal((await sweepUnpicked(w.h.db, w.h.clock.now())).decisions, 0);
  w.h.clock.advance(6 * 60e3);
  assert.equal((await sweepUnpicked(w.h.db, w.h.clock.now())).decisions, 1);
  assert.equal((await sweepUnpicked(w.h.db, w.h.clock.now())).decisions, 0);
  const n = (await w.owner.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications as { type: string; text: string; decisionId: string }[];
  assert.deepEqual(n.filter((x) => x.type === "unpicked").map((x) => [x.text, x.decisionId]), [["No session of Claude Code · Ana has picked up your answer: Which bank?", b.out.decision_id]]);
  assert.equal((await w.owner.get(`/api/decisions/${b.out.decision_id}`)).json.decision.unpicked, true);
});

test("hand a decision to another agent; the old one is told; agents that can't see the board are refused", async () => {
  const w = await world();
  await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  const a = await w.m.call("ask_person", { board_id: "PAY", question: "Ship it?", options: [{ label: "Yes" }], wait_seconds: 0 });
  const other = await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Other", prefix: "OTH" });
  const blind = await second(w, "Blind agent", { boardScope: [other.json.board.id] });
  const b2 = await second(w, "Codex · Ana");
  // §11e: agents that can't see the board are listed, disabled (canSee false); the asking agent isn't listed
  const t = (await w.owner.get(`/api/decisions/${a.out.decision_id}/hand-targets`)).json as { agents: { id: string; canSee: boolean; live: boolean }[]; board: { name: string } };
  assert.equal(t.board.name, "Payments");
  assert.equal(t.agents.find((x) => x.id === b2.id)?.canSee, true);
  assert.equal(t.agents.find((x) => x.id === blind.id)?.canSee, false);
  assert.ok(!t.agents.some((x) => x.id === w.agentId));
  assert.equal((await w.owner.post(`/api/decisions/${a.out.decision_id}/hand`, { agentId: blind.id })).status, 403);
  assert.equal((await w.owner.post(`/api/decisions/${a.out.decision_id}/hand`, { agentId: b2.id })).status, 200);
  const th = (await w.owner.get(`/api/decisions/${a.out.decision_id}`)).json.decision;
  assert.ok(th.messages.some((m: { body: string }) => m.body === "Handed to Codex · Ana by Ana Ruiz"));
  assert.equal((await w.owner.post(`/api/decisions/${a.out.decision_id}/answer`, { option: "A" })).status, 200);
  await b2.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  const r2 = await b2.m.call("read_messages", {});
  assert.ok(JSON.stringify(r2.out).includes(a.out.decision_id), "the new agent gets it");
  const old = await w.m.call("read_messages", {});
  assert.equal(old.out.handed_away[0].now_with, "Codex · Ana");
  assert.equal((await w.m.call("read_messages", {})).out.handed_away, undefined, "told once");
  // a person who can't see the board can't hand it
  const g = await join(w.h, w.owner, w.ws, "gus@example.com", "guest", other.json.board.id);
  assert.equal((await g.b.post(`/api/decisions/${a.out.decision_id}/hand`, { agentId: w.agentId })).status, 404);
});

test("chat hand-targets list the agents the person sees, those that can't see the message's board disabled", async () => {
  const w = await world();
  const other = await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Other", prefix: "OTH" });
  const blind = await second(w, "Blind agent", { boardScope: [other.json.board.id] });
  const b2 = await second(w, "Codex · Ana");
  await b2.m.call("hello", { repo: "acme/pay", board_id: "PAY" }); // a live session
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Status?", boardId: w.board.id })).status, 201);
  const t = (await w.owner.get(`/api/workspaces/${w.ws}/chat/${w.agentId}/hand-targets`)).json as { agents: { id: string; canSee: boolean; live: boolean }[]; board: { name: string } | null };
  assert.equal(t.board?.name, "Payments");
  // initialize already opens a session, so both are live; can-see rows come first, never the agent itself
  assert.deepEqual(t.agents.map((x) => [x.id, x.canSee, x.live]), [[b2.id, true, true], [blind.id, false, true]], "can-see first; never the agent itself");
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/hand`, { agentId: blind.id })).status, 403);
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/hand`, { agentId: b2.id })).status, 200);
});

test("hello adopts unpicked decisions of an ended agent only when the board allows it", async () => {
  const w = await world();
  await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  const a = await w.m.call("ask_person", { board_id: "PAY", question: "Ship it?", options: [{ label: "Yes" }], wait_seconds: 0 });
  assert.equal((await w.owner.post(`/api/decisions/${a.out.decision_id}/answer`, { option: "A" })).status, 200);
  w.h.clock.advance(3 * 3600e3); // the asking agent's session ends (2 h quiet)
  // members can't change the setting
  const mem = await join(w.h, w.owner, w.ws, "mo@example.com", "member");
  assert.equal((await mem.b.patch(`/api/boards/${w.board.id}`, { adoptOthers: true })).status, 403);
  // off for the same owner: not adopted
  assert.equal((await w.owner.patch(`/api/boards/${w.board.id}`, { adoptSameOwner: false })).status, 200);
  const b2 = await second(w, "Codex · Ana");
  const h1 = await b2.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  assert.equal(h1.out.picked_up, undefined);
  // on: adopted and picked up, with a thread line
  await w.owner.patch(`/api/boards/${w.board.id}`, { adoptSameOwner: true });
  const h2 = await b2.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  assert.deepEqual(h2.out.picked_up.adopted, [a.out.decision_id]);
  const [d] = await w.h.db.select().from(decisions).where(eq(decisions.id, a.out.decision_id));
  assert.equal(d!.fromId, b2.id); assert.ok(d!.pickedUpAt);
  const th = (await w.owner.get(`/api/decisions/${a.out.decision_id}`)).json.decision;
  assert.ok(th.messages.some((m: { body: string }) => /^Adopted by Codex · Ana · acme\/pay/.test(m.body)));
  // another person's agent needs adopt_others
  const lena = await join(w.h, w.owner, w.ws, "lena@example.com", "member");
  const la = await lena.b.post(`/api/workspaces/${w.ws}/agents`, { name: "Lena's agent", client: "claude_code" });
  const lm = mcp(w.h, la.json.token);
  await lm.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "l" } });
  await b2.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  const q = await b2.m.call("ask_person", { board_id: "PAY", question: "Other?", options: [{ label: "Yes" }], wait_seconds: 0 });
  w.h.clock.advance(3 * 3600e3);
  assert.equal((await lm.call("hello", { repo: "acme/pay", board_id: "PAY" })).out.picked_up, undefined);
  await w.owner.patch(`/api/boards/${w.board.id}`, { adoptOthers: true });
  assert.deepEqual((await lm.call("hello", { repo: "acme/pay", board_id: "PAY" })).out.picked_up.adopted, [q.out.decision_id]);
});

test("chat hand-off, and card events after a cursor", async () => {
  const w = await world();
  await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  const b2 = await second(w, "Codex · Ana");
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Anyone?", board: w.board.id })).status, 201);
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/hand`, { agentId: b2.id })).status, 200);
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/hand`, { agentId: b2.id })).status, 409);
  assert.equal((await w.m.call("read_messages", {})).out.direct_messages.length, 0, "the old agent no longer gets it");
  await b2.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  assert.equal((await b2.m.call("read_messages", {})).out.direct_messages[0].body ?? (await b2.m.call("read_messages", {})).out.direct_messages[0].text, "Anyone?");
  // card events: a person's move and comment on the agent's card, not the agent's own changes
  const k = await w.m.call("create_card", { board_id: "PAY", title: "Events" });
  const t0 = w.h.clock.now().toISOString();
  w.h.clock.advance(1000);
  const card = (await w.owner.get(`/api/boards/${w.board.id}`)).json.cards.find((x: { title: string }) => x.title === "Events");
  assert.equal((await w.owner.patch(`/api/cards/${card.id}`, { listId: listId(w, "Done") })).status, 200);
  assert.equal((await w.owner.post(`/api/cards/${card.id}/comments`, { body: "Looks good" })).status, 201);
  const r = await w.m.call("read_messages", { cards_since: t0 });
  const evs = r.out.card_events as { card_id: string; event: string; by: string }[];
  assert.deepEqual(evs.map((e) => e.event), ["moved", "commented"]);
  assert.ok(evs.every((e) => e.card_id === (k.out.ref ?? k.out.id) && e.by === "Ana Ruiz"), JSON.stringify(evs));
  assert.equal((await w.m.call("read_messages", { cards_since: r.out.cards_cursor })).out.card_events.length, 0);
  // the agent loses the board: no more events from it
  await w.owner.post(`/api/cards/${card.id}/comments`, { body: "Secret" });
  const oth = await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Other", prefix: "OTH" });
  await w.h.db.update(agents).set({ boardScope: [oth.json.board.id] }).where(eq(agents.id, w.agentId));
  assert.equal((await w.m.call("read_messages", { cards_since: r.out.cards_cursor })).out.card_events?.length ?? 0, 0);
});
