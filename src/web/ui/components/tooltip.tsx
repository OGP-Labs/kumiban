// SPDX-License-Identifier: FSL-1.1-MIT
// One tooltip layer for every [data-tip] element (1.2.0): the bubble is rendered position:fixed in a portal on
// <body>, so a scrolling pane (.dpane, lists, dialogs, chat) can't clip it, and it shifts or flips to stay on screen.
// It shows on hover and keyboard focus, hides on Escape, blur or leaving, and the trigger gets aria-describedby.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { placeTip } from "../lib/tip-place.ts";

const ID = "kb-tip";
export function TipLayer() {
  const [at, setAt] = useState<{ el: HTMLElement; text: string } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; side?: "below" | "above" } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const show = (e: Event) => {
      const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-tip]");
      if (!el) return;
      const text = el.dataset.tip ?? "";
      if (text) { el.setAttribute("aria-describedby", ID); setAt({ el, text }); }
    };
    const hide = (e: Event) => {
      const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-tip]");
      const to = (e as MouseEvent | FocusEvent).relatedTarget as Node | null;
      if (el && (!to || !el.contains(to))) { el.removeAttribute("aria-describedby"); setAt((x) => (x?.el === el ? null : x)); }
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setAt(null); };
    const gone = () => setAt(null);
    document.addEventListener("mouseover", show); document.addEventListener("focusin", show);
    document.addEventListener("mouseout", hide); document.addEventListener("focusout", hide);
    document.addEventListener("keydown", key, true); window.addEventListener("scroll", gone, true); window.addEventListener("resize", gone);
    return () => {
      document.removeEventListener("mouseover", show); document.removeEventListener("focusin", show);
      document.removeEventListener("mouseout", hide); document.removeEventListener("focusout", hide);
      document.removeEventListener("keydown", key, true); window.removeEventListener("scroll", gone, true); window.removeEventListener("resize", gone);
    };
  }, []);
  useLayoutEffect(() => {
    if (!at || !box.current) { setPos(null); return; }
    const a = at.el.getBoundingClientRect(), t = box.current.getBoundingClientRect();
    setPos(placeTip({ left: a.left, top: a.top, width: a.width, height: a.height }, { width: t.width, height: t.height }, { width: window.innerWidth, height: window.innerHeight }));
  }, [at]);
  if (!at) return null;
  return createPortal(<div ref={box} id={ID} role="tooltip" className={`kbtip${pos?.side === "above" ? " up" : ""}`} style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}>{at.text}</div>, document.body);
}
