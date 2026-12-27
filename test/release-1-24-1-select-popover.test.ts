// SPDX-License-Identifier: FSL-1.1-MIT
// 1.24.1: a Select's list is drawn in the top layer (a manual popover placed from its button), so no dialog or scrolling
// box clips it, and it flips and caps against the window only. Replaces the 1.23.5 dialog-measuring test.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { menuRoom } from "../src/web/ui/lib/menu-room.ts";

const read = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "..", f), "utf8");

test("Add to memory's Type list on a 1039 px window: the dialog no longer counts, so all six types fit below", () => {
  // measured: the dialog spans 36-400 and its Type button sits near the bottom of it; six options want 224 px
  const m = menuRoom({ top: 300, bottom: 336 }, 1039, 224);
  assert.equal(m.up, false);
  assert.ok(m.room >= 224, `room ${m.room} fits all six options`);
});

test("outside a dialog with room below, the list opens down at its full height", () => {
  assert.deepEqual(menuRoom({ top: 200, bottom: 240 }, 900, 300), { up: false, room: 652 });
});

test("not enough room below and more above: it opens up, capped to the room above", () => {
  const m = menuRoom({ top: 700, bottom: 740 }, 900, 320);
  assert.equal(m.up, true);
  assert.equal(m.room, 692);
});

test("short on both sides: the side with more room, capped so the list scrolls instead of running off the window", () => {
  const m = menuRoom({ top: 100, bottom: 140 }, 400, 320);
  assert.equal(m.up, false);
  assert.equal(m.room, 252);
});

test("Select draws the list as a manual popover placed from the button, and measures only the window", () => {
  const src = read("src/web/ui/components/inputs.tsx");
  assert.match(src, /<div ref=\{pop\} popover="manual" className=\{`xmenu/);
  assert.match(src, /!el\.matches\(":popover-open"\)\) el\.showPopover\(\)/, "shown once, even when an effect runs twice");
  assert.match(src, /menuRoom\(r, window\.innerHeight, h\)/);
  assert.doesNotMatch(src, /closest\("dialog"\)/, "the dialog no longer limits the list");
  assert.match(src, /addEventListener\("scroll", at, true\)/, "it follows its button when a dialog or the page scrolls");
  assert.match(src, /maxHeight: Math\.min\(320, room\)/);
});

test("the list's CSS places it from the button's variables, fixed, with the popover defaults undone", () => {
  const css = read("src/web/ui/styles/base.css"), chat = read("src/web/ui/chat.css");
  assert.match(css, /\.xmenu\{position:fixed;inset:auto;left:var\(--xl,0px\);top:calc\(var\(--xb,0px\) \+ 4px\);min-width:var\(--xw,0px\);border:0;color:inherit;/);
  assert.match(css, /\.xmenu\.up\{top:auto;bottom:calc\(var\(--xu,0px\) \+ 4px\)\}/);
  assert.match(css, /\.xsel\.bare \.xmenu\{min-width:max\(200px,var\(--xw,0px\)\)\}/);
  assert.match(chat, /\.tosel \.xmenu\{top:auto;bottom:calc\(var\(--xu,0px\) \+ 6px\)\}/, "the To picker still opens upward, 6 px above");
  assert.doesNotMatch(css + chat, /calc\(100% \+ [46]px\)/, "no list is placed relative to its Select box any more");
});
