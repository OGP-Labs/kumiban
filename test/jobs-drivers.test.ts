// SPDX-License-Identifier: FSL-1.1-MIT
// background job drivers. Handlers, JOBS_DRIVER parsing, which timers the web process starts, the NOTIFY
// signals between processes, and the Inngest functions' wiring on a fake client (no network, no SDK).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import { closeMemoryDatabases, memory } from "../src/server/db/index.ts";
import { jobsFrom, readEnv } from "../src/server/env.ts";
import { startRunners, webTimerGroups } from "../src/server/jobs.ts";
import { handlers } from "../src/server/handlers.ts";
import type { Handler } from "../src/server/handlers.ts";
import { configureJobEvents, GROUP_OF, JOB_GROUPS, jobEvent, jobSignal, kickImports, shareTrelloToken } from "../src/server/job-events.ts";
import type { JobName } from "../src/server/job-events.ts";
import { CRONS, QUEUES, defineFunctions } from "../src/server/inngest.ts";
import type { ClientLike, FnConfig, FnContext, Trigger } from "../src/server/inngest.ts";
import { recordUndo } from "../src/server/removals.ts";
import { queueFiles } from "../src/server/storage-deletions.ts";
import { removals, storageDeletions, unsubscribeTokens } from "../src/server/db/schema.ts";

after(async () => { configureJobEvents({ driver: "inline" }); await closeMemoryDatabases(); });

/* ---------- JOBS_DRIVER ---------- */
test("JOBS_DRIVER: unset is inline; worker; inngest needs both keys; INNGEST_GROUPS picks groups", () => {
  assert.deepEqual(jobsFrom({}), { jobsDriver: "inline", inngest: null }, "an upgrade with nothing set keeps every job running in the web process");
  assert.deepEqual(jobsFrom({ JOBS_DRIVER: " " }), { jobsDriver: "inline", inngest: null });
  assert.equal(jobsFrom({ JOBS_DRIVER: "worker" }).jobsDriver, "worker");
  assert.equal(jobsFrom({ JOBS_DRIVER: "worker", INNGEST_EVENT_KEY: "e" }).inngest, null, "keys are ignored with other drivers");
  assert.throws(() => jobsFrom({ JOBS_DRIVER: "cron" }), /JOBS_DRIVER must be inline, worker or inngest/);
  assert.throws(() => jobsFrom({ JOBS_DRIVER: "inngest" }), /needs INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY/);
  assert.throws(() => jobsFrom({ JOBS_DRIVER: "inngest", INNGEST_EVENT_KEY: "e" }), /INNGEST_SIGNING_KEY/);
  const all = jobsFrom({ JOBS_DRIVER: "inngest", INNGEST_EVENT_KEY: "e", INNGEST_SIGNING_KEY: "signkey-prod-x" });
  assert.deepEqual(all.inngest, { eventKey: "e", signingKey: "signkey-prod-x", signingKeyFallback: "", groups: [...JOB_GROUPS], baseUrl: "" }, "no base URL: Inngest Cloud");
  // a self-hosted Inngest server (the compose file's inngest profile)
  const own = { JOBS_DRIVER: "inngest", INNGEST_EVENT_KEY: "e", INNGEST_SIGNING_KEY: "0123abcd" };
  assert.equal(jobsFrom({ ...own, INNGEST_BASE_URL: "http://inngest:8288/" }).inngest?.baseUrl, "http://inngest:8288");
  assert.equal(jobsFrom({ ...own, INNGEST_BASE_URL: " " }).inngest?.baseUrl, "");
  assert.throws(() => jobsFrom({ ...own, INNGEST_BASE_URL: "inngest:8288" }), /INNGEST_BASE_URL must be an http\(s\) address/);
  assert.throws(() => jobsFrom({ ...own, INNGEST_BASE_URL: "ftp://inngest" }), /INNGEST_BASE_URL/);
  assert.deepEqual(jobsFrom({ JOBS_DRIVER: "inngest", INNGEST_EVENT_KEY: "e", INNGEST_SIGNING_KEY: "s", INNGEST_GROUPS: "crons, queues,crons" }).inngest?.groups, ["crons", "queues"]);
  assert.throws(() => jobsFrom({ JOBS_DRIVER: "inngest", INNGEST_EVENT_KEY: "e", INNGEST_SIGNING_KEY: "s", INNGEST_GROUPS: "crons,mail" }), /INNGEST_GROUPS/);
  assert.equal(readEnv({}).jobsDriver, "inline");
});

test("the web process starts every timer inline, none with worker, and only the groups Inngest doesn't run yet", async () => {
  assert.deepEqual(webTimerGroups(jobsFrom({})), [...JOB_GROUPS]);
  assert.deepEqual(webTimerGroups(jobsFrom({ JOBS_DRIVER: "worker" })), []);
  assert.deepEqual(webTimerGroups(jobsFrom({ JOBS_DRIVER: "inngest", INNGEST_EVENT_KEY: "e", INNGEST_SIGNING_KEY: "s" })), []);
  assert.deepEqual(webTimerGroups(jobsFrom({ JOBS_DRIVER: "inngest", INNGEST_EVENT_KEY: "e", INNGEST_SIGNING_KEY: "s", INNGEST_GROUPS: "crons" })), ["queues", "notify", "timers"]);
  // every job and runner part belongs to a group, so skipping all four starts no timer at all
  const h = await harness();
  const real = globalThis.setInterval;
  let started = 0;
  globalThis.setInterval = ((fn: () => void, ms?: number) => { started++; return real(fn, ms); }) as typeof setInterval;
  try {
    const deps = { db: h.db, env: h.env, mailer: h.mailer, storage: h.storage, webhooks: { sender: { post: async () => ({ status: 200 }) }, appUrl: h.env.appUrl } };
    const none = startRunners(deps, new Set(JOB_GROUPS));
    assert.equal(started, 0, "worker or inngest driver: the web process starts no timers");
    none.stop();
    const all = startRunners(deps);
    assert.equal(started, 4, "inline: the jobs, the fast jobs, notifications and imports");
    all.stop();
    await new Promise((r) => setTimeout(r, 300)); // let the first ticks finish before the database closes
  } finally { globalThis.setInterval = real; }
});

/* ---------- handlers ---------- */
test("handlers: each job is a plain function of deps, the time and an optional row", async () => {
  const h = await harness();
  const now = h.clock.now();
  const deps = { db: h.db, now: h.clock.now, env: h.env, mailer: h.mailer, storage: h.storage };
  assert.deepEqual(Object.keys(handlers).sort(), Object.keys(GROUP_OF).sort(), "one handler per job");
  // the unsubscribe-token prune (a cron)
  const userId = (await setUp(h)).user.id as string;
  await h.db.insert(unsubscribeTokens).values([{ tokenHash: "old", event: "ask", userId, createdAt: new Date(now.getTime() - 400 * 86400e3) }, { tokenHash: "new", event: "ask", userId, createdAt: now }]);
  assert.deepEqual(await handlers["unsubscribe-prune"](deps, now), { unsubscribeTokens: 1 });
  assert.deepEqual((await h.db.select({ t: unsubscribeTokens.tokenHash }).from(unsubscribeTokens)).map((r) => r.t), ["new"]);
  // storage deletions: a payload names the one row to remove; others stay queued
  await h.storage.put("ws/a", new Uint8Array([1]), "text/plain");
  await h.storage.put("ws/b", new Uint8Array([2]), "text/plain");
  const [a, b] = await queueFiles(h.db, ["ws/a", "ws/b"], now);
  assert.deepEqual(await handlers["storage-deletions"](deps, now, { id: a! }), { filesRemoved: 1, fileRemovalsFailed: 0 });
  assert.deepEqual((await h.db.select({ id: storageDeletions.id }).from(storageDeletions)).map((r) => r.id), [b]);
  // jobs that need a mailer say so instead of running half-configured
  await assert.rejects(handlers.reminders({ db: h.db, now: h.clock.now }, now), /needs a mailer/);
});

/* ---------- signals between processes ---------- */
test("jobEvent is a no-op unless the inngest driver runs the group; committed rows reach every listener", async () => {
  const { db, listen } = await memory();
  const heard: string[] = [];
  await listen((p) => heard.push(p));
  configureJobEvents({ driver: "worker" });
  await jobEvent(db, "removal.scheduled", { id: "r1" });
  await shareTrelloToken(db, "imp", "tok");
  await kickImports(db);
  configureJobEvents({ driver: "inngest", groups: ["crons"] });
  await jobEvent(db, "removal.scheduled", { id: "r2" }); // timers aren't Inngest's yet
  configureJobEvents({ driver: "inngest", groups: ["timers"] });
  await db.transaction(async (tx) => { await jobEvent(tx, "removal.scheduled", { id: "r3", ws: "w", at: "2026-12-08T12:00:10.000Z" }); });
  await new Promise((r) => setTimeout(r, 20));
  const sigs = heard.map(jobSignal).filter(Boolean);
  assert.deepEqual(sigs, [{ trello: { id: "imp", token: "tok" } }, { kick: "imports" }, { job: "removal.scheduled", data: { id: "r3", ws: "w", at: "2026-12-08T12:00:10.000Z" } }]);
  configureJobEvents({ driver: "inline" });
  await shareTrelloToken(db, "imp2", "tok2");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(heard.map(jobSignal).filter(Boolean).length, 3, "inline (one process) never sends tokens over the channel");
  assert.equal(jobSignal(JSON.stringify({ type: "board", ws: "w" })), null, "the Hub's events aren't job signals");
  assert.equal(jobSignal(JSON.stringify({ job: "nope", data: { id: "x" } })), null);
});

test("a producer's event goes out with its transaction: recordUndo announces the removal timer", async () => {
  const h = await harness();
  const { workspaceId, user } = await setUp(h);
  configureJobEvents({ driver: "inngest" });
  try {
    const sent: unknown[] = [];
    const exec = h.db.execute.bind(h.db);
    const spy = new Proxy(h.db, { get: (t, k, r) => (k === "execute" ? ((q: Parameters<typeof exec>[0]) => { sent.push(q); return exec(q); }) : Reflect.get(t, k, r)) });
    const u = await recordUndo(spy, workspaceId, user.id, { id: user.id, name: "Ana" }, { kind: "invite" }, h.clock.now());
    assert.equal(sent.length, 1);
    assert.ok((await h.db.select().from(removals).where(eq(removals.id, u.id))).length);
  } finally { configureJobEvents({ driver: "inline" }); }
});

/* ---------- Inngest functions on a fake client ---------- */
type Made = { config: FnConfig; trigger: Trigger; run: (ctx: FnContext) => Promise<unknown> };
const fakeClient: ClientLike<Made> = { createFunction: (config, run) => ({ config, trigger: config.triggers[0]!, run }) };
// a step runner: run() runs at once; sleepUntil waits for the test to release it (or a cancel to drop it)
function stepper() {
  const sleeps: { at: string; go: () => void }[] = [];
  return {
    sleeps,
    step: { run: (_id: string, fn: () => Promise<unknown>) => fn(), sleepUntil: (_id: string, at: string) => new Promise<void>((go) => { sleeps.push({ at, go }); }) },
  };
}
function stubs() {
  const calls: { job: JobName; id?: string }[] = [];
  const one = (j: JobName): Handler => async (_d, _n, p) => { calls.push({ job: j, ...(p ? { id: p.id } : {}) }); return { n: 1 }; };
  const hs = {} as Record<JobName, Handler>;
  for (const j of Object.keys(GROUP_OF) as JobName[]) hs[j] = one(j);
  return { calls, hs };
}

test("every Inngest function wraps its handler; groups pick which are served", async () => {
  const h = await harness();
  const deps = { db: h.db, now: h.clock.now, env: h.env, mailer: h.mailer, storage: h.storage };
  const { calls, hs } = stubs();
  const fns = defineFunctions(fakeClient, deps, JOB_GROUPS, hs);
  assert.equal(fns.length, CRONS.length + QUEUES.length);
  assert.deepEqual(defineFunctions(fakeClient, deps, ["crons"], hs).map((f) => f.config.id), ["purge-deleted", "purge-audit-ips", "prune-limits", "retention", "unsubscribe-prune", "due-dates"]);
  // crons (and the safety nets) call each of their handlers once
  for (const f of fns.filter((x) => "cron" in x.trigger)) {
    calls.length = 0;
    const s = stepper();
    await f.run({ event: { name: "inngest/scheduled.timer", data: {} }, step: s.step });
    assert.deepEqual(calls.map((c) => c.job), CRONS.find((c) => c.id === f.config.id)!.jobs, f.config.id);
  }
  // every job runs somewhere under Inngest: a cron or an event function, and a safety net for each queue and timer
  const covered = new Set([...CRONS.flatMap((c) => c.jobs), ...QUEUES.map((q) => q.job)]);
  assert.deepEqual([...covered].sort(), Object.keys(GROUP_OF).sort());
  for (const q of QUEUES) assert.ok(CRONS.some((c) => c.id.startsWith("safety-net") && c.jobs.includes(q.job)), `${q.job} has a safety net`);
  // queue functions: idempotent per row; timers: cancelled by their event
  const byId = new Map(fns.map((f) => [f.config.id, f]));
  assert.equal(byId.get("export-requested")!.config.idempotency, "event.data.id");
  assert.deepEqual(byId.get("removal-finish")!.config.cancelOn, [{ event: "kumiban/removal.undone", match: "data.id" }]);
  assert.deepEqual(byId.get("unpicked")!.config.cancelOn, [{ event: "kumiban/unpicked.picked", match: "data.key" }]);
  assert.deepEqual(byId.get("invite-reminder")!.config.cancelOn, [{ event: "kumiban/invite.closed", match: "data.id" }]);
  assert.deepEqual(byId.get("proposal-expiry")!.config.cancelOn, [{ event: "kumiban/proposal.settled", match: "data.id" }]);
  assert.deepEqual(byId.get("export-requested")!.trigger, { event: "kumiban/export.requested" });
});

test("a removal timer sleeps until the undo window ends, runs the handler once, and a cancel drops it", async () => {
  const h = await harness();
  const { workspaceId, user } = await setUp(h);
  const deps = { db: h.db, now: h.clock.now, env: h.env, mailer: h.mailer, storage: h.storage };
  const { calls, hs } = stubs();
  const fn = defineFunctions(fakeClient, deps, ["timers"], hs).find((f) => f.config.id === "removal-finish")!;
  const u = await recordUndo(h.db, workspaceId, user.id, { id: user.id, name: "Ana" }, { kind: "invite" }, h.clock.now());
  const data = { id: u.id, ws: workspaceId, at: u.until };

  // runs: sleeps until the window ends, then the handler with the row; the row gone (the handler finished it) ends it
  const s = stepper();
  const run = fn.run({ event: { name: "kumiban/removal.scheduled", data }, step: s.step });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(s.sleeps.length, 1);
  assert.equal(s.sleeps[0]!.at, u.until);
  assert.equal(calls.length, 0, "nothing runs inside the undo window");
  h.clock.advance(10e3);
  await h.db.delete(removals).where(eq(removals.id, u.id)); // what finishRemovals does to the row
  s.sleeps[0]!.go();
  assert.deepEqual(await run, { rounds: 1 });
  assert.deepEqual(calls, [{ job: "removals", id: u.id }]);

  // cancelled: Inngest stops the run at its sleep when removal.undone matches data.id; the handler never runs
  calls.length = 0;
  const v = await recordUndo(h.db, workspaceId, user.id, { id: user.id, name: "Ana" }, { kind: "invite" }, h.clock.now());
  const s2 = stepper();
  void fn.run({ event: { name: "kumiban/removal.scheduled", data: { id: v.id, ws: workspaceId, at: v.until } }, step: s2.step });
  await new Promise((r) => setTimeout(r, 10));
  const cancel = fn.config.cancelOn![0]!;
  const undone = { name: cancel.event, data: { id: v.id, ws: workspaceId } };
  const field = cancel.match.replace(/^data\./, "") as "id";
  assert.equal(undone.data[field], v.id, "the undo event matches this run");
  assert.equal(s2.sleeps.length, 1, "the run waits at its sleep, where a cancel ends it");
  assert.equal(calls.length, 0);

  // a row already gone (undone before the event was handled) needs nothing
  const s3 = stepper();
  assert.deepEqual(await fn.run({ event: { name: "kumiban/removal.scheduled", data: { id: u.id, ws: workspaceId, at: u.until } }, step: s3.step }), { rounds: 0 });
  assert.equal(calls.length, 0);
});

test("the inngest driver serves /api/inngest through the Hono adapter and refuses unsigned runs", async () => {
  const h = await harness();
  const { inngestDriver } = await import("../src/server/inngest.ts");
  const { Hono } = await import("hono");
  const blocked: string[] = [];
  const noNet = (async (u: string | URL | Request) => { blocked.push(String(u)); throw new Error("no network in tests"); }) as typeof fetch;
  const drv = await inngestDriver({ db: h.db, now: h.clock.now, env: h.env, mailer: h.mailer, storage: h.storage }, { eventKey: "test-event-key", signingKey: "signkey-test-0123456789abcdef", signingKeyFallback: "", groups: ["crons"], baseUrl: "" }, noNet); // gitleaks:allow (a made-up test key)
  const app = new Hono().on(["GET", "PUT", "POST"], "/api/inngest", (c) => drv.handler(c));
  const intro = await app.request("http://kumiban.test/api/inngest");
  assert.equal(intro.status, 401, "the SDK answers (Hono adapter) and wants a signature even to list functions");
  const run = await app.request("http://kumiban.test/api/inngest?fnId=kumiban-retention&stepId=step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event: { name: "x", data: {} }, events: [], steps: {}, ctx: { run_id: "r", attempt: 0, stack: { stack: [], current: 0 } } }) });
  assert.equal(run.status, 401, "a call without a valid signature runs nothing");
  // relaying an event with the network down logs and returns: the safety net picks the row up
  await drv.relay("export.requested", { id: "x", ws: "w" });
  assert.ok(blocked.length >= 1);
});
