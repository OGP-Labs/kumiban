// SPDX-License-Identifier: FSL-1.1-MIT
// 1.10.2: card attachments follow the prototype's card modal (screens/card-detail.js): one .arow per file (thumbnail
// or type tile in .th, name, size and Remove), 8 px apart as the section's .bd spaces them. The tile grid (.files >
// .file) is the prototype's decision attachments, which the app has as .dfiles.files; the card list no longer reuses
// that class name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("1.10.2: the prototype's card modal lists attachments as .arow rows inside the section body", () => {
  const proto = read("prototype/screens/card-detail.js");
  assert.match(proto, /<div class="arow"><button class="th" data-a="viewFile"/);
  assert.match(read("design/shared.css"), /\.sec2>\.bd\{[^}]*gap:8px/);
});

test("1.10.2: card attachments render as ul.arows of .arow rows with the same behaviour", () => {
  const tsx = read("src/web/ui/card-detail.tsx");
  const att = tsx.slice(tsx.indexOf("function Attachments("), tsx.indexOf("function Viewer("));
  assert.match(att, /<ul className="arows">/);
  assert.doesNotMatch(att, /className="files"/);
  assert.match(att, /<li key=\{a\.id\} className="arow">/);
  // open (thumbnail and name), preview or type tile, size, remove with Undo, upload chips, empty state
  assert.match(att, /className="th" onClick=\{\(\) => setView\(i\)\} aria-label=\{`Open \$\{a\.fileName\}`\}><FileTile a=\{a\} \/>/);
  assert.match(att, /className="addc aname" onClick=\{\(\) => setView\(i\)\}/);
  assert.match(att, /fmtSize\(a\.size\)/);
  assert.match(att, /aria-label=\{`Remove \$\{a\.fileName\}`\} onClick=\{\(\) => void remove\(a\)\}/);
  assert.match(att, /deleteAttachment\(a\.id\)/);
  assert.match(att, /restoreAttachment\(a\.id\)/);
  assert.match(att, /<UpChip key=\{u\.id\}/);
  assert.match(att, /if \(!d\.attachments\.length && !uploading\.list\.length\) return null;/);
  assert.match(att, /<Viewer files=\{d\.attachments\}/);
  assert.doesNotMatch(att, /fetch\(/);
});

test("1.10.2: the attachment list keeps the prototype's 8 px row spacing, tokens only", () => {
  const css = read("src/web/ui/card-detail.css");
  assert.match(css, /\n\.arows\{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var\(--s-sm\)\}/);
  assert.doesNotMatch(css, /\n\.files\{/);
  assert.match(read("design/tokens.css"), /--s-sm:8px/);
  const base = JSON.parse(read("test/design-css-baseline.json")) as { valueDiffs: Record<string, unknown> };
  assert.equal(base.valueDiffs["|.files gap"], undefined);
});
