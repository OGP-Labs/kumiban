// SPDX-License-Identifier: FSL-1.1-MIT
// Board and label colours always go through the palette (SPEC §11d item 10): a stored key ("blue") or an old hex becomes
// var(--c-<key>), never the raw value. A raw key would be a CSS colour keyword ("blue" is pure blue, "violet" is pink),
// which is how the agent sign-in page showed wrong board dots. The second test keeps the web code from doing it again.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { BOARD_KEYS, PALETTE, PALETTE_LIGHT, boardKey, colorCss } from "../src/shared/palette.ts";

test("colorCss: every key and every old hex map to the palette token", () => {
  for (const k of PALETTE) {
    assert.equal(colorCss(k), `var(--c-${k})`);
    assert.equal(colorCss(k.toUpperCase()), `var(--c-${k})`);
    assert.equal(colorCss(PALETTE_LIGHT[k]), `var(--c-${k})`, `old hex of ${k}`);
    assert.equal(colorCss(PALETTE_LIGHT[k].toLowerCase()), `var(--c-${k})`);
  }
  // the boards the e2e demo seeds by their old hex: indigo and violet, as in the sidebar
  assert.equal(colorCss("#3343B8"), "var(--c-blue)");
  assert.equal(colorCss("#7C3AED"), "var(--c-violet)");
  assert.equal(colorCss("#64748B"), "var(--c-slate)");
  // anything else that isn't a hex falls back to a token, never to a CSS keyword
  for (const raw of ["purple", "pink", "", null, undefined, "url(x)"]) assert.equal(colorCss(raw), "var(--c-slate)");
  // an imported colour that is not in the palette shows as the board it becomes
  assert.ok(BOARD_KEYS.includes(boardKey("#0079BF")));
  assert.match(colorCss(boardKey("#0079BF")), /^var\(--c-[a-z]+\)$/);
});

test("web code never paints a board or label colour without the palette", () => {
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), "../src/web");
  const files: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".tsx")) files.push(p); } };
  walk(root);
  // style={{ background: b.color }}, { "--x": l.color }, color: board.color …: a colour property fed a .color value directly
  const raw = /(?:background|backgroundColor|color|borderColor|fill|stroke|"--[\w-]+")\s*:\s*[\w.?!]+\.color\s*[,}]/g;
  // workspace and person squares use their own avatar swatches (always hex), not the board palette
  const allowed = /WsSquare|wsq|avatarColor/;
  const bad: string[] = [];
  for (const f of files) {
    fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      for (const m of line.matchAll(raw)) {
        const before = line.slice(Math.max(0, (m.index ?? 0) - 120), m.index ?? 0);
        if (!/style=\{|as CSSProperties|\bstyle\b/.test(before + m[0])) continue; // a data field ({ color: b.color }), not a style
        if (!allowed.test(before)) bad.push(`${path.relative(root, f)}:${i + 1}: ${m[0]}`);
      }
    });
  }
  assert.deepEqual(bad, [], "use colorCss() (or BoardDot) for board and label colours");
});
