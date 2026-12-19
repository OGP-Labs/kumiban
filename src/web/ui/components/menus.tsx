// SPDX-License-Identifier: FSL-1.1-MIT
// Popover menus (SPEC §10 "menus support arrow keys and Esc"; prototype/components/menus.js). One behaviour for every
// menu: the first item takes focus when it opens (unless an item already has it), ↑/↓ move between enabled items and
// wrap, Esc closes and puts focus back on the button that opened it, and a click or touch outside closes (pointerdown:
// a touch that starts a scroll sends no mousedown, so the menu stayed open over the moving page, 1.21.7).
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { menuStep } from "../lib/menu-keys.ts";

export const MENU_ITEMS = ".pop .mi:not(:disabled), .pop .thsw";
const FIRST = ".pop .mi, .pop button";

// the keys and outside click for a menu whose open state lives elsewhere (several menus sharing one state); `first`
// picks what takes focus on opening (a menu with a ✕ in its title passes ".pop .mi")
export function useMenuKeys<E extends HTMLElement = HTMLDivElement>(open: boolean, close: () => void, first = FIRST) {
  const box = useRef<E>(null), btn = useRef<HTMLButtonElement>(null);
  const shut = useRef(close);
  shut.current = close;
  useEffect(() => {
    if (!open) return;
    const b = box.current, a = document.activeElement;
    // preventScroll: focusing the first item must not scroll the board sideways (1.2.0)
    if (!(a && a !== btn.current && b?.querySelector(".pop")?.contains(a))) b?.querySelector<HTMLElement>(first)?.focus({ preventScroll: true });
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) shut.current(); };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [open, first]);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (!open) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); shut.current(); btn.current?.focus(); return; }
    const items = [...(box.current?.querySelectorAll<HTMLElement>(MENU_ITEMS) ?? [])];
    const to = menuStep(items, document.activeElement as HTMLElement | null, e.key);
    if (!to) return;
    e.preventDefault();
    to.focus({ preventScroll: true });
  };
  return { box, btn, onKeyDown };
}

// a menu with its own open state
export function useMenu() {
  const [open, setOpen] = useState(false);
  return { open, setOpen, ...useMenuKeys(open, () => setOpen(false)) };
}
