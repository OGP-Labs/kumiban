// SPDX-License-Identifier: FSL-1.1-MIT
// Enter motion (SPEC §11e): which cards play the prototype's cardIn when they
// mount. A card is new when the board's last render didn't have it. The first render of a board animates nothing, a
// card moved to another list keeps its id (no replay), and the real card that replaces an optimistic "tmp-" one
// doesn't play it a second time.
export interface Seen { board: string; ids: ReadonlySet<string>; tmp: boolean }

export const seenOf = (board: string, ids: readonly string[]): Seen => ({ board, ids: new Set(ids), tmp: ids.some((i) => i.startsWith("tmp-")) });

export function isFreshCard(seen: Seen | null, board: string, id: string): boolean {
  if (!seen || seen.board !== board || seen.ids.has(id)) return false;
  return id.startsWith("tmp-") || !seen.tmp;
}
