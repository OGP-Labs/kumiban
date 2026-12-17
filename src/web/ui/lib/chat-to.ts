// SPDX-License-Identifier: FSL-1.1-MIT
// The main chat's "To" session (prototype chatTo): the session picked, else one on the board in view (an active one
// first), else the first. 1.19.1: it changes only when the person picks one or views another board. The default is
// held per board in view, and every session seen in this conversation is remembered (`known`), so a reload that
// reorders the list, a status change, or the session dropping out of the list never moves it.
export type ToHeld = { key: string; id: string } | null;

export function chatTarget<T extends { sessionId: string; boardId: string }>(o: { targets: T[]; known: Map<string, T>; to: string | null; viewedBoardId: string | null; held: ToHeld; isActive: (t: T) => boolean }): { target: T | null; held: ToHeld } {
  for (const t of o.targets) o.known.set(t.sessionId, t);
  const row = (id: string | null) => (id ? o.targets.find((t) => t.sessionId === id) ?? o.known.get(id) ?? null : null);
  const picked = row(o.to);
  if (picked) return { target: picked, held: o.held };
  const key = o.viewedBoardId ?? "";
  const kept = o.held && o.held.key === key ? row(o.held.id) : null;
  if (kept) return { target: kept, held: o.held };
  const onViewed = o.viewedBoardId ? o.targets.filter((t) => t.boardId === o.viewedBoardId) : [];
  const first = onViewed.find(o.isActive) ?? onViewed[0] ?? o.targets[0] ?? null;
  return { target: first, held: first ? { key, id: first.sessionId } : null };
}
