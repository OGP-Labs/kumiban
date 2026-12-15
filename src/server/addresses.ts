// SPDX-License-Identifier: FSL-1.1-MIT
// Links Kumiban sends out (emails, Slack, MCP replies). Since 1.3.0 every link names its workspace by short
// name, like github.com/<owner>/<repo>: /w/<ws>/decisions/D-12, /w/<ws>/b/<PREFIX>/<slug>, /w/<ws>/chat/<agent-slug>.
// Numbers, prefixes and agent slugs are per workspace, so the short name says which. Older /app/…?ws=<uuid> links
// still work: the app redirects them.
import { slugify } from "../shared/slug.ts";
import { UUID_RE as UUID } from "../shared/ids.ts";

// /w/<ws> plus a path inside the workspace ("decisions/D-12", "chat", "")
export const wsLink = (appUrl: string, ws: string, rest = "") => `${appUrl}/w/${encodeURIComponent(ws)}${rest ? `/${rest.replace(/^\/+/, "")}` : ""}`;
// 1.3.2: web addresses never contain a uuid. A decision without a number (a proposal) links to Decisions.
export const decisionLink = (appUrl: string, ws: string, d: { number: number | null }) =>
  wsLink(appUrl, ws, d.number ? `decisions/D-${d.number}` : "decisions");
export const boardLink = (appUrl: string, ws: string, b: { prefix: string; name: string }) => wsLink(appUrl, ws, `b/${encodeURIComponent(b.prefix.toUpperCase())}/${slugify(b.name)}`);
export const chatLink = (appUrl: string, ws: string, slug = "") => wsLink(appUrl, ws, slug && !UUID.test(slug) ? `chat/${encodeURIComponent(slug)}` : "chat");
// a card: its board's address with ?card=PAY-12 (the form the app opens; /w/<ws>/card/PAY-12 redirects to it)
export const cardLink = (appUrl: string, ws: string, b: { prefix: string; name: string }, number: number) =>
  `${boardLink(appUrl, ws, b)}?card=${encodeURIComponent(`${b.prefix.toUpperCase()}-${number}`)}`;
