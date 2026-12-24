// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.3: fewer and smaller database queries per request. The bell's unread count is counted in SQL; an MCP or REST
// request reads the agent's boards once; stream pings write a session's last seen at most once a minute; timer jobs
// claim only when they can be due; and every request's log line carries its query and row counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentSessions, boards, jobRuns, notifications } from "../src/server/db/schema.ts";
import { groupComments, unreadCount } from "../src/server/routes/decisions.ts";
import { agentForToken, boardsFor, forgetBoards, streamMark, touchSession } from "../src/server/agents/core.ts";
import type { Ag } from "../src/server/agents/core.ts";
import type { Deps } from "../src/server/http.ts";
import { runDue } from "../src/server/jobs.ts";
import { currentMeter, meterClient, meterTool, metered, newMeter } from "../src/server/db/meter.ts";
import { meterFields } from "../src/server/observe.ts";

async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" })).json.board;
  const full = (await owner.get(`/api/boards/${board.id}`)).json;
  const card = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card;
  const card2 = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Payout report" })).json.card;
  const a = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" })).json;
  return { h, owner, ws, user, board, card, card2, agentId: a.agent.id as string, token: a.token as string };
}
const deps = (h: H) => ({ db: h.db, now: h.clock.now }) as unknown as Deps;

test("bell: the unread count is counted in SQL, the same as grouping the unread rows", async () => {
  const w = await world();
  const at = (s: number) => new Date(w.h.clock.now().getTime() - s * 1000);
  const base = { workspaceId: w.ws, userId: w.user.id, actorType: "user" as const, text: "x", excerpt: "a long quoted comment ".repeat(20) };
  await w.h.db.insert(notifications).values([
    { ...base, type: "comment", cardId: w.card.id, createdAt: at(1) },
    { ...base, type: "comment", cardId: w.card.id, createdAt: at(2) },
    { ...base, type: "comment", cardId: w.card2.id, createdAt: at(3) },
    { ...base, type: "mention", cardId: w.card.id, createdAt: at(4) },
    { ...base, type: "mention", cardId: w.card.id, createdAt: at(5) },
    { ...base, type: "comment", createdAt: at(6) }, // no card or decision: counts on its own
    { ...base, type: "comment", cardId: w.card.id, createdAt: at(7), readAt: at(0) }, // read: not counted
  ]);
  const rows = await w.h.db.select().from(notifications).where(and(eq(notifications.userId, w.user.id), eq(notifications.workspaceId, w.ws)));
  const expected = groupComments(rows.filter((r) => !r.readAt).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())).length;
  assert.equal(expected, 5);
  assert.deepEqual(await unreadCount(w.h.db, w.ws, w.user.id), { n: expected });
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/notifications`)).json.unread, expected, "the bell shows it");
  assert.deepEqual(await unreadCount(w.h.db, w.ws, w.agentId), { n: 0 }, "nobody else's");
  await w.h.close();
});

test("boardsFor: one read per request; ids filter the same rows; a board write reads again", async () => {
  const w = await world();
  const found = await agentForToken(deps(w.h), w.token);
  assert.ok(found, "the token finds its agent in one query");
  assert.equal(found.agent.id, w.agentId);
  assert.equal(found.owner.userId, w.user.id);
  const second = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Growth" })).json.board;
  const ag: Ag = { ...found, session: null, cache: {} };
  const all = await boardsFor(ag);
  assert.deepEqual(all.map((b) => b.id), (await boardsFor(found)).map((b) => b.id));
  assert.ok(all.length >= 2);
  // a change outside the request isn't seen inside it: the boards were read once
  await w.h.db.update(boards).set({ name: "Renamed" }).where(eq(boards.id, w.board.id));
  assert.equal((await boardsFor(ag)).find((b) => b.id === w.board.id)!.name, "Payments");
  assert.deepEqual((await boardsFor({ ...ag }, { ids: [second.id] })).map((b) => b.id), [second.id], "a spread shares the cache; ids filter it");
  assert.deepEqual(await boardsFor(ag, { ids: [] }), []);
  forgetBoards(ag);
  assert.equal((await boardsFor(ag)).find((b) => b.id === w.board.id)!.name, "Renamed");
  assert.equal((await boardsFor(found)).find((b) => b.id === w.board.id)!.name, "Renamed", "no cache: always read");
  await w.h.close();
});

test("stream pings write a session's last seen at most once a minute; open and close always write", async () => {
  const w = await world();
  const d = deps(w.h), a = { id: w.agentId, workspaceId: w.ws };
  await w.h.db.insert(agentSessions).values({ workspaceId: w.ws, agentId: w.agentId, mcpSessionId: "s_test", startedAt: w.h.clock.now(), lastSeenAt: w.h.clock.now() });
  const row = async () => (await w.h.db.select().from(agentSessions).where(eq(agentSessions.mcpSessionId, "s_test")))[0]!;
  const t0 = w.h.clock.now().getTime();
  await streamMark(d, a, "s_test", true);
  const seen: number[] = [];
  for (let i = 1; i <= 6; i++) { w.h.clock.advance(25e3); await touchSession(d, a, "s_test"); seen.push((await row()).streamSeenAt!.getTime() - t0); }
  assert.deepEqual(seen, [0, 0, 75e3, 75e3, 75e3, 150e3], "every third ping writes: never more than 75 s apart, inside the 90 s that count a stream as open");
  assert.equal((await row()).lastSeenAt.getTime() - t0, 150e3);
  w.h.clock.advance(5e3);
  await streamMark(d, a, "s_test", false);
  assert.equal((await row()).streamSeenAt, null, "a close always writes");
  assert.equal((await row()).lastSeenAt.getTime() - t0, 155e3);
  await w.h.close();
});

test("timer jobs: no claim for a job with no interval; a won claim isn't tried again until its interval passes", async () => {
  const w = await world();
  let runs = 0;
  const jobs = [{ name: "sweep", everyMs: 0, run: async () => { runs++; } }, { name: "hourly", everyMs: 3600e3, run: async () => { runs++; } }];
  const now = w.h.clock.now();
  assert.deepEqual(await runDue(w.h.db, jobs, now), ["sweep", "hourly"]);
  assert.deepEqual((await w.h.db.select().from(jobRuns)).map((r) => r.name), ["hourly"], "the no-interval job has no row and no claim");
  // even if the row said it was due, this process knows it ran it and doesn't ask the database
  await w.h.db.update(jobRuns).set({ lastRunAt: new Date(0) }).where(eq(jobRuns.name, "hourly"));
  assert.deepEqual(await runDue(w.h.db, jobs, new Date(now.getTime() + 60e3)), ["sweep"]);
  assert.deepEqual(await runDue(w.h.db, jobs, new Date(now.getTime() + 3601e3)), ["sweep", "hourly"], "due again after its interval");
  assert.equal(runs, 5);
  await w.h.close();
});

test("query metering: counts a request's queries and rows, promise and callback style, and nothing outside a request", async () => {
  const fake = meterClient({
    query(...args: unknown[]) {
      const res = { rows: [1, 2, 3] };
      const cb = args[args.length - 1];
      if (typeof cb === "function") { (cb as (e: unknown, r: unknown) => void)(null, res); return undefined; }
      return Promise.resolve(res);
    },
  });
  await fake.query("select 1");
  const m = newMeter();
  await metered(m, async () => {
    assert.equal(currentMeter(), m);
    await fake.query("select 1");
    await new Promise<void>((done) => fake.query("select 2", [], () => done()));
    meterTool("get_card"); meterTool("hello");
  });
  assert.deepEqual(meterFields(m), { queries: 2, rows: 6, tool: "get_card,hello" });
  assert.equal(currentMeter(), undefined);
  assert.deepEqual(meterFields(newMeter()), { queries: 0, rows: 0 });
});
