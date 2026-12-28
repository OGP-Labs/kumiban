// SPDX-License-Identifier: FSL-1.1-MIT
// 1.25.0: browser push (SPEC §6.4 "Push"). Config off hides everything; subscribing takes only browser push services;
// the engine pushes the bell row with the Slack rules (active hours with one summary, read and visibility checks,
// minimal content, reminders), never while Kumiban is open, and handles gone and failing devices. The sender is a fake:
// no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { and, eq, isNull } from "drizzle-orm";
import { APP_URL, browser, harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { mcp, ok } from "./release-1-12-0-notify-world.ts";
import { auditLog, boards, decisions, notifications, pushSubscriptions, sessions, users, workspaceMembers, workspaces } from "../src/server/db/schema.ts";
import { readEnv, pushFrom } from "../src/server/env.ts";
import { FakePush, cut, pushEndpointOk } from "../src/server/notify/push.ts";
import { deliverPending, sendReminders } from "../src/server/notify/deliver.ts";
import { SERVICE_WORKER } from "../src/server/offline.ts";

const MIN = 60e3, HOUR = 60 * MIN;
// test-only values in the VAPID formats (65 and 32 bytes, base64url); the fake sender never uses them
const VAPID = { VAPID_PUBLIC_KEY: Buffer.alloc(65, 4).toString("base64url"), VAPID_PRIVATE_KEY: Buffer.alloc(32, 5).toString("base64url"), VAPID_SUBJECT: "mailto:ops@example.test" };
const PUSH = pushFrom(VAPID)!;
const FCM = "https://fcm.googleapis.com/fcm/send/abc123";
const keys = { p256dh: Buffer.alloc(65, 1).toString("base64url"), auth: Buffer.alloc(16, 2).toString("base64url") };

async function world(on = true) {
  const fake = new FakePush();
  const h = await harness(on ? { push: PUSH } : {}, undefined, undefined, undefined, undefined, undefined, undefined, on ? fake : undefined);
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
  const deps = { db: h.db, env: h.env, mailer: h.mailer, push: on ? fake : null };
  const sweep = () => deliverPending(deps, h.clock.now());
  const ask = (question: string) => m.call("ask_person", { card_id: k.json.card.ref, question, options: [{ label: "Exponential, cap 8", recommended: true }, { label: "Fixed 5 min" }], wait_seconds: 0 });
  const subscribe = (b = ana, endpoint = FCM) => b.post("/api/me/push/subscriptions", { endpoint, keys, label: "Chrome on macOS" });
  return { h, ana, ws, user, boardId, cardId: k.json.card.id as string, fake, deps, sweep, ask, subscribe };
}
const rowsOf = (h: H, userId: string) => h.db.select().from(notifications).where(eq(notifications.userId, userId));

test("config: all three VAPID values or push is off; off, every push route is 404 and nothing is pushed", async () => {
  assert.deepEqual(pushFrom(VAPID), { publicKey: VAPID.VAPID_PUBLIC_KEY, privateKey: VAPID.VAPID_PRIVATE_KEY, subject: VAPID.VAPID_SUBJECT });
  assert.equal(pushFrom({ ...VAPID, VAPID_SUBJECT: "" }), null);
  assert.equal(pushFrom({ ...VAPID, VAPID_SUBJECT: "http://example.test" }), null, "https or mailto only");
  assert.equal(pushFrom({ ...VAPID, VAPID_PUBLIC_KEY: "short" }), null);
  assert.ok(pushFrom({ ...VAPID, VAPID_SUBJECT: "https://kumiban.example" }));
  assert.equal(readEnv({}).push, null);
  const w = await world(false);
  for (const [method, path] of [["GET", "/api/push/key"], ["GET", "/api/me/push/subscriptions"], ["DELETE", "/api/me/push/subscriptions/00000000-0000-0000-0000-000000000000"], ["POST", "/api/me/present"]] as const) {
    assert.equal((method === "GET" ? await w.ana.get(path) : method === "DELETE" ? await w.ana.del(path) : await w.ana.post(path, {})).status, 404, path);
  }
  assert.equal((await w.subscribe()).status, 404);
  assert.deepEqual((await w.ana.get("/api/me/notifications")).json.push, { available: false });
  assert.equal((await w.ana.get("/api/config")).json.push, undefined);
  await w.ask("Retry policy?");
  await w.sweep();
  assert.ok((await rowsOf(w.h, w.user.id)).every((r) => r.pushAt), "push decided (skipped) on every row");
  await w.h.close();
});

test("subscribe: only https browser push services, checked keys; upsert by endpoint, list, turn off, audit", async () => {
  for (const u of ["https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x", "https://web.push.apple.com/QH4x"]) assert.ok(pushEndpointOk(u), u);
  for (const u of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.test/x", "https://evil.test/push.apple.com", "https://push.apple.com.evil.test/x", "https://fcm.googleapis.com:8443/x", "https://u:p@fcm.googleapis.com/x", "https://127.0.0.1/x", `https://fcm.googleapis.com/${"x".repeat(1000)}`]) assert.equal(pushEndpointOk(u), false, u);
  const w = await world();
  assert.deepEqual((await w.ana.get("/api/push/key")).json, { publicKey: PUSH.publicKey });
  assert.deepEqual((await w.ana.get("/api/me/notifications")).json.push, { available: true });
  assert.equal((await w.ana.get("/api/config")).json.push, true);
  assert.equal((await w.subscribe(w.ana, "https://evil.test/x")).status, 400);
  assert.equal((await w.ana.post("/api/me/push/subscriptions", { endpoint: FCM, keys: { ...keys, auth: "short" } })).status, 400);
  assert.equal((await browser(w.h).get("/api/push/key")).status, 401, "signed in only");
  const s = await w.subscribe();
  assert.equal(s.status, 201);
  assert.equal(s.json.subscription.label, "Chrome on macOS");
  await w.h.db.update(pushSubscriptions).set({ failures: 3, disabledAt: w.h.clock.now() });
  assert.equal((await w.subscribe()).status, 201, "the same browser again");
  const list = (await w.ana.get("/api/me/push/subscriptions")).json.subscriptions;
  assert.equal(list.length, 1);
  assert.equal(list[0].disabled, false, "subscribing again turns it back on");
  assert.equal((await w.h.db.select().from(pushSubscriptions))[0]!.failures, 0);
  // another person signs in on that browser: the subscription moves to them
  const [ben] = await w.h.db.insert(users).values({ email: "ben@example.test", name: "Ben", initials: "BE", avatarColor: "c1" }).returning();
  const other = await w.h.db.insert(pushSubscriptions).values({ userId: ben!.id, endpoint: "https://web.push.apple.com/ben", p256dh: keys.p256dh, auth: keys.auth }).returning();
  assert.equal((await w.ana.del(`/api/me/push/subscriptions/${other[0]!.id}`)).status, 404, "never someone else's");
  assert.equal((await w.subscribe(w.ana, "https://web.push.apple.com/ben")).status, 201);
  assert.equal((await w.h.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, "https://web.push.apple.com/ben")))[0]!.userId, w.user.id);
  assert.equal((await w.ana.del(`/api/me/push/subscriptions/${list[0].id}`)).status, 200);
  assert.equal((await w.ana.get("/api/me/push/subscriptions")).json.subscriptions.length, 1);
  const acts = (await w.h.db.select({ action: auditLog.action }).from(auditLog)).map((r) => r.action);
  assert.ok(acts.includes("push_subscribed") && acts.includes("push_unsubscribed"));
  await w.h.close();
});

test("delivery: a question goes out in the 1.25.3 format, cut to 160 characters, with its decision link and tag", async () => {
  const w = await world();
  await w.subscribe();
  const q = `Which retry policy should the webhook worker use when the partner endpoint keeps timing out for longer than ${"an hour ".repeat(6)}?`;
  await w.ask(q);
  await w.sweep();
  assert.equal(w.fake.sent.length, 1);
  const p = w.fake.sent[0]!.payload;
  const [row] = (await rowsOf(w.h, w.user.id)).filter((r) => r.type === "ask");
  const [dec] = await w.h.db.select().from(decisions);
  assert.ok(row);
  const line1 = "Claude Code · Ana asks you · PAY-1";
  assert.equal(p.title, "Northwind · Payments v2", "1.25.3: the workspace and the board");
  assert.equal(p.body, `${line1}\n${cut(q, 160 - [...line1].length - 1)}`);
  assert.ok([...p.body].length <= 160 && p.body.endsWith("…"));
  assert.ok(p.url.startsWith(`${APP_URL}/w/`) && p.url.endsWith(`/decisions/D-${dec!.number}`), p.url);
  assert.equal(p.tag, dec!.id);
  assert.equal(w.fake.sent[0]!.to.endpoint, FCM);
  assert.ok(row!.pushAt, "marked");
  const [sub] = await w.h.db.select().from(pushSubscriptions);
  assert.equal(sub!.lastUsedAt?.getTime(), w.h.clock.now().getTime());
  await w.sweep();
  assert.equal(w.fake.sent.length, 1, "once");
  // in a second workspace too: the same title (1.25.3: always the workspace)
  await ok(w.ana.post("/api/workspaces", { name: "Second" }));
  await w.ask("Another one?");
  await w.sweep();
  assert.equal(w.fake.sent[1]!.payload.title, "Northwind · Payments v2");
  await w.h.close();
});

test("not while open: present on any session within 2 minutes skips the push; later ones go out", async () => {
  const w = await world();
  await w.subscribe();
  assert.equal((await w.ana.post("/api/me/present", {})).status, 200);
  const [s] = await w.h.db.select().from(sessions).where(eq(sessions.userId, w.user.id));
  assert.equal(s!.presentAt?.getTime(), w.h.clock.now().getTime());
  w.h.clock.advance(10e3);
  await w.ana.post("/api/me/present", {});
  assert.equal((await w.h.db.select().from(sessions).where(eq(sessions.userId, w.user.id)))[0]!.presentAt?.getTime(), s!.presentAt?.getTime(), "at most one write per 30 s");
  await w.ask("While open?");
  await w.sweep();
  assert.equal(w.fake.sent.length, 0);
  assert.ok((await rowsOf(w.h, w.user.id)).every((r) => r.pushAt), "skipped, not held");
  w.h.clock.advance(3 * MIN);
  await w.ask("Away now?");
  await w.sweep();
  assert.equal(w.fake.sent.length, 1);
  await w.h.close();
});

test("active hours: held outside them, then one summary push per workspace when they start", async () => {
  const w = await world();
  await w.subscribe();
  const p = (await w.ana.get("/api/me/notifications")).json.prefs;
  await ok(w.ana.put("/api/me/notifications", { events: p.events, activeFrom: 13, activeTo: 18, weekdaysOnly: false })); // now 12:00 UTC
  await w.ask("First?");
  await w.ask("Second?");
  await w.sweep();
  assert.equal(w.fake.sent.length, 0);
  assert.ok((await rowsOf(w.h, w.user.id)).filter((r) => r.type === "ask").every((r) => r.pushAt === null), "held");
  w.h.clock.advance(HOUR);
  await w.sweep();
  assert.equal(w.fake.sent.length, 1, "one summary, not one each");
  assert.equal(w.fake.sent[0]!.payload.body, "2 things waited for you\n2 decisions");
  assert.ok(w.fake.sent[0]!.payload.url.endsWith("/decisions"));
  assert.ok((await rowsOf(w.h, w.user.id)).every((r) => r.pushAt));
  await w.h.close();
});

test("read rows, the Push setting off, and boards the person can't see send nothing", async () => {
  const w = await world();
  await w.subscribe();
  await w.ask("Read already?");
  await w.h.db.update(notifications).set({ readAt: w.h.clock.now() }).where(eq(notifications.userId, w.user.id));
  await w.sweep();
  assert.equal(w.fake.sent.length, 0, "read in the app");
  const p = (await w.ana.get("/api/me/notifications")).json.prefs;
  assert.equal(p.events.ask.push, true, "push copies Slack's defaults");
  await ok(w.ana.put("/api/me/notifications", { ...p, timeZone: undefined, events: { ...p.events, ask: { email: true, slack: true, push: false } } }));
  await ok(w.ana.put("/api/me/notifications", { ...p, timeZone: undefined, events: { ...p.events, ask: { email: true, slack: true } } }));
  assert.equal((await w.ana.get("/api/me/notifications")).json.prefs.events.ask.push, false, "left out: kept");
  await w.ask("Setting off?");
  await w.sweep();
  assert.equal(w.fake.sent.length, 0, "Push off for questions");
  // a member who isn't on a private board: a card assigned there never pushes; the same on a workspace board does
  const [ben] = await w.h.db.insert(users).values({ email: "ben@example.test", name: "Ben", initials: "BE", avatarColor: "c1" }).returning();
  await w.h.db.insert(workspaceMembers).values({ workspaceId: w.ws, userId: ben!.id, role: "member" });
  await w.h.db.insert(pushSubscriptions).values({ userId: ben!.id, endpoint: "https://web.push.apple.com/ben", p256dh: keys.p256dh, auth: keys.auth });
  const r2 = await w.ana.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", prefix: "SEC" });
  const full = (await w.ana.get(`/api/boards/${r2.json.board.id}`)).json;
  const k2 = await w.ana.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Hidden card" });
  await w.h.db.update(boards).set({ visibility: "private" }).where(eq(boards.id, r2.json.board.id));
  const row = (cardId: string) => ({ workspaceId: w.ws, userId: ben!.id, type: "assign" as const, actorType: "user" as const, actorId: w.user.id, cardId, text: "Ana Ruiz made you the owner of a card" });
  await w.h.db.insert(notifications).values([row(k2.json.card.id), row(w.cardId)]);
  await w.sweep();
  const toBen = w.fake.sent.filter((s) => s.to.endpoint.endsWith("/ben"));
  assert.equal(toBen.length, 1, "only the visible card");
  assert.ok(toBen[0]!.payload.url.includes("/b/PAY/"), toBen[0]!.payload.url);
  assert.equal(toBen[0]!.payload.tag, w.cardId);
  await w.h.close();
});

test("minimal content: the workspace, who and the card id, nothing from the decision", async () => {
  const w = await world();
  await w.subscribe();
  await w.h.db.update(workspaces).set({ minimalEmail: true }).where(eq(workspaces.id, w.ws));
  await w.ask("Secret project codename question?");
  await w.sweep();
  assert.equal(w.fake.sent.length, 1);
  assert.equal(w.fake.sent[0]!.payload.body, "Claude Code · Ana asks you · PAY-1");
  assert.equal(w.fake.sent[0]!.payload.title, "Northwind");
  assert.ok(!JSON.stringify(w.fake.sent[0]!.payload).includes("codename"));
  await w.h.close();
});

test("results: 404/410 delete the device; 5 failures in a row turn it off; unreachable retries next sweep", async () => {
  const w = await world();
  await w.subscribe();
  w.fake.results = [{ ok: false, status: 410 }];
  await w.ask("Gone?");
  await w.sweep();
  assert.equal((await w.h.db.select().from(pushSubscriptions)).length, 0, "deleted");
  assert.ok((await rowsOf(w.h, w.user.id)).every((r) => r.pushAt), "marked: no retry storm");
  await w.subscribe();
  w.fake.results = [{ ok: false, status: null }];
  await w.ask("Unreachable?");
  await w.sweep();
  assert.equal((await w.h.db.select().from(notifications).where(and(eq(notifications.userId, w.user.id), isNull(notifications.pushAt)))).length, 1, "left for the next sweep");
  await w.sweep();
  assert.equal(w.fake.sent.length, 1, "went out on the retry");
  assert.equal((await w.h.db.select().from(pushSubscriptions))[0]!.failures, 0, "a success resets the count");
  for (let i = 0; i < 5; i++) {
    w.fake.results = [{ ok: false, status: 400 }];
    await w.ask(`Failing ${i}?`);
    await w.sweep();
  }
  const [sub] = await w.h.db.select().from(pushSubscriptions);
  assert.equal(sub!.failures, 5);
  assert.ok(sub!.disabledAt, "turned off");
  assert.equal((await w.ana.get("/api/me/push/subscriptions")).json.subscriptions[0].disabled, true, "its row says so");
  await w.ask("After?");
  await w.sweep();
  assert.equal(w.fake.sent.length, 1, "nothing to a device that is off");
  assert.ok((await rowsOf(w.h, w.user.id)).every((r) => r.pushAt));
  await w.h.close();
});

test("reminders: push follows the reminder setting and backoff, one push per run", async () => {
  const w = await world();
  await w.subscribe();
  await w.ask("Still open?");
  await w.sweep();
  assert.equal(w.fake.sent.length, 1);
  w.h.clock.advance(HOUR + MIN);
  await sendReminders(w.deps, w.h.clock.now());
  assert.equal(w.fake.sent.length, 2);
  const p = w.fake.sent[1]!.payload;
  assert.equal(p.tag, "reminder");
  assert.equal(p.body, "Waiting on you 1 h\nStill open?");
  assert.equal(p.title, "Northwind · Payments v2");
  assert.ok(p.url.includes("/decisions/D-"));
  w.h.clock.advance(MIN);
  await sendReminders(w.deps, w.h.clock.now());
  assert.equal(w.fake.sent.length, 2, "backed off");
  await w.h.close();
});

test("migration 0057 marks every existing notification as pushed, and the pending index covers push_at", () => {
  const sql = fs.readFileSync(new URL("../drizzle/0057_release_1_25_0_push.sql", import.meta.url), "utf8");
  assert.match(sql, /UPDATE "notifications" SET "push_at" = now\(\);/);
  assert.match(sql, /CREATE INDEX "notifications_out_idx"[^;]*"push_at" is null/);
  assert.match(sql, /CREATE UNIQUE INDEX "push_subscriptions_endpoint_key"/);
  assert.match(sql, /ALTER TABLE "sessions" ADD COLUMN "present_at"/);
});

test("service worker: shows the push and opens its link on tap, same origin only; offline page unchanged", () => {
  assert.match(SERVICE_WORKER, /addEventListener\("push"/);
  assert.match(SERVICE_WORKER, /showNotification\(/);
  assert.match(SERVICE_WORKER, /addEventListener\("notificationclick"/);
  assert.match(SERVICE_WORKER, /openWindow\(url\)/);
  assert.match(SERVICE_WORKER, /x\.origin === self\.location\.origin/);
  assert.match(SERVICE_WORKER, /c\.match\("\/offline"\)/);
  assert.doesNotThrow(() => new Function(SERVICE_WORKER));
  assert.equal(cut("a".repeat(130), 120).length, 120);
  assert.equal(cut("short"), "short");
});
