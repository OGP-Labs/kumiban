// SPDX-License-Identifier: FSL-1.1-MIT
// Explicit limits and settings: outbound calls carry a timeout (fetch has none by default), and the database,
// port and email settings are read and checked in env.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { googleOAuth } from "../src/server/auth/google.ts";
import { dsnReporter } from "../src/server/observe.ts";
import { S3_LIMITS } from "../src/server/storage.ts";
import { readEnv } from "../src/server/env.ts";

function recorder() {
  const signals: (AbortSignal | null | undefined)[] = [];
  const f = (async (_u: string | URL | Request, init?: RequestInit) => { signals.push(init?.signal); return new Response("{}", { status: 500 }); }) as typeof fetch;
  return { f, signals };
}

test("the Google token exchange and the error report send an abort signal", async () => {
  const g = recorder();
  await assert.rejects(googleOAuth("id", "secret", g.f).exchange({ code: "c", verifier: "v", redirectUri: "https://app.test/cb" }));
  assert.ok(g.signals[0] instanceof AbortSignal);
  const r = recorder();
  dsnReporter("https://key@errors.test/1", r.f).report(new Error("boom"));
  await new Promise((res) => setImmediate(res));
  assert.ok(r.signals[0] instanceof AbortSignal);
});

test("the S3 client has a request timeout and a stated retry count", () => {
  assert.ok(S3_LIMITS.requestHandler.requestTimeout > 0 && S3_LIMITS.requestHandler.connectionTimeout > 0);
  assert.equal(S3_LIMITS.maxAttempts, 3);
});

test("database, port and email settings are read and checked with the rest of the configuration", () => {
  const e = readEnv({ DATABASE_URL: " postgres://db/kb ", DB_POOL_MAX: "25", PORT: "8080", EMAIL_TEMPLATES_DIR: "/srv/emails", DB_SSL: "require" });
  assert.deepEqual(e.database, { url: "postgres://db/kb", ssl: "require", sslCa: "", poolMax: 25 });
  assert.equal(e.port, 8080);
  assert.equal(e.emailTemplatesDir, "/srv/emails");
  assert.deepEqual([readEnv({}).database.poolMax, readEnv({}).port], [10, 3000]);
  assert.throws(() => readEnv({ DB_POOL_MAX: "abc" }), /DB_POOL_MAX/);
  assert.throws(() => readEnv({ PORT: "70000" }), /PORT/);
  assert.throws(() => readEnv({ DB_SSL: "maybe" }), /DB_SSL/);
});
