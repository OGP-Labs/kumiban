// SPDX-License-Identifier: FSL-1.1-MIT
// Order keys (fractional indexing, SPEC "Ordering") are chosen here, never by a client. A caller says where an item goes
// (right after one sibling, right before one, or at the end) and the key is computed inside its transaction from the
// current neighbours, under a transaction lock on that set of siblings, so two concurrent inserts never pick one key.
// Equal keys left by older versions are renumbered in their shown order before placing, never papered over.
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { z } from "zod";
import type { DB } from "./db/index.ts";
import { boards, cards, checklistItems, checklists, decisionViews, labels, lists } from "./db/schema.ts";
import { updateRows, type Row } from "./db/bulk.ts";
import { fail } from "./http.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Ordered = typeof boards | typeof lists | typeof cards | typeof checklists | typeof checklistItems | typeof labels | typeof decisionViews;
export type Siblings = { table: Ordered; where: SQL; key: string; touch: boolean };
export type Place = { afterId?: string | undefined; beforeId?: string | undefined };
export type Placed = { id: string; position: string };

// request fields: where the item goes; neither = at the end
export const placeFields = { afterId: z.string().uuid().optional(), beforeId: z.string().uuid().optional() };
export const placing = (v: Place) => v.afterId !== undefined || v.beforeId !== undefined;

const where = (...c: (SQL | undefined)[]) => and(...c) as SQL;
export const siblings = {
  boards: (workspaceId: string): Siblings => ({ table: boards, where: where(eq(boards.workspaceId, workspaceId), isNull(boards.deletedAt)), key: `boards:${workspaceId}`, touch: true }),
  lists: (boardId: string): Siblings => ({ table: lists, where: where(eq(lists.boardId, boardId), isNull(lists.deletedAt)), key: `lists:${boardId}`, touch: true }),
  cards: (listId: string): Siblings => ({ table: cards, where: where(eq(cards.listId, listId), isNull(cards.deletedAt)), key: `cards:${listId}`, touch: true }),
  checklists: (cardId: string): Siblings => ({ table: checklists, where: where(eq(checklists.cardId, cardId), isNull(checklists.deletedAt)), key: `checklists:${cardId}`, touch: true }),
  items: (checklistId: string): Siblings => ({ table: checklistItems, where: where(eq(checklistItems.checklistId, checklistId), isNull(checklistItems.deletedAt)), key: `items:${checklistId}`, touch: true }),
  labels: (boardId: string): Siblings => ({ table: labels, where: eq(labels.boardId, boardId), key: `labels:${boardId}`, touch: false }),
  decisionViews: (workspaceId: string, userId: string): Siblings => ({ table: decisionViews, where: where(eq(decisionViews.workspaceId, workspaceId), eq(decisionViews.userId, userId)), key: `views:${workspaceId}:${userId}`, touch: false }),
};

// held until the transaction ends; every writer of this sibling set takes it before reading the neighbours
export async function lockSiblings(tx: Tx, s: Siblings) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${s.key}))`);
}

async function ordered(tx: Tx, s: Siblings): Promise<Placed[]> {
  const r = await tx.execute(sql`select id::text as id, position from ${s.table} where ${s.where} order by position collate "C", id`);
  return (r as unknown as { rows: Placed[] }).rows;
}

// the key for `self` (null for a new item) at `at` among `s`. `renumbered` lists siblings whose keys changed (only when
// equal keys had to be spread out first); the caller sends them back so clients can apply them.
export async function place(tx: Tx, s: Siblings, self: string | null, at: Place, now: Date): Promise<{ position: string; renumbered: Placed[] }> {
  await lockSiblings(tx, s);
  const all = (await ordered(tx, s)).filter((r) => r.id !== self);
  const anchor = at.afterId ?? at.beforeId;
  let i = all.length;
  if (anchor !== undefined) {
    const j = all.findIndex((r) => r.id === anchor);
    if (j < 0) fail(409, "moved", "Something moved here meanwhile. Reload and try again.");
    i = at.afterId !== undefined ? j + 1 : j;
  }
  const a = all[i - 1]?.position ?? null, b = all[i]?.position ?? null;
  if (a === null || b === null || a < b) return { position: generateKeyBetween(a, b), renumbered: [] };
  // equal keys around the gap: give every sibling a fresh key in the order they are shown, leaving slot i for self
  const keys = generateNKeysBetween(null, null, all.length + 1);
  const renumbered = all.map((r, k) => ({ id: r.id, position: keys[k < i ? k : k + 1] as string }));
  await setPositions(tx, s, renumbered, now);
  return { position: keys[i] as string, renumbered };
}

// `n` fresh keys for a set that is being replaced whole (saved decision views), under the set's lock
export async function keysForAll(tx: Tx, s: Siblings, n: number): Promise<string[]> {
  await lockSiblings(tx, s);
  return n ? generateNKeysBetween(null, null, n) : [];
}

// `n` keys after the current last sibling, for a batch appended in order (move all cards, delete list into another)
export async function appendN(tx: Tx, s: Siblings, n: number): Promise<string[]> {
  await lockSiblings(tx, s);
  if (!n) return [];
  const r = await tx.execute(sql`select position from ${s.table} where ${s.where} order by position collate "C" desc limit 1`);
  const last = (r as unknown as { rows: { position: string }[] }).rows[0]?.position ?? null;
  return generateNKeysBetween(last, null, n);
}

// new keys for many rows in one UPDATE (db/bulk.ts); `listId` (cards) moves them too. `s.where` still scopes the write,
// so a row that left the set meanwhile is not touched.
export async function setPositions(tx: Tx, s: { table: Ordered; where: SQL; touch: boolean }, rows: (Placed & { listId?: string })[], now: Date) {
  const moves = rows.some((r) => r.listId !== undefined);
  await updateRows(tx, s.table, moves ? { position: "text", list_id: "uuid" } : { position: "text" },
    rows.map((r): Row => (moves ? { id: r.id, position: r.position, list_id: r.listId ?? null } : { id: r.id, position: r.position })),
    { set: s.touch ? [sql`updated_at = ${now.toISOString()}::timestamptz`] : [], where: s.where });
}
