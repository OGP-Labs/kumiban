// SPDX-License-Identifier: FSL-1.1-MIT
// The server process wiring, shared by src/server/main.ts (production) and e2e/server.ts (end-to-end tests on an
// in-memory database): background jobs (per JOBS_DRIVER), realtime and the HTTP server, around a database the caller opened.
import { inBackground } from "./email/send.ts";
import { realStripe } from "./stripe.ts";
import { rekeyAtStartup } from "./secrets-rekey.ts";
import { serve } from "@hono/node-server";
import type { DB } from "./db/index.ts";
import { readEnv } from "./env.ts";
import type { Env } from "./env.ts";
import { createApp } from "./app.ts";
import { ConsoleMailer, smtpMailer, withReplyTo } from "./email/index.ts";
import { setTemplatesDir } from "./email/render.ts";
import type { Mailer } from "./email/index.ts";
import { PgRateLimiter } from "./ratelimit.ts";
import { googleOAuth } from "./auth/google.ts";
import path from "node:path";
import crypto from "node:crypto";
import { startRunners, webTimerGroups } from "./jobs.ts";
import type { RunnerDeps } from "./jobs.ts";
import { configureJobEvents, JOB_GROUPS, jobSignal, kickImports, kickSlack } from "./job-events.ts";
import type { InngestDriver } from "./inngest.ts";
import { httpWebhooks } from "./webhooks.ts";
import { dsnReporter, noReporter, safeError } from "./observe.ts";
import { storageFromEnv } from "./storage.ts";
import { Hub } from "./realtime.ts";
import { httpSlack } from "./notify/slack.ts";
import { httpPush } from "./notify/push.ts";
import { httpGitHub } from "./github.ts";
import { httpTrello } from "./imports/trello.ts";
import { tokens } from "./imports/run.ts";
import { startPushStats } from "./agents/push.ts";

type Fetch = (req: Request) => Response | Promise<Response>;
type Listen = (cb: (payload: string) => void, reconnected?: () => void) => Promise<void>;
// mailer: overrides SMTP_URL / the console mailer; wrap: puts a handler in front of the app (tests only)
export async function start(o: { db: DB; close: () => Promise<void>; listen: Listen; mailer?: Mailer; wrap?: (f: Fetch) => Fetch }, env: Env = readEnv()) {
  const { db, close, listen } = o;
  const hub = new Hub();
  // background jobs (src/server/job-events.ts): JOBS_DRIVER picks inline timers, a worker process or Inngest
  configureJobEvents({ driver: env.jobsDriver, groups: env.inngest?.groups });
  let inngest: InngestDriver | null = null;
  // browser events and long-poll wake-ups from every replica; Connect Trello tokens for imports; with the inngest
  // driver, committed rows to hand to Inngest
  await listen((payload) => {
    hub.receive(payload);
    const sig = jobSignal(payload);
    if (!sig) return;
    if ("trello" in sig) tokens.set(sig.trello.id, sig.trello.token);
    else if ("job" in sig && inngest) void inngest.relay(sig.job, sig.data);
  }, hub.reconnected);
  setTemplatesDir(env.emailTemplatesDir);
  const mailer = withReplyTo(o.mailer ?? (env.smtpUrl ? await smtpMailer(env.smtpUrl, env.emailFrom) : new ConsoleMailer()), env.contactEmail);
  if (!env.smtpUrl && env.production) console.warn("SMTP_URL is not set: emails are printed to the log instead of sent");
  const google = env.google ? googleOAuth(env.google.clientId, env.google.clientSecret) : null;
  const webDir = path.join(path.dirname(new URL(import.meta.url).pathname), "../../dist/web"); // npm run build:web
  // local file URLs are signed with a per-process key: they live minutes, so a restart only ends links in flight
  const storage = storageFromEnv(env.storage, crypto.randomBytes(32));
  if (env.storage.driver === "s3" && !env.storage.s3.bucket) { console.error("STORAGE=s3 needs S3_BUCKET (see .env.example)"); process.exit(1); }
  const slack = env.slack ? httpSlack() : null;
  const push = env.push ? httpPush() : null; // 1.25.0
  const github = env.github ? httpGitHub() : null;
  if (!env.github && env.partial.github) console.warn("GitHub is off: set GITHUB_APP_ID, GITHUB_APP_SLUG, a PEM GITHUB_APP_PRIVATE_KEY, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and a 32-byte ENCRYPTION_KEY (or the older GITHUB_TOKEN_KEY; see .env.example)");
  if (!env.slack && env.partial.slack) console.warn("Slack is off: set SLACK_CLIENT_ID, SLACK_CLIENT_SECRET, SLACK_SIGNING_SECRET and a 32-byte ENCRYPTION_KEY (or the older SLACK_TOKEN_KEY; see .env.example)");
  const trello = httpTrello(); // the key comes per workspace (src/server/imports/trello-key.ts)
  if (!env.push && env.partial.push) console.warn("Push is off: set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (an https:// address or mailto:); see .env.example");
  const jobDeps: RunnerDeps & { now: () => Date } = { db, env, mailer, storage, slack, push, trello, hub, now: () => new Date(), webhooks: { sender: httpWebhooks(undefined, env.webhooksAllowPrivate), appUrl: env.appUrl, key: env.webhookKey } };
  if (env.jobsDriver === "inngest" && env.inngest) inngest = await (await import("./inngest.ts")).inngestDriver(jobDeps, env.inngest);
  // the timers this process runs: all of them inline, none with the worker driver, the groups Inngest doesn't run yet
  const timerGroups = webTimerGroups(env);
  const runners = timerGroups.length ? startRunners(jobDeps, new Set(JOB_GROUPS.filter((g) => !timerGroups.includes(g)))) : null;
  // starting an import: this process's sweep, or the worker's through NOTIFY (Inngest hears import.requested instead)
  const importer = { kick: () => (timerGroups.includes("queues") ? runners?.kick() : env.jobsDriver === "worker" ? void kickImports(db).catch((e: unknown) => console.error(JSON.stringify({ level: "error", msg: "import kick failed", error: safeError(e) }))) : undefined) };
  // a Slack DM was stored (1.12.0): this process's sweep, or the worker's through NOTIFY (Inngest hears slack.message)
  const slackKick = () => (timerGroups.includes("notify") ? runners?.kickSlack() : env.jobsDriver === "worker" ? void kickSlack(db).catch((e: unknown) => console.error(JSON.stringify({ level: "error", msg: "slack kick failed", error: safeError(e) }))) : undefined);
  // error tracking only when SENTRY_DSN is set; otherwise nothing leaves the server
  const reporter = env.sentryDsn ? dsnReporter(env.sentryDsn, fetch, env.production ? "production" : "development") : noReporter;
  const app = createApp({ db, env, mailer, limiter: new PgRateLimiter(db), storage, now: () => new Date(), google, webDir, hub, slack, push, github, trello, imports: importer, slackKick, reporter, stripe: env.billingEnabled && env.stripe ? realStripe(env.stripe.secretKey) : null, ...(inngest ? { inngest: inngest.handler } : {}) });
  // 1.17.0: secrets sealed with an older per-integration key move to ENCRYPTION_KEY's keys (src/server/secrets-rekey.ts)
  inBackground("re-encrypting secrets", () => rekeyAtStartup({ db, env }));
  const port = env.port;
  const server = serve({ fetch: o.wrap ? o.wrap(app.fetch) : app.fetch, port }, () => console.log(`kumiban v1 on :${port}`));
  // agent push counters for this process (src/server/agents/push.ts): one line every 10 minutes when they changed
  const stopStats = startPushStats();
  const stop = () => { runners?.stop(); stopStats(); server.close(); void close().then(() => process.exit(0)); };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.on("unhandledRejection", (e) => { console.error(JSON.stringify({ time: new Date().toISOString(), level: "error", msg: "unhandled rejection", error: safeError(e, { stack: true }) })); reporter.report(e, { where: "process" }); });
}
