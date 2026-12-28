# Self-hosting Kumiban

> **Early.** Accounts, workspaces, boards, cards, decisions, agents and chat run today; notifications, Slack and Trello import run too; the rest lands with the remaining milestones (SPEC §13).

## What you'll need

- Postgres 15+
- Storage for attachments: S3-compatible object storage (AWS S3, Cloudflare R2, MinIO, Supabase Storage, …), or a local folder (see "File storage")
- An SMTP server for verification, reset, invite and notification emails
- Optional: Google OAuth client (Sign in with Google), Slack app (DMs and channel posts), GitHub App (repository picker)

Billing is **off** by default (`BILLING_ENABLED=false`): every workspace is unlimited and the Billing tab and upgrade prompts are hidden.

## Configure

Copy [`.env.example`](../.env.example) to `.env` and fill it in. `APP_URL` must be the public URL; it is used in emails, links and the MCP setup snippets. `SOURCE_URL` is the "Source code" link shown in the app; point it at your fork if you have one. The landing page, `robots.txt` and `sitemap.xml` contain the token `%APP_URL%`; the server swaps it for `APP_URL` so share cards and canonical links point at your domain. It also puts your address into the page's screenshots and the MCP address (`<APP_URL>/mcp`).

## Run from source

Needs Node 26 and Postgres 15+.

```sh
npm ci
npm run build      # builds the web app into dist/web
npm start          # node src/server/main.ts; migrations run on start, then it listens on PORT
npm run worker     # node src/server/worker.ts: the background jobs, beside the server (with JOBS_DRIVER=worker; see "Background jobs")
```

`GET /health` answers `{"ok":true}` once the server is up.

## Run with Docker

The repository has a `Dockerfile` (Node 26, runs as the unprivileged `node` user, health check on `/health`) and `docker-compose.selfhost.yml`, which runs the app with Postgres, SeaweedFS (an S3-compatible store, Apache-2.0) for attachments and Mailpit to catch email.

1. **Install** Docker with the Compose plugin, and clone the repository (or use the published image, see "Images" below).
2. **Configure:** create a `.env` next to `docker-compose.selfhost.yml`. Don't reuse the development `.env`: its `localhost` addresses mean something else inside a container.

   ```sh
   APP_URL=https://kumiban.example.com        # the address people open; no trailing slash
   POSTGRES_PASSWORD=<openssl rand -hex 24>   # letters and digits only: it goes into a connection URL
   S3_SECRET_ACCESS_KEY=<openssl rand -hex 24>   # the store's key; the access key id is kumiban
   S3_PUBLIC_ENDPOINT=https://files.kumiban.example.com   # where browsers reach the store (default http://localhost:8333)
   SMTP_URL=smtps://USER:PW@smtp.example.com:465            # default: Mailpit, which keeps every email (UI on 127.0.0.1:8025)
   EMAIL_FROM=Kumiban <no-reply@example.com>
   ```

   The compose file passes these through to the app: `APP_URL`, `SOURCE_URL`, `CONTACT_EMAIL`, `SMTP_URL`, `EMAIL_FROM`, `ALLOW_SIGNUP`, `FIRST_RUN_SETUP`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `MAX_UPLOAD_MB`, `MAINTENANCE`, `MAINTENANCE_UNTIL`, `STATUS_URL`, `CHAT_KEEP_DAYS`, `ACTIVITY_KEEP_DAYS`, `PWNED_CHECK`, `PROXY_HOPS`, `TRUSTED_CLIENT_IP_HEADER`, `LOG_REQUESTS`, `SENTRY_DSN`, `GOOGLE_*`, `SLACK_*`, `TRELLO_API_KEY`, `ENCRYPTION_KEY`. `CLOUDFLARE_ANALYTICS_TOKEN` is there commented out (analytics are off by default); uncomment it to pass it through. It wires the database and storage itself. `KUMIBAN_PORT` (default 3000) and `S3_PORT` (default 8333) change the published ports.
3. **Start:** `docker compose -f docker-compose.selfhost.yml up -d --build`. Postgres and the store start first, a one-off `storage-setup` container (`npm run storage:setup`) creates the private `kumiban` bucket and its CORS rule for `APP_URL`, then the app runs its migrations and listens on port 3000.
4. **First run:** open `APP_URL`. It shows **Set up Kumiban**: create the owner account and the first workspace (see "First run, sign-up and limits").

Put a TLS-terminating reverse proxy (Caddy, nginx, Traefik, a load balancer) in front of port 3000 for `APP_URL`, and of port 8333 for `S3_PUBLIC_ENDPOINT`: browsers upload and download attachments straight from the store with short-lived signed links, and the bucket's CORS rule allows `APP_URL` only. The bucket is private; Postgres is not published outside the compose network.

With your own S3 bucket, `npm run storage:setup` (or `docker run --rm --env-file kumiban.env kumiban node src/server/storage-setup.ts`) creates it if needed and sets its CORS rule (this replaces any CORS rules the bucket already has). To use your own Postgres or S3 instead of the bundled ones, run the image alone and set the variables from "Configure" (`DATABASE_URL`, `STORAGE`, `S3_*`):

```sh
docker build -t kumiban .
docker run -d -p 3000:3000 --env-file kumiban.env -v kumiban-data:/data kumiban
```

With `STORAGE=local`, attachments go to `/data/files` inside the container; keep `/data` on a volume.

### Images

Each release publishes an image to GitHub Container Registry, tagged with the version and `latest`: `ghcr.io/ogp-labs/kumiban:<version>`. Pin a version in production rather than `latest`. To build your own instead:

```sh
docker build -t kumiban .
```

## Background jobs

Kumiban sends emails and Slack messages, delivers webhooks, runs Trello imports and workspace exports, removes files from storage and clears out old data in the background. `JOBS_DRIVER` decides where that runs:

| `JOBS_DRIVER` | Where background jobs run | Use it for |
|---|---|---|
| `worker` | A second process from the same code or image: `npm run worker` (`node src/server/worker.ts`). The server starts no timers. | **Recommended for self-hosting.** The compose file does this. |
| unset or `inline` | Inside the server process, on timers. | Development, and installs upgraded from before 1.11.0, which keep working with nothing to change. |
| `inngest` | Inngest functions served at `/api/inngest`, run by a self-hosted Inngest server or Inngest Cloud ([inngest.md](inngest.md)). | Optional. The hosted service uses Inngest Cloud; self-hosters get the same jobs from the worker with no extra service. |

To move an existing install to the worker:

1. Start the worker with the same environment as the server (same `DATABASE_URL`, `SMTP_URL`, storage and keys) and `JOBS_DRIVER=worker`: `npm run worker`, or the compose file's `worker` service (`node src/server/worker.ts` in the same image).
2. Set `JOBS_DRIVER=worker` on the server and restart it.

Doing step 2 before step 1 leaves jobs waiting, not lost: everything is kept in the database and the worker catches up when it starts. Running jobs in both for a moment is safe too: each job and each queued row is claimed by one process (`job_runs`, `FOR UPDATE SKIP LOCKED`), so you can also run several workers. With `STORAGE=local`, the worker needs the same files folder as the server (the same `DATA_DIR` volume); with S3-compatible storage it just needs the same `S3_*` variables. The worker has no HTTP port; check it with its logs (`docker compose logs worker`). It hears the server through Postgres (`LISTEN`/`NOTIFY`): an import starts at once rather than within 5 seconds, and a "Connect Trello" sign-in reaches the worker so the import can fetch the board's files.

### Optional: a self-hosted Inngest server

If you want Inngest's dashboard and retries, the compose file can run Inngest's own server instead of the worker. It is not part of Kumiban: the image is Inngest's (`inngest/inngest:v1.53.0`), under the SSPL with a delayed Apache-2.0 grant, and Kumiban ships none of its code. Skip this if those terms don't suit you; the worker does the same work.

1. Make two keys: `openssl rand -hex 32` for the signing key (Inngest wants an even-length hex string) and any random string for the event key (`openssl rand -hex 16`).
2. Add to the `.env` next to the compose file:
   ```sh
   COMPOSE_PROFILES=inngest
   JOBS_DRIVER=inngest
   INNGEST_EVENT_KEY=<event key>
   INNGEST_SIGNING_KEY=<signing key>
   ```
   `INNGEST_BASE_URL` defaults to `http://inngest:8288` in the compose file, the server's address on the compose network.
3. `docker compose -f docker-compose.selfhost.yml up -d --build`. This adds `inngest-db-setup` (creates an `inngest` database on the same Postgres, once) and `inngest` (the server, which syncs the app's functions from `http://app:3000/api/inngest` at start and every minute). The `worker` service sees `JOBS_DRIVER=inngest`, exits and stays down.
4. Open the Inngest dashboard at `http://127.0.0.1:8288` on the machine (it is not published beyond it) and check the functions are listed.

Queue and run state live in Inngest's embedded Redis unless you set `INNGEST_REDIS_URI` on the `inngest` service (see Inngest's self-hosting docs). To go back to the worker, remove the four lines and run `docker compose -f docker-compose.selfhost.yml up -d --remove-orphans`. Outside compose, set `JOBS_DRIVER=inngest`, both keys and `INNGEST_BASE_URL=<your Inngest server>` on the app, and start Inngest with `--sdk-url <APP_URL>/api/inngest` and the same keys. [inngest.md](inngest.md) has the function list and a group-by-group rollout.

## Upgrade

1. Read `CHANGELOG.md` for the versions you are skipping.
2. Back up first (next section).
3. `git pull` (or check out the new tag), then `docker compose -f docker-compose.selfhost.yml up -d --build`. From source: `npm ci && npm run build`, then restart.

Migrations run when the server starts and are applied in order; there is no separate migrate command. Run one app instance while upgrading so only one server applies migrations. Going back to an older version after its migrations ran means restoring the backup.

### Upgrading to 1.17.0: one encryption key

From 1.17.0 one variable, `ENCRYPTION_KEY`, encrypts every secret Kumiban stores (Slack bot tokens, the GitHub installation, webhook signing secrets, workspaces' Trello API keys), with a separate key derived from it for each. `SLACK_TOKEN_KEY`, `GITHUB_TOKEN_KEY` and `WEBHOOK_SECRET_KEY` are no longer needed once your secrets have moved:

1. Set `ENCRYPTION_KEY` to 32 random bytes (`openssl rand -base64 32`). Keep `SLACK_TOKEN_KEY`, `GITHUB_TOKEN_KEY` and `WEBHOOK_SECRET_KEY` as they are.
2. Deploy. At start the server re-encrypts what was sealed with the old keys and logs one line: `secrets: re-encrypted N slack, M github, K webhooks; L still on old keys`.
3. When that line says `0 still on old keys`, remove the three old variables and restart. If it stays above 0, those values were sealed with a key the server no longer has (for example one changed earlier); they stay as they are, and reconnecting Slack or GitHub, or rolling the webhook's secret, replaces them.

If you don't set `ENCRYPTION_KEY`, the old variables keep working as before; only saving a workspace's Trello key needs it. Keep `ENCRYPTION_KEY` with your other secrets and back it up: losing or changing it makes every saved secret unreadable (people connect Slack and GitHub again, webhooks need new secrets, workspaces save their Trello key again).

## Backup and restore

Back up the database and the attachments together.

**Database** (with the compose file; from source use `pg_dump "$DATABASE_URL"` the same way):

```sh
docker compose -f docker-compose.selfhost.yml exec -T postgres pg_dump -U kumiban -Fc kumiban > kumiban-$(date +%F).dump
```

Restore into an empty database, with the app stopped:

```sh
docker compose -f docker-compose.selfhost.yml stop app
docker compose -f docker-compose.selfhost.yml exec -T postgres pg_restore -U kumiban -d kumiban --clean --if-exists < kumiban-2026-12-01.dump
docker compose -f docker-compose.selfhost.yml start app
```

**Attachments in the S3 store:** copy the bucket with any S3 tool pointed at `S3_PUBLIC_ENDPOINT` with access key `kumiban` and your `S3_SECRET_ACCESS_KEY`, for example:

```sh
aws s3 sync s3://kumiban ./backup-kumiban --endpoint-url http://localhost:8333
```

Restore by syncing in the other direction (`aws s3 sync ./backup-kumiban s3://kumiban --endpoint-url …`). With `STORAGE=local`, back up `DATA_DIR/files` (`/data/files` in the image).

Volumes `pgdata` and `s3data` hold everything; a snapshot of both with the stack stopped is also a complete backup.

## MCP and agents behind your own domain

Agents connect to `<APP_URL>/mcp` (Streamable HTTP) and sign in with OAuth by that address; REST lives at `<APP_URL>/api/v1`. Every snippet the app shows is built from `APP_URL`, so:

- Set `APP_URL` to the exact public `https://` address, and make sure the proxy passes the `Host` and `X-Forwarded-*` headers and doesn't buffer responses (chat and realtime use long-lived streaming responses; turn off proxy buffering and allow idle connections of at least a few minutes).
- Serve it over HTTPS: MCP OAuth sign-in expects HTTPS everywhere except `localhost`.
- When `MAINTENANCE=1`, MCP and the API answer `503` with `Retry-After`, so agents retry on their own.

See [connect-your-agent.md](connect-your-agent.md) for the client side.

## Email

Kumiban sends verification, reset, invite and notification emails through `SMTP_URL`:

- `smtp://user:pass@host:587` (STARTTLS) or `smtps://user:pass@host:465` (TLS). URL-encode special characters in the password.
- `EMAIL_FROM` is the sender, e.g. `Kumiban <no-reply@example.com>`; use a domain with SPF and DKIM set up at your provider.
- Empty `SMTP_URL`: emails are printed to the server log instead (a warning is logged in production).
- The compose file defaults to Mailpit, which keeps every email instead of sending it; open http://127.0.0.1:8025 on the server (for example through an SSH tunnel) to read them, and set `SMTP_URL` before you invite anyone.
- Your own wording or look: set `EMAIL_TEMPLATES_DIR` to a folder (mounted into the container) with copies of the files from `design/emails/` that you want to change. A file there replaces ours; every file it doesn't have falls back to the bundled one. `design/emails/README.md` lists each email's slots and flags. Templates are read once per process, so restart after editing.

## Health checks, logs and monitoring

- `GET /health` answers `{"ok":true}` when the server is up; the image's `HEALTHCHECK` and Railway use it.
- Logs go to standard output (`docker compose logs app`) as one JSON object per line: every request has a `requestId` (also sent back as `X-Request-Id`; a sane `X-Request-Id` from your proxy is kept), method, path (tokens masked), status, time in ms, the user or agent id, and the number of database queries it ran and rows they returned (`queries`, `rows`; an MCP request also names its tools in `tool`). `LOG_REQUESTS=false` turns the request lines off.
- Errors: set `SENTRY_DSN` to send unhandled errors to Sentry or any Sentry-compatible service (GlitchTip, for example). It is empty by default, and Kumiban sends no telemetry anywhere.
- Per-agent request metrics (calls, failures, rate-limited calls and average time for the last 7 days) show on each agent's page to its owner and admins.
- Owners and admins see the workspace's audit log in Settings › Workspace: invites, role changes, sharing, repository links, agent tokens and exports.
- Rate limits are kept in Postgres, so they hold across several app processes. Behind a reverse proxy the client address is read from `X-Forwarded-For`; set `PROXY_HOPS` to the number of proxies in front of Kumiban (default 1). Without any proxy, clients could choose their own address, so put one in front.
- Behind a CDN, `X-Forwarded-For` as your platform's proxy sees it ends with the CDN's address, so every visitor would share a handful of addresses for rate limits and the audit log. If the CDN sets its own header with the visitor's address, name it in `TRUSTED_CLIENT_IP_HEADER` and Kumiban reads that instead. For Cloudflare: `TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP`. Only set it when every request reaches Kumiban through that CDN (lock the origin to the CDN's addresses or use an authenticated tunnel): anyone who can reach the server directly can send the header with any value. Requests without the header fall back to `X-Forwarded-For` and `PROXY_HOPS`.
- Scheduled jobs run in the worker (`JOBS_DRIVER=worker`) or inside the app (unset): the 30-day purge of deleted boards and cards daily, expired limits and idempotency keys hourly, data retention hourly, file removals every minute. With several processes, one of them runs each job. See "Background jobs".
- Logged errors and error reports never carry customer content: a failed query is logged with its SQL but without its values, email addresses keep only their domain, and a failed email is logged with its kind and the recipient's domain, not its subject. Request lines have the path without its query string, with tokens masked, and never a body.
- Load test: `node scripts/load-test.mjs <url>` against a server with an empty database (see the comment at the top of the script).

## Data retention

Kumiban deletes what it no longer needs on a schedule (`src/server/retention.ts`, `src/server/purge.ts`). Each period is a named constant in those files. The same periods, in plain words, are in Settings › Workspace › Data and privacy and on `/privacy`. Workspaces can't choose shorter periods; export and delete cover that. On your own server, `CHAT_KEEP_DAYS` and `ACTIVITY_KEEP_DAYS` change the two periods below that are about content, and the app's wording follows them.

| What | Deleted | Constant |
|---|---|---|
| Deleted boards, lists, cards, checklists, comments, attachments and decision-thread messages | 30 days after deletion (undo works until then) | `KEEP_DELETED_MS` |
| Board photos no longer used as a background; files whose comment, decision or chat message is gone | 30 days after upload / at the next daily purge | `KEEP_DELETED_MS` |
| Expired sessions | 1 day after they expire (sessions last 30 days) | `SESSION_GRACE_MS` |
| Email verification, password reset and email-change links | 1 day after they were used or expired | `EMAIL_TOKEN_GRACE_MS` |
| Invitations | 30 days after they were accepted, revoked or expired | `INVITE_KEEP_MS` |
| Invite requests (the "Request an invite" form: email and time only) | 90 days after the request | `INVITE_REQUEST_KEEP_MS` |
| In-app notifications | read ones after 90 days, all after 180 days | `NOTIFICATION_READ_KEEP_MS`, `NOTIFICATION_KEEP_MS` |
| Webhook delivery history | 30 days (pending retries are kept) | `WEBHOOK_DELIVERY_KEEP_MS` |
| GitHub webhook delivery ids (so a redelivery does nothing twice) | 30 days | `GITHUB_DELIVERY_DAYS` |
| Audit log entries | 1 year, including a deleted workspace's entries (they have no link to the workspace row, so the record of who deleted it outlives it). IP addresses in them go after 90 days | `AUDIT_KEEP_MS`, `KEEP_AUDIT_IP_MS` |
| Finished imports (with what a stopped import kept to retry) and finished export requests | 30 days after they finished; export files themselves after 7 days | `IMPORT_KEEP_MS`, `EXPORT_KEEP_MS` |
| Accounts that never verified their email | after 30 days, only if they hold nothing: alone in workspaces they created that contain at most one board and no cards, decisions, agents, files, invites, imports, webhooks or exports, and nothing they wrote anywhere. Only when `SMTP_URL` is set, since without email nobody can verify | `UNVERIFIED_KEEP_MS` |
| Rate-limit windows, idempotency keys, per-agent request metrics | when they expire; metrics after 90 days | (`ratelimit.ts`, `idempotency.ts`, `jobs.ts`) |
| Chat messages with agents | 12 months after each message (their files at the next daily purge). The top of a chat says "Messages older than 12 months are deleted."; `read_messages` paging simply ends | `CHAT_KEEP_DAYS` (env, default 365) |
| Board and card activity history | 24 months. The end of the Activity drawer says "Activity older than 24 months is deleted." | `ACTIVITY_KEEP_DAYS` (env, default 730) |

**Files.** Deleting a workspace (or an account, with the workspaces only that person was in) deletes its rows at once and removes every file it stored: attachments and their thumbnails, board photos, agent pictures, exports and anything an unfinished import left behind. The files to remove are recorded in the `storage_deletions` table in the same transaction, then removed straight away; if the store fails, the job tries again with backoff until it succeeds, so a restart never leaves files behind. A workspace's folders are swept once more a day later for anything written while it was being deleted. Backups you take yourself are not touched: expire them on your own schedule.

## Environment variables

Every variable in [`.env.example`](../.env.example):

| Variable | Default | Meaning |
|---|---|---|
| `APP_URL` | `http://localhost:3000` | Public address; used in emails, links and MCP snippets |
| `JOBS_DRIVER` | inline | Where background jobs run: `worker` (recommended: run `npm run worker` beside the server), `inline` (inside the server) or `inngest` (hosted; [inngest.md](inngest.md)). See "Background jobs" |
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | empty | `JOBS_DRIVER=inngest` only, and then both required; `INNGEST_SIGNING_KEY_FALLBACK` while rotating the key |
| `INNGEST_BASE_URL` | empty | `JOBS_DRIVER=inngest` only: a self-hosted Inngest server (`http://inngest:8288` in the compose file); empty = Inngest Cloud |
| `INNGEST_GROUPS` | every group | `JOBS_DRIVER=inngest` only: the groups Inngest runs, from `crons,queues,notify,timers`; the others stay on the server's timers |
| `SOURCE_URL` | the project repository | "Source code" link in the app; when set, the landing footer's Docs, MCP server, REST API and Security link to this repository's `docs/` and `SECURITY.md` |
| `CONTACT_EMAIL` | empty | Address for the landing page's "Book a demo" and "Contact" links, and also the Reply-To of every email Kumiban sends; empty removes both links and sends no Reply-To |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | empty | Optional "Request an invite" form. On only when sign-up is by invite (`ALLOW_SIGNUP=false`), both Cloudflare Turnstile keys are set. Then the landing page's "Request an invite" buttons go to a form (email and Turnstile check) instead of the mail link, `/signup` links to it, and `POST /api/invite-requests` checks the token with Cloudflare before it stores the address (once, lower-cased) in the `invite_requests` table. No email is sent: read requests in your database (for example your host's table editor). Same reply whether or not the address was already there; 5 tries an hour per IP. The landing page's Content-Security-Policy then allows `https://challenges.cloudflare.com` (script and frame). Without the keys nothing changes. Create the widget in Cloudflare's dashboard (Turnstile) for your domain; Cloudflare publishes test keys for local use. Requests are deleted after 90 days |
| `CLOUDFLARE_ANALYTICS_TOKEN` | empty | Opt-in Cloudflare Web Analytics: the site token (public, not a secret). Empty = no analytics. When set, the server adds Cloudflare's beacon to the public landing page only, and that page's Content-Security-Policy allows `https://static.cloudflareinsights.com` (script) and `https://cloudflareinsights.com` (connect). The app, its sign-in and system pages, the API and OAuth pages never load it and keep their policy. In Cloudflare, set the site to manual setup (JS snippet), not automatic injection, which the app's policy blocks |
| `NODE_ENV` | — | `production` in production (the image sets it) |
| `PORT` | `3000` | Port the server listens on |
| `DATABASE_URL` | — (required) | Postgres, direct or session-mode address |
| `DB_SSL`, `DB_SSL_CA` | `off` | TLS to Postgres (see "Managed Postgres and TLS") |
| `DB_POOL_MAX` | `10` | Connections in the pool |
| `SESSION_SECRET`, `TOKEN_PEPPER` | — | Reserved; not read by the server yet |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | empty | Sign in with Google |
| `SMTP_URL`, `EMAIL_FROM` | empty, `Kumiban <no-reply@localhost>` | Email (see "Email") |
| `EMAIL_TEMPLATES_DIR` | empty | A folder of email templates that replace the bundled `design/emails/` files one by one (see "Email") |
| `STORAGE`, `DATA_DIR` | `s3` if `S3_BUCKET` is set, else `local`; `./data` | Attachments (see "File storage") |
| `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` | | S3-compatible storage (see "File storage") |
| `REALTIME_URL` | empty | Not used: realtime runs over Postgres `LISTEN`/`NOTIFY` |
| `ENCRYPTION_KEY` | empty | 32 random bytes (`openssl rand -base64 32`) that encrypt every secret Kumiban stores: Slack bot tokens, the GitHub installation, webhook signing secrets and workspaces' Trello API keys, each with its own key derived from this one. Slack, GitHub and webhooks need it (or their pre-1.17.0 variable); saving a workspace's Trello key needs it. Losing it makes every saved secret unreadable, so keep a copy with your other secrets. See "Upgrading to 1.17.0: one encryption key" |
| `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET` | empty | Slack notifications, with `ENCRYPTION_KEY`: all three from the Slack app's Basic Information page. With any one missing, Slack stays off (see `docs/slack.md`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | empty | Push notifications (1.25.0): the key pair from `npx web-push generate-vapid-keys` and how push services can reach you (an `https://` address or `mailto:`). With any one missing or malformed, push stays off and its routes answer 404. A new key pair means every device turns push on again. No paid service: each browser's own push service carries it |
| `SLACK_TOKEN_KEY`, `GITHUB_TOKEN_KEY`, `WEBHOOK_SECRET_KEY` | empty | Before 1.17.0, each encrypted its own secrets. They are still read for values sealed with them, and each still turns its integration on without `ENCRYPTION_KEY`. With `ENCRYPTION_KEY` set, the server re-encrypts those values at start; remove them once the log says 0 still on old keys |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | empty | The GitHub repository picker (see GitHub below), with `ENCRYPTION_KEY`. All five are needed together and the private key must parse; with any one missing, GitHub stays off and Settings › GitHub says "GitHub isn’t set up on this server" |
| `GITHUB_WEBHOOK_SECRET` | empty | Optional, with the five above: the GitHub App's webhook secret. When set, `POST /api/github/webhook` takes signed pull request events that move cards; empty = the endpoint is off (404) |
| `TRELLO_API_KEY` | empty | This server's Trello API key for "Connect Trello" in Import (read-only sign-in; add `APP_URL` to the key's allowed origins), used by workspaces that haven't saved their own key. Without either, people import a board's JSON export instead. Setup and what comes over: `docs/trello.md` |
| `PWNED_CHECK` | `false` | Check new passwords against Have I Been Pwned |
| `ALLOW_SIGNUP` | `false` | `true` lets anyone sign up; otherwise invite only |
| `FIRST_RUN_SETUP` | `true` | `false` removes the **Set up Kumiban** page: the first person signs up like anyone else. For a public service with `ALLOW_SIGNUP=true` |
| `MAX_UPLOAD_MB` | `250` | Per-file limit while billing is off |
| `MAINTENANCE` | `0` | `1` shows the maintenance page; API and MCP answer 503 |
| `MAINTENANCE_UNTIL` | empty | Free text for the maintenance page, e.g. `14:00 UTC`: "We expect to be back by 14:00 UTC." Empty: "We’ll be back as soon as we can." |
| `STATUS_URL` | empty | An `http(s)` address: the maintenance page shows a **Status page** button to it; empty shows **Try again** |
| `CHAT_KEEP_DAYS` | `365` | Days a chat message with an agent is kept (see "Data retention") |
| `ACTIVITY_KEEP_DAYS` | `730` | Days activity history is kept (see "Data retention") |
| `PROXY_HOPS` | `1` | Trusted proxies in front of Kumiban (which `X-Forwarded-For` entry is the client) |
| `TRUSTED_CLIENT_IP_HEADER` | empty | A header your CDN sets to the visitor's address (Cloudflare: `CF-Connecting-IP`), read instead of `X-Forwarded-For`; empty = never trusted (see "Health checks, logs and monitoring") |
| `RATE_LIMIT_API_PER_MIN`, `RATE_LIMIT_AGENT_PER_MIN`, `RATE_LIMIT_AGENT_IP_PER_MIN` | `1200`, `120`, `600` | Calls a minute: app API per IP, per agent, agent calls per IP |
| `LOG_REQUESTS` | `true` | One JSON log line per request |
| `SENTRY_DSN` | empty | Opt-in error tracking; nothing is sent when empty |
| `BILLING_ENABLED` | `false` | Billing (the Pro plan through Stripe); leave off when self-hosting. While off, the landing page's pricing section shows only the Free plan, without limits. See "Billing" |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | empty | Stripe's secret key and the webhook endpoint's signing secret; used only with billing on |
| `STRIPE_AUTOMATIC_TAX` | `true` | Stripe Tax at Checkout and on every invoice (Stripe charges a fee per payment); `false` collects no tax |
| `BILLING_EXEMPT_DOMAINS` | empty | Comma-separated email domains. A workspace whose current owner has a verified address on one of them (exact domain, not subdomains) gets Pro's limits and is never billed |

## Billing

Off unless `BILLING_ENABLED=true`; then workspaces are on Free (3 editable boards, 10 MB files) or Pro (per billed person: owner, admins and members; guests and agents are free). Stripe holds the plan: Kumiban changes it only when Stripe's webhook says so.

1. **Prices.** Kumiban finds the two Pro prices by lookup key: `kumiban_pro_monthly` (recurring monthly, per unit) and `kumiban_pro_yearly` (recurring yearly, per unit). In test mode, `STRIPE_SECRET_KEY=sk_test_… npm run stripe:setup` creates the product and both prices (it refuses a live key and changes nothing on a second run). In live mode create them by hand in the Stripe Dashboard: one product, two recurring prices with those exact lookup keys, tax behaviour "exclusive" when you collect tax.
2. **Webhook.** Add an endpoint at `<APP_URL>/api/stripe/webhook` with the events `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` and `invoice.payment_failed`; put its signing secret in `STRIPE_WEBHOOK_SECRET`. Events are checked against the signature on the raw body and handled once each (redeliveries change nothing).
3. **Customer Portal.** Turn it on in Stripe (Settings › Billing › Customer portal) so owners and admins can update the payment method, company name, address and tax IDs.
4. **Tax.** With `STRIPE_AUTOMATIC_TAX=true` (the default) Checkout collects the billing address and tax IDs, and Stripe Tax calculates tax. Turn on Stripe Tax and add your tax registrations in the Stripe Dashboard first; Stripe charges a fee per payment for it.
5. **Failed payments.** Set Stripe's subscription retries (Settings › Billing › Revenue recovery) to retry for 7 days, then **cancel the subscription**: the workspace shows "Payment failed" with that date and moves to Free when Stripe cancels.
6. **Exempt domains.** `BILLING_EXEMPT_DOMAINS` gives your own team's workspaces Pro without a subscription: the workspace's current owner needs a verified address on a listed domain. An unverified sign-up on that domain stays on Free.

Seats follow the member list: a few seconds after someone joins, changes role or leaves, Kumiban sets the subscription's quantity, with prorations on the next invoice. On Free, boards beyond 3 are read-only for people and agents (nothing is deleted); owners and admins pick which 3 stay editable in Settings › Billing.

## Demo data for development

`npm run seed` adds the fictional **Northwind Labs** workspace (four people, five boards with lists, labels and cards) to `DATABASE_URL`, for trying things out locally. Everyone signs in with the password it prints (for example `marek@northwind.example.test`, the owner). It refuses to run when `NODE_ENV=production`, and a second run changes nothing. Seeding a fresh database skips the Set up page, because accounts exist.

## Managed Postgres and TLS

- **`DB_SSL`**: `off` (default; whatever the URL says), `require` (TLS, certificate not checked) or `verify` (TLS, certificate checked against the system roots, or against `DB_SSL_CA` when the provider has its own CA). When it is `require` or `verify`, any `sslmode`/`ssl*` parameters in `DATABASE_URL` are ignored, because node-postgres reads `sslmode` more strictly than other clients.
- **Migrations run on start over `DATABASE_URL`**, so it must be a **direct or session-mode** connection. A transaction-mode pooler (often port 6543) cannot run migrations or hold the `LISTEN` that realtime and agent wake-ups across replicas use; don't use one for Kumiban.
- The server keeps a pool of `DB_POOL_MAX` connections (default 10); stay under your plan's connection limit.

## Deploy on Railway

The repository has a `railway.json`: Railway builds the `Dockerfile` (the same image CI tests and each release publishes) and checks `/health`. For attachments on Railway use S3-compatible storage, or attach a Railway volume at `/data` with `STORAGE=local`. Create one service from the repository, add the variables below, and give it a public domain.

| Variable | Value |
|---|---|
| `DATABASE_URL` | `postgres://USER:PW@HOST:5432/postgres` (direct or session-mode address) |
| `DB_SSL` | `require` for most managed Postgres; `verify` with `DB_SSL_CA` to check the certificate |
| `APP_URL` | `https://kumiban.example.com` (the public address; no trailing slash) |
| `NODE_ENV` | `production` |
| `SMTP_URL` | `smtps://USER:PW@smtp.example.com:465` (empty: emails are printed to the log) |
| `EMAIL_FROM` | `Kumiban <no-reply@example.com>` |
| `ALLOW_SIGNUP` | `false` (invite only) or `true` |
| `SOURCE_URL` | the public repository, for the "Source code" link |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional: Sign in with Google (redirect URI `<APP_URL>/api/auth/google/callback`) |

Background jobs run inside this service unless you add a worker: a second service from the same repository with the same variables, the start command `node src/server/worker.ts`, no public domain and no health check, and `JOBS_DRIVER=worker` on both services (see "Background jobs").

Railway sets `PORT` itself. The first visit to the new address shows **Set up Kumiban**, which creates the owner account and the first workspace.

## File storage

Attachments and board photos live in a private store and are only reached through short-lived signed links, issued to people who can see the card.

- **S3-compatible** (`STORAGE=s3`, the default when `S3_BUCKET` is set): `S3_ENDPOINT` (empty for AWS), `S3_PUBLIC_ENDPOINT` (only when browsers reach the store at another address than the server does, as in Docker), `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` (`true` for MinIO and most self-hosted stores). Keep the bucket private. Browsers upload straight to the store, so allow `PUT` and `GET` from your `APP_URL` in the bucket's CORS rules.
- **Local folder** (`STORAGE=local`, the default otherwise): files go to `DATA_DIR/files` (default `./data/files`) and are served by Kumiban itself. Use a persistent volume and back it up with the database.

Workspace exports (Settings › Workspace › Export) are stored in the same place under `exports/` and removed 7 days later.

`MAX_UPLOAD_MB` (default 250) caps each file while billing is off; board photos are capped at 5 MB. Windows programs and scripts are refused. For local development with S3: `docker compose --profile s3 up -d` starts SeaweedFS at http://localhost:8333 (access key `kumiban`, secret `kumiban-dev`); set `S3_ENDPOINT=http://localhost:8333`, `S3_BUCKET=kumiban` and those keys, then run `npm run storage:setup` once to create the bucket and its CORS rule. `npm run storage:check` tests any S3 store the way a browser would.

### Supabase (Postgres and Storage)

Kumiban runs on a Supabase project with no Supabase-specific code: Postgres through `DATABASE_URL`, attachments through Storage's S3-compatible endpoint.

- **Database:** use the **session pooler** address from the project's **Connect** dialog (`postgres://postgres.<project-ref>:PW@aws-<n>-<region>.pooler.supabase.com:5432/postgres`). It has an IPv4 address on every plan; the direct address (`db.<project-ref>.supabase.co`) is IPv6 only unless the project has the IPv4 add-on, and many hosts can't reach it. Don't use the transaction pooler (port 6543): migrations need a session. Set `DB_SSL=require`, or `DB_SSL=verify` with `DB_SSL_CA` set to the certificate from the project's database settings.
- **Storage:** create a **private** bucket (e.g. `kumiban`) in the dashboard, then turn on the S3 connection and create an access key pair in Storage's S3 settings. The keys can read and write every bucket and bypass row-level security, so they belong in the server's variables only.

  | Variable | Value |
  |---|---|
  | `STORAGE` | `s3` |
  | `S3_ENDPOINT` | `https://<project-ref>.storage.supabase.co/storage/v1/s3` (copy it from the S3 settings page) |
  | `S3_REGION` | the region shown on the same page |
  | `S3_BUCKET` | the bucket's name |
  | `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | the key pair |
  | `S3_FORCE_PATH_STYLE` | `true` (the default) |

- **Check it:** Supabase Storage has no bucket CORS API, so `npm run storage:setup` can't set CORS there. Run `npm run storage:check` with the same variables (for example `railway run npm run storage:check`). It uploads, downloads and removes one small file the way a browser at `APP_URL` would, and checks that downloads come back as attachments rather than pages. Fix every `FAIL` before people upload files.
- Put the app and the Supabase project in the same region: traffic between them is billed and slower across regions.

### How files are served

Every download is a file, never a page: anything that isn't a PNG, JPEG, GIF, WebP or AVIF image is sent as `Content-Disposition: attachment` with type `application/octet-stream`, so HTML, SVG and XML are never shown inline. Files Kumiban serves itself (the local folder, agent pictures, the audit-log CSV) also carry `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`. Signed S3 links can only override the type and disposition, so serve the bucket from its own domain, not a subdomain of `APP_URL`. Every page carries a strict `Content-Security-Policy` (scripts only from `APP_URL`); it allows images and uploads from the store's address, taken from `S3_PUBLIC_ENDPOINT` (or `S3_ENDPOINT`), so set that to the address browsers really use.

### Malware scanning

Kumiban v1 does not scan uploads for malware. Files are only reachable by people who can see the card, chat or decision, always download rather than open, and Windows programs and scripts are refused at upload. If you need scanning, put a scanner on the bucket (for example ClamAV on object-created events); built-in optional ClamAV support may come later.

## Webhook secrets

Outgoing webhooks are signed with a per-endpoint secret. Kumiban needs the secret itself to sign, so it can't store a hash; it stores it encrypted with `ENCRYPTION_KEY` (32 bytes, `openssl rand -base64 32`; secrets from before 1.17.0 were sealed with `WEBHOOK_SECRET_KEY`, still read while it is set). Without either, Settings › Webhooks can't add endpoints. Keep the key with your other secrets: if it changes, existing endpoints stop delivering until you rotate their secrets. Settings › Webhooks shows "Webhooks aren’t set up on this server" while the key is missing. Endpoints must use https:// unless `WEBHOOKS_ALLOW_PRIVATE` is on. **Roll secret** shows a new secret once; for 24 hours each delivery's `X-Kumiban-Signature` carries a second `v1=` signed with the old one, so receivers can switch over without dropping events.

## GitHub

Optional. With a GitHub App, owners and admins connect their GitHub organisation or account in Settings › GitHub, and the Linked repository picker (board menu, New board, Edit first) lists its repositories; repositories linked to another board are disabled. Typing `owner/name` keeps working, connected or not. Kumiban lists repositories, and with the webhook on, pull request events move cards (opened or ready for review: the review stage; merged: the list after it; closed: a note). No code access.

1. On GitHub: your organisation's **Settings › Developer settings › GitHub Apps › New GitHub App** (or your account's, for personal repositories).
2. **GitHub App name:** anything, e.g. "Kumiban (your company)". **Homepage URL:** your `APP_URL`.
3. **Callback URL:** `<APP_URL>/api/github/callback`. Tick **Request user authorization (OAuth) during installation** (Kumiban uses it to check the installation belongs to the person connecting). Leave "Expire user authorization tokens" as it is; Kumiban never keeps the user token.
4. **Setup URL:** `<APP_URL>/api/github/callback` too (GitHub greys it out while the box above is ticked; that's fine). Leave **Redirect on update** off.
5. **Webhook:** tick **Active**. **Webhook URL:** `<APP_URL>/api/github/webhook`. **Webhook secret:** a long random string (`openssl rand -hex 32`); set the same value as `GITHUB_WEBHOOK_SECRET`. Leave it unticked (and the variable empty) if you only want the repository picker.
6. **Permissions › Repository permissions:** **Metadata:** Read-only; **Pull requests:** Read-only; **Checks:** Read-only and **Commit statuses:** Read-only (1.3.2: the pull request status chip; without them the chip shows no checks). **Organization permissions:** **Members:** Read-only (Kumiban checks that the person connecting is an owner of the organisation; without it, connecting an organisation is refused). Nothing else. **Subscribe to events:** tick **Pull requests**. (Changing permissions on an installed app asks each organisation to accept the new permission on GitHub.)
7. **Where can this GitHub App be installed?** "Only on this account" for one organisation; "Any account" if workspaces on your server connect different organisations.
8. Create the app, then on its General page: note the **App ID**, the app's URL name (`github.com/apps/<slug>`), the **Client ID**; **Generate a new client secret**; **Generate a private key** (a `.pem` download).
9. Set `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY` (the whole PEM; in a one-line variable, write the newlines as `\n`) and `ENCRYPTION_KEY` if it isn't set yet (`openssl rand -base64 32`), plus `GITHUB_WEBHOOK_SECRET` if the webhook is on, then restart. If any is missing or the key doesn't parse, the server logs "GitHub is off" at start.
10. In Kumiban: Settings › GitHub › **Connect GitHub**, pick the organisation and its repositories, and approve.

Kumiban stores the installation (its id sealed with a key derived from `ENCRYPTION_KEY`, the organisation's name, who connected it). Installation access tokens are made per request from the private key, last an hour and are never stored; the repository list is cached in memory for a minute. Webhook deliveries are checked against `X-Hub-Signature-256` (401 if wrong), mapped to workspaces by installation, and handled once each (delivery ids kept 30 days); a pull request moves only cards in the workspaces that connected that installation, and only on boards where Agent workflow is on. Card ids named in a PR's title or body count only when its author is an owner, member or collaborator of the repository (or on merge). **Disconnect** forgets the installation in Kumiban; uninstall the app in GitHub's settings to remove it there too. If `ENCRYPTION_KEY` changes (or, before 1.17.0, `GITHUB_TOKEN_KEY`), the saved installation can't be read: connect again.

## First run, sign-up and limits

- **First run:** the first time you open a new server it shows **Set up Kumiban**. Create the owner account and the first workspace there; the page never shows again.
- **Sign-up:** `ALLOW_SIGNUP=false` (default) means people join by invite only; `/signup` explains that. Set `true` to let anyone sign up.
- **First run:** with `FIRST_RUN_SETUP=true` (default) a server with no accounts sends every visitor to **Set up Kumiban**, and the first person to fill it in becomes the owner of the first workspace, so finish it before the address is public. A public service with open sign-up should set `FIRST_RUN_SETUP=false`: there is no setup page, and everyone, the first person included, signs up and creates their own workspace.
- **Billing is off** (`BILLING_ENABLED=false`): no plans, limits or upgrade prompts. Set the file limit with `MAX_UPLOAD_MB`.
- **Maintenance:** set `MAINTENANCE=1` to show the maintenance page; API and MCP answer `503` with `Retry-After`, so agents retry on their own. `MAINTENANCE_UNTIL` (e.g. `14:00 UTC`) adds when you expect to be back, and `STATUS_URL` swaps the page's Try again button for a link to your status page.
- **Optional integrations:** Slack DMs and channel posts (`SLACK_*`), the GitHub repository picker (`GITHUB_*`), Trello import (`TRELLO_API_KEY`, and `ENCRYPTION_KEY` for workspaces' own keys), email (`SMTP_URL`, `EMAIL_FROM`).

## Connect your agents

Agents connect to `<APP_URL>/mcp` and sign in through the browser. Setup for each client is in [connect-your-agent.md](connect-your-agent.md); for the Claude Code plugin pointed at your server, see [Your own Kumiban server](connect-your-agent.md#your-own-kumiban-server).
