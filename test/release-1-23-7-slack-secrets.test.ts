// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.7: a DM to the Kumiban Slack app that looks like it holds a secret is never stored. The slack_inbound row keeps
// only the kind of secret, and the reply in the DM is the same message people and agents get when a save is blocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { slackInbound } from "../src/server/db/schema.ts";
import { secretMessage } from "../src/server/secret-scan.ts";
import { secretKind, secretMarker } from "../src/server/slack/inbound.ts";
import { ANA, dm, dmsTo, world } from "./release-1-12-0-slack-dm-world.ts";

// built at run time so no real-looking key sits in the repository as a literal
const r = (n: number, c = "a1B2c3D4e5") => c.repeat(Math.ceil(n / c.length)).slice(0, n);
const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

test("a DM holding a secret stores only its kind and gets the secret message back", async () => {
  const w = await world();
  const key = "sk_" + "live_" + r(24);
  assert.equal((await dm(w, ANA, `here is the prod key ${key} for the deploy`, { eventId: "EvSecret" })).status, 200);
  const [row] = await w.h.db.select().from(slackInbound);
  assert.ok(row);
  assert.ok(!row.text.includes(key), "the key is never written to the database");
  assert.equal(secretKind(row.text), "a Stripe secret key");
  assert.equal((await w.inbound()).replies, 1);
  const [reply] = dmsTo(w, ANA);
  assert.equal(unescape(reply ?? ""), secretMessage("a Stripe secret key"));
  assert.equal((await w.h.db.select().from(slackInbound))[0]?.text, "", "cleared after the reply, like every DM");
});

test("Slack's retry of a secret DM is still stored once and answered once", async () => {
  const w = await world();
  const key = "ghp_" + r(36);
  await dm(w, ANA, key, { eventId: "EvRetry" });
  await dm(w, ANA, key, { eventId: "EvRetry", headers: { "x-slack-retry-num": "1", "x-slack-retry-reason": "http_timeout" } });
  assert.equal((await w.h.db.select().from(slackInbound)).length, 1);
  await w.inbound();
  assert.deepEqual(dmsTo(w, ANA).map(unescape), [secretMessage("a GitHub token")]);
});

test("ordinary DMs are untouched, and a person's own text can't pose as the marker", async () => {
  const w = await world();
  await dm(w, ANA, "decisions");
  const [row] = await w.h.db.select().from(slackInbound);
  assert.equal(row?.text, "decisions");
  assert.equal(secretKind("decisions"), null);
  // Slack sends a typed "<" as &lt;, so text starting with the marker can only come from the route itself
  assert.equal(secretKind("&lt;secret:a Stripe secret key&gt;"), null);
  assert.equal(secretKind(secretMarker("a private key")), "a private key");
  await w.inbound();
  assert.equal(dmsTo(w, ANA).length, 1);
  assert.doesNotMatch(dmsTo(w, ANA)[0] ?? "", /looks like/);
});
