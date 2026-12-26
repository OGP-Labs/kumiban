// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.8: Settings › Account's two-field rows align their fields to the top, so a note under one field (Job title) no
// longer pushes the other (Name) down. The prototype draws the row as a grid with the default stretch.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("the settings field grid aligns to the top, never the bottom", () => {
  const css = fs.readFileSync("src/web/ui/settings.css", "utf8");
  const rule = css.match(/\.fgrid\{[^}]*\}/)?.[0] ?? "";
  assert.match(rule, /align-items:start/);
  assert.doesNotMatch(rule, /align-items:(end|flex-end|center|baseline)/);
});

test("the prototype's Name / Job title row has no bottom alignment either", () => {
  const proto = fs.readFileSync("prototype/screens/settings.js", "utf8");
  const row = proto.match(/<form data-f="acctName"[^`]*?<\/form>/)?.[0] ?? "";
  assert.ok(row.includes("grid-template-columns:repeat(auto-fit,minmax(220px,1fr))"), "found the row");
  assert.doesNotMatch(row.slice(0, row.indexOf("<label")), /align-items/);
});
