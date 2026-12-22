// SPDX-License-Identifier: FSL-1.1-MIT
// Agents for people (SPEC §6.0–6.2, "Connecting agents by address", "Sessions, repositories and boards"): the Agents
// directory, connecting with a token, managing an agent (manageAgent: its owner, or an Owner/Admin), a card's agents,
// and who is working where. Nobody sees an agent's work on a board they can't see.
import { capOf, capOut } from "../agents/limit.ts";
import { mailAgentRemoved } from "../agents/mail.ts";
import { recordUndo, removeAgent } from "../removals.ts";
import { waitingOnPerson } from "../decisions.ts";
import { cardNotDone } from "../done.ts";
import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq, gt, gte, inArray, isNull, max, sql } from "drizzle-orm";
import type { AppEnv, C } from "../http.ts";
import { audit, body, fail, initialsOf, limit, pictureUrl } from "../http.ts";
import type { Role } from "../db/schema.ts";
import { LISTEN_EVERY, LISTEN_MODES } from "../db/schema.ts";
import { AGENT_EVENT_TYPES } from "../agent-inbox.ts";
import { publish } from "../events.ts";
import { emit } from "../live.ts";
import { checkUrl, failReason, hostOf, httpWebhooks, newSecret, sealSecret, sendTestNow, webhookOut } from "../webhooks.ts";
import { activityEvents, agentRequestStats, auditLog, agentSessions, agentTokens, agents, boards, webhookDeliveries, webhooks, decisions, cardAgents, cards, oauthTokens, sessionCards, users, workspaceMembers, workspaces } from "../db/schema.ts";
import { agentSees, can } from "../access.ts";
import { isStaff } from "../../shared/access.ts";
import { membership } from "./workspaces.ts";
import { cardFor, visibleBoards } from "./boards.ts";
import { LIVE_MS, newAgentToken, sessionState, sha256 } from "../agents/core.ts";
import { hasHello, sessionNow, shownSession, streamOpen } from "../sessions.ts";
import { agentOnline, agentPresence, agentTop } from "../../shared/session-status.ts";
import type { Agent } from "../agents/core.ts";
import { CLIENTS, clientLabel, slugs } from "../agents/oauth.ts";
import { removeFiles } from "../storage-deletions.ts";
import { uniqueSlugs } from "../../shared/slug.ts";
import { boardKey } from "../../shared/palette.ts";
import sharp from "sharp";
import crypto from "node:crypto";

// agent pictures (SPEC 7.2 "Agent pictures"): PNG/JPG/WebP/GIF up to 5 MB, centre-cropped to 128 x 128 and kept as WebP
export const PICTURE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
export const PICTURE_MAX = 5 * 1024 * 1024, PICTURE_PX = 128;

const forbid = (msg = "You don't have permission to do that."): never => fail(403, "forbidden", msg);
const notFound = (): never => fail(404, "not_found", "No such agent.");
const CLIENT_KEYS = ["rest", ...CLIENTS.map((c) => c[0])] as [string, ...string[]];
const perms = z.object({ create: z.boolean(), move: z.boolean(), edit: z.boolean(), post: z.boolean(), archive: z.boolean(), lists: z.boolean() }).partial();

// "Claude Code · Payments": the agent and the session's board (else its repository's name), as the prototype's sessLabel;
// stored in hold_released so the card and its activity can name the session after it has gone.
// The board is named only when it is the card's own board: anyone reading the card can see that one, not maybe others.
async function sessionLabelOf(db: C["var"]["deps"]["db"], ws: string, agentName: string | null, sessionId: string, cardBoardId: string) {
  const [s] = await db.select({ repo: agentSessions.repo, boardId: agentSessions.boardId, board: boards.name }).from(agentSessions).leftJoin(boards, and(eq(boards.id, agentSessions.boardId), eq(boards.workspaceId, ws))).where(and(eq(agentSessions.id, sessionId), eq(agentSessions.workspaceId, ws)));
  const where = (s?.boardId === cardBoardId ? s.board : null) ?? (s?.repo ? s.repo.split("/").pop() : null);
  return [agentName ?? "an agent", where].filter(Boolean).join(" · ");
}
type Viewer = { user: { id: string }; role: Role; workspaceId: string };
// the boards a person can see, with members, so agent work is shown only where they can see it
async function seen(c: C, v: Viewer) { return new Set((await visibleBoards(c.get("deps").db, v.workspaceId, { userId: v.user.id, role: v.role })).map((b) => b.id)); }

async function agentFor(c: C, id: string) {
  if (!z.string().uuid().safeParse(id).success) return notFound();
  const [a] = await c.get("deps").db.select().from(agents).where(and(eq(agents.id, id), isNull(agents.removedAt)));
  if (!a) return notFound();
  const m = await membership(c, a.workspaceId).catch(() => notFound());
  return { agent: a, ...m };
}
// the agent's callback URL is its owner's alone (an admin can pause, rotate or remove the agent, not redirect its events)
async function callbackOwner(c: C) {
  const a = await agentFor(c, c.req.param("id") ?? "");
  if (a.agent.ownerId !== a.user.id) forbid("Only the agent’s owner can set its callback URL.");
  return a;
}
async function listenOwner(c: C) {
  const a = await agentFor(c, c.req.param("id") ?? "");
  if (a.agent.ownerId !== a.user.id) forbid("Only the agent’s owner can change how it listens.");
  return a;
}
const listenOut = (a: Pick<Agent, "listenMode" | "listenEvery">) => ({ mode: a.listenMode, everyMinutes: a.listenEvery });
const manage = (v: Viewer, a: Agent) => { if (!can(v.role, "manageAgent", { isOwnAgent: a.ownerId === v.user.id })) forbid("Only its owner or an admin can change this agent."); };

// every agent in the workspace, oldest first: slugs are numbered on a clash in this order (1.2.0)
export const agentSlugRows = (db: C["var"]["deps"]["db"], ws: string) => db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.workspaceId, ws), isNull(agents.removedAt))).orderBy(agents.createdAt, agents.id);
export async function agentSlug(db: C["var"]["deps"]["db"], ws: string, id: string) { return uniqueSlugs(await agentSlugRows(db, ws), "agent").get(id) ?? id; }

// v1.3.0: when an agent's sign-in was revoked (reuse detection writes agent.signin_revoked) and it hasn't signed
// in again since: derived, no column. Ended = the newest revoke is later than its last call and every token it still
// has, and it holds no live refresh token (another sign-in of the same agent keeps it connected). last_seen_at keeps
// it cleared once the tokens of a later sign-in expire and are cleaned up. Scoped by workspace.
export async function signinEnded(db: C["var"]["deps"]["db"], ws: string, list: { id: string; lastSeenAt: Date | null }[], now: Date): Promise<Map<string, Date>> {
  const out = new Map<string, Date>(), ids = list.map((a) => a.id);
  if (!ids.length) return out;
  const [rev, newest, live] = await Promise.all([
    db.select({ agentId: auditLog.target, at: max(auditLog.createdAt) }).from(auditLog).where(and(eq(auditLog.workspaceId, ws), eq(auditLog.action, "agent.signin_revoked"), inArray(auditLog.target, ids))).groupBy(auditLog.target),
    db.select({ agentId: oauthTokens.agentId, at: max(oauthTokens.createdAt) }).from(oauthTokens).where(and(eq(oauthTokens.workspaceId, ws), inArray(oauthTokens.agentId, ids))).groupBy(oauthTokens.agentId),
    db.selectDistinct({ agentId: oauthTokens.agentId }).from(oauthTokens).where(and(eq(oauthTokens.workspaceId, ws), inArray(oauthTokens.agentId, ids), eq(oauthTokens.kind, "refresh"), isNull(oauthTokens.usedAt), gt(oauthTokens.expiresAt, now))),
  ]);
  const alive = new Set(live.map((r) => r.agentId));
  for (const r of rev) {
    if (!r.agentId || !r.at || alive.has(r.agentId)) continue;
    const after = (d: Date | null | undefined) => !!d && d.getTime() > r.at!.getTime();
    if (!after(newest.find((n) => n.agentId === r.agentId)?.at) && !after(list.find((a) => a.id === r.agentId)?.lastSeenAt)) out.set(r.agentId, r.at);
  }
  return out;
}

export async function agentsOut(c: C, v: Viewer, list: Agent[]) {
  const d = c.get("deps"), db = d.db, now = d.now();
  if (!list.length) return [];
  const ids = list.map((a) => a.id), vis = await seen(c, v);
  const [owners, toks, sess, everyone, asks] = await Promise.all([
    db.select({ id: users.id, name: users.name, initials: users.initials, avatarColor: users.avatarColor }).from(users).where(inArray(users.id, [...new Set(list.map((a) => a.ownerId))])),
    db.select({ agentId: agentTokens.agentId, last4: agentTokens.last4 }).from(agentTokens).where(and(inArray(agentTokens.agentId, ids), isNull(agentTokens.revokedAt))),
    db.select().from(agentSessions).where(and(inArray(agentSessions.agentId, ids), eq(agentSessions.workspaceId, v.workspaceId), gt(agentSessions.lastSeenAt, new Date(now.getTime() - 24 * 3600e3)))).orderBy(desc(agentSessions.lastSeenAt)),
    agentSlugRows(db, v.workspaceId),
    // its open questions, for "Waiting on a person" (prototype agentState); only ones this person may see count
    db.select({ agentId: decisions.fromId, boardId: decisions.boardId, toId: decisions.toId }).from(decisions).where(and(eq(decisions.workspaceId, v.workspaceId), eq(decisions.fromType, "agent"), inArray(decisions.fromId, ids), waitingOnPerson())),
  ]);
  const ended = await signinEnded(db, v.workspaceId, list.filter((a) => a.auth === "oauth"), now);
  // v1.3.0: each session's cards (session_cards), on boards this person can see, not done or archived
  const holds = sess.length ? await db.select({ sessionId: sessionCards.sessionId, cardId: cards.id, boardId: cards.boardId, number: cards.number, title: cards.title, prefix: boards.prefix, note: sessionCards.note, since: sessionCards.since }).from(sessionCards)
    .innerJoin(cards, eq(cards.id, sessionCards.cardId)).innerJoin(boards, eq(boards.id, cards.boardId))
    .where(and(eq(sessionCards.workspaceId, v.workspaceId), inArray(sessionCards.sessionId, sess.map((s) => s.id)), cardNotDone(), isNull(cards.archivedAt), isNull(cards.deletedAt))).orderBy(sessionCards.since) : [];
  const cardsOf = (sid: string) => holds.filter((h) => h.sessionId === sid && vis.has(h.boardId)).map((h) => ({ cardId: h.cardId, ref: `${h.prefix}-${h.number}`, title: h.title, boardId: h.boardId, note: h.note, since: h.since }));
  const slugOf = uniqueSlugs(everyone, "agent");
  const live = (s: typeof sess[number]) => sessionState(s, now) === "live";
  return list.map((a) => {
    const mine = a.ownerId === v.user.id, mgr = can(v.role, "manageAgent", { isOwnAgent: mine });
    // sessions that never said hello drop off after about an hour (list, count and presence agree)
    const ss = sess.filter((s) => s.agentId === a.id && (!s.boardId || vis.has(s.boardId)) && shownSession(s, now));
    // 1.5.3 (one source of truth): an agent works on the cards its open sessions hold (session_cards), with that
    // session's status, the same holds the card's "Being worked on by" and the chat's "Working on" read. Idle sessions
    // keep their cards until they end or let go; the UI shows the status next to the card.
    const sn = new Map(ss.map((s) => [s.id, sessionNow(s, now, a.listenEvery)]));
    const holding = ss.filter((s) => sn.get(s.id)!.status !== "ended").flatMap((s) => { const x = sn.get(s.id)!; return cardsOf(s.id).map((h) => ({ ...h, sessionId: s.id, status: x.status, clock: x.clock, since: h.since })); })
      .sort((x, y) => +y.since - +x.since).map(({ since: _since, ...h }) => h);
    const working = holding[0] ?? null;
    // 1.6.0: the agent's status, online and presence come from these sessions alone
    const st = ss.map((s) => ({ status: sn.get(s.id)!.status, live: sn.get(s.id)!.live, stream: streamOpen(s, now) }));
    return {
      id: a.id, slug: slugOf.get(a.id) ?? a.id, name: a.name, initials: a.initials, picture: pictureUrl(a), client: a.client, clientLabel: clientLabel(a.client), auth: a.auth, status: a.status, paused: a.paused,
      // capped by its spending limit: not online, whatever its stream says
      online: agentOnline(st) && !capOf(a, now), capped: capOut(capOf(a, now)),
      // 1.6.0: Live / Idle / Offline and the busiest status, from its sessions (src/shared/session-status.ts)
      presence: agentPresence(st, !!capOf(a, now)), top: agentTop(st),
      owner: owners.find((o) => o.id === a.ownerId) ?? null, mine, canManage: mgr,
      waiting: asks.some((q) => q.agentId === a.id && (q.boardId ? vis.has(q.boardId) : mine || q.toId === v.user.id)),
      perms: { create: a.permCreate, move: a.permMove, edit: a.permEdit, post: a.permPost, archive: a.permArchive, lists: a.permLists },
      boardScope: (a.boardScope ?? []).filter((b) => vis.has(b)), boardScopeAll: !a.boardScope?.length,
      instructions: mgr ? a.instructions : null, tokenLast4: mgr ? toks.find((t) => t.agentId === a.id)?.last4 ?? null : null,
      lastSeenAt: a.lastSeenAt, connectedAt: a.connectedAt, createdAt: a.createdAt, working, holding,
      // "Sign-in ended · <time> · Reconnect" until it signs in again
      signinEndedAt: ended.get(a.id) ?? null,
      // v1.3.0: Listening on any session, from listened_at on every replica; 1.3.3: checks = any open session
      // called read_messages within the agent's interval (+1 min), Working included: the one rule the chat dot follows
      listening: ss.some((s) => sn.get(s.id)!.status === "listening"),
      checks: ss.some((s) => sn.get(s.id)!.checks),
      // its owner's "Listen for messages", so "Not listening" can say why (Off, Ask, or not started yet)
      listen: listenOut(a),
      // live/state stay for the 1.2 UI until G2 switches to status (v1.3.0); working = cards (the session's holds)
      sessions: ss.slice(0, 12).map((s) => { const held = cardsOf(s.id), x = sn.get(s.id)!; return { id: s.id, hello: hasHello(s), working: held.map((h) => ({ cardId: h.cardId, ref: h.ref, title: h.title })), cards: held, repo: s.repo, branch: s.branch, task: s.task, cwd: mgr ? s.cwd : null, boardId: s.boardId, boardFrom: s.boardFrom, client: s.client, startedAt: s.startedAt, lastSeenAt: s.lastSeenAt, endedAt: s.endedAt, closedBy: s.closedBy, parentId: s.parentSessionId, live: x.live, state: x.state, status: x.status, hint: x.hint, checks: x.checks, clock: x.clock }; }),
    };
  });
}

// guests see only agents working on cards of boards they can see (SPEC §14: a guest sees only that board everywhere)
export async function listFor(c: C, v: Viewer) {
  const db = c.get("deps").db;
  const all = await db.select().from(agents).where(and(eq(agents.workspaceId, v.workspaceId), isNull(agents.removedAt))).orderBy(agents.name);
  if (v.role !== "guest") return all;
  const vis = [...(await seen(c, v))];
  if (!vis.length) return [];
  const on = await db.select({ a: cardAgents.agentId }).from(cardAgents).innerJoin(cards, eq(cards.id, cardAgents.cardId)).where(and(eq(cardAgents.workspaceId, v.workspaceId), inArray(cards.boardId, vis), isNull(cards.deletedAt)));
  const ids = new Set(on.map((r) => r.a));
  return all.filter((a) => ids.has(a.id));
}

async function newToken(c: C, a: Agent, by: string) {
  const d = c.get("deps"), now = d.now(), token = newAgentToken();
  await d.db.update(agentTokens).set({ revokedAt: now }).where(and(eq(agentTokens.agentId, a.id), eq(agentTokens.workspaceId, a.workspaceId), isNull(agentTokens.revokedAt)));
  await d.db.insert(agentTokens).values({ workspaceId: a.workspaceId, agentId: a.id, tokenHash: sha256(token), last4: token.slice(-4), createdBy: by, createdAt: now });
  return token;
}

// boards in a scope must be ones the agent's owner can see
async function checkScope(c: C, a: { workspaceId: string; ownerId: string }, scope: string[] | null) {
  if (!scope?.length) return null;
  const db = c.get("deps").db;
  const [m] = await db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, a.workspaceId), eq(workspaceMembers.userId, a.ownerId)));
  const ok = m ? new Set((await visibleBoards(db, a.workspaceId, { userId: a.ownerId, role: m.role })).map((b) => b.id)) : new Set<string>();
  if (!scope.every((b) => ok.has(b))) fail(400, "invalid", "Pick boards the agent's owner can see.", "boardScope");
  return [...new Set(scope)];
}

// Saving a scope from Manage agent: the web only gets the boards this person can see, so boards already in the scope
// that they can't see stay (if the agent's owner still sees them); they only add or remove boards they can see.
// null / [] means every board the owner can see, which already covers the hidden ones.
async function mergeScope(c: C, v: Viewer, current: string[] | null, sent: string[] | null, ownerId: string) {
  if (!sent?.length) return sent;
  const mine = await seen(c, v);
  const hidden = (current ?? []).filter((b) => !mine.has(b));
  let kept: string[] = [];
  if (hidden.length) {
    const db = c.get("deps").db;
    const [om] = await db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, v.workspaceId), eq(workspaceMembers.userId, ownerId)));
    const ownerSees = om ? new Set((await visibleBoards(db, v.workspaceId, { userId: ownerId, role: om.role })).map((b) => b.id)) : new Set<string>();
    kept = hidden.filter((b) => ownerSees.has(b));
  }
  const out = [...new Set([...sent.filter((b) => mine.has(b)), ...kept])];
  // never let a scope of unseen boards collapse to [] (= every board)
  if (!out.length) fail(400, "invalid", "Pick boards the agent's owner can see.", "boardScope");
  return out;
}

// a new owner for an agent: only workspace owners and admins choose one, and it must be a member (guests can't own agents)
async function newOwner(c: C, v: Viewer, userId: string) {
  if (!isStaff(v.role)) forbid("Only an owner or admin can choose who owns an agent.");
  const [m] = await c.get("deps").db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, v.workspaceId), eq(workspaceMembers.userId, userId)));
  if (!m || m.role === "guest") fail(400, "invalid", "Pick a member of this workspace. Guests can’t own agents.", "ownerId");
  return userId;
}

export const agentRoutes = new Hono<AppEnv>()
  .get("/workspaces/:id/agents", async (c) => {
    const m = await membership(c, c.req.param("id"));
    // 1.21.9: Kumiban's address comes with the list, so the address box paints with the table instead of pushing it down
    return c.json({ agents: await agentsOut(c, m, await listFor(c, m)), canConnect: can(m.role, "connectAgents"), address: `${c.get("deps").env.appUrl}/mcp`, now: c.get("deps").now() });
  })
  // the MCP address for the Copy box, with each of the person's workspaces' own address
  .get("/workspaces/:id/mcp-address", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const d = c.get("deps");
    const mine = await d.db.select({ id: workspaces.id, name: workspaces.name }).from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId)).where(eq(workspaceMembers.userId, m.user.id));
    const sl = slugs(mine);
    return c.json({ address: `${d.env.appUrl}/mcp`, workspaceAddress: `${d.env.appUrl}/mcp/${sl.get(m.workspaceId)}`, rest: `${d.env.appUrl}/api/v1`, appUrl: d.env.appUrl });
  })
  // "Use a token instead": a token agent, its token shown once
  .post("/workspaces/:id/agents", async (c) => {
    const m = await membership(c, c.req.param("id"));
    if (!can(m.role, "connectAgents")) forbid("Guests can't connect agents.");
    await limit(c, `agent-create:${m.user.id}`, 30, 3600e3);
    const v = await body(c, z.object({ name: z.string().trim().min(1, "Give the agent a name.").max(60), client: z.enum(CLIENT_KEYS).default("mcp_other"), boardScope: z.array(z.string().uuid()).max(100).nullable().optional(), perms: perms.optional(), instructions: z.string().max(4000).optional(), ownerId: z.string().uuid().optional() }));
    const d = c.get("deps"), now = d.now();
    const ownerId = v.ownerId && v.ownerId !== m.user.id ? await newOwner(c, m, v.ownerId) : m.user.id;
    const scope = await checkScope(c, { workspaceId: m.workspaceId, ownerId }, v.boardScope ?? null);
    const p = { create: true, move: true, edit: true, post: true, archive: false, lists: true, ...(v.perms ?? {}) };
    const [a] = await d.db.insert(agents).values({ workspaceId: m.workspaceId, ownerId, name: v.name, initials: initialsOf(v.name.replace(/·.*/, "") || v.name), client: v.client, auth: "token",
      permCreate: p.create, permMove: p.move, permEdit: p.edit, permPost: p.post, permArchive: p.archive, permLists: p.lists, instructions: v.instructions ?? "", boardScope: scope, createdAt: now, updatedAt: now }).returning();
    const token = await newToken(c, a!, m.user.id);
    await audit(c, "agent_token.created", { workspaceId: m.workspaceId, target: a!.id });
    const [out] = await agentsOut(c, m, [a!]);
    return c.json({ agent: out, token }, 201);
  })
  /* ---------- "Listen for messages" (SPEC §6.2 hello `listen`) ---------- */
  // Its owner only, like the callback URL: whether its sessions start a recurring inbox check by themselves
  // (automatic, the default), ask their user first (ask) or don't (off), and how often (2, 5, 10 or 30 minutes)
  .get("/agents/:id/listen", async (c) => {
    const a = await listenOwner(c);
    return c.json({ listen: listenOut(a.agent) });
  })
  .put("/agents/:id/listen", async (c) => {
    const a = await listenOwner(c);
    const v = await body(c, z.object({ mode: z.enum(LISTEN_MODES).optional(), everyMinutes: z.number().int().refine((n) => (LISTEN_EVERY as readonly number[]).includes(n), "Pick 2, 5, 10 or 30 minutes.").optional() }));
    const d = c.get("deps"), x = a.agent;
    const [r] = await d.db.update(agents).set({ ...(v.mode ? { listenMode: v.mode } : {}), ...(v.everyMinutes ? { listenEvery: v.everyMinutes } : {}), updatedAt: d.now() }).where(and(eq(agents.id, x.id), eq(agents.workspaceId, x.workspaceId))).returning();
    await audit(c, "agent.listen_updated", { workspaceId: x.workspaceId, target: x.id });
    await emit(d.db, { type: "agents", ws: x.workspaceId, agent: x.id });
    return c.json({ listen: listenOut(r!) });
  })
  /* ---------- the agent's callback URL (v1.3.0, SPEC §6.3 "Real-time delivery") ---------- */
  // Its owner only (not admins): the URL receives the agent's own events. Ids only, signed like a workspace webhook
  // (src/server/webhooks.ts: retries, backoff, switched off after 3 days of failed deliveries, public addresses only).
  // its owner gets the full box; other members (not guests) who can see the agent get the
  // URL and its state read-only, never the secret or its last 4; when it isn't set, nothing (callback null).
  // last: the latest delivery that was tried, with the endpoint's HTTP status ("200 OK", "502 from ci.example.com").
  .get("/agents/:id/callback", async (c) => {
    const a = await agentFor(c, c.req.param("id") ?? "");
    const own = a.agent.ownerId === a.user.id;
    if (!own && (a.role === "guest" || !(await listFor(c, a)).some((x) => x.id === a.agent.id))) return notFound();
    const d = c.get("deps");
    const [h] = await d.db.select().from(webhooks).where(and(eq(webhooks.agentId, a.agent.id), eq(webhooks.workspaceId, a.agent.workspaceId)));
    const [last] = h ? await d.db.select({ status: webhookDeliveries.status, at: webhookDeliveries.createdAt, code: webhookDeliveries.responseStatus, error: webhookDeliveries.error }).from(webhookDeliveries).where(and(eq(webhookDeliveries.webhookId, h.id), eq(webhookDeliveries.workspaceId, h.workspaceId), gt(webhookDeliveries.attempts, 0))).orderBy(desc(webhookDeliveries.createdAt)).limit(1) : [];
    const lastOut = last ? { at: last.at, ok: last.status === "ok", status: last.code, error: last.error, reason: last.status === "ok" ? null : failReason(h!.url, last.code, false, last.error) } : null;
    if (!own) return c.json({ callback: h ? { url: h.url, host: hostOf(h.url), active: h.active, disabledReason: h.disabledReason, last: lastOut } : null, readOnly: true, configured: !!d.env.webhookKey });
    return c.json({ callback: h ? { ...webhookOut(h, d.env.webhookKey), host: hostOf(h.url), last: lastOut } : null, events: AGENT_EVENT_TYPES, configured: !!d.env.webhookKey });
  })
  // set or change the URL; the first time, the signing secret comes back once
  .put("/agents/:id/callback", async (c) => {
    const a = await callbackOwner(c);
    const v = await body(c, z.object({ url: z.string().trim().min(1, "Enter the URL.").max(2000, "That URL is too long."), active: z.boolean().optional() }));
    const d = c.get("deps"), now = d.now(), x = a.agent;
    const bad = checkUrl(v.url, d.env.webhooksAllowPrivate);
    if (bad) fail(400, "invalid", bad, "url");
    const key = d.env.webhookKey ?? fail(503, "not_configured", "Callbacks aren’t set up on this server. Whoever runs it sets ENCRYPTION_KEY (see the self-hosting guide).");
    const [h] = await d.db.select().from(webhooks).where(and(eq(webhooks.agentId, x.id), eq(webhooks.workspaceId, x.workspaceId)));
    if (h) {
      const on = v.active === true && !h.active ? { active: true, failures: 0, failingSince: null, disabledAt: null, disabledReason: null } : v.active === false && h.active ? { active: false, disabledAt: now, disabledReason: "Turned off by a person." } : {};
      const [r] = await d.db.update(webhooks).set({ url: v.url, ...on, updatedAt: now }).where(and(eq(webhooks.id, h.id), eq(webhooks.workspaceId, x.workspaceId))).returning();
      await audit(c, "agent.callback_updated", { workspaceId: x.workspaceId, target: x.id });
      return c.json({ callback: webhookOut(r!, key) });
    }
    const secret = newSecret();
    const [r] = await d.db.insert(webhooks).values({ workspaceId: x.workspaceId, agentId: x.id, url: v.url, events: AGENT_EVENT_TYPES, secret: sealSecret(key, secret), createdBy: a.user.id, createdAt: now, updatedAt: now }).returning();
    await audit(c, "agent.callback_set", { workspaceId: x.workspaceId, target: x.id });
    return c.json({ callback: webhookOut(r!, key), secret }, 201);
  })
  .post("/agents/:id/callback/rotate", async (c) => {
    const a = await callbackOwner(c);
    const d = c.get("deps"), now = d.now(), x = a.agent;
    const key = d.env.webhookKey ?? fail(503, "not_configured", "Callbacks aren’t set up on this server.");
    const [h] = await d.db.select().from(webhooks).where(and(eq(webhooks.agentId, x.id), eq(webhooks.workspaceId, x.workspaceId)));
    if (!h) return notFound();
    const secret = newSecret();
    // like Roll secret on a workspace webhook: the old one keeps signing (a second v1=) for 24 hours
    await d.db.update(webhooks).set({ secret: sealSecret(key, secret), prevSecret: h.secret.startsWith("whsec_") ? sealSecret(key, h.secret) : h.secret, prevSecretUntil: new Date(now.getTime() + 24 * 3600e3), updatedAt: now }).where(and(eq(webhooks.id, h.id), eq(webhooks.workspaceId, x.workspaceId)));
    await audit(c, "agent.callback_rotated", { workspaceId: x.workspaceId, target: x.id });
    return c.json({ secret });
  })
  // Send test: one signed "webhook.test" delivery, tried once, now; the result comes back:
  // {ok: true, status, ms} or {ok: false, status, reason}. The endpoint gets 10 s to answer.
  .post("/agents/:id/callback/test", async (c) => {
    const a = await callbackOwner(c);
    const d = c.get("deps"), now = d.now(), x = a.agent;
    const [h] = await d.db.select().from(webhooks).where(and(eq(webhooks.agentId, x.id), eq(webhooks.workspaceId, x.workspaceId)));
    if (!h) return notFound();
    await limit(c, `webhook-test:${h.id}`, 10, 60e3);
    const sender = d.webhooks ?? httpWebhooks(d.fetchImpl, d.env.webhooksAllowPrivate, d.resolve);
    const r = await sendTestNow(d.db, sender, h, { event: "webhook.test", workspace_id: x.workspaceId, created_at: now.toISOString(), data: { agent_id: x.id, message: "This is a test event from Kumiban." } }, d.env.appUrl, now, d.env.webhookKey);
    return c.json({ test: r });
  })
  .delete("/agents/:id/callback", async (c) => {
    const a = await callbackOwner(c);
    const d = c.get("deps"), x = a.agent;
    const gone = await d.db.delete(webhooks).where(and(eq(webhooks.agentId, x.id), eq(webhooks.workspaceId, x.workspaceId))).returning({ id: webhooks.id });
    if (gone.length) await audit(c, "agent.callback_removed", { workspaceId: x.workspaceId, target: x.id });
    return c.json({ ok: true });
  })
  .get("/agents/:id", async (c) => {
    const a = await agentFor(c, c.req.param("id"));
    if (!(await listFor(c, a)).some((x) => x.id === a.agent.id)) return notFound();
    const vis = [...(await seen(c, a))], db = c.get("deps").db;
    const on = vis.length ? await db.select({ id: cards.id, number: cards.number, title: cards.title, boardId: cards.boardId, prefix: boards.prefix, done: cards.done }).from(cardAgents).innerJoin(cards, eq(cards.id, cardAgents.cardId)).innerJoin(boards, eq(boards.id, cards.boardId))
      .where(and(eq(cardAgents.agentId, a.agent.id), eq(cardAgents.workspaceId, a.workspaceId), inArray(cards.boardId, vis), isNull(cards.deletedAt), isNull(cards.archivedAt))).limit(200) : [];
    const [out] = await agentsOut(c, a, [a.agent]);
    // Manage › "Boards it can see" and "Sees N boards": boards its owner can see, never more than this person can
    const [om] = await db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, a.workspaceId), eq(workspaceMembers.userId, a.agent.ownerId)));
    const ownerBoards = om ? (await visibleBoards(db, a.workspaceId, { userId: a.agent.ownerId, role: om.role })).filter((b) => vis.includes(b.id)).map((b) => ({ id: b.id, name: b.name, color: boardKey(b.color) })) : []; // color: for the scope checklist
    const sees = ownerBoards.filter((b) => !a.agent.boardScope?.length || a.agent.boardScope.includes(b.id));
    // per-agent request metrics, for whoever can manage the agent: the last 7 days
    let metrics = null;
    if (can(a.role, "manageAgent", { isOwnAgent: a.agent.ownerId === a.user.id })) {
      const since = new Date(c.get("deps").now().getTime() - 6 * 86400e3).toISOString().slice(0, 10);
      const [r] = await db.select({ requests: sql<number>`coalesce(sum(${agentRequestStats.requests}), 0)::int`, errors: sql<number>`coalesce(sum(${agentRequestStats.errors}), 0)::int`, rateLimited: sql<number>`coalesce(sum(${agentRequestStats.rateLimited}), 0)::int`, totalMs: sql<number>`coalesce(sum(${agentRequestStats.totalMs}), 0)::bigint` })
        .from(agentRequestStats).where(and(eq(agentRequestStats.agentId, a.agent.id), eq(agentRequestStats.workspaceId, a.workspaceId), gte(agentRequestStats.day, since)));
      const n = Number(r?.requests ?? 0);
      // "Calls, last 7 days" chart: one bar per day, oldest first, today last; errors include refused calls
      const rows = await db.select({ day: agentRequestStats.day, requests: agentRequestStats.requests, errors: agentRequestStats.errors, rateLimited: agentRequestStats.rateLimited })
        .from(agentRequestStats).where(and(eq(agentRequestStats.agentId, a.agent.id), eq(agentRequestStats.workspaceId, a.workspaceId), gte(agentRequestStats.day, since)));
      const today = c.get("deps").now().getTime();
      const daily = Array.from({ length: 7 }, (_, i) => {
        const day = new Date(today - (6 - i) * 86400e3).toISOString().slice(0, 10), x = rows.find((y) => String(y.day) === day);
        return { day, calls: x?.requests ?? 0, errors: (x?.errors ?? 0) + (x?.rateLimited ?? 0) };
      });
      metrics = { days: 7, requests: n, errors: Number(r?.errors ?? 0), rateLimited: Number(r?.rateLimited ?? 0), avgMs: n ? Math.round(Number(r?.totalMs ?? 0) / n) : null, daily };
    }
    return c.json({ agent: out, now: c.get("deps").now(), metrics, ownerBoards, sees, cards: on.map((k) => ({ id: k.id, ref: `${k.prefix}-${k.number}`, title: k.title, boardId: k.boardId, done: k.done })) });
  })
  .patch("/agents/:id", async (c) => {
    const a = await agentFor(c, c.req.param("id"));
    manage(a, a.agent);
    const v = await body(c, z.object({ name: z.string().trim().min(1, "Give the agent a name.").max(60).optional(), perms: perms.optional(), instructions: z.string().max(4000, "Keep instructions under 4,000 characters.").optional(), boardScope: z.array(z.string().uuid()).max(100).nullable().optional(), paused: z.boolean().optional(), ownerId: z.string().uuid().optional() }));
    const d = c.get("deps"), now = d.now(), x = a.agent;
    const set: Partial<Agent> = { updatedAt: now };
    // SPEC §7 Manage agent › Owner: owners and admins hand the agent to another member; its board scope must suit them
    const owner = v.ownerId && v.ownerId !== x.ownerId ? await newOwner(c, a, v.ownerId) : x.ownerId;
    if (owner !== x.ownerId) set.ownerId = owner;
    if (v.name !== undefined) { set.name = v.name; set.initials = initialsOf(v.name.replace(/·.*/, "") || v.name); }
    if (v.perms) { const p = v.perms; if (p.create !== undefined) set.permCreate = p.create; if (p.move !== undefined) set.permMove = p.move; if (p.edit !== undefined) set.permEdit = p.edit; if (p.post !== undefined) set.permPost = p.post; if (p.archive !== undefined) set.permArchive = p.archive; if (p.lists !== undefined) set.permLists = p.lists; }
    if (v.instructions !== undefined) set.instructions = v.instructions;
    if (v.boardScope !== undefined || set.ownerId) set.boardScope = await checkScope(c, { workspaceId: x.workspaceId, ownerId: owner }, v.boardScope !== undefined ? await mergeScope(c, a, x.boardScope, v.boardScope, owner) : x.boardScope);
    if (v.paused !== undefined) set.paused = v.paused;
    const [r] = await d.db.update(agents).set(set).where(and(eq(agents.id, x.id), eq(agents.workspaceId, x.workspaceId))).returning();
    await audit(c, v.paused !== undefined ? (v.paused ? "agent.paused" : "agent.resumed") : "agent.updated", { workspaceId: x.workspaceId, target: x.id });
    if (set.ownerId) await audit(c, "agent.owner_changed", { workspaceId: x.workspaceId, target: x.id });
    const [out] = await agentsOut(c, a, [r!]);
    return c.json({ agent: out });
  })
  .put("/agents/:id/picture", async (c) => {
    const a = await agentFor(c, c.req.param("id"));
    manage(a, a.agent);
    const mime = (c.req.header("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!PICTURE_TYPES.has(mime)) fail(400, "invalid", "Use a PNG, JPG, WebP or GIF picture.", "picture");
    if (Number(c.req.header("content-length") ?? 0) > PICTURE_MAX) fail(413, "too_large", "Pictures can be up to 5 MB.", "picture");
    // read at most the limit, whatever Content-Length says (or doesn't)
    const chunks: Uint8Array[] = []; let n = 0;
    const reader = c.req.raw.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > PICTURE_MAX) { await reader.cancel().catch(() => {}); return fail(413, "too_large", "Pictures can be up to 5 MB.", "picture"); }
      chunks.push(value);
    }
    const raw = new Uint8Array(n); let off = 0;
    for (const ch of chunks) { raw.set(ch, off); off += ch.length; }
    if (!raw.length) fail(400, "invalid", "Choose a picture to upload.", "picture");
    if (raw.length > PICTURE_MAX) fail(413, "too_large", "Pictures can be up to 5 MB.", "picture");
    let out: Buffer | null = null;
    try { out = await sharp(raw, { limitInputPixels: 50e6, failOn: "error" }).rotate().resize(PICTURE_PX, PICTURE_PX, { fit: "cover", position: "centre" }).webp({ quality: 85 }).toBuffer(); } catch { out = null; }
    if (!out) return fail(400, "invalid", "That file isn't a picture Kumiban can read.", "picture");
    const d = c.get("deps"), x = a.agent;
    const key = `agents/${x.workspaceId}/${x.id}/${crypto.randomBytes(8).toString("hex")}.webp`;
    await d.storage.put(key, new Uint8Array(out), "image/webp");
    const [r] = await d.db.update(agents).set({ pictureKey: key, updatedAt: d.now() }).where(and(eq(agents.id, x.id), eq(agents.workspaceId, x.workspaceId))).returning();
    if (x.pictureKey) await removeFiles(d.db, d.storage, [x.pictureKey], d.now()); // retried by the job if the store fails
    await audit(c, "agent.picture_changed", { workspaceId: x.workspaceId, target: x.id });
    return c.json({ picture: pictureUrl(r!) });
  })
  .delete("/agents/:id/picture", async (c) => {
    const a = await agentFor(c, c.req.param("id"));
    manage(a, a.agent);
    const d = c.get("deps"), x = a.agent;
    // the file stays for the undo window (src/server/removals.ts); the job removes it once that has passed
    const undo = await d.db.transaction(async (tx) => {
      await tx.update(agents).set({ pictureKey: null, updatedAt: d.now() }).where(and(eq(agents.id, x.id), eq(agents.workspaceId, x.workspaceId)));
      return x.pictureKey ? recordUndo(tx, x.workspaceId, x.id, a.user, { kind: "agent_picture", key: x.pictureKey }, d.now()) : null;
    });
    await audit(c, "agent.picture_changed", { workspaceId: x.workspaceId, target: x.id });
    return c.json({ picture: null, undo });
  })
  // the picture itself, for anyone who can see the agent (guests: only agents on boards they can see)
  .get("/agents/:id/picture", async (c) => {
    const a = await agentFor(c, c.req.param("id"));
    if (a.role === "guest" && !(await listFor(c, a)).some((x) => x.id === a.agent.id)) return notFound();
    const bytes = a.agent.pictureKey ? await c.get("deps").storage.read(a.agent.pictureKey) : null;
    if (!bytes) return notFound();
    c.header("content-type", "image/webp");
    c.header("cache-control", "private, max-age=31536000, immutable");
    // a raster image the server made itself, shown inline; never sniffed, sandboxed if opened as a page
    c.header("content-disposition", 'inline; filename="agent.webp"');
    c.header("x-content-type-options", "nosniff");
    c.header("content-security-policy", "default-src 'none'; sandbox");
    return c.body(bytes as Uint8Array<ArrayBuffer>);
  })
  // a new token; the old one stops working at once (SPEC §14)
  .post("/agents/:id/rotate", async (c) => {
    const a = await agentFor(c, c.req.param("id"));
    manage(a, a.agent);
    if (a.agent.auth === "oauth") fail(400, "invalid", "This agent signed in through the browser. Disconnect it instead; there is no token to rotate.");
    const token = await newToken(c, a.agent, a.user.id);
    await audit(c, "agent_token.rotated", { workspaceId: a.workspaceId, target: a.agent.id });
    return c.json({ token, last4: token.slice(-4) });
  })
  // revoke the sign-in grant: every OAuth token of this agent; signing in again reconnects the same agent
  .post("/agents/:id/disconnect", async (c) => {
    const a = await agentFor(c, c.req.param("id"));
    manage(a, a.agent);
    const d = c.get("deps");
    const gone = await d.db.delete(oauthTokens).where(and(eq(oauthTokens.agentId, a.agent.id), eq(oauthTokens.workspaceId, a.workspaceId))).returning({ id: oauthTokens.id });
    await d.db.update(agentTokens).set({ revokedAt: d.now() }).where(and(eq(agentTokens.agentId, a.agent.id), eq(agentTokens.workspaceId, a.workspaceId), isNull(agentTokens.revokedAt)));
    await d.db.update(agents).set({ status: "pending", updatedAt: d.now() }).where(and(eq(agents.id, a.agent.id), eq(agents.workspaceId, a.workspaceId)));
    await audit(c, "agent_token.revoked", { workspaceId: a.workspaceId, target: a.agent.id });
    await mailAgentRemoved(d, a.agent, a.user);
    return c.json({ revoked: gone.length });
  })
  // remove: its tokens stop working and it comes off every card (comments and activity keep its id)
  .delete("/agents/:id", async (c) => {
    const a = await agentFor(c, c.req.param("id"));
    manage(a, a.agent);
    // tokens revoked and open questions withdrawn now; the row goes (and the owner is emailed) after the undo window
    const undo = await removeAgent(c.get("deps"), a.agent, a.user);
    await audit(c, "agent.removed", { workspaceId: a.workspaceId, target: a.agent.id });
    return c.json({ ok: true, undo });
  })

  // a card's agents: anyone who can edit the card; only agents that can see its board (SPEC §3.3)
  .put("/cards/:id/agents/:agentId", async (c) => {
    const k = await cardFor(c, c.req.param("id"));
    if (!can(k.role, "editCards")) forbid();
    const aid = c.req.param("agentId");
    if (!z.string().uuid().safeParse(aid).success) return notFound();
    const db = c.get("deps").db;
    const [a] = await db.select().from(agents).where(and(eq(agents.id, aid), eq(agents.workspaceId, k.card.workspaceId), isNull(agents.removedAt)));
    if (!a) return notFound();
    const [om] = await db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, a.workspaceId), eq(workspaceMembers.userId, a.ownerId)));
    if (!om || !agentSees({ visibility: k.board.visibility, memberIds: k.memberIds }, { userId: a.ownerId, role: om.role }, a.boardScope, k.board.id)) fail(400, "invalid", `${a.name} can't see this board, so it can't work on this card.`);
    await db.insert(cardAgents).values({ cardId: k.card.id, agentId: a.id, workspaceId: a.workspaceId, createdAt: c.get("deps").now() }).onConflictDoNothing();
    await c.get("deps").db.insert(activityEvents).values({ workspaceId: k.board.workspaceId, boardId: k.board.id, cardId: k.card.id, actorType: "user", actorId: k.user.id, type: "agent_added", payload: { agentId: a.id, name: a.name }, createdAt: c.get("deps").now() });
    await publish(db, { type: "activity", ws: k.card.workspaceId, actor: { type: "user", id: k.user.id }, boardId: k.board.id, cardId: k.card.id, payload: { activity: "agent_added", data: { agentId: a.id, name: a.name }, live: false }, now: c.get("deps").now() });
    return c.json({ ok: true });
  })
  .delete("/cards/:id/agents/:agentId", async (c) => {
    const k = await cardFor(c, c.req.param("id"));
    if (!can(k.role, "editCards")) forbid();
    const aid = c.req.param("agentId");
    if (!z.string().uuid().safeParse(aid).success) return notFound();
    const d = c.get("deps");
    const gone = await d.db.delete(cardAgents).where(and(eq(cardAgents.cardId, k.card.id), eq(cardAgents.agentId, aid), eq(cardAgents.workspaceId, k.card.workspaceId))).returning();
    // taken off the card, its session's hold on the card goes too (v1.3.0)
    const released = await d.db.delete(sessionCards).where(and(eq(sessionCards.cardId, k.card.id), eq(sessionCards.agentId, aid), eq(sessionCards.workspaceId, k.card.workspaceId))).returning({ s: sessionCards.sessionId });
    if (released.length) await emit(d.db, { type: "agents", ws: k.card.workspaceId, agent: aid });
    if (gone.length) await d.db.insert(activityEvents).values({ workspaceId: k.board.workspaceId, boardId: k.board.id, cardId: k.card.id, actorType: "user", actorId: k.user.id, type: "agent_removed", payload: { agentId: aid }, createdAt: d.now() });
    // the agent taken off, and the agents still on it (src/server/events.ts "card.agent_removed")
    if (gone.length) await publish(d.db, { type: "card.agent_removed", ws: k.card.workspaceId, actor: { type: "user", id: k.user.id }, cardId: k.card.id, payload: { agentId: aid }, now: d.now() });
    return c.json({ ok: true });
  })
  // Release (v1.3.0): a workspace owner or admin, or the card's owner, frees the card from the session holding it, so
  // another session or agent can set_working on it. The holder hears it (card.changed); audit and activity record who.
  .delete("/cards/:id/hold", async (c) => {
    const k = await cardFor(c, c.req.param("id"));
    if (k.role !== "owner" && k.role !== "admin" && k.card.ownerId !== k.user.id) fail(403, "forbidden", "Only the card's owner and workspace owners and admins can release a card.");
    const d = c.get("deps"), ws = k.card.workspaceId, now = d.now();
    const [h] = await d.db.delete(sessionCards).where(and(eq(sessionCards.cardId, k.card.id), eq(sessionCards.workspaceId, ws))).returning();
    if (!h) return c.json({ ok: true, released: false });
    const [a] = await d.db.select({ name: agents.name }).from(agents).where(and(eq(agents.id, h.agentId), eq(agents.workspaceId, ws)));
    const session = await sessionLabelOf(d.db, ws, a?.name ?? null, h.sessionId, k.board.id);
    await d.db.insert(activityEvents).values({ workspaceId: ws, boardId: k.board.id, cardId: k.card.id, actorType: "user", actorId: k.user.id, type: "hold_released", payload: { agentId: h.agentId, name: a?.name ?? null, sessionId: h.sessionId, session }, createdAt: now });
    await audit(c, "card_hold_released", { workspaceId: ws, target: k.card.id });
    await publish(d.db, { type: "card.released", ws, actor: { type: "user", id: k.user.id }, cardId: k.card.id, payload: { agentId: h.agentId, sessionId: h.sessionId }, now });
    await emit(d.db, { type: "agents", ws, agent: h.agentId });
    await emit(d.db, { type: "board", ws, board: k.board.id, card: k.card.id });
    // 1.23.0 (SPEC §11n item 8): Undo puts the hold back (POST /removals/:id/undo, src/server/removals.ts)
    const undo = await recordUndo(d.db, ws, k.card.id, k.user, { kind: "card_hold", sessionId: h.sessionId, agentId: h.agentId, note: h.note, since: h.since.toISOString() }, now);
    return c.json({ ok: true, released: true, undo });
  })
  // Release on a session row frees every card that session holds. Workspace owners and
  // admins only (a card's owner releases their card on the card). One activity per card; the session hears each.
  .delete("/agents/:id/sessions/:sid/holds", async (c) => {
    const a = await agentFor(c, c.req.param("id"));
    if (a.role !== "owner" && a.role !== "admin") fail(403, "forbidden", "Only workspace owners and admins can release a session’s cards.");
    const sid = c.req.param("sid");
    if (!z.string().uuid().safeParse(sid).success) return notFound();
    const d = c.get("deps"), ws = a.workspaceId, now = d.now(), x = a.agent;
    const gone = await d.db.delete(sessionCards).where(and(eq(sessionCards.sessionId, sid), eq(sessionCards.agentId, x.id), eq(sessionCards.workspaceId, ws))).returning({ cardId: sessionCards.cardId });
    if (!gone.length) return c.json({ ok: true, released: [] });
    const rows = await d.db.select({ id: cards.id, boardId: cards.boardId, number: cards.number, prefix: boards.prefix }).from(cards).innerJoin(boards, eq(boards.id, cards.boardId)).where(and(eq(cards.workspaceId, ws), inArray(cards.id, gone.map((g) => g.cardId))));
    const vis = await seen(c, a);
    for (const k of rows) {
      const session = await sessionLabelOf(d.db, ws, x.name, sid, k.boardId);
      await d.db.insert(activityEvents).values({ workspaceId: ws, boardId: k.boardId, cardId: k.id, actorType: "user", actorId: a.user.id, type: "hold_released", payload: { agentId: x.id, name: x.name, sessionId: sid, session }, createdAt: now });
      await audit(c, "card_hold_released", { workspaceId: ws, target: k.id });
      await publish(d.db, { type: "card.released", ws, actor: { type: "user", id: a.user.id }, cardId: k.id, payload: { agentId: x.id, sessionId: sid }, now });
      await emit(d.db, { type: "board", ws, board: k.boardId, card: k.id });
    }
    await emit(d.db, { type: "agents", ws, agent: x.id });
    // refs only for cards this person can see (the rest are released too, just not named)
    return c.json({ ok: true, released: rows.filter((k) => vis.has(k.boardId)).map((k) => ({ cardId: k.id, ref: `${k.prefix}-${k.number}` })) });
  })
  .get("/cards/:id/agents", async (c) => {
    const k = await cardFor(c, c.req.param("id"));
    const db = c.get("deps").db;
    const ws = k.card.workspaceId;
    const on = await db.select({ a: cardAgents.agentId }).from(cardAgents).where(and(eq(cardAgents.cardId, k.card.id), eq(cardAgents.workspaceId, ws)));
    const v = { user: k.user, role: k.role, workspaceId: ws };
    // agents on the card, plus any agent working on it right now (it shows even if it isn't on the card)
    const all = await db.select().from(agents).where(and(eq(agents.workspaceId, ws), isNull(agents.removedAt))).orderBy(agents.name);
    // v1.3.0: the session holding the card ("Being worked on by <agent · board> · ● Working · also PAY-9")
    const [hold] = await db.select({ sessionId: sessionCards.sessionId, agentId: sessionCards.agentId }).from(sessionCards).where(and(eq(sessionCards.cardId, k.card.id), eq(sessionCards.workspaceId, ws)));
    const out = await agentsOut(c, v, all.filter((a) => on.some((x) => x.a === a.id) || a.id === hold?.agentId));
    const ha = hold ? out.find((a) => a.id === hold.agentId) : undefined, hs = ha?.sessions.find((s) => s.id === hold!.sessionId);
    // "Free to pick up · released from <session> by <name> <when>" for 24 h, or until a
    // session takes the card (any hold, even one whose session has since gone quiet, ends it)
    const [rel] = hold ? [] : await db.select({ at: activityEvents.createdAt, payload: activityEvents.payload, byId: activityEvents.actorId, by: users.name }).from(activityEvents).leftJoin(users, eq(users.id, activityEvents.actorId))
      .where(and(eq(activityEvents.cardId, k.card.id), eq(activityEvents.workspaceId, ws), eq(activityEvents.type, "hold_released"), gt(activityEvents.createdAt, new Date(c.get("deps").now().getTime() - 24 * 3600e3)))).orderBy(desc(activityEvents.createdAt)).limit(1);
    const relP = (rel?.payload ?? {}) as { session?: unknown; name?: unknown };
    const released = rel ? { at: rel.at, by: rel.byId ? { id: rel.byId, name: rel.by ?? null } : null, session: typeof relP.session === "string" ? relP.session : typeof relP.name === "string" ? relP.name : null } : null;
    const holder = ha && hs && hs.status !== "ended" ? { agentId: ha.id, name: ha.name, sessionId: hs.id, status: hs.status, hint: hs.hint, clock: hs.clock, boardId: hs.boardId, repo: hs.repo, branch: hs.branch, also: hs.cards.filter((x) => x.cardId !== k.card.id).map((x) => x.ref) } : null;
    // who could be added: agents whose owner can see this board
    const owners = await db.select().from(workspaceMembers).where(eq(workspaceMembers.workspaceId, ws));
    const addable = all.filter((a) => { const om = owners.find((o) => o.userId === a.ownerId); return !!om && agentSees({ visibility: k.board.visibility, memberIds: k.memberIds }, { userId: a.ownerId, role: om.role }, a.boardScope, k.board.id); });
    // the "Add an agent" picker: every agent, grouped by whether it can see this board; guests get none
    const visibleIds = new Set(addable.map((a) => a.id));
    const pickOut = k.role === "guest" ? [] : await agentsOut(c, v, all);
    return c.json({
      board: { id: k.board.id, name: k.board.name }, now: c.get("deps").now(),
      canEdit: k.role !== "guest" && can(k.role, "editCards"),
      picker: pickOut.map((a) => ({ id: a.id, name: a.name, initials: a.initials, picture: a.picture, owner: a.owner?.name ?? null, online: a.online, presence: a.presence, lastSeenAt: a.lastSeenAt, canSee: visibleIds.has(a.id), on: on.some((x) => x.a === a.id) })),
      agents: out.filter((a) => on.some((x) => x.a === a.id)).map((a) => ({ id: a.id, name: a.name, initials: a.initials, picture: a.picture, clientLabel: a.clientLabel, online: a.online, presence: a.presence, working: a.holding.find((h) => h.cardId === k.card.id) ?? null })),
      working: out.flatMap((a) => a.holding.filter((h) => h.cardId === k.card.id).slice(0, 1).map((h) => ({ id: a.id, name: a.name, initials: a.initials, note: h.note, status: h.status, clock: h.clock }))),
      holder,
      released,
      canRelease: k.role === "owner" || k.role === "admin" || k.card.ownerId === k.user.id,
      addable: k.role === "guest" ? [] : addable.filter((a) => !on.some((x) => x.a === a.id)).map((a) => ({ id: a.id, name: a.name })),
    });
  })

  // who is working where: sessions seen in the last 24 h on boards this person can see (board header pill, Manage)
  .get("/workspaces/:id/presence", async (c) => {
    const m = await membership(c, c.req.param("id"));
    const d = c.get("deps"), now = d.now(), vis = await seen(c, m);
    const rows = await d.db.select({ s: agentSessions, name: agents.name, every: agents.listenEvery }).from(agentSessions).innerJoin(agents, eq(agents.id, agentSessions.agentId))
      .where(and(eq(agentSessions.workspaceId, m.workspaceId), gt(agentSessions.lastSeenAt, new Date(now.getTime() - 24 * 3600e3)))).orderBy(desc(agentSessions.lastSeenAt)).limit(200);
    const mine = await listFor(c, m);
    const visible = m.role === "guest" ? new Set(mine.map((a) => a.id)) : null;
    // "Working" badges on board cards: only on boards this person can see (agentsOut checks that)
    // 1.5.3: every card an open session holds, with that session's status (the one source agentsOut uses)
    const working = (await agentsOut(c, m, mine)).flatMap((a) => a.holding.map((h) => ({ agentId: a.id, name: a.name, initials: a.initials, cardId: h.cardId, boardId: h.boardId, note: h.note, status: h.status, clock: h.clock, sessionId: h.sessionId })));
    return c.json({ now, liveMs: LIVE_MS, working, sessions: rows.filter((r) => (!r.s.boardId || vis.has(r.s.boardId)) && (!visible || visible.has(r.s.agentId)) && (r.s.boardId || m.role !== "guest"))
      .map(({ s, name, every }) => { const x = sessionNow(s, now, every); return { id: s.id, agentId: s.agentId, agent: name, repo: s.repo, branch: s.branch, task: s.task, boardId: s.boardId, startedAt: s.startedAt, lastSeenAt: s.lastSeenAt, live: x.live, state: x.state, status: x.status, hint: x.hint, checks: x.checks, clock: x.clock }; }) });
  });

