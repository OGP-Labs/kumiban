// SPDX-License-Identifier: FSL-1.1-MIT
// Short, readable addresses (1.2.0; under /w/<workspace> since 1.3.0). UUIDs stay the internal ids; the
// address bar shows:
//   board     /w/<ws>/b/<PREFIX>               (1.3.3, SPEC §11g item 12; /b/<PREFIX>/<name-slug> still opens)
//   decision  /w/<ws>/decisions/D-12           (a number per workspace)
//   agent     /w/<ws>/agents/<name-slug>, also its chat link (1.3.3; /w/<ws>/chat/<name-slug> still opens the chat)
//             (numbered on a clash: claude-code-ana-2)
//   card      /w/<ws>/b/<PREFIX>?card=PAY-12, or /w/<ws>/card/PAY-12 which redirects there; a file adds ?file=<name>
// 1.3.2: web addresses never contain a uuid; an address with one is not found. Links to something known only by
// its id go through IdLink (src/web/ui/components/id-link.tsx), which looks up the short address first.
import { slugify } from "../../shared/slug.ts";
import { wsBase } from "./ws-path.ts";
import { UUID_RE } from "../../shared/ids.ts";
export { slugify };
export { UUID_RE };
export const isUuid = (s: string) => UUID_RE.test(s);
export const DECISION_RE = /^D-(\d{1,9})$/i;

export const boardHref = (b: { prefix: string }, q = "") => `${wsBase()}/b/${encodeURIComponent(b.prefix.toUpperCase())}${q}`;
export const decisionHref = (d: { number?: number | null }, q = "") => `${wsBase()}/decisions${d.number ? `/D-${d.number}` : ""}${q}`;
export const agentHref = (a: { slug?: string | null }) => `${wsBase()}/agents${a.slug && !isUuid(a.slug) ? `/${a.slug}` : ""}`;
export const chatHref = (a: { slug?: string | null }) => (a.slug && !isUuid(a.slug) ? agentHref(a) : `${wsBase()}/chat`);
export const cardHref = (ref: string) => `${wsBase()}/card/${encodeURIComponent(ref)}`;
// a file on a card: the card's link with ?file=<name>; the card opens that file's viewer (SPEC §11g item 12)
export const fileHref = (ref: string, fileName: string) => `${cardHref(ref)}?file=${encodeURIComponent(fileName)}`;
// Copy link: the full address to copy, and the toast that shows it without the scheme ("Link copied · host/w/…")
export const absHref = (path: string) => `${globalThis.location?.origin ?? ""}${path}`;
export const linkCopied = (path: string, host = globalThis.location?.host ?? "") => `Link copied · ${host}${path}`;
// any web address with a uuid in it (the test and the e2e check use this)
export const hasUuid = (s: string) => /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(s);
