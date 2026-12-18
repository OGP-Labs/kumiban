// SPDX-License-Identifier: FSL-1.1-MIT
// Pure keyboard steps for menus and selects (components/menus.tsx, components/inputs.tsx Select).

// the item ↑/↓ moves to from the focused one (wraps; from outside the list, ↓ goes to the first and ↑ to the last)
export function menuStep<T>(items: T[], active: T | null, key: string): T | undefined {
  if (!items.length || (key !== "ArrowDown" && key !== "ArrowUp")) return undefined;
  const i = active === null ? -1 : items.indexOf(active), n = items.length;
  if (i < 0) return key === "ArrowDown" ? items[0] : items[n - 1];
  return items[(i + (key === "ArrowDown" ? 1 : -1) + n) % n];
}

// the first enabled option from `i` going `dir` (±1), or `keep` when there is none (↑/↓/Home/End skip disabled options)
export function enabledFrom(options: { disabled?: boolean }[], i: number, dir: 1 | -1, keep: number): number {
  for (let j = i; j >= 0 && j < options.length; j += dir) if (!options[j]?.disabled) return j;
  return keep;
}
