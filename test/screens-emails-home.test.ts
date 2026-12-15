// SPDX-License-Identifier: FSL-1.1-MIT
// SPEC §11b, design/emails README: the new emails and their triggers, invite reminder, private boards keep a
// member (Leave), moved cards' old ids, the slow-reply busy state and reply_progress, Home tile stats, the offline page.
import { finishRemovals } from "../src/server/removals.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import * as mails from "../src/server/email/account.ts";
import { sendInviteReminders } from "../src/server/routes/workspaces.ts";
import { deliverPending } from "../src/server/notify/deliver.ts";

type B = ReturnType<typeof browser>;
const MIN = 60e3, DAY = 86400e3;
const to = (h: H, email: string) => h.mailer.sent.filter((m) => m.to === email);
const subjects = (h: H, email: string) => to(h, email).map((m) => m.subject);
async function join(h: H, owner: B, ws: string, email: string, role: string, extra: Record<string, unknown> = {}) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: "Marek Example", password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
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
async function board(b: B, ws: string, name: string, prefix: string, visibility = "workspace") {
  const r = await b.post(`/api/workspaces/${ws}/boards`, { name, prefix, visibility });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const full = (await b.get(`/api/boards/${r.json.board.id}`)).json;
  return { id: r.json.board.id as string, lists: full.lists as { id: string }[] };
}

test("every designed email renders: escaped values, no placeholders left, subject and plain text", () => {
  const app = "https://kb.example.test", at = new Date("2026-12-09T10:00:00Z"), evil = "<b>Eve</b> & co";
  const bill = { workspace: evil, card: "Visa ending 4242", amount: "$30.00", date: at, people: 3, price: "$10", period: "monthly" as const };
  const all = [
    mails.welcomeEmail(app, "a@example.test", evil), mails.passwordChangedEmail(app, "a@example.test", at),
    mails.emailChangeConfirmEmail(app, "new@example.test", "tok", { name: evil, from: "a@example.test" }), mails.emailChangedEmail(app, "a@example.test", "new@example.test"),
    mails.accountDeletedEmail(app, "a@example.test", { workspaces: [evil], agents: 2, at }),
    mails.guestInviteEmail(app, "g@example.test", "tok", { inviter: evil, workspace: evil, board: evil }),
    mails.guestBoardAddedEmail(app, "g@example.test", { by: evil, workspace: evil, board: evil, boardId: "b1", boards: [evil, "Two"] }),
    mails.inviteAcceptedEmail(app, "a@example.test", { name: evil, email: "l@example.test", workspace: evil, role: "member" }),
    mails.inviteReminderEmail(app, "l@example.test", "tok", { inviter: evil, workspace: evil, sentAt: at, expiresAt: new Date(at.getTime() + 4 * DAY), now: new Date(at.getTime() + 3 * DAY) }),
    mails.roleChangedEmail(app, "l@example.test", { by: evil, workspace: evil, role: "admin" }), mails.roleChangedEmail(app, "l@example.test", { by: evil, workspace: evil, role: "guest" }),
    mails.ownershipTransferredEmail(app, "l@example.test", { by: evil, workspace: evil, youAreOwner: true, newOwner: "Lena" }), mails.ownershipTransferredEmail(app, "a@example.test", { by: evil, workspace: evil, youAreOwner: false, newOwner: "Lena" }),
    mails.removedFromWorkspaceEmail(app, "l@example.test", { by: evil, workspace: evil, at }), mails.workspaceDeletedEmail(app, "l@example.test", { by: evil, workspace: evil, at }),
    mails.importFinishedEmail(app, "a@example.test", { ok: true, boards: [evil], total: 1, counts: { cards: 4, comments: 2 }, skipped: ["2 custom fields moved"], workspace: evil }),
    mails.importFinishedEmail(app, "a@example.test", { ok: false, boards: [], total: 2, counts: {}, skipped: [], workspace: evil }),
    mails.agentConnectedEmail(app, "a@example.test", { agent: evil, workspace: evil, boards: 4, allBoards: true, at, can: ["create cards", "comment"] }),
    mails.agentRemovedEmail(app, "a@example.test", { agent: evil, workspace: evil, by: evil }),
    mails.commentEmail(app, "a@example.test", { workspace: evil, unsubscribeUrl: `${app}/unsubscribe/x`, ref: "PAY-1", title: evil, board: evil, kind: "card", itemUrl: `${app}/card/1`, items: [{ actor: evil, initials: "EV", time: "10:41", text: evil, url: `${app}/card/1?comment=2` }] }),
    mails.chatReplyEmail(app, "a@example.test", { workspace: evil, unsubscribeUrl: `${app}/unsubscribe/x`, agent: evil, initials: "CC", time: "11:02", text: evil, from: "northwind/payments · main", url: `${app}/app/chat`, more: 1 }),
    mails.proStartedEmail(app, "a@example.test", { ...bill, next: at, name: "Ana" }), mails.receiptEmail(app, "a@example.test", { ...bill, number: "INV-1", lines: [["Pro · monthly", "3 × $10"]] }),
    mails.renewalUpcomingEmail(app, "a@example.test", bill), mails.switchedYearlyEmail(app, "a@example.test", { ...bill, credit: "$12.00", renews: at, full: "$300.00" }),
    mails.switchMonthlyScheduledEmail(app, "a@example.test", bill), mails.proCanceledEmail(app, "a@example.test", { workspace: evil, by: evil, ends: at, keep: ["A", "B", "C"], readOnly: 2 }),
    mails.downgradedFreeEmail(app, "a@example.test", { workspace: evil, ended: at, editable: ["A"], readOnly: ["B"], unpaid: true }), mails.paymentFailedEmail(app, "a@example.test", { ...bill, reason: "insufficient funds", by: at }),
    mails.paymentFinalNoticeEmail(app, "a@example.test", { workspace: evil, amount: "$30.00", by: at, readOnly: 2 }), mails.cardExpiringEmail(app, "a@example.test", { workspace: evil, card: "Visa ending 4242", month: "December 2026", next: at }),
    mails.cardLimitEmail(app, "a@example.test", { workspace: evil }),
  ];
  for (const m of all) {
    assert.ok(m.subject.length > 5 && m.text.length > 20, m.subject);
    assert.ok(!m.html.includes("%APP_URL%") && !m.text.includes("%APP_URL%") && !m.html.includes("%UNSUBSCRIBE_URL%"), m.subject);
    assert.ok(!m.html.includes("<b>Eve</b>"), `unescaped value in ${m.subject}`);
    assert.ok(m.html.includes("kb.example.test"), m.subject);
  }
  const notify = all.filter((m) => m.headers?.["List-Unsubscribe"]);
  assert.equal(notify.length, 2, "only comment and chat-reply carry unsubscribe headers");
  assert.match(all[10]!.subject, /now a guest/);
});

test("account emails: welcome once after verifying, password changed, email change confirm and changed", async () => {
  const h = await harness();
  const { b } = await setUp(h);
  const s = browser(h);
  assert.equal((await s.post("/api/auth/signup", { name: "Lena Fischer", email: "lena@example.test", password: "a long passphrase" })).status, 201);
  const tok = linkToken(h, "lena@example.test", "verify");
  assert.equal((await s.post("/api/auth/verify", { token: tok })).status, 200);
  assert.deepEqual(subjects(h, "lena@example.test").filter((x) => x === "Welcome to Kumiban"), ["Welcome to Kumiban"]);
  assert.notEqual((await s.post("/api/auth/verify", { token: tok })).status, 200);
  assert.equal(subjects(h, "lena@example.test").filter((x) => x === "Welcome to Kumiban").length, 1, "once");

  assert.equal((await b.post("/api/me/password", { current: "a long passphrase", password: "another long passphrase" })).status, 200);
  assert.ok(subjects(h, "ana@example.test").includes("Your Kumiban password was changed"));

  const ch = await b.post("/api/me/email", { email: "ana.ruiz@example.test", password: "another long passphrase" });
  assert.equal(ch.status, 200, JSON.stringify(ch.json));
  assert.equal(h.mailer.last("ana.ruiz@example.test")?.subject, "Confirm your new email for Kumiban");
  assert.equal((await b.post("/api/auth/verify", { token: linkToken(h, "ana.ruiz@example.test", "verify") })).status, 200);
  const old = h.mailer.last("ana@example.test");
  assert.equal(old?.subject, "Your Kumiban email was changed");
  assert.match(old?.text ?? "", /ana\.ruiz@example\.test/);
});

test("workspace emails: guest invite, invite accepted, role changed, ownership, removed, workspace deleted", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = await board(owner, ws, "Payments v2", "PAY");
  const g = await owner.post(`/api/workspaces/${ws}/invitations`, { email: "guest@example.test", role: "guest", boardId: pay.id });
  assert.equal(g.status, 201);
  assert.equal(h.mailer.last("guest@example.test")?.subject, "Ana Ruiz shared Payments v2 with you on Kumiban");
  const lena = await join(h, owner, ws, "lena@example.test", "member");
  assert.deepEqual(subjects(h, "ana@example.test").filter((x) => /joined/.test(x)), ["Marek Example joined Northwind"]);
  assert.equal((await owner.patch(`/api/workspaces/${ws}/members/${lena.id}`, { role: "admin" })).status, 200);
  assert.equal(h.mailer.last("lena@example.test")?.subject, "You’re now an admin of Northwind");
  assert.equal((await owner.post(`/api/workspaces/${ws}/transfer`, { userId: lena.id })).status, 200);
  assert.equal(h.mailer.last("lena@example.test")?.subject, "You’re now the owner of Northwind");
  assert.match(h.mailer.last("ana@example.test")?.subject ?? "", / is now the owner of Northwind$/);
  const tom = await join(h, lena.b, ws, "tom@example.test", "member");
  assert.equal((await lena.b.del(`/api/workspaces/${ws}/members/${tom.id}`)).status, 200);
  h.clock.advance(11e3); await finishRemovals({ db: h.db, env: h.env, mailer: h.mailer, now: h.clock.now }, h.clock.now()); // emails wait for the undo window
  assert.equal(h.mailer.last("tom@example.test")?.subject, "You were removed from Northwind");
  // leaving on your own sends nothing
  assert.equal((await owner.post("/api/workspaces", { name: "Side" })).status, 201); // not your last workspace (SPEC §7)
  const before = h.mailer.sent.length;
  assert.equal((await owner.del(`/api/workspaces/${ws}/members/${(await owner.get("/api/me")).json.user.id}`)).status, 200);
  assert.equal(h.mailer.sent.length, before);
  assert.equal((await lena.b.del(`/api/workspaces/${ws}`, { confirm: "Northwind" })).status, 200);
  assert.equal(h.mailer.last("lena@example.test")?.subject, "Northwind was deleted");
});

test("invite-reminder: one email 3 days after, with its own working link; never twice", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email: "lena@example.test", role: "member" })).status, 201);
  const first = linkToken(h, "lena@example.test", "invite");
  const d = { db: h.db, mailer: h.mailer, env: h.env };
  assert.deepEqual(await sendInviteReminders(d, h.clock.now()), { inviteReminders: 0 });
  h.clock.advance(3 * DAY + MIN);
  assert.deepEqual(await sendInviteReminders(d, h.clock.now()), { inviteReminders: 1 });
  assert.deepEqual(await sendInviteReminders(d, h.clock.now()), { inviteReminders: 0 });
  const r = h.mailer.last("lena@example.test");
  assert.equal(r?.subject, "Reminder: Ana Ruiz invited you to Northwind");
  const second = linkToken(h, "lena@example.test", "invite");
  assert.notEqual(second, first);
  assert.equal((await browser(h).get(`/api/invitations/${first}`)).json.state, "ok", "the first link still works");
  assert.equal((await browser(h).get(`/api/invitations/${second}`)).json.state, "ok");
  assert.equal((await browser(h).post(`/api/invitations/${second}/accept`, { name: "Lena", password: "a long passphrase" })).status, 200);
  assert.equal((await browser(h).get(`/api/invitations/${first}`)).json.state, "used");
});

test("private boards keep a member: Leave yourself, 409 last_member with the design's wording; guests added to a board get an email", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const sec = await board(owner, ws, "Secret", "SEC", "private");
  const me = user.id as string;
  const solo = await owner.del(`/api/boards/${sec.id}/members/${me}`);
  assert.equal(solo.status, 409);
  assert.equal(solo.json.error.code, "last_member");
  assert.equal(solo.json.error.message, "You’re the last member of this private board");
  const lena = await join(h, owner, ws, "lena@example.test", "member");
  assert.equal((await owner.put(`/api/boards/${sec.id}/members/${lena.id}`)).status, 200);
  assert.equal(to(h, "lena@example.test").filter((m) => /shared/.test(m.subject)).length, 0, "members get no email");
  assert.equal((await owner.del(`/api/boards/${sec.id}/members/${me}`)).status, 200, "Leave");
  const last = await lena.b.del(`/api/boards/${sec.id}/members/${lena.id}`);
  assert.equal(last.status, 409);
  // a guest can leave a board (they can't remove anyone else)
  const pay = await board(owner, ws, "Payments v2", "PAY");
  const g = await join(h, owner, ws, "guest@example.test", "guest", { boardId: pay.id });
  const mob = await board(owner, ws, "Mobile app 3.0", "MOB");
  assert.equal((await owner.put(`/api/boards/${mob.id}/members/${g.id}`)).status, 200);
  const added = h.mailer.last("guest@example.test");
  assert.equal(added?.subject, "Ana Ruiz shared Mobile app 3.0 with you");
  assert.match(added?.text ?? "", /2 boards in Northwind: Payments v2 and Mobile app 3\.0/);
  assert.equal((await g.b.del(`/api/boards/${pay.id}/members/${lena.id}`)).status, 403);
  assert.equal((await g.b.del(`/api/boards/${mob.id}/members/${g.id}`)).status, 200);
});

test("a moved card shows its old id and search finds it by the old id", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = await board(owner, ws, "Payments v2", "PAY");
  const onb = await board(owner, ws, "Onboarding", "ONB");
  const k = (await owner.post(`/api/lists/${pay.lists[0]!.id}/cards`, { title: "Webhook retries" })).json.card;
  await owner.post(`/api/lists/${onb.lists[0]!.id}/cards`, { title: "Takes ONB-1" });
  const mv = await owner.patch(`/api/cards/${k.id}`, { boardId: onb.id, listId: onb.lists[0]!.id });
  assert.equal(mv.status, 200, JSON.stringify(mv.json));
  assert.equal(mv.json.card.ref, "ONB-2");
  const det = (await owner.get(`/api/cards/${k.id}`)).json;
  assert.deepEqual(det.formerly, ["PAY-1"]);
  const s = (await owner.get(`/api/workspaces/${ws}/search?q=PAY-1`)).json;
  assert.deepEqual(s.cards.map((c: { ref: string }) => c.ref), ["ONB-2"]);
});

test("slow replies: busy from the server once the agent fetched; reply_progress sets the note (needs post); the reply clears both", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = await board(owner, ws, "Payments", "PAY");
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const quiet = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Reader", client: "mcp_other", perms: { post: false } });
  assert.ok(to(h, "ana@example.test").every((m) => !/connected/.test(m.subject)), "nothing until the first call");
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  assert.equal((await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" })).error, null);
  assert.equal(to(h, "ana@example.test").filter((x) => x.subject === "Claude Code · Ana was connected to Northwind").length, 1, "agent-connected on a token's first call, once");
  const conv = () => owner.get(`/api/workspaces/${ws}/chat/${a.json.agent.id}`);
  assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${a.json.agent.id}/messages`, { body: "Why do retries stop?", board: pay.id })).status, 201);
  assert.equal((await conv()).json.busy, null, "not busy before the agent fetched it");
  h.clock.advance(1000);
  await m.call("read_messages", {});
  let c = (await conv()).json;
  assert.ok(c.busy, "busy once fetched");
  assert.equal(c.busy.note, null);
  assert.ok(Date.parse(c.serverNow) >= Date.parse(c.busy.since));
  assert.equal((await owner.get(`/api/workspaces/${ws}/chat`)).json.agents.find((x: { id: string }) => x.id === a.json.agent.id).typing, true);
  const p = await m.call("reply_progress", { note: "Reading src/webhooks/retry.ts" });
  assert.equal(p.error, null);
  assert.equal((await conv()).json.busy.note, "Reading src/webhooks/retry.ts");
  const q = mcp(h, quiet.json.token);
  await q.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const denied = await q.call("reply_progress", { note: "x" });
  assert.match(denied.error ?? "", /post|permission|allowed/i);
  assert.equal((await m.call("send_message", { body: "They stop after 8 attempts." })).error, null);
  c = (await conv()).json;
  assert.equal(c.busy, null);
});

test("comment and chat-reply emails follow settings; agent-removed goes to the owner when someone else removes it", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = await board(owner, ws, "Payments", "PAY");
  const k = (await owner.post(`/api/lists/${pay.lists[0]!.id}/cards`, { title: "Refund flow" })).json.card;
  const lena = await join(h, owner, ws, "lena@example.test", "member");
  assert.equal((await lena.b.post(`/api/cards/${k.id}/comments`, { body: "Layout B tested better." })).status, 201);
  const la = await lena.b.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Lena", client: "claude_code" });
  const m = mcp(h, la.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  assert.equal((await lena.b.post(`/api/workspaces/${ws}/chat/${la.json.agent.id}/messages`, { body: "Status?", board: pay.id })).status, 201);
  await m.call("read_messages", {});
  assert.equal((await m.call("send_message", { body: "Failed events move to a dead-letter list." })).error, null);
  h.clock.advance(11 * MIN);
  await deliverPending({ db: h.db, env: h.env, mailer: h.mailer }, h.clock.now());
  assert.deepEqual(subjects(h, "ana@example.test").filter((x) => /commented/.test(x)), ["Marek commented on PAY-1"]);
  assert.deepEqual(subjects(h, "lena@example.test").filter((x) => /replied/.test(x)), ["Claude Code · Lena replied"]);
  // a second reply inside 10 minutes waits; settings off sends nothing
  await m.call("send_message", { body: "And replays work." });
  h.clock.advance(MIN);
  await deliverPending({ db: h.db, env: h.env, mailer: h.mailer }, h.clock.now());
  assert.equal(subjects(h, "lena@example.test").filter((x) => /replied/.test(x)).length, 1);
  const prefs = (await owner.get("/api/me/notifications")).json.prefs;
  assert.equal((await owner.put("/api/me/notifications", { ...prefs, events: { ...prefs.events, comment: { email: false, slack: false } } })).status, 200);
  await lena.b.post(`/api/cards/${k.id}/comments`, { body: "One more." });
  h.clock.advance(11 * MIN);
  await deliverPending({ db: h.db, env: h.env, mailer: h.mailer }, h.clock.now());
  assert.equal(subjects(h, "ana@example.test").filter((x) => /commented/.test(x)).length, 1);
  // owner removes Lena's agent: Lena hears about it; removing your own agent sends nothing
  assert.equal((await owner.del(`/api/agents/${la.json.agent.id}`)).status, 200);
  h.clock.advance(11e3); await finishRemovals({ db: h.db, env: h.env, mailer: h.mailer, now: h.clock.now }, h.clock.now()); 
  assert.equal(h.mailer.last("lena@example.test")?.subject, "Claude Code · Lena was disconnected from Northwind");
  const own = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Mine", client: "mcp_other" });
  const n = h.mailer.sent.length;
  assert.equal((await owner.del(`/api/agents/${own.json.agent.id}`)).status, 200);
  h.clock.advance(11e3); await finishRemovals({ db: h.db, env: h.env, mailer: h.mailer, now: h.clock.now }, h.clock.now()); 
  assert.equal(h.mailer.sent.length, n);
});

test("Home tile stats and the offline page", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = await board(owner, ws, "Payments", "PAY");
  const empty = await board(owner, ws, "Empty", "EMP");
  await owner.post(`/api/lists/${pay.lists[0]!.id}/cards`, { title: "Refund flow" });
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  const r = (await owner.get(`/api/workspaces/${ws}/boards?stats=1`)).json;
  assert.equal(r.stats[pay.id].cards, 1);
  assert.ok(r.stats[pay.id].updatedAt);
  assert.deepEqual(r.stats[pay.id].avatars.map((x: { name: string }) => x.name), ["Ana Ruiz"]);
  assert.deepEqual(r.stats[pay.id].working, ["Claude Code · Ana"]);
  assert.equal(r.stats[empty.id].cards, 0);
  assert.equal((await owner.get(`/api/workspaces/${ws}/boards`)).json.stats, undefined);
  const off = await h.app.request("/offline");
  assert.equal(off.status, 200);
  assert.match(await off.text(), /You’re offline/);
  const sw = await h.app.request("/sw.js");
  assert.match(sw.headers.get("content-type") ?? "", /javascript/);
  assert.match(await sw.text(), /\/offline/);
});
