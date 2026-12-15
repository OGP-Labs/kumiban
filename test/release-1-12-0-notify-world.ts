// SPDX-License-Identifier: FSL-1.1-MIT
// 1.12.0: the world the people-notification tests share. Ana owns the workspace and the card; Marek is a member
// on the card; agent One is Ana's; Slack is configured on the server and Ana has connected it.
import assert from "node:assert/strict";
import { and, eq, inArray } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { notifications, users } from "../src/server/db/schema.ts";
import { FakeSlack } from "../src/server/notify/slack.ts";
import { deliverPending } from "../src/server/notify/deliver.ts";

export const SLACK = { clientId: "cid", clientSecret: "csecret", signingSecret: "ssecret", tokenKey: Buffer.alloc(32, 3) };
type B = ReturnType<typeof browser>;

export function mcp(h: H, token: string) {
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
export async function ok<T = any>(p: Promise<{ status: number; json: any }>): Promise<T> { const r = await p; assert.ok(r.status < 300, `${r.status} ${JSON.stringify(r.json)}`); return r.json; }

async function connectSlack(h: H, b: B) {
  const r = await h.app.request("/api/slack/install", { headers: { cookie: b.cookie } });
  const state = new URL(r.headers.get("location")!).searchParams.get("state")!;
  const cb = await h.app.request(`/api/slack/callback?code=good-code&state=${state}`, { headers: { cookie: `${b.cookie}; kumiban_slack_state=${state}` } });
  assert.equal(cb.status, 302);
}

export async function world() {
  const fake = new FakeSlack();
  const h = await harness({ slack: SLACK }, undefined, fake);
  const { b: ana, workspaceId: ws, user } = await setUp(h);
  assert.equal((await ana.post(`/api/workspaces/${ws}/invitations`, { email: "marek@example.test", role: "member" })).status, 201);
  const marek = browser(h, "203.0.113.2");
  const j = await marek.post(`/api/invitations/${linkToken(h, "marek@example.test", "invite")}/accept`, { name: "Marek Nowak", password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  const marekId = j.json.user.id as string, anaId = user.id as string;
  // both addresses verified, so email is decided by the settings alone
  await h.db.update(users).set({ emailVerifiedAt: h.clock.now() }).where(inArray(users.id, [anaId, marekId]));
  const boardId = (await ok(ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" }))).board.id as string;
  const lists = (await ok(ana.get(`/api/boards/${boardId}`))).lists as { id: string; name: string }[];
  const cardId = (await ok(ana.post(`/api/lists/${lists[0]!.id}/cards`, { title: "Refund flow" }))).card.id as string;
  await ok(ana.put(`/api/cards/${cardId}/people/${marekId}`));
  const one = await ok(ana.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code", boardScope: [boardId] }));
  const m1 = mcp(h, one.token);
  await m1.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await m1.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  await connectSlack(h, ana);
  // what setting up wrote (Marek added to the card) is done: every test starts from no pending notifications
  await h.db.delete(notifications);
  fake.dms.length = 0;
  h.mailer.sent.length = 0;
  const deps = { db: h.db, env: h.env, mailer: h.mailer, slack: h.slack };
  // email waits until the person has been away 10 minutes: move the clock past it, then sweep
  const sweep = async (awayMs = 11 * 60e3) => { h.clock.advance(awayMs); return deliverPending(deps, h.clock.now()); };
  const notes = (userId: string, type?: string) => h.db.select().from(notifications).where(and(eq(notifications.userId, userId), eq(notifications.workspaceId, ws), ...(type ? [eq(notifications.type, type as "due")] : [])));
  const mailsTo = (to: string) => h.mailer.sent.filter((x) => x.to === to);
  return { h, fake, ana, marek, ws, anaId, marekId, boardId, lists, cardId, one: { id: one.agent.id as string, ...m1 }, sweep, notes, mailsTo, deps };
}
export type W = Awaited<ReturnType<typeof world>>;
