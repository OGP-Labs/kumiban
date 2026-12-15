// SPDX-License-Identifier: FSL-1.1-MIT
// Board menu › Move to another workspace (SPEC §11d item 7): what the dialog shows, the move, and its 7 s Undo.
// The server checks createBoard (§3.1) in both workspaces, and that the caller can see the board (§3.2).
import { Hono } from "hono";
import { z } from "zod";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { AppEnv } from "../http.ts";
import { audit, body, fail, limit } from "../http.ts";
import { cards, removals, workspaces } from "../db/schema.ts";
import { boardFor } from "./boards.ts";
import { MoveGone, canCreateIn, moveBoard, moveSummary } from "../workspace-move.ts";
import type { MoveData } from "../workspace-move.ts";
import { wake } from "../decisions.ts";
import { FREE_BOARDS, FREE_CARDS, overFreeCardLimit, overFreeLimit } from "../plan.ts";

const forbid = (msg: string): never => fail(403, "forbidden", msg);

export const boardMoveRoutes = new Hono<AppEnv>()
  // the dialog: what moves, what stays, and for each workspace it can go to the card-id prefix it would get
  .get("/boards/:id/workspace-move", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    const db = c.get("deps").db;
    if (!(await canCreateIn(db, a.user.id, a.board.workspaceId))) forbid("Only people who can create boards here can move one.");
    const [w] = await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, a.board.workspaceId));
    return c.json({ ...(await moveSummary(db, a.board, a.user.id)), workspace: { id: a.board.workspaceId, name: w?.name ?? "" }, you: a.user.name.trim().split(/\s+/)[0] ?? a.user.name });
  })

  .post("/boards/:id/move", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    const v = await body(c, z.object({ workspaceId: z.string().uuid() }));
    const d = c.get("deps");
    await limit(c, `boardmove:${a.user.id}`, 30, 3600e3);
    if (v.workspaceId === a.board.workspaceId) return fail(400, "invalid", "The board is already in that workspace.");
    if (!(await canCreateIn(d.db, a.user.id, a.board.workspaceId)) || !(await canCreateIn(d.db, a.user.id, v.workspaceId))) forbid("You need to be able to create boards in both workspaces to move a board.");
    // SPEC §6b scenario 11 and "Free card limit": moving a board into a Free workspace is blocked when it would go over
    // 3 boards or 100 cards, like creating one there (billing off: no limit; src/server/plan.ts). Undo isn't checked: it
    // puts the board back where it was.
    const tname = async () => (await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, v.workspaceId)))[0]?.name ?? "That workspace";
    if (await overFreeLimit(d, v.workspaceId)) return fail(409, "plan_limit", `${await tname()} is on the Free plan, which has ${FREE_BOARDS} boards. Upgrade to Pro, or archive a board there, then move this one.`);
    const [k] = await d.db.select({ n: sql<number>`count(*)::int` }).from(cards).where(and(eq(cards.boardId, a.board.id), isNull(cards.deletedAt)));
    const n = k?.n ?? 0;
    if (await overFreeCardLimit(d, v.workspaceId, n)) return fail(409, "plan_limit", `${await tname()} is on the Free plan, which has ${FREE_CARDS} cards. Moving ${a.board.name} (${n} card${n === 1 ? "" : "s"}) would go over. Upgrade to Pro, or delete cards there (archived ones count), then move this one.`);
    const from = a.board.workspaceId;
    const r = await moveBoard(d, a.board, v.workspaceId, { id: a.user.id, name: a.user.name });
    for (const k of r.wakes) wake(d, k);
    const [w] = await d.db.select({ id: workspaces.id, name: workspaces.name }).from(workspaces).where(eq(workspaces.id, v.workspaceId));
    await audit(c, "board_moved", { workspaceId: from, target: `${a.board.id}:${v.workspaceId}` });
    await audit(c, "board_moved", { workspaceId: v.workspaceId, target: `${a.board.id}:${from}` });
    return c.json({ board: { id: r.board.id, prefix: r.board.prefix, workspaceId: r.board.workspaceId }, workspace: w, undo: r.undo });
  })

  // Undo (within the window, by the person who moved it): back to the workspace it came from, with what the move changed
  .post("/boards/:id/move/undo", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    const v = await body(c, z.object({ undoId: z.string().uuid() }));
    const d = c.get("deps"), now = d.now();
    const [x] = await d.db.select().from(removals).where(and(eq(removals.id, v.undoId), eq(removals.workspaceId, a.board.workspaceId), eq(removals.subjectId, a.board.id), eq(removals.removedBy, a.user.id), gt(removals.undoUntil, now)));
    if (!x || x.data.kind !== "board_move") return fail(404, "not_found", "Nothing to undo.");
    const data = x.data as MoveData;
    if (!(await canCreateIn(d.db, a.user.id, a.board.workspaceId)) || !(await canCreateIn(d.db, a.user.id, data.from))) forbid("You need to be able to create boards in both workspaces to move a board.");
    try {
      const r = await moveBoard(d, a.board, data.from, { id: a.user.id, name: a.user.name }, { removalId: x.id, data });
      for (const k of r.wakes) wake(d, k);
      await audit(c, "board_moved", { workspaceId: data.from, target: `${a.board.id}:undo` });
      return c.json({ board: { id: r.board.id, prefix: r.board.prefix, workspaceId: r.board.workspaceId } });
    } catch (e) {
      if (e instanceof MoveGone) return fail(404, "not_found", "Nothing to undo.");
      throw e;
    }
  });
