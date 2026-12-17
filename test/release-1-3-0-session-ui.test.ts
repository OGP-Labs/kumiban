// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: the words, hints and lines the web shows for sessions. Pure: no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { STATUS_HINT, STATUS_WORD, endedLine, isActive, mainChatLine, needsListenHint, pillText, sessCount, sessProject, sortByStatus, statusOf, statusText, topStatus } from "../src/shared/session-status.ts";
import { STATUS_HINT as SERVER_HINT, STATUS_WORD as SERVER_WORD } from "../src/server/sessions.ts";
import { splitSessions } from "../src/web/ui/lib/session-rows.ts";

const MIN = 60e3, HOUR = 60 * MIN;
const now = Date.parse("2026-12-11T12:00:00Z");
const before = (ms: number) => new Date(now - ms).toISOString();

test("one set of words and hints, shared by the server and the web", () => {
  assert.equal(SERVER_WORD, STATUS_WORD);
  assert.equal(SERVER_HINT, STATUS_HINT);
  assert.deepEqual(Object.values(STATUS_WORD), ["Listening", "Working", "Idle", "Ended"]);
  assert.equal(STATUS_HINT.listening, "Replies at its next check");
  assert.equal(STATUS_HINT.working, "Replies on its next turn");
});

test("status: the API's status wins; 1.2's state and live are the fallback (Live maps to Working)", () => {
  assert.equal(statusOf({ status: "listening", state: "live", live: true }), "listening");
  assert.equal(statusOf({ state: "live", live: true }), "working");
  assert.equal(statusOf({ state: "idle", live: false }), "idle");
  assert.equal(statusOf({ live: false }), "ended");
  assert.equal(statusOf({ live: true }), "working");
  assert.equal(isActive({ status: "idle" }), false);
  assert.equal(isActive({ status: "listening" }), true);
});

test("status line: word, last seen only when quiet, then the hint", () => {
  assert.equal(statusText("working"), "Working · Replies on its next turn");
  assert.equal(statusText("idle", { lastSeenAt: before(14 * MIN), now }), "Idle · last seen 14 min ago · It reads this when it next checks");
  assert.equal(statusText("listening", { lastSeenAt: before(14 * MIN), now }), "Listening · Replies at its next check", "no last seen while listening");
  assert.equal(statusText("ended", { lastSeenAt: before(3 * HOUR), now, hint: false }), "Ended · last seen 3 h ago");
});

test("busiest first: Working, Listening, Idle, Ended; ended ones fold", () => {
  const ss = [{ id: "e", status: "ended" as const }, { id: "i", status: "idle" as const }, { id: "l", status: "listening" as const }, { id: "w", status: "working" as const }];
  assert.deepEqual(sortByStatus(ss).map((s) => s.id), ["w", "l", "i", "e"]);
  const { open, ended } = splitSessions(ss);
  assert.deepEqual(open.map((s) => s.id), ["l", "w", "i"], "1.19.1: live ones (Working, Listening) together, by start time, then idle");
  assert.deepEqual(ended.map((s) => s.id), ["e"]);
  assert.equal(topStatus(ss), "working");
  assert.equal(topStatus([{ status: "ended" }]), null);
});

test("Agents page count, main chat header and board pill", () => {
  assert.equal(sessCount([{ status: "working" }, { status: "listening" }, { status: "idle" }]), "3 sessions · 2 live · 1 listening");
  assert.equal(sessCount([{ status: "ended" }]), "1 session");
  assert.equal(mainChatLine([{ status: "working" }, { status: "idle" }, { status: "ended" }]), "Main chat · 2 open sessions");
  assert.equal(mainChatLine([{ status: "listening" }]), "Main chat · 1 open session");
  assert.equal(mainChatLine([{ status: "ended" }]), null);
  const two = pillText([{ agent: "Claude Code · Lena", status: "working" }, { agent: "Cursor · Marek", status: "listening" }, { agent: "x", status: "ended" }]);
  assert.deepEqual(two, { label: "2 agent sessions here", counts: "1 working · 1 listening", top: "working", n: 2 });
  const one = pillText([{ agent: "Claude Code · Lena", status: "idle" }]);
  assert.equal(one.label, "Claude Code · Lena is idle here");
  assert.equal(one.counts, "idle");
});

test("ended bar, listen hint and the session's project", () => {
  assert.equal(endedLine(before(3 * HOUR), now), "This session ended 3 h ago. It won’t read new messages here.");
  assert.equal(needsListenHint("Claude Code", "idle"), true);
  assert.equal(needsListenHint("Claude Code", "working"), true);
  assert.equal(needsListenHint("Claude Code", "listening"), false, "already listening");
  assert.equal(needsListenHint("Cursor", "idle"), false, "only Claude Code has the listen prompt");
  assert.equal(needsListenHint("Claude Code", "ended"), false);
  assert.equal(sessProject("Payments", "northwind/payments"), "Payments");
  assert.equal(sessProject(null, "northwind/web"), "web");
  assert.equal(sessProject(null, null), "No board");
});
