// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0 (SPEC §11e item 21): the four session statuses and what an MCP call stamps. Pure: no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENDED_MS, LISTEN_MS, STATUS_HINT, WORK_MS, sessionState, sessionStatus, stampsOf } from "../src/server/sessions.ts";

const now = new Date("2026-12-11T12:00:00Z"), at = (ms: number) => new Date(now.getTime() - ms);
const s = (o: { seen?: number; listened?: number | null; worked?: number | null; ended?: boolean }) => ({
  lastSeenAt: at(o.seen ?? 0), endedAt: o.ended ? at(0) : null,
  listenedAt: o.listened === undefined || o.listened === null ? null : at(o.listened), workedAt: o.worked === undefined || o.worked === null ? null : at(o.worked),
});

test("status: Listening within 3 minutes of a read_messages call, Working within 5 of another call", () => {
  assert.equal(sessionStatus(s({ listened: LISTEN_MS - 1 }), now), "listening");
  assert.equal(sessionStatus(s({ listened: LISTEN_MS + 1 }), now), "idle");
  assert.equal(sessionStatus(s({ worked: WORK_MS - 1 }), now), "working");
  assert.equal(sessionStatus(s({ worked: WORK_MS + 1 }), now), "idle");
  assert.equal(sessionStatus(s({}), now), "idle", "an open stream alone (last_seen_at) is Idle, never Working");
});

test("status precedence: when both are recent, the newer call wins", () => {
  assert.equal(sessionStatus(s({ listened: 60e3, worked: 120e3 }), now), "listening");
  assert.equal(sessionStatus(s({ listened: 120e3, worked: 60e3 }), now), "working");
  // the listen window ran out, the work window didn't
  assert.equal(sessionStatus(s({ listened: LISTEN_MS + 1, worked: 4 * 60e3 }), now), "working");
  assert.equal(sessionStatus(s({ listened: 60e3, worked: WORK_MS + 1 }), now), "listening");
});

test("status: Ended when the client closed it or 2 hours silent, whatever came before", () => {
  assert.equal(sessionStatus(s({ listened: 1000, ended: true }), now), "ended");
  assert.equal(sessionStatus(s({ seen: ENDED_MS + 1, listened: 1000 }), now), "ended");
  assert.equal(sessionStatus(null, now), "ended");
  // the 1.2 three states stay for the UI until it switches over
  assert.equal(sessionState(s({ listened: 1000 }), now), "live");
});

test("hints say what each status means for a reply", () => {
  assert.deepEqual(STATUS_HINT, {
    listening: "Replies at its next check",
    working: "Replies on its next turn",
    idle: "It reads this when it next checks",
    ended: "Closed. Continue in the main chat or hand it over",
  });
});

test("an MCP POST stamps listened for read_messages, worked for any other tool, neither for the rest", () => {
  assert.deepEqual(stampsOf([{ method: "tools/call", name: "read_messages" }]), { listened: true, worked: false, calls: 1 });
  assert.deepEqual(stampsOf([{ method: "tools/call", name: "set_working" }]), { listened: false, worked: true, calls: 1 });
  assert.deepEqual(stampsOf([{ method: "tools/call", name: "read_messages" }, { method: "tools/call", name: "get_card" }]), { listened: true, worked: true, calls: 2 });
  assert.deepEqual(stampsOf([{ method: "initialize" }, { method: "ping" }, { method: "prompts/list" }, { method: "resources/read" }]), { listened: false, worked: false, calls: 0 });
});
