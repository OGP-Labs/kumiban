// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.4: board, Home, search and onboarding match the prototype: the card face's Idle and Working badges sit where
// the prototype puts them and the status line sits inside the badges, the board header, board menu and list menu
// follow the prototype's order and icons, the filter keyword is a plain field, private boards say so in Recent, and
// onboarding uses the prototype's words. Source-text checks: no DOM, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const board = src("src/web/ui/board.tsx");

test("card face: Idle first after the pull request chip, Working after the decision chip, status line inside the badges", () => {
  const face = board.slice(board.indexOf('<div className="badges">'), board.indexOf("</article>", board.indexOf('<div className="badges">')));
  const at = (s: string) => { const i = face.indexOf(s); assert.ok(i >= 0, `${s} missing`); return i; };
  assert.ok(at("<PrChip") < at("<WorkingBadge cardId={card.id} idle />"));
  assert.ok(at("<WorkingBadge cardId={card.id} idle />") < at('card.priority !== "none"'));
  assert.ok(at("<DecBadge") < at("<WorkingBadge cardId={card.id} />"));
  assert.ok(at("<CardPeople") < at("<StatusLine"));
  assert.ok(at("<StatusLine") < face.indexOf("</div>", at("<StatusLine")), "the status line closes inside .badges");
  // each badge renders only its own state
  assert.match(board, /if \(idle !== !on\.length\) return null;/);
});

test("board header: the Archived chip comes after the muted bell", () => {
  assert.ok(board.indexOf('className="bmute"') < board.indexOf('>Archived</span>}'));
});

test("board menu and list menu use the prototype's inline icons and dividers", () => {
  assert.match(board, /<Sv d=\{SV_FLOW\} \/>Agent workflow/);
  assert.match(board, /<Sv d=\{SV_LEFT\} \/>Move list left/);
  assert.match(board, /SV_FLOW = "M4 6h6M4 12h10M4 18h6M14 6l3 3-3 3"/);
  assert.match(board, /SV_LEFT = "M19 12H5M11 6l-6 6 6 6"/);
  // no divider before the sorts; one between WIP limit and the archive items
  assert.doesNotMatch(board, /<div className="sep" \/>\s*<button[^>]*sort\("due"\)/);
  assert.match(board, /WIP limit<WipInput[^\n]*<\/label>\s*<div className="sep" \/>/);
});

test("filter: the keyword is a plain text field (no WebKit clear button)", () => {
  assert.match(board, /<input className="in sm" placeholder="Keyword"/);
  assert.doesNotMatch(board, /type="search" placeholder="Keyword"/);
});

test("filter ticks look like the prototype's accent checkboxes; the Working badge text is --work", () => {
  const css = src("src/web/ui/board.css");
  assert.match(css, /\.fchk\.on\{background:var\(--acc\);border-color:var\(--acc\);color:var\(--on-fill\)\}/);
  assert.match(css, /\.badge2\.b-work\{color:var\(--work\)/);
});

test("Agent workflow and Linked repository use the prototype's classes and words", () => {
  const bs = src("src/web/ui/board-settings.tsx");
  assert.match(bs, /<b className="t2">Move cards as agents work<\/b>/);
  assert.match(bs, /<legend className="t2"><b>Unpicked decisions<\/b><\/legend>/);
  assert.match(bs, /Other people’s agents may adopt them/);
  assert.match(bs, /Agent sessions running in this repository show on <b>\{board\.name\}<\/b>, and their questions land here\./);
});

test("New board: bordered Cancel, t2 template names, 14 px arrows to move a list", () => {
  const b = src("src/web/ui/boards.tsx"), f = src("src/web/ui/board-fields.tsx");
  assert.match(b, /<button type="button" className="btn" onClick=\{onClose\}>Cancel<\/button>/);
  assert.match(b, /<b className="t2">\{TEMPLATES\[k\]\.name\}<\/b>/);
  assert.match(f, /<Arrow d="M12 19V5M6 11l6-6 6 6" \/>/);
  assert.match(f, /<Arrow d="M12 5v14M6 13l6 6 6-6" \/>/);
});

test("Share: the Invited chip says guests aren't billed until they join", () => {
  assert.match(src("src/web/ui/board-share.tsx"), /title="Hasn't joined yet\. Not billed until they do\."/);
});

test("Home: 15 px plus on New board and the -6 px Archived boards wrapper", () => {
  const h = src("src/web/ui/home.tsx");
  assert.match(h, /<Icon n="plus" size=\{15\} \/>New board/);
  assert.match(h, /<div className="harchw">/);
  assert.match(src("src/web/ui/shell.css"), /\.harchw\{margin-top:calc\(-1 \* var\(--s-xs\)\)\}/);
});

test("search: a private board's line reads Board · Private in Recent too", () => {
  const s = src("src/server/routes/search.ts");
  assert.match(s, /boardHint = \(b: \{ visibility: string \}\): string => \(b\.visibility === "private" \? "Board · Private" : "Board"\)/);
  assert.match(s, /hint: boardHint\(b\)/);
  assert.doesNotMatch(s, /hint: "Board"/);
});

test("onboarding: the prototype's error and toast words, You're all set at the end", () => {
  const o = src("src/web/ui/onboarding.tsx");
  assert.match(o, /"Enter a name for the workspace\."/);
  assert.match(o, /`“\$\{e\}” isn't a valid email\.`/);
  assert.match(o, /toast\(`Invited \$\{sent\} \$\{sent > 1 \? "people" : "person"\}`\)/);
  assert.equal((o.match(/toast\("You're all set"\)/g) ?? []).length, 2, "Done and the last Skip for now");
  assert.match(o, /style=\{\{ marginTop: 4 \}\} disabled=\{f\.busy\}>Send invites/);
});
