// SPDX-License-Identifier: FSL-1.1-MIT
// Email and Slack notifications (SPEC §6.4, "Emails", "Slack"): the event × channel matrix, active hours, batching,
// reminders, one-click unsubscribe, unverified addresses, Slack connect/test/disconnect, and payload shapes.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { users, slackInstallations, decisions } from "../src/server/db/schema.ts";
import { isActive, DEFAULT_MATRIX } from "../src/server/notify/prefs.ts";
import { FakeSlack, answerPost, chatReplyPost, commentPost, mentionPost, open, takeoverPost, testPost, questionOne, questionSeveral, reminderPost, seal, verifySlack } from "../src/server/notify/slack.ts";
import { deliverPending, sendReminders } from "../src/server/notify/deliver.ts";
import { deliverSlackPosts } from "../src/server/slack-posts.ts";
import { decisionAnsweredEmail, decisionWaitingEmail, mentionEmail, reminderEmail } from "../src/server/email/notifications.ts";
import crypto from "node:crypto";

const MIN = 60e3, HOUR = 60 * MIN;
const SLACK = { clientId: "cid", clientSecret: "csecret", signingSecret: "ssecret", tokenKey: Buffer.alloc(32, 3) };
type B = ReturnType<typeof browser>;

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
async function world(slack = false) {
  const fake = new FakeSlack();
  const h = await harness(slack ? { slack: SLACK } : {}, undefined, slack ? fake : undefined);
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
  return { h, ana, ws, user, boardId, card: k.json.card, m, deps, sweep, ask, fake, token: a.json.token as string, agentId: a.json.agent.id as string };
}
const mailsTo = (h: H, to: string) => h.mailer.sent.filter((x) => x.to === to);
async function connectSlack(h: H, b: B) {
  const r = await h.app.request("/api/slack/install", { headers: { cookie: b.cookie } });
  assert.equal(r.status, 302);
  const state = new URL(r.headers.get("location")!).searchParams.get("state")!;
  assert.match(r.headers.get("set-cookie") ?? "", /kumiban_slack_state=/);
  const cb = await h.app.request(`/api/slack/callback?code=good-code&state=${state}`, { headers: { cookie: `${b.cookie}; kumiban_slack_state=${state}` } });
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get("location"), "/app?settings=notifications&slack=connected");
}

test("active hours: ranges, wrap past midnight, weekdays only, time zones", () => {
  const p = { activeFrom: 9, activeTo: 18, timeZone: "UTC", weekdaysOnly: false };
  const at = (iso: string) => new Date(iso);
  assert.equal(isActive(p, at("2026-12-08T09:00:00Z")), true);
  assert.equal(isActive(p, at("2026-12-08T18:00:00Z")), false);
  assert.equal(isActive({ ...p, activeFrom: 22, activeTo: 6 }, at("2026-12-08T23:30:00Z")), true);
  assert.equal(isActive({ ...p, activeFrom: 22, activeTo: 6 }, at("2026-12-08T12:00:00Z")), false);
  assert.equal(isActive({ ...p, activeFrom: 0, activeTo: 0 }, at("2026-12-08T03:00:00Z")), true);
  assert.equal(isActive({ ...p, weekdaysOnly: true }, at("2026-12-12T12:00:00Z")), false); // Saturday
  assert.equal(isActive({ ...p, timeZone: "Asia/Bangkok" }, at("2026-12-08T12:00:00Z")), false); // 19:00 there
  assert.equal(isActive({ ...p, timeZone: "America/New_York" }, at("2026-12-08T15:00:00Z")), true); // 10:00 there
  assert.deepEqual(DEFAULT_MATRIX, { ask: { email: true, slack: true, push: true }, answer: { email: false, slack: true, push: true }, mention: { email: true, slack: true, push: true }, reminder: { email: false, slack: true, push: true }, comment: { email: true, slack: false, push: false }, chat: { email: true, slack: true, push: true }, assign: { email: true, slack: true, push: true }, moved: { email: false, slack: false, push: false }, due: { email: false, slack: true, push: true }, limit: { email: true, slack: true, push: true } }); // 1.12.0: four more rows; 1.13.0: limit on; 1.25.0: push copies Slack
});

test("Slack payloads keep the shapes in design/slack/ and escape what people wrote", () => {
  const shape = (m: { blocks: Record<string, unknown>[] }) => m.blocks.map((b) => [b.type, ...((b.elements as { type: string; action_id?: string }[] | undefined) ?? []).map((e) => e.action_id ?? e.type)].join(":"));
  const design = (f: string) => shape(JSON.parse(fs.readFileSync(new URL(`../design/slack/${f}.json`, import.meta.url), "utf8")));
  const app = "http://kumiban.test", card = { ref: "PAY-1", title: "Retries", url: `${app}/card/1` };
  // id: the option buttons (1.12.0)
  const q = { id: "00000000-0000-4000-8000-000000000001", url: `${app}/decision/1`, title: "Use <b>A</b> & B?", asker: "Claude Code · Ana", board: "Payments v2", card, options: [{ key: "A", label: "Exp", recommended: true }, { key: "B", label: "Fixed" }], ago: "just now" };
  const one = questionOne(q);
  assert.deepEqual(shape(one), design("question-one"));
  assert.match(JSON.stringify(one.blocks), /Use &lt;b&gt;A&lt;\/b&gt; &amp; B\?/);
  assert.deepEqual(shape(questionSeveral([q, q, q], `${app}/w/acme/decisions`)), design("question-several"));
  assert.deepEqual(shape(answerPost({ answerer: "Marek", url: q.url, title: "T", option: "A · Exp", note: "ok", asker: "Claude Code", board: "Payments v2", card })), design("answer"));
  assert.deepEqual(shape(mentionPost({ actor: "Ana", verb: "mentioned you on", where: "PAY-1", url: card.url, excerpt: "@Marek <hi>", board: "Payments v2", ago: "2 min ago", replyUrl: card.url })), design("mention"));
  assert.deepEqual(shape(reminderPost([{ id: q.id, options: q.options, url: q.url, title: "T", asker: "A", board: "B", waiting: "2 h" }, { id: q.id, options: q.options, url: q.url, title: "T", asker: "A", board: "B", waiting: "2 h" }, { id: q.id, options: q.options, url: q.url, title: "T", asker: "A", board: "B", waiting: "2 h" }], app, `${app}/w/acme/decisions`)), design("reminder"));
  assert.deepEqual(shape(commentPost({ items: [{ actor: "Priya", excerpt: "Layout <B>" }], where: "PAY-1 Retries", url: card.url, replyUrl: card.url, board: "Payments v2", files: 1, ago: "just now", card: true })), design("comment"));
  assert.match(JSON.stringify(commentPost({ items: [{ actor: "Priya", excerpt: "Layout <B>" }], where: "PAY-1", url: card.url, replyUrl: card.url, board: "B", files: 1, ago: "just now", card: true }).blocks), /Layout &lt;B&gt;.*1 file attached/);
  assert.equal(commentPost({ items: [{ actor: "Priya", excerpt: "a" }, { actor: "Marek", excerpt: "b" }], where: "PAY-1", url: card.url, replyUrl: card.url, board: "B", files: 0, ago: "just now", card: true }).text, "2 new comments on PAY-1");
  const reply = chatReplyPost({ agent: "Claude Code · Marek", excerpt: "Done.", from: "northwind/payments · main", before: null, ago: "just now", url: `${app}/app/chat` });
  assert.deepEqual(shape(reply), design("chat-reply"));
  assert.match(JSON.stringify(reply.blocks), /From northwind\/payments · main · just now/);
  const sw = chatReplyPost({ agent: "CC", excerpt: "Yes.", from: "northwind/web · main", before: "northwind/payments · fix", ago: "just now", url: app });
  assert.deepEqual(shape(sw), design("chat-session-switch"));
  assert.equal(sw.text, "CC replied (now from northwind/web · main)");
  assert.match(JSON.stringify(sw.blocks), /Now replying from \*northwind\/web · main\* \(before: northwind\/payments · fix\)/);
  assert.deepEqual(shape(takeoverPost({ agent: "CC", url: q.url, title: "Retry?", where: "northwind/payments · main", why: "The session that asked (x) has ended." })), design("takeover"));
  assert.deepEqual(shape(testPost(app)), design("test"));
  // sealed tokens and signed requests
  const key = Buffer.alloc(32, 9), sealed = seal(key, "bot-token-1");
  assert.notEqual(sealed, "bot-token-1");
  assert.equal(open(key, sealed), "bot-token-1");
  assert.throws(() => open(Buffer.alloc(32, 8), sealed));
  const now = new Date("2026-12-08T12:00:00Z"), ts = String(now.getTime() / 1000), sig = "v0=" + crypto.createHmac("sha256", "s").update(`v0:${ts}:x=1`).digest("hex");
  assert.equal(verifySlack("s", ts, sig, "x=1", now), true);
  assert.equal(verifySlack("s", ts, sig, "x=2", now), false);
  assert.equal(verifySlack("s", ts, sig, "x=1", new Date(now.getTime() + 10 * MIN)), false);
});

test("emails fill the designed files with escaped real values and carry one-click unsubscribe", () => {
  const c = { appUrl: "http://kumiban.test", to: "m@example.test", workspace: "Acme <Labs>", unsubscribeUrl: "http://kumiban.test/unsubscribe/tok" };
  const w = decisionWaitingEmail(c, { decisionUrl: "http://kumiban.test/decision/x", title: "<script>alert(1)</script>", asker: "Bot & Co", board: "Pay", card: { ref: "PAY-1", title: "T", url: "http://kumiban.test/card/k" }, options: [{ key: "A", label: "One", recommended: true }, { key: "B", label: "Two" }, { key: "C", label: "Three" }], byAgent: true });
  assert.ok(!w.html.includes("<script>alert"));
  assert.match(w.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(w.html, /Bot &amp; Co/);
  assert.match(w.html, /C · Three/);
  assert.match(w.html, /in Acme &lt;Labs&gt;\./);
  for (const sample of ["Payments v2", "Marek", "Northwind", "%APP_URL%", "%UNSUBSCRIBE_URL%", "d1"]) assert.ok(!w.html.includes(sample), sample);
  assert.equal(w.subject, "Bot & Co is waiting on you: <script>alert(1)</script>");
  assert.equal(w.headers?.["List-Unsubscribe"], "<http://kumiban.test/unsubscribe/tok>");
  assert.equal(w.headers?.["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.match(w.text, /A · One \(agent's pick\)/);
  const a = decisionAnsweredEmail(c, { decisionUrl: "u", title: "Q", answerer: "Marek Novak", asker: "Claude Code · Ana", agentName: "Claude Code · Ana", board: "Pay", card: null, option: "A · One", note: null });
  assert.equal(a.subject, "Marek answered: Q");
  assert.match(a.html, /Marek answered your agent’s question/);
  assert.ok(!a.html.includes("Go with A") && !a.html.includes("Open card"));
  const m = mentionEmail(c, [{ kind: "mention", actor: "Ana Ruiz", initials: "AR", where: "PAY-1", place: "PAY-1 · T · Pay", time: "12:00", excerpt: "@Marek look", url: "u1" }, { kind: "reply", actor: "Bot", initials: "BO", where: "PAY-1", place: "PAY-1 · T · Pay", time: "12:02", excerpt: "second <i>", url: "u2" }]);
  assert.equal(m.subject, "2 new mentions and replies");
  assert.match(m.html, /second &lt;i&gt;/);
  assert.equal((m.html.match(/class="b-soft bd-line"/g) ?? []).length, 2);
  const r = reminderEmail(c, [{ url: "u1", title: "One", asker: "A", board: "Pay", waiting: "2 h" }, { url: "u2", title: "Two", asker: "B", board: "Ops", waiting: "1 h" }], "2 h");
  assert.equal(r.subject, "2 decisions are waiting on you");
  assert.ok(!r.html.includes("Mobile 3-D Secure") && r.html.includes(">2.</td>") && !r.html.includes(">3.</td>"));
});

test("a question by email: waits until 10 min away, follows the matrix and active hours", async () => {
  const w = await world();
  await w.ask("Which retry strategy?");
  await w.sweep();
  assert.equal(mailsTo(w.h, "ana@example.test").filter((x) => /waiting on you/.test(x.subject)).length, 0, "Ana is in the app");
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  const sent = mailsTo(w.h, "ana@example.test").filter((x) => /waiting on you/.test(x.subject));
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.subject, "Claude Code · Ana is waiting on you: Which retry strategy?");
  assert.match(sent[0]!.text, /http:\/\/kumiban\.test\/w\/[a-z0-9-]+\/decisions\/D-\d+/); // 1.3.0: /w/<short-name>/…
  assert.match(sent[0]!.html, /<span class="c-mut">D-\d+<\/span> · /, "the decision number reaches the email");
  await w.sweep();
  assert.equal(mailsTo(w.h, "ana@example.test").filter((x) => /waiting on you/.test(x.subject)).length, 1, "sent once");

  // email for questions off: nothing
  const p = (await w.ana.get("/api/me/notifications")).json;
  assert.equal(p.saved, false);
  // 1.3.0: the zone is the person's (Settings › Account); one sent with the prefs is ignored, not stored
  assert.equal((await w.ana.put("/api/me/notifications", { ...p.prefs, timeZone: "Mars/Olympus" })).status, 200);
  assert.equal((await w.ana.get("/api/me/notifications")).json.prefs.timeZone, "UTC");
  const off = await w.ana.put("/api/me/notifications", { ...p.prefs, events: { ...p.prefs.events, ask: { email: false, slack: true } } });
  assert.equal(off.status, 200);
  await w.ask("Second question?");
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  assert.equal(mailsTo(w.h, "ana@example.test").filter((x) => /Second question/.test(x.subject)).length, 0);

  // outside active hours: held, then sent (in the summary) when the hours start
  await w.ana.put("/api/me/notifications", { ...p.prefs, activeFrom: 20, activeTo: 22 });
  await w.ask("Third question?");
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  assert.equal(mailsTo(w.h, "ana@example.test").filter((x) => /Third question/.test(x.subject)).length, 0, "held outside hours");
  w.h.clock.advance(8 * 3600e3);
  await w.sweep();
  // 1.13.0: it waited, so it comes in the summary when the hours start
  const sum = mailsTo(w.h, "ana@example.test").filter((x) => /While you were away/.test(x.subject));
  assert.equal(sum.length, 1, "sent when hours start");
  assert.equal(sum[0]!.subject, "While you were away: 1 decision waiting on you");
  assert.match(sum[0]!.text, /Third question/);
  assert.equal((await browser(w.h).get("/api/me/notifications")).status, 401);
  await w.h.close();
});

test("unverified addresses get nothing but the verification email", async () => {
  const w = await world();
  await w.h.db.update(users).set({ emailVerifiedAt: null }).where(eq(users.id, w.user.id));
  const before = w.h.mailer.sent.length;
  await w.ask("Anyone there?");
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  w.h.clock.advance(2 * 3600e3);
  await sendReminders(w.deps, w.h.clock.now());
  assert.equal(w.h.mailer.sent.length, before);
  await w.h.close();
});

test("mentions and replies within 5 minutes become one email; answers go to the agent's owner", async () => {
  const w = await world();
  const inv = await w.ana.post(`/api/workspaces/${w.ws}/invitations`, { email: "marek@example.test", role: "member" });
  assert.equal(inv.status, 201);
  const marek = browser(w.h);
  assert.equal((await marek.post(`/api/invitations/${linkToken(w.h, "marek@example.test", "invite")}/accept`, { name: "Marek Novak", password: "a long passphrase" })).status, 200);
  w.h.clock.advance(11 * MIN);
  await w.ana.post(`/api/cards/${w.card.id}/comments`, { body: "@Marek can you check the dead-letter list?" });
  w.h.clock.advance(1 * MIN);
  await w.ana.post(`/api/cards/${w.card.id}/comments`, { body: "@Marek and the <retry> queue" });
  await w.sweep();
  let ms = mailsTo(w.h, "marek@example.test").filter((x) => /mention/.test(x.subject));
  assert.equal(ms.length, 1);
  assert.equal(ms[0]!.subject, "2 new mentions and replies");
  assert.match(ms[0]!.html, /and the &lt;retry&gt; queue/);
  assert.match(ms[0]!.text, /Open notifications: http:\/\/kumiban.test\/app\?notifications=1/); // mentions-grouped opens the bell
  // a third within 5 minutes of that email waits, then goes on its own
  w.h.clock.advance(2 * MIN);
  await w.ana.post(`/api/cards/${w.card.id}/comments`, { body: "@Marek one more" });
  await w.sweep();
  assert.equal(mailsTo(w.h, "marek@example.test").filter((x) => /mention/.test(x.subject)).length, 1);
  w.h.clock.advance(4 * MIN);
  await w.sweep();
  ms = mailsTo(w.h, "marek@example.test").filter((x) => /mention/.test(x.subject));
  assert.equal(ms.length, 2);
  assert.equal(ms[1]!.subject, "Ana mentioned you on PAY-1");
  await w.h.close();
});

test("one-click unsubscribe turns that type off without signing in", async () => {
  const w = await world();
  await w.ask("Unsubscribe me?");
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  const mail = mailsTo(w.h, "ana@example.test").find((x) => /Unsubscribe me/.test(x.subject))!;
  const url = /^<(.*)>$/.exec(mail.headers!["List-Unsubscribe"]!)![1]!;
  const path = new URL(url).pathname;
  const page = await w.h.app.request(path);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<form method="post">/);
  assert.equal((await w.ana.get("/api/me/notifications")).json.prefs.events.ask.email, true, "GET changes nothing");
  const r = await w.h.app.request(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
  assert.equal(r.status, 200);
  const p = (await w.ana.get("/api/me/notifications")).json.prefs;
  assert.equal(p.events.ask.email, false);
  assert.equal(p.events.mention.email, true, "only that type");
  assert.equal((await w.h.app.request("/unsubscribe/not-a-real-token-at-all", { method: "POST" })).status, 404);
  await w.h.close();
});

// Decision reminders back off per decision and person: the first after 1 h waiting, the next 3 h after that (4 h in),
// then one a day; only inside active hours, where a late one keeps its place in the steps.
const reminders = (h: H) => mailsTo(h, "ana@example.test").filter((x) => /decisions? (is|are) waiting on you$/.test(x.subject));
const remind = (w: Awaited<ReturnType<typeof world>>) => sendReminders(w.deps, w.h.clock.now());
const allDay = { events: { ...DEFAULT_MATRIX, ask: { email: false, slack: false }, reminder: { email: true, slack: true } }, activeFrom: 0, activeTo: 0, timeZone: "UTC", weekdaysOnly: false };

test("reminders back off: after 1 h, then 4 h in, then once a day; not while active in the app", async () => {
  const w = await world();
  await w.ana.put("/api/me/notifications", allDay);
  await w.ask("Still waiting?");
  w.h.clock.advance(30 * MIN);
  await remind(w);
  assert.equal(reminders(w.h).length, 0, "not an hour yet");
  w.h.clock.advance(35 * MIN);
  await w.ana.get("/api/me"); // opened Kumiban this hour
  await remind(w);
  assert.equal(reminders(w.h).length, 0, "opened the app this hour");
  w.h.clock.advance(61 * MIN); // 2 h 06 in
  await remind(w);
  assert.equal(reminders(w.h).length, 1, "first");
  assert.match(reminders(w.h)[0]!.text, /Still waiting\?\n {3}Claude Code · Ana · Payments v2 · waiting 2 h/);
  w.h.clock.advance(60 * MIN);
  await remind(w);
  assert.equal(reminders(w.h).length, 1, "not hourly any more");
  w.h.clock.advance(119 * MIN); // 2 h 59 after the first
  await remind(w);
  assert.equal(reminders(w.h).length, 1, "the second waits 3 h after the first");
  w.h.clock.advance(2 * MIN);
  await remind(w);
  assert.equal(reminders(w.h).length, 2, "second");
  w.h.clock.advance(12 * HOUR);
  await remind(w);
  w.h.clock.advance(11 * HOUR + 58 * MIN);
  await remind(w);
  assert.equal(reminders(w.h).length, 2, "the third waits a day");
  w.h.clock.advance(3 * MIN);
  await remind(w);
  assert.equal(reminders(w.h).length, 3, "third, a day after the second");
  w.h.clock.advance(23 * HOUR);
  await remind(w);
  assert.equal(reminders(w.h).length, 3);
  w.h.clock.advance(HOUR + MIN);
  await remind(w);
  assert.equal(reminders(w.h).length, 4, "then daily");
  await w.h.close();
});

test("reminders: one outside active hours waits for the next start and the steps don't reset", async () => {
  const w = await world();
  await w.ana.put("/api/me/notifications", { ...allDay, activeFrom: 9, activeTo: 17 });
  w.h.clock.advance(2 * HOUR); // 14:00 UTC
  await w.ask("After hours?");
  w.h.clock.advance(HOUR + MIN); // 15:01
  await remind(w);
  assert.equal(reminders(w.h).length, 1, "first, inside active hours");
  w.h.clock.advance(3 * HOUR + 2 * MIN); // 18:03: the second is due, but outside active hours
  await remind(w);
  w.h.clock.advance(5 * HOUR); // 23:03
  await remind(w);
  assert.equal(reminders(w.h).length, 1, "held outside active hours");
  w.h.clock.advance(10 * HOUR); // 09:03 next day
  await remind(w);
  assert.equal(reminders(w.h).length, 2, "sent when the hours start");
  for (const step of [HOUR, 3 * HOUR, 3 * HOUR + 56 * MIN]) { w.h.clock.advance(step); await remind(w); } // 10:03, 13:03, 16:59
  assert.equal(reminders(w.h).length, 2, "the next is a day later, not a fresh 1 h / 4 h");
  w.h.clock.advance(16 * HOUR + 5 * MIN); // 09:04 the day after
  await remind(w);
  assert.equal(reminders(w.h).length, 3, "daily from where it was");
  await w.h.close();
});

test("reminders stop once the decision is answered or withdrawn", async () => {
  const w = await world();
  await w.ana.put("/api/me/notifications", allDay);
  await w.ask("First?");
  await w.ask("Second?");
  w.h.clock.advance(HOUR + MIN);
  await remind(w);
  assert.equal(reminders(w.h).length, 1);
  assert.equal(reminders(w.h)[0]!.subject, "2 decisions are waiting on you");
  const decs = await w.h.db.select().from(decisions);
  const first = decs.find((x) => x.title === "First?")!, second = decs.find((x) => x.title === "Second?")!;
  await w.h.db.update(decisions).set({ status: "resolved" }).where(eq(decisions.id, first.id));
  w.h.clock.advance(3 * HOUR + MIN);
  await remind(w);
  assert.equal(reminders(w.h).length, 2);
  assert.equal(reminders(w.h)[1]!.subject, "1 decision is waiting on you", "the answered one is gone");
  assert.doesNotMatch(reminders(w.h)[1]!.text, /First\?/);
  await w.h.db.update(decisions).set({ status: "withdrawn" }).where(eq(decisions.id, second.id));
  w.h.clock.advance(3 * 24 * HOUR);
  await remind(w);
  assert.equal(reminders(w.h).length, 2, "withdrawn: nothing more");
  await w.h.close();
});

test("reminders: decisions due at once go in one message; each keeps its own steps", async () => {
  const w = await world();
  await w.ana.put("/api/me/notifications", allDay);
  await w.ask("Alpha?");
  await w.ask("Beta?");
  w.h.clock.advance(2 * HOUR);
  await w.ask("Gamma?");
  w.h.clock.advance(MIN);
  await remind(w); // 2 h 01: Alpha and Beta are due for their first
  assert.equal(reminders(w.h).length, 1);
  assert.equal(reminders(w.h)[0]!.subject, "2 decisions are waiting on you");
  w.h.clock.advance(HOUR); // 3 h 01: Gamma's first; Alpha and Beta wait for their second
  await remind(w);
  assert.equal(reminders(w.h).length, 2);
  assert.equal(reminders(w.h)[1]!.subject, "1 decision is waiting on you");
  assert.match(reminders(w.h)[1]!.text, /Gamma\?/);
  w.h.clock.advance(2 * HOUR); // 5 h 01: Alpha and Beta, 3 h after their first, together again
  await remind(w);
  assert.equal(reminders(w.h).length, 3);
  assert.equal(reminders(w.h)[2]!.subject, "2 decisions are waiting on you");
  assert.doesNotMatch(reminders(w.h)[2]!.text, /Gamma\?/);
  await w.h.close();
});

test("Slack: connect, DMs (questions within 2 min become one), test DM, disconnect revokes", async () => {
  const w = await world(true);
  const st = (await w.ana.get("/api/me/notifications")).json;
  assert.deepEqual(st.slack, { available: true, connected: null });
  assert.equal((await w.ana.post("/api/slack/test")).status, 409);
  // a forged callback (no state cookie) connects nothing
  const forged = await w.h.app.request("/api/slack/callback?code=good-code&state=abc", { headers: { cookie: w.ana.cookie } });
  assert.equal(forged.headers.get("location"), "/app?settings=notifications&slack=error");
  await connectSlack(w.h, w.ana);
  const [inst] = await w.h.db.select().from(slackInstallations);
  assert.ok(inst && !inst.botTokenEnc.includes("fake-bot"), "bot token encrypted at rest");
  assert.deepEqual((await w.ana.get("/api/me/notifications")).json.slack.connected, { team: "Northwind Labs", user: "ana" });
  assert.equal(w.fake.dms.length, 1, "a test DM right after connecting");
  assert.equal(w.fake.dms[0]!.msg.text, "Kumiban is connected. This is a test message.");
  w.fake.dms.length = 0;

  await w.ask("First question?");
  await w.sweep();
  assert.equal(w.fake.dms.length, 1, "first question goes right away, even while in the app");
  assert.match(w.fake.dms[0]!.msg.text, /is waiting on you: First question\?/);
  assert.match(JSON.stringify(w.fake.dms[0]!.msg.blocks.find((b) => b.type === "context")), /"text":"D-\d+ · northwind\/payments · main · /, "D-12 first in the context line");
  assert.equal(w.fake.dms[0]!.userId, "U0ANARUIZ");
  await w.ask("Second question?");
  w.h.clock.advance(30e3);
  await w.ask("Third question?");
  await w.sweep();
  assert.equal(w.fake.dms.length, 1, "held inside the 2-minute window");
  w.h.clock.advance(2 * MIN);
  await w.sweep();
  assert.equal(w.fake.dms.length, 2);
  assert.equal(w.fake.dms[1]!.msg.text, "2 new questions for you");

  // Slack off for questions: skipped
  const p = (await w.ana.get("/api/me/notifications")).json.prefs;
  await w.ana.put("/api/me/notifications", { ...p, events: { ...p.events, ask: { email: false, slack: false } } });
  w.h.clock.advance(3 * MIN);
  await w.ask("Fourth?");
  await w.sweep();
  assert.equal(w.fake.dms.length, 2);

  assert.equal((await w.ana.post("/api/slack/test")).status, 200);
  assert.equal(w.fake.dms.at(-1)!.msg.text, "Kumiban is connected. This is a test message.");
  assert.equal((await w.ana.del("/api/slack")).status, 200);
  assert.deepEqual(w.fake.revoked, ["fake-bot-token"]);
  assert.equal((await w.h.db.select().from(slackInstallations)).length, 0);
  assert.equal((await w.ana.post("/api/slack/test")).status, 409);
  await w.h.close();
});

test("Slack: an agent-to-agent takeover once per decision, chat replies name the session (and the switch), comments on what you own", async () => {
  const w = await world(true);
  await connectSlack(w.h, w.ana);
  const texts = () => w.fake.dms.map((x) => x.msg.text);
  const p0 = (await w.ana.get("/api/me/notifications")).json.prefs;
  await w.ana.put("/api/me/notifications", { ...p0, events: { ...p0.events, comment: { email: false, slack: true } } });
  // takeover (v1.3.0: only between agents): the asking agent's sessions end and another agent of Ana's adopts the open
  // question on hello; a second session of the same agent never takes it over
  const q = await w.ask("Which retry strategy?");
  await w.sweep();
  w.h.clock.advance(3 * 60 * MIN);
  const other = await w.ana.post(`/api/workspaces/${w.ws}/agents`, { name: "Codex · Ana", client: "claude_code" });
  const s3 = mcp(w.h, other.json.token);
  await s3.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  w.fake.dms.length = 0;
  const hi = await s3.call("hello", { repo: "northwind/payments", branch: "fix-flags", board_id: "PAY" });
  assert.deepEqual(hi.picked_up.adopted, [q.decision_id]);
  await w.sweep();
  const tk = w.fake.dms.filter((x) => /picked up its question in another session/.test(x.msg.text));
  assert.equal(tk.length, 1);
  assert.match(JSON.stringify(tk[0]!.msg.blocks), /in \*northwind\/payments · fix-flags\*.*The session that asked \(northwind\/payments · main\) has ended/);
  // once per decision
  w.h.clock.advance(3 * MIN);
  await w.sweep();
  assert.equal(w.fake.dms.filter((x) => /picked up its question/.test(x.msg.text)).length, 1);
  // a second session of the first agent, for the chat replies below
  const s2 = mcp(w.h, w.token);
  await s2.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await s2.call("hello", { repo: "northwind/payments", branch: "fix-flags", board_id: "PAY" });
  // a chat reply while away: "From <session>"; the next one from another session: "Now replying from … (before: …)"
  assert.equal((await w.ana.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Status?", boardId: w.boardId })).status, 201);
  const got = await s2.call("read_messages", {});
  await s2.call("send_message", { body: "Dead letters can be replayed.", reply_to: got.direct_messages[0].id });
  w.fake.dms.length = 0;
  await w.sweep();
  assert.equal(texts().filter((t) => /replied/.test(t)).length, 0, "not while active in the app");
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  const r1 = w.fake.dms.find((x) => /replied: Dead letters/.test(x.msg.text));
  assert.ok(r1, texts().join(" | "));
  assert.match(JSON.stringify(r1.msg.blocks), /From northwind\/payments · fix-flags/);
  await w.m.call("send_message", { body: "Welcome copy is on PAY-1." });
  w.h.clock.advance(11 * MIN);
  w.fake.dms.length = 0;
  await w.sweep();
  const r2 = w.fake.dms.find((x) => /now from northwind\/payments · main/.test(x.msg.text));
  assert.ok(r2, texts().join(" | "));
  assert.match(JSON.stringify(r2.msg.blocks), /\(before: northwind\/payments · fix-flags\)/);
  // 1.6.3: Ana's own agent comments twice on a card Ana owns: no DM (the bell keeps both)
  await w.ana.patch(`/api/cards/${w.card.id}`, { ownerId: w.user.id });
  w.fake.dms.length = 0;
  await w.m.call("add_comment", { card_id: w.card.ref, body: "Layout B tested better." });
  await w.m.call("add_comment", { card_id: w.card.ref, body: "Screens attached." });
  await w.sweep();
  assert.equal(w.fake.dms.filter((x) => /comment/.test(x.msg.text)).length, 0, texts().join(" | "));
  const bell = (await w.ana.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications as { type: string }[];
  assert.ok(bell.some((n) => n.type === "comment"), "the bell keeps them");
  await w.h.close();
});

test("Slack off when not configured; email links and Slack requests", async () => {
  const w = await world();
  assert.equal((await w.ana.get("/api/me/notifications")).json.slack.available, false);
  assert.equal((await w.ana.get("/api/slack/install")).status, 404);
  // 1.3.2: the /decision/<id> and /card/<id> redirects are gone (web addresses never carry a uuid)
  assert.notEqual((await w.h.app.request("/decision/abc")).status, 302);
  assert.notEqual((await w.h.app.request("/card/xyz?comment=1")).status, 302);
  assert.equal((await w.h.app.request("/settings/notifications")).headers.get("location"), "/app?settings=notifications");
  assert.equal((await w.h.app.request("/slack/actions", { method: "POST", body: "x" })).status, 404);
  await w.h.close();
  const s = await world(true);
  assert.equal((await s.h.app.request("/slack/actions", { method: "POST", body: "x" })).status, 401);
  await s.h.close();
});

test("nothing goes out about a board the person can no longer see", async () => {
  const w = await world();
  await w.ana.post(`/api/workspaces/${w.ws}/invitations`, { email: "marek@example.test", role: "member" });
  const marek = browser(w.h);
  await marek.post(`/api/invitations/${linkToken(w.h, "marek@example.test", "invite")}/accept`, { name: "Marek Novak", password: "a long passphrase" });
  await w.m.call("ask_person", { card_id: w.card.ref, question: "Secret plan?", to: "Marek", wait_seconds: 0 });
  const r = await w.ana.patch(`/api/boards/${w.boardId}`, { visibility: "private" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  w.h.clock.advance(2 * 3600e3);
  await w.sweep();
  await sendReminders(w.deps, w.h.clock.now());
  assert.equal(mailsTo(w.h, "marek@example.test").filter((x) => /Secret plan|waiting on you/.test(x.subject)).length, 0);
  await w.h.close();
});

/* ---------- the unpicked alert ---------- */
test("unpicked: its own notification type, the unpicked email and Slack DM (not chat-reply or mention), gated by Answers / Chat replies, once", async () => {
  const { sweepUnpicked } = await import("../src/server/pickup.ts");
  const w = await world(true);
  await connectSlack(w.h, w.ana);
  const p = (await w.ana.get("/api/me/notifications")).json.prefs;
  await w.ana.put("/api/me/notifications", { ...p, activeFrom: 0, activeTo: 0 }); // Answers: email off (default), Slack on
  const q = await w.ask("Which retry strategy?");
  assert.equal((await w.ana.post(`/api/decisions/${q.decision_id}/answer`, { option: "A" })).status, 200);
  await w.sweep();
  w.fake.dms.length = 0;
  const before = mailsTo(w.h, "ana@example.test").length;
  w.h.clock.advance(16 * MIN);
  assert.equal((await sweepUnpicked(w.h.db, w.h.clock.now())).decisions, 1);
  const n = (await w.ana.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications as { type: string; actor: { type: string; name: string } }[];
  assert.deepEqual(n.filter((x) => x.type === "unpicked").map((x) => [x.actor.type, x.actor.name]), [["agent", "Claude Code · Ana"]], "a bell row from the agent");
  w.h.clock.advance(11 * MIN); // away from the app
  await w.sweep();
  assert.equal(mailsTo(w.h, "ana@example.test").length, before, "Answers email is off: no email");
  assert.equal(w.fake.dms.length, 1);
  const dm = w.fake.dms[0]!.msg;
  assert.equal(dm.text, "No session of Claude Code · Ana has picked up your answer");
  assert.match(JSON.stringify(dm.blocks), /You answered \*D-\d+\* on \*PAY-1\*/);
  assert.match(JSON.stringify(dm.blocks), />A · Exponential, cap 8/);
  await sweepUnpicked(w.h.db, w.h.clock.now()); await w.sweep();
  assert.equal(w.fake.dms.length, 1, "sent once");

  // a chat message: Chat replies (email on by default) sends the unpicked email, not a chat-reply email
  assert.equal((await w.ana.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Can you check the empty states?" })).status, 201);
  w.h.clock.advance(16 * MIN);
  assert.equal((await sweepUnpicked(w.h.db, w.h.clock.now())).messages, 1);
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  const mails = mailsTo(w.h, "ana@example.test").slice(before);
  assert.deepEqual(mails.map((x) => x.subject), ["No session of Claude Code · Ana has picked up your message"]);
  assert.match(mails[0]!.text, /Can you check the empty states\?/);
  assert.equal(w.fake.dms.length, 2);
  assert.equal(w.fake.dms[1]!.msg.text, "No session of Claude Code · Ana has picked up your message");

  // Chat replies off for email: the next one goes to Slack only; picked up in between: nothing at all
  await w.ana.put("/api/me/notifications", { ...p, activeFrom: 0, activeTo: 0, events: { ...p.events, chat: { email: false, slack: true } } });
  assert.equal((await w.ana.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Second?" })).status, 201);
  w.h.clock.advance(16 * MIN);
  await sweepUnpicked(w.h.db, w.h.clock.now());
  await w.m.call("read_messages", {}); // picked up before delivery
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  const unp = (t: string) => /^No session of/.test(t);
  assert.equal(mailsTo(w.h, "ana@example.test").filter((x) => unp(x.subject)).length, 1);
  assert.equal(w.fake.dms.filter((x) => unp(x.msg.text)).length, 2, "picked up since: the alert is dropped");
  await w.h.close();
});

// 1.10.2: your own agent's actions are yours: its mentions and replies send no email or Slack (the bell keeps
// them); another person's mention still emails
test("your own agent's mention sends nothing; another person's mention still emails", async () => {
  const w = await world(true);
  await connectSlack(w.h, w.ana);
  const p0 = (await w.ana.get("/api/me/notifications")).json.prefs;
  await w.ana.put("/api/me/notifications", { ...p0, events: { ...p0.events, mention: { email: true, slack: true } } });
  const inv = await w.ana.post(`/api/workspaces/${w.ws}/invitations`, { email: "marek@example.test", role: "member" });
  assert.equal(inv.status, 201);
  const marek = browser(w.h);
  assert.equal((await marek.post(`/api/invitations/${linkToken(w.h, "marek@example.test", "invite")}/accept`, { name: "Marek Novak", password: "a long passphrase" })).status, 200);
  w.fake.dms.length = 0;
  await w.m.call("add_comment", { card_id: w.card.ref, body: "@Ana the retry tests pass." });
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  assert.equal(mailsTo(w.h, "ana@example.test").filter((x) => /mention/i.test(x.subject)).length, 0, "no email for her own agent's mention");
  assert.equal(w.fake.dms.filter((x) => /mention/i.test(x.msg.text)).length, 0, "no Slack DM either");
  await marek.post(`/api/cards/${w.card.id}/comments`, { body: "@Ana can you check the dead-letter list?" });
  await w.sweep();
  const ms = mailsTo(w.h, "ana@example.test").filter((x) => /mention/i.test(x.subject));
  assert.equal(ms.length, 1, "another person's mention still emails");
  assert.match(ms[0]!.subject, /Marek mentioned you/);
  assert.doesNotMatch(ms[0]!.text, /retry tests pass/);
  const bell = (await w.ana.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications as { type: string; text: string }[];
  assert.equal(bell.filter((n) => n.type === "mention").length, 2, "the bell keeps both");
  await w.h.close();
});

// 1.10.2: held outside active hours, then read in the app before they start: nothing goes out
test("an item read before active hours start sends nothing", async () => {
  const w = await world();
  const p = (await w.ana.get("/api/me/notifications")).json.prefs;
  await w.ana.put("/api/me/notifications", { ...p, activeFrom: 20, activeTo: 22 });
  const q = await w.ask("Read before the hours start?");
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  assert.equal(mailsTo(w.h, "ana@example.test").filter((x) => /Read before/.test(x.subject)).length, 0, "held outside hours");
  assert.equal((await w.ana.post(`/api/decisions/${q.decision_id}/read`, { read: true })).status, 200);
  w.h.clock.advance(8 * 3600e3);
  await w.sweep();
  assert.equal(mailsTo(w.h, "ana@example.test").filter((x) => /Read before/.test(x.subject)).length, 0, "read in the app: no email when the hours start");
  await w.h.close();
});

// 1.10.2: opening a decision reads every notification about it for that person, the answer too, so an answer
// already seen in the app never emails; an unread one still does. 1.15.7: questions Ana asked herself (an answer to
// her agent's question never emails, below)
test("an answer read in the app before the send emails nothing; an unread answer still emails", async () => {
  const w = await world();
  const marek = await joinMarek(w);
  const p0 = (await w.ana.get("/api/me/notifications")).json.prefs;
  await w.ana.put("/api/me/notifications", { ...p0, events: { ...p0.events, answer: { email: true, slack: true } } }); // off by default
  const seen = await askedBy(w, "user", w.user.id, marek.id, "Seen answer?"), unseen = await askedBy(w, "user", w.user.id, marek.id, "Unseen answer?");
  assert.equal((await marek.b.post(`/api/decisions/${seen}/answer`, { option: "A" })).status, 200);
  assert.equal((await marek.b.post(`/api/decisions/${unseen}/answer`, { option: "A" })).status, 200);
  // Ana opens the first decision in the app
  assert.equal((await w.ana.post(`/api/decisions/${seen}/read`, { read: true })).status, 200);
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  const toAna = (t: string) => mailsTo(w.h, "ana@example.test").filter((x) => x.text.includes(t)).length;
  assert.equal(toAna("Seen answer?"), 0, "read in the app: no email");
  assert.equal(toAna("Unseen answer?"), 1, "unread: still emails");
  await w.h.close();
});

async function joinMarek(w: Awaited<ReturnType<typeof world>>) {
  const inv = await w.ana.post(`/api/workspaces/${w.ws}/invitations`, { email: "marek@example.test", role: "member" });
  assert.equal(inv.status, 201);
  const b = browser(w.h);
  assert.equal((await b.post(`/api/invitations/${linkToken(w.h, "marek@example.test", "invite")}/accept`, { name: "Marek Novak", password: "a long passphrase" })).status, 200);
  const [u] = await w.h.db.select({ id: users.id }).from(users).where(eq(users.email, "marek@example.test"));
  return { b, id: u!.id };
}
// a decision asked by a person (people have no ask route; the rows exist, SPEC §5) or by an agent
async function askedBy(w: Awaited<ReturnType<typeof world>>, fromType: "user" | "agent", fromId: string, toId: string, title: string) {
  const [d] = await w.h.db.insert(decisions).values({ workspaceId: w.ws, boardId: w.boardId, cardId: w.card.id, fromType, fromId, toId, title, options: [{ key: "A", label: "Yes" }, { key: "B", label: "No" }] }).returning();
  return d!.id;
}

// 1.15.7 (KB-73): the answer to a question your agent asked, and comments on that decision, reach you through the bell
// and the workspace channel, never by email or Slack DM; a question you asked yourself still does both. The unpicked
// alert (the agent not acting on your answer) still goes out: "unpicked: its own notification type…" above.
test("your agent's question: its answer and comments email and DM nothing (bell and channel keep them); your own question still does", async () => {
  const w = await world(true);
  await connectSlack(w.h, w.ana);
  // the workspace channel follows Decision answered and Decision commented
  const inst = await w.ana.get(`/api/workspaces/${w.ws}/slack/install`);
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const state = new URL(inst.json.url).searchParams.get("state")!;
  assert.equal((await w.h.app.request(`/api/slack/callback?code=good-code&state=${encodeURIComponent(state)}`, { headers: { cookie: w.ana.cookie } })).status, 302);
  const mp = await w.ana.post(`/api/workspaces/${w.ws}/slack/mappings`, { boardId: w.boardId, channelId: "C0GENERAL", events: ["decision.answered", "decision.commented"] });
  assert.equal(mp.status, 201, JSON.stringify(mp.json));
  const p0 = (await w.ana.get("/api/me/notifications")).json.prefs;
  const on = { email: true, slack: true };
  await w.ana.put("/api/me/notifications", { ...p0, activeFrom: 0, activeTo: 0, events: { ...p0.events, answer: on, comment: on } });
  const marek = await joinMarek(w);
  // answers: the agent's question to Marek, and Ana's own
  const mine = await askedBy(w, "user", w.user.id, marek.id, "Own question answered?");
  const agents = (await w.m.call("ask_person", { card_id: w.card.ref, question: "Agent question answered?", to: "Marek Novak", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 })).decision_id as string;
  // comments: on the agent's question to Ana, and on her own question to herself
  const agentToAna = (await w.ask("Agent question discussed?")).decision_id as string;
  const mineToAna = await askedBy(w, "user", w.user.id, w.user.id, "Own question discussed?");
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  w.fake.dms.length = 0;
  const before = mailsTo(w.h, "ana@example.test").length;
  for (const id of [mine, agents]) assert.equal((await marek.b.post(`/api/decisions/${id}/answer`, { option: "A" })).status, 200);
  for (const id of [agentToAna, mineToAna]) assert.equal((await marek.b.post(`/api/decisions/${id}/messages`, { body: "Dead-letter list checked" })).status, 201);
  w.h.clock.advance(11 * MIN);
  await w.sweep();
  const mails = mailsTo(w.h, "ana@example.test").slice(before), dms = w.fake.dms.map((x) => JSON.stringify(x.msg));
  const has = (xs: string[], t: string) => xs.filter((x) => x.includes(t)).length;
  const mailText = mails.map((x) => x.text);
  assert.equal(has(mailText, "Own question answered?"), 1, "her own question's answer emails");
  assert.equal(has(dms, "Own question answered?"), 1, "and DMs");
  assert.equal(has(mailText, "Own question discussed?"), 1, "a comment on her own question emails");
  assert.equal(has(dms, "Own question discussed?"), 1, "and DMs");
  assert.equal(has(mailText, "Agent question"), 0, "nothing by email about her agent's questions");
  assert.equal(has(dms, "Agent question"), 0, "nor by Slack DM");
  // the bell keeps all four
  const bell = (await w.ana.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications as { type: string; text: string }[];
  assert.deepEqual(bell.filter((n) => n.type === "answer").map((n) => n.text).sort(), ["Marek Novak answered: Agent question answered?", "Marek Novak answered: Own question answered?"]);
  assert.equal(bell.filter((n) => n.type === "comment").length, 2, "both comments in the bell");
  // the channel still posts the agent's question being answered and discussed
  await deliverSlackPosts({ db: w.h.db, env: w.h.env, slack: w.fake }, w.h.clock.now());
  const posts = w.fake.posts.filter((x) => x.channel === "C0GENERAL").map((x) => JSON.stringify(x.msg));
  assert.equal(has(posts, "Agent question answered?"), 1, "channel: the answer");
  assert.equal(has(posts, "Agent question discussed?"), 1, "channel: the comment");
  await w.h.close();
});
