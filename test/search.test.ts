// SPDX-License-Identifier: FSL-1.1-MIT
// Home, stars, sharing, soft delete and search (SPEC §3.2 canSee, §7 Home and Share board, Non-functional requirements › soft delete, "Search palette":
// cards, decisions, boards, agents, people; "Waiting on you" when nothing is typed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agents, boards, cards, decisions } from "../src/server/db/schema.ts";
import { likeEscape, parseRef } from "../src/server/routes/search.ts";
import { purgeDeleted } from "../src/server/purge.ts";

type B = ReturnType<typeof browser>;

async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h, `203.0.113.${Math.floor(Math.random() * 200) + 20}`);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
async function newBoard(b: B, ws: string, name: string, extra: Record<string, unknown> = {}) {
  const r = await b.post(`/api/workspaces/${ws}/boards`, { name, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const full = (await b.get(`/api/boards/${r.json.board.id}`)).json;
  return { id: r.json.board.id as string, list: full.lists[0].id as string, prefix: r.json.board.prefix as string };
}
async function card(b: B, list: string, title: string) {
  const r = await b.post(`/api/lists/${list}/cards`, { title });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.card as { id: string; ref: string };
}
const search = async (b: B, ws: string, q: string) => (await b.get(`/api/workspaces/${ws}/search?q=${encodeURIComponent(q)}`)).json;

test("pure helpers: card refs and ILIKE escaping", () => {
  assert.deepEqual(parseRef("pay-142"), { prefix: "PAY", number: 142 });
  assert.equal(parseRef("PAY 142"), null);
  assert.equal(likeEscape("50%_a\\b"), "50\\%\\_a\\\\b");
});

test("a private board is invisible to an admin who isn't on it: board, list, search, home, invitations", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const { b: admin } = await join(h, owner, ws, "ada@example.test", "admin");
  const secret = await newBoard(owner, ws, "Secret plans", { visibility: "private" });
  const k = await card(owner, secret.list, "Launch pricing");
  const open = await newBoard(owner, ws, "Roadmap");
  await card(owner, open.list, "Launch blog post");

  assert.equal((await admin.get(`/api/boards/${secret.id}`)).status, 404);
  const names = (await admin.get(`/api/workspaces/${ws}/boards`)).json.boards.map((x: { name: string }) => x.name);
  assert.ok(!names.includes("Secret plans") && names.includes("Roadmap"));
  const s = await search(admin, ws, "launch");
  assert.deepEqual(s.cards.map((x: { title: string }) => x.title), ["Launch blog post"]);
  assert.equal((await search(admin, ws, k.ref)).cards.length, 0);
  assert.equal((await search(admin, ws, "secret")).boards.length, 0);
  // the owner (a member of it) finds it by id
  assert.deepEqual((await search(owner, ws, k.ref.toLowerCase())).cards.map((x: { id: string }) => x.id), [k.id]);
  // the admin can't share it either, or invite a guest to it
  assert.equal((await admin.get(`/api/boards/${secret.id}/members`)).status, 404);
  assert.equal((await admin.post(`/api/workspaces/${ws}/invitations`, { email: "g@example.test", role: "guest", boardId: secret.id })).status, 404);
  await h.close();
});

test("guests see only their boards, in lists and search; members can invite a guest to a board", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const { b: member } = await join(h, owner, ws, "mo@example.test", "member");
  const shared = await newBoard(member, ws, "Website");
  const other = await newBoard(owner, ws, "Internal");
  await card(owner, shared.list, "Hero copy");
  await card(owner, other.list, "Hero hiring plan");
  // §3.1: members share boards and add guests to them, but can't invite members
  assert.equal((await member.post(`/api/workspaces/${ws}/invitations`, { email: "x@example.test", role: "member" })).status, 403);
  const { b: guest } = await join(h, member, ws, "gus@example.test", "guest", shared.id);
  assert.deepEqual((await guest.get(`/api/workspaces/${ws}/boards`)).json.boards.map((x: { name: string }) => x.name), ["Website"]);
  assert.deepEqual((await search(guest, ws, "hero")).cards.map((x: { title: string }) => x.title), ["Hero copy"]);
  assert.equal((await guest.get(`/api/boards/${other.id}`)).status, 404);
  // guests can't share
  assert.equal((await guest.put(`/api/boards/${shared.id}/members/00000000-0000-4000-8000-000000000000`)).status, 403);
  // people search: guests never find other guests
  await join(h, owner, ws, "gwen@example.test", "guest", other.id);
  assert.equal((await search(guest, ws, "gwen")).people.length, 0);
  assert.equal((await search(owner, ws, "gwen")).people.length, 1);
  await h.close();
});

test("stars are per person; home lists recent boards and cards that need you", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const { b: member } = await join(h, owner, ws, "mo@example.test", "member");
  const bd = await newBoard(owner, ws, "Payments");
  assert.equal((await owner.put(`/api/boards/${bd.id}/star`)).status, 200);
  const star = async (b: B) => (await b.get(`/api/workspaces/${ws}/boards`)).json.boards.find((x: { id: string }) => x.id === bd.id).starred;
  assert.equal(await star(owner), true);
  assert.equal(await star(member), false);
  assert.equal((await search(owner, ws, "pay")).boards[0].starred, true);

  let home = (await member.get(`/api/workspaces/${ws}/home`)).json;
  assert.equal(home.started.firstCard, false);
  const k = await card(member, bd.list, "Refund flow");
  await member.get(`/api/boards/${bd.id}`); // opening a board records the view
  home = (await member.get(`/api/workspaces/${ws}/home`)).json;
  assert.equal(home.started.firstCard, true);
  assert.deepEqual(home.recent, [bd.id]);
  assert.deepEqual(home.needsYou.map((x: { ref: string }) => x.ref), [k.ref]);
  await member.patch(`/api/cards/${k.id}`, { done: true });
  assert.equal((await member.get(`/api/workspaces/${ws}/home`)).json.needsYou.length, 0);
  // empty query: recently opened boards
  assert.deepEqual((await search(member, ws, "")).recent.map((x: { id: string }) => x.id), [bd.id]);
  await h.close();
});

test("share: add and remove people; a private board keeps its last member; visibility switch", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const { b: member, id: mid } = await join(h, owner, ws, "mo@example.test", "member");
  const bd = await newBoard(owner, ws, "Hiring", { visibility: "private" });
  assert.equal((await member.get(`/api/boards/${bd.id}`)).status, 404);
  let sh = (await owner.get(`/api/boards/${bd.id}/members`)).json;
  assert.deepEqual(sh.people.map((p: { id: string; reason: string }) => [p.id, p.reason]), [[user.id, "member"]]);
  assert.ok(sh.candidates.some((p: { id: string }) => p.id === mid));
  assert.equal((await owner.del(`/api/boards/${bd.id}/members/${user.id}`)).status, 409);
  assert.equal((await owner.put(`/api/boards/${bd.id}/members/${mid}`)).status, 200);
  assert.equal((await member.get(`/api/boards/${bd.id}`)).status, 200);
  assert.equal((await owner.del(`/api/boards/${bd.id}/members/${mid}`)).status, 200);
  assert.equal((await member.get(`/api/boards/${bd.id}`)).status, 404);
  // someone from outside the workspace can't be added
  const out = browser(h, "198.51.100.9");
  const su = await out.post("/api/auth/signup", { name: "Eve Out", email: "eve@example.test", password: "a long passphrase" });
  assert.equal((await owner.put(`/api/boards/${bd.id}/members/${su.json.user.id}`)).status, 404);
  // making it workspace-visible lets the member in, "through the workspace"
  assert.equal((await owner.patch(`/api/boards/${bd.id}`, { visibility: "workspace" })).status, 200);
  sh = (await member.get(`/api/boards/${bd.id}/members`)).json;
  assert.equal(sh.people.find((p: { id: string }) => p.id === mid).reason, "workspace");
  assert.equal(sh.canShare, true);
  await h.close();
});

test("soft delete: boards and cards disappear, restore within the window, purge after 30 days", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const { b: member } = await join(h, owner, ws, "mo@example.test", "member");
  const bd = await newBoard(owner, ws, "Ops");
  const k = await card(owner, bd.list, "Rotate keys");
  assert.equal((await member.del(`/api/boards/${bd.id}`)).status, 403);

  assert.equal((await owner.del(`/api/cards/${k.id}`)).status, 200);
  assert.equal((await owner.get(`/api/boards/${bd.id}/cards/${k.ref.split("-")[1]}`)).status, 404);
  assert.equal((await search(owner, ws, "rotate")).cards.length, 0);
  assert.equal((await owner.patch(`/api/cards/${k.id}`, { title: "x" })).status, 404);
  assert.equal((await owner.post(`/api/cards/${k.id}/restore`)).status, 200);
  assert.equal((await search(owner, ws, "rotate")).cards.length, 1);

  assert.equal((await owner.del(`/api/boards/${bd.id}`)).status, 200);
  assert.equal((await owner.get(`/api/boards/${bd.id}`)).status, 404);
  assert.ok(!(await owner.get(`/api/workspaces/${ws}/boards`)).json.boards.some((x: { id: string }) => x.id === bd.id));
  assert.equal((await member.post(`/api/boards/${bd.id}/restore`)).status, 403);
  assert.equal((await owner.post(`/api/boards/${bd.id}/restore`)).status, 200);
  assert.equal((await owner.get(`/api/boards/${bd.id}`)).status, 200);

  await owner.del(`/api/cards/${k.id}`);
  await owner.del(`/api/boards/${bd.id}`);
  assert.deepEqual(await purgeDeleted(h.db, new Date(h.clock.now().getTime() + 29 * 86400e3)), { boards: 0, cards: 0, rows: 0 });
  assert.deepEqual(await purgeDeleted(h.db, new Date(h.clock.now().getTime() + 31 * 86400e3)), { boards: 1, cards: 1, rows: 0 });
  assert.equal((await h.db.select().from(boards).where(eq(boards.id, bd.id))).length, 0);
  assert.equal((await h.db.select().from(cards).where(eq(cards.id, k.id))).length, 0);
  await h.close();
});

// a decision row straight in the table (the agent API is covered in decisions.test.ts)
async function decide(h: H, v: { ws: string; boardId: string; cardId?: string | null; to: string | null; title: string; context?: string; status?: "open" | "resolved"; at: number }) {
  const at = new Date(Date.parse("2026-12-08T12:00:00Z") - v.at * 60e3);
  const [d] = await h.db.insert(decisions).values({ workspaceId: v.ws, boardId: v.boardId, cardId: v.cardId ?? null, fromType: "user", fromId: null, toId: v.to, title: v.title, context: v.context ?? "", status: v.status ?? "open", createdAt: at, lastActivityAt: at }).returning();
  return d!.id;
}

test("search finds decisions only on boards you can see; archived ones and archived cards hide them", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const { b: admin } = await join(h, owner, ws, "ada@example.test", "admin");
  const open = await newBoard(owner, ws, "Payments", { prefix: "PAY" });
  const secret = await newBoard(owner, ws, "Secret plans", { visibility: "private" });
  const k = await card(owner, open.list, "Refund flow");
  const gone = await card(owner, open.list, "Old checkout");
  const onCard = await decide(h, { ws, boardId: open.id, cardId: k.id, to: user.id, title: "Which refund window?", context: "Merchants asked for **retry** limits.", at: 30 });
  const resolved = await decide(h, { ws, boardId: open.id, to: user.id, title: "Refund copy", status: "resolved", at: 40 });
  await decide(h, { ws, boardId: secret.id, to: user.id, title: "Refund pricing for the launch", at: 20 });
  await decide(h, { ws, boardId: open.id, cardId: gone.id, to: user.id, title: "Refund old checkout?", at: 10 });
  const archived = await decide(h, { ws, boardId: open.id, to: user.id, title: "Refund archived", at: 5 });
  await h.db.update(decisions).set({ archivedAt: new Date() }).where(eq(decisions.id, archived));
  assert.equal((await owner.patch(`/api/cards/${gone.id}`, { archived: true })).status, 200);

  // title: open first (newest activity first), then resolved; the private board's decision only for its member
  const titles = (r: { decisions: { title: string }[] }) => r.decisions.map((d) => d.title);
  assert.deepEqual(titles(await search(owner, ws, "refund")), ["Refund pricing for the launch", "Which refund window?", "Refund copy"]);
  assert.deepEqual(titles(await search(admin, ws, "refund")), ["Which refund window?", "Refund copy"]);
  // context, and the card id the decision was asked on
  assert.deepEqual(titles(await search(admin, ws, "retry")), ["Which refund window?"]);
  const byRef = (await search(admin, ws, k.ref)).decisions;
  assert.deepEqual(byRef.map((d: { id: string }) => d.id), [onCard]);
  assert.equal(byRef[0].ref, k.ref);
  assert.equal(byRef[0].board.id, open.id);
  assert.equal((await search(admin, ws, "copy")).decisions[0].id, resolved);
  assert.equal((await search(admin, ws, "copy")).decisions[0].status, "resolved");
  // ILIKE wildcards are literal
  assert.equal((await search(admin, ws, "%")).decisions.length, 0);
  await h.close();
});

test("empty search: up to 3 decisions waiting on you, unread first, then the longest waiting", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const { b: member, id: mid } = await join(h, owner, ws, "mo@example.test", "member");
  const bd = await newBoard(owner, ws, "Payments");
  const a = await decide(h, { ws, boardId: bd.id, to: user.id, title: "A", at: 50 });
  const b = await decide(h, { ws, boardId: bd.id, to: user.id, title: "B", at: 40 });
  const c = await decide(h, { ws, boardId: bd.id, to: user.id, title: "C", at: 30 });
  const d = await decide(h, { ws, boardId: bd.id, to: user.id, title: "D", at: 20 });
  await decide(h, { ws, boardId: bd.id, to: user.id, title: "Done", status: "resolved", at: 60 });
  await decide(h, { ws, boardId: bd.id, to: mid, title: "Not mine", at: 70 });
  assert.equal((await owner.post(`/api/decisions/${a}/read`, { read: true })).status, 200);
  const w = (await search(owner, ws, "")).waiting;
  assert.deepEqual(w.map((x: { id: string }) => x.id), [b, c, d]);
  assert.ok(w.every((x: { unread: boolean; waitingOnMe: boolean }) => x.unread && x.waitingOnMe));
  assert.equal((await owner.post(`/api/decisions/${b}/read`, { read: true })).status, 200);
  assert.deepEqual((await search(owner, ws, "")).waiting.map((x: { id: string }) => x.id), [c, d, a]);
  assert.deepEqual((await search(member, ws, "")).waiting.map((x: { title: string }) => x.title), ["Not mine"]);
  // typing replaces the empty state
  assert.deepEqual((await search(owner, ws, "zzz")).waiting, []);
  await h.close();
});

test("search finds agents the way the Agents directory shows them: guests only see agents on their boards", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const shared = await newBoard(owner, ws, "Website");
  const other = await newBoard(owner, ws, "Internal");
  const kw = await card(owner, shared.list, "Hero copy");
  await card(owner, other.list, "Hiring plan");
  const mk = async (name: string) => { const r = await owner.post(`/api/workspaces/${ws}/agents`, { name, client: "claude_code" }); assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json.agent.id as string; };
  const onSite = await mk("Claude Code · Web");
  await mk("Claude Code · Ops");
  assert.equal((await owner.put(`/api/cards/${kw.id}/agents/${onSite}`)).status, 200);
  const { b: member } = await join(h, owner, ws, "mo@example.test", "member");
  const { b: guest } = await join(h, owner, ws, "gus@example.test", "guest", shared.id);
  const names = (r: { agents: { name: string }[] }) => r.agents.map((a) => a.name).sort();
  assert.deepEqual(names(await search(member, ws, "claude")), ["Claude Code · Ops", "Claude Code · Web"]);
  assert.deepEqual(names(await search(guest, ws, "claude")), ["Claude Code · Web"]);
  const hit = (await search(member, ws, "ops")).agents[0];
  assert.equal(hit.clientLabel, "Claude Code");
  assert.equal(hit.picture, null);
  assert.deepEqual((await search(member, ws, "")).agents, []);
  await h.close();
});

test("home Get started: Add your first card also counts cards made by your own agents in this workspace", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const { b: member } = await join(h, owner, ws, "mo@example.test", "member");
  const bd = await newBoard(owner, ws, "Payments", { prefix: "PAY" });
  const firstCard = async (b: B) => (await b.get(`/api/workspaces/${ws}/home`)).json.started.firstCard as boolean;
  const agent = async (b: B, name: string) => (await b.post(`/api/workspaces/${ws}/agents`, { name, client: "claude_code" })).json.token as string;
  const make = async (token: string, title: string) => {
    const r = await h.app.request("/api/v1/cards", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ board_id: bd.prefix, title }) });
    assert.equal(r.status, 201, await r.text());
  };
  assert.equal(await firstCard(owner), false);
  assert.equal(await firstCard(member), false);
  await make(await agent(owner, "Claude Code · Ana"), "From Ana's agent");
  const [k] = await h.db.select({ createdBy: cards.createdBy }).from(cards).where(eq(cards.boardId, bd.id));
  assert.equal(k?.createdBy, null); // the card itself names no person
  assert.equal(await firstCard(owner), true, "a card made by your agent counts");
  assert.equal(await firstCard(member), false, "someone else's agent doesn't count");
  // only this workspace: the same person in another workspace starts again
  const other = await owner.post("/api/workspaces", { name: "Side project" });
  assert.equal(other.status, 201, JSON.stringify(other.json));
  assert.equal((await owner.get(`/api/workspaces/${other.json.workspace.id}/home`)).json.started.firstCard, false);
  await h.close();
});

test("home Get started: Connect an agent is done once an agent of yours in this workspace has connected", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const { b: member } = await join(h, owner, ws, "mo@example.test", "member");
  const started = async (b: B) => (await b.get(`/api/workspaces/${ws}/home`)).json.started;
  assert.equal((await started(member)).agent, false);
  const r = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const theirs = await member.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Mo", client: "claude_code" });
  // made but not signed in yet (pending) doesn't count
  assert.equal((await started(member)).agent, false);
  await h.db.update(agents).set({ status: "connected" }).where(eq(agents.id, r.json.agent.id));
  assert.equal((await started(owner)).agent, true);
  assert.equal((await started(member)).agent, false, "someone else's agent doesn't count");
  await h.db.update(agents).set({ status: "connected" }).where(eq(agents.id, theirs.json.agent.id));
  assert.equal((await started(member)).agent, true);
  await h.db.update(agents).set({ removedAt: new Date() }).where(eq(agents.id, theirs.json.agent.id));
  assert.equal((await started(member)).agent, false, "a removed agent doesn't count");
  await h.close();
});
