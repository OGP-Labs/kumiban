// SPDX-License-Identifier: FSL-1.1-MIT
// Settings › Slack (owners and admins; 1.12.0; docs/slack.md): connect the Kumiban Slack app to the workspace
// once, see which Slack workspace it posts to and who connected it, disconnect; pick public channels and map them to
// a board (or every shared board) and events. Every change writes an audit row with the actor, as webhooks do. Off
// unless the server has the Slack app variables. Posting: src/server/slack-channels.ts and src/server/slack-posts.ts.
// A person's own Slack DMs (Settings › Notifications) are separate: src/server/routes/notifications.ts.
import { Hono } from "hono";
import { z } from "zod";
import { and, asc, count, eq, isNull } from "drizzle-orm";
import type { AppEnv, C } from "../http.ts";
import { audit, body, fail, limit } from "../http.ts";
import { boards, slackChannels, slackInstallations, slackLinks, slackWorkspaces, users, workspaceMembers, workspaces } from "../db/schema.ts";
import type { SlackEvent } from "../db/schema.ts";
import { isUniqueViolation } from "../db/errors.ts";
import { SlackError, WORKSPACE_SCOPES, open, seal } from "../notify/slack.ts";
import { MAX_CHANNELS, SLACK_EVENTS, cachedChannels, forgetChannels, signSlackState } from "../slack-channels.ts";
import type { SlackState } from "../slack-channels.ts";
import { safeError } from "../observe.ts";
import { membership } from "./workspaces.ts";

async function staff(c: C) {
  const m = await membership(c, c.req.param("id") ?? "");
  if (m.role !== "owner" && m.role !== "admin") fail(403, "forbidden", "Only the owner and admins can manage Slack.");
  return m;
}
const configured = (c: C) => { const d = c.get("deps"); return d.env.slack && d.slack ? { env: d.env.slack, api: d.slack } : null; };
const off = (): never => fail(404, "slack_off", "Slack isn't set up on this server.");
async function connectionOf(c: C, ws: string) {
  const [r] = await c.get("deps").db.select({ id: slackWorkspaces.id, installationId: slackWorkspaces.installationId, connectedBy: slackWorkspaces.connectedBy, at: slackWorkspaces.updatedAt, team: slackInstallations.teamName, enc: slackInstallations.botTokenEnc })
    .from(slackWorkspaces).innerJoin(slackInstallations, eq(slackInstallations.id, slackWorkspaces.installationId)).where(eq(slackWorkspaces.workspaceId, ws));
  return r ?? null;
}
const notConnected = (): never => fail(409, "slack_not_connected", "Connect Slack first.");
const token = (c: C, enc: string) => { const g = configured(c) ?? off(); try { return open(g.env.tokenKey, enc); } catch { return fail(503, "slack_failed", "The Slack token can’t be read on this server. Connect Slack again."); } };
// shared boards that aren't deleted: private boards never post (docs/slack.md)
async function sharedBoards(c: C, ws: string) {
  return c.get("deps").db.select({ id: boards.id, name: boards.name, prefix: boards.prefix }).from(boards).where(and(eq(boards.workspaceId, ws), eq(boards.visibility, "workspace"), isNull(boards.deletedAt), isNull(boards.archivedAt))).orderBy(asc(boards.name));
}
async function mappingOf(c: C, ws: string) {
  const mid = c.req.param("map") ?? "";
  if (!z.string().uuid().safeParse(mid).success) return fail(404, "not_found", "No such channel.");
  const [m] = await c.get("deps").db.select().from(slackChannels).where(and(eq(slackChannels.id, mid), eq(slackChannels.workspaceId, ws)));
  return m ?? fail(404, "not_found", "No such channel.");
}
const mappingOut = (m: typeof slackChannels.$inferSelect, names: Map<string, string>) => ({ id: m.id, boardId: m.boardId, board: m.boardId ? names.get(m.boardId) ?? null : null, channelId: m.channelId, channelName: m.channelName, events: m.events, brokenAt: m.brokenAt, brokenReason: m.brokenReason, createdAt: m.createdAt });

const events = z.array(z.enum(SLACK_EVENTS as [SlackEvent, ...SlackEvent[]])).min(1, "Pick at least one event.").max(SLACK_EVENTS.length).transform((xs) => [...new Set(xs)]);
const channelId = z.string().trim().regex(/^[CG][A-Z0-9]{2,30}$/, "Pick a channel from the list.");
const boardId = z.string().uuid("Pick a board.").nullable();

// the board must be one of this workspace's shared boards; the channel one Slack lists as public and not archived.
// Returns the channel's name as Slack has it now.
async function checked(c: C, ws: string, enc: string, v: { boardId?: string | null; channelId?: string }) {
  if (v.boardId) {
    const [b] = await c.get("deps").db.select({ visibility: boards.visibility, deletedAt: boards.deletedAt }).from(boards).where(and(eq(boards.id, v.boardId), eq(boards.workspaceId, ws)));
    if (!b || b.deletedAt) fail(400, "invalid", "Pick a board.", "boardId");
    if (b!.visibility === "private") fail(400, "invalid", "Private boards don’t post to Slack. Pick a shared board.", "boardId");
  }
  if (v.channelId === undefined) return null;
  const g = configured(c) ?? off();
  try {
    const ch = await g.api.channelInfo(token(c, enc), v.channelId);
    if (ch.isPrivate || ch.isArchived) fail(400, "invalid", "Pick a public channel that isn’t archived.", "channelId");
    return ch.name;
  } catch (e) {
    if (e instanceof SlackError && e.code === "channel_not_found") return fail(400, "invalid", "Pick a channel from the list.", "channelId");
    if (e instanceof SlackError) { console.error(JSON.stringify({ level: "error", msg: "slack channel check failed", error: safeError(e) })); return fail(503, "slack_failed", "Slack didn't answer. Try again in a moment."); }
    throw e;
  }
}
const taken = (): never => fail(409, "taken", "This board already posts to that channel.", "channelId");

export const slackRoutes = new Hono<AppEnv>()
  .get("/workspaces/:id/slack", async (c) => {
    const m = await staff(c);
    const d = c.get("deps"), conn = await connectionOf(c, m.workspaceId);
    const [by] = conn?.connectedBy ? await d.db.select({ name: users.name }).from(users).where(eq(users.id, conn.connectedBy)) : [];
    const shared = await sharedBoards(c, m.workspaceId);
    const rows = await d.db.select().from(slackChannels).where(eq(slackChannels.workspaceId, m.workspaceId)).orderBy(asc(slackChannels.createdAt));
    // a mapping's board may have become private since: its name still shows to owners and admins here
    const allBoards = rows.some((r) => r.boardId) ? await d.db.select({ id: boards.id, name: boards.name }).from(boards).where(eq(boards.workspaceId, m.workspaceId)) : [];
    const names = new Map(allBoards.map((b) => [b.id, b.name]));
    return c.json({ configured: !!configured(c), connected: conn ? { team: conn.team, by: by?.name ?? null, at: conn.at } : null, mappings: rows.map((r) => mappingOut(r, names)), events: SLACK_EVENTS, boards: shared });
  })

  // Connect: Slack's authorize page with the workspace scopes and a state signed for this workspace and this person
  .get("/workspaces/:id/slack/install", async (c) => {
    const m = await staff(c);
    const g = configured(c) ?? off();
    await limit(c, `slack-install:${m.user.id}`, 30, 3600e3);
    const d = c.get("deps");
    return c.json({ url: g.api.authorizeUrl({ clientId: g.env.clientId, redirectUri: `${d.env.appUrl}/api/slack/callback`, state: signSlackState(g.env.tokenKey, m.workspaceId, m.user.id, d.now()), scopes: WORKSPACE_SCOPES }) });
  })

  // Disconnect: the channel mappings and their waiting posts go; the bot token is revoked once no workspace and no
  // person's DMs use that Slack installation any more
  .delete("/workspaces/:id/slack", async (c) => {
    const m = await staff(c);
    const d = c.get("deps"), conn = await connectionOf(c, m.workspaceId);
    if (!conn) return c.json({ ok: true });
    await d.db.transaction(async (tx) => {
      await tx.delete(slackChannels).where(eq(slackChannels.workspaceId, m.workspaceId));
      await tx.delete(slackWorkspaces).where(and(eq(slackWorkspaces.id, conn.id), eq(slackWorkspaces.workspaceId, m.workspaceId)));
    });
    const [ws] = await d.db.select({ n: count() }).from(slackWorkspaces).where(eq(slackWorkspaces.installationId, conn.installationId));
    const [ls] = await d.db.select({ n: count() }).from(slackLinks).where(eq(slackLinks.installationId, conn.installationId));
    const g = configured(c);
    if (g) forgetChannels(g.api, conn.installationId);
    if (!ws?.n && !ls?.n) {
      if (g) { try { await g.api.revoke(open(g.env.tokenKey, conn.enc)); } catch { /* already revoked, or the key changed: forget it anyway */ } }
      await d.db.delete(slackInstallations).where(eq(slackInstallations.id, conn.installationId));
    }
    await audit(c, "slack_workspace_disconnected", { workspaceId: m.workspaceId, target: conn.team });
    return c.json({ ok: true });
  })

  // the channel picker: one page of public channels (cached a minute); cursor is the next page's, "" at the end
  .get("/workspaces/:id/slack/channels", async (c) => {
    const m = await staff(c);
    const g = configured(c) ?? off();
    const conn = (await connectionOf(c, m.workspaceId)) ?? notConnected();
    const cursor = z.string().max(500).regex(/^[A-Za-z0-9=_%:+/-]*$/).catch("").parse(c.req.query("cursor") ?? "");
    await limit(c, `slack-channels:${m.workspaceId}`, 120, 60e3);
    const d = c.get("deps"), t = token(c, conn.enc);
    try {
      return c.json(await cachedChannels(g.api, conn.installationId, cursor, d.now(), () => g.api.listChannels(t, cursor || undefined)));
    } catch (e) {
      console.error(JSON.stringify({ level: "error", msg: "slack channels failed", error: safeError(e) }));
      return fail(503, "slack_failed", "Slack didn't answer. Try again in a moment.");
    }
  })

  .post("/workspaces/:id/slack/mappings", async (c) => {
    const m = await staff(c);
    const v = await body(c, z.object({ boardId, channelId, events }));
    const conn = (await connectionOf(c, m.workspaceId)) ?? notConnected();
    const d = c.get("deps"), now = d.now();
    const [n] = await d.db.select({ n: count() }).from(slackChannels).where(eq(slackChannels.workspaceId, m.workspaceId));
    if ((n?.n ?? 0) >= MAX_CHANNELS) fail(409, "too_many", `A workspace can post to up to ${MAX_CHANNELS} channels. Remove one first.`);
    const name = (await checked(c, m.workspaceId, conn.enc, v)) as string;
    let row: typeof slackChannels.$inferSelect;
    try { [row] = (await d.db.insert(slackChannels).values({ workspaceId: m.workspaceId, boardId: v.boardId, channelId: v.channelId, channelName: name, events: v.events, createdBy: m.user.id, createdAt: now, updatedAt: now }).returning()) as [typeof slackChannels.$inferSelect]; }
    catch (e) { if (isUniqueViolation(e)) taken(); throw e; }
    await audit(c, "slack_channel_added", { workspaceId: m.workspaceId, target: `${row.id}:#${row.channelName}` });
    const names = new Map((await sharedBoards(c, m.workspaceId)).map((b) => [b.id, b.name]));
    return c.json({ mapping: mappingOut(row, names) }, 201);
  })

  // saving a broken channel clears its broken state: posts start again from the next event
  .patch("/workspaces/:id/slack/mappings/:map", async (c) => {
    const m = await staff(c);
    const x = await mappingOf(c, m.workspaceId);
    const v = await body(c, z.object({ boardId: boardId.optional(), channelId: channelId.optional(), events: events.optional() }));
    const conn = (await connectionOf(c, m.workspaceId)) ?? notConnected();
    const d = c.get("deps"), now = d.now();
    // re-check the channel when it changes or was broken (it may have been archived, or the app invited since)
    const name = await checked(c, m.workspaceId, conn.enc, { boardId: v.boardId, channelId: v.channelId ?? (x.brokenAt ? x.channelId : undefined) });
    let row: typeof slackChannels.$inferSelect;
    try {
      [row] = (await d.db.update(slackChannels).set({ ...(v.boardId !== undefined ? { boardId: v.boardId } : {}), ...(v.channelId ? { channelId: v.channelId } : {}), ...(name ? { channelName: name } : {}), ...(v.events ? { events: v.events } : {}), brokenAt: null, brokenReason: null, updatedAt: now })
        .where(and(eq(slackChannels.id, x.id), eq(slackChannels.workspaceId, m.workspaceId))).returning()) as [typeof slackChannels.$inferSelect];
    } catch (e) { if (isUniqueViolation(e)) taken(); throw e; }
    await audit(c, "slack_channel_updated", { workspaceId: m.workspaceId, target: `${row.id}:#${row.channelName}` });
    const names = new Map((await sharedBoards(c, m.workspaceId)).map((b) => [b.id, b.name]));
    return c.json({ mapping: mappingOut(row, names) });
  })

  .delete("/workspaces/:id/slack/mappings/:map", async (c) => {
    const m = await staff(c);
    const x = await mappingOf(c, m.workspaceId);
    await c.get("deps").db.delete(slackChannels).where(and(eq(slackChannels.id, x.id), eq(slackChannels.workspaceId, m.workspaceId)));
    await audit(c, "slack_channel_removed", { workspaceId: m.workspaceId, target: `${x.id}:#${x.channelName}` });
    return c.json({ ok: true });
  });

// Back from Slack with a workspace install's state (src/server/routes/notifications.ts sends it here): the state must be
// this person's, for a workspace they still own or administer. The Slack installation is shared by team (a person's DMs
// and a workspace's channels in the same Slack workspace use one bot token, whose scopes Slack adds up).
export async function workspaceCallback(c: C, st: SlackState) {
  const u = c.get("user"), d = c.get("deps"), q = c.req.query();
  const g = configured(c);
  if (!u || !g || st.user !== u.id) return c.redirect("/app?settings=slack&slack=error", 302);
  const [m] = await d.db.select({ role: workspaceMembers.role, slug: workspaces.slug }).from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.workspaceId, st.ws), eq(workspaceMembers.userId, u.id)));
  if (!m || (m.role !== "owner" && m.role !== "admin")) return c.redirect("/app?settings=slack&slack=error", 302);
  const back = (r: "connected" | "denied" | "error") => `/w/${encodeURIComponent(m.slug)}?settings=slack&slack=${r}`;
  if (q.error) return c.redirect(back("denied"), 302);
  if (!q.code) return c.redirect(back("error"), 302);
  await limit(c, `slack-install:${u.id}`, 30, 3600e3);
  try {
    const inst = await g.api.oauthAccess({ clientId: g.env.clientId, clientSecret: g.env.clientSecret, code: q.code, redirectUri: `${d.env.appUrl}/api/slack/callback` });
    const now = d.now(), enc = seal(g.env.tokenKey, inst.botToken);
    const old = await connectionOf(c, st.ws);
    await d.db.transaction(async (tx) => {
      const [row] = await tx.insert(slackInstallations).values({ teamId: inst.teamId, teamName: inst.teamName, botUserId: inst.botUserId, botTokenEnc: enc, installedBy: u.id, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: slackInstallations.teamId, set: { teamName: inst.teamName, botUserId: inst.botUserId, botTokenEnc: enc, updatedAt: now } }).returning({ id: slackInstallations.id });
      // another Slack workspace than before: the old channel ids mean nothing there. The same one: connecting again
      // mends channels a revoked token broke (a channel that is really gone breaks again on its next post)
      if (old && old.installationId !== row!.id) await tx.delete(slackChannels).where(eq(slackChannels.workspaceId, st.ws));
      else await tx.update(slackChannels).set({ brokenAt: null, brokenReason: null, updatedAt: now }).where(eq(slackChannels.workspaceId, st.ws));
      await tx.insert(slackWorkspaces).values({ workspaceId: st.ws, installationId: row!.id, connectedBy: u.id, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: slackWorkspaces.workspaceId, set: { installationId: row!.id, connectedBy: u.id, updatedAt: now } });
      forgetChannels(g.api, row!.id);
    });
    await audit(c, "slack_workspace_connected", { workspaceId: st.ws, target: inst.teamName });
    return c.redirect(back("connected"), 302);
  } catch (e) {
    console.error(JSON.stringify({ level: "error", msg: "slack workspace connect failed", error: safeError(e) }));
    return c.redirect(back("error"), 302);
  }
}
