// SPDX-License-Identifier: FSL-1.1-MIT
// 1.4.0: Manage agent › Owner (owners and admins hand an agent to another member, the board scope must suit
// the new owner, audit entry), an owner chosen when connecting with a token, the boards Manage lists, and
// "Waiting on a person" on the agent row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agents, auditLog } from "../src/server/db/schema.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}

test("Manage agent › Owner: owners and admins reassign within the workspace; members, guests and scopes are checked", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pub = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Public" })).json.board;
  const priv = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Secret", visibility: "private" })).json.board;
  const marek = await join(h, owner, ws, "marek@example.test", "member");
  const lena = await join(h, owner, ws, "lena@example.test", "guest", pub.id);
  const a = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Cursor · Ana", client: "cursor", boardScope: [priv.id] })).json.agent;

  // the scope is a private board Marek can't see: refused until the scope suits him
  const bad = await owner.patch(`/api/agents/${a.id}`, { ownerId: marek.id });
  assert.equal(bad.status, 400, JSON.stringify(bad.json));
  // a guest or someone outside the workspace can't own it
  assert.equal((await owner.patch(`/api/agents/${a.id}`, { ownerId: lena.id, boardScope: null })).status, 400);
  assert.equal((await owner.patch(`/api/agents/${a.id}`, { ownerId: "00000000-0000-4000-8000-000000000000", boardScope: null })).status, 400);
  const ok = await owner.patch(`/api/agents/${a.id}`, { ownerId: marek.id, boardScope: [pub.id] });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.agent.owner.id, marek.id);
  const rows = await h.db.select().from(auditLog).where(and(eq(auditLog.workspaceId, ws), eq(auditLog.action, "agent.owner_changed")));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.target, a.id);

  // Marek now owns it and can manage it, but only owners and admins choose an owner
  const back = await marek.b.patch(`/api/agents/${a.id}`, { ownerId: (await owner.get("/api/me")).json.user.id });
  assert.equal(back.status, 403);
  assert.equal((await marek.b.patch(`/api/agents/${a.id}`, { name: "Cursor · Marek" })).status, 200);

  // Manage lists the boards its owner can see (within the viewer's) and the ones the agent sees
  const g = (await owner.get(`/api/agents/${a.id}`)).json;
  assert.ok(g.ownerBoards.some((b: { id: string }) => b.id === pub.id));
  assert.ok(!g.ownerBoards.some((b: { id: string }) => b.id === priv.id), "Marek can't see the private board");
  assert.deepEqual(g.sees.map((b: { id: string }) => b.id), [pub.id]);
  await h.close();
});

test("Connect with a token: an owner or admin may name another member as the owner; a member may not", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const marek = await join(h, owner, ws, "marek@example.test", "member");
  const lena = await join(h, owner, ws, "lena@example.test", "member");
  const r = await owner.post(`/api/workspaces/${ws}/agents`, { name: "CI · Marek", client: "rest", ownerId: marek.id });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.agent.owner.id, marek.id);
  assert.equal((await marek.b.post(`/api/workspaces/${ws}/agents`, { name: "Mine", client: "cursor", ownerId: lena.id })).status, 403);
  assert.equal((await marek.b.post(`/api/workspaces/${ws}/agents`, { name: "Mine", client: "cursor", ownerId: marek.id })).status, 201);
  await h.close();
});

test("the agent row says it's waiting on a person while it has an open question its viewer can see", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" })).json.board;
  const full = (await owner.get(`/api/boards/${board.id}`)).json;
  const k = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card;
  const a = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" })).json;
  const list = async () => (await owner.get(`/api/workspaces/${ws}/agents`)).json.agents.find((x: { id: string }) => x.id === a.agent.id);
  assert.equal((await list()).waiting, false);
  const asked = await h.app.request("/api/v1/decisions", { method: "POST", headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json" }, body: JSON.stringify({ card_id: k.ref, question: "Which fee?" }) });
  assert.equal(asked.status, 201, await asked.text());
  assert.equal((await list()).waiting, true);
  await h.close();
});

test("Manage agent scope: boards the saving admin can't see stay in the agent's scope", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pub = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Public" })).json.board;
  const pub2 = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Public two" })).json.board;
  const admin = await join(h, owner, ws, "tomas@example.test", "admin");
  const marek = await join(h, owner, ws, "marek@example.test", "member");
  const mine = (await marek.b.post(`/api/workspaces/${ws}/boards`, { name: "Marek only", visibility: "private" })).json.board;
  const a = (await marek.b.post(`/api/workspaces/${ws}/agents`, { name: "Cursor · Marek", client: "cursor", boardScope: [mine.id, pub.id] })).json.agent;
  assert.ok(a?.id, "agent created");
  // the admin can't see Marek's private board
  const g = (await admin.b.get(`/api/agents/${a.id}`)).json;
  assert.ok(!g.ownerBoards.some((b: { id: string }) => b.id === mine.id));

  const scope = async () => {
    const [row] = await h.db.select({ s: agents.boardScope }).from(agents).where(eq(agents.id, a.id));
    return [...(row?.s ?? [])].sort();
  };
  // the admin swaps the board they can see: the hidden one stays
  const r = await admin.b.patch(`/api/agents/${a.id}`, { boardScope: [pub2.id] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(await scope(), [mine.id, pub2.id].sort());
  // adding a visible board keeps both
  assert.equal((await admin.b.patch(`/api/agents/${a.id}`, { boardScope: [pub.id, pub2.id] })).status, 200);
  assert.deepEqual(await scope(), [mine.id, pub.id, pub2.id].sort());
  // a board id the admin can't see that isn't already in scope is not added
  const other = (await marek.b.post(`/api/workspaces/${ws}/boards`, { name: "Marek two", visibility: "private" })).json.board;
  assert.equal((await admin.b.patch(`/api/agents/${a.id}`, { boardScope: [pub.id, other.id] })).status, 200);
  assert.deepEqual(await scope(), [mine.id, pub.id].sort());
  // the workspace owner saves too; their hidden board is kept the same way
  const none = await owner.patch(`/api/agents/${a.id}`, { boardScope: [pub.id] });
  assert.equal(none.status, 200);
  assert.equal((await admin.b.patch(`/api/agents/${a.id}`, { boardScope: [other.id] })).status, 200, "the kept hidden board makes it a real scope");
  assert.deepEqual(await scope(), [mine.id]);
  // the agent owner edits the full scope; then a scope of only unseen boards is refused rather than widening to every board
  assert.equal((await marek.b.patch(`/api/agents/${a.id}`, { boardScope: [pub.id] })).status, 200);
  assert.deepEqual(await scope(), [pub.id]);
  assert.equal((await admin.b.patch(`/api/agents/${a.id}`, { boardScope: [other.id] })).status, 400);
  await h.close();
});
