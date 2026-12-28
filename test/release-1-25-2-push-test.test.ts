// SPDX-License-Identifier: FSL-1.1-MIT
// 1.25.2: the temporary test push (POST /api/me/push/test) and the browser helpers behind the temporary Turn on push
// control. The sender is a fake: no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import { pushSubscriptions, users } from "../src/server/db/schema.ts";
import { pushFrom } from "../src/server/env.ts";
import { FakePush } from "../src/server/notify/push.ts";
import { deviceLabel, iosNotInstalled, keyBytes } from "../src/shared/push-device.ts";

const VAPID = { VAPID_PUBLIC_KEY: Buffer.alloc(65, 4).toString("base64url"), VAPID_PRIVATE_KEY: Buffer.alloc(32, 5).toString("base64url"), VAPID_SUBJECT: "mailto:ops@example.test" };
const keys = { p256dh: Buffer.alloc(65, 1).toString("base64url"), auth: Buffer.alloc(16, 2).toString("base64url") };

async function world(on = true) {
  const fake = new FakePush();
  const h = await harness(on ? { push: pushFrom(VAPID)! } : {}, undefined, undefined, undefined, undefined, undefined, undefined, on ? fake : undefined);
  const { b: ana, user } = await setUp(h);
  const subscribe = (endpoint: string) => ana.post("/api/me/push/subscriptions", { endpoint, keys, label: "Chrome on macOS" });
  return { h, ana, user, fake, subscribe };
}

test("test push: 404 while push is off", async () => {
  const w = await world(false);
  assert.equal((await w.ana.post("/api/me/push/test", {})).status, 404);
  await w.h.close();
});

test("test push: own turned-on devices only, right away, ignoring active hours and an open Kumiban", async () => {
  const w = await world();
  await w.subscribe("https://fcm.googleapis.com/fcm/send/mine");
  await w.subscribe("https://web.push.apple.com/mine-off");
  await w.h.db.update(pushSubscriptions).set({ disabledAt: w.h.clock.now() }).where(eq(pushSubscriptions.endpoint, "https://web.push.apple.com/mine-off"));
  const [ben] = await w.h.db.insert(users).values({ email: "ben@example.test", name: "Ben", initials: "BE", avatarColor: "c1" }).returning();
  await w.h.db.insert(pushSubscriptions).values({ userId: ben!.id, endpoint: "https://web.push.apple.com/ben", p256dh: keys.p256dh, auth: keys.auth });
  // outside active hours (now 12:00 UTC) and present right now: the engine would hold or skip; the test push doesn't
  const p = (await w.ana.get("/api/me/notifications")).json.prefs;
  assert.equal((await w.ana.put("/api/me/notifications", { events: p.events, activeFrom: 13, activeTo: 18, weekdaysOnly: false })).status, 200);
  assert.equal((await w.ana.post("/api/me/present", {})).status, 200);
  const r = await w.ana.post("/api/me/push/test", {});
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { sent: 1, failed: 0 });
  assert.equal(w.fake.sent.length, 1);
  assert.equal(w.fake.sent[0]!.to.endpoint, "https://fcm.googleapis.com/fcm/send/mine");
  assert.deepEqual(w.fake.sent[0]!.payload, { title: "Northwind", body: "Test push\nPush works on this device.", url: `${w.h.env.appUrl}/settings/notifications`, tag: "kumiban-test" });
  assert.ok((await w.h.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, "https://fcm.googleapis.com/fcm/send/mine")))[0]!.lastUsedAt, "last used set");
  await w.h.close();
});

test("test push: a 410 deletes the device and counts as failed; other failures count toward turning it off", async () => {
  const w = await world();
  await w.subscribe("https://fcm.googleapis.com/fcm/send/gone");
  await w.subscribe("https://web.push.apple.com/flaky");
  w.fake.results = [{ ok: false, status: 410 }, { ok: false, status: 400 }];
  const r = await w.ana.post("/api/me/push/test", {});
  assert.deepEqual(r.json, { sent: 0, failed: 2 });
  const rows = await w.h.db.select().from(pushSubscriptions);
  assert.equal(rows.length, 1, "the 410 one is deleted");
  assert.equal(rows[0]!.failures, 1);
  await w.h.close();
});

test("test push: rate limited to 10 an hour per person", async () => {
  const w = await world();
  for (let i = 0; i < 10; i++) assert.equal((await w.ana.post("/api/me/push/test", {})).status, 200, `try ${i + 1}`);
  assert.equal((await w.ana.post("/api/me/push/test", {})).status, 429);
  w.h.clock.advance(3600e3 + 1000);
  assert.equal((await w.ana.post("/api/me/push/test", {})).status, 200, "a new hour");
  await w.h.close();
});

test("browser helpers: the base64url key decodes to its bytes; device labels; iPhone outside the home screen", () => {
  const raw = Buffer.from(Array.from({ length: 65 }, (_, i) => (i * 37 + 251) % 256));
  assert.deepEqual(Buffer.from(keyBytes(raw.toString("base64url"))), raw);
  assert.deepEqual([...keyBytes(Buffer.from([0xfb, 0xff]).toString("base64url"))], [0xfb, 0xff], "- and _ and no padding");
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  const chromeWin = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  assert.equal(deviceLabel(mac), "Safari on macOS");
  assert.equal(deviceLabel(mac, true), "Safari on iPad");
  assert.equal(deviceLabel(iphone), "Safari on iPhone");
  assert.equal(deviceLabel(chromeWin), "Chrome on Windows");
  assert.equal(deviceLabel(`${chromeWin} Edg/131.0.0.0`), "Edge on Windows");
  assert.equal(iosNotInstalled(iphone, 5, false), true);
  assert.equal(iosNotInstalled(iphone, 5, true), false, "opened from the home screen");
  assert.equal(iosNotInstalled(mac, 5, false), true, "iPad reporting a Mac");
  assert.equal(iosNotInstalled(mac, 0, false), false, "a Mac");
});
