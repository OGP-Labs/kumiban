// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.5: a Select's list inside a dialog is measured against the dialog, not only the window, so it is never cut off
// at the dialog's edge (the Type list in Add to memory lost Fact and Preference).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { menuRoom } from "../src/web/ui/lib/menu-room.ts";

test("Add to memory's Type list: not enough room below inside the dialog, more above, so it opens up and fits", () => {
  // the dialog spans 100-592 on a 1512 px window; the Type button sits at 332-380; six options want 224 px
  const m = menuRoom({ top: 332, bottom: 380 }, { top: 100, bottom: 592 }, 1512, 224);
  assert.equal(m.up, true);
  assert.ok(m.room >= 224, `room ${m.room} fits all six options`);
});

test("the window alone would have opened it down into the dialog's edge (the 1.23.4 behaviour)", () => {
  const m = menuRoom({ top: 332, bottom: 380 }, null, 1512, 224);
  assert.equal(m.up, false);
});

test("outside a dialog with room below, the list opens down at its full height", () => {
  const m = menuRoom({ top: 200, bottom: 240 }, null, 900, 300);
  assert.deepEqual(m, { up: false, room: 652 });
});

test("short on both sides: the side with more room, capped to it so the list scrolls instead of being cut off", () => {
  const m = menuRoom({ top: 180, bottom: 220 }, { top: 100, bottom: 400 }, 900, 320);
  assert.equal(m.up, false);
  assert.equal(m.room, 172);
});

test("Select uses it with the dialog it sits in, and caps the list's height", () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "../src/web/ui/components/inputs.tsx"), "utf8");
  assert.match(src, /menuRoom\(r, btn\.current\?\.closest\("dialog"\)/);
  assert.match(src, /maxHeight: Math\.min\(320, room\)/);
});
