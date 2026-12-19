// SPDX-License-Identifier: FSL-1.1-MIT
// the one time wording, and the session rules
// behind the Agents page. Pure: no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ago, agoMs } from "../src/shared/ago.ts";
import { ago as webAgo } from "../src/web/ui/lib/activity-text.ts";
import { NO_HELLO_MS, sessionlessKey, shownSession } from "../src/server/sessions.ts";
import { splitSessions } from "../src/web/ui/lib/session-rows.ts";

const MIN = 60e3, HOUR = 60 * MIN;
const now = Date.parse("2026-12-11T12:00:00Z");
const before = (ms: number) => new Date(now - ms).toISOString();

test("ago: 'just now', '14 min ago', '3 h ago', then the date; one helper on the web and the server", () => {
  assert.equal(ago(before(20e3), now), "just now");
  assert.equal(ago(before(14 * MIN + 40e3), now), "14 min ago");
  assert.equal(ago(before(59 * MIN), now), "59 min ago");
  assert.equal(ago(before(3 * HOUR + 50 * MIN), now), "3 h ago");
  assert.equal(ago("2026-12-08T09:00:00Z", now), "Dec 8");
  assert.equal(ago(before(-5 * MIN), now), "just now", "a clock a little ahead never reads negative");
  assert.equal(ago(new Date(now - 2 * MIN), new Date(now)), "2 min ago", "Dates and the server's now work too");
  assert.equal(webAgo, ago, "activity-text re-exports the shared helper");
  assert.equal(agoMs(15 * MIN), "15 min ago");
  assert.equal(agoMs(30 * HOUR), "30 h ago", "with no date to show, hours keep counting");
  assert.doesNotMatch(`last seen ${ago(before(40 * MIN), now)}`, /ago ago/);
});

test("a session that never said hello is shown for about an hour after it was last seen", () => {
  const at = new Date(now);
  const s = (o: { repo?: string; boardId?: string; quiet: number }) => ({ repo: o.repo ?? null, boardId: o.boardId ?? null, lastSeenAt: new Date(now - o.quiet) });
  assert.ok(shownSession(s({ quiet: 10 * MIN }), at));
  assert.ok(!shownSession(s({ quiet: NO_HELLO_MS + MIN }), at));
  assert.ok(shownSession(s({ repo: "northwind/api", quiet: 5 * HOUR }), at), "said hello: stays (ended ones fold)");
  assert.ok(!shownSession(s({ boardId: "b1", quiet: 5 * HOUR }), at), "1.21.4: a board alone (from set_working) is not hello");
});

test("without Mcp-Session-Id, hello takes over the session that hasn't said hello, and repo-less calls join the latest", () => {
  const A = "agent-1";
  assert.equal(sessionlessKey(A, null, []), "agent-1:default");
  assert.equal(sessionlessKey(A, "northwind/api", []), "agent-1:northwind/api");
  const dflt = { key: "agent-1:default", repo: null, lastSeenAt: new Date(now - MIN) };
  assert.equal(sessionlessKey(A, "northwind/api", [dflt]), "agent-1:default", "hello lands on the row read_messages used");
  const api = { key: "agent-1:default", repo: "northwind/api", lastSeenAt: new Date(now) };
  assert.equal(sessionlessKey(A, null, [api]), "agent-1:default", "set_working after hello: same row");
  const web = { key: "agent-1:northwind/web", repo: "northwind/web", lastSeenAt: new Date(now - 2 * MIN) };
  assert.equal(sessionlessKey(A, "northwind/web", [api, web]), "agent-1:northwind/web", "a second repository keeps its own row");
  assert.equal(sessionlessKey(A, "northwind/new", [api, web]), "agent-1:northwind/new");
  assert.equal(sessionlessKey(A, null, [web, api]), "agent-1:default", "the latest seen, whatever the order");
  assert.equal(sessionlessKey(A, null, [{ key: "other:default", repo: null, lastSeenAt: new Date(now) }]), "agent-1:default", "never another agent's row");
});

test("ended sessions fold into one row after the live and idle ones", () => {
  const ss = [{ id: "1", live: true, state: "live" as const }, { id: "2", live: false, state: "ended" as const }, { id: "3", live: false, state: "idle" as const }, { id: "4", live: false, state: "ended" as const }];
  const { open, ended } = splitSessions(ss);
  assert.deepEqual(open.map((s) => s.id), ["1", "3"]);
  assert.deepEqual(ended.map((s) => s.id), ["2", "4"]);
});
