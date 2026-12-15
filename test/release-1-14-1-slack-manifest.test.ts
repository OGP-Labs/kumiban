// SPDX-License-Identifier: FSL-1.1-MIT
// 1.14.1: docs/slack-app-manifest.yaml matches the code: the scopes both installs ask for, message.im, and the three
// request URLs on routes the server mounts. A line parse, no YAML dependency. No network.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { harness } from "./helpers.ts";
import { FakeSlack, PERSONAL_SCOPES, WORKSPACE_SCOPES } from "../src/server/notify/slack.ts";

const lines = fs.readFileSync("docs/slack-app-manifest.yaml", "utf8").split("\n").filter((l) => l.trim() && !l.trim().startsWith("#"));
// the "- item" lines right under the line that ends with `key:`
const listUnder = (key: string) => {
  const at = lines.findIndex((l) => l.trim() === `${key}:`);
  assert.ok(at >= 0, key);
  const out: string[] = [];
  for (const l of lines.slice(at + 1)) { const m = /^\s*- (.+)$/.exec(l); if (!m) break; out.push((m[1] as string).trim()); }
  return out;
};
const urls = lines.flatMap((l) => [.../(<APP_URL>\S*)/.exec(l) ?? []].slice(1));

test("the manifest's bot scopes are the union of the personal and workspace install scopes", () => {
  assert.deepEqual([...listUnder("bot")].sort(), [...new Set([...PERSONAL_SCOPES, ...WORKSPACE_SCOPES])].sort());
});

test("the manifest subscribes to message.im and turns on the Messages tab and interactivity", () => {
  assert.ok(listUnder("bot_events").includes("message.im"));
  assert.ok(lines.some((l) => l.trim() === "messages_tab_enabled: true"));
  assert.ok(lines.some((l) => l.trim() === "is_enabled: true"));
  assert.doesNotMatch(fs.readFileSync("docs/slack-app-manifest.yaml", "utf8"), /https?:\/\/(?!kumiban\.example\.com)[a-z]/i, "only the <APP_URL> placeholder");
});

test("the three request URLs are routes the server mounts", async () => {
  assert.deepEqual([...urls].sort(), ["<APP_URL>/api/slack/callback", "<APP_URL>/api/slack/events", "<APP_URL>/api/slack/interactivity"]);
  const h = await harness({ slack: { clientId: "cid", clientSecret: "cs", signingSecret: "ss", tokenKey: Buffer.alloc(32, 3) } }, undefined, new FakeSlack());
  try {
    // an unmounted path is a 404 (GET) or the origin check's 403 (POST); the real routes answer for themselves:
    // the OAuth callback redirects, and the two Slack endpoints refuse an unsigned request with bad_signature
    assert.equal((await h.app.request("/api/slack/not-a-route")).status, 404);
    assert.notEqual((await h.app.request("/api/slack/callback")).status, 404);
    for (const path of ["/api/slack/events", "/api/slack/interactivity"]) {
      const r = await h.app.request(path, { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
      assert.equal(r.status, 401, path);
      assert.match(await r.text(), /bad_signature/, path);
    }
  } finally { await h.close(); }
});
