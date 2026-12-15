// SPDX-License-Identifier: FSL-1.1-MIT
// Import from Trello (SPEC "Import from Trello"), owner and admins only. A JSON export upload or Connect Trello makes a
// draft (the parsed boards); start picks boards and people and queues it for the runner (src/server/imports/run.ts).
// Re-importing a Trello board that is already here answers 409 until the person asks for a copy.
import { jobEvent, shareTrelloToken } from "../job-events.ts";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { AppEnv, C } from "../http.ts";
import { audit, body, fail, limit } from "../http.ts";
import { boards, imports, users, workspaceMembers } from "../db/schema.ts";
import type { ImportBoardRow } from "../db/schema.ts";
import { can } from "../access.ts";
import { inviteDirect, membership } from "./workspaces.ts";
import { NotTrello, TrelloAuthError, authorizeUrl, parseBoard, summarise } from "../imports/trello.ts";
import type { TBoard } from "../imports/trello.ts";
import { tokens } from "../imports/run.ts";
import type { ImportOptions } from "../imports/run.ts";

const MAX_JSON = 40 * 1048576;

async function staff(c: C, workspaceId: string) {
  const m = await membership(c, workspaceId);
  if (!can(m.role, "inviteMembers", { newRole: "member" })) fail(403, "forbidden", "Only the owner and admins can import boards.");
  return m;
}

async function importFor(c: C, id: string) {
  if (!z.string().uuid().safeParse(id).success) return fail(404, "not_found", "No such import.");
  const [imp] = await c.get("deps").db.select().from(imports).where(eq(imports.id, id));
  if (!imp) return fail(404, "not_found", "No such import.");
  const m = await staff(c, imp.workspaceId).catch((e) => { if (e?.status === 403) fail(404, "not_found", "No such import."); throw e; });
  return { m, imp };
}

const trelloErr = (e: unknown): never => {
  if (e instanceof TrelloAuthError) return fail(400, "trello_auth", "Trello didn’t give access. Connect again and click Allow in Trello.");
  if (e instanceof NotTrello) return fail(400, "not_trello", "That file isn’t a Trello export.");
  return fail(503, "trello_down", "Trello didn’t answer. Try again in a moment.");
};

// boards already imported from these Trello boards (not deleted)
async function alreadyHere(c: C, ws: string, ids: string[]) {
  if (!ids.length) return [];
  return c.get("deps").db.select({ id: boards.id, name: boards.name, trelloId: boards.trelloId, createdAt: boards.createdAt, by: users.name }).from(boards).leftJoin(users, eq(users.id, boards.createdBy))
    .where(and(eq(boards.workspaceId, ws), inArray(boards.trelloId, ids), isNull(boards.deletedAt)));
}

// what the People step shows: Trello members with the person here they match (email, else the same name)
async function draftOut(c: C, imp: typeof imports.$inferSelect) {
  const d = c.get("deps"), payload = (imp.payload ?? []) as TBoard[];
  const people = await d.db.select({ id: users.id, name: users.name, email: users.email, initials: users.initials, avatarColor: users.avatarColor, role: workspaceMembers.role })
    .from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, imp.workspaceId));
  const here = people.filter((p) => p.role !== "guest");
  const seen = await alreadyHere(c, imp.workspaceId, payload.map((b) => b.id));
  const members = new Map<string, { id: string; name: string; username: string; email: string | null; boards: string[]; match: string | null }>();
  for (const b of payload) for (const m of b.members) {
    const x = members.get(m.id) ?? { ...m, boards: [], match: (m.email && here.find((p) => p.email === m.email)?.id) || here.find((p) => p.name.toLowerCase() === m.name.toLowerCase())?.id || null };
    x.boards.push(b.id);
    members.set(m.id, x);
  }
  return {
    ...importOut(imp),
    trelloBoards: payload.map((b) => ({ ...summarise(b), already: seen.filter((s) => s.trelloId === b.id).map((s) => ({ boardId: s.id, name: s.name, at: s.createdAt, by: s.by })) })),
    members: [...members.values()],
    people: here.map(({ role: _r, email: _e, ...p }) => p),
  };
}

// Recent imports: status Done / Importing / Stopped; a stopped one says how far it got ("stopped at 1 of 3 boards")
const importNote = (i: typeof imports.$inferSelect) => (i.status === "failed" ? `stopped at ${i.boards.filter((b) => b.status === "done").length} of ${i.boards.length} board${i.boards.length === 1 ? "" : "s"}` : null);
const importOut = (i: typeof imports.$inferSelect, by?: { name: string } | null) => ({
  id: i.id, source: i.source, status: i.status, note: importNote(i), boards: i.boards, counts: i.counts, skipped: i.skipped, error: i.error,
  invited: ((i.options as { invited?: string[] }).invited ?? []), by: by?.name ?? null, createdAt: i.createdAt, startedAt: i.startedAt, finishedAt: i.finishedAt,
});

async function newDraft(c: C, ws: string, userId: string, source: "json" | "trello", parsed: TBoard[]) {
  const [imp] = await c.get("deps").db.insert(imports).values({ workspaceId: ws, source, byUser: userId, status: "draft", payload: parsed, createdAt: c.get("deps").now() }).returning();
  if (!imp) throw new Error("import insert returned nothing");
  return imp;
}

const token = z.string().trim().regex(/^[A-Za-z0-9]{20,128}$/, "Connect Trello again.");

export const importRoutes = new Hono<AppEnv>()
  // Settings › Workspace › Import: whether Connect Trello is on, and recent imports
  .get("/workspaces/:id/imports", async (c) => {
    const m = await staff(c, c.req.param("id"));
    const d = c.get("deps");
    const rows = await d.db.select({ i: imports, by: users.name }).from(imports).leftJoin(users, eq(users.id, imports.byUser))
      .where(and(eq(imports.workspaceId, m.workspaceId), inArray(imports.status, ["queued", "running", "done", "failed"]))).orderBy(desc(imports.createdAt)).limit(10);
    return c.json({ trello: d.env.trelloApiKey && d.trello ? { authorizeUrl: authorizeUrl(d.env.trelloApiKey, d.env.appUrl) } : null, imports: rows.map((r) => importOut(r.i, r.by ? { name: r.by } : null)) });
  })

  // Upload a JSON export: one board per file
  .post("/workspaces/:id/imports/json", bodyLimit({ maxSize: MAX_JSON, onError: () => fail(413, "too_large", "That file is over 40 MB. Export a smaller board, or use Connect Trello.") }), async (c) => {
    const m = await staff(c, c.req.param("id"));
    await limit(c, `import:${m.user.id}`, 30, 3600e3);
    const v = await body(c, z.object({ data: z.unknown() }));
    let b: TBoard;
    try { b = parseBoard(v.data); } catch (e) { return trelloErr(e); }
    if (!b.cards.length) return fail(400, "empty_export", "This export has no cards.");
    const imp = await newDraft(c, m.workspaceId, m.user.id, "json", [b]);
    return c.json({ import: await draftOut(c, imp) }, 201);
  })

  // Connect Trello: the boards this token can read
  .post("/workspaces/:id/imports/trello/boards", async (c) => {
    const m = await staff(c, c.req.param("id"));
    const d = c.get("deps");
    if (!d.trello || !d.env.trelloApiKey) return fail(404, "trello_off", "Connect Trello isn’t set up on this server. Upload a JSON export instead.");
    await limit(c, `import:${m.user.id}`, 30, 3600e3);
    const v = await body(c, z.object({ token }));
    const list = await d.trello.boards(v.token).catch(trelloErr);
    // the "Already imported" chip: boards here that came from these Trello boards, with when and who
    const seen = await alreadyHere(c, m.workspaceId, list.map((b) => b.id));
    return c.json({ boards: list.map((b) => ({ ...b, already: seen.filter((s) => s.trelloId === b.id).map((s) => ({ boardId: s.id, name: s.name, at: s.createdAt, by: s.by })) })) });
  })

  // Connect Trello: read the picked boards into a draft
  .post("/workspaces/:id/imports/trello", async (c) => {
    const m = await staff(c, c.req.param("id"));
    const d = c.get("deps"), api = d.trello;
    if (!api || !d.env.trelloApiKey) return fail(404, "trello_off", "Connect Trello isn’t set up on this server. Upload a JSON export instead.");
    await limit(c, `import:${m.user.id}`, 30, 3600e3);
    const v = await body(c, z.object({ token, boardIds: z.array(z.string().regex(/^[0-9a-zA-Z]{8,32}$/)).min(1, "Pick at least one board.").max(50) }));
    const parsed: TBoard[] = [];
    for (const id of [...new Set(v.boardIds)]) parsed.push(parseBoard(await api.board(v.token, id).catch(trelloErr)));
    const imp = await newDraft(c, m.workspaceId, m.user.id, "trello", parsed);
    tokens.set(imp.id, v.token);
    await shareTrelloToken(d.db, imp.id, v.token); // the worker, or another replica, may run the import
    return c.json({ import: await draftOut(c, imp) }, 201);
  })

  .get("/imports/:iid", async (c) => {
    const { imp } = await importFor(c, c.req.param("iid"));
    // the dialog polls while it is open: an import that finishes with nobody watching sends import-finished
    if (imp.status === "queued" || imp.status === "running") await c.get("deps").db.update(imports).set({ watchedAt: c.get("deps").now() }).where(eq(imports.id, imp.id));
    return c.json({ import: imp.status === "draft" ? await draftOut(c, imp) : importOut(imp) });
  })

  // Import: the boards, archived cards or not, and who each Trello member is here
  .post("/imports/:iid/start", async (c) => {
    const { m, imp } = await importFor(c, c.req.param("iid"));
    const d = c.get("deps");
    if (imp.status !== "draft") return fail(409, "started", "This import already started.");
    const pick = z.discriminatedUnion("kind", [z.object({ kind: z.literal("user"), userId: z.string().uuid() }), z.object({ kind: z.literal("invite"), role: z.enum(["member", "guest"]), email: z.email("Enter their email.").max(320).optional() }), z.object({ kind: z.literal("none") })]);
    const v = await body(c, z.object({ boardIds: z.array(z.string().max(64)).min(1, "Pick at least one board.").max(50), includeArchived: z.boolean().default(false), people: z.record(z.string().max(64), pick).default({}), copy: z.boolean().default(false) }));
    const payload = (imp.payload ?? []) as TBoard[];
    const picked = payload.filter((b) => v.boardIds.includes(b.id));
    if (picked.length !== new Set(v.boardIds).size) return fail(400, "invalid", "Pick boards from this import.", "boardIds");
    const seen = await alreadyHere(c, imp.workspaceId, picked.map((b) => b.id));
    if (seen.length && !v.copy) return fail(409, "already_imported", seen.length === 1 ? `“${seen[0]!.name}” was already imported. Import it again as a copy?` : `${seen.length} of these boards were already imported. Import them again as copies?`, undefined, { boards: seen });
    // people: only non-guest members can own imported cards and comments
    const members = new Map(picked.flatMap((b) => b.members).map((x) => [x.id, x]));
    const ids = Object.values(v.people).flatMap((p) => (p.kind === "user" ? [p.userId] : []));
    const ok = ids.length ? new Set((await d.db.select({ u: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, imp.workspaceId), inArray(workspaceMembers.userId, ids), inArray(workspaceMembers.role, ["owner", "admin", "member"])))).map((r) => r.u)) : new Set<string>();
    const people: Record<string, string | null> = {}, guests: ImportOptions["guests"] = [], invited: string[] = [];
    for (const [mid, p] of Object.entries(v.people)) {
      const tm = members.get(mid);
      if (!tm) continue;
      if (p.kind === "user") { if (!ok.has(p.userId)) return fail(400, "invalid", `Pick someone in this workspace for ${tm.name}.`, `people.${mid}`); people[mid] = p.userId; }
      else if (p.kind === "invite") {
        // Trello shares some members' emails; for the others, "Invite by email…" gives one
        const email = (tm.email ?? p.email)?.trim().toLowerCase();
        if (!email) return fail(400, "invalid", `Trello didn’t share ${tm.name}’s email. Enter it to invite them.`, `people.${mid}`);
        if (p.role === "guest") guests.push({ memberId: mid, email });
        else if (await inviteDirect(d, { workspaceId: imp.workspaceId, email, role: "member", boardId: null, invitedBy: m.user.id, inviterName: m.user.name })) invited.push(tm.name);
        if (p.role === "guest") invited.push(tm.name);
      }
    }
    const rows: ImportBoardRow[] = picked.map((b) => ({ trelloId: b.id, name: b.name, color: b.color, status: "waiting", boardId: null, counts: null }));
    const options: ImportOptions & { invited: string[] } = { boardIds: picked.map((b) => b.id), includeArchived: v.includeArchived, people, guests, inviter: m.user.name, invited };
    const [u] = await d.db.update(imports).set({ status: "queued", boards: rows, options, payload: picked, watchedAt: d.now() }).where(and(eq(imports.id, imp.id), eq(imports.status, "draft"))).returning();
    if (!u) return fail(409, "started", "This import already started.");
    await audit(c, "import_started", { workspaceId: imp.workspaceId, target: `${imp.source}:${picked.length}` });
    await jobEvent(d.db, "import.requested", { id: imp.id, ws: imp.workspaceId });
    d.imports?.kick();
    return c.json({ import: importOut(u) }, 202);
  })

  // "The import stopped" › Try again: the boards that didn't come over
  .post("/imports/:iid/retry", async (c) => {
    const { imp } = await importFor(c, c.req.param("iid"));
    const d = c.get("deps");
    if (imp.status !== "failed" || !imp.payload) return fail(409, "not_failed", "Only an import that stopped can be tried again.");
    const rows = imp.boards.map((r) => (r.status === "done" ? r : { ...r, status: "waiting" as const }));
    const [u] = await d.db.update(imports).set({ status: "queued", boards: rows, error: null, finishedAt: null, watchedAt: d.now() }).where(and(eq(imports.id, imp.id), eq(imports.status, "failed"))).returning();
    if (!u) return fail(409, "not_failed", "Only an import that stopped can be tried again.");
    await jobEvent(d.db, "import.requested", { id: imp.id, ws: imp.workspaceId });
    d.imports?.kick();
    return c.json({ import: importOut(u) }, 202);
  });

