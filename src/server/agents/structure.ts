// SPDX-License-Identifier: FSL-1.1-MIT
// Agent tools for a board's lists, labels and description (1.2.0, SPEC §6): create, rename, move and archive lists;
// create and rename labels; edit the board description. Behind the per-agent permission "Edit lists and labels"
// (agents.perm_lists, on for agents created from 1.8.1) and the owner's own right to change boards (a guest owner can't, so neither can
// the agent). Deleting, people, roles, settings and visibility stay a person's job; boards are still proposed.
import { writable } from "./core.ts";
import { and, eq, isNull, sql } from "drizzle-orm";
import { place, siblings } from "../positions.ts";
import { boards, labels, lists } from "../db/schema.ts";
import { freeLabelColor, moveAllCards, sortListCards } from "../routes/boards.ts";
import type { SortBy } from "../routes/boards.ts";
import { can } from "../access.ts";
import { UUID_RE } from "../../shared/ids.ts";
import { LABEL_KEYS, paletteKey } from "../../shared/palette.ts";
import { AgentError, boardRef, boardsFor, forgetBoards, log, notPaused, perm } from "./core.ts";
import type { Ag } from "./core.ts";

type Board = typeof boards.$inferSelect;
type List = typeof lists.$inferSelect;
type Label = typeof labels.$inferSelect;
const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

// the gate every tool here passes: not paused, permission on, and the owner may change this board
async function gate(ag: Ag, boardId: unknown): Promise<Board> {
  notPaused(ag);
  perm(ag, "lists");
  const b = await sessionOr(ag, boardId);
  await writable(ag, b);
  if (!can(ag.owner.role, "editBoard")) throw new AgentError(403, `${b.name} is read-only for ${ag.agent.name}: its owner (${ag.owner.name}) can't change boards, lists or labels in this workspace.`);
  return b;
}
async function sessionOr(ag: Ag, boardId: unknown): Promise<Board> {
  if (boardId !== undefined && boardId !== null && boardId !== "") return boardRef(ag, boardId);
  const b = ag.session?.boardId ? (await boardsFor(ag, { ids: [ag.session.boardId] }))[0] : undefined;
  if (!b) throw new AgentError(400, "board_id is required (or call hello first so this session has a board).");
  return b;
}
const openLists = (ag: Ag, b: Board) => ag.d.db.select().from(lists).where(and(eq(lists.boardId, b.id), isNull(lists.archivedAt), isNull(lists.deletedAt))).orderBy(sql`${lists.position} collate "C", ${lists.id}`);
async function listIn(ag: Ag, b: Board, ref: unknown): Promise<{ l: List; all: List[] }> {
  const r = str(ref, 100).toLowerCase();
  if (!r) throw new AgentError(400, "list_id is required (a list id or name).");
  const all = await openLists(ag, b);
  const l = all.find((x) => x.id === r) ?? all.find((x) => x.name.toLowerCase() === r);
  if (!l) throw new AgentError(404, `No list "${str(ref, 100)}" on ${b.name}. Lists: ${all.map((x) => x.name).join(", ") || "none"}.`);
  return { l, all };
}
// list_id may be a uuid without board_id: find its board among the ones the agent sees
async function boardOfList(ag: Ag, x: { board_id?: unknown; list_id?: unknown }) {
  if (!x.board_id && UUID_RE.test(str(x.list_id, 100))) {
    const [l] = await ag.d.db.select({ boardId: lists.boardId }).from(lists).innerJoin(boards, eq(boards.id, lists.boardId)).where(and(eq(lists.id, str(x.list_id, 100).toLowerCase()), eq(boards.workspaceId, ag.agent.workspaceId)));
    if (l) return gate(ag, l.boardId);
  }
  return gate(ag, x.board_id);
}
const listOut = (l: List, b: Board) => ({ id: l.id, name: l.name, board: b.prefix });
const labelOut = (l: Label, b: Board) => ({ id: l.id, name: l.name, color: l.color, board: b.prefix });
const MAX_LISTS = 50;

export async function createList(ag: Ag, x: { board_id?: unknown; name?: unknown; after_list?: unknown }) {
  const b = await gate(ag, x.board_id);
  const name = str(x.name, 80);
  if (!name) throw new AgentError(400, "name is required.");
  const all = await openLists(ag, b);
  if (all.length >= MAX_LISTS) throw new AgentError(409, `${b.name} already has ${MAX_LISTS} lists.`);
  const after = x.after_list !== undefined && x.after_list !== null && x.after_list !== "" ? (await listIn(ag, b, x.after_list)).l : null;
  const now = ag.d.now();
  const l = await ag.d.db.transaction(async (tx) => {
    const { position } = await place(tx, siblings.lists(b.id), null, after ? { afterId: after.id } : {}, now);
    const [l] = await tx.insert(lists).values({ boardId: b.id, name, position, createdAt: now, updatedAt: now }).returning();
    if (!l) throw new Error("list insert returned nothing");
    await log(ag, tx, b, null, "list_added", { listId: l.id, name });
    return l;
  });
  return { ok: true, list: listOut(l, b) };
}

export async function renameList(ag: Ag, x: { board_id?: unknown; list_id?: unknown; name?: unknown }) {
  const b = await boardOfList(ag, x);
  const { l } = await listIn(ag, b, x.list_id);
  const name = str(x.name, 80);
  if (!name) throw new AgentError(400, "name is required.");
  if (name === l.name) return { ok: true, list: listOut(l, b) };
  const [r] = await ag.d.db.transaction(async (tx) => {
    const r = await tx.update(lists).set({ name, updatedAt: ag.d.now() }).where(and(eq(lists.id, l.id), eq(lists.boardId, b.id))).returning();
    await log(ag, tx, b, null, "list_updated", { listId: l.id, name, from: l.name });
    return r;
  });
  return { ok: true, list: listOut(r ?? l, b) };
}

// to: 1-based position among the board's open lists ("1" = leftmost)
export async function moveList(ag: Ag, x: { board_id?: unknown; list_id?: unknown; to?: unknown }) {
  const b = await boardOfList(ag, x);
  const { l, all } = await listIn(ag, b, x.list_id);
  const to = Math.trunc(Number(x.to));
  if (!Number.isFinite(to) || to < 1) throw new AgentError(400, `to is the list's new position, 1 to ${all.length}.`);
  const rest = all.filter((y) => y.id !== l.id), t = Math.min(to, all.length) - 1;
  if (all[t]?.id === l.id) return { ok: true, list: listOut(l, b), position: t + 1 };
  const prev = rest[t - 1], next = rest[t];
  await ag.d.db.transaction(async (tx) => {
    const { position } = await place(tx, siblings.lists(b.id), l.id, prev ? { afterId: prev.id } : next ? { beforeId: next.id } : {}, ag.d.now());
    await tx.update(lists).set({ position, updatedAt: ag.d.now() }).where(and(eq(lists.id, l.id), eq(lists.boardId, b.id)));
    await log(ag, tx, b, null, "list_moved", { listId: l.id, position, to: t + 1 });
  });
  return { ok: true, list: listOut(l, b), position: t + 1 };
}

// sort_list (1.3.3): the List menu's Sort, by due date, newest first or title; one new position per open card
export const SORT_BY = ["due", "created", "title"] as const;
export async function sortList(ag: Ag, x: { board_id?: unknown; list_id?: unknown; by?: unknown }) {
  const b = await boardOfList(ag, x);
  const { l } = await listIn(ag, b, x.list_id);
  const by = String(x.by ?? "") as SortBy;
  if (!(SORT_BY as readonly string[]).includes(by)) throw new AgentError(400, `by is one of: ${SORT_BY.join(", ")}.`);
  const db = ag.d.db, now = ag.d.now(), ws = ag.agent.workspaceId;
  const n = await db.transaction(async (tx) => {
    const sorted = await sortListCards(tx, { listId: l.id, workspaceId: ws, by, now });
    await log(ag, tx, b, null, "list_sorted", { listId: l.id, by });
    return sorted.length;
  });
  return { ok: true, list: listOut(l, b), by, cards: n };
}

// move_list_cards (1.3.3): the List menu's "Move all cards in this list": every open card to the end of another
// list on the same board, in order
export async function moveListCards(ag: Ag, x: { board_id?: unknown; list_id?: unknown; to_list?: unknown }) {
  const b = await boardOfList(ag, x);
  const { l } = await listIn(ag, b, x.list_id);
  const { l: to } = await listIn(ag, b, x.to_list);
  if (to.id === l.id) throw new AgentError(400, "to_list is another list on the same board.");
  const now = ag.d.now();
  const moved = await ag.d.db.transaction((tx) => moveAllCards(tx, { workspaceId: ag.agent.workspaceId, from: l.id, to: to.id, now, log: (id) => log(ag, tx, b, id, "card_moved", { fromListId: l.id, toListId: to.id }) }));
  if (!moved) throw new AgentError(400, "This list has too many cards to move at once.");
  return { ok: true, from: listOut(l, b), to: listOut(to, b), moved: moved.length };
}

// archive, not delete: a person can bring it back from the board's archive
export async function archiveList(ag: Ag, x: { board_id?: unknown; list_id?: unknown }) {
  const b = await boardOfList(ag, x);
  const { l, all } = await listIn(ag, b, x.list_id);
  if (all.length < 2) throw new AgentError(409, "A board needs at least one list.");
  await ag.d.db.transaction(async (tx) => {
    await tx.update(lists).set({ archivedAt: ag.d.now(), updatedAt: ag.d.now() }).where(and(eq(lists.id, l.id), eq(lists.boardId, b.id)));
    await log(ag, tx, b, null, "list_archived", { listId: l.id, name: l.name });
  });
  return { ok: true, archived: listOut(l, b), note: "Archived. A person can restore it from the board's archive." };
}

const colorOf = (v: unknown) => {
  if (v === undefined || v === null || v === "") return null;
  const k = paletteKey(String(v), LABEL_KEYS);
  if (!k || !LABEL_KEYS.includes(String(v).toLowerCase() as never)) throw new AgentError(400, `color is one of: ${LABEL_KEYS.join(", ")}.`);
  return k;
};

export async function createLabel(ag: Ag, x: { board_id?: unknown; name?: unknown; color?: unknown }) {
  const b = await gate(ag, x.board_id);
  const name = str(x.name, 40), picked = colorOf(x.color);
  if (!name) throw new AgentError(400, "name is required.");
  const db = ag.d.db;
  const all = await db.select().from(labels).where(eq(labels.boardId, b.id)).orderBy(sql`${labels.position} collate "C", ${labels.id}`);
  const same = all.find((y) => y.name.toLowerCase() === name.toLowerCase());
  if (same) throw new AgentError(409, `${b.name} already has a label "${same.name}" (${same.id}).`);
  const l = await db.transaction(async (tx) => {
    const { position } = await place(tx, siblings.labels(b.id), null, {}, ag.d.now());
    const color = picked ?? await freeLabelColor(tx, b.id);
    const [l] = await tx.insert(labels).values({ boardId: b.id, name, color, position, createdAt: ag.d.now() }).returning();
    if (!l) throw new Error("label insert returned nothing");
    await log(ag, tx, b, null, "label_added", { labelId: l.id, name });
    return l;
  });
  return { ok: true, label: labelOut(l, b) };
}

export async function renameLabel(ag: Ag, x: { board_id?: unknown; label_id?: unknown; name?: unknown; color?: unknown }) {
  const r = str(x.label_id, 100);
  if (!r) throw new AgentError(400, "label_id is required (a label id or name).");
  let b: Board;
  if (!x.board_id && UUID_RE.test(r)) {
    const [l] = await ag.d.db.select({ boardId: labels.boardId }).from(labels).innerJoin(boards, eq(boards.id, labels.boardId)).where(and(eq(labels.id, r.toLowerCase()), eq(boards.workspaceId, ag.agent.workspaceId)));
    b = await gate(ag, l?.boardId ?? x.board_id);
  } else b = await gate(ag, x.board_id);
  const all = await ag.d.db.select().from(labels).where(eq(labels.boardId, b.id));
  const l = all.find((y) => y.id === r.toLowerCase()) ?? all.find((y) => y.name.toLowerCase() === r.toLowerCase());
  if (!l) throw new AgentError(404, `No label "${r}" on ${b.name}. Labels: ${all.map((y) => y.name || "(no name)").join(", ") || "none"}.`);
  const name = x.name === undefined ? undefined : str(x.name, 40), color = colorOf(x.color);
  if (name === undefined && !color) throw new AgentError(400, "Give a new name, a color, or both.");
  if (name && all.some((y) => y.id !== l.id && y.name.toLowerCase() === name.toLowerCase())) throw new AgentError(409, `${b.name} already has a label "${name}".`);
  const set = { ...(name !== undefined ? { name } : {}), ...(color ? { color } : {}) };
  const [out] = await ag.d.db.transaction(async (tx) => {
    const out = await tx.update(labels).set(set).where(and(eq(labels.id, l.id), eq(labels.boardId, b.id))).returning();
    await log(ag, tx, b, null, "label_updated", { labelId: l.id, ...set });
    return out;
  });
  return { ok: true, label: labelOut(out ?? l, b) };
}

// the description only: name, prefix, colour, visibility and the rest stay a person's job
export async function updateBoard(ag: Ag, x: { board_id?: unknown; description?: unknown }) {
  const b = await gate(ag, x.board_id);
  if (typeof x.description !== "string") throw new AgentError(400, "description is required (\"\" clears it).");
  const description = x.description.trim().slice(0, 2000);
  if (description !== b.description) {
    await ag.d.db.transaction(async (tx) => {
      await tx.update(boards).set({ description, updatedAt: ag.d.now() }).where(and(eq(boards.id, b.id), eq(boards.workspaceId, ag.agent.workspaceId)));
      await log(ag, tx, b, null, "board_updated", { description });
    });
    forgetBoards(ag);
  }
  return { ok: true, board: { id: b.id, prefix: b.prefix, name: b.name, description } };
}
