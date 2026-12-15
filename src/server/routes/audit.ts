// SPDX-License-Identifier: FSL-1.1-MIT
// Settings › Audit log (owner and admins): security-relevant actions in this workspace, newest first, 50 a
// page, filtered by actor, category and period; Export CSV downloads the same filtered list. Entries about a board the
// viewer can't see (a private board they're not on) show no board details. IPs are kept only on sign-ins and agent
// connections, and cleared after 90 days (src/server/purge.ts).
import { Hono } from "hono";
import { and, desc, eq, gte, inArray, like, lt, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { C } from "../http.ts";
import type { AppEnv } from "../http.ts";
import { fail } from "../http.ts";
import { agents, auditLog, boardMembers, boards, users, workspaceMembers } from "../db/schema.ts";
import { canSee } from "../access.ts";
import { membership } from "./workspaces.ts";

const PAGE = 50, CSV_MAX = 10000;
// categories by action name (LIKE patterns)
export const AUDIT_CATEGORIES: Record<string, string[]> = {
  members: ["invite%", "role_changed", "member\\_%", "ownership_transferred", "removal_undone"],
  agents: ["agent%"],
  boards: ["board\\_%"],
  billing: ["billing%", "plan\\_%"],
  webhooks: ["webhook%"],
  security: ["sign%", "password%", "email_changed", "google\\_%", "account_deleted", "slack\\_%", "github\\_%", "trello\\_key%", "workspace_export%"],
};
const PERIOD_MS: Record<string, number> = { day: 86400e3, week: 7 * 86400e3, month: 30 * 86400e3, year: 365 * 86400e3 };
export const categoryOf = (action: string) => Object.entries(AUDIT_CATEGORIES).find(([, ps]) => ps.some((p) => new RegExp(`^${p.replaceAll("\\", "").replaceAll(".", "\\.").replaceAll("%", ".*")}$`).test(action)))?.[0] ?? "other";
function filters(c: C, now: Date): SQL[] {
  const q = (k: string) => c.req.query(k) ?? "";
  const out: SQL[] = [];
  const actor = q("actor"), cat = q("category"), period = q("period");
  if (actor && !["everyone", "people", "agents"].includes(actor)) fail(400, "invalid", "Unknown actor filter.", "actor");
  if (cat && cat !== "all" && !Object.hasOwn(AUDIT_CATEGORIES, cat)) fail(400, "invalid", "Unknown category.", "category");
  if (period && period !== "all" && !Object.hasOwn(PERIOD_MS, period)) fail(400, "invalid", "Unknown period.", "period");
  if (actor === "people") out.push(eq(auditLog.actorType, "user"));
  if (actor === "agents") out.push(or(eq(auditLog.actorType, "agent"), like(auditLog.action, "agent%")) as SQL);
  if (cat && cat !== "all") out.push(or(...(AUDIT_CATEGORIES[cat] as string[]).map((p) => like(auditLog.action, p))) as SQL);
  if (period && Object.hasOwn(PERIOD_MS, period)) out.push(gte(auditLog.createdAt, new Date(now.getTime() - (PERIOD_MS[period] as number))));
  return out;
}
const UUID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

async function load(c: C, size: number) {
    const m = await membership(c, c.req.param("id") ?? "");
    if (m.role !== "owner" && m.role !== "admin") fail(403, "forbidden", "Only the owner and admins can see the audit log.");
    const db = c.get("deps").db, ws = m.workspaceId;
    // the cursor is "<time>_<id>" of the last entry shown: entries at the same instant are told apart by id
    const [bt, bid] = (c.req.query("before") ?? "").split("_"), t = bt ? new Date(bt) : null;
    if (t && (Number.isNaN(t.getTime()) || !bid || !UUID.test(bid))) fail(400, "invalid", "That page link isn't valid.", "before");
    const rows = await db.select({ id: auditLog.id, action: auditLog.action, actorType: auditLog.actorType, actorId: auditLog.actorId, target: auditLog.target, ip: auditLog.ip, createdAt: auditLog.createdAt })
      .from(auditLog).where(and(eq(auditLog.workspaceId, ws), ...filters(c, c.get("deps").now()), t && bid ? or(lt(auditLog.createdAt, t), and(eq(auditLog.createdAt, t), lt(auditLog.id, bid))) : undefined)).orderBy(desc(auditLog.createdAt), desc(auditLog.id)).limit(size + 1);
    const page = rows.slice(0, size);
    const ids = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
    const firstIds = ids(page.map((r) => UUID.exec(r.target ?? "")?.[1]?.toLowerCase()));
    const [people, bs, ags] = await Promise.all([
      // names of people who are, or were, in this workspace: people still in it by join; others show as "Someone"
      db.select({ id: users.id, name: users.name }).from(users).innerJoin(workspaceMembers, and(eq(workspaceMembers.userId, users.id), eq(workspaceMembers.workspaceId, ws))).where(inArray(users.id, ids([...page.map((r) => r.actorId), ...firstIds]).concat(["00000000-0000-0000-0000-000000000000"]))),
      firstIds.length ? db.select({ id: boards.id, name: boards.name, visibility: boards.visibility }).from(boards).where(and(eq(boards.workspaceId, ws), inArray(boards.id, firstIds))) : Promise.resolve([]),
      firstIds.length ? db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.workspaceId, ws), inArray(agents.id, firstIds))) : Promise.resolve([]),
    ]);
    const mem = bs.length ? await db.select().from(boardMembers).where(inArray(boardMembers.boardId, bs.map((b) => b.id))) : [];
    const name = (id: string | null) => people.find((p) => p.id === id)?.name ?? null;
    const entries = page.map((r) => {
      const lead = UUID.exec(r.target ?? "")?.[1]?.toLowerCase();
      const b = lead ? bs.find((x) => x.id === lead) : undefined;
      // a board entry whose board is gone for good (purged) can't be checked, so it shows no details either
      const gone = !b && r.action.startsWith("board_");
      const hidden = gone || (!!b && !canSee({ visibility: b.visibility, memberIds: mem.filter((x) => x.boardId === b.id).map((x) => x.userId) }, { userId: m.user.id, role: m.role }));
      return {
        id: r.id, action: r.action, category: categoryOf(r.action), actorType: r.actorType, createdAt: r.createdAt, ip: r.ip,
        actor: r.actorType === "user" && r.actorId ? { id: r.actorId, name: name(r.actorId) ?? "Someone" } : null,
        // the target: a board, agent or person by name when it's one of this workspace's; never a private board's name
        board: hidden ? { id: null, name: null, hidden: true } : b ? { id: b.id, name: b.name, hidden: false } : null,
        agent: lead ? ags.find((x) => x.id === lead)?.name ?? null : null,
        person: lead ? name(lead) : null,
        target: hidden ? null : r.target,
      };
    });
    const last = page[page.length - 1];
    return { entries, next: rows.length > size && last ? `${last.createdAt.toISOString()}_${last.id}` : null };
}

// a spreadsheet must not run a cell as a formula
const cell = (v: unknown) => { let s = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export const auditRoutes = new Hono<AppEnv>()
  .get("/workspaces/:id/audit", async (c) => c.json(await load(c, PAGE)))
  // Export CSV: the filtered list (up to 10,000 rows), always a download, never rendered
  .get("/workspaces/:id/audit.csv", async (c) => {
    const { entries } = await load(c, CSV_MAX);
    const head = ["time", "actor", "actor_type", "action", "category", "board", "agent", "person", "target", "ip"];
    const lines = entries.map((e) => [e.createdAt.toISOString(), e.actor?.name ?? "Kumiban", e.actorType, e.action, e.category, e.board?.hidden ? "(private board)" : e.board?.name ?? "", e.agent ?? "", e.person ?? "", e.target ?? "", e.ip ?? ""].map(cell).join(","));
    return new Response([head.join(","), ...lines].join("\r\n") + "\r\n", { headers: {
      "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="kumiban-audit-${c.get("deps").now().toISOString().slice(0, 10)}.csv"`,
      "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cache-control": "no-store",
    } });
  });
