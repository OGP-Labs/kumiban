// SPDX-License-Identifier: FSL-1.1-MIT
// Card ids in user and agent text ("check PAY-142") become links to the card, wherever text is shown: rendered
// Markdown (descriptions, comments, decisions, chat; lib/markdown.ts) and plain-text spots (checklist items). Only an id
// whose prefix is a board in the open workspace links; others stay text. Never inside a code span, a code block, a
// link or a web address. Upper-case prefixes only, as server-side card id matching (shared/card-links.ts cardRefsIn).
export interface RefLinks { prefixes: ReadonlySet<string>; href: (ref: string) => string }
export type RefPart = string | { ref: string; href: string };

const REF = /(?<![A-Za-z0-9_-])([A-Z][A-Z0-9]{0,4})-(\d{1,9})(?![A-Za-z0-9_]|-\w)/g;
// what is never searched: `code`, and web addresses (with a scheme, www., or a host/path such as example.test/PAY-1)
const SKIP = /`[^`\n]*`|\b[a-z][a-z0-9+.-]*:\/\/\S+|\bwww\.\S+|\b[\w-]+(?:\.[\w-]+)+\/\S*/gi;

function refsIn(text: string, links: RefLinks, out: RefPart[]) {
  let last = 0;
  for (const m of text.matchAll(REF)) {
    if (!links.prefixes.has(m[1]!)) continue;
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push({ ref: m[0], href: links.href(`${m[1]}-${Number(m[2])}`) });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
}

// text split into strings and card links; with no linkable id it is [text]
export function splitRefs(text: string, links: RefLinks | null | undefined): RefPart[] {
  if (!links?.prefixes.size || !text) return [text];
  const out: RefPart[] = [];
  let last = 0;
  for (const m of text.matchAll(SKIP)) {
    refsIn(text.slice(last, m.index), links, out);
    out.push(m[0]);
    last = m.index + m[0].length;
  }
  refsIn(text.slice(last), links, out);
  // join neighbouring strings
  return out.reduce<RefPart[]>((a, p) => { const t = a.at(-1); if (typeof p === "string" && typeof t === "string") a[a.length - 1] = t + p; else if (p !== "") a.push(p); return a; }, []);
}
export const hasRefs = (parts: RefPart[]) => parts.some((p) => typeof p !== "string");
