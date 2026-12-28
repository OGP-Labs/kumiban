// SPDX-License-Identifier: FSL-1.1-MIT
// The worker process (JOBS_DRIVER=worker, the recommended self-hosted setup): the background jobs' timers
// (src/server/jobs.ts startRunners) as a plain Node process beside the web process, from the same image:
// `npm run worker` or `node src/server/worker.ts`. The web process (JOBS_DRIVER=worker) then starts no timers.
// Several workers are safe: job_runs claims and FOR UPDATE SKIP LOCKED keep each job and row to one process. What the
// web process used to do in memory comes through Postgres NOTIFY (src/server/job-events.ts): an import kick and the
// Connect Trello tokens; realtime events the jobs emit go out the same way and reach the web processes' Hub.
import { connect } from "./db/index.ts";
import { readEnv } from "./env.ts";
import { ConsoleMailer, smtpMailer, withReplyTo } from "./email/index.ts";
import { setTemplatesDir } from "./email/render.ts";
import { storageFromEnv } from "./storage.ts";
import { httpSlack } from "./notify/slack.ts";
import { httpPush } from "./notify/push.ts";
import { httpTrello } from "./imports/trello.ts";
import { tokens } from "./imports/run.ts";
import { httpWebhooks } from "./webhooks.ts";
import { startRunners } from "./jobs.ts";
import { configureJobEvents, jobSignal } from "./job-events.ts";
import { safeError } from "./observe.ts";
import crypto from "node:crypto";

const env = readEnv(); // configuration errors stop the process before the database is touched
if (!env.database.url) { console.error("DATABASE_URL is not set (see .env.example)"); process.exit(1); }
// JOBS_DRIVER=inngest (Inngest Cloud, or the compose file's optional Inngest server): nothing for a worker to do; exit
// cleanly so a compose `worker` service with restart: on-failure stays down
if (env.jobsDriver === "inngest") { console.log("JOBS_DRIVER=inngest: background jobs run in Inngest; the worker is not needed"); process.exit(0); }
if (env.jobsDriver !== "worker") console.warn(`JOBS_DRIVER is ${env.jobsDriver}: set JOBS_DRIVER=worker on the web process too, or jobs run in both (still once each)`);
if (env.storage.driver === "s3" && !env.storage.s3.bucket) { console.error("STORAGE=s3 needs S3_BUCKET (see .env.example)"); process.exit(1); }
configureJobEvents({ driver: "worker" });
const { db, close, listen } = await connect(env.database);
setTemplatesDir(env.emailTemplatesDir);
const mailer = withReplyTo(env.smtpUrl ? await smtpMailer(env.smtpUrl, env.emailFrom) : new ConsoleMailer(), env.contactEmail);
// local file URLs are signed per process; the worker writes files but never signs links for browsers
const storage = storageFromEnv(env.storage, crypto.randomBytes(32));
const runners = startRunners({
  db, env, mailer, storage,
  slack: env.slack ? httpSlack() : null,
  push: env.push ? httpPush() : null,
  trello: httpTrello(), // the key comes per workspace (src/server/imports/trello-key.ts)
  webhooks: { sender: httpWebhooks(undefined, env.webhooksAllowPrivate), appUrl: env.appUrl, key: env.webhookKey },
});
await listen((payload) => {
  const sig = jobSignal(payload);
  if (!sig) return;
  if ("kick" in sig) { if (sig.kick === "slack") runners.kickSlack(); else runners.kick(); }
  else if ("trello" in sig) tokens.set(sig.trello.id, sig.trello.token);
}, () => { runners.kick(); runners.kickSlack(); });
console.log("kumiban worker running");
const stop = () => { runners.stop(); void close().then(() => process.exit(0)); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
process.on("unhandledRejection", (e) => console.error(JSON.stringify({ time: new Date().toISOString(), level: "error", msg: "unhandled rejection", error: safeError(e, { stack: true }) })));
