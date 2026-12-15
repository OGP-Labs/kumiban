// SPDX-License-Identifier: FSL-1.1-MIT
// 1.6.0: one source of truth for state the agent, the server and the web share. Each state has one derivation
// (src/shared or src/server) that every reader uses: agent status from its sessions, time-based session statuses the
// web recomputes, the session's own listen interval, who handles a decision, read markers, "waiting on a person",
// a merged pull request, counts, and done cards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentSessions } from "../src/server/db/schema.ts";
import { streams } from "../src/server/agents/mcp.ts";

type B = Awaited<ReturnType<typeof setUp>>["b"];
// an owner, a board PAY, an agent and one MCP session that said hello
async function world(h: H, client = "claude-code") {
  const { b: owner, workspaceId: ws } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  assert.equal((await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).status, 201);
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Lena", client: "claude_code" });
  const token = a.json.token as string, agentId = a.json.agent.id as string;
  const session = async () => {
    let sid = "", n = 0;
    const rpc = async (method: string, params: unknown = {}) => {
      const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
      if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
      return r.json() as Promise<{ result: { content: { text: string }[]; contents?: { text: string }[] } }>;
    };
    await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: client } });
    const call = async (name: string, x: Record<string, unknown> = {}) => JSON.parse((await rpc("tools/call", { name, arguments: x })).result.content[0]!.text);
    return { call, rpc, sid: () => sid };
  };
  const s = await session();
  await s.call("hello", { repo: "acme/payments", board_id: "PAY" });
  const agent = async (who: B = owner) => (await who.get(`/api/workspaces/${ws}/agents`)).json.agents.find((x: { id: string }) => x.id === agentId);
  return { owner, ws, token, agentId, s, session, agent };
}
const rowOf = async (h: H, agentId: string) => (await h.db.select().from(agentSessions).where(eq(agentSessions.agentId, agentId)))[0]!;

test("1. agent status is the busiest of its sessions; an open stream comes from the database, not process memory", async () => {
  const h = await harness();
  const w = await world(h);
  await w.s.call("list_my_cards");
  let a = await w.agent();
  assert.equal(a.top, "working");
  assert.equal(a.online, true);
  assert.equal(a.presence, "live");

  // 7 quiet minutes: the session is idle and so is the agent, whatever this process thinks about streams
  h.clock.advance(7 * 60e3);
  streams.set(w.agentId, 1);
  a = await w.agent();
  streams.delete(w.agentId);
  assert.equal(a.top, "idle");
  assert.equal(a.online, false, "an in-memory stream count on this replica says nothing");
  assert.equal(a.presence, "idle");

  // a stream another replica holds open: stream_seen_at in the database
  const row = await rowOf(h, w.agentId);
  await h.db.update(agentSessions).set({ streamSeenAt: h.clock.now() }).where(eq(agentSessions.id, row.id));
  a = await w.agent();
  assert.equal(a.online, true);
  assert.equal(a.presence, "live");
  assert.equal(a.top, "idle", "an open stream alone is not working");

  // the card picker and the chat header read the same derivation
  const card = await w.s.call("create_card", { title: "Ship it" });
  const det = (await w.owner.get(`/api/cards/${card.uuid}/agents`)).json;
  assert.equal(det.picker.find((p: { id: string }) => p.id === w.agentId).online, true);
  const conv = (await w.owner.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`)).json;
  assert.equal(conv.agent.state, "connected", "online from the sessions, not checking messages");

  // paused keeps its override
  assert.equal((await w.owner.patch(`/api/agents/${w.agentId}`, { paused: true })).status, 200);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`)).json.agent.state, "paused");
  await h.close();
});

test("2. time-based statuses: the rules live in src/shared; APIs carry the raw times and now; the web recomputes", async () => {
  const { restatus, restatusAgent, sessionStatus: shared } = await import("../src/shared/session-status.ts");
  const { sessionStatus: server } = await import("../src/server/sessions.ts");
  assert.equal(server, shared, "the server imports the one rule from src/shared");
  const t0 = Date.parse("2026-12-08T12:00:00Z");
  const row = { status: "working" as const, clock: { endedAt: null, lastSeenAt: new Date(t0).toISOString(), workedAt: new Date(t0).toISOString(), listenedAt: null, streamedAt: null, push: null, streamSeenAt: null, every: 5 } };
  assert.equal(restatus(row, t0 + 60e3).status, "working");
  assert.equal(restatus(row, t0 + 6 * 60e3).status, "idle", "recomputed as time passes, no refetch");
  assert.equal(restatus(row, t0 + 3 * 3600e3).status, "ended");
  assert.equal(restatusAgent({ sessions: [row], holding: [row], working: row }, t0 + 6 * 60e3).working!.status, "idle");

  const h = await harness();
  const w = await world(h);
  const card = await w.s.call("create_card", { title: "Ship it" });
  await w.s.call("set_working", { card_id: card.id });
  const list = (await w.owner.get(`/api/workspaces/${w.ws}/agents`)).json;
  assert.ok(list.now, "the agents list says the server time");
  const a = list.agents.find((x: { id: string }) => x.id === w.agentId);
  assert.ok(a.sessions[0].clock.lastSeenAt && a.sessions[0].clock.workedAt);
  assert.ok(a.holding[0].clock, "held cards carry their session's times");
  const pres = (await w.owner.get(`/api/workspaces/${w.ws}/presence`)).json;
  assert.ok(pres.now && pres.sessions[0].clock && pres.working[0].clock);
  const det = (await w.owner.get(`/api/cards/${card.uuid}/agents`)).json;
  assert.ok(det.now && det.holder.clock);
  const conv = (await w.owner.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`)).json;
  assert.ok(conv.serverNow && conv.targets[0].clock);
  // the web's answer at server time + 6 minutes matches what the server says then
  assert.equal(restatus(pres.working[0], Date.parse(pres.now) + 6 * 60e3).status, "idle");
  h.clock.advance(6 * 60e3);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/presence`)).json.working[0].status, "idle");
  await h.close();
});

test("3. live refresh: decision events reach the browser; Home's 'working here' is the session status, as presence", async () => {
  const fs = await import("node:fs");
  const src = (f: string) => fs.readFileSync(new URL(`../src/web/${f}`, import.meta.url), "utf8");
  assert.match(src("integration/live.ts"), /const TYPES = \[[^\]]*"decision"/, "the browser subscribes to decision events");
  assert.match(src("ui/decisions.tsx"), /useLive\(\(e\) => [^\n]*e\.type === "decision"/, "the Decisions views refresh on them");
  const cardAgents = src("ui/agents.tsx").slice(src("ui/agents.tsx").indexOf("export function useCardAgents"));
  assert.match(cardAgents.slice(0, 600), /useLive\(\(e\) => e\.type === "agents"/, "Being worked on by refetches on agents events");
  const boards = src("ui/boards.tsx");
  assert.match(boards, /useLive\(\(e\) => e\.type === "boards" \|\| e\.type === "agents"/, "the Home tiles refresh on agents events");

  const h = await harness();
  const w = await world(h);
  const pay = (await w.owner.get(`/api/workspaces/${w.ws}/boards`)).json.boards.find((b: { prefix: string }) => b.prefix === "PAY").id;
  await w.s.call("read_messages", {});
  // 5½ minutes later: no call for over 5 minutes, but still listening (5-minute check + 1 minute): it is here
  h.clock.advance(5.5 * 60e3);
  const tile = async () => (await w.owner.get(`/api/workspaces/${w.ws}/boards?stats=1`)).json.stats[pay].working;
  const pres = (await w.owner.get(`/api/workspaces/${w.ws}/presence`)).json.sessions[0];
  assert.equal(pres.status, "listening");
  assert.deepEqual(await tile(), ["Robo · Lena"]);
  h.clock.advance(2 * 60e3);
  assert.deepEqual(await tile(), [], "idle: not working here");
  await h.close();
});

test("4. the listen interval belongs to the session: stored at hello, used by every status, shown in its row", async () => {
  const { listenSub } = await import("../src/shared/session-status.ts");
  const row = { status: "listening" as const, checks: true, lastSeenAt: null, clock: { lastSeenAt: null, every: 10 } };
  assert.match(listenSub(row, { mode: "automatic", everyMinutes: 5 }).text, /checks every 10 min/, "the session's own interval");

  const h = await harness();
  const w = await world(h);
  assert.equal((await rowOf(h, w.agentId)).listenEvery, 5, "hello stores the agent's interval on the session");
  // the owner changes the interval later: this session keeps the one it started with
  assert.equal((await w.owner.put(`/api/agents/${w.agentId}/listen`, { everyMinutes: 30 })).status, 200);
  await w.s.call("read_messages", {});
  const dec = await w.s.call("ask_person", { question: "Ship it?", to: "Lena Park", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
  h.clock.advance(10 * 60e3);
  const a = await w.agent();
  assert.equal(a.sessions[0].status, "idle", "a 5-minute session not heard from in 10 minutes isn't listening");
  assert.equal(a.sessions[0].clock.every, 5);
  const d = (await w.owner.get(`/api/decisions/${dec.decision_id ?? dec.id}`)).json.decision;
  assert.equal(d.ownerSession.status, "idle", "the decision's owner session uses the same interval");

  // a session from before 1.6.0 (no interval stored) falls back to its agent's setting
  await h.db.update(agentSessions).set({ listenEvery: null }).where(eq(agentSessions.agentId, w.agentId));
  const old = await w.agent();
  assert.equal(old.sessions[0].status, "listening", "30-minute agent setting");
  assert.equal(old.sessions[0].clock.every, 30);
  assert.equal((await w.owner.get(`/api/decisions/${dec.decision_id ?? dec.id}`)).json.decision.ownerSession.status, "listening");
  await h.close();
});

test("5. who handles a decision: owner_session_id decides; the web's Handled in is derived from it", async () => {
  const { decisions } = await import("../src/server/db/schema.ts");
  const h = await harness();
  const w = await world(h);
  const dec = await w.s.call("ask_person", { question: "Ship it?", to: "Lena Park", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
  const id = dec.decision_id as string;
  const own = await rowOf(h, w.agentId);
  await h.db.update(agentSessions).set({ branch: "fix-refunds" }).where(eq(agentSessions.id, own.id));
  // a stale handled_by (another session) must not show: the owner session is the one that handles it
  await h.db.update(decisions).set({ handledBy: { session_id: "00000000-0000-0000-0000-000000000001", repo: "acme/other", branch: "main", at: h.clock.now().toISOString() } }).where(eq(decisions.id, id));
  let d = (await w.owner.get(`/api/decisions/${id}`)).json.decision;
  assert.equal(d.handledBy.session_id, own.id);
  assert.equal(d.handledBy.branch, "fix-refunds");
  // the board moved away (owner cleared): nothing handles it, so the web shows no Handled in
  await h.db.update(decisions).set({ ownerSessionId: null }).where(eq(decisions.id, id));
  d = (await w.owner.get(`/api/decisions/${id}`)).json.decision;
  assert.equal(d.handledBy, null);
  const list = (await w.owner.get(`/api/workspaces/${w.ws}/decisions?status=open&waitingOn=any`)).json;
  assert.equal((list.decisions ?? list.rows).find((x: { id: string }) => x.id === id).handledBy, null);
  await h.close();
});

test("6. one read marker: reading a decision reads its ask; reading a chat reads its replies", async () => {
  const { notifications } = await import("../src/server/db/schema.ts");
  const h = await harness();
  const w = await world(h);
  const dec = await w.s.call("ask_person", { question: "Ship it?", to: "Lena Park", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
  await w.s.call("send_message", { body: "Started on it" });
  const unread = async (type: string) => (await h.db.select().from(notifications).where(eq(notifications.type, type as "ask"))).filter((n) => !n.readAt).length;
  assert.equal(await unread("ask"), 1);
  assert.equal(await unread("reply"), 1);
  assert.equal((await w.owner.post(`/api/decisions/${dec.decision_id}/read`, { read: true })).status, 200);
  assert.equal(await unread("ask"), 0, "the decision's ask is read too");
  assert.equal(await unread("reply"), 1);
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/read`, {})).status, 200);
  assert.equal(await unread("reply"), 0, "the chat's reply is read too");
  await h.close();
});

test("7. one 'waiting on a person' rule: open, not archived, card not archived or deleted", async () => {
  const { cards } = await import("../src/server/db/schema.ts");
  const h = await harness();
  const w = await world(h);
  const card = await w.s.call("create_card", { title: "Ship it" });
  await w.s.call("ask_person", { question: "Ship it?", card_id: card.id, to: "Lena Park", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
  const pay = (await w.owner.get(`/api/workspaces/${w.ws}/boards`)).json.boards.find((b: { prefix: string }) => b.prefix === "PAY").id;
  const look = async () => ({
    agent: (await w.agent()).waiting as boolean,
    tile: (await w.owner.get(`/api/workspaces/${w.ws}/boards?stats=1`)).json.stats[pay].waiting as number,
  });
  assert.deepEqual(await look(), { agent: true, tile: 1 });
  await h.db.update(cards).set({ archivedAt: h.clock.now() }).where(eq(cards.id, card.uuid));
  assert.deepEqual(await look(), { agent: false, tile: 0 }, "a decision on an archived card waits on nobody, everywhere");
  const { waitingSummary } = await import("../src/server/routes/decisions.ts");
  const me = (await w.owner.get("/api/me")).json;
  assert.equal((await waitingSummary(h.db, w.ws, me.user?.id ?? me.id, "owner")).waiting, 0);
  await h.close();
});

test("8. a merged pull request: the webhook writes merged into the status cache instead of dropping it", async () => {
  const crypto = await import("node:crypto");
  const { githubFrom } = await import("../src/server/env.ts");
  const { FakeGitHub } = await import("../src/server/github.ts");
  const { githubPrStatus } = await import("../src/server/db/schema.ts");
  const PEM = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const SECRET = "test-webhook-secret";
  const GITHUB = githubFrom({ GITHUB_APP_ID: "123456", GITHUB_APP_SLUG: "kumiban-test", GITHUB_APP_PRIVATE_KEY: PEM, GITHUB_CLIENT_ID: "Iv1.test", GITHUB_CLIENT_SECRET: "test-only", GITHUB_TOKEN_KEY: crypto.randomBytes(32).toString("base64"), GITHUB_WEBHOOK_SECRET: SECRET })!;
  const fake = new FakeGitHub();
  fake.pulls.set("acme/payments#488", { state: "open", title: "Retries", checks: "passing" });
  const h = await harness({ github: GITHUB }, undefined, undefined, undefined, undefined, fake);
  const { b: owner, workspaceId: ws } = await setUp(h);
  const st = new URL((await owner.get(`/api/workspaces/${ws}/github/install`)).json.url).searchParams.get("state") ?? "";
  await h.app.request(`/api/github/callback?${new URLSearchParams({ installation_id: "4242", setup_action: "install", code: "good-code", state: st })}`, { headers: { cookie: owner.cookie } });
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board;
  const lists = (await owner.get(`/api/boards/${board.id}`)).json.lists;
  const card = (await owner.post(`/api/lists/${lists[0].id}/cards`, { title: "Retries" })).json.card;
  assert.equal((await owner.post(`/api/cards/${card.id}/links`, { url: "https://github.com/acme/payments/pull/488" })).status, 201);
  assert.equal((await owner.get(`/api/cards/${card.id}/pr-status`)).json.statuses["https://github.com/acme/payments/pull/488"].state, "open");
  const raw = JSON.stringify({ action: "closed", installation: { id: 4242 }, repository: { full_name: "acme/payments" }, pull_request: { html_url: "https://github.com/acme/payments/pull/488", number: 488, title: "Retries", draft: false, merged: true, merged_at: "2026-12-08T11:30:00Z" } });
  const sig = `sha256=${crypto.createHmac("sha256", SECRET).update(raw).digest("hex")}`;
  const r = await h.app.request("/api/github/webhook", { method: "POST", headers: { "content-type": "application/json", "x-github-event": "pull_request", "x-github-delivery": crypto.randomUUID(), "x-hub-signature-256": sig }, body: raw });
  assert.equal(r.status, 200);
  const [row] = await h.db.select().from(githubPrStatus).where(eq(githubPrStatus.number, 488));
  assert.equal(row?.state, "merged", "the cache says merged at once, before any read asks GitHub again");
  assert.equal(row?.mergedAt?.toISOString(), "2026-12-08T11:30:00.000Z");
  await h.close();
});

test("9. counts and leftovers: one session list for the main chat and the Agents page, idle holds, the inbox's scope", async () => {
  const fs = await import("node:fs");
  const src = (f: string) => fs.readFileSync(new URL(`../src/web/${f}`, import.meta.url), "utf8");
  const board = src("ui/board.tsx");
  const line = board.slice(board.indexOf("function StatusLine"), board.indexOf("function StatusLine") + 500);
  assert.match(line, /activeHold/, "an idle hold's note doesn't read as the card's status line");
  assert.match(src("ui/chat.tsx"), /mainChatLine\(convSessions\)/, "the main chat counts the agent's sessions, as the Agents page does");

  const h = await harness();
  const w = await world(h);
  // session A is the one that existed before B said hello (the harness clock doesn't move, so started_at can tie)
  const before = new Set((await h.db.select({ id: agentSessions.id }).from(agentSessions).where(eq(agentSessions.agentId, w.agentId))).map((s) => s.id));
  const sb = await w.session();
  await sb.call("hello", { repo: "acme/payments", board_id: "PAY" });
  const first = (await h.db.select().from(agentSessions).where(eq(agentSessions.agentId, w.agentId))).find((s) => before.has(s.id));
  assert.ok(first && before.size === 1, "session A said hello before B");
  const a = await w.agent();
  const conv = (await w.owner.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`)).json;
  assert.deepEqual(conv.agent.sessions.map((s: { id: string }) => s.id).sort(), a.sessions.map((s: { id: string }) => s.id).sort(), "the same sessions, the same filter");

  // a message in session A's own chat is not session B's to read: the inbox resource counts what read_messages would give
  const r = await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/sessions/${first!.id}/messages`, { body: "Only for you" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const unread = async (s: typeof sb) => JSON.parse((await s.rpc("resources/read", { uri: "kumiban://inbox" })).result.contents![0]!.text).unread;
  assert.equal(await unread(sb), 0, "session B");
  assert.equal(await unread(w.s), 1, "session A");

  // Manage's "Working on" and the card fallback show the hold's own status
  const card = await w.s.call("create_card", { title: "Ship it" });
  await w.s.call("set_working", { card_id: card.id, note: "writing tests" });
  h.clock.advance(7 * 60e3);
  const m = (await w.owner.get(`/api/agents/${w.agentId}`)).json.agent;
  assert.equal(m.working.status, "idle");
  assert.match(src("ui/agents.tsx"), /a\.working\.status === "working" \|\| a\.working\.status === "listening"/);
  await h.close();
});

test("D-29: done = marked done or in the board's last list, the same for holds, list_my_cards, hello and the card face", async () => {
  const { cardDone } = await import("../src/shared/boards.ts");
  assert.equal(cardDone({ done: false, listId: "b" }, "b"), true);
  assert.equal(cardDone({ done: true, listId: "a" }, "b"), true);
  assert.equal(cardDone({ done: false, listId: "a" }, "b"), false);

  const h = await harness();
  const w = await world(h);
  const pay = (await w.owner.get(`/api/workspaces/${w.ws}/boards`)).json.boards.find((b: { prefix: string }) => b.prefix === "PAY").id;
  const last = (await w.owner.post(`/api/boards/${pay}/lists`, { name: "Shipped" })).json.list;
  const card = await w.s.call("create_card", { title: "Ship it" });
  await w.s.call("set_working", { card_id: card.id });
  assert.equal((await w.agent()).holding.length, 1);
  await w.s.call("update_card", { card_id: card.id, move_to_list: last.id });
  assert.equal((await w.agent()).holding.length, 0, "a card in the last list is done: no hold shows");
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/presence`)).json.working.length, 0, "nor on the card face");
  assert.equal((await w.s.call("list_my_cards")).cards.length, 0);
  assert.equal((await w.s.call("list_my_cards", { include_done: true })).cards.length, 1);
  assert.equal((await w.s.call("hello", { repo: "acme/payments", board_id: "PAY" })).open_cards.length, 0);
  await h.close();
});

test("D-30: only set_working counts as working; a write to a card infers nothing", async () => {
  const { agents } = await import("../src/server/db/schema.ts");
  const fs = await import("node:fs");
  const h = await harness();
  const w = await world(h);
  const card = await w.s.call("create_card", { title: "Ship it" });
  await w.s.call("update_card", { card_id: card.id, description: "notes" });
  await w.s.call("add_comment", { card_id: card.id, body: "on it" });
  const [row] = await h.db.select().from(agents).where(eq(agents.id, w.agentId));
  assert.equal(row!.workingCardId, null, "no inferred working card is written");
  assert.equal((await w.agent()).working, null);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/presence`)).json.working.length, 0);
  await w.s.call("set_working", { card_id: card.id });
  assert.equal((await w.agent()).working.cardId, card.uuid);
  const routes = fs.readFileSync(new URL("../src/server/routes/agents.ts", import.meta.url), "utf8");
  assert.doesNotMatch(routes, /\.workingCardId\b/, "no display reads agents.working_card_id");
  const core = fs.readFileSync(new URL("../src/server/agents/core.ts", import.meta.url), "utf8");
  assert.doesNotMatch(core, /workingNow|explicit: boolean/);
  await h.close();
});
