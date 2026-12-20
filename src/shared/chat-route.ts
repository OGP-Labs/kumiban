// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.3 (SPEC §6.3a "Which session gets it"): the one rule for where a main-chat message goes when the person didn't
// pick a session in To. The server routes with it when the message is sent, and the web's To picker preselects with
// it, so what the picker shows is where the message goes.
//   - A message with a board (from the board or card the person is viewing, or a reference): an open session on that
//     board, the one working on that card first, then the most recently active. None open: null, and the message waits
//     for the next session that starts on that board. Never a session with no board or on another board.
//   - A message with no board: the session the person last chatted with, if still open, then the most recently active
//     open session.
export interface RouteSession { id: string; boardId: string | null; cardIds: readonly string[]; lastSeenAt: number; open: boolean }
export interface RouteMessage { boardId: string | null; cardId?: string | null; lastChatted?: string | null }

const newest = (ss: RouteSession[]) => [...ss].sort((x, y) => y.lastSeenAt - x.lastSeenAt)[0] ?? null;

export function routeSession(all: readonly RouteSession[], m: RouteMessage): string | null {
  const open = all.filter((s) => s.open);
  if (m.boardId) {
    const on = open.filter((s) => s.boardId === m.boardId);
    const card = m.cardId ? newest(on.filter((s) => s.cardIds.includes(m.cardId!))) : null;
    return (card ?? newest(on))?.id ?? null;
  }
  const last = m.lastChatted ? open.find((s) => s.id === m.lastChatted) : undefined;
  return (last ?? newest(open))?.id ?? null;
}

// 1.21.11 (SPEC §6.3a): while the person shares what they're viewing (a board, or a card or decision on one), a message
// can go "To" only a session on that board; sharing off (no shared board), to any session. The web's To picker
// disables the rest, and the server refuses a send that breaks it.
export const toSessionAllowed = (sessionBoardId: string | null, sharedBoardId: string | null) => !sharedBoardId || sessionBoardId === sharedBoardId;
