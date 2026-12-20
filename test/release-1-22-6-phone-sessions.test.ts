// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.6: on phones a session row stacks its status and card in column 1 with the buttons in column 2, and the status wraps
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const css = fs.readFileSync(new URL("../src/web/ui/agents.css", import.meta.url), "utf8");

test("agents: phone session rows keep the buttons beside the status and card, and the status wraps", () => {
  const at = css.indexOf("@media (max-width:760px){\n  .agss>li:not(.agssend)");
  assert.ok(at > 0, "the 1.22.6 phone block");
  const phone = css.slice(at, css.indexOf("\n}", at));
  assert.ok(phone, "a phone rule places the session row's buttons");
  assert.match(phone, /\.agss>li:not\(\.agssend\)\{grid-template-columns:minmax\(0,1fr\) auto/);
  assert.match(phone, /\.agss>li \.agsst,\.agss>li \.agssc\{grid-column:1\}/);
  assert.match(phone, /\.agss>li \.srowacts\{grid-column:2;grid-row:1\/span 2/);
  assert.match(phone, /\.agss \.stline\{white-space:normal\}/);
  assert.ok(css.lastIndexOf(".agss .stline{white-space:nowrap}") < at, "the phone rule comes after the desktop nowrap, so it wins");
});
