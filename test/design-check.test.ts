// SPDX-License-Identifier: FSL-1.1-MIT
// The measured design check's pure helpers (e2e/design-check-core.ts): token names, colour keys, comparing, the report.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { applyAllow, checkAllow, colorKey, compare, compareOne, counts, line, nameColor, normalise, parseColor, report, tokenMap, tokenNames, unusedAllow } from "../e2e/design-check-core.ts";
import type { AreaResult, ProbeResult } from "../e2e/design-check-core.ts";

test("token names come from every declaration in tokens.css, once, without comments", () => {
  const names = tokenNames(":root{--a:1px;/* --nope:2px */--b:light-dark(#fff,#000)}\n:root.t-dark{--a:3px}");
  assert.deepEqual(names, ["--a", "--b"]);
  const real = tokenNames(fs.readFileSync("design/tokens.css", "utf8"));
  for (const n of ["--ink", "--mut", "--acc", "--line", "--panel", "--r-card", "--fs-sm"]) assert.ok(real.includes(n), n);
});

test("colours parse from rgb(), rgba() and color(srgb …), and key by rounded value", () => {
  assert.deepEqual(parseColor("rgb(31, 33, 36)"), [31, 33, 36, 1]);
  assert.deepEqual(parseColor("rgba(31, 33, 36, 0.5)"), [31, 33, 36, 0.5]);
  assert.equal(colorKey("color(srgb 1 0 0 / 0.05)"), "255,0,0,0.05");
  assert.equal(colorKey("rgba(0, 0, 0, 0)"), "transparent");
  assert.equal(colorKey("transparent"), "transparent");
  assert.equal(colorKey("rgb(31.4, 33, 36)"), colorKey("rgb(31, 33, 36)"));
  assert.equal(parseColor("red"), null);
});

test("a colour is named by its tokens; unknown colours stay rgb", () => {
  const map = tokenMap([["--ink", "rgb(31, 33, 36)"], ["--panel", "rgb(255, 255, 255)"], ["--card", "rgb(255, 255, 255)"], ["--mut", "rgb(104, 108, 117)"]]);
  assert.equal(nameColor("rgb(31, 33, 36)", map), "--ink");
  assert.equal(nameColor("rgb(255, 255, 255)", map), "--panel/--card");
  assert.equal(nameColor("rgb(1, 2, 3)", map), "rgb(1, 2, 3)");
  assert.equal(nameColor("rgba(0, 0, 0, 0)", map), "transparent");
  const d = compareOne("color", "rgb(31, 33, 36)", "rgb(104, 108, 117)", map);
  assert.deepEqual(d, { prop: "color", app: "--ink", design: "--mut", delta: null });
  assert.equal(compareOne("color", "rgb(31, 33, 36)", "rgb(31, 33, 36)", map), null);
});

test("lengths compare within the tolerance; weights and keywords exactly", () => {
  const map = tokenMap([]);
  assert.equal(compareOne("padding-left", "11px", "12px", map), null);
  assert.deepEqual(compareOne("padding-left", "10px", "12px", map), { prop: "padding-left", app: "10px", design: "12px", delta: -2 });
  assert.equal(compareOne("padding-left", "10px", "12px", map, 2), null);
  assert.deepEqual(compareOne("font-weight", "500", "600", map), { prop: "font-weight", app: "500", design: "600", delta: -100 });
  assert.deepEqual(compareOne("line-height", "normal", "20px", map), { prop: "line-height", app: "normal", design: "20px", delta: null });
});

test("four equal sides collapse to one line; differing sides stay apart; hidden borders' colours are ignored", () => {
  const map = tokenMap([]);
  const side = (v: string) => ({ "padding-top": v, "padding-right": v, "padding-bottom": v, "padding-left": v });
  assert.deepEqual(compare(["padding"], side("8px"), side("12px"), map), [{ prop: "padding", app: "8px", design: "12px", delta: -4 }]);
  const mixed = compare(["padding"], { ...side("12px"), "padding-left": "8px" }, side("12px"), map);
  assert.deepEqual(mixed.map((d) => d.prop), ["padding-left"]);
  const noBorder = { "border-top-width": "0px", "border-top-style": "none", "border-top-color": "rgb(1, 2, 3)" };
  assert.deepEqual(compare(["border-color"], noBorder, { ...noBorder, "border-top-color": "rgb(9, 9, 9)" }, map), []);
});

test("report lines read app, design and the signed difference; the report counts per area", () => {
  const p: ProbeResult = { id: "card face", screen: "board", mode: "light", props: ["padding"], diffs: [{ prop: "padding-left", app: "10px", design: "12px", delta: -2 }] };
  assert.equal(line("board", p, p.diffs[0]!), "board › card face › padding-left: app 10px, design 12px (−2)");
  const dark: ProbeResult = { ...p, mode: "dark", diffs: [{ prop: "color", app: "--sub", design: "--mut", delta: null }] };
  assert.equal(line("board", dark, dark.diffs[0]!), "board › card face (dark) › color: app --sub (expected --mut)");
  // 1.4.0: a probe that names its file pair prints both
  const named: ProbeResult = { ...p, files: { ui: "src/web/ui/board.tsx", proto: "prototype/screens/board.js" } };
  assert.equal(line("board", named, named.diffs[0]!), "board › card face › padding-left: app 10px, design 12px (−2) [src/web/ui/board.tsx vs prototype/screens/board.js]");
  const skipped: ProbeResult = { id: "card badge", screen: "board", mode: "light", props: [], skipped: "not in the app", diffs: [] };
  const area: AreaResult = { area: "board", ranAt: "", seconds: 3, tolerancePx: 1, probes: [p, dark, skipped] };
  const md = report([area]);
  assert.match(md, /\| board \| 2 \| 2 \| 1 \| 2 \| 0 \| 3s \|/);
  assert.match(md, /### board/);
  assert.match(md, /- card badge: not in the app/);
});

test("normalising: letter-spacing normal is 0px; a radius past half the shorter side is a pill", () => {
  const r = normalise({ "letter-spacing": "normal", gap: "normal", width: "40px", height: "20px", "border-top-left-radius": "999px", "border-top-right-radius": "4px" });
  assert.equal(r["letter-spacing"], "0px");
  assert.equal(r.gap, "0px");
  assert.equal(r["border-top-left-radius"], "10px");
  assert.equal(r["border-top-right-radius"], "4px");
});

test("allow-list: accepted differences move aside with their reason; strict counts only the rest", () => {
  const p: ProbeResult = { id: "send button", screen: "conversation", mode: "light", props: ["padding"], diffs: [{ prop: "padding-left", app: "0px", design: "6px", delta: -6 }, { prop: "padding-right", app: "0px", design: "6px", delta: -6 }, { prop: "height", app: "28px", design: "30px", delta: -2 }] };
  const dark: ProbeResult = { ...p, mode: "dark", diffs: [{ prop: "padding-left", app: "0px", design: "6px", delta: -6 }] };
  const list = checkAllow({ allowed: [
    { area: "chat", probe: "send button", props: ["padding-left", "padding-right"], mode: "light", reason: "Browser default padding on a fixed box." },
    { area: "chat", probe: "gone probe", props: ["width"], reason: "A probe that no longer differs." },
    { area: "board", probe: "card face", props: ["width"], reason: "An area that wasn't measured this run." },
  ] });
  const r = applyAllow({ area: "chat", ranAt: "", seconds: 1, tolerancePx: 1, probes: [p, dark] }, list);
  assert.deepEqual(r.probes[0]!.diffs.map((d) => d.prop), ["height"]);
  assert.deepEqual(r.probes[0]!.allowed!.map((d) => [d.prop, d.reason]), [["padding-left", "Browser default padding on a fixed box."], ["padding-right", "Browser default padding on a fixed box."]]);
  assert.equal(r.probes[1]!.diffs.length, 1); // the entry is light only
  assert.deepEqual(counts(r), { probes: 1, measured: 2, skipped: 0, diffs: 2, allowed: 2 });
  assert.deepEqual(applyAllow(r, list), r); // applying twice changes nothing
  assert.deepEqual(unusedAllow([r], list).map((a) => a.probe), ["gone probe"]);
  const md = report([r], unusedAllow([r], list));
  assert.match(md, /\| chat \| 1 \| 2 \| 0 \| 2 \| 2 \| 1s \|/);
  assert.match(md, /- chat › send button › padding-left: app 0px, design 6px \(−6\) — allowed: Browser default padding on a fixed box\./);
  assert.match(md, /## Allow-list entries that matched nothing\n\n- chat › gone probe › width/);
  // every entry needs a reason; the real file passes
  assert.throws(() => checkAllow({ allowed: [{ area: "chat", probe: "x", props: ["width"], reason: "" }] }), /needs a reason/);
  assert.throws(() => checkAllow({ allowed: [{ area: "chat", probe: "x", props: [], reason: "Long enough reason." }] }), /needs area, probe and props/);
  assert.throws(() => checkAllow([]), /expected/);
  const real = checkAllow(JSON.parse(fs.readFileSync("e2e/design-check-allow.json", "utf8")));
  assert.ok(real.some((a) => a.area === "pages" && a.probe === "board tile"));
});
