// SPDX-License-Identifier: FSL-1.1-MIT
// Toasts and undo (prototype components/toasts.js). User text is always rendered as React text.
import { createContext, useCallback, useContext, useRef, useState } from "react";
import { TOAST_MS, UNDO_MS } from "../lib/undo-copy.ts";
import type { ReactNode } from "react";
import { ApiErr } from "../../integration/errors.ts";
import { undoRemoval } from "../../integration/undo.ts";

/* ---------- toasts ---------- */
// an optional action (Undo) keeps the toast up for 7 s (SPEC §7 "Empty states, confirmations and undo")
export interface ToastAction { label: string; run: () => void }
export const ToastCtx = createContext<(msg: string, action?: ToastAction) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
// Z and ⌘Z / Ctrl+Z (SPEC §8, §11d item 11) undo the last action: the newest toast that still offers Undo
export let lastUndo: { at: number; run: () => void } | null = null;
export function runLastUndo(): boolean {
  const u = lastUndo; lastUndo = null;
  if (!u || Date.now() - u.at > UNDO_MS) return false;
  u.run(); return true;
}
// the toast for an action the server keeps undoable for a few seconds (src/server/removals.ts): Undo posts
// /removals/:id/undo, then shows `back` (if any) and runs `after`; the server says why when it's too late
export interface UndoRef { id: string; until: string }
export function undoToast(toast: (msg: string, action?: ToastAction) => void, msg: string, undo: UndoRef | null | undefined, after: () => unknown, back?: string) {
  toast(msg, undo ? { label: "Undo", run: () => void undoRemoval(undo.id).then(() => { if (back) toast(back); return after(); }, (e: unknown) => toast(e instanceof ApiErr ? e.message : "Couldn't undo.")) } : undefined);
}
// one toast at a time, as the prototype (components/toasts.js): a new toast replaces the current one and starts its own
// timer, 2.8 s, or 7 s when it offers an action (Undo); Z still undoes the last undoable action after it's replaced
export function Toasts({ children }: { children: ReactNode }) {
  const [cur, setCur] = useState<{ id: number; msg: string; action?: ToastAction } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const drop = useCallback((id: number) => setCur((t) => (t?.id === id ? null : t)), []);
  const toast = useCallback((msg: string, action?: ToastAction) => {
    const id = Date.now() + Math.random();
    setCur({ id, msg, ...(action ? { action } : {}) });
    if (action?.label === "Undo") lastUndo = { at: Date.now(), run: () => { drop(id); action.run(); } };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => drop(id), action ? UNDO_MS : TOAST_MS);
  }, [drop]);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div className="toasts" role="status" aria-live="polite">{cur && (
        <div key={cur.id} className="toast"><span>{cur.msg}</span>{cur.action && <button type="button" className="tact" onClick={() => { drop(cur.id); cur.action?.run(); }}>{cur.action.label}</button>}</div>
      )}</div>
    </ToastCtx.Provider>
  );
}
