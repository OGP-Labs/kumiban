// SPDX-License-Identifier: FSL-1.1-MIT
// Card ids in text (SPEC §11m items 2 and 10; prototype components/cardpeek.js). links.tsx and markdown.ts draw the
// link (a.cref, only for a prefix that is a board the viewer sees); this file gives it its state and its preview:
// - every a.cref on the page is resolved (POST /api/workspaces/:id/resolve/cards, batched, kept a minute): dashed
//   .cref-miss when there is no such card, .cref-arch when it is archived
// - the preview (role=tooltip): after the pointer rests 400 ms, or on keyboard focus; under the link, left-aligned, 8 px
//   gap, flipped above when there's no room, inside the window; moving onto it keeps it open (150 ms grace), leaving both
//   closes it, Esc closes it and keeps focus, clicking it opens the card. Touch: no preview, a tap opens the card.
// - Card not found (one wording for deleted, not visible and mistyped): a missing card's link opens it instead of the card
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { colorCss } from "../../shared/palette.ts";
import { boardHref } from "../integration/paths.ts";
import { loadCardPreviews } from "../integration/workspace.ts";
import { useBoards } from "./boards.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { Avatar } from "./components/avatars.tsx";
import { Icon } from "./components/icons.tsx";
import { dueChip } from "./lib/home-view.ts";

export interface CardPreview {
  ref: string; title: string; done: boolean; list: string | null; dueDate: string | null; archivedAt: string | null; archivedBy: string | null; excerpt: string;
  owner: { id: string; name: string; initials: string; avatarColor: string } | null; items: { done: number; total: number }; openDecisions: number;
  agents: { id: string; name: string; initials: string; picture: string | null }[];
}
export interface Peek { ref: string; board: { name: string; color: string } | null; card: CardPreview | null }

/* ---------- resolving refs: one request for the refs that show up together, answers kept for a minute ---------- */
const TTL = 60e3;
const cache = new Map<string, { at: number; p: Promise<Peek | null> }>();
let queue: { ws: string; ref: string; done: (x: Peek | null) => void }[] = [];
export function peekOf(ws: string, ref: string): Promise<Peek | null> {
  const key = `${ws}|${ref}`, hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.p;
  const p = new Promise<Peek | null>((done) => {
    queue.push({ ws, ref, done });
    if (queue.length === 1) queueMicrotask(flush);
  });
  cache.set(key, { at: Date.now(), p });
  return p;
}
function flush() {
  const all = queue; queue = [];
  const byWs = new Map<string, typeof all>();
  for (const q of all) byWs.set(q.ws, [...(byWs.get(q.ws) ?? []), q]);
  for (const [ws, qs] of byWs) for (let i = 0; i < qs.length; i += 30) {
    const batch = qs.slice(i, i + 30);
    loadCardPreviews<{ cards: Peek[] }>(ws, { refs: batch.map((b) => b.ref) })
      .then((r) => { for (const b of batch) b.done(r.cards.find((x) => x.ref === b.ref) ?? null); })
      .catch(() => { for (const b of batch) { cache.delete(`${ws}|${b.ref}`); b.done(null); } });
  }
}
// a ref whose answer is already in (for the click: a missing card opens Card not found, not the card)
const known = new Map<string, Peek>();
const remember = (ws: string, x: Peek | null) => { if (x) known.set(`${ws}|${x.ref}`, x); return x; };

/* ---------- Card not found ---------- */
let showMissing: ((ref: string) => void) | null = null;
export const openCardMissing = (ref: string) => showMissing?.(ref);

// prototype P10M.cardMissing: Close has the focus; "Go to <board>" when the prefix is a board the viewer sees
export function CardMissing({ cardRef, onClose }: { cardRef: string; onClose: () => void }) {
  const boards = (useBoards() as ReturnType<typeof useBoards> | null)?.boards;
  const nav = useNavigate();
  const p = cardRef.split("-")[0]?.toUpperCase() ?? "";
  const b = boards?.find((x) => x.prefix.toUpperCase() === p);
  return (
    <Dialog open onClose={onClose} title="Card not found" role="alertdialog" className="narrow">
      <div className="stack" style={{ padding: "var(--s-xl) var(--s-2xl) var(--s-2xl)", gap: "var(--s-lg)" }}>
        <p className="t2" style={{ margin: 0 }}><span className="mono">{cardRef}</span> was deleted, is on a board you can’t see, or the link is mistyped.</p>
        <div className="row" style={{ justifyContent: "flex-end", gap: "var(--s-sm)" }}>
          {b && <button type="button" className="btn" onClick={() => { onClose(); nav(boardHref(b)); }}>Go to {b.name}</button>}
          <button type="button" className="btn pri" data-autofocus onClick={onClose}>Close</button>
        </div>
      </div>
    </Dialog>
  );
}

/* ---------- the preview's contents (prototype cardPeek) ---------- */
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en", { month: "short", day: "numeric" });
export function PeekBody({ x, cardRef }: { x: Peek | null; cardRef: string }) {
  const k = x?.card;
  const bname = x?.board?.name ?? cardRef.split("-")[0];
  if (!k) return (<>
    <div className="cpk-top"><span className="cpk-board"><i style={{ background: x?.board ? colorCss(x.board.color) : "var(--mut)" }} aria-hidden="true" />{bname}</span></div>
    <p className="cpk-miss">No card <span className="mono">{cardRef}</span> on {bname}. It may have been deleted, or the id is mistyped.</p>
  </>);
  const due = k.dueDate ? dueChip(k.dueDate) : null;
  const meta = !!k.owner || !!due || k.items.total > 0 || k.openDecisions > 0 || k.agents.length > 0;
  return (<>
    <div className="cpk-top"><span className="cpk-board"><i style={{ background: colorCss(x?.board?.color ?? "") }} aria-hidden="true" />{bname}{k.list ? ` · ${k.list}` : ""}</span><span className="mono cpk-id">{k.ref}</span></div>
    <b className={`cpk-title${k.archivedAt ? " muted" : ""}`}>{k.done && <span className="cpk-done" aria-label="Done"><Icon n="check" size={14} /></span>}{k.title}</b>
    {k.archivedAt && <p className="cpk-arch"><span className="chip c-n">Archived</span> {k.archivedBy ?? ""}{` · ${shortDate(k.archivedAt)}`}</p>}
    {k.excerpt && <p className="cpk-desc">{k.excerpt}</p>}
    {meta && <div className="cpk-meta">
      {k.owner && <Avatar u={k.owner} size={20} />}
      {due && <span className={`chip ${due.cls}`}>{due.text}</span>}
      {k.items.total > 0 && <span className="chip c-n">{k.items.done}/{k.items.total}</span>}
      {k.openDecisions > 0 && <span className="badge">{k.openDecisions} decision{k.openDecisions > 1 ? "s" : ""}</span>}
      {k.agents.length > 0 && <span className="cpk-ags">{k.agents.map((a) => <Avatar key={a.id} u={{ ...a, avatarColor: "" }} size={20} agent />)}</span>}
    </div>}
  </>);
}

const refOf = (t: EventTarget | null) => ((t as Element | null)?.closest?.("a.cref") as HTMLAnchorElement | null) ?? null;
const coarse = () => globalThis.matchMedia?.("(hover:none)").matches ?? false;

// mounted once in the workspace shell: link states, the preview and Card not found for every card id on the page
export function CardPeekHost() {
  const ws = useBoards().ws.id;
  const nav = useNavigate();
  const [missing, setMissing] = useState<string | null>(null);
  const [cur, setCur] = useState<{ a: HTMLAnchorElement; ref: string; x: Peek | null } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const t = useRef<{ show?: ReturnType<typeof setTimeout>; hide?: ReturnType<typeof setTimeout> }>({});
  const curA = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => { showMissing = setMissing; return () => { showMissing = null; }; }, []);

  // link states: dashed when there is no such card, muted when archived
  useEffect(() => {
    let frame = 0;
    const scan = () => {
      frame = 0;
      for (const a of document.querySelectorAll<HTMLAnchorElement>("a.cref[data-ref]")) {
        const ref = a.dataset.ref ?? "";
        void peekOf(ws, ref).then((x) => {
          remember(ws, x);
          a.classList.toggle("cref-miss", !!x && !x.card);
          a.classList.toggle("cref-arch", !!x?.card?.archivedAt);
        });
      }
    };
    const mo = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(scan); });
    mo.observe(document.body, { childList: true, subtree: true });
    scan();
    return () => { mo.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [ws]);

  const close = useCallback((ms: number) => {
    clearTimeout(t.current.show); clearTimeout(t.current.hide);
    t.current.hide = setTimeout(() => { curA.current?.removeAttribute("aria-describedby"); curA.current = null; setCur(null); }, ms);
  }, []);
  const show = useCallback((a: HTMLAnchorElement) => {
    const ref = a.dataset.ref ?? "";
    curA.current?.removeAttribute("aria-describedby");
    curA.current = a;
    a.setAttribute("aria-describedby", "cpeek");
    const k = known.get(`${ws}|${ref}`) ?? null;
    setCur({ a, ref, x: k });
    if (!k) void peekOf(ws, ref).then((x) => { remember(ws, x); if (curA.current === a) setCur({ a, ref, x }); });
  }, [ws]);

  useEffect(() => {
    const over = (e: MouseEvent) => {
      const a = refOf(e.target);
      if (!a || coarse()) return;
      clearTimeout(t.current.hide);
      if (a === curA.current) return;
      clearTimeout(t.current.show);
      t.current.show = setTimeout(() => show(a), 400);
    };
    const out = (e: MouseEvent) => { const a = refOf(e.target); if (a && !a.contains(e.relatedTarget as Node | null)) close(150); };
    const focusIn = (e: FocusEvent) => { const a = refOf(e.target); if (a?.matches(":focus-visible")) show(a); };
    const focusOut = (e: FocusEvent) => { if (refOf(e.target)) close(0); };
    // Esc closes the preview only (not the dialog it sits in) and keeps the focus on the link
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && curA.current) { e.stopPropagation(); e.preventDefault(); close(0); } };
    // a missing card's link opens Card not found instead (a modified click keeps the browser's own behaviour)
    const click = (e: MouseEvent) => {
      const a = refOf(e.target);
      if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      close(0);
      const k = known.get(`${ws}|${a.dataset.ref ?? ""}`);
      if (k && !k.card) { e.preventDefault(); e.stopPropagation(); setMissing(k.ref); }
    };
    document.addEventListener("mouseover", over);
    document.addEventListener("mouseout", out);
    document.addEventListener("focusin", focusIn);
    document.addEventListener("focusout", focusOut);
    document.addEventListener("keydown", key, true);
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("mouseover", over); document.removeEventListener("mouseout", out);
      document.removeEventListener("focusin", focusIn); document.removeEventListener("focusout", focusOut);
      document.removeEventListener("keydown", key, true); document.removeEventListener("click", click, true);
      clearTimeout(t.current.show); clearTimeout(t.current.hide);
    };
  }, [ws, show, close]);

  // under the link, left-aligned, 8 px gap; above when there's no room; inside the window
  useLayoutEffect(() => {
    const e = box.current;
    if (!e || !cur) return;
    const r = cur.a.getBoundingClientRect(), w = e.offsetWidth, h = e.offsetHeight, M = 8;
    const x = Math.min(Math.max(M, r.left), innerWidth - w - M);
    let y = r.bottom + M;
    if (y + h > innerHeight - M) y = r.top - h - M;
    e.style.left = `${x}px`; e.style.top = `${Math.max(M, y)}px`;
  }, [cur]);

  const open = () => {
    if (!cur) return;
    const { a, x } = cur;
    close(0);
    if (x && !x.card) setMissing(x.ref);
    else nav(a.getAttribute("href") ?? "");
  };
  // the preview sits on top of any open dialog: inside the top dialog (the top layer), else in the body
  const host = cur ? (cur.a.closest("dialog[open]") ?? document.body) : null;
  return (<>
    {cur && host && createPortal(
      <div ref={box} id="cpeek" className="cpeek" role="tooltip" onMouseEnter={() => clearTimeout(t.current.hide)} onMouseLeave={() => close(150)} onClick={open}>
        <PeekBody x={cur.x} cardRef={cur.ref} />
      </div>, host)}
    {missing && <CardMissing cardRef={missing} onClose={() => setMissing(null)} />}
  </>);
}
