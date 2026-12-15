// SPDX-License-Identifier: FSL-1.1-MIT
// Renders the emails in design/emails/ (README there): _layout.html around a body file, with _parts/ included.
// Logic-less, Mustache-style: {{x}} escaped, {{{x}}} raw (only our own markup: the layout's body), {{#x}}…{{/x}} and
// {{^x}}…{{/x}} show, hide or repeat a block, {{> part k="v {{y}}" k2=y}} includes a part. The code works out every
// value and flag. Plain text comes from the body's .txt if there is one, otherwise it is generated from the HTML.
// EMAIL_TEMPLATES_DIR points at a folder whose files replace ours one by one; missing files fall back to ours.
import fs from "node:fs";
import path from "node:path";

const BUNDLED = path.join(path.dirname(new URL(import.meta.url).pathname), "../../../design/emails");
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const unesc = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " })[e] as string);

type Tok = { t: "text"; v: string } | { t: "var"; name: string; raw: boolean } | { t: "sec"; name: string; inv: boolean; kids: Tok[] }
  | { t: "part"; name: string; args: [string, string, boolean][] };
interface Tpl { meta: Record<string, string>; toks: Tok[] }

/* ---------- loading (cached; the override folder is read per file) ---------- */
const cache = new Map<string, Tpl | null>();
export function clearTemplateCache() { cache.clear(); }
// EMAIL_TEMPLATES_DIR from the environment (env.ts), set once at startup (start.ts)
let override = "";
export function setTemplatesDir(dir: string) { override = dir; cache.clear(); }
function load(file: string): Tpl | null {
  const dirs = [override, BUNDLED].filter((d): d is string => !!d);
  for (const dir of dirs) {
    const p = path.resolve(dir, file);
    let t = cache.get(p);
    if (t === undefined) { t = fs.existsSync(p) ? parse(fs.readFileSync(p, "utf8")) : null; cache.set(p, t); }
    if (t) return t;
  }
  return null;
}
const need = (file: string) => { const t = load(file); if (!t) throw new Error(`email template missing: ${file}`); return t; };

/* ---------- parsing ---------- */
function parse(src: string): Tpl {
  const meta: Record<string, string> = {};
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(src);
  if (fm) {
    for (const line of (fm[1] as string).split(/\r?\n/)) {
      const m = /^([\w./-]+):\s?(.*)$/.exec(line);
      if (m) { const v = (m[2] as string).trim(); meta[m[1] as string] = /^".*"$/.test(v) ? v.slice(1, -1).replace(/\\"/g, '"') : v; }
    }
    src = src.slice(fm[0].length);
  }
  return { meta, toks: tokens(src) };
}
function tokens(src: string): Tok[] {
  const root: Tok[] = [], stack: { kids: Tok[]; name: string }[] = [{ kids: root, name: "" }];
  // {{{raw}}} | {{sig name args}}; a quoted part argument may hold {{slots}} of its own
  const re = /\{\{\{\s*([\w.]+)\s*\}\}\}|\{\{\s*([#^/>!]?)\s*((?:"[^"]*"|[^}"])*?)\s*\}\}/g;
  let at = 0, m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const all = m[0], brace = m[1], sig = brace ? "" : (m[2] ?? ""), body = brace ?? m[3] ?? "";
    let text = src.slice(at, m.index), end = m.index + all.length;
    // a section, close or comment tag alone on its line takes the line with it (matters in .txt files)
    if (sig && "#^/!".includes(sig)) {
      const before = /(^|\n)[ \t]*$/.exec(text), after = /^[ \t]*(\r?\n|$)/.exec(src.slice(end));
      if (before && after && (before[1] || at === 0 || src[at - 1] === "\n")) { text = text.slice(0, before.index + (before[1] ?? "").length); end += after[0].length; }
    }
    const kids = (stack[stack.length - 1] as { kids: Tok[] }).kids;
    if (text) kids.push({ t: "text", v: text });
    at = end;
    if (sig === "!") continue;
    if (sig === "#" || sig === "^") { const s: Tok = { t: "sec", name: body, inv: sig === "^", kids: [] }; kids.push(s); stack.push({ kids: s.kids, name: body }); }
    else if (sig === "/") { if (stack.length < 2 || (stack[stack.length - 1] as { name: string }).name !== body) throw new Error(`email template: unexpected {{/${body}}}`); stack.pop(); }
    else if (sig === ">") {
      const [name, ...rest] = body.match(/[\w-]+="[^"]*"|\S+/g) ?? [];
      kids.push({ t: "part", name: name ?? "", args: rest.map((a) => { const [k, v] = [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]; return v.startsWith('"') ? [k, v.slice(1, -1), true] : [k, v, false]; }) });
    } else kids.push({ t: "var", name: body, raw: !!brace });
  }
  if (stack.length > 1) throw new Error(`email template: {{#${(stack[stack.length - 1] as { name: string }).name}}} not closed`);
  const tail = src.slice(at);
  if (tail) root.push({ t: "text", v: tail });
  return root;
}

/* ---------- rendering ---------- */
// html: values escaped; plain: values as they are (subject, .txt files); text: like html, but parts with a .txt render
// as plain text into `stash` (generated plain text)
type Mode = "html" | "plain" | "text";
class Safe { readonly s: string; constructor(s: string) { this.s = s; } }
type Ctx = unknown[];
let strict = false;
let spy: ((name: string, values: Record<string, unknown>) => void) | null = null;
// tests: a value the templates ask for but nobody passed is an error; spy sees every render's values
export function testMode(on: boolean, onRender: typeof spy = null) { strict = on; spy = onRender; }

function lookup(ctx: Ctx, name: string): unknown {
  if (name === ".") return ctx[ctx.length - 1];
  for (let i = ctx.length - 1; i >= 0; i--) {
    const c = ctx[i];
    if (c && typeof c === "object" && !(c instanceof Safe) && Object.prototype.hasOwnProperty.call(c, name)) return (c as Record<string, unknown>)[name];
  }
  if (strict) throw new Error(`email template: no value for {{${name}}}`);
  return undefined;
}
// (NUL marks a part's plain text while text is generated; a value can't fake one)
const str = (v: unknown, mode: Mode) => (v instanceof Safe ? v.s : v == null ? "" : mode === "plain" ? String(v) : esc(String(v).replace(/\u0000/g, "")));

function run(toks: Tok[], ctx: Ctx, mode: Mode, stash: { name: string; text: string }[]): string {
  let out = "";
  for (const k of toks) {
    if (k.t === "text") out += k.v;
    else if (k.t === "var") { const v = lookup(ctx, k.name); out += k.raw ? (v instanceof Safe ? v.s : v == null ? "" : String(v)) : str(v, mode); }
    else if (k.t === "sec") {
      const v = lookup(ctx, k.name), on = Array.isArray(v) ? v.length > 0 : !!v;
      if (k.inv) { if (!on) out += run(k.kids, ctx, mode, stash); }
      else if (Array.isArray(v)) for (const item of v) out += run(k.kids, [...ctx, item], mode, stash);
      else if (on) out += run(k.kids, typeof v === "object" ? [...ctx, v] : ctx, mode, stash);
    } else {
      const txt = mode === "text" ? load(`_parts/${k.name}.txt`) : null, m: Mode = txt ? "plain" : mode;
      const args: Record<string, unknown> = {};
      for (const [key, v, lit] of k.args) args[key] = lit ? new Safe(run(tokens(v), ctx, m, stash)) : lookup(ctx, v);
      if (txt) { stash.push({ name: k.name, text: run(txt.toks, [...ctx, args], "plain", stash) }); out += `\u0000${stash.length - 1}\u0000`; }
      else out += run(need(`_parts/${k.name}.html`).toks, [...ctx, args], m, stash);
    }
  }
  return out;
}

/* ---------- body markup → email markup (the element map in _layout.html's front matter) ---------- */
function inline(html: string, map: Record<string, string>): string {
  return html.replace(/<(\/?)([a-z][a-z0-9]*)((?:\s+[\w-]+="[^"]*")*)\s*>/gi, (all, close: string, tag: string, attrs: string) => {
    if (close) return map[`/${tag}`] ?? all;
    if (/\sstyle="/.test(attrs)) return all;
    const cls = /\sclass="([\w-]+)"/.exec(attrs)?.[1];
    const rep = cls ? map[`${tag}.${cls}`] : map[tag];
    if (rep === undefined) return all;
    const rest = attrs.replace(/\sclass="[^"]*"/, "");
    const i = rep.lastIndexOf("<"), j = i + 1 + (/^[a-z0-9]+/i.exec(rep.slice(i + 1))?.[0].length ?? 0);
    return rest ? rep.slice(0, j) + rest + rep.slice(j) : rep;
  }).replace(/>\s*\n\s*</g, "><").trim();
}

/* ---------- plain text from the body HTML ---------- */
const isLine = (k: string) => k === "li" || k === "dt" || k.startsWith("button");
function toText(html: string, stash: { name: string; text: string }[]): string {
  const blocks: { t: string; kind: string }[] = [];
  let cur = "", kind = "p";
  const flush = () => { const t = cur.split("\n").map((l) => l.trim()).join("\n").trim(); if (t) blocks.push({ t, kind }); cur = ""; kind = "p"; };
  const re = /\u0000(\d+)\u0000|<(\/?)([a-z][a-z0-9]*)([^>]*)>/gi;
  const s = html.replace(/\s+/g, " ");
  let at = 0, m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    cur += unesc(s.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1] !== undefined) { flush(); const p = stash[Number(m[1])] as { name: string; text: string }; const t = p.text.replace(/^\n+|\s+$/g, ""); if (t) blocks.push({ t, kind: p.name }); continue; }
    const close = !!m[2], tag = (m[3] as string).toLowerCase();
    if (tag === "br") cur += "\n";
    else if (tag === "li" && !close) { flush(); kind = "li"; cur = "- "; }
    else if (tag === "dt") { if (close) cur += ": "; else { flush(); kind = "dt"; } }
    else if (tag === "dd") { if (close) flush(); }
    else if (/^(h[1-6]|p|div|ul|ol|li|dl|table|tr|blockquote)$/.test(tag)) { flush(); if (!close && tag === "p" && /class="kicker"/.test(m[4] as string)) kind = "kicker"; }
  }
  cur += unesc(s.slice(at));
  flush();
  return blocks.map((b, i) => { const p = blocks[i - 1]; return (p ? ((isLine(p.kind) && isLine(b.kind) && p.kind === b.kind) || (p.kind.startsWith("button") && b.kind.startsWith("button")) || p.kind === "kicker" ? "\n" : "\n\n") : "") + b.t; }).join("");
}

/* ---------- one email ---------- */
export interface Rendered { subject: string; html: string; text: string }
// name: the body file (design/emails/<name>.html); values: everything its slots, flags and repeats need
export function render(name: string, app: string, values: Record<string, unknown>): Rendered {
  spy?.(name, values);
  const body = need(`${name}.html`), layout = need("_layout.html");
  const host = (() => { try { return new URL(app).host; } catch { return app; } })();
  const base: Record<string, unknown> = { app, host, ...values };
  const fm = (k: string) => (body.meta[k] !== undefined ? run(tokens(body.meta[k] as string), [base], "plain", []) : "");
  const footer = body.meta.footer || "plain";
  const top: Record<string, unknown> = {
    ...base, subject: fm("subject").replace(/\s+/g, " ").trim().slice(0, 200), preheader: fm("preheader"),
    notify_for: fm("notify_for"), footer_lead: fm("footer_lead"), footer_security: footer === "security", footer_billing: footer === "billing", footer_notify: footer === "notify",
  };
  const ctx: Ctx = [top];
  const html = run(layout.toks, [...ctx, { body: new Safe(inline(run(body.toks, ctx, "html", []), layout.meta)) }], "html", []);
  const txt = load(`${name}.txt`);
  let bodyText: string;
  if (txt) bodyText = run(txt.toks, ctx, "plain", []).trim();
  else { const stash: { name: string; text: string }[] = []; bodyText = toText(run(body.toks, ctx, "text", stash), stash); }
  const text = run(need("_layout.txt").toks, [...ctx, { body: new Safe(bodyText) }], "plain", []);
  return { subject: top.subject as string, html, text };
}

/* ---------- tests: every name a template can ask for (front matter, layout and parts included) ---------- */
export function templateKeys(name: string): Set<string> {
  const keys = new Set<string>(), seen = new Set<string>();
  const walk = (toks: Tok[]) => {
    for (const k of toks) {
      if (k.t === "var") keys.add(k.name);
      else if (k.t === "sec") { keys.add(k.name); walk(k.kids); }
      else if (k.t === "part") {
        for (const [, v, lit] of k.args) { if (lit) walk(tokens(v)); else keys.add(v); }
        for (const f of [`_parts/${k.name}.html`, `_parts/${k.name}.txt`]) { if (!seen.has(f)) { seen.add(f); const t = load(f); if (t) walk(t.toks); } }
      }
    }
  };
  for (const f of [`${name}.html`, `${name}.txt`, "_layout.html", "_layout.txt"]) {
    const t = load(f);
    if (!t) continue;
    walk(t.toks);
    if (!f.startsWith("_")) for (const [k, v] of Object.entries(t.meta)) if (k !== "footer") walk(tokens(v));
  }
  return keys;
}

/* ---------- formatting for the email functions ---------- */
// "Dec 9, 2026" and "Dec 9, 2026 at 17:52 UTC"
export const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
export const dayTime = (d: Date) => `${day(d)} at ${d.toISOString().slice(11, 16)} UTC`;
export const first = (name: string) => name.trim().split(/\s+/)[0] || name;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// "A", "A and B", "A, B and C"
export const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
export const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
