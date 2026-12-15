// SPDX-License-Identifier: FSL-1.1-MIT
// 1.17.0: one ENCRYPTION_KEY with a derived key per purpose; older per-integration keys still read; startup
// re-encryption moves old values to the derived keys, idempotently, leaving unreadable rows alone. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import { readEnv } from "../src/server/env.ts";
import { deriveKey, keyring, openValue, sealValue } from "../src/server/secrets-key.ts";
import { countOld, rekeySecrets } from "../src/server/secrets-rekey.ts";
import { openSecret } from "../src/server/webhooks.ts";
import { githubInstallations, slackInstallations, webhooks } from "../src/server/db/schema.ts";

// test-only keys
const MASTER = Buffer.alloc(32, 3), OLD_SLACK = Buffer.alloc(32, 4), OLD_GH = Buffer.alloc(32, 5), OLD_HOOK = Buffer.alloc(32, 6), STRANGER = Buffer.alloc(32, 8);
const b64 = (b: Buffer) => b.toString("base64");
const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const APP = { APP_URL: "http://kumiban.test", SLACK_CLIENT_ID: "1.2", SLACK_CLIENT_SECRET: "s", SLACK_SIGNING_SECRET: "g", GITHUB_APP_ID: "123456", GITHUB_APP_SLUG: "kumiban-test", GITHUB_APP_PRIVATE_KEY: PEM, GITHUB_CLIENT_ID: "Iv1.test", GITHUB_CLIENT_SECRET: "c" };
const OLD_VARS = { SLACK_TOKEN_KEY: b64(OLD_SLACK), GITHUB_TOKEN_KEY: b64(OLD_GH), WEBHOOK_SECRET_KEY: b64(OLD_HOOK) };

test("derived keys: one per purpose, the same every time, never the master key", () => {
  const ks = (["trello", "slack", "github", "webhooks"] as const).map((p) => deriveKey(MASTER, p));
  assert.equal(new Set(ks.map((k) => k.toString("hex"))).size, 4);
  assert.ok(ks.every((k) => k.length === 32 && !k.equals(MASTER)));
  assert.ok(deriveKey(MASTER, "slack").equals(deriveKey(Buffer.from(MASTER), "slack")));
  assert.ok(!deriveKey(Buffer.alloc(32, 1), "slack").equals(deriveKey(MASTER, "slack")));
});

test("sealing: v2 with ENCRYPTION_KEY, v1 with only the old key; both read while their key is set", () => {
  const both = keyring(MASTER, "slack", OLD_SLACK)!, onlyOld = keyring(null, "slack", OLD_SLACK)!, onlyNew = keyring(MASTER, "slack")!;
  const v1 = sealValue(onlyOld, "xoxb-1"), v2 = sealValue(both, "xoxb-2");
  assert.ok(v1.startsWith("v1.") && v2.startsWith("v2."));
  assert.equal(openValue(both, v1), "xoxb-1", "an old value still reads");
  assert.equal(openValue(both, v2), "xoxb-2");
  assert.equal(openValue(OLD_SLACK, v1), "xoxb-1", "a plain Buffer is the old key");
  assert.throws(() => openValue(onlyNew, v1), "the old key is gone: an old value can't be read");
  assert.throws(() => openValue(keyring(MASTER, "github")!, v2), "another purpose's key doesn't open it");
  assert.equal(keyring(null, "slack"), null);
});

test("env: without ENCRYPTION_KEY the old variables work as before; with it alone, every integration is on", () => {
  const oldOnly = readEnv({ ...APP, ...OLD_VARS });
  assert.equal(oldOnly.encryptionKey, null);
  for (const k of [oldOnly.slack!.tokenKey, oldOnly.github!.tokenKey, oldOnly.webhookKey!]) assert.ok(sealValue(k, "x").startsWith("v1."));
  const newOnly = readEnv({ ...APP, ENCRYPTION_KEY: b64(MASTER) });
  assert.ok(newOnly.slack && newOnly.github && newOnly.webhookKey);
  for (const k of [newOnly.slack.tokenKey, newOnly.github.tokenKey, newOnly.webhookKey]) assert.ok(sealValue(k, "x").startsWith("v2."));
  const none = readEnv(APP);
  assert.equal(none.slack, null);
  assert.equal(none.github, null);
  assert.equal(none.webhookKey, null);
  assert.equal(readEnv({ ...APP, ENCRYPTION_KEY: "short" }).encryptionKey, null);
});

test("re-encryption: old values move to the derived keys, once; unreadable rows stay and are counted; then the old keys can go", async () => {
  const before = readEnv({ ...APP, ...OLD_VARS });
  const both = readEnv({ ...APP, ...OLD_VARS, ENCRYPTION_KEY: b64(MASTER) });
  const pick = (e: typeof both) => ({ slack: e.slack, github: e.github, webhookKey: e.webhookKey, encryptionKey: e.encryptionKey });
  const h = await harness(pick(before));
  const { workspaceId: ws, user } = await setUp(h);
  // what an older server wrote
  const [si] = await h.db.insert(slackInstallations).values({ teamId: "T1", teamName: "Acme", botTokenEnc: sealValue(before.slack!.tokenKey, "xoxb-acme") }).returning();
  await h.db.insert(githubInstallations).values({ workspaceId: ws, installationIdEnc: sealValue(before.github!.tokenKey, "4242"), accountLogin: "acme", accountType: "Organization" });
  const hook = (secret: string, prevSecret: string | null = null) => ({ workspaceId: ws, url: "https://hooks.example.test/x", events: ["card.created" as const], secret, prevSecret, createdBy: user.id });
  const [h1] = await h.db.insert(webhooks).values(hook(sealValue(before.webhookKey!, "whsec_one"), sealValue(before.webhookKey!, "whsec_prev"))).returning();
  const [h2] = await h.db.insert(webhooks).values(hook("whsec_plain_from_long_ago")).returning();
  const lost = sealValue(STRANGER, "whsec_lost"); // sealed with a key this server never had
  const [h3] = await h.db.insert(webhooks).values(hook(lost)).returning();

  // no ENCRYPTION_KEY: nothing to do
  assert.equal(await rekeySecrets({ db: h.db, env: { ...h.env, ...pick(before) } }), null);
  const env = { ...h.env, ...pick(both) };
  assert.deepEqual(await rekeySecrets({ db: h.db, env }), { slack: 1, github: 1, webhooks: 3, left: 1 });
  assert.deepEqual(await rekeySecrets({ db: h.db, env }), { slack: 0, github: 0, webhooks: 0, left: 1 }, "idempotent");
  assert.equal(await countOld({ db: h.db, env }), 1, "only the unreadable one");
  const [u3] = await h.db.select().from(webhooks).where(eq(webhooks.id, h3!.id));
  assert.equal(u3!.secret, lost, "never changed or deleted");

  // the old variables removed: everything still reads with ENCRYPTION_KEY alone
  const after = readEnv({ ...APP, ENCRYPTION_KEY: b64(MASTER) });
  const [s] = await h.db.select().from(slackInstallations).where(eq(slackInstallations.id, si!.id));
  assert.ok(s!.botTokenEnc.startsWith("v2."));
  assert.equal(openValue(after.slack!.tokenKey, s!.botTokenEnc), "xoxb-acme");
  const [g] = await h.db.select().from(githubInstallations).where(eq(githubInstallations.workspaceId, ws));
  assert.equal(openValue(after.github!.tokenKey, g!.installationIdEnc), "4242");
  const [w1] = await h.db.select().from(webhooks).where(eq(webhooks.id, h1!.id));
  assert.equal(openSecret(after.webhookKey, w1!.secret), "whsec_one");
  assert.equal(openSecret(after.webhookKey, w1!.prevSecret!), "whsec_prev");
  const [w2] = await h.db.select().from(webhooks).where(eq(webhooks.id, h2!.id));
  assert.ok(w2!.secret.startsWith("v2."), "a secret stored plain is sealed now");
  assert.equal(openSecret(after.webhookKey, w2!.secret), "whsec_plain_from_long_ago");
  await h.close();
});
