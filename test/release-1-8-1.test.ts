// SPDX-License-Identifier: FSL-1.1-MIT
// 1.8.1: "Edit lists and labels" is on for new agents, off when the owner unticks it, and agents created
// before keep their setting (the column default stays false; every creation path sets it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { harness, setUp } from "./helpers.ts";

test("1.8.1: a new agent can edit lists and labels unless the owner unticks it", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const on = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(on.status, 201, JSON.stringify(on.json));
  assert.equal((await owner.get(`/api/agents/${on.json.agent.id}`)).json.agent.perms.lists, true);
  const off = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Cursor · Ana", client: "cursor",
    perms: { create: true, move: true, edit: true, post: true, archive: false, lists: false } });
  assert.equal(off.status, 201, JSON.stringify(off.json));
  assert.equal((await owner.get(`/api/agents/${off.json.agent.id}`)).json.agent.perms.lists, false);
});

test("1.8.1: the sign-in page, the token wizard and the sign-in default start with lists on", () => {
  const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
  assert.match(src("server/agents/oauth.ts"), /DEFAULT_PERMS = \{[^}]*lists: true \}/);
  assert.match(src("web/ui/consent.tsx"), /useState<Perms>\(\{[^}]*lists: true \}\)/);
  assert.match(src("web/ui/agents.tsx"), /perms: \{[^}]*archive: false, lists: true \} as Perms/);
  // the old "· off by default" hint next to the checkbox is gone, in the app and the prototype
  assert.doesNotMatch(src("web/ui/agents.tsx"), /off by default/);
  assert.doesNotMatch(readFileSync(new URL("../prototype/screens/agents.js", import.meta.url), "utf8"), /off by default/);
  // older agents keep what they had: the column default is unchanged, so no migration flips them
  assert.match(src("server/db/schema.ts"), /permLists: boolean\("perm_lists"\)\.notNull\(\)\.default\(false\)/);
});
