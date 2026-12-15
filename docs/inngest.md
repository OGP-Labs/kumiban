# Running background jobs on Inngest

Background jobs can run as [Inngest](https://www.inngest.com) functions, with retries, a dashboard and no polling: on Inngest Cloud (what the hosted service uses) or on a self-hosted Inngest server. It is optional; self-hosted installs are fine with the worker ([self-hosting.md](self-hosting.md) "Background jobs"). The SDK (`inngest` 4.x, Apache-2.0) is loaded only when `JOBS_DRIVER=inngest`. The Inngest server is under the SSPL with a delayed Apache-2.0 grant and is not part of this repository; with Inngest Cloud you don't run it at all.

## What runs where

Jobs come in four groups. With `JOBS_DRIVER=inngest`, `INNGEST_GROUPS` lists the groups Inngest runs; the others keep running on the web process's timers, as with `inline`.

| Group | Functions (trigger) | Cancelled by | Safety net |
|---|---|---|---|
| `crons` | `purge-deleted` (daily 03:30 UTC), `purge-audit-ips` (daily 03:45), `prune-limits` (hourly), `retention` (hourly), `unsubscribe-prune` (daily 04:15) | - | - |
| `queues` | `export-requested` (`kumiban/export.requested`), `import-requested` (`kumiban/import.requested`), `storage-delete` (`kumiban/storage.delete`) | - | `safety-net-queues`, every 5 minutes |
| `notify` | `notification-created` (`kumiban/notification.created`, debounced 5 s), `webhook-delivery` (`kumiban/webhook.delivery`; also an agent callback's 30 s window), `slack-message` (`kumiban/slack.message`, 1.12.0: a reply to a Slack DM) | - | `safety-net-notify`, every 5 minutes (also sends reminders and Slack DM replies) |
| `timers` | `unpicked` (`kumiban/unpicked.due`, sleeps 15 minutes), `invite-reminder` (`kumiban/invite.created`, 3 days), `proposal-expiry` (`kumiban/proposal.created`, 7 days), `removal-finish` (`kumiban/removal.scheduled`, the undo window) | `unpicked.picked`, `invite.closed`, `proposal.settled`, `removal.undone` | `safety-net-timers`, every 15 minutes |

Every function calls the same handler the timers call, and the database rows stay the source of truth: an event only says which row to look at. A function reads the row, sleeps until it is due, runs the handler, and stops once the row needs nothing more (a webhook delivery that failed waits for its next retry time, up to 12 passes). The row id is the idempotency key, and the handlers still claim rows with `FOR UPDATE SKIP LOCKED`, so a run that repeats, or overlaps a safety-net sweep, does the work once. Webhook signatures and the private-address checks are the same as with the other drivers.

Events are sent only after the change that caused them commits: the writing transaction sends a Postgres `NOTIFY`, and each web process relays it to Inngest with the row id in the event id, so several replicas count once. If the event is lost (Inngest unreachable, a process restarting), the group's safety net finds the row within 5 or 15 minutes.

## Set up on a self-hosted Inngest server

The compose file's `inngest` profile does this; the steps are in [self-hosting.md](self-hosting.md) "Optional: a self-hosted Inngest server". Without compose:

1. Run Inngest's server (`inngest/inngest:v1.53.0`, command `inngest start`) with `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` (an even-length hex string, `openssl rand -hex 32`), `INNGEST_POSTGRES_URI` (a database of its own, not Kumiban's) and `--sdk-url <APP_URL>/api/inngest`.
2. On every web process set `JOBS_DRIVER=inngest`, the same two keys, and `INNGEST_BASE_URL=<the server's address>` (for example `http://inngest:8288`).
3. Check the server's dashboard (port 8288) lists the functions, then follow the rollout below.

## Set up on Inngest Cloud

1. In Inngest, create an app (or use an existing account) and copy its **event key** and **signing key**.
2. Set on every web process:
   - `JOBS_DRIVER=inngest`
   - `INNGEST_EVENT_KEY=<event key>`
   - `INNGEST_SIGNING_KEY=<signing key>` (and `INNGEST_SIGNING_KEY_FALLBACK` while rotating it)
   - `INNGEST_GROUPS=crons` to start with (see the rollout below)
   - leave `INNGEST_BASE_URL` empty (Inngest Cloud)

   The server refuses to start with `JOBS_DRIVER=inngest` and a key missing.
3. Deploy, then sync the app in Inngest with the URL `<APP_URL>/api/inngest`. The endpoint answers only calls signed with the signing key (401 otherwise), whatever `INNGEST_DEV` says.
4. Check the dashboard lists the functions of the groups you turned on.

No worker process is needed with this driver.

## Roll out group by group

Move one group at a time, and watch the Inngest dashboard (failures, retries) and your error tracking for a while before the next:

1. `INNGEST_GROUPS=crons`
2. `INNGEST_GROUPS=crons,queues` (imports, exports, file removals)
3. `INNGEST_GROUPS=crons,queues,notify` (email and Slack, webhooks): check delivery times
4. `INNGEST_GROUPS=crons,queues,notify,timers` (or unset, which means all): check unpicked alerts arrive on time

A group's timers in the web process stop in the same deploy that hands it to Inngest. Rows that fell due during the switch are picked up by the first run or by the group's safety net.

## Roll back

Unset `JOBS_DRIVER` (or set it to `inline`) and redeploy: the web process runs every timer again, and the timers sweep whatever is due, including rows Inngest hadn't reached. To roll back one group, drop it from `INNGEST_GROUPS`. Runs still sleeping in Inngest fail when they wake (with the driver off, `/api/inngest` answers 404); cancel them in the dashboard. Nothing is lost: the timers already handled their rows.
