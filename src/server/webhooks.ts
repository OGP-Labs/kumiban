// SPDX-License-Identifier: FSL-1.1-MIT
// Outgoing webhooks (SPEC §6.3). A workspace's owner and admins register endpoints and pick events. When something
// happens, one delivery row per matching endpoint is written in the same transaction as the change (so only committed
// changes are sent), with the payload fixed at that moment. The job runner sweeps due rows, claims them with
// FOR UPDATE SKIP LOCKED and a lease, POSTs them signed with HMAC-SHA256, and retries with backoff. An endpoint that
// keeps failing for 3 days is switched off.
//   Signature: X-Kumiban-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with the endpoint secret>.
//   Private boards never produce events: a workspace webhook would otherwise show them to admins who aren't on them.
//   Chat messages are private to the person and the agent, so message.created carries ids, never the text.
import { jobEvents } from "./job-events.ts";
import crypto from "node:crypto";
import net from "node:net";
import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { SlackEvent, WebhookEvent } from "./db/schema.ts";
import { flushCallbacks } from "./agent-inbox.ts";
import { pushStats } from "./agents/push.ts";
import { agents, auditLog, boards, cards, decisions, lists, removals, users, webhookDeliveries, webhooks, workspaceMembers, workspaces } from "./db/schema.ts";
import type { Mailer } from "./email/index.ts";
import { endpointTurnedOffEmail } from "./email/account.ts";
import { dayTime } from "./email/render.ts";
import { sendQuiet } from "./email/send.ts";
import { agentSlug } from "./routes/agents.ts";
import { log } from "./observe.ts";
import { cardLink } from "./addresses.ts";
import { wsSlugOf } from "./ws-slugs.ts";
import { checkedAddress, pinnedFetch } from "./netsafe.ts";
import type { Resolve } from "./netsafe.ts";
import { emit } from "./live.ts";
import { anySlackChannel, queueSlackPosts } from "./slack-channels.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
// the events Settings › Webhooks offers, in SPEC's order (§11c). card.updated isn't offered for new endpoints; endpoints
// that already have it keep it (LEGACY_EVENTS). 1.10.1: four more, opt-in: an endpoint gets only the events it
// lists, so existing endpoints hear nothing new until someone ticks them.
export const WEBHOOK_EVENTS: WebhookEvent[] = ["decision.created", "decision.answered", "card.created", "card.moved", "comment.created", "message.created",
  "decision.reassigned", "decision.withdrawn", "decision.handed", "card.assigned"];
export const LEGACY_EVENTS: WebhookEvent[] = ["card.updated"];
export const MAX_WEBHOOKS = 10;
// retry schedule after a failed attempt: 1 min, 5 min, 30 min, 2 h, 6 h, 15 h (about 24 h in all, SPEC §6.3)
export const BACKOFF_MS = [60e3, 5 * 60e3, 30 * 60e3, 2 * 3600e3, 6 * 3600e3, 15 * 3600e3];
export const MAX_ATTEMPTS = BACKOFF_MS.length + 1;
// an endpoint whose deliveries have all failed for this long is switched off (SPEC §6.3, §11c)
export const DISABLE_AFTER_MS = 3 * 86400e3;
const LEASE_MS = 2 * 60e3, TIMEOUT_MS = 10e3, BATCH = 50;

/* ---------- signing ---------- */
export const newSecret = () => "whsec_" + crypto.randomBytes(24).toString("base64url");
// The signing secret is needed itself (HMAC), so it can't be hashed: it is stored sealed with WEBHOOK_SECRET_KEY
// (AES-256-GCM, "v1.<iv>.<tag>.<data>"). Rows written before encryption ("whsec_…") are read as they are.
export function sealSecret(key: Buffer, secret: string) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([c.update(secret, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}
export function openSecret(key: Buffer | null, stored: string): string | null {
  if (stored.startsWith("whsec_")) return stored;
  const [v, iv, tag, data] = stored.split(".");
  if (!key || v !== "v1" || !iv || !tag || !data) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch { return null; }
}
export function sign(secret: string, t: number, body: string) {
  return `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
}
// while a rolled secret's old one still works, the header carries one v1= per secret (new first)
export function signAll(secrets: string[], t: number, body: string) {
  return [`t=${t}`, ...secrets.map((s) => `v1=${crypto.createHmac("sha256", s).update(`${t}.${body}`).digest("hex")}`)].join(",");
}
// what a receiver does: recompute the HMAC over "<t>.<body>" and refuse old timestamps (replays); any v1= may match
export function verifySignature(secret: string, header: string, body: string, nowSec: number, toleranceSec = 300) {
  const parts = header.split(",").map((p) => p.split("=", 2) as [string, string | undefined]);
  const t = Number(parts.find(([k]) => k === "t")?.[1]), v1s = parts.filter(([k, v]) => k === "v1" && /^[0-9a-f]{64}$/.test(v ?? "")).map(([, v]) => v as string);
  if (!Number.isInteger(t) || Math.abs(nowSec - t) > toleranceSec || !v1s.length) return false;
  const want = crypto.createHmac("sha256", secret).update(`${t}.${body}`).digest();
  return v1s.some((v) => crypto.timingSafeEqual(want, Buffer.from(v, "hex")));
}

/* ---------- where a webhook may point ---------- */
// loopback, private, link-local, CGNAT, unique-local, multicast and unspecified addresses (IPv4 and IPv6)
export function isPrivateAddress(ip: string): boolean {
  let a = ip.toLowerCase().replace(/^\[|\]$/g, "");
  // IPv4-mapped IPv6, dotted (::ffff:127.0.0.1) or as URL parsing writes it (::ffff:7f00:1)
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a), hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(a);
  if (mapped) a = mapped[1] as string;
  else if (hex) { const hi = parseInt(hex[1] as string, 16), lo = parseInt(hex[2] as string, 16); a = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`; }
  if (net.isIPv4(a)) {
    const [x, y] = a.split(".").map(Number) as [number, number];
    return x === 0 || x === 10 || x === 127 || x >= 224 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127) || (x === 198 && (y === 18 || y === 19));
  }
  if (net.isIPv6(a)) return a === "::" || a === "::1" || a.startsWith("::ffff:") || /^::[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(a) || /^f[cd]/.test(a) || /^fe[89ab]/.test(a) || /^ff/.test(a) || a.startsWith("64:ff9b:");
  return false;
}
// the URL check when an endpoint is saved: http(s) only, no credentials, and (unless self-hosting allows it) no private
// hosts written as an address or a local name. Names are resolved again at send time (httpWebhooks).
export function checkUrl(raw: string, allowPrivate: boolean): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return "Enter a full URL, starting with https://."; }
  // https only (SPEC §11c); plain http only where self-hosting allows private targets (one network, no TLS)
  if (u.protocol !== "https:" && !(allowPrivate && u.protocol === "http:")) return "Use an https:// URL.";
  if (u.username || u.password) return "Leave the user name and password out of the URL.";
  if (allowPrivate) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || /\.(localhost|local|internal|lan|home)$/.test(host) || !host.includes(".") && !net.isIP(host)) return "Webhooks can't point at this server's own network. Use a public address.";
  if (net.isIP(host) && isPrivateAddress(host)) return "Webhooks can't point at private or loopback addresses. Use a public address.";
  return null;
}

/* ---------- sending (behind an interface: a fake in tests) ---------- */
export interface WebhookSender { post(url: string, body: string, headers: Record<string, string>): Promise<{ status: number }> }
// fetchImpl: tests only (it skips the pinned connection); resolve: tests too
export function httpWebhooks(fetchImpl?: typeof fetch, allowPrivate = false, resolve?: Resolve): WebhookSender {
  return {
    async post(url, body, headers) {
      const err = checkUrl(url, allowPrivate);
      if (err) throw new Error(err);
      let send: typeof fetch = fetchImpl ?? fetch;
      if (!allowPrivate) {
        // resolve once, check, and connect to that address: no second lookup (DNS rebinding, src/server/netsafe.ts)
        const addr = await checkedAddress(new URL(url).hostname, isPrivateAddress, resolve).catch(() => { throw new Error("the address resolves to a private network"); });
        send = fetchImpl ?? pinnedFetch(addr);
      }
      // no redirects: a public URL could otherwise bounce the request onto a private one
      const r = await send(url, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
      await r.body?.cancel().catch(() => {});
      return { status: r.status };
    },
  };
}
// tests: records every request; status() decides the reply (default 200), or throws to act like a network error
export class FakeWebhooks implements WebhookSender {
  sent: { url: string; body: string; headers: Record<string, string> }[] = [];
  status: (url: string) => number = () => 200;
  async post(url: string, body: string, headers: Record<string, string>) {
    this.sent.push({ url, body, headers });
    const s = this.status(url);
    if (s === 0) throw new Error("connection refused");
    return { status: s };
  }
}

/* ---------- queueing ---------- */
export async function queueWebhook(db: DB | Tx, ws: string, event: WebhookEvent, data: Record<string, unknown>, now: Date) {
  // workspace endpoints only: an agent's own callback (agent_id) gets just the events addressed to it (src/server/agent-inbox.ts)
  const hooks = await db.select({ id: webhooks.id }).from(webhooks).where(and(eq(webhooks.workspaceId, ws), isNull(webhooks.agentId), eq(webhooks.active, true), sql`${event} = any(${webhooks.events})`));
  if (!hooks.length) return 0;
  const rows = await db.insert(webhookDeliveries).values(hooks.map((h) => ({ webhookId: h.id, workspaceId: ws, event, payload: { event, workspace_id: ws, created_at: now.toISOString(), data }, nextAt: now }))).returning({ id: webhookDeliveries.id });
  await jobEvents(db, "webhook.delivery", rows.map((r) => ({ id: r.id, ws })));
  return hooks.length;
}

// activity types that are webhook events (the rest, such as comment edits, aren't)
export function eventFor(type: string): WebhookEvent | null {
  if (type === "comment_added") return "comment.created";
  if (type === "card_created") return "card.created";
  if (type === "card_moved" || type === "card_moved_board") return "card.moved";
  if (type === "decision_asked") return "decision.created";
  if (type === "decision_answered") return "decision.answered";
  if (type === "card_reordered") return null;
  if (type.startsWith("card_")) return "card.updated";
  return null;
}

// called next to every activity row: works out the event and a snapshot of the card or decision, scoped to the workspace.
// 1.10.1: a route may name the event itself (event) and add a few ids to the data (extra); same snapshot, same rules.
// 1.12.0: the Slack channel adapter rides on this one: the same snapshot also queues a post for each workspace
// Slack channel that takes the event (src/server/slack-channels.ts), so private boards never post there either.
// 1.14.0: decision.commented is channel-only: it queues Slack posts and never a webhook delivery.
export async function webhookFromActivity(db: DB | Tx, e: { workspaceId: string; boardId: string; cardId: string | null; type: string; actorType: string; actorId: string | null; payload: Record<string, unknown>; event?: SlackEvent; extra?: Record<string, unknown> }, now: Date) {
  const event = e.event ?? eventFor(e.type);
  if (!event) return;
  const hookEvent: WebhookEvent | null = event === "decision.commented" ? null : event;
  const [any] = hookEvent ? await db.select({ id: webhooks.id }).from(webhooks).where(and(eq(webhooks.workspaceId, e.workspaceId), isNull(webhooks.agentId), eq(webhooks.active, true), sql`${hookEvent} = any(${webhooks.events})`)).limit(1) : [];
  if (!any && !(await anySlackChannel(db, e.workspaceId, event))) return;
  const [b] = await db.select({ id: boards.id, name: boards.name, prefix: boards.prefix, visibility: boards.visibility }).from(boards).where(and(eq(boards.id, e.boardId), eq(boards.workspaceId, e.workspaceId)));
  if (!b || b.visibility === "private") return;
  const board = { id: b.id, name: b.name };
  // both channels get the same data: the workspace webhooks, then the workspace's Slack channels
  const out = async (data: Record<string, unknown>) => { if (hookEvent) await queueWebhook(db, e.workspaceId, hookEvent, data, now); await queueSlackPosts(db, e.workspaceId, b.id, event, data, now); };
  const actor = { type: e.actorType, id: e.actorId };
  let card: Record<string, unknown> | null = null;
  if (e.cardId) {
    const [k] = await db.select({ id: cards.id, number: cards.number, title: cards.title, done: cards.done, listId: cards.listId, list: lists.name, archivedAt: cards.archivedAt, dueDate: cards.dueDate, priority: cards.priority })
      .from(cards).innerJoin(lists, eq(lists.id, cards.listId)).where(and(eq(cards.id, e.cardId), eq(cards.workspaceId, e.workspaceId)));
    if (k) card = { id: k.id, ref: `${b.prefix}-${k.number}`, title: k.title, done: k.done, archived: !!k.archivedAt, due_date: k.dueDate, priority: k.priority, list: { id: k.listId, name: k.list }, path: cardLink("", await wsSlugOf(db, e.workspaceId), b, k.number) };
  }
  // a card comment: ids only (card_id, comment_id); the receiver reads the text with its own access
  if (event === "comment.created") {
    const commentId = typeof e.payload.commentId === "string" ? e.payload.commentId : null;
    if (!card || !commentId) return;
    await out({ card_id: card.id, comment_id: commentId, board_id: b.id, actor });
    return;
  }
  if (event.startsWith("card.")) {
    if (!card) return;
    await out({ card, board, actor, change: e.type, ...e.extra });
    return;
  }
  const decId = typeof e.payload.decisionId === "string" ? e.payload.decisionId : null;
  if (!decId) return;
  const [dec] = await db.select().from(decisions).where(and(eq(decisions.id, decId), eq(decisions.workspaceId, e.workspaceId)));
  if (!dec) return;
  const opt = dec.answerOption ? dec.answerOption === "other" ? "Something else" : dec.options.find((o) => o.key === dec.answerOption)?.label ?? null : null;
  await out({
    decision: { id: dec.id, title: dec.title, status: dec.status, from: { type: dec.fromType, id: dec.fromId }, to_user_id: dec.toId, options: dec.options.map((o) => ({ key: o.key, label: o.label })), answer: dec.answerOption ? { option: dec.answerOption, label: opt, note: dec.answerNote, by_user_id: dec.answeredById } : null, path: `/decision/${dec.id}` },
    card, board, actor, ...e.extra,
  });
}

/* ---------- the sweep ---------- */
// payloads keep app paths (the event is written where the app URL isn't at hand); links go out absolute
export function withUrls(v: unknown, appUrl: string): unknown {
  if (Array.isArray(v)) return v.map((x) => withUrls(x, appUrl));
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => k === "path" && typeof x === "string" ? ["url", appUrl + x] : [k, withUrls(x, appUrl)]));
}
const UNREADABLE = "Signing secret unreadable: check WEBHOOK_SECRET_KEY";
// one signed POST of a delivery; null when the stored secret can't be opened (WEBHOOK_SECRET_KEY missing or changed):
// never send unsigned. ms: how long the endpoint took to answer (Send test shows it).
async function sendDelivery(sender: WebhookSender, h: typeof webhooks.$inferSelect, d: typeof webhookDeliveries.$inferSelect, appUrl: string, now: Date, key: Buffer | null) {
  const secret = openSecret(key, h.secret);
  if (!secret) return null;
  const body = JSON.stringify({ id: d.id, ...(withUrls(d.payload, appUrl) as object) });
  const t = Math.floor(now.getTime() / 1000);
  const old = h.prevSecret && h.prevSecretUntil && h.prevSecretUntil > now ? openSecret(key, h.prevSecret) : null;
  let status: number | null = null, error: string | null = null, timedOut = false;
  const t0 = performance.now();
  try {
    status = (await sender.post(h.url, body, { "content-type": "application/json", "user-agent": "Kumiban-Webhooks/1", "x-kumiban-event": d.event, "x-kumiban-delivery": d.id, "x-kumiban-signature": signAll(old ? [secret, old] : [secret], t, body) })).status;
    if (status < 200 || status >= 300) error = `HTTP ${status}`;
  } catch (e) { timedOut = (e as Error)?.name === "TimeoutError"; error = String((e as Error)?.message ?? e).slice(0, 300); }
  return { status, error, timedOut, ms: Math.round(performance.now() - t0) };
}

// Send test on an agent's callback URL (SPEC §11g item 5): the "webhook.test" delivery is sent now, in the request,
// once, and its result comes back: "Test delivered · 200 OK in 180 ms" or "Test failed · 502 from ci.example.com".
// The row is inserted already leased, so the sweep never sends it as well.
export type TestResult = { ok: true; status: number; ms: number } | { ok: false; status: number | null; reason: string };
export async function sendTestNow(db: DB, sender: WebhookSender, h: typeof webhooks.$inferSelect, payload: Record<string, unknown>, appUrl: string, now: Date, key: Buffer | null): Promise<TestResult> {
  const [d] = await db.insert(webhookDeliveries).values({ webhookId: h.id, workspaceId: h.workspaceId, event: "webhook.test", payload, nextAt: new Date(now.getTime() + LEASE_MS) }).returning();
  const sent = await sendDelivery(sender, h, d!, appUrl, now, key);
  if (!sent) {
    await db.update(webhookDeliveries).set({ status: "failed", attempts: 1, error: UNREADABLE }).where(eq(webhookDeliveries.id, d!.id));
    return { ok: false, status: null, reason: "the signing secret can’t be read on this server" };
  }
  await db.update(webhookDeliveries).set({ status: sent.error ? "failed" : "ok", attempts: 1, responseStatus: sent.status, error: sent.error, ...(sent.error ? {} : { deliveredAt: now }) }).where(eq(webhookDeliveries.id, d!.id));
  if (!sent.error) return { ok: true, status: sent.status!, ms: sent.ms };
  return { ok: false, status: sent.status, reason: failReason(h.url, sent.status, sent.timedOut, sent.error) };
}
// "502 from ci.example.com", "couldn’t connect (no answer after 10 s)"
export const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };
export function failReason(url: string, status: number | null, timedOut: boolean, error: string | null) {
  if (status !== null) return `${status} from ${hostOf(url)}`;
  if (timedOut || /timeout|timed out/i.test(error ?? "")) return `couldn’t connect (no answer after ${TIMEOUT_MS / 1000} s)`;
  return `couldn’t connect (${error ?? "no answer"})`;
}

export async function deliverWebhooks(db: DB, sender: WebhookSender, appUrl: string, now: Date, key: Buffer | null = null, mailer?: Mailer) {
  // 1.5.0: agent callbacks whose 30 s window has passed get their held events queued as one POST first
  await flushCallbacks(db, now);
  // claim: move next_at forward (a lease), so another process or a crash mid-send doesn't send twice in a row
  const claimed = await db.transaction(async (tx) => {
    const rows = await tx.select({ id: webhookDeliveries.id }).from(webhookDeliveries).where(and(eq(webhookDeliveries.status, "pending"), lte(webhookDeliveries.nextAt, now))).orderBy(asc(webhookDeliveries.nextAt)).limit(BATCH).for("update", { skipLocked: true });
    if (!rows.length) return [];
    return tx.update(webhookDeliveries).set({ nextAt: new Date(now.getTime() + LEASE_MS) }).where(inArray(webhookDeliveries.id, rows.map((r) => r.id))).returning();
  });
  let ok = 0, failed = 0;
  const touched = new Set<string>(); // workspaces whose deliveries changed: one live hint each, after the batch
  for (const d of claimed) {
    touched.add(d.workspaceId);
    const [h] = await db.select().from(webhooks).where(and(eq(webhooks.id, d.webhookId), eq(webhooks.workspaceId, d.workspaceId)));
    const testing = d.event === "webhook.test";
    if (!h || (!h.active && !testing)) { await db.update(webhookDeliveries).set({ status: "failed", error: "Endpoint disabled" }).where(eq(webhookDeliveries.id, d.id)); continue; }
    // deleted, but Undo is still offered (SPEC §11d item 11): hold it until the window ends; Undo sends it, otherwise the
    // endpoint and its deliveries are deleted
    const [held] = await db.select({ until: removals.undoUntil }).from(removals).where(and(eq(removals.subjectId, h.id), eq(removals.workspaceId, h.workspaceId), sql`${removals.data}->>'kind' = 'webhook'`)).limit(1);
    if (held) { await db.update(webhookDeliveries).set({ nextAt: new Date(Math.max(held.until.getTime(), now.getTime()) + 5000) }).where(eq(webhookDeliveries.id, d.id)); continue; }
    const sent = await sendDelivery(sender, h, d, appUrl, now, key);
    if (h.agentId && sent) pushStats.callbackPosts++;
    if (!sent) { await db.update(webhookDeliveries).set({ status: "failed", error: UNREADABLE }).where(eq(webhookDeliveries.id, d.id)); continue; }
    const { status, error } = sent;
    const attempts = d.attempts + 1;
    if (!error) {
      ok++;
      await db.update(webhookDeliveries).set({ status: "ok", attempts, responseStatus: status, error: null, deliveredAt: now }).where(eq(webhookDeliveries.id, d.id));
      if (h.failures || h.failingSince) await db.update(webhooks).set({ failures: 0, failingSince: null }).where(eq(webhooks.id, h.id));
      continue;
    }
    failed++;
    if (testing) { await db.update(webhookDeliveries).set({ status: "failed", attempts, responseStatus: status, error }).where(eq(webhookDeliveries.id, d.id)); continue; }
    const done = attempts >= MAX_ATTEMPTS;
    await db.update(webhookDeliveries).set({ status: done ? "failed" : "pending", attempts, responseStatus: status, error, nextAt: new Date(now.getTime() + (BACKOFF_MS[attempts - 1] ?? 0)) }).where(eq(webhookDeliveries.id, d.id));
    // the failing streak starts at the first failure after a success; 3 days of nothing but failures turns it off
    const [w] = await db.update(webhooks).set({ failures: sql`${webhooks.failures} + 1`, failingSince: sql`coalesce(${webhooks.failingSince}, ${now.toISOString()}::timestamptz)` }).where(eq(webhooks.id, h.id)).returning({ failingSince: webhooks.failingSince });
    if (w?.failingSince && now.getTime() - w.failingSince.getTime() >= DISABLE_AFTER_MS) {
      // only the sweep that turns it off records it (another process may have done so a moment earlier)
      const [off] = await db.update(webhooks).set({ active: false, disabledAt: now, disabledReason: `Every delivery failed for 3 days (${error}).`, updatedAt: now }).where(and(eq(webhooks.id, h.id), eq(webhooks.active, true))).returning({ id: webhooks.id });
      if (!off) continue;
      await db.update(webhookDeliveries).set({ status: "failed", error: "Endpoint disabled" }).where(and(eq(webhookDeliveries.webhookId, h.id), eq(webhookDeliveries.status, "pending")));
      // Settings › Audit log: "turned off the webhook <url> after 3 days of failed deliveries" (target "<id>:<url>")
      await db.insert(auditLog).values({ workspaceId: h.workspaceId, actorType: "system", actorId: null, action: "webhook.disabled", target: `${h.id}:${h.url}`, ip: null, createdAt: now });
      log("warn", "webhook disabled", { webhook: h.id, workspace: h.workspaceId });
      // SPEC §11h item 6: the endpoint-turned-off email, once per turn-off (only this sweep got `off`)
      if (mailer) await sendTurnedOff(db, mailer, appUrl, h, now, failReason(h.url, status, sent.timedOut, error));
    }
  }
  for (const ws of touched) await emit(db, { type: "webhooks", ws });
  return { ok, failed };
}

// endpoint-turned-off (SPEC §11h item 6, an always-sent account email): to whoever set the webhook or callback
// URL up, or the workspace owner when that person is no longer a member. A workspace webhook links to Settings ›
// Webhooks, a callback URL to Manage agent.
async function sendTurnedOff(db: DB, mailer: Mailer, appUrl: string, h: typeof webhooks.$inferSelect, now: Date, reason: string) {
  const [ws] = await db.select({ name: workspaces.name, slug: workspaces.slug }).from(workspaces).where(eq(workspaces.id, h.workspaceId));
  if (!ws) return;
  const member = (cond: ReturnType<typeof eq>) => db.select({ email: users.email }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(and(eq(workspaceMembers.workspaceId, h.workspaceId), cond)).limit(1);
  let [to] = h.createdBy ? await member(eq(workspaceMembers.userId, h.createdBy)) : [];
  if (!to) [to] = await member(eq(workspaceMembers.role, "owner"));
  if (!to) return;
  const base = `${appUrl}/w/${encodeURIComponent(ws.slug)}`;
  const [ag] = h.agentId ? await db.select({ name: agents.name }).from(agents).where(and(eq(agents.id, h.agentId), eq(agents.workspaceId, h.workspaceId))) : [];
  const settingsUrl = ag ? `${base}/agents/${encodeURIComponent(await agentSlug(db, h.workspaceId, h.agentId!))}` : `${base}?settings=webhooks`;
  await sendQuiet(mailer, endpointTurnedOffEmail(appUrl, to.email, { url: h.url, workspace: ws.name, lastAt: dayTime(now), reason, settingsUrl, ...(ag ? { agent: ag.name } : {}) }));
}

// what the settings page shows for an endpoint (never the secret)
// (never the secret: only its last 4 characters, when the server can open it)
export const webhookOut = (h: typeof webhooks.$inferSelect, key: Buffer | null = null) => ({ id: h.id, url: h.url, events: h.events, active: h.active, failures: h.failures, disabledAt: h.disabledAt, disabledReason: h.disabledReason, createdAt: h.createdAt, secretLast4: openSecret(key, h.secret)?.slice(-4) ?? null });
