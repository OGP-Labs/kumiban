# Testing

## Unit and integration tests

`npm run test:v1` runs `test/*.test.ts` with `node --test` against an in-memory PGlite database. These tests make no
network connections: `test/net-guard.ts` loads before every file (`--import` in `test:v1` and CI) and blocks sockets,
`fetch` and DNS; `NET_GUARD_REPORT=1` logs each attempt instead of failing, to list every offender in one run.

Starting a PGlite costs about half a second, so each test process keeps the instances it started: after every test,
`test/helpers.ts` closes the databases that test opened, and closing one empties every app table and restarts its
sequences, drops its listeners and resets the session (`DISCARD ALL`) before the next test reuses it (`memory()` in
`src/server/db/index.ts`). A closed database refuses further queries, so a test can't see or write another test's
data; `test/memory-pool.test.ts` checks this. Keep a harness inside the test that uses it.

## End-to-end tests

`npm run test:e2e` runs the Playwright specs in `e2e/` (one per area of the SPEC §14 acceptance checklist) in Chromium
against the real server. They are not part of `npm run test:v1`, and CI runs them only on pushes to `main`, never on
pull requests: run them locally.

**Before a pull request**, run the specs your change touches on the in-memory database (below: no Postgres, Mailpit or
Docker needed), one worker, and list each spec you ran with its result in the PR body:

```sh
npm run build:web
E2E_DATABASE_URL=memory npx playwright test --workers=1 e2e/board.spec.ts e2e/chat.spec.ts
```

For a change that touches everything (the server wiring, auth, the shell), run the whole set the same way.

To run them on your own machine you need:

- a **throwaway** Postgres database in `E2E_DATABASE_URL`. It is emptied at the start of every run. The e2e server
  never reads `DATABASE_URL`, so your own database is never the one emptied.
- a Mailpit (SMTP on `E2E_SMTP_URL`, default `smtp://127.0.0.1:1025`; API on `E2E_MAILPIT_URL`, default
  `http://127.0.0.1:8025`). The specs read verification and invite links from it.
- Chromium for Playwright: `npx playwright install chromium`.
- the built web app: `npm run build:web`.

```sh
createdb kumiban_e2e
E2E_DATABASE_URL=postgres://localhost/kumiban_e2e npm run test:e2e
npm run test:e2e -- e2e/smoke.spec.ts   # one spec
```

### Without Docker: the in-memory database

`E2E_DATABASE_URL=memory` runs the e2e server on an in-memory Postgres (PGlite, as the unit tests use), with the same
server wiring as production (`src/server/start.ts`: jobs, notifications, imports and the realtime listener). Nothing to
install or empty; the data is gone when the run ends. Without `E2E_SMTP_URL` the emails are kept in memory too: the
e2e server (`e2e/server.ts`) serves them at `GET /__e2e/mail?to=<address>`, and `e2e/helpers.ts` `mail()` reads them
there instead of from Mailpit. That route exists only in the e2e server process, never in the app's own routes.

```sh
npm run build:web
E2E_DATABASE_URL=memory npx playwright test --workers=1 e2e/smoke.spec.ts
```

PGlite is a single connection in one process, so it is slower under load than a real Postgres; use one worker. The
`e2e` job in CI (on `main` and by hand, below) uses a Postgres service.

### UI fidelity screenshots

The fidelity specs (`e2e/fidelity-*.spec.ts`, inventories in `docs/fidelity/`) capture each screen from the prototype
and the app, light and dark, into `test-results/fidelity/<area>/`. They are slow and only needed when the UI changes,
so the default run leaves them out. `FIDELITY=1` runs them and nothing else; `FIDELITY_AREA` picks one area (`shell`,
`board`, `settings`, `pages`, `chat`):

```sh
FIDELITY=1 npm run test:e2e
FIDELITY=1 FIDELITY_AREA=board npm run test:e2e
```

### Measured design check

`e2e/design-check-*.spec.ts` compare the app with the prototype by computed style (spacing, type, radius, colour,
size) and write `test-results/design-check/report.md`. Like the fidelity specs they run only on demand:
`DESIGN_CHECK=1` (and `DESIGN_CHECK_AREA` for one area). See `docs/design-check.md`.

```sh
E2E_DATABASE_URL=memory DESIGN_CHECK=1 DESIGN_CHECK_AREA=board npx playwright test --workers=1
```

## What CI runs

`.github/workflows/ci.yml` keeps runner minutes down:

- **Every pull request push** (draft or ready, any base) **and every push to `main`**: `check`, about 4 minutes
  (it was 5 to 8 before the split). `static` (typecheck, web build, licences, secret scan) and the unit tests in two shards (`unit 1/2`,
  `unit 2/2`, half of the test files each) run side by side; `check` passes only when all three passed. Main's `check`
  is the gate before a release: `release.yml` checks that the release commit passed it.
- **`e2e` runs on every push to `main`**, after `check`, and never on pull requests: there it shows as skipped, which
  branch protection counts as passing. It is not part of the release gate. Before a pull request, run the specs your
  change touches locally (above).
- **`docker` never runs on its own.** It keeps its name because branch protection requires it. The Docker image is
  built by the release itself, and a release whose image fails to build doesn't deploy.
- An owner can run `e2e` or `docker` by hand: Actions › CI › Run workflow with "run_e2e" or "run_docker" on.
- **Fidelity** runs only when asked: Actions › CI › Run workflow with "fidelity" on (and optionally one area), or by
  adding the **`fidelity`** label to a pull request (each labelling runs it once). The screenshots are the `fidelity`
  artifact (7 days).
- **Design check** likewise: "design_check" on in a manual run (optionally one area), or the **`design-check`** label.
  It runs on the in-memory database, adds `report.md` to the job summary and uploads `test-results/design-check/` as
  the `design-check` artifact (7 days).

The server listens on `E2E_PORT` (default 8101). Billing rows of the checklist are skipped while billing is off.
