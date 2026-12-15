// SPDX-License-Identifier: FSL-1.1-MIT
// Value axis for the decision `chart` block (SPEC §5.2 Block types): a "nice" top value and 3–6 evenly spaced ticks
// from 0, so bars and the line read against labelled gridlines. Kept free of React so it can be unit-tested.

/** Ticks from 0 up to a rounded top that is ≥ the largest value: steps of 1, 2, 2.5 or 5 × 10ⁿ. */
export function valueTicks(values: number[], target = 4): { top: number; ticks: number[] } {
  const max = Math.max(0, ...values.filter((v) => Number.isFinite(v)));
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  // the smallest nice step that needs at most target + 1 intervals
  let pow = 10 ** Math.floor(Math.log10(max / (target + 1))), step = pow;
  for (let k = 0; ; k = (k + 1) % 4) {
    step = [1, 2, 2.5, 5][k]! * pow;
    if (Math.ceil(max / step - 1e-9) <= target + 1) break;
    if (k === 3) pow *= 10;
  }
  const top = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let i = 0; i * step <= top + step / 1e6; i++) ticks.push(Number((i * step).toPrecision(12)));
  return { top: Number(top.toPrecision(12)), ticks };
}

/** A value with its unit exactly as the agent sent it ("%" → "41%", " ms" → "12 ms"). */
export function fmtValue(v: number, unit: string): string {
  return `${Number(v.toPrecision(6)).toLocaleString("en-US")}${unit}`;
}

/** The labelled axis (SPEC §11e item 14): 0, half and the rounded top from valueTicks. */
export function axisTicks(values: number[]): { top: number; ticks: number[] } {
  const { top } = valueTicks(values);
  return { top, ticks: [0, Number((top / 2).toPrecision(12)), top] };
}

/** "Values in <unit> · <subtitle>" under a chart (SPEC §11e item 14); "%" reads "percent". Empty without a unit. */
export function unitLine(unit: string, sub: string): string {
  const u = unit.trim();
  if (!u) return "";
  return `Values in ${u === "%" ? "percent" : u}${sub.trim() ? ` · ${sub.trim()}` : ""}`;
}
