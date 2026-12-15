// SPDX-License-Identifier: FSL-1.1-MIT
// 1.12.0: what Slack says. Channel posts for decisions reuse the DMs' question-one and answer layouts with the
// workspace's short links; and a person's own DMs, which stay, only carry what that person can see. A fake Slack.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { FakeSlack } from "../src/server/notify/slack.ts";
import { deliverPending } from "../src/server/notify/deliver.ts";
import { deliverSlackPosts } from "../src/server/slack-posts.ts";
import { SLACK_EVENTS } from "../src/server/slack-channels.ts";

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
    const res = (r.json as { result: { isError?: boolean; content: { text: string }[] } }).result;
    assert.ok(!res.isError, String(res.content?.[0]?.text));
    return JSON.parse(res.content[0]!.text) as Record<string, unknown>;
  };
  return { rpc, call };
}
async function world() {
  const fake = new FakeSlack();
  const h = await harness({ slack: SLACK }, undefined, fake);
  const { b: ana, workspaceId: ws } = await setUp(h);
  const boardId = (await ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const list = (await ana.get(`/api/boards/${boardId}`)).json.lists[0].id as string;
  const card = (await ana.post(`/api/lists/${list}/cards`, { title: "Refund flow" })).json.card;
  await ana.post(`/api/workspaces/${ws}/invitations`, { email: "marek@example.test", role: "member" });
  const marek = browser(h, "203.0.113.2");
  await marek.post(`/api/invitations/${linkToken(h, "marek@example.test", "invite")}/accept`, { name: "Marek Nowak", password: "a long passphrase" });
  const a = await ana.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  await ana.put(`/api/cards/${card.id}/agents/${a.json.agent.id}`);
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  return { h, fake, ana, marek, ws, boardId, card, m };
}
async function connectWorkspace(h: H, b: B, ws: string) {
  const r = await b.get(`/api/workspaces/${ws}/slack/install`);
  const state = new URL(r.json.url).searchParams.get("state")!;
  await h.app.request(`/api/slack/callback?code=good-code&state=${encodeURIComponent(state)}`, { headers: { cookie: b.cookie } });
}
async function connectPersonal(h: H, b: B) {
  const r = await h.app.request("/api/slack/install", { headers: { cookie: b.cookie } });
  const state = new URL(r.headers.get("location")!).searchParams.get("state")!;
  const cb = await h.app.request(`/api/slack/callback?code=good-code&state=${state}`, { headers: { cookie: `${b.cookie}; kumiban_slack_state=${state}` } });
  assert.equal(cb.headers.get("location"), "/app?settings=notifications&slack=connected");
}

test("channel posts for decisions: the question-one and answer layouts, short links, no personal 'you' DMs mixed in", async () => {
  const w = await world();
  await connectWorkspace(w.h, w.ana, w.ws);
  assert.equal((await w.ana.post(`/api/workspaces/${w.ws}/slack/mappings`, { boardId: w.boardId, channelId: "C0GENERAL", events: SLACK_EVENTS })).status, 201);
  const q = await w.m.call("ask_person", { card_id: w.card.ref, question: "Ship the refund?", to: "Ana", options: [{ label: "Yes", recommended: true }, { label: "No" }], wait_seconds: 0 });
  await deliverSlackPosts({ db: w.h.db, env: w.h.env, slack: w.fake }, w.h.clock.now());
  const asked = w.fake.posts.find((p) => /Ship the refund\?/.test(p.msg.text))!;
  assert.ok(asked, w.fake.posts.map((p) => p.msg.text).join(" | "));
  assert.equal(asked.channel, "C0GENERAL");
  assert.deepEqual(asked.msg.blocks.map((b) => b.type), ["section", "section", "context"], "question-one.json's blocks, no Answer button (1.15.5)");
  assert.match(JSON.stringify(asked.msg), /http:\/\/kumiban\.test\/w\/northwind\/decisions\/D-\d+/);
  assert.match(JSON.stringify(asked.msg), /Claude Code · Ana/);
  w.fake.posts.length = 0;
  assert.equal((await w.ana.post(`/api/decisions/${q.decision_id}/answer`, { option: "A", note: "Go <!here>" })).status, 200);
  await deliverSlackPosts({ db: w.h.db, env: w.h.env, slack: w.fake }, w.h.clock.now());
  const ans = w.fake.posts.find((p) => /answered/.test(p.msg.text))!;
  assert.ok(ans, w.fake.posts.map((p) => p.msg.text).join(" | "));
  assert.equal(ans.msg.text, "Ana Ruiz answered: Ship the refund?");
  assert.match(JSON.stringify(ans.msg), /\*A · Yes\*/);
  assert.match(JSON.stringify(ans.msg), /&gt;Go &lt;!here&gt;|>Go &lt;!here&gt;/);
  assert.deepEqual(w.fake.dms, [], "the workspace connection sends no DMs");
  await w.h.close();
});

test("a person's own DMs stay, and carry only what that person can see", async () => {
  const w = await world();
  await connectPersonal(w.h, w.marek);
  w.fake.dms.length = 0;
  const sweep = () => deliverPending({ db: w.h.db, env: w.h.env, mailer: w.h.mailer, slack: w.fake }, w.h.clock.now());
  // a question on a shared board: Marek's DM
  await w.m.call("ask_person", { card_id: w.card.ref, question: "Open question?", to: "Marek", wait_seconds: 0 });
  await sweep();
  assert.equal(w.fake.dms.filter((d) => /Open question\?/.test(d.msg.text)).length, 1);
  // the board turns private without Marek: a question asked of him before that never reaches Slack
  w.h.clock.advance(5 * 60e3);
  await w.m.call("ask_person", { card_id: w.card.ref, question: "Secret plan?", to: "Marek", wait_seconds: 0 });
  assert.equal((await w.ana.patch(`/api/boards/${w.boardId}`, { visibility: "private" })).status, 200);
  w.h.clock.advance(5 * 60e3);
  await sweep();
  assert.equal(w.fake.dms.filter((d) => /Secret plan/.test(JSON.stringify(d.msg))).length, 0, "no DM about a board he can't see");
  await w.h.close();
});
