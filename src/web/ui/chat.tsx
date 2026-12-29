// SPDX-License-Identifier: FSL-1.1-MIT
// The chat panel (SPEC "Chat panel", §6.3a, §7.2, "Chat states", "Sessions, repositories and boards"): one right-side
// panel available everywhere. Conversation list → a conversation with one agent: messages, what you're viewing as
// context, # references, files, "To: <session>", day separators, honest delivery states. Text is plain text.
import { agentHref, cardHref } from "../integration/paths.ts";
import { IdLink } from "./components/id-link.tsx";
import { sessionBack, soloChat } from "./lib/chat-back.ts";
import type { ChatView } from "./lib/chat-back.ts";
import type { IdKind } from "./components/id-link.tsx";
import { InlineLoad, LoadError, Pending, Skeleton, useDelayedLoading } from "./loading.tsx";
import { Fragment, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { rememberOpen } from "../integration/recent.ts";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { createPortal } from "react-dom";
import type { Attachment, SearchData, WorkspaceRef } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { SecretErr, secretText, useToast } from "./components/toasts.tsx";
import { Select } from "./components/inputs.tsx";
import { TipCard } from "./tips.tsx";
import { useLive, useViewing } from "../integration/live.ts";
import { useNow } from "../integration/clock.ts";
import type { Viewing } from "../integration/live.ts";
import "./chat.css";
import { AgentLinks, MarkdownText } from "./links.tsx";
import { useSession } from "../integration/session.ts";
import { chatGoneLine } from "./lib/legal.ts";
import { MemoryProposalCard, ProposalCard } from "./proposal.tsx";
import { chatTarget, pickable } from "./lib/chat-to.ts";
import { ALL_PREFIX, allLabel, allSessionsItem, allSub, allTrigger, bcLine, bcQuote, bcReceipt } from "./lib/chat-all.ts";
import type { ToHeld } from "./lib/chat-to.ts";
import { HandOffDialog, UnpickedBox, chatTargets, handSession, sessionTargets, useKeepWaiting } from "./hand-off.tsx";
import { useBoards } from "./boards.tsx";
import { LISTEN_BANNER, PUSH_LINE, STATUS_HINT, STATUS_WORD, chatStatus, endedLine, isActive, isOpen, listenBanner, mainChatLine, restatus, saidHello, sessProject, statusOf, statusText } from "../../shared/session-status.ts";
import type { ListenMode, SessionClock, SessionStatus, StatusIn } from "../../shared/session-status.ts";
import type { MemoryProposalView, ProposalView } from "./proposal.tsx";
import { ago } from "./lib/activity-text.ts";
import { splitSessions, toLabel, toSub } from "./lib/session-rows.ts";
import { wsBase } from "../integration/ws-path.ts";
import { FtMini, FtTile } from "./components/files.tsx";
import { handOffChat, loadChats, loadConversation, loadConversationAgent, loadOlderMessages, loadSessionConversation, markChatRead, sendChatMessage, sendSessionMessage, uploadChatFile } from "../integration/chat.ts";
import { loadFileUrl } from "../integration/cards.ts";
import { loadDecisionRefs } from "../integration/decisions.ts";
import { searchWorkspace } from "../integration/workspace.ts";
import { clockTime, dateTime, dayName } from "../../shared/dates.ts";
import { sessionTitle } from "../../shared/session-title.ts";

type State = "online" | "connected" | "idle" | "offline" | "paused" | "not_connected" | "capped";
// the spending limit its owner set where it runs stopped it
interface Capped { until: string | null; note: string | null }
const capTime = (c: Capped | null | undefined) => { if (!c?.until) return null; const d = new Date(c.until); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const capHead = (c: Capped | null | undefined) => { const w = capTime(c); return w ? `Spending limit reached · back around ${w}` : "Spending limit reached"; };
interface Working { cardId: string; ref: string; title: string; boardId: string; note: string | null; status?: SessionStatus; clock?: SessionClock | null }
// v1.3.0: a session chat with this person, listed under its agent
interface Thread { sessionId: string; boardId: string | null; repo: string | null; branch: string | null; title?: string | null; status: SessionStatus; hint: string; lastAt: string; unread: number }
interface AgentRow { id: string; name: string; initials: string; picture?: string | null; clientLabel: string; owner: string | null; state: State; working: Working | null; typing?: boolean; last: { body: string; sender: string; at: string; shared?: string | null } | null; unread: number; threads?: Thread[] }
type Ref = { type: "card" | "board" | "decision"; id: string; label: string; code: string; boardId: string } | { type: string; hidden: true };
interface Msg { id: string; sender: "user" | "agent" | "system"; body: string; at: string; fetched: boolean; pickedUp?: string | null; pickedWhere?: string | null; handed?: boolean; board: { id: string; name: string } | null; context: Ref | null; refs: Ref[]; attachments: Attachment[]; links?: { title: string; url: string }[]; pending?: boolean; proposal?: ProposalView | MemoryProposalView; toAll?: { n: number; picked: number }; quote?: { all: boolean; text: string }; fromSession?: { id: string; title: string | null } }
interface Target { clock?: SessionClock | null; sessionId: string; parentId?: string | null; boardId: string; boardName: string; repo: string | null; branch: string | null; task: string | null; live: boolean; state?: "live" | "idle" | "ended"; status?: SessionStatus; hint?: string; checks?: boolean; lastSeenAt?: string; startedAt?: string; label: string; cards?: { cardId: string; ref: string; title: string }[] }
// a session chat's session (GET …/chat/:agentId/sessions/:sid)
interface SessView { clock?: SessionClock | null; id: string; status: SessionStatus; hint: string; checks?: boolean; woken?: boolean; board: { id: string; name: string; prefix: string } | null; repo: string | null; branch: string | null; task: string | null; lastSeenAt: string; endedAt: string | null; cards: { cardId: string; ref: string; title: string }[] }
interface Conv { agent: { id: string; name: string; initials: string; picture?: string | null; clientLabel: string; owner: string | null; state: State; sessions?: (StatusIn & { clock?: SessionClock | null })[]; working: Working | null; lastSeenAt?: string | null; capped?: Capped | null; listen?: { mode: ListenMode; everyMinutes: number } | null; mine?: boolean; slug?: string | null }; messages: Msg[]; more: boolean; boards: { id: string; name: string; prefix: string }[]; targets: Target[]; lastSessionId?: string | null; busy?: { since: string; note: string | null } | null; serverNow?: string; session?: SessView; readOnly?: boolean; canManage?: boolean }
interface SessResp { agent: Omit<Conv["agent"], "state" | "working"> & { canManage: boolean }; session: SessView; readOnly: boolean; messages: Msg[]; more: boolean; serverNow: string; boards?: Conv["boards"] }
// a session chat in the Conversation's shape: no To row (no targets), the shared boards for context and files
const sessConv = (r: SessResp): Conv => ({ agent: { ...r.agent, state: r.session.status === "ended" ? "offline" : r.session.checks ? "online" : "connected", working: null, lastSeenAt: r.session.lastSeenAt }, messages: r.messages, more: r.more, boards: r.boards ?? (r.session.board ? [r.session.board] : []), targets: [], serverNow: r.serverNow, session: r.session, readOnly: r.readOnly, canManage: r.agent.canManage });
type Pick = { type: "card" | "board" | "decision"; id: string; label: string; code: string };

/* ---------- the typing bubble while the agent really works on a reply (server's busy) ---------- */
// nothing for 5 s, then "<progress> · 0:12" (the agent's own note or "Working on a reply"), at 15 s the reassurance
// line, at 2 min the "may have stopped" line. The counter ticks here from the server's busy_since.
function Typing({ busy, skew, a }: { busy: { since: string; note: string | null }; skew: number; a: Conv["agent"] }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((now + skew - Date.parse(busy.since)) / 1000));
  const clock = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  // prototype waitRow(): the bubble, then .waitinfo whose lines show at 5 s (s1), 15 s (s2) and 2 min (s3)
  const cls = `waitinfo${s >= 5 ? " s1" : ""}${s >= 15 && s < 120 ? " s2" : ""}${s >= 120 ? " s3" : ""}`;
  return (
    <div className="mrow gtop gbot typingrow tnew">
      <span className="avslot"><AgentAv a={a} /></span>
      <div className="mcol">
        <div className="bb typing" role="img" aria-label={`${a.name} is working on a reply`}><i /><i /><i /></div>
        <div className={cls} role="status">
          {s >= 5 && <span className="w1"><span className="wnote">{busy.note ?? "Working on a reply"}</span> · <time className="wt">{clock}</time></span>}
          {s >= 15 && s < 120 && <span className="w2">Questions about code often take up to a minute. You can close the chat or keep working; the reply shows up here and in your notifications.</span>}
          {s >= 120 && <span className="w3">Still going. If nothing arrives in a few minutes it may have stopped; you can send the question again.</span>}
        </div>
      </div>
    </div>
  );
}

/* ---------- open/close from anywhere ---------- */
interface ChatApi { open: boolean; agentId: string | null; unread: number; show: (agentId?: string | null, attach?: Pick, sessionId?: string) => void; sessionId: string | null; toggle: () => void; close: () => void; attach: Pick | null; takeAttach: () => Pick | null; rows: AgentRow[] | null; loadRows: () => void; listOpen: { current: number } }
const Ctx = createContext<ChatApi | null>(null);
export const useChat = () => useContext(Ctx) as ChatApi;
const desktop = () => typeof window !== "undefined" && window.matchMedia?.("(min-width: 761px)").matches;
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

export function ChatProvider({ ws, children }: { ws: WorkspaceRef; children: ReactNode }) {
  const [open, setOpen] = useState(() => desktop() && store.get("kb-chat-open") === "1");
  const [agentId, setAgentId] = useState<string | null>(null);
  const [attach, setAttach] = useState<Pick | null>(null);
  // v1.3.0: Message on one session (Agents page, board pill, card working line) opens that session's own chat; an
  // agent without a session id opens its main chat
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  // GET /chat answers both the unread count (sidebar, top bar) and the conversation list (the panel): one request
  // serves both. A request already on its way is shared by a second caller (the panel opening as the page loads).
  const [rows, setRows] = useState<AgentRow[] | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const fetchChat = useCallback(() => {
    const p = loadChats<{ unread: number; agents: AgentRow[] }>(ws.id).then((r) => { setUnread(r.unread); setRows(r.agents); }, () => { setRows((x) => x ?? []); })
      .finally(() => { if (inFlight.current === p) inFlight.current = null; });
    inFlight.current = p;
  }, [ws.id]);
  const loadRows = useCallback(() => { if (!inFlight.current) fetchChat(); }, [fetchChat]);
  useEffect(loadRows, [loadRows]);
  // realtime: the count on dm and notify, the open conversation list also on agents (one fetch where there were two)
  const listOpen = useRef(0);
  useLive((e) => e.type === "dm" || e.type === "notify" || (e.type === "agents" && listOpen.current > 0), fetchChat);
  const remember = (v: boolean) => { if (desktop()) store.set("kb-chat-open", v ? "1" : "0"); };
  const api = useMemo<ChatApi>(() => ({
    open, agentId, unread, attach, rows, loadRows, listOpen, sessionId,
    show: (id, a, sid) => { setOpen(true); remember(true); if (id !== undefined) { setAgentId(id); setSessionId(id && sid ? sid : null); } if (a) setAttach(a); },
    toggle: () => setOpen((o) => { remember(!o); return !o; }),
    close: () => { setOpen(false); remember(false); },
    takeAttach: () => { const a = attach; setAttach(null); return a; },
  }), [open, agentId, unread, attach, rows, loadRows, sessionId]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/* ---------- the panel ---------- */
const MIN = 320, DEF = 400;
export function ChatPanel({ ws }: { ws: WorkspaceRef }) {
  const chat = useChat();
  // Back from a session chat returns to the view the person came from (lib/chat-back.ts)
  const lastView = useRef<ChatView>({ agentId: null, sessionId: null }), backTo = useRef<"list" | "main">("list");
  const view: ChatView = { agentId: chat.agentId, sessionId: chat.sessionId ?? null };
  backTo.current = sessionBack(lastView.current, view, backTo.current); lastView.current = view;
  // 1.23.0 (SPEC §11n item 3): one conversation opens straight in, with no back button (phone too)
  const solo = soloChat(chat.rows), openId = chat.agentId ?? solo;
  const [w, setW] = useState(() => Number(store.get("kb-chat-w")) || DEF);
  const setWidth = (v: number) => { const n = Math.round(Math.max(MIN, Math.min(window.innerWidth * 0.6, v))); setW(n); store.set("kb-chat-w", String(n)); };
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--chat-w", chat.open ? `${w}px` : "0px");
    document.documentElement.classList.toggle("chat-open", chat.open);
    return () => { document.documentElement.style.setProperty("--chat-w", "0px"); document.documentElement.classList.remove("chat-open"); };
  }, [chat.open, w]);
  // phones: browser back closes the panel
  useEffect(() => {
    if (!chat.open || desktop()) return;
    history.pushState({ chat: 1 }, "");
    const pop = () => chat.close();
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [chat.open]); // eslint-disable-line react-hooks/exhaustive-deps
  // a modal dialog (the card detail) makes the rest of the page inert: the panel moves into it so you can read and chat side by side.
  // Not a dialog opened from the panel itself (a board proposal's Edit first): moving would remount the panel and close it.
  const [host, setHost] = useState<HTMLElement | null>(null);
  // cpIn plays when the panel opens; moving it into (or out of) the card dialog remounts it, and that must not replay it
  const [enter, setEnter] = useState(true);
  if (!chat.open && !enter) setEnter(true);
  useEffect(() => {
    // 1.23.7: move in only once the dialog's own open animation (modalIn) has finished. While a transform is animating,
    // the dialog is the containing block for position:fixed, so the panel was laid out inside the dialog box (its right
    // half) for the length of the animation: the one-frame "chat inside the dialog" flash. Until then it stays where it
    // is, beside the dialog (chat.css keeps open dialogs clear of it).
    const pick = () => {
      const ds = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].filter((d) => d.matches(":modal") && !d.closest(".chatp"));
      const top = ds[ds.length - 1] ?? null;
      const opening = top?.getAnimations().filter((a) => a.playState === "running" || a.pending) ?? [];
      if (opening.length) { void Promise.allSettled(opening.map((a) => a.finished)).then(pick); return; }
      setHost(top);
    };
    pick();
    const mo = new MutationObserver(pick);
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
    return () => mo.disconnect();
  }, []);
  // prototype html.cp-open: while the panel is open the page behind it doesn't scroll on phones (chat.css)
  useEffect(() => {
    if (!chat.open) return;
    document.documentElement.classList.add("cp-open");
    return () => document.documentElement.classList.remove("cp-open");
  }, [chat.open]);
  if (!chat.open) return null;
  const drag = (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (m: PointerEvent) => setWidth(window.innerWidth - m.clientX);
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const panel = (
    <aside className={`chatp${enter ? " enter" : ""}`} aria-label="Chat" style={{ width: w }} onAnimationEnd={(e) => { if (e.target === e.currentTarget) setEnter(false); }} onKeyDown={(e) => { if (e.key === "Escape" && !(e.target as HTMLElement).closest("textarea,input,select,.refpop")) chat.close(); }}>
      <div className="chgrip" role="separator" aria-orientation="vertical" aria-label="Resize chat" aria-valuenow={w} aria-valuemin={MIN} aria-valuemax={Math.round(window.innerWidth * 0.6)} tabIndex={0}
        onPointerDown={drag} onDoubleClick={() => setWidth(DEF)} onKeyDown={(e) => { if (e.key === "ArrowLeft") setWidth(w + 24); if (e.key === "ArrowRight") setWidth(w - 24); }} />
      {openId ? <Conversation key={`${openId}:${chat.sessionId ?? ""}`} ws={ws} agentId={openId} sessionId={chat.sessionId} onBack={() => chat.show(null)} onMain={() => chat.show(openId)} backToMain={backTo.current === "main"} solo={!chat.sessionId && openId === solo} onClose={chat.close} /> : <ConvList onPick={(id, sid) => chat.show(id, undefined, sid)} onClose={chat.close} />}
    </aside>
  );
  return host ? createPortal(panel, host) : panel;
}

// "<agent> last called Kumiban 14 min ago" (or "hasn’t called Kumiban yet")
function lastCall(at: string | null | undefined, now?: string) {
  return at ? `last called Kumiban ${ago(at, now)}` : "hasn’t called Kumiban yet";
}
// SPEC "New conversation": starter chips fill the composer
const STARTERS = ["What are you working on?", "Is anything blocked?", "Summarize the cards you’re on"];
// 1.3.3 (one status rule): green only while a session checks; connected but not checking is grey
const STATE: Record<State, string> = { online: "A session is open", connected: "Connected · not checking messages", idle: "Idle", offline: "Will see this next time it runs", paused: "Paused", not_connected: "Not connected yet", capped: "Spending limit reached" };
// prototype .ag (an agent's rounded square, here .av.agent) with .pres: green when online, grey otherwise
const AgentAv = ({ a, s = 30, dot }: { a: { initials: string; picture?: string | null }; s?: 30 | 36; dot?: State }) => (
  <span className={`av agent s${s}`} aria-hidden="true">{a.picture ? <img className="agpic" src={a.picture} alt="" /> : a.initials}{dot && <i className={`pres${dot === "online" ? " on" : ""}`} />}</span>
);
// v1.3.0 status dot: the word beside it carries the meaning
export const StDot = ({ st }: { st: SessionStatus }) => <span className={`stdot st-${st}`} aria-hidden="true" />;
// prototype PUSH_IC: the small bolt beside sessions the Kumiban plugin wakes
export const PushIcon = () => <Icon n="bolt" size={11} />;
export const StLine = ({ st, hint }: { st: SessionStatus; hint?: boolean }) => <span className="stline"><StDot st={st} /><b>{STATUS_WORD[st]}</b>{hint && <span className="sthint">· {STATUS_HINT[st]}</span>}</span>;
const ownerLine = (owner: string | null) => (owner ? `${owner.split(/\s+/)[0]}’s agent` : "Shared agent");

// prototype chatView prevw: Markdown marks stripped; a message with only references is "You shared PAY-12"
const preview = (l: NonNullable<AgentRow["last"]>) => {
  const me = l.sender === "user";
  if (l.body) return `${me ? "You: " : ""}${l.body.replace(/[*`_#>]/g, "")}`;
  if (l.shared) return `${me ? "You shared " : "Shared "}${l.shared}`;
  return me ? "You sent a file" : "Sent a file";
};
function ConvList({ onPick, onClose }: { onPick: (id: string, sessionId?: string) => void; onClose: () => void }) {
  // the provider's GET /chat (shared with the unread count); opening the list refreshes it, and realtime keeps it fresh
  const { rows, loadRows, listOpen } = useChat();
  const { boards } = useBoards();
  const boardName = (id: string | null) => (boards ?? []).find((b) => b.id === id)?.name ?? null;
  useEffect(() => { listOpen.current++; loadRows(); return () => { listOpen.current--; }; }, [listOpen, loadRows]);
  return (<>
    <div className="cphead"><h1>Chat</h1><button type="button" className="btn ghost icon sm" aria-label="Close chat" title="Close chat" onClick={onClose}><Icon n="x" size={15} /></button></div>
    {rows && rows.length > 0 && <TipCard k="chat" />}
    <section className="list pscroll" aria-label="Conversations">
      {rows === null ? <Pending kind="rows" className="cpload" /> : rows.length === 0 ? (
        <div className="estate cpnone"><span className="eico"><Icon n="chat" size={20} /></span><b>No conversations yet</b><p>Connect an agent and you can message it here.</p>
          <Link className="btn pri" to={`${wsBase()}/agents?connect=1`} onClick={onClose}><Icon n="plus" size={15} />Connect an agent</Link></div>
      ) : (<>
        {rows.map((a) => (
          <Fragment key={a.id}>
          <button type="button" className="crow" onClick={() => onPick(a.id)}>
            <AgentAv a={a} s={36} dot={a.state} />
            <span className="grow crowt">
              <span className="row crowl"><b className="ell">{a.name}</b><span className="t1 muted">{a.last ? ago(a.last.at) : ""}</span></span>
              <span className="row crowl crowp"><span className={`t2 ell ${a.typing ? "typingtxt" : "muted"}`}>{a.typing ? "typing…" : a.last ? preview(a.last) : ownerLine(a.owner)}</span>
                {a.unread > 0 && <span className="badge b" aria-label={`${a.unread} unread`}>{a.unread}</span>}</span>
            </span>
          </button>
          {/* v1.3.0: this agent's session chats, indented under it (dot, board, status); 1.22.9: led by the session's
              title (its task, else its card) when it has one; 1.23.0 (SPEC §11n item 3): under a "Session chats" label */}
          {(a.threads?.length ?? 0) > 0 && <div className="sthlbl" aria-hidden="true">Session chats</div>}
          {(a.threads ?? []).map((t) => (
            <button key={t.sessionId} type="button" className="sthread" onClick={() => onPick(a.id, t.sessionId)} aria-label={`Session chat with ${a.name}${t.title ? `: ${t.title},` : ""} on ${sessProject(boardName(t.boardId), t.repo)}, ${STATUS_WORD[t.status]}${t.unread ? `, ${t.unread} unread` : ""}`}>
              <StDot st={t.status} /><span className="grow ell t2" title={t.title ?? undefined}>{t.title ?? sessProject(boardName(t.boardId), t.repo)}<span className="t1"> · {t.title ? `${sessProject(boardName(t.boardId), t.repo)} · ` : ""}{STATUS_WORD[t.status]}</span></span>
              {t.unread > 0 && <span className="badge b" aria-hidden="true">{t.unread}</span>}
            </button>
          ))}
          </Fragment>
        ))}
      </>)}
    </section>
  </>);
}

const time = (s: string) => clockTime(s); // src/shared/dates.ts, the one format
// day separators (SPEC §7 Chat): Today, Yesterday, else "Monday, Dec 7"
export function dayLabel(iso: string, now = new Date()) {
  const d = new Date(iso), d0 = new Date(d), t0 = new Date(now);
  d0.setHours(0, 0, 0, 0); t0.setHours(0, 0, 0, 0);
  const n = Math.round((t0.getTime() - d0.getTime()) / 86400e3);
  return n === 0 ? "Today" : n === 1 ? "Yesterday" : dayName(d, { long: true, year: d.getFullYear() !== now.getFullYear() });
}
const dayKey = (iso: string) => new Date(iso).toDateString();
// "Ended · last seen 2 h ago" (one time wording)
const seenAgo = (iso: string | undefined, now?: string) => (iso ? ago(iso, now) : "a while ago");
const idKind = (t: string): IdKind => (t === "card" ? "card" : t === "board" ? "board" : "decision");

// one conversation: the agent's main chat (To row, proposals, alerts, hand-offs), or with `sessionId` one session's own
// chat (v1.3.0): no To row, the session in the header, read-only once it has ended
// 1.22.0 (SPEC §11m.9): a chat loaded in this session reopens with its messages at once and refreshes quietly
const convCache = new Map<string, Conv>();
function Conversation({ ws, agentId, sessionId, onBack, onMain, backToMain, solo, onClose }: { ws: WorkspaceRef; agentId: string; sessionId: string | null; onBack: () => void; onMain: () => void; backToMain: boolean; solo?: boolean; onClose: () => void }) {
  const sess0 = useSession(), keepDays = sess0.config.chatKeepDays;
  const toast = useToast();
  const chat = useChat();
  // keyed by the signed-in person too: sign-out is an in-app navigation, so the next person in this tab never sees these
  const cacheKey = `${sess0.me?.user.id ?? ""}:${ws.id}:${agentId}:${sessionId ?? ""}`;
  const [convRaw, setConv] = useState<Conv | null>(() => convCache.get(cacheKey) ?? null);
  useEffect(() => { if (convRaw) convCache.set(cacheKey, { ...convRaw, messages: convRaw.messages.filter((m) => !m.pending) }); }, [convRaw, cacheKey]);
  // 1.6.0: the session statuses (header, To row, session line) worked out again on a tick from the raw times
  const now = useNow(convRaw?.serverNow);
  const conv = useMemo(() => convRaw && { ...convRaw, targets: convRaw.targets.map((t) => restatus(t, now)), ...(convRaw.session ? { session: restatus(convRaw.session, now) } : {}) }, [convRaw, now]);
  const [text, setText] = useState("");
  const [sec, setSec] = useState<string | null>(null); // a refused secret (SPEC §11o item 8)
  const [refs, setRefs] = useState<Pick[]>([]);
  const [files, setFiles] = useState<{ key: string; name: string; att: Attachment | null; file?: File }[]>([]);
  const [fileBoard, setFileBoard] = useState<string | null>(null);
  const [handing, setHanding] = useState<"agent" | "session" | null>(null);
  const [noShare, setNoShare] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  // 1.23.1: "All sessions on <board>" picked in To (the board's id); picking one session clears it
  const [toAll, setToAll] = useState<string | null>(null);
  // 1.19.1: every session seen in this conversation and the default To held per board in view (lib/chat-to.ts)
  const toKnown = useRef(new Map<string, Target>()), toHeld = useRef<ToHeld>(null);
  const { boards: myBoards } = useBoards();
  const [picker, setPicker] = useState(false);
  const [pill, setPill] = useState(false);
  const box = useRef<HTMLDivElement>(null), ta = useRef<HTMLTextAreaElement>(null), fileIn = useRef<HTMLInputElement>(null);
  // files dragged over the chat show the prototype's dashed drop zone over the whole conversation (.dropzone); dropped
  // anywhere on it they're staged like the attach button's (1.3.2). Enter/leave are counted so child elements don't flicker.
  const dropTo = useRef<(l: FileList | null) => void>(() => {});
  const [dropping, setDropping] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null); // the chat panel, once the drop zone is in it
  const dz = useCallback((el: HTMLDivElement | null) => setHost(el?.parentElement ?? null), []);
  useEffect(() => {
    if (!host) return;
    let n = 0;
    const files = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const enter = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); n++; setDropping(true); };
    const over = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; };
    const leave = (e: DragEvent) => { if (!files(e)) return; n = Math.max(0, n - 1); if (!n) setDropping(false); };
    const drop = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); n = 0; setDropping(false); dropTo.current(e.dataTransfer?.files ?? null); };
    const end = () => { n = 0; setDropping(false); };
    host.addEventListener("dragenter", enter); host.addEventListener("dragover", over); host.addEventListener("dragleave", leave); host.addEventListener("drop", drop);
    window.addEventListener("dragend", end); window.addEventListener("drop", end);
    return () => { host.removeEventListener("dragenter", enter); host.removeEventListener("dragover", over); host.removeEventListener("dragleave", leave); host.removeEventListener("drop", drop); window.removeEventListener("dragend", end); window.removeEventListener("drop", end); };
  }, [host]);
  const atBottom = useRef(true);
  // messages already on screen when the conversation opened don't animate; ones that arrive later do
  // 1.8.2: by id, so older messages paged in above don't count as new
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => { if (conv) seen.current = new Set(conv.messages.map((m) => m.id)); });
  const viewing = useViewing();

  const loadedAt = useRef(Date.now());
  const [failed, setFailed] = useState(false); // the first load failed: the error with Try again; a failed refresh toasts
  const has = useRef(false);
  has.current = !!conv;
  useEffect(() => { rememberOpen(ws.id, "chat", agentId); }, [ws.id, agentId]); // Search › Recent
  const load = useCallback(() => (sessionId ? loadSessionConversation<SessResp>(ws.id, agentId, sessionId).then(sessConv) : loadConversation<Conv>(ws.id, agentId)).then((c) => {
    loadedAt.current = Date.now();
    setConv((prev) => {
      const held = prev ? prev.messages.filter((m) => !m.pending) : [];
      const last = held[held.length - 1];
      const top = c.messages[0], end = c.messages[c.messages.length - 1];
      if (prev && end && end.id !== last?.id && !atBottom.current) setPill(true);
      // 1.8.2: a refetch brings the newest page; keep the older pages already scrolled in when it joins up with them
      // (it still holds the last message we had). More new messages than a page while away: start again from the newest.
      if (!prev || sessionId || !last || !top || !c.messages.some((m) => m.id === last.id)) return c;
      const ids = new Set(c.messages.map((m) => m.id));
      const older = held.filter((m) => !ids.has(m.id) && Date.parse(m.at) <= Date.parse(top.at));
      return older.length ? { ...c, messages: [...older, ...c.messages], more: prev.more } : c;
    });
    if (c.messages.some((m) => m.sender !== "user")) void markChatRead(ws.id, agentId).catch(() => {});
    setFailed(false);
  }, (e) => { if (has.current) toast(e instanceof ApiErr ? e.message : "Couldn't load the chat."); else setFailed(true); }), [ws.id, agentId, sessionId, toast]);
  // 1.24.1: only the agent changed (its presence, written once a minute, its sessions or their cards): refresh the header,
  // the To picker and typing, and keep the thread on screen. Before the first load, or in a session chat, load it all.
  const loadAgent = useCallback(() => {
    if (sessionId || !has.current) return load();
    return loadConversationAgent<Omit<Conv, "messages" | "more">>(ws.id, agentId).then((c) => { setConv((prev) => (prev ? { ...prev, ...c } : prev)); }, () => {});
  }, [ws.id, agentId, sessionId, load]);
  const phase = useDelayedLoading(!conv && !failed);
  useEffect(() => { void load(); }, [load]);
  // the spending limit clears at resets_at: reload then so the header and note go
  const capUntil = conv?.agent.capped?.until;
  useEffect(() => { if (!capUntil) return; const ms = Date.parse(capUntil) - Date.now(); if (ms <= 0 || ms > 7 * 86400e3) return; const t = setTimeout(() => { void load(); }, ms + 1000); return () => clearTimeout(t); }, [capUntil, load]);
  // a message, a receipt or a proposal (dm), or a reconnect, reads the thread; an agent event alone doesn't (1.24.1)
  useLive((e) => (e.type === "dm" && (!e.agent || e.agent === agentId)) || (e.type === "agents" && e.agent === agentId), (es) => { void (es.every((e) => e.type === "agents") ? loadAgent() : load()); });
  useEffect(() => { const a = chat.takeAttach(); if (a) setRefs((r) => (r.some((x) => x.id === a.id) ? r : [...r, a])); }, [chat.attach]); // eslint-disable-line react-hooks/exhaustive-deps
  // jump to the bottom on open; follow new messages only when already at the bottom.
  // 1.8.2: keyed on the newest message and on the list being shown, not the count: the messages can arrive while the
  // skeleton is still up (no list yet), and older pages added on top change the count without a new message.
  const newest = conv?.messages[conv.messages.length - 1]?.id ?? "";
  const shown = phase === "done" && !!conv;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (atBottom.current) { el.scrollTop = el.scrollHeight; setPill(false); }
  }, [newest, shown]);
  // 1.21.9: what mounts after that jump (the "… sees" context bar, the To row, a picture loading) changes the list's
  // height without a scroll event, so the thread opened short of its last message: stay pinned while at the bottom
  useEffect(() => {
    const el = box.current;
    if (!el || !shown) return;
    const ro = new ResizeObserver(() => { if (atBottom.current) el.scrollTop = el.scrollHeight; });
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [shown, agentId, sessionId]);
  // older messages: scrolling near the top loads the page before the first one, keeping what's on screen in place
  const [older, setOlder] = useState(false);
  const olderBusy = useRef(false);
  const loadOlder = useCallback(() => {
    const first = conv?.messages.find((m) => !m.pending);
    if (sessionId || !conv?.more || !first || olderBusy.current) return;
    olderBusy.current = true; setOlder(true);
    const el = box.current, from = el ? el.scrollHeight - el.scrollTop : 0;
    loadOlderMessages<Conv>(ws.id, agentId, first.id).then((r) => {
      seen.current = new Set([...(seen.current ?? []), ...r.messages.map((m) => m.id)]);
      setConv((prev) => {
        if (!prev) return prev;
        const ids = new Set(prev.messages.map((m) => m.id));
        return { ...prev, messages: [...r.messages.filter((m) => !ids.has(m.id)), ...prev.messages], more: r.more };
      });
      requestAnimationFrame(() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight - from; });
    }, (e) => { toast(e instanceof ApiErr ? e.message : "Couldn't load older messages."); }).finally(() => { olderBusy.current = false; setOlder(false); });
  }, [conv, sessionId, ws.id, agentId, toast]);
  const onScroll = () => {
    const el = box.current; if (!el) return;
    const was = atBottom.current;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (atBottom.current) setPill(false);
    if (el.scrollTop < 120) loadOlder();
    // back at the bottom after reading up: fetch the newest, in case something arrived that the live stream missed
    if (atBottom.current && !was && Date.now() - loadedAt.current > 30e3) void load();
  };

  // Keep waiting on the unpicked alert: remembered in this browser for the last message
  const lastMineId = conv ? [...conv.messages].reverse().find((m) => m.sender === "user")?.id ?? "" : "";
  const [waited, keepWaiting] = useKeepWaiting(`chat.${agentId}.${lastMineId}`);
  if (phase !== "done" || !conv) return (<><div className="chead">{!solo && <button type="button" className="mback" aria-label={sessionId && backToMain ? "Back to the main chat" : "Back to chats"} onClick={sessionId && backToMain ? onMain : onBack}><Icon n="back" size={15} /></button>}<span className="grow" /><button type="button" className="btn ghost icon sm" aria-label="Close chat" title="Close chat" onClick={onClose}><Icon n="x" size={15} /></button></div>{/* 1.22.0: the message skeleton from the first frame, never a blank area */}{phase !== "done" ? <Skeleton kind="chat" phase={phase === "wait" ? "skeleton" : phase} /> : <LoadError kind="chat" onRetry={() => { setFailed(false); void load(); }} />}</>);
  const a = conv.agent;
  // what the agent sees: the open card, else the decision, else the board (only if the agent can see that board)
  const ctx: Viewing | null = viewing && noShare !== `${viewing.type}:${viewing.id}` ? viewing : null;
  const ctxSeen = !!ctx && conv.boards.some((b) => b.id === ctx.boardId);
  const ctxBoard = ctx && ctxSeen ? conv.boards.find((b) => b.id === ctx.boardId) ?? null : null;
  // prototype chatTo: the session picked, else the routing rule's (1.21.3, SPEC §6.3a): an open session on the board
  // you're viewing (that card's first), else the one you last chatted with, else the newest; held until the person
  // picks another or views another board or card (1.19.1). 1.21.11: while sharing, To offers only that board's sessions
  const toPick = chatTarget({ targets: conv.targets, known: toKnown.current, to, viewedBoardId: ctxBoard?.id ?? null, viewedCardId: ctxBoard && ctx?.type === "card" ? ctx.id : null, lastSessionId: conv.lastSessionId ?? null, held: toHeld.current, isOpen });
  toHeld.current = toPick.held;
  // 1.21.11: a pick on another board than the one shared is dropped, not kept for later (lib/chat-to.ts)
  if (to !== null && toPick.to === null) setTo(null);
  const target = toPick.target && restatus(toPick.target, now);
  // 1.23.1 (SPEC §6.3a): offered for the board being shared when it has two or more open sessions; gone, it's dropped
  const allItem = allSessionsItem(conv.targets.map((t) => restatus(t, now)), ctxBoard?.id ?? null);
  const allOn = !!allItem && toAll === allItem.boardId;
  if (toAll !== null && !allOn) setToAll(null);
  const refBoard = refs.find((r) => r.type === "board")?.id ?? null;
  // the message goes to the board of the session in the To row (prototype chatBoardId), else the one in view
  const boardId = target?.boardId ?? ctxBoard?.id ?? refBoard ?? fileBoard ?? null;
  // SPEC "Files with no board in view": files wait for a board before they upload
  const needBoard = files.some((f) => !f.att && f.file);
  const liveHere = (bid: string) => conv.targets.some((t) => t.boardId === bid && isActive(t));
  const firstName = a.name;
  // capped: why it went quiet, and when it expects to carry on (local time of resets_at)
  const capWhen = capTime(a.capped);
  const capNote = a.state === "capped" ? <>{a.name} reached the daily spending limit {a.owner?.split(/\s+/)[0] ?? "its owner"} set where it runs (not in Kumiban). {capWhen ? <>It expects to carry on around <b>{capWhen}</b>.</> : "It carries on when the limit resets."} Your message waits until then.{a.capped?.note ? <span className="muted"> “{a.capped.note}”</span> : null}</> : null;
  const note = a.state === "paused" ? `${firstName} is paused. It reads your messages when it’s resumed.` : a.state === "not_connected" ? `${firstName} isn’t connected yet. Messages wait until it connects.` : a.state === "offline" ? `${firstName} ${lastCall(a.lastSeenAt, conv.serverNow)}. It reads your messages the next time it runs.` : null;

  const send = async () => {
    setSec(null);
    const body = text.trim();
    if (!body && !refs.length && !files.length) return;
    // sending waits for uploads, and files with no board wait for one
    if (needBoard) { toast("Pick the board these files are about first"); return; }
    if (files.some((f) => !f.att)) { toast("Wait for the upload to finish"); return; }
    const tmp: Msg = { id: `tmp-${Date.now()}`, sender: "user", body, at: new Date().toISOString(), fetched: false, board: null, context: null, refs: refs.map((r) => ({ ...r, boardId: "" })), attachments: files.flatMap((f) => (f.att ? [f.att] : [])), pending: true };
    atBottom.current = true;
    setConv((c) => c && { ...c, messages: [...c.messages, tmp] });
    const keep = { text, refs, files };
    setText(""); setRefs([]); setFiles([]);
    try {
      const msg = { body, refs: refs.map((r) => ({ type: r.type, id: r.id })), attachmentIds: files.flatMap((f) => (f.att ? [f.att.id] : [])), context: ctx && ctxSeen ? { type: ctx.type, id: ctx.id } : null };
      // a session chat sends to that session only (409 once it has ended); the main chat to the session picked in To
      await (sessionId ? sendSessionMessage(ws.id, agentId, sessionId, msg) : sendChatMessage(ws.id, agentId, allOn ? { ...msg, boardId: allItem.boardId, allOnBoard: allItem.boardId } : { ...msg, boardId, ...(target && (isOpen(target) || target.sessionId === to) ? { sessionId: target.sessionId } : {}) }));
      await load();
    } catch (e) {
      setConv((c) => c && { ...c, messages: c.messages.filter((m) => m.id !== tmp.id) });
      setText(keep.text); setRefs(keep.refs); setFiles(keep.files);
      const m = secretText(e);
      if (m) { setSec(m); requestAnimationFrame(() => ta.current?.focus()); } // the draft stays; the line sits above the box
      else toast(e instanceof ApiErr ? e.message : "Couldn't send. Try again.");
      if (e instanceof ApiErr && e.status === 409) void load(); // the session ended meanwhile: show the read-only bar
    }
  };
  dropTo.current = (l) => { if (!conv.readOnly) void addFiles(l); };
  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const picked = [...list].slice(0, 10);
    if (list.length > 10) toast("Only the first 10 files were added.");
    for (const f of picked) {
      const key = `${f.name}-${Math.random()}`;
      setFiles((x) => [...x, { key, name: f.name, att: null, file: f }]);
      if (boardId) upload(key, f, boardId);
    }
  };
  const upload = (key: string, f: File, bid: string) => {
    setFiles((x) => x.map((y) => (y.key === key ? { ...y, file: undefined } : y)));
    uploadChatFile(ws.id, agentId, bid, f).then((att) => setFiles((x) => x.map((y) => (y.key === key ? { ...y, att } : y))), (e) => { setFiles((x) => x.filter((y) => y.key !== key)); toast(e instanceof ApiErr ? e.message : `Couldn't upload “${f.name}”.`); });
  };
  const pickFileBoard = (bid: string) => {
    const b = conv.boards.find((x) => x.id === bid);
    if (!b) return;
    setFileBoard(bid);
    setRefs((r) => [...r.filter((x) => x.type !== "board"), { type: "board", id: b.id, label: b.name, code: b.prefix }]);
    for (const f of files) if (!f.att && f.file) upload(f.key, f.file, bid);
    toast(`Files will be kept on ${b.name}`);
  };

  const mine = conv.messages.filter((m) => m.sender === "user");
  const lastMine = mine[mine.length - 1];
  // 1.22.0 (SPEC §11m.13): every message of yours carries its state; one sent from a board with no open session
  // waits for the next session there; the receipt word is "Picked up"
  const status = (m: Msg): ReactNode => {
    if (m.pending) return "Sending…";
    if (m.pickedUp) return m.pickedUp;
    if (m.fetched) return "Picked up";
    if (conv.session) return m !== lastMine ? "Not picked up yet" : conv.session.status === "ended" ? "Delivered · this session has ended" : `Sent · ${conv.session.hint}`;
    if (m.board && !liveHere(m.board.id)) return <><Icon n="clock" size={12} />Waits for the next session on {m.board.name}</>;
    if (m !== lastMine) return "Not picked up yet";
    if (a.state !== "online") return "Delivered · waiting for its next run";
    return "Sent";
  };
  const canSend = !!(text.trim() || refs.length || files.length) && !files.some((f) => !f.att);
  const hasSomething = !!(text.trim() || refs.length || files.length);

  // prototype chatView(): rows group by sender within 5 minutes on the same day; the first of a group (gtop) shows the
  // avatar, the last (gbot) keeps the round bottom corner; rows that arrive while open slide in (enter-l / enter-r)
  const same = (x: Msg | undefined, m: Msg) => !!x && !x.proposal && !m.proposal && x.sender === m.sender && x.sender !== "system" && Math.abs(Date.parse(x.at) - Date.parse(m.at)) < 5 * 60e3 && dayKey(x.at) === dayKey(m.at);
  const ctxName = ctx ? (ctx.type === "board" ? ctx.label : `${ctx.code} · ${ctx.label}`) : "";
  const sess = conv.session ?? null;
  const offnote = sess ? null : capNote ?? note;
  // 1.6.0: the agent's sessions with the Agents page's filter (the same rows, recomputed on the tick)
  const convSessions = (a.sessions ?? conv.targets).map((s) => restatus(s, now)).filter(saidHello);
  const mainLine = sess ? null : mainChatLine(convSessions);
  const sessTitle = sess ? sessionTitle(sess) : null;
  // 1.6.3: the set_working note shows only while that session works or listens (the shared status rule)
  const wst = a.working ? restatus(a.working, now).status : undefined, workNote = a.working?.note && (!wst || wst === "working" || wst === "listening") ? a.working.note : null;
  // "Not listening" only for an open Claude Code session that doesn't check, by reason
  const listenWhy = listenBanner(a.clientLabel, sess ?? target, a.listen?.mode);

  return (<>
    <div ref={dz} className={`dropzone${dropping && !conv.readOnly ? " on" : ""}`} aria-hidden="true"><Icon n="clip" size={15} />Drop files to attach</div>
    {handing === "agent" && <HandOffDialog from={a.name} onClose={() => setHanding(null)} load={() => chatTargets(ws.id, agentId)}
      send={(to) => handOffChat(ws.id, agentId, { agentId: to })} onDone={() => { setHanding(null); void load(); }} />}
    {handing === "session" && sess && <HandOffDialog kind="session" from={a.name} onClose={() => setHanding(null)} load={() => sessionTargets(ws.id, agentId, sess.id, a, sess.board?.name ?? null, (id) => (myBoards ?? []).find((b) => b.id === id)?.name ?? null)}
      send={(to) => handSession(ws.id, agentId, sess.id, to)} onDone={() => { setHanding(null); void load(); chat.loadRows(); }} />}
    {sess ? <div className="chead">
      {/* a session chat: back to where the person came from (main chat or the list); name + Session chip; status · board · repository; its cards */}
      <button type="button" className="mback" aria-label={backToMain ? `Back to the main chat with ${a.name}` : "Back to chats"} title={backToMain ? "Main chat" : "Chats"} onClick={backToMain ? onMain : onBack}><Icon n="back" size={15} /></button>
      <AgentAv a={a} />
      <div className="grow schead">
        {/* 1.23.0 (SPEC §11n item 4): "Session chat" chip, the "Main chat" link at the right of that line, then the session's title */}
        <span className="scname"><b className="ell chname">{a.name}</b><span className="chip c-n">Session chat</span><button type="button" className="ctxlink schmain" onClick={onMain}>Main chat</button></span>
        {sessTitle && <span className="schtitle ell" title={sessTitle}>{sessTitle}</span>}
        <span className="scmeta"><StLine st={sess.status} />{sess.woken && sess.status === "listening" && <span className="pushl"><span className="sthint">·</span><PushIcon />{PUSH_LINE}</span>}{sess.board && <span className="ell">{sess.board.name}</span>}{sess.repo && <span className="mono ell" title={sess.branch ? `Branch ${sess.branch}` : undefined}>{sess.repo}</span>}</span>
        {sess.cards.length > 0 && <span className="scmeta"><span className="ell">Working on {sess.cards.map((k, i) => <Fragment key={k.cardId}>{i > 0 && " · "}<Link className="ctxlink mono" to={cardHref(k.ref)} title={k.title}>{k.ref}</Link></Fragment>)}</span></span>}
      </div>
      <button type="button" className="btn ghost icon sm" aria-label="Close chat" title="Close chat" onClick={onClose}><Icon n="x" size={15} /></button>
    </div> : <div className="chead">
      {!solo && <button type="button" className="mback" aria-label="Back to chats" onClick={onBack}><Icon n="back" size={15} /></button>}
      <AgentAv a={a} dot={a.state} />
      <div className="grow chwho">
        <b className="ell chname">{a.name}</b>
        {/* the main chat: "Main chat · 2 open sessions · ● Working" while it has open sessions */}
        <span className="t1 muted ell chstat">{mainLine && a.state !== "paused" && a.state !== "capped" && a.state !== "not_connected" ? mainLine : a.working && a.state !== "paused" && a.state !== "capped" && a.state !== "not_connected" ? <><span className="wdot" aria-hidden="true" /> Working on <Link className="ctxlink" to={cardHref(a.working.ref)}>{a.working.ref}</Link>{workNote ? ` · ${workNote}` : ""}</> : a.state === "capped" ? capHead(a.capped) : a.state === "idle" ? STATE.offline : STATE[a.state]}</span>
      </div>
      <button type="button" className="btn ghost icon sm" aria-label="Close chat" title="Close chat" onClick={onClose}><Icon n="x" size={15} /></button>
    </div>}
    <div className="msgs2 pscroll" ref={box} onScroll={onScroll} role="log" aria-live="polite" aria-label={`Messages with ${a.name}`}><div className="cin">
      {conv.messages.length === 0 && <div className="chatempty">
        <AgentAv a={a} s={36} /><b className="t4">{a.name}</b>
        <span className="t2 muted">{ownerLine(a.owner)} · {a.clientLabel}</span>
        {/* 1.23.0 (SPEC §11n item 4): which chat this is */}
        {sess ? <span className="t2 muted chwhich"><b>Only this session sees this chat.</b> It’s for this piece of work; for anything {a.name} as a whole should know, use the <button type="button" className="ctxlink" onClick={onMain}>main chat</button>.</span>
          : <span className="t2 muted chwhich"><b>The main chat with {a.name}.</b> Each message goes to one open session; its replies, proposals and hand-offs come back here.</span>}
        <div className="starters">{STARTERS.map((t) => <button key={t} type="button" className="chipbtn" onClick={() => { setText(t); ta.current?.focus(); }}>{t}</button>)}</div>
      </div>}
      {/* the start of what is kept: older messages are deleted */}
      {older && <InlineLoad />}
      {!conv.more && conv.messages.length > 0 && <div className="chatsys keep" role="note"><span>{chatGoneLine(keepDays)}</span></div>}
      {conv.messages.map((m, i) => {
        const prev = conv.messages[i - 1], next = conv.messages[i + 1], newDay = !prev || dayKey(prev.at) !== dayKey(m.at);
        const sep = newDay ? <div className="daysep" role="separator" aria-label={dayLabel(m.at)}><span>{dayLabel(m.at)}</span></div> : null;
        if (m.sender === "system") return <Fragment key={m.id}>{sep}<div className={`chatsys${sysLong(m.body) ? " long" : ""}`} role="note"><span className={handLine(m.body) ? "thl" : undefined}>{handLine(m.body) && <Icon n="arrow" size={13} />}{m.body}</span></div></Fragment>;
        // a board proposal from this agent, waiting on you
        // v1.3.0: or a memory proposal, told apart by kind
        if (m.proposal) { const pr = m.proposal; return <Fragment key={m.id}>{sep}<div className="mrow gtop gbot"><div className="mcol mprop">{pr.kind === "memory" ? <MemoryProposalCard p={pr} avatar={<AgentAv a={a} />} onChanged={() => void load()} /> : <ProposalCard p={pr} agent={a.name} avatar={<AgentAv a={a} />} workspace={ws.name} onChanged={() => void load()} />}</div></div></Fragment>; }
        const me = m.sender === "user", top = !same(prev, m), bot = !same(next, m);
        const enter = seen.current !== null && !seen.current.has(m.id) ? (me ? " enter-r" : " enter-l") : "";
        return (
          <Fragment key={m.id}>{sep}
          <div tabIndex={-1} className={`mrow${me ? " me" : ""}${top ? " gtop" : ""}${bot ? " gbot" : ""}${enter}`}>
            {!me && <span className="avslot">{top && <AgentAv a={a} />}</span>}
            <div className="mcol">
              {/* 1.23.1 prototype chat.js: a broadcast's line above the bubble; a reply to one quotes it and names its session */}
              {me && m.toAll && <div className="bcline"><Icon n="broadcast" size={13} /><span>{bcLine(m.toAll.n, m.board?.name ?? "")}</span></div>}
              {!me && m.quote && <div className="bcquote"><span className="bcqi" aria-hidden="true">↩</span><span className="ell">{bcQuote(m.quote.text)}</span></div>}
              {!me && m.quote && m.fromSession && <BcFrom from={m.fromSession} sessions={a.sessions ?? []} now={now} />}
              {m.body && <div className="bb"><MarkdownText text={m.body} /></div>}
              {m.refs.length > 0 && <div className="mrefs">{m.refs.map((r, j) => ("hidden" in r
                ? <span key={j} className="mref nope"><span className="mri"><Icon n="lock" size={14} /></span><span className="ell">Not visible to you</span></span>
                : <IdLink key={j} kind={idKind(r.type)} id={r.id} className="mref"><span className="mri">{r.type === "decision" ? <Icon n="decision" size={14} /> : r.type === "board" ? <Icon n="board" size={14} /> : <Icon n="list" size={14} />}</span><b className={r.type === "card" ? "mono" : ""}>{r.type === "card" ? r.code : r.type === "decision" ? "Decision" : r.label}</b><span className="ell">{r.type === "board" ? "Board" : r.label}</span></IdLink>))}</div>}
              {m.context && !("hidden" in m.context) && <div className="mctx" title={`Sent while viewing ${m.context.type === "card" ? `${m.context.code} ${m.context.label}` : m.context.label}`}><Icon n="eye" size={12} /><span>Viewing</span><IdLink kind={idKind(m.context.type)} id={m.context.id} className="ctxlink">{m.context.type === "card" ? m.context.code : m.context.label}</IdLink></div>}
              {m.attachments.length > 0 && <div className="mfiles">{m.attachments.map((f) => <MsgFile key={f.id} f={f} />)}</div>}
              {(m.links?.length ?? 0) > 0 && <AgentLinks links={m.links ?? []} />}
              <div className="mmeta"><time dateTime={m.at} title={dateTime(m.at)}>{time(m.at)}</time>{m.body && <button type="button" className="mcopy" title="Copy" aria-label="Copy message" onClick={() => { void navigator.clipboard?.writeText(m.body).then(() => toast("Copied"), () => {}); }}><Icon n="copy" size={13} /></button>}</div>
              {/* 1.21.6 prototype chatView: "Picked up by …" under each of your messages a session picked up; the status only under the last */}
              {me && m.toAll && !m.pending
                ? <div className="mtime mstat pickst bcpick" aria-live={m === lastMine ? "polite" : undefined}><Icon n="check" size={12} /><span>{bcReceipt(m.toAll.picked, m.toAll.n)}</span></div>
                : me && m.pickedUp && !m.pending
                ? <div className="mtime mstat pickst" aria-live={m === lastMine ? "polite" : undefined} title={m.pickedWhere ?? undefined}><Icon n="check" size={12} /><span className="ell">{m.pickedUp}</span></div>
                : me && <div className={`mtime mstat${m.pending ? " sending" : ""}`} aria-live={m === lastMine ? "polite" : undefined}>{status(m)}</div>}
            </div>
          </div>
          {m === lastMine && !m.fetched && !m.handed && !m.pending && Date.now() - Date.parse(m.at) >= 15 * 60e3 && (waited
            ? <div className="chatsys" role="note"><span>You chose to keep waiting. We won’t remind you again about this message.</span></div>
            : sess ? <UnpickedBox agent={a.name} onHandSession={conv.canManage ? () => setHanding("session") : undefined} onWait={keepWaiting}
              body={<>This session was last seen {seenAgo(sess.lastSeenAt, conv.serverNow)}. Your message waits until it checks again{conv.canManage ? ", or another open session can take it" : ""}.</>} />
            : <UnpickedBox agent={a.name} onHand={() => setHanding("agent")} onWait={keepWaiting}
              body={<>It was last seen {seenAgo(a.lastSeenAt ?? undefined, conv.serverNow)}. Your message waits until it runs again, or another agent that can see the board can take it.</>} />)}
          </Fragment>
        );
      })}
      {conv.busy && <Typing busy={conv.busy} skew={conv.serverNow ? Date.parse(conv.serverNow) - loadedAt.current : 0} a={a} />}
    </div></div>
    {pill && <button type="button" className="newbelow" onClick={() => { atBottom.current = true; box.current?.scrollTo({ top: box.current.scrollHeight, behavior: "smooth" }); setPill(false); }}><Icon n="chev" size={12} /> New message</button>}
    {conv.readOnly && sess ? <div className="endedbar" role="note">
      {/* an ended session chat is read-only history */}
      <span>{endedLine(sess.endedAt ?? sess.lastSeenAt, conv.serverNow)}</span>
      <button type="button" className="btn sm" onClick={onMain}>Continue in main chat</button>
      {conv.canManage && <button type="button" className="btn sm pri" onClick={() => setHanding("session")}>Hand to another session</button>}
    </div> : <div className="composer">
      {(refs.length > 0 || files.length > 0) && <div className="staged">
        {refs.map((r) => <span key={r.id} className="chipbtn refstage"><span className="mri">{r.type === "decision" ? <Icon n="decision" size={14} /> : r.type === "board" ? <Icon n="board" size={14} /> : <Icon n="list" size={14} />}</span><b className="mono">{r.type === "card" ? r.code : r.type === "decision" ? "Decision" : r.label}</b><span className="ell">{r.type === "board" ? "Board" : r.label}</span><button type="button" className="addc" aria-label={`Remove ${r.label}`} onClick={() => setRefs((x) => x.filter((y) => y.id !== r.id))}><Icon n="x" size={15} /></button></span>)}
        {files.map((f) => <span key={f.key} className="chipbtn">{f.att?.previewUrl ? <img className="stthumb" src={f.att.previewUrl} alt="" /> : <FtMini name={f.name} mime={f.file?.type ?? f.att?.mime} />}<span className="ell">{f.name}</span>{!f.att && <span className="t1 muted">{f.file ? "waiting for a board" : "uploading…"}</span>}<button type="button" className="addc" aria-label={`Remove ${f.name}`} onClick={() => setFiles((x) => x.filter((y) => y.key !== f.key))}><Icon n="x" size={15} /></button></span>)}
      </div>}
      {offnote && <div className="offnote" role="status"><Icon n="info" size={15} /><span>{offnote}</span></div>}
      <TipCard k="chat" />
      {/* prototype ctxActive: nothing when what you're viewing is already staged as a reference */}
      {viewing && !(ctx && refs.some((r) => r.type === ctx.type && r.id === ctx.id)) && (ctx ? (ctxSeen
        ? <div className="ctxauto" title={`${a.name} gets a link to what you're viewing with your message, so it knows what you mean`}><Icon n="eye" size={13} /><span className="ell">{a.name} sees <b>{ctxName}</b></span><button type="button" className="ctxx" aria-label="Don't share what you're viewing" onClick={() => setNoShare(`${ctx.type}:${ctx.id}`)}><Icon n="x" size={12} /></button></div>
        : <div className="ctxauto off" title={`${a.name} has no access to this board, so it isn't shared`}><Icon n="eye" size={13} /><span className="ell">{a.name} can't see {ctxName}</span></div>)
        : <div className="ctxauto off"><Icon n="eye" size={13} /><span className="ell">Not sharing what you're viewing</span><button type="button" className="ctxlink" onClick={() => setNoShare(null)}>Share</button></div>)}
      {!sess && target && <ToPicker a={a} targets={conv.targets.map((t) => restatus(t, now))} cur={target} now={conv.serverNow} sharedBoardId={ctxBoard?.id ?? null} all={allItem} allOn={allOn} onPickAll={(b) => { setToAll(b); ta.current?.focus(); }} onPick={(id) => { setToAll(null); setTo(id); ta.current?.focus(); }} />}
      {sess && <div className={`ansline${isActive(sess) ? " live" : ""}`}><StDot st={sess.status} /><span className="ell"><ChatStatus s={sess} now={conv.serverNow} /></span></div>}
      {listenWhy && <ListenHint why={listenWhy} plugin={!!(sess ?? target)?.clock?.push} manage={listenWhy === "off" && a.mine ? agentHref({ slug: a.slug ?? null }) : null} />}
      {needBoard && <div className="filenote" role="note"><Icon n="clip" size={15} /><span className="grow">Files in chat are kept on a board, so people on it can open them. Which board is this about?</span>
        <Select small label="Board for these files" value="" onChange={pickFileBoard} options={[{ value: "", label: "Pick a board" }, ...conv.boards.map((b) => ({ value: b.id, label: b.name }))]} /></div>}
      <div className="rel cwrap">
        {picker && <RefPicker ws={ws} onPick={(p) => { setPicker(false); setRefs((x) => (x.some((y) => y.id === p.id) ? x : [...x, p])); ta.current?.focus(); }} onClose={() => { setPicker(false); ta.current?.focus(); }} />}
        {sec && <SecretErr text={sec} id="chat-sec" />}
        <div className="cbox">
          <button type="button" className="attach" title="Attach files" aria-label="Attach files" onClick={() => fileIn.current?.click()}><Icon n="clip" size={16} /></button>
          <button type="button" className="attach" title="Add a card or board ( # )" aria-label="Add a card or board" aria-expanded={picker} onClick={() => setPicker((v) => !v)}><Icon n="hash" size={16} /></button>
          <input ref={fileIn} type="file" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
          <textarea ref={ta} rows={1} aria-label={`Message ${a.name}`} placeholder={sess ? "Message this session only" : `Message ${a.name}`} value={text} maxLength={10000}
            aria-invalid={sec ? true : undefined} aria-describedby={sec ? "chat-sec" : undefined}
            onChange={(e) => { const v = e.target.value; setSec(null); if (v.endsWith("#") && (v.length === 1 || /\s#$/.test(v))) { setText(v.slice(0, -1)); setPicker(true); return; } setText(v); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
          <button type="button" className="send" aria-label="Send" data-empty={hasSomething ? undefined : ""} disabled={!hasSomething} aria-disabled={!canSend || undefined} onClick={() => void send()}><Icon n="send" size={16} /></button>
        </div>
      </div>
    </div>}
  </>);
}

// under the To row (or a session chat's status) when a Claude Code session isn't listening
// a system note longer than one line (the prototype says 60 characters) is one
// left-aligned block between full-width rules
export const sysLong = (body: string) => body.length > 60;
const LISTEN_CMD = "/mcp__kumiban__listen";
export const PLUGIN_HINT = "Not listening right now. This session uses the Kumiban plugin, which wakes it when you write; if it doesn’t answer, restarting the session in Claude Code reconnects the plugin. Your message waits until then.";
function ListenHint({ why, plugin, manage }: { why: ListenMode; plugin: boolean; manage: string | null }) {
  const toast = useToast();
  const t = LISTEN_BANNER[why];
  // 1.21.0: a session the Kumiban plugin wakes isn't fixed by the listen loop; a restart reconnects the plugin
  if (plugin) return <div className="listenhint" role="note"><StDot st="listening" /><span className="grow">{PLUGIN_HINT}</span></div>;
  return (
    <div className="listenhint" role="note"><StDot st="listening" />
      <span className="grow">{t.lead} {t.how} <code>{LISTEN_CMD}</code>{t.tail}{manage && <> <Link className="lnk" to={manage}>Change in Manage agent</Link></>}</span>
      <button type="button" className="lnk" onClick={() => { void navigator.clipboard?.writeText(LISTEN_CMD).then(() => toast("Copied"), () => toast("Couldn't copy. Select the text instead.")); }}>Copy</button>
    </div>
  );
}

// SPEC "To: <session>": "To <project> <branch> ▾"; the menu lists the agent's sessions on boards it can see, live
// ones first, as "<agent> · <project>" with branch and task, and "Live now" / "Ended · last seen 2h". The line beside it
// says where the message goes. Project = the board linked to the session's repository.
// v1.3.0: the four statuses and their hints, busiest first.
function ToPicker({ a, targets, cur, now, sharedBoardId, all, allOn, onPickAll, onPick }: { a: Conv["agent"]; targets: Target[]; cur: Target; now?: string; sharedBoardId: string | null; all: { boardId: string; boardName: string; n: number } | null; allOn: boolean; onPickAll: (boardId: string) => void; onPick: (id: string) => void }) {
  const st = statusOf(cur);
  const next = st !== "ended" ? null : targets.find((t) => isActive(t) && t.boardId === cur.boardId && t.sessionId !== cur.sessionId) ?? null;
  // 1.21.6: the session chat's line, so a session the plugin wakes reads as it does on the Agents page
  const note = st !== "ended" ? <ChatStatus s={cur} now={now} />
    : next ? `Ended · goes to ${next.branch ?? next.repo ?? "an open session"}, ${STATUS_WORD[statusOf(next)].toLowerCase()} on ${cur.boardName}` : `Ended · goes to the next session on ${cur.boardName}`;
  const dot = next ? statusOf(next) : st;
  const ordered = splitSessions(targets);
  return (
    <div className={`ansline${isActive(cur) || next ? " live" : ""}`}>
      <Select label="Which session gets this message" value={all && allOn ? `${ALL_PREFIX}${all.boardId}` : cur.sessionId} onChange={(v) => (v.startsWith(ALL_PREFIX) ? onPickAll(v.slice(ALL_PREFIX.length)) : onPick(v))} className="tosel" title={`${a.name} · ${cur.boardName}${cur.branch ? ` · ${cur.branch}` : ""}`}
        heading={`Send to a session of ${a.name}`} footer={`Sessions on boards ${a.name} can see. A message to a session that has ended goes to the next session on that board.`}
        trigger={all && allOn ? <><span className="muted">To</span><Icon n="broadcast" size={13} /><b className="ell">{allTrigger(all.n, all.boardName)}</b></> : <><span className="muted">To</span><b className="ell">{toLabel(cur, targets)}</b></>}
        // 1.23.1 (SPEC §11n item 5): "All sessions on <board>" first, then a separator
        options={[...(all ? [{ value: `${ALL_PREFIX}${all.boardId}`, label: allLabel(all.boardName), lead: <span className="toallic" aria-hidden="true"><Icon n="broadcast" size={13} /></span>, className: "toall", sep: true, sub: <span>{allSub(all.n)}</span> }] : []), ...[...ordered.open, ...ordered.ended].map((t) => ({
          // 1.23.0 (SPEC §11n item 2): the session's title leads, then "<board> · <branch>"
          value: t.sessionId, label: sessionTitle(t) ?? toLabel(t, targets), lead: <StDot st={statusOf(t)} />, className: ordered.parent.has(t) ? "tosub" : undefined,
          // 1.21.11: while sharing, sessions on other boards are listed but can't be picked (prototype .it[disabled])
          disabled: !pickable(t, sharedBoardId),
          // 1.21.0 prototype toPop: the Agents page order; "On PAY-142 · started 10:24", then "Status · last seen … · hint"
          sub: <>{sessionTitle(t) && <span>{toLabel(t, targets)}</span>}<span>{toSub(t, now ? Date.parse(now) : Date.now(), (iso) => ago(iso, now))}</span><span><ChatStatus s={t} now={now} /></span></>,
        }))]} />
      <StDot st={dot} /><span className="ell">{note}</span>
    </div>
  );
}

// 1.23.1 prototype chat.js .bcfrom: the session a reply to a broadcast came from (status dot, title); one no longer
// listed reads as ended
function BcFrom({ from, sessions, now }: { from: { id: string; title: string | null }; sessions: (StatusIn & { id?: string })[]; now: number }) {
  const s = sessions.find((x) => x.id === from.id);
  return <div className="bcfrom"><StDot st={s ? statusOf(restatus(s, now)) : "ended"} /><span className="ell">{from.title ?? ""}</span></div>;
}

// one session's status in the chat (shared chatStatus): "Listening · ⚡ Woken when something arrives" for a session the
// Kumiban plugin wakes, else "Idle · last seen 3 h ago · It reads this when it next checks"
function ChatStatus({ s, now }: { s: Parameters<typeof chatStatus>[0]; now?: string }) {
  const c = chatStatus(s, now);
  return c.push ? <>{c.text} · <span className="pushl"><PushIcon />{PUSH_LINE}</span></> : <>{c.text}</>;
}

// prototype .mimg (an image, 280 wide) or .mfile (type tile, name, size); the tile is the card's (file-tile.tsx)
// prototype fsize()
const fsize = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1).replace(/\.0$/, "")} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1).replace(/\.0$/, "")} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
export function MsgFile({ f }: { f: Attachment }) {
  const open = async () => { try { const r = await loadFileUrl<{ url: string }>(f.id); window.open(r.url, "_blank", "noopener"); } catch { /* gone */ } };
  if (f.previewUrl) return <button type="button" className="mimg" onClick={() => void open()} aria-label={`Open ${f.fileName}`}><img src={f.previewUrl} alt={f.fileName} /></button>;
  return (
    <button type="button" className="mfile" onClick={() => void open()} aria-label={`Download ${f.fileName}`}>
      <FtTile name={f.fileName} mime={f.mime} />
      <span className="mfilet"><b className="ell">{f.fileName}</b><span className="t1 muted">{fsize(f.size)}</span></span>
    </button>
  );
}

// # picker: Cards, Decisions and Boards in one searchable list (arrow keys, Enter)
function RefPicker({ ws, onPick, onClose }: { ws: WorkspaceRef; onPick: (p: Pick) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Pick[]>([]);
  const [i, setI] = useState(0);
  const decs = useRef<Pick[] | null>(null);
  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      if (!decs.current) decs.current = await loadDecisionRefs<{ decisions: { id: string; title: string; card: { ref: string } | null; board: { prefix: string } }[] }>(ws.id).then((r) => r.decisions.map((d) => ({ type: "decision" as const, id: d.id, label: d.title, code: d.card?.ref ?? d.board.prefix })), () => []);
      const s = await searchWorkspace<SearchData>(ws.id, encodeURIComponent(q)).catch(() => null);
      const low = q.trim().toLowerCase();
      const out: Pick[] = [
        ...(s?.cards ?? []).slice(0, 8).map((k) => ({ type: "card" as const, id: k.id, label: k.title, code: k.ref })),
        ...decs.current.filter((d) => !low || d.label.toLowerCase().includes(low) || d.code.toLowerCase().includes(low)).slice(0, 5),
        ...((s?.boards.length ? s.boards : s?.recent) ?? []).slice(0, 5).map((b) => ({ type: "board" as const, id: b.id, label: b.name, code: b.prefix })),
      ];
      if (live) { setItems(out); setI(0); }
    }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [q, ws.id]);
  const group = (t: Pick["type"]) => ({ card: "Cards", decision: "Decisions", board: "Boards" })[t];
  const ico = (t: Pick["type"]) => (t === "decision" ? <Icon n="decision" size={14} /> : t === "board" ? <Icon n="board" size={14} /> : <Icon n="list" size={14} />);
  return (
    <div className="pop refpop" role="dialog" aria-label="Add a card, decision or board">
      <label className="rsearch"><Icon n="search" size={15} /><input autoFocus aria-label="Search cards, decisions and boards" placeholder="Search cards, decisions and boards" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off"
        role="combobox" aria-expanded="true" aria-controls="chpick-list" aria-activedescendant={items[i] ? `chpick-${i}` : undefined}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.preventDefault(); onClose(); }
          if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(items.length - 1, x + 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
          if (e.key === "Enter" && items[i]) { e.preventDefault(); onPick(items[i]); }
        }} /></label>
      <div id="chpick-list" role="listbox">
        {items.map((p, j) => (<Fragment key={`${p.type}:${p.id}`}>
          {(j === 0 || items[j - 1]!.type !== p.type) && <div className="lbl">{group(p.type)}</div>}
          <div id={`chpick-${j}`} role="option" aria-selected={j === i} className={`it${j === i ? " act" : ""}`} onMouseDown={(e) => { e.preventDefault(); onPick(p); }}><span className="mri">{ico(p.type)}</span><b className={p.type === "card" ? "mono" : ""}>{p.type === "decision" ? "Decision" : p.type === "board" ? p.label : p.code}</b><span className="ell grow muted">{p.type === "board" ? "Board" : p.label}</span></div>
        </Fragment>))}
        {!items.length && <div className="empty">Nothing matches.</div>}
      </div>
    </div>
  );
}
// "Handed to …" and "Adopted by …" system lines get the arrow
const handLine = (body: string) => /^(Handed to|Adopted by) /.test(body);
