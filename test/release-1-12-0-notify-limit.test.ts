// SPDX-License-Identifier: FSL-1.1-MIT
// 1.12.0: an agent hitting its spending limit tells its owner once per limit period (bell; email and Slack per
// the Spending limit row, on by default since 1.13.0); the bell row opens Manage agent.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeMemoryDatabases } from "../src/server/db/index.ts";
import { CAP_DEFAULT_MS } from "../src/server/agents/limit.ts";
import { ok, world } from "./release-1-12-0-notify-world.ts";
import type { W } from "./release-1-12-0-notify-world.ts";

after(() => closeMemoryDatabases());
const ANA = "ana@example.test";
async function setPref(b: W["ana"], ev: string, v: { email: boolean; slack: boolean }) {
  const p = await ok<{ prefs: { events: Record<string, unknown>; activeFrom: number; activeTo: number; weekdaysOnly: boolean } }>(b.get("/api/me/notifications"));
  await ok(b.put("/api/me/notifications", { events: { ...p.prefs.events, [ev]: v }, activeFrom: p.prefs.activeFrom, activeTo: p.prefs.activeTo, weekdaysOnly: p.prefs.weekdaysOnly }));
}

test("spending limit: the owner's bell once per limit period; nobody else; a new period tells them again", async () => {
  const w = await world();
  await w.one.call("report_limit", { note: "daily cap" });
  await w.one.call("report_limit", { note: "still capped" }); // a repeat while capped
  const rows = await w.notes(w.anaId, "limit");
  assert.equal(rows.length, 1, "once per period");
  assert.equal(rows[0]!.text, "Claude Code · Ana hit its spending limit");
  assert.equal(rows[0]!.agentId, w.one.id);
  assert.equal((await w.notes(w.marekId, "limit")).length, 0, "only the owner");
  // the period ends (24 h without resets_at): a new report is a new period
  w.h.clock.advance(CAP_DEFAULT_MS + 60e3);
  await w.one.call("report_limit", {});
  assert.equal((await w.notes(w.anaId, "limit")).length, 2);
});

test("spending limit: any other call clears the cap, so the next report notifies again", async () => {
  const w = await world();
  await w.one.call("report_limit", {});
  await w.one.call("list_my_cards", {});
  await w.one.call("report_limit", {});
  assert.equal((await w.notes(w.anaId, "limit")).length, 2);
});

// 1.13.0 (SPEC §11i item 8): on by default; off when the person turns the row off
test("spending limit: email and Slack on by default; off when the person turns the row off", async () => {
  const w = await world();
  await setPref(w.ana, "limit", { email: false, slack: false });
  await w.one.call("report_limit", {});
  await w.sweep();
  assert.equal(w.mailsTo(ANA).length, 0);
  assert.equal(w.fake.dms.length, 0);
  await setPref(w.ana, "limit", { email: true, slack: true });
  w.h.clock.advance(CAP_DEFAULT_MS + 60e3);
  await w.one.call("report_limit", {});
  await w.sweep();
  const m = w.mailsTo(ANA);
  assert.equal(m.length, 1);
  assert.equal(m[0]!.subject, "Claude Code · Ana hit its spending limit");
  assert.match(m[0]!.text, /\/agents\/claude-code-ana/, "links to Manage agent");
  assert.equal(w.fake.dms.length, 1);
  assert.equal(w.fake.dms[0]!.msg.text, "Claude Code · Ana hit its spending limit");
});

test("spending limit: the bell row carries the agent's short address, to open Manage agent", async () => {
  const w = await world();
  await w.one.call("report_limit", {});
  const bell = await ok<{ notifications: { type: string; agentSlug?: string | null }[] }>(w.ana.get(`/api/workspaces/${w.ws}/notifications`));
  const row = bell.notifications.find((n) => n.type === "limit");
  assert.equal(row?.agentSlug, "claude-code-ana");
});
