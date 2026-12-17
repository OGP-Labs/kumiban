// SPDX-License-Identifier: FSL-1.1-MIT
// 1.19.0: creates the Pro product and its two prices in Stripe TEST mode, found later by lookup key
// (kumiban_pro_monthly, kumiban_pro_yearly; src/shared/billing.ts). Refuses a live key: live prices are made by hand in
// the Stripe Dashboard with the same lookup keys (docs/self-hosting.md "Billing"). Running it again changes nothing.
//   STRIPE_SECRET_KEY=sk_test_… npm run stripe:setup
import Stripe from "stripe";
import { LOOKUP_KEYS, PRO_PRICE } from "../src/shared/billing.ts";

const key = process.env.STRIPE_SECRET_KEY ?? "";
if (!/^(sk|rk)_test_/.test(key)) {
  console.error(key ? "Refusing: STRIPE_SECRET_KEY is not a test-mode key. Create live prices by hand (docs/self-hosting.md, Billing)." : "Set STRIPE_SECRET_KEY to a test-mode key (sk_test_…).");
  process.exit(1);
}
const s = new Stripe(key);
const have = await s.prices.list({ lookup_keys: Object.values(LOOKUP_KEYS), active: true, limit: 10 });
const found = new Map(have.data.map((p) => [p.lookup_key, p]));
let product = have.data[0] ? (typeof have.data[0].product === "string" ? have.data[0].product : have.data[0].product.id) : null;
if (!product) product = (await s.products.create({ name: "Kumiban Pro", description: "Per person (owner, admins and members). Guests and agents are free.", tax_code: "txcd_10103001" })).id;
for (const iv of ["month", "year"] as const) {
  const k = LOOKUP_KEYS[iv];
  if (found.has(k)) { console.log(`${k}: already there (${found.get(k)!.id})`); continue; }
  const p = await s.prices.create({ product, currency: "usd", unit_amount: PRO_PRICE[iv] * 100, recurring: { interval: iv }, lookup_key: k, tax_behavior: "exclusive", nickname: iv === "month" ? "Pro monthly" : "Pro yearly" });
  console.log(`${k}: created ${p.id}`);
}
console.log(`Product ${product}. Next: a webhook endpoint at <APP_URL>/api/stripe/webhook (docs/self-hosting.md, Billing).`);
