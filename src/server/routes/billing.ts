// SPDX-License-Identifier: FSL-1.1-MIT
// 1.19.0: Settings › Billing (SPEC §6b). Owner and admins see and change billing; only the owner cancels; members can ask
// the owner and admins to upgrade. Every route is 404 while BILLING_ENABLED is off. Nothing here writes the plan or the
// billing status: Stripe's webhooks do (POST /api/stripe/webhook, src/server/billing.ts handleEvent).
import { Hono } from "hono";
import { z } from "zod";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { AppEnv, C, Deps } from "../http.ts";
import { ApiError, audit, body, fail, limit } from "../http.ts";
import { agents, workspaceMembers, workspaces } from "../db/schema.ts";
import { membership } from "./workspaces.ts";
import { FREE_BOARDS } from "../../shared/boards.ts";
import { PRO_PRICE } from "../../shared/billing.ts";
import { billedSeats, exemptBy, handleEvent, liveBoardsOf, notifyAdmins, pickEditable, priceFor, readOnlyBoardIds, writeMonthlySchedule } from "../billing.ts";
import type { StripeApi } from "../stripe.ts";
import { ANCHOR_NOW, PREVIEW_ANCHOR_NOW, verifyEvent } from "../stripe.ts";
import { proCanceledEmail, switchMonthlyScheduledEmail } from "../email/account.ts";
import { sendQuiet } from "../email/send.ts";
import { log, safeError } from "../observe.ts";

async function access(c: C, o: { owner?: boolean } = {}) {
  const d = c.get("deps");
  if (!d.env.billingEnabled) return fail(404, "not_found", "Page not found.");
  const m = await membership(c, c.req.param("id") ?? "");
  if (m.role !== "owner" && m.role !== "admin") return fail(403, "forbidden", "Only the owner and admins can see billing.");
  if (o.owner && m.role !== "owner") return fail(403, "forbidden", "Only the owner can cancel.");
  const [w] = await d.db.select().from(workspaces).where(eq(workspaces.id, m.workspaceId));
  if (!w) return fail(404, "not_found", "Page not found.");
  const by = await exemptBy(d, w.id);
  return { d, m, w, exempt: !!by, exemptBy: by };
}
const stripeOf = (d: Deps): StripeApi => d.stripe ?? fail(503, "not_configured", "Billing isn't set up on this server yet (no Stripe key).");
// a Pro subscription to change: not while exempt, not on Free
function subOf(a: Awaited<ReturnType<typeof access>>) {
  if (a.exempt) return fail(409, "exempt", "This workspace has Pro without billing.");
  if (a.w.plan !== "pro" || !a.w.stripeSubscriptionId) return fail(409, "not_pro", "This workspace isn't on Pro.");
  return a.w.stripeSubscriptionId;
}
const settingsUrl = (d: Deps, slug: string, q = "") => `${d.env.appUrl}/w/${encodeURIComponent(slug)}?settings=billing${q}`;
const money = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0 })}`;

// the boards the owner or an admin keeps editable on Free: live boards of this workspace, exactly min(3, live)
async function editableIn(d: Deps, workspaceId: string, ids: string[]) {
  const live = (await liveBoardsOf(d.db, workspaceId)).map((b) => b.id);
  const pick = [...new Set(ids)];
  if (pick.some((id) => !live.includes(id))) return fail(400, "invalid", "Pick boards from this workspace.", "boardIds");
  if (pick.length !== Math.min(FREE_BOARDS, live.length)) return fail(400, "invalid", `Pick ${Math.min(FREE_BOARDS, live.length)} boards.`, "boardIds");
  return pick;
}

const intervalIn = z.object({ interval: z.enum(["month", "year"]) });

export const billingRoutes = new Hono<AppEnv>()
  // Settings › Billing
  .get("/workspaces/:id/billing", async (c) => {
    const a = await access(c), { d, w } = a;
    const seats = await billedSeats(d.db, w.id);
    const [g] = await d.db.select({ n: sql<number>`count(*)::int` }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, w.id), eq(workspaceMembers.role, "guest")));
    const [ag] = await d.db.select({ n: sql<number>`count(*)::int` }).from(agents).where(eq(agents.workspaceId, w.id));
    const live = await liveBoardsOf(d.db, w.id), ro = await readOnlyBoardIds(d, w.id);
    const pro = a.exempt || w.plan === "pro";
    let card = null, invoices: Awaited<ReturnType<StripeApi["invoices"]>> = [];
    if (!a.exempt && d.stripe && w.stripeCustomerId && c.req.query("lite") !== "1") { // lite: the banner, no Stripe call
      try { [card, invoices] = await Promise.all([d.stripe.card(w.stripeCustomerId), d.stripe.invoices(w.stripeCustomerId)]); }
      catch (e) { log("warn", "billing: Stripe read failed", { workspaceId: w.id, error: safeError(e) }); }
    }
    return c.json({
      plan: pro ? "pro" : "free", exempt: a.exempt, exemptBy: a.exemptBy, status: pro && !a.exempt ? (w.billingStatus ?? "active") : null,
      interval: a.exempt ? null : w.billingInterval, pendingInterval: a.exempt ? null : w.pendingInterval,
      currentPeriodEnd: a.exempt ? null : (w.currentPeriodEnd?.toISOString() ?? null), graceEnd: a.exempt ? null : (w.graceEnd?.toISOString() ?? null),
      seats, guests: g?.n ?? 0, agents: ag?.n ?? 0, prices: PRO_PRICE, freeBoards: FREE_BOARDS,
      boards: live.map((b) => ({ id: b.id, name: b.name, color: b.color, readOnly: ro.has(b.id) })),
      billingEmail: w.billingEmail ?? "", card, canCancel: a.m.role === "owner", stripeReady: !!d.stripe,
      invoices: invoices.map((i) => ({ id: i.id, date: i.created.toISOString(), description: i.description, amount: i.amount / 100, currency: i.currency, status: i.status, pdf: i.pdf })),
    });
  })
  // Upgrade → Stripe Checkout: per-seat quantity, automatic tax (STRIPE_AUTOMATIC_TAX), billing address collected
  .post("/workspaces/:id/billing/checkout", async (c) => {
    const a = await access(c), { d, w, m } = a;
    const v = await body(c, intervalIn);
    if (a.exempt) return fail(409, "exempt", "This workspace has Pro without billing.");
    if (w.plan === "pro") return fail(409, "already_pro", "This workspace is already on Pro.");
    const stripe = stripeOf(d);
    await limit(c, `billing-checkout:${w.id}`, 20, 3600e3);
    const price = await priceFor(stripe, v.interval);
    let customer = w.stripeCustomerId;
    if (!customer) {
      customer = await stripe.createCustomer({ email: w.billingEmail || m.user.email, name: w.name, workspaceId: w.id });
      await d.db.update(workspaces).set({ stripeCustomerId: customer }).where(eq(workspaces.id, w.id));
    }
    const tax = d.env.stripe?.automaticTax ?? true;
    const url = await stripe.checkout({
      mode: "subscription", customer, client_reference_id: w.id, metadata: { workspace_id: w.id },
      line_items: [{ price: price.id, quantity: Math.max(1, await billedSeats(d.db, w.id)) }],
      subscription_data: { metadata: { workspace_id: w.id } },
      automatic_tax: { enabled: tax }, billing_address_collection: "required", tax_id_collection: { enabled: true },
      customer_update: { address: "auto", name: "auto" },
      success_url: settingsUrl(d, w.slug, "&checkout=success"), cancel_url: settingsUrl(d, w.slug, "&checkout=cancel"), // 1.21.0: the Billing page says which
    });
    await audit(c, "billing_checkout_started", { workspaceId: w.id, target: v.interval });
    return c.json({ url });
  })
  // payment method, company and tax details, address: Stripe's Customer Portal
  .post("/workspaces/:id/billing/portal", async (c) => {
    const a = await access(c), { d, w } = a;
    if (a.exempt) return fail(409, "exempt", "This workspace has Pro without billing.");
    if (!w.stripeCustomerId) return fail(409, "no_customer", "There's no payment method yet. Upgrade to Pro first.");
    return c.json({ url: await stripeOf(d).portal({ customer: w.stripeCustomerId, returnUrl: settingsUrl(d, w.slug) }) });
  })
  // what switching monthly → yearly costs today (the credit for unused monthly time comes off)
  .get("/workspaces/:id/billing/switch-preview", async (c) => {
    const a = await access(c), { d, w } = a;
    const subId = subOf(a), stripe = stripeOf(d);
    const sub = await stripe.subscription(subId), yearly = await priceFor(stripe, "year");
    const p = await stripe.preview({ customer: sub.customer, subscription: sub.id, subscription_details: { items: [{ id: sub.itemId, price: yearly.id, quantity: sub.quantity }], proration_behavior: "always_invoice", billing_cycle_anchor: PREVIEW_ANCHOR_NOW } });
    const renews = new Date(d.now().getTime() + 365 * 86400e3);
    return c.json({ due: p.amountDue / 100, tax: p.tax / 100, credit: p.credit / 100, yearly: (yearly.unitAmount * sub.quantity) / 100, renews: renews.toISOString(), seats: sub.quantity, card: await stripe.card(sub.customer).catch(() => null), currency: p.currency, workspace: w.name });
  })
  // monthly → yearly now (prorated, charged today); yearly → monthly at the end of the paid year (a schedule)
  .post("/workspaces/:id/billing/switch", async (c) => {
    const a = await access(c), { d, w, m } = a;
    const v = await body(c, intervalIn);
    const subId = subOf(a), stripe = stripeOf(d);
    const sub = await stripe.subscription(subId);
    if (sub.interval === v.interval && !(v.interval === "year" && sub.schedule)) return fail(409, "same_interval", "Billing is already on that period.");
    if (v.interval === "year") {
      if (sub.schedule) await stripe.releaseSchedule(sub.schedule); // "Keep yearly" while a switch to monthly is scheduled
      else {
        const yearly = await priceFor(stripe, "year");
        await stripe.updateSubscription(sub.id, { items: [{ id: sub.itemId, price: yearly.id, quantity: sub.quantity }], proration_behavior: "always_invoice", billing_cycle_anchor: ANCHOR_NOW, payment_behavior: "error_if_incomplete" });
      }
    } else {
      await writeMonthlySchedule(stripe, sub, sub.quantity);
      const to = [...new Set([m.user.email, w.billingEmail].filter((x): x is string => !!x))];
      await sendQuiet(d.mailer, to.map((t) => switchMonthlyScheduledEmail(d.env.appUrl, t, { workspace: w.name, date: sub.periodEnd, people: sub.quantity, price: money(PRO_PRICE.month), amount: money(sub.quantity * PRO_PRICE.month), card: "", period: "monthly" })));
    }
    await audit(c, "billing_switched", { workspaceId: w.id, target: v.interval });
    return c.json({ ok: true, at: v.interval === "month" ? sub.periodEnd.toISOString() : d.now().toISOString() });
  })
  // Undo / Keep yearly: drop the scheduled switch to monthly
  .post("/workspaces/:id/billing/switch/undo", async (c) => {
    const a = await access(c), { d, w } = a;
    const subId = subOf(a), stripe = stripeOf(d);
    const sub = await stripe.subscription(subId);
    if (sub.schedule) await stripe.releaseSchedule(sub.schedule);
    await audit(c, "billing_switch_undone", { workspaceId: w.id });
    return c.json({ ok: true });
  })
  // Cancel Pro (owner only): Pro stays until the period end; the owner picks the boards that stay editable
  .post("/workspaces/:id/billing/cancel", async (c) => {
    const a = await access(c, { owner: true }), { d, w, m } = a;
    const v = await body(c, z.object({ boardIds: z.array(z.string().uuid()).max(FREE_BOARDS).default([]) }));
    const subId = subOf(a), stripe = stripeOf(d);
    const live = await liveBoardsOf(d.db, w.id);
    const keep = live.length > FREE_BOARDS ? await editableIn(d, w.id, v.boardIds) : null;
    const sub = await stripe.updateSubscription(subId, { cancel_at_period_end: true });
    await d.db.update(workspaces).set({ editableBoardIds: keep }).where(eq(workspaces.id, w.id));
    await audit(c, "billing_canceled", { workspaceId: w.id });
    const kept = pickEditable(live.map((b) => b.id), keep);
    const to = [...new Set([m.user.email, w.billingEmail].filter((x): x is string => !!x))];
    await sendQuiet(d.mailer, to.map((t) => proCanceledEmail(d.env.appUrl, t, { workspace: w.name, by: m.user.name, ends: sub.periodEnd, keep: live.filter((b) => kept.includes(b.id)).map((b) => b.name), readOnly: Math.max(0, live.length - FREE_BOARDS) })));
    return c.json({ ok: true, endsAt: sub.periodEnd.toISOString() });
  })
  // Keep Pro: undo the cancel before the period ends
  .post("/workspaces/:id/billing/resume", async (c) => {
    const a = await access(c), { d, w } = a;
    const subId = subOf(a);
    await stripeOf(d).updateSubscription(subId, { cancel_at_period_end: false });
    await audit(c, "billing_resumed", { workspaceId: w.id });
    return c.json({ ok: true });
  })
  // Free: which 3 boards stay editable (owner and admins, any time)
  .put("/workspaces/:id/billing/editable", async (c) => {
    const a = await access(c), { d, w } = a;
    const v = await body(c, z.object({ boardIds: z.array(z.string().uuid()).max(FREE_BOARDS) }));
    const keep = await editableIn(d, w.id, v.boardIds);
    await d.db.update(workspaces).set({ editableBoardIds: keep }).where(eq(workspaces.id, w.id));
    await audit(c, "billing_editable_changed", { workspaceId: w.id });
    return c.json({ ok: true, boardIds: keep });
  })
  // billing email: invoices and payment problems go here and to the owner
  .put("/workspaces/:id/billing/email", async (c) => {
    const a = await access(c), { d, w } = a;
    const v = await body(c, z.object({ email: z.string().trim().toLowerCase().email("Enter an email address.").max(254) }));
    await d.db.update(workspaces).set({ billingEmail: v.email }).where(eq(workspaces.id, w.id));
    if (d.stripe && w.stripeCustomerId) await d.stripe.updateCustomerEmail(w.stripeCustomerId, v.email);
    await audit(c, "billing_email_changed", { workspaceId: w.id });
    return c.json({ ok: true });
  })
  // "Ask to upgrade" (members at the board limit): a bell notification for the owner and admins
  .post("/workspaces/:id/billing/ask", async (c) => {
    const d = c.get("deps");
    if (!d.env.billingEnabled) return fail(404, "not_found", "Page not found.");
    const m = await membership(c, c.req.param("id"));
    if (m.role === "guest") return fail(403, "forbidden", "Guests can't create boards.");
    if (m.role === "owner" || m.role === "admin") return fail(409, "can_upgrade", "You can upgrade in Settings › Billing.");
    await limit(c, `billing-ask:${m.workspaceId}:${m.user.id}`, 1, 3600e3);
    const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, m.workspaceId));
    await notifyAdmins(d.db, m.workspaceId, `${m.user.name} asked to upgrade ${w?.name ?? "the workspace"} to Pro for more boards.`, d.now(), m.user.id);
    const names = await d.db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, m.workspaceId), inArray(workspaceMembers.role, ["owner", "admin"]), ne(workspaceMembers.userId, m.user.id)));
    return c.json({ ok: true, asked: names.length });
  });

// a paid workspace is deleted: its subscription ends now, no further charges and no refund (SPEC §6b scenario 9)
export async function cancelOnDelete(d: Deps, w: { id: string; plan: string; stripeSubscriptionId: string | null }) {
  if (!d.env.billingEnabled || !d.stripe || w.plan !== "pro" || !w.stripeSubscriptionId) return;
  await d.stripe.cancelSubscription(w.stripeSubscriptionId);
}

export const STRIPE_BODY_MAX = 1024 * 1024;

// POST /api/stripe/webhook: no session or CSRF origin; the Stripe-Signature over the raw body is the only way in
export function stripeWebhook(deps: Deps) {
  return new Hono<AppEnv>().post("/webhook", async (c) => {
    const d = deps;
    if (!d.env.billingEnabled || !d.stripe || !d.env.stripe?.webhookSecret) return c.json({ error: { code: "not_found", message: "Page not found." } }, 404);
    if (Number(c.req.header("content-length") ?? 0) > STRIPE_BODY_MAX) return c.json({ error: { code: "too_large", message: "Too large." } }, 413);
    const raw = await c.req.text();
    let ev;
    try { ev = verifyEvent(raw, c.req.header("stripe-signature") ?? "", d.env.stripe.webhookSecret, d.now()); }
    catch { return c.json({ error: { code: "bad_signature", message: "The signature doesn't match." } }, 400); }
    try {
      const r = await handleEvent(d, ev);
      return c.json({ received: true, result: r });
    } catch (e) {
      log("error", "stripe webhook failed", { event: ev.id, type: ev.type, error: safeError(e) });
      if (e instanceof ApiError) return c.json({ error: { code: e.code, message: e.message } }, 500);
      return c.json({ error: { code: "failed", message: "Couldn't handle the event; Stripe will retry." } }, 500);
    }
  });
}
