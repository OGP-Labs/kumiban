// SPDX-License-Identifier: FSL-1.1-MIT
// Decisions in the app (SPEC §5.2, "Decisions inside a card", "Decisions on the card", "Decisions page scrolling"):
// the Decisions page (views, board filter, list + detail), the detail with context blocks, options and discussion,
// the card's Decisions section, the sidebar badge and the notification bell. Pages refresh on focus and on live events
// (no timer). Agent text is shown as text or through the safe Markdown renderer, never as raw HTML.
import { boardHref, cardHref } from "../integration/paths.ts";
import { LoadError, Pending, Skeleton, useDelayedLoading } from "./loading.tsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { rememberOpen } from "../integration/recent.ts";
import { undoCopy } from "./lib/undo-copy.ts";
import { useSplitWidth } from "./lib/split-width.ts";
import type { CSSProperties } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { DecView, DecisionDetail, DecisionRow, DecisionsData, SessionRef, WorkspaceRef } from "../integration/types.ts";
import { ApiErr, errMsg } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { useMenu, useMenuKeys } from "./components/menus.tsx";
import { Avatar } from "./components/avatars.tsx";
import { undoToast, useToast } from "./components/toasts.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { Select } from "./components/inputs.tsx";
import type { UndoRef } from "./components/toasts.tsx";
import { TipCard } from "./tips.tsx";
import { BoardDot } from "./boards.tsx";
import { axisTicks, fmtValue, unitLine } from "./lib/chart-scale.ts";
import { PI } from "./components/icons.tsx";
import { renderInline, renderMarkdown, splitRecommendation } from "./lib/markdown.ts";
import { ago } from "./activity.tsx";
import { dnum, rowMeta, rowTime } from "./lib/decision-meta.ts";
import { useTitle } from "./system.tsx";
import { useLive, useSetViewing } from "../integration/live.ts";
import { absHref, decisionHref, linkCopied } from "../integration/paths.ts";
import { MentionPop, Viewer, mentionMatches } from "./card-detail.tsx";
import type { MentionRow, ViewFile } from "./card-detail.tsx";
import { mentionSub } from "./lib/card-people.ts";
import { useDecisionRef } from "../integration/short-routes.tsx";
import { useChat } from "./chat.tsx";
import { AgentLinks, MarkdownText, useRefClick, useRefLinks } from "./links.tsx";
import { HandOffDialog, UnpickedBox, decisionTargets, handDecision, handDecisionSession, handSession, sessionTargets, useKeepWaiting } from "./hand-off.tsx";
import { wsBase } from "../integration/ws-path.ts";
import { DecisionPr } from "./components/chips.tsx";
import { urlHost } from "../../shared/card-links.ts";
import { useLoad } from "../integration/use-load.ts";
import { deleteDecisionMessage, uploadDecisionFile } from "../integration/decisions.ts";
import { FtMini, FtTile } from "./components/files.tsx";
import { MsgFile } from "./chat.tsx";
import type { Attachment } from "../integration/types.ts";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { answerDecision, loadCardDecisions, loadDecision, loadDecisionSummary, loadDecisions, loadWaitingOnMe, markDecisionRead, saveDecisionViews, updateDecision, withdrawDecision } from "../integration/decisions.ts";
import { loadMembers } from "../integration/members.ts";
import { loadInlineFileUrl } from "../integration/cards.ts";
import { decisionImageUrl } from "../integration/urls.ts";
import { decisionAction } from "../integration/decisions.ts";
import { usePrStatus } from "../integration/pr-status.ts";
import { clockTime, dateTime } from "../../shared/dates.ts";

export const av = (p: { initials: string; avatarColor: string | null; name?: string; picture?: string | null }) => ({ initials: p.initials, avatarColor: p.avatarColor ?? "var(--agent-bg)", ...(p.name ? { name: p.name } : {}), picture: p.picture ?? null });
const sess = (s: SessionRef | null) => (s?.repo ? [s.repo, s.branch].filter(Boolean).join(" · ") : "");
const first = (n: string) => n.split(/\s+/)[0] ?? n;
// prototype resolveDec's toast: the asking agent resumes (or is paused); a person's question just says Answered
const answeredToast = (d: Pick<DecisionRow, "from">) => (d.from.type === "agent" ? (d.from.paused ? "Answered. The agent is paused and will apply it when resumed." : `Answered. ${d.from.name} is resuming.`) : "Answered");
// prototype who().full: an agent's name with its owner's ("Claude Code (Ana's)")
const fullName = (m: { name: string; owner?: string | null; authorType: string }) => (m.authorType === "agent" && m.owner ? `${m.name} (${first(m.owner)}’s)` : m.name);
// comment times (prototype fullDate): "Dec 9, 2026, 3:04 PM"
const fullDate = dateTime; // src/shared/dates.ts, the one format
// prototype fsize()
const fsize = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1).replace(/\.0$/, "")} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1).replace(/\.0$/, "")} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

// refresh on realtime events (boards, decisions, notifications), on "reset" (the stream reconnected and may have missed
// events; useLive always matches it) and on focus. No timer: the events are the trigger.
export function usePoll(fn: () => void) {
  const f = useRef(fn); f.current = fn;
  useLive((e) => e.type === "decision" || e.type === "board" || e.type === "notify" || e.type === "access" || e.type === "boards", () => f.current(), 250);
  useEffect(() => {
    const run = () => { if (document.visibilityState === "visible") f.current(); };
    window.addEventListener("focus", run);
    return () => window.removeEventListener("focus", run);
  }, []);
}

/* ---------- views ---------- */
// empty states per view
// a custom view set to open + waiting on me reads like For me (prototype decViewEmpty)
const viewKey = (v: DecView | undefined) => (!v ? "" : ["for-me", "all-open", "resolved", "archived"].includes(v.id) ? v.id : v.status === "open" && v.waitingOn === "me" ? "for-me" : "");
const emptyView = (id: string | undefined): [string, string] => ({
  "for-me": ["Nothing is waiting on you", "When an agent or a teammate needs you to decide something, it shows up here."],
  "all-open": ["No open decisions", "Questions from agents and people stay here until someone answers."],
  resolved: ["Nothing resolved yet", "Answered and closed decisions move here, with who decided and when."],
  archived: ["Nothing archived", "Archive a decision from its ⋯ menu to tidy the list. Archived ones still open from links."],
} as Record<string, [string, string]>)[id ?? ""] ?? ["Nothing matches this view", "Change the view’s filters, or look in All open."];
export const ARCHIVED_VIEW: DecView = { id: "archived", name: "Archived", status: "archived", waitingOn: "any", agentId: null, boardId: null };
const STATUS_TXT = { open: "Open", resolved: "Resolved", any: "Open and resolved", archived: "Archived" } as const;
function summary(v: DecView, data: DecisionsData, people: { id: string; name: string }[]) {
  const w = v.waitingOn === "me" ? "waiting on me" : v.waitingOn === "any" ? "" : `waiting on ${first(people.find((p) => p.id === v.waitingOn)?.name ?? "someone")}`;
  return [STATUS_TXT[v.status], w, v.agentId ? `from ${data.agents.find((a) => a.id === v.agentId)?.name ?? "an agent"}` : "", v.boardId ? `on ${data.boards.find((b) => b.id === v.boardId)?.name ?? "a board"}` : ""].filter(Boolean).join(" · ");
}

/* ---------- sidebar badge and Home ---------- */
export function useDecisionSummary(ws: WorkspaceRef) {
  const [s, setS] = useState({ waiting: 0, new: 0 });
  const load = useCallback(() => { loadDecisionSummary<{ waiting: number; new: number }>(ws.id).then(setS, () => {}); }, [ws.id]);
  useEffect(load, [load]);
  usePoll(load);
  useEffect(() => { window.addEventListener("kb-decisions", load); return () => window.removeEventListener("kb-decisions", load); }, [load]);
  return s;
}
const changed = () => window.dispatchEvent(new Event("kb-decisions"));

// Home "Decisions waiting on you" (SPEC §7 Home): collapsible (open by default), 3 rows (unread first, then the
// longest waiting), "Show N more" up to 8, a link to all of them. Open and more are remembered per person.
const pref = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: boolean) => { try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* private mode */ } } };
const since = (iso: string) => {
  const m = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60e3));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};
export function HomeDecisions({ ws, me }: { ws: WorkspaceRef; me: string }) {
  // open, waiting on me, unread first then the longest waiting: the server filters, orders and counts (Home shows 8 at most)
  const { data, failed, reload } = useLoad(() => loadWaitingOnMe<DecisionsData>(ws.id), [ws.id]);
  const kOpen = `kb-hd-open-${me}`, kMore = `kb-hd-more-${me}`;
  const [open, setOpen] = useState(() => pref.get(kOpen) !== "0");
  const [more, setMore] = useState(() => pref.get(kMore) === "1");
  usePoll(() => void reload());
  const waitedFrom = (r: DecisionRow) => r.reopenedAt ?? r.createdAt;
  const mine = data?.decisions ?? [];
  const total = data?.total ?? 0, fresh = data?.unread ?? 0, oldest = data?.oldestWaiting ?? null;
  const shown = mine.slice(0, more ? 8 : 3);
  const toggle = () => { setOpen(!open); pref.set(kOpen, !open); };
  // nothing waiting: Home leaves the box out (prototype home.js draws it only when something waits)
  if (data && total === 0 && mine.length === 0) return null;
  return (
    <section className="hbox wbox" aria-labelledby="dw-h">
      <button type="button" className="hdtog" aria-expanded={open} aria-controls="dw-list" onClick={toggle}>
        <span className={`hdchev${open ? " open" : ""}`}><Icon n="chev" size={12} /></span>
        <span className="evdec"><Icon n="decision" /></span>
        <h2 id="dw-h"><span className="hide-sm">Decisions waiting on you</span><span className="show-sm">Waiting on you</span></h2>
        {total > 0 && <span className="small muted">{total}</span>}
        {fresh > 0 && <span className="newtag">{fresh} new</span>}
        <span className="end small muted">{!open && oldest ? `Oldest waiting ${since(oldest)}` : ""}</span>
      </button>
      {open && <div id="dw-list" className="wlist">
        {!data && (failed ? <LoadError kind="rows" onRetry={() => void reload()} /> : <Pending kind="rows" className="hdpend" />)}
        {shown.length > 0 && <ul className="dhlist">{shown.map((r, i) => (
          <li key={r.id}><Link to={decisionHref(r)} className={`dhrow${r.unread ? " unread" : ""}`} style={{ "--i": i } as CSSProperties}>
            {r.unread ? <span className="udot" aria-label="New" /> : <span className="udot off" aria-hidden="true" />}
            <Avatar u={av(r.from)} size={26} agent={r.from.type === "agent"} />
            <span className="grow dtx"><span className="dtl">{r.title}</span><span className="dmeta"><span className="ell">{r.from.name} · <span className="mono">{r.card?.ref ?? r.board.prefix}</span> · {r.board.name}</span></span></span>
            <span className="small muted wage" title={`Waiting since ${clockTime(waitedFrom(r))}`}>{ago(waitedFrom(r))}</span>
          </Link></li>
        ))}</ul>}
        {mine.length > 0 && <div className="wfoot">
          {mine.length > 3 ? <button type="button" className="addc" onClick={() => { setMore(!more); pref.set(kMore, !more); }}>{more ? "Show fewer" : `Show ${mine.length - 3} more`}</button> : <span />}
          <Link to={`${wsBase()}/decisions`} className="addc wall">{total > shown.length ? `All ${total} in Decisions` : "Open Decisions"} →</Link>
        </div>}
      </div>}
    </section>
  );
}

/* ---------- the Decisions page ---------- */
function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

export function DecisionsPage({ ws }: { ws: WorkspaceRef }) {
  useTitle("Decisions");
  const { id: raw = "" } = useParams();
  // /app/decisions/D-12 (1.2.0); an old /app/decisions/<uuid> address is corrected to D-12
  const id = useDecisionRef(ws.id, raw);
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const board = sp.get("board") ?? "";
  const [data, setData] = useState<DecisionsData | null>(null);
  const [err, setErr] = useState("");
  const [viewId, setViewId] = useState(() => { try { return sessionStorage.getItem(`kb-dv-${ws.id}`) ?? ""; } catch { return ""; } });
  const [manage, setManage] = useState(false);
  // search: titles, card ids and who asked; changing it clears the selection (§5.6)
  const [dq, setDq] = useState("");
  const needle = useDebounced(dq.trim(), 200);
  // the server filters by the view, the board and the search, pages newest first and counts every view; a refresh
  // reloads as many rows as are shown, and only the latest request's answer is kept
  const seq = useRef(0), shownRows = useRef(0);
  const query = (cursor?: string) => new URLSearchParams({ view: viewId || "default", ...(board ? { board } : {}), ...(needle ? { q: needle } : {}), ...(cursor ? { cursor } : { counts: "1", limit: String(Math.min(200, Math.max(100, shownRows.current))) }) }).toString();
  const load = useCallback(() => { const n = ++seq.current; return loadDecisions<DecisionsData>(ws.id, query()).then((d) => { if (n === seq.current) { setData(d); setErr(""); } }, (e) => { if (n === seq.current) setErr(errMsg(e, "Couldn't load decisions.")); }); }, [ws.id, viewId, board, needle]);
  const loadMore = useCallback(() => {
    if (!data?.next) return;
    const n = seq.current;
    void loadDecisions<DecisionsData>(ws.id, query(data.next)).then((d) => { if (n === seq.current) setData((o) => o && { ...o, decisions: [...o.decisions, ...d.decisions.filter((r) => !o.decisions.some((x) => x.id === r.id))], next: d.next }); }, (e) => setErr(errMsg(e, "Couldn't load more decisions.")));
  }, [data]);
  useEffect(() => { void load(); }, [load]);
  usePoll(() => void load());
  const listPhase = useDelayedLoading(!data && !err);
  const views = data ? [...data.views, ARCHIVED_VIEW] : [];
  const view = views.find((v) => v.id === data?.view) ?? views[0];
  const pickView = (v: string) => { setViewId(v); if (id) nav(`${wsBase()}/decisions${board ? `?board=${board}` : ""}`, { replace: true }); try { sessionStorage.setItem(`kb-dv-${ws.id}`, v); } catch { /* private mode */ } };
  const rows = data?.decisions ?? [];
  shownRows.current = rows.length;
  const search = (v: string) => { setDq(v); if (id) nav(`${wsBase()}/decisions${board ? `?board=${board}` : ""}`, { replace: true }); };
  const count = (v: DecView) => data?.counts?.[v.id] ?? 0;
  // the next page loads when the end of the list scrolls into view
  const endRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const el = endRef.current;
    if (!el || !data?.next) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) loadMore(); });
    io.observe(el);
    return () => io.disconnect();
  }, [data?.next, loadMore]);
  const listRef = useRef<HTMLUListElement>(null);
  // SPEC "Decisions page scrolling": the detail starts at the top for a newly picked decision (the list keeps its place)
  const paneRef = useRef<HTMLDivElement>(null);
  // the list keeps one width whether or not a decision is open; the divider changes it (kept per device)
  const split = useSplitWidth("kumiban.decisionListWidth", 420, 300, 0.55, "left");
  useEffect(() => { if (paneRef.current) paneRef.current.scrollTop = 0; }, [id]);
  // the open decision left the list (answered, archived, withdrawn, or no longer matches): select the next one, or the
  // one above when it was the last; changing view or board clears the selection instead (SPEC §5 "Next decision auto-selected")
  const qs = board ? `?board=${board}` : "";
  const vkey = `${view?.id ?? ""}|${board}|${needle}`;
  const prev = useRef<{ ids: string[]; key: string }>({ ids: [], key: "" });
  useEffect(() => {
    if (!data) return;
    const ids = rows.map((r) => r.id), p = prev.current;
    prev.current = { ids, key: vkey };
    if (!id || p.key !== vkey || !p.ids.includes(id) || ids.includes(id)) return;
    const i = p.ids.indexOf(id);
    const next = p.ids.slice(i + 1).find((x) => ids.includes(x)) ?? p.ids.slice(0, i).reverse().find((x) => ids.includes(x));
    const nr = data.decisions.find((x) => x.id === next);
    nav(next ? decisionHref(nr ?? {}, qs) : `${wsBase()}/decisions${qs}`, { replace: true });
  });
  const setRow = (r: DecisionRow) => setData((d) => d && { ...d, decisions: d.decisions.map((x) => (x.id === r.id ? { ...x, ...r } : x)) });
  return (
    <div className={`dpage${id ? " has" : ""}`}>
      {/* first load: one split skeleton (prototype skBody 'decisions'); the page stays mounted underneath so the open
          decision loads at the same time, and after that the list and the detail keep their own states */}
      {listPhase !== "done" && <Skeleton kind="decisionsplit" phase={listPhase} />}
      <div className="dsplit" ref={split.box} style={{ "--listW": `${split.w}px`, ...(listPhase !== "done" ? { display: "none" } : {}) } as CSSProperties}>
      <section className="dlistp pscroll" aria-label="Decision list">
      <div className="dhead">
      <div className="dtitle row">
        <h1>Decisions</h1>
        <button type="button" className="tipi" data-tip="Questions from agents that paused and need a person to decide" aria-label="About decisions: questions from agents that paused and need a person to decide"><Icon n="info" size={15} /></button>
      </div>
      <TipCard k="dec" />
      <div className="dfilters">
        {data && view && <ViewMenu views={views} view={view} count={count} onPick={pickView} onManage={() => setManage(true)} />}
        {data && <Select className="dbsel" label="Board" value={board} onChange={(v) => { if (id) { nav(`${wsBase()}/decisions${v ? `?board=${v}` : ""}`, { replace: true }); return; } if (v) sp.set("board", v); else sp.delete("board"); setSp(sp, { replace: true }); }}
          options={[{ value: "", label: "All boards" }, ...data.boards.map((b) => ({ value: b.id, label: b.name }))]} />}
      </div>
        {data && <label className="dsearch"><Icon n="search" size={14} /><input type="search" placeholder="Search decisions" aria-label="Search decisions" value={dq} maxLength={100} onChange={(e) => search(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && dq) { e.preventDefault(); search(""); } }} /></label>}
      {err && data && <p className="ferr" role="alert">{err}</p>}
      </div>
        {listPhase !== "done" ? null : !data ? <LoadError kind="decisions" onRetry={() => { setErr(""); void load(); }} /> : (
        <ul className="dlist" ref={listRef} aria-label={`${view?.name ?? "Decisions"}: ${rows.length}`}>
          {data && rows.length === 0 && needle && <li className="estate" style={{ padding: "32px 16px" }}><span className="eico"><Icon n="search" /></span><b>No decisions match “{dq.trim()}”</b><p>Search looks at titles, card ids and who asked.</p><button type="button" className="btn sm" onClick={() => search("")}>Clear search</button></li>}
          {data && rows.length === 0 && !needle && <li className="estate" style={{ padding: "32px 16px" }}><span className="eico"><Icon n="decision" /></span><b>{emptyView(viewKey(view))[0]}</b><p>{emptyView(viewKey(view))[1]}</p>{!viewKey(view) && <button type="button" className="btn sm" onClick={() => pickView("all-open")}>Show All open</button>}</li>}
          {rows.map((r) => { const m = rowMeta(r, data?.me ?? "", !board); return (
            <li key={r.id}><Link to={decisionHref(r, board ? `?board=${board}` : "")} className={`drow${r.unread ? " unread" : ""}${r.id === id ? " sel" : ""}`} aria-current={r.id === id ? "true" : undefined} aria-label={`${r.title}. ${m.label}`}>
              {r.unread ? <span className="udot" aria-label="Unread" /> : <span className="udot off" aria-hidden="true" />}
              {/* the asking agent is its avatar, named in the tooltip */}
              <span className="dav" title={m.tip}><Avatar u={av(r.from)} size={22} agent={r.from.type === "agent"} /></span>
              <span className="grow dtx">
                <span className="dtl">{r.title}</span>
                {/* the person first, then when: never cut */}
                <span className="dmeta">
                  <span className="dwho">{m.lead || m.asks}</span><span aria-hidden="true">·</span><span className="dage">{ago(rowTime(r))}</span>
                </span>
                {/* the product (unless one board is filtered), D-12 and the card id: this line shrinks first, the card id
                    going before the board name */}
                <span className="dmeta2">
                  {m.board && <span className="dbrd"><BoardDot color={r.board.color} /><span className="ell">{r.board.name}</span></span>}
                  {m.num && <span className="mono dnum">{m.num}</span>}
                  <span className="mono dref">{r.card?.ref ?? ""}</span>
                </span>
              </span>
            </Link></li>
          ); })}
          {data.next && <li ref={endRef} aria-hidden="true" style={{ height: 1 }} />}
        </ul>)}
      </section>
        <div className={`dsplitbar${split.drag ? " drag" : ""}`} aria-label="Resize decision list" {...split.separator} />
        <div className="dpane pscroll" ref={paneRef}>
          {id ? <DecisionDetailView key={id} id={id} ws={ws} me={data?.me ?? ""} oneBoard={!!board} onRow={setRow} onBack={() => nav(`${wsBase()}/decisions${board ? `?board=${board}` : ""}`)} onChanged={() => { void load(); changed(); }} />
            : data && !board && Object.values(data.counts ?? {}).every((n) => !n) && !rows.length
              ? <div className="estate"><span className="eico"><Icon n="decision" /></span><b>No decisions yet</b><p>{data.agents.length ? "When an agent needs a person to decide, the question, its options and its context show up here." : "Connect an agent. When it needs a person to decide something, the question shows up here."}</p>{!data.agents.length && <Link className="btn pri" to={`${wsBase()}/agents?connect=1`}><Icon n="plus" size={15} />Connect an agent</Link>}</div>
              : <EmptyPane rows={rows} />}
        </div>
      </div>
      {data && manage && <ManageViews ws={ws} data={data} onClose={() => setManage(false)} onSaved={(first) => { setManage(false); void load().then(() => { if (first) pickView(first); }); }} />}
    </div>
  );
}

// 1.22.0: the empty pane counts only what this list shows: open rows' unread ones, or how a settled list reads
function EmptyPane({ rows }: { rows: DecisionRow[] }) {
  const open = rows.filter((r) => r.status === "open" && !r.archived), n = open.filter((r) => r.unread).length;
  const [t, p] = open.length ? [n ? `${n} unread decision${n === 1 ? "" : "s"}` : "Pick a decision", "Open one to see the context, options and attachments."]
    : ["Pick a decision", rows.length ? "Open one to see how it was settled." : "Nothing in this list."];
  return <div className="estate"><span className="eico"><Icon n="decision" /></span><b>{t}</b><p>{p}</p></div>;
}

function ViewMenu({ views, view, count, onPick, onManage }: { views: DecView[]; view: DecView; count: (v: DecView) => number; onPick: (id: string) => void; onManage: () => void }) {
  const { open, setOpen, box, btn, onKeyDown } = useMenu();
  return (
    <div ref={box} className="dvwrap" onKeyDown={onKeyDown}>
      <button ref={btn} type="button" className="dview" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><span className="grow ell">{view.name}</span><span className="dn">{count(view)}</span><Icon n="chev" size={12} /></button>
      {open && (
        <div className="pop dvpop" role="menu">
          {views.map((v) => <button key={v.id} type="button" role="menuitemradio" aria-checked={v.id === view.id} className="mi" onClick={() => { onPick(v.id); setOpen(false); }}><span className="grow ell">{v.name}</span><span className="dn">{count(v)}</span></button>)}
          <div className="sep" />
          <button type="button" role="menuitem" className="mi" onClick={() => { setOpen(false); onManage(); }}><Icon n="gear" size={16} />Manage views</button>
        </div>
      )}
    </div>
  );
}

// the default views (server DEFAULT_VIEWS); Reset puts them in the draft, and saving them unchanged stores no rows
const DEFAULT_VIEWS: DecView[] = [
  { id: "for-me", name: "For me", status: "open", waitingOn: "me", agentId: null, boardId: null },
  { id: "all-open", name: "All open", status: "open", waitingOn: "any", agentId: null, boardId: null },
  { id: "resolved", name: "Resolved", status: "resolved", waitingOn: "any", agentId: null, boardId: null },
];
// prototype dviewModal: the list with ↑ ↓ on the selected row, the form with its selects two by two
function ManageViews({ ws, data, onClose, onSaved }: { ws: WorkspaceRef; data: DecisionsData; onClose: () => void; onSaved: (first: string | null) => void }) {
  const toast = useToast();
  const [list, setList] = useState<DecView[]>(() => data.views.map((v) => ({ ...v })));
  const [sel, setSel] = useState(0);
  const [reset, setReset] = useState(false); // the draft is the defaults, untouched since Reset
  const [people, setPeople] = useState<{ id: string; name: string; role?: string }[]>([]);
  useEffect(() => { loadMembers<{ members: { id: string; name: string; role?: string }[] }>(ws.id).then((r) => setPeople(r.members), () => {}); }, [ws.id]);
  const v = list[sel];
  const edit = (f: (l: DecView[]) => DecView[]) => { setReset(false); setList(f); };
  const set = (p: Partial<DecView>) => edit((l) => l.map((x, i) => (i === sel ? { ...x, ...p } : x)));
  const move = (d: -1 | 1) => { const j = sel + d; if (j < 0 || j >= list.length) return; edit((l) => { const n = [...l]; [n[sel], n[j]] = [n[j]!, n[sel]!]; return n; }); setSel(j); };
  const add = () => { edit((l) => [...l, { id: `new-${Date.now()}`, name: "", status: "open", waitingOn: "me", agentId: null, boardId: null }]); setSel(list.length); };
  const restore = () => { setList(DEFAULT_VIEWS.map((x) => ({ ...x }))); setSel(0); setReset(true); toast("Default views restored. Save to keep them."); };
  const save = async () => {
    const views = reset ? [] : list.map(({ name, status, waitingOn, agentId, boardId }) => ({ name: name.trim() || "Untitled view", status, waitingOn, agentId, boardId }));
    try { await saveDecisionViews(ws.id, { views }); toast("Views saved"); onSaved(null); }
    catch (e) { toast(errMsg(e, "Couldn't save the views.")); }
  };
  // how many decisions the view being edited matches, counted by the server
  const [n, setN] = useState(0);
  const vq = v ? new URLSearchParams({ status: v.status, waitingOn: v.waitingOn, ...(v.agentId ? { agentId: v.agentId } : {}), ...(v.boardId ? { boardId: v.boardId } : {}), limit: "1" }).toString() : "";
  useEffect(() => { if (!vq) return; let on = true; loadDecisions<DecisionsData>(ws.id, vq).then((r) => { if (on) setN(r.total); }, () => {}); return () => { on = false; }; }, [ws.id, vq]);
  // "Waiting on": me, anyone, then the other people who aren't guests (prototype)
  const others = people.filter((p) => p.id !== data.me && p.role !== "guest");
  return (
    <Dialog open onClose={onClose} title="Manage views" className="dviews">
      <div className="dvb">
        <div className="dvl">
          <ul aria-label="Views">{list.map((x, i) => (
            <li key={x.id} className={`vm-row${i === sel ? " on" : ""}`}>
              <button type="button" className={`dvi vm-pick${i === sel ? " sel" : ""}`} aria-pressed={i === sel} onClick={() => setSel(i)}><b>{x.name || "Untitled view"}</b><span className="small muted">{summary(x, data, people)}</span></button>
              {i === sel && <span className="vm-move">
                <button type="button" className="btn ghost icon sm" aria-label="Move up" disabled={i === 0} onClick={() => move(-1)}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg></button>
                <button type="button" className="btn ghost icon sm" aria-label="Move down" disabled={i >= list.length - 1} onClick={() => move(1)}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6" /></svg></button>
              </span>}
            </li>
          ))}</ul>
          <button type="button" className="mi vm-add" onClick={add}><Icon n="plus" size={15} />New view</button>
        </div>
        {v && <div className="dve stack">
          <label className="fld"><span>Name</span><input className="in" value={v.name} placeholder="e.g. Claude Code on Payments" maxLength={40} onChange={(e) => set({ name: e.target.value })} /></label>
          <div className="grid2">
            <div className="fld"><span>Status</span><Select label="Status" value={v.status} onChange={(s) => set({ status: s })} options={[{ value: "open", label: "Open" }, { value: "resolved", label: "Resolved" }, { value: "any", label: "Open and resolved" }, { value: "archived", label: "Archived" }]} /></div>
            <div className="fld"><span>Waiting on</span><Select label="Waiting on" value={v.waitingOn} onChange={(s) => set({ waitingOn: s })} options={[{ value: "me", label: "Me" }, { value: "any", label: "Anyone" }, ...others.map((p) => ({ value: p.id, label: p.name }))]} /></div>
            <div className="fld"><span>Asked by</span><Select label="Asked by" value={v.agentId ?? ""} onChange={(s) => set({ agentId: s || null })} options={[{ value: "", label: "Any agent" }, ...data.agents.map((a) => ({ value: a.id, label: a.name }))]} /></div>
            <div className="fld"><span>Board</span><Select label="Board" value={v.boardId ?? ""} onChange={(s) => set({ boardId: s || null })} options={[{ value: "", label: "Any board" }, ...data.boards.map((b) => ({ value: b.id, label: b.name }))]} /></div>
          </div>
          <div className="vm-meta"><p className="small muted" aria-live="polite" style={{ margin: 0 }}>{n === 1 ? "1 decision matches" : `${n} decisions match`} right now</p>
            {list.length > 1 && <button type="button" className="btn sm ghost danger" onClick={() => { edit((l) => l.filter((_, i) => i !== sel)); setSel(Math.max(0, sel - 1)); }}><Icon n="trash" size={15} />Delete view</button>}</div>
        </div>}
      </div>
      <div className="dlgf">
        <button type="button" className="btn ghost" onClick={restore}>Reset to defaults</button>
        <span className="grow" />
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn pri" onClick={() => void save()}>Save</button>
      </div>
    </Dialog>
  );
}

/* ---------- one decision ---------- */
function useDecision(id: string) {
  const [d, setD] = useState<DecisionDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false); // only the first load: a failed poll keeps what is on screen
  const load = useCallback(() => loadDecision<{ decision: DecisionDetail }>(id).then((r) => { setD(r.decision); setFailed(false); }, (e) => { if (e instanceof ApiErr && e.status === 404) setMissing(true); else setFailed(true); }), [id]);
  useEffect(() => { void load(); }, [load]);
  usePoll(() => void load());
  const retry = useCallback(() => { setFailed(false); void load(); }, [load]);
  return { d, setD, missing, failed: failed && !d, load, retry };
}

function DecisionDetailView({ id, ws, me, oneBoard, onRow, onBack, onChanged }: { id: string; ws: WorkspaceRef; me: string; oneBoard?: boolean; onRow: (r: DecisionRow) => void; onBack: () => void; onChanged: () => void }) {
  const { d, setD, missing, failed, retry } = useDecision(id);
  const phase = useDelayedLoading(!d && !failed && !missing);
  const toast = useToast();
  const nav = useNavigate();
  const chat = useChat();
  const [menu, setMenu] = useState(false);
  const [view, setView] = useState<number | null>(null); // the file viewer (prototype viewFile)
  const mm = useMenuKeys(menu, () => setMenu(false)); // the ⋯ menu: arrow keys, click outside, Esc back to ⋯ (SPEC §10)
  const [handing, setHanding] = useState(false);
  const [handingSess, setHandingSess] = useState<false | "ended" | "one">(false);
  const [passing, setPassing] = useState(false);
  const prs = usePrStatus("decisions", d?.pr ? id : null, d?.pr ?? "");
  const [waitOk, keepWaiting] = useKeepWaiting(`decision.${id}`); // Keep waiting, remembered in this browser
  const marked = useRef(false);
  useSetViewing("decision", d ? { type: "decision", id, label: d.title, code: d.card?.ref ?? d.board.prefix, boardId: d.board.id, boardName: d.board.name } : null);
  const opened = !!d;
  useEffect(() => { if (opened) rememberOpen(ws.id, "decision", id); }, [opened, ws.id, id]); // Search › Recent
  // opening it marks it read for me (once per open)
  useEffect(() => {
    if (!d || marked.current) return;
    marked.current = true;
    if (d.unread) void markDecisionRead(id, { read: true }).then(() => { onRow({ ...d, unread: false }); changed(); }, () => {});
  }, [d, id, onRow]);
  // 1.21.0 (prototype decisions.js .dmiss): a link to a decision that can't be shown; full screen with Back on phones
  if (missing) return <div className="dmiss"><div className="dhd-top"><button type="button" className="dback" aria-label="Back to decisions" onClick={onBack}><Icon n="back" size={15} /></button></div>
    <div className="estate"><span className="eico"><Icon n="decision" /></span><b>Decision not available</b><p>This decision was deleted or isn’t visible to you. If someone shared the link, ask them to check who can see its board.</p></div>
    <div className="row" style={{ justifyContent: "center" }}><button type="button" className="btn sm" onClick={onBack}>Back to decisions</button></div></div>;
  if (phase !== "done") return <Skeleton kind="decision" phase={phase} />;
  if (!d) return <LoadError kind="decision" onRetry={retry} />;
  const act = async (action: string, b: unknown, ok?: string) => {
    try { const r = await decisionAction<{ decision: DecisionDetail }>(id, action, b); setD(r.decision); onRow(r.decision); onChanged(); if (ok) toast(ok); return r.decision; }
    catch (e) { toast(errMsg(e, "Couldn't do that.")); return null; }
  };
  const unreadIt = async () => { setMenu(false); await markDecisionRead(id, { read: false }); onRow({ ...d, unread: true }); changed(); onBack(); };
  const archive = async (v: boolean) => {
    setMenu(false);
    const r = await act("archive", { archived: v });
    if (r && v) toast(undoCopy.decisionArchived(), { label: "Undo", run: () => void act("archive", { archived: false }) });
    if (r && !v) toast("Decision restored");
  };
  // Undo (7 s) reopens it (src/server/removals.ts); the asking agent is told only once the 7 s pass without Undo
  const withdraw = async () => {
    setMenu(false);
    try {
      const r = await withdrawDecision<{ decision: DecisionDetail; undo?: UndoRef }>(id, {});
      setD(r.decision); onRow(r.decision); onChanged();
      undoToast(toast, undoCopy.decisionWithdrawn(), r.undo, () => loadDecision<{ decision: DecisionDetail }>(id).then((x) => { onRow(x.decision); onChanged(); changed(); }), "The question is open again.");
    } catch (e) { toast(errMsg(e, "Couldn't do that.")); }
  };
  const copy = async () => { setMenu(false); try { await navigator.clipboard.writeText(absHref(decisionHref(d))); toast(linkCopied(decisionHref(d))); } catch { toast("Couldn't copy the link."); } };
  // Pass to someone else: the existing reassign (PATCH toId); the toast's Undo passes it back
  const reassign = async (toId: string, undo?: boolean) => {
    const prev = d.to;
    try {
      const r = await updateDecision<{ decision: DecisionDetail }>(id, { toId }); setD(r.decision); onRow(r.decision); onChanged(); setPassing(false);
      const to = r.decision.to?.name ?? "someone";
      if (undo) toast(`Passed back to ${to}`);
      else toast(`Passed to ${to}`, prev ? { label: "Undo", run: () => void reassign(prev.id, true) } : undefined);
    } catch (e) { toast(errMsg(e, "Couldn't pass it on.")); }
  };
  // the prototype's status: shown only when it says something (an open question between people has none); an open
  // question from an agent means the agent stopped and waits for a person ("Waiting on you" / "Waiting on Marek", amber dot)
  const open = d.status === "open" && !d.archived;
  const status = d.archived ? "Archived" : d.status === "resolved" ? (d.answer?.byType === "agent" ? "Closed by the agent" : "Resolved") : d.status === "withdrawn" ? "Withdrawn"
    : open && d.from.type === "agent" ? (!d.to || d.to.id === me ? "Waiting on you" : `Waiting on ${first(d.to.name)}`) : "";
  const statusCls = d.status === "resolved" && !d.archived ? "ok" : open && d.from.type === "agent" ? "warn" : "";
  // 1.22.0: Hand to another session while the asking session is still open and the agent has another open one
  const oneSess = d.from.type === "agent" && d.status !== "withdrawn" && !d.archived && !!d.ownerSession?.canHand && d.ownerSession.status !== "ended" && (d.ownerSession.others ?? 0) > 0;
  const asker = d.from.type === "agent" && d.project ? `${d.from.name} · ${d.project}` : d.from.name;
  return (
    <article className="ddet" aria-labelledby="dd-t">
      <header className="dhd">
      <div className="ddh1">
        <button type="button" className="dback" aria-label="Back to decisions" onClick={onBack}><Icon n="back" size={15} /></button>
        {/* the product before D-12 and the card (board decisions too), unless the list is filtered to one board */}
        {!oneBoard && <span className="dbrd ddbrd" title={`Board: ${d.board.name}`}><BoardDot color={d.board.color} /><span className="ell">{d.board.name}</span></span>}
        {dnum(d.number) && <span className="mono dnum chip" title={`Short link: /decisions/${dnum(d.number)}`}>{dnum(d.number)}</span>}
        {d.card ? (ws.decisionsOnly ? <span className="dcard" title="Boards are turned off in this workspace"><span className="mono">{d.card.ref}</span><span className="ell">{d.card.title}</span></span>
          : <Link className="dcard" to={cardHref(d.card.ref)}><span className="mono">{d.card.ref}</span><span className="ell">{d.card.title}</span></Link>)
          : <Link className="dcard" to={boardHref(d.board)} title="Asked on the board, not on a card"><span className="mono">{d.board.prefix}</span><span className="ell">{d.board.name} · Board decision</span></Link>}
        <span className="grow" />
        {/* a person's question opens the chat list with the decision attached: pick the agent there (prototype chatDec) */}
        <button type="button" className="btn sm ghost" title={`Chat with ${d.from.type === "agent" ? d.from.name : "an agent"} about this decision`} onClick={() => chat.show(d.from.type === "agent" && d.from.id ? d.from.id : null, { type: "decision", id, label: d.title, code: d.card?.ref ?? d.board.prefix })}><Icon n="chat" /><span className="hide-sm">Chat about this</span></button>
        {d.can.answer && d.options.length === 0 && <button type="button" className="btn sm pri" onClick={() => void act("answer", {}, answeredToast(d))}>Mark as answered</button>}
        <div ref={mm.box} style={{ position: "relative" }} onKeyDown={mm.onKeyDown}>
          <button ref={mm.btn} type="button" className="btn ghost icon sm dmore" aria-label="More actions" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon n="dots" /></button>
          {menu && <div className="pop" role="menu" style={{ right: 0, left: "auto", top: "calc(100% + 6px)", width: 200, minWidth: 0, transformOrigin: "top right" }}>
            {open && <button type="button" role="menuitem" className="mi" autoFocus onClick={() => void unreadIt()}>Mark as unread</button>}
            {d.can.reopen && <button type="button" role="menuitem" className="mi" onClick={() => { setMenu(false); void act("reopen", {}, "Reopened. It's waiting on you."); }}>Reopen</button>}
            {d.card && !ws.decisionsOnly && <button type="button" role="menuitem" className="mi" onClick={() => nav(cardHref(d.card!.ref))}>Open card</button>}
            <button type="button" role="menuitem" className="mi" onClick={() => void copy()}>Copy link</button>
            {d.can.reassign && d.to && <button type="button" role="menuitem" className="mi" onClick={() => { setMenu(false); setPassing(true); }}>Pass to someone else…</button>}
            {d.from.type === "agent" && open && <button type="button" role="menuitem" className="mi" onClick={() => { setMenu(false); setHanding(true); }}>Hand to another agent</button>}
            {oneSess && <button type="button" role="menuitem" className="mi" onClick={() => { setMenu(false); setHandingSess("one"); }}>Hand to another session…</button>}
            <button type="button" role="menuitem" className="mi" onClick={() => void archive(!d.archived)}>{d.archived ? "Restore" : "Archive"}</button>
            {d.can.withdraw && <><div className="sep" /><button type="button" role="menuitem" className="mi danger" onClick={() => void withdraw()}>Withdraw question</button></>}
          </div>}
        </div>
      </div>
      {d.unpicked && !waitOk && <UnpickedBox dec agent={d.from.name} onHand={() => setHanding(true)} onWait={keepWaiting}
        onHandSession={d.ownerSession?.status === "ended" && d.ownerSession.canHand ? () => setHandingSess("ended") : oneSess ? () => setHandingSess("one") : undefined} sessSecond={oneSess}
        body={<>You answered {ago(d.answer?.at ?? d.createdAt)}. It waits until the agent runs again, or another agent that can see the board can take it.</>} />}
      {handingSess && d.ownerSession && d.from.id && <HandOffDialog kind={handingSess === "one" ? "decsess" : "session"} from={d.from.name} onClose={() => setHandingSess(false)}
        load={() => sessionTargets(ws.id, d.from.id!, d.ownerSession!.id, d.from, d.board.name, (bid) => (bid === d.board.id ? d.board.name : null))}
        send={(to) => (handingSess === "one" ? handDecisionSession(id, to) : handSession(ws.id, d.from.id!, d.ownerSession!.id, to))}
        onDone={() => { setHandingSess(false); void loadDecision<{ decision: DecisionDetail }>(id).then((x) => { setD(x.decision); onRow(x.decision); }); }} />}
      {handing && <HandOffDialog from={d.from.name} load={() => decisionTargets(id)} send={(agentId) => handDecision(id, agentId)}
        onClose={() => setHanding(false)} onDone={() => { setHanding(false); void loadDecision<{ decision: DecisionDetail }>(id).then((x) => { setD(x.decision); onRow(x.decision); }); }} />}
      <h2 id="dd-t" className="ddt dh-title">{d.title}</h2>
      {/* 1.22.0 (prototype dmeta2col): the avatar keeps its column; the rest wraps as text, each separator staying at the
          end of the part before it */}
      <div className="ddmeta dmeta2col">
        <Avatar u={av(d.from)} size={22} agent={d.from.type === "agent"} />
        <span className="dmtext">
          <span className="dmpart"><b>{asker}</b> asked <b>{d.to?.name ?? "nobody"}</b><span className="dsep" aria-hidden="true">&nbsp;·</span></span>{" "}
          <span className="dmpart">{ago(d.reopenedAt ?? d.createdAt)}{status && <span className="dsep" aria-hidden="true">&nbsp;·</span>}</span>
          {status && <>{" "}<span className="dmpart"><span className={`dstat ${statusCls}`}>{statusCls === "ok" ? <Icon n="check" size={14} /> : statusCls === "warn" ? <i aria-hidden="true" /> : d.archived ? <Icon n="archive" size={14} /> : null}{status}</span></span></>}
        </span>
        {d.can.reassign && d.to && <button type="button" className="btn sm passbtn" title="Pass this decision to someone else" onClick={() => setPassing(true)}><Icon n="pass" size={14} />Pass on</button>}
      </div>
      {passing && d.to && <PassDialog d={d} me={me} onClose={() => setPassing(false)} onPass={(toId) => reassign(toId)} />}
      {d.from.type === "agent" && d.origin?.repo && <p className="dsess">
        <span>Asked in <b className="mono">{sess(d.origin)}</b></span>
        {d.handledBy?.repo && d.handledBy.session_id !== d.origin.session_id && sess(d.handledBy) !== sess(d.origin) && <><span className="dsep" aria-hidden="true">·</span><span>Handled in <b className="mono">{sess(d.handledBy)}</b></span></>}
      </p>}
      {d.pr && <DecisionPr url={d.pr} s={prs[d.pr]} />}
      </header>
      <div className="ddbody">
        {(d.context || d.blocks.length > 0) && <section className="dsec box dctx" aria-labelledby="dd-ctx">
          <div className="dctx-h"><h3 id="dd-ctx">Context</h3><span className="t1 muted">from {d.from.name}</span>{d.from.type === "agent" && <button type="button" className="tipi" data-tip="The agent writes this part and decides what goes in it: text, numbers, charts, tables, images or code. Kumiban only displays it." aria-label="About context: written by the agent"><Icon n="info" size={15} /></button>}</div>
          {d.context && <Context src={d.context} />}
          <Blocks blocks={d.blocks} decisionId={d.id} />
        </section>}
        {d.attachments.length > 0 && <section className="dsec box" aria-labelledby="dd-att"><h3 id="dd-att">Attachments · {d.attachments.length}</h3>
          {/* prototype fileTiles: a thumbnail for pictures, the type tile for everything else, then name and size */}
          <div className="files dfiles">{d.attachments.map((f, i) => <button key={f.id} type="button" className="file" onClick={() => setView(i)} aria-label={`Open ${f.fileName}`}>
            <span className="th">{f.mime.startsWith("image/") && !f.mime.includes("svg") ? <img src={f.url} alt="" /> : <FtTile name={f.fileName} mime={f.mime} />}</span>
            <span className="nm"><b className="ell">{f.fileName}</b><span className="t1 muted">{f.size ? fsize(f.size) : ""}</span></span>
          </button>)}</div>
          {view !== null && <Viewer files={viewFiles(d)} at={view} setAt={setView} link={() => decisionHref(d)} />}
        </section>}
        {/* prototype decDetail order: Options, then Links, then the no-options hint, then Discussion */}
        <Answer d={d} onAnswer={(b) => act("answer", b, answeredToast(d))} onPass={d.can.reassign && d.to?.id === me ? () => setPassing(true) : undefined} />
        {(d.links?.length ?? 0) > 0 && <section className="dsec box" aria-labelledby="dd-links"><h3 id="dd-links">Links · {d.links?.length ?? 0}</h3><AgentLinks links={d.links ?? []} /></section>}
        {d.can.answer && d.options.length === 0 && <p className="t1 muted noopt">No options: reply below, then press Mark as answered. Your latest comment becomes the answer.</p>}
        <Discussion d={d} me={me} onSend={(body, attachmentIds) => act("messages", { body, attachmentIds })}
          onDelete={async (mid) => { try { const r = await deleteDecisionMessage<{ decision: DecisionDetail }>(id, mid); setD(r.decision); onRow(r.decision); } catch (e) { toast(errMsg(e, "Couldn't delete the comment.")); } }} />
      </div>
    </article>
  );
}

// a decision's files for the viewer: pictures preview from their signed address; Copy link copies the decision's
const viewFiles = (d: DecisionDetail): ViewFile[] => d.attachments.map((f) => ({ ...f, previewUrl: f.mime.startsWith("image/") && !f.mime.includes("svg") ? f.url : null }));

function Context({ src }: { src: string }) {
  const parts = useMemo(() => splitRecommendation(src), [src]);
  return <>{parts.map((p, i) => (p.rec
    ? <div key={i} className="mdrec" role="note"><span className="mdrec-h"><Icon n="star" size={13} />Recommendation</span><Md src={p.md} /></div>
    : <Md key={i} src={p.md} />))}</>;
}

function Md({ src, inline }: { src: string; inline?: boolean }) {
  const refs = useRefLinks(), onClick = useRefClick();
  const html = useMemo(() => (inline ? renderInline(src, refs) : renderMarkdown(src, refs)), [src, inline, refs]);
  return inline ? <span className="md" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} /> : <div className="md" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

/* ---------- agent-defined blocks (SPEC §5.2a): rendered by Kumiban, never agent HTML or SVG ---------- */
const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
function Blocks({ blocks, decisionId }: { blocks: Record<string, unknown>[]; decisionId?: string }) {
  return <>{blocks.map((b, i) => {
    switch (b.type) {
      case "text": return <div key={i} className="blk">{str(b.title) && <h4>{str(b.title)}</h4>}<Md src={str(b.md)} /></div>;
      case "metrics": return <div key={i} className="blk metrics">{arr(b.items).slice(0, 4).map((m, j) => { const x = m as Record<string, unknown>; return <div key={j} className="metric"><b>{str(x.value)}</b><span>{str(x.label)}</span>{str(x.note) && <small>{str(x.note)}</small>}</div>; })}</div>;
      case "chart": return <Chart key={i} b={b} />;
      // prototype ctxBlock: table and code are a figure with a bold figcaption; cells take **bold** and `code`
      case "table": return <figure key={i} className="blk blk-fig">{str(b.title) && <figcaption><b>{str(b.title)}</b></figcaption>}<div className="tblw"><table className="dtbl"><thead><tr>{arr(b.cols).map((c, j) => <th key={j} scope="col">{str(c)}</th>)}</tr></thead>
        <tbody>{arr(b.rows).slice(0, 100).map((r, j) => <tr key={j}>{arr(r).map((c, k) => <td key={k}><Md inline src={str(c)} /></td>)}</tr>)}</tbody></table></div></figure>;
      // SPEC §5.2a: an https image comes through the server (it fetches, checks and re-encodes it; the browser never asks the
      // agent's host), an attachment through the attachment store with the card-file checks; lazy, never agent HTML
      case "images": return <div key={i} className="blk imgs">{arr(b.items).slice(0, 4).map((m, j) => <BlockImage key={j} item={m as Record<string, unknown>} src={decisionId ? decisionImageUrl(decisionId, i, j) : ""} />)}</div>;
      case "code": return <figure key={i} className="blk blk-fig">{str(b.title) && <figcaption><b>{str(b.title)}</b>{str(b.lang) && ` · ${str(b.lang)}`}</figcaption>}<pre className="dcode"><code>{str(b.text)}</code></pre></figure>;
      // prototype .blk-call: no icon; the tone is a class (info unless the agent says warn)
      case "callout": return <div key={i} className={`blk callout ${b.tone === "warn" ? "warn" : "info"}`} role="note"><Md inline src={str(b.text)} /></div>;
      default: return null;
    }
  })}</>;
}
function BlockImage({ item, src }: { item: Record<string, unknown>; src: string }) {
  const att = str(item.attachment), u = str(item.url), alt = str(item.alt) || str(item.caption), cap = str(item.caption);
  const [url, setUrl] = useState<string | null>(att ? null : src || null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    if (!att) return;
    let on = true;
    loadInlineFileUrl<{ url: string }>(att).then((r) => { if (on) setUrl(r.url); }, () => { if (on) setBroken(true); });
    return () => { on = false; };
  }, [att]);
  const host = urlHost(u);
  return <figure>
    {broken || (!url && !att) ? <span className="rimg">{u && host ? <a href={u} target="_blank" rel="noopener noreferrer nofollow">{str(item.alt) || "Image"} · {host}</a> : "Image unavailable"}</span>
      : url ? <img src={url} alt={alt} loading="lazy" decoding="async" onError={() => setBroken(true)} /> : <span className="rimg" aria-busy="true">Loading image…</span>}
    {cap && <figcaption><Md inline src={cap} /></figcaption>}
  </figure>;
}
// SPEC §5.2 chart block, §10 Rules: neutral bars, the highlighted one in --ink; each bar or point carries
// its value with the unit, a value axis (0, half, rounded top) sits on the left, and "Values in <unit> · <subtitle>" under it
function Chart({ b }: { b: Record<string, unknown> }) {
  const data = arr(b.data).slice(0, 60).map((p) => { const x = p as Record<string, unknown>; return { x: str(x.x), y: Math.max(0, Number(x.y) || 0) }; });
  const hl = str(b.highlight), unit = str(b.unit);
  const { top, ticks } = axisTicks(data.map((p) => p.y));
  const foot = unitLine(unit, str(b.sub));
  const pct = (y: number) => `${(y / top) * 100}%`;
  const label = `${str(b.title)}: ${data.map((p) => `${p.x} ${fmtValue(p.y, unit)}`).join(", ")}`;
  const n = Math.max(1, data.length);
  return (
    <figure className="blk chart">
      <figcaption><b>{str(b.title)}</b>{str(b.sub) && ` · ${str(b.sub)}`}</figcaption>
      <div className="cplot" role="img" aria-label={label}>
        <div className="yax" aria-hidden="true">{ticks.map((t) => <span key={t} style={{ bottom: pct(t) }}>{fmtValue(t, unit)}</span>)}</div>
        <div className="carea" aria-hidden="true">
          {ticks.map((t) => <i key={t} className="gl" style={{ bottom: pct(t) }} />)}
          {b.kind === "line"
            ? <>
                <svg viewBox={`0 0 ${n * 40} 100`} preserveAspectRatio="none" className="line">
                  <polyline fill="none" points={data.map((p, i) => `${(i + 0.5) * 40},${100 - (p.y / top) * 100}`).join(" ")} />
                </svg>
                {data.map((p, i) => <span key={i} className={`lpt${p.x === hl ? " hl" : ""}`} style={{ left: `${((i + 0.5) / n) * 100}%`, bottom: pct(p.y) }}><b className="bv">{fmtValue(p.y, unit)}</b></span>)}
              </>
            : <div className="bars">{data.map((p, i) => <div key={i} className={`bar1${p.x === hl ? " hl" : ""}`}><i style={{ height: pct(p.y) }}><b className="bv">{fmtValue(p.y, unit)}</b></i></div>)}</div>}
        </div>
        <span aria-hidden="true" />
        <div className="xax" aria-hidden="true">{data.map((p, i) => <span key={i} className={p.x === hl ? "hl" : ""}>{p.x}</span>)}</div>
      </div>
      {foot && <span className="vunit">{foot}</span>}
    </figure>
  );
}

/* ---------- options and answering ---------- */
// prototype decDetail: the settled options keep the chosen row marked "Chosen", with the person's note under it
// ("“note” — Ana Ruiz, 2 h"); "Something else" shows its note under its own row. Who answered is the green chip at the
// end of the Discussion (answerChip).
// "Pass to someone else", the people who can see the board as radio rows (the person asked
// now disabled, "Asked now"), a find field above 6 people, Cancel and "Pass to <first name>". The server checks the rule.
function PassDialog({ d, me, onClose, onPass }: { d: DecisionDetail; me: string; onClose: () => void; onPass: (toId: string) => Promise<void> }) {
  const [pick, setPick] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const all = d.people;
  const n = q.trim().toLowerCase();
  const list = all.filter((p) => !n || p.name.toLowerCase().includes(n) || (p.title ?? "").toLowerCase().includes(n));
  const chosen = all.find((p) => p.id === pick);
  const go = async () => { if (!pick) return; setBusy(true); await onPass(pick); setBusy(false); };
  return (
    <Dialog open onClose={onClose} title="Pass to someone else" className="sheet narrow">
      <div className="dlgb stack">
        <p className="t2 muted" style={{ margin: 0 }}>{d.from.name} asked {d.to?.id === me ? "you" : d.to?.name ?? "nobody"}. The person you pick is asked instead and told right away; the question, options and discussion stay as they are. Anyone who can see <b>{d.board.name}</b> can be picked.</p>
        {all.length > 6 && <label className="dsearch"><span className="sr">Find a person</span><Icon n="search" size={15} /><input className="in" type="search" placeholder="Find a person" value={q} autoComplete="off" onChange={(e) => setQ(e.target.value)} /></label>}
        <div role="radiogroup" aria-label="Pass to" className="stack passlist" style={{ gap: "var(--s-xs)" }}>
          {list.length ? list.map((p) => {
            const now = p.id === d.to?.id;
            return (
              <label key={p.id} className={`handrow${now ? " off" : ""}`}>
                <input type="radio" name="passto" value={p.id} checked={pick === p.id} disabled={now} onChange={() => setPick(p.id)} />
                <Avatar u={av(p)} size={30} />
                <span className="grow handwho"><b className="t2 ell">{p.name}{p.id === me ? " (you)" : ""}</b><span className="t1 muted">{now ? "Asked now" : [p.title, p.guest ? "Guest" : ""].filter(Boolean).join(" · ")}</span></span>
              </label>
            );
          }) : <p className="t2 muted" style={{ margin: 0 }}>{all.length > 1 ? `No one by that name can see ${d.board.name}.` : `No one else can see ${d.board.name}. Share the board first.`}</p>}
        </div>
        <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn pri" aria-busy={busy || undefined} disabled={busy || !chosen} onClick={() => void go()}>{chosen ? `Pass to ${first(chosen.name)}` : "Pass on"}</button></div>
      </div>
    </Dialog>
  );
}

function Answer({ d, onAnswer, onPass }: { d: DecisionDetail; onAnswer: (b: { option?: string; note?: string }) => Promise<unknown>; onPass?: () => void }) {
  const [pick, setPick] = useState<string>("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const rec = d.options.find((o) => o.recommended);
  const cols = d.columns.filter((c) => d.options.some((o) => { const v = (o.values?.[c.key] ?? "").trim(); return v && v !== "—"; }));
  const send = async (b: { option?: string; note?: string }) => { setBusy(true); await onAnswer(b); setBusy(false); };
  if (!d.options.length) return null;
  const ans = d.answer;
  const can = d.can.answer && !ans;
  const chosen = ans ? ans.option ?? "" : pick;
  const byAgent = ans?.byType === "agent";
  const showNote = !!ans?.note && !byAgent && !/^Answered by /.test(ans.note);
  const other = ans?.option === "other";
  return (
    <section className={`dsec box dobox${ans ? " dsettled" : ""}`} aria-labelledby={`opt-${d.id}`}>
      <div className="dctx-h"><h3 id={`opt-${d.id}`}>Options</h3>{d.from.type === "agent" && <button type="button" className="tipi" data-tip="The agent chooses the options and the columns to compare them by. You can always answer with something else." aria-label="About options"><Icon n="info" size={15} /></button>}</div>
      <div className="tblw"><table className="dopts">
        {cols.length > 0 && <thead><tr><th scope="col">Option</th>{cols.map((c) => <th key={c.key} scope="col">{c.name}</th>)}</tr></thead>}
        <tbody>
          {/* prototype decDetail: the whole row picks; the radio stays (disabled) once it can't be answered; "A · Label" all bold */}
          {d.options.map((o) => (
            <tr key={o.key} className={`opt${chosen === o.key ? " sel" : ""}`} aria-current={ans && chosen === o.key ? "true" : undefined} onClick={can ? () => setPick(o.key) : undefined}>
              <th scope="row">
                <label className="dopt"><input type="radio" name={`opt-${d.id}`} value={o.key} checked={chosen === o.key} disabled={!can} onChange={() => setPick(o.key)} />
                  <span><b>{o.key} · {o.label}</b>{o.recommended && <span className="orec">Recommended by agent</span>}
                    {ans && chosen === o.key && <><span className="ochosen"><Icon n="check" size={12} /> Chosen</span>
                      {showNote && <span className="ansnote">“{ans.note}”<span className="muted"> — {ans.by ?? "Someone"}{ans.at ? `, ${ago(ans.at)}` : ""}</span></span>}</>}</span></label>
              </th>
              {cols.map((c) => <td key={c.key} data-l={c.name}><Md inline src={o.values?.[c.key] ?? ""} /></td>)}
            </tr>
          ))}
        </tbody>
      </table></div>
      {/* prototype .oth: "Something else" is its own block under the table, its note box indented under the label */}
      {(can || other) && <div className={`oth${pick === "other" || other ? " on" : ""}`}>
        <label className="row othl"><input type="radio" name={`opt-${d.id}`} value="other" checked={pick === "other" || other} disabled={!can} onChange={() => setPick("other")} /><b>Something else</b>{other && <span className="ochosen"><Icon n="check" size={12} /> Chosen</span>}</label>
        {can && pick === "other" && <form onSubmit={(e) => e.preventDefault()}><textarea className="in" rows={2} aria-label="Your answer" placeholder={`Tell ${d.from.type === "agent" ? d.from.name : "them"} what to do instead…`} value={note} maxLength={5000} onChange={(e) => setNote(e.target.value)} /></form>}
        {other && ans?.note && <div className="t2 othn">{ans.note}</div>}
      </div>}
      {can && <div className="row wrap dabar">
        {pick === "other" ? <button type="button" className="btn pri" aria-busy={busy || undefined} disabled={busy || !note.trim()} onClick={() => void send({ option: "other", note: note.trim() })}>Send answer</button>
          : <button type="button" className="btn pri" aria-busy={busy || undefined} disabled={busy || !pick} onClick={() => void send({ option: pick })}>{pick ? `Choose ${pick}` : "Pick an option"}</button>}
        {/* prototype letAgent: the answer carries "Go with your recommendation." */}
        {d.from.type === "agent" && rec && !pick && <button type="button" className="btn ghost" disabled={busy} onClick={() => void send({ option: rec.key, note: "Go with your recommendation." })}>Go with the agent&apos;s pick ({rec.key})</button>}
        {onPass && <><span className="grow" /><button type="button" className="lnk2 passlnk" onClick={onPass}>Not yours to decide? Pass it on</button></>}
      </div>}
    </section>
  );
}
// the green chip at the end of the Discussion (prototype decDetail): "Ana answered A · Label · 2 h", "Ana answered with
// something else · 2 h", "<agent> closed its own question · <note> · 2 h"
export function answerChip(d: Pick<DecisionDetail, "answer" | "options">) {
  const a = d.answer;
  if (!a) return "";
  const when = a.at ? ` · ${ago(a.at)}` : "";
  if (a.byType === "agent") return `${a.by ?? "The agent"} closed its own question${a.note && !/^Answered by /.test(a.note) ? ` · ${a.note}` : ""}${when}`;
  const what = a.option === "other" ? " with something else" : a.option ? ` ${a.option} · ${a.label ?? d.options.find((o) => o.key === a.option)?.label ?? ""}` : "";
  return `${a.by ?? "Someone"} answered${what}${when}`;
}

// prototype .cform with menPop and cbar: @ suggests the people who can see the board and the asking agent; the paperclip
// stages files (they upload now and attach when the comment is sent; sending waits for them); ⌘Enter sends
type Up = { key: string; name: string; size: number; mime: string; done: number; att?: Attachment; failed?: string; ctl?: AbortController };
const MAX_FILES = 10;
function Discussion({ d, me, onSend, onDelete }: { d: DecisionDetail; me: string; onSend: (body: string, attachmentIds: string[]) => Promise<unknown>; onDelete: (id: string) => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const [ups, setUps] = useState<Up[]>([]);
  const [q, setQ] = useState<{ start: number; text: string } | null>(null);
  const [actIdx, setActIdx] = useState(0);
  const ta = useRef<HTMLTextAreaElement>(null), pick = useRef<HTMLInputElement>(null);
  // the card comment's @ picker (prototype menPop 'dnote'); a decision mention inserts the full name
  const people: MentionRow[] = [...d.people.filter((p) => p.id !== me).map((p) => ({ ...p, kind: "person" as const, ins: p.name, sub: mentionSub(p) })),
    ...(d.from.type === "agent" && d.from.id ? [{ id: d.from.id, name: d.from.name, initials: d.from.initials, avatarColor: null, kind: "agent" as const, ins: d.from.name, sub: "Agent" }] : [])];
  const matches = q ? mentionMatches(people, q.text) : [];
  const setUp = (key: string, p: Partial<Up>) => setUps((u) => u.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const run = async (key: string, file: File) => {
    const ctl = new AbortController();
    setUp(key, { ctl, failed: undefined, done: 0 });
    try { const att = await uploadDecisionFile(d.id, file, { signal: ctl.signal, onProgress: (done) => setUp(key, { done }) }); setUp(key, { att, done: 1, ctl: undefined }); }
    catch (e) { if (ctl.signal.aborted) return; const why = errMsg(e, `Couldn't upload “${file.name}”.`); setUp(key, { failed: why, ctl: undefined }); toast(why); }
  };
  const files = useRef(new Map<string, File>());
  const stage = (fs: File[]) => {
    if (!fs.length) return;
    if (fs.length > MAX_FILES) toast(`Only the first ${MAX_FILES} files are attached at a time.`);
    const add = fs.slice(0, MAX_FILES).map((file) => { const key = `${Date.now()}-${Math.random()}`; files.current.set(key, file); return { key, name: file.name, size: file.size, mime: file.type, done: 0 }; });
    setUps((u) => [...u, ...add]);
    for (const x of add) void run(x.key, files.current.get(x.key)!);
  };
  const remove = (x: Up) => { x.ctl?.abort(); files.current.delete(x.key); setUps((u) => u.filter((y) => y.key !== x.key)); };
  const waiting = ups.some((x) => !x.att && !x.failed), failed = ups.some((x) => !!x.failed);
  const send = async () => {
    const t = v.trim(); if ((!t && !ups.length) || busy) return;
    if (failed) { toast("An upload failed. Retry it or remove it first."); return; }
    if (waiting) { toast("Wait for the upload to finish"); return; }
    setBusy(true);
    const ok = await onSend(t, ups.map((x) => x.att?.id).filter((x): x is string => !!x));
    setBusy(false);
    if (ok) { setV(""); setUps([]); files.current.clear(); }
  };
  const track = (val: string, caret: number) => {
    const m = /(^|\s)@([^\s@]{0,30})$/.exec(val.slice(0, caret));
    setQ(m ? { start: caret - (m[2]?.length ?? 0) - 1, text: m[2] ?? "" } : null); setActIdx(0);
  };
  const choose = (p: MentionRow) => {
    if (!q || !ta.current) return;
    const caret = ta.current.selectionStart, ins = `@${p.ins} `;
    setV(v.slice(0, q.start) + ins + v.slice(caret)); setQ(null);
    requestAnimationFrame(() => { ta.current?.focus(); ta.current?.setSelectionRange(q.start + ins.length, q.start + ins.length); });
  };
  const keys = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (q && matches.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setActIdx((a) => (a + 1) % matches.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setActIdx((a) => (a - 1 + matches.length) % matches.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); const p = matches[actIdx]; if (p) choose(p); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setQ(null); return; }
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); }
  };
  const chip = answerChip(d);
  return (
    <section className="dsec box ddisc" aria-labelledby={`disc-${d.id}`}>
      <h3 id={`disc-${d.id}`}>Discussion</h3>
      <ul className="dthread">{d.messages.map((m) => m.kind === "system"
        ? <li key={m.id} className="dsys"><Icon n={/^Picked up by /.test(m.body) ? "check" : "arrow"} size={14} /><span>{m.body}</span><span className="muted small dsyst">· {ago(m.createdAt)}</span></li>
        : <li key={m.id} className="dmsg"><Avatar u={av(m)} size={30} agent={m.authorType === "agent"} /><div className="grow">
            <div><b>{fullName(m)}</b> <span className="meta2">{fullDate(m.createdAt)}</span></div>
            {m.body && <div className="dbody"><MarkdownText text={m.body} /></div>}
            {(m.files?.length ?? 0) > 0 && <div className="mfiles">{m.files!.map((f) => <MsgFile key={f.id} f={f} />)}</div>}
            {m.authorType === "user" && m.authorId === me && <div className="meta2"><button type="button" className="lnk" onClick={() => void onDelete(m.id)}>Delete</button></div>}
          </div></li>)}
      </ul>
      {d.messages.length === 0 && <p className="small muted dnone">No comments yet.</p>}
      {chip && <div className="chip c-ok dansw">{chip}</div>}
      {/* prototype .cform: a 40 px box that grows to 92 px while focused or holding text; the buttons show only then */}
      <form className={`dcform${v || ups.length ? " has" : ""}`} onSubmit={(e) => { e.preventDefault(); void send(); }}
        onDragOver={(e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); e.stopPropagation(); } }}
        onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); e.stopPropagation(); stage([...e.dataTransfer.files]); }}>
        <div className="rel">
          <textarea ref={ta} className="in" aria-label="Comment on this decision" placeholder={d.from.type === "agent" ? `Write a comment… ${d.from.name} will reply` : "Write a comment…"} value={v} maxLength={10000}
            role="combobox" aria-expanded={!!q && matches.length > 0} aria-controls={`dmen-${d.id}`} aria-autocomplete="list" aria-activedescendant={q && matches[actIdx] ? `dmen-${d.id}-${matches[actIdx]?.id}` : undefined}
            onChange={(e) => { setV(e.target.value); track(e.target.value, e.target.selectionStart); }} onKeyDown={keys} onBlur={() => setTimeout(() => setQ(null), 150)}
            onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); stage([...e.clipboardData.files]); } }} />
          {q && matches.length > 0 && <MentionPop id={`dmen-${d.id}`} rows={matches} act={actIdx} onPick={choose} />}
        </div>
        {ups.length > 0 && <ul className="staged" aria-label="Files on this comment">{ups.map((x) => {
          const pct = Math.round(x.done * 100), going = !x.att && !x.failed;
          return <li key={x.key} className={`upchip${x.failed ? " upfailed" : ""}`} title={x.failed}>
            {x.att?.previewUrl ? <img className="upthumb" src={x.att.previewUrl} alt="" /> : <FtMini name={x.name} mime={x.att?.mime ?? x.mime} />}
            <span className="ell upname">{x.name}</span>
            <span className={`sm${x.failed ? " upfail" : " mut"}`}>{x.failed ? "Upload failed" : going ? (pct >= 100 ? "Finishing…" : `${pct}%`) : fsize(x.size)}</span>
            {x.failed && <button type="button" className="linkish sm" aria-label={`Retry ${x.name}`} onClick={() => { const f = files.current.get(x.key); if (f) void run(x.key, f); }}>Retry</button>}
            <button type="button" className="btn ghost icon sm" aria-label={`${going ? "Cancel upload of" : "Remove"} ${x.name}`} onClick={() => remove(x)}><Icon n="x" size={13} /></button>
            {going && <i className="upbar" role="progressbar" aria-label={`Uploading ${x.name}`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><b style={{ width: `${pct}%` }} /></i>}
          </li>;
        })}</ul>}
        <div className="cbtns"><button type="submit" className="btn pri sm" aria-busy={busy || undefined} disabled={busy || (!v.trim() && !ups.length)} aria-disabled={waiting || failed || undefined}>{waiting ? "Uploading…" : "Comment"}</button>
          <button type="button" className="cattach" aria-label="Attach files" title="Attach files" onClick={() => pick.current?.click()}><PI n="clip" /></button>
          <input ref={pick} type="file" multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; stage(f); }} />
          <span className="small muted">⌘Enter</span></div>
      </form>
    </section>
  );
}

/* ---------- the card's Decisions section ("Decisions on the card") ---------- */
// ro: the card is on a read-only board (Free, over the board limit). The prototype's read-only card dialog drops the
// option buttons, Choose, the expand and Show more; Discuss stays. The server's can.answer is false there too.
export function CardDecisions({ cardId, me, ro = false }: { cardId: string; me: string; ro?: boolean }) {
  const [exp, setExp] = useState<string | null | undefined>(undefined);
  const [more, setMore] = useState(false);
  const fk = `kb-dfold-${me}-${cardId}`; // per person and per card, never part of the card data
  const [fold, setFold] = useState(() => { try { return localStorage.getItem(fk) !== "0"; } catch { return true; } });
  const toast = useToast();
  const { data: list, failed, reload: load } = useLoad(() => loadCardDecisions<{ decisions: DecisionDetail[] }>(cardId).then((r) => r.decisions), [cardId]);
  usePoll(() => void load());
  if (failed) return <LoadError kind="rows" onRetry={() => void load()} />;
  if (!list || list.length === 0) return null;
  const open = list.filter((d) => d.status === "open").sort((a, b) => Number(b.to?.id === me) - Number(a.to?.id === me) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const done = list.filter((d) => d.status !== "open");
  const mine = open.filter((d) => d.to?.id === me).length;
  const answer = async (d: DecisionDetail, b: { option?: string; note?: string }) => {
    try { await answerDecision(d.id, b); toast(answeredToast(d)); await load(); changed(); } catch (e) { toast(errMsg(e, "Couldn't send the answer.")); }
  };
  const setF = (v: boolean) => { setFold(v); try { localStorage.setItem(fk, v ? "1" : "0"); } catch { /* per-device */ } };
  const shown = more ? open : open.slice(0, 3);
  const expanded = exp === undefined ? open[0]?.id ?? null : exp;
  // prototype decSection + pinBlock: the split icon in the section's icon column, "3 open · 2 waiting on you" inline, one
  // bordered container; each open decision a row that expands (one at a time) into the context, options and actions
  return (
    <section className="sec2 decsec" aria-labelledby="cd-dec"><span className="ico"><PI n="decision" /></span><div className="bd">
      <div className="hd"><h3 id="cd-dec" className="grow">Decisions{open.length > 0 && <span className="decsec-n">{open.length} open{mine > 0 ? ` · ${mine} waiting on you` : ""}</span>}</h3></div>
      {/* prototype pinBlock: one open decision is a flat "Decision" pin (asker line, bold title, no fold); more get the
          "N decisions · M waiting on you" tag over rows that expand one at a time */}
      {open.length === 1 && open[0] && <div className="pin">
        <div className="row"><span className="pintag grow"><PI n="decision" /> Decision</span></div>
        <div className="row t1 pinask"><Avatar u={av(open[0].from)} size={22} agent={open[0].from.type === "agent"} /><b>{open[0].from.type === "agent" && open[0].project ? `${open[0].from.name} · ${open[0].project}` : open[0].from.name}</b> asked {open[0].to?.id === me ? "you" : first(open[0].to?.name ?? "nobody")} · {ago(open[0].reopenedAt ?? open[0].createdAt)}</div>
        <b className="pintitle">{open[0].title}</b>
        <PinBody d={open[0]} ro={ro} mine={open[0].to?.id === me} onAnswer={(b) => answer(open[0]!, b)} />
      </div>}
      {open.length > 1 && <div className="pin pinmulti">
        <div className="row"><span className="pintag grow"><PI n="decision" /> {open.length} decisions{mine > 0 && <span className="pinsub"> · {mine} waiting on you</span>}</span></div>
        <div className="pinlist">{shown.map((d) => {
          const on = d.id === expanded;
          return (
            <div key={d.id} className={`pinrow${on ? " on" : ""}`}>
              <div className="pinhd"><button type="button" className="pinx" aria-expanded={on} disabled={ro} onClick={() => setExp(on ? null : d.id)}>
                <Avatar u={av(d.from)} size={22} />
                <span className="grow pint"><span className="pinrt">{d.unread && d.to?.id === me && <i className="ddot" aria-label="New" />}{d.title}</span>
                  <span className="pinrm">{d.from.name} → {d.to?.id === me ? "you" : first(d.to?.name ?? "nobody")} · {ago(d.reopenedAt ?? d.createdAt)}</span></span>
                <span className="pinchev" aria-hidden="true"><PI n="chev" /></span>
              </button></div>
              {on && <PinBody d={d} ro={ro} mine={d.to?.id === me} onAnswer={(b) => answer(d, b)} />}
            </div>
          );
        })}</div>
        {open.length > 3 && !ro && <button type="button" className="lnk pinmore" onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show ${open.length - 3} more`}</button>}
      </div>}
      {done.length > 0 && <>
        <button type="button" className="decdone-t" aria-expanded={!fold} onClick={() => setF(!fold)}><span className={`chev${fold ? "" : " up"}`}><PI n="chev" /></span>{done.length} answered decision{done.length === 1 ? "" : "s"}</button>
        {!fold && <div className="decdone">{done.map((d) => (
          <Link key={d.id} to={decisionHref(d)} className="decdone-r"><span className="grow">
            <span className="decdone-q">{d.title}</span>
            {/* prototype decAnsLabel: the agent's closing note, "other" labelled with its note; the note line only under an option */}
            <span className="decdone-a"><PI n="chk13" size={12} />{doneLabel(d)}</span>
            {d.answer?.note && d.answer.byType !== "agent" && d.answer.option && d.answer.option !== "other" && !/^Answered by /.test(d.answer.note) && <span className="decdone-n">“{d.answer.note.slice(0, 120)}”</span>}
            <span className="decdone-m">{d.answer?.by ?? d.from.name} · {ago(d.answer?.at ?? d.createdAt)}</span>
          </span><span className="decdone-go" aria-hidden="true"><PI n="open" /></span></Link>
        ))}</div>}
      </>}
    </div></section>
  );
}
const doneLabel = (d: DecisionDetail) => {
  const a = d.answer;
  if (!a) return d.status === "withdrawn" ? "Withdrawn" : "Closed";
  if (a.byType === "agent") return a.note && !/^Answered by /.test(a.note) ? `Closed by the agent: ${a.note}` : "Closed by the agent · no answer needed";
  return a.option && a.option !== "other" ? `${a.option} · ${a.label ?? ""}` : a.note || "Answered";
};
// the expanded decision (prototype pinFull): context, full context link, options as boxed rows with the agent's pick,
// files, then Pick an option / Choose X and Discuss
function PinBody({ d, ro, mine, onAnswer }: { d: DecisionDetail; ro: boolean; mine: boolean; onAnswer: (b: { option?: string; note?: string }) => Promise<unknown> }) {
  const [view, setView] = useState<number | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const preview = d.context.replace(/[*`_#>]/g, "").replace(/\s+/g, " ").trim();
  const n = d.blocks.length;
  const can = !ro && d.can.answer && d.options.length > 0;
  const send = async () => { if (!pick) return; setBusy(true); await onAnswer({ option: pick }); setBusy(false); };
  return (
    <div className="pinbody">
      {preview && <p className="pinctx">{preview}</p>}
      <Link to={decisionHref(d)} className="pinfull">{n ? `Full context and ${n} visual${n === 1 ? "" : "s"}` : d.context ? "Full context" : "Open in Decisions"}<PI n="open" size={12} /></Link>
      {can && <div className="pinopts" role="radiogroup" aria-label="Options">{d.options.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={pick === o.key} className={`toggle pinopt${pick === o.key ? " on" : ""}`} onClick={() => setPick(o.key)}>
          <b>{o.key}</b><span className="grow">{o.label}</span>{o.recommended && <span className="rec">Agent&apos;s pick</span>}
        </button>
      ))}</div>}
      {d.attachments.length > 0 && <div className="row wrap pinfiles">{d.attachments.map((f, i) => <button key={f.id} type="button" className="chipbtn" onClick={() => setView(i)}><PI n="clip" />{f.fileName}</button>)}</div>}
      {view !== null && <Viewer files={viewFiles(d)} at={view} setAt={setView} link={() => decisionHref(d)} />}
      {(ro ? mine : d.can.answer) && <div className="row pinacts">
        {can && <button type="button" className="btn pri sm" aria-busy={busy || undefined} disabled={busy || !pick} onClick={() => void send()}>{pick ? `Choose ${pick}` : "Pick an option"}</button>}
        <Link to={decisionHref(d)} className="btn sm">Discuss</Link>
      </div>}
    </div>
  );
}

/* ---------- the card-face chip ---------- */
export function DecisionChip({ decs, me, people }: { decs: { toId: string | null }[]; me: string; people: { id: string; name: string }[] }) {
  if (!decs.length) return null;
  const mine = decs.filter((x) => x.toId === me).length;
  const other = decs.find((x) => x.toId !== me);
  const name = mine ? "" : first(people.find((p) => p.id === other?.toId)?.name ?? "");
  const tip = mine ? "Decision waiting on you" : `Decision waiting on ${name || "someone"}`;
  return <span className="dchip" title={tip}><Icon n="decision" size={12} />{mine > 1 ? mine : name}<span className="sr">{tip}</span></span>;
}
