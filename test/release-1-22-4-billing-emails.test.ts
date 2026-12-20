// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.4: a paid invoice sends the designed billing email. The first invoice is pro-started's; the monthly → yearly
// switch invoice sends switched-yearly; every other paid invoice sends a receipt. The webhook sends what this returns.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { invoiceEmails, money } from "../src/server/email/invoice.ts";
import type { PaidInvoice } from "../src/server/email/invoice.ts";

const app = "https://kumiban.test";
const inv = (o: Partial<PaidInvoice>): PaidInvoice => ({
  id: "in_1", number: "ABC-0002", billing_reason: "subscription_cycle", amount_paid: 3000, created: 1_766_000_000, total: 3000, total_excluding_tax: 3000,
  status_transitions: { paid_at: 1_766_000_000 }, lines: { data: [{ amount: 3000, description: "3 × Kumiban Pro (at $10.00 / month)" }] }, ...o,
});
const sub = { interval: "month" as const, quantity: 3, periodEnd: new Date("2027-01-20T00:00:00Z") };
const base = { workspace: "Acme", card: "Visa ending 4242" };

test("the first invoice sends nothing here (pro-started covers it), nor does an invoice with nothing paid", () => {
  assert.deepEqual(invoiceEmails(app, ["a@example.test"], { ...base, sub, invoice: inv({ billing_reason: "subscription_create" }) }), []);
  assert.deepEqual(invoiceEmails(app, ["a@example.test"], { ...base, sub, invoice: inv({ amount_paid: 0 }) }), []);
});

test("a renewal sends a receipt to each recipient, with the invoice's lines, tax and number", () => {
  const out = invoiceEmails(app, ["a@example.test", "b@example.test"], { ...base, sub, invoice: inv({ total: 3630, amount_paid: 3630 }) });
  assert.deepEqual(out.map((m) => m.to), ["a@example.test", "b@example.test"]);
  const m = out[0]!;
  assert.equal(m.subject, "Receipt from Kumiban: $36.30 for Acme");
  assert.match(m.text, /ABC-0002/);
  assert.match(m.text, /3 × Kumiban Pro/);
  assert.match(m.text, /Tax/);
  assert.match(m.text, /\$6\.30/);
  assert.match(m.text, /Visa ending 4242/);
});

test("the monthly → yearly invoice sends switched-yearly with the credit and the new renewal date", () => {
  const out = invoiceEmails(app, ["a@example.test"], { ...base, sub: { ...sub, interval: "year" }, invoice: inv({
    billing_reason: "subscription_update", amount_paid: 28000, total: 28000, total_excluding_tax: 28000,
    lines: { data: [{ amount: -2000, description: "Unused time" }, { amount: 30000, description: "3 × Kumiban Pro (at $100.00 / year)" }] },
  }) });
  assert.equal(out.length, 1);
  const m = out[0]!;
  assert.equal(m.subject, "Acme switched to yearly billing");
  assert.match(m.text, /\$300/);
  assert.match(m.text, /−\$20/);
  assert.match(m.text, /\$280/);
  assert.doesNotMatch(m.text, /−−/);
});

test("money keeps cents only when there are any, and signs credits", () => {
  assert.deepEqual([money(30), money(36.3), money(-20)], ["$30", "$36.30", "−$20"]);
});

test("the webhook sends invoiceEmails on invoice.paid", () => {
  const src = readFileSync("src/server/billing.ts", "utf8");
  const paid = src.slice(src.indexOf('if (ev.type === "invoice.paid")'), src.indexOf("// payment failed"));
  assert.match(paid, /invoiceEmails\(d\.env\.appUrl, to,/);
});
