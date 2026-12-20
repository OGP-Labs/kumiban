// SPDX-License-Identifier: FSL-1.1-MIT
// The main chat's "To" session (prototype chatTo): the session picked, else the one the routing rule picks (SPEC §6.3a
// "Which session gets it", src/shared/chat-route.ts), so what To shows is where the message goes. 1.19.1: it changes
// only when the person picks one or views another board (1.21.3: or card). The default is held per board and card in
// view, and every session seen in this conversation is remembered (`known`), so a reload that reorders the list, a
// status change, or the session dropping out of the list never moves it.
// 1.21.3: viewing a board with no open session, To shows that board's ended session ("goes to the next session on
// it"), or nothing when it has none; never a session on another board.
// 1.21.11: `viewedBoardId` is the board of what the person is sharing (null with sharing off). While sharing, only that
// board's sessions can be picked (`pickable`); a pick on another board is dropped (`to` comes back null), so a pick
// never carries over to a page whose shared board it isn't on. Before, the pick won everywhere until the chat closed.
import { routeSession, toSessionAllowed } from "../../../shared/chat-route.ts";

export type ToHeld = { key: string; id: string } | null;
type T0 = { sessionId: string; boardId: string; lastSeenAt?: string; cards?: { cardId: string }[] };

// while sharing what's on a board, only that board's sessions can be picked; sharing off, any session
export const pickable = (t: { boardId: string | null }, sharedBoardId: string | null) => toSessionAllowed(t.boardId, sharedBoardId);

export function chatTarget<T extends T0>(o: { targets: T[]; known: Map<string, T>; to: string | null; viewedBoardId: string | null; viewedCardId?: string | null; lastSessionId?: string | null; held: ToHeld; isOpen: (t: T) => boolean }): { target: T | null; held: ToHeld; to: string | null } {
  for (const t of o.targets) o.known.set(t.sessionId, t);
  const row = (id: string | null) => (id ? o.targets.find((t) => t.sessionId === id) ?? o.known.get(id) ?? null : null);
  const picked = row(o.to);
  if (picked && pickable(picked, o.viewedBoardId)) return { target: picked, held: o.held, to: o.to };
  const key = `${o.viewedBoardId ?? ""}:${o.viewedCardId ?? ""}`;
  const kept = o.held && o.held.key === key ? row(o.held.id) : null;
  if (kept) return { target: kept, held: o.held, to: null };
  const routed = routeSession(o.targets.map((t) => ({ id: t.sessionId, boardId: t.boardId, cardIds: (t.cards ?? []).map((c) => c.cardId), lastSeenAt: t.lastSeenAt ? Date.parse(t.lastSeenAt) : 0, open: o.isOpen(t) })),
    { boardId: o.viewedBoardId, cardId: o.viewedCardId ?? null, lastChatted: o.lastSessionId ?? null });
  const first = row(routed) ?? (o.viewedBoardId ? o.targets.find((t) => t.boardId === o.viewedBoardId) ?? null : o.targets[0] ?? null);
  return { target: first, held: first ? { key, id: first.sessionId } : null, to: null };
}
