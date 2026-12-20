// SPDX-License-Identifier: FSL-1.1-MIT
// Plain text with links (chat messages, card comments, decision threads). Text is never rendered as HTML: it is split
// into strings and links. A link to a card, decision or board on this Kumiban becomes a chip: card = ref +
// title, decision = fork icon + title, board = colour square + name, once the server confirms the viewer can see it
// (POST /api/links). One the server says the viewer can't see (or that was deleted) becomes a locked "Private card"
// chip with no title. A GitHub pull request link becomes the card-link chip "owner/repo #123" with the GitHub icon
// (SPEC §5.6, 1.3.0; from the URL alone, never fetched). Other links stay links. Descriptions (rendered Markdown) get the same chips via useLinkChips.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { colorCss } from "../../shared/palette.ts";
import type { MouseEvent as ReactMouseEvent, RefObject } from "react";
import { Link, useNavigate } from "react-router";

import { markMentions, renderMarkdown } from "./lib/markdown.ts";
import { ICON_PATHS, Icon } from "./components/icons.tsx";
import "./links.css";
import { wsBase } from "../integration/ws-path.ts";
import { githubPr, urlHost } from "../../shared/card-links.ts";
import { loadLinkPreviews } from "../integration/links.ts";
import { cardHref } from "../integration/paths.ts";
import { useBoards } from "./boards.tsx";
import { splitRefs } from "./lib/card-refs.ts";
import type { RefLinks } from "./lib/card-refs.ts";

export interface LinkItem { type: "card" | "decision" | "board"; id: string; label: string; code?: string; color?: string; href?: string }
type Resolved = LinkItem | "private" | null;
const URL_RE = /https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]}]/g;
const KUMIBAN = /^\/(?:app\/)?(cards?|decisions?|boards?)\/[0-9a-f-]{36}\/?$/i;
const kindOf = (raw: string) => { try { return (KUMIBAN.exec(new URL(raw).pathname)?.[1] ?? "").toLowerCase().replace(/s$/, ""); } catch { return ""; } };

const isOurs = (raw: string) => { try { const u = new URL(raw); return u.origin === window.location.origin && KUMIBAN.test(u.pathname); } catch { return false; } };

// one request for all the links that show up at the same time; answers are kept for the page's life
const cache = new Map<string, Promise<Resolved>>();
let queue: { url: string; done: (x: Resolved) => void }[] = [];
function resolve(url: string): Promise<Resolved> {
  let p = cache.get(url);
  if (p) return p;
  p = new Promise<Resolved>((done) => {
    queue.push({ url, done });
    if (queue.length === 1) queueMicrotask(() => {
      const batch = queue.splice(0, 30);
      const rest = queue; queue = [];
      for (const r of rest) cache.delete(r.url); // over 30 at once: those ask again on the next render
      for (const r of rest) r.done(null);
      loadLinkPreviews<{ links: { url: string; item: LinkItem | null; private?: boolean }[] }>({ urls: batch.map((b) => b.url) })
        .then((res) => { for (const b of batch) { const l = res.links.find((x) => x.url === b.url); b.done(l?.item ?? (l?.private ? "private" : null)); } })
        .catch(() => { for (const b of batch) { cache.delete(b.url); b.done(null); } });
    });
  });
  cache.set(url, p);
  return p;
}

// 1.3.2: the short in-app address the server sends with the item (never a uuid)
export const itemHref = (x: LinkItem) => x.href || (x.type === "decision" ? `${wsBase()}/decisions` : wsBase());

export function ItemChip({ x }: { x: LinkItem }) {
  return (
    <Link className={`kbchip${x.type === "decision" ? " dec" : ""}`} to={itemHref(x)} title={x.type === "card" ? `${x.code} · ${x.label}` : x.label}>
      {x.type === "decision" ? <Icon n="decision" size={12} /> : x.type === "board" ? <i className="kbsw" style={{ background: colorCss(x.color) }} aria-hidden="true" /> : <Icon n="lines" size={12} />}
      {x.type === "card" && <b className="code">{x.code}</b>}<span className="kbt">{x.label}</span>
    </Link>
  );
}
const privateLabel = (url: string) => `Private ${kindOf(url) || "item"}`;
export function PrivateChip({ url }: { url: string }) {
  return <span className="kbchip nope" title="You don’t have access to this, or it was deleted"><Icon n="lock" size={12} /><span className="kbt">{privateLabel(url)}</span></span>;
}

// a GitHub pull request link as a chip: GitHub icon + "owner/repo #123", opened in a new tab
export function PrChip({ url, title }: { url: string; title: string }) {
  return <a className="kbchip ghpr" href={url} target="_blank" rel="noopener noreferrer nofollow" title={url}><Icon n="github" size={12} /><span className="kbt">{title}</span></a>;
}

function OneLink({ url }: { url: string }) {
  const ours = isOurs(url);
  const pr = ours ? null : githubPr(url);
  const [item, setItem] = useState<Resolved>(null);
  useEffect(() => { let live = true; if (ours) void resolve(url).then((x) => { if (live) setItem(x); }); return () => { live = false; }; }, [url, ours]);
  if (item === "private") return <PrivateChip url={url} />;
  if (item) return <ItemChip x={item} />;
  if (pr) return <PrChip url={url} title={pr.title} />;
  return <a href={url} target="_blank" rel="noopener noreferrer nofollow">{url}</a>;
}

export function LinkedText({ text }: { text: string }) {
  const parts: (string | { url: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push({ url: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts.map((p, i) => (typeof p === "string" ? p : <OneLink key={i} url={p.url} />))}</>;
}

// rendered Markdown (card descriptions): Kumiban links in the HTML become the same chips, built with DOM text nodes
// (never HTML strings); a chip click navigates inside the app
export function useLinkChips(ref: RefObject<HTMLElement | null>, html: string) {
  const nav = useNavigate();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let live = true;
    for (const a of el.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      const url = a.href;
      // a bare pull request URL (the link text is the address); a link with its own text keeps that text
      const raw = a.getAttribute("href") ?? "", pr = !a.dataset.kb && a.textContent?.trim() === raw ? githubPr(raw) : null;
      if (pr) { a.dataset.kb = "1"; a.replaceWith(prNode(raw, pr.title)); continue; }
      if (!isOurs(url) || a.dataset.kb) continue;
      a.dataset.kb = "1";
      void resolve(url).then((x) => { if (live && x && a.isConnected) a.replaceWith(chipNode(x, url, nav)); });
    }
    return () => { live = false; };
  }, [ref, html, nav]);
}
function svg(n: string) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  for (const [k, v] of Object.entries({ width: "12", height: "12", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
  p.setAttribute("d", ICON_PATHS[n] ?? "");
  s.append(p);
  return s;
}
function prNode(url: string, title: string): HTMLElement {
  const a = document.createElement("a"), t = document.createElement("span");
  a.className = "kbchip ghpr"; a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer nofollow"; a.title = url;
  t.className = "kbt"; t.textContent = title;
  a.append(svg("github"), t);
  return a;
}
function chipNode(x: LinkItem | "private", url: string, nav: (to: string) => void): HTMLElement {
  const t = document.createElement("span");
  t.className = "kbt";
  if (x === "private") {
    const s = document.createElement("span");
    s.className = "kbchip nope"; s.title = "You don’t have access to this, or it was deleted";
    t.textContent = privateLabel(url);
    s.append(svg("lock"), t);
    return s;
  }
  const a = document.createElement("a");
  a.className = `kbchip${x.type === "decision" ? " dec" : ""}`; a.href = itemHref(x);
  a.title = x.type === "card" ? `${x.code} · ${x.label}` : x.label;
  a.addEventListener("click", (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); nav(itemHref(x)); });
  if (x.type === "board") { const i = document.createElement("i"); i.className = "kbsw"; i.style.background = colorCss(x.color); i.setAttribute("aria-hidden", "true"); a.append(i); }
  else a.append(svg(x.type === "decision" ? "decision" : "lines"));
  if (x.type === "card") { const b = document.createElement("b"); b.className = "code"; b.textContent = x.code ?? ""; a.append(b); }
  t.textContent = x.label;
  a.append(t);
  return a;
}

// Links an agent sent with a message or a question: its title and the address's host, opened in a
// new tab. Kumiban never fetches or previews them; the title is plain text.
export function AgentLinks({ links }: { links: { title: string; url: string }[] }) {
  const safe = links.filter((l) => /^https?:\/\//i.test(l.url));
  if (!safe.length) return null;
  return (
    <ul className="aglinks">
      {safe.map((l, i) => <li key={i}><a href={l.url} target="_blank" rel="noopener noreferrer nofollow" title={l.url}><Icon n="link" size={14} /><span className="aglt">{l.title}</span><span className="aglh">{urlHost(l.url)}</span></a></li>)}
    </ul>
  );
}

// Markdown for comments, decision discussion and chat (same safe renderer as card descriptions: raw HTML is text,
// no images), with Kumiban links turned into chips; mentions (card comments, prototype mdCmt) marks "@Name" as .men
export function MarkdownText({ text, mentions = false, names }: { text: string; mentions?: boolean; names?: string[] }) {
  const refs = useRefLinks();
  const key = names?.join("\n") ?? "";
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `names`
  const html = useMemo(() => (mentions ? markMentions(renderMarkdown(text, refs), names) : renderMarkdown(text, refs)), [text, mentions, refs, key]);
  const ref = useRef<HTMLDivElement>(null);
  useLinkChips(ref, html);
  return <div ref={ref} className="md mdc" onClick={useRefClick()} dangerouslySetInnerHTML={{ __html: html }} />;
}

/* ---------- card ids in text link to the card (lib/card-refs.ts) ---------- */
// the open workspace's board prefixes (the boards the viewer sees; a board's former prefixes aren't on the client)
export function useRefLinks(): RefLinks | null {
  const boards = (useBoards() as ReturnType<typeof useBoards> | null)?.boards;
  return useMemo(() => (boards?.length ? { prefixes: new Set(boards.map((b) => b.prefix.toUpperCase())), href: cardHref } : null), [boards]);
}
// a card id link in rendered Markdown opens inside the app (a modified click keeps the browser's own behaviour)
export function useRefClick() {
  const nav = useNavigate();
  return useCallback((e: ReactMouseEvent) => {
    const a = (e.target as Element).closest?.("a[data-ref]");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); nav(a.getAttribute("href") ?? "");
  }, [nav]);
}
// plain text (checklist items) with its card ids as links, the same <a> as in Markdown
export function RefText({ text, refs }: { text: string; refs: RefLinks | null }) {
  const nav = useNavigate();
  return <>{splitRefs(text, refs).map((p, i) => (typeof p === "string" ? p : (
    <a key={i} className="cref" href={p.href} data-ref={p.ref} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); nav(p.href); }}>{p.ref}</a>
  )))}</>;
}
