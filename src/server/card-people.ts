// SPDX-License-Identifier: FSL-1.1-MIT
// People on a card (1.2.1): besides its one owner, a card can have people on it, like Trello members. They show on the
// card face and in the card detail, and get the owner's card notifications. Rows of people who can no longer see the
// board stay (so adding them back to the board brings them back) but are never shown or notified: every read filters
// by who can see the board now.
import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { agentSessions, boardMembers, boards, cardPeople } from "./db/schema.ts";
import { canSee } from "./access.ts";
import type { Viewer } from "./access.ts";
type Board = typeof boards.$inferSelect;
import { peopleWhoSee } from "./decisions.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

// card id -> user ids on it, in the order they were added
export async function peopleOnCards(db: DB | Tx, workspaceId: string, cardIds: string[]) {
  const out = new Map<string, string[]>();
  if (!cardIds.length) return out;
  const rows = await db.select({ c: cardPeople.cardId, u: cardPeople.userId, at: cardPeople.createdAt }).from(cardPeople)
    .where(and(eq(cardPeople.workspaceId, workspaceId), inArray(cardPeople.cardId, cardIds)));
  rows.sort((x, y) => x.at.getTime() - y.at.getTime());
  for (const r of rows) out.set(r.c, [...(out.get(r.c) ?? []), r.u]);
  return out;
}

// the people on one card who can see its board now
export async function cardPeopleWhoSee(db: DB | Tx, b: Board, cardId: string) {
  const [on, ps] = await Promise.all([peopleOnCards(db, b.workspaceId, [cardId]), peopleWhoSee(db, b)]);
  const ids = on.get(cardId) ?? [];
  return ids.map((id) => ps.find((p) => p.id === id)).filter((p): p is (typeof ps)[number] => !!p);
}

// add or remove people on a card; returns who actually changed. The caller checks permission and that each person can
// see the board, and writes the activity rows.
export async function addCardPeople(db: DB | Tx, o: { workspaceId: string; cardId: string; userIds: string[]; by: string | null; now: Date }) {
  if (!o.userIds.length) return [];
  const rows = await db.insert(cardPeople).values(o.userIds.map((userId) => ({ cardId: o.cardId, userId, workspaceId: o.workspaceId, createdAt: o.now, createdBy: o.by }))).onConflictDoNothing().returning({ u: cardPeople.userId });
  return rows.map((r) => r.u);
}
export async function removeCardPeople(db: DB | Tx, o: { workspaceId: string; cardId: string; userIds: string[] }) {
  if (!o.userIds.length) return [];
  const rows = await db.delete(cardPeople).where(and(eq(cardPeople.workspaceId, o.workspaceId), eq(cardPeople.cardId, o.cardId), inArray(cardPeople.userId, o.userIds))).returning({ u: cardPeople.userId });
  return rows.map((r) => r.u);
}

// "Claude Code · Lena · Kumiban": the session that wrote an agent's comment or uploaded its file, named by the board
// the session worked on, else its repository (1.2.1). Session id -> label; ids from another workspace are ignored, and a
// board the viewer can't see is never named (no label then).
export async function sessionLabels(db: DB, workspaceId: string, ids: (string | null | undefined)[], viewer: Viewer) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  const out = new Map<string, string>();
  if (!want.length) return out;
  const rows = await db.select({ id: agentSessions.id, repo: agentSessions.repo, boardId: boards.id, board: boards.name, visibility: boards.visibility }).from(agentSessions)
    .leftJoin(boards, and(eq(boards.id, agentSessions.boardId), eq(boards.workspaceId, workspaceId)))
    .where(and(eq(agentSessions.workspaceId, workspaceId), inArray(agentSessions.id, want)));
  const bids = [...new Set(rows.map((r) => r.boardId).filter((x): x is string => !!x))];
  const mem = bids.length ? await db.select({ b: boardMembers.boardId, u: boardMembers.userId }).from(boardMembers).where(inArray(boardMembers.boardId, bids)) : [];
  for (const r of rows) {
    if (r.boardId && r.visibility) {
      if (canSee({ visibility: r.visibility, memberIds: mem.filter((m) => m.b === r.boardId).map((m) => m.u) }, viewer) && r.board) out.set(r.id, r.board);
    } else if (r.repo) out.set(r.id, r.repo);
  }
  return out;
}
