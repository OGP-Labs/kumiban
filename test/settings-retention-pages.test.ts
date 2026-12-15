// SPDX-License-Identifier: FSL-1.1-MIT
// Data and pages: minimal email content wired to the workspace and per-person
// settings (emails and Slack), who may change them, the chat and activity retention jobs and their env overrides,
// the landing's billing, contact and source variants, the maintenance variants, and the legal pages. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp, APP_URL } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, boards, dmMessages, workspaceMembers } from "../src/server/db/schema.ts";
import { FakeSlack, boardProposalPost, minimalAnswer, minimalChatReply, minimalComment, minimalMention, minimalQuestionOne, minimalQuestionSeveral, minimalReminder } from "../src/server/notify/slack.ts";
import type { SlackMessage } from "../src/server/notify/slack.ts";
import { deliverPending, sendReminders } from "../src/server/notify/deliver.ts";
import { DEFAULT_MATRIX } from "../src/server/notify/prefs.ts";
import { decisionAnsweredEmail, decisionWaitingEmail, mentionEmail, reminderEmail } from "../src/server/email/notifications.ts";
import { chatRepliesGroupedEmail, chatReplyEmail, commentEmail, commentsGroupedEmail } from "../src/server/email/account.ts";
import { ACTIVITY_KEEP_DAYS, CHAT_KEEP_DAYS, runRetention } from "../src/server/retention.ts";
import { defaultJobs, runDue } from "../src/server/jobs.ts";
import { readEnv } from "../src/server/env.ts";
import { landingHtml } from "../src/server/web.ts";
import { createApp } from "../src/server/app.ts";
import { memory } from "../src/server/db/index.ts";
import { MemoryMailer } from "../src/server/email/index.ts";
import { MemoryRateLimiter } from "../src/server/ratelimit.ts";
import { memoryBlobs, signedStorage } from "../src/server/storage.ts";
import { LEGAL, activityGoneLine, chatGoneLine, keepLabel, placeholdersIn, retentionRows } from "../src/web/ui/lib/legal.ts";

const MIN = 60e3, DAY = 86400e3;
const SLACK = { clientId: "cid", clientSecret: "csecret", signingSecret: "ssecret", tokenKey: Buffer.alloc(32, 3) };
// content that must never reach a minimal email or Slack DM: titles, card and board names, comments, chat, options, repositories
const SECRET = /Which retry|Migrate webhook|Payments v2|northwind\/|Dead letters|Layout B|Screens attached|Exponential|Fixed 5 min|dead-letter|Status\?|Refund|Secret|secret/;
// links are left out: since 1.3.0 they carry the workspace short name (/w/northwind/…), which minimal emails name anyway
const leak = (s: string) => SECRET.exec(s.split(APP_URL).map((p, i) => (i ? p.replace(/^[^\s"<)\\]*/, "") : p)).join(""))?.[0] ?? null;

function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return { status: r.status, json: r.status === 200 ? await r.json() : await r.text() };
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    const res = r.json.result;
    assert.ok(!res.isError, String(res.content?.[0]?.text));
    return JSON.parse(res.content[0].text);
  };
  return { rpc, call };
}

async function world() {
  const fake = new FakeSlack();
  const h = await harness({ slack: SLACK }, undefined, fake);
  const { b: ana, workspaceId: ws, user } = await setUp(h);
  const r = await ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments v2", prefix: "PAY" });
  const boardId = r.json.board.id as string;
  const full = (await ana.get(`/api/boards/${boardId}`)).json;
  const k = await ana.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Migrate webhook retries" });
  const a = await ana.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  await ana.put(`/api/cards/${k.json.card.id}/agents/${a.json.agent.id}`);
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  const deps = { db: h.db, env: h.env, mailer: h.mailer, slack: h.slack };
  const sweep = () => deliverPending(deps, h.clock.now());
  const ask = (question: string) => m.call("ask_person", { card_id: k.json.card.ref, question, options: [{ label: "Exponential, cap 8", recommended: true }, { label: "Fixed 5 min" }], wait_seconds: 0 });
  // Slack connected, every event on for email and Slack, all day
  const st = await h.app.request("/api/slack/install", { headers: { cookie: ana.cookie } });
  const state = new URL(st.headers.get("location")!).searchParams.get("state")!;
  await h.app.request(`/api/slack/callback?code=good-code&state=${state}`, { headers: { cookie: `${ana.cookie}; kumiban_slack_state=${state}` } });
  const all = Object.fromEntries(Object.keys(DEFAULT_MATRIX).map((e) => [e, { email: true, slack: true }]));
  assert.equal((await ana.put("/api/me/notifications", { events: all, activeFrom: 0, activeTo: 0, timeZone: "UTC", weekdaysOnly: false })).status, 200);
  fake.dms.length = 0;
  return { h, ana, ws, user, boardId, card: k.json.card, m, deps, sweep, ask, fake, token: a.json.token as string, agentId: a.json.agent.id as string };
}
async function join(h: H, by: ReturnType<typeof browser>, ws: string, email: string, role: "admin" | "member" | "guest", name: string, boardId?: string) {
  const inv = await by.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(inv.status, 201, JSON.stringify(inv.json));
  const b = browser(h);
  const r = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name, password: "a long passphrase" });
  assert.equal(r.status, 200);
  return { b, id: r.json.user.id as string };
}

/* ---------- item 27: who may change Minimal email content ---------- */
test("minimal email content: owners and admins set it for the workspace; everyone sets their own; members can't change the workspace's", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const admin = await join(h, owner, ws, "lee@example.test", "admin", "Lee Admin");
  const member = await join(h, owner, ws, "mo@example.test", "member", "Mo Member");
  const b0 = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Launch", prefix: "LCH" });
  const guest = await join(h, owner, ws, "gus@example.test", "guest", "Gus Guest", b0.json.board.id); // a guest is invited to a board
  const wsOf = async (b: ReturnType<typeof browser>) => ((await b.get("/api/me")).json.workspaces as { id: string; minimalEmail: boolean; minimalMe: boolean }[]).find((w) => w.id === ws)!;
  assert.deepEqual([(await wsOf(owner)).minimalEmail, (await wsOf(owner)).minimalMe], [false, false], "off by default for both");

  assert.equal((await member.b.patch(`/api/workspaces/${ws}`, { minimalEmail: true })).status, 403);
  assert.equal((await guest.b.patch(`/api/workspaces/${ws}`, { minimalEmail: true })).status, 403);
  assert.equal((await admin.b.patch(`/api/workspaces/${ws}`, { minimalEmail: "yes" })).status, 400, "validated");
  assert.equal((await admin.b.patch(`/api/workspaces/${ws}`, { minimalEmail: true })).status, 200);
  assert.equal((await member.b.get(`/api/workspaces/${ws}`)).json.workspace.minimalEmail, true, "members see it (read-only)");
  assert.equal((await wsOf(member.b)).minimalEmail, true);
  assert.equal((await owner.patch(`/api/workspaces/${ws}`, { minimalEmail: false })).status, 200);

  // "Just for you": your own switch only, any role
  assert.equal((await member.b.patch(`/api/workspaces/${ws}/members/${member.id}`, { minimalEmail: true })).status, 200);
  assert.deepEqual([(await wsOf(member.b)).minimalEmail, (await wsOf(member.b)).minimalMe], [false, true]);
  assert.equal((await wsOf(owner)).minimalMe, false, "only for that person");
  assert.equal((await guest.b.patch(`/api/workspaces/${ws}/members/${guest.id}`, { minimalEmail: true })).status, 200);
  assert.equal((await member.b.patch(`/api/workspaces/${ws}/members/${user.id}`, { minimalEmail: true })).status, 403);
  assert.equal((await owner.patch(`/api/workspaces/${ws}/members/${member.id}`, { minimalEmail: false })).status, 403, "not even the owner sets it for someone else");
  const [row] = await h.db.select().from(workspaceMembers).where(eq(workspaceMembers.userId, member.id));
  assert.equal(row!.minimalEmail, true);
  await h.close();
});

/* ---------- item 27: the setting reaches every email and Slack DM ---------- */
test("minimal email content on for the workspace: emails and Slack DMs carry no titles, names, quotes or chat; takeover isn't sent", async () => {
  const w = await world();
  assert.equal((await w.ana.patch(`/api/workspaces/${w.ws}`, { minimalEmail: true })).status, 200);
  const marek = await join(w.h, w.ana, w.ws, "marek@example.test", "member", "Marek Novak");
  w.h.mailer.sent.length = 0;

  // decision-waiting + question-one
  const q = await w.ask("Which retry strategy?");
  await w.sweep();
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  const waiting = w.h.mailer.sent.find((x) => x.to === "ana@example.test" && /asked you a decision/.test(x.subject));
  assert.ok(waiting, w.h.mailer.sent.map((x) => x.subject).join(" | "));
  assert.match(waiting.subject, /^Claude Code · Ana asked you a decision on PAY-\d+$/);
  assert.ok(w.fake.dms.some((x) => /^Claude Code · Ana asked you a decision on PAY-\d+$/.test(x.msg.text)));

  // takeover (v1.3.0: between agents): the asking agent's sessions end and another agent adopts the question; with
  // minimal content nothing is sent about it
  w.h.clock.advance(3 * 60 * MIN);
  const other = await w.ana.post(`/api/workspaces/${w.ws}/agents`, { name: "Codex · Ana", client: "claude_code" });
  const s2 = mcp(w.h, other.json.token);
  await s2.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const hi = await s2.call("hello", { repo: "northwind/payments", branch: "fix-flags", board_id: "PAY" });
  assert.deepEqual(hi.picked_up.adopted, [q.decision_id]);
  await w.sweep();
  assert.equal(w.fake.dms.filter((x) => /picked up/.test(x.msg.text)).length, 0, "takeover isn't sent in minimal mode");

  // chat-reply: no quote, and no "Now replying from" either
  assert.equal((await w.ana.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Status?", boardId: w.boardId })).status, 201);
  const got = await w.m.call("read_messages", {});
  await w.m.call("send_message", { body: "Dead letters can be replayed.", reply_to: got.direct_messages[0].id });
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  assert.ok(w.h.mailer.sent.some((x) => x.to === "ana@example.test" && x.subject === "Claude Code · Ana replied"));
  assert.ok(w.fake.dms.some((x) => x.msg.text === "Claude Code · Ana replied in chat"));

  // comment (two from Marek on a card Ana owns; 1.6.3: Ana's own agent's comments never email her): one email, one
  // DM, ids and counts only
  await w.ana.patch(`/api/cards/${w.card.id}`, { ownerId: w.user.id });
  assert.equal((await marek.b.post(`/api/cards/${w.card.id}/comments`, { body: "Layout B tested better." })).status, 201);
  assert.equal((await marek.b.post(`/api/cards/${w.card.id}/comments`, { body: "Screens attached." })).status, 201);
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  assert.ok(w.h.mailer.sent.some((x) => x.to === "ana@example.test" && /^2 new comments on PAY-\d+$/.test(x.subject)), w.h.mailer.sent.map((x) => x.subject).join(" | "));
  assert.ok(w.fake.dms.some((x) => /^2 new comments on PAY-\d+$/.test(x.msg.text)));

  // mention: to Marek, by email
  w.h.clock.advance(11 * MIN);
  await w.ana.post(`/api/cards/${w.card.id}/comments`, { body: "@Marek can you check the dead-letter list?" });
  await w.sweep();
  const men = w.h.mailer.sent.find((x) => x.to === "marek@example.test" && /mentioned you/.test(x.subject));
  assert.ok(men, w.h.mailer.sent.map((x) => `${x.to}: ${x.subject}`).join(" | "));
  assert.match(men.subject, /^Ana mentioned you on PAY-\d+$/);
  void marek;

  // reminder-hourly + reminder DM
  w.h.clock.advance(2 * 3600e3);
  await sendReminders(w.deps, w.h.clock.now());
  assert.ok(w.h.mailer.sent.some((x) => x.to === "ana@example.test" && /decisions? (is|are) waiting on you$/.test(x.subject)));
  assert.ok(w.fake.dms.some((x) => /decisions? (is|are) waiting on you$/.test(x.msg.text)));

  const notes = w.h.mailer.sent.filter((x) => x.headers?.["List-Unsubscribe"]);
  assert.ok(notes.length >= 5);
  for (const e of notes) {
    for (const part of [e.subject, e.html, e.text]) assert.equal(leak(part), null, `${e.subject}: content leaked`);
    assert.match(e.text, /keeps email notifications short, so the details are only in Kumiban/, e.subject);
  }
  assert.ok(w.fake.dms.length >= 4);
  for (const d of w.fake.dms) {
    assert.equal(leak(JSON.stringify(d.msg)), null, `${d.msg.text}: content leaked`);
    assert.match(JSON.stringify(d.msg.blocks), /Northwind keeps notifications short\. Details are in <[^|>]+\|Kumiban>\./);
  }
  await w.h.close();
});

test("minimal email content just for you: only that person's emails are short; the workspace's setting covers everyone", async () => {
  const w = await world();
  const marek = await join(w.h, w.ana, w.ws, "marek@example.test", "member", "Marek Novak");
  assert.equal((await marek.b.patch(`/api/workspaces/${w.ws}/members/${marek.id}`, { minimalEmail: true })).status, 200);
  const lena = await join(w.h, w.ana, w.ws, "lena@example.test", "member", "Lena Ito");
  w.h.clock.advance(11 * MIN);
  await w.ana.post(`/api/cards/${w.card.id}/comments`, { body: "@Marek @Lena the dead-letter list is ready" });
  await w.sweep();
  const to = (e: string) => w.h.mailer.sent.find((x) => x.to === e && /mentioned you/.test(x.subject))!;
  assert.equal(leak(to("marek@example.test").text), null, "Marek turned it on for himself");
  assert.match(to("lena@example.test").text, /dead-letter list/, "Lena gets the full email");
  void lena;
  await w.h.close();
});

test("minimal emails and Slack DMs for all 9 kinds name who, ids, counts and the workspace, never content", () => {
  const app = APP_URL, TO = "ana@example.test", ws = "Northwind", unsub = `${app}/unsubscribe/x`;
  const c = { appUrl: app, to: TO, workspace: ws, unsubscribeUrl: unsub, minimal: true };
  const q = (actor: string, text: string) => ({ actor, initials: "XX", time: "10:41", text, url: `${app}/card/1` });
  const emails = {
    "decision-waiting": decisionWaitingEmail(c, { decisionUrl: `${app}/decision/1`, title: "Refund to card?", asker: "Claude Code · Lena", board: "Payments v2", card: { ref: "PAY-12", title: "Secret card", url: `${app}/card/1` }, options: [{ key: "A", label: "Exponential" }], byAgent: true }),
    "decision-answered": decisionAnsweredEmail(c, { decisionUrl: `${app}/decision/1`, title: "Refund to card?", answerer: "Ana Ruiz", asker: "Claude Code · Lena", agentName: "Claude Code · Lena", board: "Payments v2", card: { ref: "PAY-12", url: `${app}/card/1` }, option: "A · Exponential", note: "Secret note" }),
    // a mention on a decision: "where" is never its title
    mention: mentionEmail(c, [{ kind: "mention", actor: "Lena Ito", initials: "LI", where: "“Refund to card?”", safeWhere: "a decision", place: "“Refund to card?” · Payments v2", time: "10:41", excerpt: "secret", url: `${app}/decision/1` }]),
    "mentions-grouped": mentionEmail(c, [1, 2].map((i) => ({ kind: "reply" as const, actor: "Lena Ito", initials: "LI", where: `PAY-${i}`, safeWhere: `PAY-${i}`, place: `PAY-${i} · Secret ${i}`, time: "10:0" + i, excerpt: `secret ${i}`, url: `${app}/card/${i}` }))),
    comment: commentEmail(app, TO, { workspace: ws, unsubscribeUrl: unsub, minimal: true, ref: "PAY-12", title: "Secret card", board: "Payments v2", kind: "card", itemUrl: `${app}/card/1`, items: [q("Lena Ito", "Layout B tested better.")] }),
    "comments-grouped": commentsGroupedEmail(app, TO, { workspace: ws, unsubscribeUrl: unsub, minimal: true, groups: [{ ref: "PAY-12", title: "Secret card", kind: "card", url: `${app}/card/12`, items: [q("Lena Ito", "Secret one"), q("Sam Lee", "Screens attached.")] }] }),
    "chat-reply": chatReplyEmail(app, TO, { workspace: ws, unsubscribeUrl: unsub, minimal: true, agent: "Claude Code · Lena", initials: "CC", time: "11:02", text: "Dead letters can be replayed.", from: "northwind/payments · main", url: `${app}/app/chat`, more: 0 }),
    "chat-replies-grouped": chatRepliesGroupedEmail(app, TO, { workspace: ws, unsubscribeUrl: unsub, minimal: true, url: `${app}/app/chat`, agents: [{ agent: "Claude Code · Lena", initials: "CC", count: 2, time: "11:02", text: "Secret PR" }, { agent: "Codex · Sam", initials: "CX", count: 1, time: "11:10", text: "Dead letters" }] }),
    "reminder-hourly": reminderEmail(c, [{ url: `${app}/decision/1`, title: "Which retry?", asker: "Claude Code · Lena", board: "Payments v2", waiting: "2 h" }], "2 h"),
  };
  assert.equal(Object.keys(emails).length, 9);
  for (const [k, e] of Object.entries(emails)) {
    for (const part of [e.subject, e.html, e.text]) assert.equal(leak(part), null, `${k}: content leaked`);
    assert.match(e.text, /Northwind keeps email notifications short/, k);
  }
  assert.equal(emails.mention.subject, "Lena mentioned you on a decision");
  const dms: SlackMessage[] = [
    minimalQuestionOne({ asker: "Claude Code · Lena", ref: "PAY-12", url: `${app}/decision/1`, workspace: ws }),
    minimalQuestionSeveral({ count: 3, askers: ["Claude Code · Lena", "Spec writer", "Claude Code · Lena"], url: `${app}/decisions`, workspace: ws }),
    minimalAnswer({ answerer: "Ana Ruiz", agent: true, ref: "PAY-142", url: `${app}/decision/1`, workspace: ws }),
    minimalMention({ actor: "Lena Fischer", reply: false, ref: "PAY-142", decision: false, url: `${app}/card/1`, workspace: ws }),
    minimalComment({ actors: ["Priya Shah"], ref: "PAY-137", url: `${app}/card/2`, workspace: ws }),
    minimalChatReply({ agent: "Claude Code · Marek", url: `${app}/app/chat`, workspace: ws }),
    minimalReminder({ count: 2, oldest: "2 h", url: `${app}/decisions`, workspace: ws }),
    boardProposalPost({ agent: "Claude Code · Marek", name: "Secret PR board", prefix: "SPR", reason: "Secret PR", lists: ["To do", "Done"], repo: "northwind/secret", expires: "Dec 17", url: `${app}/app/chat`, workspace: ws, minimal: true }),
  ];
  // the copy in design/slack/minimal.json
  assert.deepEqual(dms.map((d) => d.text), ["Claude Code · Lena asked you a decision on PAY-12", "3 decisions are waiting on you", "Ana Ruiz answered your agent’s question on PAY-142", "Lena Fischer mentioned you on PAY-142", "Priya Shah commented on PAY-137", "Claude Code · Marek replied in chat", "2 decisions are waiting on you", "Claude Code · Marek proposes a new board"]);
    const line = (d: { blocks: Record<string, unknown>[] }) => (d.blocks[0] as { text: { text: string } }).text.text;
  assert.equal(line(dms[1]!).split("\n")[0], "*3 decisions* are waiting on you, from Claude Code · Lena and Spec writer");
  assert.equal(line(dms[6]!).split("\n")[0], "*2 decisions* are waiting on you. The oldest has waited 2 h.");
  // 1.14.1: one section, no Open button; "Kumiban" in the note is the link
  for (const d of dms) {
    assert.deepEqual(d.blocks.map((b) => b.type), ["section"]);
    assert.match(line(d), /\nNorthwind keeps notifications short\. Details are in <http:\/\/[^|>]+\|Kumiban>\.$/);
  }
});

/* ---------- item 28: chat and activity retention ---------- */
async function oldRows(h: H, ws: string, userId: string, agentId: string, boardId: string, now: Date) {
  const at = (days: number, extra = 0) => new Date(now.getTime() - days * DAY - extra);
  await h.db.insert(dmMessages).values([
    { workspaceId: ws, agentId, userId, sender: "user", body: "past", createdAt: at(CHAT_KEEP_DAYS, MIN) },
    { workspaceId: ws, agentId, userId, sender: "agent", body: "kept", createdAt: at(CHAT_KEEP_DAYS, -MIN) },
    { workspaceId: ws, agentId, userId, sender: "agent", body: "older than 30 days", createdAt: at(31) },
  ]);
  await h.db.insert(activityEvents).values([
    { workspaceId: ws, boardId, actorType: "user", actorId: userId, type: "past", createdAt: at(ACTIVITY_KEEP_DAYS, MIN) },
    { workspaceId: ws, boardId, actorType: "user", actorId: userId, type: "kept", createdAt: at(ACTIVITY_KEEP_DAYS, -MIN) },
    { workspaceId: ws, boardId, actorType: "user", actorId: userId, type: "older than 400 days", createdAt: at(400) },
  ]);
}
test("retention: chat goes 12 months after each message, activity after 24 months; exactly what's past its period", async () => {
  const w = await world();
  const now = w.h.clock.now();
  await w.h.db.delete(dmMessages); await w.h.db.delete(activityEvents);
  await oldRows(w.h, w.ws, w.user.id, w.agentId, w.boardId, now);
  const out = await runRetention(w.h.db, now, { unverifiedAccounts: false });
  assert.deepEqual([out.chat, out.activity], [1, 1]);
  assert.deepEqual((await w.h.db.select().from(dmMessages)).map((m) => m.body).sort(), ["kept", "older than 30 days"]);
  assert.deepEqual((await w.h.db.select().from(activityEvents)).map((e) => e.type).sort(), ["kept", "older than 400 days"]);
  const again = await runRetention(w.h.db, now, { unverifiedAccounts: false });
  assert.deepEqual([again.chat, again.activity], [0, 0]);
  // read_messages paging simply ends at what's left
  const r = await w.m.call("read_messages", {});
  assert.ok(!JSON.stringify(r).includes("\"past\""));
  await w.h.close();
});

test("retention: CHAT_KEEP_DAYS and ACTIVITY_KEEP_DAYS override the periods, through the hourly job", async () => {
  const env = readEnv({ CHAT_KEEP_DAYS: "30", ACTIVITY_KEEP_DAYS: "90" });
  assert.deepEqual([env.chatKeepDays, env.activityKeepDays], [30, 90]);
  assert.deepEqual([readEnv({}).chatKeepDays, readEnv({}).activityKeepDays], [365, 730], "defaults");
  assert.deepEqual([readEnv({ CHAT_KEEP_DAYS: "zero", ACTIVITY_KEEP_DAYS: "-5" }).chatKeepDays, readEnv({ ACTIVITY_KEEP_DAYS: "-5" }).activityKeepDays], [365, 730], "nonsense falls back");
  const w = await world();
  const now = w.h.clock.now();
  await w.h.db.delete(dmMessages); await w.h.db.delete(activityEvents);
  await oldRows(w.h, w.ws, w.user.id, w.agentId, w.boardId, now);
  const jobs = defaultJobs(w.h.db, undefined, undefined, { mailer: w.h.mailer, env: { ...w.h.env, chatKeepDays: 30, activityKeepDays: 300 } }).filter((j) => j.name === "retention");
  assert.deepEqual(await runDue(w.h.db, jobs, now), ["retention"]);
  assert.deepEqual((await w.h.db.select().from(dmMessages)).map((m) => m.body), [], "everything past 30 days");
  assert.deepEqual((await w.h.db.select().from(activityEvents)).map((e) => e.type), [], "everything past 300 days");
  const [b] = await w.h.db.select().from(boards).where(eq(boards.id, w.boardId));
  assert.ok(b, "the board itself stays");
  await w.h.close();
});

test("retention wording: the table in plain words, and what chat and activity say where older items were", () => {
  assert.deepEqual([keepLabel(365), keepLabel(730), keepLabel(90), keepLabel(45), keepLabel(1)], ["12 months", "24 months", "3 months", "45 days", "1 day"]);
  assert.equal(chatGoneLine(365), "Messages older than 12 months are deleted.");
  assert.equal(activityGoneLine(730), "Activity older than 24 months is deleted.");
  const rows = retentionRows();
  assert.equal(rows.length, 13, "one row per line of the SPEC table");
  assert.ok(rows.some(([a, b]) => a === "Chat with agents" && b === "12 months from each message"));
  assert.ok(rows.some(([a, b]) => /^Activity history/.test(a) && b === "24 months"));
  const own = retentionRows({ chatKeepDays: 30, activityKeepDays: 90 });
  assert.ok(own.some(([a, b]) => a === "Chat with agents" && b === "1 month from each message"), "a self-hoster's periods show");
  assert.ok(own.some(([a, b]) => /^Activity history/.test(a) && b === "3 months"));
});

/* ---------- item 4: /privacy and /terms ---------- */
test("legal pages: every heading in order, the fixed content sentence, the retention table", () => {
  assert.deepEqual(LEGAL.privacy.sections.map((s) => s.title), ["Who we are", "What we collect", "Your workspace content", "Agents you connect", "Service providers (subprocessors)", "How long we keep it", "Deleting and exporting", "Security", "Your rights", "Changes to this policy", "Contact"]);
  assert.deepEqual(LEGAL.terms.sections.map((s) => s.title), ["The service", "Your account", "Your content", "Agents you connect", "Acceptable use", "Free service and future plans", "Source code", "Ending the agreement", "Disclaimers and liability", "Changes to these terms", "Contact"]);
  const content = LEGAL.privacy.sections[2]!.body[0]!;
  assert.ok(content.k === "fixed" && `${content.lead} ${content.t}`.startsWith("Your workspace content is yours.") && content.t.endsWith("We don’t use them to train AI models, we don’t sell them, and we don’t read them except when you ask us to help or the law requires it."));
  assert.deepEqual(LEGAL.privacy.sections[5]!.body, [{ k: "retention" }]);
  assert.deepEqual(LEGAL.privacy.sections[4]!.body.map((b) => b.k), ["p", "subprocessors", "p"]);
});
// Nothing ships while a placeholder is left. The release check runs it with LEGAL_FINAL=1; until the
// legal text is supplied the pages stay noindex and this is skipped.
test("legal pages: no [Legal text] or [bracketed] placeholder is left", { skip: process.env.LEGAL_FINAL === "1" ? false : "placeholders until the legal text is supplied (LEGAL_FINAL=1 in the release check)" }, () => {
  assert.deepEqual([...placeholdersIn(LEGAL.privacy), ...placeholdersIn(LEGAL.terms)], []);
});
test("legal pages: the placeholder finder sees the brackets left in the draft", () => {
  const left = placeholdersIn(LEGAL.privacy);
  assert.ok(!left.some((x) => x.startsWith("[Legal text]")), "the draft replaced every box");
  assert.ok(left.some((x) => x.includes("[registered address]")) && !left.some((x) => x.includes("[legal name of")) && left.some((x) => x.includes("[backup period]")));
  assert.ok(placeholdersIn(LEGAL.terms).some((x) => x.includes("[jurisdiction]")));
  assert.ok(left.includes("[Backup period]") && !left.includes("[Month DD, YYYY]"));
});

/* ---------- items 1–3: landing ---------- */
test("landing, billing off: one pricing section (#pricing-free shown as #pricing), no $10, no Pro", () => {
  const html = landingHtml(readEnv({ APP_URL, ALLOW_SIGNUP: "true" }), null);
  assert.equal((html.match(/<section id="pricing/g) ?? []).length, 1);
  assert.match(html, /<section id="pricing" style=/);
  assert.ok(!html.includes("pricing-free") && !html.includes('data-billing="off"'));
  assert.match(html, />Kumiban is free<\/h2>/);
  assert.match(html, /href="\/signup"[^>]*>Start free<\/a>\n<p[^>]*>No card needed\.<\/p>/);
  for (const gone of ["$10", ">Pro<", "Get Pro", "bill-m", "pro-price", "Simple pricing"]) assert.ok(!html.includes(gone), gone);
  assert.ok(!/\bPro\b/.test(html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, "")), "no Pro anywhere");
  assert.match(html, /<\/section>\n\n<!-- FAQ -->/);
});
test("landing, billing on: Free and Pro, no #pricing-free", () => {
  const html = landingHtml(readEnv({ APP_URL, BILLING_ENABLED: "true", ALLOW_SIGNUP: "true" }), null);
  assert.equal((html.match(/<section id="pricing/g) ?? []).length, 1);
  assert.ok(!html.includes("pricing-free") && !html.includes("Kumiban is free"));
  for (const kept of ["Get Pro", "bill-m", "Simple pricing"]) assert.ok(html.includes(kept), kept);
});
test("landing contact: CONTACT_EMAIL fills Book a demo and Contact; unset shows the GitHub stand-ins and no mailto", () => {
  let html = landingHtml(readEnv({ APP_URL, SOURCE_URL: "https://git.test/kb", CONTACT_EMAIL: "hello@kumiban.test" }), null);
  assert.match(html, /<a href="mailto:hello@kumiban\.test\?subject=Kumiban%20demo"[^>]*>Book a demo<\/a>/);
  assert.match(html, /<a href="mailto:hello@kumiban\.test"[^>]*>Contact<\/a>/);
  assert.ok(!html.includes("data-no-contact") && !html.includes("See the code on GitHub") && !html.includes("Questions on GitHub"));
  html = landingHtml(readEnv({ APP_URL, SOURCE_URL: "https://git.test/kb/" }), null);
  assert.ok(!html.includes("mailto:") && !html.includes("Book a demo") && !html.includes(">Contact<"));
  assert.ok(!html.includes("kumiban.example") && !html.includes("data-no-contact") && !/\shidden[\s>]/.test(html.slice(html.indexOf("<!-- FAQ -->"))));
  assert.match(html, /<a href="https:\/\/git\.test\/kb" target="_blank"[^>]*>See the code on GitHub<\/a>/);
  assert.match(html, /<a href="https:\/\/git\.test\/kb\/issues"[^>]*>Questions on GitHub<\/a>/);
});
test("landing footer with SOURCE_URL: repository docs, no About link, /privacy, /terms, GitHub; nothing at #how or #faq", () => {
  const html = landingHtml(readEnv({ APP_URL, SOURCE_URL: "https://git.test/kb" }), null);
  const footer = html.slice(html.indexOf("<!-- FOOTER -->"));
  assert.ok(!footer.includes('href="#how"') && !footer.includes('href="#faq"'));
  assert.ok(!footer.includes(">About<") && !footer.includes('href="#about"'), "1.17.0: no About destination, so no link");
  assert.match(footer, /href="\/privacy"[^>]*>Privacy<\/a>/);
  assert.match(footer, /href="\/terms"[^>]*>Terms<\/a>/);
  assert.match(footer, /<a href="https:\/\/git\.test\/kb"[^>]*>GitHub<\/a>/);
  const plain = landingHtml(readEnv({ APP_URL }), null);
  assert.match(plain.slice(plain.indexOf("<!-- FOOTER -->")), /<a href="#how"[^>]*>Docs<\/a>/, "without SOURCE_URL the on-page anchors stay");
});

/* ---------- item 5: maintenance ---------- */
async function down(over: Record<string, string>) {
  const { db, close } = await memory();
  const env = readEnv({ APP_URL, MAINTENANCE: "1", LOG_REQUESTS: "false", ...over });
  const app = createApp({ db, env, mailer: new MemoryMailer(), limiter: new MemoryRateLimiter(), storage: signedStorage("memory", memoryBlobs(), Buffer.alloc(32, 7)), now: () => new Date(), google: null });
  const r = await app.request("/api/config");
  const j = await r.json();
  await close();
  return { status: r.status, retry: r.headers.get("retry-after"), error: j.error };
}
test("maintenance: the four combinations of MAINTENANCE_UNTIL and STATUS_URL reach the page; 503 with Retry-After", async () => {
  const both = await down({ MAINTENANCE_UNTIL: "14:00 UTC", STATUS_URL: "https://status.kumiban.test" });
  assert.deepEqual([both.status, both.retry, both.error.code, both.error.until, both.error.statusUrl], [503, "600", "maintenance", "14:00 UTC", "https://status.kumiban.test/"]);
  const until = await down({ MAINTENANCE_UNTIL: "14:00 UTC" });
  assert.deepEqual([until.error.until, until.error.statusUrl], ["14:00 UTC", ""]);
  const status = await down({ STATUS_URL: "https://status.kumiban.test" });
  assert.deepEqual([status.error.until, status.error.statusUrl], ["", "https://status.kumiban.test/"]);
  const neither = await down({});
  assert.deepEqual([neither.status, neither.error.until, neither.error.statusUrl], [503, "", ""]);
  const bad = await down({ STATUS_URL: "javascript:alert(1)" });
  assert.equal(bad.error.statusUrl, "", "only http(s) addresses");
});
