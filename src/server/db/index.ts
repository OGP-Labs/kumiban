// SPDX-License-Identifier: FSL-1.1-MIT
// One database type for the app: node-postgres in production, PGlite (in-process Postgres) in tests.
import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema.ts";
import { poolSsl } from "./ssl.ts";
import type { DatabaseEnv } from "../env.ts";
import { log, safeError } from "../observe.ts";
import { meterClient } from "./meter.ts";

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;
export { schema };
export const MIGRATIONS = path.join(path.dirname(new URL(import.meta.url).pathname), "../../../drizzle");

// realtime (src/server/realtime.ts): LISTEN on one channel; NOTIFY is sent inside the writing transaction, so listeners
// only hear about committed changes
export const CHANNEL = "kumiban_events";
// reconnected: called after the LISTEN connection dropped and came back (notifications in between were missed)
type Listen = (cb: (payload: string) => void, reconnected?: () => void) => Promise<void>;

export async function connect(cfg: DatabaseEnv): Promise<{ db: DB; close: () => Promise<void>; listen: Listen }> {
  const { Client, Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  // DB_SSL: off | require | verify (managed Postgres). Migrations need a direct or session-mode connection, not a transaction pooler.
  const ssl = poolSsl(cfg.url, cfg.ssl, cfg.sslCa);
  // migrations run on start (SPEC "Source code and self-hosting") on their own connection, without the request
  // statement timeout below: a migration that rewrites a big table may take minutes
  const mig = new Client(ssl);
  await mig.connect();
  try { await migrate(drizzle(mig, { schema }), { migrationsFolder: MIGRATIONS }); } finally { await mig.end(); }
  const pool = new Pool({
    ...ssl, max: cfg.poolMax,
    // pg waits forever for a free connection by default; a request gets an error after 10 s instead (pool exhausted or
    // the database unreachable)
    connectionTimeoutMillis: 10_000,
    // an idle connection stays open for a minute (pg's default is 10 s). Agent streams ping every 25 s and the job
    // runners tick every 10 s, so with 10 s nearly every burst opened a new connection: a TLS handshake and login
    // to the database (or its pooler) and a session reset when it closed. TCP keepalive keeps the open ones from being
    // dropped silently by a NAT or load balancer, and a connection is replaced after 30 minutes so none lives forever.
    idleTimeoutMillis: 60_000,
    keepAlive: true,
    maxLifetimeSeconds: 1800,
    // no request query runs longer than a minute (Postgres cancels it); the default is no limit
    statement_timeout: 60_000,
  });
  // an idle connection that fails (the database restarted, a network drop) is emitted here; with no listener Node would
  // crash the process. The pool has already discarded it and opens a new one on the next query, so log and carry on.
  pool.on("error", (e) => log("error", "idle database connection failed", { error: safeError(e) }));
  // per-request query and row counts (src/server/db/meter.ts): every pooled connection's queries are counted
  pool.on("connect", (client) => meterClient(client));
  const db = drizzle(pool, { schema });
  let stopped = false;
  const listen: Listen = async (cb, reconnected) => {
    // a dedicated connection holds the LISTEN; if it drops, reconnect after a pause (clients refetch on "reset";
    // long-poll waiters are woken once to re-read). It needs a direct or session-mode connection, not a transaction pooler.
    // The first failure of a run is logged with its cause, and the reconnect once it works again (not every retry).
    let dropped = false;
    const failed = (e: unknown) => {
      if (!dropped) log("warn", "realtime LISTEN connection failed; retrying every 2 s", { error: safeError(e) });
      dropped = true;
      if (!stopped) setTimeout(() => void attach(), 2000);
    };
    const attach = async (): Promise<void> => {
      try {
        const client = await pool.connect();
        client.on("notification", (n) => { if (n.channel === CHANNEL && n.payload) cb(n.payload); });
        client.on("error", (e) => { client.release(true); failed(e); });
        await client.query(`LISTEN ${CHANNEL}`);
        if (dropped) { dropped = false; log("info", "realtime LISTEN reconnected"); reconnected?.(); }
      } catch (e) { failed(e); }
    };
    await attach();
  };
  return { db: db as unknown as DB, close: () => { stopped = true; return pool.end(); }, listen };
}

// in-memory Postgres for tests: no server, no network. Building one (initdb, then every migration) costs seconds, so
// each process builds a migrated database once, keeps its data directory as a tarball, and starts PGlite instances
// from that tarball (reused between leases, see memory()). The tarball is also kept in the OS temp dir, keyed by the
// migrations and the PGlite version, so the next test process loads it instead of migrating again (a missing or
// unreadable file just means migrating here).
let template: Promise<Blob> | undefined;
async function migratedTemplate(): Promise<Blob> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const [{ createHash }, fs, os, { createRequire }] = await Promise.all([import("node:crypto"), import("node:fs/promises"), import("node:os"), import("node:module")]);
  const key = createHash("sha256");
  // the PGlite version: its package.json isn't exported, so find it next to the resolved entry point
  for (let dir = path.dirname(createRequire(import.meta.url).resolve("@electric-sql/pglite")); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8").catch(() => "{}")) as { name?: string; version?: string };
    if (pkg.name === "@electric-sql/pglite") { key.update(String(pkg.version)); break; }
  }
  const walk = async (dir: string): Promise<string[]> => (await Promise.all((await fs.readdir(dir, { withFileTypes: true })).map((e) => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))).flat();
  for (const p of (await walk(MIGRATIONS)).sort()) key.update(path.relative(MIGRATIONS, p)).update(await fs.readFile(p));
  const file = path.join(os.tmpdir(), `kumiban-pglite-${key.digest("hex").slice(0, 16)}.tar`);
  try { return new Blob([await fs.readFile(file)]); } catch { /* not cached yet */ }
  const pg = await PGlite.create();
  await migrate(drizzle(pg, { schema }), { migrationsFolder: MIGRATIONS });
  const tar = await pg.dumpDataDir("none");
  await pg.close();
  try {
    const tmp = `${file}.${process.pid}`;
    await fs.writeFile(tmp, Buffer.from(await tar.arrayBuffer()));
    await fs.rename(tmp, file); // atomic: a process reading it sees all or nothing
  } catch { /* the cache is optional */ }
  return new Blob([tar]);
}
// Every lease handed out by memory() and not yet closed, in order, so a test file can close what its tests left open
// (closeMemoryDatabases; test/helpers.ts closes each test's leases after it). An open instance started from a data
// directory keeps re-arming a Postgres timer, which would keep the test process alive.
//
// Starting a PGlite from the tarball costs about 0.3-0.5 s, so closing a lease does not stop its instance: it empties
// every app table and restarts every sequence in the public schema (drizzle's own migrations table lives in the
// "drizzle" schema and is kept), drops the lease's LISTEN callbacks and resets the session (DISCARD ALL: settings,
// LISTENs, advisory locks, prepared statements, temp tables), then keeps it for the next memory() call in this process.
// Emptying uses DELETE with foreign-key triggers off (session_replication_role = replica, undone by DISCARD ALL), about
// 5 ms; TRUNCATE … CASCADE took about 60 ms, since it makes new files for every table and index. A reset that fails
// stops the instance instead. A closed lease's client refuses every call, so a test that keeps using its database
// after closing it fails loudly instead of writing into the next test's. closeMemoryDatabases() also stops the idle
// instances. The production path (connect above) does not use any of this.
type PGliteClient = InstanceType<typeof import("@electric-sql/pglite").PGlite>;
const open = new Map<number, () => Promise<void>>();
const idle: PGliteClient[] = [];
let leases = 0;
let empty: string | undefined; // the statements that empty the app tables, built once per process
// the id the next lease will get: closeMemoryDatabases(mark) closes only leases opened since
export const memoryMark = () => leases;
// how many reset instances wait for reuse (test/memory-pool.test.ts)
export const memoryIdle = () => idle.length;
// (with no mark: every lease, then the idle instances too)
export async function closeMemoryDatabases(since?: number) {
  await Promise.all([...open].filter(([id]) => id >= (since ?? 0)).map(([, close]) => close()));
  if (since === undefined) await Promise.all(idle.splice(0).map((c) => c.close()));
}
// unlisten: the lease's own callbacks (PGlite's unlisten(channel) without a callback keeps them registered)
async function reset(client: PGliteClient, unlisten: (() => Promise<void>)[]) {
  for (const off of unlisten) await off();
  empty ??= await client.query<{ t: string | null; s: string | null }>(`SELECT
    (SELECT string_agg(format('DELETE FROM %I.%I;', schemaname, tablename), ' ') FROM pg_tables WHERE schemaname = 'public') AS t,
    (SELECT string_agg(format('ALTER SEQUENCE %I.%I RESTART;', schemaname, sequencename), ' ') FROM pg_sequences WHERE schemaname = 'public') AS s`,
  ).then((r) => `SET session_replication_role = replica; ${r.rows[0]?.t ?? ""} ${r.rows[0]?.s ?? ""}`);
  await client.exec(empty ?? "");
  await client.exec("DISCARD ALL"); // its own call: it cannot run inside the implicit transaction of a multi-statement exec
}
export async function memory(): Promise<{ db: DB; close: () => Promise<void>; listen: Listen }> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = idle.pop() ?? await PGlite.create({ loadDataDir: await (template ??= migratedTemplate()) });
  let released = false;
  const unlisten: (() => Promise<void>)[] = [];
  // the lease's view of the instance: every method call fails once the lease is closed. 1.24.1: queries count toward
  // the request's meter like a pooled connection's (meterClient), inside a transaction too, so tests can assert on
  // the request log's queries and rows
  const leased = new Proxy(client, {
    get(target, p) {
      const v: unknown = Reflect.get(target, p, target);
      if (typeof v !== "function" || p === "constructor") return v;
      return (...args: unknown[]) => {
        if (released) throw new Error("this in-memory database was closed");
        if (p === "transaction" && typeof args[0] === "function") { const fn = args[0] as (tx: unknown) => unknown; args[0] = (tx: object) => fn(meterClient(tx)); }
        return p === "query" ? meterClient({ query: (...a: unknown[]) => (v as (...a: unknown[]) => unknown).apply(target, a) }).query(...args) : (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  const db = drizzle(leased, { schema });
  const id = leases++;
  let closing: Promise<void> | null = null;
  const close = () => {
    open.delete(id);
    return (closing ??= (async () => {
      released = true;
      try { await reset(client, unlisten); idle.push(client); } catch { await client.close().catch(() => {}); }
    })());
  };
  open.set(id, close);
  return { db: db as unknown as DB, close, listen: async (cb) => { unlisten.push(await leased.listen(CHANNEL, cb)); } };
}
