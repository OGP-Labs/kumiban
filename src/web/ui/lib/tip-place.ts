// SPDX-License-Identifier: FSL-1.1-MIT
// Where a tooltip goes (1.2.0): below the anchor, centred, shifted to stay inside the
// viewport with a margin, and flipped above when there is no room below. Pure, so it is unit tested.
export interface Box { left: number; top: number; width: number; height: number }
export const TIP_GAP = 8, TIP_MARGIN = 8;
export function placeTip(anchor: Box, tip: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number; side: "below" | "above" } {
  const maxLeft = Math.max(TIP_MARGIN, view.width - tip.width - TIP_MARGIN);
  const left = Math.min(maxLeft, Math.max(TIP_MARGIN, anchor.left + anchor.width / 2 - tip.width / 2));
  const below = anchor.top + anchor.height + TIP_GAP;
  if (below + tip.height + TIP_MARGIN <= view.height || anchor.top - TIP_GAP - tip.height < TIP_MARGIN) return { left, top: below, side: "below" };
  return { left, top: anchor.top - TIP_GAP - tip.height, side: "above" };
}
