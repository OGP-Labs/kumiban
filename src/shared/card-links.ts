// SPDX-License-Identifier: FSL-1.1-MIT
// External links on cards (SPEC §5.6): the kind and the title come from the URL alone. Kumiban never fetches a
// link. Shared by the server (card_links, agent tools) and the web app (Links section, link chips in Markdown).

export type LinkKind = "github" | "trello" | "figma" | "notion" | "linear" | "gdocs" | "slack" | "web";
// recognised kinds by host (the host itself or a subdomain of it); everything else is "web" (a globe)
const KINDS: readonly [Exclude<LinkKind, "web">, readonly string[], string][] = [
  ["github", ["github.com"], "GitHub"],
  ["trello", ["trello.com"], "Trello"],
  ["figma", ["figma.com"], "Figma"],
  ["notion", ["notion.so", "notion.site"], "Notion"],
  ["linear", ["linear.app"], "Linear"],
  ["gdocs", ["docs.google.com"], "Google Docs"],
  ["slack", ["slack.com"], "Slack"],
];
export const CARD_LINKS_MAX = 50; // links on one card
export const LINK_URL_MAX = 2000;
export const LINK_TITLE_MAX = 200;

const hostOf = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, "");
// a link's host for display: "www.github.com/x" → "github.com"; "" when it isn't a URL
export const linkHost = (url: string) => { try { return hostOf(new URL(url)); } catch { return ""; } };
// a URL's host with its port, as written: "" when it isn't a URL
export const urlHost = (url: string) => { try { return new URL(url).host; } catch { return ""; } };

// an https URL without user info, as a URL; anything else is null. Bare "example.com/x" gets https:// when asked (the
// web's Add box); http:// and other schemes are refused.
export function parseLinkUrl(raw: unknown, o: { addScheme?: boolean } = {}): URL | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  if (!s || s.length > LINK_URL_MAX || /\s/.test(s)) return null;
  if (o.addScheme && !/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) return null;
  return u;
}

export function linkKind(url: string): LinkKind {
  let h: string;
  try { h = hostOf(new URL(url)); } catch { return "web"; }
  return KINDS.find(([, hosts]) => hosts.some((d) => h === d || h.endsWith(`.${d}`)))?.[0] ?? "web";
}
// the kind's name ("GitHub"), or the host for other links
export function linkLabel(url: string): string {
  const k = linkKind(url);
  if (k !== "web") return KINDS.find((x) => x[0] === k)![2];
  try { return hostOf(new URL(url)); } catch { return ""; }
}

// a GitHub pull request URL (also its /files, /commits… tabs, a query or an anchor): owner, repo and number
const PR = /^https:\/\/(?:www\.)?github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/pull\/(\d{1,9})(?:\/[A-Za-z0-9/_.-]*)?(?:[?#].*)?$/i;
export function githubPr(url: string): { repo: string; number: number; title: string } | null {
  const m = PR.exec(url.trim());
  if (!m) return null;
  const repo = `${m[1]}/${m[2]}`, number = Number(m[3]);
  return { repo, number, title: `${repo} #${number}` };
}

const seg = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
// the title from the URL alone: GitHub PR "owner/repo #123", issue "owner/repo #45", repository "owner/repo";
// otherwise the host plus a short path ("figma.com/file/…/Checkout-flow")
export function linkTitle(url: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return cut(url, LINK_TITLE_MAX); }
  const host = hostOf(u), parts = u.pathname.split("/").filter(Boolean).map(seg);
  if (linkKind(url) === "github" && host === "github.com" && parts.length >= 2) {
    const repo = `${parts[0]}/${parts[1]}`;
    if ((parts[2] === "pull" || parts[2] === "issues") && /^\d+$/.test(parts[3] ?? "")) return cut(`${repo} #${parts[3]}`, LINK_TITLE_MAX);
    if (parts.length === 2) return cut(repo, LINK_TITLE_MAX);
  }
  if (!parts.length) return host;
  const path = parts.join("/");
  if (path.length <= 40) return cut(`${host}/${path}`, LINK_TITLE_MAX);
  return cut(`${host}/${parts.length > 1 ? `${cut(parts[0]!, 20)}/…/` : ""}${cut(parts.at(-1)!, 40)}`, LINK_TITLE_MAX);
}

// what a card link stores: the normalised URL, a title (the given one, trimmed, else from the URL) and the kind
export function cardLinkOf(raw: unknown, title?: unknown, o: { addScheme?: boolean } = {}): { url: string; title: string; kind: LinkKind } | null {
  const u = parseLinkUrl(raw, o);
  if (!u) return null;
  const url = u.toString();
  const t = typeof title === "string" ? title.trim().replace(/\s+/g, " ").slice(0, LINK_TITLE_MAX) : "";
  return { url, title: t || linkTitle(url), kind: linkKind(url) };
}

// v1.3.0: the card ids a pull request's title or body (or a link's title) names: "ENG-17", "PAY-142". Upper-case
// prefixes only (1 to 5 letters or digits, starting with a letter), so "utf-8" or "sha-256" in prose don't count; each
// once, at most 50. Callers match them against a board's prefix; an id on no board is ignored.
export function cardRefsIn(text: unknown): { prefix: string; number: number; ref: string }[] {
  if (typeof text !== "string" || !text) return [];
  const out = new Map<string, { prefix: string; number: number; ref: string }>();
  for (const m of text.slice(0, 65536).matchAll(/(?<![A-Za-z0-9_-])([A-Z][A-Z0-9]{0,4})-(\d{1,9})(?![A-Za-z0-9_])/g)) {
    const ref = `${m[1]}-${Number(m[2])}`;
    if (!out.has(ref)) out.set(ref, { prefix: m[1]!, number: Number(m[2]), ref });
    if (out.size >= 50) break;
  }
  return [...out.values()];
}
