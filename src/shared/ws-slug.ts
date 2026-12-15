// SPDX-License-Identifier: FSL-1.1-MIT
// A workspace's short name (1.3.0): the <short-name> in /w/<short-name>/…, like a GitHub owner name. Unique on
// the instance; lowercase letters, digits and dashes, 2–32 characters. No reserved words: the fixed /w/ prefix keeps
// short names apart from Kumiban's own pages. Shared by server and web.
import { slugify } from "./slug.ts";

export const WS_SLUG_MIN = 2, WS_SLUG_MAX = 32;
export const WS_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;

// why a short name can't be used, or null when it's well formed. SPEC §11f item 13 wording: "At least 2
// characters." and "Lowercase letters, digits and dashes only." (also for a leading, trailing or double dash, as the
// prototype does).
export const WS_SLUG_SHORT = `At least ${WS_SLUG_MIN} characters.`, WS_SLUG_LONG = `At most ${WS_SLUG_MAX} characters.`, WS_SLUG_CHARS = "Lowercase letters, digits and dashes only.";
export function wsSlugProblem(s: string): string | null {
  if (s.length < WS_SLUG_MIN) return WS_SLUG_SHORT;
  if (s.length > WS_SLUG_MAX) return WS_SLUG_LONG;
  if (!WS_SLUG_RE.test(s) || s.includes("--")) return WS_SLUG_CHARS;
  return null;
}
export const isWsSlug = (s: string) => wsSlugProblem(s) === null;

// "Acme Labs" -> "acme-labs"; too short or empty -> "workspace"; cut to leave room for a "-12" suffix
export function wsSlugFrom(name: string): string {
  let s = slugify(name, "workspace").replace(/-+/g, "-").slice(0, WS_SLUG_MAX - 4).replace(/-+$/, "");
  if (s.length < WS_SLUG_MIN) s = s ? `${s}-ws` : "workspace";
  return s;
}

// the first of base, base-2, base-3… that `taken` doesn't hold
export function freeWsSlug(base: string, taken: (s: string) => boolean): string {
  if (!taken(base)) return base;
  for (let n = 2; ; n++) { const s = `${base}-${n}`; if (!taken(s)) return s; }
}
