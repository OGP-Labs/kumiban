// SPDX-License-Identifier: FSL-1.1-MIT
// Where a Select's list opens and how tall it may be: down when it fits below the button, otherwise on the side with
// more room, capped to that room so it scrolls instead of running off the window. 1.24.1: the list is drawn in the top
// layer, so no dialog or scrolling box clips it and only the window counts (1.23.5 measured the dialog too).
export interface Edge { top: number; bottom: number }

export function menuRoom(button: Edge, viewport: number, want: number): { up: boolean; room: number } {
  const below = viewport - button.bottom - 8, above = button.top - 8;
  const up = below < want && above > below;
  return { up, room: Math.max(120, Math.floor(up ? above : below)) };
}
