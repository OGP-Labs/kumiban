// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: pure checks for time zones: which names are accepted, and the Settings › Account zone list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { validZone, zoneList } from "../src/shared/time-zone.ts";

test("validZone: IANA names and UTC pass, trimmed; anything else is null", () => {
  assert.equal(validZone("Asia/Kolkata"), "Asia/Kolkata");
  assert.equal(validZone(" Europe/Berlin "), "Europe/Berlin");
  assert.equal(validZone("UTC"), "UTC");
  for (const bad of ["", "IST", "EST", "GMT", "Asia/", "/Kolkata", "Mars/Olympus", "Europe/Berlin; drop table", "<b>", "a".repeat(65), 42, null, undefined, {}]) assert.equal(validZone(bad), null, String(bad));
});

test("zoneList: the current zone and UTC always listed, no duplicates", () => {
  const l = zoneList("Asia/Kolkata");
  assert.ok(l.includes("Asia/Kolkata") && l.includes("UTC"));
  assert.equal(new Set(l).size, l.length);
  assert.ok(zoneList(null).includes("UTC"));
});
