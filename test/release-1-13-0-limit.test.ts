// SPDX-License-Identifier: FSL-1.1-MIT
// 1.13.0 (SPEC §11i item 9): the spending-limit DM follows design/slack/agent-limit.json; several agents at
// once go as one email and one DM with a list and Open Agents. On by default (item 8).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { closeMemoryDatabases } from "../src/server/db/index.ts";
import { limitPost } from "../src/server/notify/slack.ts";
import { mcp, ok, world } from "./release-1-12-0-notify-world.ts";

after(() => closeMemoryDatabases());
const APP = "https://kumiban.test", ANA = "ana@example.test";
const norm = (m: unknown) => JSON.parse(JSON.stringify(m).replaceAll("%APP_URL%", APP).replace(/,"action_id":"[a-z_]+"/g, ""));

test("spending-limit Slack DM: the design payload", () => {
  const want = norm(JSON.parse(fs.readFileSync("design/slack/agent-limit.json", "utf8")));
  const got = limitPost({ headline: "Claude Code · Marek hit its spending limit", items: [{ text: "Claude Code · Marek hit its spending limit", url: `${APP}/w/northwind/agents/claude-code-marek` }], url: `${APP}/w/northwind/agents/claude-code-marek` });
  assert.deepEqual(norm(got), want);
  const two = limitPost({ headline: "2 agents hit their spending limit", items: [{ text: "A <b> hit its spending limit", url: `${APP}/a` }, { text: "B hit its spending limit", url: `${APP}/b` }], url: `${APP}/w/northwind/agents` });
  assert.match(JSON.stringify(two.blocks), /\*<https:\/\/kumiban\.test\/w\/northwind\/agents\|2 agents hit their spending limit>\*/); // 1.14.1: the headline links Agents
  assert.match(JSON.stringify(two.blocks), /A &lt;b&gt; hit/);
});

test("two agents at their limits: one email with the list and Open Agents, one DM; on by default", async () => {
  const w = await world();
  const two = await ok(w.ana.post(`/api/workspaces/${w.ws}/agents`, { name: "Codex · Ana", client: "codex", boardScope: [w.boardId] }));
  const m2 = mcp(w.h, two.token);
  await m2.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  w.h.mailer.sent.length = 0; // the "agent connected" email
  await w.one.call("report_limit", {});
  await m2.call("report_limit", {});
  await w.sweep();
  const m = w.mailsTo(ANA);
  assert.equal(m.length, 1, m.map((x) => x.subject).join(" | "));
  assert.equal(m[0]!.subject, "2 agents hit their spending limit");
  assert.match(m[0]!.text, new RegExp(`Open Agents: http://kumiban.test/w/[^/]+/agents\\n`));
  assert.equal(w.fake.dms.length, 1);
  assert.match(JSON.stringify(w.fake.dms[0]!.msg.blocks), /\/agents\|2 agents hit their spending limit>/); // 1.14.1: the headline links Agents
  await w.h.close();
});
