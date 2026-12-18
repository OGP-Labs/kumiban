// SPDX-License-Identifier: FSL-1.1-MIT
// Settings › Billing (1.19.0, SPEC §6b; prototype settings.js billingPane, upgradeModal, billSwitchModal, cancelModal,
// billingBanner). Owner and admins only; the server checks every action. The plan changes only through Stripe's webhooks:
// these buttons open Stripe (Checkout, the Customer Portal) or ask the server to change the subscription, then reload.
// The prototype's "Simulate (demo only)" box is not ported (it stands in for Stripe's events).
import { useEffect, useRef, useState } from "react";
import type { Billing, SwitchPreview, WorkspaceRef } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { askToUpgrade, cancelPro, goTo, loadBilling, loadSwitchPreview, openPortal, resumePro, setBillingEmail, setEditableBoards, startCheckout, switchInterval, undoSwitch } from "../integration/billing.ts";
import { ConfirmDialog, Dialog } from "./components/dialogs.tsx";
import { Icon, colorVar } from "./components/icons.tsx";
import { useToast } from "./components/toasts.tsx";
import { isStaff } from "../../shared/access.ts";
import "./proposal.css"; // the period toggle (.seg)

const money = (n: number) => "$" + (Math.round(n * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0 });
const fdate = (t: string | number | Date) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const pl = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const errText = (e: unknown, fallback: string) => (e instanceof ApiErr ? e.message : fallback);
// after a change Stripe tells the server by webhook within seconds: read again a little later
const later = (f: () => void) => { setTimeout(f, 2500); };

export function useBilling(ws: WorkspaceRef, lite = false) {
  const [b, setB] = useState<Billing | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => loadBilling(ws.id, lite).then((x) => { setB(x); setErr(null); }, (e: unknown) => setErr(errText(e, "Couldn't load billing.")));
  useEffect(() => { void load(); }, [ws.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return { b, err, reload: load };
}

// 1.21.0 (SPEC §11l): back from Stripe Checkout, and the section an email links to (#boards, #card, #invoices)
export interface BillingBack { checkout: "paid" | "cancel" | null; anchor: string | null }
const LAND_MS = 60e3, POLL_MS = 3e3;

export function BillingTab({ ws, back, onBack }: { ws: WorkspaceRef; back?: BillingBack; onBack?: (b: BillingBack) => void }) {
  const toast = useToast();
  const { b, err, reload } = useBilling(ws);
  // paid: read billing again until the subscription webhook turns Pro on, then "You’re on Pro"; after a minute, "slow"
  const [co, setCo] = useState<"paid" | "slow" | "cancel" | null>(back?.checkout ?? null);
  const since = useRef(Date.now());
  const clearBack = () => onBack?.({ checkout: null, anchor: null });
  useEffect(() => {
    if (co !== "paid") return;
    if (b?.plan === "pro") { setCo(null); clearBack(); toast("You’re on Pro"); return; }
    const t = setTimeout(() => { if (Date.now() - since.current > LAND_MS) setCo("slow"); else void reload(); }, POLL_MS);
    return () => clearTimeout(t);
  }, [co, b]); // eslint-disable-line react-hooks/exhaustive-deps
  const anchor = back?.anchor ?? null;
  useEffect(() => { if (b && anchor) document.getElementById(anchor)?.scrollIntoView({ block: "start" }); }, [!!b, anchor]); // eslint-disable-line react-hooks/exhaustive-deps
  const [modal, setModal] = useState<null | "upgrade" | "switch" | "cancel">(null);
  const [email, setEmail] = useState<string | null>(null);
  const [sel, setSel] = useState<string[] | null>(null); // Editable boards while a pick is half made
  if (!isStaff(ws.role)) return <><h2>Billing</h2><div className="chip c-n" style={{ alignSelf: "flex-start" }}>Only the owner and admins can see billing.</div></>;
  if (err) return <><h2>Billing</h2><p className="ferr" role="alert">{err}</p></>;
  if (!b) return <><h2>Billing</h2><p className="t2 muted">Loading…</p></>;
  const free = b.plan === "free", seats = b.seats, iv = b.interval ?? "month", nb = b.boards.length;
  const perPeriod = (i: "month" | "year") => seats * b.prices[i];
  const act = (f: () => Promise<unknown>, done: string, fail: string) => async () => {
    try { await f(); toast(done); later(() => void reload()); } catch (e) { toast(errText(e, fail)); }
  };
  const portal = async () => { try { goTo((await openPortal(ws.id)).url); } catch (e) { toast(errText(e, "Couldn't open the payment page.")); } };
  const status = free ? null : b.status === "canceling" ? <span className="chip c-n">Ends {fdate(b.currentPeriodEnd ?? Date.now())}</span> : b.status === "past_due" ? <span className="chip c-bad">Payment failed</span> : <span className="chip c-ok">Active</span>;
  const end = b.currentPeriodEnd ?? new Date().toISOString();
  // never billed (BILLING_EXEMPT_DOMAINS, prototype isNever): plan "Not billed", why (the owner's domain) and when it would stop; nothing to pay or cancel
  if (b.exempt) return (
    <><h2>Billing</h2><div className="box plan"><div className="row wrap" style={{ gap: 10 }}><div className="grow"><div className="row" style={{ gap: 8 }}><b style={{ fontSize: 16 }}>Not billed</b><span className="chip c-ok">No charge</span></div>
      <div className="t2 muted" style={{ marginTop: 4 }}>Unlimited boards, cards, people and agents · files up to 250 MB each</div></div></div>
      <p className="t2" style={{ margin: "12px 0 0" }}>{ws.name} is never billed: its owner{b.exemptBy ? `, ${b.exemptBy.owner},` : ""} has a verified email at <b>{b.exemptBy?.domain}</b>, a domain this Kumiban doesn’t charge. Nothing to upgrade, no payment method, no invoices.</p>
      <p className="sample" style={{ margin: "8px 0 0" }}>This lasts while the owner’s verified email is at {b.exemptBy?.domain}. If ownership moves to someone outside it, {ws.name} goes to Free and its owner can upgrade from here.</p></div></>
  );
  // prototype settings.js (design update 2026-12-19): the line under the heading
  const coBar = co === "paid" ? <div className="cobar" role="status"><span className="spin" aria-hidden="true" /><span className="grow"><b>Payment received.</b> Pro turns on in a few seconds.</span></div>
    : co === "slow" ? <div className="cobar" role="status"><Icon n="warn" size={16} /><span className="grow"><b>Payment received, Pro isn’t on yet.</b> It can take a minute. Nothing more to pay; reload this page shortly, or check the receipt Stripe emailed you.</span><button type="button" className="btn sm" onClick={() => { since.current = Date.now(); setCo("paid"); void reload(); }}>Reload</button></div>
    : co === "cancel" ? <div className="cobar" role="status"><span className="grow"><b>Checkout was cancelled.</b> Nothing was charged.</span><button type="button" className="btn sm" onClick={() => setModal("upgrade")}>Try again</button><button type="button" className="btn ghost icon sm" aria-label="Dismiss" onClick={() => { setCo(null); clearBack(); }}><Icon n="x" size={15} /></button></div>
    : null;
  const planBox = (
    <div className="box plan">
      <div className="row wrap" style={{ gap: 10 }}><div className="grow"><div className="row" style={{ gap: 8 }}><b style={{ fontSize: 16 }}>{free ? "Free" : "Pro"}</b>{status}</div>
        <div className="t2 muted" style={{ marginTop: 4 }}>{free ? `${nb} of ${b.freeBoards} boards used · unlimited cards and agents` : `${iv === "year" ? "Yearly" : "Monthly"} · ${pl(seats, "person", "people")} · ${money(perPeriod(iv))} per ${iv} + tax · ${b.status === "canceling" ? "ends" : "renews"} ${fdate(end)}`}</div>
        {free && <div className="gsbar" style={{ maxWidth: 260 }}><i style={{ width: `${Math.min(100, (nb / b.freeBoards) * 100)}%` }} /></div>}</div>
        <div className="row wrap" style={{ gap: 8 }}>{free ? <button type="button" className="btn pri" onClick={() => setModal("upgrade")}>Upgrade to Pro</button>
          : b.status === "canceling" ? <button type="button" className="btn pri" onClick={act(() => resumePro(ws.id), "Pro will renew as usual", "Couldn't keep Pro.")}>Keep Pro</button>
          : b.status === "past_due" ? <button type="button" className="btn pri" onClick={() => void portal()}>Update payment method</button>
          : b.pendingInterval ? <button type="button" className="btn" onClick={act(() => undoSwitch(ws.id), "Yearly billing stays", "Couldn't undo the switch.")}>Keep yearly</button>
          : <button type="button" className="btn" onClick={() => setModal("switch")}>{iv === "year" ? "Switch to monthly" : "Switch to yearly · 2 months free"}</button>}</div></div>
      {!free && b.pendingInterval && <p className="t2 muted" style={{ margin: "10px 0 0" }}>Switches to monthly billing on {fdate(end)}: {money(perPeriod("month"))} a month from then. <button type="button" className="lnk2" onClick={act(() => undoSwitch(ws.id), "Yearly billing stays", "Couldn't undo the switch.")}>Undo</button></p>}
    </div>
  );
  const seatsBox = free ? null : (
    <div className="box stack" style={{ gap: 6 }}><b className="t2">Who's billed</b><span className="t2 muted">{pl(seats, "person", "people")} (owner, admins and members) at {iv === "year" ? `${money(b.prices.year)} per person a year` : `${money(b.prices.month)} per person a month`}, plus tax. {b.guests ? `${pl(b.guests, "guest")} and ` : ""}{pl(b.agents, "agent")} are free.</span><span className="sample">Adding a member is charged for the rest of the billing period on your next invoice; removing one gives a credit.</span></div>
  );
  // Editable boards: untick one, tick another; the pick saves once it holds 3 again
  const keep = sel ?? b.boards.filter((x) => !x.readOnly).map((x) => x.id), need = Math.min(b.freeBoards, nb);
  const pick = (id: string, on: boolean) => {
    const next = on ? [...keep, id] : keep.filter((x) => x !== id);
    setSel(next);
    if (next.length === need) void setEditableBoards(ws.id, next).then(() => reload().then(() => setSel(null)), (e: unknown) => { setSel(null); toast(errText(e, "Couldn't change the editable boards.")); });
  };
  const roBox = free && nb > b.freeBoards ? (
    <div className="box stack" id="boards" style={{ gap: 8 }}><b className="t2">Editable boards ({b.freeBoards} on Free)</b><span className="t2 muted">The other boards are read-only: everyone can still open them, nothing is deleted. Upgrade, or archive or delete boards, to edit them again.</span>
      {b.boards.map((x) => { const on = keep.includes(x.id); return (
        <label key={x.id} className="row" style={{ gap: 8, fontSize: 13.5 }}><input type="checkbox" checked={on} disabled={!on && keep.length >= b.freeBoards} onChange={() => pick(x.id, !on)} /><span className="bsq" style={{ background: colorVar(x.color) }} />{x.name}{on ? "" : <> <span className="t1 muted">· read-only</span></>}</label>); })}
    </div>
  ) : null;
  const payBox = free && !b.card ? null : (
    <div className="box stack" id="card" style={{ gap: 10 }}><b className="t2">Payment and invoices</b>
      <div className="row wrap" style={{ gap: 10 }}><span className="t2">{b.card ? `${b.card.brand} ending ${b.card.last4}` : "No payment method"}</span><button type="button" className="btn sm" onClick={() => void portal()}>{b.card ? "Update" : "Add"} payment method</button><button type="button" className="btn sm ghost" onClick={() => void portal()}>Company and tax details</button></div>
      <label className="f" style={{ maxWidth: 360 }}>Billing email<input className="in" type="email" value={email ?? b.billingEmail} onChange={(e) => setEmail(e.target.value)} onBlur={() => { if (email !== null && email.trim() && email.trim() !== b.billingEmail) void setBillingEmail(ws.id, email.trim()).then(() => { toast("Billing email saved"); void reload(); }, (e: unknown) => toast(errText(e, "Couldn't save the billing email."))); }} /><span className="sample">Invoices and payment problems go here and to the owner.</span></label>
      {b.invoices.length ? <div className="tblwrap" style={{ margin: "0 -4px" }}><table className="tbl invtbl" id="invoices"><thead><tr><th>Date</th><th>Description</th><th>Amount, incl. tax</th><th>Status</th><th></th></tr></thead><tbody>{b.invoices.map((i) => (
        <tr key={i.id}><td>{fdate(i.date)}</td><td>{i.description}</td><td>{money(i.amount)}</td><td>{i.status === "paid" ? <span className="chip c-ok">Paid</span> : i.status === "failed" ? <span className="chip c-bad">Failed</span> : <span className="chip c-n">{i.status === "credit" ? "Credit" : "Open"}</span>}</td><td style={{ textAlign: "right" }}>{i.pdf && <a className="btn sm ghost" href={i.pdf} target="_blank" rel="noopener noreferrer">PDF</a>}</td></tr>
      ))}</tbody></table></div> : <span className="t2 muted">No invoices yet.</span>}
    </div>
  );
  const cancelBox = free || b.status === "canceling" ? null : (
    <div className="box stack" style={{ gap: 6 }}><b className="t2">Cancel Pro</b><span className="t2 muted">{`Pro stays active until ${fdate(end)}. Then ${ws.name} moves to Free: everything stays, but only ${b.freeBoards} boards stay editable.`}</span>
      <div>{b.canCancel ? <button type="button" className="btn" onClick={() => setModal("cancel")}>Cancel subscription</button> : <><button type="button" className="btn" disabled>Cancel subscription</button><span className="t1 muted" style={{ marginLeft: 8 }}>Only the owner can cancel.</span></>}</div></div>
  );
  return (
    <>
      <h2>Billing</h2>{coBar}{planBox}{roBox}{seatsBox}{payBox}{cancelBox}
      {modal === "upgrade" && <UpgradeDialog ws={ws} b={b} onClose={() => setModal(null)} />}
      {modal === "switch" && <SwitchDialog ws={ws} b={b} onClose={() => setModal(null)} onDone={() => { setModal(null); later(() => void reload()); }} />}
      {modal === "cancel" && <CancelDialog ws={ws} b={b} onClose={() => setModal(null)} onDone={() => { setModal(null); later(() => void reload()); }} />}
    </>
  );
}

// Upgrade (prototype upgradeModal step 1); "Continue to payment" opens Stripe Checkout (step 2 is Stripe's own page)
export function UpgradeDialog({ ws, b, onClose }: { ws: Pick<WorkspaceRef, "id" | "name">; b: Pick<Billing, "seats" | "prices">; onClose: () => void }) {
  const [iv, setIv] = useState<"month" | "year">("month");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const total = b.seats * b.prices[iv];
  const go = async () => {
    setBusy(true); setErr(null);
    try { goTo((await startCheckout(ws.id, iv)).url); } catch (e) { setErr(errText(e, "Couldn't open the payment page. Try again.")); setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={`Upgrade ${ws.name} to Pro`} className="narrow" label="Upgrade to Pro">
      <div className="stack" style={{ padding: "20px 22px 22px", gap: 16 }}>
        <div className="seg" role="radiogroup" aria-label="Billing period" style={{ alignSelf: "flex-start" }}><button type="button" role="radio" aria-checked={iv === "month"} className={iv === "month" ? "on" : ""} onClick={() => setIv("month")}>Monthly</button><button type="button" role="radio" aria-checked={iv === "year"} className={iv === "year" ? "on" : ""} onClick={() => setIv("year")}>Yearly · 2 months free</button></div>
        <div className="box stack" style={{ gap: 8 }}><div className="row"><span className="grow">{pl(b.seats, "person", "people")} × {iv === "year" ? `${money(b.prices.year)} per year` : `${money(b.prices.month)} per month`}</span><b>{money(total)}</b></div><div className="row t2 muted"><span className="grow">Guests and agents</span><span>Free</span></div><div className="row t2 muted"><span className="grow">Tax</span><span>Added in checkout</span></div><hr style={{ border: 0, borderTop: "1px solid var(--line)", margin: "4px 0" }} /><div className="row"><b className="grow">Due today, before tax</b><b>{money(total)}</b></div><span className="sample">Checkout adds tax from your billing address; add your company’s tax ID there and it shows on your invoices. Then {money(total)} plus tax every {iv === "year" ? "year" : "month"}. Seats update automatically when people join or leave. Cancel anytime.</span></div>
        <ul className="t2" style={{ margin: 0, paddingLeft: 18, color: "var(--sub)", lineHeight: 1.7 }}><li>Unlimited boards and cards</li><li>Files up to 250 MB each (Free: 10 MB)</li><li>All features, unlimited people and agents</li><li>Priority support</li></ul>
        {err && <p className="ferr" role="alert" style={{ margin: 0 }}>{err}</p>}
        <div className="row"><span className="end" /><button type="button" className="btn" onClick={onClose}>Not now</button><button type="button" className="btn pri" disabled={busy} aria-busy={busy || undefined} onClick={() => void go()}>Continue to payment</button></div>
      </div>
    </Dialog>
  );
}

// monthly ⇄ yearly (prototype billSwitchModal): yearly is now and charged today; monthly waits for the end of the paid year
function SwitchDialog({ ws, b, onClose, onDone }: { ws: WorkspaceRef; b: Billing; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const toYear = b.interval === "month";
  const [pv, setPv] = useState<SwitchPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (toYear) loadSwitchPreview(ws.id).then(setPv, (e: unknown) => setErr(errText(e, "Couldn't work out the price."))); }, [ws.id, toYear]);
  const end = b.currentPeriodEnd ?? new Date().toISOString();
  const go = async () => {
    setBusy(true); setErr(null);
    try { await switchInterval(ws.id, toYear ? "year" : "month"); toast(toYear ? "Switched to yearly billing" : `Switches to monthly on ${fdate(end)}`); onDone(); } catch (e) { setErr(errText(e, "Couldn't switch. Try again.")); setBusy(false); }
  };
  if (toYear) return (
    <Dialog open onClose={onClose} title="Switch to yearly billing?" className="narrow" label="Switch to yearly">
      <div className="stack" style={{ padding: "20px 22px 22px", gap: 14 }}>
        <p className="t2" style={{ margin: 0 }}>The switch happens now. Your new billing year starts today and renews on <b>{fdate(pv?.renews ?? Date.now() + 365 * 86400e3)}</b>.</p>
        {pv ? <div className="box stack billsum" style={{ gap: 8 }}><div className="row"><span className="grow">Yearly · {pl(pv.seats, "person", "people")} × {money(b.prices.year)}</span><span>{money(pv.yearly)}</span></div>
          <div className="row"><span className="grow">Credit for unused monthly time</span><span>−{money(pv.credit)}</span></div>{pv.tax > 0 && <div className="row"><span className="grow">Tax</span><span>{money(pv.tax)}</span></div>}<div className="row billdue"><b className="grow">Due today</b><b>{money(pv.due)}</b></div></div> : !err && <p className="t2 muted" style={{ margin: 0 }}>Working out the price…</p>}
        <p className="sample" style={{ margin: 0 }}>Charged to {pv?.card ? `${pv.card.brand} ending ${pv.card.last4}` : "your payment method"}. Yearly is 2 months free compared with monthly.</p>
        {err && <p className="ferr" role="alert" style={{ margin: 0 }}>{err}</p>}
        <div className="row"><span className="end" /><button type="button" className="btn" onClick={onClose}>Not now</button><button type="button" className="btn pri" disabled={busy || !pv} aria-busy={busy || undefined} onClick={() => void go()}>Pay {money(pv?.due ?? 0)} and switch</button></div>
      </div>
    </Dialog>
  );
  return (
    <Dialog open onClose={onClose} title="Switch to monthly billing?" className="narrow" label="Switch to monthly">
      <div className="stack" style={{ padding: "20px 22px 22px", gap: 14 }}>
        <p className="t2" style={{ margin: 0 }}>You keep yearly billing until <b>{fdate(end)}</b>, the end of the year you paid for. Then it switches to monthly.</p>
        <div className="box stack billsum" style={{ gap: 8 }}><div className="row"><span className="grow">From {fdate(end)} · {pl(b.seats, "person", "people")} × {money(b.prices.month)}</span><span>{money(b.seats * b.prices.month)} a month + tax</span></div><div className="row"><span className="grow">Due today</span><span>{money(0)}</span></div></div>
        <p className="sample" style={{ margin: 0 }}>There’s no refund for the rest of this year. You can undo this until {fdate(end)}.</p>
        {err && <p className="ferr" role="alert" style={{ margin: 0 }}>{err}</p>}
        <div className="row"><span className="end" /><button type="button" className="btn" onClick={onClose}>Keep yearly</button><button type="button" className="btn pri" disabled={busy} aria-busy={busy || undefined} onClick={() => void go()}>Switch on {fdate(end)}</button></div>
      </div>
    </Dialog>
  );
}

// Cancel Pro (prototype cancelModal), owner only: over 3 boards, the owner picks the 3 that stay editable
function CancelDialog({ ws, b, onClose, onDone }: { ws: WorkspaceRef; b: Billing; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const live = b.boards, over = live.length > b.freeBoards;
  const [sel, setSel] = useState<string[]>(() => live.slice(0, b.freeBoards).map((x) => x.id));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = b.currentPeriodEnd ?? new Date().toISOString();
  const go = async () => {
    setBusy(true); setErr(null);
    try { await cancelPro(ws.id, over ? sel : []); toast(`Pro ends ${fdate(end)}`); onDone(); } catch (e) { setErr(errText(e, "Couldn't cancel. Try again.")); setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title="Cancel Pro?" className="narrow" label="Cancel Pro">
      <div className="stack" style={{ padding: "20px 22px 22px", gap: 14 }}>
        <p className="t2" style={{ margin: 0 }}>Pro stays active until <b>{fdate(end)}</b>, and you won't be charged again. You can keep Pro any time before then.</p>
        <div className="box stack" style={{ gap: 6 }}><b className="t2">On Free</b><span className="t2 muted">Unlimited agents and cards, all features, {b.freeBoards} editable boards. Nothing is deleted.</span></div>
        {over && <div className="stack" style={{ gap: 6 }}><b className="t2">Pick the {b.freeBoards} boards that stay editable</b><span className="t2 muted">The other {live.length - b.freeBoards} become read-only. You can change this later.</span>
          {live.map((x) => { const on = sel.includes(x.id); return <label key={x.id} className="row" style={{ gap: 8, fontSize: 13.5 }}><input type="checkbox" checked={on} disabled={!on && sel.length >= b.freeBoards} onChange={() => setSel(on ? sel.filter((s) => s !== x.id) : [...sel, x.id])} /><span className="bsq" style={{ background: colorVar(x.color) }} />{x.name}</label>; })}</div>}
        {err && <p className="ferr" role="alert" style={{ margin: 0 }}>{err}</p>}
        <div className="row"><span className="end" /><button type="button" className="btn" onClick={onClose}>Keep Pro</button><button type="button" className="btn danger" disabled={busy || (over && sel.length !== b.freeBoards)} aria-busy={busy || undefined} onClick={() => void go()}>Cancel subscription</button></div>
      </div>
    </Dialog>
  );
}

// the banner at the top of the app for the owner and admins (prototype billingBanner): payment failed, Pro ending, boards read-only
export function BillingBanner({ ws, onSettings }: { ws: WorkspaceRef; onSettings: () => void }) {
  const toast = useToast();
  const { b, reload } = useBilling(ws, true);
  const [up, setUp] = useState(false);
  if (!b || b.exempt) return null;
  const ro = b.boards.filter((x) => x.readOnly).length;
  const portal = async () => { try { goTo((await openPortal(ws.id)).url); } catch (e) { toast(errText(e, "Couldn't open the payment page.")); } };
  if (b.plan === "pro" && b.status === "past_due") return <div className="bbwrap"><div className="bbanner warn" role="region" aria-label="Payment failed"><Icon n="info" size={16} /><span className="grow"><b>Payment failed.</b> Update the payment method by {fdate(b.graceEnd ?? Date.now())} or {ws.name} moves to the Free plan.</span><button type="button" className="btn sm" onClick={() => void portal()}>Update payment method</button></div></div>;
  if (b.plan === "pro" && b.status === "canceling") return <div className="bbwrap"><div className="bbanner" role="region" aria-label="Pro ending"><Icon n="info" size={16} /><span className="grow">Pro ends {fdate(b.currentPeriodEnd ?? Date.now())}. After that, {ws.name} moves to Free.</span><button type="button" className="btn sm" onClick={() => void resumePro(ws.id).then(() => { toast("Pro will renew as usual"); later(() => void reload()); }, (e: unknown) => toast(errText(e, "Couldn't keep Pro.")))}>Keep Pro</button></div></div>;
  if (b.plan === "free" && ro) return <div className="bbwrap"><div className="bbanner" role="region" aria-label="Read-only boards"><Icon n="lock" size={16} /><span className="grow">{pl(ro, "board")} {ro > 1 ? "are" : "is"} read-only on the Free plan (limit {b.freeBoards}).</span><button type="button" className="btn sm" onClick={onSettings}>Choose boards</button><button type="button" className="btn sm pri" onClick={() => setUp(true)}>Upgrade</button></div>
    {up && <UpgradeDialog ws={ws} b={b} onClose={() => setUp(false)} />}</div>;
  return null;
}

// at the Free board limit (prototype upgradeBox): the owner and admins get "You've used your 3 free boards" with the
// price plus tax, then See Pro opens the Upgrade dialog (§11k item 1); members ask them (a bell notice)
// pri: the read-only card's line shows Upgrade as the primary button (1.21.0)
export function UpgradeButton({ ws, pri }: { ws: Pick<WorkspaceRef, "id" | "role" | "name">; pri?: boolean }) {
  const toast = useToast();
  const [asked, setAsked] = useState(false);
  const [b, setB] = useState<Billing | null>(null);
  const [step, setStep] = useState<null | "prompt" | "upgrade">(null);
  if (isStaff(ws.role)) {
    const open = async () => { try { setB(await loadBilling(ws.id, true)); setStep("prompt"); } catch (e) { toast(errText(e, "Couldn't load billing.")); } };
    return <>
      <button type="button" className={`btn sm${pri ? " pri" : ""}`} onClick={() => void open()}>Upgrade</button>
      {b && <ConfirmDialog open={step === "prompt"} safe title={`You've used your ${b.freeBoards} free boards`} okLabel="See Pro" onCancel={() => setStep(null)} onOk={() => setStep("upgrade")}
        body={`Pro gives this workspace unlimited boards. Everything else stays the same. ${money(b.prices.month)} per person a month, or ${money(b.prices.year)} a year, plus tax. Guests and agents are free.`} />}
      {b && step === "upgrade" && <UpgradeDialog ws={ws} b={b} onClose={() => setStep(null)} />}
    </>;
  }
  const ask = async () => { try { await askToUpgrade(ws.id); setAsked(true); toast("Asked the owner and admins to upgrade"); } catch (e) { toast(errText(e, "Couldn't ask. Try again later.")); } };
  return <button type="button" className="btn sm" disabled={asked} onClick={() => void ask()}>Ask to upgrade</button>;
}

// the plan as the switcher and Settings › Workspace name it (prototype planLabel; SPEC §11k "Not billed")
export const planName = (p: "free" | "pro" | "exempt") => (p === "pro" ? "Pro" : p === "exempt" ? "Not billed" : "Free");

// " · adds 1 seat ($10 a month, prorated)" / " · frees 1 seat (prorated credit on the next invoice)" on Pro, else ""
export function useSeatNote(ws: WorkspaceRef, on: boolean) {
  const [b, setB] = useState<Billing | null>(null);
  useEffect(() => { if (on) loadBilling(ws.id, true).then(setB, () => setB(null)); }, [ws.id, on]);
  const pro = !!b && b.plan === "pro" && !b.exempt;
  const iv = b?.interval ?? "month";
  const note = (n: number) => !pro || !b ? "" : ` · ${n > 0 ? "adds" : "frees"} 1 seat (${n > 0 ? `${money(b.prices[iv])} a ${iv}, prorated` : "prorated credit on the next invoice"})`;
  // the price one more member or admin adds, for the invite form ("$10 a month")
  return Object.assign(note, { pro, price: pro && b ? `${money(b.prices[iv])} a ${iv}` : "" });
}
