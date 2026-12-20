// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.4: card dialog and Activity drawer parity with the prototype (screens/card-detail.js, screens/board.js,
// components/files.js). Source-text checks, plus fmtSize evaluated from its own source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const css = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "");

test("1.22.4: file sizes are decimal, as the prototype's fsize (at least 1 KB; MB and GB with one decimal, no .0)", () => {
  const src = read("src/web/ui/card-detail.tsx");
  const m = /export const fmtSize = \(n: number\) => (\(.*\));\n/.exec(src);
  assert.ok(m, "fmtSize is a one-line arrow");
  const fmtSize = new Function("n", `return ${m![1]};`) as (n: number) => string;
  assert.equal(fmtSize(12), "1 KB");
  assert.equal(fmtSize(1500), "2 KB");
  assert.equal(fmtSize(999_499), "999 KB");
  assert.equal(fmtSize(1_000_000), "1 MB");
  assert.equal(fmtSize(2_450_000), "2.5 MB");
  assert.equal(fmtSize(3_000_000_000), "3 GB");
  assert.equal(fmtSize(1_250_000_000), "1.3 GB");
});

test("1.22.4: Being worked on by: Message and Release are .ctxlink; the other cards it holds are links", () => {
  const tsx = read("src/web/ui/agents.tsx");
  const w = tsx.slice(tsx.indexOf("export function CardWorking("), tsx.indexOf("export function CardAgentsField("));
  assert.doesNotMatch(w, /linkbtn/);
  assert.match(w, /className="ctxlink" onClick=\{\(\) => chat\.show\(h\.agentId, undefined, h\.sessionId\)\}>Message</);
  assert.match(w, /className="ctxlink" disabled=\{busy\} title="Free this card[^"]*" onClick=\{\(\) => setAsk\(true\)\}>Release</);
  assert.match(w, /also \{h\.also\.map\(\(r, i\) => <Fragment key=\{r\}>\{i > 0 && " · "\}<Link className="mono" to=\{cardHref\(r\)\}>/);
  // a hold with no session: the .wkline with the s22 avatar and a ctxlink Chat (prototype cardModal)
  assert.match(w, /className=\{`wkline\$\{on \? "" : " relline"\}`\}>\{on \? <span className="wkav">\{pic\}<\/span> : pic\}/);
  assert.match(w, /<button type="button" className="ctxlink" onClick=\{\(\) => chat\.show\(w\.id\)\}>Chat<\/button>/);
  assert.match(read("prototype/screens/card-detail.js"), /<div class="wkline">\$\{av\(A\(a\.id\),'s22 wk'\)\}/);
});

test("1.22.4: the card's Agents field is a .field, hidden when there is nothing to show and nothing to add", () => {
  const tsx = read("src/web/ui/agents.tsx");
  const f = tsx.slice(tsx.indexOf("export function CardAgentsField("), tsx.indexOf("export type { CardAgentsData }"));
  assert.match(f, /if \(d && !agentsOn\.length && !edit\) return null;/);
  assert.match(f, /<div className="field"><span>Agents<\/span>/);
  assert.doesNotMatch(f, /No agents<\/span>/);
  assert.match(f, /className="chipbtn addag"/);
  assert.match(f, /<AgentAv a=\{a\} size=\{22\} \/>/);
  assert.match(f, /<div className="lbl">Can see \{board\}<\/div>/);
  assert.doesNotMatch(f, /className="mh"/);
  // the read-only card rule hides an empty .field and keeps one with agent chips
  assert.match(css("src/web/ui/card-detail.css"), /\.cardro \.field:not\(:has\([^)]*\.agchip2/);
});

test("1.22.4: comment and activity avatars are 30 px in the card, 22 px in the Activity drawer", () => {
  const tsx = read("src/web/ui/card-detail.tsx");
  assert.equal((tsx.match(/<Who [^>]*size=\{30\} \/>/g) ?? []).length, 2);
  const act = read("src/web/ui/activity.tsx");
  assert.match(act, /<Who people=\{people\} id=\{r\.actorId\} type=\{r\.agent \? "agent" : "user"\} agents=\{agents\} size=\{22\} unknownIcon \/>/);
  // the actor's name is plain text, and the retention line shows on an empty drawer too
  assert.doesNotMatch(act, /<b>\{nameOf\(/);
  assert.match(act, /\{data && <p className="gone">\{activityGoneLine\(keepDays\)\}<\/p>\}/);
});

test("1.22.4: editing a comment is a plain box with Save and Cancel; read-only keeps (edited); the hint shows on phones", () => {
  const tsx = read("src/web/ui/card-detail.tsx");
  assert.match(tsx, /\{edit \? <CommentEdit initial=\{c\.body\} onSave=\{save\} onCancel=\{\(\) => setEdit\(false\)\} \/>/);
  const ce = tsx.slice(tsx.indexOf("function CommentEdit("), tsx.indexOf("function Composer("));
  assert.match(ce, /<textarea className="in" name="t" rows=\{3\} maxLength=\{10000\} aria-label="Edit comment"/);
  assert.match(ce, />Save<\/button><button type="button" className="btn sm ghost" onClick=\{onCancel\}>Cancel</);
  assert.match(tsx, /\{!edit && ro && c\.editedAt && <div className="meta2 row cacts"><span className="meta2" title="Edited">\(edited\)<\/span><\/div>\}/);
  assert.match(tsx, /<span className="hint">⌘Enter · @mention a person or agent<\/span>/);
});

test("1.22.4: card CSS: drawer shadow, empty description hover, drag ghost, item hover, file viewer, full screen at 760 px", () => {
  const c = css("src/web/ui/card-detail.css");
  assert.match(c, /\.drawer\{[^}]*box-shadow:var\(--sh-drawer\)/);
  assert.match(c, /\.descempty:hover\{background:var\(--line\)\}/);
  assert.match(c, /\.ci\.dragghost\{[^}]*box-shadow:var\(--sh-drag-sm\)/);
  assert.match(c, /\.itxt:hover\{background:var\(--hov\)\}/);
  assert.match(c, /\.vfile\{[^}]*text-align:center;max-width:360px\}/);
  assert.match(c, /\.vfile>b\{font-size:15px;word-break:break-word\}/);
  assert.doesNotMatch(c, /max-width:899px/);
  assert.match(c, /@media \(max-width:760px\)\{\s*dialog\.dlg\.carddlg\{width:100vw;height:100dvh/);
  // the Labels "+" chip rule no longer reaches board settings' New label form (form.row.lbladd)
  assert.doesNotMatch(c, /(^|[},\s])\.lbladd\{/);
  assert.match(c, /\.chipbtn\.lbladd\{height:32px;width:32px/);
  for (const t of ["--sh-drawer", "--sh-drag-sm"]) assert.match(read("design/tokens.css"), new RegExp(`${t}:`));
});
