// SPDX-License-Identifier: FSL-1.1-MIT
// v1 gaps before the 2026-12-09 design update: Delete account, agents removed when their owner leaves / is removed / becomes a guest,
// leaving your last workspace, Sign out everywhere else, Google connect/disconnect, background workspace export.
import { finishRemovals } from "../src/server/removals.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { APP_URL, browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentTokens, agents, comments, decisions, users, workspaceExports } from "../src/server/db/schema.ts";
import { runExports } from "../src/server/exports.ts";
import type { GoogleOAuth } from "../src/server/auth/google.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
const subjects = (h: H, to: string) => h.mailer.sent.filter((m) => m.to === to).map((m) => m.subject);

async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" })).json.board;
  const full = (await owner.get(`/api/boards/${board.id}`)).json;
  const card = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card;
  return { h, owner, ws, user, board, card };
}

test("delete account: blocked owner, confirmation, agents and tokens gone, work kept as Deleted user, one email", async () => {
  const { h, owner, ws, user, board, card } = await world();
  const priya = await join(h, owner, ws, "priya@example.test", "member");
  // the owner shares the workspace with Priya: blocked until ownership moves or the workspace goes
  assert.deepEqual((await owner.get("/api/me/deletion")).json.blockedBy.map((w: { name: string }) => w.name), ["Northwind"]);
  const blocked = await owner.del("/api/me", { password: "a long passphrase" });
  assert.equal(blocked.status, 409); assert.equal(blocked.json.error.code, "owns_workspace");

  // Priya: her own solo workspace, an agent, a comment, an open decision routed to her
  const solo = await priya.b.post("/api/workspaces", { name: "Priya's space", decisionsOnly: false });
  assert.equal(solo.status, 201, JSON.stringify(solo.json));
  const ag = await priya.b.post(`/api/workspaces/${ws}/agents`, { name: "Codex · Priya", client: "codex" });
  assert.equal(ag.status, 201, JSON.stringify(ag.json));
  assert.equal((await priya.b.post(`/api/cards/${card.id}/comments`, { body: "Looks right to me" })).status, 201);
  const ownerAgent = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" })).json.agent;
  const [dec] = await h.db.insert(decisions).values({ workspaceId: ws, boardId: board.id, cardId: card.id, fromType: "agent", fromId: ownerAgent.id, toId: priya.id, title: "Ship it?" }).returning();

  assert.equal((await priya.b.del("/api/me", { password: "wrong one here" })).status, 403);
  const other = browser(h);
  assert.equal((await other.post("/api/auth/signin", { email: "priya@example.test", password: "a long passphrase" })).status, 200);
  h.mailer.sent.length = 0;
  const r = await priya.b.del("/api/me", { password: "a long passphrase" });
  assert.equal(r.status, 200, JSON.stringify(r.json));

  assert.equal((await priya.b.get("/api/me")).status, 401);
  assert.equal((await other.get("/api/me")).status, 401, "every session is revoked");
  assert.equal((await browser(h).post("/api/auth/signin", { email: "priya@example.test", password: "a long passphrase" })).status, 401);
  assert.equal((await h.db.select().from(agents).where(eq(agents.ownerId, priya.id))).length, 0);
  assert.equal((await h.db.select().from(agentTokens).where(eq(agentTokens.agentId, ag.json.agent.id))).length, 0);
  const [row] = await h.db.select().from(users).where(eq(users.id, priya.id));
  assert.equal(row!.name, "Deleted user"); assert.ok(row!.deletedAt); assert.equal(row!.passwordHash, null); assert.notEqual(row!.email, "priya@example.test");
  assert.equal((await h.db.select().from(comments).where(eq(comments.authorId, priya.id))).length, 1, "comments stay");
  const [d2] = await h.db.select().from(decisions).where(eq(decisions.id, dec!.id));
  assert.equal(d2!.toId, user.id, "her open decision goes to the owner");
  const ws2 = (await owner.get(`/api/workspaces/${solo.json.workspace.id}`)).status;
  assert.equal(ws2, 404, "her solo workspace was deleted");
  const mails = subjects(h, "priya@example.test");
  assert.deepEqual(mails, ["Your Kumiban account was deleted"], "one email, and no agent-removed on top");
  assert.match(h.mailer.last("priya@example.test")!.text, /Northwind/);
  // the members list no longer has her; the address can sign up again
  assert.ok(!(await owner.get(`/api/workspaces/${ws}/members`)).json.members.some((m: { id: string }) => m.id === priya.id));
  assert.equal((await browser(h).post("/api/auth/signup", { name: "Priya", email: "priya@example.test", password: "another long passphrase" })).status, 201);
  await h.close();
});

test("delete account without a password: type the email; a solo owner can delete", async () => {
  const { h, owner, user } = await world();
  assert.deepEqual((await owner.get("/api/me/deletion")).json.blockedBy, []);
  await h.db.update(users).set({ passwordHash: null }).where(eq(users.id, user.id));
  const bad = await owner.del("/api/me", { confirm: "someone@example.test" });
  assert.equal(bad.status, 400); assert.equal(bad.json.error.field, "confirm");
  assert.equal((await owner.del("/api/me", { confirm: "ANA@example.test" })).status, 200);
  assert.equal(h.mailer.sent.filter((m) => m.subject === "Your Kumiban account was deleted").length, 1);
  await h.close();
});

test("agents go when their owner leaves, is removed or becomes a guest; agent-removed says why", async () => {
  const { h, owner, ws, user, board } = await world();
  const priya = await join(h, owner, ws, "priya@example.test", "member");
  const raj = await join(h, owner, ws, "raj@example.test", "member");
  const lena = await join(h, owner, ws, "lena@example.test", "member");
  for (const [p, n] of [[priya, "Codex · Priya"], [raj, "Cursor · Raj"], [lena, "Claude Code · Lena"]] as const)
    assert.equal((await p.b.post(`/api/workspaces/${ws}/agents`, { name: n, client: "codex" })).status, 201);
  const own = async (id: string) => (await h.db.select().from(agents).where(eq(agents.ownerId, id))).length;

  // leaving needs another workspace
  const last = await priya.b.del(`/api/workspaces/${ws}/members/${priya.id}`);
  assert.equal(last.status, 409); assert.equal(last.json.error.code, "last_workspace");
  assert.equal(await own(priya.id), 1);
  assert.equal((await priya.b.post("/api/workspaces", { name: "Side", decisionsOnly: false })).status, 201);
  assert.equal((await priya.b.del(`/api/workspaces/${ws}/members/${priya.id}`)).status, 200);
  assert.equal(await own(priya.id), 0);
  assert.match(h.mailer.last("priya@example.test")!.text, /You left Northwind, so Codex · Priya was removed/);

  const rajCard = (await raj.b.post(`/api/lists/${(await owner.get(`/api/boards/${board.id}`)).json.lists[0].id}/cards`, { title: "Raj's card" })).json.card;
  assert.equal((await owner.del(`/api/workspaces/${ws}/members/${raj.id}`)).status, 200);
  h.clock.advance(11e3); await finishRemovals({ db: h.db, env: h.env, mailer: h.mailer, now: h.clock.now }, h.clock.now()); 
  assert.equal((await owner.get(`/api/cards/${rajCard.id}`)).json.card.ownerId ?? (await owner.get(`/api/cards/${rajCard.id}`)).json.card.owner?.id, user.id, "their cards go to the person removing them");
  assert.equal(await own(raj.id), 0);
  assert.ok(h.mailer.sent.some((m) => m.to === "raj@example.test" && /Cursor · Raj was disconnected/.test(m.subject) && /removed you from Northwind/.test(m.text)));

  assert.equal((await owner.patch(`/api/workspaces/${ws}/members/${lena.id}`, { role: "guest" })).status, 200);
  assert.equal(await own(lena.id), 0);
  assert.match(h.mailer.last("lena@example.test")!.text, /made you a guest in Northwind/);
  await h.close();
});

test("sign out everywhere else keeps this session", async () => {
  const { h, owner } = await world();
  const other = browser(h);
  await other.post("/api/auth/signin", { email: "ana@example.test", password: "a long passphrase" });
  assert.equal((await owner.post("/api/auth/signout-others")).status, 200);
  assert.equal((await owner.get("/api/me")).status, 200);
  assert.equal((await other.get("/api/me")).status, 401);
  await h.close();
});

test("Google: connect from Settings, refuse one already used, disconnect only with a password", async () => {
  let sub = "g-1";
  const fake: GoogleOAuth = { authUrl: ({ state }) => `https://accounts.example.test/auth?state=${state}`, exchange: async () => ({ sub, email: "elsewhere@example.test", emailVerified: true, name: "Ana" }) };
  const h = await harness({}, undefined, undefined, undefined, fake);
  const { b } = await setUp(h);
  const connect = async (cookie: string) => {
    const s = await h.app.request("/api/auth/google/start?link=1", { headers: { cookie } });
    const state = new URL(s.headers.get("location")!).searchParams.get("state")!;
    const oauth = (s.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const r = await h.app.request(`/api/auth/google/callback?code=c&state=${state}`, { headers: { cookie: `${cookie}; ${oauth}` } });
    return r.headers.get("location");
  };
  assert.equal(await connect(b.cookie), "/app?settings=account&google=connected");
  assert.equal((await b.get("/api/me")).json.user.hasGoogle, true);
  // another account can't take the same Google login
  const raj = browser(h);
  assert.equal((await raj.post("/api/auth/signup", { name: "Raj", email: "raj@example.test", password: "a long passphrase" })).status, 201);
  assert.equal(await connect(raj.cookie), "/app?settings=account&google=taken");
  // started signed in as one person, finished as nobody: refused
  sub = "g-2";
  const s = await h.app.request("/api/auth/google/start?link=1", { headers: { cookie: raj.cookie } });
  const st = new URL(s.headers.get("location")!).searchParams.get("state")!;
  const r = await h.app.request(`/api/auth/google/callback?code=c&state=${st}`, { headers: { cookie: (s.headers.get("set-cookie") ?? "").split(";")[0] ?? "" } });
  assert.equal(r.headers.get("location"), "/signin?error=google_failed");

  assert.equal((await b.del("/api/me/google")).status, 200);
  assert.equal((await b.get("/api/me")).json.user.hasGoogle, false);
  await connect(b.cookie); // sub g-2 now
  const [u] = await h.db.select().from(users).where(eq(users.email, "ana@example.test"));
  await h.db.update(users).set({ passwordHash: null }).where(eq(users.id, u!.id));
  const only = await b.del("/api/me/google");
  assert.equal(only.status, 409); assert.equal(only.json.error.code, "only_sign_in");
  await h.close();
});

test("export workspace: background job, emailed link for the requester only, expires after 7 days", async () => {
  const { h, owner, ws } = await world();
  const priya = await join(h, owner, ws, "priya@example.test", "member");
  const raj = await join(h, owner, ws, "raj@example.test", "admin");
  assert.equal((await priya.b.post(`/api/workspaces/${ws}/exports`)).status, 403);
  assert.equal((await browser(h).post(`/api/workspaces/${ws}/exports`)).status, 401);
  const r = await owner.post(`/api/workspaces/${ws}/exports`);
  assert.equal(r.status, 202); assert.equal(r.json.export.status, "queued");
  assert.equal((await owner.post(`/api/workspaces/${ws}/exports`)).json.export.id, r.json.export.id, "one pending at a time");

  const deps = { db: h.db, storage: h.storage, mailer: h.mailer, env: h.env };
  assert.deepEqual(await runExports(deps, h.clock.now()), { done: 1, failed: 0, expired: 0 });
  const mail = h.mailer.last("ana@example.test")!;
  assert.equal(mail.subject, "Your export of Northwind is ready");
  const link = `/exports/${r.json.export.id}`;
  assert.ok(mail.text.includes(`${APP_URL}${link}`));
  const [x] = await h.db.select().from(workspaceExports).where(eq(workspaceExports.id, r.json.export.id));
  const file = JSON.parse(new TextDecoder().decode((await h.storage.read(x!.fileKey!))!));
  assert.equal(file.format, "kumiban-export"); assert.equal(file.boards.length, 2); assert.equal(file.cards.length, 1);

  // the short link signs in first, then the requester gets a short-lived file URL
  assert.equal((await h.app.request(link)).headers.get("location"), `/api${link}/download`);
  assert.match((await browser(h).get(`/api${link}/download`)).headers.get("location") ?? "", /^\/signin\?next=/);
  const ok = await owner.get(`/api${link}/download`);
  assert.equal(ok.status, 302); assert.doesNotMatch(ok.headers.get("location") ?? "", /settings=workspace/);
  assert.equal((await raj.b.get(`/api${link}/download`)).headers.get("location"), "/app?settings=workspace&export=gone", "another admin can't use it");
  assert.equal((await owner.get(`/api/workspaces/${ws}/exports`)).json.exports[0].available, true);
  assert.equal((await raj.b.get(`/api/workspaces/${ws}/exports`)).json.exports.length, 0, "each person sees their own");

  h.clock.advance(8 * 86400e3);
  assert.equal((await runExports(deps, h.clock.now())).expired, 1);
  assert.equal(await h.storage.read(x!.fileKey!), null);
  assert.equal((await owner.get(`/api${link}/download`)).headers.get("location"), "/app?settings=workspace&export=gone");

  // someone who lost admin before the job ran gets nothing
  const r2 = await raj.b.post(`/api/workspaces/${ws}/exports`);
  assert.equal((await owner.patch(`/api/workspaces/${ws}/members/${raj.id}`, { role: "member" })).status, 200);
  h.mailer.sent.length = 0;
  assert.deepEqual(await runExports(deps, h.clock.now()), { done: 0, failed: 1, expired: 0 });
  assert.equal(h.mailer.sent.length, 0);
  assert.equal((await h.db.select().from(workspaceExports).where(eq(workspaceExports.id, r2.json.export.id)))[0]!.status, "failed");
  await h.close();
});
