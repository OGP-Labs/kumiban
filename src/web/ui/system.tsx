// SPDX-License-Identifier: FSL-1.1-MIT
// System pages (SPEC "System pages"): 404, Something went wrong, Down for maintenance, /privacy and /terms.
import { useEffect } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Icon, Logo } from "./components/icons.tsx";
import { openSearch } from "./search.tsx";
import "./legal.css";
import "./system.css";
import { wsBase } from "../integration/ws-path.ts";
import { useSession } from "../integration/session.ts";

// sys: the prototype's system-page card (.acard.sys): centred logo, icon, text and full-width buttons
export function AuthCard({ children, wide, sys }: { children: ReactNode; wide?: boolean; sys?: boolean }) {
  return (
    <main className="auth">
      <div className={`acard${wide ? " wide" : ""}${sys ? " sys" : ""}`}>
        <a href="/" className="alogo" aria-label="Kumiban home"><Logo size={28} /></a>
        {children}
      </div>
    </main>
  );
}

export function useTitle(t: string) { useEffect(() => { document.title = t ? `${t} · Kumiban` : "Kumiban"; }, [t]); }

export function Loading() {
  return <div className="auth" aria-busy="true"><span className="sr" role="status">Loading Kumiban…</span></div>;
}

// prototype notFoundView (in the app) and sysBody('404') (signed out); neither says which of the reasons applies
export function NotFoundBody({ inApp }: { inApp?: boolean }) {
  return (
    <div className="nfpage">
      <span className="aico"><Icon n="search" size={22} /></span>
      <h1>Page not found</h1>
      <p className="t2 muted">This link may be old, or the board or card was deleted or moved to a workspace you’re not in.</p>
      {inApp
        ? <div className="row" style={{ justifyContent: "center" }}><Link className="btn pri" to={`${wsBase()}`}>Go to Home</Link><button type="button" className="btn" onClick={openSearch}>Search</button></div>
        : <a className="btn pri" href="/">Go to Home</a>}
    </div>
  );
}

export function NotFound() {
  const { me } = useSession();
  useTitle("Page not found");
  // 1.20.0 (prototype sysBody('404') signed out): a visitor gets sign-in, not "a workspace you're not in"
  if (!me) return (
    <AuthCard sys>
      <span className="aico"><Icon n="search" size={22} /></span>
      <h1>Page not found</h1>
      <p className="asub">This link may be old or mistyped. If it points into a workspace, sign in first.</p>
      <a className="btn pri big" href="/signin">Sign in</a>
      <p className="afoot"><a href="/">Go to the Kumiban home page</a></p>
    </AuthCard>
  );
  return (
    <AuthCard sys>
      <span className="aico"><Icon n="search" size={22} /></span>
      <h1>Page not found</h1>
      <p className="asub">The link may be old, or the board or card was deleted or moved to a workspace you’re not in.</p>
      <a className="btn pri big" href="/">Go to Home</a>
    </AuthCard>
  );
}

// contact: the server's CONTACT_EMAIL, after the code as drawn ("Error code … · <address>"); absent when unset or when
// the config itself didn't load
export function Oops({ requestId, contact }: { requestId?: string | undefined; contact?: string | undefined }) {
  useTitle("Something went wrong");
  return (
    <AuthCard sys>
      <span className="aico bad"><Icon n="warn" size={22} /></span>
      <h1>Something went wrong</h1>
      <p className="asub">That’s on us. Try again.{requestId && <> If it keeps happening, tell us the code below.</>}</p>
      <button type="button" className="btn pri big" onClick={() => window.location.reload()}>Try again</button>
      <a className="btn big" href="/app">Go to Home</a>
      {(requestId || contact) && <p className="sample">{requestId && <>Error code <code className="mono">{requestId}</code></>}{requestId && contact && " · "}{contact && <a href={`mailto:${contact}`}>{contact}</a>}</p>}
    </AuthCard>
  );
}

// Down for maintenance: MAINTENANCE_UNTIL and STATUS_URL are optional; the API's 503 carries them
export function Maintenance({ until, statusUrl }: { until?: string; statusUrl?: string }) {
  useTitle("Down for maintenance");
  return (
    <AuthCard sys>
      <span className="aico"><Icon n="tool" size={22} /></span>
      <h1>Down for maintenance</h1>
      <p className="asub">We’re working on Kumiban. {until ? <>We expect to be back by <b>{until}</b>.</> : "We’ll be back as soon as we can."} Nothing is lost. Agents get a “try again later” answer and retry on their own.</p>
      {statusUrl
        ? <a className="btn big" href={statusUrl} target="_blank" rel="noopener noreferrer">Status page</a>
        : <button type="button" className="btn big" onClick={() => window.location.reload()}>Try again</button>}
    </AuthCard>
  );
}

// Kumiban for Slack, the public install page (/integrations/slack; prototype
// #integrations-slack). What the landing footer's "Slack app" and a Slack Marketplace listing link to. Add to Slack is
// decided in the integration layer (signs in first; an owner or admin starts the workspace install, anyone else goes
// to Settings › Notifications for their own DMs).
export function SlackAppPage({ onAdd, busy, err }: { onAdd: () => void; busy?: boolean; err?: string | null }) {
  useTitle("Kumiban for Slack");
  return (
    <AuthCard sys>
      <span className="aico"><Icon n="slack" size={22} /></span>
      <h1>Kumiban for Slack</h1>
      <p className="asub">Decisions, answers and board events in Slack. Answer a decision with one click, without leaving the conversation.</p>
      <ul className="slkfeat">
        <li><b>In your channels</b><span>An owner or admin connects the workspace once and picks a channel for each board, and which events post there.</span></li>
        <li><b>In your DMs</b><span>Each person connects their own: questions with one-click answers, mentions, replies and reminders. Message the app “decisions” to see what’s waiting on you.</span></li>
      </ul>
      <button type="button" className="btn pri big slkadd" aria-busy={busy || undefined} disabled={busy} onClick={onAdd}><Icon n="slack" size={18} />Add to Slack</button>
      {err && <p className="ferr" role="alert" style={{ margin: 0 }}>{err}</p>}
      <p className="t1 muted" style={{ margin: 0 }}>Kumiban posts only to the channels you pick and reads only the DMs you send it. It can’t read your channels. <a className="lnk2" href="/privacy">Privacy</a></p>
    </AuthCard>
  );
}
