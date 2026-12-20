// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.10: hovering a chat message shows its time and copy button without moving the thread. The row floats over the
// gap under the message (absolute, fixed height); only its opacity changes, quickly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(import.meta.dirname, "..", "src/web/ui/chat.css"), "utf8");
const rule = (sel: string) => {
  const m = css.match(new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\{([^}]*)\\}`));
  assert.ok(m, `${sel} has a rule`);
  return m[2] ?? "";
};

test("1.21.10: the hover time row is out of the flow, so showing it moves nothing", () => {
  const r = rule(".mmeta");
  assert.match(r, /position:absolute/);
  assert.match(r, /height:22px/);
  assert.doesNotMatch(r, /transition:[^;]*height/, "no height animation");
  assert.match(r, /transition:opacity \.1s/);
  assert.match(rule(".mcol"), /position:relative/);
});

test("1.21.10: hover only reveals it; it never grows the row", () => {
  const r = rule(".mrow:hover .mmeta,.mrow:focus-within .mmeta,.mrow:focus .mmeta");
  assert.match(r, /opacity:1/);
  assert.doesNotMatch(r, /height/);
});
