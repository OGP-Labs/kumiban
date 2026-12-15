// SPDX-License-Identifier: FSL-1.1-MIT
// 1.12.0: Slack channels, set up once per workspace by owners and admins. Permissions (members and guests
// refused), the workspace install's signed OAuth state, channel mapping CRUD with the unique rule, the channel picker
// (paged, cached), private boards never posting, escaping what people wrote, retries on 429 and 5xx, a broken channel,
// and the migration's tables and constraints. A fake Slack, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { and, eq, sql } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { auditLog, slackChannels, slackInstallations, slackLinks, slackPosts, slackWorkspaces, workspaces } from "../src/server/db/schema.ts";
import { FakeSlack, SlackError, WORKSPACE_SCOPES } from "../src/server/notify/slack.ts";
import { SLACK_EVENTS, signSlackState, verifySlackState } from "../src/server/slack-channels.ts";
import { deliverSlackPosts, noPing } from "../src/server/slack-posts.ts";
import { WEBHOOK_EVENTS } from "../src/server/webhooks.ts";
import { handlers } from "../src/server/handlers.ts";
import { CRONS, QUEUES } from "../src/server/inngest.ts";
import { GROUP_OF, JOB_EVENTS } from "../src/server/job-events.ts";

const SLACK = { clientId: "cid", clientSecret: "csecret", signingSecret: "ssecret", tokenKey: Buffer.alloc(32, 3) };
type B = ReturnType<typeof browser>;

async function join(h: H, ana: B, ws: string, email: string, role: "admin" | "member" | "guest", ip: string, boardId?: string) {
  const inv = await ana.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(inv.status, 201, JSON.stringify(inv.json));
  const b = browser(h, ip);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: `${role} person`, password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return b;
}
async function world(o: { slack?: boolean } = {}) {
  const fake = new FakeSlack();
  const h = await harness(o.slack === false ? {} : { slack: SLACK }, undefined, o.slack === false ? undefined : fake);
  const { b: ana, workspaceId: ws, user } = await setUp(h);
  const boardId = (await ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const lists = (await ana.get(`/api/boards/${boardId}`)).json.lists as { id: string; name: string }[];
  const cardId = (await ana.post(`/api/lists/${lists[0]!.id}/cards`, { title: "Refund flow" })).json.card.id as string;
  const admin = await join(h, ana, ws, "ad@example.test", "admin", "203.0.113.2");
  const member = await join(h, ana, ws, "me@example.test", "member", "203.0.113.3");
  const guest = await join(h, ana, ws, "gu@example.test", "guest", "203.0.113.4", boardId);
  const deps = { db: h.db, env: h.env, slack: fake };
  const sweep = () => deliverSlackPosts(deps, h.clock.now());
  return { h, fake, ana, admin, member, guest, ws, user, boardId, lists, cardId, deps, sweep };
}
type W = Awaited<ReturnType<typeof world>>;
// Settings › Slack › Connect, then back from Slack
async function connect(w: W, b: B = w.ana) {
  const r = await b.get(`/api/workspaces/${w.ws}/slack/install`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const state = new URL(r.json.url).searchParams.get("state")!;
  const cb = await w.h.app.request(`/api/slack/callback?code=good-code&state=${encodeURIComponent(state)}`, { headers: { cookie: b.cookie } });
  assert.equal(cb.status, 302);
  return cb.headers.get("location");
}
async function map(w: W, o: { boardId?: string | null; channelId?: string; events?: string[] } = {}) {
  return w.ana.post(`/api/workspaces/${w.ws}/slack/mappings`, { boardId: o.boardId === undefined ? null : o.boardId, channelId: o.channelId ?? "C0GENERAL", events: o.events ?? SLACK_EVENTS });
}

test("permissions: owners and admins manage Slack; members and guests are refused on every route", async () => {
  const w = await world();
  assert.equal(await connect(w, w.admin), "/w/northwind?settings=slack&slack=connected", "an admin connects");
  const m = (await map(w)).json.mapping;
  const routes: [string, string, unknown?][] = [
    ["GET", `/api/workspaces/${w.ws}/slack`], ["GET", `/api/workspaces/${w.ws}/slack/install`], ["GET", `/api/workspaces/${w.ws}/slack/channels`],
    ["DELETE", `/api/workspaces/${w.ws}/slack`], ["POST", `/api/workspaces/${w.ws}/slack/mappings`, { boardId: null, channelId: "C0RELEASES", events: ["card.created"] }],
    ["PATCH", `/api/workspaces/${w.ws}/slack/mappings/${m.id}`, { events: ["card.created"] }], ["DELETE", `/api/workspaces/${w.ws}/slack/mappings/${m.id}`],
  ];
  for (const b of [w.member, w.guest]) {
    for (const [method, path, body] of routes) {
      const r = method === "GET" ? await b.get(path) : method === "POST" ? await b.post(path, body) : method === "PATCH" ? await b.patch(path, body) : await b.del(path);
      assert.equal(r.status, 403, `${method} ${path}`);
    }
  }
  assert.equal((await w.h.db.select().from(slackChannels)).length, 1, "nothing changed");
  assert.equal((await w.admin.get(`/api/workspaces/${w.ws}/slack`)).status, 200);
  // a member's own workspace install state can't connect it either
  const st = signSlackState(SLACK.tokenKey, w.ws, (await w.member.get("/api/me")).json.user.id, w.h.clock.now());
  const cb = await w.h.app.request(`/api/slack/callback?code=good-code&state=${encodeURIComponent(st)}`, { headers: { cookie: w.member.cookie } });
  assert.equal(cb.headers.get("location"), "/app?settings=slack&slack=error");
  await w.h.close();
});

test("OAuth: the workspace install asks for the channel scopes with a signed state for this workspace and person", async () => {
  const w = await world();
  const r = await w.ana.get(`/api/workspaces/${w.ws}/slack/install`);
  assert.deepEqual(w.fake.scopes, WORKSPACE_SCOPES);
  assert.deepEqual(WORKSPACE_SCOPES, ["chat:write", "chat:write.public", "channels:read"]);
  const state = new URL(r.json.url).searchParams.get("state")!;
  const st = verifySlackState(SLACK.tokenKey, state, w.h.clock.now());
  assert.equal(st?.kind, "workspace");
  assert.equal(st?.ws, w.ws);
  assert.equal(st?.user, w.user.id);
  // tampered, another key, expired, or the personal flow's plain token: not a workspace state
  const [p, sig] = state.split(".");
  const other = JSON.parse(Buffer.from(p!, "base64url").toString());
  assert.equal(verifySlackState(SLACK.tokenKey, `${Buffer.from(JSON.stringify({ ...other, ws: "00000000-0000-4000-8000-000000000000" })).toString("base64url")}.${sig}`, w.h.clock.now()), null);
  assert.equal(verifySlackState(Buffer.alloc(32, 9), state, w.h.clock.now()), null);
  assert.equal(verifySlackState(SLACK.tokenKey, state, new Date(w.h.clock.now().getTime() + 11 * 60e3)), null);
  assert.equal(verifySlackState(SLACK.tokenKey, "plainrandomtoken", w.h.clock.now()), null);
  // another person's state: refused
  const cb = await w.h.app.request(`/api/slack/callback?code=good-code&state=${encodeURIComponent(state)}`, { headers: { cookie: w.admin.cookie } });
  assert.equal(cb.headers.get("location"), "/app?settings=slack&slack=error");
  assert.equal((await w.h.db.select().from(slackWorkspaces)).length, 0);
  // denied in Slack
  const denied = await w.h.app.request(`/api/slack/callback?error=access_denied&state=${encodeURIComponent(state)}`, { headers: { cookie: w.ana.cookie } });
  assert.equal(denied.headers.get("location"), "/w/northwind?settings=slack&slack=denied");
  // connected: the token sealed, the person and time kept, an audit row
  assert.equal(await connect(w), "/w/northwind?settings=slack&slack=connected");
  const [inst] = await w.h.db.select().from(slackInstallations);
  assert.ok(inst && !inst.botTokenEnc.includes("fake-bot"));
  const [conn] = await w.h.db.select().from(slackWorkspaces);
  assert.equal(conn!.workspaceId, w.ws);
  assert.equal(conn!.connectedBy, w.user.id);
  assert.equal(conn!.installationId, inst!.id);
  const s = (await w.ana.get(`/api/workspaces/${w.ws}/slack`)).json;
  assert.equal(s.configured, true);
  assert.deepEqual({ team: s.connected.team, by: s.connected.by }, { team: "Northwind Labs", by: "Ana Ruiz" });
  assert.deepEqual(s.events, SLACK_EVENTS);
  assert.ok((await w.h.db.select().from(auditLog).where(eq(auditLog.action, "slack_workspace_connected"))).some((a) => a.workspaceId === w.ws && a.actorId === w.user.id));
  // the personal flow still works next to it, on the same Slack installation
  const pi = await w.h.app.request("/api/slack/install", { headers: { cookie: w.ana.cookie } });
  const ps = new URL(pi.headers.get("location")!).searchParams.get("state")!;
  const pc = await w.h.app.request(`/api/slack/callback?code=good-code&state=${ps}`, { headers: { cookie: `${w.ana.cookie}; kumiban_slack_state=${ps}` } });
  assert.equal(pc.headers.get("location"), "/app?settings=notifications&slack=connected");
  assert.equal((await w.h.db.select().from(slackInstallations)).length, 1);
  assert.equal((await w.h.db.select().from(slackLinks)).length, 1);
  // disconnecting the person keeps the installation the workspace uses; disconnecting the workspace then revokes it
  assert.equal((await w.ana.del("/api/slack")).status, 200);
  assert.equal(w.fake.revoked.length, 0);
  assert.equal((await w.h.db.select().from(slackInstallations)).length, 1);
  await map(w);
  assert.equal((await w.ana.del(`/api/workspaces/${w.ws}/slack`)).status, 200);
  assert.equal(w.fake.revoked.length, 1);
  assert.equal((await w.h.db.select().from(slackInstallations)).length, 0);
  assert.equal((await w.h.db.select().from(slackChannels)).length, 0, "its channels go with it");
  assert.ok((await w.h.db.select().from(auditLog).where(eq(auditLog.action, "slack_workspace_disconnected"))).length === 1);
  await w.h.close();
});

test("without the Slack app on the server: configured false, and connect is a 404", async () => {
  const w = await world({ slack: false });
  const s = (await w.ana.get(`/api/workspaces/${w.ws}/slack`)).json;
  assert.equal(s.configured, false);
  assert.equal(s.connected, null);
  assert.equal((await w.ana.get(`/api/workspaces/${w.ws}/slack/install`)).status, 404);
  await w.h.close();
});

test("channel picker: public channels only, paged, cached a minute", async () => {
  const w = await world();
  assert.equal((await w.ana.get(`/api/workspaces/${w.ws}/slack/channels`)).status, 409, "connect first");
  await connect(w);
  w.fake.channels.push({ id: "C0SECRET", name: "secret", isPrivate: true, isArchived: false }, { id: "C0OLD", name: "old", isPrivate: false, isArchived: true }, { id: "C0ALPHA", name: "alpha", isPrivate: false, isArchived: false });
  w.fake.pageSize = 2;
  const p1 = (await w.ana.get(`/api/workspaces/${w.ws}/slack/channels`)).json;
  assert.deepEqual(p1.channels.map((c: { name: string }) => c.name), ["general", "releases"]);
  assert.equal(p1.next, "2");
  const p2 = (await w.ana.get(`/api/workspaces/${w.ws}/slack/channels?cursor=${p1.next}`)).json;
  assert.deepEqual(p2.channels.map((c: { name: string }) => c.name), ["alpha"]);
  assert.equal(p2.next, "");
  const calls = w.fake.listCalls;
  await w.ana.get(`/api/workspaces/${w.ws}/slack/channels`);
  assert.equal(w.fake.listCalls, calls, "cached");
  w.h.clock.advance(61e3);
  await w.ana.get(`/api/workspaces/${w.ws}/slack/channels`);
  assert.equal(w.fake.listCalls, calls + 1, "fetched again after a minute");
  await w.h.close();
});

test("mapping CRUD: validated, one board can't map to the same channel twice, every change audited", async () => {
  const w = await world();
  assert.equal((await map(w)).status, 409, "connect first");
  await connect(w);
  const bad = async (body: Record<string, unknown>, status = 400) => assert.equal((await w.ana.post(`/api/workspaces/${w.ws}/slack/mappings`, body)).status, status, JSON.stringify(body));
  await bad({ boardId: null, channelId: "C0GENERAL", events: [] });
  await bad({ boardId: null, channelId: "C0GENERAL", events: ["message.created"] }); // chat stays private
  await bad({ boardId: null, channelId: "C0GENERAL", events: ["card.updated"] });
  await bad({ boardId: null, channelId: "not a channel", events: ["card.created"] });
  await bad({ boardId: null, channelId: "C0NOSUCH", events: ["card.created"] });
  await bad({ boardId: "00000000-0000-4000-8000-000000000000", channelId: "C0GENERAL", events: ["card.created"] });
  w.fake.channels.push({ id: "C0OLD", name: "old", isPrivate: false, isArchived: true });
  await bad({ boardId: null, channelId: "C0OLD", events: ["card.created"] });
  const priv = (await w.ana.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private" })).json.board.id;
  await bad({ boardId: priv, channelId: "C0GENERAL", events: ["card.created"] });

  const a = await map(w, { boardId: w.boardId, events: ["card.created", "card.created", "comment.created"] });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  assert.deepEqual({ ...a.json.mapping, id: 0, createdAt: 0 }, { id: 0, createdAt: 0, boardId: w.boardId, board: "Payments", channelId: "C0GENERAL", channelName: "general", events: ["card.created", "comment.created"], brokenAt: null, brokenReason: null });
  assert.equal((await map(w, { boardId: w.boardId })).status, 409, "the same board and channel twice");
  const all = await map(w, { boardId: null });
  assert.equal(all.status, 201, "every board, same channel: a different mapping");
  assert.equal((await map(w, { boardId: null })).status, 409, "workspace-wide twice");
  assert.equal((await map(w, { boardId: w.boardId, channelId: "C0RELEASES" })).status, 201);
  const list = (await w.ana.get(`/api/workspaces/${w.ws}/slack`)).json.mappings;
  assert.equal(list.length, 3);
  // update: events, then onto a channel the board already has
  const id = a.json.mapping.id as string;
  const up = await w.ana.patch(`/api/workspaces/${w.ws}/slack/mappings/${id}`, { events: ["decision.answered"] });
  assert.deepEqual(up.json.mapping.events, ["decision.answered"]);
  assert.equal((await w.ana.patch(`/api/workspaces/${w.ws}/slack/mappings/${id}`, { channelId: "C0RELEASES" })).status, 409);
  // another workspace's mapping id is a 404
  assert.equal((await w.ana.patch(`/api/workspaces/${w.ws}/slack/mappings/00000000-0000-4000-8000-000000000000`, { events: ["card.created"] })).status, 404);
  assert.equal((await w.ana.del(`/api/workspaces/${w.ws}/slack/mappings/${id}`)).status, 200);
  assert.equal((await w.h.db.select().from(slackChannels)).length, 2);
  const actions = (await w.h.db.select().from(auditLog).where(eq(auditLog.workspaceId, w.ws))).map((x) => `${x.action} ${x.actorId === w.user.id ? "Ana" : x.actorId}`);
  assert.deepEqual(actions.filter((x) => x.startsWith("slack_channel")).sort(), ["slack_channel_added Ana", "slack_channel_added Ana", "slack_channel_added Ana", "slack_channel_removed Ana", "slack_channel_updated Ana"]);
  await w.h.close();
});

test("posts: mapped events post to their channel; private boards never post; other boards only to workspace-wide channels", async () => {
  const w = await world();
  await connect(w);
  await map(w, { boardId: w.boardId, channelId: "C0GENERAL", events: ["card.created", "card.moved"] });
  await map(w, { boardId: null, channelId: "C0RELEASES", events: ["card.created"] });
  const ops = (await w.ana.post(`/api/workspaces/${w.ws}/boards`, { name: "Ops", prefix: "OPS" })).json.board.id;
  const opsList = (await w.ana.get(`/api/boards/${ops}`)).json.lists[0].id;
  await w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Payout report" });
  await w.ana.post(`/api/lists/${opsList}/cards`, { title: "Rotate keys" });
  await w.ana.patch(`/api/cards/${w.cardId}`, { listId: w.lists[1]!.id });
  await w.sweep();
  const got = w.fake.posts.map((p) => `${p.channel} ${p.msg.text}`).sort();
  assert.deepEqual(got, [
    "C0GENERAL A card is created: PAY-2 Payout report",
    "C0GENERAL A card moves list or board: PAY-1 Refund flow",
    "C0RELEASES A card is created: OPS-1 Rotate keys",
    "C0RELEASES A card is created: PAY-2 Payout report",
  ]);
  assert.match(JSON.stringify(w.fake.posts[0]!.msg), /http:\/\/kumiban\.test\/w\/northwind\/b\/(PAY|OPS)\//, "links use the short address");
  // the board turns private: nothing more posts from it, workspace-wide or not
  w.fake.posts.length = 0;
  assert.equal((await w.ana.patch(`/api/boards/${w.boardId}`, { visibility: "private" })).status, 200);
  await w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Hidden work" });
  await w.ana.patch(`/api/cards/${w.cardId}`, { listId: w.lists[0]!.id });
  await w.sweep();
  assert.deepEqual(w.fake.posts, []);
  assert.equal((await w.h.db.select().from(slackPosts).where(eq(slackPosts.status, "pending"))).length, 0);
  // a post queued before the board became private isn't sent either
  await w.ana.patch(`/api/boards/${w.boardId}`, { visibility: "workspace" });
  await w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Queued" });
  await w.ana.patch(`/api/boards/${w.boardId}`, { visibility: "private" });
  await w.sweep();
  assert.deepEqual(w.fake.posts, []);
  assert.ok((await w.h.db.select().from(slackPosts)).some((p) => p.status === "failed" && /private/.test(p.error ?? "")));
  await w.h.close();
});

test("escaping: what people and agents wrote never becomes Slack markup or a mention", async () => {
  assert.equal(noPing("hi @channel and @here"), "hi @⁠channel and @⁠here");
  const w = await world();
  await connect(w);
  await map(w, { boardId: w.boardId, events: ["comment.created", "card.created"] });
  await w.ana.post(`/api/cards/${w.cardId}/comments`, { body: "<!channel> ping <@U123> & @here <https://evil.test|click>" });
  await w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "<!here> *bold* @everyone" });
  await w.sweep();
  assert.equal(w.fake.posts.length, 2);
  const all = JSON.stringify(w.fake.posts.map((p) => p.msg));
  assert.doesNotMatch(all, /<!channel>|<!here>|<@U123>|<https:\/\/evil/);
  assert.doesNotMatch(all, /@(here|channel|everyone)/, "every @ has a word joiner after it");
  assert.match(all, /&lt;!channel&gt;/);
  assert.match(all, /&amp;/);
  assert.match(all, /@⁠here/);
  assert.match(all, /@⁠everyone/);
  await w.h.close();
});

test("retries: a 429 waits for Retry-After, a 5xx backs off, a bad request gives up", async () => {
  const w = await world();
  await connect(w);
  await map(w, { boardId: w.boardId, events: ["card.created"] });
  await w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "One" });
  w.fake.errors.push(new SlackError("chat.postMessage", "ratelimited", 7));
  assert.deepEqual(await w.sweep(), { posted: 0, failed: 1 });
  let [p] = await w.h.db.select().from(slackPosts);
  assert.equal(p!.status, "pending");
  assert.equal(p!.attempts, 1);
  assert.equal(p!.nextAt.getTime(), w.h.clock.now().getTime() + 7000, "Retry-After seconds");
  w.h.clock.advance(6000);
  await w.sweep();
  assert.equal(w.fake.posts.length, 0, "not before Retry-After");
  w.h.clock.advance(1000);
  w.fake.errors.push(new SlackError("chat.postMessage", "http_503"));
  await w.sweep();
  [p] = await w.h.db.select().from(slackPosts);
  assert.equal(p!.attempts, 2);
  assert.equal(p!.nextAt.getTime(), w.h.clock.now().getTime() + 5 * 60e3, "the second step of the backoff");
  w.h.clock.advance(5 * 60e3);
  await w.sweep();
  [p] = await w.h.db.select().from(slackPosts);
  assert.equal(p!.status, "ok");
  assert.equal(w.fake.posts.length, 1);
  // a request Slack will never take (invalid_blocks) isn't retried
  await w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Two" });
  w.fake.errors.push(new SlackError("chat.postMessage", "invalid_blocks"));
  await w.sweep();
  const two = (await w.h.db.select().from(slackPosts)).find((x) => x.id !== p!.id)!;
  assert.equal(two.status, "failed");
  assert.equal(two.error, "invalid_blocks");
  const [m] = await w.h.db.select().from(slackChannels);
  assert.equal(m!.brokenAt, null, "a bad message doesn't break the channel");
  await w.h.close();
});

test("a deleted or archived channel, or the app not in it, marks the mapping broken and stops retrying", async () => {
  const w = await world();
  await connect(w);
  const id = (await map(w, { boardId: w.boardId, events: ["card.created"] })).json.mapping.id as string;
  await map(w, { boardId: w.boardId, channelId: "C0RELEASES", events: ["card.created"] });
  await w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "One" });
  await w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Two" });
  // posts go oldest first: the general channel's first post hits channel_not_found
  const order = await w.h.db.select().from(slackPosts).orderBy(slackPosts.nextAt, slackPosts.createdAt);
  assert.equal(order.length, 4);
  w.fake.errors.push(new SlackError("chat.postMessage", "channel_not_found"));
  const general = order.find((x) => x.channelMapId === id)!;
  await deliverSlackPosts(w.deps, w.h.clock.now(), [general.id]);
  const [m] = await w.h.db.select().from(slackChannels).where(eq(slackChannels.id, id));
  assert.ok(m!.brokenAt);
  assert.equal(m!.brokenReason, "The channel was deleted, or Kumiban can’t see it.");
  await w.sweep();
  const posts = await w.h.db.select().from(slackPosts);
  assert.ok(posts.filter((x) => x.channelMapId === id).every((x) => x.status === "failed"), "its waiting posts fail, no retries");
  assert.ok(posts.filter((x) => x.channelMapId !== id).every((x) => x.status === "ok"), "the other channel still posts");
  assert.ok((await w.h.db.select().from(auditLog).where(eq(auditLog.action, "slack_channel_broken"))).length === 1);
  // nothing new queues for a broken channel
  await w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Three" });
  assert.equal((await w.h.db.select().from(slackPosts).where(and(eq(slackPosts.channelMapId, id), eq(slackPosts.status, "pending")))).length, 0);
  // Settings shows why; saving it again mends it
  const s = (await w.ana.get(`/api/workspaces/${w.ws}/slack`)).json.mappings.find((x: { id: string }) => x.id === id);
  assert.equal(s.brokenReason, "The channel was deleted, or Kumiban can’t see it.");
  const fixed = await w.ana.patch(`/api/workspaces/${w.ws}/slack/mappings/${id}`, {});
  assert.equal(fixed.json.mapping.brokenAt, null);
  // archived, and not in a private channel, break it the same way
  for (const [code, why] of [["is_archived", "The channel was archived."], ["not_in_channel", "The Kumiban app isn’t in this private channel. Invite it, then save the channel again."]] as const) {
    await w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: code });
    const [due] = await w.h.db.select().from(slackPosts).where(and(eq(slackPosts.channelMapId, id), eq(slackPosts.status, "pending")));
    w.fake.errors.push(new SlackError("chat.postMessage", code));
    await deliverSlackPosts(w.deps, w.h.clock.now(), [due!.id]);
    const [x] = await w.h.db.select().from(slackChannels).where(eq(slackChannels.id, id));
    assert.equal(x!.brokenReason, why);
    await w.ana.patch(`/api/workspaces/${w.ws}/slack/mappings/${id}`, {});
  }
  await w.h.close();
});

test("background jobs: slack-channels runs under every driver (handler, notify group, Inngest function and safety net)", () => {
  assert.equal(typeof handlers["slack-channels"], "function");
  assert.equal(GROUP_OF["slack-channels"], "notify");
  assert.equal(JOB_EVENTS["slack.post"], "notify");
  assert.ok(QUEUES.some((q) => q.event === "slack.post" && q.job === "slack-channels"));
  assert.ok(CRONS.find((c) => c.id === "safety-net-notify")!.jobs.includes("slack-channels"));
  // the events offered are the webhook events, chat left out; 1.14.0: plus decision.commented, channel-only
  assert.deepEqual(SLACK_EVENTS.filter((e) => e !== "decision.commented"), WEBHOOK_EVENTS.filter((e) => e !== "message.created"));
});

test("migration 0045: the three tables, constraints and cascades, starting empty; it drops nothing", async () => {
  const sqlText = fs.readFileSync(new URL("../drizzle/0045_release_1_12_0_slack_channels.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sqlText, /\bDROP\b/i, "adds tables only");
  const w = await world();
  const db = w.h.db;
  const n = async (q: string) => (((await db.execute(sql.raw(q))) as unknown as { rows: { n: number }[] }).rows[0] as { n: number }).n;
  // empty tables to start with, and nothing written by migrating
  for (const t of ["slack_workspaces", "slack_channels", "slack_posts"]) assert.equal(await n(`select count(*)::int as n from ${t}`), 0, t);
  // the personal DM tables are still there
  assert.equal(await n(`select count(*)::int as n from information_schema.columns where table_name = 'notifications' and column_name = 'slack_at'`), 1);
  const [inst] = await db.insert(slackInstallations).values({ teamId: "T1", teamName: "T", botTokenEnc: "x" }).returning();
  await db.insert(slackWorkspaces).values({ workspaceId: w.ws, installationId: inst!.id });
  await assert.rejects(db.insert(slackWorkspaces).values({ workspaceId: w.ws, installationId: inst!.id }), "one connection per workspace");
  const ins = (boardId: string | null, channelId: string) => db.insert(slackChannels).values({ workspaceId: w.ws, boardId, channelId, channelName: "c", events: ["card.created"] }).returning();
  const [one] = await ins(w.boardId, "C1");
  await assert.rejects(ins(w.boardId, "C1"), "a board maps to a channel once");
  await ins(null, "C1");
  await assert.rejects(ins(null, "C1"), "workspace-wide maps to a channel once (null board ids count as the same)");
  await ins(w.boardId, "C2");
  await db.insert(slackPosts).values({ workspaceId: w.ws, channelMapId: one!.id, event: "card.created", payload: {}, nextAt: new Date() });
  // a deleted mapping takes its posts; a deleted installation its workspace connections; a deleted workspace everything
  await db.delete(slackChannels).where(eq(slackChannels.id, one!.id));
  assert.equal((await db.select().from(slackPosts)).length, 0);
  await db.delete(slackInstallations).where(eq(slackInstallations.id, inst!.id));
  assert.equal((await db.select().from(slackWorkspaces)).length, 0);
  await db.delete(workspaces).where(eq(workspaces.id, w.ws));
  assert.equal((await db.select().from(slackChannels)).length, 0);
  await w.h.close();
});
