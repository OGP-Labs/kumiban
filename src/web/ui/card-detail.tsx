// SPDX-License-Identifier: FSL-1.1-MIT
// The card detail (SPEC §7 Card detail, "Card detail layout", "Card description", §6c attachments). Opens over the board
// at /app/boards/<id>?card=PREFIX-n (and /app/card/<uuid>). Left: title, fields, description, attachments, checklists.
// Right: comments and activity. Deletes are soft with a 7 s Undo toast. User text is rendered as text; the description
// goes through the safe Markdown renderer (markdown.ts).
import { absHref, cardHref, fileHref, linkCopied } from "../integration/paths.ts";
import { useSearchParams } from "react-router";
import { IdLink } from "./components/id-link.tsx";
import { LoadError, Pending, Skeleton, useDelayedLoading } from "./loading.tsx";
import { rollbackMsg } from "./lib/rollback-copy.ts";
import { Fragment, createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { rememberOpen } from "../integration/recent.ts";
import { undoCopy } from "./lib/undo-copy.ts";
import { useDragSensors } from "./lib/drag-sensors.ts";
import { colorCss } from "../../shared/palette.ts";
import type { ClipboardEvent as ReactClipboardEvent, DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { DndContext, DragOverlay, closestCenter, useDroppable } from "@dnd-kit/core";
import type { DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/core";
import { ITEM_LAND } from "./lib/board-dnd.ts";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Attachment, BoardData, Card, CardDetail as Detail, DecisionDetail, Checklist, ChecklistItem, Comment, Person, Priority } from "../integration/types.ts";
import { ApiErr, errMsg } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { Avatar } from "./components/avatars.tsx";
import { useMenuKeys } from "./components/menus.tsx";
import { Select } from "./components/inputs.tsx";
import { SecretErr, secretText, useToast } from "./components/toasts.tsx";
import { CardCost } from "./usage.tsx";
import { ConfirmDialog, Dialog } from "./components/dialogs.tsx";
import { firstName, mentionSub, peopleCopy, pickerRows } from "./lib/card-people.ts";
import { Chk, PI, colorVar } from "./components/icons.tsx";
import type { PName } from "./components/icons.tsx";
import type { CSSProperties } from "react";
import { byPos, placeAt, provisionalKey, useBoards, withKeys } from "./boards.tsx";
import { UpgradeButton } from "./billing.tsx";
import { FREE_BOARDS } from "../../shared/boards.ts";
import type { Placed } from "./boards.tsx";
import { renderMarkdown } from "./lib/markdown.ts";
import { hasRefs, splitRefs } from "./lib/card-refs.ts";
import { mdFormat } from "./lib/md-format.ts";
import type { MdFormat } from "./lib/md-format.ts";
import { LabelsDialog, MAX_LABEL, findOrCreateLabel } from "./board-labels.tsx";
import type { UpdateBoard } from "./board-labels.tsx";
import { CardDecisions } from "./decisions.tsx";
import { CardLinks } from "./card-links.tsx";
import { Who, actorName, ago, describe, nameOf } from "./activity.tsx";
import { CardAgentsField, CardWorking, useCardAgents } from "./agents.tsx";
import { useChat } from "./chat.tsx";
import "./card-detail.css";
import { useLive } from "../integration/live.ts";
import { useLoad } from "../integration/use-load.ts";
import { loadCardDecisions } from "../integration/decisions.ts";
import { decisionHref } from "../integration/paths.ts";
import { Link } from "react-router";
import { MarkdownText, RefText, useLinkChips, useRefClick, useRefLinks } from "./links.tsx";
import { CardMissing } from "./card-peek.tsx";
import { wsBase } from "../integration/ws-path.ts";
import { FtMini, FtTile } from "./components/files.tsx";
import { can } from "../../shared/access.ts";
import { addCardPerson, convertChecklistItem, copyCard, createChecklist, createChecklistItem, createComment, deleteAttachment, destroyCard, deleteChecklist, deleteChecklistItem, deleteComment, loadCard, loadFileUrl, loadInlineFileUrl, loadMoveTargets, removeCardPerson, restoreAttachment, restoreDeletedCard, restoreChecklist, restoreChecklistItem, restoreComment, updateCard, updateChecklist, updateChecklistItem, updateComment, uploadCardFile } from "../integration/cards.ts";
import { calendarDate, dateTime } from "../../shared/dates.ts";

// the prototype's COPY_IC (card id button), 13 px
const CopyIc = () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>;
const PRIORITY: Record<Priority, string> = { none: "None", low: "Low", high: "High", urgent: "Urgent" };
// prototype priChip: Urgent red, High and Low neutral
const PriChip = ({ p }: { p: Priority }) => <span className={`chip ${p === "urgent" ? "c-bad" : "c-n"}`}>{PRIORITY[p]}</span>;
// due chip state and date, as on the card face (red overdue, green done)
function dueState(due: string, done: boolean) {
  if (done) return "ok";
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return new Date(`${due}T00:00:00`).getTime() < today.getTime() ? "late" : "";
}
const fmtDue = calendarDate;
// comment and activity times (prototype fullDate): "Dec 9, 2026, 3:04 PM"
const fullDate = dateTime; // src/shared/dates.ts, the one format
const MAX_FILES = 10; // per drop or pick (SPEC §6c)
// prototype components/files.js fsize: decimal units, at least 1 KB, one decimal for MB and GB without a trailing ".0"
export const fmtSize = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1).replace(/\.0$/, "")} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

// T, D, L and M (SPEC §8), and quick edit's menu, open the card with one field focused (a hidden field is shown first)
let focusNext: "title" | "due" | "labels" | "owner" | "list" | null = null;
export const focusOnOpen = (f: typeof focusNext) => { focusNext = f; };
const FIELD = { title: "textarea.cdt", due: "[data-field=due] input", labels: "[data-field=labels] button.lbladd", owner: "[data-field=owner] button", list: "[data-field=list] button" };

export function CardDetailDialog({ cardId, data, onClose, onCard, onGone, onRestored, onCopied, update }: { cardId: string; data: BoardData; onClose: () => void; onCard: (k: Card) => void; onGone: (id: string) => void; onRestored: () => void; onCopied: (copy: Card, fromId: string) => void; update: UpdateBoard }) {
  const [d, setD] = useState<Detail | null>(null);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const toast = useToast();
  const ref = useRef<Detail | null>(null);
  ref.current = d;

  const load = useCallback(async () => {
    // a failed first load shows the error with Try again; a failed live refresh keeps what is on screen
    try { setD(await loadCard<Detail>(cardId)); setFailed(false); } catch (e) { if (e instanceof ApiErr && e.status === 404) setMissing(true); else if (!ref.current) setFailed(true); }
  }, [cardId]);
  useEffect(() => { setD(null); setMissing(false); setFailed(false); void load(); }, [load]);
  const phase = useDelayedLoading(!d && !failed && !missing);
  const loaded = !!d;
  const wsId = (useBoards() as ReturnType<typeof useBoards> | undefined)?.ws.id;
  useEffect(() => { if (loaded) rememberOpen(wsId, "card", cardId); }, [loaded, wsId, cardId]); // Search › Recent
  useEffect(() => {
    if (!loaded || !focusNext) return;
    const f = focusNext; focusNext = null;
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`dialog[open] ${FIELD[f]}`);
      el?.focus();
      if (el instanceof HTMLTextAreaElement) el.select();
      if (el instanceof HTMLInputElement) { try { el.showPicker(); } catch { /* needs a user gesture in some browsers */ } }
    }, 30);
  }, [loaded]);
  // realtime: someone else (or an agent) changed this card
  useLive((e) => e.type === "board" && e.card === cardId, () => { void load(); }, 400);

  // optimistic edit of the detail; rolls back and says why if the server refuses
  const change = useCallback(async (next: (x: Detail) => Detail, call: () => Promise<unknown>, what?: string) => {
    const prev = ref.current;
    if (!prev) return;
    const n = next(prev);
    setD(n);
    if (n.card !== prev.card) onCard(n.card);
    try { await call(); } catch (e) { setD(prev); if (n.card !== prev.card) onCard(prev.card); toast(rollbackMsg(e, what)); }
  }, [onCard, toast]);
  // 1.26.0: the description saves without the optimistic rollback, so a refused secret keeps the editor and its text open
  const saveDesc = async (v: string) => {
    await updateCard<{ card: Card }>(cardId, { description: v });
    const cur = ref.current;
    if (cur) { const c = { ...cur.card, description: v }; setD({ ...cur, card: c }); onCard(c); }
  };
  // a move to another list comes back with the key the server picked (SPEC "Ordering"): it replaces the provisional one
  const setCard = (p: Partial<Card>, body: Record<string, unknown> = p) => change((x) => ({ ...x, card: { ...x.card, ...p } }), () => updateCard<{ card: Card }>(cardId, body).then((r) => {
    const cur = ref.current?.card;
    if (!("listId" in body) || !cur || cur.position === r.card.position) return;
    setD((x) => x && { ...x, card: { ...x.card, position: r.card.position } });
    onCard({ ...cur, position: r.card.position });
  }));

  // attachments: drop, paste, pick; at most 10 at a time; a failed one stays as a chip with Retry and ×
  const ag = useCardAgents(cardId); // the card's agents and the Agents picker rows (also the @ picker's sub-lines)
  const ups = useUploads(cardId, false, useCallback((a: Attachment) => setD((x) => x && { ...x, attachments: [a, ...x.attachments] }), []));
  const upload = ups.add, uploading = ups;
  const [dragging, setDragging] = useState(false);
  const onDrop = (e: ReactDragEvent) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setDragging(false); void upload([...e.dataTransfer.files]); };
  const onPaste = (e: ReactClipboardEvent) => { if (e.clipboardData.files.length) { e.preventDefault(); void upload([...e.clipboardData.files]); } };

  const ro = !!data.board.readOnly; // 1.21.0: a card on a read-only board (Free, over the board limit): readable, nothing to edit
  // 1.22.0 (SPEC §11m item 10): one wording for deleted, not visible and mistyped
  if (missing) return <CardMissing cardRef={data.cards.find((c) => c.id === cardId)?.ref ?? (/^[A-Za-z0-9]{1,5}-\d{1,9}$/.test(cardId) ? cardId.toUpperCase() : "This card")} onClose={onClose} />;
  return (
    <Dialog open onClose={onClose} label={d ? `${d.card.ref} ${d.card.title}` : "Card"} className={`lg carddlg${ro ? " cardro" : ""}`}>
      {phase !== "done" ? <Skeleton kind="card" phase={phase} /> : !d ? <LoadError kind="card" onRetry={() => { setFailed(false); void load(); }} /> : (
        <RO.Provider value={ro}><div className="cd" onDragOver={(e) => { if (!ro && [...e.dataTransfer.types].includes("Files")) { e.preventDefault(); setDragging(true); } }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }} onDrop={ro ? undefined : onDrop} onPaste={ro ? undefined : onPaste}>
          {ro && <RoBar />}
          <Header d={d} data={data} setCard={setCard} setD={setD} onClose={onClose} onGone={onGone} onRestored={onRestored} onCopied={onCopied} />
          <Columns dropping={dragging}
            left={<Main d={d} data={data} ag={ag} setCard={setCard} saveDesc={saveDesc} change={change} reload={load} upload={upload} uploading={uploading} setD={setD} update={update} reloadBoard={onRestored} />}
            right={<Stream d={d} setD={setD} reload={load} picker={ag.d?.picker} />} />
        </div></RO.Provider>
      )}
    </Dialog>
  );
}

// files on their way up (SPEC "Upload progress"): done is 0–1; a failed one keeps its File for Retry; att is set
// once it is stored (comment chips keep it until the comment is saved)
type Up = { id: string; name: string; size: number; done: number; failed?: string; att?: Attachment };
type Uploads = ReturnType<typeof useUploads>;
function useUploads(cardId: string, keep: boolean, onDone?: (a: Attachment) => void) {
  const toast = useToast();
  const [list, setList] = useState<Up[]>([]);
  const files = useRef(new Map<string, { file: File; ctl: AbortController | null }>());
  const set = (id: string, p: Partial<Up>) => setList((u) => u.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const run = async (id: string) => {
    const f = files.current.get(id);
    if (!f) return;
    const ctl = new AbortController();
    f.ctl = ctl;
    set(id, { done: 0, failed: undefined });
    try {
      const a = await uploadCardFile(cardId, f.file, { forComment: keep, signal: ctl.signal, onProgress: (done) => set(id, { done }) });
      f.ctl = null;
      if (keep) set(id, { done: 1, att: a });
      else { files.current.delete(id); setList((u) => u.filter((x) => x.id !== id)); onDone?.(a); }
    } catch (e) {
      f.ctl = null;
      if (ctl.signal.aborted) return;
      const why = errMsg(e, `Couldn't upload “${f.file.name}”.`);
      set(id, { failed: why });
      toast(why); // the chip keeps "Upload failed" + Retry; the toast says why (too big, offline…)
    }
  };
  const add = async (fs: File[]) => {
    if (!fs.length) return;
    if (fs.length > MAX_FILES) toast(`Only the first ${MAX_FILES} files are attached at a time.`);
    const ids = fs.slice(0, MAX_FILES).map((file) => { const id = `${Date.now()}-${Math.random()}`; files.current.set(id, { file, ctl: null }); return { id, name: file.name, size: file.size, done: 0 }; });
    setList((u) => [...u, ...ids]);
    await Promise.all(ids.map((x) => run(x.id)));
  };
  // × : cancels an upload in flight, or drops a failed or finished one (a stored comment file is deleted)
  const remove = (id: string) => {
    const f = files.current.get(id), x = list.find((y) => y.id === id);
    f?.ctl?.abort();
    files.current.delete(id);
    setList((u) => u.filter((y) => y.id !== id));
    if (x?.att) void deleteAttachment(x.att.id).catch((e) => toast(errMsg(e, "Couldn't remove the file.")));
  };
  const clear = () => { files.current.clear(); setList([]); };
  return { list, add, retry: (id: string) => void run(id), remove, clear, waiting: list.some((x) => !x.att && !x.failed), failed: list.some((x) => !!x.failed) };
}
// one upload chip: thumbnail or type, name, then "41%" with a 3 px bar, the size, or "Upload failed" with Retry; × cancels
function UpChip({ x, ups }: { x: Up; ups: Uploads }) {
  const pct = Math.round(x.done * 100), going = !x.att && !x.failed;
  return (
    <li className={`upchip${x.failed ? " upfailed" : ""}`} title={x.failed}>
      {x.att?.previewUrl ? <img className="upthumb" src={x.att.previewUrl} alt="" /> : <FtMini name={x.name} mime={x.att?.mime} />}
      <span className="ell upname">{x.name}</span>
      <span className={`sm${x.failed ? " upfail" : " mut"}`}>{x.failed ? "Upload failed" : going ? (pct >= 100 ? "Finishing…" : `${pct}%`) : fmtSize(x.size)}</span>
      {x.failed && <button type="button" className="linkish sm" onClick={() => ups.retry(x.id)} aria-label={`Retry ${x.name}`}>Retry</button>}
      <button type="button" className="btn ghost icon sm" aria-label={`${going ? "Cancel upload of" : "Remove"} ${x.name}`} onClick={() => ups.remove(x.id)}><Icon n="x" size={13} /></button>
      {going && <i className="upbar" role="progressbar" aria-label={`Uploading ${x.name}`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><b style={{ width: `${pct}%` }} /></i>}
    </li>
  );
}

// 1.21.0 (SPEC §11l, prototype card-detail.js): a card on a read-only board. Everything stays readable, copyable and
// downloadable; what changes something is not drawn, and status, owner, labels and checkboxes show disabled.
const RO = createContext(false);
function RoBar() {
  const ws = (useBoards() as ReturnType<typeof useBoards> | undefined)?.ws;
  return <div className="robar" role="note"><Icon n="lock" size={16} /><span className="grow">Read-only on the Free plan: {ws?.name ?? "this workspace"} has more than {FREE_BOARDS} boards. You can read, copy and download; changes come back on Pro or with {FREE_BOARDS} boards or fewer.</span>{ws && <UpgradeButton ws={ws} pri />}</div>;
}

type SetCard = (p: Partial<Card>, body?: Record<string, unknown>) => Promise<void>;
type Change = (next: (x: Detail) => Detail, call: () => Promise<unknown>, what?: string) => Promise<void>;
type SetD = React.Dispatch<React.SetStateAction<Detail | null>>;

// "Move to another board" (prototype cm-moveb), from the list button's "Another board…" and the ⋯ menu's
// "Move to another board…": an anchored popover with the boards you can move it to, each with its colour, name and the
// id the card will get there (its number if free, else "ONB-…"). It lands in the first list; the server keeps the
// number if it's free and the old ref keeps working.
interface Target { id: string; name: string; color: string; prefix: string; listId: string; ref: string }
function MoveBoardPop({ card, side, onClose, onMoved }: { card: Card; side: "left" | "right"; onClose: () => void; onMoved: (ref: string, board: string) => void }) {
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void loadMoveTargets<{ boards: Target[] }>(card.id).then((r) => setTargets(r.boards), (e) => { setTargets([]); setErr(errMsg(e, "Couldn't load the boards.")); }); }, [card.id]);
  const shown = (targets ?? []).filter((b) => !q || b.name.toLowerCase().includes(q.toLowerCase()));
  const go = async (t: Target) => {
    setBusy(true); setErr("");
    try { const r = await updateCard<{ card: Card }>(card.id, { boardId: t.id, listId: t.listId }); onMoved(r.card.ref, t.name); }
    catch (e) { setErr(errMsg(e, "Couldn't move the card.")); setBusy(false); }
  };
  return (
    <div className="pop mvboard" role="dialog" aria-label="Move to another board" style={{ [side]: 0, top: "calc(100% + 6px)", width: 300 }}>
      <div className="ttl">Move to another board<button type="button" className="cl" aria-label="Close" onClick={onClose}><PI n="x" /></button></div>
      {(targets?.length ?? 0) > 6 && <div className="mvq"><input className="in sm" type="search" placeholder="Find a board" aria-label="Find a board" value={q} autoFocus onChange={(e) => setQ(e.target.value)} /></div>}
      {targets === null ? <Pending kind="rows" /> : !shown.length ? <p className="lbl mvnone">No other board you can edit.</p> : (
        <div className="mvlist" role="list">{shown.map((b, i) => (
          <button key={b.id} type="button" role="listitem" className="mi" disabled={busy} autoFocus={i === 0 && targets.length <= 6} onClick={() => void go(b)} aria-label={`Move to ${b.name} as ${b.ref}`}>
            <span className="mvsw" style={{ background: colorCss(b.color) }} aria-hidden="true" /><span className="grow ell">{b.name}</span><span className="t1 muted mono">{b.ref}</span></button>
        ))}</div>
      )}
      {err && <span className="ferr mverr" role="alert"><Icon n="alert" size={14} />{err}</span>}
      <p className="sample mvhint">It lands in the first list. It keeps its number if that’s free there, and links to {card.ref} still open it.</p>
    </div>
  );
}

function Header({ d, data, setCard, setD, onClose, onGone, onRestored, onCopied }: { d: Detail; data: BoardData; setCard: SetCard; setD: SetD; onClose: () => void; onGone: (id: string) => void; onRestored: () => void; onCopied: (copy: Card, fromId: string) => void }) {
  const toast = useToast();
  const chat = useChat();
  // one popover at a time: Card actions (⋯), Move card (the list button), or Move to another board from either
  const [pop, setPop] = useState<"more" | "status" | "moveb-l" | "moveb-r" | null>(null);
  const [delAsk, setDelAsk] = useState(false);
  const ro = useContext(RO);
  const k = d.card;
  const lists = [...data.lists].sort(byPos);
  const guest = d.me.role === "guest";
  const move = (listId: string) => {
    setPop(null);
    if (listId === k.listId) return;
    const there = data.cards.filter((c) => c.listId === listId && c.id !== k.id).sort(byPos);
    // to the end of that list: shown at once; the server picks the key (setCard applies it)
    void setCard({ listId, position: provisionalKey(there.at(-1)?.position ?? null, null) }, { listId });
  };
  const copyLink = async (done?: string) => {
    setPop(null);
    try { await navigator.clipboard.writeText(absHref(cardHref(k.ref))); toast(done ?? linkCopied(cardHref(k.ref))); } catch { toast("Couldn't copy the link."); }
  };
  // ⋯ › Copy ID (1.22.0): the id alone
  const copyId = async () => {
    setPop(null);
    try { await navigator.clipboard.writeText(k.ref); toast(`${k.ref} copied`); } catch { toast("Couldn't copy the id."); }
  };
  // archive and delete close the card; Undo (7 s) puts it back on the board
  const gone = async (call: () => Promise<unknown>, undo: () => Promise<unknown>, msg: string, fail: string) => {
    setPop(null);
    try {
      await call(); onGone(k.id); onClose();
      toast(msg, { label: "Undo", run: () => void undo().then(onRestored, () => toast("Couldn't undo.")) });
    } catch (e) { toast(errMsg(e, fail)); }
  };
  // Copy card (prototype dupCard): "<title> (copy)" right after it; the dialog opens the copy, "<ref> created"
  const copy = async () => {
    setPop(null);
    try { const r = await copyCard<{ card: Card }>(k.id); onCopied(r.card, k.id); toast(`${r.card.ref} created`); } catch (e) { toast(errMsg(e, "Couldn't copy the card.")); }
  };
  // Chat with an agent about this (SPEC §7 Chat): an agent on the card if there is one, with the card attached; with no
  // agent on the board, the prototype's "Connect an agent first"
  const chatAbout = () => {
    setPop(null);
    const agentId = data.cards.find((c) => c.id === k.id)?.agentIds?.[0] ?? data.agents?.[0]?.id ?? null;
    if (!agentId) { toast("Connect an agent first"); return; }
    chat.show(agentId, { type: "card", id: k.id, label: k.title, code: k.ref });
  };
  const archive = () => gone(() => updateCard(k.id, { archived: true }), () => updateCard(k.id, { archived: false }), undoCopy.cardArchived(k.ref), "Couldn't archive the card.");
  // an archived card's ⋯ offers Restore (prototype archiveToggle): it goes back on the board and the card stays open
  const restore = async () => {
    setPop(null);
    try { await updateCard(k.id, { archived: false }); setD((x) => x && { ...x, card: { ...x.card, archivedAt: null } }); onRestored(); toast(`${k.ref} restored`); }
    catch (e) { toast(errMsg(e, "Couldn't restore the card.")); }
  };
  const remove = () => { setDelAsk(false); void gone(() => destroyCard(k.id), () => restoreDeletedCard(k.id), undoCopy.cardDeleted(k.ref), "Couldn't delete the card."); };
  const it = (icon: PName, label: string, run: () => void, cls = "", kbd?: string) => <button type="button" role="menuitem" className={`mi${cls}`} onClick={run}><PI n={icon} />{label}{kbd && <kbd className="end">{kbd}</kbd>}</button>;
  const moved = (ref: string, name: string) => { setPop(null); onGone(k.id); onClose(); toast(ref === k.ref ? `Moved to ${name}.` : `Moved to ${name} as ${ref}. Links to ${k.ref} still open it.`); };
  const escPop = (e: ReactKeyboardEvent) => { if (e.key === "Escape" && pop) { e.stopPropagation(); e.preventDefault(); setPop(null); } };
  // Move card and Card actions: arrow keys, a click outside closes, Esc returns focus to the button (SPEC §10)
  const mStatus = useMenuKeys(pop === "status", () => setPop(null), ".pop .mi"), mMore = useMenuKeys(pop === "more", () => setPop(null), ".pop .mi");
  const listName = lists.find((l) => l.id === k.listId)?.name ?? "List";
  return (
    <div className="mh">
      {/* prototype cm-status: the list name as a bold button that opens "Move card" */}
      <div ref={mStatus.box} className="rel" data-field="list" onKeyDown={(e) => { mStatus.onKeyDown(e); escPop(e); }}>
        <button ref={mStatus.btn} type="button" className="btn sm mhlistbtn" disabled={ro} aria-haspopup="menu" aria-expanded={pop === "status"} onClick={() => setPop(pop === "status" ? null : "status")}>{listName} <PI n="chev" /></button>
        {pop === "status" && (
          <div className="pop" role="menu" aria-label="Move card" style={{ left: 0, top: "calc(100% + 6px)", width: 260 }}>
            <div className="ttl">Move card<button type="button" className="cl" aria-label="Close" onClick={() => setPop(null)}><PI n="x" /></button></div>
            <p className="lbl">List on {d.board.name}</p>
            {lists.map((l, i) => <button key={l.id} type="button" role="menuitemradio" aria-checked={l.id === k.listId} className="mi" autoFocus={i === 0} onClick={() => move(l.id)}>{l.name}{l.id === k.listId && <span className="ck">✓</span>}</button>)}
            {!guest && <><div className="sep" /><button type="button" role="menuitem" className="mi" onClick={() => setPop("moveb-l")}><PI n="arrow" />Another board…</button></>}
          </div>
        )}
        {pop === "moveb-l" && <MoveBoardPop card={k} side="left" onClose={() => setPop(null)} onMoved={moved} />}
      </div>
      {/* 1.22.0 (SPEC §11m item 3, prototype .cidbtn): the id as a quiet copy-link button */}
      <button type="button" className="cidbtn" aria-label={`Copy link to ${k.ref}`} title="Copy link" onClick={() => void copyLink(`Link to ${k.ref} copied`)}><span className="mono">{k.ref}</span><CopyIc /></button>
      {(d.formerly?.length ?? 0) > 0 && <span className="formerly" title={`Links to ${d.formerly!.at(-1)} still open this card`}><span className="mono">{k.ref}</span> · formerly <span className="mono">{d.formerly!.at(-1)}</span></span>}
      {k.archivedAt && <span className="chip c-n">Archived</span>}
      <span className="end" />
      <div ref={mMore.box} className="rel" onKeyDown={(e) => { mMore.onKeyDown(e); escPop(e); }}>
        <button ref={mMore.btn} type="button" className="btn ghost icon" aria-label="Card actions" aria-haspopup="menu" aria-expanded={pop === "more"} onClick={() => setPop(pop === "more" ? null : "more")}><PI n="dots" /></button>
        {pop === "more" && (
          <div className="pop" role="menu" aria-label="Card actions" style={{ right: 0, top: "calc(100% + 6px)", width: 230 }}>
            <div className="ttl">Card actions<button type="button" className="cl" aria-label="Close" onClick={() => setPop(null)}><PI n="x" /></button></div>
            {it("chat", "Chat with an agent about this", chatAbout)}
            {!ro && it("copy", "Copy card", () => void copy())}
            {it("link", "Copy link", () => void copyLink())}
            {it("hash", "Copy ID", () => void copyId())}
            {!ro && <>{!guest && it("arrow", "Move to another board…", () => setPop("moveb-r"))}
            {k.archivedAt ? it("archive", "Restore", () => void restore(), "", "C") : it("archive", "Archive", () => void archive(), "", "C")}
            <div className="sep" />
            {it("trash", "Delete", () => { setPop(null); setDelAsk(true); }, " danger")}</>}
          </div>
        )}
        {pop === "moveb-r" && <MoveBoardPop card={k} side="right" onClose={() => setPop(null)} onMoved={moved} />}
      </div>
      <button type="button" className="btn ghost icon" aria-label="Close card" onClick={onClose}><PI n="x" /></button>
      {/* prototype delCard: confirm first; the card can still be brought back with Undo (SPEC: soft delete + 7 s Undo) */}
      <ConfirmDialog open={delAsk} title={`Delete ${k.ref}?`} body="The card, its comments and its decisions are deleted. Archive it instead if you might need it later." okLabel="Delete card" onCancel={() => setDelAsk(false)} onOk={remove} />
    </div>
  );
}

// two columns that scroll on their own; the divider resizes the right one (drag, or ←/→ in 24 px steps; double-click resets)
const W_KEY = "kumiban.cardCommentsWidth";
function Columns({ left, right, dropping }: { left: ReactNode; right: ReactNode; dropping: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(() => { try { return Number(localStorage.getItem(W_KEY)) || 380; } catch { return 380; } });
  const [drag, setDrag] = useState(false);
  const clamp = (x: number) => Math.max(300, Math.min(x, (box.current?.clientWidth ?? 1000) * 0.6));
  const save = (x: number) => { const v = Math.round(clamp(x)); setW(v); try { localStorage.setItem(W_KEY, String(v)); } catch { /* per-device convenience only */ } };
  const start = (e: React.PointerEvent) => {
    e.preventDefault(); setDrag(true);
    const right = box.current?.getBoundingClientRect().right ?? 0;
    const mv = (ev: PointerEvent) => save(right - ev.clientX);
    const up = () => { setDrag(false); window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  };
  return (
    <div className={`cm${dropping ? " dropping" : ""}`} ref={box} style={{ "--asideW": `${w}px` } as CSSProperties}>
      <div className="dropzone2" aria-hidden="true"><PI n="clip" />Drop files to attach to this card</div>
      <div className="l pscroll">{left}</div>
      <div className={`cmsplit${drag ? " drag" : ""}`} role="separator" aria-orientation="vertical" aria-label="Resize comments and activity" title="Drag to resize · double-click to reset" aria-valuenow={w} aria-valuemin={300} aria-valuemax={Math.round((box.current?.clientWidth ?? 1000) * 0.6)} tabIndex={0}
        onPointerDown={start} onDoubleClick={() => save(380)} onKeyDown={(e) => { if (e.key === "ArrowLeft") { e.preventDefault(); save(w + 24); } if (e.key === "ArrowRight") { e.preventDefault(); save(w - 24); } }} />
      <aside className="r pscroll">{right}</aside>
    </div>
  );
}

function Main({ d, data, ag, setCard, saveDesc, change, reload, upload, uploading, setD, update, reloadBoard }: { d: Detail; data: BoardData; ag: ReturnType<typeof useCardAgents>; setCard: SetCard; saveDesc: (v: string) => Promise<void>; change: Change; reload: () => Promise<void>; upload: (f: File[]) => Promise<void>; uploading: Uploads; setD: SetD; update: UpdateBoard; reloadBoard: () => void }) {
  const k = d.card;
  const toast = useToast();
  const ro = useContext(RO);
  const [title, setTitle] = useState(k.title);
  useEffect(() => setTitle(k.title), [k.title]);
  const pick = useRef<HTMLInputElement>(null);
  const saveTitle = () => { const t = title.trim(); if (!t) { setTitle(k.title); return; } if (t !== k.title) void setCard({ title: t }); };
  // SPEC §7 Card detail: Labels, Due date and Priority show only when set, or once picked from the action buttons (or a
  // shortcut opened the card on that field)
  const [shown, setShown] = useState<Set<string>>(() => new Set(focusNext === "due" || focusNext === "labels" ? [focusNext] : []));
  const [openPop, setOpenPop] = useState<"add" | "due" | "check" | "pri" | null>(() => (focusNext === "due" ? "due" : null));
  const [linking, setLinking] = useState(false); // the Links section's add box (Add → Link, SPEC §5.6)
  const reveal = (f: "labels" | "due" | "priority", sel: string, then?: (el: HTMLElement) => void) => {
    setOpenPop(f === "due" ? "due" : null);
    setShown((x) => new Set([...x, f]));
    setTimeout(() => { const el = document.querySelector<HTMLElement>(`dialog[open] ${sel}`); if (el) { el.focus(); then?.(el); } }, 30);
  };
  const dates = () => reveal("due", "[data-field=due] input", (el) => { try { (el as HTMLInputElement).showPicker(); } catch { /* needs a user gesture in some browsers */ } });
  const addPeople = () => { setOpenPop(null); document.querySelector<HTMLElement>("dialog[open] [data-field=people] .addppl")?.click(); };
  const addAgents = () => { setOpenPop(null); document.querySelector<HTMLElement>("dialog[open] button.addag")?.click(); };
  const members = () => { setOpenPop(null); document.querySelector<HTMLElement>("dialog[open] [data-field=owner] button")?.click(); };
  const priority = () => { setShown((x) => new Set([...x, "priority"])); setOpenPop("pri"); };
  const labels = () => reveal("labels", "[data-field=labels] button.lbladd", (el) => el.click());
  const hasLabels = k.labelIds.some((id) => data.labels.some((l) => l.id === id));
  // prototype cm-check: "Add checklist" with a Title field (filled with "Checklist") and Add; the new list then opens
  // its "Add an item" box
  const [ckTitle, setCkTitle] = useState("Checklist");
  const [addItemFor, setAddItemFor] = useState<string | null>(null);
  const addChecklist = async () => {
    const title = ckTitle.trim() || "Checklist";
    pop(null); setCkTitle("Checklist");
    try { const r = await createChecklist<{ checklist: Checklist }>(k.id, { title }); setD((x) => x && { ...x, checklists: [...x.checklists, r.checklist] }); setAddItemFor(r.checklist.id); }
    catch (e) { toast(errMsg(e, "Couldn't add the checklist.")); }
  };
  const due = k.dueDate ? dueState(k.dueDate, k.done) : null;
  const [bump, setBump] = useState(0); // marking it done bounces and glows the ring (prototype .ring.bump); a new key replays it
  // the Due date row shows while the date popover is open or once a date is set: closing it without a date (Escape,
  // ✕, Remove date) leaves no empty "Set a date" row, and focus goes back to the Dates button
  const pop = (n: "add" | "due" | "check" | "pri" | null) => {
    if (openPop === "due" && n !== "due" && !k.dueDate) setTimeout(() => document.querySelector<HTMLElement>("dialog[open] [data-dates]")?.focus(), 0);
    setOpenPop(n);
  };
  const Ttl = ({ t }: { t: string }) => <div className="ttl">{t}<button type="button" className="cl" aria-label="Close" onClick={() => pop(null)}><PI n="x" /></button></div>;
  const escPop = (e: ReactKeyboardEvent) => { if (e.key === "Escape" && openPop) { e.stopPropagation(); e.preventDefault(); pop(null); } };
  const mAdd = useMenuKeys<HTMLSpanElement>(openPop === "add", () => pop(null), ".pop .mi"), mPri = useMenuKeys(openPop === "pri", () => pop(null), ".pop .mi");
  const setDue = (days: number) => { const t = new Date(); t.setDate(t.getDate() + days); const v = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; void setCard({ dueDate: v }); };
  return (<>
    <div className={`ttlrow${k.done ? " done" : ""}`}>
      {!ro && <button type="button" className="cdone" role="checkbox" aria-checked={k.done} aria-label={k.done ? "Mark incomplete" : "Mark complete"} title={k.done ? "Mark incomplete" : "Mark complete"} onClick={() => { if (!k.done) setBump((n) => n + 1); void setCard({ done: !k.done }); }}><span key={bump} className={`ring${bump ? " bump" : ""}`}><Chk /></span></button>}
      <textarea className="in plain cdt" aria-label="Title" readOnly={ro} rows={1} maxLength={500} value={title} onChange={(e) => setTitle(e.target.value)} onBlur={saveTitle}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } if (e.key === "Escape") { e.stopPropagation(); setTitle(k.title); } }} />
    </div>
    <CardWorking cardId={k.id} cardRef={k.ref} d={ag.d} reload={ag.load} />
    {/* SPEC §7 Card detail: Add ▸ (Labels, Dates, Checklist, Members, Priority, Attachment, Link §5.6), Dates, Checklist, Members, Attachment */}
    {!ro && <div className="acts" onKeyDown={escPop}>
      <span ref={mAdd.box} className="rel" onKeyDown={mAdd.onKeyDown}>
        <button ref={mAdd.btn} type="button" className="btn sm" aria-haspopup="menu" aria-expanded={openPop === "add"} onClick={() => pop(openPop === "add" ? null : "add")}><PI n="plus" />Add</button>
        {openPop === "add" && (
          <div className="pop" role="menu" aria-label="Add to card" style={{ left: 0, top: "calc(100% + 6px)", width: 240 }}>
            <Ttl t="Add to card" />
            {(data.labels.length > 0 || data.can.edit) && <button type="button" role="menuitem" className="mi" autoFocus onClick={() => { pop(null); labels(); }}><PI n="tagi" />Labels</button>}
            <button type="button" role="menuitem" className="mi" onClick={dates}><PI n="clock" />Dates</button>
            <button type="button" role="menuitem" className="mi" onClick={() => pop("check")}><PI n="list" />Checklist</button>
            <button type="button" role="menuitem" className="mi" onClick={members}><PI n="users" />Owner</button>
            {d.me.role !== "guest" && <button type="button" role="menuitem" className="mi" onClick={addPeople}><PI n="users" />People</button>}
            {d.me.role !== "guest" && <button type="button" role="menuitem" className="mi" onClick={addAgents}><Icon n="agent" size={15} />Agents</button>}
            <button type="button" role="menuitem" className="mi" onClick={priority}><PI n="flag" />Priority</button>
            <button type="button" role="menuitem" className="mi" onClick={() => { pop(null); pick.current?.click(); }}><PI n="clip" />Attachment</button>
            <button type="button" role="menuitem" className="mi" onClick={() => { pop(null); setLinking(true); }}><PI n="link" />Link</button>
          </div>
        )}
      </span>
      <button type="button" className="btn sm" data-dates onClick={dates}><PI n="clock" />Dates</button>
      <span className="rel">
        <button type="button" className="btn sm" aria-haspopup="dialog" aria-expanded={openPop === "check"} onClick={() => pop(openPop === "check" ? null : "check")}><PI n="list" />Checklist</button>
        {openPop === "check" && (
          <div className="pop" role="dialog" aria-label="Add checklist" style={{ left: 0, top: "calc(100% + 6px)", width: 260 }}>
            <Ttl t="Add checklist" />
            <form className="stack ckpop" onSubmit={(e) => { e.preventDefault(); void addChecklist(); }}>
              <label className="f">Title<input className="in" value={ckTitle} maxLength={200} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setCkTitle(e.target.value)} /></label>
              <button type="submit" className="btn pri">Add</button>
            </form>
          </div>
        )}
      </span>
      <button type="button" className="btn sm" onClick={members}><PI n="users" />Owner</button>
      <button type="button" className="btn sm" onClick={() => pick.current?.click()}><PI n="clip" />Attachment</button>
      <input ref={pick} type="file" multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void upload(f); }} />
    </div>}
    <div className="fields">
      <OwnerPill people={d.people} ownerId={k.ownerId ?? null} ro={ro} onPick={(v) => void setCard({ ownerId: v })} />
      <PeopleField people={d.people} ids={k.peopleIds ?? []} ownerId={k.ownerId ?? null} board={d.board.name} cardRef={k.ref} canEdit={!ro && d.me.role !== "guest" && data.can.edit}
        onAdd={(id) => void change((x) => ({ ...x, card: { ...x.card, peopleIds: [...(x.card.peopleIds ?? []), id] } }), () => addCardPerson(k.id, id))}
        onRemove={(id) => void change((x) => ({ ...x, card: { ...x.card, peopleIds: (x.card.peopleIds ?? []).filter((u) => u !== id) } }), () => removeCardPerson(k.id, id))} />
      <CardAgentsField cardId={k.id} cardRef={k.ref} d={ag.d} reload={ag.load} canEdit={!ro} />
      {/* prototype: one wrapping row: Owner, People, Agents, then Labels, Due date and Priority (each when set) */}
      {(hasLabels || shown.has("labels")) && <CardLabels card={k} data={data} setCard={setCard} update={update} reloadBoard={reloadBoard} />}
      {(k.dueDate || openPop === "due") && <div className="field" data-field="due" onKeyDown={escPop}><span>Due date</span><div className="rel row duerow">
        {k.dueDate && <button type="button" className={`cbx${k.done ? " on" : ""}`} role="checkbox" aria-checked={k.done} aria-label="Complete" disabled={ro} onClick={() => void setCard({ done: !k.done })}><Chk w={3.4} /></button>}
        <button type="button" className="chipbtn" disabled={ro} aria-haspopup="dialog" aria-expanded={openPop === "due"} onClick={() => pop(openPop === "due" ? null : "due")}>
          {k.dueDate ? fmtDue(k.dueDate) : "Set a date"}{due === "late" && <span className="badge2 pill b-bad">Overdue</span>}{due === "ok" && <span className="badge2 pill b-ok">Complete</span>}<PI n="chev" /></button>
        {openPop === "due" && (
          <div className="pop" role="dialog" aria-label="Due date" style={{ left: 0, top: "calc(100% + 6px)", width: 260 }}>
            <Ttl t="Due date" />
            <div className="duepop">
              <input className="in" type="date" aria-label="Due date" autoFocus value={k.dueDate ?? ""} onChange={(e) => void setCard({ dueDate: e.target.value || null })} />
              <div className="row wrap">{([["Today", 0], ["Tomorrow", 1], ["In 3 days", 3], ["Next week", 7]] as const).map(([l, n]) => <button key={l} type="button" className="chipbtn" onClick={() => setDue(n)}>{l}</button>)}</div>
              {k.dueDate && <button type="button" className="btn sm danger" onClick={() => { pop(null); document.querySelector<HTMLElement>("dialog[open] [data-dates]")?.focus(); void setCard({ dueDate: null }); }}>Remove date</button>}
            </div>
          </div>
        )}
      </div></div>}
      {(k.priority !== "none" || shown.has("priority")) && <div className="field" data-field="priority" onKeyDown={escPop}><span>Priority</span><div ref={mPri.box} className="rel" onKeyDown={mPri.onKeyDown}>
        {/* prototype cm-pri: a chip button with the level's chip; the pop lists each level as its chip, ✓ on the current one */}
        <button ref={mPri.btn} type="button" className="chipbtn prib" disabled={ro} aria-haspopup="menu" aria-expanded={openPop === "pri"} aria-label={`Priority: ${PRIORITY[k.priority]}`} onClick={() => pop(openPop === "pri" ? null : "pri")}>{k.priority !== "none" && <PriChip p={k.priority} />}<PI n="chev" /></button>
        {openPop === "pri" && (
          <div className="pop" role="menu" aria-label="Priority" style={{ left: 0, top: "calc(100% + 6px)", width: 220 }}>
            <Ttl t="Priority" />
            {(["none", "low", "high", "urgent"] as Priority[]).map((p, i) => <button key={p} type="button" role="menuitemradio" aria-checked={k.priority === p} className="mi" autoFocus={i === 0} onClick={() => { pop(null); if (p !== k.priority) void setCard({ priority: p }); }}>{p === "none" ? <span className="chip c-n">None</span> : <PriChip p={p} />}{k.priority === p && <span className="ck">✓</span>}</button>)}
          </div>
        )}
      </div></div>}
    </div>
    <CardDecisions cardId={k.id} me={d.me.id} ro={ro} />
    <Description card={k} onSave={saveDesc} />
    <Attachments d={d} setD={setD} reload={reload} uploading={uploading} onAdd={() => pick.current?.click()} />
    <CardLinks cardId={k.id} ro={ro} links={d.links ?? []} adding={linking} setAdding={setLinking} onChange={(f) => setD((x) => x && { ...x, links: f(x.links ?? []) })} />
    <Checklists d={d} data={data} change={change} reload={reload} setD={setD} addFor={addItemFor} reloadBoard={reloadBoard} />
    <CardCost cardId={k.id} role={d.me.role} agents={(k.agentIds ?? []).map((id) => d.agents?.find((a) => a.id === id) ?? { id, name: "Agent" })} />
  </>);
}

/* ---------- labels (prototype cm-labels): the card's labels as colour bars and a + that opens the picker: every board
   label as a full-width bar with a check, Edit labels, and "Create a new label" ---------- */
// shown even before the board has any labels, so the first one can be made here; guests only toggle existing ones
function CardLabels({ card: k, data, setCard, update, reloadBoard }: { card: Card; data: BoardData; setCard: SetCard; update: UpdateBoard; reloadBoard: () => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const ls = [...data.labels].sort(byPos);
  // ids of labels deleted meanwhile would make the server refuse the whole change
  const lab = k.labelIds.filter((id) => ls.some((l) => l.id === id));
  const toggle = (id: string) => setCard({ labelIds: lab.includes(id) ? lab.filter((x) => x !== id) : [...lab, id] });
  const create = async () => {
    const n = name.trim();
    if (!n) return;
    setBusy(true);
    try { const l = await findOrCreateLabel(data, update, n); setName(""); if (!lab.includes(l.id)) await setCard({ labelIds: [...lab, l.id] }); }
    catch (e) { toast(errMsg(e, "Couldn't create the label.")); } finally { setBusy(false); }
  };
  const ro = useContext(RO);
  if (!ls.length && !data.can.edit) return null;
  if (ro && !lab.length) return null; // read-only: an empty field is left out
  const tc = (c: string) => ({ "--tc": colorVar(c) }) as CSSProperties;
  return (
    <div className="field" data-field="labels" onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); e.preventDefault(); setOpen(false); } }}><span id={`cl-${k.id}`}>Labels</span>
      <div className="row wrap lblfield" role="group" aria-labelledby={`cl-${k.id}`}>
        {ls.filter((l) => lab.includes(l.id)).map((l) => <button key={l.id} type="button" className="lbar lbig" style={tc(l.color)} disabled={ro} aria-haspopup="dialog" onClick={() => setOpen(true)}>{l.name || "Unnamed"}</button>)}
        {!ro && <span className="rel">
          <button type="button" className="chipbtn lbladd" aria-label="Edit labels" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>+</button>
          {open && (
            <div className="pop lblpop" role="dialog" aria-label="Labels" style={{ left: 0, top: "calc(100% + 6px)", width: 270 }}>
              <div className="ttl">Labels<button type="button" className="cl" aria-label="Close" onClick={() => setOpen(false)}><PI n="x" /></button></div>
              {ls.map((l, i) => (
                <button key={l.id} type="button" className="mi" aria-pressed={lab.includes(l.id)} autoFocus={i === 0} onClick={() => void toggle(l.id)}>
                  <span className="lbar lpick" style={tc(l.color)}>{l.name || "Unnamed"}</span><span className="lck" aria-hidden="true">{lab.includes(l.id) ? "✓" : ""}</span>
                </button>
              ))}
              {data.can.edit && (<>
                {ls.length > 0 && <><div className="sep" /><button type="button" className="mi" onClick={() => { setOpen(false); setEditing(true); }}><PI n="edit" />Edit labels</button></>}
                <form className="lnew" onSubmit={(e) => { e.preventDefault(); void create(); }}>
                  <input className="in sm" value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_LABEL} placeholder="Create a new label" aria-label="Create a new label" autoFocus={!ls.length} disabled={busy} />
                </form>
              </>)}
            </div>
          )}
        </span>}
      </div>
      {editing && <LabelsDialog data={data} update={update} reload={reloadBoard} onClose={() => setEditing(false)} />}
    </div>
  );
}

/* ---------- description: Markdown, Write / Preview, toolbar, shortcuts ---------- */
function Description({ card, onSave }: { card: Card; onSave: (v: string) => Promise<void> }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(card.description);
  const [preview, setPreview] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const refs = useRefLinks(), refClick = useRefClick();
  const html = useMemo(() => renderMarkdown(card.description, refs), [card.description, refs]);
  const mdRef = useRef<HTMLDivElement>(null);
  useLinkChips(mdRef, edit ? "" : html);
  const ro = useContext(RO);
  const toast = useToast();
  const [sec, setSec] = useState<string | null>(null);
  const open = () => { if (ro) return; setV(card.description); setPreview(false); setSec(null); setEdit(true); };
  const save = async () => {
    if (v === card.description) { setEdit(false); return; }
    try { await onSave(v); setEdit(false); setSec(null); }
    catch (e) { const m = secretText(e); if (m) { setSec(m); setPreview(false); requestAnimationFrame(() => ta.current?.focus()); } else toast(errMsg(e, "Couldn't save the description.")); }
  };
  // toolbar buttons and shortcuts (prototype mdApply, md-format.ts): the selection stays where the prototype puts it
  const fmt = (k: MdFormat) => {
    const t = ta.current; if (!t) return;
    const r = mdFormat(v, t.selectionStart, t.selectionEnd, k);
    setV(r.value);
    requestAnimationFrame(() => { t.focus(); t.setSelectionRange(r.start, r.end); });
  };
  const keys = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === "Enter") { e.preventDefault(); void save(); return; }
    if (mod && e.key.toLowerCase() === "b") { e.preventDefault(); fmt("bold"); return; }
    if (mod && e.key.toLowerCase() === "i") { e.preventDefault(); fmt("ital"); return; }
    if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); fmt("link"); return; }
    if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); setEdit(false); return; }
    // Enter continues a list; Enter on an empty item ends it
    if (e.key === "Enter" && !e.shiftKey) {
      const t = e.currentTarget, s = v.lastIndexOf("\n", t.selectionStart - 1) + 1, cur = v.slice(s, t.selectionStart);
      const m = /^(\s*)([-*] \[[ xX]\] |[-*] |(\d+)\. )/.exec(cur);
      if (!m) return;
      e.preventDefault();
      if (cur.trim() === m[2]?.trim()) { setV(v.slice(0, s) + v.slice(t.selectionStart)); return; }
      const bullet = m[3] ? `${Number(m[3]) + 1}. ` : (m[2] ?? "").replace(/\[[xX]\]/, "[ ]");
      const ins = `\n${m[1]}${bullet}`, at = t.selectionStart;
      setV(v.slice(0, at) + ins + v.slice(t.selectionEnd));
      requestAnimationFrame(() => t.setSelectionRange(at + ins.length, at + ins.length));
    }
  };
  // prototype MDB: the app's icons, not text glyphs or emoji; a separator before the list group and before Link
  const TB: [MdFormat, PName, string, boolean?][] = [
    ["h", "fH", "Heading"], ["bold", "fBold", "Bold (Ctrl+B)"], ["ital", "fItal", "Italic (Ctrl+I)"], ["strike", "fStrike", "Strikethrough"],
    ["ul", "fUl", "Bulleted list", true], ["ol", "fOl", "Numbered list"], ["task", "fTask", "Checklist"],
    ["link", "fLink", "Link (Ctrl+K)", true], ["code", "code", "Code"], ["quote", "fQuote", "Quote"], ["hr", "fHr", "Divider"],
  ];
  return (
    <section className="sec2" aria-labelledby="cd-desc"><span className="ico"><PI n="lines" /></span><div className="bd">
      <div className="hd"><h3 id="cd-desc" className="grow">Description</h3>{!ro && !edit && card.description && <button type="button" className="btn sm" onClick={open}>Edit</button>}</div>
      {!edit ? (card.description
        // safe: markdown.ts escapes raw HTML, drops images and unsafe links (tested in test/card-detail.test.ts)
        ? <div ref={mdRef} className="md descv mdx" title={ro ? undefined : "Click to edit"} onClick={(e) => { refClick(e); if (!(e.target as HTMLElement).closest("a, button")) open(); }} dangerouslySetInnerHTML={{ __html: html }} />
        : ro ? <p className="t2 muted">No description.</p> : <button type="button" className="descempty" onClick={open}>Add a more detailed description…</button>)
        : (<>
          {/* prototype descEditor: one framed editor; the toolbar on top with Write / Preview on its right (disabled in
              Preview); a borderless textarea */}
          <div className={`mded${preview ? " pv" : ""}`}>
            <div className="mdbar" role="toolbar" aria-label="Formatting">
              {TB.map(([k, g, l, sep]) => <Fragment key={k}>{sep && <span className="mdsep" aria-hidden="true" />}<button type="button" className="mdb" aria-label={l} title={l} disabled={preview} onMouseDown={(e) => e.preventDefault()} onClick={() => fmt(k)}><PI n={g} /></button></Fragment>)}
              <span className="grow" />
              <div className="seg mdseg" role="tablist" aria-label="Description editor">
                <button type="button" role="tab" className={preview ? "" : "on"} aria-selected={!preview} onClick={() => setPreview(false)}>Write</button>
                <button type="button" role="tab" className={preview ? "on" : ""} aria-selected={preview} onClick={() => setPreview(true)}>Preview</button>
              </div>
            </div>
            {preview
              ? (v.trim() ? <div className="md mdprev mdx" onClick={refClick} dangerouslySetInnerHTML={{ __html: renderMarkdown(v, refs) }} /> : <div className="mdprev mdx"><p className="muted">Nothing to preview.</p></div>)
              : <textarea ref={ta} className="mdta" aria-label="Description" autoFocus rows={7} maxLength={20000} value={v} placeholder="Add a more detailed description… Markdown works: **bold**, - lists, [links](https://…)" aria-invalid={sec ? true : undefined} aria-describedby={sec ? "cd-desc-sec" : undefined} onChange={(e) => { setV(e.target.value); setSec(null); }} onKeyDown={keys} />}
          </div>
          {sec && <SecretErr text={sec} id="cd-desc-sec" />}
          <div className="row mdfoot"><button type="button" className="btn pri sm" onClick={() => void save()}>Save</button><button type="button" className="btn sm ghost" onClick={() => setEdit(false)}>Cancel</button><span className="grow" /><span className="t1 muted">Markdown supported · ⌘/Ctrl+Enter to save</span></div>
        </>)}
    </div></section>
  );
}

/* ---------- attachments ---------- */
// a picture thumbnail only for images; every other file gets its type tile (file-tile.tsx)
function FileTile({ a, big }: { a: Pick<Attachment, "previewUrl" | "fileName" | "mime">; big?: boolean }) {
  return a.previewUrl ? <img className="fthumb" src={a.previewUrl} alt="" loading="lazy" /> : <FtTile name={a.fileName} mime={a.mime} big={big} />;
}
// ?file=<name> (a copied file link) opens that file's viewer once the card loads; a card file wins over a comment's.
// Closing the viewer drops the parameter.
function useFileParam(files: Attachment[], setView: (i: number) => void, before: Attachment[] = []) {
  const [sp, setSp] = useSearchParams();
  const want = sp.get("file");
  useEffect(() => {
    if (!want || before.some((f) => f.fileName === want)) return;
    const i = files.findIndex((f) => f.fileName === want);
    if (i >= 0) setView(i);
  }, [want, files.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return () => { if (want) setSp((p) => { const n = new URLSearchParams(p); n.delete("file"); return n; }, { replace: true }); };
}
async function download(a: Pick<Attachment, "id">, toast: (m: string) => void) {
  try { const r = await loadFileUrl<{ url: string }>(a.id); window.location.assign(r.url); } catch (e) { toast(errMsg(e, "Couldn't get the file.")); }
}

function Attachments({ d, setD, reload, uploading, onAdd }: { d: Detail; setD: SetD; reload: () => Promise<void>; uploading: Uploads; onAdd: () => void }) {
  const ro = useContext(RO);
  const toast = useToast();
  const [view, setView] = useState<number | null>(null);
  const closeFile = useFileParam(d.attachments, setView);
  const remove = async (a: Attachment) => {
    try {
      await deleteAttachment(a.id);
      setD((x) => x && { ...x, attachments: x.attachments.filter((y) => y.id !== a.id) });
      toast(undoCopy.fileRemoved(a.fileName), { label: "Undo", run: () => void restoreAttachment(a.id).then(reload, () => toast("Couldn't undo.")) });
    } catch (e) { toast(errMsg(e, "Couldn't remove the file.")); }
  };
  if (!d.attachments.length && !uploading.list.length) return null;
  return (
    <section className="sec2" aria-labelledby="cd-att"><span className="ico"><PI n="clip" /></span><div className="bd">
      <div className="hd"><h3 id="cd-att" className="grow">Attachments</h3>{!ro && <button type="button" className="btn sm" onClick={onAdd}>Add</button>}</div>
      {uploading.list.length > 0 && <ul className="staged" aria-label="Uploads">{uploading.list.map((u) => <UpChip key={u.id} x={u} ups={uploading} />)}</ul>}
      <ul className="arows">
        {d.attachments.map((a, i) => (
          <li key={a.id} className="arow">
            <button type="button" className="th" onClick={() => setView(i)} aria-label={`Open ${a.fileName}`}><FileTile a={a} /></button>
            <div className="grow">
              <button type="button" className="addc aname" onClick={() => setView(i)}>{a.fileName}</button>
              <div className="ameta">{a.size ? `${fmtSize(a.size)} · ` : ""}{!ro && <button type="button" className="lnk" aria-label={`Remove ${a.fileName}`} onClick={() => void remove(a)}>Remove</button>}</div>
            </div>
          </li>
        ))}
      </ul>
      {view !== null && <Viewer files={d.attachments} at={view} setAt={(i) => { setView(i); if (i === null) closeFile(); }} link={(f) => fileHref(d.card.ref, f.fileName)} />}
    </div></section>
  );
}

// the file viewer (prototype viewerModal): name and size, "‹ 1 / n ›", Copy link and × in the header; images full size,
// other files as their tile with a hint and Download (SPEC §6c); ←/→ page through the item's files
// the file viewer (prototype viewFile): name, size, ‹ n/m ›, Copy link. Card files fetch an inline address; a file that
// comes with its own signed `url` (a decision's) uses that. `link` is the address Copy link copies.
export type ViewFile = Pick<Attachment, "id" | "fileName" | "mime" | "size" | "previewUrl"> & { url?: string };
export function Viewer({ files, at, setAt, link }: { files: ViewFile[]; at: number; setAt: (i: number | null) => void; link: (f: ViewFile) => string }) {
  const toast = useToast();
  const a = files[at];
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!a?.previewUrl) return;
    if (a.url) { setUrl(a.url); return; }
    const pv = a.previewUrl;
    loadInlineFileUrl<{ url: string }>(a.id).then((r) => setUrl(r.url), () => setUrl(pv));
  }, [a?.id, a?.previewUrl, a?.url]); // by value: a decision's file list is rebuilt on every render
  if (!a) return null;
  const n = files.length;
  const go = (d: number) => setAt((at + d + n) % n);
  return (
    <Dialog open onClose={() => setAt(null)} label={a.fileName} className="lg viewer">
      <div className="mh vhead" onKeyDown={(e) => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); }}>
        <b className="ell">{a.fileName}</b><span>{a.size ? fmtSize(a.size) : ""}</span>
        <span className="end row vctl">
          {n > 1 && <><button type="button" className="btn sm" aria-label="Previous file" onClick={() => go(-1)}>‹</button><span className="t2">{at + 1} / {n}</span><button type="button" className="btn sm" aria-label="Next file" onClick={() => go(1)}>›</button></>}
          <button type="button" className="btn sm ghost" onClick={() => void navigator.clipboard.writeText(absHref(link(a))).then(() => toast(linkCopied(link(a))), () => toast("Couldn't copy the link."))}><Icon n="link" size={14} />Copy link</button>
          <button type="button" className="btn ghost icon" aria-label="Close" onClick={() => setAt(null)}><PI n="x" /></button>
        </span>
      </div>
      <div className="vbody" onKeyDown={(e) => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); }}>
        {a.previewUrl ? (url ? <img className="fadeimg" src={url} alt={a.fileName} /> : <span className="skimg vskel" role="status" aria-label={`Loading ${a.fileName}`} />) : (
          <div className="vfile"><FileTile a={a} big /><b>{a.fileName}</b><span className="mut">{fmtSize(a.size)} · This file type can't be previewed.</span><button type="button" className="btn pri sm" onClick={() => { if (a.url) window.location.assign(a.url); else void download(a, toast); }}>Download</button></div>
        )}
      </div>
    </Dialog>
  );
}

/* ---------- checklists: drag within and between, Alt+↑/↓, hide checked, undo ---------- */
const I = (id: string) => `i:${id}`, CL = (id: string) => `cl:${id}`;
function Checklists({ d, data, change, reload, setD, addFor, reloadBoard }: { d: Detail; data: BoardData; change: Change; reload: () => Promise<void>; setD: SetD; addFor: string | null; reloadBoard: () => void }) {
  const toast = useToast();
  const [conv, setConv] = useState<ChecklistItem | null>(null); // Convert to card (1.22.0)
  const sensors = useDragSensors(5, sortableKeyboardCoordinates);
  const lists = [...d.checklists].sort(byPos);
  const itemsOf = (l: Checklist) => [...l.items].sort(byPos);
  // put an item at index `to` of checklist `target`: one PATCH naming its new neighbours (and checklistId when it changes
  // list); shown at once with a provisional key, which the server's answer replaces
  const place = (item: ChecklistItem, target: Checklist, to: number, crossed = false) => {
    const rest = itemsOf(target).filter((x) => x.id !== item.id), prev = rest[to - 1], next = rest[to];
    const moved = { ...item, checklistId: target.id, position: provisionalKey(prev?.position ?? null, next?.position ?? null) };
    const keys = (x: Detail, got: Placed[]) => ({ ...x, checklists: x.checklists.map((l) => ({ ...l, items: withKeys(l.items, got) })) });
    void change((x) => ({ ...x, checklists: x.checklists.map((l) => ({ ...l, items: [...l.items.filter((y) => y.id !== item.id), ...(l.id === target.id ? [moved] : [])] })) }),
      // a refused move across checklists rolls back to the state after the live gap moved it, so reload the truth too
      () => updateChecklistItem<{ item: ChecklistItem; renumbered: Placed[] }>(item.id, { ...placeAt(prev, next), ...(item.checklistId !== target.id ? { checklistId: target.id } : {}) })
        .then((r) => setD((x) => x && keys(x, [{ id: item.id, position: r.item.position }, ...r.renumbered])), (e: unknown) => { if (crossed) void reload(); throw e; }));
  };
  // as on the board (prototype .ci.dragghost): a lifted copy follows the pointer, the item's place stays as a 36 px gap,
  // and crossing into another checklist opens the gap there now (onOver moves it locally; the drop saves it)
  const [active, setActive] = useState<string | null>(null);
  const snap = useRef<Detail | null>(null);
  const all = (x: Detail) => x.checklists.flatMap((l) => l.items);
  const onStart = (e: DragStartEvent) => { snap.current = d; setActive(String(e.active.id)); };
  const onOver = (e: DragOverEvent) => {
    const a = String(e.active.id), o = e.over ? String(e.over.id) : null;
    if (!o || a === o) return;
    const item = all(d).find((x) => I(x.id) === a);
    const over = o.startsWith("i:") ? all(d).find((x) => I(x.id) === o) : undefined;
    const target = over ? over.checklistId : o.startsWith("cl:") ? o.slice(3) : null;
    if (!item || !target || target === item.checklistId) return;
    const t = d.checklists.find((l) => l.id === target);
    if (!t) return;
    const there = itemsOf(t), i = over ? there.findIndex((x) => x.id === over.id) : there.length;
    const position = provisionalKey(there[i - 1]?.position ?? null, there[i]?.position ?? null); // shown only; the drop saves it
    const moved = { ...item, checklistId: target, position };
    setD((x) => x && { ...x, checklists: x.checklists.map((l) => ({ ...l, items: [...l.items.filter((y) => y.id !== item.id), ...(l.id === target ? [moved] : [])] })) });
  };
  const cancel = () => { setActive(null); const s = snap.current; snap.current = null; if (s) setD(s); };
  const onEnd = (e: DragEndEvent) => {
    const s = snap.current; snap.current = null; setActive(null);
    const a = String(e.active.id), o = e.over ? String(e.over.id) : null;
    const orig = s && all(s).find((x) => I(x.id) === a), cur = all(d).find((x) => I(x.id) === a);
    if (!s || !orig || !cur) return;
    if (!o) { setD(s); return; }
    let t: Checklist | undefined, to = 0;
    if (o.startsWith("cl:")) { t = d.checklists.find((l) => CL(l.id) === o); to = t ? itemsOf(t).filter((x) => x.id !== cur.id).length : 0; }
    else if (o === a) { t = d.checklists.find((l) => l.id === cur.checklistId); to = t ? itemsOf(t).findIndex((x) => x.id === cur.id) : 0; }
    else {
      const over = all(d).find((x) => I(x.id) === o);
      t = over && d.checklists.find((l) => l.id === over.checklistId);
      to = t && over ? itemsOf(t).findIndex((x) => x.id === over.id) : 0; // dropping on an item takes its place
    }
    if (!t) { setD(s); return; }
    if (o === a && t.id === orig.checklistId) { setD(s); return; } // picked up and put back
    place(orig, t, Math.max(0, to), t.id !== orig.checklistId);
  };
  const activeItem = active ? all(d).find((x) => I(x.id) === active) : undefined;
  const keyMove = (item: ChecklistItem, dir: -1 | 1) => {
    const t = d.checklists.find((l) => l.id === item.checklistId);
    if (!t) return;
    const seq = itemsOf(t), i = seq.findIndex((x) => x.id === item.id), to = i + dir;
    if (to < 0 || to >= seq.length) return;
    place(item, t, to);
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={onStart} onDragOver={onOver} onDragEnd={onEnd} onDragCancel={cancel}
      accessibility={{ screenReaderInstructions: { draggable: "To move a checklist item, press Space, use the arrow keys, then Space to drop. Alt+Up and Alt+Down also move it." } }}>
      {lists.map((l) => <ChecklistBox key={l.id} l={l} items={itemsOf(l)} adding0={addFor === l.id} change={change} reload={reload} setD={setD} toast={toast} keyMove={keyMove} onConvert={setConv} />)}
      {conv && <ConvertDialog d={d} data={data} item={conv} onClose={() => setConv(null)} reload={reload} reloadBoard={reloadBoard} />}
      <DragOverlay dropAnimation={ITEM_LAND}>
        {activeItem ? <div className={`ci dragghost${activeItem.done ? " done" : ""}`} aria-hidden="true"><span className={`cbx${activeItem.done ? " on" : ""}`}><Chk w={3.4} /></span><span className="itxt">{activeItem.text}</span></div> : null}
      </DragOverlay>
    </DndContext>
  );
}

function ChecklistBox({ l, items, adding0, change, reload, setD, toast, keyMove, onConvert }: { l: Checklist; items: ChecklistItem[]; adding0: boolean; change: Change; reload: () => Promise<void>; setD: SetD; toast: ReturnType<typeof useToast>; keyMove: (i: ChecklistItem, dir: -1 | 1) => void; onConvert: (i: ChecklistItem) => void }) {
  const ro = useContext(RO);
  const drop = useDroppable({ id: CL(l.id) });
  const [adding, setAdding] = useState(adding0);
  const [draft, setDraft] = useState("");
  const done = items.filter((i) => i.done).length;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  const setList = (p: Partial<Checklist>) => change((x) => ({ ...x, checklists: x.checklists.map((y) => (y.id === l.id ? { ...y, ...p } : y)) }), () => updateChecklist(l.id, p));
  const remove = async () => {
    try {
      await deleteChecklist(l.id);
      setD((x) => x && { ...x, checklists: x.checklists.filter((y) => y.id !== l.id) });
      toast(undoCopy.checklistDeleted(l.title), { label: "Undo", run: () => void restoreChecklist(l.id).then(reload, () => toast("Couldn't undo.")) });
    } catch (e) { toast(errMsg(e, "Couldn't delete the checklist.")); }
  };
  const add = async () => {
    const t = draft.trim(); if (!t) return;
    setDraft("");
    try { const r = await createChecklistItem<{ item: ChecklistItem }>(l.id, { text: t }); setD((x) => x && { ...x, checklists: x.checklists.map((y) => (y.id === l.id ? { ...y, items: [...y.items, r.item] } : y)) }); }
    catch (e) { setDraft(t); toast(errMsg(e, "Couldn't add the item.")); }
  };
  const shown = l.hideChecked ? items.filter((i) => !i.done) : items;
  const [title, setTitle] = useState(l.title);
  useEffect(() => setTitle(l.title), [l.title]);
  const saveTitle = () => { const v = title.trim(); if (!v) { setTitle(l.title); return; } if (v !== l.title) void setList({ title: v }); };
  return (
    <section className="sec2 ckl" aria-label={`Checklist ${l.title}`}><span className="ico"><PI n="list" /></span><div className="bd">
      <div className="hd">
        <input className="in plain grow cktitle" aria-label="Checklist title" readOnly={ro} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} onBlur={saveTitle}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { e.stopPropagation(); setTitle(l.title); } }} />
        {done > 0 && <button type="button" className="btn sm" aria-pressed={l.hideChecked} onClick={() => void setList({ hideChecked: !l.hideChecked })}>{l.hideChecked ? `Show checked items (${done})` : "Hide checked items"}</button>}
        {!ro && <button type="button" className="btn sm" onClick={() => void remove()}>Delete</button>}
      </div>
      <div className="prog" role="progressbar" aria-label={`${l.title} progress`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span className="n">{pct}%</span><span className={`bar${items.length && done === items.length ? " full" : ""}`}><i style={{ width: `${pct}%` }} /></span></div>
      <ul ref={drop.setNodeRef} className="items">
        <SortableContext items={shown.map((i) => I(i.id))} strategy={verticalListSortingStrategy}>
          {shown.map((i) => <Item key={i.id} i={i} at={items.indexOf(i)} count={items.length} change={change} reload={reload} setD={setD} toast={toast} keyMove={keyMove} onConvert={onConvert} />)}
        </SortableContext>
      </ul>
      {l.hideChecked && items.length > 0 && done === items.length && <div className="ckall">Everything in this checklist is complete!</div>}
      {ro ? null : adding
        ? <form className="additem" onSubmit={(e) => { e.preventDefault(); void add(); }}>
            <textarea className="in" aria-label="New checklist item" placeholder="Add an item" autoFocus rows={2} maxLength={500} value={draft} onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void add(); } if (e.key === "Escape") { e.stopPropagation(); setAdding(false); } }} />
            <div className="row"><button type="submit" className="btn pri sm">Add</button><button type="button" className="btn sm ghost" onClick={() => setAdding(false)}>Cancel</button></div>
          </form>
        : <div><button type="button" className="btn sm" onClick={() => setAdding(true)}>Add an item</button></div>}
    </div></section>
  );
}

function Item({ i, at, count, change, reload, setD, toast, keyMove, onConvert }: { i: ChecklistItem; at: number; count: number; change: Change; reload: () => Promise<void>; setD: SetD; toast: ReturnType<typeof useToast>; keyMove: (i: ChecklistItem, dir: -1 | 1) => void; onConvert: (i: ChecklistItem) => void }) {
  const ro = useContext(RO);
  // 1.22.0 (SPEC §11m item 4, prototype ciMenu): the item's ⋯ menu replaces its ×
  const [menu, setMenu] = useState(false);
  const m = useMenuKeys(menu, () => setMenu(false), ".pop .mi");
  const pick = (run: () => void) => () => { setMenu(false); run(); };
  const s = useSortable({ id: I(i.id), disabled: ro });
  const [edit, setEdit] = useState(false);
  const [bump, setBump] = useState(false); // checking it bounces the box (prototype .cbx.bump)
  const refs = useRefLinks();
  const setItem = (p: Partial<ChecklistItem>) => change((x) => ({ ...x, checklists: x.checklists.map((l) => ({ ...l, items: l.items.map((y) => (y.id === i.id ? { ...y, ...p } : y)) })) }), () => updateChecklistItem(i.id, p));
  const remove = async () => {
    try {
      await deleteChecklistItem(i.id);
      setD((x) => x && { ...x, checklists: x.checklists.map((l) => ({ ...l, items: l.items.filter((y) => y.id !== i.id) })) });
      toast(undoCopy.itemDeleted(), { label: "Undo", run: () => void restoreChecklistItem(i.id).then(reload, () => toast("Couldn't undo.")) });
    } catch (e) { toast(errMsg(e, "Couldn't delete the item.")); }
  };
  return (
    <li ref={s.setNodeRef} className={`ci${i.done ? " done" : ""}${s.isDragging ? " ph" : ""}`} style={{ transform: CSS.Translate.toString(s.transform), transition: s.transition }}
      {...s.attributes} {...s.listeners} aria-roledescription="draggable checklist item" aria-label={i.text}
      onKeyDown={(e) => { if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); keyMove(i, e.key === "ArrowUp" ? -1 : 1); return; } if (e.target === e.currentTarget) s.listeners?.onKeyDown?.(e); }}>
      <button type="button" className={`cbx${i.done ? " on" : ""}${bump ? " bump" : ""}`} role="checkbox" aria-checked={i.done} aria-label={i.text} disabled={ro} onPointerDown={(e) => e.stopPropagation()} onAnimationEnd={() => setBump(false)} onClick={() => { if (!i.done) setBump(true); void setItem({ done: !i.done }); }}><Chk w={3.4} /></button>
      {edit
        ? <input className="in grow ciedit" aria-label="Edit item" autoFocus defaultValue={i.text} maxLength={500} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEdit(false); }} onBlur={(e) => { setEdit(false); const v = e.target.value.trim(); if (v && v !== i.text) void setItem({ text: v }); }} />
        : ro ? <span className="itxt"><RefText text={i.text} refs={refs} /></span>
          // a card id in the text is a link, and a link can't sit inside a button: the text is then a focusable span that
          // edits on click (not on the link) and on Enter
          : hasRefs(splitRefs(i.text, refs)) ? <span className="itxt" tabIndex={0} title="Click to edit, drag to move" onClick={(e) => { if (!(e.target as HTMLElement).closest("a")) setEdit(true); }} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); setEdit(true); } }}><RefText text={i.text} refs={refs} /></span>
          : <button type="button" className="itxt" title="Click to edit, drag to move" onClick={() => setEdit(true)}>{i.text}</button>}
      {i.blockedByDecisionId && !i.done && <span onPointerDown={(e) => e.stopPropagation()}><IdLink kind="decision" id={i.blockedByDecisionId} className="chip c-dec"><PI n="decision" />Waiting on decision</IdLink></span>}
      {!ro && <div ref={m.box} className="rel ciact" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); m.onKeyDown(e); if (e.key === "Escape" && menu) { e.preventDefault(); setMenu(false); } }}>
        <button ref={m.btn} type="button" className="btn icon ghost sm cimore" aria-label="Item actions" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><PI n="dots" /></button>
        {menu && <div className="pop menu ciMenu" role="menu" aria-label="Item actions">
          <button type="button" role="menuitem" className="mi" onClick={pick(() => setEdit(true))}>Edit</button>
          <button type="button" role="menuitem" className="mi" onClick={pick(() => onConvert(i))}>Convert to card…</button>
          <div className="sep" />
          <button type="button" role="menuitem" className="mi" disabled={at <= 0} onClick={pick(() => keyMove(i, -1))}>Move up</button>
          <button type="button" role="menuitem" className="mi" disabled={at >= count - 1} onClick={pick(() => keyMove(i, 1))}>Move down</button>
          <div className="sep" />
          <button type="button" role="menuitem" className="mi danger" onClick={pick(() => void remove())}>Delete</button>
        </div>}
      </div>}
    </li>
  );
}

// Convert to card (1.22.0, SPEC §11m item 4; prototype P10M.convItem): Title (the item's text), List (this card's list),
// Owner (no owner, or a person who can see the board), Due date. The server makes the card at the bottom of that list and
// puts its id and title in the item; Undo deletes the card and puts the item's text back.
function ConvertDialog({ d, data, item, onClose, reload, reloadBoard }: { d: Detail; data: BoardData; item: ChecklistItem; onClose: () => void; reload: () => Promise<void>; reloadBoard: () => void }) {
  const toast = useToast();
  const lists = [...data.lists].sort(byPos);
  const [f, setF] = useState({ title: item.text, listId: d.card.listId, ownerId: "", dueDate: "" });
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const title = f.title.trim() || item.text;
    setBusy(true);
    try {
      const r = await convertChecklistItem<{ card: Card; item: ChecklistItem }>(item.id, { title, listId: f.listId, ownerId: f.ownerId || null, dueDate: f.dueDate || null });
      onClose(); void reload(); reloadBoard();
      toast(`Made ${r.card.ref} from the item.`, { label: "Undo", run: () => void destroyCard(r.card.id).then(() => updateChecklistItem(item.id, { text: item.text })).then(() => { void reload(); reloadBoard(); }, () => toast("Couldn't undo.")) });
    } catch (e) { toast(errMsg(e, "Couldn't convert the item.")); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title="Convert to card" className="narrow">
      <form className="stack" style={{ padding: "var(--s-xl) var(--s-2xl) var(--s-2xl)", gap: "var(--s-lg)" }} onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <p className="t2 muted" style={{ margin: 0 }}>A new card on {d.board.name}. The item stays on {d.card.ref} with a link to it.</p>
        <label className="f">Title<input className="in" data-autofocus required maxLength={300} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <div className="f"><span aria-hidden="true">List</span><Select label="List" value={f.listId} onChange={(v) => setF({ ...f, listId: v })} options={lists.map((l) => ({ value: l.id, label: l.name }))} /></div>
        <div className="row" style={{ gap: "var(--s-md)" }}>
          <div className="f grow"><span aria-hidden="true">Owner</span><Select label="Owner" value={f.ownerId} onChange={(v) => setF({ ...f, ownerId: v })} options={[{ value: "", label: "No owner" }, ...d.people.map((p) => ({ value: p.id, label: `${p.name}${p.id === d.me.id ? " (you)" : ""}` }))]} /></div>
          <label className="f grow">Due date<input className="in" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></label>
        </div>
        <div className="row" style={{ justifyContent: "flex-end", gap: "var(--s-sm)" }}><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn pri" disabled={busy} aria-busy={busy || undefined}>Convert</button></div>
      </form>
    </Dialog>
  );
}

/* ---------- comments and activity ---------- */
// decision answers show as their own rows (prototype cardModal stream), so their activity events don't repeat them
const NOISE = new Set(["card_reordered", "comment_added", "comment_edited", "comment_deleted", "comment_restored", "checklist_item_moved", "decision_answered", "decision_closed"]);
// who the @ picker offers: the people and the agents that can see the card's board
// (prototype menOptions): not you; people insert their first name, agents their name; card agents first; each row says
// "Guest", or "Agent · on this card · not running" as it applies
type Mention = Person & MentionRow;
// one @ picker for card comments and decision discussions (prototype menPop): People first, then Agents, each under a
// small label; a name matches from the start of a word (prototype menOptions), seven at most; a sub-line per row
export type MentionRow = { id: string; name: string; initials: string; avatarColor: string | null; picture?: string | null; kind: "person" | "agent"; ins: string; sub: string };
export function mentionMatches<M extends MentionRow>(people: M[], text: string): M[] {
  const ql = text.toLowerCase();
  const hit = people.filter((p) => !ql || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(ql)) || p.name.toLowerCase().startsWith(ql));
  return [...hit.filter((p) => p.kind === "person"), ...hit.filter((p) => p.kind === "agent")].slice(0, 7);
}
export function MentionPop<M extends MentionRow>({ id, rows, act, onPick }: { id: string; rows: M[]; act: number; onPick: (p: M) => void }) {
  return (
    <div className="pop menpop" role="listbox" id={id} aria-label="Mention someone">
      {rows.map((p, i) => <Fragment key={p.id}>{(i === 0 || rows[i - 1]?.kind !== p.kind) && <div role="presentation" className="lbl menlbl">{p.kind === "agent" ? "Agents" : "People"}</div>}<div id={`${id}-${p.id}`} role="option" aria-selected={i === act} className={`mi${i === act ? " act" : ""}${p.kind === "agent" ? " menag" : ""}`} onMouseDown={(e) => { e.preventDefault(); onPick(p); }}><Avatar u={{ initials: p.initials, avatarColor: p.avatarColor ?? "", name: p.name, picture: p.picture ?? null }} size={22} agent={p.kind === "agent"} /><b className="menn">{p.name}</b>{p.sub && <span className="t1 muted end">{p.sub}</span>}</div></Fragment>)}
    </div>
  );
}
type PickRows = { id: string; online: boolean; on: boolean }[] | undefined;
const mentionable = (d: Detail, picker: PickRows): Mention[] => {
  const pr = (id: string) => picker?.find((x) => x.id === id);
  const ags = [...(d.agents ?? [])].sort((x, y) => Number(!!pr(y.id)?.on) - Number(!!pr(x.id)?.on));
  return [
    ...d.people.filter((p) => p.id !== d.me.id).map((p) => ({ ...p, kind: "person" as const, ins: firstName(p.name), sub: mentionSub(p) })),
    ...ags.map((a) => ({ ...a, avatarColor: "", kind: "agent" as const, ins: a.name, sub: `Agent${pr(a.id)?.on ? " · on this card" : ""}${pr(a.id)?.online === false ? " · not running" : ""}` })),
  ];
};
// a resolved decision on this card (prototype stream k:'d'): "<b>Name</b> answered <b>Asker</b>: title", or "<agent>
// closed its own question: title", the answer as a chip and the date; a click opens the decision
function DecisionRowEv({ x, people }: { x: DecisionDetail; people: Person[] }) {
  const byAgent = x.answer?.byType === "agent";
  const who = byAgent ? null : people.find((p) => p.name === x.answer?.by);
  const label = x.answer?.option ? x.options.find((o) => o.key === x.answer?.option)?.label ?? x.answer.label : null;
  return (
    <li className="evli">
      <Link className="ev evdecr" to={decisionHref(x)}>
        {byAgent ? <Avatar u={{ initials: x.from.initials, avatarColor: "", name: x.from.name }} size={30} agent /> : who ? <Avatar u={who} size={30} /> : <span className="av" style={{ width: 30, height: 30 }} aria-hidden="true">?</span>}
        <div className="grow">
          <div>{byAgent ? <><b>{x.from.name}</b> closed its own question: {x.title}</> : <><b>{x.answer?.by ?? "Someone"}</b> answered <b>{x.from.name}</b>: {x.title}</>}</div>
          <div className="row evdecm"><span className="chip c-ok">{label ?? (byAgent ? "No answer needed" : "Answered")}</span><span className="meta2">{fullDate(x.answer?.at ?? x.createdAt)}</span></div>
        </div>
      </Link>
    </li>
  );
}
function Stream({ d, setD, reload, picker }: { d: Detail; setD: SetD; reload: () => Promise<void>; picker: PickRows }) {
  const ro = useContext(RO);
  const toast = useToast();
  const [details, setDetails] = useState(true);
  // resolved decisions on the card (their own rows, kept with the Decisions section as the SPEC draws it)
  const { data: decs, reload: loadDecs } = useLoad(() => loadCardDecisions<{ decisions: DecisionDetail[] }>(d.card.id).then((r) => r.decisions.filter((x) => x.status === "resolved" && !x.archived)), [d.card.id]);
  useLive((e) => e.type === "board" && e.card === d.card.id, () => { void loadDecs(); }, 800);
  // Reply (SPEC §7 Card detail; prototype replyTo): starts the comment box with "@<first name> " on every comment
  const [reply, setReply] = useState<{ text: string; n: number } | null>(null);
  const replyTo = (c: Comment) => {
    const who = c.authorName ?? (c.authorType === "agent" ? d.agents?.find((a) => a.id === c.authorId)?.name : d.people.find((p) => p.id === c.authorId)?.name) ?? nameOf(d.people, c.authorId, c.authorType, d.agents);
    setReply((r) => ({ text: `@${firstName(who)} `, n: (r?.n ?? 0) + 1 }));
  };
  const rows = useMemo(() => {
    const cs = d.comments.map((c) => ({ at: c.createdAt, c, e: null, x: null }));
    const xs = (decs ?? []).map((x) => ({ at: x.answer?.at ?? x.createdAt, c: null, e: null, x }));
    const es = details ? d.activity.filter((e) => !NOISE.has(e.type)).map((e) => ({ at: e.createdAt, c: null, e, x: null })) : [];
    return [...cs, ...xs, ...es].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }, [d.comments, d.activity, details, decs]);
  const send = async (body: string, attachmentIds: string[] = []) => {
    const r = await createComment<{ comment: Comment }>(d.card.id, { body, attachmentIds });
    setD((x) => x && { ...x, comments: [r.comment, ...x.comments] });
  };
  const remove = async (c: Comment) => {
    try {
      await deleteComment(c.id);
      setD((x) => x && { ...x, comments: x.comments.filter((y) => y.id !== c.id) });
      toast(undoCopy.commentDeleted(), { label: "Undo", run: () => void restoreComment(c.id).then(reload, () => toast("Couldn't undo.")) });
    } catch (e) { toast(errMsg(e, "Couldn't delete the comment.")); }
  };
  return (
    <section aria-labelledby="cd-com" className="rcol">
      <div className="row rhead"><h3 id="cd-com" className="row grow"><PI n="chat" size={16} />Comments and activity</h3><button type="button" className="btn sm" aria-pressed={!details} onClick={() => setDetails(!details)}>{details ? "Hide details" : "Show details"}</button></div>
      {!ro && <Composer people={mentionable(d, picker)} onSend={send} cardId={d.card.id} insert={reply} />}
      <ul className="stream">
        {rows.map((r) => r.x ? <DecisionRowEv key={r.x.id} x={r.x} people={d.people} /> : r.c
          ? <CommentRow key={r.c.id} c={r.c} d={d} setD={setD} onDelete={() => void remove(r.c as Comment)} onReply={() => replyTo(r.c as Comment)} />
          // an agent's row shows its avatar and name (truncating before the time); others keep the icon
          : r.e && (r.e.actorType === "agent"
            ? <li key={r.e.id} className="ev log agev"><Who people={d.people} id={r.e.actorId} type="agent" agents={d.agents} size={30} /><div className="grow"><div className="evhd"><b>{actorName(r.e, d.people, d.agents)}</b> <span className="meta2">{fullDate(r.e.createdAt)}</span></div><div className="evt">{describe(r.e, d.people)}</div></div></li>
            : <li key={r.e.id} className="ev log"><span className="evico" aria-hidden="true"><PI n="activity" /></span><div className="grow"><div className="evt">{actorName(r.e, d.people, d.agents)} {describe(r.e, d.people)}</div><div className="meta2">{fullDate(r.e.createdAt)}</div></div></li>))}
        {!rows.length && <li className="evnone">No comments yet.</li>}
      </ul>
    </section>
  );
}

// a comment's own files, under it; a click opens the viewer (images show their thumbnail)
function CommentFiles({ files, cardRef, cardFiles }: { files: Attachment[]; cardRef: string; cardFiles: Attachment[] }) {
  const [view, setView] = useState<number | null>(null);
  const closeFile = useFileParam(files, setView, cardFiles);
  return (<>
    {/* prototype mFiles: images as 240×160 .mimg thumbnails, other files as an .mfile row (tile, name, size) */}
    <div className="mfiles">
      {files.map((a, i) => a.previewUrl
        ? <button key={a.id} type="button" className="mimg" onClick={() => setView(i)} aria-label={`Open ${a.fileName}`}><img src={a.previewUrl} alt={a.fileName} loading="lazy" /></button>
        : <button key={a.id} type="button" className="mfile" onClick={() => setView(i)} aria-label={`Open ${a.fileName}`}><FtTile name={a.fileName} mime={a.mime} /><span><b className="ell mfname">{a.fileName}</b><span className="t1 muted">{a.size ? fmtSize(a.size) : ""}</span></span></button>)}
    </div>
    {view !== null && <Viewer files={files} at={view} setAt={(i) => { setView(i); if (i === null) closeFile(); }} link={(f) => fileHref(cardRef, f.fileName)} />}
  </>);
}

function CommentRow({ c, d, setD, onDelete, onReply }: { c: Comment; d: Detail; setD: SetD; onDelete: () => void; onReply: () => void }) {
  const ro = useContext(RO);
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const mine = c.authorType === "user" && c.authorId === d.me.id;
  const canDelete = can(d.me.role, "deleteComment", { isAuthor: mine });
  const save = async (body: string) => {
    try { const r = await updateComment<{ comment: Comment }>(c.id, { body }); setD((x) => x && { ...x, comments: x.comments.map((y) => (y.id === c.id ? r.comment : y)) }); setEdit(false); }
    catch (e) { toast(errMsg(e, "Couldn't save the comment.")); }
  };
  return (
    <li className="ev cmt">
      {/* a Trello author with no match here gets outlined initials and "(from Trello)" */}
      {c.authorName ? <span className="av tav" style={{ width: 30, height: 30 }} aria-hidden="true">{c.authorName.split(/\s+/).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase()}</span> : <Who people={d.people} id={c.authorId} type={c.authorType} agents={d.agents} size={30} />}
      <div className="grow">
        <div className="evhd"><b>{c.authorName ? `${c.authorName} (from Trello)` : nameOf(d.people, c.authorId, c.authorType, d.agents)}{c.authorType === "agent" && c.session ? ` · ${c.session}` : ""}</b> <span className="meta2">{fullDate(c.createdAt)}{c.source === "trello" && !c.authorName ? " · from Trello" : ""}</span></div>
        {edit ? <CommentEdit initial={c.body} onSave={save} onCancel={() => setEdit(false)} /> : c.body && <div className="bubble"><MarkdownText text={c.body} mentions names={[...d.people.flatMap((p) => [p.name, firstName(p.name)]), ...(d.agents ?? []).map((a) => a.name)]} /></div>}
        {!edit && !!c.files?.length && <CommentFiles files={c.files} cardRef={d.card.ref} cardFiles={d.attachments} />}
        {/* prototype: Reply on every comment */}
        {/* a read-only board keeps "(edited)" and drops the buttons */}
        {!edit && !ro && <div className="meta2 row cacts"><button type="button" className="lnk" onClick={onReply}>Reply</button>{mine && <button type="button" className="lnk" onClick={() => setEdit(true)}>Edit</button>}{c.editedAt && <span className="meta2" title="Edited">(edited)</span>}{canDelete && <button type="button" className="lnk" onClick={onDelete}>Delete</button>}</div>}
        {!edit && ro && c.editedAt && <div className="meta2 row cacts"><span className="meta2" title="Edited">(edited)</span></div>}
      </div>
    </li>
  );
}

// editing your own comment (prototype editCmt): a plain 3-row box with Save and Cancel; ⌘/Ctrl+Enter saves, Esc cancels
function CommentEdit({ initial, onSave, onCancel }: { initial: string; onSave: (body: string) => Promise<void>; onCancel: () => void }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const t = v.trim();
    if (!t || busy) return;
    if (t === initial.trim()) { onCancel(); return; }
    setBusy(true);
    try { await onSave(t); } finally { setBusy(false); }
  };
  return (
    <form className="stack cmedit" style={{ gap: "var(--s-xs)" }} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <textarea className="in" name="t" rows={3} maxLength={10000} aria-label="Edit comment" autoFocus value={v} onChange={(e) => setV(e.target.value)}
        onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } }} />
      <div className="row" style={{ gap: "var(--s-xs)" }}><button type="submit" className="btn sm pri" disabled={busy}>Save</button><button type="button" className="btn sm ghost" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

// comment box: ⌘/Ctrl+Enter sends; "@" suggests the people who can see the board (arrow keys, Enter or Tab, Esc)
function Composer({ people, onSend, initial = "", onCancel, cardId, insert }: { people: Mention[]; onSend: (body: string, attachmentIds?: string[]) => Promise<void>; initial?: string; onCancel?: () => void; cardId?: string; insert?: { text: string; n: number } | null }) {
  const [v, setV] = useState(initial);
  // Reply: put "@name " in front (once) and put the caret at the end
  useEffect(() => {
    if (!insert) return;
    setV((x) => (x.startsWith(insert.text) ? x : insert.text + x));
    requestAnimationFrame(() => { const t = ta.current; if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } });
  }, [insert]);
  // files staged on this comment (the paperclip, or dropped on the box): they upload now and attach when the comment is
  // saved; Save waits for uploads, and a failed one must be retried or removed first
  const ups = useUploads(cardId ?? "", true);
  const staged = ups.list;
  const stage = async (files: File[]) => { if (cardId) await ups.add(files); };
  const waiting = ups.waiting || ups.failed;
  const [busy, setBusy] = useState(false);
  const [sec, setSec] = useState<string | null>(null); // a refused secret: the line above the box (SPEC §11o item 8)
  const secId = useId();
  const [q, setQ] = useState<{ start: number; text: string } | null>(null);
  const [act, setAct] = useState(0);
  const ta = useRef<HTMLTextAreaElement>(null), pick = useRef<HTMLInputElement>(null);
  const matches = q ? mentionMatches(people, q.text) : [];
  const track = (val: string, caret: number) => {
    const m = /(^|\s)@([^\s@]{0,30})$/.exec(val.slice(0, caret));
    setQ(m ? { start: caret - (m[2]?.length ?? 0) - 1, text: m[2] ?? "" } : null); setAct(0);
  };
  const choose = (p: Mention) => {
    if (!q || !ta.current) return;
    const caret = ta.current.selectionStart, ins = `@${p.ins} `;
    const next = v.slice(0, q.start) + ins + v.slice(caret);
    setV(next); setQ(null);
    requestAnimationFrame(() => { ta.current?.focus(); ta.current?.setSelectionRange(q.start + ins.length, q.start + ins.length); });
  };
  const send = async () => {
    const b = v.trim(); if ((!b && !staged.length) || busy) return;
    // sending waits until uploads finish (SPEC §6c)
    if (ups.failed) { toast("An upload failed. Retry it or remove it first."); return; }
    if (ups.waiting) { toast("Wait for the upload to finish"); return; }
    setBusy(true);
    try { await onSend(b, staged.map((x) => x.att?.id).filter((x): x is string => !!x)); setSec(null); if (!initial) { setV(""); ups.clear(); } }
    catch (e) { const m = secretText(e); if (m) { setSec(m); requestAnimationFrame(() => ta.current?.focus()); } else toast(errMsg(e, "Couldn't send the comment.")); } finally { setBusy(false); }
  };
  const toast = useToast();
  const keys = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (q && matches.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setAct((a) => (a + 1) % matches.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setAct((a) => (a - 1 + matches.length) % matches.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); const p = matches[act]; if (p) choose(p); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setQ(null); return; }
    }
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void send(); }
    if (e.key === "Escape" && onCancel) { e.stopPropagation(); onCancel(); }
  };
  return (<>
    {sec && <SecretErr text={sec} id={secId} />}
    <div className={`cform${v || staged.length ? " has" : ""}`} onDragOver={(e) => { if (cardId && [...e.dataTransfer.types].includes("Files")) { e.preventDefault(); e.stopPropagation(); } }}
      onDrop={(e) => { if (!cardId || !e.dataTransfer.files.length) return; e.preventDefault(); e.stopPropagation(); void stage([...e.dataTransfer.files]); }}>
      <textarea ref={ta} className="in" aria-label={initial ? "Edit comment" : "Comment"} placeholder="Write a comment…" rows={initial ? 3 : 2} maxLength={10000} value={v}
        aria-invalid={sec ? true : undefined} aria-describedby={sec ? secId : undefined}
        role="combobox" aria-expanded={!!q && matches.length > 0} aria-controls="mention-list" aria-autocomplete="list" aria-activedescendant={q && matches[act] ? `mention-list-${matches[act]?.id}` : undefined}
        onChange={(e) => { setV(e.target.value); setSec(null); track(e.target.value, e.target.selectionStart); }} onKeyDown={keys} onBlur={() => setTimeout(() => setQ(null), 150)} />
      {q && matches.length > 0 && (
        <MentionPop id="mention-list" rows={matches} act={act} onPick={choose} />
      )}
      {staged.length > 0 && <ul className="staged" aria-label="Files on this comment">{staged.map((x) => <UpChip key={x.id} x={x} ups={ups} />)}</ul>}
      <div className="row cbtns">
        <button type="button" className="btn pri sm" disabled={(!v.trim() && !staged.length) || busy} aria-disabled={waiting || undefined} onClick={() => void send()}>{ups.waiting ? "Uploading…" : "Save"}</button>
        {onCancel && <button type="button" className="btn ghost sm" onClick={onCancel}>Cancel</button>}
        {cardId && <><button type="button" className="cattach" aria-label="Attach files" title="Attach files" onClick={() => pick.current?.click()}><PI n="clip" /></button>
          <input ref={pick} type="file" multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void stage(f); }} /></>}
        <span className="hint">⌘Enter · @mention a person or agent</span>
      </div>
    </div>
  </>);
}

// SPEC §7 "Card › People" (1.2.1): people on the card besides its owner, like Trello members; avatar chips
// with × and "+ Add" ("Add people" when there are none). The picker "People on this card": a search box, the people who
// can see the board (from the server, canSee) with a checkmark when on the card and guests marked, and a footer note.
// Its button is .addppl with aria-haspopup=dialog; the Agents field's + Add is .addag (e2e agents.spec tells them apart).
// Guests see the chips but can't change them.
function PeopleField({ people, ids, ownerId, board, cardRef, canEdit, onAdd, onRemove }: { people: Person[]; ids: string[]; ownerId: string | null; board: string; cardRef: string; canEdit: boolean; onAdd: (id: string) => void; onRemove: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const toast = useToast();
  const on = ids.map((id) => people.find((p) => p.id === id)).filter((p): p is Person => !!p);
  const owner = people.find((p) => p.id === ownerId);
  const rows = pickerRows(people, ownerId, ids, q);
  const add = (p: Person) => { onAdd(p.id); toast(peopleCopy.added(p.name)); };
  const remove = (p: Person) => { onRemove(p.id); toast(peopleCopy.removed(p.name, cardRef)); };
  const close = () => { setOpen(false); setQ(""); };
  return (
    <div className="field" data-field="people"><span>People</span>
      <div className="rel pchips" onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); close(); } }}>
        {on.map((p) => (
          <span key={p.id} className="pchip" title={p.name}>
            <Avatar u={p} size={22} /><span>{firstName(p.name)}</span>
            {canEdit && <button type="button" className="x" aria-label={`Remove ${p.name} from this card`} onClick={() => remove(p)}><PI n="x" /></button>}
          </span>
        ))}
        {canEdit && <button type="button" className="chipbtn addppl" aria-haspopup="menu" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}><PI n="plus" />{peopleCopy.add(on.length)}</button>}
        {open && <div className="pop pplpop" role="menu" aria-label={peopleCopy.title} style={{ left: 0, top: "calc(100% + 4px)", width: 260 }}>
          <div className="ttl">{peopleCopy.title}<button type="button" className="cl" aria-label="Close" onClick={close}><PI n="x" /></button></div>
          <input className="in sm pplq" type="search" placeholder={peopleCopy.search} aria-label={peopleCopy.search} value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
          <p className="lbl" id="pplcan">{peopleCopy.canSee(board)}</p>
          <div role="group" aria-labelledby="pplcan">
            {rows.map(({ p, on: is }) => <button key={p.id} type="button" role="menuitemcheckbox" aria-checked={is} className="mi" onClick={() => (is ? remove(p) : add(p))}>
              <Avatar u={p} size={22} /><span className="grow ell">{p.name}{p.guest && <span className="pguest"> guest</span>}</span>{is && <span className="ck" aria-hidden="true">✓</span>}
            </button>)}
          </div>
          {!rows.length && <p className="mut sm pplnone">{peopleCopy.none(q)}</p>}
          <p className="pplnote">{peopleCopy.note}{owner && <> <b>{firstName(owner.name)}</b> owns it.</>}</p>
        </div>}
      </div>
    </div>
  );
}

// SPEC "Card › Owner": one pill (avatar + name) that opens the list of people
function OwnerPill({ people, ownerId, ro, onPick }: { people: Person[]; ownerId: string | null; ro?: boolean; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const o = people.find((p) => p.id === ownerId) ?? null;
  const m = useMenuKeys<HTMLSpanElement>(open, () => setOpen(false), ".pop .mi");
  const choose = (id: string) => { setOpen(false); if (id !== ownerId) onPick(id); };
  return (
    <div className="field" data-field="owner"><span>Owner</span>
      <span ref={m.box} style={{ position: "relative" }} onKeyDown={m.onKeyDown}>
        <button ref={m.btn} type="button" className="chipbtn ownbtn" disabled={ro} aria-haspopup="listbox" aria-expanded={open} aria-label="Change owner" onClick={() => setOpen(!open)}>
          {o ? <Avatar u={o} size={22} /> : <span className="ownnone" aria-hidden="true"><Icon n="user" size={12} /></span>}<span className="ell">{o?.name ?? "No owner"}</span>
        </button>
        {open && <div className="pop" role="listbox" aria-label="Owner" style={{ left: 0, top: "calc(100% + 6px)", width: 300 }}>
          <div className="ttl">Owner<button type="button" className="cl" aria-label="Close" onClick={() => setOpen(false)}><PI n="x" /></button></div>
          <p className="lbl">Card owner</p>
          {people.map((p) => <button key={p.id} type="button" role="option" aria-selected={p.id === ownerId} autoFocus={p.id === ownerId || (!o && p === people[0])} className="mi" onClick={() => choose(p.id)}><Avatar u={p} size={22} /><span className="grow">{p.name}</span>{p.id === ownerId && <span className="ck">✓</span>}</button>)}
        </div>}
      </span>
    </div>
  );
}
