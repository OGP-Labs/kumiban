// SPDX-License-Identifier: FSL-1.1-MIT
// Which billing email a paid Stripe invoice sends (SPEC "v1 additions" › Billing emails; design/emails/README.md):
// the first invoice of a subscription is covered by pro-started; the invoice Stripe makes when a monthly plan switches
// to yearly now (`subscription_update`, prorated, charged today) sends switched-yearly; every other paid invoice
// (renewals, a past-due invoice paid later) sends a receipt. Pure: the webhook (src/server/billing.ts) passes the
// invoice, the subscription as Stripe has it now and the card, and sends what this returns.
import type Stripe from "stripe";
import { PRO_PRICE } from "../../shared/billing.ts";
import type { Interval } from "../../shared/billing.ts";
import type { Email } from "./index.ts";
import { receiptEmail, switchedYearlyEmail } from "./account.ts";

export type PaidInvoice = Pick<Stripe.Invoice, "id" | "number" | "billing_reason" | "amount_paid" | "created" | "total" | "total_excluding_tax"> & {
  status_transitions: Pick<Stripe.Invoice.StatusTransitions, "paid_at">;
  lines: { data: Pick<Stripe.InvoiceLineItem, "amount" | "description">[] };
};

export const money = (n: number) => `${n < 0 ? "−" : ""}$${(Math.round(Math.abs(n) * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0 })}`;

export function invoiceEmails(app: string, to: string[], v: { workspace: string; card: string; invoice: PaidInvoice; sub: { interval: Interval; quantity: number; periodEnd: Date } }): Email[] {
  const { invoice: inv, sub } = v;
  if (inv.billing_reason === "subscription_create" || inv.amount_paid <= 0) return [];
  const paid = new Date((inv.status_transitions.paid_at ?? inv.created) * 1000);
  const base = { workspace: v.workspace, card: v.card, amount: money(inv.amount_paid / 100), date: paid, people: sub.quantity, price: money(PRO_PRICE[sub.interval]), period: sub.interval === "year" ? "yearly" as const : "monthly" as const };
  if (inv.billing_reason === "subscription_update" && sub.interval === "year") {
    const sum = (f: (n: number) => boolean) => inv.lines.data.reduce((s, l) => (f(l.amount) ? s + l.amount : s), 0) / 100;
    return to.map((t) => switchedYearlyEmail(app, t, { ...base, full: money(sum((n) => n > 0)), credit: money(-sum((n) => n < 0)), renews: sub.periodEnd }));
  }
  const tax = (inv.total - (inv.total_excluding_tax ?? inv.total)) / 100;
  const lines: [string, string][] = inv.lines.data.map((l) => [l.description ?? "Kumiban Pro", money(l.amount / 100)]);
  if (tax > 0) lines.push(["Tax", money(tax)]);
  return to.map((t) => receiptEmail(app, t, { ...base, number: inv.number ?? inv.id, lines }));
}
