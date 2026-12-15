// SPDX-License-Identifier: FSL-1.1-MIT
// Short addresses (1.2.0): the web app turns /app/b/<PREFIX>/<slug>, /app/decisions/D-12 and
// /app/agents/<slug> (and /app/chat/<slug>) into ids here. Every lookup is scoped to one workspace the caller belongs
// to and answers 404 for anything they can't see, so an address never reveals that something exists.
import { Hono } from "hono";
import { and, eq, isNull } from "drizzle-orm";
import type { AppEnv } from "../http.ts";
import { fail } from "../http.ts";
import { boardPrefixAliases, cardAliases, cards, decisions } from "../db/schema.ts";
import { membership } from "./workspaces.ts";
import { visibleBoards } from "./boards.ts";
import { agentSlugRows, listFor } from "./agents.ts";
import { slugify, uniqueSlugs } from "../../shared/slug.ts";

const notFound = (): never => fail(404, "not_found", "Page not found.");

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
    const r = /^([A-Za-z0-9]{1,5})-(\d{1,9})$/.exec(c.req.param("ref"));
    if (!r) return notFound();
    const want = r[1]!.toUpperCase(), n = Number(r[2]);
    const db = c.get("deps").db, who = { userId: m.user.id, role: m.role };
    const vis = (await Promise.all([false, true].map((a) => visibleBoards(db, m.workspaceId, who, a)))).flat();
    let hits = vis.filter((b) => b.prefix.toUpperCase() === want);
    if (!hits.length) {
      const al = await db.select({ b: boardPrefixAliases.boardId }).from(boardPrefixAliases).where(and(eq(boardPrefixAliases.workspaceId, m.workspaceId), eq(boardPrefixAliases.prefix, want)));
      hits = vis.filter((b) => al.some((x) => x.b === b.id));
    }
    for (const b of hits) {
      const [k] = await db.select({ id: cards.id, number: cards.number, boardId: cards.boardId }).from(cards).where(and(eq(cards.workspaceId, m.workspaceId), eq(cards.boardId, b.id), eq(cards.number, n), isNull(cards.deletedAt)));
      const [al] = k ? [] : await db.select({ cardId: cardAliases.cardId }).from(cardAliases).where(and(eq(cardAliases.boardId, b.id), eq(cardAliases.number, n)));
      const [hit] = k ? [k] : al ? await db.select({ id: cards.id, number: cards.number, boardId: cards.boardId }).from(cards).where(and(eq(cards.id, al.cardId), eq(cards.workspaceId, m.workspaceId), isNull(cards.deletedAt))) : [];
      const hb = hit && vis.find((x) => x.id === hit.boardId);
      if (hit && hb) return c.json({ card: { id: hit.id, ref: `${hb.prefix}-${hit.number}`, board: { id: hb.id, prefix: hb.prefix, name: hb.name, slug: slugify(hb.name) } } });
    }
    return notFound();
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
