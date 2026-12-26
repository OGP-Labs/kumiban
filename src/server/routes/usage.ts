// SPDX-License-Identifier: FSL-1.1-MIT
// 1.24.0 (SPEC §6.2g): agent usage and estimated cost for people, by card, board or agent, and one card by session.
// Hosted Pro only: 404 while billing is off (the feature isn't there), 403 not_pro on Free. Guests see none; members
// their own agents'; owners and admins every agent's (src/server/usage.ts).
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, C } from "../http.ts";
import { fail } from "../http.ts";
import { membership } from "./workspaces.ts";
import { cardFor, visibleBoards } from "./boards.ts";
import { cardUsage, usageBy, usageOff } from "../usage.ts";
import type { Range, Viewer } from "../usage.ts";

const DAY = 86400e3;
export const RANGE_MAX_DAYS = 366, RANGE_DEFAULT_DAYS = 30;
const q = z.object({
  by: z.enum(["card", "board", "agent"]).default("card"),
  from: z.iso.date().optional(), to: z.iso.date().optional(),
  board: z.string().uuid().optional(),
});

async function gate(c: C, v: Viewer) {
  const off = await usageOff(c.get("deps"), v.workspaceId);
  if (off === "no_billing") fail(404, "not_found", "Page not found.");
  if (off === "free") fail(403, "not_pro", "Agent usage is part of Pro. Upgrade in Settings › Billing.");
  if (v.role === "guest") fail(403, "forbidden", "Guests can't see agent usage.");
}

// from and to are UTC dates; to is inclusive. Default: the last 30 days up to today.
function rangeOf(c: C, from?: string, to?: string): Range {
  const now = c.get("deps").now();
  const end = to ? new Date(Date.parse(to) + DAY) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + DAY);
  const start = from ? new Date(Date.parse(from)) : new Date(end.getTime() - RANGE_DEFAULT_DAYS * DAY);
  if (start.getTime() >= end.getTime()) fail(400, "invalid", "from must be on or before to.", "from");
  if (end.getTime() - start.getTime() > RANGE_MAX_DAYS * DAY) fail(400, "invalid", `Pick at most ${RANGE_MAX_DAYS} days.`, "from");
  return { from: start, to: end };
}

export const usageRoutes = new Hono<AppEnv>()
  .get("/workspaces/:id/usage", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const v: Viewer = { userId: m.user.id, role: m.role, workspaceId: m.workspaceId };
    await gate(c, v);
    const p = q.safeParse(c.req.query());
    if (!p.success) return fail(400, "invalid", "by is card, board or agent; from and to are dates (YYYY-MM-DD); board is a board id.");
    const range = rangeOf(c, p.data.from, p.data.to);
    const db = c.get("deps").db;
    const seen = p.data.by === "agent" ? [] : (await visibleBoards(db, v.workspaceId, { userId: v.userId, role: v.role })).map((b) => b.id);
    const rows = await usageBy(db, v, p.data.by, range, seen, p.data.board ? { boardId: p.data.board } : {});
    return c.json({ by: p.data.by, from: range.from.toISOString(), to: range.to.toISOString(), estimate: true, currency: "USD", rows });
  })
  .get("/cards/:id/usage", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    const v: Viewer = { userId: a.user.id, role: a.role, workspaceId: a.board.workspaceId };
    await gate(c, v);
    const out = await cardUsage(c.get("deps").db, v, a.card.id);
    return c.json({ card: { id: a.card.id, ref: `${a.board.prefix}-${a.card.number}`, title: a.card.title }, estimate: true, currency: "USD", ...out });
  });
