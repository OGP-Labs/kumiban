// SPDX-License-Identifier: FSL-1.1-MIT
// Board proposals: propose_board and its rules, the owner's Create board / Edit first / Decline,
// expiry and closing, the Free limit at approval, outcomes for the agent (get_decision, read_messages, REST), the
// chat card, the bell, and the email and Slack payloads. No network: everything runs in-process.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, boards, decisions, dmMessages, workspaceMembers, workspaces } from "../src/server/db/schema.ts";
import { sweepProposals } from "../src/server/proposals.ts";
import { boardProposalPost } from "../src/server/notify/slack.ts";
import { boardProposedEmail } from "../src/server/email/notifications.ts";
import { deliverPending } from "../src/server/notify/deliver.ts";

const DAY = 86400e3;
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
async function join(h: H, owner: B, ws: string, email: string, role: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role })).status, 201);
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
async function world(over: Parameters<typeof harness>[0] = {}) {
  const h = await harness(over);
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await m.call("hello", { repo: "northwind/api", branch: "main" });
  return { h, owner, ws, user, m, agentId: a.json.agent.id as string, token: a.json.token as string };
}
type W = Awaited<ReturnType<typeof world>>;
const propose = (w: W, args: Record<string, unknown> = {}) => w.m.call("propose_board", { name: "Northwind API", reason: "No board is linked to northwind/api yet.", ...args });
const card = async (w: W, b: B = w.owner) => {
  const r = await b.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`);
  return (r.json.messages as { body: string; sender: string; proposal?: Record<string, unknown> }[]);
};

test("propose_board: defaults, pending at once, the card in the owner's chat, the bell, not in Decisions", async () => {
  const w = await world();
  const init = await mcp(w.h, w.token).rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  assert.match(init.json.result.instructions, /If no board is linked to this repo, propose one with propose_board; don’t ask the person to create it\./);
  const names = (await w.m.rpc("tools/list")).json.result.tools.map((t: { name: string }) => t.name);
  assert.ok(names.includes("propose_board"));
  const hi = await w.m.call("hello", { repo: "northwind/api", branch: "main" });
  assert.match(JSON.stringify(hi.out), /propose_board/);

  const r = await propose(w);
  assert.equal(r.error, null);
  assert.equal(r.out.status, "pending");
  assert.match(r.out.proposal_id, /^[0-9a-f-]{36}$/);
  const [dec] = await w.h.db.select().from(decisions).where(eq(decisions.id, r.out.proposal_id));
  assert.equal(dec!.kind, "board");
  assert.equal(dec!.boardId, null);
  assert.equal(dec!.toId, w.user.id);
  assert.deepEqual(dec!.proposal, { name: "Northwind API", prefix: "NA", lists: ["Backlog", "To do", "In progress", "Review", "Done"], repo: "northwind/api", reason: "No board is linked to northwind/api yet." });

  // the card is in the chat (unread), only for the owner
  const msgs = await card(w);
  const p = msgs.find((x) => x.proposal)!;
  assert.equal(p.proposal!.status, "pending");
  assert.equal(p.proposal!.name, "Northwind API");
  const list = (await w.owner.get(`/api/workspaces/${w.ws}/chat`)).json;
  assert.ok(list.unread >= 1);
  // the bell: "<agent> proposes a new board: <name>", which opens the chat
  const bell = (await w.owner.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications as { type: string; text: string; proposal?: boolean; agentId: string }[];
  const n = bell.find((x) => x.proposal)!;
  assert.equal(n.type, "ask");
  assert.equal(n.text, "Claude Code · Ana proposes a new board: Northwind API");
  assert.equal(n.agentId, w.agentId);
  // never in Decisions views or counts
  assert.deepEqual((await w.owner.get(`/api/workspaces/${w.ws}/decisions/summary`)).json, { waiting: 0, new: 0 });
  const g = await w.m.call("get_decision", { decision_id: r.out.proposal_id });
  assert.equal(g.out.status, "pending");
  assert.equal(g.out.proposal_id, r.out.proposal_id);
});

test("propose_board rules: input, one pending per agent, repo already linked, Guest owner, boards turned off", async () => {
  const w = await world();
  assert.match((await w.m.call("propose_board", { name: "" })).error!, /name/);
  assert.match((await w.m.call("propose_board", { name: "X", prefix: "TOO-LONG" })).error!, /prefix/);
  assert.match((await w.m.call("propose_board", { name: "X", lists: Array.from({ length: 11 }, (_, i) => `L${i}`) })).error!, /lists/);
  const first = await propose(w, { prefix: "api", lists: ["Backlog", "Doing", "Done"] });
  assert.equal(first.out.status, "pending");
  const again = await propose(w, { name: "Another" });
  assert.match(again.error!, /conflict/);
  assert.ok(again.error!.includes(first.out.proposal_id));
  // REST: the same conflict carries proposal_id
  const auth = { authorization: `Bearer ${w.token}`, "content-type": "application/json" };
  const rc = await w.h.app.request("/api/v1/board-proposals", { method: "POST", headers: auth, body: JSON.stringify({ name: "Another" }) });
  assert.equal(rc.status, 409);
  assert.equal((await rc.json()).error.proposal_id, first.out.proposal_id);
  const rg = await w.h.app.request(`/api/v1/board-proposals/${first.out.proposal_id}`, { headers: auth });
  assert.equal((await rg.json()).status, "pending");

  // a repository already linked to a board the agent can see: exists, nothing proposed
  const w2 = await world();
  const b = await w2.owner.post(`/api/workspaces/${w2.ws}/boards`, { name: "API" });
  assert.equal((await w2.owner.patch(`/api/boards/${b.json.board.id}`, { repo: "northwind/api" })).status, 200);
  const ex = await propose(w2);
  assert.deepEqual([ex.out.status, ex.out.board_id], ["exists", b.json.board.id]);
  assert.equal((await w2.h.db.select().from(decisions).where(eq(decisions.kind, "board"))).length, 0);

  // a Guest's agent: forbidden (set in the database: becoming a Guest through the API also revokes the agent's token)
  const w3 = await world();
  const g = await join(w3.h, w3.owner, w3.ws, "gus@example.test", "member");
  const ga = await g.b.post(`/api/workspaces/${w3.ws}/agents`, { name: "Cursor · Gus", client: "cursor" });
  assert.equal(ga.status, 201);
  await w3.h.db.update(workspaceMembers).set({ role: "guest" }).where(and(eq(workspaceMembers.workspaceId, w3.ws), eq(workspaceMembers.userId, g.id)));
  const gm = mcp(w3.h, ga.json.token);
  await gm.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  assert.match((await gm.call("propose_board", { name: "Gus board" })).error!, /can't create boards here/);

  // boards turned off (Decisions-first): forbidden too
  await w3.h.db.update(workspaces).set({ decisionsOnly: true }).where(eq(workspaces.id, w3.ws));
  assert.match((await propose(w3)).error!, /can't create boards here/);
});

test("Create board: the owner creates it, the repo is linked, the agent's scope gets it, activity and outcome", async () => {
  const w = await world();
  const other = await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Other" });
  assert.equal((await w.owner.patch(`/api/agents/${w.agentId}`, { boardScope: [other.json.board.id] })).status, 200);
  const r = await propose(w, { prefix: "API", lists: ["Backlog", "In progress", "Done"] });
  const id = r.out.proposal_id as string;
  // only the owner answers: another member (even an admin) gets 404
  const admin = await join(w.h, w.owner, w.ws, "ada@example.test", "admin");
  assert.equal((await admin.b.post(`/api/proposals/${id}/create`, {})).status, 404);
  assert.equal((await admin.b.post(`/api/proposals/${id}/decline`, {})).status, 404);
  assert.ok(!(await card(w, admin.b).catch(() => [])).some((x) => x.proposal));

  const c = await w.owner.post(`/api/proposals/${id}/create`, {});
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const boardId = c.json.board.id as string;
  const [b] = await w.h.db.select().from(boards).where(eq(boards.id, boardId));
  assert.deepEqual([b!.name, b!.prefix, b!.repo, b!.createdBy, b!.visibility], ["Northwind API", "API", "northwind/api", w.user.id, "workspace"]);
  const full = (await w.owner.get(`/api/boards/${boardId}`)).json;
  assert.deepEqual(full.lists.map((l: { name: string }) => l.name), ["Backlog", "In progress", "Done"]);
  const scope = (await w.owner.get(`/api/agents/${w.agentId}`)).json.agent.boardScope as string[];
  assert.ok(scope.includes(boardId) && scope.includes(other.json.board.id));
  const [ev] = await w.h.db.select().from(activityEvents).where(eq(activityEvents.boardId, boardId));
  assert.equal(ev!.type, "board_created");
  assert.equal((ev!.payload as { fromProposal?: string }).fromProposal, "Claude Code · Ana");

  const g = await w.m.call("get_decision", { decision_id: id, wait_seconds: 1 });
  assert.deepEqual([g.out.status, g.out.answer, g.out.board_id, g.out.prefix, g.out.edited], ["resolved", "created", boardId, "API", false]);
  const msgs = await card(w);
  assert.ok(msgs.some((x) => x.sender === "system" && x.body === "Claude Code · Ana was told: Northwind API is ready. It carries on there."));
  assert.equal(msgs.find((x) => x.proposal)!.proposal!.status, "created");
  const rm = await w.m.call("read_messages", {});
  assert.equal(rm.out.board_proposals?.[0]?.answer, "created");
  // 1.22.2: a first read (no since) four days later no longer lists it; an explicit since still does
  w.h.clock.advance(4 * 86_400_000);
  assert.equal((await w.m.call("read_messages", {})).out.board_proposals, undefined);
  assert.equal((await w.m.call("read_messages", { since: 1 })).out.board_proposals?.[0]?.answer, "created");
  // answered once
  assert.equal((await w.owner.post(`/api/proposals/${id}/create`, {})).status, 409);
  assert.equal((await w.owner.post(`/api/proposals/${id}/decline`, {})).status, 409);
  // the agent can now work there
  const hi = await w.m.call("hello", { repo: "northwind/api", branch: "main" });
  assert.equal(hi.error, null);
  assert.equal(hi.out.board?.id, "API");
});

test("Edit first, then Create board: edited fields, private visibility, edited: true", async () => {
  const w = await world();
  const id = (await propose(w)).out.proposal_id as string;
  assert.equal((await w.owner.post(`/api/proposals/${id}/create`, { name: " ", lists: ["A"] })).status, 400);
  assert.equal((await w.owner.post(`/api/proposals/${id}/create`, { lists: ["  "] })).status, 400);
  const c = await w.owner.post(`/api/proposals/${id}/create`, { name: "API platform", prefix: "plat", lists: ["Next", "Now", "Shipped"], visibility: "private", repo: "" });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const [b] = await w.h.db.select().from(boards).where(eq(boards.id, c.json.board.id));
  assert.deepEqual([b!.name, b!.prefix, b!.repo, b!.visibility], ["API platform", "PLAT", null, "private"]);
  assert.equal(c.json.proposal.edited, true);
  const g = await w.m.call("get_decision", { decision_id: id });
  assert.deepEqual([g.out.answer, g.out.prefix, g.out.edited], ["created", "PLAT", true]);
});

test("Decline with and without a reason; expiry after 7 days; a new proposal afterwards", async () => {
  const w = await world();
  const id = (await propose(w)).out.proposal_id as string;
  const d = await w.owner.post(`/api/proposals/${id}/decline`, { note: "Use the Payments v2 board" });
  assert.equal(d.status, 200);
  const g = await w.m.call("get_decision", { decision_id: id });
  assert.deepEqual([g.out.status, g.out.answer, g.out.note], ["resolved", "declined", "Use the Payments v2 board"]);
  assert.ok((await card(w)).some((x) => x.body === "Claude Code · Ana was told: declined with your reason"));

  const id2 = (await propose(w, { name: "Second" })).out.proposal_id as string;
  assert.equal((await w.owner.post(`/api/proposals/${id2}/decline`, {})).status, 200);
  const g2 = await w.m.call("get_decision", { decision_id: id2 });
  assert.equal(g2.out.answer, "declined");
  assert.equal(g2.out.note, undefined);
  assert.ok((await card(w)).some((x) => x.body === "Claude Code · Ana was told: declined"));

  // expiry: 7 days without an answer (the job, or lazily on get_decision)
  const id3 = (await propose(w, { name: "Third" })).out.proposal_id as string;
  w.h.clock.advance(6 * DAY);
  assert.deepEqual(await sweepProposals({ db: w.h.db }, w.h.clock.now()), { expired: 0, closed: 0 });
  w.h.clock.advance(DAY + 1000);
  assert.equal((await w.m.call("get_decision", { decision_id: id3 })).out.status, "expired");
  assert.ok((await card(w)).some((x) => x.body === "Claude Code · Ana was told: the proposal expired"));
  assert.equal((await w.owner.post(`/api/proposals/${id3}/create`, {})).status, 409);
  // and the agent can propose again
  assert.equal((await propose(w, { name: "Fourth" })).out.status, "pending");
});

test("the Free board limit is checked when the person approves, not when the agent proposes", async () => {
  const w = await world({ billingEnabled: true });
  const have = (await w.h.db.select().from(boards).where(eq(boards.workspaceId, w.ws))).length;
  for (let i = have; i < 3; i++) assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: `Board ${i + 1}` })).status, 201);
  const r = await propose(w);
  assert.equal(r.out.status, "pending", "proposing is never blocked by the plan");
  const c = await w.owner.post(`/api/proposals/${r.out.proposal_id}/create`, {});
  assert.equal(c.status, 409);
  assert.equal(c.json.error.code, "plan_limit");
  assert.match(c.json.error.message, /Free plan, which has 3 boards/);
  const p = (await card(w)).find((x) => x.proposal)!.proposal!;
  assert.deepEqual([p.status, p.limit], ["pending", true]);
  // upgraded: it can be created
  await w.h.db.update(workspaces).set({ plan: "pro" }).where(eq(workspaces.id, w.ws));
  assert.equal((await w.owner.post(`/api/proposals/${r.out.proposal_id}/create`, {})).status, 201);
});

test("closed when the owner becomes a Guest", async () => {
  const w = await world();
  const lena = await join(w.h, w.owner, w.ws, "lena@example.test", "member");
  const a = await lena.b.post(`/api/workspaces/${w.ws}/agents`, { name: "Claude Code · Lena", client: "claude_code" });
  const m = mcp(w.h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const id = (await m.call("propose_board", { name: "Lena board", repo: "northwind/lena" })).out.proposal_id as string;
  assert.equal((await w.owner.patch(`/api/workspaces/${w.ws}/members/${lena.id}`, { role: "guest" })).status, 200);
  const [dec] = await w.h.db.select().from(decisions).where(eq(decisions.id, id));
  assert.equal(dec!.status, "closed");
  assert.equal(dec!.toId, lena.id, "never handed over");
  assert.equal((await lena.b.post(`/api/proposals/${id}/create`, {})).status, 404);
  // another agent can't read it
  assert.match((await w.m.call("get_decision", { decision_id: id })).error!, /not found/);

  // the sweep (job) closes it too when the owner can no longer create boards; the agent is told in the chat
  const own = (await propose(w)).out.proposal_id as string;
  await w.h.db.update(workspaces).set({ decisionsOnly: true }).where(eq(workspaces.id, w.ws));
  assert.deepEqual(await sweepProposals({ db: w.h.db }, w.h.clock.now()), { expired: 0, closed: 1 });
  assert.equal((await w.m.call("get_decision", { decision_id: own })).out.status, "closed");
  const told = await w.h.db.select().from(dmMessages).where(and(eq(dmMessages.userId, w.user.id), eq(dmMessages.sender, "system")));
  assert.ok(told.some((x) => x.body === "Claude Code · Ana was told: the proposal closed"));
});

test("email board-proposed and Slack board-proposal: the design shapes, minimal shows no content", async () => {
  const shape = (m: { blocks: Record<string, unknown>[] }) => m.blocks.map((b) => [b.type, ...((b.elements as { type: string; action_id?: string }[] | undefined) ?? []).map((e) => e.action_id ?? e.type)].join(":"));
  const design = JSON.parse(fs.readFileSync(new URL("../design/slack/board-proposal.json", import.meta.url), "utf8"));
  const minimal = JSON.parse(fs.readFileSync(new URL("../design/slack/minimal.json", import.meta.url), "utf8"));
  const m = { agent: "Claude Code · Marek", name: "Northwind API", prefix: "API", reason: "No board is linked to northwind/api yet. I’d like one to track the rate-limit work.", lists: ["Backlog", "In progress", "Review", "Done"], repo: "northwind/api", expires: "Dec 17", url: "http://kumiban.test/app/chat/cc", workspace: "Northwind" };
  const full = boardProposalPost(m);
  assert.deepEqual(shape(full), shape(design));
  assert.equal(full.text, design.text);
  assert.deepEqual(full.blocks.map((b) => JSON.stringify(b).replace("http://kumiban.test", "%APP_URL%")), design.blocks.map((b: unknown) => JSON.stringify(b)));
  assert.deepEqual(shape(boardProposalPost({ ...m, reason: null })), shape(design).filter((_, i) => i !== 1));
  const min = boardProposalPost({ ...m, minimal: true });
  const md = minimal.messages["board-proposal"] as { text: string; blocks: Record<string, unknown>[] };
  assert.deepEqual(shape(min), shape(md));
  assert.equal(min.text, md.text);
  assert.ok(!JSON.stringify(min).includes("Northwind API") && !JSON.stringify(min).includes("rate-limit"));

  const c = { appUrl: "http://kumiban.test", to: "ana@example.test", workspace: "Northwind", unsubscribeUrl: "http://kumiban.test/u/test-token" };
  const d = { agent: "Claude Code · Ana", initials: "CC", name: "Northwind <API>", prefix: "API", lists: ["Backlog", "Done"], repo: "northwind/api", reason: "No board yet.", chatUrl: "http://kumiban.test/app/chat/a1", time: "just now", expires: "Dec 17" };
  const e = boardProposedEmail(c, d);
  assert.ok(e.html.includes("Northwind &lt;API&gt;") && !e.html.includes("<API>"), "escaped");
  assert.ok(e.html.includes("API-1, API-2…") && e.html.includes("http://kumiban.test/app/chat/a1"));
  const em = boardProposedEmail({ ...c, minimal: true }, d);
  assert.ok(!em.html.includes("Northwind &lt;API&gt;") && !em.text.includes("No board yet."));
});

test("delivery: the email waits like decision-waiting and links to the chat; answered proposals send nothing", async () => {
  const w = await world();
  const deps = { db: w.h.db, env: w.h.env, mailer: w.h.mailer };
  await propose(w);
  await deliverPending(deps, w.h.clock.now());
  const mails = () => w.h.mailer.sent.filter((x) => x.to === "ana@example.test" && /board/i.test(x.subject));
  assert.equal(mails().length, 0, "the owner is in the app");
  w.h.clock.advance(11 * 60e3);
  await deliverPending(deps, w.h.clock.now());
  assert.equal(mails().length, 1);
  assert.match(mails()[0]!.text, /http:\/\/kumiban\.test\/w\/[a-z0-9-]+\/chat\/claude-code-ana\b/);

  const w2 = await world();
  const id = (await propose(w2)).out.proposal_id as string;
  assert.equal((await w2.owner.post(`/api/proposals/${id}/decline`, {})).status, 200);
  w2.h.clock.advance(11 * 60e3);
  await deliverPending({ db: w2.h.db, env: w2.h.env, mailer: w2.h.mailer }, w2.h.clock.now());
  assert.equal(w2.h.mailer.sent.filter((x) => /board/i.test(x.subject)).length, 0);
});

test("delivery: minimal email content on for the workspace makes the proposal email short", async () => {
  const w = await world();
  await w.h.db.update(workspaces).set({ minimalEmail: true }).where(eq(workspaces.id, w.ws));
  await propose(w);
  w.h.clock.advance(11 * 60e3);
  await deliverPending({ db: w.h.db, env: w.h.env, mailer: w.h.mailer }, w.h.clock.now());
  const sent = w.h.mailer.sent.filter((x) => x.to === "ana@example.test" && /board/i.test(x.subject));
  assert.equal(sent.length, 1);
  for (const part of [sent[0]!.subject, sent[0]!.html, sent[0]!.text]) assert.ok(!part.includes("Northwind API") && !part.includes("No board is linked"), "no name or reason");
  assert.match(sent[0]!.text, /http:\/\/kumiban\.test\/w\/[a-z0-9-]+\/chat\/claude-code-ana\b/);
});

test("Create board (1.3.0 review): a repository already linked, even to a deleted board, is a clean 409, never a 500", async () => {
  const w = await world();
  const r = await propose(w, { prefix: "API" });
  const id = r.out.proposal_id as string;
  // a board in the bin still holds the repository (the unique index covers deleted boards)
  const old = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Old API" })).json.board;
  await w.h.db.update(boards).set({ repo: "northwind/api", deletedAt: new Date() }).where(eq(boards.id, old.id));
  const c = await w.owner.post(`/api/proposals/${id}/create`, {});
  assert.equal(c.status, 409, JSON.stringify(c.json));
  assert.equal(c.json.error.code, "repo_taken");
  assert.equal(c.json.error.message, "northwind/api is already linked to a deleted board. One repository belongs to one board.");
  // a live board: its name
  await w.h.db.update(boards).set({ deletedAt: null }).where(eq(boards.id, old.id));
  const c2 = await w.owner.post(`/api/proposals/${id}/create`, {});
  assert.equal(c2.status, 409);
  assert.equal(c2.json.error.message, "northwind/api is already linked to Old API. One repository belongs to one board.");
  // the proposal is still open: Edit first without the repository creates it
  const c3 = await w.owner.post(`/api/proposals/${id}/create`, { repo: "" });
  assert.equal(c3.status, 201, JSON.stringify(c3.json));
  await w.h.close();
});
