// SPDX-License-Identifier: FSL-1.1-MIT
// Undo for removing a person or an agent (src/server/removals.ts): restore inside the window, gone after it, emails only
// once the window has passed, tokens stay revoked and restored agents come back paused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { APP_URL, browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agents, removals, webhooks } from "../src/server/db/schema.ts";
import { finishRemovals, UNDO_MS } from "../src/server/removals.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role })).status, 201);
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
const subjects = (h: H, to: string) => h.mailer.sent.filter((m) => m.to === to).map((m) => m.subject);
const finish = (h: H) => finishRemovals({ db: h.db, env: h.env, mailer: h.mailer, now: h.clock.now, storage: h.storage }, h.clock.now());
const mcpList = (h: H, token: string) => h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });

async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", visibility: "private" })).json.board;
  const raj = await join(h, owner, ws, "raj@example.test", "admin");
  assert.equal((await owner.put(`/api/boards/${board.id}/members/${raj.id}`)).status, 200);
  const list = (await owner.get(`/api/boards/${board.id}`)).json.lists[0].id;
  const card = (await raj.b.post(`/api/lists/${list}/cards`, { title: "Refund flow" })).json.card;
  const ag = await raj.b.post(`/api/workspaces/${ws}/agents`, { name: "Cursor · Raj", client: "cursor" });
  assert.equal(ag.status, 201, JSON.stringify(ag.json));
  return { h, owner, ws, user, board, raj, card, agentId: ag.json.agent.id as string, token: ag.json.token as string };
}

test("removing a person: access ends now, Undo puts back role, boards, cards and agents (paused, token still revoked); no removal emails", async () => {
  const w = await world();
  const r = await w.owner.del(`/api/workspaces/${w.ws}/members/${w.raj.id}`);
  assert.equal(r.status, 200);
  assert.ok(r.json.undo.id);
  assert.equal(Date.parse(r.json.undo.until) - w.h.clock.now().getTime(), UNDO_MS);
  assert.equal((await w.raj.b.get(`/api/workspaces/${w.ws}`)).status, 404, "access ends at once");
  assert.equal((await mcpList(w.h, w.token)).status, 401, "the token stops at once");
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/agents`)).json.agents.length, 0, "the agent is hidden");
  assert.equal((await w.owner.get(`/api/cards/${w.card.id}`)).json.card.ownerId, w.user.id);
  assert.deepEqual(subjects(w.h, "raj@example.test").filter((s) => /removed|disconnected/.test(s)), [], "no email inside the window");

  // only the person who removed can undo
  assert.equal((await w.raj.b.post(`/api/removals/${r.json.undo.id}/undo`)).status, 404);
  w.h.clock.advance(5e3);
  const u = await w.owner.post(`/api/removals/${r.json.undo.id}/undo`);
  assert.equal(u.status, 200, JSON.stringify(u.json));
  assert.equal(u.json.kind, "member");
  assert.deepEqual(u.json.agents.map((a: { name: string; mine: boolean }) => [a.name, a.mine]), [["Cursor · Raj", false]]);
  const me = (await w.raj.b.get("/api/me")).json;
  assert.equal(me.workspaces.find((x: { id: string }) => x.id === w.ws)?.role, "admin", "previous role");
  assert.equal((await w.raj.b.get(`/api/boards/${w.board.id}`)).status, 200, "private board membership is back");
  assert.equal((await w.owner.get(`/api/cards/${w.card.id}`)).json.card.ownerId, w.raj.id, "their card is theirs again");
  const [a] = await w.h.db.select().from(agents).where(eq(agents.id, w.agentId));
  assert.equal(a?.removedAt, null);
  assert.equal(a?.paused, true, "back paused");
  assert.equal((await mcpList(w.h, w.token)).status, 401, "the old token stays revoked");
  assert.equal(subjects(w.h, "raj@example.test").at(-1), "Cursor · Raj is back in Northwind, paused");
  assert.match(w.h.mailer.last("raj@example.test")!.text, /Make a new token/);
  // a second undo, and the job afterwards, find nothing; no removal email ever goes
  assert.equal((await w.owner.post(`/api/removals/${r.json.undo.id}/undo`)).status, 404);
  w.h.clock.advance(60e3);
  assert.deepEqual(await finish(w.h), { removals: 0 });
  assert.deepEqual(subjects(w.h, "raj@example.test").filter((s) => /removed from|disconnected/.test(s)), []);
  // a fresh token works again
  const tok = (await w.raj.b.post(`/api/agents/${w.agentId}/rotate`)).json.token;
  assert.equal((await mcpList(w.h, tok)).status, 200);
  await w.h.close();
});

test("after the window: Undo is refused, the job deletes the agents and only then sends the emails", async () => {
  const w = await world();
  const r = await w.owner.del(`/api/workspaces/${w.ws}/members/${w.raj.id}`);
  w.h.clock.advance(UNDO_MS - 1);
  assert.deepEqual(await finish(w.h), { removals: 0 }, "not yet");
  w.h.clock.advance(1);
  assert.equal((await w.owner.post(`/api/removals/${r.json.undo.id}/undo`)).status, 410);
  assert.equal((await w.h.db.select().from(removals)).length, 1, "a refused undo keeps the removal for the job");
  assert.deepEqual(await finish(w.h), { removals: 1 });
  assert.equal((await w.h.db.select().from(agents).where(eq(agents.id, w.agentId))).length, 0);
  assert.deepEqual(subjects(w.h, "raj@example.test").filter((s) => /removed from|disconnected/.test(s)).sort(), ["Cursor · Raj was disconnected from Northwind", "You were removed from Northwind"]);
  assert.equal((await w.owner.post(`/api/removals/${r.json.undo.id}/undo`)).status, 404);
  await w.h.close();
});

test("removing an agent: Undo by the remover brings it back paused with its token revoked; its owner is told", async () => {
  const w = await world();
  const r = await w.owner.del(`/api/agents/${w.agentId}`);
  assert.equal(r.status, 200);
  assert.equal((await mcpList(w.h, w.token)).status, 401);
  assert.equal((await w.raj.b.get(`/api/agents/${w.agentId}`)).status, 404);
  assert.equal((await w.raj.b.post(`/api/removals/${r.json.undo.id}/undo`)).status, 404, "the agent's owner didn't remove it");
  assert.equal((await w.owner.post("/api/removals/not-a-uuid/undo")).status, 404);
  const u = await w.owner.post(`/api/removals/${r.json.undo.id}/undo`);
  assert.equal(u.status, 200);
  const got = (await w.raj.b.get(`/api/agents/${w.agentId}`)).json.agent;
  assert.equal(got.paused, true);
  assert.equal(got.tokenLast4, null, "no live token");
  assert.equal((await mcpList(w.h, w.token)).status, 401);
  assert.equal(subjects(w.h, "raj@example.test").at(-1), "Cursor · Raj is back in Northwind, paused");

  // removed for good: the owner hears once, after the window
  const r2 = await w.owner.del(`/api/agents/${w.agentId}`);
  assert.equal(r2.status, 200);
  assert.ok(!subjects(w.h, "raj@example.test").includes("Cursor · Raj was disconnected from Northwind"));
  w.h.clock.advance(UNDO_MS);
  assert.deepEqual(await finish(w.h), { removals: 1 });
  assert.equal(subjects(w.h, "raj@example.test").filter((s) => s === "Cursor · Raj was disconnected from Northwind").length, 1);

  // your own agent: undo sends nothing
  const mine = await w.raj.b.post(`/api/workspaces/${w.ws}/agents`, { name: "Mine", client: "mcp_other" });
  const n = w.h.mailer.sent.length;
  const r3 = await w.raj.b.del(`/api/agents/${mine.json.agent.id}`);
  const u3 = await w.raj.b.post(`/api/removals/${r3.json.undo.id}/undo`);
  assert.equal(u3.json.agents[0].mine, true);
  assert.equal(w.h.mailer.sent.length, n);
  await w.h.close();
});

test("undo needs the remover still in the workspace", async () => {
  const w = await world();
  const priya = await join(w.h, w.owner, w.ws, "priya@example.test", "member");
  const r = await w.raj.b.del(`/api/workspaces/${w.ws}/members/${priya.id}`);
  assert.equal(r.status, 200);
  assert.equal((await w.owner.del(`/api/workspaces/${w.ws}/members/${w.raj.id}`)).status, 200);
  assert.equal((await w.raj.b.post(`/api/removals/${r.json.undo.id}/undo`)).status, 404);
  await w.h.close();
});

test("someone invited back inside the window gets no removed-from email when the job finishes", async () => {
  const w = await world();
  assert.equal((await w.owner.del(`/api/workspaces/${w.ws}/members/${w.raj.id}`)).status, 200);
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/invitations`, { email: "raj@example.test", role: "member" })).status, 201);
  assert.equal((await w.raj.b.post(`/api/invitations/${linkToken(w.h, "raj@example.test", "invite")}/accept`, {})).status, 200);
  w.h.clock.advance(UNDO_MS);
  assert.deepEqual(await finish(w.h), { removals: 1 });
  assert.deepEqual(subjects(w.h, "raj@example.test").filter((s) => /removed from/.test(s)), []);
  await w.h.close();
});

/* ---------- the smaller undoable actions (SPEC §14 "Every destructive action can be undone within 7 s") ---------- */
// each: Undo by whoever did it, inside the window, with the permission the action needed; refused after the window
const undo = (b: B, id: string) => b.post(`/api/removals/${id}/undo`);
const demote = async (w: Awaited<ReturnType<typeof world>>, role: string) => assert.equal((await w.owner.patch(`/api/workspaces/${w.ws}/members/${w.raj.id}`, { role })).status, 200);

test("taking someone off a board: Undo puts them back; only the remover, inside the window, while they can still share", async () => {
  const w = await world();
  const priya = await join(w.h, w.owner, w.ws, "priya@example.test", "member");
  assert.equal((await w.owner.put(`/api/boards/${w.board.id}/members/${priya.id}`)).status, 200);
  const r = await w.owner.del(`/api/boards/${w.board.id}/members/${priya.id}`);
  assert.equal(r.status, 200);
  assert.equal(Date.parse(r.json.undo.until) - w.h.clock.now().getTime(), UNDO_MS);
  assert.equal((await priya.b.get(`/api/boards/${w.board.id}`)).status, 404, "access ends at once");
  assert.equal((await undo(priya.b, r.json.undo.id)).status, 404, "not theirs to undo");
  assert.equal((await undo(w.raj.b, r.json.undo.id)).status, 404);
  const u = await undo(w.owner, r.json.undo.id);
  assert.equal(u.status, 200, JSON.stringify(u.json));
  assert.equal(u.json.kind, "board_member");
  assert.equal((await priya.b.get(`/api/boards/${w.board.id}`)).status, 200, "back on the private board");
  assert.equal((await undo(w.owner, r.json.undo.id)).status, 404, "only once");

  // Leave: you can put yourself back, though you can't see the private board in between
  const left = await priya.b.del(`/api/boards/${w.board.id}/members/${priya.id}`);
  assert.equal((await priya.b.get(`/api/boards/${w.board.id}`)).status, 404);
  assert.equal((await undo(priya.b, left.json.undo.id)).status, 200);
  assert.equal((await priya.b.get(`/api/boards/${w.board.id}`)).status, 200);

  // the remover lost the right to share (now a guest): refused, and the removal stays for the job
  const r2 = await w.raj.b.del(`/api/boards/${w.board.id}/members/${priya.id}`);
  assert.equal(r2.status, 200);
  await demote(w, "guest");
  assert.equal((await undo(w.raj.b, r2.json.undo.id)).status, 403);
  assert.equal((await priya.b.get(`/api/boards/${w.board.id}`)).status, 404);

  // after the window
  const r3 = await w.owner.del(`/api/boards/${w.board.id}/members/${w.raj.id}`);
  w.h.clock.advance(UNDO_MS);
  assert.equal((await undo(w.owner, r3.json.undo.id)).status, 410);
  assert.deepEqual(await finish(w.h), { removals: 2 });
  assert.deepEqual(subjects(w.h, "priya@example.test").filter((s) => /removed/.test(s)), [], "no emails for a board removal");
  await w.h.close();
});

test("revoking an invite: Undo makes the same link work again; refused for someone who may no longer manage it, or after a newer invite", async () => {
  const w = await world();
  assert.equal((await w.raj.b.post(`/api/workspaces/${w.ws}/invitations`, { email: "zoe@example.test", role: "member" })).status, 201);
  const pending = async () => (await w.owner.get(`/api/workspaces/${w.ws}/members`)).json.invitations as { id: string; email: string }[];
  const inv = (await pending()).find((i) => i.email === "zoe@example.test")!;
  const link = linkToken(w.h, "zoe@example.test", "invite");
  const r = await w.owner.del(`/api/workspaces/${w.ws}/invitations/${inv.id}`);
  assert.equal(r.status, 200);
  const state = async () => (await browser(w.h).get(`/api/invitations/${link}`)).json.state;
  assert.equal(await state(), "revoked");
  assert.equal((await pending()).length, 0);
  assert.equal((await undo(w.raj.b, r.json.undo.id)).status, 404, "the inviter didn't revoke it");
  assert.equal((await undo(w.owner, r.json.undo.id)).status, 200);
  assert.deepEqual((await pending()).map((i) => i.id), [inv.id]);
  assert.equal(await state(), "ok", "the same link works again");

  // whoever sent it may revoke it; demoted to guest, they may not undo
  const r2 = await w.raj.b.del(`/api/workspaces/${w.ws}/invitations/${inv.id}`);
  assert.equal(r2.status, 200);
  await demote(w, "guest");
  assert.equal((await undo(w.raj.b, r2.json.undo.id)).status, 403);

  // a newer invite to the same address wins
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/invitations`, { email: "zoe@example.test", role: "member" })).status, 201);
  const fresh = (await pending())[0]!;
  const r4 = await w.owner.del(`/api/workspaces/${w.ws}/invitations/${fresh.id}`);
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/invitations`, { email: "zoe@example.test", role: "member" })).status, 201);
  assert.equal((await undo(w.owner, r4.json.undo.id)).status, 409);

  // the old link stays dead once the window has passed
  const r5 = await w.owner.del(`/api/workspaces/${w.ws}/invitations/${(await pending())[0]!.id}`);
  w.h.clock.advance(UNDO_MS);
  assert.equal((await undo(w.owner, r5.json.undo.id)).status, 410);
  await w.h.close();
});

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

test("withdrawing a decision: Undo reopens it, the agent never hears of an undone withdraw; the agent's owner or an admin only", async () => {
  const w = await world();
  const m = mcp(w.h, w.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const q = await m.call("ask_person", { card_id: w.card.ref, question: "Refund window?", wait_seconds: 0 });
  assert.equal(q.error, null, q.error ?? "");
  const id = q.out.decision_id as string;
  // raj owns the asking agent; withdraws: people see it at once, the agent only once the Undo window passes (SPEC §11d item 22)
  const r = await w.raj.b.post(`/api/decisions/${id}/withdraw`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.decision.status, "withdrawn");
  assert.equal((await m.call("get_decision", { decision_id: id, wait_seconds: 0 })).out.status, "open");
  assert.equal((await undo(w.owner, r.json.undo.id)).status, 404, "an admin who didn't withdraw it");
  const u = await undo(w.raj.b, r.json.undo.id);
  assert.equal(u.status, 200, JSON.stringify(u.json));
  assert.equal((await w.owner.get(`/api/decisions/${id}`)).json.decision.status, "open");
  assert.equal((await m.call("get_decision", { decision_id: id, wait_seconds: 0 })).out.status, "open", "the agent sees it open again");

  // withdrawn as an admin, then demoted to member (not the agent's owner): refused
  const priya = await join(w.h, w.owner, w.ws, "priya@example.test", "admin");
  assert.equal((await w.owner.put(`/api/boards/${w.board.id}/members/${priya.id}`)).status, 200);
  const r2 = await priya.b.post(`/api/decisions/${id}/withdraw`);
  assert.equal(r2.status, 200);
  assert.equal((await w.owner.patch(`/api/workspaces/${w.ws}/members/${priya.id}`, { role: "member" })).status, 200);
  assert.equal((await undo(priya.b, r2.json.undo.id)).status, 403);
  assert.equal((await w.owner.get(`/api/decisions/${id}`)).json.decision.status, "withdrawn");
  // the agent reopened it meanwhile: its change wins
  assert.equal((await m.call("update_decision", { decision_id: id, status: "open" })).out.status, "open");
  const r3 = await w.raj.b.post(`/api/decisions/${id}/withdraw`);
  assert.equal((await m.call("update_decision", { decision_id: id, status: "open" })).out.status, "open");
  assert.equal((await undo(w.raj.b, r3.json.undo.id)).status, 409);
  // after the window
  const r4 = await w.raj.b.post(`/api/decisions/${id}/withdraw`);
  w.h.clock.advance(UNDO_MS);
  assert.equal((await m.call("get_decision", { decision_id: id, wait_seconds: 0 })).out.status, "withdrawn", "the agent hears once the window has passed");
  assert.equal((await undo(w.raj.b, r4.json.undo.id)).status, 410);
  await w.h.close();
});

test("removing an agent picture: Undo brings it back; the file goes only after the window; owner or admin only", async () => {
  const w = await world();
  const sharp = (await import("sharp")).default;
  const png = new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 20, g: 90, b: 160 } } }).png().toBuffer());
  const put = async (b: B) => w.h.app.request(`/api/agents/${w.agentId}/picture`, { method: "PUT", headers: { origin: APP_URL, "x-forwarded-for": "203.0.113.1", cookie: b.cookie, "content-type": "image/png" }, body: png as Uint8Array<ArrayBuffer> });
  assert.equal((await put(w.raj.b)).status, 200);
  const keyOf = async () => (await w.h.db.select().from(agents).where(eq(agents.id, w.agentId)))[0]!.pictureKey;
  const key = (await keyOf())!;
  const r = await w.raj.b.del(`/api/agents/${w.agentId}/picture`);
  assert.equal(r.status, 200);
  assert.equal(await keyOf(), null);
  assert.ok(await w.h.storage.read(key), "the file stays inside the window");
  assert.equal((await undo(w.owner, r.json.undo.id)).status, 404);
  assert.equal((await undo(w.raj.b, r.json.undo.id)).status, 200);
  assert.equal(await keyOf(), key);
  assert.ok((await w.raj.b.get(`/api/agents/${w.agentId}`)).json.agent.picture);

  // removed by an admin who is then made a member (not their agent): refused
  const r2 = await w.owner.del(`/api/agents/${w.agentId}/picture`);
  assert.equal(r2.status, 200);
  const priya = await join(w.h, w.owner, w.ws, "priya@example.test", "admin");
  assert.equal((await undo(priya.b, r2.json.undo.id)).status, 404);
  assert.equal((await undo(w.owner, r2.json.undo.id)).status, 200);
  const r3 = await priya.b.del(`/api/agents/${w.agentId}/picture`);
  assert.equal((await w.owner.patch(`/api/workspaces/${w.ws}/members/${priya.id}`, { role: "member" })).status, 200);
  assert.equal((await undo(priya.b, r3.json.undo.id)).status, 403);
  // a new picture uploaded meanwhile wins
  assert.equal((await put(w.raj.b)).status, 200);
  const r4 = await w.raj.b.del(`/api/agents/${w.agentId}/picture`);
  assert.ok(r4.json.undo);
  assert.equal((await put(w.raj.b)).status, 200);
  assert.equal((await undo(w.raj.b, r4.json.undo.id)).status, 409);
  // after the window the job deletes the old file
  const k2 = (await keyOf())!;
  const r5 = await w.raj.b.del(`/api/agents/${w.agentId}/picture`);
  w.h.clock.advance(UNDO_MS);
  assert.equal((await undo(w.raj.b, r5.json.undo.id)).status, 410);
  await finish(w.h);
  assert.equal(await w.h.storage.read(k2), null);
  await w.h.close();
});

test("deleting a webhook endpoint: hidden at once, Undo turns it back; deleted for good after the window; owner/admin only", async () => {
  const w = await world();
  const add = async (b: B) => { const r = await b.post(`/api/workspaces/${w.ws}/webhooks`, { url: "https://hooks.example.test/kb", events: ["card.created"] }); assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json.webhook.id as string; };
  const list = async () => ((await w.owner.get(`/api/workspaces/${w.ws}/webhooks`)).json.webhooks as { id: string; active: boolean }[]);
  const id = await add(w.raj.b);
  const r = await w.raj.b.del(`/api/workspaces/${w.ws}/webhooks/${id}`);
  assert.equal(r.status, 200);
  assert.deepEqual(await list(), []);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/webhooks/${id}/deliveries`)).status, 404);
  const [row] = await w.h.db.select().from(webhooks).where(eq(webhooks.id, id));
  assert.equal(row?.active, true, "events inside the window are held, not dropped (SPEC §11d item 11; test/move-workspace-undo.test.ts)");
  assert.equal((await undo(w.owner, r.json.undo.id)).status, 404);
  assert.equal((await undo(w.raj.b, r.json.undo.id)).status, 200);
  assert.deepEqual((await list()).map((x) => [x.id, x.active]), [[id, true]]);

  // demoted to member: refused
  const r2 = await w.raj.b.del(`/api/workspaces/${w.ws}/webhooks/${id}`);
  await demote(w, "member");
  assert.equal((await undo(w.raj.b, r2.json.undo.id)).status, 403);
  w.h.clock.advance(UNDO_MS);
  assert.equal((await undo(w.owner, r2.json.undo.id)).status, 404, "never the owner's to undo");
  assert.deepEqual(await finish(w.h), { removals: 1 });
  assert.equal((await w.h.db.select().from(webhooks).where(eq(webhooks.id, id))).length, 0);
  await w.h.close();
});
