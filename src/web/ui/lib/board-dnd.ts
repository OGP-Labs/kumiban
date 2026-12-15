// SPDX-License-Identifier: FSL-1.1-MIT
// Dragging lists (1.2.0): with closestCorners over every droppable, a list dropped over a list that has cards
// found a card ("c:<id>") as its target and the drop was ignored. A dragged list now collides only with lists, and
// any card or list-body target still maps to its list.
import { closestCenter, closestCorners } from "@dnd-kit/core";
import type { CollisionDetection, DropAnimation } from "@dnd-kit/core";

export const isListId = (id: string | number) => String(id).startsWith("l:");

// 1.2.3: a dragged list lands the way the prototype decides it (moveDrag): it goes before the first other list whose
// middle is right of the pointer. `slots` are the lists' places when the drag began, left to right or not; the answer
// is the id now in that slot, so arrayMove(from, index of it) puts the list there (its own id = no move).
export type Slot = { id: string; left: number; width: number };
export function listSlot(x: number, slots: Slot[], activeId: string): string | null {
  const order = [...slots].sort((a, b) => a.left - b.left);
  if (!order.some((s) => s.id === activeId)) return null;
  const t = order.filter((s) => s.id !== activeId && s.left + s.width / 2 < x).length;
  return order[t]?.id ?? null;
}

// the lists' places when a list drag begins, and the board's scroll then, so auto-scroll during the drag is allowed for
let slots: Slot[] = [];
let cols: HTMLElement | null = null;
let scroll0 = 0;
export function beginListDrag(el: HTMLElement | null) {
  cols = el; scroll0 = el?.scrollLeft ?? 0;
  slots = el ? [...el.querySelectorAll<HTMLElement>("[data-list]")].map((n) => { const r = n.getBoundingClientRect(); return { id: `l:${n.dataset.list ?? ""}`, left: r.left, width: r.width }; }) : [];
}
export function endListDrag() { slots = []; cols = null; }

export const boardCollision: CollisionDetection = (args) => {
  if (!isListId(args.active.id)) return closestCorners(args);
  const lists = args.droppableContainers.filter((c) => isListId(c.id));
  const p = args.pointerCoordinates;
  if (p && slots.length) {
    const id = listSlot(p.x + ((cols?.scrollLeft ?? scroll0) - scroll0), slots, String(args.active.id));
    const c = id ? lists.find((l) => String(l.id) === id) : undefined;
    if (c) return [{ id: c.id, data: { droppableContainer: c, value: 0 } }];
  }
  // the keyboard has no pointer: nearest list by centre
  return closestCenter({ ...args, droppableContainers: lists });
};

// the list a dragged list was dropped on: "l:<id>" as is, a card "c:<id>" or a list body "<id>" by the list it is in
export function listTarget(over: string, listOfCard: (cardId: string) => string | undefined, listIds: string[]): string | null {
  if (isListId(over)) return over.slice(2);
  if (over.startsWith("c:")) return listOfCard(over.slice(2)) ?? null;
  return listIds.includes(over) ? over : null;
}

// the index a list goes to with List menu › Move list left/right (or a position number, 1-based)
export function moveIndex(count: number, from: number, to: number): number | null {
  if (from < 0 || from >= count) return null;
  const t = Math.max(0, Math.min(count - 1, to));
  return t === from ? null : t;
}

// a press on the list starts a list drag unless it lands on a card, a control, a field or an open menu
const NO_GRAB = "[data-card], button, a, input, textarea, select, label, [contenteditable=\"true\"], [role=\"menu\"], dialog, .pop, .composer, .addform";
export function grabBlocked(target: EventTarget | null): boolean {
  const el = target as { closest?: (sel: string) => unknown } | null;
  return !el || typeof el.closest !== "function" || el.closest(NO_GRAB) != null;
}

// 1.2.3 (group H): a checklist item lands the way a card does (board.tsx LAND): the lifted copy slides onto the gap in
// 180 ms with the --ease curve and straightens on the way
export const ITEM_LAND: DropAnimation = { duration: 180, easing: "cubic-bezier(.2,.7,.3,1)", sideEffects: ({ dragOverlay }) => { dragOverlay.node.classList.add("landing"); } };
