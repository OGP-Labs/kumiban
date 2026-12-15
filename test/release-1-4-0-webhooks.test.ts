// SPDX-License-Identifier: FSL-1.1-MIT
// 1.4.0: webhooks follow SPEC §6.3 / §11c. Card comments are their own event (comment.created, ids only), Settings
// offers SPEC's event list (card.updated stays only on endpoints that have it), and an endpoint is turned off after
// 3 days of failed deliveries, not after a number of attempts. No network: FakeWebhooks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import { webhookDeliveries, webhooks } from "../src/server/db/schema.ts";
import { FakeWebhooks, WEBHOOK_EVENTS, deliverWebhooks } from "../src/server/webhooks.ts";

const H = 3600e3, DAY = 24 * H;
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" });
  const boardId = r.json.board.id as string;
  const lists = (await owner.get(`/api/boards/${boardId}`)).json.lists as { id: string }[];
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Helper bot", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const fake = new FakeWebhooks();
  const sweep = () => deliverWebhooks(h.db, fake, h.env.appUrl, h.clock.now(), h.env.webhookKey);
  const card = async (title: string) => (await owner.post(`/api/lists/${lists[0]!.id}/cards`, { title })).json.card.id as string;
  return { h, owner, ws, boardId, lists, token: a.json.token as string, fake, sweep, card };
}
type W = Awaited<ReturnType<typeof world>>;
const addHook = async (w: W, events: string[]) => {
  const r = await w.owner.post(`/api/workspaces/${w.ws}/webhooks`, { url: "https://hooks.example.test/in", events });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.webhook.id as string;
};
const hookRow = async (w: W, id: string) => (await w.h.db.select().from(webhooks).where(eq(webhooks.id, id)))[0]!;

test("Settings offers SPEC's events in SPEC's order; card.updated only stays where it already was", async () => {
  const w = await world();
  // 1.10.1: four more after SPEC's first six
  assert.deepEqual(WEBHOOK_EVENTS, ["decision.created", "decision.answered", "card.created", "card.moved", "comment.created", "message.created", "decision.reassigned", "decision.withdrawn", "decision.handed", "card.assigned"]);
  assert.deepEqual((await w.owner.get(`/api/workspaces/${w.ws}/webhooks`)).json.events, WEBHOOK_EVENTS);
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/webhooks`, { url: "https://hooks.example.test/in", events: ["card.updated"] })).status, 400);
  const id = await addHook(w, ["card.created"]);
  assert.equal((await w.owner.patch(`/api/workspaces/${w.ws}/webhooks/${id}`, { events: ["card.created", "card.updated"] })).status, 400, "can't add it back");
  // an endpoint from before 1.4.0 that has card.updated keeps it
  await w.h.db.update(webhooks).set({ events: ["card.created", "card.updated"] }).where(eq(webhooks.id, id));
  const kept = await w.owner.patch(`/api/workspaces/${w.ws}/webhooks/${id}`, { events: ["card.updated", "comment.created"] });
  assert.equal(kept.status, 200, JSON.stringify(kept.json));
  assert.deepEqual(kept.json.webhook.events, ["card.updated", "comment.created"]);
});

test("a card comment, from a person or an agent, sends comment.created with ids only; other changes stay card.updated", async () => {
  const w = await world();
  const id = await addHook(w, ["comment.created", "card.created"]);
  await w.h.db.update(webhooks).set({ events: ["comment.created", "card.created", "card.updated"] }).where(eq(webhooks.id, id));
  const cardId = await w.card("Refund flow");
  const c = await w.owner.post(`/api/cards/${cardId}/comments`, { body: "secret plan for the refund" });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const commentId = (c.json.comment?.id ?? c.json.id) as string;
  await w.owner.patch(`/api/cards/${cardId}`, { title: "Refund flow v2" });
  // the agent comments through MCP
  const call = async (method: string, params: unknown) => (await w.h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${w.token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json() as Promise<any>;
  await call("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const ac = await call("tools/call", { name: "add_comment", arguments: { card_id: "PAY-1", body: "agent says hi" } });
  assert.equal(ac.result.isError, undefined, JSON.stringify(ac));

  await w.sweep();
  const ev = w.fake.sent.map((s) => JSON.parse(s.body));
  assert.deepEqual(ev.map((e) => e.event), ["card.created", "comment.created", "card.updated", "comment.created"]);
  const [mine, theirs] = ev.filter((e) => e.event === "comment.created");
  assert.equal(mine.data.card_id, cardId);
  assert.equal(mine.data.comment_id, commentId);
  assert.equal(mine.data.board_id, w.boardId);
  assert.equal(mine.data.actor.type, "user");
  assert.equal(theirs.data.actor.type, "agent");
  assert.ok(typeof theirs.data.comment_id === "string" && theirs.data.comment_id !== commentId);
  assert.ok(!w.fake.sent.some((s) => s.body.includes("secret plan") || s.body.includes("agent says hi")), "never the text");
  // an endpoint without comment.created hears no comments
  const only = await addHook(w, ["card.created"]);
  await w.owner.post(`/api/cards/${cardId}/comments`, { body: "again" });
  assert.equal((await w.h.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, only))).length, 0);
});

test("the migration gives comment.created to every endpoint that had card.updated", async () => {
  const w = await world();
  const a = await addHook(w, ["card.created"]), b = await addHook(w, ["card.created"]);
  await w.h.db.update(webhooks).set({ events: ["card.created", "card.updated"] }).where(eq(webhooks.id, a));
  const step = readFileSync(new URL("../drizzle/0038_webhook_failing_since.sql", import.meta.url), "utf8").split("--> statement-breakpoint").find((s) => s.includes("comment.created"))!;
  await w.h.db.execute(sql.raw(step));
  await w.h.db.execute(sql.raw(step)); // twice: still added once
  assert.deepEqual((await hookRow(w, a)).events, ["card.created", "card.updated", "comment.created"]);
  assert.deepEqual((await hookRow(w, b)).events, ["card.created"]);
});

test("many quick failures within a day don't turn an endpoint off", async () => {
  const w = await world();
  const id = await addHook(w, ["card.created"]);
  w.fake.status = () => 500;
  for (let i = 0; i < 20; i++) await w.card(`Card ${i}`);
  await w.sweep();
  for (let i = 0; i < 6; i++) { w.h.clock.advance(2 * H); await w.card(`Later ${i}`); await w.sweep(); }
  assert.ok(w.fake.sent.length >= 20);
  const h = await hookRow(w, id);
  assert.equal(h.active, true);
  assert.ok(h.failures >= 20);
  assert.ok(h.failingSince);
});

test("3 days of failed deliveries turn it off, with the reason and an audit entry", async () => {
  const w = await world();
  const id = await addHook(w, ["card.created"]);
  w.fake.status = () => 502;
  const t0 = w.h.clock.now().getTime();
  await w.card("One"); await w.sweep();
  assert.equal((await hookRow(w, id)).failingSince?.getTime(), t0);
  w.h.clock.advance(DAY); await w.card("Two"); await w.sweep();
  w.h.clock.advance(DAY); await w.card("Three"); await w.sweep();
  w.h.clock.advance(DAY - H); await w.card("Four"); await w.sweep();
  assert.equal((await hookRow(w, id)).active, true, "71 hours: still on");
  w.h.clock.advance(H); await w.card("Five"); await w.sweep();
  const h = await hookRow(w, id);
  assert.equal(h.active, false);
  assert.equal(h.disabledReason, "Every delivery failed for 3 days (HTTP 502).");
  const rows = await w.h.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, id));
  assert.ok(rows.every((r) => r.status === "failed"), "nothing left pending");
  const audit = (await w.owner.get(`/api/workspaces/${w.ws}/audit?category=webhooks`)).json.entries as { action: string; actorType: string; target: string }[];
  const off = audit.find((e) => e.action === "webhook.disabled");
  assert.ok(off, JSON.stringify(audit));
  assert.equal(off.actorType, "system");
  assert.equal(off.target, `${id}:https://hooks.example.test/in`);
  // turning it back on starts a new streak
  const on = await w.owner.patch(`/api/workspaces/${w.ws}/webhooks/${id}`, { active: true });
  assert.equal(on.status, 200);
  assert.equal((await hookRow(w, id)).failingSince, null);
});

test("a success in between starts the streak again", async () => {
  const w = await world();
  const id = await addHook(w, ["card.created"]);
  w.fake.status = () => 500;
  await w.card("One"); await w.sweep();
  w.h.clock.advance(2 * DAY);
  w.fake.status = () => 200;
  await w.card("Two"); await w.sweep();
  assert.equal((await hookRow(w, id)).failingSince, null);
  assert.equal((await hookRow(w, id)).failures, 0);
  w.fake.status = () => 500;
  w.h.clock.advance(2 * DAY); await w.card("Three"); await w.sweep();
  const since = (await hookRow(w, id)).failingSince?.getTime();
  assert.equal(since, w.h.clock.now().getTime(), "the streak starts at the first failure after the success");
  w.h.clock.advance(2 * DAY); await w.card("Four"); await w.sweep();
  assert.equal((await hookRow(w, id)).active, true, "4 days since the first failure, but only 2 of nothing but failures");
  w.h.clock.advance(DAY); await w.card("Five"); await w.sweep();
  assert.equal((await hookRow(w, id)).active, false);
});

test("a comment.created delivery isn't resent once its board is private", async () => {
  const w = await world();
  const id = await addHook(w, ["comment.created"]);
  const cardId = await w.card("Refund flow");
  await w.owner.post(`/api/cards/${cardId}/comments`, { body: "hello" });
  await w.sweep();
  const [d] = await w.h.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, id));
  assert.equal(d!.event, "comment.created");
  assert.equal((await w.owner.patch(`/api/boards/${w.boardId}`, { visibility: "private" })).status, 200);
  const r = await w.owner.post(`/api/workspaces/${w.ws}/webhooks/${id}/deliveries/${d!.id}/resend`);
  assert.equal(r.status, 409, JSON.stringify(r.json));
});
