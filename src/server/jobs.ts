// SPDX-License-Identifier: FSL-1.1-MIT
// Scheduled jobs on timers (the inline and worker drivers, src/server/job-events.ts). Every minute each process tries to claim each due job by moving its
// job_runs.last_run_at forward in one UPDATE (1.23.3: only once the job can be due, see runDue); only the process whose UPDATE matched runs it, so a job runs once per
// interval however many processes there are.
import type { SealKey } from "./secrets-key.ts";
import { and, eq, lt, sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { jobRuns } from "./db/schema.ts";
import type { Storage } from "./storage.ts";
import { log, safeError } from "./observe.ts";
import type { WebhookSender } from "./webhooks.ts";
import type { Deps } from "./http.ts";
import type { JobDeps } from "./handlers.ts";
import { handlers } from "./handlers.ts";
import type { JobGroup, JobName } from "./job-events.ts";
import { GROUP_OF, JOB_GROUPS } from "./job-events.ts";
import type { Env } from "./env.ts";
import { startNotifications } from "./notify/runner.ts";
import { startImports } from "./imports/run.ts";

export interface Job { name: string; everyMs: number; run: (now: Date) => Promise<Record<string, number> | void> }

// the timer jobs; each calls its handler (src/server/handlers.ts) with no payload, so it sweeps whatever is due
export function defaultJobs(db: DB, storage?: Storage, hooks?: { sender: WebhookSender; appUrl: string; key?: SealKey | null }, mail?: Pick<Deps, "mailer" | "env">, extra: Pick<JobDeps, "hub" | "slack"> = {}): Job[] {
  const d: JobDeps = { db, now: () => new Date(), storage, ...(hooks ? { webhooks: hooks } : {}), ...(mail ?? {}), ...extra };
  const job = (name: JobName, everyMs: number): Job => ({ name, everyMs, run: (now) => handlers[name]({ ...d, now: () => now }, now) });
  return [
    // workspace exports (src/server/exports.ts): claimed with SKIP LOCKED, so every tick may sweep
    ...(mail && storage ? [job("exports", 0)] : []),
    // removals whose undo window passed: agents deleted for good, then the emails (src/server/removals.ts)
    ...(mail ? [job("removals", 0)] : []),
    // invite-reminder: one email 3 days after an invite nobody accepted (src/server/routes/workspaces.ts)
    ...(mail ? [job("invite-reminders", 15 * 60e3)] : []),
    // outgoing webhooks (src/server/webhooks.ts): rows are claimed with FOR UPDATE SKIP LOCKED, so every process may sweep
    ...(hooks ? [job("webhooks", 0)] : []),
    // 1.12.0: workspace Slack channel posts (src/server/slack-posts.ts), claimed with SKIP LOCKED like webhooks
    ...(mail && extra.slack ? [job("slack-channels", 0)] : []),
    // board proposals: expire after 7 days; close when the owner can no longer create boards
    job("board-proposals", 5 * 60e3),
    // one alert per answer or chat message no agent session picked up within 15 minutes (src/server/pickup.ts)
    job("unpicked", 60e3),
    // soft delete: boards, cards and card items deleted more than 30 days ago go for good
    job("purge-deleted", 86400e3),
    job("purge-audit-ips", 86400e3),
    // files waiting to leave storage (src/server/storage-deletions.ts): retried with backoff until the store confirms
    ...(storage ? [job("storage-deletions", 60e3)] : []),
    job("prune-limits", 3600e3),
    // data retention (src/server/retention.ts, docs/self-hosting.md "Data retention")
    job("retention", 3600e3),
    // 1.12.0: due tomorrow and overdue notices, inside each person's active hours (src/server/due-dates.ts)
    job("due-dates", 15 * 60e3),
  ];
}

// true when this process claimed the job for this run. 1.23.3: the job's row is made once per process and database,
// not before every claim
const made = new WeakMap<DB, Set<string>>();
export async function claim(db: DB, name: string, everyMs: number, now: Date): Promise<boolean> {
  const has = made.get(db) ?? new Set<string>();
  if (!has.has(name)) {
    await db.insert(jobRuns).values({ name, lastRunAt: new Date(0) }).onConflictDoNothing();
    has.add(name); made.set(db, has);
  }
  const r = await db.update(jobRuns).set({ lastRunAt: now }).where(and(eq(jobRuns.name, name), lt(jobRuns.lastRunAt, sql`${new Date(now.getTime() - everyMs).toISOString()}::timestamptz`))).returning({ name: jobRuns.name });
  return r.length > 0;
}

// 1.23.3: when this process may next try to claim each job (per database). A job with no interval (everyMs 0: its rows
// are claimed with SKIP LOCKED, so every tick may sweep) runs on every tick with no claim. After a claim this process
// won, the job isn't due here until its interval has passed; after one it lost (another process ran it), it tries
// again after the interval, at most 15 minutes, so a job whose last runner went away is picked up by the next.
const nextTry = new WeakMap<DB, Map<string, number>>();
const RETRY_MAX_MS = 15 * 60e3;
export async function runDue(db: DB, jobs: Job[], now: Date) {
  const ran: string[] = [];
  const next = nextTry.get(db) ?? new Map<string, number>();
  nextTry.set(db, next);
  const t = now.getTime();
  for (const j of jobs) {
    if (j.everyMs > 0) {
      const at = next.get(j.name);
      // a clock that went back (tests set it) tries again
      if (at !== undefined && t < at && at - t <= j.everyMs) continue;
      const won = await claim(db, j.name, j.everyMs, now);
      next.set(j.name, t + (won ? j.everyMs : Math.min(j.everyMs, RETRY_MAX_MS)));
      if (!won) continue;
    }
    ran.push(j.name);
    try {
      const out = await j.run(now);
      if (out && Object.values(out).some((n) => n > 0)) log("info", "job done", { job: j.name, ...out });
    } catch (e) { log("error", "job failed", { job: j.name, error: safeError(e, { stack: true }) }); }
  }
  return ran;
}

export function startJobs(db: DB, jobs: Job[], now: () => Date = () => new Date(), everyMs = 60e3) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await runDue(db, jobs, now()); } catch (e) { log("error", "job runner failed", { error: safeError(e) }); } finally { busy = false; }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}

// Every timer runner of one process: the inline driver (inside the web process) and the worker driver
// (src/server/worker.ts). skip: groups another driver runs (Inngest, while it takes them over one at a time).
export type RunnerDeps = Required<Pick<JobDeps, "db" | "env" | "mailer" | "storage">> & Pick<JobDeps, "slack" | "push" | "trello" | "hub"> & { webhooks: NonNullable<JobDeps["webhooks"]> };
const FAST = new Set(["webhooks", "removals", "slack-channels"]);
export function startRunners(d: RunnerDeps, skip: ReadonlySet<JobGroup> = new Set()) {
  const runs = (name: string) => !skip.has(GROUP_OF[name as JobName]);
  const mail = { mailer: d.mailer, env: d.env }, extra = { hub: d.hub, slack: d.slack ?? null };
  // scheduled jobs: the 30-day soft-delete purge daily, expired rate limits and idempotency keys hourly, every 60 s
  const slow = defaultJobs(d.db, d.storage, undefined, mail, extra).filter((j) => !FAST.has(j.name) && runs(j.name));
  // every 10 s on the same runner: outgoing webhooks (signed POSTs with retries, src/server/webhooks.ts), Slack channel
  // posts (src/server/slack-posts.ts) and finishing removals whose undo window passed, so their emails go out soon after
  // (src/server/removals.ts)
  const fast = defaultJobs(d.db, d.storage, d.webhooks, mail, extra).filter((j) => FAST.has(j.name) && runs(j.name));
  const stops: (() => void)[] = [];
  if (slow.length) stops.push(startJobs(d.db, slow));
  if (fast.length) stops.push(startJobs(d.db, fast, () => new Date(), 10e3));
  // email and Slack notifications: a sweep every 30 s (src/server/notify/runner.ts); the unsubscribe-token prune is a cron
  if (runs("notifications") || runs("unsubscribe-prune")) stops.push(startNotifications({ db: d.db, env: d.env, mailer: d.mailer, slack: d.slack ?? null, push: d.push ?? null, now: () => new Date() }, { deliver: runs("notifications"), prune: runs("unsubscribe-prune") }));
  // Trello imports: a sweep every 5 s, and a kick when one is queued (src/server/imports/run.ts)
  const importer = runs("imports") ? startImports({ db: d.db, env: d.env, storage: d.storage, mailer: d.mailer, now: () => new Date(), trello: d.trello ?? null }) : null;
  // 1.12.0: replies to Slack DMs, a sweep every 5 s and a kick when one is stored (only with the Slack app)
  const slackDms = runs("slack-inbound") && d.env.slack && d.slack ? startSlackInbound({ db: d.db, env: d.env, slack: d.slack }) : null;
  if (slackDms) stops.push(slackDms.stop);
  return { stop: () => { for (const s of stops) s(); importer?.stop(); }, kick: () => importer?.kick(), kickSlack: () => slackDms?.kick() };
}

function startSlackInbound(d: Pick<JobDeps, "db" | "env" | "slack">, everyMs = 5e3) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = new Date(), out = await handlers["slack-inbound"]({ ...d, now: () => now }, now);
      if (out && Object.values(out).some((n) => n > 0)) log("info", "job done", { job: "slack-inbound", ...out });
    } catch (e) { log("error", "job failed", { job: "slack-inbound", error: safeError(e) }); } finally { busy = false; }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  return { stop: () => clearInterval(t), kick: () => void tick() };
}

// the groups whose timers the web process runs: every group inline, none with the worker driver (src/server/worker.ts
// runs them), and with the inngest driver the groups INNGEST_GROUPS hasn't moved yet
export function webTimerGroups(env: Pick<Env, "jobsDriver" | "inngest">): JobGroup[] {
  if (env.jobsDriver === "worker") return [];
  if (env.jobsDriver === "inngest") return JOB_GROUPS.filter((g) => !env.inngest?.groups.includes(g));
  return [...JOB_GROUPS];
}
