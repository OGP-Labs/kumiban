// SPDX-License-Identifier: FSL-1.1-MIT
// 1.2.3: the Decisions list divider (and any pane divider using split-width.ts) keeps its width inside the limits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { clampWidth } from "../src/web/ui/lib/split-width.ts";

test("a width stays inside the limits, in whole pixels", () => {
  assert.equal(clampWidth(412.6, 300, 600), 413);
  assert.equal(clampWidth(120, 300, 600), 300);
  assert.equal(clampWidth(900, 300, 600), 600);
});

test("never below the minimum, even when the box is narrower than it", () => {
  assert.equal(clampWidth(500, 300, 200), 300);
});

test("a value that isn't a number falls back to the minimum", () => {
  assert.equal(clampWidth(Number.NaN, 300, 600), 300);
});
