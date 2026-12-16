// SPDX-License-Identifier: FSL-1.1-MIT
// One colour set for labels and board colours: the palette tokens --c-* in design/tokens.css. We
// store the key ("blue"), never the hex. Labels use eight (all but rose), boards eight (all but slate). Old hex values
// map to the key with the same light value; any other colour (an import, an old custom value) to the nearest key.
// Pure: the server (validation, API output) and the web (pickers, var(--c-*)) both use it.

export const PALETTE = ["blue", "violet", "teal", "red", "amber", "sky", "green", "rose", "slate"] as const;
export type PaletteKey = (typeof PALETTE)[number];

// the light value of each token (design/tokens.css)
export const PALETTE_LIGHT: Readonly<Record<PaletteKey, string>> = {
  blue: "#3343B8", violet: "#7C3AED", teal: "#0F766E", red: "#BE123C", amber: "#B45309", sky: "#0369A1", green: "#4D7C0F", rose: "#9D174D", slate: "#475569",
};

// picker order: labels as the prototype's LABEL_PAL, boards as the old board colours
export const LABEL_KEYS: readonly PaletteKey[] = ["blue", "teal", "amber", "violet", "red", "sky", "green", "slate"];
export const BOARD_KEYS: readonly PaletteKey[] = ["blue", "violet", "teal", "red", "amber", "sky", "green", "rose"];

// exact old values: the light value of each key, plus the slate the prototype used before (#64748B)
const EXACT: Readonly<Record<string, PaletteKey>> = { ...Object.fromEntries(PALETTE.map((k) => [PALETTE_LIGHT[k], k])), "#64748B": "slate" };

const isKey = (s: string): s is PaletteKey => (PALETTE as readonly string[]).includes(s);
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

// the key for a stored or submitted colour, within the allowed set: a key as is (a key outside the set, e.g. rose for a
// label, goes to the nearest allowed one), an exact old hex, else the nearest by RGB distance; null for anything else
export function paletteKey(c: string | null | undefined, allowed: readonly PaletteKey[] = PALETTE): PaletteKey | null {
  const s = String(c ?? "").trim();
  const low = s.toLowerCase();
  let hex: string;
  if (isKey(low)) { if (allowed.includes(low)) return low; hex = PALETTE_LIGHT[low]; }
  else if (/^#[0-9a-f]{6}$/i.test(s)) { hex = s.toUpperCase(); const k = EXACT[hex]; if (k && allowed.includes(k)) return k; }
  else return null;
  const [r, g, b] = rgb(hex);
  let best: PaletteKey | null = null, dist = Infinity;
  for (const k of allowed) {
    const [x, y, z] = rgb(PALETTE_LIGHT[k]);
    const d = (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2;
    if (d < dist) { dist = d; best = k; }
  }
  return best;
}
export const labelKey = (c: string | null | undefined) => paletteKey(c, LABEL_KEYS) ?? "blue";
export const boardKey = (c: string | null | undefined) => paletteKey(c, BOARD_KEYS) ?? "blue";

// CSS for a stored colour: the token for a key (light and dark values), a hex as it is, nothing for anything else
export function colorCss(c: string | null | undefined): string {
  const s = String(c ?? "").trim().toLowerCase();
  if (isKey(s)) return `var(--c-${s})`;
  const k = /^#[0-9a-f]{6}$/i.test(s) ? EXACT[s.toUpperCase()] : undefined;
  return k ? `var(--c-${k})` : /^#[0-9a-f]{3,8}$/i.test(s) ? s : "var(--c-slate)";
}
export const keyName = (k: PaletteKey) => k[0]!.toUpperCase() + k.slice(1);

// a default colour for a new board or label: a random one of `palette` that no item in `used` has; when every colour is
// taken, a random one of the least used. `random` is injectable for tests (DECISIONS.md: default colours)
export function pickUnusedColor<T extends string>(palette: readonly T[], used: readonly (string | null | undefined)[], random: () => number = Math.random): T {
  const n = new Map<string, number>(palette.map((c) => [c, 0]));
  for (const u of used) { const k = String(u ?? "").trim().toLowerCase(); const v = n.get(k); if (v !== undefined) n.set(k, v + 1); }
  const least = Math.min(...n.values());
  const pool = palette.filter((c) => n.get(c) === least);
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] as T;
}
