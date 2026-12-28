// SPDX-License-Identifier: FSL-1.1-MIT
// 1.25.1 (SPEC §6.2 hello plugin_version, plugin_update; plugin 1.9.0): the bridge sends its own version on every hello;
// a plugin session (push) on an older version, or on a plugin from before 1.9.0 (no version), gets plugin_update on its
// first hello only. Equal or newer, or no plugin at all: nothing. The version is kept on agent_sessions. Database tests:
// CI runs them. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import { agentSessions } from "../src/server/db/schema.ts";
import { BUNDLED_PLUGIN_VERSION, olderVersion, pluginUpdate, semver } from "../src/server/agents/core.ts";
import { PLUGIN_UPDATE_LINE, instructionsText, wordCount } from "../src/server/agents/playbook.ts";
import type { InstructionsInput } from "../src/server/agents/playbook.ts";
import { PLUGIN_VERSION, withPush } from "../bridge/lib/proxy.ts";

const PLUGIN = JSON.parse(fs.readFileSync(new URL("../bridge/.claude-plugin/plugin.json", import.meta.url), "utf8")) as { version: string };
const bump = (v: string, i: 0 | 1 | 2, d: number) => { const p = semver(v)!; p[i] += d; return p.join("."); };

test("bridge: every hello carries plugin_version, the plugin's own version, beside push", () => {
  assert.equal(PLUGIN.version, "1.9.0");
  assert.equal(PLUGIN_VERSION, PLUGIN.version);
  const hello = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "hello", arguments: { repo: "a/b" } } };
  assert.deepEqual((withPush(hello, "monitor").params as { arguments: unknown }).arguments, { repo: "a/b", push: "monitor", plugin_version: "1.9.0" });
  const other = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_card", arguments: { card_id: "x" } } };
  assert.equal(withPush(other, "monitor"), other, "other calls untouched");
  const pkg = JSON.parse(fs.readFileSync(new URL("../bridge/package.json", import.meta.url), "utf8")) as { version: string };
  assert.equal(pkg.version, PLUGIN.version, "bridge/package.json matches plugin.json");
});

test("pure: the server compares against the bundled plugin; older or unknown gets the note, equal or newer nothing", () => {
  assert.equal(BUNDLED_PLUGIN_VERSION, PLUGIN.version);
  assert.equal(olderVersion("1.8.1", "1.9.0"), true);
  assert.equal(olderVersion("1.9.0", "1.10.0"), true, "numeric, not text");
  assert.equal(olderVersion("1.10.0", "1.9.0"), false);
  assert.equal(olderVersion("1.9.0", "1.9.0"), false);
  assert.equal(olderVersion("1.9.0-beta.1", "1.9.0"), false, "a pre-release tag is ignored");
  const old = pluginUpdate("monitor", "1.8.1", "1.9.0")!;
  assert.deepEqual(old, { current: "1.8.1", latest: "1.9.0", note: "The Kumiban plugin 1.9.0 is out; this session runs 1.8.1. To update: /plugin, Installed, kumiban, Update, then restart Claude Code (a running session keeps the old version)." });
  assert.match(pluginUpdate("channel", null, "1.9.0")!.note, /^The Kumiban plugin 1\.9\.0 is out; this session runs an older version\. To update/);
  assert.equal(pluginUpdate("channel", null, "1.9.0")!.current, null);
  assert.equal(pluginUpdate("monitor", "1.9.0", "1.9.0"), null, "equal");
  assert.equal(pluginUpdate("monitor", "2.0.0", "1.9.0"), null, "newer");
  assert.equal(pluginUpdate("monitor", "nightly", "1.9.0"), null, "not a version: can't tell, so nothing");
  assert.equal(pluginUpdate(null, "1.0.0", "1.9.0"), null, "no plugin");
  assert.equal(pluginUpdate(null, null, "1.9.0"), null, "no plugin");
  assert.equal(pluginUpdate("monitor", null, null), null, "no bundled version");
});

const fake = (x: Partial<InstructionsInput> = {}): InstructionsInput => ({ name: "Robo · Lena", owner: "Lena Park", boards: [{ name: "Payments", prefix: "PAY" }],
  perms: { create: true, move: true, edit: true, post: true, archive: true, lists: true }, paused: true, instructions: null, ...x });

test("instructions: the plugin_update line, within 650 words in every listen mode", () => {
  for (const mode of ["automatic", "ask", "off"] as const) {
    const t = instructionsText(fake({ listen: { mode, every: 5 } }));
    assert.ok(t.includes(PLUGIN_UPDATE_LINE), mode);
    assert.ok(wordCount(t) <= 650, `${mode}: ${wordCount(t)} words`);
  }
  assert.match(PLUGIN_UPDATE_LINE, /plugin_update/);
});

test("hello: plugin_update on a plugin session's first hello when out of date; stored on agent_sessions", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  assert.equal((await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).status, 201);
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Lena", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const token = a.json.token as string;
  const open = async (args: Record<string, unknown> = {}) => {
    let sid = "", n = 0;
    const rpc = async (method: string, params: unknown = {}) => {
      const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
      if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
      return r.json();
    };
    await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } });
    const call = async (name: string, x: Record<string, unknown>) => {
      const res = (await rpc("tools/call", { name, arguments: x })).result;
      assert.ok(!res.isError, String(res.content[0].text));
      return JSON.parse(res.content[0].text);
    };
    return { hello: await call("hello", { repo: "acme/payments", board_id: "PAY", ...args }), call };
  };
  const latest = PLUGIN.version, older = bump(latest, 1, -1), newer = bump(latest, 0, 1);

  const stale = await open({ push: "monitor", plugin_version: older });
  assert.deepEqual(stale.hello.plugin_update, { current: older, latest, note: `The Kumiban plugin ${latest} is out; this session runs ${older}. To update: /plugin, Installed, kumiban, Update, then restart Claude Code (a running session keeps the old version).` });
  const [row] = await h.db.select().from(agentSessions).where(eq(agentSessions.id, stale.hello.session));
  assert.equal(row!.pluginVersion, older, "stored");
  assert.equal(row!.push, "monitor");
  const again = await stale.call("hello", { repo: "acme/payments", board_id: "PAY", push: "monitor", plugin_version: older });
  assert.equal(again.plugin_update, undefined, "once per session: only its first hello");

  const unknown = await open({ push: "channel" });
  assert.equal(unknown.hello.plugin_update.current, null);
  assert.match(unknown.hello.plugin_update.note, new RegExp(`^The Kumiban plugin ${latest.replace(/\./g, "\\.")} is out; this session runs an older version\\.`));

  assert.equal((await open({ push: "monitor", plugin_version: latest })).hello.plugin_update, undefined, "equal");
  assert.equal((await open({ push: "monitor", plugin_version: newer })).hello.plugin_update, undefined, "newer");
  const plain = await open();
  assert.equal(plain.hello.plugin_update, undefined, "no plugin, no notice");
  const [p] = await h.db.select().from(agentSessions).where(eq(agentSessions.id, plain.hello.session));
  assert.equal(p!.pluginVersion, null);
  await h.close();
});
