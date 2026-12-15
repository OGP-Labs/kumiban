// SPDX-License-Identifier: FSL-1.1-MIT
// Slack channels (1.12.0; docs/slack.md). A workspace's owner or an admin connects the Kumiban Slack app once
// (slack_workspaces) and maps channels to events: one board, or every shared board (board_id null). When a workspace
// event happens, one slack_posts row per matching channel is written in the same transaction as the change, next to the
// webhook deliveries and from the same snapshot (src/server/webhooks.ts webhookFromActivity), so the same rules hold:
// private boards never post, and only committed changes go out. The sweep (src/server/slack-posts.ts) sends them.
// This file has no imports beyond the schema and the job signals, so webhooks.ts can use it without an import cycle.
import { signingKey } from "./secrets-key.ts";
import type { SealKey } from "./secrets-key.ts";
import crypto from "node:crypto";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { SlackEvent } from "./db/schema.ts";
import { slackChannels, slackPosts, slackWorkspaces } from "./db/schema.ts";
import { jobEvents } from "./job-events.ts";
import type { SlackApi, SlackChannel } from "./notify/slack.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

// the events a channel can take: the workspace webhook events (src/server/webhooks.ts WEBHOOK_EVENTS) except
// message.created: chat between a person and an agent is private to them, and a channel is read by everyone in it.
// 1.14.0: plus decision.commented, which only channels take (webhook endpoints can't list it)
export const SLACK_EVENTS: SlackEvent[] = ["decision.created", "decision.answered", "card.created", "card.moved", "comment.created",
  "decision.reassigned", "decision.withdrawn", "decision.handed", "decision.commented", "card.assigned"];
export const MAX_CHANNELS = 50; // mappings per workspace

/* ---------- queueing ---------- */
// is there a working channel in this workspace that takes this event? (webhookFromActivity's early exit)
export async function anySlackChannel(db: DB | Tx, ws: string, event: SlackEvent) {
  if (!SLACK_EVENTS.includes(event)) return false;
  const [x] = await db.select({ id: slackChannels.id }).from(slackChannels).innerJoin(slackWorkspaces, eq(slackWorkspaces.workspaceId, slackChannels.workspaceId))
    .where(and(eq(slackChannels.workspaceId, ws), isNull(slackChannels.brokenAt), sql`${event} = any(${slackChannels.events})`)).limit(1);
  return !!x;
}
// one post per channel mapped to this board (or to every board) that takes the event. boardId is a shared board: the
// caller has already dropped private ones.
export async function queueSlackPosts(db: DB | Tx, ws: string, boardId: string, event: SlackEvent, data: Record<string, unknown>, now: Date) {
  if (!SLACK_EVENTS.includes(event)) return 0;
  const maps = await db.select({ id: slackChannels.id }).from(slackChannels).innerJoin(slackWorkspaces, eq(slackWorkspaces.workspaceId, slackChannels.workspaceId))
    .where(and(eq(slackChannels.workspaceId, ws), isNull(slackChannels.brokenAt), or(isNull(slackChannels.boardId), eq(slackChannels.boardId, boardId)), sql`${event} = any(${slackChannels.events})`));
  if (!maps.length) return 0;
  const rows = await db.insert(slackPosts).values(maps.map((m) => ({ workspaceId: ws, channelMapId: m.id, event, payload: { event, created_at: now.toISOString(), data }, nextAt: now }))).returning({ id: slackPosts.id });
  await jobEvents(db, "slack.post", rows.map((r) => ({ id: r.id, ws })));
  return rows.length;
}

/* ---------- the workspace install's state: <payload>.<hmac>, for this workspace and this person, 10 minutes ---------- */
// The personal flow's state is a random token in a cookie (no "."); a workspace install's is signed, so the one callback
// (/api/slack/callback) tells them apart and a hand-made state can't attach Slack to someone else's workspace.
export interface SlackState { kind: "workspace"; ws: string; user: string; exp: number }
const STATE_MS = 10 * 60e3;
// a key of its own for the state, derived from the sealing key (ENCRYPTION_KEY's, else SLACK_TOKEN_KEY), so the sealing key never signs anything
const stateKey = (key: SealKey) => crypto.createHmac("sha256", signingKey(key)).update("kumiban slack state v1").digest();
export function signSlackState(key: SealKey, ws: string, user: string, now: Date): string {
  const p = Buffer.from(JSON.stringify({ kind: "workspace", ws, user, exp: now.getTime() + STATE_MS, n: crypto.randomBytes(9).toString("base64url") })).toString("base64url");
  return `${p}.${crypto.createHmac("sha256", stateKey(key)).update(p).digest("base64url")}`;
}
export function verifySlackState(key: SealKey, state: string, now: Date): SlackState | null {
  const [p, sig, extra] = state.split(".");
  if (!p || !sig || extra !== undefined) return null;
  const want = Buffer.from(crypto.createHmac("sha256", stateKey(key)).update(p).digest("base64url"));
  if (want.length !== sig.length || !crypto.timingSafeEqual(want, Buffer.from(sig))) return null;
  try {
    const o = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as Partial<SlackState>;
    if (o.kind !== "workspace" || typeof o.ws !== "string" || typeof o.user !== "string" || typeof o.exp !== "number" || o.exp < now.getTime()) return null;
    return { kind: "workspace", ws: o.ws, user: o.user, exp: o.exp };
  } catch { return null; }
}

/* ---------- the channel list: one page of conversations.list, cached a minute per installation and cursor ---------- */
export const CHANNEL_CACHE_MS = 60e3;
const caches = new WeakMap<SlackApi, Map<string, { at: number; page: { channels: SlackChannel[]; next: string } }>>();
export async function cachedChannels(api: SlackApi, installationId: string, cursor: string, now: Date, load: () => Promise<{ channels: SlackChannel[]; next: string }>) {
  let m = caches.get(api);
  if (!m) { m = new Map(); caches.set(api, m); }
  const k = `${installationId}:${cursor}`, hit = m.get(k);
  if (hit && now.getTime() - hit.at < CHANNEL_CACHE_MS) return hit.page;
  const page = await load();
  page.channels.sort((a, b) => a.name.localeCompare(b.name));
  m.set(k, { at: now.getTime(), page });
  if (m.size > 1000) m.delete(m.keys().next().value as string);
  return page;
}
export function forgetChannels(api: SlackApi, installationId: string) {
  const m = caches.get(api);
  if (m) for (const k of [...m.keys()]) if (k.startsWith(`${installationId}:`)) m.delete(k);
}
