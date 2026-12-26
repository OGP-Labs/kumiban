// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.5: where a Select's list opens and how tall it may be. A dialog scrolls its own content, so a list inside one is
// cut off at the dialog's edge, not the window's: measure both, open on the side with more room when the list doesn't
// fit below, and cap its height to that room so it scrolls instead of being cut off.
export interface Edge { top: number; bottom: number }

export function menuRoom(button: Edge, clip: Edge | null, viewport: number, want: number): { up: boolean; room: number } {
  const top = Math.max(0, clip?.top ?? 0), bottom = Math.min(viewport, clip?.bottom ?? viewport);
  const below = bottom - button.bottom - 8, above = button.top - top - 8;
  const up = below < want && above > below;
  return { up, room: Math.max(120, Math.floor(up ? above : below)) };
}
