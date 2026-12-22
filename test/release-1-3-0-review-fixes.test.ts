// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0 release review fixes: card holds are released (removal from the card, agent removal, a holder that can't see
// the card, a person's Release), card events stay on boards the agent sees, removed agents hear nothing, the stream
// replay sits inside its try/finally, and the 0024 and 0026 migrations (live sessions only; a slug for old servers).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, agentSessions, agents, auditLog, boards, cards, sessionCards, webhookDeliveries, webhooks, workspaces } from "../src/server/db/schema.ts";
import { agentEvent, cardHolders } from "../src/server/agent-inbox.ts";

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
type B = ReturnType<typeof browser>;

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
  assert.equal(r.error, null, r.error ?? "");
  return { ...m, id: r.out.session as string };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const k1 = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  const mk = async (name: string) => {
    const a = await owner.post(`/api/workspaces/${ws}/agents`, { name, client: "claude_code" });
    assert.equal(a.status, 201, JSON.stringify(a.json));
    return { id: a.json.agent.id as string, token: a.json.token as string };
  };
  const ana = await mk("Claude Code · Ana"), bo = await mk("Codex · Bo");
  return { h, owner, ws, user, boardId, k1, ana, bo };
}
const holds = (h: H, cardId: string) => h.db.select().from(sessionCards).where(eq(sessionCards.cardId, cardId));

/* ---------- finding 5: holds are released ---------- */
test("hold: taking the agent off the card releases its session's hold", async () => {
  const w = await world();
  const s = await session(w.h, w.ana.token, "main");
  assert.equal((await s.call("set_working", { card_id: w.k1.ref })).error, null);
  assert.equal((await holds(w.h, w.k1.id)).length, 1);
  assert.equal((await w.owner.del(`/api/cards/${w.k1.id}/agents/${w.ana.id}`)).status, 200);
  assert.equal((await holds(w.h, w.k1.id)).length, 0);
  // another agent can take it now
  const s2 = await session(w.h, w.bo.token, "main");
  assert.equal((await s2.call("set_working", { card_id: w.k1.ref })).error, null);
  await w.h.close();
});

test("hold: removing an agent releases its holds, ends its open sessions and turns off its callback webhook", async () => {
  const w = await world();
  const s = await session(w.h, w.ana.token, "main");
  assert.equal((await s.call("set_working", { card_id: w.k1.ref })).error, null);
  const now = new Date();
  await w.h.db.insert(webhooks).values({ workspaceId: w.ws, agentId: w.ana.id, url: "https://hooks.example.test/ana", events: ["mention"], secret: "x", createdAt: now, updatedAt: now });
  assert.equal((await w.owner.del(`/api/agents/${w.ana.id}`)).status, 200);
  assert.equal((await holds(w.h, w.k1.id)).length, 0);
  const sess = await w.h.db.select().from(agentSessions).where(eq(agentSessions.agentId, w.ana.id));
  assert.ok(sess.length > 0 && sess.every((x) => x.endedAt), "its sessions ended");
  const [hook] = await w.h.db.select().from(webhooks).where(eq(webhooks.agentId, w.ana.id));
  assert.equal(hook!.active, false);
  assert.equal(hook!.disabledReason, "The agent was removed.");
  await w.h.close();
});

test("hold: a holder that can no longer see the card loses it when another agent's set_working reaches it", async () => {
  const w = await world();
  const s = await session(w.h, w.ana.token, "main");
  assert.equal((await s.call("set_working", { card_id: w.k1.ref })).error, null);
  const s2 = await session(w.h, w.bo.token, "main");
  assert.match((await s2.call("set_working", { card_id: w.k1.ref })).error ?? "", /is being worked on by Claude Code · Ana/);
  // Ana's board scope moves to another board: she can't see PAY any more
  const other = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Ops", prefix: "OPS" })).json.board.id as string;
  await w.h.db.update(agents).set({ boardScope: [other] }).where(eq(agents.id, w.ana.id));
  assert.equal((await s2.call("set_working", { card_id: w.k1.ref })).error, null);
  const [h] = await holds(w.h, w.k1.id);
  assert.equal(h!.agentId, w.bo.id);
  await w.h.close();
});

test("hold: Release by the card's owner or staff (audit, activity, the holder hears it); others get 403", async () => {
  const w = await world();
  const s = await session(w.h, w.ana.token, "main");
  assert.equal((await s.call("set_working", { card_id: w.k1.ref })).error, null);
  const mem = await join(w.h, w.owner, w.ws, "lena@example.test", "member");
  assert.equal((await mem.b.get(`/api/cards/${w.k1.id}/agents`)).json.canRelease, false);
  assert.equal((await mem.b.del(`/api/cards/${w.k1.id}/hold`)).status, 403);
  assert.equal((await holds(w.h, w.k1.id)).length, 1);
  const view = (await w.owner.get(`/api/cards/${w.k1.id}/agents`)).json;
  assert.equal(view.canRelease, true);
  assert.equal(view.holder.agentId, w.ana.id);
  const r = await w.owner.del(`/api/cards/${w.k1.id}/hold`);
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.released, true);
  assert.equal(typeof r.json.undo?.id, "string", "1.23.0: Release offers Undo");
  assert.equal((await holds(w.h, w.k1.id)).length, 0);
  assert.equal((await w.owner.get(`/api/cards/${w.k1.id}/agents`)).json.holder, null);
  const [ev] = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, w.k1.id), eq(activityEvents.type, "hold_released")));
  assert.equal(ev!.actorId, w.user.id);
  assert.equal((ev!.payload as { name?: string }).name, "Claude Code · Ana");
  assert.equal((await w.h.db.select().from(auditLog).where(and(eq(auditLog.workspaceId, w.ws), eq(auditLog.action, "card_hold_released")))).length, 1);
  // nothing held: still ok
  assert.deepEqual((await w.owner.del(`/api/cards/${w.k1.id}/hold`)).json, { ok: true, released: false });
  await w.h.close();
});

/* ---------- finding 6: card events only on boards the agent sees ---------- */
test("card events: a card moved to a board the agent can't see drops out of read_messages", async () => {
  const w = await world();
  const s = await session(w.h, w.ana.token, "main");
  assert.equal((await w.owner.put(`/api/cards/${w.k1.id}/agents/${w.ana.id}`)).status, 200);
  assert.equal((await w.owner.post(`/api/cards/${w.k1.id}/comments`, { body: "Before the move" })).status, 201);
  const seen = await s.call("read_messages", { cards_since: 0 });
  assert.ok((seen.out.card_events as { card_id: string }[]).some((e) => e.card_id === w.k1.ref), "visible while on PAY");
  // a private board the owner (and so the agent) isn't on; the card moves there, and is renamed
  const priv = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", prefix: "SEC" })).json.board.id as string;
  await w.h.db.update(boards).set({ visibility: "private" }).where(eq(boards.id, priv));
  await w.h.db.update(cards).set({ boardId: priv, title: "Secret plan" }).where(eq(cards.id, w.k1.id));
  const after = await s.call("read_messages", { cards_since: 0 });
  const evs = after.out.card_events as { card_id: string; title: string | null }[];
  assert.equal(evs.length, 0, JSON.stringify(evs));
  assert.ok(!JSON.stringify(after.out).includes("Secret plan"));
  await w.h.close();
});

/* ---------- finding 7: a removed agent hears nothing ---------- */
test("a removed agent: no inbox row, no callback delivery, not among a card's holders", async () => {
  const w = await world();
  assert.equal((await w.owner.put(`/api/cards/${w.k1.id}/agents/${w.ana.id}`)).status, 200);
  const now = new Date();
  const [hook] = await w.h.db.insert(webhooks).values({ workspaceId: w.ws, agentId: w.ana.id, url: "https://hooks.example.test/ana", events: ["card.changed"], secret: "x", createdAt: now, updatedAt: now }).returning();
  assert.deepEqual((await cardHolders(w.h.db, w.ws, w.k1.id)).map((x) => x.agentId), [w.ana.id]);
  // removed_at set directly, so the webhook stays active: agentEvent itself must refuse
  await w.h.db.update(agents).set({ removedAt: now }).where(eq(agents.id, w.ana.id));
  assert.deepEqual(await cardHolders(w.h.db, w.ws, w.k1.id), []);
  const r = await agentEvent(w.h.db, { ws: w.ws, agentId: w.ana.id, type: "card.changed", cardId: w.k1.id, actor: { type: "user", id: w.user.id }, now });
  assert.equal(r, null);
  assert.equal((await w.h.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, hook!.id))).length, 0);
  await w.h.close();
});

/* ---------- finding 8: the Last-Event-ID replay runs inside the stream's try/finally ---------- */
test("MCP stream: a Last-Event-ID replay that fails still frees the stream slot", async () => {
  const w = await world();
  // the replay's read fails (its table is gone for a moment); 20 is the per-agent stream limit
  await w.h.db.execute(sql`alter table agent_events rename to agent_events_away`);
  try {
    for (let i = 0; i < 21; i++) {
      const r = await w.h.app.request("/mcp", { headers: { authorization: `Bearer ${w.ana.token}`, accept: "text/event-stream", "last-event-id": "1" } });
      assert.equal(r.status, 200, `stream ${i + 1} opens: no slot was leaked by the failed ones`);
      await r.text().catch(() => ""); // the stream ends when its replay fails
    }
  } finally {
    await w.h.db.execute(sql`alter table agent_events_away rename to agent_events`);
  }
  await w.h.close();
});

/* ---------- finding 4: 0026, an insert without a slug (a 1.2.x server mid-deploy) gets one ---------- */
test("0026: a workspace inserted without a slug gets one from its name, unique", async () => {
  const w = await world();
  const ins = async (name: string) => {
    const r = await w.h.db.execute<{ slug: string }>(`insert into workspaces (name, color, created_by) values ('${name}', 'blue', '${w.user.id}') returning slug` as never);
    return (r as unknown as { rows: { slug: string }[] }).rows[0]!.slug;
  };
  assert.equal(await ins("Acme Design"), "acme-design");
  assert.equal(await ins("Acme Design"), "acme-design-2");
  assert.equal(await ins("Ü"), "u-ws");
  // a slug given is kept as is
  const [own] = await w.h.db.select({ slug: workspaces.slug }).from(workspaces).where(eq(workspaces.id, w.ws));
  assert.ok(own!.slug.length >= 2);
  await w.h.close();
});

/* ---------- finding 3: 0024 gives decisions only to sessions that haven't ended ---------- */
test("0024 backfill: a decision's owner session is set only from a live session; an ended or stale one leaves it agent-wide", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = path.join(ROOT, "drizzle");
  const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { idx: number; tag: string }[] };
  const run = async (pg: InstanceType<typeof PGlite>, tag: string) => { for (const st of fs.readFileSync(path.join(dir, `${tag}.sql`), "utf8").split("--> statement-breakpoint")) if (st.trim()) await pg.exec(st); };
  const pg = await PGlite.create();
  try {
    for (const e of journal.entries.filter((x) => x.idx < 24)) await run(pg, e.tag);
    const one = async <T,>(sql: string) => ((await pg.query<T>(sql)).rows[0]) as T;
    const u = await one<{ id: string }>(`insert into users (email, name, initials, avatar_color) values ('ana@example.test', 'Ana', 'A', 'blue') returning id`);
    const ws = await one<{ id: string }>(`insert into workspaces (name, color, created_by) values ('Acme', 'blue', '${u.id}') returning id`);
    const ag = await one<{ id: string }>(`insert into agents (workspace_id, owner_id, name, initials, client, auth) values ('${ws.id}', '${u.id}', 'Claude Code', 'CC', 'claude_code', 'token') returning id`);
    const sess = async (key: string, extra: string) => (await one<{ id: string }>(`insert into agent_sessions (workspace_id, agent_id, mcp_session_id, last_seen_at, ended_at) values ('${ws.id}', '${ag.id}', '${key}', ${extra}) returning id`)).id;
    const live = await sess("live", "now() - interval '10 minutes', null");
    const ended = await sess("ended", "now() - interval '10 minutes', now() - interval '5 minutes'");
    const stale = await sess("stale", "now() - interval '3 hours', null");
    const dec = async (sid: string) => (await one<{ id: string }>(`insert into decisions (workspace_id, from_type, from_id, title, origin) values ('${ws.id}', 'agent', '${ag.id}', 'Q', '{"session_id": "${sid}"}'::jsonb) returning id`)).id;
    const dLive = await dec(live), dEnded = await dec(ended), dStale = await dec(stale);
    await run(pg, journal.entries.find((x) => x.idx === 24)!.tag);
    const owner = async (id: string) => (await one<{ o: string | null }>(`select owner_session_id as o from decisions where id = '${id}'`)).o;
    assert.equal(await owner(dLive), live);
    assert.equal(await owner(dEnded), null);
    assert.equal(await owner(dStale), null);
  } finally { await pg.close(); }
});
