// SPDX-License-Identifier: FSL-1.1-MIT
// The boards you can see (sidebar Boards section, Home tiles) and the New board dialog (SPEC §7 Sidebar, New board).
import { UpgradeButton } from "./billing.tsx";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BOARD_KEYS, colorCss, keyName, pickUnusedColor } from "../../shared/palette.ts";
import type { PaletteKey } from "../../shared/palette.ts";
import type { CSSProperties, ReactNode } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { DndContext, closestCenter } from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { generateKeyBetween } from "fractional-indexing";
import type { BoardRef, WorkspaceRef } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { Avatar } from "./components/avatars.tsx";
import { useToast } from "./components/toasts.tsx";
import { ConfirmDialog, Dialog, useFitScroll } from "./components/dialogs.tsx";
import { Field, Form, Select, useForm, val } from "./components/inputs.tsx";
import { PI, StarFilled } from "./components/icons.tsx";
import { undoCopy } from "./lib/undo-copy.ts";
import { useDragSensors } from "./lib/drag-sensors.ts";
import { ago } from "./activity.tsx";
import { useLive } from "../integration/live.ts";
import { BoardFields, draftOf, draftOut } from "./board-fields.tsx";
import type { BoardDraft } from "./board-fields.tsx";
import { repoProblem } from "./repo-field.tsx";
import { DEFAULT_TEMPLATE, TEMPLATES, templateNote } from "../../shared/workflow.ts";
import type { TemplateKey } from "../../shared/workflow.ts";
import { boardHref } from "../integration/paths.ts";
import { wsBase } from "../integration/ws-path.ts";
import { BG_PRESETS } from "../../shared/boards.ts";
import type { BgPreset } from "../../shared/boards.ts";
import { LoadError, SkNav } from "./loading.tsx";
import { isStaff } from "../../shared/access.ts";
import { copyBoard, createBoard, deleteBoard, loadBoards, loadBoardsWithStats, restoreBoard, starBoard, unstarBoard, saveBoard } from "../integration/boards.ts";

// board colours: eight palette keys, shown as var(--c-*) so they follow the theme
export const BOARD_COLORS: readonly string[] = BOARD_KEYS;

// the 12 preset backgrounds (SPEC §7 Board menu), in the server's BG_PRESETS order; drawn as var(--bgp-<id>).
// dark: the board's text goes light on it.
const BG_LOOK: Record<BgPreset, { label: string; dark: boolean }> = {
  ocean: { label: "Ocean", dark: true }, forest: { label: "Forest", dark: true }, plum: { label: "Plum", dark: true }, night: { label: "Night", dark: true },
  slate: { label: "Slate", dark: true }, sunset: { label: "Sunset", dark: true }, sky: { label: "Sky", dark: true }, aurora: { label: "Aurora", dark: true },
  berry: { label: "Berry", dark: true }, peach: { label: "Peach", dark: false }, mint: { label: "Mint", dark: false }, sand: { label: "Sand", dark: false },
};
export const BACKGROUNDS: { id: BgPreset; label: string; dark: boolean }[] = BG_PRESETS.map((id) => ({ id, ...BG_LOOK[id] }));

// Order keys belong to the server (SPEC "Ordering"): a move is sent as its new neighbours and the answer carries the
// key, plus any siblings the server renumbered. provisionalKey only shows the move until that answer arrives and is
// never sent; next to equal neighbours (keys from older versions) it shows the item beside the earlier one meanwhile.
export type Placed = { id: string; position: string };
export type Place = { afterId?: string; beforeId?: string };
export const placeAt = (prev?: { id: string }, next?: { id: string }): Place => (prev ? { afterId: prev.id } : next ? { beforeId: next.id } : {});
export const provisionalKey = (a: string | null, b: string | null): string => (a !== null && b !== null && a >= b ? a : generateKeyBetween(a, b));
export const withKeys = <T extends Placed>(xs: T[], got: Placed[]): T[] => {
  if (!got.length) return xs;
  const m = new Map(got.map((g) => [g.id, g.position]));
  return xs.map((x) => { const p = m.get(x.id); return p === undefined ? x : { ...x, position: p }; });
};
// Sidebar drag and Board menu › Move up: the board goes between two neighbours
export async function moveBoard(update: (id: string, p: Partial<BoardRef>) => void, b: BoardRef, prev?: BoardRef, next?: BoardRef) {
  update(b.id, { position: provisionalKey(prev?.position ?? null, next?.position ?? null) });
  try {
    const r = await saveBoard<{ board: BoardRef; renumbered: Placed[] }>(b.id, placeAt(prev, next));
    for (const x of [{ id: b.id, position: r.board.position }, ...r.renumbered]) update(x.id, { position: x.position });
  } catch (err) { update(b.id, { position: b.position }); throw err; }
}
// the server's order: by key, equal keys (left by older versions) by id, as the server reads and renumbers them
export const byPos = <T extends { position: string; id?: string }>(x: T, y: T) => (x.position < y.position ? -1 : x.position > y.position ? 1 : (x.id ?? "") < (y.id ?? "") ? -1 : (x.id ?? "") > (y.id ?? "") ? 1 : 0);

// tile stats and the board ids they were loaded for
interface Tiles { stats: Record<string, TileStats>; ids: string }
interface BoardsState { ws: WorkspaceRef; boards: BoardRef[] | null; failed: boolean; reload: () => Promise<void>; update: (id: string, p: Partial<BoardRef>) => void; remove: (id: string) => void; setNewOpen: (v: boolean) => void; tiles: Tiles | null; loadTiles: () => void; wantTiles: { current: number }; freshTiles: { current: boolean } }
const Ctx = createContext<BoardsState | null>(null);
export const useBoards = () => useContext(Ctx) as BoardsState;
const idsOf = (l: BoardRef[]) => l.map((b) => b.id).join(",");

export function BoardsProvider({ ws, children }: { ws: WorkspaceRef; children: ReactNode }) {
  const [boards, setBoards] = useState<BoardRef[] | null>(null);
  const [failed, setFailed] = useState(false); // the board list didn't load: Home shows "Couldn’t load", not an empty workspace
  const [tiles, setTiles] = useState<Tiles | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  // Home's tiles are mounted (their effect runs before this provider's, children first): the first load asks for
  // ?stats=1, which answers the board list and the tile stats in one round trip instead of two in a row
  const wantTiles = useRef(0);
  // the first load already brought the tile stats: the tiles mounting after Home's skeleton don't fetch them again
  const freshTiles = useRef(false);
  const reload = useCallback(async () => { try { setBoards((await loadBoards<{ boards: BoardRef[] }>(ws.id)).boards); setFailed(false); } catch { setFailed(true); } }, [ws.id]);
  const loadTiles = useCallback(() => { loadBoardsWithStats<{ boards: BoardRef[]; stats?: Record<string, TileStats> }>(ws.id).then((r) => setTiles({ stats: r.stats ?? {}, ids: idsOf(r.boards) }), () => {}); }, [ws.id]);
  useEffect(() => {
    setBoards(null); setTiles(null); setFailed(false);
    if (!wantTiles.current) { void reload(); return; }
    loadBoardsWithStats<{ boards: BoardRef[]; stats?: Record<string, TileStats> }>(ws.id)
      .then((r) => { freshTiles.current = true; setBoards(r.boards); setTiles({ stats: r.stats ?? {}, ids: idsOf(r.boards) }); }, () => setFailed(true));
  }, [ws.id, reload]);
  // a board made elsewhere (another tab, a person approving a board proposal, a move): sidebar and All boards refresh
  // 1.24.1: an agent event (presence once a minute, sessions, cards held) changes only Home's tiles, not the board list
  useLive((e) => e.type === "boards" || e.type === "agents", (es) => { if (es.some((e) => e.type !== "agents")) void reload(); if (wantTiles.current) loadTiles(); }, 300);
  const update = useCallback((id: string, p: Partial<BoardRef>) => setBoards((l) => l && l.map((b) => (b.id === id ? { ...b, ...p } : b)).filter((b) => !b.archivedAt).sort(byPos)), []);
  const remove = useCallback((id: string) => setBoards((l) => l && l.filter((b) => b.id !== id)), []);
  return (
    <Ctx.Provider value={{ ws, boards, failed, reload, update, remove, setNewOpen, tiles, loadTiles, wantTiles, freshTiles }}>
      {children}
      <NewBoard open={newOpen} onClose={() => setNewOpen(false)} />
    </Ctx.Provider>
  );
}

export function BoardDot({ color }: { color: string }) {
  return <span className="bdot" style={{ background: colorCss(color) }} aria-hidden="true" />;
}

// Sidebar › Boards: every board you can see, drag to reorder (one PATCH naming the new neighbours)
export function SidebarBoards() {
  const { ws, boards, failed, update, setNewOpen } = useBoards();
  const toast = useToast();
  // open or closed is kept on this device (prototype S.prefs.secs)
  const [open, setOpenRaw] = useState(() => { try { return localStorage.getItem("kb-sec-boards") !== "0"; } catch { return true; } });
  const setOpen = (v: boolean) => { setOpenRaw(v); try { localStorage.setItem("kb-sec-boards", v ? "1" : "0"); } catch { /* private mode */ } };
  const [opened, setOpened] = useState(false); // opened by the person (not on load): the section plays secOpen
  const sensors = useDragSensors(5, sortableKeyboardCoordinates);
  const canEdit = ws.role !== "guest";
  const onEnd = async (e: DragEndEvent) => {
    if (!boards || !e.over || e.active.id === e.over.id) return;
    const from = boards.findIndex((b) => b.id === e.active.id), to = boards.findIndex((b) => b.id === e.over?.id);
    const moved = arrayMove(boards, from, to), b = moved[to];
    if (!b) return;
    try { await moveBoard(update, b, moved[to - 1], moved[to + 1]); } catch (err) { toast(err instanceof ApiErr ? err.message : "Couldn't move the board."); }
  };
  return (<>
    <div className="sech">
      <button type="button" className={`cap${open ? "" : " closed"}`} aria-expanded={open} onClick={() => { setOpened(!open); setOpen(!open); }}><span className="chev"><Icon n="chev" size={12} /></span>Boards</button>
      {canEdit && <button type="button" className="btn ghost icon sm sadd" aria-label="New board" title="New board" onClick={() => setNewOpen(true)}><Icon n="plus" size={15} /></button>}
    </div>
    {open && !boards && !failed && <SkNav />}
    {open && boards && <div className={`sbody${opened ? " enter" : ""}`}>{boards.length === 0
      ? <p className="small muted" style={{ padding: "var(--s-2xs) var(--s-md) var(--s-sm)", margin: 0 }}>{canEdit ? "No boards yet." : "No boards shared with you yet."}</p>
      : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={(e) => void onEnd(e)}>
          <SortableContext items={boards.map((b) => b.id)} strategy={verticalListSortingStrategy} disabled={!canEdit}>
            <ul className="sboards" aria-label="Boards">{boards.map((b, i) => <SidebarBoard key={b.id} b={b} i={i} />)}</ul>
          </SortableContext>
        </DndContext>
      )}</div>}
  </>);
}

function SidebarBoard({ b, i }: { b: BoardRef; i: number }) {
  const s = useSortable({ id: b.id });
  return (
    <li ref={s.setNodeRef} style={{ transform: CSS.Translate.toString(s.transform), transition: s.transition, "--i": i } as CSSProperties} className={s.isDragging ? "dragging" : ""}>
      {/* the link is the drag handle: a click opens the board, a 5 px drag (or Space) moves it */}
      <NavLink to={boardHref(b)} className="nav sboard" {...s.attributes} {...s.listeners} role="link" aria-roledescription="draggable board" aria-label={`${b.name}${b.visibility === "private" ? ", private" : ""}${b.starred ? ", starred" : ""}${b.readOnly ? ", read-only" : ""}`}>
        <BoardDot color={b.color} /><span className="grow nm">{b.name}</span>{b.readOnly && <span className="rotag sm" title="Read-only on Free">Read-only</span>}
        {/* the star and the ⋯ share one slot (prototype .sslot): star at rest, ⋯ on hover or focus */}
        <span className="sslot">{b.starred && <span className="staron" title="Starred"><Icon n="star" size={13} /></span>}</span>
      </NavLink>
      <BoardMini b={b} side />
    </li>
  );
}

// Home: board tiles (name, star, lock if private; SPEC §7 Home)
interface TileStats { cards: number; updatedAt: string | null; avatars: { type: "user" | "agent"; name: string; initials: string; avatarColor?: string | null; picture?: string | null }[]; working: string[]; waiting: number; waitingNew?: number }
// every tile has the same footer so boards never look empty: "Updated X ago" (or "No cards yet") and up to 4 avatars;
// a green-dot line when agents work there now (an empty line keeps its height otherwise, so every tile is the same
// height; 1.22.3); "N waiting on you" above it (SPEC §7 Home)
function TileFoot({ t }: { t: TileStats | undefined }) {
  if (!t) return null;
  const n = t.working.length;
  return <span className="tfoot">
    {n > 0 ? <span className="small twork"><i className="wdot" aria-hidden="true" />{n === 1 ? `${t.working[0]} is working here` : `${n} agents working here`}</span>
      : <span className="small twork tworkx" aria-hidden="true">{"\u00a0"}</span>}
    <span className="row tline"><span className="small muted grow ell">{t.cards === 0 ? "No cards yet" : t.updatedAt ? `Updated ${ago(t.updatedAt)}` : "No activity yet"}</span>
      {t.avatars.length > 0 && <span className="tavs" role="img" aria-label={t.avatars.map((a) => a.name).join(", ")}>{t.avatars.map((a, i) => <Avatar key={i} agent={a.type === "agent"} u={{ initials: a.initials, avatarColor: a.avatarColor ?? "var(--agent-bg)", name: a.name, picture: a.picture ?? null }} size={22} />)}</span>}</span>
  </span>;
}
// one board tile, the same everywhere on Home (Recently opened, Starred, All boards): the colour dot before the name,
// star and lock, decisions waiting, then the footer (SPEC §7 Home)
export function BoardTile({ b, stats, i }: { b: BoardRef; stats: TileStats | undefined; i: number }) {
  const w = stats?.waiting ?? 0, wn = stats?.waitingNew ?? 0;
  return (
    // the tile is a link, so its ⋯ menu sits beside it in a wrapper (a button can't go inside a link)
    <div className="btw" style={{ "--i": i } as CSSProperties}>
    <Link to={boardHref(b)} className="btile" style={{ "--i": i } as CSSProperties} aria-label={`Open ${b.name}`}>
      <span className="bd">
        <b className="tname"><BoardDot color={b.color} /><span className="ell">{b.name}</span>{b.visibility === "private" && <span className="muted" title="Private board"><Icon n="lock" size={13} /></span>}{b.readOnly && <span className="rotag">Read-only</span>}</b>
        {w > 0 && <span className="row small muted"><span className="badge2 b-dec" title={`${w} decision${w === 1 ? "" : "s"} waiting on you${wn ? ` (${wn} new)` : ""}`} aria-label={`${w} decision${w === 1 ? "" : "s"} waiting on you`}><Icon n="decision" size={15} />{w} decision{w === 1 ? "" : "s"}</span></span>}
        <TileFoot t={stats} />
      </span>
    </Link>
    <span className="tacts">{b.starred && <span className="tstar" title="Starred"><Icon n="star" size={14} /></span>}<BoardMini b={b} /></span>
    </div>
  );
}

// "⋯" board menu on sidebar rows and Home tiles (SPEC §10 "Board menu everywhere", prototype boardMini): Open board,
// Name, colour and visibility, Members and visibility, Labels, Star, Copy board, Delete board, with the board page
// menu's rules (the board list's `can`). The three dialogs open on the board page, as the prototype's Members does.
// The sidebar's menu floats beside the sidebar (fixed, prototype #popHost .sidepop); on phones it is a bottom sheet.
export type BoardMenuOpen = "edit" | "share" | "labels";
export function BoardMini({ b, side }: { b: BoardRef; side?: boolean }) {
  const { ws, update, remove, reload } = useBoards();
  const nav = useNavigate();
  const loc = useLocation();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null);
  const canEdit = !!b.can?.edit && ws.role !== "guest", canDel = !!b.can?.delete;
  const phone = () => window.matchMedia("(max-width:760px)").matches;
  // the sidebar's menu is measured hidden, then placed beside the row before paint; focus waits until it shows
  useLayoutEffect(() => {
    if (!open || !side || phone() || !btn.current || !pop.current) return;
    const r = (btn.current.closest("li") ?? btn.current).getBoundingClientRect(), h = pop.current.offsetHeight;
    setAt({ left: r.right + 8, top: Math.max(8, Math.min(r.top - 6, window.innerHeight - h - 8)) });
  }, [open, side]);
  useEffect(() => {
    if (open && (!side || at || phone())) pop.current?.querySelector<HTMLElement>(".mi")?.focus({ preventScroll: true });
  }, [open, side, at]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { const t = e.target as Node; if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false); };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [open, side]);
  const close = (refocus = true) => { setOpen(false); setAt(null); if (refocus) btn.current?.focus(); };
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === "Tab") { close(false); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(pop.current?.querySelectorAll<HTMLElement>(".mi:not(:disabled)") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus({ preventScroll: true });
  };
  const go = (f: () => void) => () => { close(false); f(); };
  const openOn = (what: BoardMenuOpen) => nav(boardHref(b), { state: { boardMenu: what } });
  const star = async () => {
    update(b.id, { starred: !b.starred });
    try { await (b.starred ? unstarBoard(b.id) : starBoard(b.id)); }
    catch (e) { update(b.id, { starred: b.starred }); toast(e instanceof ApiErr ? e.message : "Couldn't update the star."); }
  };
  const copy = async () => {
    try { const r = await copyBoard<{ board: BoardRef }>(b.id); await reload(); nav(boardHref(r.board)); toast("Board duplicated"); }
    catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't copy the board."); }
  };
  const removeIt = async () => {
    setConfirm(false);
    try {
      await deleteBoard(b.id); remove(b.id);
      const base = boardHref(b); // /w/<ws>/b/<PREFIX>, whatever slug follows
      if (loc.pathname === base || loc.pathname.startsWith(`${base}/`)) nav(`${wsBase()}`);
      toast(undoCopy.boardDeleted(b.name), { label: "Undo", run: () => { void restoreBoard(b.id).then(() => reload(), () => toast("Couldn't undo.")); } });
    } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't delete the board."); }
  };
  const menu = (
    <div ref={pop} className={`pop bmini${side ? ` sidepop${at ? "" : phone() ? " sheet" : " measuring"}` : ""}`} role="menu" aria-label={`${b.name} menu`} onKeyDown={onKey}
      style={side && at ? { left: at.left, top: at.top } : undefined}>
      <button type="button" role="menuitem" className="mi" onClick={go(() => nav(boardHref(b)))}><PI n="open" />Open board</button>
      {canEdit && <button type="button" role="menuitem" className="mi" onClick={go(() => openOn("edit"))}><PI n="edit" />Name, colour and visibility</button>}
      <button type="button" role="menuitem" className="mi" onClick={go(() => openOn("share"))}><PI n="users" />Members and visibility</button>
      {canEdit && <button type="button" role="menuitem" className="mi" onClick={go(() => openOn("labels"))}><PI n="tagi" />Labels</button>}
      <div className="sep" />
      <button type="button" role="menuitem" className="mi" onClick={go(() => void star())}>{b.starred ? <StarFilled /> : <PI n="star" />}{b.starred ? "Unstar" : "Star"}</button>
      {canEdit && <button type="button" role="menuitem" className="mi" onClick={go(() => void copy())}><PI n="copy" />Copy board</button>}
      {canDel && <><div className="sep" /><button type="button" role="menuitem" className="mi danger" onClick={go(() => setConfirm(true))}><PI n="trash" />Delete board</button></>}
    </div>
  );
  return (<>
    <span className="rel">
      <button ref={btn} type="button" className={side ? "smore" : "tmore"} aria-haspopup="menu" aria-expanded={open} aria-label={`${b.name} menu`} title="Board menu"
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setAt(null); setOpen(!open); }} onPointerDown={(e) => e.stopPropagation()}><PI n="dots" /></button>
      {open && !side && menu}
    </span>
    {open && side && createPortal(menu, document.body)}
    <ConfirmDialog open={confirm} onCancel={() => setConfirm(false)} title={`Delete “${b.name}”?`} okLabel="Delete board" onOk={() => void removeIt()}
      body="Its lists and cards are deleted for everyone. You can undo for a few seconds; archive it instead if you might need it again." />
  </>);
}
// Home calls this before its skeleton returns, so the provider's first load (which runs after its children's effects)
// asks for the tile stats in the same call
export function useWantTiles() {
  const { wantTiles } = useBoards();
  useEffect(() => { wantTiles.current++; return () => { wantTiles.current--; }; }, [wantTiles]);
}
export function BoardTiles() {
  const { ws, boards, failed, reload, setNewOpen, tiles: loaded, loadTiles, freshTiles } = useBoards();
  useWantTiles();
  const ids = boards ? idsOf(boards) : "";
  // stats come with the provider's first board list; fetch them when the set of boards changes, and on coming back to
  // Home (mounted on a list that was already loaded), as before. Not when that list just arrived with its stats
  // (Home showed its skeleton first, so the tiles mount after the first load)
  const remount = useRef(!!boards && !freshTiles.current);
  useEffect(() => { freshTiles.current = false; }, [freshTiles]);
  useEffect(() => {
    if (!ids) return;
    if (remount.current || loaded?.ids !== ids) loadTiles();
    remount.current = false;
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  const stats = loaded?.stats ?? {};
  if (!boards) return failed ? <LoadError kind="rows" onRetry={() => void reload()} /> : null;
  const starred = boards.filter((b) => b.starred);
  // Create board is the All boards grid's last cell, at tile height (1.22.3; the prototype puts it in a row of its own)
  const tiles = (l: BoardRef[], create?: boolean) => <div className="bgrid">{l.map((b, i) => <BoardTile key={b.id} b={b} stats={stats[b.id]} i={i} />)}
    {create && <button type="button" className="btile new" onClick={() => setNewOpen(true)}><Icon n="plus" size={15} />Create board</button>}</div>;
  return (<>
    {starred.length > 0 && <section className="stack" aria-labelledby="st-h"><h2 id="st-h" className="hsec">Starred boards</h2>{tiles(starred)}</section>}
    <section className="stack" aria-labelledby="ab-h"><h2 id="ab-h" className="hsec">All boards · {boards.length}</h2>{tiles(boards, ws.role !== "guest")}
      {ws.role === "guest" && boards.length === 0 && <div className="empty">You haven't been added to any boards in this workspace yet.</div>}
    </section>
  </>);
}

// New board (SPEC §7 New board; 1.2.0): the board form shared with a board proposal's Edit first (name, prefix, lists,
// visibility, linked repository for owners and admins) plus the colour
function NewBoard({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { ws, boards, reload } = useBoards();
  const nav = useNavigate();
  const [d, setD] = useState<BoardDraft>(() => draftOf());
  // preselected: a colour no live board here uses, else one of the least used (src/shared/palette.ts pickUnusedColor)
  const freeColor = () => pickUnusedColor(BOARD_COLORS, (boards ?? []).filter((b) => !b.archivedAt).map((b) => b.color));
  const [color, setColor] = useState<string>(freeColor);
  // 1.2.0: a template fills the lists; a mapped one (Simple flow, Code review flow) also sets the agent workflow
  const [tpl, setTpl] = useState<TemplateKey>(DEFAULT_TEMPLATE); // 1.15.0: Simple flow first; Blank and Code review flow are choices
  const [busy, setBusy] = useState(false);
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [repoErr, setRepoErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // the Free board limit (billing on): the server's 409 plan_limit, shown like a board proposal's note, with Upgrade
  const [limitNote, setLimitNote] = useState<string | null>(null);
  const staff = isStaff(ws.role);
  const fit = useFitScroll<HTMLDivElement>(open);
  useEffect(() => { if (open) { setD(draftOf()); setTpl(DEFAULT_TEMPLATE); setColor(freeColor()); setNameErr(null); setRepoErr(null); setErr(null); setLimitNote(null); } }, [open]);
  const submit = async () => {
    if (busy) return;
    if (!d.name.trim()) { setNameErr("Name the board."); return; }
    setNameErr(null); setLimitNote(null); setErr(null); setRepoErr(null);
    if (staff && repoProblem(d.repo)) return;
    const v = draftOut(d);
    setBusy(true);
    try {
      const r = await createBoard<{ board: BoardRef }>(ws.id, { name: v.name, prefix: v.prefix, lists: v.lists, template: tpl, visibility: v.visibility, color, ...(staff && v.repo ? { repo: v.repo } : {}) });
      await reload();
      onClose();
      nav(boardHref(r.board));
    } catch (e) {
      if (e instanceof ApiErr && e.code === "plan_limit") setLimitNote(e.message);
      else if (e instanceof ApiErr && e.field === "repo") setRepoErr(e.message);
      else if (e instanceof ApiErr && e.field === "name") setNameErr(e.message);
      else setErr(e instanceof ApiErr ? e.message : "Couldn't create the board. Try again.");
    } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title="New board" className={`sheet narrow propedit mfit${fit.scrolls ? " mscroll" : ""}`}>
      {/* 1.26.0 (SPEC §11o item 3): the body scrolls between the fixed title and actions; sections and paired rows */}
      <div className="mbody" ref={fit.ref}>
        <BoardFields sections ws={ws.id} d={d} set={setD} onCreate={() => void submit()} nameErr={nameErr} nameMax={80} repo={staff} repoErr={repoErr} afterName={<>
        {/* "Start from" is one card per template, each showing its lists as chips; picking one replaces the lists */}
        <div className="f"><span id="nb-tpl">Start from</span>
          <div className="tplpick" role="radiogroup" aria-labelledby="nb-tpl">{(Object.keys(TEMPLATES) as TemplateKey[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={tpl === k} onClick={() => { setTpl(k); setD({ ...d, lists: [...TEMPLATES[k].lists] }); }}>
              <b className="t2">{TEMPLATES[k].name}</b><span className="tl">{TEMPLATES[k].lists.map((l) => <i key={l}>{l}</i>)}</span>
            </button>
          ))}</div>
          {templateNote(tpl) && <span className="t1 muted">{templateNote(tpl)}</span>}
        </div>
        </>}>
          <div className="f"><span id="nb-col">Colour</span>
            <div className="colors" role="group" aria-labelledby="nb-col">{BOARD_COLORS.map((c) => <button key={c} type="button" aria-pressed={c === color} aria-label={keyName(c as PaletteKey)} style={{ background: colorCss(c) }} onClick={() => setColor(c)} />)}</div>
          </div>
        </BoardFields>
        {limitNote && <div className="note row" role="alert"><Icon n="info" size={15} /><span className="grow">{limitNote}</span><UpgradeButton ws={ws} /></div>}
        {err && <p className="ferr" role="alert">{err}</p>}
      </div>
      <div className="mfoot"><span className="t1 muted mhint">⌘/Ctrl+Enter creates it</span><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn pri" aria-busy={busy || undefined} disabled={busy} onClick={() => void submit()}>Create board</button></div>
    </Dialog>
  );
}
