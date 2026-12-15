// SPDX-License-Identifier: FSL-1.1-MIT
// A pane width the person sets with a divider: drag it, or focus it and use ←/→ in 24 px steps; double-click resets.
// Kept per device in localStorage (a convenience only, so every storage call is guarded). Same behaviour as the card's
// comments divider and the chat panel's edge.
import { useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

export const STEP = 24;

/** The width to use: at least `min`, at most `max` (or `min` when the box is narrower than that), whole pixels. */
export function clampWidth(x: number, min: number, max: number): number {
  if (!Number.isFinite(x)) return min;
  return Math.round(Math.max(min, Math.min(x, Math.max(min, max))));
}

/** The pane sits on `side` of the box; the divider is between it and the rest. `maxShare` caps it to that share of the box. */
export function useSplitWidth(key: string, def: number, min: number, maxShare: number, side: "left" | "right") {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(() => { try { const v = Number(localStorage.getItem(key)); return v > 0 ? v : def; } catch { return def; } });
  const [drag, setDrag] = useState(false);
  const max = () => (box.current?.clientWidth ?? 1200) * maxShare;
  const save = (x: number) => {
    const v = clampWidth(x, min, max());
    setW(v);
    try { localStorage.setItem(key, String(v)); } catch { /* per-device convenience only */ }
  };
  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); setDrag(true);
    const r = box.current?.getBoundingClientRect();
    const edge = side === "left" ? (r?.left ?? 0) : (r?.right ?? 0);
    const mv = (ev: PointerEvent) => save(side === "left" ? ev.clientX - edge : edge - ev.clientX);
    const up = () => { setDrag(false); window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  };
  const grow = side === "left" ? "ArrowRight" : "ArrowLeft";
  const shrink = side === "left" ? "ArrowLeft" : "ArrowRight";
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === grow) { e.preventDefault(); save(w + STEP); }
    else if (e.key === shrink) { e.preventDefault(); save(w - STEP); }
  };
  const separator = {
    role: "separator", "aria-orientation": "vertical" as const, "aria-valuenow": w, "aria-valuemin": min,
    "aria-valuemax": Math.round(Math.max(min, max())), tabIndex: 0, title: "Drag to resize · double-click to reset",
    onPointerDown, onKeyDown, onDoubleClick: () => save(def),
  };
  return { box, w, drag, separator };
}
