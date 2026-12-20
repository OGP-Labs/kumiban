// SPDX-License-Identifier: FSL-1.1-MIT
// The signed-in app shell (SPEC §7 Top bar, Sidebar; §10 Layout; §7.1 Mobile). Later groups fill the placeholders.
import { CardMissing, CardPeekHost } from "./card-peek.tsx";
import { BillingBanner, planName } from "./billing.tsx";
import type { BillingBack } from "./billing.tsx";
import { isStaff } from "../../shared/access.ts";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import type { BoardRef, Card, Me, Theme, WorkspaceRef } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { SlugField, useSlugCheck } from "./ws-slug-field.tsx";
import type { SlugCheck } from "./ws-slug-field.tsx";
import { useSession } from "../integration/session.ts";
import { THEMES, applyTheme } from "./lib/theme.ts";
import { Icon, Logo } from "./components/icons.tsx";
import { Avatar, WsSquare } from "./components/avatars.tsx";
import { useToast } from "./components/toasts.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { Loading, NotFoundBody } from "./system.tsx";
import { AgentsPage } from "./agents.tsx";
import { OnboardingModal } from "./onboarding.tsx";
import { Settings } from "./settings.tsx";
import { ImportPage } from "./import.tsx";
import type { Tab } from "./settings.tsx";
import { useResend } from "./auth.tsx";
import { BoardDot, BoardsProvider, SidebarBoards, useBoards } from "./boards.tsx";
import { SearchPalette, isMac, useSearchShortcut } from "./search.tsx";
import { BoardRoute, useAgentRef } from "../integration/short-routes.tsx";
import { boardHref, isUuid } from "../integration/paths.ts";
import { DecisionsPage, useDecisionSummary, usePoll } from "./decisions.tsx";
import { NotificationBell } from "./notifications.tsx";
import "./decisions.css";
import { ChatPanel, ChatProvider, useChat } from "./chat.tsx";
import { connectLive } from "../integration/live.ts";
import { SHORTCUT_LIST, keyCaps, shortcutFor } from "./lib/shortcuts.ts";
import { runLastUndo } from "./components/toasts.tsx";
import { setOpenWs, splitWsPath, wsPath } from "../integration/ws-path.ts";
import { createWorkspace, resolveCard, resolveWorkspaceSlug, suggestWorkspaceSlug } from "../integration/workspace.ts";
import { loadDecisionSummaryAll } from "../integration/decisions.ts";
import { updateMe } from "../integration/account.ts";
import { signOutSession } from "../integration/auth.ts";
import { Home } from "./home.tsx";
import { useMenu } from "./components/menus.tsx";

// which workspace this device last had open (a per-device convenience)
export const setCurrentWs = (id: string) => { try { localStorage.setItem("kb-ws", id); } catch { /* private mode */ } };
export function currentWs(me: Me): WorkspaceRef | undefined {
  let id: string | null = null;
  try { id = localStorage.getItem("kb-ws"); } catch { /* private mode */ }
  return me.workspaces.find((w) => w.id === id) ?? me.workspaces[0];
}


// Settings › Layout "Open the workspace on": the first time a workspace opens in this tab (after sign-in, or on switching
// to it), Home goes to Decisions when the workspace says so; the Home link works as usual after that
const opened = new Set<string>();
const BILLING_ANCHORS = new Set(["#invoices", "#card", "#boards"]); // email anchors: sections of Settings › Billing (1.20.1; ids since 1.21.0)
const firstOpenOnDecisions = (ws: WorkspaceRef) => ws.startPage === "decisions" && !opened.has(ws.id);

export function Shell() {
  const { me, reload } = useSession();
  const loc = useLocation();
  const [q, setQ] = useSearchParams();
  const [drawer, setDrawer] = useState(false);
  const [settings, setSettings] = useState<Tab | null>(null);
  // 1.21.0: back from Stripe Checkout (?checkout=success|cancel) and the email anchor, for Settings › Billing
  const [billBack, setBillBack] = useState<BillingBack>({ checkout: null, anchor: null });
  const [ghRefused, setGhRefused] = useState(false);
  const shellToast = useToast();
  const [palette, setPalette] = useState(false);
  const openPalette = useCallback(() => setPalette(true), []);
  useSearchShortcut(openPalette);
  // global keys (SPEC §8): ? shortcuts, B switch board, [ sidebar, Z undo; the board owns the card keys
  const [keys, setKeys] = useState(false);
  const [switcher, setSwitcher] = useState(false);
  const [newWs, setNewWs] = useState(false);
  // the hidden sidebar is kept on this device (prototype S.prefs.side)
  const [noSide, setNoSideState] = useState(() => { try { return localStorage.getItem("kb-side") === "0"; } catch { return false; } });
  const noSideNow = useRef(noSide);
  const setNoSide = useCallback((v: boolean) => { noSideNow.current = v; setNoSideState(v); try { localStorage.setItem("kb-side", v ? "0" : "1"); } catch { /* private mode */ } }, []);
  const boardsOffNow = useRef(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      const a = shortcutFor(e)?.action;
      if (a === "help") { e.preventDefault(); setKeys(true); }
      // B: the Switch board quick switcher (SPEC §8); a Decisions-first workspace has no boards to switch to
      else if (a === "boards") { if (!boardsOffNow.current) { e.preventDefault(); setSwitcher(true); } }
      else if (a === "sidebar") {
        e.preventDefault();
        if (window.matchMedia("(max-width:760px)").matches) { setDrawer((x) => !x); return; }
        const hide = !noSideNow.current;
        setNoSide(hide);
        // prototype shell.js: [ that hides the sidebar says how to bring it back, every time (the ☰ button doesn't)
        if (hide) shellToast("Sidebar hidden. Press [ or the ☰ button to bring it back.");
      }
      else if (a === "undo") { if (runLastUndo()) e.preventDefault(); }
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [setNoSide, shellToast]);
  useEffect(() => { setPalette(false); setSwitcher(false); }, [loc.pathname]);
  useEffect(() => { setDrawer(false); }, [loc.pathname]);
  // /w/<short-name>/… (1.3.0): the address names the workspace. An earlier short name, a uuid (old ?ws= links)
  // or a workspace this person isn't in is asked of the server; it answers 404 alike for "no such" and "not yours".
  const { ws: ref = "" } = useParams();
  const nav = useNavigate();
  const found = me?.workspaces.find((w) => w.slug === ref);
  const [lost, setLost] = useState("");
  const reloaded = useRef(false);
  useEffect(() => {
    if (!me || found || !ref) return;
    const to = (slug: string) => { const rest = splitWsPath(loc.pathname)?.rest ?? ""; nav(`${wsPath(rest, slug)}${loc.search}${loc.hash}`, { replace: true }); };
    const byId = me.workspaces.find((w) => w.id === ref.toLowerCase());
    if (byId) { to(byId.slug); return; }
    let live = true;
    resolveWorkspaceSlug<{ workspace: { id: string; slug: string } }>(encodeURIComponent(ref)).then((r) => {
      if (!live) return;
      if (me.workspaces.some((w) => w.id === r.workspace.id)) to(r.workspace.slug);
      else if (!reloaded.current) { reloaded.current = true; void reload(); } // joined in another tab: me is behind
      else setLost(ref);
    }, () => { if (live) setLost(ref); });
    return () => { live = false; };
  }, [me, found, ref]); // eslint-disable-line react-hooks/exhaustive-deps
  // an address naming no workspace of yours shows the not-found page inside the workspace you had open (prototype
  // notFoundView in the shell)
  const missing = !found && !!me && lost === ref && me.workspaces.length > 0;
  const shown = found ?? (missing && me ? currentWs(me) : undefined);
  if (shown) setOpenWs(shown.slug); // before the pages below build their links
  useEffect(() => { if (shown) { setCurrentWs(shown.id); connectLive(shown.id); } }, [shown?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // links from emails and Slack: /settings/notifications → /app?settings=notifications opens Settings › Notifications
  // back from connecting Google (?settings=account&google=…) or from an export link that no longer works (?settings=workspace&export=gone)
  useEffect(() => {
    const t = q.get("settings");
    if (t !== "account" && t !== "workspace" && t !== "billing") return;
    const g = q.get("google"), x = q.get("export"), paid = q.get("checkout");
    // billing emails link to ?settings=billing#boards / #card / #invoices (1.21.0); links sent before it say
    // ?settings=workspace#… (1.20.1) and still open Billing. The anchor is kept for Billing to scroll to its section.
    const hash = window.location.hash, anchor = BILLING_ANCHORS.has(hash) ? hash.slice(1) : null;
    const tab = t === "workspace" && anchor ? "billing" : t;
    q.delete("settings"); q.delete("google"); q.delete("export"); q.delete("checkout"); setQ(q, { replace: true }); setSettings(tab);
    // back from Stripe Checkout: the Billing page shows the state (1.21.0, replaces the 1.19.0 toast); "done" is the 1.19.0 return
    if (tab === "billing") setBillBack({ checkout: paid === "success" || paid === "done" ? "paid" : paid === "cancel" ? "cancel" : null, anchor });
    if (g) shellToast(g === "connected" ? "Google connected. You can sign in with it now." : g === "taken" ? "That Google account is already used by another Kumiban account." : "Couldn't connect Google. Try again.");
    if (x === "gone") shellToast("That export link has expired or isn't yours. Ask for a new export here.");
  }, [q, setQ]);
  // back from installing the GitHub App: /w/<ws>?settings=github&github=connected|denied|error
  useEffect(() => {
    if (q.get("settings") !== "github") return;
    const r = q.get("github");
    q.delete("settings"); q.delete("github"); setQ(q, { replace: true }); setSettings("github");
    // refused (not an admin of the account): said inline in the GitHub tab, not as a toast
    setGhRefused(r === "not_admin");
    if (r && r !== "not_admin") shellToast(r === "connected" ? "GitHub connected. Pick repositories from it in Linked repository." : r === "denied" ? "GitHub wasn't connected." : "Couldn't connect GitHub. Try again from Settings › GitHub.");
  }, [q, setQ]);
  // back from connecting Slack to the workspace (1.12.0): /w/<ws>?settings=slack&slack=connected|denied|error
  useEffect(() => {
    if (q.get("settings") !== "slack") return;
    const r = q.get("slack");
    q.delete("settings"); q.delete("slack"); setQ(q, { replace: true }); setSettings("slack");
    if (r) shellToast(r === "connected" ? "Slack connected. Add the channels Kumiban posts to." : r === "denied" ? "Slack wasn't connected." : "Couldn't connect Slack. Try again from Settings › Slack.");
  }, [q, setQ]);
  // Notifications is its own tab now; the old links land on it
  // from Kumiban for Slack's Add to Slack (not an owner or admin): your own DMs connect here
  useEffect(() => {
    if (q.get("settings") !== "notifications") return;
    const fromApp = q.get("from") === "slack-app";
    q.delete("settings"); q.delete("from"); setQ(q, { replace: true }); setSettings("notifications");
    if (fromApp) shellToast("Connect Slack here for your own DMs. An owner or admin connects channels.");
  }, [q, setQ]);
  // a ?ws=<uuid> left on a /w/ address (1.2.0 links): the address names the workspace now, so drop it
  useEffect(() => { if (q.has("ws")) { q.delete("ws"); setQ(q, { replace: true }); } }, [q, setQ]);
  // hooks before the early returns below, so every render calls the same hooks in the same order
  useEffect(() => { if (shown) opened.add(shown.id); }, [shown?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!me) return null;
  if (!me.workspaces.length) return <Navigate to="/welcome" replace />;
  if (!shown) return <Loading />;
  const ws = shown;
  // switching workspace changes the address (to the other workspace's Home)
  const switchTo = (w: WorkspaceRef) => { setCurrentWs(w.id); nav(wsPath("", w)); };
  const ob = q.get("onboarding");

  const closeOb = () => { q.delete("onboarding"); setQ(q, { replace: true }); };

  const sub = splitWsPath(loc.pathname)?.rest ?? "";
  const onBoard = sub.startsWith("/boards/") || sub.startsWith("/b/");
  const onDecisions = sub.startsWith("/decisions");
  const boardsOff = ws.decisionsOnly; // Decisions-first: Home, boards and cards redirect to Decisions
  boardsOffNow.current = boardsOff;
  return (
    <BoardsProvider ws={ws}>
    <ChatProvider key={ws.id} ws={ws}>
    <CardPeekHost />
    <div className={`shell${drawer ? " open" : ""}${noSide ? " noside" : ""}`}>
      <Sidebar ws={ws} me={me} onSwitch={switchTo} onSettings={() => setSettings("workspace")} onNewWs={() => setNewWs(true)} />
      {drawer && <div className="scrim" onClick={() => setDrawer(false)} aria-hidden="true" />}
      <div className="content">
        <header className="top">
          <button type="button" className="btn ghost icon menu" aria-label="Open menu" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><Icon n="menu" /></button>
          <button type="button" className="btn ghost icon dmenu" aria-label={noSide ? "Show sidebar" : "Hide sidebar"} aria-expanded={!noSide} title="Toggle sidebar ( [ )" aria-keyshortcuts="[" onClick={() => setNoSide(!noSide)}><Icon n="menu" size={18} /></button>
          <Link to={wsPath("")} className="logo mlogo" aria-label="Kumiban home"><Logo size={22} /></Link>
          <div className="sbox">
            <button type="button" className="search sbtn" onClick={openPalette} aria-label="Search cards, decisions, boards and agents" aria-haspopup="dialog" aria-keyshortcuts={isMac() ? "Meta+K /" : "Control+K /"}>
              <Icon n="search" size={15} /><span className="grow ell">Search {ws.name}</span><kbd>{isMac() ? "⌘K" : "Ctrl K"}</kbd>
            </button>
          </div>
          <div className="row end tright">
            <button type="button" className="btn ghost icon msearch" aria-label="Search" aria-haspopup="dialog" onClick={openPalette}><Icon n="search" /></button>
            <ChatButton />
            <NotificationBell ws={ws} />
            <AccountMenu me={me} onSettings={setSettings} onKeys={() => setKeys(true)} />
          </div>
        </header>
        <main className={`main${onBoard ? " wide" : ""}${onDecisions ? " wide dfill" : ""}`} id="main">
          <VerifyBanner me={me} onChangeEmail={() => setSettings("account")} />
          {me.config.billing && isStaff(ws.role) && <BillingBanner key={ws.id} ws={ws} onSettings={() => setSettings("billing")} />}
          {missing ? <NotFoundBody inApp /> : <Routes>
            <Route index element={boardsOff || firstOpenOnDecisions(ws) ? <Navigate to={wsPath("/decisions")} replace /> : <Home ws={ws} me={me} />} />
            <Route path="b/:prefix/:slug?" element={boardsOff ? <Navigate to={wsPath("/decisions")} replace /> : <BoardRoute />} />
            <Route path="card/:ref" element={boardsOff ? <Navigate to={wsPath("/decisions")} replace /> : <CardLink />} />
            <Route path="decisions" element={<DecisionsPage ws={ws} />} />
            <Route path="decisions/:id" element={<DecisionsPage ws={ws} />} />
            <Route path="chat" element={<ChatRoute ws={ws} />} />
            <Route path="chat/:agentId" element={<ChatRoute ws={ws} />} />
            <Route path="agents/*" element={<AgentsPage ws={ws} />} />
            <Route path="import" element={<ImportPage ws={ws} />} />
            <Route path="*" element={<NotFoundBody inApp />} />
          </Routes>}
        </main>
      </div>
      <SearchPalette ws={ws} open={palette} onClose={() => setPalette(false)} onPeople={() => setSettings("members")} onSettings={() => setSettings("account")} onKeys={() => setKeys(true)} />
      {settings && <Settings ws={ws} me={me} tab={settings} billBack={billBack} onBillBack={setBillBack} onTab={setSettings} onClose={() => { setSettings(null); setGhRefused(false); setBillBack({ checkout: null, anchor: null }); }} onChanged={reload} githubRefused={ghRefused} />}
      {(ob === "2" || ob === "3") && <OnboardingModal ws={ws} step={ob === "2" ? 2 : 3} onStep={(s) => { q.set("onboarding", String(s)); setQ(q, { replace: true }); }} onClose={closeOb} />}
      <ChatPanel ws={ws} />
      {!boardsOff && <SwitchBoard open={switcher} onClose={() => setSwitcher(false)} />}
      <CreateWorkspace me={me} open={newWs} onClose={() => setNewWs(false)} />
      <Dialog open={keys} onClose={() => setKeys(false)} title="Keyboard shortcuts" className="sheet tiny keysdlg">
        <div className="dlgb">
          <dl className="keys">{SHORTCUT_LIST.map(([what, k]) => <div key={what}><dt>{what}</dt><dd><KeyCapsView v={k} /></dd></div>)}</dl>
          <p className="small muted" style={{ margin: 0 }}>Same keys as Trello. Card keys act on the card under your mouse or the one selected with the arrow keys.</p>
        </div>
      </Dialog>
    </div>
    </ChatProvider>
    </BoardsProvider>
  );
}

function Sidebar({ ws, me, onSwitch, onSettings, onNewWs }: { ws: WorkspaceRef; me: Me; onSwitch: (w: WorkspaceRef) => void; onSettings: () => void; onNewWs: () => void }) {
  const m = useMenu();
  const dec = useDecisionSummary(ws);
  const counts = useNewCounts();
  const elsewhere = new Map([...counts].filter(([id]) => id !== ws.id));
  return (
    <nav className="side" aria-label="Main">
      <div className="slogo"><Link to={wsPath("")} className="logo" aria-label="Kumiban home"><Logo size={22} /></Link></div>
      <div ref={m.box} className="wsbox" onKeyDown={m.onKeyDown}>
        <button ref={m.btn} type="button" className="wsbtn" aria-haspopup="menu" aria-expanded={m.open} aria-label={`Switch workspace: ${ws.name}${elsewhere.size ? ", new decisions waiting on you in another workspace" : ""}`} onClick={() => m.setOpen(!m.open)}>
          <WsSquare w={ws} />
          <span className="grow" style={{ minWidth: 0 }}><b className="nm">{ws.name}</b><span className="rl">{ws.role.charAt(0).toUpperCase() + ws.role.slice(1)}{ws.plan ? ` · ${planName(ws.plan)}` : ""}</span></span>
          {elsewhere.size > 0 && <span className="wsnew" title="New decisions waiting on you in another workspace" aria-hidden="true" />}
          <Icon n="chev" size={12} />
        </button>
        {m.open && (
          <div className="pop wspop" role="menu" style={{ left: 0, right: 0, top: "calc(100% - 2px)", minWidth: 220 }}>
            <div className="lbl" aria-hidden="true">Workspaces</div>
            {me.workspaces.map((w) => (
              <button key={w.id} type="button" role="menuitemradio" aria-checked={w.id === ws.id} className="mi" onClick={() => { onSwitch(w); m.setOpen(false); }}>
                <WsSquare w={w} /><span className="grow ell">{w.name}</span>{(counts.get(w.id) ?? 0) > 0 && <span className="badge wsbadge" aria-label={`${counts.get(w.id)} new decision${(counts.get(w.id) ?? 0) > 1 ? "s" : ""}`}>{counts.get(w.id)}</span>}{w.id === ws.id && <Icon n="check" size={14} />}
              </button>
            ))}
            <div className="sep" />
            <button type="button" role="menuitem" className="mi" onClick={() => { m.setOpen(false); onNewWs(); }}><Icon n="plus" size={15} />Create workspace</button>
            <button type="button" role="menuitem" className="mi" onClick={() => { m.setOpen(false); onSettings(); }}><Icon n="gear" size={15} />Workspace settings</button>
          </div>
        )}
      </div>
      {!ws.decisionsOnly && <NavLink end to={wsPath("")} className="nav"><Icon n="home" size={15} /><span className="grow">Home</span></NavLink>}
      <NavLink to={wsPath("/decisions")} className="nav"><Icon n="decision" size={15} /><span className="grow">Decisions</span>{dec.new > 0 && <NBadge n={dec.new} label={`${dec.new} new`} title={`${dec.new} new waiting on you`} />}</NavLink>
      <SideChat />
      <NavLink to={wsPath("/agents")} className="nav"><Icon n="agent" size={15} /><span className="grow">Agents</span></NavLink>
      {!ws.decisionsOnly && <SidebarBoards />}
    </nav>
  );
}

// new decisions waiting on you per workspace, from GET /me/decisions/summary; refreshed with the sidebar's own counts.
// The switcher's dot (prototype otherWait, 1.3.2) is for the other workspaces; its menu shows every workspace's count
// as a badge (prototype wspop .badge, 1.21.0: the amber decision badge with a label), the open one too
function useNewCounts() {
  const [ids, setIds] = useState<Map<string, number>>(() => new Map());
  const load = useCallback(() => { loadDecisionSummaryAll<{ workspaces: { id: string; new: number }[] }>().then((r) => setIds(new Map(r.workspaces.filter((w) => w.new > 0).map((w) => [w.id, w.new]))), () => {}); }, []);
  useEffect(load, [load]);
  usePoll(load);
  useEffect(() => { window.addEventListener("kb-decisions", load); return () => window.removeEventListener("kb-decisions", load); }, [load]);
  return ids;
}

// a sidebar count that pops (prototype .badge.pop-in, popBadge) each time it goes up; a new key replays the animation
function NBadge({ n, label, title }: { n: number; label: string; title?: string }) {
  const prev = useRef(n);
  const [pop, setPop] = useState(0);
  useEffect(() => { if (n > prev.current) setPop((k) => k + 1); prev.current = n; }, [n]);
  return <span key={pop} className={`nbadge2${pop ? " popin" : ""}`} aria-label={label} title={title}>{n}</span>;
}

// Chat is a panel, not a page: the sidebar item toggles it (never highlighted) and shows the unread count
function SideChat() {
  const chat = useChat();
  // a side-panel icon on the right (on hover, faint on touch, kept while open) says it opens a panel, not a page
  const tip = chat.open ? "Close the chat panel" : "Open chat in a side panel";
  return <button type="button" className={`nav snchat${chat.open ? " on" : ""}`} aria-pressed={chat.open} title={tip} onClick={chat.toggle}><Icon n="chat" size={15} /><span className="grow">Chat</span>{chat.unread > 0 && <NBadge n={chat.unread} label={`${chat.unread} unread`} />}<span className="pico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M15 4v16" /><rect className="npf" x="15" y="4" width="6" height="16" rx="0" fill="currentColor" stroke="none" /></svg></span></button>;
}
function ChatButton() {
  const chat = useChat();
  return <button type="button" className={`btn ghost icon chtop${chat.open ? " on" : ""}`} aria-label={chat.unread ? `Chat, ${chat.unread} unread` : "Chat"} aria-pressed={chat.open} title="Chat with agents" onClick={chat.toggle}><Icon n="chat" />{chat.unread > 0 && <i className="adot" aria-hidden="true" />}</button>;
}
// /w/<ws>/chat opens the panel over Home
function ChatRoute({ ws }: { ws: WorkspaceRef }) {
  const chat = useChat();
  const { agentId = "" } = useParams();
  const [q] = useSearchParams();
  // /w/<ws>/chat/<agent-slug> or ?agent=<slug> opens that conversation; a uuid is not found (1.3.2)
  const raw = agentId || q.get("agent") || "";
  const { id, missing } = useAgentRef(ws.id, raw, (slug) => `${wsPath()}/chat/${slug}`);
  const [done, setDone] = useState(false);
  useEffect(() => { if (!raw) { chat.show(undefined); setDone(true); } else if (id) { chat.show(id); setDone(true); } else if (missing) setDone(true); }, [raw, id, missing]); // eslint-disable-line react-hooks/exhaustive-deps
  if (missing) return <NotFoundBody inApp />;
  return done ? <Navigate to={wsPath("")} replace /> : null;
}

function AccountMenu({ me, onSettings, onKeys }: { me: Me; onSettings: (t: Tab) => void; onKeys: () => void }) {
  const m = useMenu();
  const { reload, setMe } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const setTheme = async (t: Theme) => { applyTheme(t); try { await updateMe({ theme: t }); await reload(); } catch { toast("Couldn't save the theme."); } };
  const signOut = async () => { await signOutSession(); setMe(null); nav("/signin", { replace: true }); };
  return (
    <div ref={m.box} style={{ position: "relative" }} onKeyDown={m.onKeyDown}>
      <button ref={m.btn} type="button" className="avbtn" aria-label={`Account menu for ${me.user.name}`} aria-haspopup="menu" aria-expanded={m.open} onClick={() => m.setOpen(!m.open)}><Avatar u={me.user} size={30} /></button>
      {m.open && (
        <div className="pop" role="menu" style={{ right: 0, left: "auto", top: "calc(100% + 6px)", width: 280, transformOrigin: "top right" }}>
          <div className="lbl"><b className="ink">{me.user.name}</b><br /><span style={{ wordBreak: "break-all" }}>{me.user.email}</span></div>
          <div className="sep" />
          <div className="lbl" id="am-theme">Theme</div>
          <div className="throw" role="radiogroup" aria-labelledby="am-theme">
            {THEMES.map((t) => <button key={t.id} type="button" role="radio" className={`thsw${me.user.theme === t.id ? " on" : ""}`} aria-checked={me.user.theme === t.id} title={`${t.label} — ${t.hint}`} onClick={() => void setTheme(t.id)}><ThemeMini t={t.id} />{t.label}</button>)}
          </div>
          <div className="sep" />
          <button type="button" role="menuitem" className="mi" onClick={() => { m.setOpen(false); onSettings("account"); }}><Icon n="gear" size={15} />Settings</button>
          <button type="button" role="menuitem" className="mi" onClick={() => { m.setOpen(false); onKeys(); }}><Icon n="kbd" size={15} />Keyboard shortcuts<kbd className="end">?</kbd></button>
          <a role="menuitem" className="mi" href={me.config.sourceUrl} target="_blank" rel="noopener noreferrer"><Icon n="code" size={15} />Source code<span className="end muted small">FSL</span></a>
          <button type="button" role="menuitem" className="mi" onClick={() => void signOut()}><Icon n="out" size={15} />Sign out</button>
        </div>
      )}
    </div>
  );
}

// the prototype's theme preview (thMini): sidebar strip, page, accent bar and two cards in that theme's own colours.
// These are previews of other themes, so they take each theme's values (in tokens.css) as data, like avatar colours.
const TH_MINI: Record<string, [string, string, string, string, string]> = {
  light: ["#F7F7F5", "#FFFFFF", "#FFFFFF", "#D93A3F", "#EFEEEA"], dark: ["#111214", "#17181B", "#1F2125", "#FF6369", "#1B1C20"],
  crisp: ["#15161A", "#FAFAFB", "#FFFFFF", "#D93A3F", "#E4E5EA"], warm: ["#F4F1EA", "#FFFDF8", "#FFFFFF", "#D93A3F", "#ECE7DC"],
};
function MiniIn({ t }: { t: string }) {
  const [sb, pg, cd, ac, ln] = TH_MINI[t] ?? TH_MINI.light!;
  return (<>
    <i className={`s${t === "crisp" ? " flat" : ""}`} style={{ background: sb }} />
    <span className="m" style={{ background: pg }}><i className="a" style={{ background: ac }} /><i className="c" style={{ background: cd, boxShadow: `0 0 0 1px ${ln}` }} /><i className="c" style={{ background: cd, boxShadow: `0 0 0 1px ${ln}` }} /></span>
  </>);
}
export function ThemeMini({ t }: { t: Theme }) {
  if (t === "system") return <span className="thmini" aria-hidden="true"><span className="half"><MiniIn t="light" /></span><span className="half"><MiniIn t="dark" /></span></span>;
  return <span className="thmini" aria-hidden="true"><MiniIn t={t} /></span>;
}

function VerifyBanner({ me, onChangeEmail }: { me: Me; onChangeEmail: () => void }) {
  const [hidden, setHidden] = useState(() => { try { return sessionStorage.getItem("kb-vb") === "1"; } catch { return false; } });
  const { resend } = useResend(`Sent a new link to ${me.user.email}`);
  if (me.user.verified || hidden) return null;
  const hide = () => { try { sessionStorage.setItem("kb-vb", "1"); } catch { /* private mode */ } setHidden(true); };
  return (
    <div className="vbanner" role="region" aria-label="Verify your email">
      <Icon n="mail" size={16} />
      <span className="grow">Verify your email to get decisions and mentions by email. We sent a link to <b>{me.user.email}</b>.</span>
      <button type="button" className="btn sm" onClick={resend}>Resend</button>
      <button type="button" className="btn sm ghost" onClick={onChangeEmail}>Change email</button>
      <button type="button" className="btn sm ghost icon" aria-label="Hide until next time" onClick={hide}><Icon n="x" size={14} /></button>
    </div>
  );
}

// /w/<ws>/card/PAY-12: the card's deep link (Copy link) opens it over its board; the ref resolves within this workspace
// (an old prefix or a moved card's old number too). Never a uuid (1.3.2): that is not found.
function CardLink() {
  const { ref = "" } = useParams();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const file = sp.get("file"); // a copied file link (?file=<name>) opens that file once the card is up
  const { ws } = useBoards();
  const [missing, setMissing] = useState<"page" | "card" | null>(null);
  useEffect(() => {
    if (isUuid(ref) || !/^[A-Za-z0-9]{1,5}-\d{1,9}$/.test(ref)) { setMissing("page"); return; }
    resolveCard<{ card: { ref: string; board: { prefix: string; name: string } } }>(ws.id, encodeURIComponent(ref))
      .then((r) => nav(boardHref(r.card.board, `?card=${encodeURIComponent(r.card.ref)}${file ? `&file=${encodeURIComponent(file)}` : ""}`), { replace: true }), () => setMissing("card"));
  }, [ref, nav, ws.id, file]);
  // 1.22.0 (SPEC §11m item 10): Card not found, one wording for deleted, not visible and mistyped; Close goes back
  // a uuid or a malformed address stays the normal Page not found (1.3.2)
  if (missing === "page") return <NotFoundBody inApp />;
  return missing ? <CardMissing cardRef={ref.toUpperCase()} onClose={() => (window.history.state?.idx > 0 ? nav(-1) : nav(wsPath(""), { replace: true }))} /> : <Loading />;
}

// B · Switch board (SPEC §8 quick switcher; the earlier single-file prototype's switchModal): type to narrow, starred
// boards first, Enter opens the highlighted one, ↑/↓ move
function SwitchBoard({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <Dialog open={open} onClose={onClose} label="Switch board" className="tiny swdlg">{open && <SwitchBody onClose={onClose} />}</Dialog>;
}
// prototype screens/shell.js keyCaps (design update 2026-12-20): one key per cap, a muted word between groups
function KeyCapsView({ v }: { v: string }) {
  const c = keyCaps(v, isMac());
  return <span className="kcaps">{c.groups.map((g, i) => <Fragment key={i}>{i > 0 && <span className="kor">{c.sep}</span>}{g.map((k) => <kbd key={k}>{k}</kbd>)}</Fragment>)}</span>;
}

function SwitchBody({ onClose }: { onClose: () => void }) {
  const { boards } = useBoards();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const t = q.trim().toLowerCase();
  const list = (boards ?? []).filter((b) => !t || b.name.toLowerCase().includes(t)).sort((a, b) => Number(b.starred) - Number(a.starred));
  const at = Math.min(sel, Math.max(0, list.length - 1));
  const go = (b: BoardRef) => { onClose(); nav(boardHref(b)); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); const b = list[at]; if (b) go(b); }
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && list.length) { e.preventDefault(); setSel((at + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length); }
  };
  return (<>
    <div className="swin"><input className="in" data-autofocus value={q} placeholder="Jump to a board…" aria-label="Find a board" autoComplete="off" spellCheck={false}
      role="combobox" aria-expanded="true" aria-controls="sw-list" aria-activedescendant={list[at] ? `sw-${at}` : undefined} onChange={(e) => { setQ(e.target.value); setSel(0); }} onKeyDown={onKey} /></div>
    <div className="swlist" id="sw-list" role="listbox" aria-label="Boards">
      {list.map((b, i) => (
        <button key={b.id} id={`sw-${i}`} type="button" role="option" aria-selected={i === at} tabIndex={-1} className={`swit${i === at ? " on" : ""}`} onMouseMove={() => setSel(i)} onClick={() => go(b)}>
          <BoardDot color={b.color} /><span className="grow ell">{b.name}</span>{b.starred && <span className="swstar" aria-label="Starred"><Icon n="star" size={14} /></span>}
        </button>
      ))}
      {boards && !list.length && <div className="empty swnone">No boards match</div>}
    </div>
  </>);
}

// Create workspace (prototype settings.js wsModal): the name with its address under it, what a workspace is, a colour
const WS_COLORS = ["#3343B8", "#0F766E", "#B45309", "#7C3AED", "#BE123C", "#0369A1", "#4D7C0F", "#475569"];
function CreateWorkspace({ me, open, onClose }: { me: Me; open: boolean; onClose: () => void }) {
  return <Dialog open={open} onClose={onClose} title="Create workspace" className="sheet narrow">{open && <CreateWorkspaceBody me={me} onClose={onClose} />}</Dialog>;
}
function CreateWorkspaceBody({ me, onClose }: { me: Me; onClose: () => void }) {
  const { reload } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const [name, setName] = useState("");
  // the short name follows the name until Change opens the field, as in onboarding
  const [auto, setAuto] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  const [color, setColor] = useState(WS_COLORS[me.workspaces.length % WS_COLORS.length] as string);
  const [err, setErr] = useState<{ field?: string | undefined; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (slug !== null || !name.trim()) { setAuto(""); return; }
    let live = true;
    const t = setTimeout(() => { suggestWorkspaceSlug<SlugCheck>(encodeURIComponent(name.trim())).then((r) => { if (live) setAuto(r.slug); }, () => {}); }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [name, slug]);
  const check = useSlugCheck(slug ?? "", undefined, slug === null);
  const submit = async () => {
    const n = name.trim();
    if (!n) { setErr({ field: "name", msg: "Name your workspace." }); return; }
    if (slug !== null && check && !check.ok) { setErr({ field: "slug", msg: check.reason === "taken" ? `${check.slug} is taken.` : check.message ?? "Pick another short name." }); return; }
    setBusy(true); setErr(null);
    try {
      const r = await createWorkspace<{ workspace: { id: string; slug: string } }>({ name: n, color, ...(slug ? { slug } : {}) });
      setCurrentWs(r.workspace.id);
      await reload();
      onClose();
      nav(wsPath("", r.workspace.slug));
      toast(`${n} created`);
    } catch (e) {
      setErr(e instanceof ApiErr ? { field: e.field === "name" || e.field === "slug" ? e.field : undefined, msg: e.message } : { msg: "Couldn't create the workspace. Try again." });
    } finally { setBusy(false); }
  };
  const nameErr = err?.field === "name" ? err.msg : null;
  return (
    <form className="dlgb ebgrid" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="stack ebfull nwname">
        <label className="f">Workspace name<input className="in" name="wname" data-autofocus required maxLength={60} placeholder="e.g. Contoso client team" value={name}
          aria-invalid={nameErr ? true : undefined} aria-describedby={nameErr ? "nw-name-err" : undefined} onChange={(e) => { setName(e.target.value); if (err?.field === "name") setErr(null); }} /></label>
        {nameErr && <span id="nw-name-err" className="ferr"><Icon n="alert" size={14} />{nameErr}</span>}
        {slug === null
          ? <span className="slugline muted">{auto ? <>Address: <span className="mono">{location.host}/w/{auto}</span> · <button type="button" className="lnk2" onClick={() => setSlug(auto)}>Change</button></> : "The address follows the name."}</span>
          : <SlugField id="nw-slug" value={slug} onChange={setSlug} check={check} err={err?.field === "slug" ? err.msg : undefined} />}
      </div>
      <p className="small muted ebfull" style={{ margin: 0 }}>Workspaces are separate: their own boards, people, agents and decisions. Invite people and connect agents after creating it.</p>
      <fieldset className="ebfull ebsw"><legend>Colour</legend><div className="row wrap">{WS_COLORS.map((c) => <button key={c} type="button" className={`sw${c === color ? " on" : ""}`} aria-pressed={c === color} aria-label={`Colour ${c}`} style={{ background: c }} onClick={() => setColor(c)} />)}</div></fieldset>
      {err && !err.field && <div className="formerr ebfull" role="alert">{err.msg}</div>}
      <div className="row ebfull" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn pri" aria-busy={busy || undefined} disabled={busy}>Create workspace</button></div>
    </form>
  );
}
