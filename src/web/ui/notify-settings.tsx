// SPDX-License-Identifier: FSL-1.1-MIT
// Settings › Notifications (SPEC §6.4, "Slack"; its own tab since the latest design update): Slack connection, the event ×
// channel table, active hours.
// Every change saves right away; the server keeps the settings per person. Active hours use the person's one time zone,
// set in Settings › Account (v1.3.0); this section names it and links there (onZone).
import { Pending } from "./loading.tsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiErr } from "../integration/errors.ts";
import type { WorkspaceRef } from "../integration/types.ts";
import { Icon } from "./components/icons.tsx";
import { useToast } from "./components/toasts.tsx";
import { Select } from "./components/inputs.tsx";
import { updateMember } from "../integration/members.ts";
import { disconnectSlack, loadNotifyPrefs, saveNotifyPrefs, testSlack } from "../integration/account.ts";
import { loadMutedBoards, unmuteBoard } from "../integration/boards.ts";
import { colorVar } from "./components/icons.tsx";
import { onKumibanCom, slackInstallUrl } from "../integration/urls.ts";
import { isIosNotInstalled, isSupported, listDevices, permission, sendTest, thisDeviceId, thisDeviceOn, turnOff, turnOn } from "../integration/push.ts";
import type { PushDevice } from "../integration/push.ts";
import { ago } from "./activity.tsx";
import { shortDate } from "../../shared/dates.ts";

type Ev = "ask" | "answer" | "mention" | "reminder" | "comment" | "chat" | "assign" | "moved" | "due" | "limit";
interface Prefs { events: Record<Ev, { email: boolean; slack: boolean; push?: boolean }>; activeFrom: number; activeTo: number; weekdaysOnly: boolean }
interface Data { prefs: Prefs; saved: boolean; verified: boolean; slack: { available: boolean; connected: { team: string; user: string } | null }; push?: { available: boolean } }
// the rows in groups (prototype NP_GROUPS), with the four 1.12.0 rows
const GROUPS: [string, [Ev, string][]][] = [
  ["Decisions", [["ask", "A decision is waiting on me"], ["answer", "Someone answers my question"], ["reminder", "Reminders for decisions waiting over 1 hour"]]],
  ["Conversations", [["mention", "Someone @mentions or replies to me"], ["comment", "New comments on cards and decisions I own"], ["chat", "An agent replies to me in chat"]]],
  ["Cards", [["assign", "A card is assigned to me"], ["moved", "A card I’m on moves to another list"], ["due", "A card I’m on is due tomorrow or overdue"]]],
  ["Agents", [["limit", "My agent hits its spending limit"]]],
];
// 1.17.0 (design update 2026-12-15): answers and comments on questions your own agent asked never email or DM you
// (1.15.7); the row says so (prototype NP_HINT)
const HINT: Partial<Record<Ev, string>> = { answer: "Questions you asked yourself. For your agents’ questions, the agent gets the answer, and answers and comments show in the bell and in any Slack channel that follows them, not by email or DM." };
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
const HOUR_OPTS = HOURS.map((h) => ({ value: String(h), label: hh(h) }));

// Minimal notifications for me: per person, in this workspace. When the workspace has it on
// for everyone, the switch shows on and locked.
function MinimalMe({ ws, me, onChanged, push }: { ws: WorkspaceRef; me: string; onChanged: () => Promise<unknown>; push: boolean }) {
  const toast = useToast();
  const all = !!ws.minimalEmail;
  const [on, setOn] = useState(!!ws.minimalMe);
  useEffect(() => setOn(!!ws.minimalMe), [ws.minimalMe]);
  const set = async (v: boolean) => {
    setOn(v);
    try { await updateMember(ws.id, me, { minimalEmail: v }); await onChanged(); toast(v ? "Minimal notifications are on for you" : "Notifications carry full content again"); }
    catch (e) { setOn(!v); toast(e instanceof ApiErr ? e.message : "Couldn't save. Try again."); }
  };
  return (
    <div className="dprow npmin">
      <input type="checkbox" id="minMe" checked={all || on} disabled={all} onChange={(e) => void set(e.target.checked)} />
      <label htmlFor="minMe" className="stack" style={{ gap: "var(--s-3xs)" }}>
        <b className="t2">Minimal notifications for me</b>
        <span className="t2 muted">{all ? `On for everyone in ${ws.name}. An owner or admin set this.` : `${push ? "Pushes, emails" : "Emails"} and Slack messages say who did what and link here, without card names, comments or chat. Just for you.`}</span>
      </label>
    </div>
  );
}

export function NotificationSettings({ admin = false, ws, me, zone, onChanged, onZone, onSlackTab }: { admin?: boolean; ws?: WorkspaceRef; me?: string; zone: string; onChanged?: () => Promise<unknown>; onZone?: () => void; onSlackTab?: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [connecting, setConnecting] = useState(false);
  const saving = useRef(Promise.resolve());
  // push devices (1.26.0): the block lists them and the table's Push column works once one is on
  const [devices, setDevices] = useState<PushDevice[] | null>(null);
  const [localSub, setLocalSub] = useState(false);
  const pushAvail = !!d?.push?.available;
  const reloadDevices = useCallback(async () => {
    const [list, sub] = await Promise.all([listDevices().catch(() => [] as PushDevice[]), thisDeviceOn().catch(() => false)]);
    setDevices(list); setLocalSub(sub);
  }, []);
  useEffect(() => { if (pushAvail) void reloadDevices(); }, [pushAvail, reloadDevices]);
  useEffect(() => {
    // back from Slack: /app?settings=notifications&slack=connected|denied|error (connected names the Slack
    // user and points at the test DM sent on connect)
    const q = new URLSearchParams(location.search), s = q.get("slack");
    loadNotifyPrefs<Data>().then((r) => {
      setD(r);
      if (s === "connected") toast(r.slack.connected ? `Slack connected as @${r.slack.connected.user}. We sent you a test DM; check Slack.` : "Slack connected");
    }, () => toast("Couldn't load notification settings."));
    if (s) {
      if (s !== "connected") toast(s === "denied" ? "Slack wasn't connected." : "Couldn't connect Slack. Try again.");
      q.delete("slack"); history.replaceState(null, "", location.pathname + (q.size ? `?${q}` : ""));
    }
  }, [toast]);
  if (!d) return <section className="box" aria-label="Notification settings"><Pending kind="settings" /></section>;
  const save = (p: Prefs) => {
    setD({ ...d, prefs: p, saved: true });
    saving.current = saving.current.then(() => saveNotifyPrefs(p).then(() => undefined, (e: unknown) => { toast(e instanceof ApiErr ? e.message : "Couldn't save. Try again."); }));
  };
  const setEv = (k: Ev, ch: "email" | "slack" | "push", v: boolean) => save({ ...d.prefs, events: { ...d.prefs.events, [k]: { ...d.prefs.events[k], [ch]: v } } });
  const slackOn = !!d.slack.connected;
  const pushOn = !!devices?.some((x) => !x.disabled);
  const test = async () => { try { await testSlack(); toast("Test DM sent. Check Slack."); } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't send the test DM."); } };
  const disconnect = async () => { await disconnectSlack(); setD({ ...d, slack: { ...d.slack, connected: null } }); toast("Slack disconnected"); };
  return (<>
    <section className="box npbox" aria-label="Notification settings" id="notifications" style={{ gap: "var(--s-lg)" }}>
      {ws && me && onChanged && <MinimalMe ws={ws} me={me} onChanged={onChanged} push={pushAvail} />}
      {pushAvail && <PushBlock devices={devices} localSub={localSub} reload={reloadDevices} />}
      {/* no Slack app on this server */}
      {!d.slack.available && (onKumibanCom() ? <div className="npnoslack"><b>Slack isn’t available on kumiban.com yet</b><br />Notifications come by email and in Kumiban for now.</div> : <div className="row npnoslack" style={{ gap: "var(--s-md)" }}><span className="npslack muted" aria-hidden="true"><Icon n="slack" size={16} /></span><span className="grow"><b className="t2" style={{ display: "block" }}>Slack isn’t set up on this server</b><span className="t1 muted">{admin
        ? <>To send DMs in Slack, whoever runs this Kumiban server adds a Slack app (<code>SLACK_CLIENT_ID</code>, <code>SLACK_CLIENT_SECRET</code>, <code>SLACK_SIGNING_SECRET</code> and <code>ENCRYPTION_KEY</code>, all four). See the self-hosting guide.</>
        : "Ask whoever runs this Kumiban server to add the Slack app. Until then, notifications come by email and in Kumiban."}</span></span></div>)}
      {d.slack.available && <div className="row wrap" style={{ gap: "var(--s-md)", justifyContent: "space-between" }}>
        <span className="row" style={{ gap: "var(--s-md)" }}><span className="npslack" aria-hidden="true"><Icon n="slack" size={16} /></span>
          <span><b className="t2" style={{ display: "block" }}>Slack</b><span className="t1 muted" aria-live="polite">{connecting ? "Finish in the Slack window: pick your Slack workspace and click Allow." : slackOn ? `Connected to ${d.slack.connected!.team}${d.slack.connected!.user ? ` as @${d.slack.connected!.user}` : ""} · Kumiban sends you DMs` : "Get questions for you, answers, mentions and reminders as DMs from the Kumiban app"}</span></span>
        </span>
        {connecting ? <span className="row t2 muted" style={{ gap: "var(--s-sm)" }}><span className="spin" aria-hidden="true" />Connecting…</span>
          : slackOn ? <span className="row" style={{ gap: "var(--s-xs)" }}><button type="button" className="btn ghost sm" onClick={() => void test()}>Send a test DM</button><button type="button" className="btn sm" onClick={() => void disconnect()}>Disconnect</button></span>
          : <button type="button" className="btn pri sm" onClick={() => { setConnecting(true); location.assign(slackInstallUrl(ws?.id)); }}>Connect Slack</button>}
      </div>}
      {d.slack.available && !slackOn && !connecting && <div className="npslackhint t1 muted">You’ll pick your Slack workspace and allow the Kumiban app. It sends you DMs and answers the ones you send it; it can’t read your channels.</div>}
      {!d.verified && <p className="t2 muted">Verify your email address to get emails. Until then Kumiban only sends the verification email.</p>}
      {/* the workspace's channels are a separate thing, in Settings › Slack */}
      {d.slack.available && ws && <p className="t1 muted npchan">{onSlackTab ? <>To post to Slack channels for the whole of {ws.name}, use <button type="button" className="lnk2" onClick={onSlackTab}>Settings › Slack</button>.</> : `Owners and admins can also post ${ws.name}’s events to Slack channels.`}</p>}
      <div className="nptbl-wrap"><table className="nptbl">
        <thead><tr><th scope="col"><span className="sr">Notification</span></th><th scope="col">In Kumiban</th>{pushAvail && <th scope="col">Push</th>}<th scope="col">Email</th>{d.slack.available && <th scope="col">Slack</th>}</tr></thead>
        {GROUPS.map(([g, rows]) => <tbody key={g}><tr className="npgrp"><th scope="rowgroup" colSpan={2 + (pushAvail ? 1 : 0) + (d.slack.available ? 1 : 0)}>{g}</th></tr>
          {rows.map(([k, l]) => <tr key={k}><td>{l}{HINT[k] && <span className="nphint">{HINT[k]}</span>}</td>
            <td><input type="checkbox" checked disabled aria-label={`${l} in Kumiban (always on)`} /></td>
            {pushAvail && <td><input type="checkbox" checked={!!d.prefs.events[k].push} disabled={!pushOn} title={pushOn ? undefined : "Turn push on for a device first"} onChange={(e) => setEv(k, "push", e.target.checked)} aria-label={`${l} as push`} /></td>}
            <td><input type="checkbox" checked={d.prefs.events[k].email} onChange={(e) => setEv(k, "email", e.target.checked)} aria-label={`${l} by email`} /></td>
            {d.slack.available && <td><input type="checkbox" checked={slackOn && d.prefs.events[k].slack} disabled={!slackOn} onChange={(e) => setEv(k, "slack", e.target.checked)} aria-label={`${l} on Slack`} /></td>}
          </tr>)}</tbody>)}
      </table></div>
      <div className="stack" role="group" aria-labelledby="s-hours" style={{ gap: "var(--s-xs)" }}><b id="s-hours" className="t2">Active hours</b>
        <div className="row wrap" style={{ gap: "var(--s-sm)" }}>
          <Select small label="From" value={String(d.prefs.activeFrom)} onChange={(v) => save({ ...d.prefs, activeFrom: Number(v) })} options={HOUR_OPTS} />
          <span className="t2 muted">to</span>
          <Select small label="To" value={String(d.prefs.activeTo)} onChange={(v) => save({ ...d.prefs, activeTo: Number(v) })} options={HOUR_OPTS} />
          <label className="row" style={{ gap: "var(--s-xs)", fontSize: "var(--fs-sm)" }}><input type="checkbox" checked={d.prefs.weekdaysOnly} onChange={(e) => save({ ...d.prefs, weekdaysOnly: e.target.checked })} /> Weekdays only</label>
        </div>
        <span className="t1 muted">Hours and times in emails and Slack are in your time zone, {zone}. {onZone ? <button type="button" className="lnk2" onClick={onZone}>Change it under Time zone</button> : <a href="#time-zone">Change it under Time zone</a>}.</span>
        <span className="sample">Email and Slack only go out inside your active hours. Anything that arrives outside them waits, and you get one summary when your hours start. Email also waits until you’ve been away from Kumiban for 10 minutes.</span>
      </div>
    </section>
    {ws && <MutedBoards ws={ws} />}
  </>);
}

// 1.20.0 (prototype notifyPane › Muted boards): your muted boards in this workspace, each with Unmute
function MutedBoards({ ws }: { ws: WorkspaceRef }) {
  const toast = useToast();
  const [list, setList] = useState<{ id: string; name: string; color: string }[] | null>(null);
  useEffect(() => { loadMutedBoards(ws.id).then((r) => setList(r.boards), () => setList([])); }, [ws.id]);
  const unmute = async (b: { id: string; name: string }) => {
    try { await unmuteBoard(b.id); setList((l) => (l ?? []).filter((x) => x.id !== b.id)); toast(`${b.name} unmuted`); }
    catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't unmute. Try again."); }
  };
  return (
    <div className="box stack" style={{ gap: "var(--s-xs)" }}><b className="t2">Muted boards</b><span className="t2 muted">Nothing from these boards comes to your bell, email or Slack, except decisions waiting on you, @mentions, replies to you and agents answering you in chat. Only you are affected.</span>
      {list && (list.length ? <ul className="mutelist">{list.map((b) => <li key={b.id}><span className="bsq" style={{ background: colorVar(b.color) }} /><span className="grow t2 ell">{b.name}</span><button type="button" className="btn sm" onClick={() => void unmute(b)}>Unmute</button></li>)}</ul>
        : <span className="t1 muted">None. To mute one, open the board’s menu › Mute notifications.</span>)}
    </div>
  );
}

// Push (SPEC §6.4 "Push", §11o item 1; replaces the 1.25.2 temporary control): the block between Minimal notifications and
// Slack, in the Slack block's shape. This device's state (turn on, waiting for the browser, on, blocked with Check again, no
// support, iPhone/iPad outside the installed app), then Your devices with Send a test push. Not drawn without push keys.
const DevIcon = ({ phone }: { phone: boolean }) => <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  {phone ? <><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /><circle cx="16.5" cy="6" r="2.6" fill="currentColor" stroke="none" /></> : <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M2 20h20" /></>}</svg>;
const ShareIcon = () => <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12" /><path d="M8 7l4-4 4 4" /><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></svg>;
export const isPhoneLabel = (label: string) => /iPhone|iPad|Android/i.test(label);

function PushBlock({ devices, localSub, reload }: { devices: PushDevice[] | null; localSub: boolean; reload: () => Promise<void> }) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [, recheck] = useState(0);
  const supported = isSupported(), ios = isIosNotInstalled();
  const mine = thisDeviceId();
  const onHere = localSub && !!devices?.some((x) => x.id === mine && !x.disabled);
  const blocked = supported && permission() === "denied";
  const on = async () => {
    setAsking(true);
    try { await turnOn(); await reload(); }
    catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn’t turn on push on this device. Try again."); }
    finally { setAsking(false); }
  };
  const off = async (x: PushDevice, here = false) => {
    try { await turnOff(x.id); toast(here ? "Push is off for this device." : x.disabled ? `Removed ${x.label || "that device"}.` : `Push is off for ${x.label || "that device"}.`); await reload(); }
    catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn’t turn it off. Try again."); }
  };
  const test = async () => {
    try { const r = await sendTest(); toast(`Test push sent to ${r.sent} device${r.sent === 1 ? "" : "s"}${r.failed ? `, ${r.failed} failed` : ""}`); await reload(); }
    catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn’t send the test push."); }
  };
  const check = () => { recheck((n) => n + 1); toast(permission() === "denied" ? "Notifications are still blocked in this browser." : "Notifications are allowed. Turn push on."); };
  const here = devices?.find((x) => x.id === mine);
  const ctl = ios ? <div className="pushnote" role="note"><ShareIcon /><span>On iPhone and iPad, push works in the installed app. Tap <b>Share</b>, then <b>Add to Home Screen</b>, open Kumiban from there and turn push on.</span></div>
    : !supported ? <span className="t2 muted">This browser can’t show push notifications. Use the installed app, or Chrome, Edge, Firefox or Safari.</span>
    : onHere ? <><span className="row t2" style={{ gap: 6, color: "var(--ok-ink)" }}><Icon n="check" size={16} /> On for this device</span><button type="button" className="btn sm ghost" onClick={() => here && void off(here, true)}>Turn off on this device</button></>
    : blocked ? <div className="pushnote bad" role="status"><Icon n="warn" size={16} /><span>Your browser blocked notifications for Kumiban. To turn push on, allow notifications for {location.host} in the browser’s site settings, then press Check again.</span><button type="button" className="btn sm" onClick={check}>Check again</button></div>
    : asking ? <><button type="button" className="btn sm pri" disabled>Waiting for your browser…</button><span className="t1 muted">Choose Allow in the prompt.</span></>
    : <button type="button" className="btn sm pri" onClick={() => void on()}>Turn on push on this device</button>;
  return (
    <div className="pushblk stack" style={{ gap: "var(--s-sm)" }}>
      <div className="row" style={{ gap: 10, alignItems: "flex-start" }}><span className="npslack" aria-hidden="true"><DevIcon phone /></span><span className="grow"><b className="t2">Push</b><span className="t2 muted" style={{ display: "block" }}>Decisions, answers and mentions on this device’s lock screen or desktop, inside your active hours.</span></span></div>
      <div className="row wrap" style={{ gap: "var(--s-sm)", paddingLeft: 42 }}>{ctl}</div>
      {!!devices?.length && <div className="pushdevs"><div className="row" style={{ justifyContent: "space-between" }}><b className="t1 muted" id="push-devs">Your devices</b><button type="button" className="btn sm ghost" title="Goes to all your devices now, even outside active hours" disabled={!devices.some((x) => !x.disabled)} onClick={() => void test()}>Send a test push</button></div>
        <ul aria-labelledby="push-devs">{devices.map((x) => <li key={x.id} className={`pushdev${x.disabled ? " off" : ""}`}><span className="pdic" aria-hidden="true"><DevIcon phone={isPhoneLabel(x.label)} /></span>
          <span className="grow" style={{ minWidth: 0 }}><span className="row" style={{ gap: 6 }}><b className="t2 ell">{x.label || "Unknown device"}</b>{x.id === mine && <span className="chip c-n">This device</span>}{x.disabled && <span className="chip c-bad">Turned off</span>}</span>
            <span className="t1 muted" style={{ display: "block" }}>{x.disabled ? "Stopped after 5 failed pushes. Turn push on again on that device to bring it back." : `Added ${shortDate(x.createdAt)} · ${x.lastUsedAt ? `last push ${ago(x.lastUsedAt)}` : "no push yet"}`}</span></span>
          <button type="button" className="btn sm ghost" aria-label={`${x.disabled ? "Remove" : "Turn off push for"} ${x.label || "this device"}`} onClick={() => void off(x, x.id === mine && !x.disabled)}>{x.disabled ? "Remove" : "Turn off"}</button></li>)}</ul></div>}
    </div>
  );
}
