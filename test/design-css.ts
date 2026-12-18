// SPDX-License-Identifier: FSL-1.1-MIT
// Reads the prototype's CSS and the app's CSS as text and compares them (test/design-css-parity.test.ts). No browser:
// it finds prototype classes the app never styles and, for selectors both define, size and type values that differ
// once tokens are resolved. The measured design check (docs/design-check.md) stays the full comparison in a browser.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".css") ? [p] : []; });
const read = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// the prototype's screens and components (its dev panel is a tool, not a design), and every app stylesheet
export const protoFiles = () => [join(root, "design/shared.css"), ...walk(join(root, "prototype/components")), ...walk(join(root, "prototype/screens"))];
export const appFiles = () => walk(join(root, "src/web/ui"));

export function classes(files: string[]): Set<string> {
  const s = new Set<string>();
  for (const f of files) for (const m of read(f).replace(/\{[^{}]*\}/g, "{}").matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) s.add(m[1]!);
  return s;
}

type Rules = Map<string, Map<string, string>>; // "<media>|<selector>" -> property -> value (the last one wins)
// calls back once per style rule with its media query ("" at the top level), its selector list and its body
function eachRule(txt: string, cb: (media: string, sels: string[], body: string) => void, media = "") {
  let i = 0;
  while (i < txt.length) {
    const o = txt.indexOf("{", i);
    if (o < 0) break;
    const head = txt.slice(i, o).trim();
    let d = 1, j = o + 1;
    while (j < txt.length && d) { if (txt[j] === "{") d++; else if (txt[j] === "}") d--; j++; }
    const body = txt.slice(o + 1, j - 1);
    if (head.startsWith("@media")) eachRule(body, cb, head.replace(/\s+/g, " "));
    else if (!head.startsWith("@")) cb(media, head.split(",").map((x) => x.trim().replace(/\s+/g, " ")).filter(Boolean), body);
    i = j;
  }
}
const decls = (body: string) => body.split(";").flatMap((d) => { const c = d.indexOf(":"); return c > 0 ? [[d.slice(0, c).trim(), d.slice(c + 1).replace(/!important/, "").trim()] as const] : []; });

export function rules(files: string[]): Rules {
  const out: Rules = new Map();
  for (const f of files) eachRule(read(f), (media, sels, body) => {
    for (const sel of sels) {
      const k = `${media}|${sel}`, m = out.get(k) ?? new Map<string, string>();
      out.set(k, m);
      for (const [p, v] of decls(body)) m.set(p, v);
    }
  });
  return out;
}

// Token values as the default theme sees them. Plain top-level :root blocks follow the cascade: the last definition
// wins (design/shared.css redefines --r1/--r2 in a later :root). Theme-, class- and media-scoped blocks
// (:root.th-crisp, [data-theme=...], prefers-color-scheme) stay out; a token defined only there, or only on a
// component (.tag --tc), keeps its first definition.
export function tokenMap(files: string[]): Map<string, string> {
  const v = new Map<string, string>(), root = new Map<string, string>();
  for (const f of files) {
    const txt = read(f);
    for (const m of txt.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) if (!v.has(m[1]!)) v.set(m[1]!, m[2]!.trim());
    eachRule(txt, (media, sels, body) => {
      if (media || !sels.includes(":root")) return;
      for (const [p, val] of decls(body)) if (p.startsWith("--")) root.set(p, val);
    });
  }
  for (const [k, val] of root) v.set(k, val);
  return v;
}

const tokens = tokenMap([join(root, "design/tokens.css"), join(root, "design/shared.css"), ...walk(join(root, "src/web/ui/styles"))]);
const resolve = (x: string, n = 0): string => (n > 8 ? x : x.replace(/var\((--[\w-]+)(?:,\s*([^)]+))?\)/g, (_, k: string, fb?: string) => resolve(tokens.get(k) ?? fb ?? `var(${k})`, n + 1)));
// values that can't be compared as text (unresolved tokens, calc) are left to the measured check
const norm = (v: string) => { const r = resolve(v).replace(/\s+/g, " ").trim(); return /var\(|calc|clamp|min\(|max\(/.test(r) ? null : r.replace(/(^|\s)0px/g, "$10"); };
export const PROPS = ["font-size", "font-weight", "line-height", "letter-spacing", "padding", "padding-top", "padding-right", "padding-bottom", "padding-left", "border-radius", "height", "min-height", "gap"];

// design/shared.css ends with override blocks (the accent rules among them) that set a property again for a selector it
// styled earlier. Those final values are the design for colour too, so they are compared with the app's rule for the same
// selector and with app rules that scope a state of it (".stream .mfile:hover"), on OVERRIDE_PROPS (1.20.2).
export function overrides(file = join(root, "design/shared.css")): Map<string, Set<string>> {
  const seen = new Map<string, Set<string>>(), over = new Map<string, Set<string>>();
  eachRule(read(file), (media, sels, body) => {
    for (const sel of sels) {
      const k = `${media}|${sel}`, s = seen.get(k) ?? new Set<string>();
      seen.set(k, s);
      for (const [p] of decls(body)) { if (s.has(p)) over.set(k, (over.get(k) ?? new Set<string>()).add(p)); s.add(p); }
    }
  });
  return over;
}
// a rule's left and right margin in px ("0 0 8px 38px" -> ["38px", "0"] for left, right), or null when not plain lengths
function sideMargins(m: Map<string, string>): [string | null, string | null] {
  const px = (v: string | undefined) => { if (v === undefined) return null; const r = norm(v); return r !== null && /^(0|-?[\d.]+px)$/.test(r) ? r : null; };
  const sh = m.get("margin"), parts = sh ? (norm(sh) ?? "").split(" ").filter(Boolean) : [];
  const right = parts.length ? parts[1] ?? parts[0] : undefined, left = parts.length ? parts[3] ?? parts[1] ?? parts[0] : undefined;
  return [px(m.get("margin-left") ?? left), px(m.get("margin-right") ?? right)];
}
const splitKey = (k: string) => { const i = k.indexOf("|"); return [k.slice(0, i), k.slice(i + 1)] as const; };

// what an override is compared on: the accent rules' colours (sizes and type go through PROPS for every selector)
export const OVERRIDE_PROPS = ["color", "border-color", "background-color"];

export function valueDiffs(): Map<string, string> {
  const P = rules(protoFiles()), A = rules(appFiles()), out = new Map<string, string>();
  // a side indent (a block lined up under an avatar column: the hand-off alert's 38 px) is layout, not context: compared
  // for every selector both define when both sides are plain lengths (auto, calc and tokens that don't resolve are skipped)
  for (const [k, pm] of P) {
    const am = A.get(k);
    if (!am || (!pm.has("margin") && !pm.has("margin-left") && !pm.has("margin-right"))) continue;
    const [pl, pr] = sideMargins(pm), [al, ar] = sideMargins(am);
    if (pl !== null && al !== null && pl !== al) out.set(`${k} margin-left`, `prototype ${pl}, app ${al}`);
    if (pr !== null && ar !== null && pr !== ar) out.set(`${k} margin-right`, `prototype ${pr}, app ${ar}`);
  }
  for (const [k, props] of overrides()) {
    const pm = P.get(k), [media, sel] = splitKey(k);
    if (!pm) continue;
    for (const [ak, am] of A) {
      const [amedia, asel] = splitKey(ak);
      // a scoped app rule counts for a state (":hover", ":focus") where the prototype has no rule of its own for that scope:
      // a hover border is the same rule wherever it sits; a scoped plain rule may be a different element
      if (amedia !== media || !(asel === sel || (sel.includes(":") && !P.has(ak) && (asel.endsWith(` ${sel}`) || asel.endsWith(`>${sel}`))))) continue;
      for (const p of props) {
        if (!OVERRIDE_PROPS.includes(p)) continue;
        const pv = pm.get(p), av = am.get(p);
        if (pv === undefined || av === undefined) continue;
        const b = norm(pv), a = norm(av);
        if (a !== null && b !== null && a !== b) out.set(`${ak} ${p}`, `prototype ${b} (a later override in design/shared.css), app ${a}`);
      }
    }
  }
  for (const [k, pm] of P) {
    const am = A.get(k);
    if (!am) continue;
    for (const p of PROPS) {
      const pv = pm.get(p), av = am.get(p);
      if (pv === undefined || av === undefined) continue;
      const b = norm(pv), a = norm(av);
      if (a !== null && b !== null && a !== b) out.set(`${k} ${p}`, `prototype ${b}, app ${a}`);
    }
  }
  return out;
}
