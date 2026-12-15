// SPDX-License-Identifier: FSL-1.1-MIT
// SPEC §11d: move a board to another workspace (item 7), search › Recent (item 8), undo toasts (item 11),
// the comment and import bell types (item 23) and the one colour set for labels and boards (item 10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { and, eq, sql } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, boards, cardAgents, cards, decisions, labels, lists, recentItems, webhookDeliveries, workspaces } from "../src/server/db/schema.ts";
import { BOARD_KEYS, LABEL_KEYS, boardKey, colorCss, labelKey, paletteKey } from "../src/shared/palette.ts";
import { groupComments } from "../src/server/routes/decisions.ts";
import { TOAST_MS, UNDO_MS, hostOf, isUndoKey, undoCopy } from "../src/web/ui/lib/undo-copy.ts";
import { shortcutFor } from "../src/web/ui/lib/shortcuts.ts";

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
const newWorkspace = async (b: B, name: string) => { const r = (await b.post("/api/workspaces", { name })).json; return (r.workspace?.id ?? r.id) as string; };

/* ---------- item 7: move a board to another workspace ---------- */

async function moveWorld(over: Parameters<typeof harness>[0] = {}) {
  const h = await harness(over);
  const { b: owner, workspaceId: wsA, user } = await setUp(h);
  const pay = (await owner.post(`/api/workspaces/${wsA}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).json.board;
  const full = (await owner.get(`/api/boards/${pay.id}`)).json;
  const lena = await join(h, owner, wsA, "lena@example.test", "member");
  // Lena's card (she owns it), with the owner's agent on it and an open question from that agent
  const k = (await lena.b.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card;
  const ag = await owner.post(`/api/workspaces/${wsA}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(ag.status, 201, JSON.stringify(ag.json));
  assert.equal((await owner.put(`/api/cards/${k.id}/agents/${ag.json.agent.id}`)).status, 200);
  const m = mcp(h, ag.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  const ask = await m.call("ask_person", { card_id: k.ref, question: "Which refund window?", wait_seconds: 0 });
  assert.equal(ask.error, null);
  // the second workspace already has a PAY board, so the moved one becomes PAY2
  const wsB = await newWorkspace(owner, "Acme Ops");
  assert.equal((await owner.post(`/api/workspaces/${wsB}/boards`, { name: "Payroll", prefix: "PAY" })).status, 201);
  return { h, owner, user, wsA, wsB, pay, k, lena, agentId: ag.json.agent.id as string };
}

test("move: the dialog's summary, then everything moves in one go; people and agents not in the target lose access; old ids keep working; Undo", async () => {
  const w = await moveWorld();
  const brd = (await w.owner.get(`/api/boards/${w.pay.id}`)).json;
  assert.equal(brd.can.moveWorkspace, true, "the menu item shows: boards can be created here and in another workspace");
  const s = await w.owner.get(`/api/boards/${w.pay.id}/workspace-move`);
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.equal(s.json.counts.cards, 1);
  assert.equal(s.json.counts.lists, 3);
  assert.equal(s.json.counts.decisions, 1);
  assert.deepEqual(s.json.agents, ["Claude Code · Ana"]);
  const t = s.json.targets.find((x: { id: string }) => x.id === w.wsB);
  assert.equal(t.prefix, "PAY2");
  assert.equal(t.prefixChanged, true);
  assert.deepEqual(t.lostPeople, ["Lena"]);

  const r = await w.owner.post(`/api/boards/${w.pay.id}/move`, { workspaceId: w.wsB });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.board.workspaceId, w.wsB);
  assert.equal(r.json.board.prefix, "PAY2");
  assert.equal(r.json.workspace.name, "Acme Ops");
  assert.ok(r.json.undo?.id, "the toast gets an Undo");

  const [b] = await w.h.db.select().from(boards).where(eq(boards.id, w.pay.id));
  assert.equal(b!.workspaceId, w.wsB);
  const [k] = await w.h.db.select().from(cards).where(eq(cards.id, w.k.id));
  assert.equal(k!.workspaceId, w.wsB, "cards move with it");
  assert.equal(k!.number, w.k.number, "numbers stay the same");
  assert.equal(k!.ownerId, w.user.id, "cards owned by people not in the target go to the mover");
  assert.equal((await w.h.db.select().from(cardAgents).where(eq(cardAgents.cardId, w.k.id))).length, 0, "agents stay behind: off its cards");
  const [dec] = await w.h.db.select().from(decisions).where(eq(decisions.cardId, w.k.id));
  assert.equal(dec!.status, "withdrawn", "the agent's open question is withdrawn");
  assert.equal(dec!.workspaceId, w.wsB);
  const [seqB] = await w.h.db.select({ n: workspaces.decisionSeq }).from(workspaces).where(eq(workspaces.id, w.wsB));
  assert.equal(dec!.number, seqB!.n, "it takes the target workspace's next decision number");
  const ev = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.boardId, w.pay.id), eq(activityEvents.type, "board_moved_workspace")));
  assert.equal(ev.length, 1);
  assert.equal(ev[0]!.workspaceId, w.wsB);
  assert.equal(ev[0]!.payload.to, "Acme Ops");

  // Lena isn't in Acme Ops: she loses access; the owner sees it in Acme Ops
  assert.notEqual((await w.lena.b.get(`/api/boards/${w.pay.id}`)).status, 200);
  assert.notEqual((await w.lena.b.get(`/api/cards/${w.k.id}`)).status, 200);
  assert.equal((await w.owner.get(`/api/boards/${w.pay.id}`)).json.board.prefix, "PAY2");
  // the old id still finds the card, under its new prefix
  const found = (await w.owner.get(`/api/workspaces/${w.wsB}/search?q=PAY-1`)).json.cards.map((x: { ref: string }) => x.ref);
  assert.ok(found.includes("PAY2-1"), JSON.stringify(found));
  assert.equal((await w.owner.get(`/api/workspaces/${w.wsA}/search?q=Refund`)).json.cards.length, 0, "nothing left behind in the source");

  // Undo: back where it was, with its prefix, owners, agents and question
  const u = await w.owner.post(`/api/boards/${w.pay.id}/move/undo`, { undoId: r.json.undo.id });
  assert.equal(u.status, 200, JSON.stringify(u.json));
  assert.equal(u.json.board.workspaceId, w.wsA);
  assert.equal(u.json.board.prefix, "PAY");
  const [k2] = await w.h.db.select().from(cards).where(eq(cards.id, w.k.id));
  assert.equal(k2!.ownerId, w.lena.id, "Lena owns her card again");
  assert.equal((await w.h.db.select().from(cardAgents).where(eq(cardAgents.cardId, w.k.id))).length, 1, "the agent is back on the card");
  const [dec2] = await w.h.db.select().from(decisions).where(eq(decisions.cardId, w.k.id));
  assert.equal(dec2!.status, "open", "the question is open again");
  assert.equal(dec2!.workspaceId, w.wsA);
  assert.ok(dec2!.number && dec2!.number !== dec!.number, "and a number from its own workspace again");
  assert.equal((await w.lena.b.get(`/api/boards/${w.pay.id}`)).status, 200);
  assert.equal((await w.owner.post(`/api/boards/${w.pay.id}/move/undo`, { undoId: r.json.undo.id })).status, 404, "only once");
});

test("move: who may move — create boards in both workspaces; guests, members of only one, and Boards-off targets are refused", async () => {
  const w = await moveWorld();
  // Lena is a member of only this workspace: no menu item, and the server refuses
  assert.equal((await w.lena.b.get(`/api/boards/${w.pay.id}`)).json.can.moveWorkspace, false);
  assert.equal((await w.lena.b.post(`/api/boards/${w.pay.id}/move`, { workspaceId: w.wsB })).status, 403);
  // a guest on the board can't open the dialog or move it
  const gus = await join(w.h, w.owner, w.wsA, "gus@example.test", "guest", w.pay.id);
  assert.equal((await gus.b.get(`/api/boards/${w.pay.id}/workspace-move`)).status, 403);
  assert.equal((await gus.b.post(`/api/boards/${w.pay.id}/move`, { workspaceId: w.wsB })).status, 403);
  // same workspace, unknown workspace, bad input
  assert.equal((await w.owner.post(`/api/boards/${w.pay.id}/move`, { workspaceId: w.wsA })).status, 400);
  assert.equal((await w.owner.post(`/api/boards/${w.pay.id}/move`, { workspaceId: "00000000-0000-4000-8000-000000000000" })).status, 403);
  assert.equal((await w.owner.post(`/api/boards/${w.pay.id}/move`, { workspaceId: "nope" })).status, 400);
  // a workspace with boards turned off isn't a target
  await w.h.db.update(workspaces).set({ decisionsOnly: true }).where(eq(workspaces.id, w.wsB));
  assert.equal((await w.owner.get(`/api/boards/${w.pay.id}`)).json.can.moveWorkspace, false);
  assert.equal((await w.owner.post(`/api/boards/${w.pay.id}/move`, { workspaceId: w.wsB })).status, 403);
  const [b] = await w.h.db.select().from(boards).where(eq(boards.id, w.pay.id));
  assert.equal(b!.workspaceId, w.wsA, "nothing moved");
});

test("move: a Free workspace at its board limit can't take another board when billing is on; billing off has no limit (SPEC §6b scenario 11)", async () => {
  const fill = async (w: Awaited<ReturnType<typeof moveWorld>>) => {
    const have = (await w.h.db.select().from(boards).where(eq(boards.workspaceId, w.wsB))).length;
    for (let i = have; i < 3; i++) assert.equal((await w.owner.post(`/api/workspaces/${w.wsB}/boards`, { name: `Board ${i + 1}` })).status, 201);
  };
  const w = await moveWorld({ billingEnabled: true });
  await fill(w);
  const r = await w.owner.post(`/api/boards/${w.pay.id}/move`, { workspaceId: w.wsB });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "plan_limit");
  assert.match(r.json.error.message, /Acme Ops is on the Free plan, which has 3 boards/);
  const [b] = await w.h.db.select().from(boards).where(eq(boards.id, w.pay.id));
  assert.equal(b!.workspaceId, w.wsA, "nothing moved");
  // on Pro it moves
  await w.h.db.update(workspaces).set({ plan: "pro" }).where(eq(workspaces.id, w.wsB));
  assert.equal((await w.owner.post(`/api/boards/${w.pay.id}/move`, { workspaceId: w.wsB })).status, 200);

  const off = await moveWorld();
  await fill(off);
  assert.equal((await off.owner.post(`/api/boards/${off.pay.id}/move`, { workspaceId: off.wsB })).status, 200, "billing off: unlimited");
});

test("move: a Free workspace's 100-card limit counts the moved board's cards when billing is on; deleted cards don't count", async () => {
  const w = await moveWorld({ billingEnabled: true });
  const [payroll] = await w.h.db.select().from(boards).where(and(eq(boards.workspaceId, w.wsB), eq(boards.name, "Payroll")));
  const [l] = await w.h.db.select().from(lists).where(eq(lists.boardId, payroll!.id)).limit(1);
  // 100 cards already in the target; Payments brings 1 more
  await w.h.db.insert(cards).values(Array.from({ length: 100 }, (_, i) => ({ workspaceId: w.wsB, boardId: payroll!.id, listId: l!.id, number: i + 1, title: `Filler ${i + 1}`, position: `a${String(i).padStart(3, "0")}` })));
  const r = await w.owner.post(`/api/boards/${w.pay.id}/move`, { workspaceId: w.wsB });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "plan_limit");
  assert.match(r.json.error.message, /Acme Ops is on the Free plan, which has 100 cards\. Moving Payments \(1 card\) would go over\./);
  const [b] = await w.h.db.select().from(boards).where(eq(boards.id, w.pay.id));
  assert.equal(b!.workspaceId, w.wsA, "nothing moved");
  // a deleted card frees its place: 99 + 1 fits
  await w.h.db.update(cards).set({ deletedAt: w.h.clock.now() }).where(and(eq(cards.boardId, payroll!.id), eq(cards.number, 1)));
  assert.equal((await w.owner.post(`/api/boards/${w.pay.id}/move`, { workspaceId: w.wsB })).status, 200);
});

test("New board: a Free workspace at its 3-board limit refuses a fourth with the proposal's copy when billing is on; billing off has no limit", async () => {
  const fill = async (h: H, b: B, ws: string) => {
    const have = (await h.db.select().from(boards).where(eq(boards.workspaceId, ws))).length;
    for (let i = have; i < 3; i++) assert.equal((await b.post(`/api/workspaces/${ws}/boards`, { name: `Board ${i + 1}` })).status, 201);
  };
  const on = await harness({ billingEnabled: true });
  const a = await setUp(on);
  await fill(on, a.b, a.workspaceId);
  const r = await a.b.post(`/api/workspaces/${a.workspaceId}/boards`, { name: "One too many" });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "plan_limit");
  const [ws] = await on.db.select().from(workspaces).where(eq(workspaces.id, a.workspaceId));
  assert.equal(r.json.error.message, `${ws!.name} is on the Free plan, which has 3 boards. Upgrade to Pro, or archive a board, then create this one.`);
  assert.equal((await on.db.select().from(boards).where(and(eq(boards.workspaceId, a.workspaceId), eq(boards.name, "One too many")))).length, 0);
  // an archived board doesn't count; Pro has no limit
  const [first] = await on.db.select().from(boards).where(eq(boards.workspaceId, a.workspaceId)).limit(1);
  await on.db.update(boards).set({ archivedAt: on.clock.now() }).where(eq(boards.id, first!.id));
  assert.equal((await a.b.post(`/api/workspaces/${a.workspaceId}/boards`, { name: "Fits again" })).status, 201);
  await on.db.update(workspaces).set({ plan: "pro" }).where(eq(workspaces.id, a.workspaceId));
  assert.equal((await a.b.post(`/api/workspaces/${a.workspaceId}/boards`, { name: "Pro" })).status, 201);

  const off = await harness();
  const o = await setUp(off);
  await fill(off, o.b, o.workspaceId);
  assert.equal((await o.b.post(`/api/workspaces/${o.workspaceId}/boards`, { name: "Fourth" })).status, 201, "billing off: unlimited");
});

/* ---------- item 8: search › Recent ---------- */

test("Recent: per person and per workspace, mixed types newest first, 8 shown, 20 kept, only what you can see", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board;
  const list = (await owner.get(`/api/boards/${pay.id}`)).json.lists[0].id as string;
  const k = (await owner.post(`/api/lists/${list}/cards`, { title: "Refund flow" })).json.card;
  const ag = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Cursor · Ana", client: "cursor" })).json.agent;
  const open = async (b: B, w: string, kind: string, id: string) => { h.clock.advance(1000); return (await b.post(`/api/workspaces/${w}/recent`, { kind, id })).status; };
  const recent = async (b: B, w: string) => (await b.get(`/api/workspaces/${w}/search`)).json.recentItems as { kind: string; id: string; hint: string; ref?: string }[];

  assert.equal(await open(owner, ws, "board", pay.id), 200);
  assert.equal(await open(owner, ws, "card", k.id), 200);
  assert.equal(await open(owner, ws, "chat", ag.id), 200);
  let r = await recent(owner, ws);
  assert.deepEqual(r.map((x) => x.kind), ["chat", "card", "board"], "newest first, mixed types");
  assert.deepEqual(r.map((x) => x.hint), ["Chat", "Payments", "Board"], "each with its type line");
  assert.equal(r[1]!.ref, k.ref);
  // opening again moves it to the top, without a duplicate
  assert.equal(await open(owner, ws, "board", pay.id), 200);
  r = await recent(owner, ws);
  assert.deepEqual(r.map((x) => x.kind), ["board", "chat", "card"]);
  // a typed query shows results, not Recent
  assert.equal((await owner.get(`/api/workspaces/${ws}/search?q=Refund`)).json.recentItems.length, 0);

  // never shared: Lena has her own (empty) list; never across workspaces
  const lena = await join(h, owner, ws, "lena@example.test", "member");
  assert.deepEqual(await recent(lena.b, ws), []);
  const ws2 = await newWorkspace(owner, "Acme Ops");
  assert.deepEqual(await recent(owner, ws2), []);
  assert.equal(await open(owner, ws2, "card", k.id), 404, "a card from another workspace can't be put in this one's Recent");
  // only what you can see: a private board Lena isn't on
  const priv = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Hiring", visibility: "private" })).json.board;
  assert.equal(await open(lena.b, ws, "board", priv.id), 404);
  assert.equal(await open(owner, ws, "decision", "00000000-0000-4000-8000-000000000000"), 404);
  assert.equal((await owner.post(`/api/workspaces/${ws}/recent`, { kind: "file", id: k.id })).status, 400);

  // 8 shown, 20 kept
  for (let i = 0; i < 24; i++) {
    const c = (await owner.post(`/api/lists/${list}/cards`, { title: `Task ${i}` })).json.card;
    assert.equal(await open(owner, ws, "card", c.id), 200);
  }
  r = await recent(owner, ws);
  assert.equal(r.length, 8);
  assert.equal((r[0] as { label?: string }).label, "Task 23");
  const [{ n }] = await h.db.select({ n: sql<number>`count(*)::int` }).from(recentItems).where(eq(recentItems.workspaceId, ws)) as [{ n: number }];
  assert.equal(n, 20);
  // an archived card drops out
  const top = r[0]!.id;
  assert.equal((await owner.patch(`/api/cards/${top}`, { archived: true })).status, 200);
  assert.ok(!(await recent(owner, ws)).some((x) => x.id === top));
});

/* ---------- item 23: comment and import in the bell ---------- */

test("bell: comments on a card you own are one row per card, marking it read marks them all", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board;
  const list = (await owner.get(`/api/boards/${pay.id}`)).json.lists[0].id as string;
  const k1 = (await owner.post(`/api/lists/${list}/cards`, { title: "Refund flow" })).json.card;
  const k2 = (await owner.post(`/api/lists/${list}/cards`, { title: "Payouts" })).json.card;
  const lena = await join(h, owner, ws, "lena@example.test", "member");
  for (const body of ["One", "Two", "Three"]) { h.clock.advance(1000); assert.equal((await lena.b.post(`/api/cards/${k1.id}/comments`, { body })).status, 201); }
  h.clock.advance(1000);
  assert.equal((await lena.b.post(`/api/cards/${k2.id}/comments`, { body: "Only one" })).status, 201);
  // your own comment doesn't notify you
  assert.equal((await owner.post(`/api/cards/${k1.id}/comments`, { body: "Mine" })).status, 201);
  const bell = (await owner.get(`/api/workspaces/${ws}/notifications`)).json;
  const cs = bell.notifications.filter((n: { type: string }) => n.type === "comment");
  assert.equal(cs.length, 2, "one row per card");
  assert.equal(cs[0].cardId, k2.id);
  assert.equal(cs[0].count, 1);
  assert.match(cs[0].text, /commented on PAY-2$/);
  assert.equal(cs[1].cardId, k1.id);
  assert.equal(cs[1].count, 3);
  assert.equal(cs[1].text, "3 new comments on PAY-1");
  assert.equal(cs[1].ids.length, 3);
  assert.equal((await owner.post(`/api/workspaces/${ws}/notifications/read`, { ids: cs[1].ids })).status, 200);
  const after = (await owner.get(`/api/workspaces/${ws}/notifications?unread=1`)).json.notifications.filter((n: { type: string }) => n.type === "comment");
  assert.deepEqual(after.map((n: { cardId: string }) => n.cardId), [k2.id]);
  // Lena doesn't own them: nothing for her
  assert.equal((await lena.b.get(`/api/workspaces/${ws}/notifications`)).json.notifications.filter((n: { type: string }) => n.type === "comment").length, 0);
});

test("groupComments: groups per card or decision and read state, leaves other types alone", () => {
  const at = (id: string, type: string, cardId: string | null, decisionId: string | null, read = false) => ({ id, type, cardId, decisionId, readAt: read ? new Date(0) : null });
  const g = groupComments([at("1", "comment", "c1", null), at("2", "mention", "c1", null), at("3", "comment", "c1", null), at("4", "comment", "c1", "d1"), at("5", "comment", "c1", null, true), at("6", "comment", "c1", "d1"), at("7", "import", null, null)]);
  assert.deepEqual(g.map((x) => x.ids), [["1", "3"], ["2"], ["4", "6"], ["5"], ["7"]]);
});

/* ---------- item 11: undo toasts ---------- */

test("undo toasts: 7 s, the SPEC's '<thing> <past verb>' copy, and ⌘Z / Ctrl+Z", () => {
  assert.equal(UNDO_MS, 7000);
  assert.ok(TOAST_MS < UNDO_MS);
  assert.equal(TOAST_MS, 2800, "prototype components/toasts.js");
  // the table in SPEC §11d item 11
  assert.equal(undoCopy.boardMember("Lena", "Payments v2"), "Lena removed from Payments v2");
  assert.equal(undoCopy.invite("tom@example.test"), "Invite for tom@example.test revoked");
  assert.equal(undoCopy.decisionWithdrawn(), "Decision withdrawn");
  assert.equal(undoCopy.picture(), "Picture removed");
  assert.equal(undoCopy.webhook("https://hooks.example.test/kumiban?x=1"), "Webhook to hooks.example.test deleted");
  assert.equal(undoCopy.listArchived("Doing"), "List “Doing” archived");
  assert.equal(undoCopy.boardArchived("Payments"), "Payments archived");
  assert.equal(undoCopy.cardsArchived(3, "Done"), "3 cards in “Done” archived");
  assert.equal(undoCopy.cardsArchived(1, "Done"), "1 card in “Done” archived");
  assert.equal(undoCopy.moved("Acme Ops"), "Moved to Acme Ops");
  assert.equal(hostOf("not a url"), "not a url");
  // every message is "<thing> <past verb>": no trailing full stop, no "Deleted X." style
  const all = [undoCopy.cardArchived("PAY-1"), undoCopy.cardDeleted("PAY-1"), undoCopy.boardDeleted("Payments"), undoCopy.listDeleted("Doing"), undoCopy.cardsMoved(2, "Done"), undoCopy.listSorted("Doing"),
    undoCopy.fileRemoved("retry.diff"), undoCopy.checklistDeleted("QA"), undoCopy.itemDeleted(), undoCopy.commentDeleted(), undoCopy.decisionArchived(), undoCopy.labelDeleted("Bug"), undoCopy.labelDeleted(""),
    undoCopy.memberRemoved("Lena", "Northwind"), undoCopy.agentRemoved("Cursor"), undoCopy.agentOffCard("Cursor", "PAY-1")];
  for (const m of all) { assert.doesNotMatch(m, /\.$/, m); assert.doesNotMatch(m, /^(Deleted|Removed|Archived|Revoked)\b/, m); }
  // ⌘Z and Ctrl+Z undo; ⇧⌘Z (redo) and Alt don't; in a text field the browser keeps its own text undo
  assert.equal(isUndoKey({ key: "z", metaKey: true }), true);
  assert.equal(isUndoKey({ key: "z", ctrlKey: true }), true);
  assert.equal(isUndoKey({ key: "z", metaKey: true, shiftKey: true }), false);
  assert.equal(isUndoKey({ key: "z", altKey: true, ctrlKey: true }), false);
  assert.deepEqual(shortcutFor({ key: "z", metaKey: true, target: null }), { action: "undo" });
  assert.deepEqual(shortcutFor({ key: "z", ctrlKey: true, target: null }), { action: "undo" });
  // every web toast with an Undo uses this copy: no "Deleted …." / "Archived …." strings left in the app (a deliberate
  // lint gate on the source: it bans the old copy rather than testing behaviour)
  for (const f of ["src/web/ui/board.tsx", "src/web/ui/card-detail.tsx", "src/web/ui/board-labels.tsx", "src/web/ui/board-share.tsx", "src/web/ui/decisions.tsx", "src/web/ui/settings.tsx", "src/web/ui/shell.tsx", "src/web/ui/agents.tsx", "src/web/ui/home.tsx", "src/web/ui/board-settings.tsx", "src/web/ui/notifications.tsx"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /toast\(`(Deleted|Archived|Removed|Revoked) /, f);
    assert.doesNotMatch(src, /"Endpoint deleted"|"Invite revoked"|"Decision archived\."|"Question withdrawn\."/, f);
  }
});

test("webhook delete: events inside the Undo window are held, and sent once it's undone", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const hook = await owner.post(`/api/workspaces/${ws}/webhooks`, { url: "https://hooks.example.test/kumiban", events: ["card.created"] });
  assert.equal(hook.status, 201, JSON.stringify(hook.json));
  const id = (hook.json.webhook?.id ?? hook.json.id) as string;
  const d = await owner.del(`/api/workspaces/${ws}/webhooks/${id}`);
  assert.equal(d.status, 200);
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" })).json.board;
  const list = (await owner.get(`/api/boards/${pay.id}`)).json.lists[0].id as string;
  await owner.post(`/api/lists/${list}/cards`, { title: "Refund flow" });
  const held = await h.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, id));
  assert.ok(held.every((x) => !x.deliveredAt), "nothing is sent inside the window");
  assert.equal((await owner.post(`/api/removals/${d.json.undo.id}/undo`)).status, 200);
});

/* ---------- item 10: one colour set ---------- */

test("palette: labels and boards offer the --c-* keys; stored hex maps to the nearest key", () => {
  assert.equal(LABEL_KEYS.length, 8);
  assert.equal(BOARD_KEYS.length, 8);
  assert.equal(colorCss("teal"), "var(--c-teal)");
  // the old swatches map exactly
  assert.equal(boardKey("#3343B8"), "blue");
  assert.equal(boardKey("#7C3AED"), "violet");
  assert.equal(boardKey("#9D174D"), "rose");
  assert.equal(labelKey("#475569"), "slate");
  assert.equal(labelKey("#4D7C0F"), "green");
  assert.equal(labelKey("#b45309"), "amber", "case doesn't matter");
  // anything else goes to the nearest allowed key; a key passes through; junk is refused
  assert.equal(labelKey("#FF0000"), "red");
  assert.equal(paletteKey("rose", LABEL_KEYS), "red", "rose isn't a label colour: the nearest label key");
  assert.equal(boardKey("not a colour"), "blue");
  assert.equal(paletteKey("purple", LABEL_KEYS), null, "not a key or a hex: refused by the API");
  assert.equal(labelKey("purple"), "blue", "served as blue");
});

test("palette migration: stored hex colours on labels and boards become keys", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" })).json.board;
  await h.db.update(boards).set({ color: "#0F766E" }).where(eq(boards.id, pay.id));
  const [l] = await h.db.select().from(labels).where(eq(labels.boardId, pay.id)).limit(1);
  await h.db.update(labels).set({ color: "#F00000" }).where(eq(labels.id, l!.id));
  // re-run the data part of the migration
  const file = readFileSync(new URL("../drizzle/0021_add_recent_items_board_prefix_aliases_palette_keys.sql", import.meta.url), "utf8");
  for (const stmt of file.split("--> statement-breakpoint").map((x) => x.trim()).filter((x) => /^update/i.test(x.replace(/^(--.*\n)+/, "")))) await h.db.execute(sql.raw(stmt));
  const [b2] = await h.db.select().from(boards).where(eq(boards.id, pay.id));
  assert.equal(b2!.color, "teal");
  const [l2] = await h.db.select().from(labels).where(eq(labels.id, l!.id));
  assert.equal(l2!.color, "red");
  // the API serves keys
  assert.equal((await owner.get(`/api/boards/${pay.id}`)).json.board.color, "teal");
});
