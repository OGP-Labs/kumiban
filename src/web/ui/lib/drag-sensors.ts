// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.7: one set of drag sensors for the board, the sidebar boards and checklists. A mouse or pen drags after a few px;
// a finger drags only after a long press, so a swipe that starts on a card scrolls the list. Phones send pointer events
// for a finger too, so a plain PointerSensor picked a card up after its distance, before TouchSensor's long press.
import { KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import type { KeyboardCoordinateGetter } from "@dnd-kit/core";

// a finger: hold this long without moving more than `tolerance` px; a move beyond it is a scroll and cancels the drag
export const TOUCH_HOLD = { delay: 220, tolerance: 6 } as const;

const pointerDown = PointerSensor.activators[0]!;
// PointerSensor for mouse and pen only; a touch pointer is left to TouchSensor
export class MousePenSensor extends PointerSensor {
  static override activators: typeof PointerSensor.activators = [{
    eventName: "onPointerDown",
    handler: (e, opts) => (e.nativeEvent.pointerType === "touch" ? false : pointerDown.handler(e, opts)),
  }];
}

export function useDragSensors(distance: number, coordinateGetter: KeyboardCoordinateGetter) {
  return useSensors(
    useSensor(MousePenSensor, { activationConstraint: { distance } }),
    useSensor(TouchSensor, { activationConstraint: TOUCH_HOLD }),
    useSensor(KeyboardSensor, { coordinateGetter }),
  );
}
