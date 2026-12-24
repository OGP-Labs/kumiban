// SPDX-License-Identifier: FSL-1.1-MIT
// Decisions for people (SPEC §5): the inbox with views and per-person read state, the detail with its thread, answer,
// reassign, reopen, withdraw, archive; card and board summaries; in-app notifications. Every read and write goes
// through boardFor (canSee) and is scoped by workspace_id.
import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { keysForAll, siblings } from "../positions.ts";
import type { AppEnv, C } from "../http.ts";
import { body, fail, limit, requireUser } from "../http.ts";
import { agentSessions, agents, attachments, boards, cards, decisionMessages, decisionReads, decisionViews, decisions, notifications, workspaceMembers } from "../db/schema.ts";
import type { Role } from "../db/schema.ts";
import type { Decision, DecisionFilter } from "../decisions.ts";
import { decisionStats, decisionsOn, handlerOf, logDecision, names, readNotesFor, waitingOnPerson, optionLabel, peopleWhoSee, projectNames, readDecisionNotifications, threadOf, unblockItems, decisionKeys, sendWake, wakeDecision } from "../decisions.ts";
import { boardFor, cardFor, isUuid, orNotFound, visibleBoards } from "./boards.ts";
import type { Tx } from "./boards.ts";
import type { DB } from "../db/index.ts";
import { membership } from "./workspaces.ts";
import { recordUndo } from "../removals.ts";
import { UNPICKED_MS, agentsForBoard, agoText, handDecision, handRows, where } from "../pickup.ts";
import { listFor } from "./agents.ts";
import { wakeAgent } from "../chat.ts";
import { sessionNow } from "../sessions.ts";
import { can } from "../access.ts";
import { uniqueSlugs } from "../../shared/slug.ts";
import { publish } from "../events.ts";
import { fetchImage, imageUrlOf } from "../decision-images.ts";
import { prStatuses } from "../github-pr.ts";
import { attachmentOut, startUpload } from "./cards.ts";
import { answerDecision } from "../decision-answer.ts";
import { boardReadOnly } from "../billing.ts";

const notFound = (): never => fail(404, "not_found", "Decision not found.");
const forbid = (m: string): never => fail(403, "forbidden", m);

// the decision, if the caller can see its board (and its card isn't deleted)
async function decisionFor(c: C, id: string, o: { readOnlyOk?: boolean } = {}) {
  if (!isUuid(id)) return notFound();
  const db = c.get("deps").db;
  const [dec] = await db.select().from(decisions).where(eq(decisions.id, id));
  if (!dec) return notFound();
  // board proposals (no board) are only answered in the owner's chat (src/server/routes/proposals.ts)
  const a = await boardFor(c, dec.boardId ?? "", o).catch(orNotFound(notFound));
  if (a.board.workspaceId !== dec.workspaceId) return notFound();
  let card: typeof cards.$inferSelect | undefined;
  if (dec.cardId) { [card] = await db.select().from(cards).where(and(eq(cards.id, dec.cardId), eq(cards.workspaceId, dec.workspaceId))); if (!card || card.deletedAt) return notFound(); }
  return { dec, card: card ?? null, ...a };
}
type Access = Awaited<ReturnType<typeof decisionFor>>;

type Row = { dec: Decision; card: { id: string; number: number; title: string; archivedAt: Date | null } | null };
// list rows: everything the inbox needs to filter, count and show (no thread)
async function rowsOut(c: C, ws: string, userId: string, rows: Row[]) {
  const db = c.get("deps").db;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.dec.id);
  const [bs, reads, nm, proj] = await Promise.all([
    db.select({ id: boards.id, name: boards.name, prefix: boards.prefix, color: boards.color }).from(boards).where(and(eq(boards.workspaceId, ws), inArray(boards.id, [...new Set(rows.map((r) => r.dec.boardId).filter((x): x is string => !!x))]))),
    db.select({ d: decisionReads.decisionId }).from(decisionReads).where(and(eq(decisionReads.userId, userId), eq(decisionReads.workspaceId, ws), inArray(decisionReads.decisionId, ids))),
    names(db, ws, rows.flatMap((r) => [{ type: r.dec.fromType, id: r.dec.fromId }, { type: "user", id: r.dec.toId }, { type: r.dec.answeredByType ?? "user", id: r.dec.answeredById }])),
    projectNames(db, ws, rows.map((r) => r.dec.origin?.repo)),
  ]);
  // 1.6.0: owner_session_id says who handles a decision; "Handled in" is that session (handlerOf)
  const oids = [...new Set(rows.map((r) => r.dec.ownerSessionId).filter((x): x is string => !!x))];
  const owners = oids.length ? await db.select({ id: agentSessions.id, repo: agentSessions.repo, branch: agentSessions.branch, startedAt: agentSessions.startedAt }).from(agentSessions).where(and(eq(agentSessions.workspaceId, ws), inArray(agentSessions.id, oids))) : [];
  const read = new Set(reads.map((r) => r.d));
  return rows.map(({ dec, card }) => {
    const b = bs.find((x) => x.id === dec.boardId)!, from = nm.get(`${dec.fromType}:${dec.fromId}`), to = dec.toId ? nm.get(`user:${dec.toId}`) : null;
    return {
      id: dec.id, number: dec.number, title: dec.title, status: dec.status, archived: !!dec.archivedAt || !!card?.archivedAt, cardArchived: !!card?.archivedAt,
      board: b, card: card ? { id: card.id, ref: `${b.prefix}-${card.number}`, title: card.title } : null,
      from: { type: dec.fromType, id: dec.fromId, name: from?.name ?? (dec.fromType === "agent" ? "An agent" : "Someone"), initials: from?.initials ?? "?", avatarColor: from?.avatarColor ?? null, picture: from?.picture ?? null, paused: !!from?.paused, ownerId: from?.ownerId ?? null },
      to: dec.toId ? { id: dec.toId, name: to?.name ?? "Former member", initials: to?.initials ?? "?", avatarColor: to?.avatarColor ?? null } : null,
      answer: dec.status === "resolved" ? { option: dec.answerOption, label: optionLabel(dec), note: dec.answerNote, byType: dec.answeredByType, byId: dec.answeredById, by: nm.get(`${dec.answeredByType ?? "user"}:${dec.answeredById}`)?.name ?? null, at: dec.answeredAt?.toISOString() ?? null } : null,
      origin: dec.origin, handledBy: handlerOf(dec, owners.find((s) => s.id === dec.ownerSessionId)), project: proj(dec.origin?.repo),
      // picked up by an agent session, or answered and waiting for one (unpicked after 15 minutes)
      pickedUpAt: dec.pickedUpAt?.toISOString() ?? null,
      unpicked: dec.fromType === "agent" && dec.status === "resolved" && dec.answeredByType === "user" && !dec.pickedUpAt && !!dec.answeredAt && c.get("deps").now().getTime() - dec.answeredAt.getTime() >= UNPICKED_MS,
      unread: !read.has(dec.id), createdAt: dec.createdAt.toISOString(), reopenedAt: dec.reopenedAt?.toISOString() ?? null, lastActivityAt: dec.lastActivityAt.toISOString(),
    };
  });
}

async function detailOut(c: C, a: Access) {
  const d = c.get("deps"), db = d.db, dec = a.dec;
  const [[row], thread, files, people] = await Promise.all([
    rowsOut(c, dec.workspaceId, a.user.id, [{ dec, card: a.card }]),
    threadOf(db, dec),
    db.select().from(attachments).where(and(eq(attachments.decisionId, dec.id), eq(attachments.workspaceId, dec.workspaceId), eq(attachments.status, "ready"), isNull(attachments.deletedAt))),
    peopleWhoSee(db, a.board),
  ]);
  const nm = await names(db, dec.workspaceId, thread.map((m) => ({ type: m.authorType === "system" ? "agent" : m.authorType, id: m.authorId })));
  // an agent's comment names its owner ("Claude Code (Ana's)", prototype who().full)
  const owners = await names(db, dec.workspaceId, [...nm.values()].flatMap((w) => (w.ownerId ? [{ type: "user", id: w.ownerId }] : [])));
  // 1.4.0: files people attached to their Discussion comments (purpose "comment", claimed by a decision message)
  const own = files.filter((f) => f.purpose !== "comment"), onMsgs = files.filter((f) => f.purpose === "comment" && f.commentId);
  const msgFiles = await Promise.all(onMsgs.map((f) => attachmentOut(c, f)));
  const ownAgent = dec.fromType === "agent" && row!.from.ownerId === a.user.id;
  // v1.3.0: the session that owns it; once that session has ended, the unpicked alert offers Hand to another
  // session (the agent's owner or an admin; the chat route checks again)
  const [os] = dec.fromType === "agent" && dec.fromId && dec.ownerSessionId ? await db.select({ s: agentSessions, every: agents.listenEvery }).from(agentSessions).innerJoin(agents, eq(agents.id, agentSessions.agentId)).where(and(eq(agentSessions.id, dec.ownerSessionId), eq(agentSessions.workspaceId, dec.workspaceId), eq(agentSessions.agentId, dec.fromId))) : [];
  // 1.6.0: with the session's own interval (sessionNow), as everywhere else
  // 1.22.0: the agent's other open sessions, for Hand to another session while the asking one is still open
  const rest = os ? await db.select({ s: agentSessions }).from(agentSessions).where(and(eq(agentSessions.workspaceId, dec.workspaceId), eq(agentSessions.agentId, os.s.agentId), isNull(agentSessions.endedAt))) : [];
  const others = rest.filter((x) => x.s.id !== os!.s.id && sessionNow(x.s, d.now(), os!.every).status !== "ended").length;
  const readOnly = await boardReadOnly(d, a.board);
  const ownerSession = os ? { id: os.s.id, status: sessionNow(os.s, d.now(), os.every).status, canHand: can(a.role, "manageAgent", { isOwnAgent: ownAgent }), others } : null;
  return {
    ...row!, ownerSession, context: dec.context, blocks: dec.blocks, links: dec.links, pr: dec.pr ?? null, columns: dec.columns, options: dec.options,
    messages: thread.map((m) => {
      const w = nm.get(`${m.authorType === "system" ? "agent" : m.authorType}:${m.authorId}`);
      const owner = w?.ownerId ? owners.get(`user:${w.ownerId}`)?.name ?? null : null;
      return { id: m.id, kind: m.kind, authorType: m.authorType, authorId: m.authorId, name: m.kind === "system" ? "Kumiban" : w?.name ?? "Someone", owner, initials: w?.initials ?? "?", avatarColor: w?.avatarColor ?? null, body: m.body, createdAt: m.createdAt.toISOString(), files: msgFiles.filter((f) => f.commentId === m.id) };
    }),
    attachments: await Promise.all(own.map(async (f) => ({ id: f.id, fileName: f.fileName, mime: f.mime, size: f.size, url: await d.storage.downloadUrl(f.storageKey, { fileName: f.fileName, mime: f.mime, inline: f.mime.startsWith("image/"), expiresSec: 3600 }) }))),
    people: people.map((p) => ({ id: p.id, name: p.name, initials: p.initials, avatarColor: p.avatarColor, guest: p.role === "guest", title: p.title ?? null })), // title: for Pass to someone else
    // the Free plan's read-only boards: nobody answers there (POST /answer is 403 board_read_only through boardFor)
    can: { answer: dec.status === "open" && !row!.archived && dec.toId === a.user.id && !readOnly, reassign: dec.status === "open" && !row!.archived, withdraw: dec.status === "open" && (ownAgent || a.role === "owner" || a.role === "admin"), reopen: dec.status !== "open", archive: true },
  };
}

const markRead = async (c: C, dec: Decision, userId: string) => {
  const d = c.get("deps");
  await d.db.insert(decisionReads).values({ decisionId: dec.id, userId, workspaceId: dec.workspaceId, readAt: d.now() }).onConflictDoNothing();
  await readNotesFor(d.db, { workspaceId: dec.workspaceId, userId, decisionId: dec.id, now: d.now() });
};
const touch = (c: C, tx: DB | Tx, dec: Decision, set: Partial<Decision> = {}) => tx.update(decisions).set({ ...set, lastActivityAt: c.get("deps").now(), updatedAt: c.get("deps").now() }).where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, dec.workspaceId)));
const fresh = async (c: C, id: string) => detailOut(c, await decisionFor(c, id));

const DEFAULT_VIEWS = [
  { id: "for-me", name: "For me", status: "open", waitingOn: "me", agentId: null, boardId: null },
  { id: "all-open", name: "All open", status: "open", waitingOn: "any", agentId: null, boardId: null },
  { id: "resolved", name: "Resolved", status: "resolved", waitingOn: "any", agentId: null, boardId: null },
] as const;
type View = { id: string; name: string; status: "open" | "resolved" | "any" | "archived"; waitingOn: string; agentId: string | null; boardId: string | null };
const ARCHIVED_VIEW: View = { id: "archived", name: "Archived", status: "archived", waitingOn: "any", agentId: null, boardId: null };
const inboxQuery = z.object({
  view: z.string().max(60).optional(), status: z.enum(["open", "resolved", "any", "archived"]).optional(), waitingOn: z.union([z.enum(["me", "any"]), z.string().uuid()]).optional(),
  agentId: z.string().uuid().optional(), boardId: z.string().uuid().optional(), board: z.string().uuid().optional(), q: z.string().trim().max(100).optional().transform((x) => x || undefined),
  cursor: z.string().regex(/^\d{4}-\d\d-\d\dT[\d:.]+Z_[0-9a-f-]{36}$/, "That page link is out of date.").optional(), limit: z.coerce.number().int().min(1).max(200).default(100),
  sort: z.enum(["activity", "waiting"]).default("activity"), counts: z.enum(["1"]).optional(),
});
const viewSchema = z.object({ name: z.string().trim().max(60), status: z.enum(["open", "resolved", "any", "archived"]), waitingOn: z.union([z.enum(["me", "any"]), z.string().uuid()]), agentId: z.string().uuid().nullable(), boardId: z.string().uuid().nullable() });


// bell rows, newest first: `comment` notifications on the same decision (or else the same card) with the same read state
// become one row at the newest one's place; ids lists every notification in it (opening the row marks them all read)
export function groupComments<R extends { id: string; type: string; cardId: string | null; decisionId: string | null; readAt: Date | null }>(rows: R[]): { r: R; ids: string[] }[] {
  const out: { r: R; ids: string[] }[] = [];
  const at = new Map<string, { r: R; ids: string[] }>();
  for (const r of rows) {
    const key = r.type === "comment" && (r.decisionId || r.cardId) ? `${r.decisionId ? `d:${r.decisionId}` : `c:${r.cardId}`}:${r.readAt ? 1 : 0}` : null;
    const g = key ? at.get(key) : undefined;
    if (g) { g.ids.push(r.id); continue; }
    const row = { r, ids: [r.id] };
    out.push(row);
    if (key) at.set(key, row);
  }
  return out;
}

// the bell's Unread count (1.2.0: grouped comments count once, like groupComments), over the newest 1,000 unread rows
export async function unreadCount(db: DB, workspaceId: string, userId: string): Promise<{ n: number }> {
  const newest = db.select({ type: notifications.type, cardId: notifications.cardId, decisionId: notifications.decisionId }).from(notifications)
    .where(and(eq(notifications.workspaceId, workspaceId), eq(notifications.userId, userId), isNull(notifications.readAt))).orderBy(desc(notifications.createdAt)).limit(1000).as("u");
  const grouped = sql`${newest.type} = 'comment' and (${newest.decisionId} is not null or ${newest.cardId} is not null)`;
  const [r] = await db.select({ n: sql<number>`(count(*) filter (where not (${grouped})) + count(distinct case when ${newest.decisionId} is not null then 'd:' || ${newest.decisionId}::text else 'c:' || ${newest.cardId}::text end) filter (where ${grouped}))::int` }).from(newest);
  return { n: Number(r?.n ?? 0) };
}

// a question's bell row once it no longer waits (1.2.0): "is waiting on you" only while it is open
export function askText(text: string, status: string | undefined) {
  if (!status || status === "open") return text;
  const now = status === "resolved" ? " asked (answered): " : status === "withdrawn" ? " withdrew: " : status === "expired" ? " proposed (expired): " : " no longer needs an answer: ";
  return text.replace(/ (is waiting on you|proposes a new board): /, now);
}

export const decisionRoutes = new Hono<AppEnv>()
  // the inbox (SPEC §5.2): one page of the decisions you can see that match a view, filtered in SQL. `view` picks one of
  // your views (or "archived"); status, waitingOn, agentId and boardId set or override its fields; `board` is the page's
  // board filter and `q` its search. Newest activity first, paged by `cursor`; `sort=waiting` is Home's order (unread,
  // then longest waiting). `counts=1` adds each view's count (board filter, no search). With no filter, every decision.
  .get("/workspaces/:id/decisions", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const qp = inboxQuery.safeParse(c.req.query());
    if (!qp.success) return fail(400, "invalid", qp.error.issues[0]?.message || "Check the filter.", qp.error.issues[0]?.path.map(String).join(".") || undefined);
    const q = qp.data;
    const db = c.get("deps").db;
    const bs = await visibleBoards(db, m.workspaceId, { userId: m.user.id, role: m.role });
    const ids = bs.map((b) => b.id);
    const saved = await db.select().from(decisionViews).where(and(eq(decisionViews.workspaceId, m.workspaceId), eq(decisionViews.userId, m.user.id))).orderBy(sql`${decisionViews.position} collate "C", ${decisionViews.id}`);
    const views: View[] = saved.length ? saved.map((v) => ({ id: v.id, name: v.name, status: v.status, waitingOn: v.waitingOn, agentId: v.agentId, boardId: v.boardId })) : [...DEFAULT_VIEWS];
    const all = [...views, ARCHIVED_VIEW];
    const view = q.view ? all.find((v) => v.id === q.view) ?? views[0] ?? null : null;
    const boardsOf = (viewBoard: string | null) => { const want = [viewBoard, q.board].filter((x): x is string => !!x); return want.length ? (want.every((x) => x === want[0]) ? [want[0]!] : []) : undefined; };
    const filterOf = (v: Pick<View, "status" | "waitingOn" | "agentId" | "boardId"> | null, search?: string): DecisionFilter => ({ status: v?.status, waitingOn: v?.waitingOn, agentId: v?.agentId, boardIds: boardsOf(v?.boardId ?? null), q: search });
    const f = filterOf(view || q.status || q.waitingOn || q.agentId || q.boardId ? {
      status: q.status ?? view?.status ?? "any", waitingOn: q.waitingOn ?? view?.waitingOn ?? "any", agentId: q.agentId ?? view?.agentId ?? null, boardId: q.boardId ?? view?.boardId ?? null,
    } : null, q.q);
    if (!view && !q.status) delete f.status; // no view and no status: archived ones too
    const after = q.cursor ? { at: new Date(q.cursor.slice(0, q.cursor.lastIndexOf("_"))), id: q.cursor.slice(q.cursor.lastIndexOf("_") + 1) } : null;
    const [page, stats, counts] = await Promise.all([
      decisionsOn(db, m.workspaceId, ids, m.user.id, f, { limit: q.limit, sort: q.sort, after }),
      decisionStats(db, m.workspaceId, ids, m.user.id, f),
      q.counts ? Promise.all(all.map(async (v) => [v.id, (await decisionStats(db, m.workspaceId, ids, m.user.id, filterOf(v))).total] as const)).then(Object.fromEntries) : undefined,
    ]);
    const ags = await db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.workspaceId, m.workspaceId), isNull(agents.removedAt)));
    return c.json({
      decisions: await rowsOut(c, m.workspaceId, m.user.id, page.rows), next: page.next, ...stats, ...(counts ? { counts } : {}), view: view?.id ?? null, me: m.user.id,
      views, boards: bs.map((b) => ({ id: b.id, name: b.name, prefix: b.prefix, color: b.color })), agents: ags,
    });
  })
  // the sidebar badge and Home: open decisions waiting on you, and how many of those you haven't opened
  .get("/workspaces/:id/decisions/summary", async (c) => {
    const m = await membership(c, c.req.param("id"));
    return c.json(await waitingSummary(c.get("deps").db, m.workspaceId, m.user.id, m.role));
  })
  // the workspace switcher's dot (1.3.2, prototype "New decisions waiting on you in another workspace"): the same
  // count for every workspace the caller is in; only workspaces with something new are listed
  .get("/me/decisions/summary", async (c) => {
    const u = requireUser(c);
    const db = c.get("deps").db;
    const ms = await db.select({ workspaceId: workspaceMembers.workspaceId, role: workspaceMembers.role }).from(workspaceMembers).where(eq(workspaceMembers.userId, u.id));
    const out: { id: string; new: number }[] = [];
    for (const m of ms) { const s = await waitingSummary(db, m.workspaceId, u.id, m.role); if (s.new > 0) out.push({ id: m.workspaceId, new: s.new }); }
    return c.json({ workspaces: out });
  })
  // views (SPEC §5.2): Save in Manage views replaces the whole list; an empty list means the defaults
  .put("/workspaces/:id/decision-views", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const v = await body(c, z.object({ views: z.array(viewSchema).max(30) }));
    const d = c.get("deps");
    await d.db.transaction(async (tx) => {
      const ps = await keysForAll(tx, siblings.decisionViews(m.workspaceId, m.user.id), v.views.length); // two saves at once can't interleave
      await tx.delete(decisionViews).where(and(eq(decisionViews.workspaceId, m.workspaceId), eq(decisionViews.userId, m.user.id)));
      if (v.views.length) await tx.insert(decisionViews).values(v.views.map((x, i) => ({ workspaceId: m.workspaceId, userId: m.user.id, name: x.name || "Untitled view", status: x.status, waitingOn: x.waitingOn, agentId: x.agentId, boardId: x.boardId, position: ps[i] as string, createdAt: d.now() })));
    });
    return c.json({ ok: true });
  })

  .get("/decisions/:id", async (c) => c.json({ decision: await fresh(c, c.req.param("id")) }))
  // 1.3.2: the status of the decision's pull request (pr), for people who can see the decision
  .get("/decisions/:id/pr-status", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    await limit(c, `pr-status:${a.user.id}`, 600, 3600e3);
    return c.json(await prStatuses(c.get("deps"), a.dec.workspaceId, a.dec.pr ? [a.dec.pr] : []));
  })
  // an https image of the decision's context (SPEC §5.2a): fetched and re-encoded by the server, only URLs in its blocks
  .get("/decisions/:id/images/:block/:item", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    await limit(c, `dimg:${a.user.id}`, 600, 3600e3);
    const url = imageUrlOf(a.dec.blocks, Number(c.req.param("block")), Number(c.req.param("item")));
    const img = url ? await fetchImage(c.get("deps"), url) : null;
    if (!img) return c.json({ error: "not_found", message: "That image couldn't be loaded." }, 404);
    return c.body(img as Uint8Array<ArrayBuffer>, 200, { "content-type": "image/webp", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" });
  })
  // opening one marks it read for you only; Mark as unread removes that
  .post("/decisions/:id/read", async (c) => {
    const a = await decisionFor(c, c.req.param("id"), { readOnlyOk: true });
    const v = await body(c, z.object({ read: z.boolean() }));
    const db = c.get("deps").db;
    if (v.read) await markRead(c, a.dec, a.user.id);
    else await db.delete(decisionReads).where(and(eq(decisionReads.decisionId, a.dec.id), eq(decisionReads.userId, a.user.id)));
    return c.json({ ok: true });
  })
  // only the person it is routed to answers: an option, "other" with a note, or (no options) Mark as answered
  .post("/decisions/:id/answer", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    const v = await body(c, z.object({ option: z.string().max(10).optional(), note: z.string().trim().max(5000).optional() }));
    // 1.12.0: the same write the Slack option buttons use (src/server/decision-answer.ts)
    await answerDecision(c.get("deps"), a, v);
    return c.json({ decision: await fresh(c, a.dec.id) });
  })
  // the discussion: anyone who can see the board; the asking agent reads it with read_messages. Commenting never answers.
  .post("/decisions/:id/messages", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    await limit(c, `comment:${a.user.id}`, 300, 3600e3);
    const v = await body(c, z.object({ body: z.string().trim().max(10000).default(""), attachmentIds: z.array(z.string().uuid()).max(10).default([]) })
      .refine((x) => x.body || x.attachmentIds.length, { message: "Write a comment.", path: ["body"] }));
    const d = c.get("deps"), now = d.now(), dec = a.dec, ids = [...new Set(v.attachmentIds)];
    const actor = { type: "user" as const, id: a.user.id };
    // 1.4.0 (SPEC §6c): only files this person staged in this decision's comment box, uploaded and not yet on a comment
    const staged = ids.length ? await d.db.select({ id: attachments.id }).from(attachments).where(and(inArray(attachments.id, ids), eq(attachments.decisionId, dec.id), eq(attachments.workspaceId, dec.workspaceId), eq(attachments.purpose, "comment"), isNull(attachments.commentId), eq(attachments.status, "ready"), isNull(attachments.deletedAt), eq(attachments.uploaderType, "user"), eq(attachments.uploaderId, a.user.id))) : [];
    if (staged.length !== ids.length) return fail(400, "invalid", "A file isn't ready yet, or isn't yours to attach. Remove it and try again.", "attachmentIds");
    await d.db.transaction(async (tx) => {
      const [msg] = await tx.insert(decisionMessages).values({ workspaceId: dec.workspaceId, decisionId: dec.id, authorType: "user", authorId: a.user.id, body: v.body, createdAt: now }).returning({ id: decisionMessages.id });
      if (!msg) throw new Error("decision message insert returned nothing");
      if (ids.length) {
        const got = await tx.update(attachments).set({ commentId: msg.id }).where(and(inArray(attachments.id, ids), eq(attachments.workspaceId, dec.workspaceId), isNull(attachments.commentId))).returning({ id: attachments.id });
        if (got.length !== ids.length) throw new Error("a staged file was attached twice");
      }
      await touch(c, tx, dec);
      // the asking agent, @mentioned agents and people, and the person it waits on (src/server/events.ts "decision.commented")
      await publish(tx, { type: "decision.commented", ws: dec.workspaceId, actor, decisionId: dec.id, commentId: msg.id, now });
      await sendWake(tx, decisionKeys(dec));
    });
    wakeDecision(d, dec);
    return c.json({ decision: await fresh(c, dec.id) }, 201);
  })
  // 1.4.0: a file for the Discussion box (anyone who can comment); same size and type rules as card comments
  .post("/decisions/:id/attachments", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    return startUpload(c, a, "comment", null, a.dec.id);
  })
  // 1.4.0: delete your own Discussion comment (prototype delReply); its files go with it
  .delete("/decisions/:id/messages/:mid", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    const mid = c.req.param("mid"), d = c.get("deps"), now = d.now(), dec = a.dec;
    if (!isUuid(mid)) return notFound();
    const [m] = await d.db.select().from(decisionMessages).where(and(eq(decisionMessages.id, mid), eq(decisionMessages.decisionId, dec.id), eq(decisionMessages.workspaceId, dec.workspaceId), isNull(decisionMessages.deletedAt)));
    if (!m) return notFound();
    if (m.kind !== "comment" || m.authorType !== "user" || m.authorId !== a.user.id) return fail(403, "forbidden", "You can only delete your own comments.");
    await d.db.transaction(async (tx) => {
      await tx.update(decisionMessages).set({ deletedAt: now }).where(and(eq(decisionMessages.id, m.id), eq(decisionMessages.workspaceId, dec.workspaceId)));
      await tx.update(attachments).set({ deletedAt: now }).where(and(eq(attachments.commentId, m.id), eq(attachments.decisionId, dec.id), eq(attachments.workspaceId, dec.workspaceId), isNull(attachments.deletedAt)));
      await logDecision(tx, dec, { type: "user", id: a.user.id }, "decision_comment_deleted", { messageId: m.id }, now);
    });
    return c.json({ decision: await fresh(c, dec.id) });
  })
  // reassign: anyone who can see the board, to another person who can see it
  .patch("/decisions/:id", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    const v = await body(c, z.object({ toId: z.string().uuid() }));
    const d = c.get("deps"), now = d.now(), dec = a.dec;
    if (dec.status !== "open") return fail(409, "not_open", "Only open decisions can be reassigned.");
    const people = await peopleWhoSee(d.db, a.board);
    const to = people.find((p) => p.id === v.toId);
    if (!to) return fail(400, "invalid", "They can't see this board.", "toId");
    if (to.id !== dec.toId) {
      const actor = { type: "user" as const, id: a.user.id };
      await d.db.transaction(async (tx) => {
        await touch(c, tx, dec, { toId: to.id });
        await tx.delete(decisionReads).where(and(eq(decisionReads.decisionId, dec.id), eq(decisionReads.userId, to.id)));
        await logDecision(tx, dec, actor, "decision_reassigned", { toId: to.id }, now);
        await publish(tx, { type: "decision.reassigned", ws: dec.workspaceId, actor, decisionId: dec.id, now });
      });
    }
    return c.json({ decision: await fresh(c, dec.id) });
  })
  // reopen: back to open, routed to the person reopening
  .post("/decisions/:id/reopen", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    const d = c.get("deps"), now = d.now(), dec = a.dec;
    if (dec.status === "open") return fail(409, "already_open", "This decision is already open.");
    await d.db.transaction(async (tx) => {
      await touch(c, tx, dec, { status: "open", toId: a.user.id, reopenedAt: now, answerOption: null, answerNote: null, answeredByType: null, answeredById: null, answeredAt: null });
      await logDecision(tx, dec, { type: "user", id: a.user.id }, "decision_reopened", {}, now);
      await publish(tx, { type: "decision.reopened", ws: dec.workspaceId, actor: { type: "user", id: a.user.id }, decisionId: dec.id, now });
      await sendWake(tx, decisionKeys(dec));
    });
    wakeDecision(d, dec);
    return c.json({ decision: await fresh(c, dec.id) });
  })
  // withdraw on the asker's behalf: the agent's owner, or an admin
  .post("/decisions/:id/withdraw", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    const d = c.get("deps"), now = d.now(), dec = a.dec;
    const own = dec.fromType === "agent" ? (await d.db.select({ o: agents.ownerId }).from(agents).where(and(eq(agents.id, dec.fromId!), eq(agents.workspaceId, dec.workspaceId))))[0]?.o === a.user.id : dec.fromId === a.user.id;
    if (!own && a.role !== "owner" && a.role !== "admin") forbid("Only the agent's owner or an admin can withdraw this question.");
    if (dec.status !== "open") return fail(409, "not_open", "This decision isn't open.");
    // people see it withdrawn at once, with a 7 s Undo (src/server/removals.ts). The asking agent hears 'withdrawn'
    // (get_decision, ask_person's wait, read_messages) only once that window passes without Undo
    const undo = await d.db.transaction(async (tx) => {
      await touch(c, tx, dec, { status: "withdrawn" });
      await logDecision(tx, dec, { type: "user", id: a.user.id }, "decision_withdrawn", {}, now);
      const items = await unblockItems(tx, dec, now);
      const notes = await readDecisionNotifications(tx, dec, now);
      await sendWake(tx, decisionKeys(dec));
      return recordUndo(tx, dec.workspaceId, dec.id, a.user, { kind: "decision_withdrawn", items, notifications: notes }, now);
    });
    wakeDecision(d, dec);
    return c.json({ decision: await fresh(c, dec.id), undo });
  })
  // archive or restore (SPEC §5.6): an agent waiting on it gets status 'archived'
  .post("/decisions/:id/archive", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    const v = await body(c, z.object({ archived: z.boolean() }));
    const d = c.get("deps"), now = d.now(), dec = a.dec;
    if (v.archived !== !!dec.archivedAt) {
      await d.db.transaction(async (tx) => {
        await tx.update(decisions).set({ archivedAt: v.archived ? now : null, updatedAt: now }).where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, dec.workspaceId)));
        await logDecision(tx, dec, { type: "user", id: a.user.id }, v.archived ? "decision_archived" : "decision_restored", {}, now);
        await sendWake(tx, decisionKeys(dec));
      });
      wakeDecision(d, dec);
    }
    return c.json({ decision: await fresh(c, dec.id) });
  })

  // a card's decisions, open first (card detail "Decisions" section)
  .get("/cards/:id/decisions", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    const db = c.get("deps").db;
    const rows = await db.select().from(decisions).where(and(eq(decisions.cardId, a.card.id), eq(decisions.workspaceId, a.card.workspaceId), isNull(decisions.archivedAt))).orderBy(desc(decisions.createdAt)).limit(100);
    const out = await Promise.all(rows.map(async (dec) => detailOut(c, { dec, card: a.card, board: a.board, user: a.user, role: a.role, memberIds: a.memberIds })));
    return c.json({ decisions: out });
  })
  // open decisions on a board's cards, for the card-face chip: a click opens the decision (its number) and the tooltip
  // names it (its title), as the prototype's cardHTML b-dec button. boardFor checks the reader can see the board.
  .get("/boards/:id/decisions", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    const db = c.get("deps").db;
    const rows = await db.select({ id: decisions.id, number: decisions.number, title: decisions.title, cardId: decisions.cardId, toId: decisions.toId }).from(decisions)
      .where(and(eq(decisions.boardId, a.board.id), eq(decisions.workspaceId, a.board.workspaceId), eq(decisions.status, "open"), isNull(decisions.archivedAt))).limit(2000);
    return c.json({ decisions: rows });
  })

  /* ---------- hand a decision to another agent that can see its board ---------- */
  .get("/decisions/:id/hand-targets", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    const db = c.get("deps").db, now = c.get("deps").now();
    // only agents this person already sees in the workspace; those that can't see the board come back disabled (canSee)
    const sees = new Set((await agentsForBoard(db, a.board)).map((x) => x.id));
    const mine = (await listFor(c, { user: a.user, role: a.role, workspaceId: a.board.workspaceId })).filter((x) => x.id !== a.dec.fromId);
    const [cur] = a.dec.fromId ? await db.select({ lastSeenAt: agents.lastSeenAt, name: agents.name }).from(agents).where(and(eq(agents.id, a.dec.fromId), eq(agents.workspaceId, a.dec.workspaceId))) : [];
    return c.json({ agents: await handRows(db, a.board.workspaceId, mine, (id) => sees.has(id), now), board: { name: a.board.name }, current: cur ? { name: cur.name, lastSeen: agoText(cur.lastSeenAt, now) } : null });
  })
  .post("/decisions/:id/hand", async (c) => {
    const a = await decisionFor(c, c.req.param("id"));
    const v = await body(c, z.union([z.object({ agentId: z.string().uuid() }), z.object({ sessionId: z.string().uuid() })]));
    if (a.dec.fromType !== "agent" || a.dec.status === "withdrawn") return fail(409, "invalid", "Only an agent's open or answered question can be handed to another agent.");
    const d = c.get("deps"), now = d.now();
    // 1.22.0: Hand to another session: one question to another open session of the asking agent (its owner or an
    // admin, as for a whole session's hand-off); that session gets it as if it had asked, the first one is told
    if ("sessionId" in v) {
      const [ag] = await d.db.select().from(agents).where(and(eq(agents.id, a.dec.fromId!), eq(agents.workspaceId, a.dec.workspaceId)));
      if (!ag || !(await listFor(c, { user: a.user, role: a.role, workspaceId: a.board.workspaceId })).some((x) => x.id === ag.id)) return fail(404, "not_found", "Agent not found.");
      if (!can(a.role, "manageAgent", { isOwnAgent: ag.ownerId === a.user.id })) return forbid("Only the agent's owner or an admin can hand its sessions' work over.");
      const [to] = await d.db.select().from(agentSessions).where(and(eq(agentSessions.id, v.sessionId), eq(agentSessions.workspaceId, a.dec.workspaceId), eq(agentSessions.agentId, ag.id)));
      if (!to) return fail(404, "not_found", "Session not found.", "sessionId");
      if (to.id === a.dec.ownerSessionId) return fail(400, "invalid", "It is already with that session.", "sessionId");
      if (sessionNow(to, now, ag.listenEvery).status === "ended") return fail(409, "session_ended", "That session has ended. Pick an open one.");
      await d.db.transaction(async (tx) => {
        await handDecision(tx, a.dec, ag, `Handed to ${[ag.name, where(to)].filter(Boolean).join(" · ")} by ${a.user.name}`, now, to, a.user);
        await logDecision(tx, a.dec, { type: "user", id: a.user.id }, "decision_handed", { to: ag.id, from: a.dec.fromId, session: to.id }, now);
      });
      wakeAgent(d, ag.id);
      return c.json({ decision: await fresh(c, a.dec.id) });
    }
    // an agent the person sees in the workspace (listFor) and that sees the board (agentSees)
    if (!(await listFor(c, { user: a.user, role: a.role, workspaceId: a.board.workspaceId })).some((x) => x.id === v.agentId)) return fail(404, "not_found", "Agent not found.", "agentId");
    const to = (await agentsForBoard(d.db, a.board)).find((x) => x.id === v.agentId);
    if (!to) return fail(403, "forbidden", "That agent can't see this board.", "agentId");
    if (to.id === a.dec.fromId) return fail(400, "invalid", "It is already with that agent.", "agentId");
    await d.db.transaction(async (tx) => {
      await handDecision(tx, a.dec, to, `Handed to ${to.name} by ${a.user.name}`, now, null, a.user);
      await logDecision(tx, a.dec, { type: "user", id: a.user.id }, "decision_handed", { to: to.id, from: a.dec.fromId }, now);
    });
    // decision.handed (an agent event: push, callback, every replica's wake) is written above; this wakes this
    // process's own long-polls straight after the commit
    wakeAgent(d, to.id);
    return c.json({ decision: await fresh(c, a.dec.id) });
  })

  /* ---------- notifications (bell): newest 30 ---------- */
  .get("/workspaces/:id/notifications", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const db = c.get("deps").db;
    const unreadOnly = c.req.query("unread") === "1";
    const rows = await db.select().from(notifications).where(and(eq(notifications.workspaceId, m.workspaceId), eq(notifications.userId, m.user.id), unreadOnly ? isNull(notifications.readAt) : undefined)).orderBy(desc(notifications.createdAt)).limit(30);
    // the Unread count is the number of unread rows the bell shows: grouped comments count once (1.2.0)
    // 1.23.3: counted in the database (one row back, not up to 1,000), the same as groupComments over the newest 1,000
    // unread rows: a comment on a decision or a card counts once per decision or card, every other row once
    const u = await unreadCount(db, m.workspaceId, m.user.id);
    const nm = await names(db, m.workspaceId, rows.map((r) => ({ type: r.actorType, id: r.actorId })));
    // a board proposal's bell row opens the chat with that agent, not Decisions
    const decIds = rows.map((r) => r.decisionId).filter((x): x is string => !!x);
    const decs = decIds.length ? await db.select({ id: decisions.id, number: decisions.number, kind: decisions.kind, status: decisions.status }).from(decisions).where(and(eq(decisions.workspaceId, m.workspaceId), inArray(decisions.id, decIds))) : [];
    const props = new Set(decs.filter((x) => x.kind === "board" || x.kind === "memory").map((r) => r.id)); // board and memory proposals
    const statusOf = new Map(decs.map((x) => [x.id, x.status]));
    const numOf = new Map(decs.map((x) => [x.id, x.number]));
    const ks = rows.filter((r) => r.cardId).length ? await db.select({ id: cards.id, number: cards.number, prefix: boards.prefix, boardId: cards.boardId }).from(cards).innerJoin(boards, eq(boards.id, cards.boardId)).where(and(eq(cards.workspaceId, m.workspaceId), inArray(cards.id, rows.map((r) => r.cardId).filter((x): x is string => !!x)))) : [];
    // 1.12.0: a spending-limit row opens Manage agent, at the agent's short address
    const limitSlugs = rows.some((r) => r.type === "limit") ? uniqueSlugs(await db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.workspaceId, m.workspaceId), isNull(agents.removedAt))).orderBy(agents.createdAt, agents.id), "agent") : new Map<string, string>();
    return c.json({
      unread: u?.n ?? 0,
      notifications: groupComments(rows).map(({ r, ids }) => {
        const w = nm.get(`${r.actorType}:${r.actorId}`), k = ks.find((x) => x.id === r.cardId);
        // new comments on one card or decision you own are one row, like the comments email
        const text = ids.length > 1 ? `${ids.length} new comments on ${r.text.replace(/^.*? commented on /, "")}` : r.type === "ask" && r.decisionId ? askText(r.text, statusOf.get(r.decisionId)) : r.text;
        return { id: r.id, ids, count: ids.length, type: r.type, text, actor: { type: r.actorType, name: w?.name ?? "Kumiban", initials: w?.initials ?? "K", avatarColor: w?.avatarColor ?? null }, decisionId: r.decisionId, decisionNum: r.decisionId ? numOf.get(r.decisionId) ?? null : null, cardId: r.cardId, cardRef: k ? `${k.prefix}-${k.number}` : null, boardId: k?.boardId ?? null, agentId: r.agentId, ...(r.type === "limit" && r.agentId ? { agentSlug: limitSlugs.get(r.agentId) ?? null } : {}), ...(r.decisionId && props.has(r.decisionId) ? { proposal: true } : {}), read: !!r.readAt, createdAt: r.createdAt.toISOString() };
      }),
    });
  })
  .post("/workspaces/:id/notifications/read", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const v = await body(c, z.object({ ids: z.array(z.string().uuid()).max(100).optional() }));
    const d = c.get("deps");
    await d.db.update(notifications).set({ readAt: d.now() }).where(and(eq(notifications.workspaceId, m.workspaceId), eq(notifications.userId, m.user.id), isNull(notifications.readAt), v.ids ? inArray(notifications.id, v.ids.length ? v.ids : ["00000000-0000-0000-0000-000000000000"]) : undefined));
    return c.json({ ok: true });
  });

// open decisions waiting on the person in one workspace, on boards they can see (cards not archived or deleted), and
// how many of those they haven't read: the sidebar's Decisions badge and the workspace switcher's dot
export async function waitingSummary(db: DB, workspaceId: string, userId: string, role: Role): Promise<{ waiting: number; new: number }> {
  const bs = await visibleBoards(db, workspaceId, { userId, role });
  if (!bs.length) return { waiting: 0, new: 0 };
  const [r] = await db.select({ waiting: sql<number>`count(*)::int`, fresh: sql<number>`count(*) filter (where ${decisionReads.userId} is null)::int` }).from(decisions)
    .leftJoin(decisionReads, and(eq(decisionReads.decisionId, decisions.id), eq(decisionReads.userId, userId)))
    .where(and(eq(decisions.workspaceId, workspaceId), inArray(decisions.boardId, bs.map((b) => b.id)), eq(decisions.toId, userId), waitingOnPerson()));
  return { waiting: r?.waiting ?? 0, new: r?.fresh ?? 0 };
}
