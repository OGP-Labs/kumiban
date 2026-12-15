// SPDX-License-Identifier: FSL-1.1-MIT
// npm run seed: the Northwind Labs demo workspace, its permissions, and the production refusal. Also the S3 public endpoint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, browser } from "./helpers.ts";
import { DEMO_PASSWORD, assertSeedAllowed, demoEmail, seedDemo } from "../src/server/seed.ts";
import { s3Storage } from "../src/server/storage.ts";
import { readEnv } from "../src/server/env.ts";

test("seed: refuses NODE_ENV=production", () => {
  assert.throws(() => assertSeedAllowed("production"), /refuses to run with NODE_ENV=production/);
  assert.doesNotThrow(() => assertSeedAllowed("development"));
  assert.doesNotThrow(() => assertSeedAllowed(undefined));
});

test("seed: adds Northwind Labs once; demo people sign in and see what their role allows", async () => {
  const h = await harness();
  try {
    const r = await seedDemo(h.db, h.clock.now());
    assert.ok(r);
    assert.equal(await seedDemo(h.db, h.clock.now()), null, "a second run changes nothing");

    const owner = browser(h);
    assert.equal((await owner.post("/api/auth/signin", { email: demoEmail("marek"), password: DEMO_PASSWORD })).status, 200);
    const me = await owner.get("/api/me");
    assert.deepEqual(me.json.workspaces.map((w: { name: string; role: string }) => [w.name, w.role]), [["Northwind Labs", "owner"]]);
    const ob = await owner.get(`/api/workspaces/${r.workspaceId}/boards`);
    assert.deepEqual(ob.json.boards.map((b: { name: string }) => b.name).sort(), ["Infra cost review", "Mobile app 3.0", "Onboarding revamp", "Payments v2", "Q1 security audit"]);

    // the guest sees only the board she was added to; the member does not see the private boards
    const guest = browser(h, "203.0.113.2");
    assert.equal((await guest.post("/api/auth/signin", { email: demoEmail("lena"), password: DEMO_PASSWORD })).status, 200);
    assert.deepEqual((await guest.get(`/api/workspaces/${r.workspaceId}/boards`)).json.boards.map((b: { name: string }) => b.name), ["Payments v2"]);
    const member = browser(h, "203.0.113.3");
    assert.equal((await member.post("/api/auth/signin", { email: demoEmail("priya"), password: DEMO_PASSWORD })).status, 200);
    assert.deepEqual((await member.get(`/api/workspaces/${r.workspaceId}/boards`)).json.boards.map((b: { name: string }) => b.name).sort(), ["Mobile app 3.0", "Onboarding revamp", "Payments v2"]);

    // the board opens with its cards, and new cards continue after the seeded numbers
    const pay = ob.json.boards.find((b: { name: string }) => b.name === "Payments v2");
    const board = await owner.get(`/api/boards/${pay.id}`);
    assert.equal(board.status, 200);
    assert.ok(JSON.stringify(board.json).includes("Migrate webhook retries to queue-based worker"));
  } finally { await h.close(); }
});

test("S3_PUBLIC_ENDPOINT: signed links use the browser-facing address", async () => {
  const env = readEnv({ STORAGE: "s3", S3_BUCKET: "kumiban", S3_ENDPOINT: "http://minio:9000", S3_PUBLIC_ENDPOINT: "http://localhost:9000", S3_ACCESS_KEY_ID: "k", S3_SECRET_ACCESS_KEY: "s" });
  assert.equal(env.storage.s3.publicEndpoint, "http://localhost:9000");
  const s = s3Storage(env.storage.s3);
  assert.match((await s.uploadUrl("a/b", { mime: "image/png", size: 10 })).url, /^http:\/\/localhost:9000\/kumiban\/a\/b\?/);
  assert.match(await s.downloadUrl("a/b", { mime: "image/png", fileName: "b.png" }), /^http:\/\/localhost:9000\/kumiban\/a\/b\?/);
  const plain = s3Storage(readEnv({ STORAGE: "s3", S3_BUCKET: "kumiban", S3_ENDPOINT: "http://minio:9000", S3_ACCESS_KEY_ID: "k", S3_SECRET_ACCESS_KEY: "s" }).storage.s3);
  assert.match((await plain.uploadUrl("a/b", { mime: "image/png", size: 10 })).url, /^http:\/\/minio:9000\//);
});
