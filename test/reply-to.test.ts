// SPDX-License-Identifier: FSL-1.1-MIT
// 1.17.0: every email gets Reply-To: CONTACT_EMAIL when the server has one; without it, no Reply-To, as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryMailer, verifyEmail, withReplyTo } from "../src/server/email/index.ts";
import { readEnv } from "../src/server/env.ts";

const APP = "http://kumiban.test";
const mail = { ...verifyEmail(APP, "a@example.test", "tok"), headers: { "List-Unsubscribe": "<http://kumiban.test/u>" } };

test("Reply-To is CONTACT_EMAIL on every email; other headers stay", async () => {
  const inner = new MemoryMailer();
  await withReplyTo(inner, readEnv({ APP_URL: APP, CONTACT_EMAIL: "team@kumiban.test" }).contactEmail).send(mail);
  assert.deepEqual(inner.sent[0]!.headers, { "List-Unsubscribe": "<http://kumiban.test/u>", "Reply-To": "team@kumiban.test" });
  await withReplyTo(inner, "team@kumiban.test").send(verifyEmail(APP, "b@example.test", "tok"));
  assert.deepEqual(inner.sent[1]!.headers, { "Reply-To": "team@kumiban.test" });
});

test("no CONTACT_EMAIL (or not an address): no Reply-To, the email unchanged", async () => {
  for (const contact of [undefined, "", 'x"><script>@a.b']) {
    const inner = new MemoryMailer();
    const plain = verifyEmail(APP, "a@example.test", "tok");
    await withReplyTo(inner, readEnv({ APP_URL: APP, ...(contact === undefined ? {} : { CONTACT_EMAIL: contact }) }).contactEmail).send(plain);
    assert.equal(inner.sent[0]!.headers, undefined);
    assert.deepEqual(inner.sent[0], plain);
  }
});
