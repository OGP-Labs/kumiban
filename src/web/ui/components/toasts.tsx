// SPDX-License-Identifier: FSL-1.1-MIT
// Toasts and undo (prototype components/toasts.js). User text is always rendered as React text.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TOAST_MS, UNDO_MS } from "../lib/undo-copy.ts";
import type { ReactNode } from "react";
import { ApiErr } from "../../integration/errors.ts";
import { undoRemoval } from "../../integration/undo.ts";
import { Icon } from "./icons.tsx";

/* ---------- toasts ---------- */
// an optional action (Undo) keeps the toast up for 7 s (SPEC §7 "Empty states, confirmations and undo")
export interface ToastAction { label: string; run: () => void }
export const ToastCtx = createContext<(msg: string, action?: ToastAction) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
// Z and ⌘Z / Ctrl+Z (SPEC §8) undo the last action: the newest toast that still offers Undo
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
// A modal <dialog> (the card dialog) sits in the browser's top layer, above any z-index, and makes the rest of the page
// inert, so a toast under it was hidden behind the backdrop. The toast stack therefore lives inside the topmost open
// modal dialog (so its Undo stays clickable) and is a manual popover (top layer, placed on the viewport), raised again
// whenever a dialog opens or closes. Dialog (dialogs.tsx) calls dialogsChanged().
const hostListeners = new Set<() => void>();
export function dialogsChanged() { queueMicrotask(() => { for (const f of hostListeners) f(); }); }
function topDialog(): Element | null {
  let all: Element[];
  try { all = [...document.querySelectorAll("dialog:modal")]; } catch { all = [...document.querySelectorAll("dialog[open]")]; }
  return all.filter((d) => d.isConnected).at(-1) ?? null;
}
function raise(el: HTMLElement | null) {
  if (!el || typeof el.showPopover !== "function" || !el.isConnected) return;
  if (el.matches(":popover-open")) el.hidePopover();
  el.showPopover();
}

// one toast at a time, as the prototype (components/toasts.js): a new toast replaces the current one and starts its own
// timer, 2.8 s, or 7 s when it offers an action (Undo); Z still undoes the last undoable action after it's replaced
export function Toasts({ children }: { children: ReactNode }) {
  const [cur, setCur] = useState<{ id: number; msg: string; action?: ToastAction } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [host, setHost] = useState<Element | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const f = () => setHost(topDialog()); hostListeners.add(f); return () => { hostListeners.delete(f); }; }, []);
  // after every toast and every move to another dialog, the stack goes on top again
  useLayoutEffect(() => { raise(box.current); }, [cur, host]);
  const drop = useCallback((id: number) => setCur((t) => (t?.id === id ? null : t)), []);
  const toast = useCallback((msg: string, action?: ToastAction) => {
    const id = Date.now() + Math.random();
    setHost(topDialog());
    setCur({ id, msg, ...(action ? { action } : {}) });
    if (action?.label === "Undo") lastUndo = { at: Date.now(), run: () => { drop(id); action.run(); } };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => drop(id), action ? UNDO_MS : TOAST_MS);
  }, [drop]);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      {portal(<div ref={box} className="toasts" role="status" aria-live="polite" popover="manual">{cur && (
        <div key={cur.id} className="toast"><span>{cur.msg}</span>{cur.action && <button type="button" className="tact" onClick={() => { drop(cur.id); cur.action?.run(); }}>{cur.action.label}</button>}</div>
      )}</div>, host)}
    </ToastCtx.Provider>
  );
}
const portal = (node: ReactNode, host: Element | null) => (host ? createPortal(node, host) : node);

/* ---------- a save refused because it looks like a secret (SPEC §11o item 8; the server's check since 1.23.6) ---------- */
// Nothing is saved and nothing typed is lost: the field keeps its text and the focus, aria-invalid until the text changes,
// and this one line sits by it with the server's own words (prototype showSecretErr, .secerr)
export const secretText = (e: unknown): string | null => (e instanceof ApiErr && e.code === "secret_detected" ? e.message : null);
// where a refused secret in the memory form is drawn: under Why, or under Title when the secret is there
export const secretAt = (e: unknown): "title" | "why" | null => (secretText(e) ? (e instanceof ApiErr && e.field === "title" ? "title" : "why") : null);
export function SecretErr({ text, id }: { text: string; id?: string }) {
  return <div className="secerr" role="alert" id={id}><Icon n="warn" size={14} /><span>{text}</span></div>;
}
