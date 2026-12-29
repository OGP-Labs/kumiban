// SPDX-License-Identifier: FSL-1.1-MIT
// Dialogs (prototype components/dialogs.js): the modal dialog and the alert confirm.
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "./icons.tsx";
import { dialogsChanged } from "./toasts.tsx";

const firstFocus = (d: HTMLDialogElement) => {
  const af = d.querySelector<HTMLElement>("[data-autofocus]"), on = document.activeElement;
  if (af) af.focus(); else if (on instanceof HTMLElement && on.closest(".dlgh")) d.focus();
};
/* ---------- Dialog: native <dialog> (traps focus, Esc closes), focus restored on close ---------- */
// Esc closes only the top dialog: React passes cancel up its tree, so a dialog opened from another (Edit labels over a
// card) must not close its parent too
export function Dialog({ open, onClose, title, children, className = "", label, role }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; className?: string; label?: string; role?: "alertdialog" }) {
  const ref = useRef<HTMLDialogElement>(null);
  const prev = useRef<Element | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    // showModal focuses the first control (often Close); a field marked data-autofocus takes the focus instead.
    // 1.21.6: when that is the title bar's Close, the dialog itself takes it (Safari ringed Close on every open); Tab
    // still reaches Close first
    if (open && !d.open) { prev.current = document.activeElement; d.showModal(); firstFocus(d); dialogsChanged(); }
    if (!open && d.open) { d.close(); if (prev.current instanceof HTMLElement) prev.current.focus(); prev.current = null; dialogsChanged(); }
  }, [open]);
  useEffect(() => dialogsChanged, []); // unmounted: the toasts leave it (toasts.tsx)
  const titleId = useId();
  return (
    <dialog ref={ref} role={role} tabIndex={-1} className={`dlg ${className}`} aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : label} onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }}
      onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
      {open && (<>
        {title && <div className="dlgh"><h2 id={titleId}>{title}</h2><button type="button" className="btn ghost icon end" aria-label="Close" onClick={onClose}><Icon n="x" /></button></div>}
        {children}
      </>)}
    </dialog>
  );
}

/* ---------- a dialog that fits the window (.mfit, SPEC §11o item 3) ---------- */
// The body (.mbody) scrolls between the fixed title and action rows; `scrolls` says whether it has more than it shows,
// for the .mscroll hairlines. Re-measured when the body or its content changes size.
export function useFitScroll<T extends HTMLElement>(open: boolean) {
  const ref = useRef<T>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const b = ref.current;
    if (!open || !b || typeof ResizeObserver === "undefined") return;
    const upd = () => setScrolls(b.scrollHeight > b.clientHeight + 1);
    const ro = new ResizeObserver(upd);
    ro.observe(b);
    for (const c of Array.from(b.children)) ro.observe(c);
    const mo = new MutationObserver(() => { for (const c of Array.from(b.children)) ro.observe(c); upd(); });
    mo.observe(b, { childList: true, subtree: true });
    upd();
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [open]);
  return { ref, scrolls };
}

/* ---------- ConfirmDialog: the alert confirm (prototype confirmModal) ---------- */
// no header bar and no ×: the bold title, the text, Cancel and the action (red unless `safe`); the action has the focus
export function ConfirmDialog({ open, title, body, okLabel, onOk, onCancel, safe, busy, children }: { open: boolean; title: string; body: ReactNode; okLabel: string; onOk: () => void; onCancel: () => void; safe?: boolean; busy?: boolean; children?: ReactNode }) {
  return (
    <Dialog open={open} onClose={onCancel} label={title} role="alertdialog" className="tiny cfdlg">
      <div className="stack cfbox">
        <b className="cft">{title}</b>
        <div className="sub">{body}</div>
        {children}
        <div className="row cfacts"><button type="button" className="btn" onClick={onCancel}>Cancel</button><button type="button" data-autofocus className={`btn ${safe ? "pri" : "danger solid"}`} aria-busy={busy || undefined} disabled={busy} onClick={onOk}>{okLabel}</button></div>
      </div>
    </Dialog>
  );
}
