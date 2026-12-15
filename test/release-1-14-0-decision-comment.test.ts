// SPDX-License-Identifier: FSL-1.1-MIT
// 1.14.0: workspace Slack channels can take decision.commented. It is channel-only: no webhook endpoint can list
// it and none gets a delivery. A channel taking it gets a post in the comment layout; a channel without it, or a private
// board, gets nothing. A fake Slack, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { slackPosts, webhookDeliveries, workspaces } from "../src/server/db/schema.ts";
import { FakeSlack, questionOne } from "../src/server/notify/slack.ts";
import { deliverSlackPosts } from "../src/server/slack-posts.ts";
import { SLACK_EVENTS } from "../src/server/slack-channels.ts";
import { WEBHOOK_EVENTS } from "../src/server/webhooks.ts";
import { EVENT_LABEL } from "../src/shared/webhook-events.ts";

const SLACK = { clientId: "cid", clientSecret: "csecret", signingSecret: "ssecret", tokenKey: Buffer.alloc(32, 3) };

function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return { status: r.status, json: r.status === 200 ? await r.json() : await r.text() };
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    const res = (r.json as { result: { isError?: boolean; content: { text: string }[] } }).result;
    assert.ok(!res.isError, String(res.content?.[0]?.text));
    return JSON.parse(res.content[0]!.text) as Record<string, unknown>;
  };
  return { rpc, call };
}
// Ana owns the workspace and a shared board with one card; her agent asks her a decision on it. Slack is connected for
// the workspace with two channels on the board: C0DECISIONS takes decision.commented, C0CARDS doesn't. One workspace
// webhook takes every event it can.
async function world() {
  const fake = new FakeSlack();
  const h = await harness({ slack: SLACK }, undefined, fake);
  const { b: ana, workspaceId: ws } = await setUp(h);
  const boardId = (await ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const list = (await ana.get(`/api/boards/${boardId}`)).json.lists[0].id as string;
  const card = (await ana.post(`/api/lists/${list}/cards`, { title: "Refund flow" })).json.card;
  const a = await ana.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  await ana.put(`/api/cards/${card.id}/agents/${a.json.agent.id}`);
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  const r = await ana.get(`/api/workspaces/${ws}/slack/install`);
  const state = new URL(r.json.url).searchParams.get("state")!;
  await h.app.request(`/api/slack/callback?code=good-code&state=${encodeURIComponent(state)}`, { headers: { cookie: ana.cookie } });
  assert.equal((await ana.post(`/api/workspaces/${ws}/slack/mappings`, { boardId, channelId: "C0GENERAL", events: ["decision.commented"] })).status, 201);
  assert.equal((await ana.post(`/api/workspaces/${ws}/slack/mappings`, { boardId, channelId: "C0RELEASES", events: SLACK_EVENTS.filter((e) => e !== "decision.commented") })).status, 201);
  assert.equal((await ana.post(`/api/workspaces/${ws}/webhooks`, { url: "https://hooks.example.test/in", events: WEBHOOK_EVENTS })).status, 201);
  const q = await m.call("ask_person", { card_id: card.ref, question: "Ship the refund?", to: "Ana", options: [{ label: "Yes" }, { label: "No" }], wait_seconds: 0 });
  const sweep = () => deliverSlackPosts({ db: h.db, env: h.env, slack: fake }, h.clock.now());
  await sweep();
  const created = fake.posts.map((p) => p.msg);
  fake.posts.length = 0;
  return { h, fake, ana, ws, boardId, dec: q.decision_id as string, m, sweep, created };
}
const commented = async (w: Awaited<ReturnType<typeof world>>) => (await w.h.db.select().from(slackPosts).where(eq(slackPosts.event, "decision.commented")));

test("a person's decision comment posts to the channel that takes decision.commented, in the comment layout, and nowhere else", async () => {
  const w = await world();
  assert.equal((await w.ana.post(`/api/decisions/${w.dec}/messages`, { body: "Check the totals first <!here> @channel" })).status, 201);
  const rows = await commented(w);
  assert.equal(rows.length, 1, "one post, for the one channel taking the event");
  // ids in the snapshot, never the comment's text
  const data = (rows[0]!.payload as { data: Record<string, any> }).data;
  assert.equal(data.decision.id, w.dec);
  assert.equal(typeof data.comment_id, "string");
  assert.doesNotMatch(JSON.stringify(rows[0]!.payload), /Check the totals/);
  await w.sweep();
  assert.deepEqual(w.fake.posts.map((p) => p.channel), ["C0GENERAL"], "C0RELEASES doesn't take decision.commented");
  const msg = w.fake.posts[0]!.msg, all = JSON.stringify(msg);
  assert.match(msg.text, /^Ana Ruiz commented on D-\d+ Ship the refund\?$/);
  assert.deepEqual(msg.blocks.map((b) => b.type), ["section", "actions"], "comment.json's blocks (1.14.1: the meta line ends the section)");
  assert.match(all, /\*Ana Ruiz\* commented on \*<http:\/\/kumiban\.test\/w\/northwind\/decisions\/D-\d+\|D-\d+ Ship the refund\?>\*/);
  assert.match(all, /Check the totals first &lt;!here&gt; @⁠channel/, "the excerpt, escaped, with no ping");
  assert.match(all, /Payments/);
  assert.match(all, /"Reply"/);
  assert.doesNotMatch(all, /"Open decision"|open_decision/, "1.14.1: no Open decision button");
  await w.h.close();
});

test("the asking agent's own comment posts too", async () => {
  const w = await world();
  await w.m.call("send_message", { decision_id: w.dec, body: "Totals are in the card" });
  await w.sweep();
  assert.equal(w.fake.posts.length, 1);
  assert.match(w.fake.posts[0]!.msg.text, /^Claude Code · Ana commented on D-\d+ Ship the refund\?$/);
  await w.h.close();
});

test("a private board never posts a decision comment", async () => {
  const w = await world();
  assert.equal((await w.ana.patch(`/api/boards/${w.boardId}`, { visibility: "private" })).status, 200);
  assert.equal((await w.ana.post(`/api/decisions/${w.dec}/messages`, { body: "Quiet one" })).status, 201);
  assert.equal((await commented(w)).length, 0, "nothing queued");
  await w.sweep();
  assert.deepEqual(w.fake.posts, []);
  await w.h.close();
});

test("channel-only: no webhook endpoint can list decision.commented, and none gets a delivery", async () => {
  const w = await world();
  assert.ok(SLACK_EVENTS.includes("decision.commented"));
  assert.ok(!(WEBHOOK_EVENTS as string[]).includes("decision.commented"));
  assert.ok(!((await w.ana.get(`/api/workspaces/${w.ws}/webhooks`)).json.events as string[]).includes("decision.commented"));
  const r = await w.ana.post(`/api/workspaces/${w.ws}/webhooks`, { url: "https://hooks.example.test/two", events: ["decision.commented"] });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  const before = (await w.h.db.select().from(webhookDeliveries)).length;
  assert.equal((await w.ana.post(`/api/decisions/${w.dec}/messages`, { body: "No webhook for this" })).status, 201);
  assert.equal((await commented(w)).length, 1, "the channel post is queued");
  assert.equal((await w.h.db.select().from(webhookDeliveries)).length, before, "no workspace webhook delivery, though one endpoint takes every webhook event");
  // the Slack tab offers it with its label
  assert.ok(((await w.ana.get(`/api/workspaces/${w.ws}/slack`)).json.events as string[]).includes("decision.commented"));
  assert.equal(EVENT_LABEL["decision.commented"], "A decision gets a comment");
  await w.h.close();
});

// 1.14.1: a channel is everyone, so the decision.created post names the person asked; their own DM still says "you"
test("the channel post for a new decision says who it waits on, not 'you'; the DM to that person says 'you'", async () => {
  const w = await world();
  assert.equal(w.created.length, 1, w.created.map((m) => m.text).join(" | "));
  const post = JSON.stringify(w.created[0]);
  assert.match(w.created[0]!.text, /^Claude Code · Ana is waiting on Ana Ruiz: Ship the refund\?$/);
  assert.match(post, /is waiting on \*Ana Ruiz\*/);
  assert.doesNotMatch(post, /waiting on you/);
  const dm = questionOne({ url: "http://kumiban.test/d", title: "T", asker: "Claude Code · Ana", board: "Payments", card: null, options: [], ago: "now" });
  assert.match(JSON.stringify(dm.blocks), /is waiting on you\\n/);
  assert.equal(dm.text, "Claude Code · Ana is waiting on you: T");
  // minimal content: "A decision is waiting on <name>", the card id, and the note's link
  await w.h.db.update(workspaces).set({ minimalEmail: true }).where(eq(workspaces.id, w.ws));
  await w.m.call("ask_person", { card_id: "PAY-1", question: "Secret question?", to: "Ana", options: [{ label: "Yes" }], wait_seconds: 0 });
  await w.sweep();
  const min = w.fake.posts.find((p) => p.channel === "C0RELEASES")!.msg;
  assert.equal(min.text, "A decision is waiting on Ana Ruiz: PAY-1");
  assert.doesNotMatch(JSON.stringify(min), /Secret question|waiting on you/);
  await w.h.close();
});
