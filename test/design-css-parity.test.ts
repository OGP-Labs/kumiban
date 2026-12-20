// SPDX-License-Identifier: FSL-1.1-MIT
// Design drift guard (1.8.2): the app's CSS against the prototype's, as text, in about a second. It fails when
// - a class the prototype styles has no rule in the app (a markup port without its CSS: the proposal sender line), or
// - a selector both define differs in size, spacing, type, radius, colour or border once tokens are resolved (colours
//   and borders since 1.22.4, where the prototype uses tokens), or in its side indent
//   (margin-left/right as plain lengths), or
// - design/shared.css sets a colour again later for a selector (its override blocks: the accent rules) and the app's rule
//   for that selector, or for a state of it in a scope (".stream .mfile:hover"), still has the earlier value (1.20.2),
// - a "renamed" pair (the prototype's class and the app's class its baseline reason names) differs on those values, or
// - the app uses var(--x) where --x is defined nowhere (1.22.4),
// unless that exact difference is in test/design-css-baseline.json (renamed pairs and undefined tokens have no baseline). The baseline only shrinks: an entry that no longer
// matches (fixed, or changed to another value) fails too, so fixing one means deleting its line.
// Every entry carries a reason that names its category (1.10.1 review): prototype-only, renamed, not in the app,
// false match or deliberate.
// New prototype build: port its new classes and values, or add each to the baseline with a reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appFiles, classes, overrides, protoFiles, renamedDiffs, tokenMap, undefinedVars, valueDiffs } from "./design-css.ts";

interface Baseline { missingClasses: Record<string, string>; valueDiffs: Record<string, { diff: string; reason: string }> }
const base = JSON.parse(readFileSync(new URL("./design-css-baseline.json", import.meta.url), "utf8")) as Baseline;

test("design drift: every class the prototype styles has a rule in the app, or a reason in the baseline", () => {
  const app = classes(appFiles());
  const missing = [...classes(protoFiles())].filter((c) => !app.has(c));
  const fresh = missing.filter((c) => !(c in base.missingClasses));
  assert.deepEqual(fresh, [], `prototype classes with no app rule: port their CSS, or add each to missingClasses in test/design-css-baseline.json with a reason`);
  const stale = Object.keys(base.missingClasses).filter((c) => !missing.includes(c));
  assert.deepEqual(stale, [], "these are styled in the app now (or gone from the prototype): delete them from missingClasses");
});

test("design drift: selectors both define have the prototype's sizes, spacing and type, or a recorded difference", () => {
  const now = valueDiffs();
  const fresh = [...now].filter(([k, v]) => base.valueDiffs[k]?.diff !== v).map(([k, v]) => `${k}: ${v}`);
  assert.deepEqual(fresh, [], "new or changed differences from the prototype: match the prototype, or record the difference in valueDiffs");
  const stale = Object.keys(base.valueDiffs).filter((k) => !now.has(k));
  assert.deepEqual(stale, [], "these match the prototype now: delete them from valueDiffs");
});

test("design drift: renamed pairs have the prototype's values (1.22.4)", () => {
  const fresh = [...renamedDiffs(base.missingClasses)].map(([k, v]) => `${k}: ${v}`);
  assert.deepEqual(fresh, [], "a renamed app class differs from the prototype class it stands for: match the prototype, or correct the reason if it names the wrong class");
});

test("design drift: every var(--x) the app uses is defined (1.22.4)", () => {
  assert.deepEqual(undefinedVars(), [], "these tokens are defined nowhere in design/tokens.css or the app, so the declaration is dropped: use a defined token");
});

const REASON = /^(prototype-only|renamed|not in the app|false match|deliberate): \S/;
test("design drift: every baseline entry says why, with its category", () => {
  const bad = [
    ...Object.entries(base.missingClasses).filter(([, r]) => !REASON.test(r)).map(([k]) => `missingClasses ${k}`),
    ...Object.entries(base.valueDiffs).filter(([, e]) => !REASON.test(e.reason)).map(([k]) => `valueDiffs ${k}`),
  ];
  assert.deepEqual(bad, [], "give each entry a reason starting with prototype-only:, renamed:, not in the app:, false match: or deliberate:");
});

test("design drift: later override rules in design/shared.css are found, per selector and property (1.20.2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "kb-over-"));
  try {
    const f = join(dir, "shared.css");
    writeFileSync(f, ".mfile:hover{border-color:red;padding:2px}\n.bbanner>svg{color:red}\n.x,.mfile:hover{border-color:gray}\n@media (max-width:760px){.bbanner>svg{color:blue}}\n.unpk{margin:0 0 0 38px}");
    const o = overrides(f);
    assert.deepEqual([...(o.get("|.mfile:hover") ?? [])], ["border-color"], "set again later: compared on that property");
    assert.ok(!o.has("|.bbanner>svg"), "a media block is its own rule, not an override");
    assert.ok(!o.has("|.unpk") && !o.has("|.x"), "set once: not an override (side indents are compared for every selector)");
  } finally { rmSync(dir, { recursive: true }); }
});

test("design drift: token resolution follows the cascade for plain :root blocks (1.10.2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "kb-tokens-"));
  try {
    const a = join(dir, "a.css"), b = join(dir, "b.css");
    writeFileSync(a, ":root{--r1:5px;--r2:7px}\n.tag{--tc:red}\n:root{--r1:6px}\n[data-theme=dark]{--r2:9px}\n:root.th-crisp{--r1:3px}");
    writeFileSync(b, ":root,:root[class]{--r2:8px}\n@media (prefers-color-scheme:dark){:root{--r1:4px}}\n.x{--tc:blue}");
    const t = tokenMap([a, b]);
    assert.equal(t.get("--r1"), "6px", "a later :root in the same file wins; theme and media blocks stay out");
    assert.equal(t.get("--r2"), "8px", "a later :root in a later file wins");
    assert.equal(t.get("--tc"), "red", "a token outside :root keeps its first definition");
  } finally { rmSync(dir, { recursive: true }); }
});
