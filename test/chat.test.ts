// SPDX-License-Identifier: FSL-1.1-MIT
// Chat with agents and realtime (milestone 6, SPEC §6.3a, §7.2, §9): delivery state, references only for agents that
// can see them, one session per message, "To" one session, replies and the takeover line, and the event stream's scoping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import { SESSION_CHECK_MS } from "../src/server/realtime.ts";
import type { H } from "./helpers.ts";
import { dmMessages } from "../src/server/db/schema.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: "Marek Example", password: "a long passphrase" });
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
async function session(h: H, token: string, branch: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo: "northwind/payments", branch, board_id: "PAY" });
  assert.equal(r.error, null);
  return { ...m, id: r.out.session as string };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" });
  const boardId = r.json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const k = await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" });
  const s = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private" });
  const sfull = (await owner.get(`/api/boards/${s.json.board.id}`)).json;
  const sk = await owner.post(`/api/lists/${sfull.lists[0].id}/cards`, { title: "Acquisition plan" });
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code", boardScope: [boardId] });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  return { h, owner, ws, user, boardId, lists: full.lists as { id: string }[], cardId: k.json.card.id as string, secretId: s.json.board.id as string, secretLists: sfull.lists as { id: string }[], secretCard: sk.json.card.id as string, agentId: a.json.agent.id as string, token: a.json.token as string };
}
const chat = (w: Awaited<ReturnType<typeof world>>, b: B = w.owner) => ({
  send: (x: Record<string, unknown>) => b.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, x),
  get: () => b.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`),
});

test("a message to an agent that isn't running stays Sent until it fetches it; refs reach it only when it can see them", async () => {
  const w = await world();
  const c = chat(w);
  const r = await c.send({ body: "Can you look at this?", context: { type: "card", id: w.cardId }, refs: [{ type: "card", id: w.secretCard }] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.message.fetched, false);
  assert.equal(r.json.message.board.id, w.boardId); // the board comes from what the person was viewing
  let conv = await c.get();
  assert.equal(conv.json.agent.state, "not_connected");
  assert.equal(conv.json.messages[0].fetched, false);
  // the person sees their own reference; the agent (scoped to Payments) gets only that something was attached
  assert.equal(conv.json.messages[0].refs[0].label, "Acquisition plan");
  const s = await session(w.h, w.token, "main");
  const m = await s.call("read_messages", {});
  assert.equal(m.error, null);
  assert.equal(m.out.direct_messages.length, 1);
  const dm = m.out.direct_messages[0];
  assert.equal(dm.text, "Can you look at this?");
  assert.equal(dm.context.id, "PAY-1");
  assert.equal(dm.context.title, "Refund flow");
  assert.deepEqual(dm.refs, [{ type: "card", note: "not visible to this agent" }]);
  assert.ok(!JSON.stringify(m.out).includes("Acquisition"));
  assert.equal(m.out.conversations[0].recent.length, 1);
  conv = await c.get();
  assert.equal(conv.json.messages[0].fetched, true); // "Read"
  // a second read doesn't hand it over again
  assert.equal((await s.call("read_messages", { since: m.out.now })).out.direct_messages.length, 0);
  // the reply shows in the chat, notifies the person and counts as unread until they read it
  const rep = await s.call("send_message", { body: "On it.", reply_to: dm.id });
  assert.equal(rep.error, null, rep.error ?? "");
  conv = await c.get();
  assert.deepEqual(conv.json.messages.map((x: { sender: string }) => x.sender), ["user", "agent"]);
  const list = await w.owner.get(`/api/workspaces/${w.ws}/chat`);
  assert.equal(list.json.unread, 1);
  const bell = await w.owner.get(`/api/workspaces/${w.ws}/notifications`);
  assert.ok(JSON.stringify(bell.json).includes("replied to you"));
  await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/read`);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/chat`)).json.unread, 0);
  // a person can't reference what they can't see, and outsiders can't open the conversation
  const marek = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  assert.equal((await chat(w, marek.b).send({ body: "x", refs: [{ type: "card", id: w.secretCard }] })).status, 404);
  assert.equal((await chat(w, marek.b).get()).json.messages.length, 0); // their own, empty conversation
  await w.h.close();
});

test("one session takes each message; a message sent To one live session goes only to it; replies say when another session takes over", async () => {
  const w = await world();
  const c = chat(w);
  const s1 = await session(w.h, w.token, "main");
  const s2 = await session(w.h, w.token, "fix-refunds");
  await c.send({ body: "first", boardId: w.boardId });
  const a = await s1.call("read_messages", {});
  const b = await s2.call("read_messages", {});
  assert.equal(a.out.direct_messages.length + b.out.direct_messages.length, 1);
  const taker = a.out.direct_messages.length ? s1 : s2, other = taker === s1 ? s2 : s1;
  // "To" the other session: the taker doesn't see it
  await c.send({ body: "for you", sessionId: other.id, boardId: w.boardId });
  assert.equal((await taker.call("read_messages", {})).out.direct_messages.filter((x: { text: string }) => x.text === "for you").length, 0);
  const got = await other.call("read_messages", {});
  assert.deepEqual(got.out.direct_messages.map((x: { text: string }) => x.text), ["for you"]);
  // the taker answers; later the other session answers after the taker went idle: one system line
  const first = (taker === s1 ? a : b).out.direct_messages[0];
  assert.equal((await taker.call("send_message", { body: "done", reply_to: first.id })).error, null);
  w.h.clock.advance(5 * 60e3);
  const r = await other.call("send_message", { body: "me again", reply_to: got.out.direct_messages[0].id });
  assert.equal(r.error, null, r.error ?? "");
  assert.match(r.out.note, /^Now replying from northwind\/payments · /);
  const conv = await c.get();
  const sys = conv.json.messages.filter((x: { sender: string }) => x.sender === "system");
  assert.equal(sys.length, 1);
  assert.equal((await other.call("send_message", { body: "and again" })).out.note, undefined);
  assert.match((await other.call("send_message", { body: "x", reply_to: "not-an-id" })).error ?? "", /No message/);
  // read_messages {wait} returns within moments of a new message
  const t0 = Date.now();
  const waiting = other.call("read_messages", { wait: 10, since: Date.parse("2030-01-01") });
  await new Promise((res) => setTimeout(res, 100));
  await c.send({ body: "ping", sessionId: other.id, boardId: w.boardId });
  const woke = await waiting;
  assert.ok(Date.now() - t0 < 5000);
  assert.deepEqual(woke.out.direct_messages.map((x: { text: string }) => x.text), ["ping"]);
  await w.h.close();
});

test("the conversation list previews the last real message, never Kumiban's own notes", async () => {
  const w = await world();
  const s = await session(w.h, w.token, "main");
  await chat(w).send({ body: "Can you look at refunds?", boardId: w.boardId });
  const dm = (await s.call("read_messages", {})).out.direct_messages[0];
  assert.equal((await s.call("send_message", { body: "On it.", reply_to: dm.id })).error, null);
  // later system notes in the same conversation (a proposal outcome, a session takeover line)
  w.h.clock.advance(60e3);
  const at = w.h.clock.now();
  await w.h.db.insert(dmMessages).values([
    { workspaceId: w.ws, agentId: w.agentId, userId: w.user.id, sender: "system", body: "Claude Code · Ana was told: declined", createdAt: at },
    { workspaceId: w.ws, agentId: w.agentId, userId: w.user.id, sender: "system", body: "Now replying from northwind/payments · main", createdAt: new Date(at.getTime() + 1) },
  ]);
  const row = (await w.owner.get(`/api/workspaces/${w.ws}/chat`)).json.agents.find((a: { id: string }) => a.id === w.agentId);
  assert.equal(row.last.body, "On it.");
  assert.equal(row.last.sender, "agent");
  // the notes still show inside the conversation itself
  assert.equal((await chat(w).get()).json.messages.filter((x: { sender: string }) => x.sender === "system").length, 2);
  await w.h.close();
});

test("a paused agent receives nothing until resumed, then gets everything", async () => {
  const w = await world();
  const s = await session(w.h, w.token, "main");
  assert.equal((await w.owner.patch(`/api/agents/${w.agentId}`, { paused: true })).status, 200);
  await chat(w).send({ body: "while paused", boardId: w.boardId });
  const p = await s.call("read_messages", {});
  assert.equal(p.out.paused, true);
  assert.equal(p.out.direct_messages.length, 0);
  await w.owner.patch(`/api/agents/${w.agentId}`, { paused: false });
  assert.deepEqual((await s.call("read_messages", {})).out.direct_messages.map((x: { text: string }) => x.text), ["while paused"]);
  await w.h.close();
});

// read an event stream until an event of this type arrives (or time runs out)
async function stream(w: Awaited<ReturnType<typeof world>>, b: B) {
  const r = await w.h.app.request(`/api/events?ws=${w.ws}`, { headers: { cookie: b.cookie, origin: "http://kumiban.test" } });
  assert.equal(r.status, 200);
  const reader = r.body!.getReader(), dec = new TextDecoder();
  let buf = "";
  const next = async (type: string, ms = 2000): Promise<Record<string, unknown> | null> => {
    const end = Date.now() + ms;
    for (;;) {
      const i = buf.indexOf("\n\n");
      if (i >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /^event: (.*)$/m.exec(block)?.[1], data = /^data: (.*)$/m.exec(block)?.[1];
        if (ev === type) return JSON.parse(data ?? "{}");
        continue;
      }
      const left = end - Date.now();
      if (left <= 0) return null;
      const chunk = await Promise.race([reader.read(), new Promise<null>((res) => setTimeout(() => res(null), left))]);
      if (!chunk || chunk.done) return null;
      buf += dec.decode(chunk.value);
    }
  };
  return { next, close: () => reader.cancel() };
}

test("realtime: a card move reaches another tab; a private board's events never reach a non-member", async () => {
  const w = await world();
  const marek = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  const mine = await stream(w, w.owner), theirs = await stream(w, marek.b);
  assert.ok(await mine.next("hello"));
  assert.ok(await theirs.next("hello"));
  // a move on the private board: the owner's other tab hears it, Marek's doesn't
  assert.equal((await w.owner.patch(`/api/cards/${w.secretCard}`, { listId: w.secretLists[1]!.id })).status, 200);
  const e = await mine.next("board");
  assert.equal(e?.board, w.secretId);
  // then a move on the shared board: that is the first board event Marek gets
  assert.equal((await w.owner.patch(`/api/cards/${w.cardId}`, { listId: w.lists[1]!.id })).status, 200);
  const f = await theirs.next("board");
  assert.equal(f?.board, w.boardId);
  assert.equal(f?.card, w.cardId);
  // chat events go only to the person in the conversation
  await chat(w).send({ body: "hi", boardId: w.boardId });
  assert.ok(await mine.next("dm"));
  assert.equal(await theirs.next("dm", 300), null);
  // outsiders can't open a stream for this workspace
  const stranger = browser(w.h);
  assert.equal((await stranger.get(`/api/events?ws=${w.ws}`)).status, 401);
  await mine.close(); await theirs.close();
  await w.h.close();
});

test("realtime: a tab whose session signed out stops getting hints at the next session check", async () => {
  const w = await world();
  const marek = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  const mine = await stream(w, w.owner), theirs = await stream(w, marek.b);
  assert.ok(await mine.next("hello"));
  assert.ok(await theirs.next("hello"));
  assert.equal((await w.owner.post("/api/auth/signout")).status, 200);
  // a minute later the next wake re-checks the session: the signed-out tab is told "gone" instead of the hint
  w.h.clock.advance(SESSION_CHECK_MS + 1e3);
  assert.equal((await marek.b.patch(`/api/cards/${w.cardId}`, { listId: w.lists[1]!.id })).status, 200);
  assert.ok(await mine.next("gone"));
  assert.equal(await mine.next("board", 300), null);
  // a tab still signed in keeps getting hints
  assert.equal((await theirs.next("board"))?.card, w.cardId);
  await mine.close(); await theirs.close();
  await w.h.close();
});

test("export workspace: owners and admins only, everything they can see", async () => {
  const w = await world();
  const r = await w.owner.get(`/api/workspaces/${w.ws}/export`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-disposition") ?? "", /attachment; filename="kumiban-export-/);
  assert.ok(r.json.boards.some((b: { id: string }) => b.id === w.secretId));
  assert.ok(r.json.cards.some((k: { title: string }) => k.title === "Refund flow"));
  assert.ok(!JSON.stringify(r.json.agents).includes("token"));
  const marek = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  assert.equal((await marek.b.get(`/api/workspaces/${w.ws}/export`)).status, 403);
  await w.h.close();
});
