// SPDX-License-Identifier: FSL-1.1-MIT
// Decision chart value axis (src/web/ui/lib/chart-scale.ts): rounded top, evenly spaced ticks from 0, unit on labels.
import assert from "node:assert/strict";
import test from "node:test";
import { axisTicks, fmtValue, unitLine, valueTicks } from "../src/web/ui/lib/chart-scale.ts";

test("percent shares get a 0–50 axis in steps of 10", () => {
  assert.deepEqual(valueTicks([41, 22, 11, 12, 14]), { top: 50, ticks: [0, 10, 20, 30, 40, 50] });
});

test("the top is never below the largest value and ticks are evenly spaced", () => {
  for (const vals of [[3], [7, 2], [99], [101], [1234], [0.3, 0.07], [2.5]]) {
    const { top, ticks } = valueTicks(vals);
    assert.ok(top >= Math.max(...vals), `${vals} -> ${top}`);
    assert.equal(ticks[0], 0);
    assert.equal(ticks.at(-1), top);
    assert.ok(ticks.length >= 2 && ticks.length <= 11);
    const step = ticks[1]! - ticks[0]!;
    ticks.forEach((t, i) => assert.ok(Math.abs(t - i * step) < 1e-9));
  }
});

test("all-zero, negative or non-numeric data still gives a usable axis", () => {
  assert.deepEqual(valueTicks([0, 0]), { top: 1, ticks: [0, 1] });
  assert.deepEqual(valueTicks([-4, Number.NaN]), { top: 1, ticks: [0, 1] });
  assert.deepEqual(valueTicks([]), { top: 1, ticks: [0, 1] });
});

test("labels carry the unit and group thousands", () => {
  assert.equal(fmtValue(41, "%"), "41%");
  assert.equal(fmtValue(1500, " ms"), "1,500 ms");
  assert.equal(fmtValue(0.1 + 0.2, ""), "0.3");
});

test("the axis reads 0, half and the rounded top (SPEC §11e item 14)", () => {
  assert.deepEqual(axisTicks([41, 22, 11, 12, 14]), { top: 50, ticks: [0, 25, 50] });
  assert.deepEqual(axisTicks([3]), { top: valueTicks([3]).top, ticks: [0, valueTicks([3]).top / 2, valueTicks([3]).top] });
  assert.deepEqual(axisTicks([]), { top: 1, ticks: [0, 0.5, 1] });
});

test("the unit line under a chart: 'Values in <unit> · <subtitle>', percent spelled out", () => {
  assert.equal(unitLine("%", "share of outages, last 30 days"), "Values in percent · share of outages, last 30 days");
  assert.equal(unitLine(" ms", ""), "Values in ms");
  assert.equal(unitLine("", "anything"), "");
});
