// SPDX-License-Identifier: FSL-1.1-MIT
// 1.13.0 (SPEC §11i item 3): what waits outside a person's active hours (decisions waiting on them, answers,
// mentions and replies, comments on what they own) goes as one summary email when the hours start; what arrives after
// that goes as before. The clock starts Tuesday 12:00 UTC; Ana's hours are the default 09:00 to 18:00 UTC.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeMemoryDatabases } from "../src/server/db/index.ts";
import { activeSince } from "../src/server/notify/prefs.ts";
import { sinceLabel } from "../src/server/notify/deliver.ts";
import { ok, world } from "./release-1-12-0-notify-world.ts";

after(() => closeMemoryDatabases());
const ANA = "ana@example.test", H = 3600e3;

test("activeSince: the start of these active hours and the end of the last ones", () => {
  const p = { activeFrom: 9, activeTo: 18, timeZone: "UTC", weekdaysOnly: false };
  const w = activeSince(p, new Date("2026-12-09T09:05:00Z"));
  assert.equal(w?.start.toISOString(), "2026-12-09T09:00:00.000Z");
  assert.equal(w?.since?.toISOString(), "2026-12-08T18:00:00.000Z");
  assert.equal(activeSince(p, new Date("2026-12-09T20:00:00Z")), null, "outside active hours");
  assert.equal(activeSince({ ...p, activeTo: 9 }, new Date("2026-12-09T20:00:00Z")), null, "all day never starts");
  // weekdays only: Monday's hours follow Friday's
  const mon = activeSince({ ...p, weekdaysOnly: true }, new Date("2026-12-14T10:00:00Z"));
  assert.equal(mon?.since?.toISOString(), "2026-12-11T18:00:00.000Z");
  // a zone off by half an hour
  assert.equal(activeSince({ ...p, timeZone: "Asia/Kolkata" }, new Date("2026-12-09T04:00:00Z"))?.start.toISOString(), "2026-12-09T03:30:00.000Z");
  assert.equal(sinceLabel(new Date("2026-12-08T18:00:00Z"), new Date("2026-12-09T09:05:00Z"), "UTC"), "yesterday 18:00");
  assert.equal(sinceLabel(new Date("2026-12-11T18:00:00Z"), new Date("2026-12-14T09:05:00Z"), "UTC"), "Friday 18:00");
});

test("summary: what waited overnight goes as one email when active hours start; later items go one by one", async () => {
  const w = await world();
  w.h.clock.advance(8 * H); // 20:00, after Ana's hours
  await w.one.call("ask_person", { card_id: "PAY-1", question: "Which refund window?", to: "Ana", options: [{ label: "14 days" }, { label: "30 days" }], wait_seconds: 0 });
  await ok(w.marek.post(`/api/cards/${w.cardId}/comments`, { body: "Looks good to me." }));
  await ok(w.marek.post(`/api/cards/${w.cardId}/comments`, { body: "@Ana can you check the copy?" }));
  await w.sweep();
  assert.equal(w.mailsTo(ANA).length, 0, "held outside active hours");
  w.h.clock.advance(13 * H - 11 * 60e3); // 09:00 the next day
  await w.sweep(5 * 60e3);
  const m = w.mailsTo(ANA);
  assert.equal(m.length, 1, m.map((x) => x.subject).join(" | "));
  assert.equal(m[0]!.subject, "While you were away: 1 decision waiting on you, 1 mention and 1 comment");
  assert.match(m[0]!.text, /Since yesterday 18:00/);
  assert.match(m[0]!.text, /Which refund window\?/);
  // a question that arrives now is its own email
  await w.one.call("ask_person", { card_id: "PAY-1", question: "Ship it today?", to: "Ana", wait_seconds: 0 });
  await w.sweep();
  const later = w.mailsTo(ANA).slice(1);
  assert.equal(later.length, 1);
  assert.doesNotMatch(later[0]!.subject, /While you were away/);
  await w.h.close();
});

test("summary: a row whose Email box is off stays out of it", async () => {
  const w = await world();
  const p = await ok<{ prefs: Record<string, any> }>(w.ana.get("/api/me/notifications"));
  await ok(w.ana.put("/api/me/notifications", { ...p.prefs, timeZone: undefined, events: { ...p.prefs.events, comment: { email: false, slack: false } } }));
  w.h.clock.advance(8 * H);
  await ok(w.marek.post(`/api/cards/${w.cardId}/comments`, { body: "Only a comment." }));
  w.h.clock.advance(13 * H);
  await w.sweep(5 * 60e3);
  assert.equal(w.mailsTo(ANA).length, 0);
  await w.h.close();
});
