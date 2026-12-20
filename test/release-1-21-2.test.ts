// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.2: Copy card opens the copy (prototype dupCard), shows it once right after the original, and its toast shows
// above the card dialog; card ids in text ("check PAY-142") link to the card when the prefix is a board in the workspace.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { withCopy } from "../src/web/ui/lib/card-copy.ts";
import { hasRefs, splitRefs } from "../src/web/ui/lib/card-refs.ts";
import type { RefLinks } from "../src/web/ui/lib/card-refs.ts";
import { markMentions, renderInline, renderMarkdown } from "../src/web/ui/lib/markdown.ts";
import type { Card } from "../src/web/integration/types.ts";

const ui = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "../src/web/ui", f), "utf8");

/* ---------- Copy card ---------- */
const k = (id: string, position: string, extra: Partial<Card> = {}): Card => ({ id, ref: `PAY-${id}`, number: Number(id), boardId: "b", listId: "l", title: `Card ${id}`, description: "", ownerId: null, dueDate: null, priority: "none", done: false, position, archivedAt: null, labelIds: [], ...extra });

test("withCopy: the copy goes right after the original, with its counts and no agents until the board reloads", () => {
  const counts = { comments: 2, files: 1, items: 3, done: 1 };
  const cards = [k("1", "a"), k("2", "b", { counts, agentIds: ["ag"] }), k("3", "c")];
  const out = withCopy(cards, k("4", "bV"), "2");
  assert.deepEqual(out.map((c) => c.id), ["1", "2", "4", "3"]);
  assert.deepEqual(out[2]!.counts, counts);
  assert.deepEqual(out[2]!.agentIds, []);
  assert.equal(cards.length, 3, "the old list is not changed");
});

test("withCopy: once, when a live update already brought the copy", () => {
  const cards = [k("1", "a"), k("2", "b"), k("3", "c"), k("4", "bV")];
  const out = withCopy(cards, k("4", "bV", { title: "Card 2 (copy)" }), "2");
  assert.deepEqual(out.map((c) => c.id), ["1", "2", "4", "3"]);
  assert.equal(out.filter((c) => c.id === "4").length, 1);
  assert.equal(out[2]!.title, "Card 2 (copy)");
  // the original is gone from the board (moved or archived meanwhile): the copy still shows, at the end
  assert.deepEqual(withCopy([k("1", "a")], k("4", "bV"), "2").map((c) => c.id), ["1", "4"]);
});

test("Copy card in the card dialog opens the copy and toasts '<ref> created'; the board menu stays on the board", () => {
  const cd = ui("card-detail.tsx"), bd = ui("board.tsx");
  const copy = /const copy = async \(\) => \{[\s\S]*?\n {2}\};/.exec(cd)?.[0] ?? "";
  assert.match(copy, /onCopied\(r\.card, k\.id\)/);
  assert.match(copy, /toast\(`\$\{r\.card\.ref\} created`\)/);
  assert.doesNotMatch(copy, /onRestored\(\)/);
  // the board puts the copy after the original and opens it the way it opens any card (?card=<ref>)
  assert.match(bd, /const onCopied = useCallback\(\(k: Card, fromId: string\) => \{ setData\(\(d\) => d && \(\{ \.\.\.d, cards: withCopy\(d\.cards, k, fromId\) \}\)\); openCard\(k\); \}/);
  assert.match(bd, /onCopied=\{\(k, from\) => \{ onCopied\(k, from\); reloadBoard\(\); \}\}/);
  // the board ⋯ menu: once, right after the original, no dialog (prototype qeCopy)
  assert.match(bd, /cards: withCopy\(d\.cards, r\.card, card\.id\) \}\); toast\("Card copied"\)/);
  assert.doesNotMatch(bd, /cards: \[\.\.\.d\.cards, \{ \.\.\.r\.card/);
});

test("toasts show above a modal dialog: the stack lives in the topmost dialog as a manual popover", () => {
  const t = ui("components/toasts.tsx"), d = ui("components/dialogs.tsx");
  assert.match(t, /popover="manual"/);
  assert.match(t, /createPortal\(node, host\)/);
  assert.match(t, /dialog:modal/);
  assert.match(t, /el\.showPopover\(\)/);
  assert.match(d, /d\.showModal\(\);[^\n]*dialogsChanged\(\)/);
  assert.match(d, /d\.close\(\);[^\n]*dialogsChanged\(\)/);
  assert.match(d, /useEffect\(\(\) => dialogsChanged, \[\]\)/);
  // the browser's popover box is gone; the stack keeps its place
  assert.match(ui("styles/base.css"), /\.toasts\{inset:auto;width:auto;height:auto;margin:0;padding:0;border:0;background:none;color:inherit;overflow:visible\}\n\.toasts\{position:fixed;left:50%;bottom:24px/);
});

/* ---------- card ids link ---------- */
const links: RefLinks = { prefixes: new Set(["PAY", "MOB2"]), href: (ref) => `/w/acme/card/${ref}` };
const a = (ref: string, text = ref) => `<a href="/w/acme/card/${ref}" class="cref" data-ref="${text}">${text}</a>`;

test("splitRefs: a known prefix links; unknown, lower-case and part-of-a-word ids stay text", () => {
  assert.deepEqual(splitRefs("check PAY-142 first", links), ["check ", { ref: "PAY-142", href: "/w/acme/card/PAY-142" }, " first"]);
  assert.deepEqual(splitRefs("see ENG-17", links), ["see ENG-17"]);
  assert.deepEqual(splitRefs("pay-142 and Pay-142", links), ["pay-142 and Pay-142"]);
  assert.deepEqual(splitRefs("XPAY-1 PAY-1x PAY-1-2 a_PAY-3 utf-8", links), ["XPAY-1 PAY-1x PAY-1-2 a_PAY-3 utf-8"]);
  assert.deepEqual(splitRefs("MOB2-007", links), [{ ref: "MOB2-007", href: "/w/acme/card/MOB2-7" }]);
  assert.deepEqual(splitRefs("PAY-1", null), ["PAY-1"]);
  assert.deepEqual(splitRefs("PAY-1", { prefixes: new Set(), href: links.href }), ["PAY-1"]);
});

test("splitRefs: punctuation around an id, several ids, and never in code or a web address", () => {
  assert.deepEqual(splitRefs("(PAY-1), PAY-2. PAY-3? \"PAY-4\"", links).filter((p) => typeof p !== "string").map((p) => (p as { ref: string }).ref), ["PAY-1", "PAY-2", "PAY-3", "PAY-4"]);
  assert.deepEqual(splitRefs("PAY-1 then PAY-2", links), [{ ref: "PAY-1", href: "/w/acme/card/PAY-1" }, " then ", { ref: "PAY-2", href: "/w/acme/card/PAY-2" }]);
  assert.deepEqual(splitRefs("run `git log PAY-1` now", links), ["run `git log PAY-1` now"]);
  assert.deepEqual(splitRefs("https://example.test/PAY-1 and www.example.test/PAY-2 and example.test/b/PAY-3", links), ["https://example.test/PAY-1 and www.example.test/PAY-2 and example.test/b/PAY-3"]);
  assert.ok(hasRefs(splitRefs("`x` PAY-9", links)));
  assert.ok(!hasRefs(splitRefs("nothing here", links)));
});

test("Markdown: card ids link in text, not in code spans, fenced code, links or web addresses", () => {
  assert.equal(renderMarkdown("check PAY-142.", links), `<p>check ${a("PAY-142")}.</p>\n`);
  assert.equal(renderMarkdown("check ENG-142", links), "<p>check ENG-142</p>\n");
  assert.equal(renderMarkdown("check pay-142", links), "<p>check pay-142</p>\n");
  assert.equal(renderMarkdown("`PAY-1`", links), "<p><code>PAY-1</code></p>\n");
  assert.equal(renderMarkdown("```\nPAY-1\n```", links), "<pre><code>PAY-1\n</code></pre>\n");
  assert.equal(renderMarkdown("    PAY-1", links), "<pre><code>PAY-1\n</code></pre>\n");
  const url = renderMarkdown("https://example.test/b/PAY-1", links);
  assert.ok(!url.includes("data-ref"), url);
  const md = renderMarkdown("[the PAY-1 card](https://example.test/x)", links);
  assert.ok(!md.includes("data-ref") && md.includes('target="_blank"'), md);
  // several, in emphasis and lists; external links still open in a new tab, a card link doesn't
  const many = renderMarkdown("**PAY-1** and PAY-2\n\n- MOB2-3", links);
  assert.ok(many.includes(`<strong>${a("PAY-1")}</strong> and ${a("PAY-2")}`), many);
  assert.ok(many.includes(`<li>${a("MOB2-3")}</li>`), many);
  assert.ok(!many.includes("_blank"));
  // without the workspace's boards nothing changes
  assert.equal(renderMarkdown("check PAY-142"), "<p>check PAY-142</p>\n");
  // a Recommendation block, decision option values (inline) and mentions keep working
  assert.ok(renderMarkdown("Recommendation: ship PAY-7", links).includes(a("PAY-7")));
  assert.equal(renderInline("see PAY-8", links), `see ${a("PAY-8")}`);
  assert.equal(markMentions(renderMarkdown("@Ana see PAY-9", links)), `<p><span class="men">@Ana</span> see ${a("PAY-9")}</p>\n`);
  // the text is escaped, the address is built from the id alone
  assert.equal(renderMarkdown("<b>PAY-1</b>", links), `<p>&lt;b&gt;${a("PAY-1")}&lt;/b&gt;</p>\n`);
});

test("every place that shows user or agent text links card ids through the one helper", () => {
  const links = ui("links.tsx"), cd = ui("card-detail.tsx"), dec = ui("decisions.tsx");
  // comments, chat and decision discussion (MarkdownText)
  assert.match(links, /renderMarkdown\(text, refs\)/);
  assert.match(links, /useBoards\(\)/);
  assert.match(links, /href: cardHref/);
  // descriptions (and their preview), checklist items
  assert.match(cd, /renderMarkdown\(card\.description, refs\)/);
  assert.match(cd, /renderMarkdown\(v, refs\)/);
  assert.match(cd, /<RefText text=\{i\.text\} refs=\{refs\} \/>/);
  // decision text, blocks and option values
  assert.match(dec, /renderInline\(src, refs\) : renderMarkdown\(src, refs\)/);
  // ui/ never calls the API itself
  for (const f of ["lib/card-refs.ts", "lib/card-copy.ts"]) assert.doesNotMatch(ui(f), /fetch\(|integration\/api/);
});
