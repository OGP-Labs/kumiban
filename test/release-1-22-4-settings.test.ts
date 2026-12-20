// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.4 design parity, Settings: Short name sits under Name with no box and small buttons, the name and colour save on
// change (no Save button), "Open the workspace on" is the sunk .wseg pill, and Notifications draws the Slack rows and
// Active hours lines as the prototype does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (f: string) => readFileSync(`src/web/ui/${f}`, "utf8");

test("Workspace: Name, then Short name, then Colour; no Save button for name and colour", () => {
  const s = src("settings.tsx");
  const tab = s.slice(s.indexOf("function WorkspaceTab("), s.indexOf("<ImportSection"));
  const iName = tab.indexOf('<Field name="name" label="Name"'), iSlug = tab.indexOf("<ShortName "), iCol = tab.indexOf('id="w-col"');
  assert.ok(iName > 0 && iName < iSlug && iSlug < iCol, "Name, Short name, Colour");
  assert.match(tab, /onBlur=\{saveName\}/);
  assert.match(tab, /onClick=\{\(\) => pickColor\(c\)\}/);
  assert.doesNotMatch(tab, /<button className="btn pri" disabled=\{f\.busy\}>Save<\/button>/);
  assert.match(tab, /className="seg wseg" role="radiogroup"/);
});

test("Short name: no box or heading, the note under the field, small Save and Cancel", () => {
  const s = src("settings.tsx");
  const sn = s.slice(s.indexOf("function ShortName("), s.indexOf("function WorkspaceTab("));
  assert.doesNotMatch(sn, /className="box"|<h3/);
  assert.match(sn, /<form className="stack" style=\{\{ gap: "var\(--s-xs\)", maxWidth: 440 \}\}/);
  assert.match(sn, /note=\{`Old links keep working after you change it\. Short names are unique across \$\{location\.host\}\.`\}/);
  assert.match(sn, /className="btn sm pri" aria-label="Save short name"/);
  assert.match(sn, /className="btn sm ghost"/);
  assert.match(src("ws-slug-field.tsx"), /\{note && <span className="t1 muted" style=\{\{ display: "block" \}\}>\{note\}<\/span>\}/);
});

test(".wseg: a sunk pill with a raised --card pick", () => {
  const css = src("settings.css");
  assert.match(css, /\.seg\.wseg\{background:var\(--sunk\);border-radius:var\(--r-ctl\);padding:2px;margin-top:4px\}/);
  assert.match(css, /\.seg\.wseg button\.on\{background:var\(--card\);color:var\(--ink\)/);
});

test("Notifications: the no-Slack row has the faded Slack tile; the Slack tile is .npslack; time zone line before the sample", () => {
  const n = src("notify-settings.tsx"), css = src("notifications.css");
  assert.match(n, /<div className="row npnoslack" style=\{\{ gap: "var\(--s-md\)" \}\}><span className="npslack muted" aria-hidden="true"><Icon n="slack" size=\{16\} \/><\/span><span className="grow"><b className="t2" style=\{\{ display: "block" \}\}>Slack isn’t set up on this server<\/b>/);
  assert.match(n, /<span className="npslack" aria-hidden="true"><Icon n="slack" size=\{16\} \/><\/span>/);
  assert.match(n, /<div className="npslackhint t1 muted">/);
  assert.ok(n.indexOf("Hours and times in emails and Slack") < n.indexOf("Email and Slack only go out inside your active hours"));
  assert.match(css, /\.npslack\{width:32px;height:32px;/);
  assert.match(css, /\.npnoslack \.npslack\{opacity:\.55\}/);
  assert.match(css, /\.npslackhint\{padding-left:38px;margin-top:-4px\}/);
  assert.doesNotMatch(css, /npslack-/);
});
