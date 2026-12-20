// SPDX-License-Identifier: FSL-1.1-MIT
// 1.19.0: Pro plan billing (SPEC §6b). Everything here is a no-op while BILLING_ENABLED is off.
// - which plan applies (exempt domains count as Pro), which boards are read-only on Free, the upload limit;
// - Stripe webhooks: the only writer of plan and billing state (idempotent through stripe_events);
// - seat sync: the subscription's quantity follows the billed people (owner, admins, members), debounced.
import type Stripe from "stripe";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Deps } from "./http.ts";
import { ApiError } from "./http.ts";
import { boards, notifications, stripeEvents, users, workspaceMembers, workspaces } from "./db/schema.ts";
import type { DB } from "./db/index.ts";
import { FREE_BOARDS } from "../shared/boards.ts";
import { FREE_UPLOAD_MB, LOOKUP_KEYS, PAST_DUE_GRACE_DAYS, PRO_PRICE, PRO_UPLOAD_MB, READ_ONLY_MESSAGE, domainExempt, emailDomain } from "../shared/billing.ts";
import type { Interval } from "../shared/billing.ts";
import type { StripeApi, Sub } from "./stripe.ts";
import { downgradedFreeEmail, paymentFailedEmail, proStartedEmail } from "./email/account.ts";
import { invoiceEmails } from "./email/invoice.ts";
import { sendQuiet } from "./email/send.ts";
import { log, safeError } from "./observe.ts";

type D = Pick<Deps, "db" | "env">;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Workspace = typeof workspaces.$inferSelect;
const DAY = 86400e3;
const sec = (d: Date) => Math.floor(d.getTime() / 1000);

/* ---------- plan ---------- */

// the owner's address and whether it is verified
async function ownerOf(db: DB | Tx, workspaceId: string) {
  const [o] = await db.select({ id: users.id, email: users.email, name: users.name, verified: users.emailVerifiedAt }).from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId)).where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, "owner")));
  return o ?? null;
}

// BILLING_EXEMPT_DOMAINS: the current owner's address is verified and its domain is on the list (exact match)
export async function isExempt(d: D, workspaceId: string): Promise<boolean> {
  return !!(await exemptBy(d, workspaceId));
}
// why a workspace is never billed (Settings › Billing "Not billed", 1.20.0): its owner's name and the listed domain; null if billed
export async function exemptBy(d: D, workspaceId: string): Promise<{ owner: string; domain: string } | null> {
  if (!d.env.billingEnabled || !d.env.billingExemptDomains.length) return null;
  const o = await ownerOf(d.db, workspaceId);
  return o?.verified && domainExempt(o.email, d.env.billingExemptDomains) ? { owner: o.name, domain: emailDomain(o.email) } : null;
}

// the plan whose limits apply: null while billing is off (no limits at all)
export async function planOf(d: D, workspaceId: string): Promise<{ plan: "free" | "pro"; exempt: boolean } | null> {
  if (!d.env.billingEnabled) return null;
  if (await isExempt(d, workspaceId)) return { plan: "pro", exempt: true };
  const [w] = await d.db.select({ plan: workspaces.plan }).from(workspaces).where(eq(workspaces.id, workspaceId));
  return { plan: w?.plan === "pro" ? "pro" : "free", exempt: false };
}

// Free: the boards that stay editable. Saved picks that are still live boards come first (up to 3), then the first boards
// in board order fill the rest. `live` is in board order.
export function pickEditable(live: string[], saved: readonly string[] | null | undefined): string[] {
  const keep = (saved ?? []).filter((id, i, a) => live.includes(id) && a.indexOf(id) === i).slice(0, FREE_BOARDS);
  for (const id of live) { if (keep.length >= FREE_BOARDS) break; if (!keep.includes(id)) keep.push(id); }
  return keep;
}

export const liveBoardsOf = (db: DB | Tx, workspaceId: string) =>
  db.select({ id: boards.id, name: boards.name, color: boards.color }).from(boards)
    .where(and(eq(boards.workspaceId, workspaceId), isNull(boards.deletedAt), isNull(boards.archivedAt))).orderBy(sql`${boards.position} collate "C"`, asc(boards.id));

// the boards that are read-only now (Free, more than 3 live boards, not among the editable 3); empty with billing off or on Pro
export async function readOnlyBoardIds(d: D, workspaceId: string): Promise<Set<string>> {
  const p = await planOf(d, workspaceId);
  if (!p || p.plan === "pro") return new Set();
  const live = (await liveBoardsOf(d.db, workspaceId)).map((b) => b.id);
  if (live.length <= FREE_BOARDS) return new Set();
  const [w] = await d.db.select({ keep: workspaces.editableBoardIds }).from(workspaces).where(eq(workspaces.id, workspaceId));
  const keep = pickEditable(live, w?.keep);
  return new Set(live.filter((id) => !keep.includes(id)));
}

export async function boardReadOnly(d: D, b: { id: string; workspaceId: string }): Promise<boolean> {
  if (!d.env.billingEnabled) return false;
  return (await readOnlyBoardIds(d, b.workspaceId)).has(b.id);
}

// people's writes on a read-only board: 403 board_read_only (agents get the same words, src/server/agents/core.ts)
export async function assertWritable(d: D, b: { id: string; workspaceId: string }) {
  if (await boardReadOnly(d, b)) throw new ApiError(403, "board_read_only", `${READ_ONLY_MESSAGE}. Upgrade to Pro, or pick it as one of the ${FREE_BOARDS} editable boards in Settings › Billing.`);
}

// per-file upload limit in MB: MAX_UPLOAD_MB with billing off; 10 on Free, 250 on Pro (and exempt) with billing on
export async function uploadLimitMb(d: D, workspaceId: string): Promise<number> {
  const p = await planOf(d, workspaceId);
  return !p ? d.env.maxUploadMb : p.plan === "pro" ? PRO_UPLOAD_MB : FREE_UPLOAD_MB;
}

export async function billedSeats(db: DB | Tx, workspaceId: string): Promise<number> {
  const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, workspaceId), ne(workspaceMembers.role, "guest")));
  return n?.n ?? 0;
}

/* ---------- prices ---------- */

export async function priceFor(stripe: StripeApi, interval: Interval) {
  const p = await stripe.price(LOOKUP_KEYS[interval]);
  if (!p) throw new ApiError(503, "not_configured", `Billing isn't set up on this server yet: no Stripe price with the lookup key ${LOOKUP_KEYS[interval]}.`);
  return p;
}

/* ---------- seat sync (SPEC §6b Seats) ---------- */

export const SEAT_SYNC = { ms: 5000 };
const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => Promise<void> }>();

// a billed role changed (invite accepted, role change, removal, leaving): sync the quantity once things settle
export function queueSeatSync(d: Pick<Deps, "db" | "env" | "stripe" | "now">, workspaceId: string) {
  if (!d.env.billingEnabled || !d.stripe) return;
  const old = pending.get(workspaceId);
  if (old) clearTimeout(old.timer);
  const run = async () => { pending.delete(workspaceId); await syncSeats(d, workspaceId).catch((e) => log("error", "seat sync failed", { workspaceId, error: safeError(e) })); };
  const timer = setTimeout(() => void run(), SEAT_SYNC.ms);
  timer.unref?.();
  pending.set(workspaceId, { timer, run });
}
// tests: drop queued syncs (the test's database is gone)
export function cancelSeatSyncs() { for (const p of pending.values()) clearTimeout(p.timer); pending.clear(); }
// tests: run every queued sync now
export async function flushSeatSyncs() {
  const all = [...pending.values()];
  for (const p of all) clearTimeout(p.timer);
  await Promise.all(all.map((p) => p.run()));
}

// sets the subscription's quantity to the billed people, with prorations on the next invoice. With a scheduled switch to
// monthly, both phases of the schedule get the new quantity instead.
export async function syncSeats(d: Pick<Deps, "db" | "env" | "stripe">, workspaceId: string): Promise<"synced" | "unchanged" | "skipped"> {
  if (!d.env.billingEnabled || !d.stripe) return "skipped";
  const [w] = await d.db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!w || w.plan !== "pro" || !w.stripeSubscriptionId || (await isExempt(d, workspaceId))) return "skipped";
  const n = await billedSeats(d.db, workspaceId);
  const sub = await d.stripe.subscription(w.stripeSubscriptionId);
  if (sub.quantity === n) return "unchanged";
  if (sub.schedule) await writeMonthlySchedule(d.stripe, sub, n);
  else await d.stripe.updateSubscription(sub.id, { items: [{ id: sub.itemId, quantity: n }], proration_behavior: "create_prorations" });
  await d.db.update(workspaces).set({ seats: n }).where(eq(workspaces.id, workspaceId));
  return "synced";
}

// yearly until the period end, then monthly; the schedule releases the subscription once monthly starts
export async function writeMonthlySchedule(stripe: StripeApi, sub: Sub, quantity: number) {
  const monthly = await priceFor(stripe, "month");
  const id = sub.schedule ?? (await stripe.scheduleFromSubscription(sub.id));
  await stripe.updateSchedule(id, {
    end_behavior: "release", proration_behavior: "create_prorations",
    phases: [
      { items: [{ price: sub.priceId, quantity }], start_date: sec(sub.periodStart), end_date: sec(sub.periodEnd) },
      { items: [{ price: monthly.id, quantity }], duration: { interval: "month", interval_count: 1 } },
    ],
  });
}

/* ---------- webhooks ---------- */

const money = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0 })}`;

async function recipients(db: DB | Tx, w: Workspace) {
  const o = await ownerOf(db, w.id);
  return [...new Set([o?.email, w.billingEmail].filter((x): x is string => !!x))];
}
async function admins(db: DB, workspaceId: string) {
  return (await db.select({ id: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, workspaceId), inArray(workspaceMembers.role, ["owner", "admin"])))).map((r) => r.id);
}
// a bell notification for the owner and admins (no email or Slack: billing emails go separately)
export async function notifyAdmins(db: DB, workspaceId: string, text: string, now: Date, actorId: string | null = null) {
  const ids = await admins(db, workspaceId);
  if (ids.length) await db.insert(notifications).values(ids.map((userId) => ({ workspaceId, userId, type: "billing" as const, actorType: (actorId ? "user" : "system") as "user" | "system", actorId, text: text.slice(0, 300), createdAt: now, emailAt: now, slackAt: now })));
}

async function workspaceFor(tx: Tx, o: { workspaceId?: string | null; subscription?: string | null; customer?: string | null }): Promise<Workspace | null> {
  if (o.workspaceId && /^[0-9a-f-]{36}$/i.test(o.workspaceId)) { const [w] = await tx.select().from(workspaces).where(eq(workspaces.id, o.workspaceId)); if (w) return w; }
  if (o.subscription) { const [w] = await tx.select().from(workspaces).where(eq(workspaces.stripeSubscriptionId, o.subscription)); if (w) return w; }
  if (o.customer) { const [w] = await tx.select().from(workspaces).where(eq(workspaces.stripeCustomerId, o.customer)); if (w) return w; }
  return null;
}

type After = (() => Promise<void>)[];
const TERMINAL = new Set(["canceled", "incomplete_expired", "unpaid"]);

// the workspace's billing state from the subscription as Stripe has it now
async function applySub(d: Deps, tx: Tx, w: Workspace, sub: Sub, after: After, o: { started?: boolean } = {}) {
  // an older subscription ending after the workspace upgraded again changes nothing
  if (w.stripeSubscriptionId && w.stripeSubscriptionId !== sub.id && !o.started) return;
  if (TERMINAL.has(sub.status)) return toFree(d, tx, w, after, { unpaid: sub.status === "unpaid" || w.billingStatus === "past_due" });
  if (sub.status === "incomplete") return; // Checkout not finished yet
  const now = d.now();
  const status = sub.status === "past_due" ? "past_due" : sub.cancelAtPeriodEnd ? "canceling" : "active";
  // 1.20.1: Checkout's event and the subscription's arrive together; the row lock makes only the first see "not Pro yet"
  const [started] = await tx.update(workspaces).set({ plan: "pro" }).where(and(eq(workspaces.id, w.id), ne(workspaces.plan, "pro"))).returning({ id: workspaces.id });
  await tx.update(workspaces).set({
    plan: "pro", billingStatus: status, billingInterval: sub.interval, currentPeriodEnd: sub.periodEnd, stripeSubscriptionId: sub.id, stripeCustomerId: sub.customer || w.stripeCustomerId,
    pendingInterval: sub.schedule && sub.interval === "year" ? "month" : null, seats: sub.quantity,
    graceEnd: status === "past_due" ? (w.graceEnd ?? new Date(now.getTime() + PAST_DUE_GRACE_DAYS * DAY)) : null, updatedAt: now,
  }).where(eq(workspaces.id, w.id));
  // Pro starts: whichever event gets here first (Checkout's or the subscription's) sends the email, once
  if (started) {
    const to = await recipients(tx, w), owner = await ownerOf(tx, w.id);
    const card = d.stripe ? await d.stripe.card(sub.customer).catch(() => null) : null;
    after.push(async () => {
      await sendQuiet(d.mailer, to.map((t) => proStartedEmail(d.env.appUrl, t, {
        workspace: w.name, name: owner?.name ?? "", card: card ? `${card.brand} ending ${card.last4}` : "your card", amount: money(sub.quantity * PRO_PRICE[sub.interval]),
        date: now, people: sub.quantity, price: money(PRO_PRICE[sub.interval]), period: sub.interval === "year" ? "yearly" : "monthly", next: sub.periodEnd,
      })));
    });
  }
}

async function toFree(d: Deps, tx: Tx, w: Workspace, after: After, o: { unpaid: boolean }) {
  if (w.plan === "free" && !w.stripeSubscriptionId) return;
  const now = d.now();
  await tx.update(workspaces).set({ plan: "free", billingStatus: null, billingInterval: null, currentPeriodEnd: null, graceEnd: null, pendingInterval: null, stripeSubscriptionId: null, updatedAt: now }).where(eq(workspaces.id, w.id));
  const live = await liveBoardsOf(tx, w.id), keep = pickEditable(live.map((b) => b.id), w.editableBoardIds);
  const to = await recipients(tx, w);
  after.push(async () => {
    await sendQuiet(d.mailer, to.map((t) => downgradedFreeEmail(d.env.appUrl, t, {
      workspace: w.name, ended: now, unpaid: o.unpaid, editable: live.filter((b) => keep.includes(b.id)).map((b) => b.name), readOnly: live.length > FREE_BOARDS ? live.filter((b) => !keep.includes(b.id)).map((b) => b.name) : [],
    })));
  });
}

const subIdOf = (x: unknown) => (typeof x === "string" ? x : x && typeof x === "object" && "id" in x ? String((x as { id: unknown }).id) : null);
const invoiceSub = (i: Stripe.Invoice) => subIdOf(i.parent?.subscription_details?.subscription);

// one verified event. Returns "duplicate" when this event id was handled before (nothing changes).
export async function handleEvent(d: Deps, ev: Stripe.Event): Promise<"done" | "duplicate" | "ignored"> {
  const stripe = d.stripe;
  if (!stripe) return "ignored";
  const after: After = [];
  const out = await d.db.transaction(async (tx) => {
    const [fresh] = await tx.insert(stripeEvents).values({ id: ev.id, type: ev.type, createdAt: d.now() }).onConflictDoNothing().returning({ id: stripeEvents.id });
    if (!fresh) return "duplicate" as const;
    switch (ev.type) {
      case "checkout.session.completed": {
        const s = ev.data.object;
        const subId = subIdOf(s.subscription);
        if (s.mode !== "subscription" || !subId) return "ignored" as const;
        const w = await workspaceFor(tx, { workspaceId: s.client_reference_id ?? s.metadata?.workspace_id, customer: subIdOf(s.customer) });
        if (!w) return "ignored" as const;
        await applySub(d, tx, w, await stripe.subscription(subId), after, { started: true });
        return "done" as const;
      }
      case "customer.subscription.created": case "customer.subscription.updated": case "customer.subscription.deleted": {
        const o = ev.data.object;
        // read it again: events can arrive out of order, Stripe's current state is the truth
        const sub = await stripe.subscription(o.id);
        const w = await workspaceFor(tx, { workspaceId: sub.workspaceId, subscription: sub.id, customer: sub.customer });
        if (!w) return "ignored" as const;
        await applySub(d, tx, w, sub, after, { started: ev.type === "customer.subscription.created" && !w.stripeSubscriptionId });
        return "done" as const;
      }
      case "invoice.paid": case "invoice.payment_failed": {
        const inv = ev.data.object;
        const subId = invoiceSub(inv);
        if (!subId) return "ignored" as const;
        const w = await workspaceFor(tx, { subscription: subId, customer: subIdOf(inv.customer) });
        if (!w || w.stripeSubscriptionId !== subId) return "ignored" as const;
        const sub = await stripe.subscription(subId);
        if (TERMINAL.has(sub.status)) { await applySub(d, tx, w, sub, after); return "done" as const; }
        const now = d.now();
        if (ev.type === "invoice.paid") {
          if (w.billingStatus === "past_due") await tx.update(workspaces).set({ billingStatus: sub.cancelAtPeriodEnd ? "canceling" : "active", graceEnd: null, currentPeriodEnd: sub.periodEnd, updatedAt: now }).where(eq(workspaces.id, w.id));
          // receipt, or switched-yearly for the monthly → yearly invoice; the first invoice is pro-started's (src/server/email/invoice.ts)
          if (inv.billing_reason !== "subscription_create" && inv.amount_paid > 0) {
            const to = await recipients(tx, w);
            const card = await stripe.card(sub.customer).catch(() => null);
            after.push(async () => { await sendQuiet(d.mailer, invoiceEmails(d.env.appUrl, to, { workspace: w.name, card: card ? `${card.brand} ending ${card.last4}` : "your card", invoice: inv, sub })); });
          }
          return "done" as const;
        }
        // payment failed: past due with a grace period; Stripe keeps retrying, and ends the subscription if it stays unpaid
        const firstFail = w.billingStatus !== "past_due";
        const graceEnd = w.graceEnd ?? new Date(now.getTime() + PAST_DUE_GRACE_DAYS * DAY);
        await tx.update(workspaces).set({ billingStatus: "past_due", graceEnd, updatedAt: now }).where(eq(workspaces.id, w.id));
        if (firstFail) {
          const to = await recipients(tx, w);
          const card = await stripe.card(sub.customer).catch(() => null);
          const amount = money(inv.amount_due / 100);
          after.push(async () => {
            await notifyAdmins(d.db, w.id, `Payment failed for ${w.name}. Update the payment method by ${graceEnd.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} or it moves to the Free plan.`, now);
            await sendQuiet(d.mailer, to.map((t) => paymentFailedEmail(d.env.appUrl, t, {
              workspace: w.name, card: card ? `${card.brand} ending ${card.last4}` : "your card", amount, date: now, people: sub.quantity, price: money(PRO_PRICE[sub.interval]),
              period: sub.interval === "year" ? "yearly" : "monthly", reason: inv.last_finalization_error?.message ?? "The card was declined.", by: graceEnd,
            })));
          });
        }
        return "done" as const;
      }
      default:
        return "ignored" as const;
    }
  });
  for (const f of after) await f().catch((e) => log("error", "billing follow-up failed", { event: ev.id, error: safeError(e) }));
  return out;
}

export type { Workspace };
