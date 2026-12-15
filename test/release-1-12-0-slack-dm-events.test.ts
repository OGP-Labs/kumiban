// SPDX-License-Identifier: FSL-1.1-MIT
// 1.12.0: asking Kumiban in the Slack DM. POST /api/slack/events answers url_verification, stores each
// message.im once per event_id (Slack retries), ignores bots, edits and the app's own messages, and the slack-inbound
// job replies: keyword commands, only what the person can see in their link's workspace, escaped, rate limited.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { slackInbound, slackLinks } from "../src/server/db/schema.ts";
import { parseCommand, REPLY_LIMIT } from "../src/server/slack/inbound.ts";
import { handlers } from "../src/server/handlers.ts";
import { httpSlack } from "../src/server/notify/slack.ts";
import { ANA, BEN, BOT, slackPost, dm, dmsTo, world } from "./release-1-12-0-slack-dm-world.ts";

test("url_verification gets its challenge back", async () => {
  const w = await world();
  const r = await slackPost(w.h, "/api/slack/events", JSON.stringify({ type: "url_verification", challenge: "test-challenge-value", token: "x" }));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { challenge: "test-challenge-value" });
});

test("a DM is stored once per event_id: Slack's retry is a no-op, and the job replies once with its text cleared", async () => {
  const w = await world();
  assert.equal((await dm(w, ANA, "help", { eventId: "EvRetry" })).status, 200);
  assert.equal((await dm(w, ANA, "help", { eventId: "EvRetry", headers: { "x-slack-retry-num": "1", "x-slack-retry-reason": "http_timeout" } })).status, 200);
  assert.equal((await w.h.db.select().from(slackInbound)).length, 1);
  const out = await w.inbound();
  assert.equal(out.replies, 1);
  assert.equal(dmsTo(w, ANA).length, 1);
  const [row] = await w.h.db.select().from(slackInbound);
  assert.ok(row?.doneAt);
  assert.equal(row?.text, "", "the message text isn't kept after the reply");
  assert.equal((await w.inbound()).replies, 0, "a second sweep replies to nothing");
  // the same handler every driver runs, with an event's payload naming one row
  await dm(w, ANA, "help", { eventId: "EvOne" });
  assert.deepEqual(await handlers["slack-inbound"]({ db: w.h.db, env: w.h.env, slack: w.fake, now: w.h.clock.now }, w.h.clock.now(), { id: "EvOne" }), { replies: 1, limited: 0, pruned: 0 });
  // kept a day, then pruned
  w.h.clock.advance(25 * 3600e3);
  assert.equal((await w.inbound()).pruned, 2);
});

test("bot messages, edits, the app's own messages and other channels are ignored", async () => {
  const w = await world();
  await dm(w, ANA, "help", { event: { bot_id: "B0X" } });
  await dm(w, ANA, "help", { event: { subtype: "message_changed" } });
  await dm(w, BOT, "help");
  await dm(w, ANA, "help", { event: { channel_type: "channel" } });
  await dm(w, ANA, "help", { event: { app_id: "A0X" } });
  await dm(w, ANA, "help", { event: { type: "app_mention" } });
  assert.equal((await w.h.db.select().from(slackInbound)).length, 0);
  await w.inbound();
  assert.equal(w.fake.dms.length, 0);
});

test("commands are keyword matches; unknown text gets help", () => {
  assert.equal(parseCommand("decisions"), "decisions");
  assert.equal(parseCommand("What’s waiting on me?"), "decisions");
  assert.equal(parseCommand("whats waiting"), "decisions");
  assert.equal(parseCommand("my cards"), "cards");
  assert.equal(parseCommand("Cards please"), "cards");
  assert.equal(parseCommand("mentions"), "mentions");
  assert.equal(parseCommand("unread"), "unread");
  assert.equal(parseCommand("help"), "help");
  assert.equal(parseCommand("tell me a joke"), "help");
});

test("each command lists only what that person can see, in their link's workspace, with links into Kumiban", async () => {
  const w = await world();
  // visible to Ben (PAY) and hidden from him (SEC is private to Ana; rows there name him as if he was taken off it)
  await w.ask(w.pay.id, null, w.ben, "Visible decision");
  await w.ask(w.sec.id, null, w.ben, "Hidden decision");
  const vis = await w.card(w.pay.id, "Visible card", w.ben);
  const hid = await w.card(w.sec.id, "Hidden card", w.ben);
  await w.note(w.ben, vis.id, "Ana Ruiz mentioned you on visible");
  await w.note(w.ben, hid.id, "Ana Ruiz mentioned you on hidden");
  await w.note(w.ben, vis.id, "Ana Ruiz commented on visible", "comment");
  // Ben's own other workspace: not the one his Slack link was made from
  const other = (await w.benB.post("/api/workspaces", { name: "Side project" })).json.workspace.id as string;
  const sideBoard = (await w.benB.post(`/api/workspaces/${other}/boards`, { name: "Side", prefix: "SIDE" })).json.board.id as string;
  await w.card(sideBoard, "Other workspace card", w.ben, other);
  for (const text of ["decisions", "my cards", "mentions", "unread"]) await dm(w, BEN, text);
  await w.inbound();
  const [dec, cardsReply, mentions, unread] = dmsTo(w, BEN) as [string, string, string, string];
  assert.match(dec, /1 decision is waiting on you\* in Northwind/);
  assert.match(dec, /<http:\/\/kumiban\.test\/w\/[a-z0-9-]+\/decisions\/D-1\|Visible decision>/);
  assert.match(cardsReply, /Visible card/);
  assert.match(cardsReply, /\?card=PAY-\d+\|PAY-\d+ Visible card>/);
  assert.match(mentions, /mentioned you on visible/);
  assert.ok(!/commented/.test(mentions), "a comment isn't a mention");
  assert.match(unread, /mentioned you on visible/);
  assert.match(unread, /commented on visible/);
  for (const r of [dec, cardsReply, mentions, unread]) {
    assert.ok(!/Hidden|hidden|SEC-|Other workspace/.test(r), r);
  }
  // Ana sees SEC: her lists include what's there
  await w.ask(w.sec.id, null, w.anaId, "Ana's secret decision");
  await dm(w, ANA, "decisions");
  await w.inbound();
  assert.match(dmsTo(w, ANA).at(-1)!, /Ana's secret decision/);
  // with the link pointing at the other workspace, Ben's cards come from there
  await w.h.db.update(slackLinks).set({ workspaceId: other }).where(eq(slackLinks.userId, w.ben));
  await dm(w, BEN, "my cards");
  await w.inbound();
  assert.match(dmsTo(w, BEN).at(-1)!, /Other workspace card/);
  assert.ok(!/Visible card/.test(dmsTo(w, BEN).at(-1)!));
});

test("empty lists, help for unknown text, more than 10 items, and an unlinked Slack user", async () => {
  const w = await world();
  await dm(w, BEN, "decisions");
  await dm(w, BEN, "what is the weather");
  for (let i = 0; i < 12; i++) await w.card(w.pay.id, `Card ${i}`, w.anaId);
  await dm(w, ANA, "my cards");
  await dm(w, "U0STRANGER", "decisions");
  await w.inbound();
  const [none, help] = dmsTo(w, BEN) as [string, string];
  assert.equal(none, "Nothing is waiting on you in Northwind.");
  assert.match(help, /^Ask me:/);
  assert.match(help, /\*decisions\*/);
  assert.match(help, /only show what you can see there/);
  const many = dmsTo(w, ANA)[0]!;
  assert.equal((many.match(/^• /gm) ?? []).length, 10);
  assert.match(many, /\(12\)/);
  assert.match(many, /…and 2 more in Kumiban>/);
  assert.match(dmsTo(w, "U0STRANGER")[0]!, /Connect Slack in Kumiban first/);
});

test("what people and agents wrote is escaped: no links, mentions or @channel can come through", async () => {
  const w = await world();
  await w.ask(w.pay.id, null, w.ben, "<!channel> ship it & <@U0ANA> <https://evil.example|click> a|b");
  await dm(w, BEN, "decisions");
  await w.inbound();
  const r = dmsTo(w, BEN)[0]!;
  assert.ok(!r.includes("<!channel>") && !r.includes("<@U0ANA>") && !r.includes("<https://evil"), r);
  assert.match(r, /&lt;!channel&gt; ship it &amp; &lt;@U0ANA&gt; &lt;https:\/\/evil\.example¦click&gt; a¦b>/);
});

test("replies are rate limited per person", async () => {
  const w = await world();
  for (let i = 0; i <= REPLY_LIMIT.n; i++) await dm(w, BEN, "help");
  const out = await w.inbound();
  assert.deepEqual([out.replies, out.limited], [REPLY_LIMIT.n, 1]);
  assert.equal(dmsTo(w, BEN).length, REPLY_LIMIT.n);
  w.h.clock.advance(REPLY_LIMIT.windowMs + 1);
  await dm(w, BEN, "help");
  assert.equal((await w.inbound()).replies, 1);
});

test("Connect Slack asks for im:history and ties the link to the workspace it was pressed in (members only)", async () => {
  const url = new URL(httpSlack(async () => { throw new Error("no network in tests"); }).authorizeUrl({ clientId: "c", redirectUri: "http://kumiban.test/api/slack/callback", state: "s" }));
  assert.deepEqual(url.searchParams.get("scope")?.split(","), ["chat:write", "im:write", "users:read", "im:history"]);
  const w = await world();
  const connect = async (query: string) => {
    const r = await w.h.app.request(`/api/slack/install${query}`, { headers: { cookie: w.ana.cookie } });
    assert.equal(r.status, 302);
    const state = new URL(r.headers.get("location")!).searchParams.get("state")!;
    const cookie = /kumiban_slack_state=([^;]+)/.exec(r.headers.get("set-cookie") ?? "")![1]!;
    const cb = await w.h.app.request(`/api/slack/callback?code=good-code&state=${state}`, { headers: { cookie: `${w.ana.cookie}; kumiban_slack_state=${cookie}` } });
    assert.equal(cb.headers.get("location"), "/app?settings=notifications&slack=connected");
    return (await w.h.db.select().from(slackLinks).where(eq(slackLinks.userId, w.anaId)))[0]!;
  };
  assert.equal((await connect(`?workspace=${w.ws}`)).workspaceId, w.ws);
  assert.equal((await connect("")).workspaceId, null);
  assert.equal((await connect("?workspace=00000000-0000-4000-8000-000000000009")).workspaceId, null, "not a member there: ignored");
});
