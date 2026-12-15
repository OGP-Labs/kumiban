// SPDX-License-Identifier: FSL-1.1-MIT
// Release 1.2.1: people on cards, agent comments and files show their session, named checklists for agents.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, boardMembers, cardPeople, notifications, workspaceMembers } from "../src/server/db/schema.ts";
import { commentRecipients } from "../src/server/decisions.ts";
import { CHECKLIST_LINE } from "../src/server/agents/core.ts";
import { describe as describeEvent } from "../src/web/ui/lib/activity-text.ts";
import { rowMeta } from "../src/web/ui/lib/decision-meta.ts";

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
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board;
  const full = (await owner.get(`/api/boards/${board.id}`)).json;
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const card = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  return { h, owner, ws, user: user as { id: string; name: string }, board, m, agentId: a.json.agent.id as string, token: a.json.token as string, card };
}
const notes = async (w: Awaited<ReturnType<typeof world>>, userId: string) => w.h.db.select().from(notifications).where(eq(notifications.userId, userId));

test("comment recipients: owner and card people once each, never the writer or anyone @mentioned", () => {
  const actor = { type: "user" as const, id: "u1" };
  assert.deepEqual(commentRecipients({ ownerId: "u1", people: ["u2", "u3", "u2"], actor, mentioned: [{ id: "u3" }] }), ["u2"]);
  assert.deepEqual(commentRecipients({ ownerId: "u2", people: ["u2", "u4"], actor: { type: "agent", id: "a1" }, mentioned: [] }), ["u2", "u4"]);
  assert.deepEqual(commentRecipients({ ownerId: null, mentioned: [], actor }), []);
});

test("people on a card: add, list, remove, activity; only people who can see the board; guests refused", async () => {
  const w = await world();
  const pat = await join(w.h, w.owner, w.ws, "sam@example.com", "member");
  const guest = await join(w.h, w.owner, w.ws, "gina@example.com", "guest", w.board.id);
  // a private board Sam can't see
  const priv = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private" })).json.board;
  const privList = (await w.owner.get(`/api/boards/${priv.id}`)).json.lists[0].id;
  const privCard = (await w.owner.post(`/api/lists/${privList}/cards`, { title: "Hidden" })).json.card;

  assert.equal((await w.owner.put(`/api/cards/${w.card.id}/people/${pat.id}`)).status, 200);
  assert.equal((await w.owner.put(`/api/cards/${w.card.id}/people/${pat.id}`)).status, 200); // idempotent
  const det = (await w.owner.get(`/api/cards/${w.card.id}`)).json;
  assert.deepEqual(det.card.peopleIds, [pat.id]);
  const face = (await w.owner.get(`/api/boards/${w.board.id}`)).json.cards.find((k: { id: string }) => k.id === w.card.id);
  assert.deepEqual(face.peopleIds, [pat.id]);
  assert.deepEqual((await w.owner.get(`/api/cards/${w.card.id}/people`)).json.people.map((p: { id: string }) => p.id), [pat.id]);
  const evs = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, w.card.id), eq(activityEvents.type, "person_added")));
  assert.equal(evs.length, 1);
  assert.equal(describeEvent({ id: "e", cardId: w.card.id, actorType: "user", actorId: w.user.id, type: "person_added", payload: { name: "sam" }, createdAt: "" }), "added sam to the card");
  // Sam is told once
  assert.equal((await notes(w, pat.id)).filter((n) => n.type === "assign" && /added you to PAY-1/.test(n.text)).length, 1);

  // someone who can't see the board can't be added
  assert.equal((await w.owner.put(`/api/cards/${privCard.id}/people/${pat.id}`)).status, 400);
  // guests can't add or remove people; a member who can see the card can
  assert.equal((await guest.b.put(`/api/cards/${w.card.id}/people/${guest.id}`)).status, 403);
  assert.equal((await guest.b.del(`/api/cards/${w.card.id}/people/${pat.id}`)).status, 403);
  assert.equal((await guest.b.get(`/api/cards/${w.card.id}/people`)).json.canEdit, false);
  assert.equal((await pat.b.put(`/api/cards/${w.card.id}/people/${guest.id}`)).status, 200);
  // a bad id is a 404, not a crash; outsiders can't see the card at all
  assert.equal((await w.owner.put(`/api/cards/${w.card.id}/people/nope`)).status, 404);
  assert.equal((await pat.b.put(`/api/cards/${privCard.id}/people/${pat.id}`)).status, 404);

  assert.equal((await w.owner.del(`/api/cards/${w.card.id}/people/${pat.id}`)).status, 200);
  assert.deepEqual((await w.owner.get(`/api/cards/${w.card.id}`)).json.card.peopleIds, [guest.id]);
  assert.equal((await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, w.card.id), eq(activityEvents.type, "person_removed")))).length, 1);
  await w.h.close();
});

test("people on a card get the owner's comment and decision notifications, never their own", async () => {
  const w = await world();
  const pat = await join(w.h, w.owner, w.ws, "sam@example.com", "member");
  const ana = await join(w.h, w.owner, w.ws, "ana@example.com", "member");
  await w.owner.put(`/api/cards/${w.card.id}/people/${pat.id}`);
  await w.owner.put(`/api/cards/${w.card.id}/people/${ana.id}`);
  const before = async (id: string) => (await notes(w, id)).filter((n) => n.type === "comment").length;

  // Sam comments: the owner and Ana hear it, Sam doesn't
  assert.equal((await pat.b.post(`/api/cards/${w.card.id}/comments`, { body: "Looks good" })).status, 201);
  assert.equal(await before(w.user.id), 1);
  assert.equal(await before(ana.id), 1);
  assert.equal(await before(pat.id), 0);
  // @Ana gets the mention, not a second "commented" row
  await w.owner.post(`/api/cards/${w.card.id}/comments`, { body: "@ana please check" });
  assert.equal(await before(ana.id), 1);
  assert.equal((await notes(w, ana.id)).filter((n) => n.type === "mention").length, 1);
  assert.equal(await before(pat.id), 1);

  // an agent comments: owner, Sam and Ana each once
  await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  assert.equal((await w.m.call("add_comment", { card_id: w.card.ref, body: "Done the refund path" })).error, null);
  assert.equal(await before(w.user.id), 2);
  assert.equal(await before(pat.id), 2);
  assert.equal(await before(ana.id), 2);

  // a decision on the card goes to the owner (the person asked); the card's people hear that it was asked
  const r = await w.m.call("ask_person", { card_id: w.card.ref, question: "Refund to card or wallet?", wait_seconds: 0 });
  assert.equal(r.error, null, String(r.error));
  const asked = (await notes(w, pat.id)).filter((n) => n.decisionId === r.out.decision_id);
  assert.equal(asked.length, 1);
  // SPEC §11f item 3: a bell note only, "<agent> asked a decision on PAY-1"
  assert.match(asked[0]!.text, /asked a decision on PAY-1$/);
  assert.equal(asked[0]!.type, "decision_on_card");
  assert.equal((await notes(w, w.user.id)).filter((n) => n.decisionId === r.out.decision_id && n.type === "comment").length, 0);
  await w.h.close();
});

test("MCP: get_card lists people; update_card add_people / remove_people by name or id, within what the owner sees", async () => {
  const w = await world();
  const pat = await join(w.h, w.owner, w.ws, "sam@example.com", "member");
  await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  const add = await w.m.call("update_card", { card_id: w.card.ref, add_people: ["Sam"] });
  assert.equal(add.error, null, String(add.error));
  assert.deepEqual(add.out.people, ["sam"]);
  assert.deepEqual((await w.m.call("get_card", { card_id: w.card.ref })).out.people, ["sam"]);
  const ev = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, w.card.id), eq(activityEvents.type, "person_added")));
  assert.equal(ev[0]?.actorType, "agent");
  // unknown names are refused with who can be added
  assert.match(String((await w.m.call("update_card", { card_id: w.card.ref, add_people: ["Nobody"] })).error), /No person "Nobody"/);
  const rm = await w.m.call("update_card", { card_id: w.card.ref, remove_people: [pat.id] });
  assert.deepEqual(rm.out.people, []);
  assert.equal((await w.h.db.select().from(cardPeople).where(eq(cardPeople.cardId, w.card.id))).length, 0);

  // an agent whose owner is now a guest (still on this board) can't change who is on a card
  const mo = await join(w.h, w.owner, w.ws, "mo@example.com", "member");
  const ga = await mo.b.post(`/api/workspaces/${w.ws}/agents`, { name: "Mo bot", client: "claude_code" });
  assert.equal(ga.status, 201, JSON.stringify(ga.json));
  await w.h.db.update(workspaceMembers).set({ role: "guest" }).where(and(eq(workspaceMembers.workspaceId, w.ws), eq(workspaceMembers.userId, mo.id)));
  await w.h.db.insert(boardMembers).values({ boardId: w.board.id, userId: mo.id });
  const gm = mcp(w.h, ga.json.token);
  await gm.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  assert.match(String((await gm.call("update_card", { card_id: w.card.ref, add_people: ["sam"] })).error), /guest/);
  await w.h.close();
});

test("agent comments and files carry the session: the card detail labels them with the session's board", async () => {
  const w = await world();
  await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  assert.equal((await w.m.call("add_comment", { card_id: w.card.ref, body: "From the session" })).error, null);
  assert.equal((await w.m.call("upload_file", { card_id: w.card.ref, name: "notes.txt", mime: "text/plain", base64: Buffer.from("hi").toString("base64") })).error, null);
  await w.owner.post(`/api/cards/${w.card.id}/comments`, { body: "A person's comment" });
  const det = (await w.owner.get(`/api/cards/${w.card.id}`)).json;
  const ac = det.comments.find((c: { body: string }) => c.body === "From the session");
  assert.equal(ac.session, "Payments");
  assert.equal(det.comments.find((c: { body: string }) => c.body === "A person's comment").session, null);
  assert.equal(det.attachments.find((f: { fileName: string }) => f.fileName === "notes.txt").session, "Payments");
  // a session on a private board: named for people who can see that board, unnamed for the rest
  await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private" });
  const pat = await join(w.h, w.owner, w.ws, "sam@example.com", "member");
  const m2 = mcp(w.h, w.token);
  await m2.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "second" } });
  await m2.call("hello", { repo: "acme/secret", board_id: "SEC" });
  assert.equal((await m2.call("add_comment", { card_id: w.card.ref, body: "From the secret session" })).error, null);
  const bySecret = (b: B) => b.get(`/api/cards/${w.card.id}`).then((r) => r.json.comments.find((c: { body: string }) => c.body === "From the secret session").session);
  assert.equal(await bySecret(w.owner), "Secret");
  assert.equal(await bySecret(pat.b), null);
  await w.h.close();
});

test("named checklists: create_card checklist_title and update_card add_items checklist_title", async () => {
  const w = await world();
  await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  const c = await w.m.call("create_card", { title: "Ship refunds", checklist_title: "Build", add_items: [{ text: "API" }, { text: "UI" }, { text: "Announce", checklist_title: "Launch" }] });
  assert.equal(c.error, null, String(c.error));
  assert.deepEqual(c.out.checklists.map((l: { title: string; items: { text: string }[] }) => [l.title, l.items.map((i) => i.text)]), [["Build", ["API", "UI"]], ["Launch", ["Announce"]]]);
  const u = await w.m.call("update_card", { card_id: c.out.id, add_items: [{ text: "Docs", checklist_title: "Launch" }, { text: "Rollback plan", checklist_title: "Review" }, { text: "Tests" }] });
  assert.equal(u.error, null, String(u.error));
  const byTitle = Object.fromEntries(u.out.checklists.map((l: { title: string; items: { text: string }[] }) => [l.title, l.items.map((i) => i.text)]));
  assert.deepEqual(byTitle, { Build: ["API", "UI", "Tests"], Launch: ["Announce", "Docs"], Review: ["Rollback plan"] });
  // a plain create_card still makes one "Checklist"
  const p = await w.m.call("create_card", { title: "Plain", add_items: [{ text: "one" }] });
  assert.deepEqual(p.out.checklists.map((l: { title: string }) => l.title), ["Checklist"]);
  await w.h.close();
});

test("agent instructions tell agents to keep the checklist true", async () => {
  const w = await world();
  const init = await w.m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  assert.ok(String(init.json.result.instructions).includes(CHECKLIST_LINE));
  assert.match(CHECKLIST_LINE, /never tick what isn't done/);
  await w.h.close();
});

test("copying a card, a list or a board copies its people who can see the target", async () => {
  const w = await world();
  const pat = await join(w.h, w.owner, w.ws, "sam@example.com", "member");
  await w.owner.put(`/api/cards/${w.card.id}/people/${pat.id}`);
  const peopleOf = async (id: string) => (await w.owner.get(`/api/cards/${id}`)).json.card.peopleIds as string[];
  // Copy card
  const copy = await w.owner.post(`/api/cards/${w.card.id}/copy`);
  assert.equal(copy.status, 201, JSON.stringify(copy.json));
  assert.deepEqual(await peopleOf(copy.json.card.id), [pat.id]);
  // Copy list
  const listId = (await w.owner.get(`/api/cards/${w.card.id}`)).json.card.listId;
  const lc = await w.owner.post(`/api/lists/${listId}/copy`, {});
  assert.equal(lc.status, 201, JSON.stringify(lc.json));
  for (const k of lc.json.cards as { id: string }[]) assert.deepEqual(await peopleOf(k.id), [pat.id]);
  // Copy a private board: only its maker can see the copy, so Sam isn't copied
  await w.owner.patch(`/api/boards/${w.board.id}`, { visibility: "private" });
  const bc = await w.owner.post(`/api/boards/${w.board.id}/copy`, { name: "Payments copy" });
  assert.equal(bc.status, 201, JSON.stringify(bc.json));
  const copied = (await w.owner.get(`/api/boards/${bc.json.board.id}`)).json.cards as { peopleIds: string[] }[];
  assert.ok(copied.length > 0);
  for (const k of copied) assert.deepEqual(k.peopleIds, []);
  const rows = await w.h.db.select().from(cardPeople).where(eq(cardPeople.userId, pat.id));
  assert.equal(rows.length, 1 + 1 + (lc.json.cards as unknown[]).length); // the original, the card copy, the list copy
  // a workspace board copy keeps them
  await w.owner.patch(`/api/boards/${w.board.id}`, { visibility: "workspace" });
  const bc2 = await w.owner.post(`/api/boards/${w.board.id}/copy`, { name: "Payments copy 2" });
  const copied2 = (await w.owner.get(`/api/boards/${bc2.json.board.id}`)).json.cards as { peopleIds: string[] }[];
  assert.ok(copied2.every((k) => k.peopleIds.length === 1 && k.peopleIds[0] === pat.id));
  await w.h.close();
});

test("Decisions row meta: recipient first, board unless one board is filtered, agent in the tooltip and accessible name", () => {
  const r = { status: "open" as const, to: { id: "u2", name: "Sam Lee", initials: "SL", avatarColor: null }, from: { type: "agent" as const, id: "a1", name: "Claude Code · Lena", initials: "CC", avatarColor: null, paused: false, ownerId: "u1" }, board: { id: "b1", name: "Northwind", prefix: "BC", color: "blue" }, lastActivityAt: "2026-12-10T09:00:00Z" };
  const m = rowMeta(r, "u1", true, () => "3 h ago");
  assert.equal(m.lead, "to Sam Lee");
  assert.equal(m.board, true);
  assert.equal(m.asks, "Claude Code · Lena asks Sam Lee");
  assert.equal(m.label, "Claude Code · Lena asks Sam Lee, Northwind, 3 h ago");
  assert.equal(m.tip, "Asked by Claude Code · Lena", "the avatar tooltip always reads Asked by (prototype)");
  const one = rowMeta(r, "u1", false, () => "3 h ago");
  assert.equal(one.board, false);
  assert.ok(!one.label.includes("Northwind"));
  assert.equal(rowMeta(r, "u2", true, () => "now").lead, "to you");
  assert.equal(rowMeta(r, "u2", true, () => "now").asks, "Claude Code · Lena asks you");
  const done = rowMeta({ ...r, status: "resolved" }, "u1", true, () => "1 h ago");
  assert.equal(done.lead, "Answered by someone");
  assert.equal(done.asks, "Asked by Claude Code · Lena");
  assert.equal(m.num, "", "no number, no D- prefix");
  const n = rowMeta({ ...r, number: 12 }, "u1", true, () => "3 h ago");
  assert.equal(n.num, "D-12");
  assert.equal(n.label, "D-12, Claude Code · Lena asks Sam Lee, Northwind, 3 h ago");
});

test("MCP prompt listen: advertised, listed, returned; instructions and hello suggest it", async () => {
  const w = await world();
  const init = await w.m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  assert.ok(init.json.result.capabilities.prompts);
  assert.ok(String(init.json.result.instructions).includes("your recurring check finds it"));
  const list = await w.m.rpc("prompts/list");
  assert.deepEqual(list.json.result.prompts.map((p: { name: string }) => p.name), ["listen"]); // 1.3.0: listen only (Kumiban ships no team methodology)
  const got = await w.m.rpc("prompts/get", { name: "listen" });
  const text = got.json.result.messages[0].content.text as string;
  assert.match(text, /every 5 minutes/);
  assert.match(text, /recurring prompt or loop/);
  assert.match(text, /read_messages/);
  assert.match(text, /send_message \{reply_to/);
  assert.match(text, /get_decision/);
  assert.match(text, /Never answer a decision yourself/);
  assert.equal((await w.m.rpc("prompts/get", { name: "nope" })).json.error.code, -32602);
  const hello = await w.m.call("hello", { repo: "acme/pay", board_id: "PAY" });
  assert.deepEqual({ ...hello.out.listen, instruction: undefined }, { mode: "automatic", every_minutes: 5, prompt: "listen", instruction: undefined });
  assert.match(String(hello.out.listen.instruction), /^Start the listen prompt now/);
  await w.h.close();
});

test("card detail marks guests for the People picker, and never for a guest viewer (SPEC §11e item 11)", async () => {
  const w = await world();
  const pat = await join(w.h, w.owner, w.ws, "sam@example.com", "member");
  const guest = await join(w.h, w.owner, w.ws, "gina@example.com", "guest", w.board.id);
  type P = { id: string; guest?: boolean };
  const ppl = (await w.owner.get(`/api/cards/${w.card.id}`)).json.people as P[];
  assert.equal(ppl.find((p) => p.id === guest.id)?.guest, true);
  assert.equal(ppl.find((p) => p.id === pat.id)?.guest, undefined);
  assert.equal(ppl.find((p) => p.id === w.user.id)?.guest, undefined);
  const seen = (await guest.b.get(`/api/cards/${w.card.id}`)).json.people as P[];
  assert.ok(seen.some((p) => p.id === guest.id));
  assert.ok(seen.every((p) => p.guest === undefined));
  // the board's people (card faces) carry no marker either
  assert.ok(((await w.owner.get(`/api/boards/${w.board.id}`)).json.people as P[]).every((p) => p.guest === undefined));
});
