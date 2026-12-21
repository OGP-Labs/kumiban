// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.4: Agents page, Manage and Memory parity with the prototype (screens/agents.js, screens/memory.js, design/shared.css).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const css = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "");

test("1.22.4: status dots as the prototype's .dot: idle filled, paused a solid ring, not connected a dashed ring", () => {
  const c = css("src/web/ui/agents.css");
  assert.match(c, /\.agst i\{[^}]*background:var\(--idle\)\}/);
  assert.match(c, /\.agst\.paused i\{background:transparent;border:2px solid var\(--idle\)\}/);
  assert.match(c, /\.agst\.pending i\{background:transparent;border:2px dashed var\(--idle\)\}/);
  const s = read("design/shared.css");
  assert.match(s, /\.d-paused\{border:2px solid/);
  assert.match(s, /\.d-offline\{border:2px dashed/);
});

test("1.22.4: Agents table on phones: the hidden Manage is .agph and drops out; buttons stay at the right", () => {
  const tsx = read("src/web/ui/agents.tsx");
  assert.match(tsx, /<span className="btn sm agph" aria-hidden="true">Manage<\/span>/);
  assert.doesNotMatch(tsx, /style=\{\{ visibility: "hidden" \}\} aria-hidden="true">Manage/);
  const c = css("src/web/ui/agents.css");
  assert.match(c, /\.agtbl td\.agacts \.agph\{display:none\}/);
  assert.doesNotMatch(c, /\.agtbl td\.agacts \.btn\{flex:1/);
  assert.doesNotMatch(c, /justify-content:stretch/);
});

test("1.22.4: Manage › Calls, last 7 days is a .mgbox with an h3, like the boxes beside it", () => {
  const tsx = read("src/web/ui/agents.tsx");
  const ch = tsx.slice(tsx.indexOf("function CallsChart("));
  assert.match(ch, /<section className="box mgbox"><div className="row" style=\{\{ gap: 8 \}\}><h3 className="grow">Calls, last 7 days<\/h3><span className="t1 muted">/);
  assert.doesNotMatch(ch, /className="hbox"/);
});

test("1.22.4: Agents small items: chip order, session row board link, No card, 'under Agents'", () => {
  const tsx = read("src/web/ui/agents.tsx");
  assert.match(tsx, /<span className="t1 muted">\{a\.clientLabel\}<\/span><EndedChip a=\{a\} \/>\s*\{a\.sessions\.length > 0 && <button type="button" className="agsn"[\s\S]{0,300}\{a\.capped && <CapChip c=\{a\.capped\} \/>\}<\/div>/);
  assert.match(tsx, /<IdLink kind="board" id=\{b\.id\} className="ctxlink">\{b\.name\}<\/IdLink> : <span className="t1 muted">No board linked<\/span>/);
  // 1.23.0: the card line sits under the session's title (SPEC §11n item 2)
  assert.match(tsx, /: <span className="t1 muted">No card<\/span>;/);
  assert.match(tsx, /to a card under Agents\./);
  assert.doesNotMatch(tsx, /under Members/);
});

test("1.22.4: Memory: edit icon, empty state as drawn, proposals say where they came from, list scrollbar, switch margin", () => {
  const mem = read("src/web/ui/memory.tsx");
  assert.match(mem, /<Icon n="edit" size=\{15\} \/>/);
  assert.doesNotMatch(mem, /n="pencil"/);
  assert.match(mem, /<div className="estate" style=\{\{ padding: "28px 16px" \}\}>[\s\S]{0,200}<Icon n="list" size=\{20\} \/>/);
  assert.match(read("src/web/ui/proposal.tsx"), /proposed by \{agent\}\{p\.from\?\.repo \? ` \$\{p\.from\.line\}` : ""\} · /);
  const c = css("src/web/ui/memory.css");
  assert.match(c, /\.mempage \.memlist\{scrollbar-width:thin;scrollbar-color:var\(--sb-thumb\) transparent;scrollbar-gutter:stable\}/);
  assert.match(c, /\.swi\{[^}]*margin:var\(--s-3xs\) 0 0;/);
  assert.match(css("src/web/ui/proposal.css"), /\.prop\.memprop\{gap:var\(--s-sm\)\}/);
});
