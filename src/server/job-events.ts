// SPDX-License-Identifier: FSL-1.1-MIT
// Background work across processes. Jobs fall into four groups; JOBS_DRIVER decides who runs them:
// inline (the web process's timers, as before), worker (src/server/worker.ts runs the timers; the web process none) or
// inngest (hosted: functions served at /api/inngest, src/server/inngest.ts). With the inngest driver, INNGEST_GROUPS
// picks the groups Inngest runs; the rest keep their timers in the web process, so a rollout moves one group at a time.
//
// Signals between processes go through Postgres NOTIFY on the realtime channel, sent inside the writing transaction,
// so only committed rows are announced:
// - {"job": name, "data": {...}}: a row an Inngest function should handle (jobEvent below). Only sent while the inngest
//   driver runs that group; every web process hears it and relays it to Inngest with the row id as the event id, so the
//   copies from several replicas count once.
// - {"kick": "imports"}: an import was queued; the worker sweeps at once instead of within 5 s.
// - {"trello": {"id", "token"}}: a Connect Trello token for one import, held in memory by every process (as the web
//   process alone did before), so the process that runs the import can still fetch its files.
import { sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { CHANNEL } from "./db/index.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type JobsDriver = "inline" | "worker" | "inngest";
export const JOB_GROUPS = ["crons", "queues", "notify", "timers"] as const;
export type JobGroup = (typeof JOB_GROUPS)[number];

// which group each timer job (src/server/jobs.ts) and runner part belongs to
export const GROUP_OF = {
  "purge-deleted": "crons", "purge-audit-ips": "crons", "prune-limits": "crons", retention: "crons", "unsubscribe-prune": "crons", "due-dates": "crons",
  exports: "queues", imports: "queues", "storage-deletions": "queues",
  notifications: "notify", reminders: "notify", webhooks: "notify", "slack-channels": "notify",
  unpicked: "timers", "invite-reminders": "timers", "board-proposals": "timers", removals: "timers",
  // 1.12.0: replies to DMs people send the Kumiban app in Slack
  "slack-inbound": "notify",
} as const satisfies Record<string, JobGroup>;
export type JobName = keyof typeof GROUP_OF;

// the events producers send; each names its group (cancel events belong to their timer's group)
export const JOB_EVENTS = {
  "export.requested": "queues", "import.requested": "queues", "storage.delete": "queues",
  "notification.created": "notify", "webhook.delivery": "notify", "slack.post": "notify",
  "unpicked.due": "timers", "unpicked.picked": "timers",
  "invite.created": "timers", "invite.closed": "timers",
  "proposal.created": "timers", "proposal.settled": "timers",
  "removal.scheduled": "timers", "removal.undone": "timers",
  "slack.message": "notify", // 1.12.0: a stored Slack DM (slack_inbound.event_id)
} as const satisfies Record<string, JobGroup>;
export type JobEventName = keyof typeof JOB_EVENTS;
// id: the row (the idempotency key); ws: its workspace when the table has one; at: when it falls due (ISO); key: what a
// cancel event matches on (a decision id, or agent:user for a chat)
export interface JobEventData { id: string; ws?: string; at?: string; key?: string }
export const EVENT_PREFIX = "kumiban/";

// set once at startup (src/server/start.ts); off in tests and with the inline and worker drivers
let relayed = new Set<JobGroup>();
let shareTokens = false;
export function configureJobEvents(o: { driver: JobsDriver; groups?: readonly JobGroup[] }) {
  relayed = new Set(o.driver === "inngest" ? (o.groups ?? JOB_GROUPS) : []);
  shareTokens = o.driver !== "inline";
}
export const relaysTo = (name: JobEventName) => relayed.has(JOB_EVENTS[name]);

// the one helper producers call: a no-op unless the inngest driver runs this event's group
export async function jobEvent(db: DB | Tx, name: JobEventName, data: JobEventData) {
  if (!relaysTo(name)) return;
  await db.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify({ job: name, data })})`);
}
export async function jobEvents(db: DB | Tx, name: JobEventName, rows: JobEventData[]) {
  for (const r of rows) await jobEvent(db, name, r);
}

// 1.12.0: a Slack DM was stored; the worker replies at once instead of on its next sweep
export async function kickSlack(db: DB) {
  await db.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify({ kick: "slack" })})`);
}
export async function kickImports(db: DB) {
  await db.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify({ kick: "imports" })})`);
}
export async function shareTrelloToken(db: DB, id: string, token: string) {
  if (shareTokens) await db.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify({ trello: { id, token } })})`);
}

// what a process hears on the channel that is meant for the job wiring (everything else is the Hub's)
export type JobSignal = { job: JobEventName; data: JobEventData } | { kick: "imports" | "slack" } | { trello: { id: string; token: string } };
const str = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 4000;
export function jobSignal(payload: string): JobSignal | null {
  let m: unknown;
  try { m = JSON.parse(payload); } catch { return null; }
  if (!m || typeof m !== "object") return null;
  const o = m as Record<string, unknown>;
  if (o.kick === "imports" || o.kick === "slack") return { kick: o.kick };
  if (o.trello && typeof o.trello === "object") { const t = o.trello as Record<string, unknown>; return str(t.id) && str(t.token) ? { trello: { id: t.id, token: t.token } } : null; }
  if (typeof o.job === "string" && o.job in JOB_EVENTS && o.data && typeof o.data === "object") {
    const d = o.data as Record<string, unknown>;
    if (!str(d.id)) return null;
    return { job: o.job as JobEventName, data: { id: d.id, ...(str(d.ws) ? { ws: d.ws } : {}), ...(str(d.at) ? { at: d.at } : {}), ...(str(d.key) ? { key: d.key } : {}) } };
  }
  return null;
}
