// SPDX-License-Identifier: FSL-1.1-MIT
// The in-memory database pool (src/server/db/index.ts memory()): a closed lease's instance is emptied and reused, and
// nothing one test wrote, set or listened to reaches the next one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { CHANNEL, memory, memoryIdle } from "../src/server/db/index.ts";
import { harness, setUp } from "./helpers.ts";
import type { DB } from "../src/server/db/index.ts";

const rows = async (db: DB, q: string) => ((await db.execute(sql.raw(q))) as unknown as { rows: Record<string, unknown>[] }).rows;
async function counts(db: DB) {
  const tables = await rows(db, "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1");
  const out: Record<string, number> = {};
  for (const { tablename } of tables) out[String(tablename)] = Number((await rows(db, `SELECT count(*)::int AS n FROM "${String(tablename)}"`))[0]?.n);
  return out;
}

test("a reused database is empty, with its session reset, and the closed lease refuses queries", async () => {
  const first = await harness();
  await setUp(first);
  await first.db.execute(sql`SELECT pg_advisory_lock(42)`);
  const before = await counts(first.db);
  assert.ok(Object.values(before).some((n) => n > 0), "setUp wrote rows");
  await first.db.execute(sql`SET TIME ZONE 'Asia/Kolkata'`);
  const migrations = (await rows(first.db, `SELECT count(*)::int AS n FROM drizzle."__drizzle_migrations"`))[0]?.n;
  const idle = memoryIdle();
  await first.close();
  assert.equal(memoryIdle(), idle + 1, "closing keeps the instance");
  await assert.rejects(async () => first.db.execute(sql`SELECT 1`), (e: Error) => /was closed/.test(String(e.cause)));

  const second = await harness();
  assert.equal(memoryIdle(), idle, "the next harness takes the kept instance");
  const after = await counts(second.db);
  assert.deepEqual(Object.keys(after), Object.keys(before));
  for (const [t, n] of Object.entries(after)) assert.equal(n, 0, `${t} is empty`);
  const used = await rows(second.db, "SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL");
  assert.deepEqual(used, [], "every sequence restarted");
  assert.equal((await rows(second.db, "SELECT current_setting('TimeZone') AS tz"))[0]?.tz === "Asia/Kolkata", false);
  assert.equal((await rows(second.db, `SELECT count(*)::int AS n FROM drizzle."__drizzle_migrations"`))[0]?.n, migrations, "migrations table kept");
  assert.equal((await rows(second.db, "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory'"))[0]?.n, 0, "advisory locks released");
  assert.equal((await rows(second.db, "SELECT current_setting('session_replication_role') AS r"))[0]?.r, "origin", "foreign keys enforced again");
  // the same sign-up works again on the reused instance (sequences and unique keys start over)
  await setUp(second);
  await second.close();
});

test("LISTEN after reuse: only the new lease's callbacks hear, and a replica still hears the first app", async () => {
  const a = await memory();
  const heardA: string[] = [];
  await a.listen((p) => heardA.push(p));
  await a.close();
  const b = await memory();
  const heardB: string[] = [];
  await b.listen((p) => heardB.push(p));
  await b.db.execute(sql`SELECT pg_notify(${CHANNEL}, 'hello')`);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(heardA, []);
  assert.deepEqual(heardB, ["hello"]);
  await b.close();

  // a full harness on the reused instance: a replica hears the first app's writes through NOTIFY
  const h = await harness();
  const rep = await h.replica!();
  const seen: unknown[] = [];
  rep.hub.subs.add((_id, e) => seen.push(e));
  const { b: owner, workspaceId } = await setUp(h);
  assert.equal((await owner.post(`/api/workspaces/${workspaceId}/boards`, { name: "Payments", prefix: "PAY" })).status, 201);
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(seen.length > 0, "the replica heard the board through NOTIFY");
  await h.close();
});
