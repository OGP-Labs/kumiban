// SPDX-License-Identifier: FSL-1.1-MIT
// one loading system. A waiting area shows nothing for 300 ms, then a skeleton shaped
// like the real layout for at least 300 ms, "Still loading…" at 10 s, and on failure "Couldn’t load …" with Try again.
// The region carries aria-busy and a hidden "Loading <thing>…" status. Prototype: dev panel › loading (skBody).
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createLoadTimer, type LoadPhase } from "../integration/load-timing.ts";
import { Icon } from "./components/icons.tsx";
import "./loading.css";

// loading: the request is running. Returns the phase to draw: "done" means show the content (or the error).
export function useDelayedLoading(loading: boolean): LoadPhase {
  const [phase, setPhase] = useState<LoadPhase>(loading ? "wait" : "done");
  const timer = useRef<ReturnType<typeof createLoadTimer> | null>(null);
  timer.current ??= createLoadTimer(setPhase);
  useEffect(() => {
    const t = timer.current;
    if (!t) return;
    if (loading) t.start(); else t.finish();
  }, [loading]);
  useEffect(() => () => timer.current?.dispose(), []);
  return phase;
}

export type SkKind = "board" | "home" | "decisions" | "decisionsplit" | "decision" | "chat" | "card" | "agents" | "settings" | "rows" | "memory";
const LABEL: Record<SkKind, string> = { board: "board", home: "Home", decisions: "decisions", decisionsplit: "decisions", decision: "decision", chat: "chat", card: "card", agents: "agents", settings: "settings", rows: "list", memory: "memory" };
const WHAT: Record<SkKind, string> = { board: "this board", home: "Home", decisions: "your decisions", decisionsplit: "your decisions", decision: "this decision", chat: "this chat", card: "this card", agents: "the agents", settings: "these settings", rows: "this list", memory: "memory" };

const S = ({ w, cls = "skline", st }: { w: string | undefined; cls?: string; st?: CSSProperties }) => <span className={`sk ${cls}`} style={{ width: w, ...st }} aria-hidden="true" />;
const C = ({ n }: { n: number }) => <span className="sk skcirc" style={{ width: n, height: n, flex: "none" }} aria-hidden="true" />;
const pill = (h: number, r = "var(--r-ctl)"): CSSProperties => ({ height: h, borderRadius: r });
const col: CSSProperties = { flex: 1, display: "flex", flexDirection: "column", gap: "var(--s-xs)" };

function SkCard({ i }: { i: number }) {
  return (<div className="skcard">{i % 3 === 0 && <S w="34px" cls="sk" st={{ height: 4 }} />}<S w={["82%", "64%", "90%", "58%", "74%"][i % 5]} />{i % 2 === 1 && <S w="46%" />}
    <div className="skrow" style={{ justifyContent: "space-between" }}><S w="60px" cls="sk" st={pill(18)} /><C n={22} /></div></div>);
}
const rowsOf = (n: number, f: (i: number) => ReactNode) => Array.from({ length: n }, (_, i) => f(i));

const DecList = () => (<><S w="120px" cls="skline lg" /><S w="220px" cls="sk" st={pill(30)} />
  {rowsOf(6, (i) => <div key={i} className="skrow" style={{ alignItems: "flex-start" }}><C n={28} /><div style={col}><S w={["86%", "70%", "78%", "64%", "80%", "58%"][i]} /><S w="50%" /></div></div>)}</>);
const DecDetail = () => (<><S w="110px" cls="sk" st={pill(22)} /><S w="70%" cls="skline lg" /><S w="40%" />
  <div className="skbox"><S w="90%" /><S w="84%" /><S w="60%" /></div>{rowsOf(3, (i) => <div key={i} className="skbox" style={{ padding: "var(--s-lg)" }}><S w="55%" /></div>)}
  <div className="skrow"><S w="120px" cls="sk" st={pill(34)} /><S w="90px" cls="sk" st={pill(34)} /></div></>);

function Body({ kind, slow }: { kind: SkKind; slow: ReactNode }) {
  switch (kind) {
    case "board": return (<div className="skwrap">
      <div className="skrow"><S w="28px" cls="sk" st={pill(28)} /><S w="180px" cls="skline lg" /><span style={{ flex: 1 }} /><C n={28} /><C n={28} /><C n={28} /><S w="80px" cls="sk" st={pill(30)} /></div>
      <div className="skcols">{[4, 3, 2, 1].map((n, c) => <div key={c} className="skcol"><div className="skrow" style={{ justifyContent: "space-between" }}><S w={["70px", "90px", "60px", "50px"][c]} /><S w="20px" /></div>{rowsOf(n, (i) => <SkCard key={i} i={i + c} />)}</div>)}</div>{slow}</div>);
    case "home": return (<div className="skwrap"><S w="90px" /><S w="120px" cls="skline lg" />
      <div className="skbox"><S w="200px" cls="skline md" />{rowsOf(3, (i) => <div key={i} className="skrow"><C n={28} /><div style={col}><S w={["70%", "55%", "62%"][i]} /><S w="35%" /></div><S w="24px" /></div>)}</div>
      <S w="110px" cls="skline md" /><div className="sktiles">{rowsOf(4, (i) => <div key={i} className="skbox"><S w={["60%", "48%", "70%", "52%"][i]} cls="skline md" /><S w="90px" cls="sk" st={pill(20)} /><div className="skrow" style={{ justifyContent: "space-between" }}><S w="90px" /><span className="skrow" style={{ gap: 0 }}><C n={24} /><C n={24} /></span></div></div>)}</div>{slow}</div>);
    case "decisions": return (<div className="sklist"><DecList />{slow}</div>);
    // the Decisions page's first load (prototype skBody 'decisions'): one split skeleton, list and detail
    case "decisionsplit": return (<div className="sksplit"><div><DecList />{slow}</div><div><DecDetail /></div></div>);
    case "decision": return (<div className="sklist"><DecDetail />{slow}</div>);
    case "chat": return (<div className="skwrap skchat"><div className="skrow"><C n={30} /><div style={col}><S w="140px" cls="skline md" /><S w="90px" /></div></div>
      {([["", "64%"], ["me", "40%"], ["", "72%"], ["", "50%"], ["me", "56%"]] as const).map(([m, w], i) => <div key={i} className={`skbub ${m}`} style={{ width: w }}><S w="100%" /><S w="70%" /></div>)}{slow}</div>);
    case "card": return (<div className="skcarddlg"><div className="sklist" style={{ padding: 0 }}><S w="80px" /><S w="80%" cls="skline lg" />
      <div className="skrow"><S w="70px" cls="sk" st={pill(22)} /><S w="70px" cls="sk" st={pill(22)} /><S w="60px" cls="sk" st={pill(22)} /></div>
      <S w="100px" cls="skline md" /><S w="100%" /><S w="92%" /><S w="70%" /><S w="110px" cls="skline md" />
      {rowsOf(3, (i) => <div key={i} className="skrow"><S w="16px" cls="sk" st={pill(16, "var(--s-2xs)")} /><S w="60%" /></div>)}{slow}</div>
      <div className="skside">{rowsOf(4, (i) => <span key={i} style={{ display: "contents" }}><S w="60px" /><S w="100%" cls="sk" st={pill(30)} /></span>)}</div></div>);
    // the page header and the address box stay; only the table waits
    case "agents": return (<div className="sklist" style={{ padding: 0 }}>
      <div className="skbox" style={{ padding: 0, gap: 0 }}>{rowsOf(4, (i) => <div key={i} className="skrow skagrow"><C n={30} /><div style={col}><S w={["40%", "34%", "46%", "30%"][i]} /><S w="20%" /></div><S w="90px" /><S w="80px" cls="sk" st={pill(30)} /></div>)}</div>{slow}</div>);
    case "settings": return (<div className="sklist"><S w="140px" cls="skline lg" />
      {rowsOf(3, (i) => <div key={i} style={{ display: "flex", flexDirection: "column", gap: "var(--s-xs)" }}><S w="80px" /><S w="100%" cls="sk" st={pill(38)} /></div>)}
      <div className="skbox"><S w="120px" cls="skline md" /><S w="90%" /><S w="60%" /></div>{slow}</div>);
    // Memory (prototype skBody 'memory'): the heading, tabs and Show chips stay; the entry rows wait
    case "memory": return (<div className="sklist" style={{ padding: 0 }}>
      <div className="skbox">{rowsOf(4, (i) => <div key={i} className="skrow" style={{ alignItems: "flex-start" }}><S w="64px" cls="sk" st={pill(18, "var(--r-chip)")} />
        <div style={col}><S w={["55%", "48%", "62%", "40%"][i]} cls="skline md" /><S w={["80%", "70%", "75%", "66%"][i]} /><S w="30%" /></div><S w="34px" cls="sk" st={pill(20, "var(--r-card)")} /></div>)}</div>{slow}</div>);
    // §11m.9: one skeleton for any list of rows (search, archived cards, audit log, exports): icon or avatar, two bars,
    // a short bar at the end (prototype screens/loading.js skRows)
    case "rows": return (<div className="skrows">{rowsOf(4, (i) => <div key={i} className="skrow"><C n={28} /><div style={col}><S w={["52%", "40%", "61%", "35%"][i]} /><S w={["28%", "22%", "31%", "19%"][i]} /></div><S w="60px" /></div>)}{slow}</div>);
  }
}

// The waiting region. phase from useDelayedLoading; during "wait" it is empty but already aria-busy.
export function Skeleton({ kind, phase, className = "" }: { kind: SkKind; phase: LoadPhase; className?: string }) {
  const slow = phase === "slow" ? <p className="skslow" role="status">Still loading… This is taking longer than usual.</p> : null;
  return (
    <div className={`skreg ${className}`} aria-busy="true" data-sk={kind}>
      <span className="sr" role="status">Loading {LABEL[kind]}…</span>
      {phase !== "wait" && <Body kind={kind} slow={slow} />}
    </div>
  );
}

// "Couldn’t load …" in the same area. A 403/404 keeps going to the existing no-access and 404 pages (callers check).
export function LoadError({ kind, onRetry, className = "", what }: { kind: SkKind; onRetry: () => void; className?: string; what?: string }) {
  return (
    <div className={`skerr ${className}`} role="alert" aria-busy="false">
      <span className="skico" aria-hidden="true"><Icon n="warn" size={22} /></span>
      <b className="t2 skerrt">Couldn’t load {what ?? WHAT[kind]}</b>
      <p className="t2 muted" style={{ margin: 0 }}>Check your connection and try again. Nothing you changed is lost.</p>
      <button type="button" className="btn" onClick={onRetry}>Try again</button>
    </div>
  );
}

// The usual shape: a fetch that is loading, failed or done. Content renders only when done and data is in.
export function Loadable({ kind, loading, error, onRetry, className, children }: { kind: SkKind; loading: boolean; error: boolean; onRetry: () => void; className?: string; children: () => ReactNode }) {
  const phase = useDelayedLoading(loading);
  if (phase !== "done") return <Skeleton kind={kind} phase={phase} className={className} />;
  if (error) return <LoadError kind={kind} onRetry={onRetry} className={className} />;
  return <>{children()}</>;
}

// A small area that is only mounted while its request runs (a picker's rows): the same 300 ms delay, no minimum.
export function Pending({ kind = "rows", className }: { kind?: SkKind; className?: string }) {
  return <Skeleton kind={kind} phase={useDelayedLoading(true)} className={className} />;
}

// The sidebar's Boards section until the boards arrive (§11m.9, prototype screens/loading.js): four short rows, a dot and
// a bar, from the first frame (no 300 ms wait); then all boards appear at once. The header and New board stay real.
export function SkNav() {
  return (<div className="sbody" aria-busy="true">{rowsOf(4, (i) => <div key={i} className="skrow sknav" aria-hidden="true"><S w="8px" cls="sk" st={{ height: 8, borderRadius: 2 }} /><S w={["62%", "48%", "70%", "54%"][i]} /></div>)}
    <span className="sr" role="status">Loading boards</span></div>);
}

// Paging and small inline loads: "Loading older messages…" with a small spinner.
export function InlineLoad({ children = "Loading older messages…" }: { children?: ReactNode }) {
  return <div className="inlineload" role="status"><i aria-hidden="true" />{children}</div>;
}
