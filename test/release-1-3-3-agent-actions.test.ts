// SPDX-License-Identifier: FSL-1.1-MIT
// Release 1.3.3 (SPEC §6.2): agents act on cards like members. create_card/update_card take priority, labels,
// due and owner; update_card moves to another board, restores, edits items and renames checklists; copy_card;
// update_comment/delete_comment and delete_attachment for the agent's own; sort_list and move_list_cards behind
// "Edit lists and labels". Every change writes activity with the agent as actor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, sql } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, agents, attachments, boardMembers, cards, workspaceMembers } from "../src/server/db/schema.ts";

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
async function world(env: Parameters<typeof harness>[0] = {}) {
  const h = await harness(env);
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).json.board;
  const full = (await owner.get(`/api/boards/${board.id}`)).json;
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Helper · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  return { h, owner, ws, user, board, lists: full.lists as { id: string; name: string }[], labels: full.labels as { id: string; name: string }[], m, agentId: a.json.agent.id as string };
}
type W = Awaited<ReturnType<typeof world>>;
const acts = async (w: W, cardId: string) => w.h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, cardId), eq(activityEvents.actorType, "agent"), eq(activityEvents.actorId, w.agentId)));

test("create_card takes priority, labels, due and owner; cards carry label names", async () => {
  const w = await world();
  const lena = await join(w.h, w.owner, w.ws, "lena@example.test", "member");
  const c = await w.m.call("create_card", { board_id: "PAY", title: "Retry webhooks", priority: "high", labels: ["bug", w.labels.find((l) => l.name === "Ops")!.id], due: "2026-12-20", owner: "lena" });
  assert.equal(c.error, null, c.error ?? "");
  assert.equal(c.out.priority, "high");
  assert.deepEqual(c.out.labels, ["Bug", "Ops"]);
  assert.equal(c.out.due, "2026-12-20");
  assert.equal(c.out.owner.id, lena.id);
  const listed = await w.m.call("list_my_cards", {});
  assert.deepEqual(listed.out.cards[0].labels, ["Bug", "Ops"]);
  assert.ok((await acts(w, c.out.uuid)).some((e) => e.type === "card_labels"));
  // an unknown label is refused before anything is written, and the reply lists the board's labels
  const bad = await w.m.call("create_card", { board_id: "PAY", title: "x", labels: ["Infra"] });
  assert.match(bad.error!, /No label "Infra" on Payments\. Labels: Bug, Feature, Design, Ops, Research/);
  assert.match((await w.m.call("create_card", { board_id: "PAY", title: "x", owner: "Nobody" })).error!, /No person "Nobody"/);
  assert.match((await w.m.call("create_card", { board_id: "PAY", title: "x", priority: "asap" })).error!, /priority/);
  assert.match((await w.m.call("create_card", { board_id: "PAY", title: "x", due: "next week" })).error!, /due/);
  assert.equal((await w.h.db.select().from(cards).where(eq(cards.title, "x"))).length, 0);
});

test("update_card sets priority, labels, due and owner, edits items and renames checklists, as the agent", async () => {
  const w = await world();
  const lena = await join(w.h, w.owner, w.ws, "lena@example.test", "member");
  const c = (await w.m.call("create_card", { board_id: "PAY", title: "Refunds", labels: ["Bug"], add_items: [{ text: "Queue" }] })).out;
  const u = await w.m.call("update_card", { card_id: c.id, priority: "urgent", labels: ["Feature"], remove_labels: ["bug"], due: "2026-12-24", owner: lena.id });
  assert.equal(u.error, null, u.error ?? "");
  assert.equal(u.out.priority, "urgent"); assert.deepEqual(u.out.labels, ["Feature"]); assert.equal(u.out.due, "2026-12-24"); assert.equal(u.out.owner.id, lena.id);
  const cleared = await w.m.call("update_card", { card_id: c.id, due: null, priority: "none" });
  assert.equal(cleared.out.due, null); assert.equal(cleared.out.priority, "none");
  const cl = u.out.checklists[0];
  const e = await w.m.call("update_card", { card_id: c.id, edit_items: [{ item_id: cl.items[0].id, text: "Retry queue" }], rename_checklists: [{ checklist_id: cl.id, title: "Server" }] });
  assert.equal(e.out.checklists[0].title, "Server"); assert.equal(e.out.checklists[0].items[0].text, "Retry queue");
  assert.match((await w.m.call("update_card", { card_id: c.id, edit_items: [{ item_id: "nope", text: "x" }] })).error!, /No checklist item/);
  assert.match((await w.m.call("update_card", { card_id: c.id, rename_checklists: [{ checklist_id: "nope", title: "x" }] })).error!, /No checklist/);
  assert.match((await w.m.call("update_card", { card_id: c.id, remove_labels: ["Infra"] })).error!, /Labels: Bug, Feature/);
  const types = (await acts(w, c.uuid)).map((x) => x.type);
  for (const t of ["card_priority", "card_labels", "card_due_set", "card_due_removed", "card_owner", "checklist_item_edited", "checklist_renamed"]) assert.ok(types.includes(t), t);
  // the people's card shows the same labels
  const k = ((await w.owner.get(`/api/boards/${w.board.id}`)).json.cards as { id: string; labelIds: string[] }[]).find((x) => x.id === c.uuid)!;
  assert.deepEqual(k.labelIds, [w.labels.find((l) => l.name === "Feature")!.id]);
  // without "edit cards" the new fields are refused
  await w.h.db.update(agents).set({ permEdit: false }).where(eq(agents.id, w.agentId));
  assert.match((await w.m.call("update_card", { card_id: c.id, priority: "low" })).error!, /isn't allowed to edit cards/);
});

test("update_card moves to another board and restores; copy_card copies here or there", async () => {
  const w = await world();
  const other = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Ops", prefix: "OPS", template: "blank" })).json.board;
  const c = (await w.m.call("create_card", { board_id: "PAY", title: "Rotate keys", labels: ["Bug"], priority: "high" })).out;
  const cp = await w.m.call("copy_card", { card_id: c.id });
  assert.equal(cp.error, null, cp.error ?? "");
  assert.equal(cp.out.title, "Rotate keys (copy)"); assert.deepEqual(cp.out.labels, ["Bug"]); assert.equal(cp.out.priority, "high"); assert.equal(cp.out.copied_from, c.id);
  assert.ok(cp.out.agents.includes("Helper · Ana"));
  assert.ok((await acts(w, cp.out.uuid)).some((e) => e.type === "card_created" && (e.payload as { copiedFrom?: string }).copiedFrom === c.id));
  const there = await w.m.call("copy_card", { card_id: c.id, board_id: "OPS", list_id: "Doing", title: "Rotate keys on ops" });
  assert.equal(there.out.board.id, "OPS"); assert.equal(there.out.list, "Doing"); assert.deepEqual(there.out.labels, ["Bug"]); // matched by name
  // move to another board: keeps its number when free, old labels stay behind unless given
  const mv = await w.m.call("update_card", { card_id: c.id, move_to_board: "OPS", labels: ["Ops"] });
  assert.equal(mv.error, null, mv.error ?? "");
  assert.equal(mv.out.board.id, "OPS"); assert.equal(mv.out.list, "To do"); assert.deepEqual(mv.out.labels, ["Ops"]);
  assert.ok((await acts(w, c.uuid)).some((e) => e.type === "card_moved_board" && e.boardId === other.id));
  assert.equal((await w.m.call("get_card", { card_id: c.id })).out.uuid, c.uuid, "the old id keeps working");
  assert.match((await w.m.call("update_card", { card_id: c.uuid, move_to_board: "NOPE" })).error!, /not found or not visible/);
  // restore
  await w.owner.patch(`/api/agents/${w.agentId}`, { perms: { archive: true } });
  assert.equal((await w.m.call("update_card", { card_id: c.uuid, archived: true })).out.archived, true);
  const back = await w.m.call("update_card", { card_id: c.uuid, restore: true });
  assert.equal(back.error, null, back.error ?? ""); assert.equal(back.out.archived, false);
  assert.ok((await acts(w, c.uuid)).some((e) => e.type === "card_restored"));
  await w.h.db.update(agents).set({ permArchive: false }).where(eq(agents.id, w.agentId));
  assert.match((await w.m.call("update_card", { card_id: c.uuid, restore: true })).error!, /archive cards/);
  await w.h.db.update(agents).set({ permMove: false }).where(eq(agents.id, w.agentId));
  assert.match((await w.m.call("update_card", { card_id: c.uuid, move_to_board: "PAY" })).error!, /move cards/);
});

test("copy_card: Free has no card limit, even with billing on", async () => {
  const w = await world({ billingEnabled: true });
  const c = (await w.m.call("create_card", { board_id: "PAY", title: "One" })).out;
  const list = w.lists[0]!.id;
  await w.h.db.execute(sql`insert into cards (workspace_id, board_id, list_id, number, title, position, created_at, updated_at)
    select ${w.ws}, ${w.board.id}, ${list}, 1000 + g, 'filler', 'a5' || lpad(g::text, 4, '0') || 'V', now(), now() from generate_series(1, 99) g`);
  const r = await w.m.call("copy_card", { card_id: c.id });
  assert.equal(r.error, null);
});

test("update_comment and delete_comment: the agent's own comments only", async () => {
  const w = await world();
  const c = (await w.m.call("create_card", { board_id: "PAY", title: "Docs" })).out;
  const mine = (await w.m.call("add_comment", { card_id: c.id, body: "Draft one" })).out;
  const theirs = (await w.owner.post(`/api/cards/${c.uuid}/comments`, { body: "Looks good" })).json.comment;
  const ed = await w.m.call("update_comment", { comment_id: mine.id, body: "Draft two" });
  assert.equal(ed.error, null, ed.error ?? ""); assert.equal(ed.out.body, "Draft two");
  assert.match((await w.m.call("update_comment", { comment_id: theirs.id, body: "hacked" })).error!, /only edit or delete your own comments/);
  assert.match((await w.m.call("delete_comment", { comment_id: theirs.id })).error!, /your own comments/);
  assert.equal((await w.m.call("delete_comment", { comment_id: mine.id })).out.ok, true);
  const got = (await w.m.call("get_card", { card_id: c.id })).out;
  assert.deepEqual(got.comments.map((x: { body: string }) => x.body), ["Looks good"]);
  const types = (await acts(w, c.uuid)).map((x) => x.type);
  assert.ok(types.includes("comment_edited")); assert.ok(types.includes("comment_deleted"));
  await w.h.db.update(agents).set({ paused: true }).where(eq(agents.id, w.agentId));
  assert.match((await w.m.call("update_comment", { comment_id: theirs.id, body: "x" })).error!, /paused/);
});

test("delete_attachment: only a file the agent uploaded", async () => {
  const w = await world();
  const c = (await w.m.call("create_card", { board_id: "PAY", title: "Logs" })).out;
  const f = (await w.m.call("upload_file", { card_id: c.id, name: "log.txt", base64: Buffer.from("hi").toString("base64") })).out;
  const other = await w.owner.post(`/api/cards/${c.uuid}/attachments`, { fileName: "spec.pdf", mime: "application/pdf", size: 10 });
  assert.equal(other.status, 201, JSON.stringify(other.json));
  const otherId = other.json.attachment.id as string;
  await w.h.db.update(attachments).set({ status: "ready" }).where(eq(attachments.id, otherId));
  assert.equal((await w.m.call("delete_attachment", { attachment_id: f.id })).out.ok, true);
  assert.deepEqual((await w.m.call("get_card", { card_id: c.id })).out.attachments.map((x: { name: string }) => x.name), ["spec.pdf"]);
  assert.ok((await acts(w, c.uuid)).some((e) => e.type === "attachment_removed"));
  assert.match((await w.m.call("delete_attachment", { attachment_id: f.id })).error!, /not found/);
  // a person's file is never the agent's to delete
  assert.match((await w.m.call("delete_attachment", { attachment_id: otherId })).error!, /only delete files you uploaded/);
});

test("sort_list and move_list_cards need Edit lists and labels; a guest owner's agent is read-only", async () => {
  const w = await world();
  // on for new agents since 1.8.1: turn it off to see the refusals
  await w.owner.patch(`/api/agents/${w.agentId}`, { perms: { lists: false } });
  for (const t of ["Charlie", "alpha", "Bravo"]) await w.m.call("create_card", { board_id: "PAY", title: t });
  assert.match((await w.m.call("sort_list", { board_id: "PAY", list_id: "To do", by: "title" })).error!, /edit lists and labels/);
  assert.match((await w.m.call("move_list_cards", { board_id: "PAY", list_id: "To do", to_list: "Doing" })).error!, /edit lists and labels/);
  await w.owner.patch(`/api/agents/${w.agentId}`, { perms: { lists: true } });
  const so = await w.m.call("sort_list", { board_id: "PAY", list_id: "To do", by: "title" });
  assert.equal(so.error, null, so.error ?? ""); assert.equal(so.out.cards, 3);
  const order = async (list: string) => ((await w.owner.get(`/api/boards/${w.board.id}`)).json.cards as { title: string; listId: string; position: string }[])
    .filter((k) => k.listId === w.lists.find((l) => l.name === list)!.id).sort((a, b) => (a.position < b.position ? -1 : 1)).map((k) => k.title);
  assert.deepEqual(await order("To do"), ["alpha", "Bravo", "Charlie"]);
  assert.match((await w.m.call("sort_list", { board_id: "PAY", list_id: "To do", by: "priority" })).error!, /by/);
  const mv = await w.m.call("move_list_cards", { board_id: "PAY", list_id: "To do", to_list: "Doing" });
  assert.equal(mv.out.moved, 3);
  assert.deepEqual(await order("Doing"), ["alpha", "Bravo", "Charlie"]);
  assert.match((await w.m.call("move_list_cards", { board_id: "PAY", list_id: "Doing", to_list: "doing" })).error!, /another list/);
  const ev = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.boardId, w.board.id), eq(activityEvents.actorType, "agent")));
  assert.ok(ev.some((e) => e.type === "list_sorted" && e.actorId === w.agentId));
  assert.equal(ev.filter((e) => e.type === "card_moved" && e.actorId === w.agentId).length, 3);
  // the owner becomes a guest: lists are read-only for the agent
  await w.h.db.update(workspaceMembers).set({ role: "guest" }).where(and(eq(workspaceMembers.workspaceId, w.ws), eq(workspaceMembers.userId, w.user.id)));
  await w.h.db.insert(boardMembers).values({ boardId: w.board.id, userId: w.user.id }).onConflictDoNothing();
  assert.match((await w.m.call("sort_list", { board_id: "PAY", list_id: "Doing", by: "due" })).error!, /read-only/);
  assert.match((await w.m.call("move_list_cards", { board_id: "PAY", list_id: "Doing", to_list: "Done" })).error!, /read-only/);
  // and a guest owner's agent still can't change who is on a card
  const k = (await w.m.call("list_my_cards", {})).out.cards[0];
  assert.match((await w.m.call("update_card", { card_id: k.id, add_people: ["lena"] })).error!, /guest/);
});
