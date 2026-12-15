// SPDX-License-Identifier: FSL-1.1-MIT
// The inngest driver (hosted): background jobs as Inngest functions, served at /api/inngest through the SDK's
// Hono adapter, which checks every call against INNGEST_SIGNING_KEY. Self-hosted installs never load the SDK: it is
// imported here, lazily, only when JOBS_DRIVER=inngest (src/server/start.ts).
//
// Every function wraps a handler from src/server/handlers.ts, and the rows stay the source of truth:
// - crons run a handler on a schedule;
// - queue functions start on an event naming a row (its id is the idempotency key), read the row's state, sleep until
//   it falls due, run the handler and repeat while the row still waits (retries with backoff live in the row);
// - timers sleep until a row falls due (an answer nobody picked up in 15 minutes, an invite unaccepted for 3 days, a
//   proposal open for 7 days, a removal whose undo window ended) and are cancelled by the matching event;
// - a safety-net cron per group sweeps what a lost event would have left behind.
import { and, eq, isNull } from "drizzle-orm";
import type { Context } from "hono";
import type { Env } from "./env.ts";
import type { Handler, JobDeps, JobResult } from "./handlers.ts";
import { handlers } from "./handlers.ts";
import type { JobEventData, JobEventName, JobGroup, JobName } from "./job-events.ts";
import { EVENT_PREFIX, JOB_EVENTS } from "./job-events.ts";
import { decisions, dmMessages, imports, invitations, removals, slackPosts, storageDeletions, webhookDeliveries, workspaceExports } from "./db/schema.ts";
import { expiresAt } from "./proposals.ts";
import { UNPICKED_MS } from "./pickup.ts";
import { REMIND_AFTER_MS } from "./routes/workspaces.ts";
import { log, safeError } from "./observe.ts";

/* ---------- the slice of the SDK this file uses (the real client, or a fake one in tests) ---------- */
export interface StepLike {
  run: (id: string, fn: () => Promise<unknown>) => Promise<unknown>;
  sleepUntil: (id: string, at: string) => Promise<void>;
}
export interface FnContext { event: { name: string; data: Record<string, unknown> }; step: StepLike }
export type Trigger = { event: string } | { cron: string };
// the SDK's v4 shape: triggers sit in the options object, the handler is the second argument
export interface FnConfig {
  id: string;
  triggers: Trigger[];
  idempotency?: string;
  concurrency?: { limit: number };
  debounce?: { period: `${number}s`; timeout?: `${number}s` };
  cancelOn?: { event: string; match: string }[];
}
export interface ClientLike<F> { createFunction: (config: FnConfig, handler: (ctx: FnContext) => Promise<unknown>) => F }

/* ---------- what is due ---------- */
// when the row an event names falls due (ISO), or null once it needs nothing more; round counts the passes so far
type Due = (d: JobDeps, p: JobEventData, round: number) => Promise<string | null>;
const iso = (t: Date) => t.toISOString();
const firstOnly: Due = async (d, p, round) => (round === 0 ? p.at ?? iso(d.now()) : null);
const ws = (p: JobEventData) => p.ws ?? "00000000-0000-0000-0000-000000000000"; // no workspace: matches nothing

const due: Partial<Record<JobName, Due>> = {
  // one pass: a row another process holds is the safety net's
  exports: async (d, p, round) => {
    if (round > 0) return null;
    const [x] = await d.db.select({ status: workspaceExports.status }).from(workspaceExports).where(and(eq(workspaceExports.id, p.id), eq(workspaceExports.workspaceId, ws(p))));
    return x && (x.status === "queued" || x.status === "running") ? iso(d.now()) : null;
  },
  imports: async (d, p, round) => {
    if (round > 0) return null;
    const [x] = await d.db.select({ status: imports.status }).from(imports).where(and(eq(imports.id, p.id), eq(imports.workspaceId, ws(p))));
    return x?.status === "queued" ? iso(d.now()) : null;
  },
  // storage_deletions has no workspace: a row is a key in the store
  "storage-deletions": async (d, p) => {
    const [x] = await d.db.select({ at: storageDeletions.nextAt }).from(storageDeletions).where(eq(storageDeletions.id, p.id));
    return x ? iso(x.at) : null;
  },
  notifications: firstOnly,
  // a delivery row waits while pending (its next_at moves with each retry); key "flush": an agent callback's window
  webhooks: async (d, p, round) => {
    if (p.key === "flush") return firstOnly(d, p, round);
    const [x] = await d.db.select({ status: webhookDeliveries.status, at: webhookDeliveries.nextAt }).from(webhookDeliveries).where(and(eq(webhookDeliveries.id, p.id), eq(webhookDeliveries.workspaceId, ws(p))));
    return x?.status === "pending" ? iso(x.at) : null;
  },
  // 1.12.0: a Slack channel post waits while pending (its next_at moves with each retry, or with Retry-After)
  "slack-channels": async (d, p) => {
    const [x] = await d.db.select({ status: slackPosts.status, at: slackPosts.nextAt }).from(slackPosts).where(and(eq(slackPosts.id, p.id), eq(slackPosts.workspaceId, ws(p))));
    return x?.status === "pending" ? iso(x.at) : null;
  },
  // a decision answer or a chat message, until an agent session picks it up or the alert went out
  unpicked: async (d, p, round) => {
    if (round > 0) return null;
    const [dec] = await d.db.select({ at: decisions.answeredAt, picked: decisions.pickedUpAt, alerted: decisions.unpickedAlertAt }).from(decisions).where(and(eq(decisions.id, p.id), eq(decisions.workspaceId, ws(p))));
    if (dec) return dec.at && !dec.picked && !dec.alerted ? iso(new Date(dec.at.getTime() + UNPICKED_MS)) : null;
    const [m] = await d.db.select({ at: dmMessages.createdAt, fetched: dmMessages.fetchedAt, alerted: dmMessages.unpickedAlertAt }).from(dmMessages).where(and(eq(dmMessages.id, p.id), eq(dmMessages.workspaceId, ws(p))));
    return m && !m.fetched && !m.alerted ? iso(new Date(m.at.getTime() + UNPICKED_MS)) : null;
  },
  "invite-reminders": async (d, p, round) => {
    if (round > 0) return null;
    const [i] = await d.db.select({ at: invitations.createdAt }).from(invitations).where(and(eq(invitations.id, p.id), eq(invitations.workspaceId, ws(p)), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), isNull(invitations.remindedAt)));
    return i ? iso(new Date(i.at.getTime() + REMIND_AFTER_MS)) : null;
  },
  "board-proposals": async (d, p, round) => {
    if (round > 0) return null;
    const [x] = await d.db.select({ createdAt: decisions.createdAt }).from(decisions).where(and(eq(decisions.id, p.id), eq(decisions.workspaceId, ws(p)), eq(decisions.status, "open")));
    return x ? iso(expiresAt(x)) : null;
  },
  removals: async (d, p) => {
    const [x] = await d.db.select({ at: removals.undoUntil }).from(removals).where(and(eq(removals.id, p.id), eq(removals.workspaceId, ws(p))));
    return x ? iso(x.at) : null;
  },
};

/* ---------- the functions ---------- */
export const MAX_ROUNDS = 12; // passes per event; a row still waiting after that is the safety net's
type Cron = { kind: "cron"; id: string; cron: string; jobs: JobName[]; group: JobGroup };
type Queue = { kind: "event"; id: string; event: JobEventName; job: JobName; cancel?: JobEventName; config?: Omit<FnConfig, "id" | "triggers" | "cancelOn"> };
export const CRONS: Cron[] = [
  { kind: "cron", id: "purge-deleted", cron: "TZ=UTC 30 3 * * *", jobs: ["purge-deleted"], group: "crons" },
  { kind: "cron", id: "purge-audit-ips", cron: "TZ=UTC 45 3 * * *", jobs: ["purge-audit-ips"], group: "crons" },
  { kind: "cron", id: "prune-limits", cron: "TZ=UTC 5 * * * *", jobs: ["prune-limits"], group: "crons" },
  { kind: "cron", id: "retention", cron: "TZ=UTC 20 * * * *", jobs: ["retention"], group: "crons" },
  { kind: "cron", id: "unsubscribe-prune", cron: "TZ=UTC 15 4 * * *", jobs: ["unsubscribe-prune"], group: "crons" },
  // 1.12.0: due-date notices, every 15 minutes so each person's active hours start on time
  { kind: "cron", id: "due-dates", cron: "TZ=UTC */15 * * * *", jobs: ["due-dates"], group: "crons" },
  // safety nets: what a lost event left behind (and reminders, which have no event)
  { kind: "cron", id: "safety-net-queues", cron: "TZ=UTC */5 * * * *", jobs: ["exports", "imports", "storage-deletions"], group: "queues" },
  { kind: "cron", id: "safety-net-notify", cron: "TZ=UTC */5 * * * *", jobs: ["notifications", "reminders", "webhooks", "slack-channels", "slack-inbound"], group: "notify" },
  { kind: "cron", id: "safety-net-timers", cron: "TZ=UTC */15 * * * *", jobs: ["unpicked", "invite-reminders", "board-proposals", "removals"], group: "timers" },
];
export const QUEUES: Queue[] = [
  { kind: "event", id: "export-requested", event: "export.requested", job: "exports", config: { concurrency: { limit: 2 } } },
  { kind: "event", id: "import-requested", event: "import.requested", job: "imports", config: { concurrency: { limit: 1 } } },
  { kind: "event", id: "storage-delete", event: "storage.delete", job: "storage-deletions", config: { concurrency: { limit: 5 } } },
  // one sweep for a burst of notifications, a few seconds after the first (the sweep sends every pending row)
  { kind: "event", id: "notification-created", event: "notification.created", job: "notifications", config: { debounce: { period: "5s", timeout: "30s" } } },
  { kind: "event", id: "webhook-delivery", event: "webhook.delivery", job: "webhooks", config: { concurrency: { limit: 10 } } },
  // 1.12.0: Slack allows about one post a second per channel, so a few at a time
  { kind: "event", id: "slack-post", event: "slack.post", job: "slack-channels", config: { concurrency: { limit: 5 } } },
  // 1.12.0: one stored Slack DM, replied to once (its event id is the idempotency key)
  { kind: "event", id: "slack-message", event: "slack.message", job: "slack-inbound", config: { concurrency: { limit: 5 } } },
  { kind: "event", id: "unpicked", event: "unpicked.due", job: "unpicked", cancel: "unpicked.picked" },
  { kind: "event", id: "invite-reminder", event: "invite.created", job: "invite-reminders", cancel: "invite.closed" },
  { kind: "event", id: "proposal-expiry", event: "proposal.created", job: "board-proposals", cancel: "proposal.settled" },
  { kind: "event", id: "removal-finish", event: "removal.scheduled", job: "removals", cancel: "removal.undone" },
];

const dataOf = (v: Record<string, unknown>): JobEventData => ({
  id: String(v.id ?? ""), ...(typeof v.ws === "string" ? { ws: v.ws } : {}), ...(typeof v.at === "string" ? { at: v.at } : {}), ...(typeof v.key === "string" ? { key: v.key } : {}),
});
const counted = (out: JobResult) => (out && typeof out === "object" ? out : {});

// hs: the handlers (tests pass stand-ins to see which one each function calls)
export function defineFunctions<F>(client: ClientLike<F>, deps: JobDeps, groups: readonly JobGroup[], hs: Record<JobName, Handler> = handlers): F[] {
  const on = new Set(groups), out: F[] = [];
  for (const c of CRONS) {
    if (!on.has(c.group)) continue;
    out.push(client.createFunction({ id: c.id, triggers: [{ cron: c.cron }] }, async ({ step }) => {
      const res: Record<string, unknown> = {};
      for (const j of c.jobs) res[j] = await step.run(j, async () => counted(await hs[j](deps, deps.now())));
      return res;
    }));
  }
  for (const q of QUEUES) {
    if (!on.has(JOB_EVENTS[q.event])) continue;
    // the timers key their cancel event on what the producer sends as key (the decision, or agent:user for a chat)
    const cancelOn = q.cancel ? [{ event: EVENT_PREFIX + q.cancel, match: q.job === "unpicked" ? "data.key" : "data.id" }] : undefined;
    // queues: one run per row (its id); timers may come again for the same row (an answer reopened and answered), so
    // they rely on the event id, which includes when the row falls due (relay below)
    const config: FnConfig = { id: q.id, triggers: [{ event: EVENT_PREFIX + q.event }], ...(q.cancel || q.config?.debounce ? {} : { idempotency: "event.data.id" }), ...q.config, ...(cancelOn ? { cancelOn } : {}) };
    out.push(client.createFunction(config, async ({ event, step }) => {
      const p = dataOf(event.data), check = due[q.job] ?? firstOnly;
      let rounds = 0;
      for (; rounds < MAX_ROUNDS; rounds++) {
        const at = await step.run(`due-${rounds}`, () => check(deps, p, rounds));
        if (typeof at !== "string") break;
        if (new Date(at).getTime() > deps.now().getTime()) await step.sleepUntil(`wait-${rounds}`, at);
        await step.run(`run-${rounds}`, async () => counted(await hs[q.job](deps, deps.now(), p)));
      }
      return { rounds };
    }));
  }
  return out;
}

/* ---------- the SDK, loaded only on this path ---------- */
export type InngestEnv = NonNullable<Env["inngest"]>;
export interface InngestDriver {
  handler: (c: Context) => Promise<Response>; // GET (introspection), PUT (sync) and POST (runs) at /api/inngest
  relay: (name: JobEventName, data: JobEventData) => Promise<void>; // a committed row's event, sent once however many replicas heard it
}
export async function inngestDriver(deps: JobDeps & { env: Env }, cfg: InngestEnv, fetchImpl?: typeof fetch): Promise<InngestDriver> {
  const { Inngest } = await import("inngest");
  const { serve } = await import("inngest/hono");
  // SDK 4: the signing keys live on the client (cloud mode needs one); isDev false keeps signatures checked whatever
  // INNGEST_DEV says
  const inngest = new Inngest({ id: "kumiban", eventKey: cfg.eventKey, signingKey: cfg.signingKey, ...(cfg.signingKeyFallback ? { signingKeyFallback: cfg.signingKeyFallback } : {}), ...(cfg.baseUrl ? { baseUrl: cfg.baseUrl } : {}), isDev: false, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  type Created = ReturnType<typeof inngest.createFunction>;
  const client: ClientLike<Created> = {
    // the config is checked against the SDK's options; the handler's context is narrowed to the slice above (event data
    // as plain records, checked in dataOf)
    createFunction: (config, handler) => inngest.createFunction(config, handler as never),
  };
  const functions = defineFunctions(client, deps, cfg.groups);
  const handler = serve({ client: inngest, functions, serveOrigin: deps.env.appUrl, servePath: "/api/inngest" });
  return {
    handler,
    relay: async (name, data) => {
      try { await inngest.send({ id: `${name}:${data.id}:${data.at ?? ""}`, name: EVENT_PREFIX + name, data: { ...data } }); }
      catch (e) { log("error", "inngest event not sent", { event: name, error: safeError(e) }); } // the group's safety net picks the row up
    },
  };
}
