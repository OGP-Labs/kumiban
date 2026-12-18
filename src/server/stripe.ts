// SPDX-License-Identifier: FSL-1.1-MIT
// 1.19.0: the Stripe calls Kumiban makes (SPEC §6b), behind one small interface so tests use a fake and never reach the
// network. Only src/server/billing.ts and src/server/routes/billing.ts use it; nothing here runs while billing is off.
import Stripe from "stripe";
import type { Interval } from "../shared/billing.ts";

// a subscription as Kumiban reads it (one item: the Pro price, quantity = billed people)
export interface Sub {
  id: string;
  customer: string;
  status: string; // Stripe's: active, past_due, canceled, incomplete, unpaid…
  cancelAtPeriodEnd: boolean;
  interval: Interval;
  itemId: string;
  priceId: string;
  quantity: number;
  periodStart: Date;
  periodEnd: Date;
  schedule: string | null;
  workspaceId: string | null; // metadata.workspace_id, set at Checkout
}
export interface Price { id: string; unitAmount: number; currency: string; interval: Interval }
export interface Invoice { id: string; created: Date; description: string; amount: number; currency: string; status: "paid" | "failed" | "credit" | "open"; pdf: string | null }
export interface Preview { amountDue: number; credit: number; total: number; tax: number; currency: string } // tax: in amountDue and total

export interface StripeApi {
  price(lookupKey: string): Promise<Price | null>;
  createCustomer(p: { email: string; name: string; workspaceId: string }): Promise<string>;
  updateCustomerEmail(customer: string, email: string): Promise<void>;
  checkout(p: Stripe.Checkout.SessionCreateParams): Promise<string>; // the Checkout page's address
  portal(p: { customer: string; returnUrl: string }): Promise<string>;
  subscription(id: string): Promise<Sub>;
  updateSubscription(id: string, p: Stripe.SubscriptionUpdateParams): Promise<Sub>;
  cancelSubscription(id: string): Promise<void>;
  // yearly → monthly at the end of the paid year: a schedule with two phases; release() undoes it
  scheduleFromSubscription(subscription: string): Promise<string>;
  updateSchedule(id: string, p: Stripe.SubscriptionScheduleUpdateParams): Promise<void>;
  releaseSchedule(id: string): Promise<void>;
  preview(p: Stripe.InvoiceCreatePreviewParams): Promise<Preview>;
  invoices(customer: string): Promise<Invoice[]>;
  card(customer: string): Promise<{ brand: string; last4: string } | null>;
}

// "now" for billing_cycle_anchor: the SDK's types name a BillingCycleAnchor type they don't declare for these two params
// 1.20.1: the pinned API version (2026-11-18.endive) takes the anchor as an object; the old string "now" is refused ("Invalid object")
export const ANCHOR_NOW: NonNullable<Stripe.SubscriptionUpdateParams["billing_cycle_anchor"]> = { type: "now" };
export const PREVIEW_ANCHOR_NOW: NonNullable<NonNullable<Stripe.InvoiceCreatePreviewParams["subscription_details"]>["billing_cycle_anchor"]> = { type: "now" };

const intervalOf = (p: { recurring?: { interval?: string } | null }): Interval => (p.recurring?.interval === "year" ? "year" : "month");
const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : (x?.id ?? ""));

export function subOf(s: Stripe.Subscription): Sub {
  const item = s.items.data[0];
  return {
    id: s.id, customer: idOf(s.customer), status: s.status, cancelAtPeriodEnd: s.cancel_at_period_end || !!s.cancel_at,
    interval: item ? intervalOf(item.price) : "month", itemId: item?.id ?? "", priceId: item?.price.id ?? "", quantity: item?.quantity ?? 0,
    periodStart: new Date((item?.current_period_start ?? s.start_date) * 1000), periodEnd: new Date((item?.current_period_end ?? s.start_date) * 1000),
    schedule: s.schedule ? idOf(s.schedule) : null, workspaceId: s.metadata?.workspace_id ?? null,
  };
}

const brandName = (b: string) => ({ visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", jcb: "JCB", diners: "Diners Club", unionpay: "UnionPay" } as Record<string, string>)[b] ?? b;

export function realStripe(secretKey: string): StripeApi {
  const s = new Stripe(secretKey, { maxNetworkRetries: 2, appInfo: { name: "Kumiban" } });
  const prices = new Map<string, { at: number; p: Price | null }>();
  return {
    async price(key) {
      const hit = prices.get(key);
      if (hit && Date.now() - hit.at < 10 * 60e3) return hit.p;
      const r = await s.prices.list({ lookup_keys: [key], active: true, limit: 1 });
      const x = r.data[0];
      const p = x ? { id: x.id, unitAmount: x.unit_amount ?? 0, currency: x.currency, interval: intervalOf(x) } : null;
      prices.set(key, { at: Date.now(), p });
      return p;
    },
    async createCustomer(p) { return (await s.customers.create({ email: p.email, name: p.name, metadata: { workspace_id: p.workspaceId } })).id; },
    async updateCustomerEmail(customer, email) { await s.customers.update(customer, { email }); },
    async checkout(p) { const r = await s.checkout.sessions.create(p); return r.url ?? ""; },
    async portal(p) { return (await s.billingPortal.sessions.create({ customer: p.customer, return_url: p.returnUrl })).url; },
    async subscription(id) { return subOf(await s.subscriptions.retrieve(id)); },
    async updateSubscription(id, p) { return subOf(await s.subscriptions.update(id, p)); },
    async cancelSubscription(id) { await s.subscriptions.cancel(id, { prorate: false }); },
    async scheduleFromSubscription(subscription) { return (await s.subscriptionSchedules.create({ from_subscription: subscription })).id; },
    async updateSchedule(id, p) { await s.subscriptionSchedules.update(id, p); },
    async releaseSchedule(id) { await s.subscriptionSchedules.release(id); },
    async preview(p) {
      const inv = await s.invoices.createPreview(p);
      const credit = -inv.lines.data.reduce((n, l) => n + Math.min(0, l.amount), 0);
      return { amountDue: inv.amount_due, credit, total: inv.total, tax: inv.total - (inv.total_excluding_tax ?? inv.total), currency: inv.currency };
    },
    async invoices(customer) {
      const r = await s.invoices.list({ customer, limit: 24 });
      return r.data.filter((i) => i.status !== "draft" && i.status !== "void").map((i) => ({
        id: i.id ?? "", created: new Date(i.created * 1000), description: i.lines.data[0]?.description ?? i.description ?? "",
        amount: i.total, currency: i.currency, pdf: i.invoice_pdf ?? null,
        status: i.total < 0 ? "credit" : i.status === "paid" ? "paid" : (i.attempt_count ?? 0) > 0 ? "failed" : "open",
      }));
    },
    async card(customer) {
      const c = await s.customers.retrieve(customer, { expand: ["invoice_settings.default_payment_method"] });
      if (c.deleted) return null;
      const pm = c.invoice_settings?.default_payment_method;
      if (pm && typeof pm !== "string" && pm.card) return { brand: brandName(pm.card.brand), last4: pm.card.last4 };
      const list = await s.paymentMethods.list({ customer, type: "card", limit: 1 });
      const k = list.data[0]?.card;
      return k ? { brand: brandName(k.brand), last4: k.last4 } : null;
    },
  };
}

// checks Stripe-Signature over the raw body (tolerance 5 minutes, measured against the server's clock) and returns the event;
// throws when the signature doesn't match
export function verifyEvent(raw: string, signature: string, secret: string, now: Date): Stripe.Event {
  return Stripe.webhooks.constructEvent(raw, signature, secret, 300, undefined, Math.floor(now.getTime() / 1000));
}
