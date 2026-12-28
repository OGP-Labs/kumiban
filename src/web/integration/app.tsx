// SPDX-License-Identifier: FSL-1.1-MIT
// Routes and app-wide state: public config (first run, sign-up, Google), the signed-in person, maintenance.
import { TipLayer } from "../ui/components/tooltip.tsx";
import { Component, useCallback, useEffect, useState } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import type { Config, Me } from "./types.ts";
import { ApiErr } from "./errors.ts";
import { get, onApiError, patch, takeBoot } from "./api.ts";
import { SessionCtx as Ctx, here, useSession } from "./session.ts";
import { browserZone } from "../../shared/time-zone.ts";
import { applyTheme } from "../ui/lib/theme.ts";
import { Toasts } from "../ui/components/toasts.tsx";
import { CheckEmail, Forgot, InvitePage, Reset, Setup, SignIn, SignUp, Verify } from "../ui/auth.tsx";
import { Welcome } from "../ui/onboarding.tsx";
import { Consent } from "../ui/consent.tsx";
import { Shell, currentWs } from "../ui/shell.tsx";
import { fromApp } from "./ws-path.ts";
import { hasUuid, isUuid } from "./paths.ts";
import { Maintenance, NotFound, Oops, Loading, SlackAppPage } from "../ui/system.tsx";
import { loadSlackInstallUrl } from "./settings.ts";
import { isStaff } from "../../shared/access.ts";
import { Legal } from "../ui/legal.tsx";
import { startPresence } from "./presence.ts";

// the page's boot block (src/server/web.ts) stands in for the first GET /config and GET /me; without it, Boot fetches both.
// Read once, when the app loads (not in a render, which StrictMode may repeat).
const BOOT = takeBoot();

function Boot() {
  const [boot] = useState(() => BOOT);
  const [config, setConfig] = useState<Config | null>(boot?.config ?? null);
  const [me, setMe] = useState<Me | null | undefined>(boot ? boot.me : undefined);
  const [down, setDown] = useState<{ until?: string; statusUrl?: string } | null>(null);
  const [fatal, setFatal] = useState<ApiErr | null>(null);
  const nav = useNavigate(), loc = useLocation();

  const reload = useCallback(async () => {
    try { const m = await get<Me>("/me"); setMe(m); applyTheme(m.user.theme); return m; } catch (e) {
      if (e instanceof ApiErr && e.status === 401) { setMe(null); return null; }
      throw e;
    }
  }, []);

  useEffect(() => onApiError((e) => {
    if (e.code === "maintenance") setDown(maint(e));
    // signed out elsewhere (or after 30 days) while the app was open → "You've been signed out", then back here
    if (e.code === "signed_out" && (location.pathname.startsWith("/app") || location.pathname.startsWith("/w/"))) nav(`/signin?expired=1&next=${here(location)}`, { replace: true }); // me is replaced on the next sign-in
  }), [nav]);

  useEffect(() => {
    if (boot) { if (boot.me) applyTheme(boot.me.user.theme); return; }
    get<Config>("/config").then(setConfig).catch((e) => { if (e instanceof ApiErr && e.code === "maintenance") setDown(maint(e)); else setFatal(e as ApiErr); });
    reload().catch((e: unknown) => setFatal(e as ApiErr)); // a 401 is handled in reload; anything else is the fatal screen
  }, [boot, reload]);

  // v1.3.0: the browser's time zone, sent when it differs from the account's, so agents write times in it. Once per
  // browser zone (localStorage remembers the last one sent): a zone picked in Settings › Account sticks until the
  // browser's own zone changes, for example after travel.
  const uid = me?.user.id, stored = me?.user.timeZone ?? null;
  useEffect(() => {
    const z = browserZone();
    if (!uid || !z || z === stored) return;
    let last: string | null = null;
    try { last = localStorage.getItem("kb-tz-sent"); } catch { /* private mode */ }
    if (stored && last === z) return;
    patch("/me", { timeZone: z }).then(() => { try { localStorage.setItem("kb-tz-sent", z); } catch { /* private mode */ } setMe((m) => (m && m.user.id === uid ? { ...m, user: { ...m.user, timeZone: z } } : m)); }, () => { /* tried again on the next load */ });
  }, [uid, stored]);
  // 1.25.0: "not while open" for push (src/web/integration/presence.ts), only on servers with push
  const pushOn = !!config?.push;
  useEffect(() => (uid && pushOn ? startPresence() : undefined), [uid, pushOn]);

  // first run: every page goes to Set up Kumiban
  useEffect(() => { if (config?.setupNeeded && loc.pathname !== "/setup") nav("/setup", { replace: true }); }, [config, loc.pathname, nav]);

  if (down) return <Maintenance {...down} />;
  if (fatal) return <Oops requestId={fatal.requestId} contact={config?.contactEmail || undefined} />;
  if (!config || me === undefined) return <Loading />;
  return (
    <Ctx.Provider value={{ config, me, reload, setMe }}>
      <Routes>
        <Route path="/" element={<ToLanding />} />
        <Route path="/setup" element={<Setup />} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/check-email" element={<CheckEmail />} />
        <Route path="/verify" element={<Verify />} />
        <Route path="/forgot" element={<Forgot />} />
        <Route path="/reset" element={<Reset />} />
        <Route path="/invite/:token" element={<InvitePage />} />
        <Route path="/authorize" element={<Consent />} />
        <Route path="/welcome" element={<SignedIn><Welcome /></SignedIn>} />
        <Route path="/w/:ws/*" element={<SignedIn><Shell /></SignedIn>} />
        <Route path="/app/*" element={<SignedIn><ToWorkspace /></SignedIn>} />
        <Route path="/privacy" element={<Legal kind="privacy" keep={config} signedIn={!!me} sourceUrl={config.sourceUrl} contactEmail={config.contactEmail ?? ""} />} />
        <Route path="/terms" element={<Legal kind="terms" keep={config} signedIn={!!me} sourceUrl={config.sourceUrl} contactEmail={config.contactEmail ?? ""} />} />
        <Route path="/integrations/slack" element={<SlackApp />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Ctx.Provider>
  );
}

// the maintenance page's optional values from the API's 503
const maint = (e: ApiErr) => ({ ...(typeof e.extra.until === "string" && e.extra.until ? { until: e.extra.until } : {}), ...(typeof e.extra.statusUrl === "string" && /^https?:\/\//.test(e.extra.statusUrl) ? { statusUrl: e.extra.statusUrl } : {}) });

// /app/… (links from before 1.3.0, and "open Kumiban" links) -> /w/<short-name>/…: the workspace a ?ws=<uuid>
// names (the shell resolves it, or says not found), else the one this device had open last; query and fragment kept
function ToWorkspace() {
  const { me } = useSession();
  const loc = useLocation();
  if (!me) return null;
  const last = currentWs(me);
  if (!last) return <Navigate to="/welcome" replace />;
  const q = new URLSearchParams(loc.search), named = q.get("ws");
  // 1.3.2: web addresses never carry a uuid; an old ?ws=<uuid> or /app/boards/<uuid> link is not found
  if ((named && isUuid(named)) || hasUuid(loc.pathname)) return <NotFound />;
  q.delete("ws");
  const qs = q.toString();
  return <Navigate to={`${fromApp(loc.pathname, named || last.slug)}${qs ? `?${qs}` : ""}${loc.hash}`} replace />;
}

// Kumiban for Slack › Add to Slack: signed out, sign in first and come back (?add=1 carries
// on); an owner or admin of the workspace this device had open starts that workspace's Slack install (the server checks
// the role again); anyone else lands on Settings › Notifications to connect their own DMs, with a toast saying so
function SlackApp() {
  const { me } = useSession();
  const nav = useNavigate();
  const loc = useLocation();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const add = useCallback(async () => {
    if (!me) { nav(`/signin?next=${encodeURIComponent("/integrations/slack?add=1")}`); return; }
    const w = currentWs(me);
    if (!w) { nav("/welcome"); return; }
    if (!isStaff(w.role)) { nav(`/w/${w.slug}?settings=notifications&from=slack-app`); return; }
    setBusy(true); setErr(null);
    try { window.location.assign((await loadSlackInstallUrl<{ url: string }>(w.id)).url); }
    catch (e) { setBusy(false); if (e instanceof ApiErr) nav(`/w/${w.slug}?settings=slack`); else setErr("Couldn't start connecting Slack. Try again."); } // Settings › Slack says why (not set up here, …)
  }, [me, nav]);
  const auto = !!me && new URLSearchParams(loc.search).get("add") === "1";
  useEffect(() => { if (auto) { nav("/integrations/slack", { replace: true }); void add(); } }, [auto, add, nav]); // once: ?add=1 goes first
  return <SlackAppPage onAdd={() => void add()} busy={busy} err={err} />;
}

// "/" is the landing page, served by the server: leave the app
function ToLanding() { useEffect(() => { window.location.replace("/"); }, []); return <Loading />; }

function SignedIn({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const loc = useLocation();
  if (!me) return <Navigate to={`/signin?next=${here(loc)}`} replace />;
  return <>{children}</>;
}

class Boundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error, info: ErrorInfo) { console.error(err, info.componentStack); }
  render() { return this.state.err ? <Oops requestId={this.state.err instanceof ApiErr ? this.state.err.requestId : undefined} /> : this.props.children; }
}

export function App() {
  return <Boundary><Toasts><BrowserRouter><Boot /></BrowserRouter><TipLayer /></Toasts></Boundary>;
}
