// SPDX-License-Identifier: FSL-1.1-MIT
// The pure part of the measured design check (docs/design-check.md): token names from design/tokens.css, colours
// normalised and named by token, values compared with tolerances, and the report. No browser and no I/O here, so it is
// unit-tested with node --test (test/design-check.test.ts); e2e/design-check.ts does the measuring.

const px = (s: string | undefined) => { if (s === undefined) return null; const m = /^(-?[\d.]+)px$/.exec(s.trim()); return m ? Number(m[1]) : null; };
const fmtPx = (n: number) => `${Math.round(n * 100) / 100}px`;

// ---------------- measured values ----------------
// What e2e/design-check.ts reads for one element: computed styles (CSS longhand names) plus geometry.
export type Raw = Record<string, string>;
export const SIDES = ["top", "right", "bottom", "left"] as const;
export const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"] as const;
// every computed property the helper reads
export const COMPUTED = [
  ...SIDES.map((s) => `padding-${s}`), ...SIDES.map((s) => `margin-${s}`), "gap", "row-gap", "column-gap", "display",
  "font-size", "font-weight", "line-height", "letter-spacing",
  ...CORNERS.map((c) => `border-${c}-radius`), ...SIDES.map((s) => `border-${s}-width`), ...SIDES.map((s) => `border-${s}-style`),
  "color", "background-color", ...SIDES.map((s) => `border-${s}-color`),
] as const;

// The groups a probe can ask for (Probe.props). A group of four sides is reported as one line when all four agree.
export const GROUPS = {
  padding: SIDES.map((s) => `padding-${s}`),
  margin: SIDES.map((s) => `margin-${s}`),
  gap: ["row-gap", "column-gap"],
  "font-size": ["font-size"], "font-weight": ["font-weight"], "line-height": ["line-height"], "letter-spacing": ["letter-spacing"],
  "border-radius": CORNERS.map((c) => `border-${c}-radius`),
  "border-width": SIDES.map((s) => `border-${s}-width`),
  color: ["color"], "background-color": ["background-color"],
  "border-color": SIDES.map((s) => `border-${s}-color`),
  width: ["width"], height: ["height"],
  // distance from the parent's (or a named ancestor's) top and left edges; right and bottom on request
  inset: ["inset-top", "inset-left"], "inset-top": ["inset-top"], "inset-left": ["inset-left"], "inset-right": ["inset-right"], "inset-bottom": ["inset-bottom"],
} as const;
export type Group = keyof typeof GROUPS;
// light: layout and type and colour; dark: colour only
export const DEFAULT_PROPS: Group[] = ["padding", "gap", "font-size", "font-weight", "line-height", "letter-spacing", "border-radius", "border-width", "color", "background-color", "border-color"];
export const COLOUR_GROUPS: Group[] = ["color", "background-color", "border-color"];
const COLOUR = new Set<string>(["color", "background-color", ...SIDES.map((s) => `border-${s}-color`)]);
const EXACT = new Set<string>(["font-weight"]);

// Values that look different but render the same: letter-spacing and gap "normal" are 0px, and a corner radius larger than
// half the element's shorter side draws the same pill as any other such radius (10px and 999px on a 20px chip).
export function normalise(r: Raw): Raw {
  const out = { ...r };
  if (out["letter-spacing"] === "normal") out["letter-spacing"] = "0px";
  for (const g of ["gap", "row-gap", "column-gap"]) if (out[g] === "normal") out[g] = "0px"; // outside multi-column layout, normal is 0
  const w = px(out.width), h = px(out.height);
  if (w !== null && h !== null) {
    const cap = Math.min(w, h) / 2;
    for (const c of CORNERS) { const v = px(out[`border-${c}-radius`]); if (v !== null && v > cap) out[`border-${c}-radius`] = fmtPx(cap); }
  }
  return out;
}

// ---------------- colours ----------------
export type Rgba = [number, number, number, number];
// rgb()/rgba() as getComputedStyle gives them, and color(srgb r g b / a) for color-mix() results
export function parseColor(s: string): Rgba | null {
  const t = s.trim().toLowerCase();
  if (t === "transparent") return [0, 0, 0, 0];
  let m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(t);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), alpha(m[4])];
  m = /^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(t);
  if (m) return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255, alpha(m[4])];
  return null;
}
function alpha(a: string | undefined) { return a === undefined ? 1 : a.endsWith("%") ? Number(a.slice(0, -1)) / 100 : Number(a); }
// one key per colour: channels rounded to integers, alpha to two places; every fully transparent colour is one key
export function colorKey(s: string): string | null {
  const c = parseColor(s);
  if (!c) return null;
  if (c[3] === 0) return "transparent";
  return `${c.slice(0, 3).map((x) => Math.round(x)).join(",")},${Math.round(c[3] * 100) / 100}`;
}

// Every custom property declared in tokens.css, in file order, once. The browser decides which are colours.
export function tokenNames(css: string): string[] {
  const out = new Set<string>();
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of noComments.matchAll(/(?:^|[;{\s])(--[a-zA-Z0-9-]+)\s*:/g)) out.add(m[1]!);
  return [...out];
}
// resolved token values ([name, computed colour]) → colour key → names, in file order
export type TokenMap = Map<string, string[]>;
export function tokenMap(resolved: [string, string][]): TokenMap {
  const map: TokenMap = new Map();
  for (const [name, value] of resolved) {
    const k = colorKey(value);
    if (!k) continue;
    map.set(k, [...(map.get(k) ?? []), name]);
  }
  return map;
}
// a colour as the report shows it: its token names (at most three), else "transparent" or the raw rgb
export function nameColor(value: string, tokens: TokenMap): string {
  const k = colorKey(value);
  if (!k) return value;
  const names = tokens.get(k);
  if (names?.length) return names.slice(0, 3).join("/") + (names.length > 3 ? "/…" : "");
  if (k === "transparent") return "transparent";
  const [r, g, b, a] = k.split(",");
  return a === "1" ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`;
}

// ---------------- comparing ----------------
export interface Diff { prop: string; app: string; design: string; delta: number | null }
export interface ProbeResult {
  id: string; screen: string; mode: "light" | "dark"; note?: string;
  files?: { ui: string; proto: string }; // the ui file and the prototype file this probe compares
  skipped?: string; // why it couldn't be measured
  props: Group[];
  design?: Raw; app?: Raw;
  diffs: Diff[]; // the open differences: beyond tolerance and not on the allow-list
  allowed?: (Diff & { reason: string })[]; // differences the allow-list accepts, with its reason
}
const sign = (n: number) => (n > 0 ? `+${round(n)}` : n < 0 ? `−${round(-n)}` : "0");
const round = (n: number) => Math.round(n * 100) / 100;

// one CSS longhand: null when it matches. Lengths within `tol` px; colours by exact value; everything else exact.
export function compareOne(prop: string, app: string | undefined, design: string | undefined, tokens: TokenMap, tol = 1): Diff | null {
  if (app === undefined || design === undefined) return null;
  if (COLOUR.has(prop)) {
    if (colorKey(app) === colorKey(design)) return null;
    return { prop, app: nameColor(app, tokens), design: nameColor(design, tokens), delta: null };
  }
  const a = px(app), d = px(design);
  if (a !== null && d !== null && !EXACT.has(prop)) return Math.abs(a - d) <= tol ? null : { prop, app: fmtPx(a), design: fmtPx(d), delta: round(a - d) };
  if (app.trim() === design.trim()) return null;
  const na = Number(app), nd = Number(design);
  return { prop, app, design, delta: Number.isFinite(na) && Number.isFinite(nd) ? round(na - nd) : null };
}
// the groups a probe asked for; a four-sided group whose sides all agree (on both sides) becomes one line
export function compare(props: Group[], app: Raw, design: Raw, tokens: TokenMap, tol = 1): Diff[] {
  const out: Diff[] = [];
  for (const g of props) {
    const longs = GROUPS[g] as readonly string[];
    // a border colour only counts where both sides draw a border
    const visible = (p: string) => !/^border-(top|right|bottom|left)-color$/.test(p) || (borderShown(app, p) && borderShown(design, p));
    const diffs = longs.filter(visible).map((p) => compareOne(p, app[p], design[p], tokens, tol)).filter((d): d is Diff => d !== null);
    if (!diffs.length) continue;
    const same = (r: Raw) => longs.every((p) => r[p] === r[longs[0]!]);
    if (longs.length > 1 && diffs.length === longs.length && same(app) && same(design)) out.push({ ...diffs[0]!, prop: g });
    else out.push(...diffs);
  }
  return out;
}
function borderShown(r: Raw, colorProp: string) {
  const side = colorProp.split("-")[1];
  return (px(r[`border-${side}-width`]) ?? 0) > 0 && r[`border-${side}-style`] !== "none";
}

// ---------------- the allow-list ----------------
// e2e/design-check-allow.json: differences accepted on purpose, each with its reason (docs/design-check.md). An entry
// names the area, the probe and the longhands (or a group, as the report prints it); screen and mode narrow it.
export interface Allow { area: string; probe: string; props: string[]; screen?: string; mode?: "light" | "dark"; reason: string }
const allows = (a: Allow, area: string, p: ProbeResult, d: Diff) =>
  a.area === area && a.probe === p.id && a.props.includes(d.prop) && (!a.screen || a.screen === p.screen) && (!a.mode || a.mode === p.mode);
export function checkAllow(list: unknown): Allow[] {
  const l = (list as { allowed?: unknown })?.allowed;
  if (!Array.isArray(l)) throw new Error("design-check allow-list: expected {\"allowed\": [...]}");
  for (const [i, x] of l.entries()) {
    const a = x as Partial<Allow>;
    if (typeof a.area !== "string" || typeof a.probe !== "string" || !Array.isArray(a.props) || !a.props.length || !a.props.every((p) => typeof p === "string")) throw new Error(`design-check allow-list: entry ${i} needs area, probe and props`);
    if (typeof a.reason !== "string" || a.reason.trim().length < 10) throw new Error(`design-check allow-list: entry ${i} (${a.area} › ${a.probe}) needs a reason`);
    if (a.mode !== undefined && a.mode !== "light" && a.mode !== "dark") throw new Error(`design-check allow-list: entry ${i}: mode is light or dark`);
  }
  return l as Allow[];
}
// moves each difference the list accepts from `diffs` to `allowed`
export function applyAllow(r: AreaResult, list: Allow[]): AreaResult {
  return { ...r, probes: r.probes.map((p) => {
    const open: Diff[] = [], ok: (Diff & { reason: string })[] = [...(p.allowed ?? [])];
    for (const d of p.diffs) { const a = list.find((x) => allows(x, r.area, p, d)); if (a) ok.push({ ...d, reason: a.reason }); else open.push(d); }
    return { ...p, diffs: open, ...(ok.length ? { allowed: ok } : {}) };
  }) };
}
// entries for an area that was measured but matched no difference: fixed since, or a probe that was renamed
export function unusedAllow(areas: AreaResult[], list: Allow[]): Allow[] {
  return list.filter((a) => { const r = areas.find((x) => x.area === a.area); return !!r && !r.probes.some((p) => (p.allowed ?? []).some((d) => allows(a, r.area, p, d))); });
}

// ---------------- the report ----------------
export interface AreaResult { area: string; ranAt: string; seconds: number; tolerancePx: number; probes: ProbeResult[] }

// `board › card face › padding-left: app 10px, design 12px (−2)`; colours `color: app --sub (expected --mut)`; then the
// file pair when the probe names it: ` [src/web/ui/board.tsx vs prototype/screens/board.js]`
export function line(area: string, p: ProbeResult, d: Diff): string {
  const where = `${area} › ${p.id}${p.mode === "dark" ? " (dark)" : ""} › ${d.prop}`;
  const files = p.files ? ` [${p.files.ui} vs ${p.files.proto}]` : "";
  if (COLOUR.has(d.prop) || d.prop === "border-color") return `${where}: app ${d.app} (expected ${d.design})${files}`;
  return `${where}: app ${d.app}, design ${d.design}${d.delta !== null && d.delta !== 0 ? ` (${sign(d.delta)})` : ""}${files}`;
}
export function counts(a: AreaResult) {
  const probes = new Set(a.probes.map((p) => p.id)).size;
  const measured = a.probes.filter((p) => !p.skipped).length;
  const skipped = a.probes.filter((p) => p.skipped).length;
  const diffs = a.probes.reduce((n, p) => n + p.diffs.length, 0);
  const allowed = a.probes.reduce((n, p) => n + (p.allowed?.length ?? 0), 0);
  return { probes, measured, skipped, diffs, allowed };
}
// the differences worth fixing first: lengths by size of the gap, then weights, then colours
export function largest(areas: AreaResult[], n = 10): string[] {
  const all = areas.flatMap((a) => a.probes.flatMap((p) => p.diffs.map((d) => ({ a, p, d }))));
  const score = (d: Diff) => (d.delta !== null ? Math.abs(d.delta) + (d.prop === "font-weight" ? 0 : 1000) : 0);
  return all.sort((x, y) => score(y.d) - score(x.d)).slice(0, n).map(({ a, p, d }) => line(a.area, p, d));
}
export function report(areas: AreaResult[], unused: Allow[] = []): string {
  const out: string[] = ["# Design check", "", "Measured differences between the app and `prototype/index.html` beyond tolerance (lengths ±1px by default; weights, colours and keywords exact). Differences on the allow-list (`e2e/design-check-allow.json`) are counted apart, with their reason. docs/design-check.md explains how to read it.", ""];
  out.push("| Area | Probes | Measured | Skipped | Differences | Allowed | Time |", "|---|---:|---:|---:|---:|---:|---:|");
  for (const a of areas) { const c = counts(a); out.push(`| ${a.area} | ${c.probes} | ${c.measured} | ${c.skipped} | ${c.diffs} | ${c.allowed} | ${a.seconds}s |`); }
  if (unused.length) out.push("", "## Allow-list entries that matched nothing", "", ...unused.map((a) => `- ${a.area} › ${a.probe} › ${a.props.join(", ")}: remove it if the difference is gone`));
  const top = largest(areas);
  if (top.length) out.push("", "## Largest differences", "", ...top.map((l) => `- ${l}`));
  for (const a of areas) {
    out.push("", `## ${a.area}`);
    const screens = [...new Set(a.probes.map((p) => p.screen))];
    for (const s of screens) {
      const ps = a.probes.filter((p) => p.screen === s);
      const lines = ps.flatMap((p) => p.diffs.map((d) => line(a.area, p, d)));
      const ok = ps.flatMap((p) => (p.allowed ?? []).map((d) => `${line(a.area, p, d)} — allowed: ${d.reason}`));
      const skips = ps.filter((p) => p.skipped).map((p) => `${p.id}${p.mode === "dark" ? " (dark)" : ""}: ${p.skipped}`);
      out.push("", `### ${s}`, "");
      if (!lines.length && !skips.length) out.push(ok.length ? "No open differences." : "No differences.");
      out.push(...lines.map((l) => `- ${l}`));
      if (ok.length) out.push("", "Allowed:", ...ok.map((l) => `- ${l}`));
      if (skips.length) out.push("", "Skipped:", ...skips.map((l) => `- ${l}`));
    }
  }
  return `${out.join("\n")}\n`;
}
