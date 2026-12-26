// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.7: the connect docs explain Claude Code's MCP scopes, the plugin or the direct entry, several workspaces on one
// machine, and how to check and remove an entry; the README points to that section.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the connect page covers scopes, plugin or direct entry, several workspaces, and check and remove", () => {
  const doc = read("docs/connect-your-agent.md");
  const at = doc.indexOf("## Claude Code: scopes, plugin or direct entry, several workspaces");
  assert.ok(at > 0, "the section exists");
  const s = doc.slice(at, doc.indexOf("\n## ", at + 5));
  for (const scope of ["local", "project", "user"]) assert.match(s, new RegExp(`claude mcp add --scope ${scope} --transport http kumiban https://kumiban\\.example/mcp`), scope);
  assert.match(s, /### Pick one: the plugin or the direct entry/);
  assert.match(s, /every tool shows twice/);
  assert.match(s, /claude mcp add --scope project --transport http kumiban-demo https:\/\/kumiban\.example\/mcp/);
  assert.match(s, /"enabledPlugins": \{\n\s+"kumiban@kumiban": false\n\s+\}/);
  assert.match(s, /claude mcp list/);
  assert.match(s, /claude mcp remove kumiban --scope user/);
  assert.doesNotMatch(s, /open source/i);
});

test("the README's Connecting agents section links to it", () => {
  const readme = read("README.md");
  const conn = readme.slice(readme.indexOf("## Connecting agents"), readme.indexOf("### Why no agent framework"));
  assert.match(conn, /\(docs\/connect-your-agent\.md#claude-code-scopes-plugin-or-direct-entry-several-workspaces\)/);
});
