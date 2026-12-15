// SPDX-License-Identifier: FSL-1.1-MIT
// Tokens in the app's CSS (SPEC §11e items 1, 15, 16, 17 and 19): static checks on src/web/ui, no server.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const web = path.join(import.meta.dirname, "..", "src", "web", "ui");
const css = (f: string) => fs.readFileSync(path.join(web, f), "utf8");
const rule = (src: string, sel: string) => {
  const i = src.indexOf(sel + "{");
  assert.ok(i >= 0, `rule ${sel} exists`);
  return src.slice(i, src.indexOf("}", i) + 1);
};

test("titles use the §11e sizes", () => {
  assert.match(rule(css("card-detail.css"), ".ttlrow .cdt"), /font-size:var\(--fs-title\)/);
  assert.match(rule(css("legal.css"), ".lgart h1"), /font-size:var\(--fs-3xl\)/);
});

test("working dots use --work, done marks keep --ok-dot", () => {
  assert.match(rule(css("board.css"), ".wdot"), /var\(--work\)/);
  assert.match(rule(css("agents.css"), ".agwork i"), /var\(--work\)/);
  assert.match(rule(css("shell.css"), ".twork .wdot"), /var\(--work\)/);
  assert.match(css("board.css"), /\.card\.done \.ring\{background:var\(--ok-dot\)/);
});

test("initials and label text on fills use --on-fill, accent buttons keep --acc-ink", () => {
  for (const [f, sel] of [["styles/base.css", ".av"], ["styles/base.css", ".wsq"], ["board.css", ".lbar"], ["board.css", ".lblprev"]] as const)
    assert.match(rule(css(f), sel), /color:var\(--on-fill\)/, sel);
  assert.match(rule(css("styles/base.css"), ".btn.pri"), /color:var\(--acc-ink\)/);
});

test("tooltips use the tip tokens", () => {
  const r = rule(css("styles/base.css"), ".kbtip");
  for (const t of ["--tip-bg", "--tip-ink", "--tip-max"]) assert.ok(r.includes(`var(${t})`), t);
});

test("one shared pane scrollbar, applied to every pane; no hand-rolled ones left", () => {
  const r = rule(css("styles/base.css"), ".pscroll::-webkit-scrollbar-thumb");
  assert.match(r, /var\(--sb-thumb\)/);
  assert.match(rule(css("styles/base.css"), ".pscroll::-webkit-scrollbar"), /width:var\(--sb-size\)/);
  assert.doesNotMatch(css("chat.css"), /::-webkit-scrollbar/);
  assert.doesNotMatch(css("board.css"), /\.clist::-webkit-scrollbar/);
  // a deliberate lint gate: the panes that scroll keep the shared thin scrollbar class (a scrollbar only renders once a
  // pane overflows, so the measured design check can't see it in its fixed states)
  const uses: [string, RegExp][] = [
    ["chat.tsx", /className="list pscroll"/], ["chat.tsx", /className="msgs2 pscroll"/],
    ["decisions.tsx", /className="dlistp pscroll"/], ["decisions.tsx", /className="dpane pscroll"/],
    ["card-detail.tsx", /className="l pscroll"/], ["card-detail.tsx", /className="r pscroll"/],
    ["settings.tsx", /className="pane pscroll"/], ["board.tsx", /className="clist pscroll"/],
  ];
  for (const [f, re] of uses) assert.match(fs.readFileSync(path.join(web, f), "utf8"), re, f);
});

test("Markdown in chat and comments", () => {
  const l = css("links.css");
  assert.match(rule(l, ".mdc li+li"), /margin-top:var\(--s-3xs\)/);
  assert.match(rule(l, ".md.mdc code"), /currentColor 10%/);
  assert.match(rule(l, ".md.mdc blockquote"), /border-left:2px solid/);
  assert.match(rule(l, ".mdc a:not(.kbchip)"), /color:var\(--acc-text\)/);
  assert.match(rule(l, ".mrow.me .mdc a:not(.kbchip)"), /color:inherit/);
});

test("description hover box has 8/10 px padding", () => {
  assert.match(rule(css("card-detail.css"), ".descv"), /padding:var\(--s-sm\) var\(--s-md\)/);
});
