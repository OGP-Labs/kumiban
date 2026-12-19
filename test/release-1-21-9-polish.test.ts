// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.9 app polish: the checklist activity sentence for both event names (agent ticks stored before 1.21.9 read
// checklist_item_checked/unchecked), the one date format (src/shared/dates.ts), and the search highlight window.
import assert from "node:assert/strict";
import test from "node:test";
import { describe } from "../src/web/ui/lib/activity-text.ts";
import { calendarDate, clockTime, dateTime, dayName, longDate, shortDate } from "../src/shared/dates.ts";
import { ago } from "../src/shared/ago.ts";
import { hitParts, LEAD } from "../src/web/ui/lib/search-hit.ts";
import type { ActivityEvent } from "../src/web/integration/types.ts";

const ev = (type: string, payload: Record<string, unknown> = {}): ActivityEvent =>
  ({ id: "e1", cardId: "c1", actorType: "agent", actorId: "a1", type, payload, createdAt: "2026-12-10T08:00:00Z" });

test("a checklist tick names the item, for the current event names and the old agent ones", () => {
  assert.equal(describe(ev("checklist_item_done", { text: "Backoff" })), "completed “Backoff”");
  assert.equal(describe(ev("checklist_item_checked", { text: "Backoff" })), "completed “Backoff”");
  assert.equal(describe(ev("checklist_item_reopened", { text: "Backoff" })), "reopened “Backoff”");
  assert.equal(describe(ev("checklist_item_unchecked", { text: "Backoff" })), "reopened “Backoff”");
});

test("dates read the prototype's way in the given zone: Dec 17, 2026, 8:33 AM", () => {
  const t = "2026-12-17T03:03:00Z";
  assert.equal(dateTime(t, "Asia/Kolkata"), "Dec 17, 2026, 8:33 AM");
  assert.equal(dateTime(t, "UTC"), "Dec 17, 2026, 3:03 AM");
  assert.equal(dateTime("2026-12-19T19:22:00Z", "Asia/Kolkata"), "Dec 20, 2026, 12:52 AM", "midnight is 12, never 0");
  assert.equal(shortDate(t, "UTC"), "Dec 17");
  assert.equal(longDate(t, "UTC"), "Dec 17, 2026");
  assert.equal(clockTime(t, "America/New_York"), "10:03 PM");
  assert.equal(dayName(t, { timeZone: "UTC" }), "Thu");
  assert.equal(dayName(t, { long: true, timeZone: "UTC" }), "Thursday, Dec 17");
  assert.equal(dayName(t, { long: true, year: true, timeZone: "UTC" }), "Thursday, Dec 17, 2026");
});

test("a calendar date (a due date) is the same day wherever the viewer is", () => {
  assert.equal(calendarDate("2026-12-20"), "Dec 20");
  assert.equal(calendarDate("2026-01-01"), "Jan 1");
});

test("ago still ends in the short date after a day", () => {
  assert.equal(ago("2026-12-01T12:00:00Z", "2026-12-10T12:00:00Z"), "Dec 1");
  assert.equal(ago("2026-12-10T11:00:00Z", "2026-12-10T12:00:00Z"), "1 h ago");
});

test("search highlight: an early match keeps the whole title; a late one starts a few words before it", () => {
  assert.deepEqual(hitParts("Slack app setup", "slack"), { before: "", match: "Slack", after: " app setup" });
  assert.equal(hitParts("Nothing here", "slack"), null);
  assert.equal(hitParts("x", ""), null);
  const long = "Move the notification preferences for decisions and comments into Slack settings";
  const h = hitParts(long, "slack")!;
  assert.ok(long.toLowerCase().indexOf("slack") > LEAD);
  assert.equal(h.match, "Slack");
  assert.ok(h.before.startsWith("…"));
  assert.ok(h.before.length <= 18, h.before);
  assert.equal(h.before.slice(1) + h.match + h.after, long.slice(long.length - (h.before.length - 1 + h.match.length + h.after.length)));
  assert.notEqual(h.before[1], " ", "starts on a word");
});
