// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.4: the Import page and dialog match the prototype: the Trello API key box on the import page, a neutral
// "Already imported" chip, the plan's file limit and the Free board-limit notice in the preview (Import disabled),
// and the Pro seat chip on the People step. Source-text checks: no DOM, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const imp = readFileSync(new URL("../src/web/ui/import.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/web/ui/import.css", import.meta.url), "utf8");

test("import page: the Trello API key box sits in the Import box", () => {
  const page = imp.slice(imp.indexOf("export function ImportPage"), imp.indexOf("export function ImportBox"));
  assert.match(page, /<TrelloKeyBox ws=\{ws\} status=\{keyStatus\}/);
  assert.ok(page.indexOf("<RecentImports") < page.indexOf("<TrelloKeyBox"));
  assert.ok(page.indexOf("<TrelloKeyBox") < page.indexOf("</ImportBox>"));
  assert.match(page, /<ConfirmDialog open title=\{confirm\.title\}/);
});

test("import page: the Import heading is styled outside Settings", () => {
  assert.match(css, /\.impage \.bt\{[^}]*font-size:var\(--fs-12-5\);font-weight:700/);
});

test("Already imported is a neutral chip; Done keeps the green one", () => {
  assert.match(imp, /<span className="chip" title=\{`Imported \$\{dateTime/);
  assert.doesNotMatch(imp, /chip imdone" title=\{`Imported/);
  assert.match(imp, /done: \["Done", "imdone"\]/);
});

test("preview: the plan's file limit and the Free board limit with Pick fewer, See Pro and Import disabled", () => {
  assert.match(imp, /\{billing && <li>Files over \{ws\.plan === "free" \? FREE_UPLOAD_MB : PRO_UPLOAD_MB\} MB <span className="muted">\(kept as links\)<\/span><\/li>\}/);
  assert.match(imp, /over = billing && ws\.plan === "free" && total > FREE_BOARDS/);
  assert.match(imp, /That’s more than the Free plan holds\.<\/b> You’d have \{total\} boards; Free allows \{FREE_BOARDS\}\./);
  assert.match(imp, />Pick fewer<\/button>/);
  assert.match(imp, />See Pro<\/button>/);
  assert.match(imp, /disabled=\{busy \|\| !boards\.length \|\| over\}/);
});

test("People: on Pro, inviting members shows the seat chip", () => {
  assert.match(imp, /v === "invite:member"/);
  assert.match(imp, /billing && ws\.plan === "pro" && <div className="chip" style=\{\{ alignSelf: "flex-start" \}\}>Inviting \{pl\(inv, "member"\)\} adds \{pl\(inv, "seat"\)\} when they join<\/div>/);
});
