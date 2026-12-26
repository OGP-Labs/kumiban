// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.7: opening any dialog with the chat panel open drew the panel inside the dialog box for the length of the
// dialog's open animation. The panel moves into the top modal dialog (so it stays usable while the page behind is
// inert), and while modalIn animates `transform` the dialog is the containing block for the panel's position:fixed.
// The panel now moves in only after the dialog's own animations finish; the dialog's look is unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the chat panel waits for the dialog's open animation before moving into it", () => {
  const chat = src("src/web/ui/chat.tsx");
  const pick = /const pick = \(\) => \{([\s\S]*?)\n    \};/.exec(chat)?.[1] ?? "";
  assert.ok(pick, "pick() is found");
  assert.match(pick, /getAnimations\(\)/, "reads the dialog's running animations");
  assert.match(pick, /Promise\.allSettled\(opening\.map\(\(a\) => a\.finished\)\)\.then\(pick\)/, "picks again once they finish (or are cancelled by a close)");
  assert.ok(pick.indexOf("getAnimations") < pick.indexOf("setHost(top)"), "the move happens after the check");
  assert.match(chat, /return host \? createPortal\(panel, host\) : panel;/, "still portals into the dialog afterwards");
});

test("the dialog's open animation and the panel are unchanged", () => {
  const base = src("src/web/ui/styles/base.css");
  assert.match(base, /@keyframes modalIn\{from\{opacity:0;transform:translateY\(10px\) scale\(\.97\)\}to\{opacity:1;transform:none\}\}/);
  assert.match(base, /dialog\.dlg\{[^}]*animation:modalIn \.26s var\(--spring\)\}/);
  assert.match(src("src/web/ui/chat.css"), /\.chatp\{position:fixed;top:0;right:0;bottom:0;/);
});
