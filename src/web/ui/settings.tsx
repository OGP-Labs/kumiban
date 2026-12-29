// SPDX-License-Identifier: FSL-1.1-MIT
// Settings dialog (SPEC §7 Settings modal, "Settings layout"; prototype settingsModal()): "Settings", a
// left menu (Account, Workspace, Members and roles, Webhooks, Audit log) and a pane of boxes. Guests see Account only;
// Webhooks and the Audit log are for the owner and admins. The server decides every permission; the UI
// only hides what can't work.
import { InlineLoad, LoadError, Pending } from "./loading.tsx";
import { SettingsSkeleton } from "./settings-skeletons.tsx";
import { useLive } from "../integration/live.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import { FREE_BOARDS } from "../../shared/boards.ts";
import { undoCopy } from "./lib/undo-copy.ts";
import { Link, useLocation, useNavigate } from "react-router";
import type { Invitation, Me, Member, Role, SlackChannelPage, SlackMapping, SlackSettings, Theme, WorkspaceRef } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { useSession } from "../integration/session.ts";
import { THEMES, applyTheme } from "./lib/theme.ts";
import { resetTips } from "./tips.tsx";
import { GoogleMark, Icon } from "./components/icons.tsx";
import { Avatar } from "./components/avatars.tsx";
import { undoToast, useToast } from "./components/toasts.tsx";
import { ConfirmDialog, Dialog } from "./components/dialogs.tsx";
import { EMAIL, Field, Form, PwField, Select, raw, useForm, val } from "./components/inputs.tsx";
import type { UndoRef } from "./components/toasts.tsx";
import { ThemeMini, setCurrentWs } from "./shell.tsx";
import { NotificationSettings } from "./notify-settings.tsx";
import { BillingTab, planName, useSeatNote } from "./billing.tsx";
import type { BillingBack } from "./billing.tsx";
import { DataPrivacy } from "./data-privacy.tsx";
import { ImportBox, RecentImports, TrelloKeyBox } from "./import.tsx";
import { ago } from "./activity.tsx";
import { browserZone, zoneList } from "../../shared/time-zone.ts";
import { EVENT_LABEL } from "../../shared/webhook-events.ts";
import type { ImportRow, TrelloKeyStatus } from "./import.tsx";
import { splitWsPath, wsBase, wsPath } from "../integration/ws-path.ts";
import { SlugField, useSlugCheck } from "./ws-slug-field.tsx";
import { useBoards } from "./boards.tsx";
import { boardHref } from "../integration/paths.ts";
import { useLoad } from "../integration/use-load.ts";
import { ROLES, can, isStaff } from "../../shared/access.ts";
import { changeEmail, changePassword, deleteAccount, loadDeletionBlockers, unlinkGoogle, updateMe } from "../integration/account.ts";
import { sendInvitation, loadMembers, removeMember, resendInvitation, revokeInvitation, transferOwnership, updateMember } from "../integration/members.ts";
import { forgotPassword, signOutOthers } from "../integration/auth.ts";
import { deleteWorkspace, updateWorkspace } from "../integration/workspace.ts";
import { undoRemoval } from "../integration/undo.ts";
import { loadImports } from "../integration/imports.ts";
import { createSlackMapping, createWebhook, deleteSlackMapping, deleteWebhook, disconnectGithub, disconnectSlack, loadAudit, loadGithub, loadGithubInstallUrl, loadGithubRepos, loadSlack, loadSlackChannels, loadSlackInstallUrl, loadWebhookDeliveries, loadWebhooks, resendWebhookDelivery, rotateWebhookSecret, testWebhook, updateSlackMapping, updateWebhook } from "../integration/settings.ts";
import { GOOGLE_LINK_URL, auditCsvUrl, onKumibanCom } from "../integration/urls.ts";
import { dateTime } from "../../shared/dates.ts";

export type Tab = "account" | "notifications" | "workspace" | "billing" | "members" | "webhooks" | "github" | "slack" | "audit";
// the prototype's workspace colours (COLORS + the near-black last swatch)
const COLORS = ["#3343B8", "#0F766E", "#B45309", "#7C3AED", "#BE123C", "#0369A1", "#4D7C0F", "#475569", "#111522"];
const ROLE_LABEL: Record<Role, string> = { owner: "Owner", admin: "Admin", member: "Member", guest: "Guest" };
// the role tooltips in Members and roles (prototype ROLES)
const ROLE_HINT: Record<Role, string> = {
  owner: "Full control, billing, can delete the workspace. One per workspace.",
  admin: "Manages members, agents and workspace settings. Sees all non-private boards.",
  member: "Works on every non-private board and private boards they are added to. Can connect their own agents.",
  guest: "Sees only the boards they are added to. Cannot connect agents or see workspace settings.",
};

interface Confirm { title: string; body: string; action: string; run: () => Promise<void> }

// githubRefused: back from GitHub with ?github=not_admin; the GitHub tab says so inline
// the title is "Settings"; the nav has two labelled groups: "Your account" (Account,
// Notifications), the same in every workspace, then the workspace (colour square and name) with what it sets
const MINE: Tab[] = ["account", "notifications"];
export function Settings({ ws, me, tab, billBack, onBillBack, onTab, onClose, onChanged, githubRefused }: { ws: WorkspaceRef; me: Me; tab: Tab; billBack?: BillingBack; onBillBack?: (b: BillingBack) => void; onTab: (t: Tab) => void; onClose: () => void; onChanged: () => Promise<unknown>; githubRefused?: boolean }) {
  const guest = ws.role === "guest", staff = isStaff(ws.role);
  const { config } = useSession();
  const tabs: [Tab, string][] = [["account", "Account"], ["notifications", "Notifications"], ...(guest ? [] : [["workspace", "Workspace"], ...(staff && me.config.billing ? [["billing", "Billing"]] : []), ["members", "Members and roles"], ...(staff ? [["webhooks", "Webhooks"], ["github", "GitHub"], ["slack", "Slack"], ["audit", "Audit log"]] : [])] as [Tab, string][])];
  const cur = tabs.some((t) => t[0] === tab) ? tab : "account";
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const btn = ([id, label]: [Tab, string]) => <button key={id} type="button" className={`nav${cur === id ? " active" : ""}`} id={`tab-${id}`} aria-controls={`panel-${id}`} aria-current={cur === id ? "page" : undefined} onClick={() => onTab(id)}>{label}</button>;
  const wsTabs = tabs.filter((t) => !MINE.includes(t[0]));
  // Notifications › "Change it under Time zone": the Account tab, at its Time zone box
  const toZone = () => { onTab("account"); setTimeout(() => document.getElementById("time-zone")?.scrollIntoView({ block: "center" }), 50); };
  return (
    <Dialog open onClose={onClose} title="Settings" className="setdlg">
      <div className="set">
        <nav aria-label="Settings sections">
          <div className="setgrp" id="sg-me">Your account</div>
          <div role="group" aria-labelledby="sg-me">{tabs.filter((t) => MINE.includes(t[0])).map(btn)}</div>
          {wsTabs.length > 0 && <><div className="setgrp" id="sg-ws"><span className="wsq" style={{ background: ws.color }} aria-hidden="true" /><span className="ell">{ws.name}</span></div>
            <div role="group" aria-labelledby="sg-ws">{wsTabs.map(btn)}</div></>}
        </nav>
        <div className="pane pscroll" key={cur} role="region" id={`panel-${cur}`} aria-labelledby={`tab-${cur}`}>
          {cur === "account" && <Account ws={ws} me={me} onChanged={onChanged} ask={setConfirm} />}
          {cur === "notifications" && <><h2>Notifications</h2><p className="t2 muted" style={{ margin: 0 }}>Yours, in every workspace you’re in. Everything shows in the bell; pick what also comes {config.push ? "as push, by email and on Slack" : "by email and Slack"}.</p>
            <NotificationSettings admin={me.workspaces.some((w) => isStaff(w.role))} ws={ws} me={me.user.id} zone={me.user.timeZone ?? browserZone() ?? "UTC"} onChanged={onChanged} onZone={toZone} onSlackTab={staff ? () => onTab("slack") : undefined} /></>}
          {cur === "workspace" && <WorkspaceTab ws={ws} me={me} onChanged={onChanged} ask={setConfirm} onClose={onClose} onBilling={() => onTab("billing")} />}
          {cur === "billing" && <BillingTab ws={ws} back={billBack} onBack={onBillBack} />}
          {cur === "members" && <Members ws={ws} me={me} ask={setConfirm} />}
          {cur === "webhooks" && <WebhooksSection ws={ws} />}
          {cur === "github" && <GitHubSection ws={ws} refused={!!githubRefused} ask={setConfirm} onClose={onClose} />}
          {cur === "slack" && <SlackSection ws={ws} ask={setConfirm} onNotifications={() => onTab("notifications")} />}
          {cur === "audit" && <AuditSection ws={ws} />}
        </div>
      </div>
      {confirm && <ConfirmBox c={confirm} onClose={() => setConfirm(null)} />}
    </Dialog>
  );
}

// every Settings confirm is the shared alert confirm (prototype confirmBox): bold title, one line, Cancel and the red action
function ConfirmBox({ c, onClose }: { c: Confirm; onClose: () => void }) {
  const f = useForm();
  return (
    <ConfirmDialog open title={c.title} body={c.body} okLabel={c.action} busy={f.busy} onCancel={onClose} onOk={() => void f.run({}, async () => { await c.run(); onClose(); })}>
      {f.errors.form && <div className="formerr" role="alert">{f.errors.form}</div>}
    </ConfirmDialog>
  );
}

// "Only the owner and admins can change this. You're a member." (prototype adminNote)
const AdminNote = ({ ws }: { ws: WorkspaceRef }) => isStaff(ws.role) ? null : <span className="chip c-n" style={{ alignSelf: "flex-start" }}>Only the owner and admins can change this. You’re a {ROLE_LABEL[ws.role].toLowerCase()}.</span>;

// Account (prototype settingsModal 'account' + accountExtra()): name, job title and theme on top; then boxes for Email,
// Tips, Password, Sign-in methods and Delete account (Notifications is its own tab)
function Account({ ws, me, onChanged, ask }: { ws: WorkspaceRef; me: Me; onChanged: () => Promise<unknown>; ask: (c: Confirm) => void }) {
  const toast = useToast();
  const { config } = useSession();
  const nameF = useForm(), emailF = useForm(), pwF = useForm();
  const [show, setShow] = useState(false);
  const u = me.user;
  // prototype acctName: one form, Name and Job title, one Save. The job title is kept per
  // workspace (workspace_members.title); agents read it in `hello` to match a question to the right person (§5.1)
  const saveName = () => {
    const el = nameF.ref.current, name = val(el, "name"), title = val(el, "title");
    void nameF.run({ name: !name && "Enter your name.", title: title.length > 60 && "Keep it under 60 characters." }, async () => {
      if (name !== u.name) await updateMe({ name });
      if (title !== (ws.title ?? "")) await updateMember(ws.id, u.id, { title: title || null });
      await onChanged(); toast("Saved");
    }, ["name", "title"]);
  };
  const saveEmail = () => {
    const el = emailF.ref.current, email = val(el, "email"), password = raw(el, "password");
    void emailF.run({ email: !EMAIL.test(email) && "Enter a valid email address.", password: u.hasPassword && !password && "Enter your password." }, async () => {
      const r = await changeEmail<{ pending: boolean }>({ email, ...(u.hasPassword ? { password } : {}) });
      await onChanged(); el?.reset();
      toast(r.pending ? `We sent a link to ${email}. Your email changes when you open it.` : `Email changed. We sent a verification link to ${email}.`);
    }, ["email", "password"]);
  };
  const savePw = () => {
    const el = pwF.ref.current, current = raw(el, "current"), password = raw(el, "password"), confirm = raw(el, "confirm");
    void pwF.run({ current: !current && "Enter your current password.", password: password.length < 8 && "Use at least 8 characters.", confirm: password.length >= 8 && password !== confirm && "Passwords don't match." }, async () => {
      await changePassword({ current, password });
      await onChanged(); el?.reset(); toast("Password updated. Other devices are signed out.");
    }, ["current", "password", "confirm"]);
  };
  // prototype pwReset: "Forgot it?" and, without a password, "Set a password" email a reset link (the /forgot flow)
  const [resetBusy, setResetBusy] = useState(false);
  const sendReset = async () => {
    setResetBusy(true);
    try { await forgotPassword({ email: u.email }); toast(`Reset link sent to ${u.email}`); }
    catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't send the link. Try again."); }
    finally { setResetBusy(false); }
  };
  const setTheme = async (t: Theme) => { applyTheme(t); await updateMe({ theme: t }); await onChanged(); };
  // v1.3.0: the person's one time zone: agents write times for them in it, and active hours and the times in
  // emails and Slack use it. Defaults to the browser's.
  // A pick here also marks the browser's zone as sent, so the load-time sync (app.tsx) doesn't undo it.
  const zone = u.timeZone ?? browserZone() ?? "UTC";
  const setZone = async (z: string) => {
    try { await updateMe({ timeZone: z }); } catch { toast("Couldn't save the time zone."); return; }
    try { const b = browserZone(); if (b) localStorage.setItem("kb-tz-sent", b); } catch { /* private mode */ }
    await onChanged(); toast(`Time zone set to ${z}`);
  };
  const tips = u.tipsDismissed.length;
  return (<>
    <h2 id="s-prof">Account</h2>
    <Form form={nameF} onSubmit={saveName} prefix="nm" className="stack acctname" key={ws.id}>
      <div className="fgrid">
        <Field name="name" label="Name" defaultValue={u.name} autoComplete="name" />
        <Field name="title" label={<>Job title <span className="sample">(optional)</span></>} defaultValue={ws.title ?? ""} placeholder="Product manager, Designer, Developer…" maxLength={60} autoComplete="organization-title" note={<>Job title is per workspace: in {ws.name}, agents use it to pick who to ask.</>} />
      </div>
      <div><button className="btn pri sm" disabled={nameF.busy}>Save</button></div>
    </Form>
    <section className="box" aria-labelledby="s-email"><div><h3 className="bt" id="s-email">Email</h3><div className="t2 muted">{u.email}</div></div>
      <Form form={emailF} onSubmit={saveEmail} prefix="em" className="stack">
        <div className="fgrid">
          <Field name="email" label="New email" type="email" autoComplete="email" />
          {u.hasPassword && <PwField name="password" label="Your password" auto="current-password" show={show} setShow={setShow} />}
        </div>
        <div className="row wrap" style={{ gap: "var(--s-sm)" }}><button className="btn sm" disabled={emailF.busy}>Change email</button><span className="t1 muted">We’ll send a link to confirm the new address. Until then, the old one keeps working.</span></div>
      </Form>
    </section>
    <div className="stack" id="time-zone" style={{ gap: "var(--s-sm)" }}>
      <span className="flabel" aria-hidden="true">Time zone</span>
      <Select label="Time zone" value={zone} onChange={(v) => void setZone(v)} options={zoneList(zone).map((z) => ({ value: z, label: z }))} />
      <span className="t1 muted">Agents write times for you in this zone, and your active hours and the times in emails and Slack use it. Set from your browser; change it here if it's wrong.</span>
    </div>
    <div className="stack" style={{ gap: "var(--s-sm)" }}>
      <span className="flabel" id="s-theme">Theme</span>
      <div className="thgrid" role="radiogroup" aria-labelledby="s-theme">{THEMES.map((t) => <button key={t.id} type="button" role="radio" aria-checked={u.theme === t.id} className={`thsw${u.theme === t.id ? " on" : ""}`} onClick={() => void setTheme(t.id)}><ThemeMini t={t.id} /><b>{t.label}</b><span>{t.hint}</span></button>)}</div>
      <span className="t1 muted">Saved to your account, so it follows you to other devices.</span>
    </div>
    <section className="box rowbox" aria-labelledby="s-tips"><div className="grow"><h3 className="bt" id="s-tips">Tips</h3>
      <div className="t2 muted">{tips ? `You’ve closed ${tips} tip${tips === 1 ? "" : "s"}. Show them again on Decisions, Chat, decision chips and the board header.` : "Short tips show once on Decisions, Chat, decision chips and the board header. You haven’t closed any yet."}</div></div>
      <button type="button" className="btn sm" disabled={!tips} onClick={() => void resetTips().then(async () => { await onChanged(); toast("Tips will show again."); }, () => toast("Couldn't reset the tips."))}>Show tips again</button>
    </section>
    <section className="box" aria-labelledby="s-pw"><h3 className="bt" id="s-pw">Password</h3>
      {u.hasPassword ? (
        <Form form={pwF} onSubmit={savePw} prefix="pw" className="grid2">
          <PwField name="current" label="Current password" auto="current-password" show={show} setShow={setShow} /><span />
          <PwField name="password" label="New password" auto="new-password" show={show} setShow={setShow} />
          <Field name="confirm" label="Confirm new password" type={show ? "text" : "password"} autoComplete="new-password" />
          <div className="full row"><button className="btn" disabled={pwF.busy}>Change password</button><button type="button" className="lnk2" disabled={resetBusy} onClick={() => void sendReset()}>Forgot it? Email me a reset link</button></div>
        </Form>
      ) : (<>
        <span className="t2 muted">You sign in with Google. Add a password to also sign in with your email.</span>
        <div><button type="button" className="btn" disabled={resetBusy} onClick={() => void sendReset()}>Set a password</button></div>
      </>)}
    </section>
    <section className="box" aria-labelledby="s-signin" style={{ gap: "var(--s-sm)" }}><h3 className="bt" id="s-signin">Sign-in methods</h3>
      {config.google && <div className="row"><span className="grow t2 gsign"><GoogleMark /> Google{u.hasGoogle ? <span className="t1 muted"> · connected</span> : null}</span>
        {u.hasGoogle
          ? <button type="button" className="btn sm" disabled={!u.hasPassword} title={u.hasPassword ? undefined : "Add a password first"} onClick={() => ask({ title: "Disconnect Google?", body: "You'll sign in with your email and password.", action: "Disconnect", run: async () => { await unlinkGoogle(); await onChanged(); toast("Google disconnected"); } })}>Disconnect</button>
          : <a className="btn sm" href={GOOGLE_LINK_URL}>Connect</a>}</div>}
      {config.google && u.hasGoogle && !u.hasPassword && <span className="t1 muted">Google is the only way you sign in. Set a password above to disconnect it.</span>}
      <div className="row"><span className="grow t2">Other devices</span>
        <button type="button" className="btn sm" onClick={() => ask({ title: "Sign out everywhere else?", body: "Every other browser and device signed in to your account is signed out. You stay signed in here.", action: "Sign out everywhere else", run: async () => { await signOutOthers(); toast("Signed out of all other devices"); } })}>Sign out everywhere else</button></div>
    </section>
    <DeleteAccount me={me} />
  </>);
}

// Delete account (SPEC §7 Settings modal › Account): blocked while you own a workspace with other people in it
function DeleteAccount({ me }: { me: Me }) {
  const { setMe } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const u = me.user;
  const { data: blocked, failed: blockedFailed, reload: reloadBlocked } = useLoad(() => loadDeletionBlockers<{ blockedBy: { id: string; name: string }[] }>().then((r) => r.blockedBy), []);
  const [open, setOpen] = useState(false);
  const [show, setShow] = useState(false);
  const f = useForm();
  const submit = () => {
    const el = f.ref.current, password = raw(el, "password"), confirm = val(el, "confirm");
    void f.run(u.hasPassword ? { password: !password && "Enter your password." } : { confirm: confirm.toLowerCase() !== u.email && "Type your email exactly to confirm." }, async () => {
      await deleteAccount(u.hasPassword ? { password } : { confirm });
      setOpen(false); setMe(null); nav("/signin", { replace: true }); toast("Your account was deleted");
    }, [u.hasPassword ? "password" : "confirm"]);
  };
  const names = (blocked ?? []).map((w) => w.name).join(" and ");
  return (
    <section className="box danger" aria-labelledby="s-delacc" style={{ gap: "var(--s-sm)" }}><h3 className="bt" id="s-delacc">Delete account</h3>
      <span className="t2 muted">Removes you from every workspace and deletes your agents and their tokens. Cards and comments you wrote stay, shown as “Deleted user”.</span>
      {!!blocked?.length && <span className="t2" role="status" style={{ color: "var(--bad-ink)" }}>You own {names}. Make someone else the owner (Members and roles) or delete {blocked.length > 1 ? "those workspaces" : "that workspace"} first.</span>}
      {blockedFailed && <LoadError kind="settings" onRetry={() => void reloadBlocked()} />}
      <div><button type="button" className="btn danger" disabled={blocked === null || !!blocked.length} onClick={() => setOpen(true)}><Icon n="trash" size={16} />Delete my account</button></div>
      {open && (
        <ConfirmDialog open title="Delete your account?" body="You are removed from every workspace and your agents and their tokens are deleted. This cannot be undone." okLabel="Delete account" busy={f.busy} onCancel={() => setOpen(false)} onOk={submit}>
          <Form form={f} onSubmit={submit} prefix="da">
            {u.hasPassword
              ? <PwField name="password" label="Your password" auto="current-password" show={show} setShow={setShow} data-autofocus />
              : <Field name="confirm" label={<>Type <b>{u.email}</b> to confirm</>} autoComplete="off" data-autofocus />}
          </Form>
        </ConfirmDialog>
      )}
    </section>
  );
}

// Workspace (prototype settingsModal 'workspace'): name and colour, Layout, Import, Data and privacy, Leave, Danger zone.
// With billing off (BILLING_ENABLED=false) there is no plan box (SPEC §6b "self-hosted").
// Settings › Workspace › Short name (1.3.0): owner and admins; old links keep working after a change
// others see it disabled; Save and Cancel show only once it changed
function ShortName({ ws, onChanged, disabled }: { ws: WorkspaceRef; onChanged: () => Promise<unknown>; disabled?: boolean }) {
  const toast = useToast();
  const nav = useNavigate();
  const loc = useLocation();
  const [v, setV] = useState(ws.slug);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | undefined>();
  useEffect(() => { setV(ws.slug); }, [ws.slug]);
  const check = useSlugCheck(v, ws.id, v === ws.slug);
  const save = async () => {
    if (v === ws.slug) return;
    setBusy(true); setErr(undefined);
    try {
      await updateWorkspace(ws.id, { slug: v });
      // the address names the workspace: move it to the new short name, same page
      const rest = splitWsPath(loc.pathname)?.rest ?? "";
      await onChanged();
      nav(`${wsPath(rest, v)}${loc.search}${loc.hash}`, { replace: true });
      toast(`Links now use ${location.host}/w/${v}. Old links still work.`);
    } catch (e) { setErr(e instanceof ApiErr ? e.message : "Couldn't save the short name."); } finally { setBusy(false); }
  };
  // prototype item 13: under Name, no box; the note under the field; small Save and Cancel once it changed
  return (
    <form className="stack" style={{ gap: "var(--s-xs)", maxWidth: 440 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <SlugField id="ws-slug" value={v} onChange={(x) => { setV(x); setErr(undefined); }} check={check} err={err} disabled={disabled} note={`Old links keep working after you change it. Short names are unique across ${location.host}.`} />
      {!disabled && v !== ws.slug && <div className="row" style={{ gap: "var(--s-sm)" }}>
        <button className="btn sm pri" aria-label="Save short name" disabled={busy || (check !== null && !check.ok)}>Save</button>
        <button type="button" className="btn sm ghost" disabled={busy} onClick={() => { setV(ws.slug); setErr(undefined); }}>Cancel</button>
      </div>}
    </form>
  );
}

function WorkspaceTab({ ws, me, onChanged, ask, onClose, onBilling }: { ws: WorkspaceRef; me: Me; onChanged: () => Promise<unknown>; ask: (c: Confirm) => void; onClose: () => void; onBilling: () => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const f = useForm();
  const staff = isStaff(ws.role);
  // the plan box's board count comes with the session: refresh it once when the tab opens
  const fresh = useRef(onChanged);
  useEffect(() => { if (me.config.billing) void fresh.current(); }, [ws.id, me.config.billing]);
  const [color, setColor] = useState(ws.color);
  useEffect(() => { setColor(ws.color); }, [ws.color]);
  // prototype settings Workspace: no Save button; the name saves when it changes (blur or Enter), a colour when picked
  const saveName = () => {
    const name = val(f.ref.current, "name");
    if (name === ws.name || f.busy) return;
    void f.run({ name: !name && "Name your workspace." }, async () => { await updateWorkspace(ws.id, { name }); await onChanged(); toast("Workspace saved"); }, ["name"]);
  };
  const pickColor = (c: string) => {
    if (c === color) return;
    setColor(c);
    void updateWorkspace(ws.id, { color: c }).then(onChanged, (e: unknown) => { setColor(ws.color); toast(e instanceof ApiErr ? e.message : "Couldn't save the colour."); });
  };
  const gone = async (msg: string) => {
    const other = me.workspaces.find((w) => w.id !== ws.id);
    if (other) setCurrentWs(other.id);
    onClose(); toast(msg);
    const m = (await onChanged()) as Me | null;
    nav(m && m.workspaces.length ? "/app" : "/welcome", { replace: true });
  };
  const only = me.workspaces.length < 2;
  return (<>
    <h2 id="w-gen">Workspace</h2>
    <AdminNote ws={ws} />
    {/* prototype settings Workspace: the plan box (billing on); Manage billing for the owner and admins */}
    {me.config.billing && ws.plan && <div className="box row wrap" style={{ gap: "var(--s-lg)" }}><div className="grow"><b className="t2">{planName(ws.plan)} plan</b>
      <div className="t2 muted">{ws.plan !== "free" ? "Unlimited boards, cards and agents" : `${ws.planBoards !== undefined ? `${ws.planBoards} of ${FREE_BOARDS} boards · ` : ""}unlimited cards and agents · files up to 10 MB each`}</div></div>
      {staff && <button type="button" className="btn" onClick={onBilling}>Manage billing</button>}</div>}
    <Form form={f} onSubmit={saveName} prefix="ws" className="stack">
      <div style={{ maxWidth: 360 }}><Field name="name" label="Name" defaultValue={ws.name} maxLength={60} disabled={!staff} onBlur={saveName} /></div>
    </Form>
    <ShortName ws={ws} onChanged={onChanged} disabled={!staff} />
    <div><span className="flabel" id="w-col">Colour</span><div className="swrow" role="group" aria-labelledby="w-col">{COLORS.map((c) => <button key={c} type="button" className="sw" style={{ background: c }} aria-pressed={c.toLowerCase() === color.toLowerCase()} aria-label={`Colour ${c}`} disabled={!staff} onClick={() => pickColor(c)} />)}</div></div>
    {(
      <section className="box" aria-labelledby="w-lay" style={{ gap: "var(--s-lg)" }}><div><h3 className="bt" id="w-lay">Layout</h3><div className="t2 muted">For teams that use Kumiban mainly for decisions.</div></div>
        {/* always shown, as the prototype draws it, also while boards are off */}
        <div className="f"><span aria-hidden="true">Open the workspace on</span>
          <div className="seg wseg" role="radiogroup" aria-label="Open the workspace on">{([["home", "Home"], ["decisions", "Decisions"]] as const).map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={(ws.startPage ?? "home") === v} className={(ws.startPage ?? "home") === v ? "on" : ""} disabled={!staff} onClick={() => void updateWorkspace(ws.id, { startPage: v }).then(onChanged, () => toast("Couldn't save the layout."))}>{l}</button>)}</div></div>
        <label className="row" style={{ gap: "var(--s-md)", alignItems: "flex-start" }}><input type="checkbox" role="switch" checked={!ws.decisionsOnly} disabled={!staff} style={{ marginTop: 3, accentColor: "var(--acc)" }} onChange={(e) => void updateWorkspace(ws.id, { decisionsOnly: !e.target.checked }).then(onChanged, () => toast("Couldn't save the layout."))} />
          <span><b className="t2">Show boards and cards</b><span className="t2 muted" style={{ display: "block" }}>On: the full board. Off: everyone sees only Decisions, Chat and Agents. Nothing is deleted, decisions keep their board, and you can turn it back on any time.</span></span></label>
      </section>
    )}
    <ImportSection ws={ws} onClose={onClose} disabled={!staff} ask={ask} />
    <DataPrivacy ws={ws} onChanged={onChanged} />
    {ws.role !== "owner" && (
      <section className="box" aria-labelledby="w-leave" style={{ gap: "var(--s-sm)" }}><h3 className="bt" id="w-leave">Leave workspace</h3>
        <span className="t2 muted">You lose access to its boards. Your agents here are removed.</span>
        <div><button type="button" className="btn" disabled={only} onClick={() => ask({ title: `Leave ${ws.name}?`, body: "You lose access to its boards and your agents in it are removed. Someone will need to invite you again to come back.", action: "Leave workspace", run: async () => { await removeMember(ws.id, me.user.id); await gone(`You left ${ws.name}`); } })}>Leave {ws.name}</button>{only && <span className="t1 muted" style={{ marginLeft: "var(--s-sm)" }}>You need at least one workspace.</span>}</div>
      </section>
    )}
    <section className="box danger" aria-labelledby="w-del" style={{ gap: "var(--s-sm)" }}><h3 className="bt" id="w-del">Danger zone</h3>
      <span className="t2 muted">{only ? "You need at least one workspace. Create another before deleting this one." : "Deleting removes every board, card, decision and agent connection in this workspace."}</span>
      <div><button type="button" className="btn danger" disabled={ws.role !== "owner" || only} onClick={() => ask({ title: `Delete ${ws.name}?`, body: "Every board, card, decision, message and agent connection in it is deleted for everyone.", action: "Delete workspace", run: async () => { await deleteWorkspace(ws.id, { confirm: ws.name }); await gone(`${ws.name} was deleted`); } })}><Icon n="trash" size={16} />Delete workspace</button>{ws.role !== "owner" && <span className="t1 muted" style={{ marginLeft: "var(--s-sm)" }}>Only the owner can delete it.</span>}</div>
    </section>
  </>);
}

// prototype Members › invite a guest: the boards grouped "Workspace boards" / "Private boards"
const guestBoardOpts = (bs: { id: string; name: string; visibility: "workspace" | "private" }[]) => [
  ...bs.filter((b) => b.visibility !== "private").map((b) => ({ value: b.id, label: b.name, group: "Workspace boards" })),
  ...bs.filter((b) => b.visibility === "private").map((b) => ({ value: b.id, label: b.name, group: "Private boards" })),
];

// Members and roles (prototype settingsModal 'members'): one table of people and pending invites (Person, Role,
// actions), then "Invite someone". Members (not staff) see their own guest invites in "Invites you sent".
function Members({ ws, me, ask }: { ws: WorkspaceRef; me: Me; ask: (c: Confirm) => void }) {
  const toast = useToast();
  const f = useForm();
  const [data, setData] = useState<{ members: Member[]; invitations: Invitation[] } | null>(null);
  const [newRole, setNewRole] = useState<"member" | "admin" | "guest">("member");
  const [guestBoard, setGuestBoard] = useState("");
  const { boards } = useBoards();
  const staff = isStaff(ws.role);
  const seatNote = useSeatNote(ws, staff && me.config.billing); // 1.19.0: on Pro, what a change does to the bill (prototype seatNote)
  const load = useCallback(() => loadMembers<{ members: Member[]; invitations: Invitation[] }>(ws.id).then(setData), [ws.id]);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, msg: string) => { try { await fn(); toast(msg); await load(); } catch (e) { toast(e instanceof ApiErr ? e.message : "That didn't work."); } };
  const invite = () => {
    const email = val(f.ref.current, "email");
    void f.run({ email: !EMAIL.test(email) && "Enter a valid email address.", board: newRole === "guest" && !guestBoard && "Pick the board to share with this guest." }, async () => {
      const r = await sendInvitation<{ emailSent?: boolean }>(ws.id, { email, role: newRole, ...(newRole === "guest" ? { boardId: guestBoard } : {}) });
      f.ref.current?.reset();
      // the invite stands even when its email failed: say so, and Resend on its row sends it again
      // a guest's invite names the board
      const gb = newRole === "guest" ? (boards ?? []).find((b) => b.id === guestBoard)?.name : null;
      toast(r.emailSent === false ? `Invited ${email}, but the email couldn't be sent. Use Resend to try again.` : gb ? `Invited ${email} to ${gb}.` : `Invite sent to ${email}${seatNote.pro ? " · adds 1 seat when they join" : ""}`);
      await load();
    }, ["email", "board"]);
  };
  const revoke = (i: Invitation) => void revokeInvitation<{ undo?: UndoRef }>(ws.id, i.id).then((r) => { undoToast(toast, undoCopy.invite(i.email), r.undo, load, `The invite to ${i.email} works again`); return load(); }, (e: unknown) => toast(e instanceof ApiErr ? e.message : "That didn't work."));
  const resend = (i: Invitation) => void act(() => resendInvitation(ws.id, i.id), `Invite sent again to ${i.email}`);
  const left = (i: Invitation) => Math.max(0, Math.ceil((new Date(i.expiresAt).getTime() - Date.now()) / 864e5));
  // the roles the viewer can set for a person: the server's rule (SPEC §3.1), never your own
  const roleChoices = (m: Member): Role[] => m.id === me.user.id ? [] : ROLES.filter((r) => can(ws.role, "changeRole", { targetRole: m.role, newRole: r }));
  if (!data) return (<><h2>Members and roles</h2><SettingsSkeleton shape="table" what="members" /></>);
  return (<>
    <h2 id="m-list">Members and roles · {data.members.length}</h2>
    <AdminNote ws={ws} />
    <div className="box flush tblwrap"><table className="tbl" aria-labelledby="m-list">
      <thead><tr><th>Person</th><th>Role</th><th><span className="sr">Actions</span></th></tr></thead>
      <tbody>
        {data.members.map((m) => {
          const choices = roleChoices(m);
          return (
            <tr key={m.id}>
              <td><div className="who"><Avatar u={m} /><div style={{ minWidth: 0 }}><b>{m.name}</b>{m.id === me.user.id && <> <span className="chip c-n">You</span></>}<div className="t1 muted">{[m.title, m.email].filter(Boolean).join(" · ")}</div></div></div></td>
              <td title={ROLE_HINT[m.role]}>{m.role === "owner" ? <span className="chip c-ag">Owner</span>
                : <Select small label={`Role of ${m.name}`} disabled={!choices.length} value={m.role} options={[m.role, ...choices.filter((r) => r !== m.role)].map((r) => ({ value: r, label: ROLE_LABEL[r] }))}
                  onChange={(r) => { if (r !== m.role) void act(() => updateMember(ws.id, m.id, { role: r }), `${m.name} is now ${ROLE_LABEL[r].toLowerCase()}${(m.role === "guest") !== (r === "guest") ? seatNote(r === "guest" ? -1 : 1) : ""}`); }} />}</td>
              <td className="acts">
                {can(ws.role, "transferOwnership") && m.id !== me.user.id && m.role !== "guest" && (
                  <button type="button" className="btn sm ghost" onClick={() => ask({ title: `Make ${m.name} the owner?`, body: `${m.name} gets full control, including billing and deleting the workspace. You become an admin.`, action: "Transfer ownership", run: async () => { await transferOwnership(ws.id, { userId: m.id }); toast(`${m.name} is now the owner`); window.location.reload(); } })}>Make owner</button>
                )}
                {choices.length > 0 && (
                  <button type="button" className="btn sm ghost danger" onClick={() => ask({ title: `Remove ${m.name}?`, body: `${m.name} loses access to ${ws.name} and its boards.${m.role !== "guest" && seatNote.pro ? " That frees 1 seat: a prorated credit on the next invoice." : ""}`, action: "Remove", run: async () => {
                    const r = await removeMember<{ undo?: { id: string } }>(ws.id, m.id);
                    const undo = r.undo;
                    // Undo (7 s) brings back their role, boards and cards; their agents come back paused (src/server/removals.ts)
                    toast(undoCopy.memberRemoved(m.name, ws.name), undo ? { label: "Undo", run: () => void undoRemoval(undo.id).then(() => { toast(`${m.name} is back`); return load(); }, () => toast("Couldn't undo.")) } : undefined);
                    await load();
                  } })}>Remove</button>
                )}
              </td>
            </tr>
          );
        })}
        {staff && data.invitations.map((i) => (
          <tr key={i.id}>
            <td><div className="who"><span className="av" style={{ background: "var(--sunk)", color: "var(--sub)" }} aria-hidden="true"><Icon n="mail" size={13} /></span><div style={{ minWidth: 0 }}><b>{i.email}</b> <span className="chip c-n" title={i.role === "guest" ? "Hasn't joined yet." : "Hasn't joined yet. Not billed until they do."}>Invited</span><div className="t1 muted">{left(i) ? `Expires in ${left(i)} day${left(i) === 1 ? "" : "s"}` : "Expired"}</div></div></div></td>
            <td><span className="chip c-n">{ROLE_LABEL[i.role]}</span></td>
            <td className="acts"><button type="button" className="btn sm ghost" onClick={() => resend(i)}>{left(i) ? "Resend" : "Send again"}</button><button type="button" className="btn sm ghost danger" onClick={() => revoke(i)}>Revoke</button></td>
          </tr>
        ))}
      </tbody>
    </table></div>
    {!staff && data.invitations.length > 0 && (
      <section className="box" aria-labelledby="m-mine" style={{ gap: "var(--s-sm)" }}><h3 className="bt" id="m-mine">Invites you sent · {data.invitations.length}</h3>
        <span className="t1 muted">Guests you invited to a board who haven’t joined yet. Invites expire after 7 days.</span>
        {data.invitations.map((i) => (
          <div key={i.id} className="invrow"><span className="av" style={{ width: 30, height: 30, background: "var(--sunk)", color: "var(--sub)" }} aria-hidden="true"><Icon n="mail" size={14} /></span>
            <span className="grow" style={{ minWidth: 0 }}><b className="t2">{i.email}</b><span className="t1 muted" style={{ display: "block" }}>{ROLE_LABEL[i.role]} · {left(i) ? `expires in ${left(i)} day${left(i) === 1 ? "" : "s"}` : "expired"}</span></span>
            <button type="button" className="btn sm ghost" onClick={() => resend(i)}>{left(i) ? "Resend" : "Send again"}</button><button type="button" className="btn sm ghost danger" onClick={() => revoke(i)}>Cancel</button></div>
        ))}
      </section>
    )}
    {staff && (
      <section className="box" aria-labelledby="m-inv">
        <Form form={f} onSubmit={invite} prefix="mi" className="invform">
          <h3 className="bt" id="m-inv">Invite someone</h3>
          <span className="t1 muted full">{newRole === "guest" ? "They get an email to join. A guest sees only the board you pick." : "They get an email to join. To bring in a guest, use Share on the board instead: guests only see the boards they’re added to."}</span>
          <Field name="email" label="Email" type="email" placeholder="name@company.com" />
          <div className="f"><span aria-hidden="true">Role</span><Select label="Role" value={newRole} onChange={setNewRole} options={[{ value: "member" as const, label: "Member" }, ...(can(ws.role, "inviteMembers", { newRole: "admin" }) ? [{ value: "admin" as const, label: "Admin" }] : []), { value: "guest" as const, label: "Guest" }]} /></div>
          {newRole === "guest" && <div className="f full"><span aria-hidden="true">Board</span><Select label="Board" value={guestBoard} onChange={setGuestBoard} options={[{ value: "", label: "Pick a board" }, ...guestBoardOpts(boards ?? [])]} />{f.errors.board && <span className="ferr" role="alert">{f.errors.board}</span>}<span className="t1 muted">Guests see only the boards they’re added to. Add more later from each board’s Share.</span></div>}
          {seatNote.pro && <span className="sample full">On Pro, each new member or admin adds {seatNote.price} (prorated on the next invoice). Guests are free.</span>}
          <button className="btn pri invbtn" disabled={f.busy}>Send invite</button>
        </Form>
      </section>
    )}
  </>);
}

// Settings › Workspace › Import (owner and admins; prototype impSection()): the way into the import dialog and the
// last 5 imports
// members see it disabled, as drawn, without the list (imports are the owner's and admins')
// 1.17.0: then the workspace's Trello API key (owners and admins; members don't see it)
function ImportSection({ ws, onClose, disabled, ask }: { ws: WorkspaceRef; onClose: () => void; disabled?: boolean; ask: (c: Confirm) => void }) {
  const imports = useLoad(disabled ? null : () => loadImports<{ imports: ImportRow[]; trelloKey: TrelloKeyStatus }>(ws.id), [ws.id, disabled]);
  const load = useCallback(() => void imports.reload(), [imports.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);
  const [key, setKey] = useState<TrelloKeyStatus | null>(null);
  const status = key ?? imports.data?.trelloKey ?? null;
  return (
    <ImportBox button={disabled ? <button type="button" className="btn sm" disabled><Icon n="trello" size={15} />Import from Trello</button> : <Link className="btn sm" to={`${wsBase()}/import`} onClick={onClose}><Icon n="trello" size={15} />Import from Trello</Link>}>
      {!disabled && <RecentImports rows={imports.data?.imports ?? null} onChange={load} failed={imports.failed} />}
      {!disabled && status && <TrelloKeyBox ws={ws} status={status} onChange={setKey} ask={ask} />}
    </ImportBox>
  );
}

// Settings › Audit log (owner and admins; prototype setAudit()): filters, Export CSV, rows with the actor's
// avatar (the Kumiban gear for the system), "<actor> <what happened>", a category chip and the full date. Plain text only.
interface AuditEntry { id: string; action: string; category: string; actorType: string; createdAt: string; ip: string | null; actor: { id: string; name: string } | null; board: { id: string | null; name: string | null; hidden: boolean } | null; agent: string | null; person: string | null; target: string | null }
const AUDIT_VERB: Record<string, string> = {
  setup: "set up Kumiban", workspace_created: "created the workspace", workspace_updated: "changed workspace settings", workspace_slug_changed: "changed the workspace short name", workspace_exported: "exported the workspace", workspace_deleted: "deleted the workspace",
  invited: "invited", invite_revoked: "cancelled the invite for", invite_accepted: "joined from an invite", role_changed: "changed the role of", member_removed: "removed", member_left: "left the workspace", ownership_transferred: "transferred ownership to",
  board_deleted: "deleted the board", board_restored: "restored the board", board_visibility_changed: "changed who can see the board", board_member_added: "added someone to the board", board_member_removed: "removed someone from the board", board_repo_linked: "linked a repository to the board", board_repo_unlinked: "unlinked the repository from the board",
  "agent_token.created": "created a token for the agent", "agent_token.rotated": "rotated the token of", "agent_token.revoked": "disconnected", "agent.removed": "removed an agent", "agent.paused": "paused", "agent.resumed": "resumed", "agent.updated": "changed the settings of", "agent.connected": "connected the agent", "agent.reconnected": "reconnected the agent", "agent.signin_revoked": "revoked the sign-in of",
  import_started: "started an import",
  "webhook.created": "added a webhook", "webhook.updated": "changed a webhook", "webhook.rotated": "rotated a webhook secret", "webhook.removed": "removed a webhook", "webhook.disabled": "turned off the webhook", github_connected: "connected GitHub", github_disconnected: "disconnected GitHub",
  trello_key_added: "added a Trello API key", trello_key_changed: "changed the Trello API key", trello_key_removed: "removed the Trello API key",
  slack_workspace_connected: "connected Slack", slack_workspace_disconnected: "disconnected Slack", slack_channel_added: "added a Slack channel", slack_channel_updated: "changed a Slack channel", slack_channel_removed: "removed a Slack channel", slack_channel_broken: "stopped posting to a broken Slack channel", "agent.picture_changed": "changed the picture of",
};
const AUDIT_CAT: Record<string, string> = { members: "Members", agents: "Agents", boards: "Boards", billing: "Billing", webhooks: "Webhooks", security: "Security" };
function auditWhat(e: AuditEntry): string {
  const verb = AUDIT_VERB[e.action] ?? e.action.replace(/[._]/g, " ");
  // the server turned off a failing endpoint (target "<id>:<url>")
  if (e.action === "webhook.disabled") return [verb, (e.target ?? "").split(":").slice(1).join(":"), "after 3 days of failed deliveries"].filter(Boolean).join(" ");
  // 1.17.0: the Trello API key by its last 4 characters (target), never the key
  if (e.action.startsWith("trello_key_")) return e.target ? `${verb} (ends in ${e.target})` : verb;
  const what = e.board ? (e.board.hidden ? "a board you can't see" : e.board.name ?? "") : e.agent ?? e.person ?? (e.action === "invited" || e.action === "invite_revoked" ? (e.target ?? "").split(":")[0] : "");
  return [verb, what].filter(Boolean).join(" ");
}
const fullDate = dateTime; // src/shared/dates.ts, the one format
// the hover title names the zone, so a time can be checked against UTC (1.2.0: audit times are the viewer's local time)
const zoned = (iso: string) => `${new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "long" })} · ${iso.replace("T", " ").slice(0, 16)} UTC`;
const initialsOf = (n: string) => n.trim().split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();
function AuditSection({ ws }: { ws: WorkspaceRef }) {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [auditFailed, setAuditFailed] = useState(false); // the first page didn't load: "Couldn’t load", not "Nothing in this range"
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState<Member[]>([]);
  useEffect(() => { void loadMembers<{ members: Member[] }>(ws.id).then((r) => setPeople(r.members), () => {}); }, [ws.id]);
  // filters: actor, category, period; Export CSV downloads the same filtered list
  const [actor, setActor] = useState<"everyone" | "people" | "agents">("everyone");
  const [cat, setCat] = useState<"all" | "members" | "agents" | "boards" | "billing" | "webhooks" | "security">("all");
  const [period, setPeriod] = useState<"day" | "week" | "month" | "year">("month");
  const qs = `actor=${actor}&category=${cat}&period=${period}`;
  const load = useCallback(async (before: string | null) => {
    setBusy(true); setAuditFailed(false);
    try { const r = await loadAudit<{ entries: AuditEntry[]; next: string | null }>(ws.id, qs, before ? `&before=${encodeURIComponent(before)}` : ""); setRows((x) => [...(before && x ? x : []), ...r.entries]); setNext(r.next); }
    catch { setAuditFailed(true); }
    finally { setBusy(false); }
  }, [ws.id, qs]);
  useEffect(() => { setRows(null); void load(null); }, [load]);
  const avatar = (e: AuditEntry) => {
    if (!e.actor) return <span className="sysav" aria-hidden="true"><Icon n="gear" size={14} /></span>;
    const p = people.find((x) => x.id === e.actor!.id);
    return <Avatar u={p ?? { initials: initialsOf(e.actor.name), avatarColor: "var(--c-slate)" }} size={30} />;
  };
  return (<>
    <div className="ph-row"><h2 id="w-audit">Audit log</h2><a className="btn sm" href={auditCsvUrl(ws.id, qs)} download>Export CSV</a></div>
    <p className="t2 muted">Changes to people, agents, boards’ access, billing, webhooks and sign-ins in {ws.name}. Owners and admins see this. Kept for 1 year.</p>
    <div className="row wrap" style={{ gap: "var(--s-sm)" }}>
      <Select small label="Who" value={actor} onChange={setActor} options={[{ value: "everyone", label: "Everyone" }, { value: "people", label: "People" }, { value: "agents", label: "Agents" }]} />
      <Select small label="What" value={cat} onChange={setCat} options={[{ value: "all", label: "All changes" }, { value: "members", label: "Members and roles" }, { value: "agents", label: "Agents" }, { value: "boards", label: "Board access" }, { value: "billing", label: "Billing" }, { value: "webhooks", label: "Webhooks" }, { value: "security", label: "Sign-ins and security" }]} />
      <Select small label="When" value={period} onChange={setPeriod} options={[{ value: "day", label: "Last 24 hours" }, { value: "week", label: "Last 7 days" }, { value: "month", label: "Last 30 days" }, { value: "year", label: "Last year" }]} />
    </div>
    <div className="box flush" aria-labelledby="w-audit">
      {rows === null ? (auditFailed ? <LoadError kind="rows" onRetry={() => void load(null)} /> : <SettingsSkeleton shape="table" what="the audit log" boxed={false} />) : !rows.length ? <div className="estate" style={{ padding: "28px var(--s-xl)" }}><b>Nothing in this range</b><p>Try a longer period or All changes.</p></div> : rows.map((e) => (
        <div key={e.id} className="audrow"><span className="audav">{avatar(e)}</span>
          <span className="grow" style={{ minWidth: 0 }}><span className="t2"><b>{e.actor?.name ?? "Kumiban"}</b> {auditWhat(e)}</span>
            <span className="t1 muted" style={{ display: "block" }}>{AUDIT_CAT[e.category] && <span className="chip c-n audk">{AUDIT_CAT[e.category]}</span>} <time dateTime={e.createdAt} title={zoned(e.createdAt)}>{fullDate(e.createdAt)}</time>{e.ip && e.ip !== "local" ? <> · <span className="mono">{e.ip}</span></> : null}</span></span>
        </div>
      ))}
    </div>
    {next && (busy ? <InlineLoad>Loading older changes…</InlineLoad> : <div><button type="button" className="btn sm" onClick={() => void load(next)}>Show older</button></div>)}
    <p className="sample">IP addresses are shown only for sign-ins and agent connections, where they help spot someone who shouldn’t be there. They’re deleted after 90 days.</p>
  </>);
}

// Settings › GitHub (owner and admins; v1.3.0, prototype ghPane): not set up on
// this server; not connected with Connect GitHub ("Waiting for GitHub…" while it hands over); refused (back from GitHub
// with ?github=not_admin); connected with Disconnect, then the repositories the app can see and the board each is
// linked to, with "Choose repositories on GitHub ↗" (the installation's settings page; the server builds the address).
interface GhStatus { configured: boolean; connected: { login: string; type: "Organization" | "User"; by: string | null; at: string; settingsUrl: string | null } | null }
interface GhRepos { repos: { repo: string; private: boolean; board: { id: string | null; name: string } | null }[] }
function GitHubSection({ ws, refused, ask, onClose }: { ws: WorkspaceRef; refused: boolean; ask: (c: Confirm) => void; onClose: () => void }) {
  const toast = useToast();
  const { boards } = useBoards();
  const [d, setD] = useState<GhStatus | null>(null);
  const [repos, setRepos] = useState<GhRepos | string | null>(null); // a string: GitHub's error
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => loadGithub<GhStatus>(ws.id).then(setD, () => setD({ configured: false, connected: null })), [ws.id]);
  useEffect(() => { void load(); }, [load]);
  const login = d?.connected?.login;
  useEffect(() => {
    if (!login) { setRepos(null); return; }
    loadGithubRepos<GhRepos>(ws.id).then(setRepos, (e: unknown) => setRepos(e instanceof ApiErr ? e.message : "GitHub didn't answer. Try again in a moment."));
  }, [ws.id, login]);
  const connect = async () => {
    setBusy(true);
    try { location.assign((await loadGithubInstallUrl<{ url: string }>(ws.id)).url); }
    catch (e) { setBusy(false); toast(e instanceof ApiErr ? e.message : "Couldn't start connecting GitHub. Try again."); }
  };
  const disconnect = () => ask({ title: "Disconnect GitHub?", body: "Kumiban forgets the connection. The GitHub App stays installed on GitHub until you uninstall it there. Repositories stay linked to their boards.", action: "Disconnect",
    run: async () => { await disconnectGithub(ws.id); toast("GitHub disconnected"); await load(); } });
  if (!d) return <Pending kind="settings" />;
  const c = d.connected;
  const head = <><div className="ph-row"><h2 id="w-github">GitHub</h2></div>
    <p className="t2 muted" style={{ margin: 0 }}>Connect a GitHub organisation or account to pick a board’s repository from a list, and to show the pull request behind a card or decision with its status and checks.</p></>;
  if (!d.configured) return (<>{head}
    <div className="box stack ghnone" style={{ gap: "var(--s-xs)" }}>{onKumibanCom()
      ? <><b className="t2">GitHub isn’t available on kumiban.com yet</b><span className="t2 muted">Type repositories as owner/name for now.</span></>
      : <><b className="t2">GitHub isn’t set up on this server</b><span className="t2 muted">Whoever runs this Kumiban server adds a GitHub App and its settings. The self-hosting guide explains how. Until then, type repositories as owner/name.</span></>}</div>
  </>);
  if (!c) return (<>{head}
    {refused && <div className="ghrefused" role="alert"><Icon n="warn" size={15} /><span>Only an owner of the GitHub organisation (or the account itself) can connect it. Ask one of them to connect it here.</span></div>}
    <div className="box stack ghbox" style={{ gap: "var(--s-md)" }}><div className="row" style={{ gap: "var(--s-md)" }}>
      <span className="lki gh" aria-hidden="true"><Icon n="github" size={18} /></span>
      <span className="grow t2"><b>Not connected</b><span className="t1 muted" style={{ display: "block" }}>You choose the repositories on GitHub. Kumiban only reads their names.</span></span>
      {busy ? <span className="t1 muted row" style={{ gap: "var(--s-xs)" }} role="status"><span className="spin" aria-hidden="true" /> Waiting for GitHub…</span>
        : <button type="button" className="btn pri" onClick={() => void connect()}>Connect GitHub</button>}
    </div></div>
    <p className="t1 muted" style={{ margin: 0 }}>One GitHub organisation or account per workspace. Only someone who administers it can connect it.</p>
  </>);
  const list = typeof repos === "object" && repos ? repos.repos : [];
  const boardOf = (id: string | null) => (id ? boards?.find((b) => b.id === id) : undefined);
  return (<>{head}
    <div className="box stack ghbox" style={{ gap: "var(--s-md)" }}><div className="row" style={{ gap: "var(--s-md)" }}>
      <span className="lki gh" aria-hidden="true"><Icon n="github" size={18} /></span>
      <span className="grow t2"><b>{c.login}</b><span className="t1 muted" style={{ display: "block" }}>{c.type === "User" ? "Account" : "Organisation"} · connected{c.by ? ` by ${c.by}` : ""} {ago(c.at)}</span></span>
      <button type="button" className="btn" onClick={disconnect}>Disconnect</button>
    </div></div>
    <section className="stack" style={{ gap: "var(--s-xs)" }} aria-labelledby="gh-repos">
      <div className="row wrap" style={{ gap: "var(--s-2xs) var(--s-md)" }}>
        <b className="t2 grow" id="gh-repos">Repositories Kumiban can see{typeof repos === "object" && repos ? ` · ${list.length}` : ""}</b>
        {c.settingsUrl && <a className="lnk2" href={c.settingsUrl} target="_blank" rel="noopener noreferrer">Choose repositories on GitHub <Icon n="open" size={13} /></a>}
      </div>
      {repos === null ? <Pending kind="rows" />
        : typeof repos === "string" ? <div className="box t2 muted ghempty">{repos}</div>
        : list.length ? <div className="box ghrepos" style={{ padding: 0 }}>{list.map((r) => { const b = boardOf(r.board?.id ?? null); return (
          <div key={r.repo} className="ghrepo"><code className="mono t2 grow ell">{r.repo}</code>
            {r.board ? <span className="t1 muted">Linked to {b ? <Link className="ctxlink" to={boardHref(b)} onClick={onClose}>{b.name}</Link> : r.board.name}</span> : <span className="t1 muted">Not linked to a board</span>}
          </div>); })}</div>
        : <div className="box t2 muted ghempty">The GitHub App can’t see any repositories yet. Choose some on GitHub.</div>}
      <span className="t1 muted">Link a repository to a board in the board menu › Linked repository. Agent sessions in it then show on that board.</span>
    </section>
  </>);
}

// Settings › Slack (owner and admins; 1.12.0; built ahead of the latest design update from the GitHub and Webhooks
// tabs' parts, audited against the design after): not set up on this server; not connected with Connect Slack ("Waiting
// for Slack…" while it hands over); connected with Disconnect (a confirm), then the channels: rows like the webhook list
// (status dot, #channel, the board or All boards, how many events; a broken one shows Slack's reason in red with an icon),
// Add channel and the channel page (board, channel, events, Delete channel). Slack's names are plain text, never HTML.
function SlackSection({ ws, ask, onNotifications }: { ws: WorkspaceRef; ask: (c: Confirm) => void; onNotifications: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<SlackSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<{ k: "list" } | { k: "add" } | { k: "map"; id: string }>({ k: "list" });
  const load = useCallback(() => loadSlack<SlackSettings>(ws.id).then((x) => { setD(x); setFailed(false); }, () => setFailed(true)), [ws.id]);
  useEffect(() => { void load(); }, [load]);
  const back = () => { setView({ k: "list" }); void load(); };
  const connect = async () => {
    setBusy(true);
    try { location.assign((await loadSlackInstallUrl<{ url: string }>(ws.id)).url); }
    catch (e) { setBusy(false); toast(e instanceof ApiErr ? e.message : "Couldn't start connecting Slack. Try again."); }
  };
  const disconnect = (team: string) => ask({ title: "Disconnect Slack?", body: `Kumiban stops posting to ${team} and forgets its channels here. People’s own Slack DMs keep working.`, action: "Disconnect",
    run: async () => { await disconnectSlack(ws.id); toast("Slack disconnected"); await load(); } });
  if (failed && !d) return <LoadError kind="settings" onRetry={() => void load()} />;
  if (!d) return <Pending kind="settings" />;
  const map = view.k === "map" ? d.mappings.find((m) => m.id === view.id) : undefined;
  if (d.connected && (view.k === "add" || map)) return (<><h2 id="w-slack" className="sr">Slack</h2>
    <SlackMapForm ws={ws} d={d} m={map} onBack={back} ask={ask} toast={toast} /></>);
  const c = d.connected;
  const head = <><div className="ph-row"><h2 id="w-slack">Slack</h2>{c && <button type="button" className="btn sm pri" onClick={() => setView({ k: "add" })}><Icon n="plus" size={15} />Add channel</button>}</div>
    <p className="t2 muted" style={{ margin: 0 }}>Post to Slack channels when things happen in {ws.name}. Private boards never post. Each person’s own Slack DMs are in <button type="button" className="lnk2" onClick={onNotifications}>Notifications</button>.</p></>;
  if (!d.configured) return (<>{head}
    <div className="box stack ghnone" style={{ gap: "var(--s-xs)" }}>{onKumibanCom()
      ? <><b className="t2">Slack isn’t available on kumiban.com yet</b><span className="t2 muted">Notifications come by email and in Kumiban for now.</span></>
      : <><b className="t2">Slack isn’t set up on this server</b><span className="t2 muted">Whoever runs this Kumiban server adds a Slack app (SLACK_CLIENT_ID, SLACK_CLIENT_SECRET, SLACK_SIGNING_SECRET and ENCRYPTION_KEY, all four). See the self-hosting guide.</span></>}</div>
  </>);
  if (!c) return (<>{head}
    <div className="box stack ghbox" style={{ gap: "var(--s-md)" }}><div className="row" style={{ gap: "var(--s-md)" }}>
      <span className="lki gh" aria-hidden="true"><Icon n="slack" size={18} /></span>
      <span className="grow t2"><b>Not connected</b><span className="t1 muted" style={{ display: "block" }}>You pick the channels. Kumiban posts to them and can’t read them.</span></span>
      {busy ? <span className="t1 muted row" style={{ gap: "var(--s-xs)" }} role="status"><span className="spin" aria-hidden="true" /> Waiting for Slack…</span>
        : <button type="button" className="btn pri" onClick={() => void connect()}>Connect Slack</button>}
    </div></div>
    <p className="t1 muted" style={{ margin: 0 }}>One Slack workspace per Kumiban workspace. Anyone can start from <a className="lnk2" href="/integrations/slack">the Kumiban for Slack page</a>; an owner or admin finishes here.</p>
  </>);
  return (<>{head}
    <div className="box stack ghbox" style={{ gap: "var(--s-md)" }}><div className="row" style={{ gap: "var(--s-md)" }}>
      <span className="lki gh" aria-hidden="true"><Icon n="slack" size={18} /></span>
      <span className="grow t2"><b>{c.team}</b><span className="t1 muted" style={{ display: "block" }}>Connected{c.by ? ` by ${c.by}` : ""} {ago(c.at)}</span></span>
      <button type="button" className="btn" onClick={() => disconnect(c.team)}>Disconnect</button>
    </div></div>
    <section className="stack" style={{ gap: "var(--s-xs)" }} aria-labelledby="sl-channels">
      <b className="t2" id="sl-channels">Channels · {d.mappings.length}</b>
      <div className="box flush">{d.mappings.length ? (
        <ul className="hooklist" aria-label="Channels">{d.mappings.map((m) => (
          <li key={m.id}><button type="button" className="hookrow" onClick={() => setView({ k: "map", id: m.id })}>
            <span className={`hdot ${m.brokenAt ? "off" : "ok"}`} aria-hidden="true" />
            <span className="hookmain"><b className="t2 mono ell">#{m.channelName}</b>
              {m.brokenAt ? <span className="ghrefused"><Icon n="warn" size={13} /><span>{m.brokenReason ?? "Slack refused this channel."}</span></span>
                : <span className="t1 muted ell">{m.boardId ? m.board ?? "A board" : "All boards"} · {pl(m.events.length, "event")}</span>}</span>
            <span className={`chip ${m.brokenAt ? "c-bad" : "c-ok"}`}>{m.brokenAt ? "Broken" : "On"}</span><Icon n="chev" size={14} />
          </button></li>
        ))}</ul>
      ) : <div className="estate" style={{ padding: "28px var(--s-xl)" }}><b>No channels yet</b><p>Add a channel to post events from {ws.name} in Slack.</p></div>}</div>
    </section>
  </>);
}
const ALL_BOARDS = "all";
// Add channel, and a channel's page: the board (a shared board, or All boards), the channel (Slack's public channels,
// a page at a time), the events (the webhook event names), and for a saved one Delete channel (a confirm)
function SlackMapForm({ ws, d, m, onBack, ask, toast }: { ws: WorkspaceRef; d: SlackSettings; m?: SlackMapping; onBack: () => void; ask: (c: Confirm) => void; toast: ReturnType<typeof useToast> }) {
  const [board, setBoard] = useState<string>(m?.boardId ?? ALL_BOARDS);
  const [channel, setChannel] = useState<string>(m?.channelId ?? "");
  const [picked, setPicked] = useState<string[]>(m?.events ?? DEFAULT_EVENTS.filter((e) => d.events.includes(e)));
  const [chans, setChans] = useState<SlackChannelPage["channels"] | null>(null);
  const [next, setNext] = useState("");
  const [chanErr, setChanErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const page = useCallback(async (cursor: string) => {
    setChanErr(null);
    try { const r = await loadSlackChannels<SlackChannelPage>(ws.id, cursor); setChans((x) => [...(cursor && x ? x : []), ...r.channels]); setNext(r.next); }
    catch (e) { setChanErr(e instanceof ApiErr ? e.message : "Slack didn't answer. Try again in a moment."); }
  }, [ws.id]);
  useEffect(() => { void page(""); }, [page]);
  const options = [...(chans ?? [])];
  if (m && !options.some((x) => x.id === m.channelId)) options.unshift({ id: m.channelId, name: m.channelName });
  const save = async () => {
    setErr(null);
    if (!channel) { setErr("Pick a channel."); return; }
    if (!picked.length) { setErr("Pick at least one event."); return; }
    setBusy(true);
    const b = { boardId: board === ALL_BOARDS ? null : board, channelId: channel, events: picked };
    try {
      if (m) await updateSlackMapping(ws.id, m.id, b); else await createSlackMapping(ws.id, b);
      toast(m ? "Channel saved" : "Channel added");
      onBack();
    } catch (e) { setErr(e instanceof ApiErr ? e.message : "Couldn't save the channel."); setBusy(false); }
  };
  const remove = () => m && ask({ title: "Delete this channel?", body: `Kumiban stops posting to #${m.channelName}.`, action: "Delete",
    run: async () => { await deleteSlackMapping(ws.id, m.id); toast("Channel deleted"); onBack(); } });
  return (
    <form className="stack hookadd" style={{ gap: "var(--s-xl)" }} onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
      <div className="ph-row"><button type="button" className="btn ghost icon sm" aria-label="Back to Slack" onClick={onBack}><Icon n="back" size={16} /></button><h2 className={m ? "mono ell" : undefined}>{m ? `#${m.channelName}` : "Add channel"}</h2>{m && <span className={`chip ${m.brokenAt ? "c-bad" : "c-ok"}`}>{m.brokenAt ? "Broken" : "On"}</span>}</div>
      {m?.brokenAt && <div className="ghrefused" role="alert"><Icon n="warn" size={15} /><span>{m.brokenReason ?? "Slack refused this channel."} Nothing posts here until you save it again.</span></div>}
      <div className="f">Board
        <Select label="Board" value={board} onChange={setBoard} options={[{ value: ALL_BOARDS, label: "All boards" }, ...d.boards.map((b) => ({ value: b.id, label: b.name }))]} />
        <span className="t1 muted">Private boards never post, so they aren’t listed.</span></div>
      <div className="f">Channel
        {chans === null && !chanErr ? <Pending kind="rows" />
          : <Select label="Channel" value={channel} onChange={setChannel} options={[...(channel ? [] : [{ value: "", label: "Pick a channel", disabled: true }]), ...options.map((x) => ({ value: x.id, label: `#${x.name}` }))]} />}
        {chanErr && <p className="ferr" role="alert" style={{ margin: 0 }}><Icon n="alert" size={14} />{chanErr} <button type="button" className="btn sm" onClick={() => void page("")}>Try again</button></p>}
        {next && <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => void page(next)}>Load more channels</button>}
        <span className="t1 muted">Public channels. Kumiban joins the one you pick to post there.</span>
      </div>
      <fieldset className="f" style={{ border: 0, margin: 0, padding: 0 }}><legend style={{ padding: 0, marginBottom: "var(--s-sm)" }}>Post these events</legend>
        {d.events.map((e) => <label key={e} className="hookev"><input type="checkbox" checked={picked.includes(e)} onChange={(x) => setPicked(x.target.checked ? [...picked, e] : picked.filter((y) => y !== e))} /><span className="grow">{EVENT_LABEL[e] ?? e}</span><span className="t1 muted mono">{e}</span></label>)}
      </fieldset>
      {err && <p id="slack-err" className="ferr" role="alert" style={{ margin: 0 }}><Icon n="alert" size={14} />{err}</p>}
      <div className="row"><button type="button" className="btn" onClick={onBack}>Cancel</button><button className="btn pri" aria-busy={busy || undefined} disabled={busy}>{m ? "Save" : "Add channel"}</button>
        {m && <><span className="grow" /><button type="button" className="btn ghost danger" disabled={busy} onClick={remove}>Delete channel</button></>}</div>
    </form>
  );
}

// Settings › Webhooks (owner and admins, SPEC §6.3): the list (status dot, URL, "3 events · last
// delivery 6 min ago · OK" or "Turned off … · why", On/Off), Add endpoint, the signing secret shown once, and an endpoint
// page (turned-off alert with Send a test event / Turn back on, Events, Signing secret with Roll secret, Recent
// deliveries with Resend, Turn off, Delete endpoint). Without ENCRYPTION_KEY (or the older WEBHOOK_SECRET_KEY) the server can't add endpoints: a note.
interface Hook { id: string; url: string; events: string[]; active: boolean; failures: number; disabledAt: string | null; disabledReason: string | null; createdAt: string; secretLast4: string | null; last: { at: string; ok: boolean } | null }
interface Delivery { id: string; event: string; status: "pending" | "ok" | "failed"; attempts: number; responseStatus: number | null; error: string | null; createdAt: string }
const DEFAULT_EVENTS = ["decision.created", "decision.answered"];
const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
function WebhooksSection({ ws }: { ws: WorkspaceRef }) {
  const toast = useToast();
  const [data, setData] = useState<{ webhooks: Hook[]; events: string[]; configured: boolean } | null>(null);
  const [view, setView] = useState<{ k: "list" } | { k: "add" } | { k: "secret"; value: string; title: string } | { k: "hook"; id: string }>({ k: "list" });
  const load = useCallback(() => loadWebhooks<{ webhooks: Hook[]; events: string[]; configured: boolean }>(ws.id).then(setData, () => setData({ webhooks: [], events: [], configured: true })), [ws.id]);
  useEffect(() => { void load(); }, [load]);
  const back = () => { setView({ k: "list" }); void load(); };
  const hook = view.k === "hook" ? data?.webhooks.find((h) => h.id === view.id) : undefined;
  let body;
  if (!data) body = (<><h2>Webhooks</h2><SettingsSkeleton shape="rows" what="webhooks" /></>);
  else if (view.k === "add") body = <AddHook ws={ws} all={data.events} onCancel={back} onAdded={(secret) => setView({ k: "secret", value: secret, title: "Endpoint added" })} />;
  else if (view.k === "secret") body = <HookSecret title={view.title} value={view.value} onDone={back} />;
  else if (hook) body = <HookPage ws={ws} h={hook} reload={load} onBack={back} onRolled={(v) => setView({ k: "secret", value: v, title: "New signing secret" })} toast={toast} />;
  else body = (<>
    <div className="ph-row"><h2 id="w-hooks">Webhooks</h2>{data.configured && <button type="button" className="btn sm pri" onClick={() => setView({ k: "add" })}><Icon n="plus" size={15} />Add endpoint</button>}</div>
    <p className="t2 muted">Kumiban sends a signed POST to these addresses when things happen in {ws.name}. For custom agents and your own tools. Payloads and signatures are in the API docs.</p>
    {!data.configured && <div className="npnoslack" role="note"><b>Webhooks aren’t set up on this server</b><br />To send webhooks, whoever runs this Kumiban server sets ENCRYPTION_KEY, which keeps the signing secrets encrypted. See the self-hosting guide.</div>}
    {data.configured && <div className="box flush">{data.webhooks.length ? (
      <ul className="hooklist" aria-label="Endpoints">{data.webhooks.map((h) => (
        <li key={h.id}><button type="button" className="hookrow" onClick={() => setView({ k: "hook", id: h.id })}>
          <span className={`hdot ${h.active ? (h.last && !h.last.ok ? "warn" : "ok") : "off"}`} aria-hidden="true" />
          <span className="hookmain"><b className="t2 mono ell">{h.url}</b>
            <span className="t1 muted ell">{h.active ? `${pl(h.events.length, "event")} · ${h.last ? `last delivery ${ago(h.last.at)} ${h.last.ok ? "· OK" : "· failing"}` : "nothing sent yet"}` : `Turned off ${h.disabledAt ? ago(h.disabledAt) : ""} · ${h.disabledReason ?? ""}`}</span></span>
          <span className={`chip ${h.active ? "c-ok" : "c-bad"}`}>{h.active ? "On" : "Off"}</span><Icon n="chev" size={14} />
        </button></li>
      ))}</ul>
    ) : <div className="estate" style={{ padding: "28px var(--s-xl)" }}><b>No webhooks yet</b><p>Add an endpoint to get events in your own tools.</p></div>}</div>}
  </>);
  return <>{view.k !== "list" && <h2 id="w-hooks" className="sr">Webhooks</h2>}{body}</>;
}
function AddHook({ ws, all, onCancel, onAdded }: { ws: WorkspaceRef; all: string[]; onCancel: () => void; onAdded: (secret: string) => void }) {
  const [url, setUrl] = useState("");
  const [picked, setPicked] = useState<string[]>(DEFAULT_EVENTS.filter((e) => all.includes(e)));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setErr(null);
    const u = url.trim();
    if (!/^https:\/\//i.test(u)) { setErr("Use an https:// address."); return; }
    if (!picked.length) { setErr("Pick at least one event."); return; }
    setBusy(true);
    try { onAdded((await createWebhook<{ secret: string }>(ws.id, { url: u, events: picked })).secret); }
    catch (e) { setErr(e instanceof ApiErr ? e.message : "Couldn't add the endpoint."); setBusy(false); }
  };
  return (
    <form className="stack hookadd" style={{ gap: "var(--s-xl)" }} onSubmit={(e) => { e.preventDefault(); void add(); }} noValidate>
      <div className="ph-row"><button type="button" className="btn ghost icon sm" aria-label="Back" onClick={onCancel}><Icon n="back" size={16} /></button><h2>Add endpoint</h2></div>
      <label className="f">Endpoint URL
        <input className="in mono" type="url" autoFocus value={url} placeholder="https://example.com/kumiban" maxLength={2000} aria-invalid={!!err} aria-describedby={err ? "hook-err" : undefined} onChange={(e) => setUrl(e.target.value)} /></label>
      <fieldset className="f" style={{ border: 0, margin: 0, padding: 0 }}><legend style={{ padding: 0, marginBottom: "var(--s-sm)" }}>Send these events</legend>
        {all.map((e) => <label key={e} className="hookev"><input type="checkbox" checked={picked.includes(e)} onChange={(x) => setPicked(x.target.checked ? [...picked, e] : picked.filter((y) => y !== e))} /><span className="grow">{EVENT_LABEL[e] ?? e}</span><span className="t1 muted mono">{e}</span></label>)}
      </fieldset>
      {err && <p id="hook-err" className="ferr" role="alert" style={{ margin: 0 }}><Icon n="alert" size={14} />{err}</p>}
      <div className="row"><button type="button" className="btn" onClick={onCancel}>Cancel</button><button className="btn pri" aria-busy={busy || undefined} disabled={busy}>Add endpoint</button></div>
    </form>
  );
}
// the signing secret, shown once (after Add endpoint and after Roll secret)
function HookSecret({ title, value, onDone }: { title: string; value: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="stack" style={{ gap: "var(--s-xl)" }}>
      <div className="ph-row"><button type="button" className="btn ghost icon sm" aria-label="Back" onClick={onDone}><Icon n="back" size={16} /></button><h2>{title}</h2></div>
      <div className="box"><h3 className="bt">Signing secret</h3>
        <div className="tokbox"><code className="mono">{value}</code><button type="button" className={`btn sm${copied ? "" : " pri"}`} onClick={() => { void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => {}); }}>{copied ? "Copied ✓" : <><Icon n="copy" size={14} />Copy</>}</button></div>
        <div className="tokwarn" role="note"><b>Copy it now. You won’t see it again.</b> Use it to check the <code>Kumiban-Signature</code> header on each delivery. If you lose it, roll a new one.</div>
      </div>
      <div><button type="button" className="btn pri" onClick={onDone}>Done</button></div>
    </div>
  );
}
function HookPage({ ws, h, reload, onBack, onRolled, toast }: { ws: WorkspaceRef; h: Hook; reload: () => Promise<void>; onBack: () => void; onRolled: (secret: string) => void; toast: ReturnType<typeof useToast> }) {
  const [rows, setRows] = useState<Delivery[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [rowsFailed, setRowsFailed] = useState(false);
  const loadRows = useCallback(() => loadWebhookDeliveries<{ deliveries: Delivery[] }>(ws.id, h.id).then((r) => { setRows(r.deliveries); setRowsFailed(false); }, () => setRowsFailed(true)), [ws.id, h.id]);
  useEffect(() => { void loadRows(); }, [loadRows]);
  // a test or retry is sent by the delivery runner within seconds: its "webhooks" live event refreshes the list
  useLive((e) => e.type === "webhooks", () => void loadRows(), 300);
  const act = async (fn: () => Promise<unknown>, msg?: string) => {
    setBusy(true);
    try { await fn(); if (msg) toast(msg); await reload(); void loadRows(); } catch (e) { toast(e instanceof ApiErr ? e.message : "That didn't work."); }
    setBusy(false);
  };
  const test = () => act(() => testWebhook(ws.id, h.id), "Test event sent. It shows in Recent deliveries in a few seconds.");
  const code = (d: Delivery) => d.responseStatus ?? (d.status === "pending" ? "…" : "—");
  return (
    <div className="stack" style={{ gap: "var(--s-xl)" }}>
      <div className="ph-row"><button type="button" className="btn ghost icon sm" aria-label="Back to webhooks" onClick={onBack}><Icon n="back" size={16} /></button><h2 className="mono ell" style={{ fontSize: "var(--fs-lg)" }}>{h.url}</h2><span className={`chip ${h.active ? "c-ok" : "c-bad"}`}>{h.active ? "On" : "Off"}</span></div>
      {!h.active && <div className="hookoff" role="alert"><b>Turned off{h.disabledAt ? ` ${ago(h.disabledAt)}` : ""}.</b> {h.disabledReason ?? ""} Kumiban stops after 3 days of failures so it doesn’t keep sending. Fix the endpoint, send a test, then turn it back on.
        <div className="row" style={{ marginTop: "var(--s-sm)" }}><button type="button" className="btn sm" disabled={busy} onClick={() => void test()}>Send a test event</button><button type="button" className="btn sm pri" disabled={busy} onClick={() => void act(() => updateWebhook(ws.id, h.id, { active: true }), "Webhook is on again")}>Turn back on</button></div></div>}
      <div className="box" style={{ gap: "var(--s-sm)" }}><h3 className="bt">Events</h3><div className="row wrap" style={{ gap: "var(--s-xs)" }}>{h.events.map((e) => <span key={e} className="chip c-n mono" title={EVENT_LABEL[e]}>{e}</span>)}</div></div>
      <div className="box" style={{ gap: "var(--s-sm)" }}><div className="row"><h3 className="bt grow">Signing secret</h3><button type="button" className="btn sm" disabled={busy} onClick={() => void act(async () => onRolled((await rotateWebhookSecret<{ secret: string }>(ws.id, h.id)).secret))}>Roll secret</button></div>
        <span className="t1 muted">whsec_••••••••{h.secretLast4 ?? "····"} · shown once when created. Rolling shows a new one; the old one keeps working for 24 hours.</span></div>
      <div className="box flush"><div className="dellbl">Recent deliveries</div>
        {rows === null ? (rowsFailed ? <LoadError kind="rows" onRetry={() => void loadRows()} /> : <Pending kind="rows" className="skpad" />) : !rows.length ? <p className="muted t2 delrow">Nothing sent yet.</p> : (
          <ul className="hooklist">{rows.map((d) => (
            <li key={d.id} className="delrow"><span className={`chip mono ${d.status === "ok" ? "c-ok" : d.status === "failed" ? "c-bad" : "c-n"}`} title={d.error ?? undefined}>{code(d)}</span><span className="mono t2 grow">{d.event}</span>
              <span className="t1 muted"><time dateTime={d.createdAt}>{ago(d.createdAt)}</time></span>
              <button type="button" className="btn sm ghost" disabled={busy} aria-label={`Resend ${d.event} from ${ago(d.createdAt)}`} onClick={() => void act(() => resendWebhookDelivery(ws.id, h.id, d.id), "Delivery sent again")}>Resend</button></li>
          ))}</ul>
        )}</div>
      <div className="row">{h.active && <><button type="button" className="btn" disabled={busy} onClick={() => void test()}>Send a test event</button><button type="button" className="btn" disabled={busy} onClick={() => void act(() => updateWebhook(ws.id, h.id, { active: false }), "Webhook turned off")}>Turn off</button></>}
        {/* no confirm dialog: it goes at once, Undo for 7 s; events meanwhile are held and sent if undone */}
        <span className="grow" /><button type="button" className="btn ghost danger" disabled={busy} onClick={() => void act(async () => { const r = await deleteWebhook<{ undo?: UndoRef }>(ws.id, h.id); undoToast(toast, undoCopy.webhook(h.url), r.undo, reload, "Webhook is back"); }).then(onBack)}>Delete endpoint</button></div>
    </div>
  );
}
