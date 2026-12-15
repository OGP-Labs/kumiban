// SPDX-License-Identifier: FSL-1.1-MIT
// Motion and layout (SPEC §11e): which cards play cardIn, and the CSS
// values taken from the prototype. Pure: no server, no browser. The CSS checks are a deliberate lint gate: they pin the
// reduced-motion rules and the prototype's motion values in the stylesheets, which no rendered state shows on its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isFreshCard, seenOf } from "../src/web/ui/lib/motion.ts";

test("cardIn: only cards new since the board last rendered", () => {
  assert.equal(isFreshCard(null, "b1", "c1"), false, "the first render animates nothing");
  const seen = seenOf("b1", ["c1", "c2"]);
  assert.equal(isFreshCard(seen, "b1", "c1"), false, "a known card (moved to another list) doesn't replay");
  assert.equal(isFreshCard(seen, "b1", "c3"), true, "a card that arrived live");
  assert.equal(isFreshCard(seen, "b2", "c3"), false, "another board's first render");
  const opt = seenOf("b1", ["c1", "tmp-1"]);
  assert.equal(opt.tmp, true);
  assert.equal(isFreshCard(seenOf("b1", ["c1"]), "b1", "tmp-1"), true, "the optimistic card animates when added");
  assert.equal(isFreshCard(opt, "b1", "c9"), false, "the real card replacing it doesn't animate again");
});

const web = path.join(import.meta.dirname, "..", "src", "web", "ui");
const css = (f: string) => fs.readFileSync(path.join(web, f), "utf8");

test("layout and motion values match the prototype", () => {
  const base = css("styles/base.css"), card = css("card-detail.css"), shell = css("shell.css"), chat = css("chat.css");
  assert.doesNotMatch(shell, /\.main\{[^}]*max-width:1200px/, ".main has no 1200 px cap");
  assert.match(base, /dialog\.dlg:not\(\.lg\):not\(\.palette\)\{margin-top:36px/);
  assert.match(base, /dialog\.dlg\.narrow\{width:min\(620px/);
  assert.match(base, /dialog\.dlg\.tiny\{width:min\(460px/);
  assert.match(card, /\.drawer\{position:fixed;top:56px;[^}]*width:min\(400px,100vw\)[^}]*animation:slideIn var\(--med\)/);
  assert.match(card, /\.chat-open \.drawer\{right:var\(--chat-w/);
  assert.match(card, /\.ci\.dragghost\{[^}]*rotate:1\.5deg/);
  assert.match(base, /\.card\.enter\{animation:cardIn var\(--med\)/);
  assert.match(chat, /\.chatp\.enter\{animation:cpIn/);
  assert.doesNotMatch(chat, /\.chatp\{[^}]*animation:cpIn/, "the panel doesn't replay cpIn when it moves into the card");
  // every new animation stops under reduced motion
  assert.match(base, /prefers-reduced-motion:reduce\)\{\.card\.enter,\.ring\.bump,\.cbx\.bump,\.sbody\.enter/);
});
