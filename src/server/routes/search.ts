// SPDX-License-Identifier: FSL-1.1-MIT
// Home data and the search palette (SPEC §7 Home, "Search palette"). Everything comes from boards the caller can see
// (§3.2: search results inherit visibility from their board), ranked by when the caller last opened the board.
// Decisions follow their board (canSee) and their card (archived or deleted cards hide them); agents follow the
// Agents directory (listFor: guests see only agents on cards of their boards).
import { cardNotDone } from "../done.ts";
import { Hono } from "hono";
import { boardKey } from "../../shared/palette.ts";
import { z } from "zod";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { AppEnv } from "../http.ts";
import type { C } from "../http.ts";
import { body, fail, limit, pictureUrl } from "../http.ts";
import type { DB } from "../db/index.ts";
import type { RecentKind, Role } from "../db/schema.ts";
import { activityEvents, agents, boardPrefixAliases, recentItems, boardStars, boardViews, boards, cardAliases, cards, decisionReads, decisions, lists, users, workspaceMembers } from "../db/schema.ts";
import { cardOut, visibleBoards } from "./boards.ts";
import { membership } from "./workspaces.ts";
import { listFor } from "./agents.ts";
import { clientLabel } from "../agents/oauth.ts";
import { names } from "../decisions.ts";

type Board = typeof boards.$inferSelect;
const PER_GROUP = 8;

// ILIKE treats % and _ as wildcards and \ as the escape: match them literally
export const likeEscape = (s: string) => s.replace(/[\\%_]/g, (ch) => `\\${ch}`);

// "PAY-142" → prefix PAY, number 142
export function parseRef(q: string): { prefix: string; number: number } | null {
  const m = /^([A-Za-z0-9]{1,5})-(\d{1,9})$/.exec(q.trim());
  return m ? { prefix: (m[1] as string).toUpperCase(), number: Number(m[2]) } : null;
}

async function viewsOf(db: DB, userId: string, ids: string[]) {
  const map = new Map<string, number>();
  if (!ids.length) return map;
  for (const r of await db.select().from(boardViews).where(and(eq(boardViews.userId, userId), inArray(boardViews.boardId, ids)))) map.set(r.boardId, r.lastViewedAt.getTime());
  return map;
}
const boardRef = (b: Board) => ({ id: b.id, name: b.name, prefix: b.prefix, color: b.color, visibility: b.visibility });

// open cards on the given boards (lists not archived), newest-viewed board first or soonest due first
async function cardsOn(db: DB, userId: string, workspaceId: string, ids: string[], where: ReturnType<typeof and>, n: number, order: "views" | "due" = "views") {
  if (!ids.length) return [];
  return db.select({ k: cards }).from(cards)
    .innerJoin(lists, eq(lists.id, cards.listId))
    .leftJoin(boardViews, and(eq(boardViews.boardId, cards.boardId), eq(boardViews.userId, userId)))
    .where(and(eq(cards.workspaceId, workspaceId), inArray(cards.boardId, ids), isNull(cards.archivedAt), isNull(cards.deletedAt), isNull(lists.archivedAt), where))
    .orderBy(...(order === "due" ? [sql`${cards.dueDate} asc nulls last`, desc(cards.updatedAt)] : [sql`${boardViews.lastViewedAt} desc nulls last`, desc(cards.updatedAt)]))
    .limit(n);
}

// decisions on the given boards that aren't archived and whose card (if any) is neither archived nor deleted
async function decisionsOnBoards(db: DB, userId: string, workspaceId: string, byId: Map<string, Board>, where: SQL | undefined, order: SQL[], n: number) {
  if (!byId.size) return [];
  const rows = await db.select({ d: decisions, cardNumber: cards.number, read: decisionReads.userId }).from(decisions)
    .leftJoin(cards, eq(cards.id, decisions.cardId))
    .leftJoin(decisionReads, and(eq(decisionReads.decisionId, decisions.id), eq(decisionReads.userId, userId)))
    .where(and(eq(decisions.workspaceId, workspaceId), inArray(decisions.boardId, [...byId.keys()]), isNull(decisions.archivedAt),
      sql`(${decisions.cardId} is null or (${cards.deletedAt} is null and ${cards.archivedAt} is null))`, where))
    .orderBy(...order).limit(n);
  // the type line (prototype search.js decIt): "<asker> → you / <first name> · waiting / resolved / withdrawn"
  const nm = await names(db, workspaceId, rows.flatMap(({ d }) => [{ type: d.fromType, id: d.fromId }, { type: "user", id: d.toId }]));
  return rows.map(({ d, cardNumber, read }) => {
    const b = byId.get(d.boardId ?? "") as Board;
    return { id: d.id, title: d.title, status: d.status, waitingOnMe: d.status === "open" && d.toId === userId, unread: !read, ref: d.cardId && cardNumber !== null ? `${b.prefix}-${cardNumber}` : b.prefix, cardId: d.cardId, createdAt: d.createdAt.toISOString(), board: boardRef(b), line: decisionLine(nm, d, userId) };
  });
}
type Names = Awaited<ReturnType<typeof names>>;
const firstName = (n: string | undefined) => (n ?? "someone").split(/\s+/)[0] ?? "someone";
// a decision's type line in search and Recent: "<asker> → you · waiting"
function decisionLine(nm: Names, d: { fromType: string; fromId: string | null; toId: string | null; status: string }, me: string) {
  const from = nm.get(`${d.fromType}:${d.fromId}`)?.name ?? "Someone", to = d.toId === me ? "you" : firstName(nm.get(`user:${d.toId}`)?.name);
  return `${from} → ${to} · ${d.status === "open" ? "waiting" : d.status === "resolved" ? "resolved" : "withdrawn"}`;
}
const waitingOn = (db: DB, userId: string, workspaceId: string, byId: Map<string, Board>, n: number) =>
  // unread first, then the one that has waited longest (SPEC §7 Home, "Search palette" empty state)
  decisionsOnBoards(db, userId, workspaceId, byId, and(eq(decisions.status, "open"), eq(decisions.toId, userId)), [sql`${decisionReads.userId} is not null`, asc(decisions.createdAt)], n);


/* ---------- Search palette › Recent ---------- */
// per person and per workspace (never shared, never across workspaces): 20 kept, 8 shown, newest first, mixed types
export const RECENT_KEEP = 20, RECENT_SHOW = 8;
export interface RecentOut { kind: RecentKind; id: string; label: string; hint: string; ref?: string; color?: string; boardId?: string; initials?: string; picture?: string | null; status?: string }
type Viewer = { user: { id: string }; role: Role; workspaceId: string };

// a board's line in Recent and in the Boards results (prototype search.js): private boards say so
export const boardHint = (b: { visibility: string }): string => (b.visibility === "private" ? "Board · Private" : "Board");

// the items this person can still see, in the order given; anything gone or out of sight is skipped
async function resolveRecent(c: C, m: Viewer, rows: { kind: RecentKind; itemId: string }[], byId: Map<string, Board>): Promise<RecentOut[]> {
  const db = c.get("deps").db, ws = m.workspaceId;
  const of = (k: RecentKind) => rows.filter((r) => r.kind === k).map((r) => r.itemId);
  const [ks, ds, ags] = await Promise.all([
    of("card").length ? db.select().from(cards).where(and(eq(cards.workspaceId, ws), inArray(cards.id, of("card")), isNull(cards.deletedAt), isNull(cards.archivedAt))) : Promise.resolve([]),
    of("decision").length ? db.select().from(decisions).where(and(eq(decisions.workspaceId, ws), inArray(decisions.id, of("decision")))) : Promise.resolve([]),
    of("chat").length ? listFor(c, m) : Promise.resolve([]),
  ]);
  const dCards = ds.filter((d) => d.cardId).length ? await db.select({ id: cards.id, deletedAt: cards.deletedAt }).from(cards).where(and(eq(cards.workspaceId, ws), inArray(cards.id, ds.map((d) => d.cardId).filter((x): x is string => !!x)))) : [];
  const nm = await names(db, ws, ds.flatMap((d) => [{ type: d.fromType, id: d.fromId }, { type: "user", id: d.toId }]));
  const out: RecentOut[] = [];
  for (const r of rows) {
    if (r.kind === "board") { const b = byId.get(r.itemId); if (b && !b.archivedAt) out.push({ kind: "board", id: b.id, label: b.name, hint: boardHint(b), color: boardKey(b.color) }); }
    else if (r.kind === "card") {
      const k = ks.find((x) => x.id === r.itemId), b = k && byId.get(k.boardId);
      if (k && b) out.push({ kind: "card", id: k.id, label: k.title, hint: b.name, ref: `${b.prefix}-${k.number}`, boardId: b.id });
    } else if (r.kind === "decision") {
      const d = ds.find((x) => x.id === r.itemId);
      if (!d || d.archivedAt || !d.boardId || !byId.has(d.boardId)) continue; // board proposals have no board and are never Recent
      if (d.cardId && dCards.find((x) => x.id === d.cardId)?.deletedAt !== null) continue;
      out.push({ kind: "decision", id: d.id, label: d.title, hint: decisionLine(nm, d, m.user.id), status: d.status });
    } else {
      const a = ags.find((x) => x.id === r.itemId);
      if (a) out.push({ kind: "chat", id: a.id, label: a.name, hint: "Chat", initials: a.initials, picture: pictureUrl(a) });
    }
  }
  return out;
}
export async function recentFor(c: C, m: Viewer, byId: Map<string, Board>, skipDecisions: Set<string>) {
  const rows = await c.get("deps").db.select({ kind: recentItems.kind, itemId: recentItems.itemId }).from(recentItems)
    .where(and(eq(recentItems.userId, m.user.id), eq(recentItems.workspaceId, m.workspaceId))).orderBy(desc(recentItems.openedAt)).limit(RECENT_KEEP);
  // decisions already listed under "Waiting on you" aren't repeated
  return (await resolveRecent(c, m, rows.filter((r) => !(r.kind === "decision" && skipDecisions.has(r.itemId))), byId)).slice(0, RECENT_SHOW);
}

// Home › Cards that need you: open cards you own on boards you see, not done and not in their
// board's last list, soonest due first, then the most recently changed. Up to NEEDS_YOU_MAX rows plus the total;
// any: whether those boards hold any card at all (the section is hidden in a workspace with no cards yet).
export const NEEDS_YOU_MAX = 100;
const RECENT_HOME = 4;
export async function needsYou(db: DB, userId: string, workspaceId: string, ids: string[]) {
  if (!ids.length) return { rows: [], total: 0, any: false };
  const live = and(eq(cards.workspaceId, workspaceId), inArray(cards.boardId, ids), isNull(cards.archivedAt), isNull(cards.deletedAt));
  // 1.6.0 (D-29): not done = not marked done and not in the board's last list, the one rule (src/server/done.ts)
  const where = and(live, isNull(lists.archivedAt), isNull(lists.deletedAt), eq(cards.ownerId, userId), cardNotDone());
  const [rows, [count], [any]] = await Promise.all([
    db.select({ k: cards, listName: lists.name }).from(cards).innerJoin(lists, eq(lists.id, cards.listId)).where(where)
      .orderBy(sql`${cards.dueDate} asc nulls last`, desc(cards.updatedAt), asc(cards.id)).limit(NEEDS_YOU_MAX),
    db.select({ n: sql<number>`count(*)::int` }).from(cards).innerJoin(lists, eq(lists.id, cards.listId)).where(where),
    db.select({ id: cards.id }).from(cards).where(live).limit(1),
  ]);
  return { rows, total: count?.n ?? 0, any: !!any };
}

export const searchRoutes = new Hono<AppEnv>()

  // Home: recently opened boards, cards that need you, Get started progress
  .get("/workspaces/:id/home", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const db = c.get("deps").db;
    const vis = await visibleBoards(db, m.workspaceId, { userId: m.user.id, role: m.role });
    const ids = vis.map((b) => b.id), byId = new Map(vis.map((b) => [b.id, b]));
    const views = await viewsOf(db, m.user.id, ids);
    const recent = [...views.entries()].sort((x, y) => y[1] - x[1]).slice(0, RECENT_HOME).map(([id]) => id);
    const ny = m.role === "guest" ? { rows: [], total: 0, any: false } : await needsYou(db, m.user.id, m.workspaceId, ids);
    // Get started "Add your first card": a card you made, or one made by one of your agents in this workspace
    const [first] = await db.select({ id: cards.id }).from(cards).where(and(eq(cards.workspaceId, m.workspaceId), eq(cards.createdBy, m.user.id))).limit(1);
    const [byAgent] = first ? [first] : await db.select({ id: activityEvents.id }).from(activityEvents)
      .innerJoin(agents, and(eq(agents.id, activityEvents.actorId), eq(agents.workspaceId, m.workspaceId), eq(agents.ownerId, m.user.id)))
      .where(and(eq(activityEvents.workspaceId, m.workspaceId), eq(activityEvents.type, "card_created"), eq(activityEvents.actorType, "agent"))).limit(1);
    // Get started "Connect an agent": an agent of yours in this workspace has connected (signed in or made its first call)
    const [agent] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.workspaceId, m.workspaceId), eq(agents.ownerId, m.user.id), eq(agents.status, "connected"), isNull(agents.removedAt))).limit(1);
    return c.json({
      recent,
      needsYou: ny.rows.map(({ k, listName }) => { const b = byId.get(k.boardId) as Board; return { ...cardOut(k, b.prefix, []), board: boardRef(b), listName }; }),
      needsYouTotal: ny.total,
      hasCards: ny.any,
      started: { firstCard: !!(first ?? byAgent), agent: !!agent },
    });
  })

  // the search palette: cards (title or PREFIX-number), decisions (title and context, open first), boards, agents, people
  .get("/workspaces/:id/search", async (c) => {
    const m = await membership(c, c.req.param("id"));
    await limit(c, `search:${m.user.id}`, 300, 60e3);
    const q = (c.req.query("q") ?? "").trim().slice(0, 100);
    const db = c.get("deps").db;
    const vis = await visibleBoards(db, m.workspaceId, { userId: m.user.id, role: m.role });
    const ids = vis.map((b) => b.id), byId = new Map(vis.map((b) => [b.id, b]));
    const views = await viewsOf(db, m.user.id, ids);
    const rank = (b: Board) => views.get(b.id) ?? 0;
    const stars = new Set(ids.length ? (await db.select({ b: boardStars.boardId }).from(boardStars).where(and(eq(boardStars.userId, m.user.id), inArray(boardStars.boardId, ids)))).map((r) => r.b) : []);
    const boardsOut = (l: Board[]) => l.map((b) => ({ ...boardRef(b), starred: stars.has(b.id) }));

    // nothing typed: up to 3 decisions waiting on you, then Recent (what you opened last, any type), then actions
    if (!q) {
      const waiting = await waitingOn(db, m.user.id, m.workspaceId, byId, 3);
      const recentItems_ = await recentFor(c, m, byId, new Set(waiting.map((w) => w.id)));
      // on a board (?board=<id>, one you can see): its first list names the "New card" action ("in <list>")
      const onBoard = c.req.query("board");
      const first = onBoard && byId.has(onBoard) ? (await db.select({ name: lists.name }).from(lists).where(and(eq(lists.boardId, onBoard), isNull(lists.archivedAt))).orderBy(sql`${lists.position} collate "C"`, asc(lists.id)).limit(1))[0] : undefined;
      return c.json({ q, waiting, firstList: first?.name ?? null, recent: boardsOut(vis.filter((b) => views.has(b.id)).sort((x, y) => rank(y) - rank(x)).slice(0, 5)), recentItems: recentItems_, cards: [], decisions: [], boards: [], agents: [], people: [] });
    }

    const like = `%${likeEscape(q)}%`;
    const ref = parseRef(q);
    const refBoards = ref ? vis.filter((b) => b.prefix === ref.prefix).map((b) => b.id) : [];
    const exact = ref && refBoards.length ? await cardsOn(db, m.user.id, m.workspaceId, refBoards, eq(cards.number, ref.number), PER_GROUP) : [];
    // an old id of a card that moved boards (card_aliases) finds the card on its new board, if you can see it there
    const moved = ref && refBoards.length ? (await db.select({ id: cardAliases.cardId }).from(cardAliases).where(and(inArray(cardAliases.boardId, refBoards), eq(cardAliases.number, ref.number)))).map((r) => r.id) : [];
    if (moved.length) exact.push(...(await cardsOn(db, m.user.id, m.workspaceId, ids, inArray(cards.id, moved), PER_GROUP)));
    // a board that moved here and had to change its prefix: its old ids still find its cards
    const renamed = ref ? (await db.select({ b: boardPrefixAliases.boardId }).from(boardPrefixAliases).where(and(eq(boardPrefixAliases.workspaceId, m.workspaceId), eq(boardPrefixAliases.prefix, ref.prefix)))).map((r) => r.b).filter((id) => byId.has(id) && !refBoards.includes(id)) : [];
    if (ref && renamed.length) exact.push(...(await cardsOn(db, m.user.id, m.workspaceId, renamed, eq(cards.number, ref.number), PER_GROUP)));
    const byNumber = /^\d{1,9}$/.test(q) ? eq(cards.number, Number(q)) : undefined;
    const titled = await cardsOn(db, m.user.id, m.workspaceId, ids, byNumber ? or(ilike(cards.title, like), byNumber) : ilike(cards.title, like), PER_GROUP);
    const seen = new Set<string>();
    const found = [...exact, ...titled].filter(({ k }) => !seen.has(k.id) && !!seen.add(k.id)).slice(0, PER_GROUP);

    const lq = q.toLowerCase();
    const bs = vis.filter((b) => b.name.toLowerCase().includes(lq) || b.prefix.toLowerCase() === lq).sort((x, y) => rank(y) - rank(x) || x.name.localeCompare(y.name)).slice(0, PER_GROUP);

    // people: like Settings › Members, guests see the non-guest people only, and only staff can match by email
    const staff = m.role === "owner" || m.role === "admin";
    const people = await db.select({ id: users.id, name: users.name, initials: users.initials, avatarColor: users.avatarColor, role: workspaceMembers.role })
      .from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(and(eq(workspaceMembers.workspaceId, m.workspaceId), staff ? or(ilike(users.name, like), ilike(users.email, like)) : ilike(users.name, like), m.role === "guest" ? or(sql`${workspaceMembers.role} <> 'guest'`, eq(users.id, m.user.id)) : undefined))
      .orderBy(asc(users.name)).limit(PER_GROUP);

    // decisions: title or context, or the card id (PAY-142) of the card they were asked on; open ones first
    const refCards = ref && refBoards.length ? (await db.select({ id: cards.id }).from(cards).where(and(eq(cards.workspaceId, m.workspaceId), inArray(cards.boardId, refBoards), eq(cards.number, ref.number)))).map((r) => r.id) : [];
    const decs = await decisionsOnBoards(db, m.user.id, m.workspaceId, byId,
      or(ilike(decisions.title, like), ilike(decisions.context, like), refCards.length ? inArray(decisions.cardId, refCards) : undefined),
      [sql`case when ${decisions.status} = 'open' then 0 else 1 end`, desc(decisions.lastActivityAt)], PER_GROUP);

    // agents: the same ones the Agents directory shows this person; a match on the name opens the chat
    const ags = (await listFor(c, m)).filter((a) => a.name.toLowerCase().includes(lq)).slice(0, PER_GROUP)
      .map((a) => ({ id: a.id, name: a.name, initials: a.initials, picture: pictureUrl(a), clientLabel: clientLabel(a.client) }));

    return c.json({
      q, waiting: [], recent: [], recentItems: [],
      cards: found.map(({ k }) => { const b = byId.get(k.boardId) as Board; return { ...cardOut(k, b.prefix, []), board: boardRef(b) }; }),
      decisions: decs,
      boards: boardsOut(bs),
      agents: ags,
      people,
    });
  })
  // something was opened (a board, a card, a decision, a chat): it goes to the top of this person's Recent here
  .post("/workspaces/:id/recent", async (c) => {
    const m = await membership(c, c.req.param("id"));
    await limit(c, `recent:${m.user.id}`, 600, 60e3);
    const v = await body(c, z.object({ kind: z.enum(["board", "card", "decision", "chat"]), id: z.string().uuid() }));
    const d = c.get("deps"), now = d.now();
    const vis = await visibleBoards(d.db, m.workspaceId, { userId: m.user.id, role: m.role });
    const byId = new Map(vis.map((b) => [b.id, b]));
    // only what this person can see now, in this workspace
    const [ok] = await resolveRecent(c, m, [{ kind: v.kind, itemId: v.id }], byId);
    if (!ok) return fail(404, "not_found", "Nothing to remember.");
    await d.db.insert(recentItems).values({ workspaceId: m.workspaceId, userId: m.user.id, kind: v.kind, itemId: v.id, openedAt: now })
      .onConflictDoUpdate({ target: [recentItems.userId, recentItems.workspaceId, recentItems.kind, recentItems.itemId], set: { openedAt: now } });
    // keep the newest 20
    const keep = d.db.select({ k: sql`${recentItems.kind} || ':' || ${recentItems.itemId}` }).from(recentItems)
      .where(and(eq(recentItems.userId, m.user.id), eq(recentItems.workspaceId, m.workspaceId))).orderBy(desc(recentItems.openedAt)).limit(RECENT_KEEP);
    await d.db.delete(recentItems).where(and(eq(recentItems.userId, m.user.id), eq(recentItems.workspaceId, m.workspaceId), sql`${recentItems.kind} || ':' || ${recentItems.itemId} not in (${keep})`));
    return c.json({ ok: true });
  })
;
