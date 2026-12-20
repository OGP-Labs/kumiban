// SPDX-License-Identifier: FSL-1.1-MIT
// Boards, lists, labels and cards (SPEC §4 data model and card numbers, §7 Board, §3.1 capabilities, §3.2 canSee).
// Every route finds the board first and authorises with canSee (outsiders get 404) plus the §3.1 capability.
// Every state change writes an activity_events row with the actor.
import { copyLinks } from "../card-links.ts";
import { peopleWhoSee, rerouteCard, waitingOnPerson } from "../decisions.ts";
import { Hono } from "hono";
import { z } from "zod";
import { and, asc, desc, eq, gt, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import { generateNKeysBetween } from "fractional-indexing";
import { appendN, lockSiblings, place, placeFields, placing, setPositions, siblings, type Placed } from "../positions.ts";
import { randomUUID } from "node:crypto";
import type { AppEnv, C, Deps } from "../http.ts";
import { ApiError, audit, body, fail, limit, pictureUrl } from "../http.ts";
import { assertWritable, readOnlyBoardIds } from "../billing.ts";
import type { DB } from "../db/index.ts";
import { peopleOnCards } from "../card-people.ts";
import { activityEvents, agentSessions, decisionReads, agents, attachments, boardMembers, boardPrefixAliases, cardAgents, cardPeople, checklistItems, checklists, comments, decisions, boardStars, boardViews, boards, cardAliases, cardLabels, cards, invitations, labels, lists, removals, users, workspaceMembers, workspaces } from "../db/schema.ts";
import type { Role } from "../db/schema.ts";
import { normRepo } from "../agents/core.ts";
import { ENDED_MS, sessionNow } from "../sessions.ts";
import { isActive } from "../../shared/session-status.ts";
import { agentSees, can, canSee } from "../access.ts";
import { membership } from "./workspaces.ts";
import { recordUndo } from "../removals.ts";
import { boardLimitMessage, overFreeLimit } from "../plan.ts";
import { moveTargets } from "../workspace-move.ts";
import { publish } from "../events.ts";
import { labelChange } from "../activity-names.ts";
import { guestBoardAddedEmail } from "../email/account.ts";
import { sendQuiet } from "../email/send.ts";
import type { PaletteKey } from "../../shared/palette.ts";
import { BOARD_KEYS, LABEL_KEYS, boardKey, labelKey, paletteKey, pickUnusedColor } from "../../shared/palette.ts";
import { DEFAULT_BOARD_LISTS, DEFAULT_TEMPLATE, TEMPLATES, TEMPLATE_KEYS, inferWorkflow, workflowProblem } from "../../shared/workflow.ts";
import { boardWorkflow } from "../workflow.ts";
import { boardMutes, cardLinks } from "../db/schema.ts";
import { PR_BOARD_MAX, mergedPrDates, prStatuses } from "../github-pr.ts";
import type { PrStatus } from "../github-pr.ts";
import { isUniqueViolation } from "../db/errors.ts";
import { BG_PRESETS, MAX_LISTS, prefixFrom } from "../../shared/boards.ts";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Board = typeof boards.$inferSelect;

const notFound = (what = "board"): never => fail(404, "not_found", `No such ${what}.`);
// for .catch() after boardFor/cardFor: a read-only board stays a 403, anything else becomes a 404
export const orNotFound = (nf: () => never) => (e: unknown): never => { if (e instanceof ApiError && e.code === "board_read_only") throw e; return nf(); };
const forbid = (msg = "You don't have permission to do that."): never => fail(403, "forbidden", msg);
export const isUuid = (s: string) => z.string().uuid().safeParse(s).success;

// fractional-indexing keys compare by byte; a non-C collation would sort "a0" and "Zz" wrongly
const pos = (col: typeof boards.position | typeof lists.position | typeof labels.position | typeof cards.position) => sql`${col} collate "C"`;

// the 12 preset backgrounds (SPEC §7 Board menu); image backgrounds arrive with file storage
export { BG_PRESETS, prefixFrom };
// default colours (DECISIONS.md): a board created without a colour takes one no live board in the workspace has, a
// label one no label on its board has; when all are taken, one of the least used (src/shared/palette.ts pickUnusedColor)
export async function freeBoardColor(tx: Tx, workspaceId: string): Promise<PaletteKey> {
  const rows = await tx.select({ c: boards.color }).from(boards).where(and(eq(boards.workspaceId, workspaceId), isNull(boards.archivedAt)));
  return pickUnusedColor(BOARD_KEYS, rows.map((r) => boardKey(r.c)));
}
export async function freeLabelColor(tx: Tx, boardId: string): Promise<PaletteKey> {
  const rows = await tx.select({ c: labels.color }).from(labels).where(eq(labels.boardId, boardId));
  return pickUnusedColor(LABEL_KEYS, rows.map((r) => labelKey(r.c)));
}
export const DEFAULT_LISTS = [...DEFAULT_BOARD_LISTS]; // 1.15.0: Simple flow (src/shared/workflow.ts DEFAULT_TEMPLATE)
// every new board starts with these labels, to rename, recolour or delete (prototype DEF_LABELS; "Starter lists and
// labels are defaults only"); colours are palette keys (src/shared/palette.ts)
export const DEFAULT_LABELS: readonly (readonly [string, PaletteKey])[] = [["Bug", "red"], ["Feature", "blue"], ["Design", "violet"], ["Ops", "slate"], ["Research", "teal"]];


// a palette key ("blue"); an old hex is still accepted and stored as its key
const paletteIn = (allowed: readonly PaletteKey[]) => z.string().trim().max(20).transform((s, ctx) => {
  const k = paletteKey(s, allowed);
  if (!k) { ctx.addIssue({ code: "custom", message: "Pick a colour." }); return z.NEVER; }
  return k;
});
const color = paletteIn(BOARD_KEYS);
const labelColor = paletteIn(LABEL_KEYS);
const prefix = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,5}$/, "Use 1 to 5 letters or digits.");
const background = z.union([z.object({ kind: z.literal("preset"), value: z.enum(BG_PRESETS) }), z.object({ kind: z.literal("image"), value: z.string().uuid() })]).nullable();

async function memberIds(db: DB | Tx, boardId: string) {
  return (await db.select({ u: boardMembers.userId }).from(boardMembers).where(eq(boardMembers.boardId, boardId))).map((r) => r.u);
}

// the boards a person can see in a workspace (not deleted; archived ones only when asked), in sidebar order
// Home tiles (SPEC §7 Home): last card activity, up to 4 avatars (card owners, then agents on its cards), the agents
// working there now and the decisions waiting on you (and how many of those are new). Only for boards the caller can see.
// 1.6.0: "X is working here" = an open session on the board that is working or listening (the session status
// presence uses), and for a guest only agents on cards of boards they can see (as presence's listFor)
async function tileStats(d: Deps, ws: string, me: string, ids: string[], role: Role) {
  const now = d.now(), recent = new Date(now.getTime() - ENDED_MS);
  const [acts, owners, onCards, sess, waiting, any] = await Promise.all([
    d.db.select({ b: activityEvents.boardId, at: sql<string>`max(${activityEvents.createdAt})` }).from(activityEvents).where(and(eq(activityEvents.workspaceId, ws), inArray(activityEvents.boardId, ids), sql`${activityEvents.cardId} is not null`)).groupBy(activityEvents.boardId),
    d.db.selectDistinct({ b: cards.boardId, id: users.id, name: users.name, initials: users.initials, avatarColor: users.avatarColor }).from(cards).innerJoin(users, eq(users.id, cards.ownerId)).where(and(eq(cards.workspaceId, ws), inArray(cards.boardId, ids), isNull(cards.deletedAt), isNull(cards.archivedAt))),
    d.db.selectDistinct({ b: cards.boardId, id: agents.id, name: agents.name, initials: agents.initials, pictureKey: agents.pictureKey }).from(cardAgents).innerJoin(cards, eq(cards.id, cardAgents.cardId)).innerJoin(agents, eq(agents.id, cardAgents.agentId)).where(and(eq(cardAgents.workspaceId, ws), inArray(cards.boardId, ids), isNull(cards.deletedAt), isNull(cards.archivedAt))),
    d.db.select({ s: agentSessions, id: agents.id, name: agents.name, every: agents.listenEvery }).from(agentSessions).innerJoin(agents, eq(agents.id, agentSessions.agentId)).where(and(eq(agentSessions.workspaceId, ws), inArray(agentSessions.boardId, ids), isNull(agentSessions.endedAt), isNull(agents.removedAt), gt(agentSessions.lastSeenAt, recent))),
    d.db.select({ b: decisions.boardId, n: sql<number>`count(*)::int`, u: sql<number>`(count(*) filter (where ${decisionReads.userId} is null))::int` }).from(decisions).leftJoin(decisionReads, and(eq(decisionReads.decisionId, decisions.id), eq(decisionReads.userId, me))).where(and(eq(decisions.workspaceId, ws), inArray(decisions.boardId, ids), eq(decisions.toId, me), waitingOnPerson())).groupBy(decisions.boardId),
    d.db.select({ b: cards.boardId, n: sql<number>`count(*)::int` }).from(cards).where(and(eq(cards.workspaceId, ws), inArray(cards.boardId, ids), isNull(cards.deletedAt))).groupBy(cards.boardId),
  ]);
  return Object.fromEntries(ids.map((id) => {
    const people = owners.filter((o) => o.b === id).map((o) => ({ type: "user" as const, name: o.name, initials: o.initials, avatarColor: o.avatarColor }));
    const bots = onCards.filter((o) => o.b === id).map((o) => ({ type: "agent" as const, name: o.name, initials: o.initials, picture: pictureUrl({ id: o.id, pictureKey: o.pictureKey }) }));
    return [id, {
      cards: any.find((x) => x.b === id)?.n ?? 0, updatedAt: acts.find((x) => x.b === id)?.at ?? null,
      avatars: [...people, ...bots].slice(0, 4), working: [...new Set(sess.filter((x) => x.s.boardId === id && isActive(sessionNow(x.s, now, x.every)) && (role !== "guest" || onCards.some((o) => o.id === x.id))).map((x) => x.name))], waiting: waiting.find((x) => x.b === id)?.n ?? 0, waitingNew: waiting.find((x) => x.b === id)?.u ?? 0,
    }];
  }));
}

export async function visibleBoards(db: DB, workspaceId: string, viewer: { userId: string; role: Role }, archived = false) {
  const rows = await db.select().from(boards).where(and(eq(boards.workspaceId, workspaceId), isNull(boards.deletedAt), archived ? sql`${boards.archivedAt} is not null` : isNull(boards.archivedAt))).orderBy(pos(boards.position), asc(boards.id));
  const ids = rows.map((b) => b.id);
  const mem = ids.length ? await db.select().from(boardMembers).where(inArray(boardMembers.boardId, ids)) : [];
  return rows.filter((b) => canSee({ visibility: b.visibility, memberIds: mem.filter((x) => x.boardId === b.id).map((x) => x.userId) }, viewer));
}

// the board, if the caller is in its workspace and canSee it; otherwise 404 (never reveal that it exists).
// A deleted board is gone unless the caller asks for it (undo within the 30-day window).
// 1.19.0: a state-changing request on a board that is read-only on the Free plan is 403 board_read_only, unless the route
// is one read-only boards still allow (readOnlyOk: star, archive, delete, restore, members, move to another workspace).
export async function boardFor(c: C, boardId: string, o: { deleted?: boolean; readOnlyOk?: boolean } = {}) {
  if (!isUuid(boardId)) return notFound();
  const db = c.get("deps").db;
  const [b] = await db.select().from(boards).where(and(eq(boards.id, boardId), o.deleted ? sql`${boards.deletedAt} is not null` : isNull(boards.deletedAt)));
  if (!b) return notFound();
  const m = await membership(c, b.workspaceId).catch(() => notFound());
  const mem = await memberIds(db, b.id);
  if (!canSee({ visibility: b.visibility, memberIds: mem }, { userId: m.user.id, role: m.role })) return notFound();
  if (!o.readOnlyOk && c.req.method !== "GET" && c.req.method !== "HEAD") await assertWritable(c.get("deps"), b);
  return { board: b, user: m.user, role: m.role, memberIds: mem };
}
type Access = Awaited<ReturnType<typeof boardFor>>;

async function listFor(c: C, listId: string, o: { deleted?: boolean } = {}) {
  if (!isUuid(listId)) return notFound("list");
  const [l] = await c.get("deps").db.select().from(lists).where(and(eq(lists.id, listId), o.deleted ? sql`${lists.deletedAt} is not null` : isNull(lists.deletedAt)));
  if (!l) return notFound("list");
  return { list: l, ...(await boardFor(c, l.boardId)) };
}
export async function cardFor(c: C, cardId: string, o: { deleted?: boolean } = {}) {
  if (!isUuid(cardId)) return notFound("card");
  const [k] = await c.get("deps").db.select().from(cards).where(and(eq(cards.id, cardId), o.deleted ? sql`${cards.deletedAt} is not null` : isNull(cards.deletedAt)));
  if (!k) return notFound("card");
  const a = await boardFor(c, k.boardId).catch(orNotFound(() => notFound("card")));
  if (a.board.workspaceId !== k.workspaceId) return notFound("card");
  return { card: k, ...a };
}

const editBoard = (a: Access) => { if (!can(a.role, "editBoard")) forbid("Guests can't change boards, lists or labels."); };

export async function log(db: DB | Tx, a: { board: Board; user: { id: string } }, type: string, payload: Record<string, unknown> = {}, cardId: string | null = null, now = new Date()) {
  await db.insert(activityEvents).values({ workspaceId: a.board.workspaceId, boardId: a.board.id, cardId, actorType: "user", actorId: a.user.id, type, payload, createdAt: now });
  // workspace webhooks, and the agents on the card (src/server/events.ts "activity"); the routes send their own live hints
  await publish(db, { type: "activity", ws: a.board.workspaceId, actor: { type: "user", id: a.user.id }, boardId: a.board.id, cardId, payload: { activity: type, data: payload, live: false }, now });
}

// the people who can see a board (for owner pickers and avatars): non-guests for workspace boards, plus explicit members.
// markGuests (the card's People picker) adds guest: true to guests, and the role and job title for the
// @ picker's sub-line (prototype menOptions: job title, else role); only callers who aren't guests pass it.
export async function boardPeople(db: DB, b: Board, mem: string[], markGuests = false) {
  const rows = await db.select({ id: users.id, name: users.name, initials: users.initials, avatarColor: users.avatarColor, title: workspaceMembers.title, role: workspaceMembers.role })
    .from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, b.workspaceId));
  return rows.filter((p) => canSee({ visibility: b.visibility, memberIds: mem }, { userId: p.id, role: p.role }))
    .map(({ role, title, ...p }) => (!markGuests ? p : role === "guest" ? { ...p, guest: true, role } : { ...p, role, title }));
}

// the agents that can see a board (the comment box's @ picker): their owner can see it and their board scope allows it
export async function agentsWhoSee(db: DB | Tx, b: Board, mem: string[]) {
  const rows = await db.select({ id: agents.id, name: agents.name, initials: agents.initials, pictureKey: agents.pictureKey, ownerId: agents.ownerId, boardScope: agents.boardScope, role: workspaceMembers.role })
    .from(agents).innerJoin(workspaceMembers, and(eq(workspaceMembers.workspaceId, agents.workspaceId), eq(workspaceMembers.userId, agents.ownerId)))
    .where(and(eq(agents.workspaceId, b.workspaceId), isNull(agents.removedAt))).orderBy(asc(agents.name));
  return rows.filter((a) => agentSees({ visibility: b.visibility, memberIds: mem }, { userId: a.ownerId, role: a.role }, a.boardScope, b.id)).map((a) => ({ id: a.id, name: a.name, initials: a.initials, picture: pictureUrl(a) }));
}
const listId = z.string().uuid().nullable();
const workflowIn = z.object({ on: z.boolean(), working: listId, self_review: listId, review: listId, people_only: listId });
const boardOut = (b: Board, starred: boolean) => ({ id: b.id, name: b.name, prefix: b.prefix, color: boardKey(b.color), background: b.background, visibility: b.visibility, createdBy: b.createdBy, archivedAt: b.archivedAt, position: b.position, repo: b.repo, description: b.description, workflow: b.workflow ?? null, adoptSameOwner: b.adoptSameOwner, adoptOthers: b.adoptOthers, starred });
const listOut = (l: typeof lists.$inferSelect) => ({ id: l.id, name: l.name, position: l.position, wipLimit: l.wipLimit, archivedAt: l.archivedAt });
const labelOut = (l: typeof labels.$inferSelect) => ({ id: l.id, name: l.name, color: labelKey(l.color), position: l.position });
const moving0 = (v: { boardId?: string }, k: { boardId: string }) => !!v.boardId && v.boardId !== k.boardId;
export function cardOut(k: typeof cards.$inferSelect, prefixOf: string, labelIds: string[]) {
  return { id: k.id, ref: `${prefixOf}-${k.number}`, number: k.number, boardId: k.boardId, listId: k.listId, title: k.title, description: k.description, ownerId: k.ownerId, dueDate: k.dueDate, priority: k.priority, done: k.done, position: k.position, archivedAt: k.archivedAt, labelIds };
}
// the card face's badges (SPEC §7 Card face): comments, files and checklist items, for every open card on a board in one query
export async function cardCounts(db: DB, boardId: string, workspaceId: string) {
  const rows = await db.select({
    id: cards.id,
    comments: sql<number>`(select count(*)::int from comments m where m.card_id = "cards"."id" and m.workspace_id = ${workspaceId} and m.deleted_at is null)`,
    files: sql<number>`(select count(*)::int from attachments f where f.card_id = "cards"."id" and f.workspace_id = ${workspaceId} and f.status = 'ready' and f.deleted_at is null and (f.purpose = 'card' or (f.purpose = 'comment' and exists (select 1 from comments m where m.id = f.comment_id and m.deleted_at is null))))`,
    items: sql<number>`(select count(*)::int from checklist_items i join checklists l on l.id = i.checklist_id where l.card_id = "cards"."id" and i.workspace_id = ${workspaceId} and i.deleted_at is null and l.deleted_at is null)`,
    done: sql<number>`(select count(*)::int from checklist_items i join checklists l on l.id = i.checklist_id where l.card_id = "cards"."id" and i.workspace_id = ${workspaceId} and i.deleted_at is null and l.deleted_at is null and i.done)`,
    links: sql<number>`(select count(*)::int from card_links x where x.card_id = "cards"."id" and x.workspace_id = ${workspaceId})`, // SPEC §5.6 link badge
    // the link badge's tooltip names each link (prototype cardHTML: the links' labels joined), oldest first
    linkUrls: sql<string[]>`(select coalesce(array_agg(x.url order by x.created_at, x.id), '{}') from card_links x where x.card_id = "cards"."id" and x.workspace_id = ${workspaceId})`,
  }).from(cards).where(and(eq(cards.boardId, boardId), eq(cards.workspaceId, workspaceId), isNull(cards.archivedAt), isNull(cards.deletedAt)));
  return {
    counts: new Map(rows.map((r) => [r.id, { comments: Number(r.comments), files: Number(r.files), items: Number(r.items), done: Number(r.done), links: Number(r.links) }])),
    linkUrls: new Map(rows.map((r) => [r.id, r.linkUrls ?? []])),
  };
}
async function labelsOf(db: DB | Tx, cardIds: string[]) {
  const map = new Map<string, string[]>();
  if (!cardIds.length) return map;
  for (const r of await db.select().from(cardLabels).where(inArray(cardLabels.cardId, cardIds))) map.set(r.cardId, [...(map.get(r.cardId) ?? []), r.labelId]);
  return map;
}

// the next free number on a board: UPDATE … RETURNING inside the caller's transaction (row lock serialises concurrent inserts)
export async function nextNumber(tx: Tx, boardId: string) {
  const [r] = await tx.update(boards).set({ cardSeq: sql`${boards.cardSeq} + 1` }).where(eq(boards.id, boardId)).returning({ n: boards.cardSeq });
  if (!r) throw new Error("board vanished while numbering a card");
  return r.n;
}


type CardRow = typeof cards.$inferSelect;
// Copy card / Copy board (SPEC §7 Board menu, Quick edit, Card detail ⋯): new cards with the next numbers on the target
// board, keeping title, description, owner, due date, priority, labels and checklists (items keep their done state, lose
// any decision block), the people on it who can see the target board (1.2.1) and its links (1.3.0). Not copied: comments, files, agents,
// decisions, done. Labels map to the target board's labels.
// `agent` (1.3.3): an agent's copy_card; the activity row, links and people carry the agent, createdBy stays null
export type CopyBy = { id: string; log: (tx: Tx, type: string, payload: Record<string, unknown>, cardId: string) => Promise<void> };
export async function copyCards(tx: Tx, a: { board: Board; user: { id: string } | null }, src: CardRow[], o: { srcPrefix: string; place: (k: CardRow) => { listId: string; position: string }; title?: (t: string) => string; labelMap?: Map<string, string>; owner: (id: string | null) => string | null; now: Date; agent?: CopyBy }) {
  const by = o.agent ? null : a.user?.id ?? null;
  const actor = o.agent ? { type: "agent" as const, id: o.agent.id } : { type: "user" as const, id: by as string };
  const ws = a.board.workspaceId, now = o.now;
  if (!src.length) return [];
  const lmap = await labelsOf(tx, src.map((k) => k.id));
  const cls = await tx.select().from(checklists).where(and(inArray(checklists.cardId, src.map((k) => k.id)), eq(checklists.workspaceId, ws), isNull(checklists.deletedAt)));
  const its = cls.length ? await tx.select().from(checklistItems).where(and(inArray(checklistItems.checklistId, cls.map((x) => x.id)), eq(checklistItems.workspaceId, ws), isNull(checklistItems.deletedAt))) : [];
  const pmap = await peopleOnCards(tx, ws, src.map((k) => k.id));
  const seers = pmap.size ? new Set((await peopleWhoSee(tx, a.board)).map((p) => p.id)) : new Set<string>();
  // the next N numbers in one statement, then one insert per kind of row (cards, aliases, labels, checklists, items,
  // people, links); ids are made here so the copies' children can point at them before they exist
  const [seq] = await tx.update(boards).set({ cardSeq: sql`${boards.cardSeq} + ${src.length}` }).where(eq(boards.id, a.board.id)).returning({ n: boards.cardSeq });
  if (!seq) throw new Error("board vanished while numbering cards");
  const first = seq.n - src.length + 1, ids = src.map(() => randomUUID());
  const rows = src.map((k0, i) => {
    const at = o.place(k0);
    return { id: ids[i] as string, workspaceId: ws, boardId: a.board.id, listId: at.listId, number: first + i, title: (o.title ? o.title(k0.title) : k0.title).slice(0, 500), description: k0.description, ownerId: o.owner(k0.ownerId), dueDate: k0.dueDate, priority: k0.priority, position: at.position, createdBy: by, createdAt: now, updatedAt: now };
  });
  const got = new Map<string, CardRow>();
  for (const part of chunks(rows, 500)) for (const k of await tx.insert(cards).values(part).returning()) got.set(k.id, k);
  await tx.delete(cardAliases).where(and(eq(cardAliases.boardId, a.board.id), inArray(cardAliases.number, rows.map((r) => r.number))));
  const lids = src.map((k0) => (lmap.get(k0.id) ?? []).map((id) => (o.labelMap ? o.labelMap.get(id) : id)).filter((x): x is string => !!x));
  const lrows = src.flatMap((_, i) => (lids[i] ?? []).map((labelId) => ({ cardId: ids[i] as string, labelId })));
  for (const part of chunks(lrows, 5000)) await tx.insert(cardLabels).values(part);
  const newOf = new Map(src.map((k0, i) => [k0.id, ids[i] as string]));
  const clId = new Map(cls.map((cl) => [cl.id, randomUUID()]));
  const crows = cls.map((cl) => ({ id: clId.get(cl.id) as string, workspaceId: ws, cardId: newOf.get(cl.cardId) as string, title: cl.title, hideChecked: cl.hideChecked, position: cl.position, createdAt: now, updatedAt: now }));
  for (const part of chunks(crows, 1000)) await tx.insert(checklists).values(part);
  const irows = its.filter((i) => clId.has(i.checklistId)).map((i) => ({ workspaceId: ws, checklistId: clId.get(i.checklistId) as string, text: i.text, done: i.done, position: i.position, createdAt: now, updatedAt: now }));
  for (const part of chunks(irows, 2000)) await tx.insert(checklistItems).values(part);
  const prows = src.flatMap((k0, i) => (pmap.get(k0.id) ?? []).filter((u) => seers.has(u)).map((userId) => ({ cardId: ids[i] as string, userId, workspaceId: ws, createdAt: now, createdBy: by })));
  for (const part of chunks(prows, 2000)) await tx.insert(cardPeople).values(part).onConflictDoNothing();
  await copyLinks(tx, { workspaceId: ws, pairs: src.map((k0, i) => ({ from: k0.id, to: ids[i] as string })), actor, now }); // external links (SPEC §5.6)
  const made: { card: CardRow; labelIds: string[] }[] = [];
  for (const [i, k0] of src.entries()) {
    const k = got.get(ids[i] as string);
    if (!k) throw new Error("card insert returned nothing");
    const ev = { title: k.title, listId: k.listId, copiedFrom: `${o.srcPrefix}-${k0.number}` };
    if (o.agent) await o.agent.log(tx, "card_created", ev, k.id);
    else await log(tx, { board: a.board, user: { id: by as string } }, "card_created", ev, k.id, now);
    made.push({ card: k, labelIds: lids[i] ?? [] });
  }
  return made;
}
const chunks = <T,>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));

// List menu › Sort (and the agent tool sort_list, 1.3.3): the new order; stable, so ties keep their order
export type SortBy = "due" | "priority" | "created" | "title";
const RANK = { urgent: 0, high: 1, none: 2, low: 3 } as const;
const SORT: Record<SortBy, (x: CardRow, y: CardRow) => number> = {
  due: (x, y) => (x.dueDate ?? "9999-12-31").localeCompare(y.dueDate ?? "9999-12-31"),
  priority: (x, y) => RANK[x.priority] - RANK[y.priority],
  created: (x, y) => y.createdAt.getTime() - x.createdAt.getTime(),
  title: (x, y) => x.title.localeCompare(y.title, undefined, { sensitivity: "base", numeric: true }),
};
export const sortCards = (ks: CardRow[], by: SortBy) => [...ks].sort(SORT[by]);
// List menu › Sort and the agent's sort_list: every card in the list gets a fresh key under the list's lock, the open
// cards in the new order and the archived ones after them (so a sorted key never equals an archived card's, and a
// restored card comes back at the end); returns the open cards' new keys
export async function sortListCards(tx: Tx, o: { listId: string; workspaceId: string; by: SortBy; now: Date }): Promise<Placed[]> {
  await lockSiblings(tx, siblings.cards(o.listId));
  const all = await tx.select().from(cards).where(and(eq(cards.listId, o.listId), eq(cards.workspaceId, o.workspaceId), isNull(cards.deletedAt))).orderBy(pos(cards.position), asc(cards.id));
  const open = sortCards(all.filter((k) => !k.archivedAt), o.by), kept = all.filter((k) => k.archivedAt);
  const ps = all.length ? generateNKeysBetween(null, null, all.length) : [];
  const rows = [...open, ...kept].map((k, i) => ({ id: k.id, position: ps[i] as string }));
  await setPositions(tx, { table: cards, where: and(eq(cards.listId, o.listId), eq(cards.workspaceId, o.workspaceId)) as SQL, touch: true }, rows, o.now);
  return rows.slice(0, open.length);
}

// Move to another board (PATCH /cards/:id and the agent's update_card move_to_board, 1.3.3): the number stays if it is
// free there, else the next one (the old ref keeps working); files and decisions follow; labels stay behind unless kept
export async function moveCardToBoard(tx: Tx, k0: CardRow, target: Board, o: { keepLabels: boolean }) {
  // raise the target's sequence first: the row lock makes the "is it free" check safe against concurrent inserts there
  await tx.update(boards).set({ cardSeq: sql`greatest(${boards.cardSeq}, ${k0.number})` }).where(eq(boards.id, target.id));
  const [taken] = await tx.select({ id: cards.id }).from(cards).where(and(eq(cards.boardId, target.id), eq(cards.number, k0.number)));
  const number = taken ? await nextNumber(tx, target.id) : k0.number;
  await tx.delete(cardAliases).where(and(eq(cardAliases.boardId, target.id), eq(cardAliases.number, number)));
  await tx.insert(cardAliases).values({ boardId: k0.boardId, number: k0.number, cardId: k0.id }).onConflictDoUpdate({ target: [cardAliases.boardId, cardAliases.number], set: { cardId: k0.id } });
  // the card's files move with it (attachments carry their board for scoping)
  await tx.update(attachments).set({ boardId: target.id }).where(and(eq(attachments.cardId, k0.id), eq(attachments.workspaceId, k0.workspaceId)));
  if (!o.keepLabels) await tx.delete(cardLabels).where(eq(cardLabels.cardId, k0.id));
  await tx.update(decisions).set({ boardId: target.id }).where(and(eq(decisions.cardId, k0.id), eq(decisions.workspaceId, k0.workspaceId)));
  return number;
}

// List menu › Move all cards (and the agent tool move_list_cards, 1.3.3): every open card to the end of `to`, in order
export async function moveAllCards(tx: Tx, o: { workspaceId: string; from: string; to: string; now: Date; log: (cardId: string) => Promise<void> }) {
  const ks = await tx.select({ id: cards.id, position: cards.position }).from(cards).where(and(eq(cards.listId, o.from), eq(cards.workspaceId, o.workspaceId), isNull(cards.archivedAt), isNull(cards.deletedAt))).orderBy(pos(cards.position), asc(cards.id));
  if (ks.length > 1000) return null;
  const ps = await appendN(tx, siblings.cards(o.to), ks.length);
  await setPositions(tx, { table: cards, where: eq(cards.workspaceId, o.workspaceId), touch: true }, ks.map((k, i) => ({ id: k.id, position: ps[i] as string, listId: o.to })), o.now);
  for (const k of ks) await o.log(k.id);
  return ks.map((k, i) => ({ id: k.id, listId: o.to, position: ps[i] as string, from: { listId: o.from, position: k.position } }));
}


// the copy when a repository is taken and when it isn't owner/name. The other board is named only
// when the person can see it (else "another board"), so the error never leaks a private board's name.
export const REPO_FORMAT = "Type it as owner/name, like northwind/payments.";
export async function repoTakenMessage(db: DB, workspaceId: string, viewer: { userId: string; role: Role }, other: { id: string; name: string; deletedAt?: Date | null }, repo?: string) {
  const vis = (await Promise.all([false, true].map((arch) => visibleBoards(db, workspaceId, viewer, arch)))).flat();
  const which = other.deletedAt ? "a deleted board" : vis.some((b) => b.id === other.id) ? other.name : "another board";
  return `${repo ? `${repo} is already linked` : "Already linked"} to ${which}. One repository belongs to one board.`;
}
// the board holding a repository in a workspace, deleted ones too: the unique index (boards_ws_repo_key) covers them
export async function repoHolder(db: DB, workspaceId: string, repo: string) {
  const [o] = await db.select({ id: boards.id, name: boards.name, deletedAt: boards.deletedAt }).from(boards).where(and(eq(boards.workspaceId, workspaceId), eq(boards.repo, repo))).orderBy(sql`${boards.deletedAt} is not null`).limit(1);
  return o ?? null;
}
export const isRepoConflict = (e: unknown) => isUniqueViolation(e, "boards_ws_repo_key");

// a signed, short-lived URL for a photo background (never public)
async function backgroundUrl(d: Deps, b: Board): Promise<string | null> {
  if (b.background?.kind !== "image") return null;
  const [f] = await d.db.select().from(attachments).where(and(eq(attachments.id, b.background.value), eq(attachments.boardId, b.id), eq(attachments.workspaceId, b.workspaceId), isNull(attachments.deletedAt)));
  return f ? d.storage.downloadUrl(f.storageKey, { fileName: f.fileName, mime: f.mime, inline: true, expiresSec: 3600 }) : null;
}

export const boardRoutes = new Hono<AppEnv>()

  // the boards you can see in a workspace (the sidebar's Boards section, Home tiles)
  // Linked repository picker (1.2.0, no GitHub integration in v1): the repositories this workspace's agent sessions
  // reported with hello, newest first, and which board each is linked to. Guests get none.
  // 1.2.3: each row also names the agent of the repository's latest session, "Seen from <agent> ·
  // 14 min ago". Only agents the viewer can see: this workspace's, not removed (listFor's rule for members; guests
  // never get here), so a removed agent's or another workspace's session names no one.
  .get("/workspaces/:id/repos", async (c) => {
    const m = await membership(c, c.req.param("id"));
    if (m.role === "guest") return c.json({ repos: [] });
    const db = c.get("deps").db;
    const [rows, linked, visible, latest] = await Promise.all([
      db.select({ repo: agentSessions.repo, at: sql<string>`max(${agentSessions.lastSeenAt})` }).from(agentSessions).where(and(eq(agentSessions.workspaceId, m.workspaceId), sql`${agentSessions.repo} is not null`)).groupBy(agentSessions.repo).orderBy(sql`max(${agentSessions.lastSeenAt}) desc`).limit(100),
      db.select({ id: boards.id, name: boards.name, repo: boards.repo }).from(boards).where(and(eq(boards.workspaceId, m.workspaceId), sql`${boards.repo} is not null`, isNull(boards.deletedAt))),
      Promise.all([false, true].map((arch) => visibleBoards(db, m.workspaceId, { userId: m.user.id, role: m.role }, arch))).then((x) => x.flat()),
      db.selectDistinctOn([agentSessions.repo], { repo: agentSessions.repo, name: agents.name, at: agentSessions.lastSeenAt }).from(agentSessions)
        .innerJoin(agents, and(eq(agents.id, agentSessions.agentId), eq(agents.workspaceId, m.workspaceId), isNull(agents.removedAt)))
        .where(and(eq(agentSessions.workspaceId, m.workspaceId), sql`${agentSessions.repo} is not null`)).orderBy(agentSessions.repo, desc(agentSessions.lastSeenAt)),
    ]);
    const by = new Map(latest.map((r) => [r.repo, { name: r.name, at: r.at.toISOString() }]));
    const seen = new Set(visible.map((b) => b.id));
    const board = (repo: string) => { const b = linked.find((x) => x.repo === repo); return b ? (seen.has(b.id) ? { id: b.id, name: b.name } : { id: null, name: "a board you can’t see" }) : null; };
    const out = rows.filter((r): r is { repo: string; at: string } => !!r.repo).map((r) => ({ repo: r.repo, lastSeenAt: r.at, board: board(r.repo), seenBy: by.get(r.repo) ?? null }));
    // linked repositories no session has reported yet still show, so the picker never offers a taken one as free
    for (const b of linked) if (b.repo && !out.some((o) => o.repo === b.repo)) out.push({ repo: b.repo, lastSeenAt: "", board: board(b.repo), seenBy: null });
    return c.json({ repos: out });
  })

  .get("/workspaces/:id/boards", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const db = c.get("deps").db;
    const visible = await visibleBoards(db, m.workspaceId, { userId: m.user.id, role: m.role }, c.req.query("archived") === "1");
    const ids = visible.map((b) => b.id);
    const stars = new Set(ids.length ? (await db.select({ b: boardStars.boardId }).from(boardStars).where(and(eq(boardStars.userId, m.user.id), inArray(boardStars.boardId, ids)))).map((r) => r.b) : []);
    // can: the board menu's rules (GET /boards/:id), so the sidebar and Home tile menus show the same items (1.3.2)
    const ro = await readOnlyBoardIds(c.get("deps"), m.workspaceId); // 1.19.0: read-only on the Free plan
    const out = visible.map((b) => ({ ...boardOut(b, stars.has(b.id)), readOnly: ro.has(b.id), can: { edit: can(m.role, "editBoard"), delete: can(m.role, "deleteBoard", { isBoardCreator: b.createdBy === m.user.id }) } }));
    if (c.req.query("stats") !== "1" || !ids.length) return c.json({ boards: out });
    return c.json({ boards: out, stats: await tileStats(c.get("deps"), m.workspaceId, m.user.id, ids, m.role) });
  })

  // New board: name, visibility, colour; three lists To do · Doing · Done and the default labels; prefix from the name
  .post("/workspaces/:id/boards", async (c) => {
    const m = await membership(c, c.req.param("id"));
    if (!can(m.role, "createBoard")) forbid("Guests can't create boards.");
    await limit(c, `board:${m.user.id}`, 60, 3600e3);
    // 1.2.0: the same fields as a board proposal's Edit first: prefix, lists and a linked repository
    const v = await body(c, z.object({ name: z.string().trim().min(1, "Name the board.").max(80), visibility: z.enum(["workspace", "private"]).default("workspace"), color: color.optional(), prefix: prefix.optional(),
      lists: z.array(z.string().trim().max(40)).max(MAX_LISTS).optional(), repo: z.string().max(300).nullable().optional(), template: z.enum(TEMPLATE_KEYS).optional() }));
    const d = c.get("deps"), now = d.now();
    // a template gives the lists when none are sent; a mapped template stores its agent workflow mapping (1.2.0)
    // neither lists nor a template = the default template (1.15.0: Simple flow), with its mapping
    const tpl = v.template ?? (v.lists ? null : DEFAULT_TEMPLATE);
    const ls = v.lists ? v.lists.filter(Boolean) : tpl ? [...TEMPLATES[tpl].lists] : [...DEFAULT_LISTS];
    if (!ls.length) return fail(400, "invalid", "Keep at least one list.", "lists");
    const repo = v.repo && v.repo.trim() ? normRepo(v.repo) : null;
    if (v.repo && v.repo.trim() && !repo) return fail(400, "invalid", REPO_FORMAT, "repo");
    if (repo) {
      // linking a repository routes agent sessions to the board: owners and admins only (as in Board settings)
      if (m.role !== "owner" && m.role !== "admin") forbid("Only the owner or an admin can link a repository to a board.");
      const o = await repoHolder(d.db, m.workspaceId, repo);
      if (o) return fail(409, "repo_taken", await repoTakenMessage(d.db, m.workspaceId, { userId: m.user.id, role: m.role }, o), "repo");
    }
    // Free plan: 3 boards (billing on only; the same check and copy as approving a board proposal, src/server/plan.ts)
    if (await overFreeLimit(d, m.workspaceId)) {
      const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, m.workspaceId));
      return fail(409, "plan_limit", boardLimitMessage(w?.name ?? "This workspace"));
    }
    const b = await d.db.transaction(async (tx) => {
      const { position } = await place(tx, siblings.boards(m.workspaceId), null, {}, now);
      const [b] = await tx.insert(boards).values({ workspaceId: m.workspaceId, name: v.name, prefix: v.prefix ?? prefixFrom(v.name), color: v.color ?? await freeBoardColor(tx, m.workspaceId), visibility: v.visibility, createdBy: m.user.id, repo, position, createdAt: now, updatedAt: now }).returning();
      if (!b) throw new Error("board insert returned nothing");
      if (v.visibility === "private") await tx.insert(boardMembers).values({ boardId: b.id, userId: m.user.id });
      const ps = generateNKeysBetween(null, null, ls.length);
      const made = await tx.insert(lists).values(ls.map((name, i) => ({ boardId: b.id, name, position: ps[i] as string, createdAt: now, updatedAt: now }))).returning({ id: lists.id, name: lists.name });
      if (tpl && TEMPLATES[tpl].mapped) { b.workflow = inferWorkflow(made); await tx.update(boards).set({ workflow: b.workflow }).where(eq(boards.id, b.id)); }
      const lp = generateNKeysBetween(null, null, DEFAULT_LABELS.length);
      await tx.insert(labels).values(DEFAULT_LABELS.map(([name, color], i) => ({ boardId: b.id, name, color, position: lp[i] as string, createdAt: now })));
      await log(tx, { board: b, user: m.user }, "board_created", { name: b.name }, null, now);
      return b;
    });
    return c.json({ board: boardOut(b, false) }, 201);
  })

  // the board screen: board, lists, cards, labels and the people who can see it
  .get("/boards/:id", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    const d = c.get("deps"), b = a.board;
    const [ls, lbs, ks, star, mute] = await Promise.all([
      d.db.select().from(lists).where(and(eq(lists.boardId, b.id), isNull(lists.archivedAt), isNull(lists.deletedAt))).orderBy(pos(lists.position), asc(lists.id)),
      d.db.select().from(labels).where(eq(labels.boardId, b.id)).orderBy(pos(labels.position), asc(labels.id)),
      d.db.select().from(cards).where(and(eq(cards.boardId, b.id), eq(cards.workspaceId, b.workspaceId), isNull(cards.archivedAt), isNull(cards.deletedAt))).orderBy(pos(cards.position), asc(cards.id)),
      d.db.select().from(boardStars).where(and(eq(boardStars.boardId, b.id), eq(boardStars.userId, a.user.id))),
      d.db.select({ u: boardMutes.userId }).from(boardMutes).where(and(eq(boardMutes.boardId, b.id), eq(boardMutes.userId, a.user.id))),
    ]);
    const [lmap, { counts, linkUrls }, onCards, seeing] = await Promise.all([labelsOf(d.db, ks.map((k) => k.id)), cardCounts(d.db, b.id, b.workspaceId),
      ks.length ? d.db.select({ cardId: cardAgents.cardId, agentId: cardAgents.agentId }).from(cardAgents).where(and(eq(cardAgents.workspaceId, b.workspaceId), inArray(cardAgents.cardId, ks.map((k) => k.id)))) : Promise.resolve([]),
      agentsWhoSee(d.db, b, a.memberIds)]);
    const [people, onPeople] = await Promise.all([boardPeople(d.db, b, a.memberIds), peopleOnCards(d.db, b.workspaceId, ks.map((k) => k.id))]);
    const sees = new Set(people.map((p) => p.id));
    // 1.3.2: the card status line's "Merged Dec 3", from cached pull request statuses
    const merged = await mergedPrDates(d.db, b.workspaceId, ks.length ? await d.db.select({ cardId: cardLinks.cardId, url: cardLinks.url }).from(cardLinks)
      .where(and(eq(cardLinks.workspaceId, b.workspaceId), inArray(cardLinks.cardId, ks.map((k) => k.id)), sql`${cardLinks.url} like '%github.com/%/pull/%'`)) : []);
    // the card face's agent avatars and the header's people (SPEC §7 Board, "Board header people"): agents on this
    // board's cards that can see the board, never anything else about them
    const seen = new Map(seeing.map((x) => [x.id, x]));
    const agentsOn = new Map<string, string[]>();
    for (const r of onCards) if (seen.has(r.agentId)) agentsOn.set(r.cardId, [...(agentsOn.get(r.cardId) ?? []), r.agentId]);
    const used = new Set(onCards.map((r) => r.agentId));
    await d.db.insert(boardViews).values({ boardId: b.id, userId: a.user.id, lastViewedAt: d.now() }).onConflictDoUpdate({ target: [boardViews.boardId, boardViews.userId], set: { lastViewedAt: d.now() } });
    const can_ = { edit: can(a.role, "editBoard"), delete: can(a.role, "deleteBoard", { isBoardCreator: b.createdBy === a.user.id }), share: can(a.role, "shareBoard"),
      // Board menu › Move to another workspace: createBoard here and in at least one other workspace
      moveWorkspace: (await moveTargets(d.db, a.user.id, b.workspaceId)).length > 0 };
    return c.json({
      board: { ...boardOut(b, star.length > 0), readOnly: (await readOnlyBoardIds(d, b.workspaceId)).has(b.id), muted: mute.length > 0 }, can: can_, backgroundUrl: await backgroundUrl(d, b),
      lists: ls.map(listOut), labels: lbs.map(labelOut),
      cards: ks.map((k) => ({ ...cardOut(k, b.prefix, lmap.get(k.id) ?? []), counts: counts.get(k.id) ?? { comments: 0, files: 0, items: 0, done: 0, links: 0 }, linkUrls: linkUrls.get(k.id) ?? [], agentIds: agentsOn.get(k.id) ?? [],
        peopleIds: (onPeople.get(k.id) ?? []).filter((u) => sees.has(u)), prMergedAt: merged.get(k.id) ?? null })),
      people,
      agents: seeing.filter((x) => used.has(x.id)),
    });
  })

  .patch("/boards/:id", async (c) => {
    const a = await boardFor(c, c.req.param("id"), { readOnlyOk: true });
    const v = await body(c, z.object({ name: z.string().trim().min(1, "Name the board.").max(80).optional(), color: color.optional(), background: background.optional(), visibility: z.enum(["workspace", "private"]).optional(), prefix: prefix.optional(), ...placeFields, archived: z.boolean().optional(),
      description: z.string().trim().max(2000).optional(), workflow: workflowIn.nullable().optional(), adoptSameOwner: z.boolean().optional(), adoptOthers: z.boolean().optional(),
      repo: z.string().max(300).nullable().optional().transform((r, ctx) => { if (r === null || r === undefined || r.trim() === "") return r === undefined ? undefined : null; const n = normRepo(r); if (!n) { ctx.addIssue({ code: "custom", message: REPO_FORMAT, path: [] }); return z.NEVER; } return n; }) }));
    editBoard(a);
    // read-only on Free: archiving or restoring the board is the only change allowed (SPEC §6b scenario 7)
    if (Object.keys(v).some((k) => k !== "archived" && v[k as keyof typeof v] !== undefined)) await assertWritable(c.get("deps"), a.board);
    // linking a repository routes agent sessions to this board: owners and admins only, like the board menu
    // (pending confirmation, DECISIONS.md 2026-12-09)
    if (v.repo !== undefined && v.repo !== a.board.repo && a.role !== "owner" && a.role !== "admin") forbid("Only the owner or an admin can link a repository to a board.");
    if (v.repo) {
      const o = await repoHolder(c.get("deps").db, a.board.workspaceId, v.repo);
      if (o && o.id !== a.board.id) return fail(409, "repo_taken", await repoTakenMessage(c.get("deps").db, a.board.workspaceId, { userId: a.user.id, role: a.role }, o), "repo");
    }
    // board prefixes are unique per workspace (SPEC "Addresses"): a prefix another board has, or had (an alias), is
    // refused, so card ids and /b/<PREFIX> links keep pointing at one board (1.3.2)
    if (v.prefix !== undefined && v.prefix.toUpperCase() !== a.board.prefix.toUpperCase()) {
      const db = c.get("deps").db, want = v.prefix.toUpperCase();
      const [held] = await db.select({ id: boards.id }).from(boards).where(and(eq(boards.workspaceId, a.board.workspaceId), sql`upper(${boards.prefix}) = ${want}`, ne(boards.id, a.board.id), isNull(boards.deletedAt))).limit(1);
      const [alias] = held ? [] : await db.select({ id: boardPrefixAliases.boardId }).from(boardPrefixAliases).where(and(eq(boardPrefixAliases.workspaceId, a.board.workspaceId), eq(boardPrefixAliases.prefix, want), ne(boardPrefixAliases.boardId, a.board.id))).limit(1);
      if (held || alias) return fail(409, "prefix_taken", `Another board in this workspace uses ${want}. Pick another prefix.`, "prefix");
    }
    if (v.visibility && v.visibility !== a.board.visibility && !can(a.role, "shareBoard")) forbid();
    // Agent workflow (1.2.0): owners and admins; every list it names must be an open list of this board
    if ((v.adoptSameOwner !== undefined || v.adoptOthers !== undefined) && a.role !== "owner" && a.role !== "admin") forbid("Only the owner or an admin can change who may adopt unpicked decisions.");
    if (v.workflow !== undefined) {
      if (a.role !== "owner" && a.role !== "admin") forbid("Only the owner or an admin can change the agent workflow.");
      if (v.workflow) {
        const ids = [v.workflow.working, v.workflow.self_review, v.workflow.review, v.workflow.people_only].filter((x): x is string => !!x);
        const ok = ids.length ? await c.get("deps").db.select({ id: lists.id }).from(lists).where(and(eq(lists.boardId, a.board.id), inArray(lists.id, ids), isNull(lists.archivedAt), isNull(lists.deletedAt))) : [];
        if (new Set(ok.map((x) => x.id)).size !== new Set(ids).size) return fail(400, "invalid", "Pick lists on this board.", "workflow");
        // v1.3.1: Agents stop before must sit right of every agent stage's list
        const problem = workflowProblem(v.workflow, (await boardWorkflow(c.get("deps").db, { id: a.board.id, workflow: null })).lists);
        if (problem) return fail(400, "invalid", problem, "workflow");
      }
    }
    // a photo background is an uploaded, confirmed image attachment of this board (max 5 MB)
    if (v.background?.kind === "image") {
      const [f] = await c.get("deps").db.select().from(attachments).where(and(eq(attachments.id, v.background.value), eq(attachments.boardId, a.board.id), eq(attachments.workspaceId, a.board.workspaceId), eq(attachments.purpose, "background"), eq(attachments.status, "ready"), isNull(attachments.deletedAt)));
      if (!f) return fail(400, "invalid", "Upload the photo first.", "background");
    }
    const d = c.get("deps"), now = d.now();
    const set: Partial<typeof boards.$inferInsert> = { updatedAt: now };
    for (const k of ["name", "color", "background", "visibility", "prefix", "repo", "description", "workflow", "adoptSameOwner", "adoptOthers"] as const) if (v[k] !== undefined) (set as Record<string, unknown>)[k] = v[k];
    if (v.archived !== undefined) set.archivedAt = v.archived ? now : null;
    let renumbered: Placed[] = [];
    const [b] = await d.db.transaction(async (tx) => {
      // sidebar drag: the board goes after or before a neighbour (SPEC "Ordering")
      if (placing(v)) ({ position: set.position, renumbered } = await place(tx, siblings.boards(a.board.workspaceId), a.board.id, v, now));
      // a private board keeps the person who made it private on it, so they don't lock themselves out
      if (v.visibility === "private" && a.board.visibility !== "private") await tx.insert(boardMembers).values({ boardId: a.board.id, userId: a.user.id }).onConflictDoNothing();
      const r = await tx.update(boards).set(set).where(and(eq(boards.id, a.board.id), eq(boards.workspaceId, a.board.workspaceId))).returning();
      // a new prefix keeps the old one as an alias, so /app/b/<OLD> links and OLD-12 card ids still work (1.2.0)
      if (v.prefix !== undefined && v.prefix.toUpperCase() !== a.board.prefix.toUpperCase()) {
        await tx.delete(boardPrefixAliases).where(and(eq(boardPrefixAliases.boardId, a.board.id), eq(boardPrefixAliases.prefix, v.prefix.toUpperCase())));
        await tx.insert(boardPrefixAliases).values({ boardId: a.board.id, workspaceId: a.board.workspaceId, prefix: a.board.prefix.toUpperCase(), createdAt: now }).onConflictDoNothing();
      }
      const changed = Object.keys(v).filter((k) => k !== "afterId" && k !== "beforeId");
      if (v.archived !== undefined) await log(tx, a, v.archived ? "board_archived" : "board_restored", {}, null, now);
      else if (changed.length) await log(tx, a, "board_updated", Object.fromEntries(changed.map((k) => [k, v[k as keyof typeof v]])), null, now);
      else if (placing(v)) await log(tx, a, "board_moved", {}, null, now);
      return r;
    });
    if (v.visibility && v.visibility !== a.board.visibility) await audit(c, "board_visibility_changed", { workspaceId: a.board.workspaceId, target: `${a.board.id}:${a.board.visibility}->${v.visibility}` });
    if (v.repo !== undefined && v.repo !== a.board.repo) await audit(c, v.repo ? "board_repo_linked" : "board_repo_unlinked", { workspaceId: a.board.workspaceId, target: `${a.board.id}:${v.repo ?? a.board.repo ?? ""}` });
    const star = await d.db.select().from(boardStars).where(and(eq(boardStars.boardId, a.board.id), eq(boardStars.userId, a.user.id)));
    return c.json({ board: boardOut(b ?? a.board, star.length > 0), renumbered });
  })

  // §3.1: owner and admins, or the member who created it. Soft delete: purged after 30 days, undo restores it.
  .delete("/boards/:id", async (c) => {
    const a = await boardFor(c, c.req.param("id"), { readOnlyOk: true });
    if (!can(a.role, "deleteBoard", { isBoardCreator: a.board.createdBy === a.user.id })) forbid("Only admins and the person who created this board can delete it.");
    await c.get("deps").db.update(boards).set({ deletedAt: c.get("deps").now() }).where(and(eq(boards.id, a.board.id), eq(boards.workspaceId, a.board.workspaceId)));
    await audit(c, "board_deleted", { workspaceId: a.board.workspaceId, target: `${a.board.id}:${a.board.name}` });
    return c.json({ ok: true });
  })
  .post("/boards/:id/restore", async (c) => {
    const a = await boardFor(c, c.req.param("id"), { deleted: true, readOnlyOk: true });
    if (!can(a.role, "deleteBoard", { isBoardCreator: a.board.createdBy === a.user.id })) forbid();
    await c.get("deps").db.update(boards).set({ deletedAt: null }).where(and(eq(boards.id, a.board.id), eq(boards.workspaceId, a.board.workspaceId)));
    await audit(c, "board_restored", { workspaceId: a.board.workspaceId, target: `${a.board.id}:${a.board.name}` });
    return c.json({ ok: true });
  })

  // Board menu › Copy board (SPEC §7): a new board right after this one in the sidebar, with the same colour, visibility,
  // lists, labels and open cards (see copyCards). A private copy has only its maker as a member; a card whose owner
  // can't see the copy is owned by the maker. Anyone who can create boards and see this one can copy it.
  .post("/boards/:id/copy", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    if (!can(a.role, "createBoard")) forbid("Guests can't create boards.");
    await limit(c, `board:${a.user.id}`, 60, 3600e3);
    const v = await body(c, z.object({ name: z.string().trim().min(1, "Name the board.").max(80).optional() }));
    const d = c.get("deps"), now = d.now(), src = a.board, ws = src.workspaceId;
    const [ls, lbs, ks] = await Promise.all([
      d.db.select().from(lists).where(and(eq(lists.boardId, src.id), isNull(lists.archivedAt), isNull(lists.deletedAt))).orderBy(pos(lists.position), asc(lists.id)),
      d.db.select().from(labels).where(eq(labels.boardId, src.id)).orderBy(pos(labels.position), asc(labels.id)),
      d.db.select().from(cards).where(and(eq(cards.boardId, src.id), eq(cards.workspaceId, ws), isNull(cards.archivedAt), isNull(cards.deletedAt))).orderBy(pos(cards.position), asc(cards.id)),
    ]);
    const live = ks.filter((k) => ls.some((l) => l.id === k.listId));
    if (live.length > 1000) return fail(400, "invalid", "This board has too many cards to copy at once.");
    const roles = new Map((await d.db.select({ u: workspaceMembers.userId, role: workspaceMembers.role }).from(workspaceMembers).where(eq(workspaceMembers.workspaceId, ws))).map((r) => [r.u, r.role as Role]));
    const mem = src.visibility === "private" ? [a.user.id] : [];
    const sees = (uid: string) => { const role = roles.get(uid); return !!role && canSee({ visibility: src.visibility, memberIds: mem }, { userId: uid, role }); };
    const b = await d.db.transaction(async (tx) => {
      const { position } = await place(tx, siblings.boards(ws), null, { afterId: src.id }, now);
      const [b] = await tx.insert(boards).values({ workspaceId: ws, name: v.name ?? `${src.name} (copy)`.slice(0, 80), prefix: `${src.prefix.slice(0, 3)}C`, color: boardKey(src.color), background: src.background?.kind === "preset" ? src.background : null, visibility: src.visibility, createdBy: a.user.id, position, createdAt: now, updatedAt: now }).returning();
      if (!b) throw new Error("board insert returned nothing");
      if (mem.length) await tx.insert(boardMembers).values({ boardId: b.id, userId: a.user.id });
      const to = { board: b, user: a.user };
      await log(tx, to, "board_created", { name: b.name, copiedFrom: src.id }, null, now);
      const listMap = new Map<string, string>();
      for (const l0 of ls) {
        const [l] = await tx.insert(lists).values({ boardId: b.id, name: l0.name, position: l0.position, wipLimit: l0.wipLimit, createdAt: now, updatedAt: now }).returning();
        if (l) listMap.set(l0.id, l.id);
      }
      const labelMap = new Map<string, string>();
      for (const x of lbs) {
        const [l] = await tx.insert(labels).values({ boardId: b.id, name: x.name, color: labelKey(x.color), position: x.position, createdAt: now }).returning();
        if (l) labelMap.set(x.id, l.id);
      }
      await copyCards(tx, to, live, { srcPrefix: src.prefix, place: (k) => ({ listId: listMap.get(k.listId) as string, position: k.position }), labelMap, owner: (id) => (id && sees(id) ? id : a.user.id), now });
      return b;
    });
    return c.json({ board: boardOut(b, false) }, 201);
  })

  /* ---------- sharing: board members (SPEC §7 Share board) ---------- */
  .get("/boards/:id/members", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    const db = c.get("deps").db, b = a.board;
    const all = await db.select({ id: users.id, name: users.name, initials: users.initials, avatarColor: users.avatarColor, role: workspaceMembers.role })
      .from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, b.workspaceId)).orderBy(users.name);
    const acc = { visibility: b.visibility, memberIds: a.memberIds };
    // why each person sees it: added to the board, or through the workspace
    const people = all.filter((p) => canSee(acc, { userId: p.id, role: p.role })).map((p) => ({ ...p, reason: a.memberIds.includes(p.id) ? "member" : "workspace" }));
    const share = can(a.role, "shareBoard");
    // people you could add: anyone in the workspace who isn't on the board yet (on a workspace board only guests need adding)
    const candidates = share ? all.filter((p) => !a.memberIds.includes(p.id) && (b.visibility === "private" || p.role === "guest")) : [];
    const staff = a.role === "owner" || a.role === "admin";
    const pending = share ? (await db.select({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt, invitedBy: invitations.invitedBy }).from(invitations)
      .where(and(eq(invitations.workspaceId, b.workspaceId), eq(invitations.boardId, b.id), isNull(invitations.acceptedAt), isNull(invitations.revokedAt))))
      .map(({ invitedBy, ...i }) => ({ ...i, canManage: staff || invitedBy === a.user.id })) : []; // resend/revoke: staff, or whoever sent it
    return c.json({ visibility: b.visibility, canShare: share, me: a.user.id, people, candidates, invitations: pending });
  })
  .put("/boards/:id/members/:userId", async (c) => {
    const a = await boardFor(c, c.req.param("id"), { readOnlyOk: true });
    if (!can(a.role, "shareBoard")) forbid("Guests can't share boards.");
    const uid = c.req.param("userId");
    if (!isUuid(uid)) return notFound("person");
    const d = c.get("deps");
    const [wm] = await d.db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, a.board.workspaceId), eq(workspaceMembers.userId, uid)));
    if (!wm) return notFound("person");
    const added = await d.db.transaction(async (tx) => {
      const r = await tx.insert(boardMembers).values({ boardId: a.board.id, userId: uid }).onConflictDoNothing().returning();
      if (r.length) await log(tx, a, "member_added", { userId: uid }, null, d.now());
      return r.length > 0;
    });
    await audit(c, "board_member_added", { workspaceId: a.board.workspaceId, target: `${a.board.id}:${uid}` });
    // guest-board-added: guests rarely open the app, so an existing guest given one more board gets an email
    if (added && wm.role === "guest" && uid !== a.user.id) {
      const [g] = await d.db.select({ email: users.email }).from(users).where(eq(users.id, uid));
      const [w] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, a.board.workspaceId));
      const theirs = await d.db.select({ name: boards.name }).from(boardMembers).innerJoin(boards, eq(boards.id, boardMembers.boardId)).where(and(eq(boardMembers.userId, uid), eq(boards.workspaceId, a.board.workspaceId), isNull(boards.deletedAt))).orderBy(boards.createdAt);
      if (g) await sendQuiet(d.mailer, guestBoardAddedEmail(d.env.appUrl, g.email, { by: a.user.name, workspace: w?.name ?? "", board: a.board.name, boardId: a.board.id, boards: theirs.map((b) => b.name) }));
    }
    return c.json({ ok: true });
  })
  // remove someone (anyone who can share), or Leave (yourself, SPEC "Private boards keep a member")
  .delete("/boards/:id/members/:userId", async (c) => {
    const a = await boardFor(c, c.req.param("id"), { readOnlyOk: true });
    const uid = c.req.param("userId"), self = uid === a.user.id;
    if (!self && !can(a.role, "shareBoard")) forbid("Guests can't share boards.");
    if (!isUuid(uid) || !a.memberIds.includes(uid)) return notFound("person");
    const d = c.get("deps");
    const undo = await d.db.transaction(async (tx) => {
      // nobody (admins included) can see a private board without members, so the last one stays. Lock the board row
      // and recount inside the transaction so two concurrent removals can't both pass the check.
      const [b] = await tx.select({ v: boards.visibility }).from(boards).where(eq(boards.id, a.board.id)).for("update");
      if (b?.v === "private" && (await memberIds(tx, a.board.id)).length <= 1) {
        const [who] = self ? [] : await tx.select({ name: users.name }).from(users).where(eq(users.id, uid));
        fail(409, "last_member", self ? "You’re the last member of this private board" : `${who?.name ?? "They"} is the last member of this private board`);
      }
      await tx.delete(boardMembers).where(and(eq(boardMembers.boardId, a.board.id), eq(boardMembers.userId, uid)));
      await log(tx, a, "member_removed", { userId: uid }, null, d.now());
      // Undo for a few seconds (src/server/removals.ts): only whoever did it, with the same permission
      return recordUndo(tx, a.board.workspaceId, uid, a.user, { kind: "board_member", boardId: a.board.id }, d.now());
    });
    await audit(c, "board_member_removed", { workspaceId: a.board.workspaceId, target: `${a.board.id}:${uid}` });
    return c.json({ ok: true, undo });
  })

  .put("/boards/:id/star", async (c) => {
    const a = await boardFor(c, c.req.param("id"), { readOnlyOk: true });
    await c.get("deps").db.insert(boardStars).values({ boardId: a.board.id, userId: a.user.id }).onConflictDoNothing();
    return c.json({ starred: true });
  })
  .delete("/boards/:id/star", async (c) => {
    const a = await boardFor(c, c.req.param("id"), { readOnlyOk: true });
    await c.get("deps").db.delete(boardStars).where(and(eq(boardStars.boardId, a.board.id), eq(boardStars.userId, a.user.id)));
    return c.json({ starred: false });
  })

  // 1.20.0: the card face's pull request chips, for the whole board in one request: per live card, its newest GitHub pull
  // request link and that link's status (src/server/github-pr.ts: cached, at most PR_FETCH_MAX fetched per read). Only
  // for people who can see the board; a repository the workspace's GitHub App doesn't cover gets no status (as the card detail).
  .get("/boards/:id/pr-status", async (c) => {
    const a = await boardFor(c, c.req.param("id"), { readOnlyOk: true });
    await limit(c, `pr-status:${a.user.id}`, 600, 3600e3);
    const d = c.get("deps"), b = a.board;
    const rows = await d.db.select({ cardId: cardLinks.cardId, url: cardLinks.url }).from(cardLinks).innerJoin(cards, eq(cards.id, cardLinks.cardId))
      .where(and(eq(cardLinks.workspaceId, b.workspaceId), eq(cards.boardId, b.id), isNull(cards.archivedAt), isNull(cards.deletedAt), sql`${cardLinks.url} like '%github.com/%/pull/%'`))
      .orderBy(desc(cardLinks.createdAt), desc(cardLinks.id));
    const newest = new Map<string, string>();
    for (const r of rows) if (!newest.has(r.cardId)) newest.set(r.cardId, r.url);
    const st = await prStatuses(d, b.workspaceId, [...newest.values()], PR_BOARD_MAX);
    const out: Record<string, PrStatus> = {};
    for (const [cardId, url] of newest) { const s = st.statuses[url]; if (s) out[cardId] = s; }
    return c.json({ github: st.github, cards: out });
  })
  // 1.20.0: mute a board's notifications for yourself (Board menu › Mute notifications), for anyone who can see it
  .put("/boards/:id/mute", async (c) => {
    const a = await boardFor(c, c.req.param("id"), { readOnlyOk: true });
    await c.get("deps").db.insert(boardMutes).values({ boardId: a.board.id, userId: a.user.id, createdAt: c.get("deps").now() }).onConflictDoNothing();
    return c.json({ muted: true });
  })
  .delete("/boards/:id/mute", async (c) => {
    const a = await boardFor(c, c.req.param("id"), { readOnlyOk: true });
    await c.get("deps").db.delete(boardMutes).where(and(eq(boardMutes.boardId, a.board.id), eq(boardMutes.userId, a.user.id)));
    return c.json({ muted: false });
  })
  // Settings › Notifications › Muted boards: your muted boards in this workspace that you can still see
  .get("/workspaces/:id/muted-boards", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const db = c.get("deps").db;
    const visible = [...await visibleBoards(db, m.workspaceId, { userId: m.user.id, role: m.role }), ...await visibleBoards(db, m.workspaceId, { userId: m.user.id, role: m.role }, true)];
    const ids = visible.map((b) => b.id);
    const muted = new Set(ids.length ? (await db.select({ b: boardMutes.boardId }).from(boardMutes).where(and(eq(boardMutes.userId, m.user.id), inArray(boardMutes.boardId, ids)))).map((r) => r.b) : []);
    return c.json({ boards: visible.filter((b) => muted.has(b.id)).map((b) => ({ id: b.id, name: b.name, prefix: b.prefix, color: boardKey(b.color) })) });
  })

  .get("/boards/:id/activity", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    const db = c.get("deps").db, b = a.board;
    const rows = await db.select().from(activityEvents).where(and(eq(activityEvents.boardId, b.id), eq(activityEvents.workspaceId, b.workspaceId))).orderBy(desc(activityEvents.createdAt)).limit(100);
    // the Comments tab: the last 100 comments on this board's cards, first 90 characters (SPEC "Activity drawer")
    const cs = await db.select({ id: comments.id, cardId: comments.cardId, authorType: comments.authorType, authorId: comments.authorId, body: comments.body, createdAt: comments.createdAt })
      .from(comments).innerJoin(cards, eq(cards.id, comments.cardId))
      .where(and(eq(cards.boardId, b.id), eq(cards.workspaceId, b.workspaceId), eq(comments.workspaceId, b.workspaceId), isNull(comments.deletedAt), isNull(cards.deletedAt))).orderBy(desc(comments.createdAt)).limit(100);
    // card refs for the "card ID" buttons; deleted cards and cards now on other boards show without a link
    const ids = [...new Set([...rows.map((e) => e.cardId), ...cs.map((x) => x.cardId)].filter((x): x is string => !!x))];
    const ks = ids.length ? await db.select({ id: cards.id, number: cards.number, title: cards.title }).from(cards).where(and(inArray(cards.id, ids), eq(cards.boardId, b.id), eq(cards.workspaceId, b.workspaceId), isNull(cards.deletedAt))) : [];
    return c.json({
      events: rows.map((e) => ({ id: e.id, cardId: e.cardId, actorType: e.actorType, actorId: e.actorId, type: e.type, payload: e.payload, createdAt: e.createdAt })),
      comments: cs.map((x) => ({ id: x.id, cardId: x.cardId, actorType: x.authorType, actorId: x.authorId, excerpt: x.body.length > 90 ? `${x.body.slice(0, 89)}…` : x.body, createdAt: x.createdAt })),
      cards: ks.map((k) => ({ id: k.id, ref: `${b.prefix}-${k.number}`, title: k.title })),
    });
  })

  // archived lists and cards (Board menu › Archived items)
  .get("/boards/:id/archived", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    const db = c.get("deps").db;
    const ls = await db.select().from(lists).where(and(eq(lists.boardId, a.board.id), sql`${lists.archivedAt} is not null`, isNull(lists.deletedAt)));
    const ks = await db.select().from(cards).where(and(eq(cards.boardId, a.board.id), eq(cards.workspaceId, a.board.workspaceId), sql`${cards.archivedAt} is not null`, isNull(cards.deletedAt))).orderBy(desc(cards.archivedAt));
    const lmap = await labelsOf(db, ks.map((k) => k.id));
    // §11m.11: each row says who archived it ("archived Dec 18 by <name>"), from the latest card_archived event
    const evs = ks.length ? await db.select({ cardId: activityEvents.cardId, actorType: activityEvents.actorType, actorId: activityEvents.actorId }).from(activityEvents)
      .where(and(eq(activityEvents.boardId, a.board.id), eq(activityEvents.workspaceId, a.board.workspaceId), eq(activityEvents.type, "card_archived"), inArray(activityEvents.cardId, ks.map((k) => k.id))))
      .orderBy(desc(activityEvents.createdAt)) : [];
    const by = new Map<string, { type: "user" | "agent"; id: string }>();
    for (const e of evs) if (e.cardId && e.actorId && !by.has(e.cardId) && (e.actorType === "user" || e.actorType === "agent")) by.set(e.cardId, { type: e.actorType, id: e.actorId });
    return c.json({ lists: ls.map(listOut), cards: ks.map((k) => ({ ...cardOut(k, a.board.prefix, lmap.get(k.id) ?? []), archivedBy: by.get(k.id) ?? null })) });
  })

  // /card/PRD-12 deep links: the card with that number on this board, or the card that used to have it
  .get("/boards/:id/cards/:number", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    const n = Number(c.req.param("number"));
    if (!Number.isInteger(n) || n < 1) return notFound("card");
    const db = c.get("deps").db;
    let [k] = await db.select().from(cards).where(and(eq(cards.boardId, a.board.id), eq(cards.number, n), isNull(cards.deletedAt)));
    let moved = false;
    if (!k) {
      const [al] = await db.select().from(cardAliases).where(and(eq(cardAliases.boardId, a.board.id), eq(cardAliases.number, n)));
      if (!al) return notFound("card");
      const t = await cardFor(c, al.cardId); // the card's new board must be visible too
      k = t.card; moved = true;
      return c.json({ card: cardOut(k, t.board.prefix, (await labelsOf(db, [k.id])).get(k.id) ?? []), moved });
    }
    return c.json({ card: cardOut(k, a.board.prefix, (await labelsOf(db, [k.id])).get(k.id) ?? []), moved });
  })

  /* ---------- lists ---------- */
  .post("/boards/:id/lists", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    editBoard(a);
    const v = await body(c, z.object({ name: z.string().trim().min(1, "Name the list.").max(80) }));
    const d = c.get("deps"), now = d.now();
    const l = await d.db.transaction(async (tx) => {
      const [l] = await tx.insert(lists).values({ boardId: a.board.id, name: v.name, position: (await place(tx, siblings.lists(a.board.id), null, {}, now)).position, createdAt: now, updatedAt: now }).returning();
      if (!l) throw new Error("list insert returned nothing");
      await log(tx, a, "list_added", { listId: l.id, name: l.name }, null, now);
      return l;
    });
    return c.json({ list: listOut(l) }, 201);
  })
  .patch("/lists/:id", async (c) => {
    const a = await listFor(c, c.req.param("id"));
    editBoard(a);
    const v = await body(c, z.object({ name: z.string().trim().min(1, "Name the list.").max(80).optional(), ...placeFields, wipLimit: z.number().int().min(1).max(999).nullable().optional(), archived: z.boolean().optional() }));
    const d = c.get("deps"), now = d.now();
    let renumbered: Placed[] = [];
    const l = await d.db.transaction(async (tx) => {
      let position: string | undefined;
      if (placing(v)) ({ position, renumbered } = await place(tx, siblings.lists(a.board.id), a.list.id, v, now));
      const [l] = await tx.update(lists).set({ ...(v.name !== undefined ? { name: v.name } : {}), ...(position !== undefined ? { position } : {}), ...(v.wipLimit !== undefined ? { wipLimit: v.wipLimit } : {}), ...(v.archived !== undefined ? { archivedAt: v.archived ? now : null } : {}), updatedAt: now })
        .where(and(eq(lists.id, a.list.id), eq(lists.boardId, a.board.id))).returning();
      const type = v.archived === true ? "list_archived" : v.archived === false ? "list_restored" : placing(v) && v.name === undefined && v.wipLimit === undefined ? "list_moved" : "list_updated";
      await log(tx, a, type, { listId: a.list.id, ...v, ...(position !== undefined ? { position } : {}) }, null, now);
      return l;
    });
    return c.json({ list: listOut(l ?? a.list), renumbered });
  })

  // List menu › Delete list: its cards move to another list, or are archived with it; Undo (POST …/restore) puts both back
  .delete("/lists/:id", async (c) => {
    const a = await listFor(c, c.req.param("id"));
    editBoard(a);
    const v = await body(c, z.object({ moveTo: z.string().uuid().nullable().default(null) }));
    const d = c.get("deps"), now = d.now();
    const live = await d.db.select({ id: lists.id }).from(lists).where(and(eq(lists.boardId, a.board.id), isNull(lists.archivedAt), isNull(lists.deletedAt)));
    if (!a.list.archivedAt && live.length <= 1) return fail(400, "invalid", "A board needs at least one list.");
    if (v.moveTo && (v.moveTo === a.list.id || !live.some((l) => l.id === v.moveTo))) return notFound("list");
    await d.db.transaction(async (tx) => {
      const ks = await tx.select({ id: cards.id, position: cards.position }).from(cards).where(and(eq(cards.listId, a.list.id), eq(cards.workspaceId, a.board.workspaceId), isNull(cards.archivedAt), isNull(cards.deletedAt))).orderBy(pos(cards.position), asc(cards.id));
      if (v.moveTo && ks.length) {
        const to = v.moveTo, ps = await appendN(tx, siblings.cards(to), ks.length);
        await setPositions(tx, { table: cards, where: eq(cards.workspaceId, a.board.workspaceId), touch: true }, ks.map((k, i) => ({ id: k.id, position: ps[i] as string, listId: to })), now);
      } else if (ks.length) {
        // archived at the list's deletion time, so restoring the list can find exactly these cards again
        await tx.update(cards).set({ archivedAt: now, updatedAt: now }).where(and(inArray(cards.id, ks.map((k) => k.id)), eq(cards.workspaceId, a.board.workspaceId)));
      }
      await tx.update(lists).set({ deletedAt: now, updatedAt: now }).where(and(eq(lists.id, a.list.id), eq(lists.boardId, a.board.id)));
      await log(tx, a, "list_deleted", { listId: a.list.id, name: a.list.name, moveTo: v.moveTo, cards: v.moveTo ? ks : ks.map((k) => ({ id: k.id })) }, null, now);
    });
    return c.json({ ok: true });
  })
  .post("/lists/:id/restore", async (c) => {
    const a = await listFor(c, c.req.param("id"), { deleted: true });
    editBoard(a);
    const d = c.get("deps"), now = d.now(), at = a.list.deletedAt as Date;
    const [ev] = await d.db.select().from(activityEvents).where(and(eq(activityEvents.boardId, a.board.id), eq(activityEvents.workspaceId, a.board.workspaceId), eq(activityEvents.type, "list_deleted"), sql`${activityEvents.payload}->>'listId' = ${a.list.id}`)).orderBy(desc(activityEvents.createdAt)).limit(1);
    const p = (ev?.payload ?? {}) as { moveTo?: string | null; cards?: { id: string; position?: string }[] };
    await d.db.transaction(async (tx) => {
      await tx.update(lists).set({ deletedAt: null, updatedAt: now }).where(and(eq(lists.id, a.list.id), eq(lists.boardId, a.board.id)));
      if (p.moveTo) {
        // the moved cards come back, unless someone has moved them on since
        const back = (p.cards ?? []).flatMap((k) => (k.position ? [{ id: k.id, position: k.position, listId: a.list.id }] : []));
        await setPositions(tx, { table: cards, where: and(eq(cards.listId, p.moveTo), eq(cards.boardId, a.board.id), eq(cards.workspaceId, a.board.workspaceId)) as SQL, touch: true }, back, now);
      } else {
        await tx.update(cards).set({ archivedAt: null, updatedAt: now }).where(and(eq(cards.listId, a.list.id), eq(cards.boardId, a.board.id), eq(cards.workspaceId, a.board.workspaceId), eq(cards.archivedAt, at)));
      }
      await log(tx, a, "list_undeleted", { listId: a.list.id, name: a.list.name }, null, now);
    });
    return c.json({ list: listOut({ ...a.list, deletedAt: null }) });
  })
  // List menu › Copy list: a new list right after this one with a copy of each open card (labels, checklists; not comments or files)
  .post("/lists/:id/copy", async (c) => {
    const a = await listFor(c, c.req.param("id"));
    editBoard(a);
    if (!can(a.role, "editCards")) forbid();
    await limit(c, `card:${a.user.id}`, 600, 3600e3);
    const v = await body(c, z.object({ name: z.string().trim().min(1, "Name the list.").max(80).optional() }));
    const d = c.get("deps"), now = d.now(), ws = a.board.workspaceId;
    const ks = await d.db.select().from(cards).where(and(eq(cards.listId, a.list.id), eq(cards.workspaceId, ws), isNull(cards.archivedAt), isNull(cards.deletedAt))).orderBy(pos(cards.position), asc(cards.id));
    if (ks.length > 500) return fail(400, "invalid", "This list has too many cards to copy at once.");
    const out = await d.db.transaction(async (tx) => {
      const { position } = await place(tx, siblings.lists(a.board.id), null, { afterId: a.list.id }, now);
      const [l] = await tx.insert(lists).values({ boardId: a.board.id, name: v.name ?? `${a.list.name} (copy)`.slice(0, 80), position, wipLimit: a.list.wipLimit, createdAt: now, updatedAt: now }).returning();
      if (!l) throw new Error("list insert returned nothing");
      await log(tx, a, "list_added", { listId: l.id, name: l.name, copiedFrom: a.list.id }, null, now);
      const made = await copyCards(tx, a, ks, { srcPrefix: a.board.prefix, place: (k) => ({ listId: l.id, position: k.position }), owner: (id) => id, now });
      return { list: listOut(l), cards: made.map((m) => cardOut(m.card, a.board.prefix, m.labelIds)) };
    });
    return c.json(out, 201);
  })
  // List menu › Sort by due date, priority, newest or title: one new position per card
  .post("/lists/:id/sort", async (c) => {
    const a = await listFor(c, c.req.param("id"));
    if (!can(a.role, "editCards")) forbid();
    const v = await body(c, z.object({ by: z.enum(["due", "priority", "created", "title"]) }));
    const d = c.get("deps"), now = d.now();
    const out = await d.db.transaction(async (tx) => {
      const sorted = await sortListCards(tx, { listId: a.list.id, workspaceId: a.board.workspaceId, by: v.by, now });
      await log(tx, a, "list_sorted", { listId: a.list.id, by: v.by }, null, now);
      return sorted;
    });
    return c.json({ cards: out });
  })
  // Undo of List menu › Sort and › Move all cards: the named cards (open, on this board) go back into this list in the
  // order given; cards that arrived since stay, after them. The server picks every key (SPEC "Ordering").
  .post("/lists/:id/order", async (c) => {
    const a = await listFor(c, c.req.param("id"));
    if (!can(a.role, "editCards")) forbid();
    const v = await body(c, z.object({ cardIds: z.array(z.string().uuid()).min(1).max(1000) }));
    const d = c.get("deps"), now = d.now(), ws = a.board.workspaceId;
    const out = await d.db.transaction(async (tx) => {
      await lockSiblings(tx, siblings.cards(a.list.id));
      const named = await tx.select({ id: cards.id, listId: cards.listId }).from(cards).where(and(inArray(cards.id, v.cardIds), eq(cards.boardId, a.board.id), eq(cards.workspaceId, ws), isNull(cards.archivedAt), isNull(cards.deletedAt)));
      const from = new Map(named.map((k) => [k.id, k.listId]));
      const want = [...new Set(v.cardIds)].filter((id) => from.has(id));
      const rest = (await tx.select({ id: cards.id }).from(cards).where(and(eq(cards.listId, a.list.id), eq(cards.workspaceId, ws), isNull(cards.deletedAt))).orderBy(pos(cards.position), asc(cards.id))).map((k) => k.id).filter((id) => !from.has(id));
      const ids = [...want, ...rest], ps = ids.length ? generateNKeysBetween(null, null, ids.length) : [];
      const rows = ids.map((id, i) => ({ id, position: ps[i] as string, listId: a.list.id }));
      await setPositions(tx, { table: cards, where: and(eq(cards.boardId, a.board.id), eq(cards.workspaceId, ws)) as SQL, touch: true }, rows, now);
      const moved = want.filter((id) => from.get(id) !== a.list.id);
      for (const id of moved) await log(tx, a, "card_moved", { fromListId: from.get(id), toListId: a.list.id }, id, now);
      if (moved.length < want.length) await log(tx, a, "list_sorted", { listId: a.list.id, by: "undo" }, null, now);
      return rows;
    });
    return c.json({ cards: out });
  })

  // List menu › Move all cards in this list (SPEC §7 List menu): every open card goes to the end of another list on this
  // board, in order. The answer carries where each card was, so the client's Undo can put them back.
  .post("/lists/:id/move-cards", async (c) => {
    const a = await listFor(c, c.req.param("id"));
    if (!can(a.role, "editCards")) forbid();
    const v = await body(c, z.object({ toListId: z.string().uuid() }));
    const d = c.get("deps"), now = d.now(), ws = a.board.workspaceId;
    if (v.toListId === a.list.id) return fail(400, "invalid", "Pick another list.", "toListId");
    const [to] = await d.db.select().from(lists).where(and(eq(lists.id, v.toListId), eq(lists.boardId, a.board.id), isNull(lists.archivedAt), isNull(lists.deletedAt)));
    if (!to) return notFound("list");
    const moved = await d.db.transaction((tx) => moveAllCards(tx, { workspaceId: ws, from: a.list.id, to: to.id, now, log: (id) => log(tx, a, "card_moved", { fromListId: a.list.id, toListId: to.id }, id, now) }));
    if (!moved) return fail(400, "invalid", "This list has too many cards to move at once.");
    return c.json({ cards: moved });
  })
  // List menu › Archive all cards in this list (SPEC §7 List menu, §14 undo): returns their ids for Undo, which is
  // POST /lists/:id/restore-cards with those ids (only cards of this board that are still archived come back)
  .post("/lists/:id/archive-cards", async (c) => {
    const a = await listFor(c, c.req.param("id"));
    if (!can(a.role, "editCards")) forbid();
    const d = c.get("deps"), now = d.now(), ws = a.board.workspaceId;
    const ks = await d.db.select({ id: cards.id }).from(cards).where(and(eq(cards.listId, a.list.id), eq(cards.workspaceId, ws), isNull(cards.archivedAt), isNull(cards.deletedAt)));
    if (ks.length > 1000) return fail(400, "invalid", "This list has too many cards to archive at once.");
    await d.db.transaction(async (tx) => {
      if (!ks.length) return;
      await tx.update(cards).set({ archivedAt: now, updatedAt: now }).where(and(inArray(cards.id, ks.map((k) => k.id)), eq(cards.workspaceId, ws)));
      for (const k of ks) await log(tx, a, "card_archived", {}, k.id, now);
    });
    return c.json({ cardIds: ks.map((k) => k.id) });
  })
  .post("/lists/:id/restore-cards", async (c) => {
    const a = await listFor(c, c.req.param("id"));
    if (!can(a.role, "editCards")) forbid();
    const v = await body(c, z.object({ cardIds: z.array(z.string().uuid()).max(1000) }));
    const d = c.get("deps"), now = d.now(), ws = a.board.workspaceId;
    const back = await d.db.transaction(async (tx) => {
      if (!v.cardIds.length) return [];
      const r = await tx.update(cards).set({ archivedAt: null, updatedAt: now }).where(and(inArray(cards.id, v.cardIds), eq(cards.boardId, a.board.id), eq(cards.workspaceId, ws), sql`${cards.archivedAt} is not null`, isNull(cards.deletedAt))).returning({ id: cards.id });
      for (const k of r) await log(tx, a, "card_restored", {}, k.id, now);
      return r.map((k) => k.id);
    });
    return c.json({ cardIds: back });
  })

  /* ---------- labels ---------- */
  .post("/boards/:id/labels", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    editBoard(a);
    const v = await body(c, z.object({ name: z.string().trim().max(40).default(""), color: labelColor.optional() }));
    const d = c.get("deps"), now = d.now();
    const l = await d.db.transaction(async (tx) => {
      const [l] = await tx.insert(labels).values({ boardId: a.board.id, name: v.name, color: v.color ?? await freeLabelColor(tx, a.board.id), position: (await place(tx, siblings.labels(a.board.id), null, {}, now)).position, createdAt: now }).returning();
      if (!l) throw new Error("label insert returned nothing");
      await log(tx, a, "label_added", { labelId: l.id, name: l.name }, null, now);
      return l;
    });
    return c.json({ label: labelOut(l) }, 201);
  })
  .patch("/labels/:id", async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id)) return notFound("label");
    const [l] = await c.get("deps").db.select().from(labels).where(eq(labels.id, id));
    if (!l) return notFound("label");
    const a = await boardFor(c, l.boardId);
    editBoard(a);
    const v = await body(c, z.object({ name: z.string().trim().max(40).optional(), color: labelColor.optional(), ...placeFields }));
    const d = c.get("deps");
    const [r] = await d.db.transaction(async (tx) => {
      const position = placing(v) ? (await place(tx, siblings.labels(a.board.id), l.id, v, d.now())).position : undefined;
      const r = await tx.update(labels).set({ ...(v.name !== undefined ? { name: v.name } : {}), ...(v.color !== undefined ? { color: v.color } : {}), ...(position !== undefined ? { position } : {}) }).where(and(eq(labels.id, l.id), eq(labels.boardId, a.board.id))).returning();
      await log(tx, a, "label_updated", { labelId: l.id, ...v }, null, d.now());
      return r;
    });
    return c.json({ label: labelOut(r ?? l) });
  })
  // Delete a label (SPEC §7 Labels, "Empty states, confirmations and undo"): it leaves every card at once; the label and
  // the cards it was on are kept in removals for the Undo window, and POST /labels/:id/restore puts both back
  .delete("/labels/:id", async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id)) return notFound("label");
    const [l] = await c.get("deps").db.select().from(labels).where(eq(labels.id, id));
    if (!l) return notFound("label");
    const a = await boardFor(c, l.boardId);
    editBoard(a);
    const d = c.get("deps"), now = d.now();
    const undo = await d.db.transaction(async (tx) => {
      const on = await tx.select({ id: cardLabels.cardId }).from(cardLabels).where(eq(cardLabels.labelId, l.id));
      await tx.delete(labels).where(and(eq(labels.id, l.id), eq(labels.boardId, a.board.id)));
      await log(tx, a, "label_deleted", { name: l.name }, null, now);
      return recordUndo(tx, a.board.workspaceId, l.id, a.user, { kind: "label", label: { boardId: l.boardId, name: l.name, color: l.color, position: l.position, createdAt: l.createdAt.toISOString() }, cards: on.map((r) => r.id) }, now);
    });
    return c.json({ ok: true, undo });
  })
  // Undo a label delete: only the person who deleted it, while they can still edit the board, inside the window
  .post("/labels/:id/restore", async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id)) return notFound("label");
    const db = c.get("deps").db;
    const [r] = await db.select().from(removals).where(and(eq(removals.subjectId, id), sql`${removals.data}->>'kind' = 'label'`)).orderBy(desc(removals.createdAt)).limit(1);
    if (!r || r.data.kind !== "label") return fail(404, "not_found", "Nothing to undo.");
    const was = r.data;
    const a = await boardFor(c, was.label.boardId);
    if (r.removedBy !== a.user.id || r.workspaceId !== a.board.workspaceId) return fail(404, "not_found", "Nothing to undo.");
    editBoard(a);
    const now = c.get("deps").now();
    const out = await db.transaction(async (tx) => {
      // claim it: a second undo, or the job clearing the window, finds nothing
      const [x] = await tx.delete(removals).where(and(eq(removals.id, r.id), eq(removals.removedBy, a.user.id))).returning();
      if (!x) return fail(404, "not_found", "Nothing to undo.");
      if (x.undoUntil.getTime() <= now.getTime()) return fail(410, "gone", "It's too late to undo that.");
      const [l] = await tx.insert(labels).values({ id, boardId: a.board.id, name: was.label.name, color: was.label.color, position: was.label.position, createdAt: new Date(was.label.createdAt) }).returning();
      if (!l) throw new Error("label insert returned nothing");
      // only cards still on this board (one moved away meanwhile keeps its new board's labels)
      const still = was.cards.length ? await tx.select({ id: cards.id }).from(cards).where(and(eq(cards.boardId, a.board.id), eq(cards.workspaceId, a.board.workspaceId), inArray(cards.id, was.cards))) : [];
      if (still.length) await tx.insert(cardLabels).values(still.map((k) => ({ cardId: k.id, labelId: l.id }))).onConflictDoNothing();
      await log(tx, a, "label_restored", { labelId: l.id, name: l.name }, null, now);
      return { label: l, cardIds: still.map((k) => k.id) };
    });
    return c.json({ label: labelOut(out.label), cardIds: out.cardIds });
  })

  /* ---------- cards ---------- */
  .post("/lists/:id/cards", async (c) => {
    const a = await listFor(c, c.req.param("id"));
    if (!can(a.role, "editCards")) forbid();
    await limit(c, `card:${a.user.id}`, 600, 3600e3);
    const v = await body(c, z.object({ title: z.string().trim().min(1, "Give the card a title.").max(500) }));
    const d = c.get("deps"), now = d.now();
    const k = await d.db.transaction(async (tx) => {
      const number = await nextNumber(tx, a.board.id);
      const { position: pos } = await place(tx, siblings.cards(a.list.id), null, {}, now);
      const [k] = await tx.insert(cards).values({ workspaceId: a.board.workspaceId, boardId: a.board.id, listId: a.list.id, number, title: v.title, ownerId: a.user.id, position: pos, createdBy: a.user.id, createdAt: now, updatedAt: now }).returning();
      if (!k) throw new Error("card insert returned nothing");
      await tx.delete(cardAliases).where(and(eq(cardAliases.boardId, a.board.id), eq(cardAliases.number, number)));
      await log(tx, a, "card_created", { title: k.title, listId: a.list.id }, k.id, now);
      return k;
    });
    return c.json({ card: cardOut(k, a.board.prefix, []) }, 201);
  })

  // "Move to another board" popover: the boards this card can go to (ones the caller can see, not this one,
  // with a list), each with the ref the card would get there: its number if free, else "PREFIX-…"; it lands in the first list
  .get("/cards/:id/move-targets", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    if (!can(a.role, "editCards")) forbid();
    const db = c.get("deps").db;
    const bs = (await visibleBoards(db, a.board.workspaceId, { userId: a.user.id, role: a.role })).filter((b) => b.id !== a.board.id);
    if (!bs.length) return c.json({ boards: [] });
    const ids = bs.map((b) => b.id);
    const [ls, taken] = await Promise.all([
      db.select({ id: lists.id, boardId: lists.boardId, position: lists.position }).from(lists).where(and(inArray(lists.boardId, ids), isNull(lists.archivedAt), isNull(lists.deletedAt))).orderBy(pos(lists.position), asc(lists.id)),
      db.select({ boardId: cards.boardId }).from(cards).where(and(inArray(cards.boardId, ids), eq(cards.workspaceId, a.board.workspaceId), eq(cards.number, a.card.number))),
    ]);
    const out = bs.flatMap((b) => {
      const first = ls.find((l) => l.boardId === b.id);
      if (!first) return [];
      const free = !taken.some((t) => t.boardId === b.id);
      return [{ id: b.id, name: b.name, color: b.color, prefix: b.prefix, listId: first.id, ref: free ? `${b.prefix}-${a.card.number}` : `${b.prefix}-…` }];
    });
    return c.json({ boards: out });
  })

  // edit, move (within the list, between lists, to another board), done, owner, due, priority, labels, archive/restore
  .patch("/cards/:id", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    if (!can(a.role, "editCards")) forbid();
    const v = await body(c, z.object({
      title: z.string().trim().min(1, "Give the card a title.").max(500).optional(),
      description: z.string().max(20000).optional(),
      listId: z.string().uuid().optional(),
      boardId: z.string().uuid().optional(),
      ...placeFields,
      done: z.boolean().optional(),
      ownerId: z.string().uuid().nullable().optional(),
      dueDate: z.iso.date().nullable().optional(),
      priority: z.enum(["none", "low", "high", "urgent"]).optional(),
      labelIds: z.array(z.string().uuid()).max(50).optional(),
      archived: z.boolean().optional(),
    }));
    const d = c.get("deps"), now = d.now();
    const k0 = a.card;

    // where the card goes: another board must be in the same workspace and visible to the caller
    let target: { board: Board; memberIds: string[] } = a;
    if (v.boardId && v.boardId !== k0.boardId) {
      const t = await boardFor(c, v.boardId).catch(orNotFound(() => notFound("board")));
      if (t.board.workspaceId !== k0.workspaceId) notFound("board");
      target = t;
      if (!v.listId) return fail(400, "invalid", "Pick a list on the other board.", "listId");
    }
    if (v.listId && (v.listId !== k0.listId || target.board.id !== k0.boardId)) {
      const [l] = await d.db.select().from(lists).where(and(eq(lists.id, v.listId), eq(lists.boardId, target.board.id), isNull(lists.deletedAt)));
      if (!l) return notFound("list");
    }
    if (v.archived === false && !v.listId && !moving0(v, k0)) {
      const [cur] = await d.db.select({ deletedAt: lists.deletedAt }).from(lists).where(eq(lists.id, k0.listId));
      if (cur?.deletedAt) {
        const [first] = await d.db.select({ id: lists.id }).from(lists).where(and(eq(lists.boardId, k0.boardId), isNull(lists.archivedAt), isNull(lists.deletedAt))).orderBy(pos(lists.position), asc(lists.id)).limit(1);
        if (!first) return fail(400, "invalid", "Add a list first: this card's list was deleted.");
        v.listId = first.id;
      }
    }
    const moving = target.board.id !== k0.boardId;
    // the owner must be someone who can see the (target) board
    const ownerId = v.ownerId !== undefined ? v.ownerId : moving ? k0.ownerId : undefined;
    let ownerOk = true;
    if (ownerId) {
      const [om] = await d.db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, k0.workspaceId), eq(workspaceMembers.userId, ownerId)));
      ownerOk = !!om && canSee({ visibility: target.board.visibility, memberIds: target.memberIds }, { userId: ownerId, role: om.role as Role });
      if (!ownerOk && v.ownerId) return fail(400, "invalid", "They can't see this board.", "ownerId");
    }
    if (v.labelIds?.length) {
      const ok = await d.db.select({ id: labels.id }).from(labels).where(and(eq(labels.boardId, target.board.id), inArray(labels.id, v.labelIds)));
      if (ok.length !== new Set(v.labelIds).size) return fail(400, "invalid", "That label isn't on this board.", "labelIds");
    }

    let renumbered: Placed[] = [];
    const out = await d.db.transaction(async (tx) => {
      const set: Partial<typeof cards.$inferInsert> = { updatedAt: now };
      if (v.title !== undefined) set.title = v.title;
      if (v.description !== undefined) set.description = v.description;
      if (v.listId !== undefined) set.listId = v.listId;
      if (v.done !== undefined) set.done = v.done;
      if (v.dueDate !== undefined) set.dueDate = v.dueDate;
      if (v.priority !== undefined) set.priority = v.priority;
      if (v.archived !== undefined) set.archivedAt = v.archived ? now : null;
      if (ownerId !== undefined) set.ownerId = ownerOk ? ownerId : a.user.id; // moved somewhere the owner can't see: the mover owns it
      let number = k0.number;
      const labelsBefore = v.labelIds ? (await labelsOf(tx, [k0.id])).get(k0.id) ?? [] : [];
      if (moving) {
        // §4: keep the number if it's free on the new board; labels belong to a board: they don't travel unless the
        // caller picked labels on the new board; decisions follow their card (moveCardToBoard)
        number = await moveCardToBoard(tx, k0, target.board, { keepLabels: !!v.labelIds });
        set.boardId = target.board.id; set.number = number;
      }
      // a move says where (after or before a neighbour); another list with no neighbour named means its end
      const toList = v.listId ?? k0.listId;
      if (placing(v) || toList !== k0.listId) ({ position: set.position, renumbered } = await place(tx, siblings.cards(toList), k0.id, v, now));
      const [k] = await tx.update(cards).set(set).where(and(eq(cards.id, k0.id), eq(cards.workspaceId, k0.workspaceId))).returning();
      if (!k) throw new Error("card update returned nothing");
      if (v.labelIds) {
        await tx.delete(cardLabels).where(eq(cardLabels.cardId, k.id));
        if (v.labelIds.length) await tx.insert(cardLabels).values([...new Set(v.labelIds)].map((labelId) => ({ cardId: k.id, labelId })));
      }
      // one event per kind of change, so the Activity drawer can say what happened
      const ev: [string, Record<string, unknown>][] = [];
      if (moving) ev.push(["card_moved_board", { fromBoardId: k0.boardId, from: `${a.board.prefix}-${k0.number}`, to: `${target.board.prefix}-${number}`, fromName: a.board.name, toName: target.board.name }]);
      else if (v.listId && v.listId !== k0.listId) ev.push(["card_moved", { fromListId: k0.listId, toListId: v.listId }]);
      else if (set.position !== undefined && set.position !== k0.position) ev.push(["card_reordered", {}]);
      if (v.title !== undefined && v.title !== k0.title) ev.push(["card_renamed", { from: k0.title, to: v.title }]);
      if (v.description !== undefined && v.description !== k0.description) ev.push(["card_description", {}]);
      if (v.done !== undefined && v.done !== k0.done) ev.push([v.done ? "card_done" : "card_reopened", {}]);
      if (v.dueDate !== undefined && v.dueDate !== k0.dueDate) ev.push([v.dueDate ? "card_due_set" : "card_due_removed", { dueDate: v.dueDate }]);
      if (v.priority !== undefined && v.priority !== k0.priority) ev.push(["card_priority", { priority: v.priority }]);
      if (set.ownerId !== undefined && set.ownerId !== k0.ownerId) ev.push(["card_owner", { ownerId: set.ownerId }]);
      if (v.labelIds) ev.push(["card_labels", { labelIds: v.labelIds, ...(await labelChange(tx, labelsBefore, v.labelIds)) }]);
      if (v.archived !== undefined && !!k0.archivedAt !== v.archived) ev.push([v.archived ? "card_archived" : "card_restored", {}]);
      // a new owner gets the card's open agent decisions (§3.4)
      if (set.ownerId && set.ownerId !== k0.ownerId) {
        const ref = `${target.board.prefix}-${number}`;
        const rerouted = await rerouteCard(tx, { workspaceId: k0.workspaceId, cardId: k0.id, toId: set.ownerId, now });
        await publish(tx, { type: "card.assigned", ws: k0.workspaceId, actor: { type: "user", id: a.user.id }, cardId: k0.id, payload: { ownerId: set.ownerId, ref, rerouted }, now });
      }
      const logAt = { board: target.board, user: a.user };
      for (const [t, p] of ev) await log(tx, logAt, t, p, k.id, now);
      const lids = v.labelIds ? [...new Set(v.labelIds)] : (await labelsOf(tx, [k.id])).get(k.id) ?? [];
      return cardOut(k, target.board.prefix, lids);
    });
    return c.json({ card: out, renumbered });
  })

  // Copy card (Quick edit, card ⋯ menu): "<title> (copy)" right after it in the same list (see copyCards)
  .post("/cards/:id/copy", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    if (!can(a.role, "editCards")) forbid();
    await limit(c, `card:${a.user.id}`, 600, 3600e3);
    const d = c.get("deps"), now = d.now(), k0 = a.card;
    const k = await d.db.transaction(async (tx) => {
      const { position } = await place(tx, siblings.cards(k0.listId), null, { afterId: k0.id }, now);
      const [made] = await copyCards(tx, a, [k0], { srcPrefix: a.board.prefix, place: () => ({ listId: k0.listId, position }), title: (t) => `${t} (copy)`, owner: (id) => id, now });
      if (!made) throw new Error("card copy returned nothing");
      return made;
    });
    return c.json({ card: cardOut(k.card, a.board.prefix, k.labelIds) }, 201);
  })

  // soft delete: Archived items › Delete, undo restores it; purged after 30 days
  .delete("/cards/:id", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    if (!can(a.role, "editCards")) forbid();
    const d = c.get("deps"), now = d.now();
    await d.db.transaction(async (tx) => {
      await tx.update(cards).set({ deletedAt: now }).where(and(eq(cards.id, a.card.id), eq(cards.workspaceId, a.card.workspaceId)));
      await log(tx, a, "card_deleted", { ref: `${a.board.prefix}-${a.card.number}`, title: a.card.title }, a.card.id, now);
    });
    return c.json({ ok: true });
  })
  .post("/cards/:id/restore", async (c) => {
    const a = await cardFor(c, c.req.param("id"), { deleted: true });
    if (!can(a.role, "editCards")) forbid();
    const d = c.get("deps"), now = d.now();
    await d.db.transaction(async (tx) => {
      await tx.update(cards).set({ deletedAt: null }).where(and(eq(cards.id, a.card.id), eq(cards.workspaceId, a.card.workspaceId)));
      await log(tx, a, "card_undeleted", {}, a.card.id, now);
    });
    return c.json({ ok: true });
  });
