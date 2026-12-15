// SPDX-License-Identifier: FSL-1.1-MIT
// Export workspace in the background (SPEC §7 Settings modal › Workspace): ask, see recent ones, open the emailed link.
import { jobEvent } from "../job-events.ts";
import { Hono } from "hono";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { AppEnv } from "../http.ts";
import { audit, fail, limit } from "../http.ts";
import { workspaceExports, workspaceMembers, workspaces } from "../db/schema.ts";
import { membership } from "./workspaces.ts";

const staffOnly = (role: string) => { if (role !== "owner" && role !== "admin") fail(403, "forbidden", "Only the Owner or an Admin can export the workspace."); };
const out = (x: typeof workspaceExports.$inferSelect, now: Date) => ({ id: x.id, status: x.status, size: x.size, createdAt: x.createdAt, finishedAt: x.finishedAt, expiresAt: x.expiresAt, available: x.status === "done" && !!x.fileKey && !!x.expiresAt && x.expiresAt > now });
const gone = "/app?settings=workspace&export=gone";

export const exportRoutes = new Hono<AppEnv>()
  // one pending export per person and workspace; asking again while one is pending returns it
  .post("/workspaces/:id/exports", async (c) => {
    const m = await membership(c, c.req.param("id"));
    staffOnly(m.role);
    const d = c.get("deps"), now = d.now();
    const [pending] = await d.db.select().from(workspaceExports).where(and(eq(workspaceExports.workspaceId, m.workspaceId), eq(workspaceExports.userId, m.user.id), inArray(workspaceExports.status, ["queued", "running"])));
    if (pending) return c.json({ export: out(pending, now) }, 202);
    await limit(c, `export:${m.user.id}`, 10, 3600e3);
    const [x] = await d.db.insert(workspaceExports).values({ workspaceId: m.workspaceId, userId: m.user.id, createdAt: now }).returning();
    await jobEvent(d.db, "export.requested", { id: x!.id, ws: m.workspaceId });
    await audit(c, "workspace_export_requested", { workspaceId: m.workspaceId, target: x!.id });
    return c.json({ export: out(x!, now) }, 202);
  })
  .get("/workspaces/:id/exports", async (c) => {
    const m = await membership(c, c.req.param("id"));
    staffOnly(m.role);
    const d = c.get("deps"), now = d.now();
    const rows = await d.db.select().from(workspaceExports).where(and(eq(workspaceExports.workspaceId, m.workspaceId), eq(workspaceExports.userId, m.user.id))).orderBy(desc(workspaceExports.createdAt)).limit(5);
    return c.json({ exports: rows.map((x) => out(x, now)) });
  })
  // the emailed link: only the person who asked, still owner/admin there, before it expires; a short-lived file URL
  .get("/exports/:id/download", async (c) => {
    const u = c.get("user");
    const id = c.req.param("id");
    if (!u) return c.redirect(`/signin?next=${encodeURIComponent(`/exports/${id}`)}`, 302);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return c.redirect(gone, 302);
    const d = c.get("deps"), now = d.now();
    const [x] = await d.db.select().from(workspaceExports).where(and(eq(workspaceExports.id, id), eq(workspaceExports.userId, u.id)));
    if (!x || x.status !== "done" || !x.fileKey || !x.expiresAt || x.expiresAt <= now) return c.redirect(gone, 302);
    const [m] = await d.db.select({ role: workspaceMembers.role, name: workspaces.name }).from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(and(eq(workspaceMembers.workspaceId, x.workspaceId), eq(workspaceMembers.userId, u.id)));
    if (!m || (m.role !== "owner" && m.role !== "admin")) return c.redirect(gone, 302);
    await audit(c, "workspace_exported", { workspaceId: x.workspaceId, target: x.id });
    const day = (x.finishedAt ?? now).toISOString().slice(0, 10);
    return c.redirect(await d.storage.downloadUrl(x.fileKey, { fileName: `kumiban-export-${day}.json`, mime: "application/json", expiresSec: 300 }), 302);
  });

// the address in the email: /exports/<id> (signs in first when needed, then downloads)
export const exportPages = new Hono<AppEnv>()
  .get("/exports/:id", (c) => c.redirect(`/api/exports/${encodeURIComponent(c.req.param("id"))}/download`, 302));
