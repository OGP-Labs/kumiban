// SPDX-License-Identifier: FSL-1.1-MIT
// Browser push (SPEC §6.4 "Push", 1.25.0): the sender (web-push: VAPID signing and Web Push encryption, so the push
// service can't read the payload), the endpoint allowlist, the payload, "not while open" and sending to a person's
// devices with the result rules. The engine (deliver.ts) decides what goes out; this file only sends.
import { and, eq, isNull, max, sql } from "drizzle-orm";
import { sendNotification, WebPushError } from "web-push";
import type { DB } from "../db/index.ts";
import type { PushEnv } from "../env.ts";
import { pushSubscriptions, sessions, workspaceMembers } from "../db/schema.ts";
import { safeError } from "../observe.ts";

type Q = DB | Parameters<Parameters<DB["transaction"]>[0]>[0]; // the database or a transaction
export interface PushTarget { endpoint: string; p256dh: string; auth: string }
// status: the push service's HTTP status; null when it couldn't be reached (network error, timeout)
export type PushResult = { ok: true } | { ok: false; status: number | null };
export interface PushSender { send(to: PushTarget, payload: string, vapid: PushEnv): Promise<PushResult> }

export const PUSH_TTL_S = 24 * 3600; // a push the device can't take within a day is dropped by the push service
export const PRESENT_MS = 2 * 60e3; // "not while open": present on any session within the last 2 minutes
export const PRESENT_WRITE_MS = 30e3; // sessions.present_at is written at most every 30 s
export const MAX_FAILURES = 5; // failures in a row that turn a device off
export const BODY_MAX = 120;

export function httpPush(): PushSender {
  return {
    async send(to, payload, vapid) {
      try {
        await sendNotification({ endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } }, payload, { vapidDetails: vapid, TTL: PUSH_TTL_S, urgency: "high", timeout: 10e3 });
        return { ok: true };
      } catch (e) {
        return { ok: false, status: e instanceof WebPushError && e.statusCode > 0 ? e.statusCode : null };
      }
    },
  };
}

// tests: records every push; `results` answers the next sends in order (then they succeed)
export class FakePush implements PushSender {
  sent: { to: PushTarget; payload: PushPayload }[] = [];
  results: PushResult[] = [];
  async send(to: PushTarget, payload: string): Promise<PushResult> {
    const r = this.results.shift() ?? { ok: true };
    if (r.ok) this.sent.push({ to, payload: JSON.parse(payload) as PushPayload });
    return r;
  }
}

// The endpoint is an address the server will POST to, so only the browsers' own push services are accepted:
// Chrome, Edge (Chromium), Opera, Samsung Internet and Android (Firebase Cloud Messaging), Firefox (Mozilla autopush),
// Edge on Windows (WNS) and Safari on macOS, iPhone and iPad (Apple). https on the default port, no user or password.
const PUSH_HOSTS = ["fcm.googleapis.com"];
const PUSH_SUFFIXES = [".push.services.mozilla.com", ".notify.windows.com", ".push.apple.com"];
export const ENDPOINT_MAX = 1000;
export function pushEndpointOk(v: string): boolean {
  if (v.length > ENDPOINT_MAX) return false;
  let u: URL;
  try { u = new URL(v); } catch { return false; }
  if (u.protocol !== "https:" || u.port !== "" || u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  return PUSH_HOSTS.includes(h) || PUSH_SUFFIXES.some((s) => h.endsWith(s) && h.length > s.length);
}

/* ---------- the payload ---------- */
// {title, body, url, tag}: the service worker shows title and body, opens url on tap, and a later push with the same tag
// replaces the earlier one. Only the bell row's text, never descriptions, full comments or attachments.
export interface PushPayload { title: string; body: string; url: string; tag: string }
export const cut = (s: string, n = BODY_MAX) => {
  const cs = [...s.replace(/\s+/g, " ").trim()];
  return cs.length > n ? `${cs.slice(0, n - 1).join("").trimEnd()}…` : cs.join("");
};
export const pushPayload = (p: PushPayload) => JSON.stringify({ title: cut(p.title, 60), body: cut(p.body), url: p.url, tag: p.tag.slice(0, 100) });
// "Kumiban", or the workspace's name when the person is in more than one
export async function titleFor(db: Q, userId: string) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(workspaceMembers).where(eq(workspaceMembers.userId, userId));
  return (ws: string) => (Number(r?.n ?? 0) > 1 ? ws : "Kumiban");
}

/* ---------- who gets one ---------- */
// has Kumiban visible on any session within the last 2 minutes
export async function presentNow(db: DB, userId: string, now: Date) {
  const [r] = await db.select({ at: max(sessions.presentAt) }).from(sessions).where(eq(sessions.userId, userId));
  return !!r?.at && now.getTime() - r.at.getTime() < PRESENT_MS;
}
export const enabledSubs = (db: DB, userId: string) => db.select().from(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), isNull(pushSubscriptions.disabledAt)));
/* ---------- sending ---------- */
// One payload to each of the person's devices. 404/410: the subscription is gone, deleted. Any other failure counts
// (failures + 1; at 5 the device is turned off); a success resets the count. retry: nothing went out and a device
// couldn't be reached or the push service was busy (no answer, 429, 5xx), so the caller may leave the row for the
// next sweep; the failure count stops that after 5 tries.
type Sub = typeof pushSubscriptions.$inferSelect;
export async function pushTo(d: { db: Q; push: PushSender; vapid: PushEnv }, subs: Sub[], payload: PushPayload, now: Date): Promise<{ sent: number; retry: boolean }> {
  const body = pushPayload(payload);
  let sent = 0, transient = false;
  for (const s of subs.filter((x) => !x.disabledAt)) {
    let r: PushResult;
    try { r = await d.push.send({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, body, d.vapid); }
    catch (e) { console.error(JSON.stringify({ level: "error", msg: "push send threw", error: safeError(e) })); r = { ok: false, status: null }; }
    if (r.ok) {
      sent++;
      await d.db.update(pushSubscriptions).set({ failures: 0, lastUsedAt: now }).where(eq(pushSubscriptions.id, s.id));
      continue;
    }
    // gone: deleted, and skipped for the rest of this sweep (the caller's list is reused)
    if (r.status === 404 || r.status === 410) { await d.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id)); s.disabledAt = now; continue; }
    const failures = s.failures + 1;
    s.failures = failures; // the caller's list stays current within one sweep
    if (failures >= MAX_FAILURES) s.disabledAt = now;
    else if (r.status === null || r.status === 429 || r.status >= 500) transient = true;
    await d.db.update(pushSubscriptions).set(failures >= MAX_FAILURES ? { failures, disabledAt: now } : { failures }).where(eq(pushSubscriptions.id, s.id));
    console.error(JSON.stringify({ level: "error", msg: "push failed", status: r.status, failures }));
  }
  return { sent, retry: sent === 0 && transient };
}
