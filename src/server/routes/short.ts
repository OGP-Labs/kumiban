// SPDX-License-Identifier: FSL-1.1-MIT
// Short addresses (1.2.0): the web app turns /app/b/<PREFIX>/<slug>, /app/decisions/D-12 and
// /app/agents/<slug> (and /app/chat/<slug>) into ids here. Every lookup is scoped to one workspace the caller belongs
// to and answers 404 for anything they can't see, so an address never reveals that something exists.
import { Hono } from "hono";
import { z } from "zod";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { AppEnv } from "../http.ts";
import { body, fail, pictureUrl } from "../http.ts";
import type { DB } from "../db/index.ts";
import type { Role } from "../db/schema.ts";
import { activityEvents, agents, boardPrefixAliases, cardAgents, cardAliases, cards, checklistItems, checklists, decisions, lists, users } from "../db/schema.ts";
import { boardKey } from "../../shared/palette.ts";
import { membership } from "./workspaces.ts";
import { visibleBoards } from "./boards.ts";
import { agentSlugRows, listFor } from "./agents.ts";
import { slugify, uniqueSlugs } from "../../shared/slug.ts";

const notFound = (): never => fail(404, "not_found", "Page not found.");
type Board = Awaited<ReturnType<typeof visibleBoards>>[number];

// the boards the caller can see in this workspace, open and archived
const seenBoards = async (db: DB, m: { workspaceId: string; user: { id: string }; role: Role }) =>
  (await Promise.all([false, true].map((a) => visibleBoards(db, m.workspaceId, { userId: m.user.id, role: m.role }, a)))).flat();

// a card by ref among those boards: the board by prefix (an old prefix too), then the card with that number, or the card
// that used to have it (moved or renumbered) if its board is visible as well; deleted cards are not found
async function findCard(db: DB, ws: string, vis: Board[], ref: string) {
  const r = /^([A-Za-z0-9]{1,5})-(\d{1,9})$/.exec(ref);
  if (!r) return null;
  const want = r[1]!.toUpperCase(), n = Number(r[2]);
  let hits = vis.filter((b) => b.prefix.toUpperCase() === want);
  if (!hits.length) {
    const al = await db.select({ b: boardPrefixAliases.boardId }).from(boardPrefixAliases).where(and(eq(boardPrefixAliases.workspaceId, ws), eq(boardPrefixAliases.prefix, want)));
    hits = vis.filter((b) => al.some((x) => x.b === b.id));
  }
  for (const b of hits) {
    const [k] = await db.select().from(cards).where(and(eq(cards.workspaceId, ws), eq(cards.boardId, b.id), eq(cards.number, n), isNull(cards.deletedAt)));
    const [al] = k ? [] : await db.select({ cardId: cardAliases.cardId }).from(cardAliases).where(and(eq(cardAliases.boardId, b.id), eq(cardAliases.number, n)));
    const [hit] = k ? [k] : al ? await db.select().from(cards).where(and(eq(cards.id, al.cardId), eq(cards.workspaceId, ws), isNull(cards.deletedAt))) : [];
    const hb = hit && vis.find((x) => x.id === hit.boardId);
    if (hit && hb) return { ...hit, ref: `${hb.prefix}-${hit.number}`, board: hb };
  }
  return null;
}

// what the preview shows (prototype components/cardpeek.js): board and list, id, title (done tick), the description's
// first words, owner, due date, checklist n/m, open decisions, the agents on it; archived: who and when
async function cardPreview(db: DB, ws: string, k: NonNullable<Awaited<ReturnType<typeof findCard>>>) {
  const [[l], [items], [open], ags, [owner], [arch]] = await Promise.all([
    db.select({ name: lists.name }).from(lists).where(and(eq(lists.id, k.listId), eq(lists.boardId, k.boardId))),
    db.select({ total: sql<number>`count(*)::int`, done: sql<number>`count(*) filter (where ${checklistItems.done})::int` }).from(checklistItems).innerJoin(checklists, eq(checklists.id, checklistItems.checklistId))
      .where(and(eq(checklists.cardId, k.id), eq(checklistItems.workspaceId, ws), isNull(checklistItems.deletedAt), isNull(checklists.deletedAt))),
    db.select({ n: sql<number>`count(*)::int` }).from(decisions).where(and(eq(decisions.cardId, k.id), eq(decisions.workspaceId, ws), eq(decisions.status, "open"))),
    db.select({ id: agents.id, name: agents.name, initials: agents.initials, pictureKey: agents.pictureKey }).from(cardAgents).innerJoin(agents, eq(agents.id, cardAgents.agentId))
      .where(and(eq(cardAgents.cardId, k.id), eq(cardAgents.workspaceId, ws), isNull(agents.removedAt))).orderBy(asc(cardAgents.createdAt)),
    k.ownerId ? db.select({ id: users.id, name: users.name, initials: users.initials, avatarColor: users.avatarColor }).from(users).where(eq(users.id, k.ownerId)) : [],
    k.archivedAt ? db.select({ actorType: activityEvents.actorType, actorId: activityEvents.actorId }).from(activityEvents)
      .where(and(eq(activityEvents.cardId, k.id), eq(activityEvents.workspaceId, ws), eq(activityEvents.type, "card_archived"))).orderBy(desc(activityEvents.createdAt)).limit(1) : [],
  ]);
  let archivedBy: string | null = null;
  if (arch?.actorId) {
    const [x] = arch.actorType === "agent" ? await db.select({ name: agents.name }).from(agents).where(and(eq(agents.id, arch.actorId), eq(agents.workspaceId, ws))) : await db.select({ name: users.name }).from(users).where(eq(users.id, arch.actorId));
    archivedBy = x?.name ?? null;
  }
  return {
    ref: k.ref, title: k.title, done: k.done, list: l?.name ?? null, dueDate: k.dueDate, archivedAt: k.archivedAt, archivedBy,
    excerpt: excerpt(k.description), owner: owner ?? null, items: { done: Number(items?.done ?? 0), total: Number(items?.total ?? 0) }, openDecisions: Number(open?.n ?? 0),
    agents: ags.slice(0, 3).map((a) => ({ id: a.id, name: a.name, initials: a.initials, picture: pictureUrl(a) })),
  };
}
// the description's first words as plain text (Markdown marks dropped), at most 180 characters
export const excerpt = (md: string | null) => (md ?? "").replace(/[#*_`>\[\]()~-]/g, "").replace(/\s+/g, " ").trim().slice(0, 180);

export const shortRoutes = new Hono<AppEnv>()
  // a board by prefix (archived boards too); a prefix a board had before a move or a rename still finds it. Two boards
  // may share a prefix: the slug then picks one, else the first in sidebar order.
  .get("/workspaces/:id/resolve/board/:prefix", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const want = c.req.param("prefix").toUpperCase(), slug = (c.req.query("slug") ?? "").toLowerCase();
    if (!/^[A-Z0-9]{1,5}$/.test(want)) return notFound();
    const db = c.get("deps").db, who = { userId: m.user.id, role: m.role };
    const vis = (await Promise.all([false, true].map((a) => visibleBoards(db, m.workspaceId, who, a)))).flat();
    let hits = vis.filter((b) => b.prefix.toUpperCase() === want);
    let alias = false;
    if (!hits.length) {
      const al = await db.select({ b: boardPrefixAliases.boardId }).from(boardPrefixAliases).where(and(eq(boardPrefixAliases.workspaceId, m.workspaceId), eq(boardPrefixAliases.prefix, want)));
      hits = vis.filter((b) => al.some((x) => x.b === b.id));
      alias = true;
    }
    const b = hits.find((x) => slugify(x.name) === slug) ?? hits[0];
    if (!b) return notFound();
    return c.json({ board: { id: b.id, prefix: b.prefix, name: b.name, slug: slugify(b.name) }, alias });
  })

  // 1.3.2: a card by its ref (PAY-12), within this workspace: the board by prefix (an old prefix too), then the
  // card with that number, or the card that used to have it (moved or renumbered) if its board is visible as well.
  // Web addresses never carry a uuid, so nothing else is accepted.
  .get("/workspaces/:id/resolve/card/:ref", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const db = c.get("deps").db;
    const hit = await findCard(db, m.workspaceId, await seenBoards(db, m), c.req.param("ref"));
    if (!hit) return notFound();
    return c.json({ card: { id: hit.id, ref: hit.ref, board: { id: hit.board.id, prefix: hit.board.prefix, name: hit.board.name, slug: slugify(hit.board.name) } } });
  })

  // 1.22.0 (SPEC §11m item 2): the preview of card ids in text, up to 30 at once. Each ref answers with only what the
  // preview shows when the card is on a board the viewer can see; anything else is card null, with the board's name and
  // colour only when the prefix is a board the viewer sees ("No card PAY-999 on Payments"), so nothing leaks.
  .post("/workspaces/:id/resolve/cards", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const v = await body(c, z.object({ refs: z.array(z.string().max(20)).max(30) }));
    const db = c.get("deps").db, vis = await seenBoards(db, m);
    const out = [];
    for (const ref of [...new Set(v.refs)]) {
      const hit = await findCard(db, m.workspaceId, vis, ref);
      const p = /^([A-Za-z0-9]{1,5})-/.exec(ref)?.[1]?.toUpperCase();
      const b = hit?.board ?? vis.find((x) => !x.archivedAt && x.prefix.toUpperCase() === p);
      out.push({ ref, board: b ? { name: b.name, color: boardKey(b.color) } : null, card: hit ? await cardPreview(db, m.workspaceId, hit) : null });
    }
    return c.json({ cards: out });
  })

  // a decision by its number (D-12), if the caller can see its board
  .get("/workspaces/:id/resolve/decision/:ref", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const r = c.req.param("ref"), num = /^D-(\d{1,9})$/i.exec(r);
    if (!num) return notFound(); // 1.3.2: web addresses never carry a uuid
    const db = c.get("deps").db;
    const [d] = await db.select({ id: decisions.id, number: decisions.number, boardId: decisions.boardId }).from(decisions)
      .where(and(eq(decisions.workspaceId, m.workspaceId), eq(decisions.kind, "card"), eq(decisions.number, Number(num[1]))));
    if (!d?.boardId) return notFound();
    const vis = (await Promise.all([false, true].map((a) => visibleBoards(db, m.workspaceId, { userId: m.user.id, role: m.role }, a)))).flat();
    if (!vis.some((b) => b.id === d.boardId)) return notFound();
    return c.json({ decision: { id: d.id, number: d.number, ref: d.number ? `D-${d.number}` : null } });
  })

  // an agent (and its chat) by slug or id; guests only find agents they already see in their list
  .get("/workspaces/:id/resolve/agent/:ref", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const r = c.req.param("ref").toLowerCase();
    const db = c.get("deps").db;
    const rows = await agentSlugRows(db, m.workspaceId);
    const slugs = uniqueSlugs(rows, "agent");
    const id = [...slugs].find(([, s]) => s === r)?.[0]; // 1.3.2: by slug only, never a uuid
    if (!id) return notFound();
    // a guest finds only the agents they already see in their list (agents on cards of their boards)
    if (m.role === "guest" && !(await listFor(c, m)).some((a) => a.id === id)) return notFound();
    return c.json({ agent: { id, slug: slugs.get(id) ?? id } });
  });
