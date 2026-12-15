// SPDX-License-Identifier: FSL-1.1-MIT
// Settings › Workspace › Webhooks (owner and admins): add an endpoint and pick events, see the signing secret once,
// roll it (the old one keeps signing for 24 h), send a test event, turn the endpoint off and on, remove it, and look at
// and resend its recent deliveries. Sending: src/server/webhooks.ts.
import type { SealKey } from "../secrets-key.ts";
import { jobEvent } from "../job-events.ts";
import { Hono } from "hono";
import { z } from "zod";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { AppEnv, C } from "../http.ts";
import { audit, body, fail, limit } from "../http.ts";
import { boards, webhookDeliveries, webhooks } from "../db/schema.ts";
import { recordUndo } from "../removals.ts";
import { LEGACY_EVENTS, MAX_WEBHOOKS, WEBHOOK_EVENTS, checkUrl, newSecret, sealSecret, webhookOut } from "../webhooks.ts";
import { membership } from "./workspaces.ts";

const ALL_EVENTS = [...WEBHOOK_EVENTS, ...LEGACY_EVENTS];
const events = z.array(z.enum(ALL_EVENTS as [string, ...string[]])).min(1, "Pick at least one event.").max(ALL_EVENTS.length).transform((xs) => [...new Set(xs)] as typeof WEBHOOK_EVENTS);
// card.updated: only an endpoint that already has it may keep it (1.4.0); new endpoints pick from SPEC's list
const noNewLegacy = (picked: string[], had: string[]) => { if (picked.some((e) => LEGACY_EVENTS.includes(e as never) && !had.includes(e))) fail(400, "invalid", "That event isn't offered any more. Pick from the list.", "events"); };
const url = z.string().trim().min(1, "Enter the URL.").max(2000, "That URL is too long.");

// an endpoint deleted inside its undo window is off and hidden everywhere; the job deletes it when the window has passed
// v1.3.0: and never an agent's own callback (agent_id), which its owner manages in Manage agent (routes/agents.ts)
const notDeleted = (ws: string) => and(isNull(webhooks.agentId), sql`${webhooks.id} not in (select subject_id from removals where workspace_id = ${ws} and data->>'kind' = 'webhook')`);

async function staff(c: C) {
  const m = await membership(c, c.req.param("id") ?? "");
  if (m.role !== "owner" && m.role !== "admin") fail(403, "forbidden", "Only the owner and admins can manage webhooks.");
  return m;
}
async function hookOf(c: C, ws: string) {
  const hid = c.req.param("hook") ?? "";
  if (!z.string().uuid().safeParse(hid).success) return fail(404, "not_found", "No such webhook.");
  const [h] = await c.get("deps").db.select().from(webhooks).where(and(eq(webhooks.id, hid), eq(webhooks.workspaceId, ws), notDeleted(ws)));
  return h ?? fail(404, "not_found", "No such webhook.");
}
// test and resend: a few a minute per endpoint, so the buttons can't be used to flood a URL
const limitTests = (c: C, hook: string) => limit(c, `webhook-test:${hook}`, 10, 60e3);
const validUrl = (c: C, raw: string) => { const e = checkUrl(raw, c.get("deps").env.webhooksAllowPrivate); if (e) fail(400, "invalid", e, "url"); return raw; };

// webhooks need ENCRYPTION_KEY (or the older WEBHOOK_SECRET_KEY): the signing secret is stored encrypted with it
const sealKey = (k: SealKey | null): SealKey => k ?? fail(503, "not_configured", "Webhooks aren’t set up on this server. Whoever runs it sets ENCRYPTION_KEY (see the self-hosting guide).");
export const webhookRoutes = new Hono<AppEnv>()
  .get("/workspaces/:id/webhooks", async (c) => {
    const m = await staff(c);
    const d = c.get("deps");
    const rows = await d.db.select().from(webhooks).where(and(eq(webhooks.workspaceId, m.workspaceId), notDeleted(m.workspaceId))).orderBy(webhooks.createdAt);
    // the list row's "last delivery 6m · OK": each endpoint's latest real delivery
    const last = rows.length ? await d.db.selectDistinctOn([webhookDeliveries.webhookId], { webhookId: webhookDeliveries.webhookId, status: webhookDeliveries.status, at: webhookDeliveries.createdAt, attempts: webhookDeliveries.attempts })
      .from(webhookDeliveries).where(and(eq(webhookDeliveries.workspaceId, m.workspaceId), inArray(webhookDeliveries.webhookId, rows.map((r) => r.id))))
      .orderBy(webhookDeliveries.webhookId, desc(webhookDeliveries.createdAt)) : [];
    const lastOf = (id: string) => { const x = last.find((l) => l.webhookId === id); return x ? { at: x.at, ok: x.status === "ok" || (x.status === "pending" && x.attempts === 0) } : null; };
    // configured: false when neither ENCRYPTION_KEY nor WEBHOOK_SECRET_KEY is set (Settings shows a note instead of the Add endpoint form)
    return c.json({ webhooks: rows.map((h) => ({ ...webhookOut(h, d.env.webhookKey), last: lastOf(h.id) })), events: WEBHOOK_EVENTS, configured: !!d.env.webhookKey });
  })
  .post("/workspaces/:id/webhooks", async (c) => {
    const m = await staff(c);
    const v = await body(c, z.object({ url, events }));
    validUrl(c, v.url);
    noNewLegacy(v.events, []);
    const d = c.get("deps"), now = d.now();
    const [n] = await d.db.select({ n: count() }).from(webhooks).where(and(eq(webhooks.workspaceId, m.workspaceId), notDeleted(m.workspaceId)));
    if ((n?.n ?? 0) >= MAX_WEBHOOKS) fail(409, "too_many", `A workspace can have up to ${MAX_WEBHOOKS} webhooks. Remove one first.`);
    const secret = newSecret(), key = sealKey(d.env.webhookKey);
    const [h] = await d.db.insert(webhooks).values({ workspaceId: m.workspaceId, url: v.url, events: v.events, secret: sealSecret(key, secret), createdBy: m.user.id, createdAt: now, updatedAt: now }).returning();
    await audit(c, "webhook.created", { workspaceId: m.workspaceId, target: h!.id });
    return c.json({ webhook: webhookOut(h!, key), secret }, 201);
  })
  .patch("/workspaces/:id/webhooks/:hook", async (c) => {
    const m = await staff(c);
    const h = await hookOf(c, m.workspaceId);
    const v = await body(c, z.object({ url: url.optional(), events: events.optional(), active: z.boolean().optional() }));
    if (v.url !== undefined) validUrl(c, v.url);
    if (v.events) noNewLegacy(v.events, h.events);
    const d = c.get("deps"), now = d.now();
    // turning an endpoint back on starts its failure count and its 3-day failing streak again
    const on = v.active === true && !h.active ? { failures: 0, failingSince: null, disabledAt: null, disabledReason: null } : v.active === false && h.active ? { disabledAt: now, disabledReason: "Turned off by a person." } : {};
    const [x] = await d.db.update(webhooks).set({ ...(v.url !== undefined ? { url: v.url } : {}), ...(v.events ? { events: v.events } : {}), ...(v.active !== undefined ? { active: v.active } : {}), ...on, updatedAt: now })
      .where(and(eq(webhooks.id, h.id), eq(webhooks.workspaceId, m.workspaceId))).returning();
    await audit(c, "webhook.updated", { workspaceId: m.workspaceId, target: h.id });
    return c.json({ webhook: webhookOut(x!, d.env.webhookKey) });
  })
  .post("/workspaces/:id/webhooks/:hook/rotate", async (c) => {
    const m = await staff(c);
    const h = await hookOf(c, m.workspaceId);
    const d = c.get("deps"), now = d.now(), secret = newSecret(), key = sealKey(d.env.webhookKey);
    // Roll secret: the old one keeps signing (a second v1=) for 24 hours, so receivers can switch over
    const oldOk = h.secret.startsWith("whsec_") ? sealSecret(key, h.secret) : h.secret;
    await d.db.update(webhooks).set({ secret: sealSecret(key, secret), prevSecret: oldOk, prevSecretUntil: new Date(now.getTime() + 24 * 3600e3), updatedAt: now }).where(and(eq(webhooks.id, h.id), eq(webhooks.workspaceId, m.workspaceId)));
    await audit(c, "webhook.rotated", { workspaceId: m.workspaceId, target: h.id });
    return c.json({ secret });
  })
  // Send a test event: one signed "webhook.test" delivery, also to an endpoint that is off (to check it before turning
  // it back on); tried once, and a failure doesn't count towards turning the endpoint off
  .post("/workspaces/:id/webhooks/:hook/test", async (c) => {
    const m = await staff(c);
    const h = await hookOf(c, m.workspaceId);
    const d = c.get("deps"), now = d.now();
    await limitTests(c, h.id);
    const [x] = await d.db.insert(webhookDeliveries).values({ webhookId: h.id, workspaceId: m.workspaceId, event: "webhook.test", payload: { event: "webhook.test", workspace_id: m.workspaceId, created_at: now.toISOString(), data: { message: "This is a test event from Kumiban." } }, nextAt: now }).returning({ id: webhookDeliveries.id });
    await jobEvent(d.db, "webhook.delivery", { id: x!.id, ws: m.workspaceId });
    return c.json({ delivery: x!.id }, 202);
  })
  // Recent deliveries › Resend: the same payload again, as a new delivery (the endpoint must be on)
  .post("/workspaces/:id/webhooks/:hook/deliveries/:did/resend", async (c) => {
    const m = await staff(c);
    const h = await hookOf(c, m.workspaceId);
    const did = c.req.param("did") ?? "";
    if (!z.string().uuid().safeParse(did).success) return fail(404, "not_found", "No such delivery.");
    const d = c.get("deps");
    const [x] = await d.db.select().from(webhookDeliveries).where(and(eq(webhookDeliveries.id, did), eq(webhookDeliveries.webhookId, h.id), eq(webhookDeliveries.workspaceId, m.workspaceId)));
    if (!x) return fail(404, "not_found", "No such delivery.");
    if (!h.active && x.event !== "webhook.test") return fail(409, "off", "Turn the endpoint back on first.");
    // the payload was fixed when the event happened: never resend one whose board has since become private or gone
    // (comment.created carries board_id instead of a board object)
    const data = (x.payload as { data?: { board?: { id?: unknown }; board_id?: unknown } }).data;
    const bid = data?.board?.id ?? data?.board_id;
    if (typeof bid === "string") {
      const [b] = await d.db.select({ visibility: boards.visibility, deletedAt: boards.deletedAt }).from(boards).where(and(eq(boards.id, bid), eq(boards.workspaceId, m.workspaceId)));
      if (!b || b.deletedAt || b.visibility === "private") return fail(409, "private", "This event's board is private or deleted now, so it can't be sent again.");
    }
    await limitTests(c, h.id);
    const [n] = await d.db.insert(webhookDeliveries).values({ webhookId: h.id, workspaceId: m.workspaceId, event: x.event, payload: x.payload, nextAt: d.now() }).returning({ id: webhookDeliveries.id });
    await jobEvent(d.db, "webhook.delivery", { id: n!.id, ws: m.workspaceId });
    return c.json({ delivery: n!.id }, 202);
  })
  .delete("/workspaces/:id/webhooks/:hook", async (c) => {
    const m = await staff(c);
    const h = await hookOf(c, m.workspaceId);
    // no confirm dialog: it disappears at once and Undo shows for 7 s. Events meanwhile are held, not
    // sent (src/server/webhooks.ts deliverWebhooks); Undo sends them, otherwise the job deletes it with its deliveries
    const d = c.get("deps");
    const undo = await d.db.transaction(async (tx) => recordUndo(tx, m.workspaceId, h.id, m.user, { kind: "webhook", active: h.active }, d.now()));
    await audit(c, "webhook.removed", { workspaceId: m.workspaceId, target: h.id });
    return c.json({ ok: true, undo });
  })
  .get("/workspaces/:id/webhooks/:hook/deliveries", async (c) => {
    const m = await staff(c);
    const h = await hookOf(c, m.workspaceId);
    const rows = await c.get("deps").db.select({ id: webhookDeliveries.id, event: webhookDeliveries.event, status: webhookDeliveries.status, attempts: webhookDeliveries.attempts, responseStatus: webhookDeliveries.responseStatus, error: webhookDeliveries.error, createdAt: webhookDeliveries.createdAt, deliveredAt: webhookDeliveries.deliveredAt, nextAt: webhookDeliveries.nextAt })
      .from(webhookDeliveries).where(and(eq(webhookDeliveries.webhookId, h.id), eq(webhookDeliveries.workspaceId, m.workspaceId))).orderBy(desc(webhookDeliveries.createdAt)).limit(20);
    return c.json({ deliveries: rows });
  });
