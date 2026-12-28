// SPDX-License-Identifier: FSL-1.1-MIT
// One plain handler per background job: deps, the time, and an optional payload (the row an event named). Every
// driver calls these same functions: the timers (src/server/jobs.ts, notify/runner.ts, imports/run.ts) with no payload,
// which sweeps whatever is due, and the Inngest functions (src/server/inngest.ts) with the row from the event. Rows stay
// the source of truth: each handler claims what is due (job_runs, FOR UPDATE SKIP LOCKED, or a guarded UPDATE), so a
// handler that runs twice, or on two processes, does the work once.
import type { SealKey } from "./secrets-key.ts";
import { lt } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { Deps } from "./http.ts";
import type { Env } from "./env.ts";
import type { Mailer } from "./email/index.ts";
import type { Storage } from "./storage.ts";
import { agentRequestStats, unsubscribeTokens } from "./db/schema.ts";
import { purgeAuditIps, purgeDeleted } from "./purge.ts";
import { pruneRateLimits } from "./ratelimit.ts";
import { pruneIdempotency } from "./agents/idempotency.ts";
import type { WebhookSender } from "./webhooks.ts";
import { deliverWebhooks } from "./webhooks.ts";
import { sendInviteReminders } from "./routes/workspaces.ts";
import { runExports } from "./exports.ts";
import { finishRemovals } from "./removals.ts";
import { removeQueued } from "./storage-deletions.ts";
import { runRetention } from "./retention.ts";
import { sweepProposals } from "./proposals.ts";
import { sweepUnpicked } from "./pickup.ts";
import { deliverPending, sendReminders } from "./notify/deliver.ts";
import { deliverSlackPosts } from "./slack-posts.ts";
import { sweepDueDates } from "./due-dates.ts";
import { runImports } from "./imports/run.ts";
import { runSlackInbound } from "./slack/inbound.ts";
import type { JobEventData, JobName } from "./job-events.ts";

// db is always there; the rest is what the process configured. A job that needs a missing part isn't scheduled
// (defaultJobs), and the worker and Inngest drivers always pass every part.
export interface JobDeps {
  db: DB;
  now: () => Date;
  env?: Env;
  mailer?: Mailer;
  storage?: Storage;
  slack?: Deps["slack"];
  push?: Deps["push"];
  trello?: Deps["trello"];
  hub?: Deps["hub"];
  webhooks?: { sender: WebhookSender; appUrl: string; key?: SealKey | null };
}
export type JobResult = Record<string, number> | void;
export type Handler = (d: JobDeps, now: Date, p?: JobEventData) => Promise<JobResult>;

const STATS_KEEP_DAYS = 90;
const UNSUBSCRIBE_KEEP_DAYS = 365;
function need<T>(v: T | undefined | null, what: string): T {
  if (v === undefined || v === null) throw new Error(`this job needs ${what}`);
  return v;
}
const mail = (d: JobDeps) => ({ mailer: need(d.mailer, "a mailer"), env: need(d.env, "the environment") });

export const handlers: Record<JobName, Handler> = {
  // crons
  "purge-deleted": (d, now) => purgeDeleted(d.db, now, d.storage),
  "purge-audit-ips": async (d, now) => ({ ips: await purgeAuditIps(d.db, now) }),
  "prune-limits": async (d, now) => ({
    rateLimits: await pruneRateLimits(d.db, now),
    idempotencyKeys: await pruneIdempotency(d.db, now),
    agentStats: (await d.db.delete(agentRequestStats).where(lt(agentRequestStats.day, new Date(now.getTime() - STATS_KEEP_DAYS * 86400e3).toISOString().slice(0, 10))).returning({ a: agentRequestStats.agentId })).length,
  }),
  // data retention (docs/self-hosting.md "Data retention"). Unverified accounts are only cleared where verification
  // emails can actually be sent (SMTP configured).
  retention: (d, now) => runRetention(d.db, now, { unverifiedAccounts: !!(d.mailer && d.env?.smtpUrl), ...(d.mailer && d.env ? { chatKeepDays: d.env.chatKeepDays, activityKeepDays: d.env.activityKeepDays } : {}) }),
  // 1.12.0: due tomorrow and overdue notices (src/server/due-dates.ts); due_notices keeps each to once
  "due-dates": (d, now) => sweepDueDates(d.db, now),
  "unsubscribe-prune": async (d, now) => ({ unsubscribeTokens: (await d.db.delete(unsubscribeTokens).where(lt(unsubscribeTokens.createdAt, new Date(now.getTime() - UNSUBSCRIBE_KEEP_DAYS * 86400e3))).returning({ t: unsubscribeTokens.tokenHash })).length }),
  // queues
  exports: (d, now) => runExports({ db: d.db, storage: need(d.storage, "storage"), ...mail(d) }, now),
  imports: async (d) => ({ imports: await runImports({ db: d.db, storage: need(d.storage, "storage"), ...mail(d), now: d.now, trello: d.trello ?? null }) }),
  // a payload names one queued row (its id); without one, everything due
  "storage-deletions": (d, now, p) => removeQueued(d.db, d.storage, now, p ? [p.id] : undefined),
  // notifications and webhooks
  notifications: async (d, now) => { await deliverPending({ db: d.db, slack: d.slack ?? null, push: d.push ?? null, ...mail(d) }, now); },
  reminders: async (d, now) => { await sendReminders({ db: d.db, slack: d.slack ?? null, push: d.push ?? null, ...mail(d) }, now); },
  // 1.12.0: replies to Slack DMs; a payload names one stored DM (its event id)
  "slack-inbound": (d, now, p) => runSlackInbound({ db: d.db, env: need(d.env, "the environment"), slack: d.slack }, now, p?.id),
  webhooks: async (d, now) => { const h = need(d.webhooks, "a webhook sender"); return deliverWebhooks(d.db, h.sender, h.appUrl, now, h.key ?? null, d.mailer) as Promise<JobResult>; },
  // 1.12.0: workspace Slack channel posts (src/server/slack-posts.ts); nothing to do without the Slack app
  "slack-channels": (d, now, p) => deliverSlackPosts({ db: d.db, env: need(d.env, "the environment"), slack: d.slack ?? null }, now, p ? [p.id] : undefined),
  // timers
  unpicked: (d, now) => sweepUnpicked(d.db, now),
  "invite-reminders": (d, now) => sendInviteReminders({ db: d.db, ...mail(d) }, now),
  "board-proposals": (d, now, p) => sweepProposals({ db: d.db, hub: d.hub }, now, p ? { id: p.id, ...(p.ws ? { workspaceId: p.ws } : {}) } : {}),
  removals: (d, now) => finishRemovals({ db: d.db, now: () => now, storage: d.storage, hub: d.hub, ...mail(d) }, now),
};
