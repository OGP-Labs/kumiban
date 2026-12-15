// SPDX-License-Identifier: FSL-1.1-MIT
// 1.6.3: notification emails only for what the person hasn't attended to (opening a card reads its comment
// notifications, your own agent's comments never email, the comments-grouped subject counts and its body is capped),
// and the sync leftovers (one inbox subset, list_cards on a lost session board, the owner_session_id backfill).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { and, eq, sql } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentSessions, decisions, notifications } from "../src/server/db/schema.ts";
import { deliverPending } from "../src/server/notify/deliver.ts";
import { commentsGroupedEmail } from "../src/server/email/account.ts";
import type { CommentGroup } from "../src/server/email/account.ts";

const MIN = 60e3;
type B = ReturnType<typeof browser>;

function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return r.json() as Promise<{ result: { isError?: boolean; content: { text: string }[]; contents: { text: string }[] } }>;
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await rpc("tools/call", { name, arguments: args })).result;
    return { error: res.isError ? String(res.content[0]!.text) : null, out: res.isError ? null : JSON.parse(res.content[0]!.text) };
  };
  const ok = async (name: string, args: Record<string, unknown> = {}) => { const r = await call(name, args); assert.equal(r.error, null, `${name}: ${r.error}`); return r.out; };
  const unread = async () => JSON.parse((await rpc("resources/read", { uri: "kumiban://inbox" })).result.contents[0]!.text).unread as number;
  return { rpc, call, ok, unread, init: () => rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } }) };
}

async function join(h: H, owner: B, ws: string, email: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role: "member" })).status, 201);
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}

// Ana owns two cards on PAY; Marek is a member; Ana's agent said hello on PAY
async function world() {
  const h = await harness();
  const { b: ana, workspaceId: ws, user } = await setUp(h);
  const pay = (await ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", lists: ["To do", "Done"] })).json.board;
  const list = (await ana.get(`/api/boards/${pay.id}`)).json.lists[0].id;
  const card = async (title: string) => { const k = (await ana.post(`/api/lists/${list}/cards`, { title })).json.card; await ana.patch(`/api/cards/${k.id}`, { ownerId: user.id }); return k as { id: string; ref: string }; };
  const one = await card("Retry cap"), two = await card("Refund flow");
  const marek = await join(h, ana, ws, "marek@example.test");
  const a = (await ana.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Ana", client: "claude_code" })).json;
  const m = mcp(h, a.token);
  await m.init();
  await m.ok("hello", { repo: "acme/pay", branch: "main", board_id: "PAY" });
  const sweep = () => deliverPending({ db: h.db, env: h.env, mailer: h.mailer, slack: h.slack }, h.clock.now());
  const mails = () => h.mailer.sent.filter((x) => x.to === "ana@example.test" && /comment/.test(x.subject));
  return { h, ana, ws, user: user as { id: string }, pay, one, two, marek, m, token: a.token as string, agentId: a.agent.id as string, sweep, mails };
}

test("opening a card reads its comment notifications: read before the hours start, nothing is sent", async () => {
  const w = await world();
  const prefs = (await w.ana.get("/api/me/notifications")).json.prefs;
  const hour = new Date(w.h.clock.now()).getUTCHours();
  // active hours start two hours from now: everything is held
  assert.equal((await w.ana.put("/api/me/notifications", { ...prefs, activeFrom: (hour + 2) % 24, activeTo: (hour + 4) % 24 })).status, 200);
  for (const k of [w.one, w.two]) assert.equal((await w.marek.b.post(`/api/cards/${k.id}/comments`, { body: `A note on ${k.ref}` })).status, 201);
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  assert.equal(w.mails().length, 0, "held outside the hours");
  // Ana opens the first card in the app: its comment notification is read, the other card's isn't
  assert.equal((await w.ana.get(`/api/cards/${w.one.id}`)).status, 200);
  const rows = await w.h.db.select().from(notifications).where(and(eq(notifications.userId, w.user.id), eq(notifications.type, "comment")));
  assert.ok(rows.find((r) => r.cardId === w.one.id)!.readAt, "opened card: read");
  assert.equal(rows.find((r) => r.cardId === w.two.id)!.readAt, null, "other card: still unread");
  // the hours start (and Ana has been away 10 minutes): only the unread card's comment goes out
  w.h.clock.advance(2 * 3600e3 + 11 * MIN);
  await w.sweep();
  const sent = w.mails();
  assert.equal(sent.length, 1, sent.map((x) => x.subject).join(" | "));
  // 1.13.0 (SPEC §11i item 3): it waited, so it is the summary's one comment, on the unread card
  assert.equal(sent[0]!.subject, "While you were away: 1 comment");
  assert.match(sent[0]!.text, new RegExp(w.two.ref));
  assert.doesNotMatch(sent[0]!.text, new RegExp(w.one.ref));
  await w.h.close();
});

test("a comment by your own agent never emails you; the bell keeps it", async () => {
  const w = await world();
  await w.m.ok("add_comment", { card_id: w.one.ref, body: "Tests pass." });
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  assert.equal(w.mails().length, 0, w.mails().map((x) => x.subject).join(" | "));
  const [n] = await w.h.db.select().from(notifications).where(and(eq(notifications.userId, w.user.id), eq(notifications.type, "comment"), eq(notifications.cardId, w.one.id)));
  assert.ok(n, "the bell row is there");
  assert.equal(n!.readAt, null);
  assert.ok(n!.emailAt, "decided: skipped");
  // someone else's comment still emails
  assert.equal((await w.marek.b.post(`/api/cards/${w.two.id}/comments`, { body: "Looks good" })).status, 201);
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  assert.equal(w.mails().length, 1);
  await w.h.close();
});

test("comments-grouped: the subject counts items past 3, the body shows the newest 5 then a link", () => {
  const item = (i: number) => ({ actor: "Marek", initials: "MA", time: "09:00", text: `Comment ${i}`, url: "http://kb.test/c" });
  const group = (n: number, kind: "card" | "decision" = "card", comments = 1): CommentGroup => ({ ref: `PAY-${n}`, title: `Card ${n}`, kind, url: `http://kb.test/PAY-${n}`, items: Array.from({ length: comments }, (_, i) => item(i)) });
  const base = { workspace: "Northwind", unsubscribeUrl: "http://kb.test/unsub", moreUrl: "http://kb.test/w/northwind" };
  // 30 cards, 139 comments
  const many = Array.from({ length: 30 }, (_, i) => group(i + 1, "card", i < 19 ? 5 : 4));
  const e = commentsGroupedEmail("http://kb.test", "ana@example.test", { ...base, groups: many });
  assert.equal(e.subject, "139 new comments on 30 cards");
  assert.equal((e.text.match(/^PAY-\d+ · Card \d+$/gm) ?? []).length, 5, e.text);
  assert.match(e.text, /PAY-1 · Card 1/);
  assert.doesNotMatch(e.text, /PAY-6 · Card 6/);
  assert.match(e.text, /And 25 more cards in Northwind/);
  assert.match(e.html, /href="http:\/\/kb\.test\/w\/northwind"/);
  // three items or fewer: the ids, as before; no "more cards" line
  const few = commentsGroupedEmail("http://kb.test", "ana@example.test", { ...base, groups: [group(1), group(2), group(3)] });
  assert.equal(few.subject, "3 new comments on PAY-1, PAY-2 and PAY-3");
  assert.doesNotMatch(few.text, /more cards/);
  // cards and decisions together
  const mixed = commentsGroupedEmail("http://kb.test", "ana@example.test", { ...base, groups: [group(1), group(2), group(3), group(4, "decision")] });
  assert.equal(mixed.subject, "4 new comments on 3 cards and 1 decision");
  const minimal = commentsGroupedEmail("http://kb.test", "ana@example.test", { ...base, minimal: true, groups: many });
  assert.equal(minimal.subject, "139 new comments on 30 cards");
  assert.doesNotMatch(minimal.text, /Card 1/);
});

test("kumiban://inbox counts what a tool result's inbox would carry, for this session only", async () => {
  const w = await world();
  const ops = (await w.ana.post(`/api/workspaces/${w.ws}/boards`, { name: "Ops", prefix: "OPS", lists: ["To do", "Done"] })).json.board;
  assert.ok(ops);
  const other = mcp(w.h, w.token);
  await other.init();
  await other.ok("hello", { repo: "acme/ops", branch: "main", board_id: "OPS" });
  const q = await w.m.ok("ask_person", { card_id: w.one.ref, question: "Cap at 3?", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
  assert.equal((await w.ana.post(`/api/decisions/${q.decision_id}/answer`, { option: "A" })).status, 200);
  // the answered decision waits for the PAY session (its inbox carries it), not the OPS one
  assert.equal(await w.m.unread(), 1);
  assert.equal(await other.unread(), 0);
  const r = await w.m.ok("list_my_cards", {});
  assert.deepEqual(r.inbox.decisions.map((d: { decision_id: string }) => d.decision_id), [q.decision_id]);
  // reading the resource took nothing
  assert.equal(await w.m.unread(), 1);
  await w.h.close();
});

test("list_cards on a session board the agent no longer sees: not visible, not 'board_id is required'", async () => {
  const w = await world();
  const ops = (await w.ana.post(`/api/workspaces/${w.ws}/boards`, { name: "Ops", prefix: "OPS", lists: ["To do", "Done"] })).json.board;
  assert.equal((await w.m.call("list_cards")).error, null);
  assert.equal((await w.ana.patch(`/api/agents/${w.agentId}`, { boardScope: [ops.id] })).status, 200);
  const r = await w.m.call("list_cards");
  assert.match(r.error ?? "", /This session's board not found or not visible/);
  assert.doesNotMatch(r.error ?? "", /board_id is required/);
  await w.h.close();
});

test("migration 0041: owner_session_id backfilled from handled_by, only for a session that exists", async () => {
  const w = await world();
  const [s] = await w.h.db.select().from(agentSessions).where(eq(agentSessions.agentId, w.agentId));
  const q1 = await w.m.ok("ask_person", { card_id: w.one.ref, question: "One?", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
  const q2 = await w.m.ok("ask_person", { card_id: w.two.ref, question: "Two?", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
  const at = new Date(w.h.clock.now()).toISOString();
  await w.h.db.update(decisions).set({ ownerSessionId: null, handledBy: { session_id: s!.id, repo: "acme/pay", branch: "main", at } }).where(eq(decisions.id, q1.decision_id));
  await w.h.db.update(decisions).set({ ownerSessionId: null, handledBy: { session_id: "00000000-0000-4000-8000-000000000000", repo: null, branch: null, at } }).where(eq(decisions.id, q2.decision_id));
  const file = fs.readFileSync(new URL("../drizzle/0041_release_1_6_3.sql", import.meta.url), "utf8");
  const step = file.split("--> statement-breakpoint").map((x) => x.trim()).find((x) => x.includes('UPDATE "decisions"'))!;
  await w.h.db.execute(sql.raw(step.split("\n").filter((l) => !l.startsWith("--")).join("\n")));
  const rows = await w.h.db.select().from(decisions);
  assert.equal(rows.find((d) => d.id === q1.decision_id)!.ownerSessionId, s!.id);
  assert.equal(rows.find((d) => d.id === q2.decision_id)!.ownerSessionId, null, "no such session: left agent-wide");
  await w.h.close();
});
