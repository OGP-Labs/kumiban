// SPDX-License-Identifier: FSL-1.1-MIT
// Markdown for card descriptions (SPEC "Card description"): a safe renderer. Raw HTML is escaped (html: false), images
// are off (no remote loads from user text), unsafe link schemes are dropped by markdown-it's validateLink, links open
// in a new tab, and "[ ]" / "[x]" at the start of a list item show as check boxes. Shared by the web app and the tests.
import MarkdownIt from "markdown-it";
import { splitRefs } from "./card-refs.ts";
import type { RefLinks } from "./card-refs.ts";

const md = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false });
md.disable("image");
// only links with a scheme such as https:// (fuzzy links turned file names like CHANGELOG.md into links to the .md domain)
md.linkify.set({ fuzzyLink: false });

const base = md.renderer.rules.link_open;
md.renderer.rules.link_open = (tokens, i, opts, env, self) => {
  const t = tokens[i];
  if (t && t.meta?.ref) return self.renderToken(tokens, i, opts); // a card id (below) opens in the app
  if (t) { t.attrSet("target", "_blank"); t.attrSet("rel", "noopener noreferrer nofollow"); }
  return base ? base(tokens, i, opts, env, self) : self.renderToken(tokens, i, opts);
};

// card ids ("PAY-142") on a board in the open workspace link to the card (lib/card-refs.ts): text outside links only;
// code spans and blocks are their own tokens, so they never match. The links come from env.refs.
md.core.ruler.after("text_join", "card_refs", (state) => {
  const links = (state.env as { refs?: RefLinks } | undefined)?.refs;
  if (!links?.prefixes.size) return false;
  for (const t of state.tokens) {
    if (t.type !== "inline" || !t.children) continue;
    const out: typeof t.children = [];
    let inLink = 0;
    for (const c of t.children) {
      if (c.type === "link_open") inLink++;
      else if (c.type === "link_close") inLink--;
      const parts = c.type === "text" && !inLink ? splitRefs(c.content, links) : null;
      if (!parts || (parts.length === 1 && typeof parts[0] === "string")) { out.push(c); continue; }
      for (const p of parts) {
        const txt = new state.Token("text", "", 0);
        if (typeof p === "string") { txt.content = p; out.push(txt); continue; }
        const open = new state.Token("link_open", "a", 1);
        open.attrs = [["href", p.href], ["class", "cref"], ["data-ref", p.ref]]; // card-peek.tsx adds its state and preview
        open.meta = { ref: true };
        txt.content = p.ref;
        out.push(open, txt, new state.Token("link_close", "a", -1));
      }
    }
    t.children = out;
  }
  return false;
});

// "- [ ] x" / "- [x] x" items (prototype mdFull): the list becomes ul.mdtask, each item gets a .mdck box (✓ when done)
// and a done item li.on. The box is a fixed static tag; the item text stays escaped text.
md.core.ruler.after("inline", "task_items", (state) => {
  const ts = state.tokens;
  for (let i = 2; i < ts.length; i++) {
    const t = ts[i];
    if (t?.type !== "inline" || ts[i - 1]?.type !== "paragraph_open" || ts[i - 2]?.type !== "list_item_open") continue;
    const first = t.children?.[0];
    const m = first?.type === "text" ? /^\[([ xX])\]\s+/.exec(first.content) : null;
    if (!first || !m) continue;
    const on = m[1] !== " ";
    first.content = first.content.slice(m[0].length);
    const box = new state.Token("html_inline", "", 0);
    box.content = `<span class="mdck">${on ? "✓" : ""}</span>`;
    t.children!.unshift(box);
    if (on) ts[i - 2]!.attrJoin("class", "on");
    // the list that holds it
    for (let j = i - 3, depth = 0; j >= 0; j--) {
      const o = ts[j]!;
      if (o.type === "bullet_list_close") depth++;
      else if (o.type === "bullet_list_open") { if (depth === 0) { if (!String(o.attrGet("class") ?? "").includes("mdtask")) o.attrJoin("class", "mdtask"); break; } depth--; }
    }
  }
  return false;
});

// headings as the prototype draws them: # → h3, ## → h4, ### → h5 (deeper ones h6), so a description never outranks
// the card's own title
const shift = (tag: string) => `h${Math.min(6, Number(tag.slice(1)) + 2)}`;
md.renderer.rules.heading_open = (tokens, i, opts, _env, self) => { const t = tokens[i]!; t.tag = shift(t.tag); return self.renderToken(tokens, i, opts); };
md.renderer.rules.heading_close = (tokens, i, opts, _env, self) => { const t = tokens[i]!; t.tag = shift(t.tag); return self.renderToken(tokens, i, opts); };

// a "Recommendation:" block (prototype mdFull) shows as its own box wherever Markdown is shown: descriptions, comments,
// chat and decision discussion. The box and its star are fixed static tags; the text inside goes through the renderer.
const STAR = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>';
export function renderMarkdown(src: string, refs?: RefLinks | null): string {
  const r = (s: string) => md.render(s, { refs });
  return splitRecommendation(src).map((p) => (p.rec ? `<div class="mdrec" role="note"><span class="mdrec-h">${STAR}Recommendation</span><div class="md">${r(p.md)}</div></div>` : r(p.md))).join("");
}

// @mentions in rendered comment HTML (prototype mdCmt): "@Name" after a space or a tag becomes <span class="men">.
// It runs on the renderer's escaped output, text between tags only (never attributes), and skips <code>.
// 1.22.7: `names` (people and agents who can see the board) are matched whole first, longest first, so an agent's
// full name with spaces ("@Claude Code · Ana") is one chip, not "@Claude" and plain text; anything else falls back to one word
const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function markMentions(html: string, names: string[] = []): string {
  let code = 0;
  const known = [...new Set(names.filter((n) => n.trim()).map(escHtml))].sort((a, b) => b.length - a.length).map(escRe);
  const re = new RegExp(`(^|\\s)@(${[...known, "[A-Za-z][\\w-]*"].join("|")})(?![\\w-])`, "g");
  return html.split(/(<[^>]*>)/).map((part) => {
    if (part.startsWith("<")) { if (/^<code\b/.test(part)) code++; else if (part === "</code>") code--; return part; } // tags and their attributes stay as they are
    return code > 0 ? part : part.replace(re, '$1<span class="men">@$2</span>');
  }).join("");
}

// one line of inline Markdown (bold, code, links), for decision option values
export function renderInline(src: string, refs?: RefLinks | null): string {
  return md.renderInline(src, { refs });
}

// Decision context (SPEC CD-2): a line starting "Recommendation:" (also **Recommendation:**) becomes its own highlighted block, with the
// lines that follow it up to a blank line, heading, list or code fence. Split here into React blocks; each part still
// goes through the safe Markdown renderer (no raw HTML).
const REC = /^(\*\*)?Recommendation:?(\*\*)?:?\s/i;
export function splitRecommendation(src: string): { rec: boolean; md: string }[] {
  const lines = src.split(/\r?\n/), out: { rec: boolean; md: string }[] = [];
  let buf: string[] = [], fence = false;
  const flush = () => { if (buf.join("").trim()) out.push({ rec: false, md: buf.join("\n") }); buf = []; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence || !REC.test(l.trim())) { buf.push(l); continue; }
    flush();
    const rec = [l.trim().replace(/^(\*\*)?Recommendation:?(\*\*)?:?\s*/i, "")];
    while (i + 1 < lines.length && lines[i + 1]!.trim() && !/^(#{1,6} |```|~~~|\s*[-*+] |\s*\d+[.)] )/.test(lines[i + 1]!)) rec.push(lines[++i]!);
    out.push({ rec: true, md: rec.join("\n") });
  }
  flush();
  return out;
}
