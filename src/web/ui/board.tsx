// SPDX-License-Identifier: FSL-1.1-MIT
// The board screen (SPEC §7 Board, Card face, List menu, Board menu; §7.1 Mobile). Lists and cards drag with @dnd-kit;
// a drop writes one position (fractional indexing). Every change is optimistic and rolls back if the server says no.
// The card detail opens over the board from ?card=PREFIX-n (card.tsx). Changes by others arrive over realtime (live.ts).
import { absHref, cardHref, decisionHref, linkCopied } from "../integration/paths.ts";
import { linkLabel } from "../../shared/card-links.ts";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { rememberOpen } from "../integration/recent.ts";
import { undoCopy } from "./lib/undo-copy.ts";
import { useDragSensors } from "./lib/drag-sensors.ts";
import { MoveWorkspaceDialog } from "./board-move.tsx";
import { createPortal } from "react-dom";
import { useSession } from "../integration/session.ts";
import type { CSSProperties, Dispatch, KeyboardEvent as ReactKeyboardEvent, SetStateAction } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import type { DropAnimation } from "@dnd-kit/core";
import { DndContext, DragOverlay, useDroppable } from "@dnd-kit/core";
import { effectiveWorkflow, workflowProblem } from "../../shared/workflow.ts";
import { beginListDrag, boardCollision, endListDrag, grabBlocked, isListId, listTarget, moveIndex } from "./lib/board-dnd.ts";
import { isFreshCard, seenOf } from "./lib/motion.ts";
import type { Seen } from "./lib/motion.ts";
import type { DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, horizontalListSortingStrategy, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { BoardAgent, BoardData, BoardRef, Card, Label, List, Person, Priority } from "../integration/types.ts";
import { ApiErr, errMsg } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { Avatar } from "./components/avatars.tsx";
import { useToast } from "./components/toasts.tsx";
import { ConfirmDialog, Dialog } from "./components/dialogs.tsx";
import { Select } from "./components/inputs.tsx";
import { Chk, PI, StarFilled, colorVar } from "./components/icons.tsx";
import type { PName } from "./components/icons.tsx";
import { BACKGROUNDS, byPos, moveBoard, placeAt, provisionalKey, useBoards, withKeys } from "./boards.tsx";
import type { Placed } from "./boards.tsx";
import type { BoardMenuOpen } from "./boards.tsx";
import { NotFoundBody, useTitle } from "./system.tsx";
import { LoadError, Skeleton, useDelayedLoading } from "./loading.tsx";
import { rollbackMsg } from "./lib/rollback-copy.ts";
import { ArchivedItems, ShareDialog } from "./board-share.tsx";
import { CardDetailDialog, focusOnOpen } from "./card-detail.tsx";
import { withCopy } from "./lib/card-copy.ts";
import { LabelsDialog } from "./board-labels.tsx";
import { shortcutFor } from "./lib/shortcuts.ts";
import { TipBubble, useTip } from "./tips.tsx";
import { ActivityDrawer } from "./activity.tsx";
import { useLive, useSetViewing } from "../integration/live.ts";
import { useNow } from "../integration/clock.ts";
import { useChat } from "./chat.tsx";
import { boardHref } from "../integration/paths.ts";
import { useMenu } from "./components/menus.tsx";
import { faceStack } from "./lib/card-people.ts";
import { onCount } from "./lib/memory-view.ts";
import "./chat.css";
import { StDot, StLine } from "./chat.tsx";
import { STATUS_WORD, isOpen, pillText, restatus, sessProject, sortByStatus, statusOf } from "../../shared/session-status.ts";
import { cardDone } from "../../shared/boards.ts";
import type { SessionClock, SessionStatus } from "../../shared/session-status.ts";
import { wsBase } from "../integration/ws-path.ts";
import { isStaff } from "../../shared/access.ts";
import { muteBoard, unmuteBoard } from "../integration/boards.ts";
import { useBoardPrStatus } from "../integration/pr-status.ts";
import type { PrStatus } from "../integration/pr-status.ts";
import { BellOff, BellOn, PrMark } from "./components/icons.tsx";
import { archiveListCards, loadArchivedItems, copyBoard, copyList, createCard, createList, deleteBoard, deleteList, loadBoard, loadBoardCardByNumber, loadBoardDecisions, loadPresence, moveListCards, orderListCards, restoreBoard, restoreList, restoreListCards, sortList, starBoard, undoBoardMove, unstarBoard, saveBoard, updateList, uploadBoardBackground } from "../integration/boards.ts";
import { copyCard, updateCard } from "../integration/cards.ts";
import { loadBoardMemory } from "../integration/memory.ts";
import { EditBoardDialog, WorkflowDialog, RepoDialog } from "./board-settings.tsx";
import { calendarDate } from "../../shared/dates.ts";
import { cardFaceDue } from "./lib/home-view.ts";

// who is working here (board header pill) and on which cards ("Working" badges), from /workspaces/:id/presence
interface Pres { now?: string; sessions: { clock?: SessionClock | null; id: string; agentId: string; agent: string; repo: string | null; branch: string | null; task: string | null; boardId: string | null; startedAt: string; lastSeenAt?: string; live: boolean; state?: "live" | "idle" | "ended"; status?: SessionStatus; hint?: string }[]; working: { agentId: string; name: string; initials: string; cardId: string; boardId: string; note: string | null; status?: SessionStatus; clock?: SessionClock | null }[] }
const PresCtx = createContext<Pres>({ sessions: [], working: [] });

// opens a card's detail (the card face, its pencil and E)
const OpenCard = createContext<(k: Card) => void>(() => {});

// the board filter (SPEC §7 Board, prototype filterPop; F opens it, Q my cards, X clears): keyword, my cards, waiting on a
// decision, overdue, high or urgent, owner, agent, labels. Filtered-out cards stay in the DOM order but are hidden.
export interface Filt { q: string; mine: boolean; waiting: boolean; overdue: boolean; urgent: boolean; owner: string; agent: string; labels: string[] }
const NOFILT: Filt = { q: "", mine: false, waiting: false, overdue: false, urgent: false, owner: "", agent: "", labels: [] };
const filtCount = (f: Filt) => [f.q.trim(), f.mine, f.waiting, f.overdue, f.urgent, f.owner, f.agent].filter(Boolean).length + f.labels.length;
// mineDec: cards with a decision waiting on me (My cards counts them, as the prototype matches() does)
interface FiltState { f: Filt; me: string; tipCard: string | null; waiting: Set<string>; mineDec: Set<string>; names: Map<string, string> }
function shown(k: Card, x: FiltState) {
  const f = x.f, q = f.q.trim().toLowerCase();
  if (q && !`${k.title} ${k.ref} ${k.labelIds.map((l) => x.names.get(l) ?? "").join(" ")} ${k.description ?? ""}`.toLowerCase().includes(q)) return false;
  if (f.mine && k.ownerId !== x.me && !x.mineDec.has(k.id)) return false;
  if (f.waiting && !x.waiting.has(k.id)) return false;
  if (f.overdue && !(k.dueDate && dueState(k.dueDate, k.done) === "late")) return false;
  if (f.urgent && k.priority !== "high" && k.priority !== "urgent") return false;
  if (f.owner && k.ownerId !== f.owner) return false;
  if (f.agent && !(k.agentIds ?? []).includes(f.agent)) return false;
  return !f.labels.length || f.labels.some((l) => k.labelIds.includes(l));
}
const FiltCtx = createContext<FiltState>({ f: NOFILT, me: "", tipCard: null, waiting: new Set(), mineDec: new Set(), names: new Map() });
// the card picked with the arrow keys (prototype ui.kbSel: the card gets .sel); null after a mouse click elsewhere
const SelCtx = createContext<string | null>(null);

// label names on the card face: clicking any label bar shows or hides them on every card, remembered on this device
// (SPEC §7 Card face; prototype lblOpen)
const LBL_KEY = "kumiban.labelNames";
const LabelNames = createContext<{ open: boolean; toggle: () => void }>({ open: false, toggle: () => {} });
// 1.20.0: the card faces' pull request chips, per card id (one request per board)
const BoardPrs = createContext<Record<string, PrStatus>>({});
const PULL = /github\.com\/[^/]+\/[^/]+\/pull\/\d+/;

// quick edit (SPEC §7 Quick edit): the pencil and E open it over the card
const QuickCtx = createContext<(k: Card, el?: HTMLElement | null) => void>(() => {});
// is this card new since the board last rendered (src/web/ui/lib/motion.ts)? Read once when a card mounts: it plays cardIn
const FreshCtx = createContext<(id: string) => boolean>(() => false);

const L = (id: string) => `l:${id}`, K = (id: string) => `c:${id}`;
const raw = (id: string | number) => String(id).slice(2);


// the Overdue filter (the card face chip is cardFaceDue in lib/home-view.ts)
function dueState(due: string, done: boolean) {
  if (done) return "ok";
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const d = new Date(`${due}T00:00:00`);
  const days = (d.getTime() - today.getTime()) / 86400e3;
  return days < 0 ? "late" : days <= 1 ? "soon" : "";
}

export function BoardScreen({ id }: { id: string }) {
  const [data, setData] = useState<BoardData | null>(null);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0); // Try again
  const ref = useRef<BoardData | null>(null);
  ref.current = data;
  const toast = useToast();
  const boards = useBoards();
  useTitle(data?.board.name ?? "Board");
  const loadedId = data?.board.id;
  useEffect(() => { rememberOpen(boards.ws.id, "board", loadedId); }, [boards.ws.id, loadedId]); // Search › Recent

  // the board plus its open decisions (card-face chips)
  const load = useCallback(async () => {
    const [b, ds] = await Promise.all([loadBoard<BoardData>(id), loadBoardDecisions<{ decisions: BoardData["decisions"] }>(id)]);
    // 1.19.0: read-only on the Free plan: no list, label or board edits, no adding or dragging cards (the server refuses them too)
    // 1.21.0: an archived board opened from a link opens as it was, read-only, until it is restored
    return { ...b, can: b.board.readOnly || b.board.archivedAt ? { ...b.can, edit: false } : b.can, decisions: ds.decisions };
  }, [id]);
  useEffect(() => {
    let live = true;
    setData(null); setMissing(false); setFailed(false);
    load().then((d) => { if (live) setData(d); }, (e) => { if (live && e instanceof ApiErr && e.status === 404) setMissing(true); else if (live) setFailed(true); });
    return () => { live = false; };
  }, [load, tries]);

  // ?card=PREFIX-n opens the card detail; a ref that moved resolves through the old number. Never a uuid (1.3.2)
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const cardParam = sp.get("card");
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    if (!cardParam || !data) { setOpenId(null); return; }
    const k = data.cards.find((c) => c.ref.toUpperCase() === cardParam.toUpperCase());
    if (k) { setOpenId(k.id); return; }
    const n = /-(\d+)$/.exec(cardParam)?.[1];
    if (!n || cardParam.slice(0, -n.length - 1).toUpperCase() !== data.board.prefix) { if (/^[A-Za-z0-9]{1,5}-\d{1,9}$/.test(cardParam)) nav(cardHref(cardParam), { replace: true }); else setOpenId(cardParam); return; }
    loadBoardCardByNumber<{ card: Card }>(data.board.id, n).then((r) => {
      if (r.card.boardId !== data.board.id) nav(cardHref(r.card.ref), { replace: true });
      else setOpenId(r.card.id);
    }, () => setOpenId(cardParam));
  }, [cardParam, data, nav]);
  const openCard = useCallback((k: Card) => { if (!k.id.startsWith("tmp-")) setSp((p) => { const n = new URLSearchParams(p); n.set("card", k.ref); return n; }); }, [setSp]);
  const closeCard = useCallback(() => setSp((p) => { const n = new URLSearchParams(p); n.delete("card"); n.delete("file"); return n; }, { replace: false }), [setSp]);
  const onCard = useCallback((k: Card) => setData((d) => d && ({ ...d, cards: d.cards.some((c) => c.id === k.id) ? d.cards.map((c) => (c.id === k.id ? { ...c, ...k } : c)) : d.cards })), []);
  const onGone = useCallback((cid: string) => setData((d) => d && ({ ...d, cards: d.cards.filter((c) => c.id !== cid) })), []);
  const updateBoard = useCallback((fn: (d: BoardData) => BoardData) => setData((d) => d && fn(d)), []);
  // Copy card from the card dialog: the copy shows right after the original and the dialog opens it (prototype dupCard)
  const onCopied = useCallback((k: Card, fromId: string) => { setData((d) => d && ({ ...d, cards: withCopy(d.cards, k, fromId) })); openCard(k); }, [openCard]);
  const reloadBoard = useCallback(() => { void load().then(setData, () => toast("Couldn't reload the board.")); }, [load, toast]);
  // realtime: another tab or an agent changed this board (or who can see it)
  useLive((e) => (e.type === "board" || e.type === "access") && (!e.board || e.board === id), () => { void load().then(setData, (e) => { if (e instanceof ApiErr && e.status === 404) setMissing(true); }); });
  const [presRaw, setPres] = useState<Pres>({ sessions: [], working: [] });
  const loadPres = useCallback(() => { loadPresence<Pres>(boards.ws.id).then((p) => setPres({ now: p.now, sessions: p.sessions.filter((x) => x.boardId === id), working: p.working.filter((x) => x.boardId === id) }), () => {}); }, [boards.ws.id, id]);
  // 1.6.0: the pill, the card badges and rings work each status out again on a tick from the raw times
  const presNow = useNow(presRaw.now);
  const pres = useMemo<Pres>(() => ({ sessions: sortByStatus(presRaw.sessions.map((x) => restatus(x, presNow)).filter(isOpen)), working: presRaw.working.map((x) => restatus(x, presNow)).filter(isOpen) }), [presRaw, presNow]);
  useEffect(() => { loadPres(); }, [loadPres]); // then on live events (below), including "reset"
  useLive((e) => e.type === "agents" || e.type === "board", loadPres, 400);
  // what the chat panel says the agent sees: the open card, else the board
  useSetViewing("board", data ? { type: "board", id: data.board.id, label: data.board.name, code: data.board.prefix, boardId: data.board.id, boardName: data.board.name } : null);
  const openK = data && openId ? data.cards.find((c) => c.id === openId) : undefined;
  useSetViewing("card", data && openK ? { type: "card", id: openK.id, label: openK.title, code: openK.ref, boardId: data.board.id, boardName: data.board.name } : null);

  // optimistic: apply now, call the server, roll back to the snapshot on error
  // resolves true once the server saved it, false after a rollback
  const mutate = useCallback(async (next: (d: BoardData) => BoardData, call: () => Promise<unknown>, snapshot?: BoardData, what?: string): Promise<boolean> => {
    const prev = snapshot ?? ref.current;
    if (!prev) return false;
    setData(next(ref.current ?? prev));
    try { await call(); return true; } catch (e) {
      setData(prev);
      toast(rollbackMsg(e, what));
      return false;
    }
  }, [toast]);

  const me = useSession().me?.user.id ?? "";
  const [filt, setFilt] = useState<Filt>(NOFILT);
  const filtRef = useRef(filt);
  filtRef.current = filt;
  useEffect(() => { setFilt(NOFILT); }, [id]);
  const [kbSel, setKbSel] = useState<string | null>(null);
  const [lblOpen, setLblOpen] = useState(() => { try { return localStorage.getItem(LBL_KEY) === "1"; } catch { return false; } });
  const labelNames = useMemo(() => ({ open: lblOpen, toggle: () => setLblOpen((o) => { try { localStorage.setItem(LBL_KEY, o ? "0" : "1"); } catch { /* per-device convenience only */ } return !o; }) }), [lblOpen]);
  const [qe, setQe] = useState<{ id: string; rect: { left: number; top: number; width: number } } | null>(null);
  const quick = useCallback((k: Card, el?: HTMLElement | null) => {
    if (k.id.startsWith("tmp-")) return;
    const box = (el ?? document.querySelector<HTMLElement>(`[data-card="${k.id}"]`))?.getBoundingClientRect();
    if (box) setQe({ id: k.id, rect: { left: box.left, top: box.top, width: box.width } });
  }, []);
  // card keys (SPEC §8): act on the focused (keyboard-selected) card, else the hovered one
  const hover = useRef<string | null>(null);
  useEffect(() => {
    const over = (e: MouseEvent) => { const c = (e.target as HTMLElement | null)?.closest?.("[data-card]"); hover.current = c?.getAttribute("data-card") ?? null; };
    const click = () => setKbSel(null);
    const key = (e: KeyboardEvent) => {
      const d = ref.current;
      if (!d || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      const hit = shortcutFor(e);
      if (!hit) return;
      const cols = [...document.querySelectorAll<HTMLElement>(".cols [data-list]")];
      const cardsOf = (col: HTMLElement | undefined) => (col ? [...col.querySelectorAll<HTMLElement>("[data-card]")].filter((x) => x.offsetParent) : []);
      const sel = (el: HTMLElement | undefined) => { if (el) { el.focus(); el.scrollIntoView({ block: "nearest", inline: "nearest" }); setKbSel(el.getAttribute("data-card")); } };
      const focused = (document.activeElement as HTMLElement | null)?.closest?.<HTMLElement>("[data-card]") ?? null;
      const a = hit.action;
      if (a === "down" || a === "up" || a === "left" || a === "right") {
        if (focused && (focused.contains(document.activeElement) && document.activeElement !== focused)) return; // a button inside the card
        e.preventDefault();
        const start = focused ?? document.querySelector<HTMLElement>(`[data-card="${hover.current}"]`);
        if (!start) { sel(cols.flatMap(cardsOf)[0]); return; }
        if (!focused) { sel(start); return; }
        const ci = cols.findIndex((c) => c.contains(start)), here = cardsOf(cols[ci]), i = here.indexOf(start);
        if (a === "down" || a === "up") { sel(here[i + (a === "down" ? 1 : -1)]); return; }
        const step = a === "right" ? 1 : -1;
        for (let j = ci + step; j >= 0 && j < cols.length; j += step) { const l = cardsOf(cols[j]); if (l.length) { sel(l[Math.min(i, l.length - 1)]); return; } }
        return;
      }
      if (a === "filter") { e.preventDefault(); document.querySelector<HTMLElement>(".bfilter")?.click(); return; }
      // the prototype's key toasts (app.js keydown): Q says which cards show, X says it cleared them (only when any were on)
      if (a === "mine") { e.preventDefault(); const on = !filtRef.current.mine; setFilt((f) => ({ ...f, mine: on })); toast(on ? "Showing my cards" : "Showing all cards"); return; }
      if (a === "clear") { e.preventDefault(); if (filtCount(filtRef.current)) { setFilt(NOFILT); toast("Filters cleared"); } return; }
      const cid = focused?.getAttribute("data-card") ?? hover.current;
      const k = d.cards.find((c) => c.id === cid);
      if (!k || k.id.startsWith("tmp-")) return;
      const setCard = (p: Partial<Card>) => mutate((x) => ({ ...x, cards: x.cards.map((c) => (c.id === k.id ? { ...c, ...p } : c)) }), () => updateCard(k.id, p));
      const refocus = () => setTimeout(() => sel(document.querySelector<HTMLElement>(`[data-card="${k.id}"]`) ?? undefined), 60);
      switch (a) {
        case "open": e.preventDefault(); openCard(k); return;
        case "edit": e.preventDefault(); quick(k); return;
        case "title": case "due": case "labels": case "owner": e.preventDefault(); focusOnOpen(a); openCard(k); return;
        case "add": e.preventDefault(); document.querySelector<HTMLElement>(`[data-list="${k.listId}"] .addc`)?.click(); return;
      }
      if (!d.can.edit) return;
      if (a === "archive") {
        e.preventDefault();
        void mutate((x) => ({ ...x, cards: x.cards.filter((c) => c.id !== k.id) }), () => updateCard(k.id, { archived: true }).then(() => {
          toast(undoCopy.cardArchived(k.ref), { label: "Undo", run: () => { void updateCard(k.id, { archived: false }).then(() => setData((x) => x && ({ ...x, cards: [...x.cards.filter((c) => c.id !== k.id), k] })), () => toast("Couldn't undo.")); } });
        }));
      } else if (a === "label") {
        const l = d.labels[(hit.n ?? 0) - 1];
        if (!l) return;
        e.preventDefault();
        void setCard({ labelIds: k.labelIds.includes(l.id) ? k.labelIds.filter((x) => x !== l.id) : [...k.labelIds, l.id] });
      } else if (a === "self") {
        // Space assigns you, never un-assigns (SPEC §8, prototype app.js)
        e.preventDefault();
        if (k.ownerId === me) { toast(`You already own ${k.ref}`); return; }
        void setCard({ ownerId: me }).then((ok) => { if (ok) toast(`You own ${k.ref}`); });
      } else if (a === "prevList" || a === "nextList") {
        const ls = [...d.lists].sort(byPos), i = ls.findIndex((l) => l.id === k.listId), to = ls[i + (a === "nextList" ? 1 : -1)];
        if (!to) return;
        e.preventDefault();
        const there = d.cards.filter((c) => c.listId === to.id).sort(byPos);
        void moveCard(mutate, setData, k, to.id, there[there.length - 1], undefined);
        toast(`${k.ref} → ${to.name}`);
        refocus();
      }
    };
    document.addEventListener("mouseover", over);
    document.addEventListener("keydown", key);
    document.addEventListener("mousedown", click);
    return () => { document.removeEventListener("mouseover", over); document.removeEventListener("keydown", key); document.removeEventListener("mousedown", click); };
  }, [mutate, openCard, toast, me, quick]);
  // first-run bubble on the first card whose decision waits on you (SPEC "First-run tips")
  const chipTip = useTip("decchip");
  // the card faces' pull request chips: read again when the board's pull request links change
  const prKey = (data?.cards ?? []).flatMap((c) => (c.linkUrls ?? []).filter((u) => PULL.test(u)).map((u) => `${c.id} ${u}`)).join("|");
  const prs = useBoardPrStatus(data?.board.id ?? null, prKey);

  const phase = useDelayedLoading(!data && !failed && !missing);
  if (missing) return <NotFoundBody inApp />;
  if (phase !== "done") return <Skeleton kind="board" phase={phase} />;
  if (!data) return <LoadError kind="board" onRetry={() => setTries((n) => n + 1)} />;
  const bg = data.board.background?.kind === "preset" ? BACKGROUNDS.find((b) => b.id === data.board.background?.value) : undefined;
  const photo = data.board.background?.kind === "image" && data.backgroundUrl ? data.backgroundUrl : null;
  // presets are the --bgp-* tokens: deeper in dark; peach, mint and sand are light only in light mode
  const style = { "--bc": colorVar(data.board.color), ...(bg ? { background: `var(--bgp-${bg.id})` } : photo ? { background: `center / cover no-repeat url("${photo.replace(/["\\\n]/g, "")}")` } : {}) } as CSSProperties;

  const tipCard = chipTip.on ? ([...data.lists].sort(byPos).flatMap((l) => data.cards.filter((c) => c.listId === l.id).sort(byPos))
    .find((c) => (data.decisions ?? []).some((x) => x.cardId === c.id && x.toId === me))?.id ?? null) : null;
  const setBoard = (p: Partial<BoardRef>) => {
    boards.update(data.board.id, p);
    return mutate((d) => ({ ...d, board: { ...d.board, ...p } }), () => saveBoard(data.board.id, p));
  };
  const fstate: FiltState = { f: filt, me, tipCard, waiting: new Set((data.decisions ?? []).map((x) => x.cardId).filter((x): x is string => !!x)), mineDec: new Set((data.decisions ?? []).filter((x) => x.toId === me).map((x) => x.cardId).filter((x): x is string => !!x)), names: new Map(data.labels.map((l) => [l.id, l.name])) };
  const qk = qe ? data.cards.find((c) => c.id === qe.id) : undefined;

  return (
    <PresCtx.Provider value={pres}>
    <SelCtx.Provider value={kbSel}>
    <FiltCtx.Provider value={fstate}>
    <OpenCard.Provider value={openCard}>
    <LabelNames.Provider value={labelNames}>
    <QuickCtx.Provider value={quick}>
    <BoardPrs.Provider value={prs}>
    <div className={`isboard${bg ? (bg.dark ? " bgdark" : " bglight") : photo ? " bgdark" : ""}${bg || photo ? " hasbg" : ""}${lblOpen ? " lbl-open" : ""}`} style={style}>
      <BoardHeader data={data} filt={filt} setFilt={setFilt} setBoard={setBoard} mutate={mutate} setData={setData} reload={reloadBoard} openCardId={(cid) => setSp((p) => { const n = new URLSearchParams(p); n.set("card", data.cards.find((c) => c.id === cid)?.ref ?? cid); return n; })} />
      {/* 1.21.0 (prototype board.js .archbar): Restore for anyone but guests, as Home › Archived boards */}
      {data.board.archivedAt && (
        <div className="archbar" role="status"><Icon n="archive" size={16} /><span className="grow"><b>This board is archived.</b> Its cards and decisions are kept as they were. {boards.ws.role === "guest" ? "Ask a member to restore it if you need it again." : "Restore it to change anything here."}</span>
          {boards.ws.role !== "guest" && <button type="button" className="btn sm" onClick={() => void saveBoard(data.board.id, { archived: false }).then(() => { void boards.reload(); reloadBoard(); toast(`Restored ${data.board.name}.`); }, (e: unknown) => toast(errMsg(e, "Couldn't restore the board.")))}>Restore</button>}</div>
      )}
      <Lists data={data} setData={setData} mutate={mutate} reload={reloadBoard} />
      {openId && <CardDetailDialog key={openId} cardId={openId} data={data} onClose={closeCard} onCard={onCard} onGone={onGone} onRestored={reloadBoard} onCopied={(k, from) => { onCopied(k, from); reloadBoard(); }} update={updateBoard} />}
      {qe && qk && <QuickEdit card={qk} rect={qe.rect} data={data} setData={setData} mutate={mutate} reload={reloadBoard} onOpen={(f) => { setQe(null); if (f) focusOnOpen(f); openCard(qk); }} onClose={() => setQe(null)} />}
    </div>
    </BoardPrs.Provider>
    </QuickCtx.Provider>
    </LabelNames.Provider>
    </OpenCard.Provider>
    </FiltCtx.Provider>
    </SelCtx.Provider>
    </PresCtx.Provider>
  );
}

type SetData = Dispatch<SetStateAction<BoardData | null>>;
// a card or list move: shown at once with a provisional key, saved as its new neighbours; the server's keys replace it
function moveCard(mutate: Mutate, setData: SetData, card: Card, listId: string, prev?: Card, next?: Card, snap?: BoardData, what?: string) {
  const position = provisionalKey(prev?.position ?? null, next?.position ?? null);
  return mutate((d) => ({ ...d, cards: d.cards.map((k) => (k.id === card.id ? { ...k, listId, position } : k)) }),
    () => updateCard<{ card: Card; renumbered: Placed[] }>(card.id, { listId, ...placeAt(prev, next) }).then((r) => setData((d) => d && { ...d, cards: withKeys(d.cards, [{ id: card.id, position: r.card.position }, ...r.renumbered]) })), snap, what);
}
function moveList(mutate: Mutate, setData: SetData, id: string, prev?: List, next?: List, snap?: BoardData, what?: string) {
  const position = provisionalKey(prev?.position ?? null, next?.position ?? null);
  return mutate((d) => ({ ...d, lists: d.lists.map((l) => (l.id === id ? { ...l, position } : l)) }),
    () => updateList<{ list: List; renumbered: Placed[] }>(id, placeAt(prev, next)).then((r) => setData((d) => d && { ...d, lists: withKeys(d.lists, [{ id, position: r.list.position }, ...r.renumbered]) })), snap, what);
}
type Mutate = (next: (d: BoardData) => BoardData, call: () => Promise<unknown>, snapshot?: BoardData, what?: string) => Promise<boolean>; // what: "move PAY-142" for the rollback toast

function BoardHeader({ data, filt, setFilt, setBoard, mutate, setData, reload, openCardId }: { data: BoardData; filt: Filt; setFilt: Dispatch<SetStateAction<Filt>>; setBoard: (p: Partial<BoardRef>) => Promise<boolean>; mutate: Mutate; setData: SetData; reload: () => void; openCardId: (id: string) => void }) {
  const b = data.board;
  const boards = useBoards();
  const nav = useNavigate();
  const toast = useToast();
  const chat = useChat();
  const m = useMenu();
  const [editing, setEditing] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [activity, setActivity] = useState(false);
  const [repoOpen, setRepoOpen] = useState(false);
  const [flowOpen, setFlowOpen] = useState(false);
  const lists0 = [...data.lists].filter((l) => !l.archivedAt).sort(byPos);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  // moved to another workspace: it leaves this one's list; Undo (7 s, ⌘Z) brings it back here
  const moved = (to: { id: string; name: string }, undo: { id: string } | null) => {
    setMoveOpen(false); boards.remove(b.id); nav(`${wsBase()}`);
    toast(undoCopy.moved(to.name), undo ? { label: "Undo", run: () => void undoBoardMove<{ board: { prefix: string } }>(b.id, { undoId: undo.id }).then((r) => boards.reload().then(() => nav(boardHref(r.board))), (e: unknown) => toast(e instanceof ApiErr ? e.message : "Couldn't undo.")) } : undefined);
  };
  const [editOpen, setEditOpen] = useState(false);
  // the sidebar and Home tile ⋯ menus open these dialogs here (navigation state boardMenu, 1.3.2), once
  const loc = useLocation();
  useEffect(() => {
    const want = (loc.state as { boardMenu?: BoardMenuOpen } | null)?.boardMenu;
    if (!want) return;
    if (want === "edit" && data.can.edit) setEditOpen(true);
    else if (want === "labels" && data.can.edit) setLabelsOpen(true);
    else if (want === "share") setSharing(true);
    nav(`${loc.pathname}${loc.search}`, { replace: true, state: null });
  }, [loc.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sub, setSub] = useState<"bg" | null>(null);
  const staff = isStaff(boards.ws.role);
  // v1.3.0: Board menu › "Agent memory · N" (the board's entries that are on), read when the menu opens
  const [memN, setMemN] = useState<number | null>(null);
  // Board menu › Archived items ends with the archived card count (prototype boardMenu), read when the menu opens
  const [archN, setArchN] = useState<number | null>(null);
  const guest = boards.ws.role === "guest";
  useEffect(() => {
    if (!m.open) return;
    let gone = false;
    loadArchivedItems<{ cards: unknown[] }>(b.id).then((r) => { if (!gone) setArchN(r.cards.length); }, () => {});
    if (!guest) loadBoardMemory<{ memories: { on: boolean }[] }>(boards.ws.id, b.id).then((r) => { if (!gone) setMemN(onCount(r.memories)); }, () => {});
    return () => { gone = true; };
  }, [m.open, guest, boards.ws.id, b.id]);
  const photo = useRef<HTMLInputElement>(null);
  // sidebar order (Move up in board list: SPEC §10 keyboard alternative to dragging boards)
  const order = boards.boards ?? [];
  const at = order.findIndex((x) => x.id === b.id);
  // a background photo: an image attachment of the board, max 5 MB
  const upPhoto = async (f: File | undefined) => {
    if (!f) return;
    m.setOpen(false);
    try { const a = await uploadBoardBackground(b.id, f); await saveBoard(b.id, { background: { kind: "image", value: a.id } }); reload(); }
    catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't upload the photo."); }
  };
  // 1.20.0 (prototype muteBoard): yours only; the toast says what still comes
  const mute = () => {
    const was = !!b.muted;
    m.setOpen(false);
    void mutate((d) => ({ ...d, board: { ...d.board, muted: !was } }), () => (was ? unmuteBoard(b.id) : muteBoard(b.id)))
      .then((ok) => { if (ok) toast(was ? `${b.name} unmuted` : `${b.name} muted for you. You still get decisions waiting on you, @mentions and replies.`); });
  };
  const star = () => {
    boards.update(b.id, { starred: !b.starred });
    void mutate((d) => ({ ...d, board: { ...d.board, starred: !b.starred } }), () => (b.starred ? unstarBoard(b.id) : starBoard(b.id)));
  };
  // archive with Undo (SPEC §14): Undo unarchives it and comes back to it
  const archive = async () => {
    m.setOpen(false);
    try {
      await saveBoard(b.id, { archived: true }); boards.remove(b.id); nav(`${wsBase()}`);
      toast(undoCopy.boardArchived(b.name), { label: "Undo", run: () => { void saveBoard(b.id, { archived: false }).then(() => { void boards.reload(); nav(boardHref(b)); }, () => toast("Couldn't undo.")); } });
    } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't archive the board."); }
  };
  const remove = async () => {
    try {
      await deleteBoard(b.id); boards.remove(b.id); nav(`${wsBase()}`);
      toast(undoCopy.boardDeleted(b.name), { label: "Undo", run: () => { void restoreBoard(b.id).then(() => boards.reload(), () => toast("Couldn't undo.")); } });
    } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't delete the board."); }
  };
  const copy = async () => {
    m.setOpen(false);
    try { const r = await copyBoard<{ board: BoardRef }>(b.id); await boards.reload(); nav(boardHref(r.board)); toast("Board duplicated"); }
    catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't copy the board."); }
  };
  const moveUp = () => {
    const prev = order[at - 1];
    if (at < 1 || !prev) return;
    moveBoard(boards.update, b, order[at - 2], prev).catch((e: unknown) => toast(e instanceof ApiErr ? e.message : "Couldn't move the board."));
  };
  // Chat with an agent about this board: an agent on its cards if there is one, with the board attached (SPEC §7 Chat)
  const chatAbout = () => { m.setOpen(false); chat.show(data.agents?.[0]?.id ?? null, { type: "board", id: b.id, label: b.name, code: b.prefix }); };
  const go = (f: () => void) => () => { m.setOpen(false); f(); };
  // the prototype's board menu (boardMenu): items, then a Background sub-panel (Default + the 12 presets, Upload a photo)
  const close = () => { m.setOpen(false); setSub(null); };
  const curBg = b.background?.kind === "preset" ? BACKGROUNDS.find((g) => g.id === b.background?.value) : undefined;
  return (
    <div className="bhead">
      <div className="bhl">
        <span className="bico" style={{ "--bc": colorVar(b.color) } as CSSProperties} aria-hidden="true"><span /></span>
        <h1 className="bh1">
          {editing
            ? <span className="bren"><InlineName value={b.name} label="Board name" onDone={(v) => { setEditing(false); if (v && v !== b.name) void setBoard({ name: v }); }} /></span>
            : data.can.edit ? <button type="button" className="bname" onClick={() => setEditing(true)} title="Rename board" aria-label={`Rename board ${b.name}`}>{b.name}</button> : <span className="bname ro">{b.name}</span>}
          {b.visibility === "private" && <span className="bchip" title="Private board"><PI n="lock" /><span className="sr">Private board</span></span>}
          {b.readOnly && <span className="chip c-n" style={{ marginLeft: 8 }}>Read-only</span>}
          {b.muted && <button type="button" className="bmute" title="Notifications muted for you. Click to unmute." aria-label="Notifications muted for you. Unmute" onClick={mute}><BellOff /></button>}
          {b.archivedAt && <span className="chip c-n" style={{ verticalAlign: 3, marginLeft: 4 }}>Archived</span>}
        </h1>
        <button type="button" className={`btn ghost icon sm hstar${b.starred ? " on" : ""}`} aria-pressed={b.starred} aria-label={b.starred ? "Unstar board" : "Star board"} onClick={star}>{b.starred ? <StarFilled /> : <PI n="star" />}</button>
      </div>
      <div className="bhr">
        <HeaderPeople people={data.people} agents={data.agents ?? []} onOpen={() => setSharing(true)} />
        <WorkingPill board={b} cards={data.cards} agents={data.agents ?? []} />
        <button type="button" className="btn sm" onClick={() => setSharing(true)}><PI n="users" />Share</button>
        <FilterMenu data={data} filt={filt} setFilt={setFilt} />
        <div ref={m.box} style={{ position: "relative" }} onKeyDown={(e) => { if (e.key === "Escape" && sub) { e.preventDefault(); e.stopPropagation(); setSub(null); return; } m.onKeyDown(e); }}>
          <button ref={m.btn} type="button" className="btn ghost icon sm" aria-label="Board menu" aria-haspopup="menu" aria-expanded={m.open} onClick={() => { setSub(null); m.setOpen(!m.open); }}><PI n="dots" /></button>
          {m.open && sub === "bg" && (
            <div className="pop bmenu" role="menu" aria-label="Background" style={{ right: 0, top: "calc(100% + 6px)", width: 300 }}>
              <div className="ttl"><button type="button" className="bk" aria-label="Back" onClick={() => setSub(null)}><PI n="back" /></button>Background<button type="button" className="cl" aria-label="Close" onClick={close}><PI n="x" /></button></div>
              <div className="bgs" role="group" aria-label="Background">
                <button type="button" role="menuitemradio" aria-checked={!b.background} className={!b.background ? "on" : ""} aria-label="Default" title="Default" style={{ "--bc": colorVar(b.color) } as CSSProperties} onClick={() => void setBoard({ background: null })} />
                {BACKGROUNDS.map((g) => { const on = b.background?.kind === "preset" && b.background.value === g.id; return <button key={g.id} type="button" role="menuitemradio" aria-checked={on} className={on ? "on" : ""} aria-label={g.label} title={g.label} style={{ background: `var(--bgp-${g.id})` }} onClick={() => void setBoard({ background: { kind: "preset", value: g.id } })} />; })}
              </div>
              <div className="sep" />
              <button type="button" role="menuitem" className="mi" onClick={() => photo.current?.click()}><PI n="clip" />{b.background?.kind === "image" ? "Change photo" : "Upload a photo"}<span className="mut end small">max 5 MB</span></button>
              {b.background?.kind === "image" && <button type="button" role="menuitem" className="mi" onClick={() => void setBoard({ background: null })}><PI n="x" />Remove photo</button>}
            </div>
          )}
          {m.open && !sub && (
            <div className="pop bmenu" role="menu" aria-label="Board menu" style={{ right: 0, top: "calc(100% + 6px)", width: 260 }}>
              <div className="ttl">Board menu<button type="button" className="cl" aria-label="Close" onClick={close}><PI n="x" /></button></div>
              {data.can.edit && <button type="button" role="menuitem" className="mi" onClick={go(() => setEditOpen(true))}><PI n="edit" />Name, colour and visibility</button>}
              {data.can.edit && <button type="button" role="menuitem" className="mi" onClick={() => setSub("bg")}><span className="bgsw" style={curBg ? { background: `var(--bgp-${curBg.id})` } : { "--bc": colorVar(b.color) } as CSSProperties} aria-hidden="true" />Change background</button>}
              <button type="button" role="menuitem" className="mi" onClick={chatAbout}><PI n="chat" />Chat with an agent about this board</button>
              <button type="button" role="menuitem" className="mi" onClick={go(() => setActivity(true))}><PI n="activity" />Activity</button>
              {/* prototype boardMenu order: …Archived items, Labels, Members and visibility, Linked repository, Agent workflow, Agent memory */}
              <button type="button" role="menuitem" className="mi" onClick={go(() => setArchivedOpen(true))}><PI n="archive" />Archived items<span className="mut end small">{archN ?? ""}</span></button>
              {data.can.edit && <button type="button" role="menuitem" className="mi" onClick={go(() => setLabelsOpen(true))}><PI n="tagi" />Labels</button>}
              <button type="button" role="menuitem" className="mi" onClick={go(() => setSharing(true))}><PI n="users" />Members and visibility</button>
              {data.can.edit && staff && <button type="button" role="menuitem" className="mi" onClick={go(() => setRepoOpen(true))}><PI n="github" />Linked repository<span className="mut end small mono ell bmrepo" title={b.repo ?? undefined}>{b.repo ? b.repo.split("/").pop() : "None"}</span></button>}
              {data.can.edit && staff && <button type="button" role="menuitem" className="mi" onClick={go(() => setFlowOpen(true))}><Sv d={SV_FLOW} />Agent workflow{(() => { const wf = effectiveWorkflow(b.workflow, lists0), p = workflowProblem(wf, lists0); return <span className={p ? "end small needfix" : "mut end small"} title={p ?? undefined}>{p ? "Needs fixing" : wf.on ? "On" : "Off"}{p && <span className="sr"> ({p})</span>}</span>; })()}</button>}
              {!guest && <button type="button" role="menuitem" className="mi" onClick={go(() => nav(`${wsBase()}/agents/memory?show=${b.id}`))}><PI n="memory" />Agent memory<span className="mut end small">{memN ?? ""}</span></button>}
              <div className="sep" />
              <button type="button" role="menuitem" className="mi" onClick={star}>{b.starred ? <StarFilled /> : <PI n="star" />}{b.starred ? "Unstar board" : "Star board"}</button>
              <button type="button" role="menuitem" className="mi" onClick={mute}>{b.muted ? <BellOn /> : <BellOff size={15} />}{b.muted ? "Unmute notifications" : "Mute notifications"}<span className="mut end small">Only you</span></button>
              {data.can.edit && <button type="button" role="menuitem" className="mi" onClick={() => void copy()}><PI n="copy" />Copy board</button>}
              {data.can.moveWorkspace && <button type="button" role="menuitem" className="mi" onClick={go(() => setMoveOpen(true))}><PI n="arrow" />Move to another workspace…</button>}
              {data.can.edit && <button type="button" role="menuitem" className="mi" disabled={at < 1} onClick={go(moveUp)}><PI n="sort" />Move up in board list</button>}
              {data.can.edit && !b.archivedAt && <button type="button" role="menuitem" className="mi" onClick={() => void archive()}><PI n="archive" />Archive board</button>}
              {data.can.delete && (<><div className="sep" /><button type="button" role="menuitem" className="mi danger" onClick={go(() => setConfirmDel(true))}><PI n="trash" />Delete board</button></>)}
            </div>
          )}
        </div>
      </div>
      <input ref={photo} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void upPhoto(f); }} />
      {activity && <ActivityDrawer boardId={b.id} people={data.people} agents={data.agents} onClose={() => setActivity(false)} onOpenCard={(cid) => { setActivity(false); openCardId(cid); }} />}
      <ShareDialog data={data} open={sharing} onClose={() => setSharing(false)} onVisibility={async (v) => { await setBoard({ visibility: v }); }} />
      <ArchivedItems data={data} open={archivedOpen} onClose={() => setArchivedOpen(false)}
        onRestoreList={(l) => setData((d) => d && ({ ...d, lists: [...d.lists.filter((x) => x.id !== l.id), l].sort(byPos) }))}
        onRestoreCard={(k) => setData((d) => d && ({ ...d, cards: [...d.cards.filter((x) => x.id !== k.id), k] }))} />
      {moveOpen && <MoveWorkspaceDialog boardId={b.id} onClose={() => setMoveOpen(false)} onMoved={moved} />}
      {editOpen && <EditBoardDialog board={b} canShare={data.can.share} onClose={() => setEditOpen(false)} onSave={async (p) => {
        if (p.prefix === undefined) { setEditOpen(false); void setBoard(p); return null; }
        // a new prefix waits for the server: one another board uses comes back on the field (409 prefix_taken)
        try { await saveBoard(b.id, p); } catch (e) { if (e instanceof ApiErr && e.field === "prefix") return e.message; toast(e instanceof ApiErr ? e.message : "Couldn't save the board."); return null; }
        setEditOpen(false); boards.update(b.id, p); reload();
        nav(`${boardHref({ ...b, ...p })}${loc.search}`, { replace: true });
        return null;
      }} />}
      {labelsOpen && <LabelsDialog data={data} update={(fn) => setData((d) => d && fn(d))} reload={reload} onClose={() => setLabelsOpen(false)} />}
      {flowOpen && <WorkflowDialog board={b} lists={lists0} onClose={() => setFlowOpen(false)} onSaved={(workflow) => { setFlowOpen(false); setData((d) => d && ({ ...d, board: { ...d.board, workflow } })); toast(workflow?.on === false ? "Agent workflow is off." : "Saved the agent workflow."); }} />}
      {repoOpen && <RepoDialog board={b} ws={boards.ws.id} onClose={() => setRepoOpen(false)} onSaved={(repo) => { setRepoOpen(false); setData((d) => d && ({ ...d, board: { ...d.board, repo } })); toast(repo ? `${b.name} is linked to ${repo}` : `${b.repo ?? "The repository"} unlinked. Sessions there no longer show on ${b.name}.`); }} />}
      {/* prototype board.js delBoard: the shared alert confirm */}
      <ConfirmDialog open={confirmDel} onCancel={() => setConfirmDel(false)} title={`Delete “${b.name}”?`} okLabel="Delete board" onOk={() => void remove()}
        body={`This deletes the board, its ${data.cards.length} ${data.cards.length === 1 ? "card" : "cards"}, their decisions and the board channel.`} />
    </div>
  );
}

// an agent's rounded square (its picture, else its initials); people use Avatar
function AgentAv({ a, size, working }: { a: { initials: string; picture?: string | null }; size: number; working?: boolean }) {
  return a.picture
    ? <span className={`av agent${working ? " wk" : ""}`} style={{ width: size, height: size }} aria-hidden="true"><img className="agpic" src={a.picture} alt="" /></span>
    : <span className={`av agent${working ? " wk" : ""}`} style={{ width: size, height: size }} aria-hidden="true">{a.initials}</span>;
}

// SPEC §10 "Board header people": up to 3 avatars (people first, then agents, 26 px, no status dots), then "+N"; the
// tooltip lists everyone and a click opens Share
function HeaderPeople({ people, agents, onOpen }: { people: BoardData["people"]; agents: BoardAgent[]; onOpen: () => void }) {
  const all = [...people.map((p) => ({ key: `p:${p.id}`, name: p.name, el: <Avatar u={p} size={26} /> })), ...agents.map((a) => ({ key: `a:${a.id}`, name: a.name, el: <AgentAv a={a} size={26} /> }))];
  if (!all.length) return null;
  const more = all.length - 3;
  return (
    <button type="button" className="hpeople bstack" title={all.map((x) => x.name).join(", ")} aria-label={`${all.length} ${all.length === 1 ? "member" : "members"} — share board`} onClick={onOpen}>
      {all.slice(0, 3).map((x) => <span key={x.key} className="hpav">{x.el}</span>)}
      {more > 0 && <span className="hpav"><span className="av avmore" style={{ width: 26, height: 26 }} aria-hidden="true">+{more}</span></span>}
    </button>
  );
}

function InlineName({ value, label, onDone, className }: { value: string; label: string; onDone: (v: string | null) => void; className?: string }) {
  const [v, setV] = useState(value);
  const done = useRef(false);
  const finish = (x: string | null) => { if (done.current) return; done.current = true; onDone(x); };
  return <input className={`in ${className ?? ""}`} aria-label={label} autoFocus value={v} maxLength={80} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()}
    onBlur={() => finish(v.trim() || null)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); finish(v.trim() || null); } if (e.key === "Escape") { e.preventDefault(); finish(null); } }} />;
}

/* ---------- lists and cards with drag and drop ---------- */
function Lists({ data, setData, mutate, reload }: { data: BoardData; setData: SetData; mutate: Mutate; reload: () => void }) {
  const toast = useToast();
  const [active, setActive] = useState<string | null>(null);
  const start = useRef<BoardData | null>(null);
  const sensors = useDragSensors(6, sortableKeyboardCoordinates);
  const lists = [...data.lists].sort(byPos);
  const cardsIn = (d: BoardData, listId: string) => d.cards.filter((k) => k.listId === listId).sort(byPos);

  const colsRef = useRef<HTMLDivElement>(null);
  const seen = useRef<Seen | null>(null);
  const boardId = data.board.id, cardIds = data.cards.map((k) => k.id).join(",");
  useEffect(() => { seen.current = seenOf(boardId, cardIds ? cardIds.split(",") : []); }, [boardId, cardIds]);
  const fresh = useCallback((id: string) => isFreshCard(seen.current, boardId, id), [boardId]);
  const onStart = (e: DragStartEvent) => { start.current = data; setActive(String(e.active.id)); if (isListId(e.active.id)) beginListDrag(colsRef.current); };
  // a card crossing into another list moves there now, so the list makes room for it
  const onOver = (e: DragOverEvent) => {
    const a = String(e.active.id), o = e.over ? String(e.over.id) : null;
    if (!a.startsWith("c:") || !o) return;
    const card = data.cards.find((k) => k.id === raw(a));
    if (!card) return;
    const overCard = o.startsWith("c:") ? data.cards.find((k) => k.id === raw(o)) : undefined;
    const target = overCard ? overCard.listId : raw(o);
    if (target === card.listId || !data.lists.some((l) => l.id === target)) return;
    const there = cardsIn(data, target);
    const i = overCard ? there.findIndex((k) => k.id === overCard.id) : there.length;
    const position = provisionalKey(there[i - 1]?.position ?? null, there[i]?.position ?? null); // shown only; the drop saves it
    setData({ ...data, cards: data.cards.map((k) => (k.id === card.id ? { ...k, listId: target, position } : k)) });
  };
  const onEnd = (e: DragEndEvent) => {
    setActive(null); endListDrag();
    const snap = start.current; start.current = null;
    const a = String(e.active.id), o = e.over ? String(e.over.id) : null;
    if (!snap) return;
    if (!o) { setData(snap); return; }
    if (isListId(a)) {
      const t = listTarget(o, (id) => data.cards.find((k) => k.id === id)?.listId, lists.map((l) => l.id));
      if (!t || t === raw(a)) return;
      moveListTo(raw(a), lists.findIndex((l) => l.id === t), snap);
      return;
    }
    const card = data.cards.find((k) => k.id === raw(a));
    if (!card) return;
    const here = cardsIn(data, card.listId);
    let order = here, at = here.findIndex((k) => k.id === card.id);
    if (o.startsWith("c:") && o !== a) {
      const to = here.findIndex((k) => k.id === raw(o));
      if (at >= 0 && to >= 0 && to !== at) { order = arrayMove(here, at, to); at = to; }
    }
    const before = snap.cards.find((k) => k.id === card.id);
    if (at < 0 || (before && before.listId === card.listId && order === here)) return; // put back where it was
    void moveCard(mutate, setData, card, card.listId, order[at - 1], order[at + 1], snap, `move ${card.ref}`);
  };

  // drag, or List menu › Move list (left, right): the list takes index `to`. The menu path gets an Undo toast that puts
  // the list back where it was (as the prototype's colShift; a drag shows none, like cards)
  const moveListTo = (id: string, to: number, snap: BoardData = data, undo = false) => {
    const from = lists.findIndex((l) => l.id === id), t = moveIndex(lists.length, from, to);
    if (t === null) return;
    const moved = arrayMove(lists, from, t);
    const was = lists[from]!;
    void moveList(mutate, setData, id, moved[t - 1], moved[t + 1], snap, `move “${was.name}”`);
    if (undo) toast(undoCopy.listMoved(was.name, t < from ? "left" : "right"), { label: "Undo", run: () => {
      void moveList(mutate, setData, id, lists[from - 1], lists[from + 1]);
    } });
  };
  const addList = async (name: string) => {
    try {
      const r = await createList<{ list: List }>(data.board.id, { name });
      setData((d) => d && { ...d, lists: [...d.lists, r.list] });
    } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't add the list."); }
  };

  const activeCard = active?.startsWith("c:") ? data.cards.find((k) => k.id === raw(active)) : undefined;
  const activeList = active && isListId(active) ? lists.find((l) => l.id === raw(active)) : undefined;
  return (
    <DndContext sensors={sensors} collisionDetection={boardCollision} autoScroll={EDGE_SCROLL()} onDragStart={onStart} onDragOver={onOver} onDragEnd={onEnd} onDragCancel={() => { setActive(null); endListDrag(); if (start.current) setData(start.current); start.current = null; }}
      accessibility={{ screenReaderInstructions: { draggable: "To pick up a list, press Space or Enter on its name. Use the arrow keys to move it, Space or Enter to drop it, Escape to cancel. On a card, Enter opens it and the comma and period keys move it to the previous or next list." } }}>
      <FreshCtx.Provider value={fresh}>
      <div className={`cols${data.board.archivedAt ? " barch" : ""}`} ref={colsRef} role="list" aria-label="Lists">
        <SortableContext items={lists.map((l) => L(l.id))} strategy={horizontalListSortingStrategy} disabled={!data.can.edit}>
          {lists.map((l, i) => <ListColumn key={l.id} list={l} cards={cardsIn(data, l.id)} data={data} setData={setData} mutate={mutate} reload={reload} index={i} count={lists.length} onMove={(to) => moveListTo(l.id, to, data, true)} />)}
        </SortableContext>
        {data.can.edit && <AddList onAdd={addList} empty={lists.length === 0} />}
      </div>
      </FreshCtx.Provider>
      {/* as in the prototype: what you drag is a lifted copy that follows the pointer and lands on the gap in 180 ms */}
      <DragOverlay dropAnimation={LAND}>
        {activeCard ? <CardFace card={activeCard} data={data} overlay /> : activeList ? <ListGhost list={activeList} cards={cardsIn(data, activeList.id)} data={data} /> : null}
      </DragOverlay>
    </DndContext>
  );
}

// the lifted copy of a list while it is dragged (the prototype's .colm.dragghost): header and cards, no controls
function ListGhost({ list, cards, data }: { list: List; cards: Card[]; data: BoardData }) {
  return (
    <section className="colm lghost" aria-hidden="true">
      <div className="colh"><h2 className="n">{list.name}<span className="c">{cards.length}{list.wipLimit != null ? `/${list.wipLimit}` : ""}</span></h2></div>
      <div className="clist">{cards.map((k) => <div key={k.id} data-card=""><CardFace card={k} data={data} /></div>)}</div>
    </section>
  );
}

// siblings slide out of the way with the prototype's flip() timing
const SLIDE = { duration: 200, easing: "cubic-bezier(.2,.7,.3,1)" };
// the drop, as the prototype's .dragghost.land: the copy slides onto the gap in 180 ms and straightens (no tilt) on the
// way; the gap stays visible until it lands
const LAND: DropAnimation = { duration: 180, easing: "cubic-bezier(.2,.7,.3,1)", sideEffects: ({ dragOverlay }) => { dragOverlay.node.classList.add("landing"); } };
// auto-scroll as the prototype's tick(): only near the edge (70 px of the board, 40 px of a list), about 14 px a frame
const EDGE_SCROLL = () => ({ threshold: { x: Math.min(0.2, 70 / Math.max(window.innerWidth, 350)), y: 0.07 }, acceleration: 14, interval: 16 });

function ListColumn({ list, cards, data, setData, mutate, reload, index, count, onMove }: { list: List; cards: Card[]; data: BoardData; setData: SetData; mutate: Mutate; reload: () => void; index: number; count: number; onMove: (to: number) => void }) {
  const s = useSortable({ id: L(list.id), data: { type: "list" }, transition: SLIDE });
  // Trello-style grab: the whole header starts a list drag with the mouse or a touch; the keyboard pick-up stays on the
  // list name (the focusable element), so the menu button inside the header isn't nested in a button role
  const { onKeyDown: keyPick, ...grab } = (s.listeners ?? {}) as Record<string, (e: unknown) => void>;
  // 1.2.2: the whole list grabs (header, empty space, footer), not only the 30 px header; presses on cards, buttons,
  // fields and menus keep their own behaviour
  const grabList = Object.fromEntries(Object.entries(grab).map(([k, fn]) => [k, (e: unknown) => { if (!grabBlocked((e as { target: EventTarget | null }).target)) fn(e); }]));
  // a drag that starts on the name ends with a click on it: that click must not open rename
  const dragged = useRef(false);
  useEffect(() => { if (s.isDragging) dragged.current = true; }, [s.isDragging]);
  const drop = useDroppable({ id: list.id });
  const toast = useToast();
  const m = useMenu();
  const [renaming, setRenaming] = useState(false);
  const [adding, setAdding] = useState(false);
  // search's "New card" opens the board with { compose: true } in the router state: the first list opens its composer
  const loc = useLocation(), nav = useNavigate();
  useEffect(() => {
    if (index !== 0 || !data.can.edit || !(loc.state as { compose?: boolean } | null)?.compose) return;
    setAdding(true);
    nav(`${loc.pathname}${loc.search}`, { replace: true, state: null });
  }, [loc.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState("");
  const [deleting, setDeleting] = useState(false);
  const over = list.wipLimit != null && cards.length > list.wipLimit;
  const setList = (p: Partial<List>, body: Record<string, unknown> = p) => mutate((d) => ({ ...d, lists: d.lists.map((l) => (l.id === list.id ? { ...l, ...p } : l)) }), () => updateList(list.id, body));
  const [sub, setSub] = useState<"moveall" | null>(null);
  useEffect(() => { if (!m.open) setSub(null); }, [m.open]);
  useEffect(() => { if (sub) m.box.current?.querySelector<HTMLElement>(".pop .mi")?.focus({ preventScroll: true }); }, [sub, m.box]);
  // archive with Undo (SPEC §14): Undo unarchives it
  const archive = () => {
    m.setOpen(false);
    void mutate((d) => ({ ...d, lists: d.lists.filter((l) => l.id !== list.id) }), () => updateList(list.id, { archived: true }).then(() => {
      toast(undoCopy.listArchived(list.name), { label: "Undo", run: () => { void updateList(list.id, { archived: false }).then(reload, () => toast("Couldn't undo.")); } });
    }));
  };
  // List menu › Move all cards in this list: to the end of another list on this board; Undo puts each card back
  const moveAll = async (to: List) => {
    m.setOpen(false);
    try {
      const r = await moveListCards<{ cards: { id: string; listId: string; position: string; from: { listId: string; position: string } }[] }>(list.id, { toListId: to.id });
      const at = new Map(r.cards.map((k) => [k.id, k]));
      setData((d) => d && { ...d, cards: d.cards.map((k) => { const x = at.get(k.id); return x ? { ...k, listId: x.listId, position: x.position } : k; }) });
      const n = r.cards.length;
      toast(n ? undoCopy.cardsMoved(n, to.name) : "No cards to move", n ? { label: "Undo", run: () => { void orderListCards(list.id, { cardIds: r.cards.map((k) => k.id) }).then(reload, () => { toast("Couldn't undo."); reload(); }); } } : undefined);
    } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't move the cards."); }
  };
  // List menu › Archive all cards in this list, with Undo (SPEC §7 List menu, §14)
  const archiveAll = async () => {
    m.setOpen(false);
    try {
      const r = await archiveListCards<{ cardIds: string[] }>(list.id);
      const gone = new Set(r.cardIds);
      setData((d) => d && { ...d, cards: d.cards.filter((k) => !gone.has(k.id)) });
      const n = r.cardIds.length;
      toast(n ? undoCopy.cardsArchived(n, list.name) : "No cards to archive", n ? { label: "Undo", run: () => { void restoreListCards(list.id, { cardIds: r.cardIds }).then(reload, () => toast("Couldn't undo.")); } } : undefined);
    } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't archive the cards."); }
  };
  const copy = async () => {
    m.setOpen(false);
    try {
      await copyList(list.id);
      reload(); // the copies' numbers and badges come from the server
      toast("List copied");
    } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't copy the list."); }
  };
  const sort = async (by: "due" | "priority" | "created" | "title") => {
    m.setOpen(false);
    const prev = [...cards].sort(byPos).map((k) => ({ id: k.id, position: k.position }));
    try {
      const r = await sortList<{ cards: { id: string; position: string }[] }>(list.id, { by });
      const at = new Map(r.cards.map((k) => [k.id, k.position]));
      setData((d) => d && { ...d, cards: d.cards.map((k) => (at.has(k.id) ? { ...k, position: at.get(k.id) as string } : k)) });
      toast(undoCopy.listSorted(list.name), { label: "Undo", run: () => {
        const back = new Map(prev.map((k) => [k.id, k.position]));
        setData((d) => d && { ...d, cards: d.cards.map((k) => (back.has(k.id) ? { ...k, position: back.get(k.id) as string } : k)) });
        void orderListCards<{ cards: Placed[] }>(list.id, { cardIds: prev.map((k) => k.id) }).then((r) => setData((d) => d && { ...d, cards: withKeys(d.cards, r.cards) }), () => { toast("Couldn't undo."); reload(); });
      } });
    } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't sort the list."); }
  };
  const remove = async (moveTo: string | null) => {
    setDeleting(false);
    const others = data.lists.filter((l) => l.id !== list.id);
    try {
      await mutate((d) => ({ ...d, lists: d.lists.filter((l) => l.id !== list.id), cards: moveTo ? d.cards.map((k) => (k.listId === list.id ? { ...k, listId: moveTo } : k)) : d.cards.filter((k) => k.listId !== list.id) }), () => deleteList(list.id, { moveTo }));
      const n = data.cards.filter((k) => k.listId === list.id && !k.archivedAt).length;
      const msg = !n ? undoCopy.listDeleted(list.name) : moveTo ? undoCopy.listDeletedMoved(n, others.find((l) => l.id === moveTo)?.name ?? "another list") : undoCopy.listDeletedArchived(n);
      if (others.length < data.lists.length) toast(msg, { label: "Undo", run: () => void restoreList(list.id).then(reload, () => toast("Couldn't undo.")) });
    } catch { /* mutate already said why */ }
  };
  const addCard = async (title: string) => {
    const position = provisionalKey([...cards].sort(byPos).at(-1)?.position ?? null, null);
    const temp: Card = { id: `tmp-${Date.now()}`, ref: "", number: 0, boardId: data.board.id, listId: list.id, title, description: "", ownerId: null, dueDate: null, priority: "none", done: false, position, archivedAt: null, labelIds: [] };
    setData((d) => d && { ...d, cards: [...d.cards, temp] });
    try {
      const r = await createCard<{ card: Card }>(list.id, { title });
      setData((d) => d && { ...d, cards: d.cards.map((k) => (k.id === temp.id ? r.card : k)) });
    } catch (e) { setData((d) => d && { ...d, cards: d.cards.filter((k) => k.id !== temp.id) }); toast(e instanceof ApiErr ? e.message : "Couldn't add the card."); }
  };
  return (
    <section ref={s.setNodeRef} role="listitem" aria-label={list.name} data-list={list.id} className={`colm${over ? " wipx" : ""}${s.isDragging ? " ph" : ""}${data.can.edit && !renaming ? " grabs" : ""}`} style={{ transform: CSS.Translate.toString(s.transform), transition: s.transition }} {...(data.can.edit && !renaming ? grabList : {})}>
      <div className="colh">
        {renaming
          ? <InlineName value={list.name} label="List name" onDone={(v) => { setRenaming(false); if (v && v !== list.name) void setList({ name: v }); }} />
          : (<>
            <h2 className="n" {...(data.can.edit ? { ...s.attributes, onKeyDown: keyPick, "aria-roledescription": "draggable list", "aria-label": `List ${list.name}` } : {})}
              title={data.can.edit ? "Click to rename, drag to move" : undefined} onPointerDown={() => { dragged.current = false; }} onClick={() => { if (dragged.current) { dragged.current = false; return; } if (data.can.edit) setRenaming(true); }}>{list.name}</h2>
            <span className={`c${over ? " x" : ""}`} title={list.wipLimit != null ? `WIP limit ${list.wipLimit}` : undefined}>{cards.length}{list.wipLimit != null ? `/${list.wipLimit}` : ""}</span>
          </>)}
        {/* a read-only board (Free plan over its limit) has no list menu: every item there writes (prototype .main.ro) */}
        {!data.board.readOnly && !data.board.archivedAt && <div ref={m.box} style={{ position: "relative" }} onKeyDown={m.onKeyDown}>
          <button ref={m.btn} type="button" className="addc colmenu" onPointerDown={(e) => e.stopPropagation()} aria-label={`List actions for ${list.name}`} aria-haspopup="menu" aria-expanded={m.open} onClick={() => m.setOpen(!m.open)}><PI n="dots" /></button>
          {m.open && sub === "moveall" && (
            <div className="pop" role="menu" aria-label="Move all cards to" style={{ right: -6, top: "calc(100% + 6px)", width: 250 }}>
              <div className="ttl"><button type="button" className="bk" aria-label="Back" onClick={() => setSub(null)}><PI n="back" /></button>Move all cards to…<button type="button" className="cl" aria-label="Close" onClick={() => m.setOpen(false)}><PI n="x" /></button></div>
              {[...data.lists].sort(byPos).filter((l) => l.id !== list.id).map((l) => <button key={l.id} type="button" role="menuitem" className="mi" onClick={() => void moveAll(l)}>{l.name}</button>)}
            </div>
          )}
          {m.open && !sub && (
            <div className="pop" role="menu" aria-label="List actions" style={{ right: -6, top: "calc(100% + 6px)", width: 250 }}>
              <div className="ttl">List actions<button type="button" className="cl" aria-label="Close" onClick={() => m.setOpen(false)}><PI n="x" /></button></div>
              <button type="button" role="menuitem" className="mi" onClick={() => { m.setOpen(false); setAdding(true); }}><PI n="plus" />Add card<kbd className="end">N</kbd></button>
              {data.can.edit && (<>
                <button type="button" role="menuitem" className="mi" onClick={() => { m.setOpen(false); setRenaming(true); }}><PI n="edit" />Rename</button>
                <button type="button" role="menuitem" className="mi" onClick={() => void copy()}><PI n="copy" />Copy list</button>
                {/* shown at the ends too, disabled there */}
                <button type="button" role="menuitem" className="mi" disabled={index === 0} aria-disabled={index === 0 || undefined} onClick={() => { m.setOpen(false); onMove(index - 1); }}><Sv d={SV_LEFT} />Move list left</button>
                <button type="button" role="menuitem" className="mi" disabled={index >= count - 1} aria-disabled={index >= count - 1 || undefined} onClick={() => { m.setOpen(false); onMove(index + 1); }}><PI n="arrow" />Move list right</button>
              </>)}
              {cards.length > 0 && data.lists.length > 1 && <button type="button" role="menuitem" className="mi" onClick={() => setSub("moveall")}><PI n="arrow" />Move all cards in this list</button>}
              {cards.length > 1 && (<>
                <button type="button" role="menuitem" className="mi" onClick={() => void sort("due")}><PI n="clock" />Sort by due date</button>
                <button type="button" role="menuitem" className="mi" onClick={() => void sort("priority")}><PI n="flag" />Sort by priority</button>
                <button type="button" role="menuitem" className="mi" onClick={() => void sort("created")}><PI n="sort" />Sort by newest</button>
                <button type="button" role="menuitem" className="mi" onClick={() => void sort("title")}><PI n="sort" />Sort by title</button>
              </>)}
              {data.can.edit && (<>
                <label className="mi" style={{ cursor: "default" }}><PI n="cols" />WIP limit<WipInput key={list.wipLimit ?? "none"} value={list.wipLimit} onSave={(n) => { if (n !== list.wipLimit) void setList({ wipLimit: n }); }} /></label>
                <div className="sep" />
                {cards.length > 0 && <button type="button" role="menuitem" className="mi" onClick={() => void archiveAll()}><PI n="archive" />Archive all cards in this list</button>}
                <button type="button" role="menuitem" className="mi" onClick={archive}><PI n="archive" />Archive list</button>
                <button type="button" role="menuitem" className="mi danger" onClick={() => { m.setOpen(false); if (data.lists.length < 2) toast("A board needs at least one list"); else setDeleting(true); }}><PI n="trash" />Delete list</button>
              </>)}
            </div>
          )}
        </div>}
      </div>
      <div ref={drop.setNodeRef} className="clist cards pscroll">
        <SortableContext items={cards.map((k) => K(k.id))} strategy={verticalListSortingStrategy}>
          {cards.map((k) => <SortableCard key={k.id} card={k} data={data} mutate={mutate} />)}
        </SortableContext>
      </div>
      {data.board.readOnly || data.board.archivedAt ? null : adding
        ? <Composer draft={draft} setDraft={setDraft} onAdd={(t) => { void addCard(t); }} onClose={() => setAdding(false)} />
        : <div className="colfoot"><button type="button" className="addc addcard" onClick={() => setAdding(true)}>+ Add a card</button></div>}
      {deleting && <DeleteListDialog list={list} cards={data.cards.filter((k) => k.listId === list.id && !k.archivedAt)} decisions={data.decisions ?? []} others={data.lists.filter((l) => l.id !== list.id).sort(byPos)} onClose={() => setDeleting(false)} onDelete={(to) => void remove(to)} />}
    </section>
  );
}

// Add a card: Enter adds and keeps the composer open; a click outside closes it and keeps the draft (SPEC Board details)
function Composer({ draft, setDraft, onAdd, onClose }: { draft: string; setDraft: (s: string) => void; onAdd: (t: string) => void; onClose: () => void }) {
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [onClose]);
  const add = () => { const t = draft.trim(); if (t) { onAdd(t); setDraft(""); } };
  return (
    <form ref={box} className="addform colfoot" onSubmit={(e) => { e.preventDefault(); add(); }}>
      <textarea className="in" aria-label="Card title" placeholder="Enter a title — Enter to add, Esc to stop" autoFocus rows={2} maxLength={500} value={draft} onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); add(); } if (e.key === "Escape") { e.preventDefault(); onClose(); } }} />
      <div className="row"><button type="submit" className="btn pri sm">Add card</button><button type="button" className="btn ghost icon sm" aria-label="Cancel" onClick={() => { setDraft(""); onClose(); }}><PI n="x" /></button></div>
    </form>
  );
}

// prototype: a pale column holding one plain input, "+ Add another list"; Enter adds and keeps it ready for the next
function AddList({ onAdd, empty }: { onAdd: (name: string) => Promise<void>; empty: boolean }) {
  const [v, setV] = useState("");
  return (
    <form className="colm addl" onSubmit={(e) => { e.preventDefault(); const n = v.trim(); if (n) { void onAdd(n); setV(""); } }}>
      <input className="in plain" aria-label="New list name" placeholder="+ Add another list" autoFocus={empty} maxLength={80} value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setV(""); (e.target as HTMLInputElement).blur(); } }} />
    </form>
  );
}

// Delete list: an empty list gets a plain confirm; one with cards asks what happens to them: move them to
// another list (default) or archive them (their open decisions go with them). Undo puts both back.
function DeleteListDialog({ list, cards, decisions, others, onClose, onDelete }: { list: List; cards: Card[]; decisions: { cardId: string | null }[]; others: List[]; onClose: () => void; onDelete: (moveTo: string | null) => void }) {
  const [mode, setMode] = useState<"move" | "archive">("move");
  const [to, setTo] = useState(others[0]?.id ?? "");
  const n = cards.length, cs = `${n} card${n === 1 ? "" : "s"}`;
  const withDec = cards.filter((k) => decisions.some((x) => x.cardId === k.id)).length;
  return (
    // prototype board.js: an empty list is the plain alert confirm; one with cards is delColModal, the same box with the choice
    <ConfirmDialog open onCancel={onClose} title={`Delete “${list.name}”?`} onOk={() => onDelete(n && mode === "move" ? to || null : null)}
      okLabel={!n ? "Delete list" : mode === "move" ? `Move ${cs} and delete` : `Archive ${cs} and delete`}
      body={!n ? "The list is empty." : `It has ${cs}${withDec ? `, ${withDec} with open decisions` : ""}. What should happen to them?`}>
      {!!n && (
        <div role="radiogroup" aria-label="What happens to its cards" className="stack">
          <label className={`radrow${mode === "move" ? " on" : ""}`}><input type="radio" name="dlmode" checked={mode === "move"} onChange={() => setMode("move")} />
            <span className="grow stack"><b>Move them to another list</b><Select small label="Move to list" value={to} onChange={(v) => { setTo(v); setMode("move"); }} options={others.map((l) => ({ value: l.id, label: l.name }))} /></span></label>
          <label className={`radrow${mode === "archive" ? " on" : ""}`}><input type="radio" name="dlmode" checked={mode === "archive"} onChange={() => setMode("archive")} />
            <span className="grow stack"><b>Archive them</b><span className="small muted">You can restore them from Archived items. Their open decisions are archived too.</span></span></label>
        </div>
      )}
    </ConfirmDialog>
  );
}

// List actions › WIP limit (prototype colMenu): an inline number field, "none" when empty; saved on Enter or leaving it.
// Empty or 0 clears the limit; the server keeps it to 1-999.
// A click outside closes the menu before the field blurs, so an edit not yet saved is saved when the field goes away.
function WipInput({ value, onSave }: { value: number | null; onSave: (n: number | null) => void }) {
  const [v, setV] = useState(value != null ? String(value) : "");
  const pending = useRef<string | null>(null);
  const save = () => { const t = pending.current; if (t === null) return; pending.current = null; const n = Math.trunc(Number(t)); onSave(t.trim() === "" || !Number.isFinite(n) || n <= 0 ? null : Math.min(n, 999)); };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => () => saveRef.current(), []);
  return <input className="in sm end" type="number" min={0} max={999} value={v} placeholder="none" aria-label="WIP limit" style={{ width: 72 }}
    onChange={(e) => { setV(e.target.value); pending.current = e.target.value; }} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} />;
}

/* ---------- cards ---------- */
function SortableCard({ card, data, mutate }: { card: Card; data: BoardData; mutate: Mutate }) {
  const s = useSortable({ id: K(card.id), disabled: card.id.startsWith("tmp-") || !!data.board.readOnly || !!data.board.archivedAt, transition: SLIDE });
  const open = useContext(OpenCard);
  const quick = useContext(QuickCtx);
  const fc = useContext(FiltCtx);
  const isFresh = useContext(FreshCtx);
  const [enter] = useState(() => isFresh(card.id));
  const setCard = (p: Partial<Card>) => mutate((d) => ({ ...d, cards: d.cards.map((k) => (k.id === card.id ? { ...k, ...p } : k)) }), () => updateCard(card.id, p));
  return (
    <div ref={s.setNodeRef} data-card="" style={{ transform: CSS.Translate.toString(s.transform), transition: s.transition }} className={`${s.isDragging ? "ghosted" : ""}${shown(card, fc) ? "" : " fhide"}`}>
      <CardFace card={card} data={data} enter={enter} tip={fc.tipCard === card.id} handle={{ ...s.attributes, ...s.listeners }} onOpen={() => open(card)} onEdit={data.board.readOnly || data.board.archivedAt ? undefined : (el) => quick(card, el)} onDone={() => void setCard({ done: !card.done })} />
    </div>
  );
}

// the board's session pill and popover (prototype board.js boardWorking/bworkPop, board.css .bwork): the busiest
// status's dot and "<agent> is working here" / "N agent sessions here" (phones show the counts instead); the popover
// lists each open session: the agent's avatar, "<agent> · <project>", "Working on <card>" or "No card yet", its status
// line and Message
function WorkingPill({ board, cards, agents }: { board: { name: string; repo?: string | null }; cards: Card[]; agents: BoardAgent[] }) {
  const pres = useContext(PresCtx), chat = useChat(), fc = useContext(FiltCtx), open1 = useContext(OpenCard);
  const [open, setOpen] = useState(false);
  const ss = pres.sessions;
  if (!ss.length) return null;
  const pt = pillText(ss);
  const repo = board.repo ?? null;
  return (
    <span className="rel" style={{ position: "relative", display: "inline-flex" }} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <button type="button" className="bwork" aria-expanded={open} onClick={() => setOpen(!open)}><StDot st={pt.top} /><span className="ell bwl">{pt.label}</span><span className="bws">{pt.counts}</span></button>
      {!fc.tipCard && !open && <TipBubble k="sess" text="Agent sessions working in this board’s repository show here. Click to message one." />}
      {open && <div className="pop bwpop" role="dialog" aria-label={`Agent sessions on ${board.name}`} style={{ left: 0, top: "calc(100% + 6px)" }}>
        <div className="bwhead"><b className="t2">Agent sessions on {board.name}</b><span className="t1 muted">{ss.length} {ss.length === 1 ? "session" : "sessions"}{repo ? <> · <span className="mono">{repo}</span></> : null}</span></div>
        {ss.map((x) => {
          const ref = (x.task ?? "").match(/^[A-Z][A-Z0-9]*-\d+/)?.[0] ?? null, k = ref ? cards.find((c) => c.ref === ref) : undefined;
          const ag = agents.find((a) => a.id === x.agentId);
          return (
            <div key={x.id} className="bwrow">
              <AgentAv a={{ initials: ag?.initials ?? x.agent.slice(0, 2).toUpperCase(), picture: ag?.picture ?? null }} size={30} />
              <div className="grow" style={{ minWidth: 0 }}>
                <b className="t2 ell" style={{ display: "block" }}>{x.agent} · {sessProject(board.name, x.repo)}</b>
                <span className="t1 ell" style={{ display: "block" }}>{ref ? <>Working on {k ? <button type="button" className="ctxlink mono" onClick={() => { setOpen(false); open1(k); }}>{ref}</button> : <span className="mono">{ref}</span>}</> : "No card yet"}</span>
                <span className="t1" style={{ display: "block" }}><StLine st={statusOf(x)} hint /></span>
              </div>
              <button type="button" className="btn sm" aria-label={`Message this session of ${x.agent}`} onClick={() => { setOpen(false); chat.show(x.agentId, undefined, x.id); }}><Icon n="chat" size={14} />Message</button>
            </div>
          );
        })}
      </div>}
    </span>
  );
}

// menu icons the prototype draws inline with its sv(path, 15) rather than from its icon set
const SV_FLOW = "M4 6h6M4 12h10M4 18h6M14 6l3 3-3 3"; // board menu › Agent workflow
const SV_LEFT = "M19 12H5M11 6l-6 6 6 6"; // list menu › Move list left
function Sv({ d, size = 15 }: { d: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

// "Working" on the card face (SPEC "Agent working status"): the text carries the meaning, the dot only decorates.
// 1.5.3: from the same session holds as the card's "Being worked on by"; a held card whose sessions are all idle reads
// "Idle" (no green dot), so the face, the card and the chat agree.
const activeHold = (w: { status?: SessionStatus }) => w.status === "working" || w.status === "listening";
// prototype board.js: "Idle" goes first in the badges (after the pull request chip), "Working" after the decision chip,
// so the face renders this twice: `idle` draws only the Idle badge, the other only the Working one.
function WorkingBadge({ cardId, idle = false }: { cardId: string; idle?: boolean }) {
  const ws = useContext(PresCtx).working.filter((w) => w.cardId === cardId);
  if (!ws.length) return null;
  const on = ws.filter(activeHold);
  const tip = ws.map((w) => `${w.name}${w.status ? ` · ${STATUS_WORD[w.status]}` : ""}${w.note ? `: ${w.note}` : ""}`).join(" · ");
  if (idle !== !on.length) return null;
  if (idle) return <span className="badge2" title={tip}>Idle<span className="sr">: {tip}</span></span>;
  return <span className="badge2 b-work" title={tip}><i className="wdot" aria-hidden="true" />{on.length > 1 ? `${on.length} working` : "Working"}<span className="sr">: {tip}</span></span>;
}

// the card's status line (prototype .cfoot .st, e.g. "Writing tests · 7 of 12 files"): the working agent's note from
// set_working, one line with an ellipsis, last inside .badges as the prototype draws it; the tooltip keeps every working agent's full note. Nothing without a note.
function StatusLine({ cardId }: { cardId: string }) {
  // 1.6.0: only a working or listening hold's note; an idle hold shows "Idle" on the badge and no status line
  const ws = useContext(PresCtx).working.filter((w) => w.cardId === cardId && w.note && activeHold(w));
  const first = ws[0];
  if (!first) return null;
  const tip = ws.map((w) => `${w.name}: ${w.note}`).join(" · ");
  return <div className="cfoot"><span className="st" title={tip}>{first.note}</span></div>;
}

// the decision chip (prototype cardHTML b-dec button): a click opens the decision, not the card (so the first-run tip
// "Click the chip to answer it" is true). Icon only when it waits on you (a count if more than one), else the icon and
// the first name of who it waits on; the tooltip names the decision.
type BoardDec = NonNullable<BoardData["decisions"]>[number];
function DecBadge({ decs, me, people }: { decs: BoardDec[]; me: string; people: { id: string; name: string }[] }) {
  const nav = useNavigate();
  const mineAll = decs.filter((x) => x.toId === me), mine = mineAll[0], other = decs.find((x) => x.toId !== me);
  const d = mine ?? other;
  if (!d) return null;
  const full = mine ? "" : (people.find((p) => p.id === other?.toId)?.name ?? "someone");
  const n = mineAll.length;
  const title = mine ? `Decision waiting on you: ${d.title ?? ""}` : `Decision waiting on ${full}: ${d.title ?? ""}`;
  const aria = mine ? (n > 1 ? `${n} decisions waiting on you` : "Decision waiting on you") : `Decision waiting on ${full}`;
  return <button type="button" className={`badge2 b-dec${n === 1 ? " only" : ""}`} style={{ border: 0, cursor: "pointer" }} title={title} aria-label={aria}
    onPointerDown={(e) => e.stopPropagation()} onClick={() => nav(decisionHref(d))}><PI n="decision" />{mine ? (n > 1 ? n : "") : full.split(/\s+/)[0]}</button>;
}

// checklist, comment, file, link and description badges (prototype cardHTML order); nothing when the card has none.
// Links are the card's external links (SPEC §5.6, card_links; 1.3.0), counted by the server.
function Counts({ c, description, linkUrls }: { c: Card["counts"]; description: string; linkUrls: string[] }) {
  const links = c?.links ?? 0;
  return (<>
    {!!c && c.items > 0 && <span className={`badge2${c.done === c.items ? " pill b-ok" : ""}`} title="Checklist items"><PI n="chk13" />{c.done}/{c.items}<span className="sr"> checklist items done</span></span>}
    {!!c && c.comments > 0 && <span className="badge2" title={`${c.comments} comment${c.comments === 1 ? "" : "s"}`}><PI n="chat" size={13} />{c.comments}<span className="sr"> comments</span></span>}
    {!!c && c.files > 0 && <span className="badge2" title={`${c.files} file${c.files === 1 ? "" : "s"}`}><PI n="clip" />{c.files}<span className="sr"> files</span></span>}
    {links > 0 && <span className="badge2" title={linkUrls.length ? linkUrls.map(linkLabel).join(", ") : `${links} link${links === 1 ? "" : "s"}`}><PI n="link" size={12} />{links}<span className="sr"> links</span></span>}
    {description.trim() !== "" && <span className="badge2" title="This card has a description"><PI n="lines" /><span className="sr">Has a description</span></span>}
  </>);
}

// label bars (prototype .lbars/.lbar): palette-coloured bars; a click shows or hides the names on every card. Names
// are white in light mode and --bg in dark mode on the full label colour
function LabelBars({ labels }: { labels: Label[] }) {
  const ln = useContext(LabelNames);
  return (
    <button type="button" className="lbars" aria-pressed={ln.open} aria-label={`Labels: ${labels.map((l) => l.name || "Unnamed").join(", ")}. ${ln.open ? "Hide" : "Show"} label names`}
      onClick={(e) => { e.stopPropagation(); ln.toggle(); }} onPointerDown={(e) => e.stopPropagation()}>
      {labels.map((l) => <span key={l.id} className="lbar" style={{ "--tc": colorVar(l.color) } as CSSProperties} title={l.name}>{l.name && <span>{l.name}</span>}</span>)}
    </button>
  );
}

// the owner, then up to 2 people and "+n", then up to 2 agents and "+n" (any agent working on it now
// counts, with the green ring; SPEC "Agent working status"). The tooltip lists everyone.
function CardPeople({ card, data }: { card: Card; data: BoardData }) {
  const working = useContext(PresCtx).working.filter((w) => w.cardId === card.id);
  const owner = data.people.find((p) => p.id === card.ownerId) ?? null;
  const ppl = (card.peopleIds ?? []).map((id) => data.people.find((p) => p.id === id)).filter((p): p is Person => !!p);
  const ags: (BoardAgent & { wk: boolean })[] = (card.agentIds ?? []).map((id) => data.agents?.find((a) => a.id === id)).filter((a): a is BoardAgent => !!a).map((a) => ({ ...a, wk: working.some((w) => w.agentId === a.id && activeHold(w)) }));
  for (const w of working) if (!ags.some((a) => a.id === w.agentId)) ags.push({ id: w.agentId, name: w.name, initials: w.initials, picture: data.agents?.find((a) => a.id === w.agentId)?.picture ?? null, wk: activeHold(w) });
  const f = faceStack(owner, ppl, ags);
  if (!owner && !f.people.length && !f.agents.length) return null;
  const more = (xs: { name: string }[]) => xs.length > 0 && <span className="av avmore" style={{ width: 24, height: 24 }} title={xs.map((x) => x.name).join(", ")} aria-hidden="true">+{xs.length}</span>;
  return (
    <span className="avstack" title={f.title}>
      {owner && <Avatar u={owner} size={24} />}
      {f.people.map((p) => <Avatar key={p.id} u={p} size={24} />)}
      {more(f.peopleMore)}
      {f.agents.map((a) => <AgentAv key={a.id} a={a} size={24} working={a.wk} />)}
      {more(f.agentsMore)}
      <span className="sr">{f.title}</span>
    </span>
  );
}

// 1.20.0 (prototype cardHTML .cpr): a neutral chip; the mark carries the state colour, failing checks are the only red
const PR_ST = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed" } as const;
const PR_CK = { passing: ["✓", "checks passing"], failing: ["✕", "checks failing"], pending: ["●", "checks running"] } as const;
function PrChip({ pr }: { pr: PrStatus }) {
  const ck = pr.checks ? PR_CK[pr.checks] : null, lbl = `Pull request #${pr.number} · ${PR_ST[pr.state]}${ck ? ` · ${ck[1]}` : ""}`;
  return <span className={`cpr pr-${pr.state}`} title={lbl} aria-label={lbl}><PrMark merged={pr.state === "merged"} /><span>#{pr.number}</span>{ck && <span className={`cprck ck-${pr.checks}`} aria-hidden="true">{ck[0]}</span>}</span>;
}
const PRIO_FACE: Record<Priority, string> = { none: "", low: "Low", high: "High", urgent: "Urgent" };
function CardFace({ card, data, handle, onOpen, onEdit, onDone, overlay, tip, enter }: { card: Card; data: BoardData; tip?: boolean; handle?: object; onOpen?: () => void; onEdit?: (el: HTMLElement | null) => void; onDone?: () => void; overlay?: boolean; enter?: boolean }) {
  const me = useSession().me?.user.id ?? "";
  const kbSel = useContext(SelCtx);
  const pr = useContext(BoardPrs)[card.id];
  const [bump, setBump] = useState(0); // marking it done bounces and glows the ring (prototype .ring.bump); a new key replays it
  const labels = card.labelIds.map((id) => data.labels.find((l) => l.id === id)).filter((l): l is Label => !!l);
  // 1.6.0 (D-29): done = marked done or in the board's last list (cardDone), as holds and the agent's cards
  const isDone = cardDone(card, data.lists[data.lists.length - 1]?.id);
  const due = card.dueDate ? cardFaceDue(card.dueDate, isDone) : null; // §11m.5: due soon is neutral, "Today" / "Tomorrow"
  const label = `${card.ref ? `${card.ref}: ` : ""}${card.title}${card.done ? ", done" : ""}`;
  return (
    <article className={`card${card.done ? " done" : ""}${!overlay && kbSel === card.id ? " sel" : ""}${overlay ? " overlay" : ""}${enter ? " enter" : ""}`} aria-label={label}
      onClick={(e) => { if (onOpen && !(e.target as HTMLElement).closest("button")) onOpen(); }}
      {...handle} data-card={overlay ? undefined : card.id} aria-roledescription="draggable card" aria-keyshortcuts="Enter E T C D L M Space , ."
      onKeyDown={() => { /* keys go to the board's shortcut handler (SPEC §8); cards move between lists with , and . */ }}>
      {labels.length > 0 && <LabelBars labels={labels} />}
      <div className="ctop">
        {!data.board.readOnly && !data.board.archivedAt && <button type="button" className="cdone" aria-pressed={card.done} aria-label={card.done ? "Mark incomplete" : "Mark complete"} title={card.done ? "Mark incomplete" : "Mark complete"} onClick={() => { if (!card.done) setBump((n) => n + 1); onDone?.(); }} onPointerDown={(e) => e.stopPropagation()}><span key={bump} className={`ring${bump ? " bump" : ""}`}><Chk /></span></button>}
        <span className="ctitle">{card.title}</span>
      </div>
      <div className="badges">
        {/* prototype cardHTML order: pull request (1.20.0, first), priority, decision, working, due, checklist, comments, files, links, description */}
        {pr && <PrChip pr={pr} />}
        <WorkingBadge cardId={card.id} idle />
        {card.priority !== "none" && <span className={`badge2${card.priority === "urgent" ? " pill b-bad" : ""}`} title="Priority"><PI n="flag" size={12} />{PRIO_FACE[card.priority]}</span>}
        <DecBadge decs={(data.decisions ?? []).filter((x) => x.cardId === card.id)} me={me} people={data.people} />
        <WorkingBadge cardId={card.id} />
        {due && <span className={`badge2${due.cls}`} title={due.title}><PI n="clock" />{due.text}</span>}
        <Counts c={card.counts} description={card.description ?? ""} linkUrls={card.linkUrls ?? []} />
        <CardPeople card={card} data={data} />
        <StatusLine cardId={card.id} />
      </div>
      {tip && <TipBubble k="decchip" text="A decision is waiting on you. Click the chip to answer it." />}
      {onEdit && <button type="button" className="cedit" aria-label={`Edit card ${card.title}`} title="Edit card (E)" onClick={(e) => onEdit((e.currentTarget as HTMLElement).closest("article"))} onPointerDown={(e) => e.stopPropagation()}><PI n="edit" size={14} /></button>}
    </article>
  );
}

// Quick edit (SPEC §7 Quick edit, prototype quickEdit): the page dims, the card becomes an editable title with an accent
// ring and a Save / Cancel footer (Enter saves, Esc cancels), and beside it one menu: Open card, Edit labels, Change
// members, Edit dates, Move, Copy card, Copy link, Archive (with Undo)
function QuickEdit({ card, rect, data, setData, mutate, reload, onOpen, onClose }: { card: Card; rect: { left: number; top: number; width: number }; data: BoardData; setData: SetData; mutate: Mutate; reload: () => void; onOpen: (f: Parameters<typeof focusOnOpen>[0]) => void; onClose: () => void }) {
  const toast = useToast();
  const [v, setV] = useState(card.title);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { ta.current?.focus(); ta.current?.select(); }, []);
  const labels = card.labelIds.map((id) => data.labels.find((l) => l.id === id)).filter((l): l is Label => !!l);
  const save = () => {
    const t = v.trim();
    onClose();
    if (t && t !== card.title) void mutate((d) => ({ ...d, cards: d.cards.map((k) => (k.id === card.id ? { ...k, title: t } : k)) }), () => updateCard(card.id, { title: t }));
  };
  const copy = async () => {
    onClose();
    // the board menu stays on the board (prototype qeCopy): the copy shows once, right after the original
    try { const r = await copyCard<{ card: Card }>(card.id); setData((d) => d && { ...d, cards: withCopy(d.cards, r.card, card.id) }); toast("Card copied"); reload(); }
    catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't copy the card."); }
  };
  const link = async () => {
    onClose();
    try { await navigator.clipboard.writeText(absHref(cardHref(card.ref))); toast(linkCopied(cardHref(card.ref))); } catch { toast("Couldn't copy the link."); }
  };
  const archive = () => {
    onClose();
    void mutate((x) => ({ ...x, cards: x.cards.filter((c) => c.id !== card.id) }), () => updateCard(card.id, { archived: true }).then(() => {
      toast(undoCopy.cardArchived(card.ref), { label: "Undo", run: () => { void updateCard(card.id, { archived: false }).then(() => setData((x) => x && ({ ...x, cards: [...x.cards.filter((c) => c.id !== card.id), card] })), () => toast("Couldn't undo.")); } });
    }));
  };
  const right = rect.left + rect.width + 8 + 200 < window.innerWidth;
  const top = Math.max(8, Math.min(rect.top, window.innerHeight - 330));
  const keys = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(e.currentTarget.querySelectorAll<HTMLElement>(".qeit"))];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const it = (icon: PName, label: string, run: () => void, cls = "") => <button type="button" role="menuitem" className={`qeit${cls}`} onClick={run}><PI n={icon} /><span>{label}</span></button>;
  return createPortal(
    <div className="qewrap" onKeyDown={keys}>
      <div className="qescrim" onClick={onClose} aria-hidden="true" />
      <div className="qe" role="dialog" aria-modal="true" aria-label={`Quick edit ${card.title}`} style={{ left: Math.max(8, rect.left), top, width: rect.width }}>
        <form className="qecard" onSubmit={(e) => { e.preventDefault(); save(); }}>
          {labels.length > 0 && <div className="lbars" aria-hidden="true">{labels.map((l) => <span key={l.id} className="lbar" style={{ "--tc": colorVar(l.color) } as CSSProperties}><span>{l.name}</span></span>)}</div>}
          <textarea ref={ta} className="in" rows={3} maxLength={500} aria-label="Card title" value={v} onChange={(e) => setV(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(); } }} />
          <div className="qefoot"><button type="submit" className="btn pri sm">Save</button><button type="button" className="btn ghost sm" onClick={onClose}>Cancel</button><span className="qehint"><kbd>Enter</kbd> to save</span></div>
        </form>
        <div className={`qemenu${right ? "" : " left"}`} role="menu" aria-label="Card actions">
          {it("card", "Open card", () => onOpen(null))}
          {it("tagi", "Edit labels", () => onOpen("labels"))}
          {it("users", "Change members", () => onOpen("owner"))}
          {it("clock", "Edit dates", () => onOpen("due"))}
          {it("arrow", "Move", () => onOpen("list"))}
          {it("copy", "Copy card", () => void copy())}
          {it("link", "Copy link", () => void link())}
          {it("archive", "Archive", archive, " qesep")}
        </div>
      </div>
    </div>, document.body);
}

// Filter (SPEC §7 Board, §8 F / Q / X; prototype filterPop): keyword, my cards, waiting on a decision, overdue, high or
// urgent, owner, agent, labels, Clear all filters. The active filter button uses the accent tint with the count.
function FilterMenu({ data, filt, setFilt }: { data: BoardData; filt: Filt; setFilt: Dispatch<SetStateAction<Filt>> }) {
  const m = useMenu();
  const n = filtCount(filt);
  const toggle = (id: string) => setFilt((f) => ({ ...f, labels: f.labels.includes(id) ? f.labels.filter((x) => x !== id) : [...f.labels, id] }));
  const flag = (k: "mine" | "waiting" | "overdue" | "urgent", label: string, key?: string) => (
    <button type="button" role="menuitemcheckbox" aria-checked={filt[k]} className="mi" onClick={() => setFilt((f) => ({ ...f, [k]: !f[k] }))}>
      <span className={`fchk${filt[k] ? " on" : ""}`} aria-hidden="true"><Chk /></span>{label}{key && <kbd className="end">{key}</kbd>}
    </button>
  );
  const agents = data.agents ?? [];
  return (
    <div ref={m.box} style={{ position: "relative" }} onKeyDown={m.onKeyDown}>
      <button ref={m.btn} type="button" className={`btn sm bfilter${n ? " on" : " icon"}`} aria-haspopup="menu" aria-expanded={m.open} aria-keyshortcuts="F" aria-label={n ? `Filter cards, ${n} active` : "Filter cards"} title="Filter cards (F)" onClick={() => m.setOpen(!m.open)}>
        <PI n="filter" />{n > 0 && ` ${n}`}
      </button>
      {m.open && (
        <div className="pop fpop" role="menu" aria-label="Filter cards" style={{ right: 0, top: "calc(100% + 6px)", width: 310 }}>
          <div className="ttl">Filter cards<button type="button" className="cl" aria-label="Close" onClick={() => { m.setOpen(false); m.btn.current?.focus(); }}><PI n="x" /></button></div>
          <div className="fkw"><input className="in sm" placeholder="Keyword" aria-label="Filter by keyword" value={filt.q} onChange={(e) => setFilt((f) => ({ ...f, q: e.target.value }))} /></div>
          {flag("mine", "My cards", "Q")}
          {flag("waiting", "Waiting on a decision")}
          {flag("overdue", "Overdue")}
          {flag("urgent", "High or urgent")}
          <div className="sep" />
          <div className="mf row"><span className="mflbl">Owner</span><Select small label="Owner" value={filt.owner} onChange={(v) => setFilt((f) => ({ ...f, owner: v }))} options={[{ value: "", label: "Anyone" }, ...data.people.map((p) => ({ value: p.id, label: p.name }))]} /></div>
          <div className="mf row"><span className="mflbl">Agent</span><Select small label="Agent" value={filt.agent} onChange={(v) => setFilt((f) => ({ ...f, agent: v }))} options={[{ value: "", label: "Any" }, ...agents.map((a) => ({ value: a.id, label: a.name }))]} /></div>
          {/* prototype filterPop: the Labels section and Clear all filters always show */}
          <div className="sep" /><p className="lbl">Labels</p>
            <div className="ftoggles" role="group" aria-label="Labels">{data.labels.map((l) => (
              <button key={l.id} type="button" role="menuitemcheckbox" aria-checked={filt.labels.includes(l.id)} className={`toggle${filt.labels.includes(l.id) ? " on" : ""}`} onClick={() => toggle(l.id)}>
                <span className="ldot" style={{ background: colorVar(l.color) }} aria-hidden="true" />{l.name || "Unnamed"}
              </button>
            ))}</div>
          <div className="sep" />
          <button type="button" role="menuitem" className="mi" onClick={() => { setFilt(NOFILT); m.setOpen(false); }}><PI n="x" />Clear all filters<kbd className="end">X</kbd></button>
        </div>
      )}
    </div>
  );
}
