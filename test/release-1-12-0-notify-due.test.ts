// SPDX-License-Identifier: FSL-1.1-MIT
// 1.12.0: due-date notices. Once when the due date is tomorrow (or today, if tomorrow was missed) and once when
// it is overdue, per person, in their time zone and inside their active hours; a changed date resets them; done,
// archived and deleted cards never notify; only people who can see the board; the job runs under every driver.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { closeMemoryDatabases } from "../src/server/db/index.ts";
import { cards, dueNotices, notifications, users } from "../src/server/db/schema.ts";
import { OVERDUE_DAYS, dueWhen, localDate, sweepDueDates } from "../src/server/due-dates.ts";
import { handlers } from "../src/server/handlers.ts";
import { defaultJobs, runDue } from "../src/server/jobs.ts";
import { GROUP_OF } from "../src/server/job-events.ts";
import { CRONS, defineFunctions } from "../src/server/inngest.ts";
import type { ClientLike, FnConfig, FnContext } from "../src/server/inngest.ts";
import { ok, world } from "./release-1-12-0-notify-world.ts";
import type { W } from "./release-1-12-0-notify-world.ts";

after(() => closeMemoryDatabases());
const H = 3600e3, DAY = 24 * H;
// the world's clock starts at 2026-12-08 12:00 UTC, inside the default active hours (09:00 to 18:00 UTC)
const due = (w: W, d: string | null, card = w.cardId) => ok(w.ana.patch(`/api/cards/${card}`, { dueDate: d }));
const sweep = (w: W) => sweepDueDates(w.h.db, w.h.clock.now());
const texts = async (w: W, userId: string) => (await w.notes(userId, "due")).map((n) => n.text).sort();
async function hours(b: W["ana"], from: number, to: number) {
  const p = await ok<{ prefs: { events: Record<string, unknown>; weekdaysOnly: boolean } }>(b.get("/api/me/notifications"));
  await ok(b.put("/api/me/notifications", { events: p.prefs.events, activeFrom: from, activeTo: to, weekdaysOnly: p.prefs.weekdaysOnly }));
}

test("dates: local date in a zone, and when a due date counts as tomorrow, today or overdue", () => {
  assert.equal(localDate(new Date("2026-12-08T12:00:00Z"), "Pacific/Auckland"), "2026-12-09");
  assert.equal(localDate(new Date("2026-12-08T12:00:00Z"), "America/Los_Angeles"), "2026-12-08");
  assert.equal(localDate(new Date("2026-12-08T12:00:00Z"), "Not/AZone"), "2026-12-08", "an unknown zone is UTC");
  assert.equal(dueWhen("2026-12-09", "2026-12-08"), "tomorrow");
  assert.equal(dueWhen("2026-12-08", "2026-12-08"), "today");
  assert.equal(dueWhen("2026-12-07", "2026-12-08"), "overdue");
  assert.equal(dueWhen("2026-12-10", "2026-12-08"), null, "not yet");
  assert.equal(dueWhen("2026-12-01", "2026-12-08"), null, `more than ${OVERDUE_DAYS} days late: an old card stays quiet`);
});

test("due tomorrow: the owner and the people on the card, once; then once overdue; never again", async () => {
  const w = await world();
  await due(w, "2026-12-09");
  assert.deepEqual(await sweep(w), { dueNotices: 2 });
  assert.deepEqual(await texts(w, w.anaId), ["PAY-1 is due tomorrow: Refund flow"]);
  assert.deepEqual(await texts(w, w.marekId), ["PAY-1 is due tomorrow: Refund flow"]);
  assert.deepEqual(await sweep(w), { dueNotices: 0 }, "the same run again: nothing");
  w.h.clock.advance(DAY); // due today now: the "soon" notice already went
  assert.deepEqual(await sweep(w), { dueNotices: 0 });
  w.h.clock.advance(DAY); // overdue
  assert.deepEqual(await sweep(w), { dueNotices: 2 });
  assert.deepEqual(await texts(w, w.anaId), ["PAY-1 is due tomorrow: Refund flow", "PAY-1 is overdue: Refund flow"]);
  w.h.clock.advance(DAY);
  assert.deepEqual(await sweep(w), { dueNotices: 0 }, "overdue once");
});

test("a changed due date resets the notices; removing it stops them", async () => {
  const w = await world();
  await due(w, "2026-12-09");
  await sweep(w);
  await due(w, "2026-12-10");
  w.h.clock.advance(DAY);
  assert.deepEqual(await sweep(w), { dueNotices: 2 }, "the new date is tomorrow again");
  await due(w, "2026-12-09"); // back to the first date (now due today): it was reset, so it tells them again
  assert.deepEqual(await sweep(w), { dueNotices: 2 });
  assert.deepEqual((await w.notes(w.anaId, "due")).map((n) => n.text).at(-1), "PAY-1 is due today: Refund flow");
  await due(w, null);
  w.h.clock.advance(DAY);
  assert.deepEqual(await sweep(w), { dueNotices: 0 });
  assert.equal((await w.h.db.select().from(dueNotices)).length, 0, "notices for a date the card no longer has are gone");
});

test("time zone and active hours: each person in their own zone, only inside their hours", async () => {
  const w = await world();
  // Marek is in Auckland (01:00 on Dec 9 there), outside 09:00 to 18:00; Ana starts at 13:00 UTC
  await w.h.db.update(users).set({ timeZone: "Pacific/Auckland" }).where(eq(users.id, w.marekId));
  await hours(w.ana, 13, 18);
  await due(w, "2026-12-09");
  assert.deepEqual(await sweep(w), { dueNotices: 0 }, "nobody is in their hours");
  w.h.clock.advance(1 * H); // 13:00 UTC: Ana's hours start
  assert.deepEqual(await sweep(w), { dueNotices: 1 });
  assert.deepEqual(await texts(w, w.anaId), ["PAY-1 is due tomorrow: Refund flow"]);
  w.h.clock.advance(7 * H); // 20:00 UTC = 09:00 Dec 9 in Auckland: due today there
  assert.deepEqual(await sweep(w), { dueNotices: 1 });
  assert.deepEqual(await texts(w, w.marekId), ["PAY-1 is due today: Refund flow"]);
});

test("done, archived or deleted cards, and cards on an archived board, never notify", async () => {
  const w = await world();
  const make = async (title: string) => (await ok(w.ana.post(`/api/lists/${w.lists[0]!.id}/cards`, { title }))).card.id as string;
  const done = await make("Done one"), archived = await make("Archived one"), deleted = await make("Deleted one");
  for (const id of [done, archived, deleted]) await due(w, "2026-12-09", id);
  await ok(w.ana.patch(`/api/cards/${done}`, { done: true }));
  await ok(w.ana.patch(`/api/cards/${archived}`, { archived: true }));
  await w.h.db.update(cards).set({ deletedAt: w.h.clock.now() }).where(eq(cards.id, deleted));
  assert.deepEqual(await sweep(w), { dueNotices: 0 });
  assert.equal((await w.notes(w.anaId, "due")).length, 0);
});

test("visibility: someone on the card who can't see the private board hears nothing", async () => {
  const w = await world();
  await ok(w.ana.patch(`/api/boards/${w.boardId}`, { visibility: "private" })); // Marek is not a board member
  await due(w, "2026-12-09");
  assert.deepEqual(await sweep(w), { dueNotices: 1 });
  assert.equal((await w.notes(w.marekId, "due")).length, 0);
  assert.equal((await w.notes(w.anaId, "due")).length, 1);
});

test("due notices follow the Due dates row: Slack on, email off by default", async () => {
  const w = await world();
  await due(w, "2026-12-09");
  await sweep(w);
  await w.sweep();
  assert.equal(w.mailsTo("ana@example.test").length, 0);
  assert.equal(w.fake.dms.length, 1, "Ana connected Slack");
  assert.equal(w.fake.dms[0]!.msg.text, "PAY-1 is due tomorrow");
  // done before it went out: nothing more
  await ok(w.ana.patch(`/api/cards/${w.cardId}`, { dueDate: "2026-12-10" }));
  w.h.clock.advance(DAY);
  await sweep(w);
  await ok(w.ana.patch(`/api/cards/${w.cardId}`, { done: true }));
  await w.sweep();
  assert.equal(w.fake.dms.length, 1, "a card done since skips the DM");
});

/* ---------- the job under every driver ---------- */
type Made = { config: FnConfig; run: (ctx: FnContext) => Promise<unknown> };
const fakeClient: ClientLike<Made> = { createFunction: (config, run) => ({ config, run }) };

test("the job: one handler in the crons group, on the inline and worker timers and as an Inngest cron", async () => {
  assert.equal(GROUP_OF["due-dates"], "crons");
  assert.ok(handlers["due-dates"]);
  const cron = CRONS.find((c) => c.id === "due-dates");
  assert.deepEqual(cron && { cron: cron.cron, jobs: cron.jobs, group: cron.group }, { cron: "TZ=UTC */15 * * * *", jobs: ["due-dates"], group: "crons" });
  // inline and worker: the timer job (defaultJobs) claims it in job_runs and runs the handler
  const w = await world();
  await due(w, "2026-12-09");
  const jobs = defaultJobs(w.h.db).filter((j) => j.name === "due-dates");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]!.everyMs, 15 * 60e3);
  assert.deepEqual(await runDue(w.h.db, jobs, w.h.clock.now()), ["due-dates"]);
  assert.deepEqual(await runDue(w.h.db, jobs, w.h.clock.now()), [], "claimed once per 15 minutes");
  assert.equal((await w.notes(w.anaId, "due")).length, 1);
  // inngest: the cron function runs the same handler; a second run sends nothing new
  const w2 = await world();
  await due(w2, "2026-12-09");
  const fn = defineFunctions(fakeClient, { db: w2.h.db, now: w2.h.clock.now, env: w2.h.env, mailer: w2.h.mailer, storage: w2.h.storage }, ["crons"]).find((f) => f.config.id === "due-dates")!;
  const step = { run: (_id: string, f: () => Promise<unknown>) => f(), sleepUntil: async () => {} };
  await fn.run({ event: { name: "inngest/scheduled.timer", data: {} }, step });
  await fn.run({ event: { name: "inngest/scheduled.timer", data: {} }, step });
  assert.equal((await w2.h.db.select().from(notifications).where(eq(notifications.type, "due"))).length, 2, "Ana and Marek, once each");
});
