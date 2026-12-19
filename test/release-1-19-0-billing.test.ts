// SPDX-License-Identifier: FSL-1.1-MIT
// 1.19.0: Pro plan billing (SPEC §6b) against a fake Stripe (no network). Checkout with per-seat quantity and automatic
// tax, signed and idempotent webhooks as the only writer of plan state, every state (active, past due, canceling, Free with
// read-only boards, re-upgrade), monthly ⇄ yearly, seat sync, owner/admin-only routes, exempt domains, and the Free limits
// for people and agents.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import type { Env } from "../src/server/env.ts";
import { domainList, readEnv } from "../src/server/env.ts";
import type { StripeApi, Sub } from "../src/server/stripe.ts";
import { notifications, stripeEvents, users, workspaces } from "../src/server/db/schema.ts";
import { SEAT_SYNC, cancelSeatSyncs, flushSeatSyncs, pickEditable, uploadLimitMb } from "../src/server/billing.ts";
import { LOOKUP_KEYS, domainExempt, emailDomain } from "../src/shared/billing.ts";
import { settleBackground } from "../src/server/email/send.ts";

const SECRET = "whsec_test_only";
const ON: Partial<Env> = { billingEnabled: true, stripe: { secretKey: "sk_test_only", webhookSecret: SECRET, automaticTax: true }, billingExemptDomains: [] };
const DAY = 86400e3;
type B = ReturnType<typeof browser>;
afterEach(() => cancelSeatSyncs());

function fakeStripe() {
  const calls: { fn: string; args: unknown[] }[] = [];
  const subs = new Map<string, Sub>();
  const rec = (fn: string, ...args: unknown[]) => { calls.push({ fn, args }); };
  const prices: Record<string, { id: string; unitAmount: number; currency: string; interval: "month" | "year" }> = {
    [LOOKUP_KEYS.month]: { id: "price_month", unitAmount: 1000, currency: "usd", interval: "month" },
    [LOOKUP_KEYS.year]: { id: "price_year", unitAmount: 10000, currency: "usd", interval: "year" },
  };
  const api: StripeApi = {
    async price(key) { return prices[key] ?? null; },
    async createCustomer(p) { rec("createCustomer", p); return "cus_1"; },
    async updateCustomerEmail(c, e) { rec("updateCustomerEmail", c, e); },
    async checkout(p) { rec("checkout", p); return "https://checkout.stripe.test/c/1"; },
    async portal(p) { rec("portal", p); return "https://billing.stripe.test/p/1"; },
    async subscription(id) { const s = subs.get(id); if (!s) throw new Error(`no subscription ${id}`); return { ...s }; },
    async updateSubscription(id, p) {
      rec("updateSubscription", id, p);
      const s = subs.get(id)!;
      const it = p.items?.[0];
      if (it?.quantity !== undefined) s.quantity = it.quantity;
      if (it?.price) { s.priceId = it.price; s.interval = it.price === "price_year" ? "year" : "month"; }
      if (p.cancel_at_period_end !== undefined) s.cancelAtPeriodEnd = !!p.cancel_at_period_end;
      return { ...s };
    },
    async cancelSubscription(id) { rec("cancelSubscription", id); subs.get(id)!.status = "canceled"; },
    async scheduleFromSubscription(id) { rec("scheduleFromSubscription", id); subs.get(id)!.schedule = "sub_sched_1"; return "sub_sched_1"; },
    async updateSchedule(id, p) { rec("updateSchedule", id, p); },
    async releaseSchedule(id) { rec("releaseSchedule", id); for (const s of subs.values()) if (s.schedule === id) s.schedule = null; },
    async preview(p) { rec("preview", p); return { amountDue: 18000, credit: 2000, total: 18000, tax: 0, currency: "usd" }; },
    async invoices() { return [{ id: "in_1", created: new Date("2026-12-08T12:00:00Z"), description: "Pro · Monthly", amount: 2000, currency: "usd", status: "paid", pdf: "https://pay.stripe.test/in_1.pdf" }]; },
    async card() { return { brand: "Visa", last4: "4242" }; },
  };
  return { api, calls, subs, of: (fn: string) => calls.filter((c) => c.fn === fn) };
}
type F = ReturnType<typeof fakeStripe>;

async function world(over: Partial<Env> = {}, o: { email?: string } = {}) {
  const f = fakeStripe();
  const h = await harness({ ...ON, ...over }, undefined, undefined, undefined, undefined, undefined, f.api);
  const { b: owner, workspaceId: ws, user } = await setUp(h, { email: o.email ?? "ana@example.test" });
  return { h, f, owner, ws, user };
}
type W = Awaited<ReturnType<typeof world>>;

async function join(h: H, owner: B, ws: string, email: string, role: string) {
  // a guest is invited to a board
  const boardId = role === "guest" ? ((await owner.get(`/api/workspaces/${ws}/boards`)).json.boards[0]?.id ?? (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Shared" })).json.board.id) : undefined;
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) })).status, 201);
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}

let evn = 0;
async function send(w: W, type: string, object: Record<string, unknown>, o: { id?: string; secret?: string } = {}) {
  const payload = JSON.stringify({ id: o.id ?? `evt_${++evn}`, object: "event", type, data: { object } });
  const sig = Stripe.webhooks.generateTestHeaderString({ payload, secret: o.secret ?? SECRET, timestamp: Math.floor(w.h.clock.now().getTime() / 1000) });
  const r = await w.h.app.request("/api/stripe/webhook", { method: "POST", headers: { "content-type": "application/json", "stripe-signature": sig }, body: payload });
  await settleBackground();
  return { status: r.status, json: await r.json() as { result?: string } };
}
function sub(w: W, over: Partial<Sub> = {}): Sub {
  const now = w.h.clock.now();
  const s: Sub = { id: "sub_1", customer: "cus_1", status: "active", cancelAtPeriodEnd: false, interval: "month", itemId: "si_1", priceId: "price_month", quantity: 1, periodStart: now, periodEnd: new Date(now.getTime() + 30 * DAY), schedule: null, workspaceId: w.ws, ...over };
  w.f.subs.set(s.id, s);
  return s;
}
const ws = async (w: W) => (await w.h.db.select().from(workspaces).where(eq(workspaces.id, w.ws)))[0]!;
async function upgrade(w: W, over: Partial<Sub> = {}) {
  const s = sub(w, over);
  const r = await send(w, "checkout.session.completed", { id: "cs_1", object: "checkout.session", mode: "subscription", subscription: s.id, customer: s.customer, client_reference_id: w.ws, metadata: { workspace_id: w.ws } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return s;
}
async function boardsUpTo(w: W, n: number) {
  const have = (await w.owner.get(`/api/workspaces/${w.ws}/boards`)).json.boards as { id: string }[];
  for (let i = have.length; i < n; i++) assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: `Board ${i + 1}` })).status, 201);
  return (await w.owner.get(`/api/workspaces/${w.ws}/boards`)).json.boards as { id: string; name: string; readOnly: boolean }[];
}

/* ---------- pure rules ---------- */

test("exempt domains: exact domain only, lower-cased; lookalikes and subdomains never match", () => {
  const list = domainList(" Team.Example , @other.example, not a domain, x");
  assert.deepEqual(list, ["team.example", "other.example"]);
  assert.equal(domainExempt("ana@team.example", list), true);
  assert.equal(domainExempt("Ana@TEAM.EXAMPLE", list), true);
  for (const e of ["ana@evil-team.example", "ana@team.example.evil", "ana@sub.team.example", "ana@team.examples", "team.example@evil.example", "ana@team.example@evil.example", "", "ana"]) assert.equal(domainExempt(e, list), false, e);
  assert.equal(emailDomain("a@b@c.example"), "");
  assert.deepEqual(readEnv({ BILLING_EXEMPT_DOMAINS: "a.example" }).billingExemptDomains, ["a.example"]);
  assert.deepEqual(readEnv({}).billingExemptDomains, []);
  assert.equal(readEnv({ STRIPE_SECRET_KEY: "sk_test_x" }).stripe?.automaticTax, true);
  assert.equal(readEnv({ STRIPE_SECRET_KEY: "sk_test_x", STRIPE_AUTOMATIC_TAX: "false" }).stripe?.automaticTax, false);
});

test("editable boards on Free: saved picks first, then board order; gone boards free their slot", () => {
  assert.deepEqual(pickEditable(["a", "b", "c", "d", "e"], null), ["a", "b", "c"]);
  assert.deepEqual(pickEditable(["a", "b", "c", "d", "e"], ["e", "d", "c"]), ["e", "d", "c"]);
  assert.deepEqual(pickEditable(["a", "b", "c", "d"], ["x", "d", "d"]), ["d", "a", "b"]);
});

/* ---------- billing off ---------- */

test("billing off: no billing routes, no webhook, no limits, MAX_UPLOAD_MB applies", async () => {
  const w = await world({ billingEnabled: false });
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/billing`)).status, 404);
  assert.equal((await send(w, "checkout.session.completed", {})).status, 404);
  const bs = await boardsUpTo(w, 5);
  assert.ok(bs.every((b) => !b.readOnly));
  assert.equal(await uploadLimitMb({ db: w.h.db, env: w.h.env }, w.ws), w.h.env.maxUploadMb);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}`)).json.workspace.plan, undefined);
});

/* ---------- checkout, roles, signature, idempotency ---------- */

test("upgrade: owner and admins only; Checkout gets the price by lookup key, billed people as quantity, automatic tax", async () => {
  const w = await world();
  const admin = await join(w.h, w.owner, w.ws, "ben@example.test", "admin");
  const member = await join(w.h, w.owner, w.ws, "cy@example.test", "member");
  await join(w.h, w.owner, w.ws, "dee@example.test", "guest");
  for (const p of ["billing", "billing/portal", "billing/checkout"]) {
    const r = p === "billing" ? await member.b.get(`/api/workspaces/${w.ws}/${p}`) : await member.b.post(`/api/workspaces/${w.ws}/${p}`, { interval: "month" });
    assert.equal(r.status, 403, p);
  }
  const g = await admin.b.get(`/api/workspaces/${w.ws}/billing`);
  assert.equal(g.status, 200);
  assert.equal(g.json.plan, "free");
  assert.equal(g.json.seats, 3);
  assert.equal(g.json.guests, 1);
  const r = await admin.b.post(`/api/workspaces/${w.ws}/billing/checkout`, { interval: "year" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.url, "https://checkout.stripe.test/c/1");
  const p = w.f.of("checkout")[0]!.args[0] as Stripe.Checkout.SessionCreateParams;
  assert.equal(p.mode, "subscription");
  assert.deepEqual(p.line_items, [{ price: "price_year", quantity: 3 }]);
  assert.deepEqual(p.automatic_tax, { enabled: true });
  assert.equal(p.billing_address_collection, "required");
  assert.deepEqual(p.customer_update, { address: "auto", name: "auto" });
  assert.equal(p.customer, "cus_1");
  assert.match(String(p.success_url), /\?settings=billing&checkout=success$/, "1.21.0: Billing says the payment is in");
  assert.match(String(p.cancel_url), /\?settings=billing&checkout=cancel$/, "1.21.0: Billing says nothing was charged");
  assert.equal(p.client_reference_id, w.ws);
  assert.equal((await ws(w)).plan, "free"); // nothing changes until Stripe says so
  // the client can't set the plan
  await w.owner.patch(`/api/workspaces/${w.ws}`, { plan: "pro", billingStatus: "active" });
  assert.equal((await ws(w)).plan, "free");
});

test("STRIPE_AUTOMATIC_TAX=false turns automatic tax off at Checkout; no Stripe key is 503", async () => {
  const w = await world({ stripe: { secretKey: "sk_test_only", webhookSecret: SECRET, automaticTax: false } });
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/billing/checkout`, { interval: "month" })).status, 200);
  assert.deepEqual((w.f.of("checkout")[0]!.args[0] as Stripe.Checkout.SessionCreateParams).automatic_tax, { enabled: false });
  const h2 = await harness({ ...ON, stripe: null });
  const o2 = await setUp(h2);
  assert.equal((await o2.b.post(`/api/workspaces/${o2.workspaceId}/billing/checkout`, { interval: "month" })).status, 503);
});

test("webhook: a bad or missing signature changes nothing; checkout.session.completed makes it Pro; a redelivered event is a no-op", async () => {
  const w = await world();
  sub(w);
  const body = { id: "cs_1", object: "checkout.session", mode: "subscription", subscription: "sub_1", customer: "cus_1", client_reference_id: w.ws };
  assert.equal((await send(w, "checkout.session.completed", body, { secret: "whsec_wrong" })).status, 400);
  const raw = await w.h.app.request("/api/stripe/webhook", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "evt_x", type: "checkout.session.completed", data: { object: body } }) });
  assert.equal(raw.status, 400);
  assert.equal((await ws(w)).plan, "free");
  const ok = await send(w, "checkout.session.completed", body, { id: "evt_once" });
  assert.equal(ok.json.result, "done");
  const x = await ws(w);
  assert.deepEqual([x.plan, x.billingStatus, x.billingInterval, x.stripeSubscriptionId, x.seats], ["pro", "active", "month", "sub_1", 1]);
  assert.ok(w.h.mailer.sent.some((m) => m.to === "ana@example.test" && /Pro/.test(m.subject)));
  const mails = w.h.mailer.sent.length;
  await w.h.db.update(workspaces).set({ plan: "free" }).where(eq(workspaces.id, w.ws)); // if it ran again, it would put Pro back
  assert.equal((await send(w, "checkout.session.completed", body, { id: "evt_once" })).json.result, "duplicate");
  assert.equal((await ws(w)).plan, "free");
  assert.equal(w.h.mailer.sent.length, mails);
  assert.equal((await w.h.db.select().from(stripeEvents)).length, 1);
});

/* ---------- states ---------- */

test("states: canceling → Keep Pro; past due with grace, notice and email → paid; period end → Free with read-only boards → re-upgrade", async () => {
  const w = await world();
  const admin = await join(w.h, w.owner, w.ws, "ben@example.test", "admin");
  const member = await join(w.h, w.owner, w.ws, "cy@example.test", "member");
  const s = await upgrade(w, { quantity: 3 });
  const bs = await boardsUpTo(w, 5);
  assert.ok(bs.every((b) => !b.readOnly));

  // cancel: owner only; the owner picks the boards that stay editable
  assert.equal((await admin.b.post(`/api/workspaces/${w.ws}/billing/cancel`, { boardIds: [] })).status, 403);
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/billing/cancel`, { boardIds: [bs[0]!.id] })).status, 400);
  const keep = [bs[4]!.id, bs[3]!.id, bs[2]!.id];
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/billing/cancel`, { boardIds: keep })).status, 200);
  assert.deepEqual(w.f.of("updateSubscription").at(-1)!.args, ["sub_1", { cancel_at_period_end: true }]);
  await send(w, "customer.subscription.updated", { id: "sub_1", object: "subscription" });
  assert.equal((await ws(w)).billingStatus, "canceling");
  assert.equal((await admin.b.post(`/api/workspaces/${w.ws}/billing/resume`, {})).status, 200);
  await send(w, "customer.subscription.updated", { id: "sub_1", object: "subscription" });
  assert.equal((await ws(w)).billingStatus, "active");

  // payment fails: past due, grace 7 days, owner and admins notified, email; paid → active
  s.status = "past_due";
  await send(w, "invoice.payment_failed", { id: "in_2", object: "invoice", customer: "cus_1", amount_due: 3000, parent: { subscription_details: { subscription: "sub_1" } } });
  const pd = await ws(w);
  assert.equal(pd.billingStatus, "past_due");
  assert.equal(pd.graceEnd?.getTime(), w.h.clock.now().getTime() + 7 * DAY);
  const notes = await w.h.db.select().from(notifications).where(eq(notifications.type, "billing"));
  assert.deepEqual(new Set(notes.map((n) => n.userId)), new Set([w.user.id, admin.id]));
  assert.ok(w.h.mailer.sent.some((m) => m.to === "ana@example.test" && /payment/i.test(m.subject)));
  // inviting still works while past due
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/invitations`, { email: "eve@example.test", role: "member" })).status, 201);
  s.status = "active";
  await send(w, "invoice.paid", { id: "in_2", object: "invoice", customer: "cus_1", parent: { subscription_details: { subscription: "sub_1" } } });
  assert.deepEqual([(await ws(w)).billingStatus, (await ws(w)).graceEnd], ["active", null]);

  // the owner picked boards on cancel; the period ends → Free
  await w.h.db.update(workspaces).set({ editableBoardIds: keep }).where(eq(workspaces.id, w.ws));
  s.status = "canceled";
  await send(w, "customer.subscription.deleted", { id: "sub_1", object: "subscription" });
  const fr = await ws(w);
  assert.deepEqual([fr.plan, fr.billingStatus, fr.stripeSubscriptionId, fr.stripeCustomerId], ["free", null, null, "cus_1"]);
  assert.ok(w.h.mailer.sent.some((m) => m.to === "ana@example.test" && /Free/.test(m.subject)));
  const after = (await w.owner.get(`/api/workspaces/${w.ws}/boards`)).json.boards as { id: string; readOnly: boolean }[];
  assert.deepEqual(after.filter((b) => b.readOnly).map((b) => b.id).sort(), [bs[0]!.id, bs[1]!.id].sort());
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}`)).json.workspace.readOnlyBoards, 2);

  // read-only: no edits by anyone, reading, starring and archiving still work
  const ro = bs[0]!.id;
  const g = await member.b.get(`/api/boards/${ro}`);
  assert.equal(g.status, 200);
  assert.equal(g.json.board.readOnly, true);
  const listId = g.json.lists[0].id as string;
  const add = await member.b.post(`/api/lists/${listId}/cards`, { title: "New" });
  assert.equal(add.status, 403);
  assert.equal(add.json.error.code, "board_read_only");
  assert.equal((await w.owner.post(`/api/boards/${ro}/lists`, { name: "More" })).status, 403);
  assert.equal((await w.owner.patch(`/api/boards/${ro}`, { name: "Renamed" })).status, 403);
  assert.equal((await member.b.put(`/api/boards/${ro}/star`)).status < 300, true);
  // an editable board still takes cards
  const ok = (await w.owner.get(`/api/boards/${bs[4]!.id}`)).json;
  assert.equal((await w.owner.post(`/api/lists/${ok.lists[0].id}/cards`, { title: "Fine" })).status, 201);
  // owner and admins change which 3 stay editable; members can't
  assert.equal((await member.b.put(`/api/workspaces/${w.ws}/billing/editable`, { boardIds: keep })).status, 403);
  assert.equal((await admin.b.put(`/api/workspaces/${w.ws}/billing/editable`, { boardIds: [ro, bs[1]!.id, bs[2]!.id] })).status, 200);
  assert.equal((await w.owner.post(`/api/lists/${listId}/cards`, { title: "Now editable" })).status, 201);
  // archiving a read-only board is allowed and gets under the limit
  assert.equal((await w.owner.patch(`/api/boards/${bs[3]!.id}`, { archived: true })).status, 200);

  // re-upgrade: a new subscription, everything editable again
  await upgrade(w, { id: "sub_2", quantity: 4 });
  assert.equal((await ws(w)).stripeSubscriptionId, "sub_2");
  assert.ok(((await w.owner.get(`/api/workspaces/${w.ws}/boards`)).json.boards as { readOnly: boolean }[]).every((b) => !b.readOnly));
  // the old subscription's late event doesn't undo it
  await send(w, "customer.subscription.deleted", { id: "sub_1", object: "subscription" });
  assert.equal((await ws(w)).plan, "pro");
});

test("monthly → yearly now (prorated, charged today); yearly → monthly scheduled at the period end; undo", async () => {
  const w = await world();
  const s = await upgrade(w, { quantity: 2 });
  const pv = await w.owner.get(`/api/workspaces/${w.ws}/billing/switch-preview`);
  assert.equal(pv.status, 200);
  assert.deepEqual([pv.json.due, pv.json.credit, pv.json.yearly], [180, 20, 200]);
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/billing/switch`, { interval: "year" })).status, 200);
  const up = w.f.of("updateSubscription").at(-1)!.args[1] as Stripe.SubscriptionUpdateParams;
  assert.deepEqual(up.items, [{ id: "si_1", price: "price_year", quantity: 2 }]);
  assert.equal(up.proration_behavior, "always_invoice");
  // 1.20.1: the pinned API version takes the anchor as an object; the string "now" is refused by Stripe ("Invalid object")
  assert.deepEqual(up.billing_cycle_anchor, { type: "now" });
  const prev = w.f.of("preview").at(-1)!.args[0] as Stripe.InvoiceCreatePreviewParams;
  assert.deepEqual(prev.subscription_details?.billing_cycle_anchor, { type: "now" });
  s.periodEnd = new Date(w.h.clock.now().getTime() + 365 * DAY);
  await send(w, "customer.subscription.updated", { id: "sub_1", object: "subscription" });
  assert.equal((await ws(w)).billingInterval, "year");

  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/billing/switch`, { interval: "month" })).status, 200);
  const sch = w.f.of("updateSchedule").at(-1)!.args[1] as Stripe.SubscriptionScheduleUpdateParams;
  assert.equal(sch.end_behavior, "release");
  assert.deepEqual(sch.phases?.map((p) => p.items[0]), [{ price: "price_year", quantity: 2 }, { price: "price_month", quantity: 2 }]);
  assert.equal(sch.phases?.[0]?.end_date, Math.floor(s.periodEnd.getTime() / 1000));
  await send(w, "customer.subscription.updated", { id: "sub_1", object: "subscription" });
  assert.equal((await ws(w)).pendingInterval, "month");
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/billing/switch/undo`, {})).status, 200);
  assert.equal(w.f.of("releaseSchedule").length, 1);
  await send(w, "customer.subscription.updated", { id: "sub_1", object: "subscription" });
  assert.equal((await ws(w)).pendingInterval, null);
});

/* ---------- seats ---------- */

test("seat sync: billed roles only, debounced, prorated; inviting is never blocked", async () => {
  const w = await world();
  await upgrade(w, { quantity: 1 });
  SEAT_SYNC.ms = 60e3; // only the flush runs it
  const m1 = await join(w.h, w.owner, w.ws, "ben@example.test", "member");
  await join(w.h, w.owner, w.ws, "cy@example.test", "admin");
  await join(w.h, w.owner, w.ws, "dee@example.test", "guest");
  await flushSeatSyncs();
  const ups = w.f.of("updateSubscription");
  assert.equal(ups.length, 1); // three joins, one sync
  assert.deepEqual(ups[0]!.args, ["sub_1", { items: [{ id: "si_1", quantity: 3 }], proration_behavior: "create_prorations" }]);
  assert.equal((await ws(w)).seats, 3);
  // member → guest frees a seat; removing someone frees another
  assert.equal((await w.owner.patch(`/api/workspaces/${w.ws}/members/${m1.id}`, { role: "guest" })).status, 200);
  await flushSeatSyncs();
  assert.equal((w.f.of("updateSubscription").at(-1)!.args[1] as Stripe.SubscriptionUpdateParams).items?.[0]?.quantity, 2);
  const n = w.f.of("updateSubscription").length;
  // guest → nothing billed
  await w.owner.del(`/api/workspaces/${w.ws}/members/${m1.id}`);
  await flushSeatSyncs();
  assert.equal(w.f.of("updateSubscription").length, n);
  SEAT_SYNC.ms = 5000;
});

test("deleting a paid workspace cancels its subscription now", async () => {
  const w = await world();
  await upgrade(w);
  const name = (await ws(w)).name;
  assert.equal((await w.owner.del(`/api/workspaces/${w.ws}`, { confirm: name })).status, 200);
  assert.deepEqual(w.f.of("cancelSubscription")[0]!.args, ["sub_1"]);
});

/* ---------- exempt domains ---------- */

test("exempt domain: a verified owner on a listed domain gets Pro limits and is never billed; unverified gets Free", async () => {
  const w = await world({ billingExemptDomains: ["team.example"] }, { email: "ana@team.example" });
  const bs = await boardsUpTo(w, 5);
  assert.equal(bs.length, 5);
  assert.ok(bs.every((b) => !b.readOnly));
  const g = await w.owner.get(`/api/workspaces/${w.ws}/billing`);
  assert.deepEqual([g.json.plan, g.json.exempt, g.json.status], ["pro", true, null]);
  // 1.20.0: why it is never billed, for the "Not billed" plan box
  assert.deepEqual(g.json.exemptBy, { owner: w.user.name, domain: "team.example" });
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/billing/checkout`, { interval: "month" })).status, 409);
  assert.equal(await uploadLimitMb({ db: w.h.db, env: w.h.env }, w.ws), 250);
  assert.equal(w.f.calls.length, 0);
  // the owner's address stops being verified (or a lookalike signs up): normal Free limits
  await w.h.db.update(users).set({ emailVerifiedAt: null }).where(eq(users.id, w.user.id));
  const nb = (await w.owner.get(`/api/workspaces/${w.ws}/billing`)).json;
  assert.deepEqual([nb.exempt, nb.exemptBy], [false, null]);
  assert.equal(((await w.owner.get(`/api/workspaces/${w.ws}/boards`)).json.boards as { readOnly: boolean }[]).filter((b) => b.readOnly).length, 2);
  assert.equal(await uploadLimitMb({ db: w.h.db, env: w.h.env }, w.ws), 10);
  for (const email of ["ana@evil-team.example", "ana@team.example.evil", "ana@sub.team.example"]) {
    const x = await world({ billingExemptDomains: ["team.example"] }, { email });
    assert.equal((await x.owner.get(`/api/workspaces/${x.ws}/billing`)).json.exempt, false, email);
    await boardsUpTo(x, 3);
    assert.equal((await x.owner.post(`/api/workspaces/${x.ws}/boards`, { name: "Fourth" })).status, 409, email);
  }
});

/* ---------- agents ---------- */

test("agents: writes on a read-only board fail with the §6b error; the Free board limit applies at approval", async () => {
  const w = await world();
  const bs = await boardsUpTo(w, 3);
  await w.h.db.update(workspaces).set({ plan: "pro" }).where(eq(workspaces.id, w.ws));
  await boardsUpTo(w, 4);
  await w.h.db.update(workspaces).set({ plan: "free", editableBoardIds: bs.map((b) => b.id) }).where(eq(workspaces.id, w.ws));
  const all = (await w.owner.get(`/api/workspaces/${w.ws}/boards`)).json.boards as { id: string; prefix: string; readOnly: boolean }[];
  const ro = all.find((b) => b.readOnly)!;
  const a = await w.owner.post(`/api/workspaces/${w.ws}/agents`, { name: "Agent", client: "claude_code" });
  assert.equal(a.status, 201);
  const call = async (path: string, body: unknown) => w.h.app.request(`/api/v1${path}`, { method: "POST", headers: { authorization: `Bearer ${a.json.token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const r = await call("/cards", { board_id: ro.id, title: "Nope" });
  assert.equal(r.status, 403);
  assert.match(JSON.stringify(await r.json()), /Board is read-only on the Free plan/);
  const ok = await call("/cards", { board_id: bs[0]!.id, title: "Yes" });
  assert.equal(ok.status, 201, await ok.text());
});

test("1.20.1: Checkout's event and the subscription's arriving together start Pro once and send one Pro email", async () => {
  const w = await world();
  const s = sub(w);
  const before = w.h.mailer.sent.length;
  const [a, b] = await Promise.all([
    send(w, "checkout.session.completed", { id: "cs_1", object: "checkout.session", mode: "subscription", subscription: s.id, customer: s.customer, client_reference_id: w.ws, metadata: { workspace_id: w.ws } }, { id: "evt_co" }),
    send(w, "customer.subscription.created", { id: s.id, object: "subscription", customer: s.customer, metadata: { workspace_id: w.ws } }, { id: "evt_sc" }),
  ]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal((await ws(w)).plan, "pro");
  const pro = w.h.mailer.sent.slice(before).filter((m) => m.to === "ana@example.test" && /is on Kumiban Pro/.test(m.subject));
  assert.equal(pro.length, 1);
});
