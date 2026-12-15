// SPDX-License-Identifier: FSL-1.1-MIT
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDbSsl, pgSsl, poolSsl, withoutSslParams } from "../src/server/db/ssl.ts";

test("DB_SSL parsing", () => {
  for (const v of [undefined, "", "off", "OFF", "false", "disable"]) assert.equal(parseDbSsl(v), "off");
  assert.equal(parseDbSsl("require"), "require");
  assert.equal(parseDbSsl(" Verify "), "verify");
  assert.throws(() => parseDbSsl("verify-full"), /DB_SSL must be off, require or verify/);
  assert.throws(() => parseDbSsl("yes"), /DB_SSL/);
});

test("TLS options per mode", () => {
  assert.equal(pgSsl("off"), false);
  assert.deepEqual(pgSsl("require"), { rejectUnauthorized: false });
  assert.deepEqual(pgSsl("verify"), { rejectUnauthorized: true });
  assert.deepEqual(pgSsl("verify", "  "), { rejectUnauthorized: true });
  assert.deepEqual(pgSsl("verify", "-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----"),
    { rejectUnauthorized: true, ca: "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----" });
});

test("ssl parameters in the URL give way to DB_SSL", () => {
  const url = "postgres://u:p@db.example.test:5432/app?sslmode=require&application_name=kb&sslrootcert=/x.pem";
  assert.equal(withoutSslParams(url), "postgres://u:p@db.example.test:5432/app?application_name=kb");
  assert.equal(withoutSslParams("not a url"), "not a url");
  assert.deepEqual(poolSsl(url, "off"), { connectionString: url }); // off leaves the URL alone
  assert.deepEqual(poolSsl(url, "require"), { connectionString: "postgres://u:p@db.example.test:5432/app?application_name=kb", ssl: { rejectUnauthorized: false } });
});
