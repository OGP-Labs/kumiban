// SPDX-License-Identifier: FSL-1.1-MIT
// First-run tips (SPEC "First-run tips"): closing one hides it for good, on the account; "Show tips again" clears them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, setUp } from "./helpers.ts";

test("tips: dismiss is stored on the account, reset clears it, unknown tips and signed-out calls are refused", async () => {
  const h = await harness();
  const { b } = await setUp(h);
  const me = (await b.get("/api/me")).json;
  assert.deepEqual([me.user.tipsDismissed, me.tipsUsed], [[], []], "a new account sees every tip");
  assert.deepEqual((await b.post("/api/me/tips", { dismiss: "dec" })).json, { tipsDismissed: ["dec"] });
  assert.deepEqual((await b.post("/api/me/tips", { dismiss: "dec" })).json, { tipsDismissed: ["dec"] }, "dismissing twice keeps one entry");
  await b.post("/api/me/tips", { dismiss: "chat" });
  assert.deepEqual((await b.get("/api/me")).json.user.tipsDismissed, ["dec", "chat"]);
  assert.equal((await b.post("/api/me/tips", { dismiss: "tour" })).status, 400);
  assert.equal((await browser(h).post("/api/me/tips", { dismiss: "dec" })).status, 401);
  assert.equal((await browser(h).del("/api/me/tips")).status, 401);
  assert.deepEqual((await b.del("/api/me/tips")).json, { tipsDismissed: [] });
  assert.deepEqual((await b.get("/api/me")).json.user.tipsDismissed, []);
  await h.close();
});
