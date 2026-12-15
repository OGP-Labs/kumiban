// SPDX-License-Identifier: FSL-1.1-MIT
// 1.12.0 test world for two-way Slack DMs: a workspace with a shared board (PAY) and a private one only the owner
// sees (SEC), a member, an agent, a fake Slack (no network) and both people linked to it. Requests are signed with an
// obviously fake test secret.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { cards, decisions, lists, notifications, slackInstallations, slackLinks } from "../src/server/db/schema.ts";
import type { DecisionOption } from "../src/server/db/schema.ts";
import { FakeSlack, seal } from "../src/server/notify/slack.ts";
import { nextDecisionNumber } from "../src/server/decisions.ts";
import { runSlackInbound } from "../src/server/slack/inbound.ts";

export const SLACK = { clientId: "test-client", clientSecret: "test-client-secret", signingSecret: "test-signing-secret", tokenKey: Buffer.alloc(32, 5) };
export const TEAM = "T0TEST", BOT = "U0BOT", ANA = "U0ANA", BEN = "U0BEN";
export const RESPONSE_URL = "https://hooks.slack.com/actions/T0TEST/1/test";

export function sign(body: string, ts: number, secret = SLACK.signingSecret) {
  return "v0=" + crypto.createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex");
}
// a request as Slack sends it: no Origin, no cookie, signed
export function slackPost(h: H, path: string, body: string, o: { type?: string; ts?: number; sig?: string; headers?: Record<string, string> } = {}) {
  const ts = o.ts ?? Math.floor(h.clock.now().getTime() / 1000);
  return h.app.request(path, { method: "POST", headers: { "content-type": o.type ?? "application/json", "x-slack-request-timestamp": String(ts), "x-slack-signature": o.sig ?? sign(body, ts), ...(o.headers ?? {}) }, body });
}

export async function world(o: { slack?: boolean } = {}) {
  const fake = new FakeSlack();
  const h = await harness(o.slack === false ? {} : { slack: SLACK }, undefined, fake);
  const { b: ana, workspaceId: ws, user } = await setUp(h);
  const pay = (await ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board;
  const sec = (await ana.post(`/api/workspaces/${ws}/boards`, { name: "Secret plans", prefix: "SEC", visibility: "private" })).json.board;
  assert.equal(sec.visibility, "private");
  assert.equal((await ana.post(`/api/workspaces/${ws}/invitations`, { email: "ben@example.test", role: "member" })).status, 201);
  const benB = browser(h);
  const j = await benB.post(`/api/invitations/${linkToken(h, "ben@example.test", "invite")}/accept`, { name: "Ben Ito", password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  const ben = j.json.user.id as string;
  const agent = (await ana.post(`/api/workspaces/${ws}/agents`, { name: "Builder", client: "claude_code" })).json.agent.id as string;
  const [inst] = await h.db.insert(slackInstallations).values({ teamId: TEAM, teamName: "Test team", botUserId: BOT, botTokenEnc: seal(SLACK.tokenKey, "test-bot-token"), installedBy: user.id }).returning();
  await h.db.insert(slackLinks).values([{ userId: user.id, installationId: inst!.id, slackUserId: ANA, slackUserName: "ana", workspaceId: ws }, { userId: ben, installationId: inst!.id, slackUserId: BEN, slackUserName: "ben", workspaceId: ws }]);
  const listOf = async (boardId: string) => (await h.db.select().from(lists).where(eq(lists.boardId, boardId)))[0]!.id;
  let n = 100;
  const card = async (boardId: string, title: string, ownerId: string, wsId = ws) => {
    const [k] = await h.db.insert(cards).values({ workspaceId: wsId, boardId, listId: await listOf(boardId), number: ++n, title, ownerId, position: `a${n}` }).returning();
    return k!;
  };
  const ask = async (boardId: string, cardId: string | null, toId: string, title: string, options: DecisionOption[] = [{ key: "A", label: "Exponential" }, { key: "B", label: "Fixed" }]) => {
    const number = await nextDecisionNumber(h.db, ws);
    const [d] = await h.db.insert(decisions).values({ workspaceId: ws, boardId, cardId, fromType: "agent", fromId: agent, toId, title, options, number }).returning();
    return d!;
  };
  const note = async (userId: string, cardId: string, text: string, type: "mention" | "comment" = "mention") =>
    (await h.db.insert(notifications).values({ workspaceId: ws, userId, type, actorType: "user", actorId: user.id, cardId, text }).returning())[0]!;
  const decision = async (id: string) => (await h.db.select().from(decisions).where(and(eq(decisions.id, id), eq(decisions.workspaceId, ws))))[0]!;
  const inbound = () => runSlackInbound({ db: h.db, env: h.env, slack: fake }, h.clock.now());
  return { h, fake, ana, benB, ws, anaId: user.id as string, ben, pay, sec, agent, card, ask, note, decision, inbound };
}
export type W = Awaited<ReturnType<typeof world>>;

// a DM to the app, as Slack's Events API sends it
let seq = 0;
export function dm(w: W, user: string, text: string, o: { eventId?: string; event?: Record<string, unknown>; headers?: Record<string, string> } = {}) {
  const body = JSON.stringify({ type: "event_callback", team_id: TEAM, event_id: o.eventId ?? `Ev${++seq}`, event: { type: "message", channel_type: "im", channel: "D0TEST", user, text, ts: "1.1", ...(o.event ?? {}) } });
  return slackPost(w.h, "/api/slack/events", body, o.headers ? { headers: o.headers } : {});
}
// the text of every DM the fake Slack got for this Slack user
export const dmsTo = (w: W, user: string) => w.fake.dms.filter((x) => x.userId === user).map((x) => x.msg.text);
