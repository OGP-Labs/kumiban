// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.1 (SPEC §6.3a "To: all sessions on a board", §11n item 5; prototype chat.js toPop/chatToAll): the To picker's
// "All sessions on <board>" item, offered when the board being shared has two or more open sessions (subagents don't
// count), and the words on a broadcast and its receipt.
import { isOpen } from "../../../shared/session-status.ts";
import type { StatusIn } from "../../../shared/session-status.ts";

export const ALL_PREFIX = "all:";
type T0 = StatusIn & { boardId: string; boardName: string; parentId?: string | null };

// the item for the shared board, or null (sharing nothing, or fewer than two open sessions there)
export function allSessionsItem<T extends T0>(targets: T[], sharedBoardId: string | null): { boardId: string; boardName: string; n: number } | null {
  if (!sharedBoardId) return null;
  const open = targets.filter((t) => t.boardId === sharedBoardId && !t.parentId && isOpen(t));
  return open.length > 1 ? { boardId: sharedBoardId, boardName: open[0]!.boardName, n: open.length } : null;
}
export const allLabel = (board: string) => `All sessions on ${board}`;
export const allSub = (n: number) => `${n} open sessions · for “stop” or “status”, not for tasks`;
export const allTrigger = (n: number, board: string) => `All ${n} sessions on ${board}`;
// the line above the sent bubble, and the receipt under it
export const bcLine = (n: number, board: string) => `To all ${n} sessions on ${board}`;
export const bcReceipt = (picked: number, n: number) => (picked ? `Picked up by ${picked} of ${n}` : `Sent to ${n} sessions`);
export const bcQuote = (text: string) => `To all sessions: ${text}`;
