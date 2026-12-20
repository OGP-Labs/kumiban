// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.4: Decisions, chat and hand-off parity with the prototype (screens/decisions.js, chat.js), read as source text,
// and the read-only board rule on the answer path (the DB test is release-1-22-4-decisions-readonly.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const dec = read("src/web/ui/decisions.tsx");
const decCss = read("src/web/ui/decisions.css");
const chat = read("src/web/ui/chat.tsx");
const hand = read("src/web/ui/hand-off.css");
const fn = (src: string, name: string) => { const i = src.indexOf(`function ${name}(`); assert.ok(i >= 0, name); const j = src.indexOf("\nfunction ", i + 1); return src.slice(i, j < 0 ? undefined : j); };

test("server: a read-only board takes no answer, and can.answer says so", () => {
  const ans = read("src/server/decision-answer.ts");
  assert.match(ans, /await assertWritable\(d, a\.board\)/);
  assert.match(ans, /Pick<DecisionAccess, "dec" \| "card" \| "user" \| "board">/);
  const routes = read("src/server/routes/decisions.ts");
  assert.match(routes, /const readOnly = await boardReadOnly\(d, a\.board\)/);
  assert.match(routes, /can: \{ answer: [^,]*dec\.toId === a\.user\.id && !readOnly,/);
});

test("card dialog: a read-only board drops the option buttons, Choose, the expand and Show more; Discuss stays", () => {
  assert.match(dec, /export function CardDecisions\(\{ cardId, me, ro = false \}/);
  assert.match(dec, /className="pinx" aria-expanded=\{on\} disabled=\{ro\}/);
  assert.match(dec, /open\.length > 3 && !ro && <button type="button" className="lnk pinmore"/);
  const pin = fn(dec, "PinBody");
  assert.match(pin, /const can = !ro && d\.can\.answer && d\.options\.length > 0;/);
  assert.match(pin, /\(ro \? mine : d\.can\.answer\) && <div className="row pinacts">/);
});

test("decision detail: Options, then Links, then the no-options hint, then Discussion", () => {
  const det = fn(dec, "DecisionDetailView");
  const a = det.indexOf("<Answer "), l = det.indexOf('aria-labelledby="dd-links"'), h = det.indexOf('className="t1 muted noopt"'), d = det.indexOf("<Discussion ");
  assert.ok(a > 0 && a < l && l < h && h < d, `${a} ${l} ${h} ${d}`);
  assert.match(det, /<span className="t1 muted">from \{d\.from\.name\}<\/span>/);
  // Hand to another agent only while the question is open
  assert.ok(det.includes('{d.from.type === "agent" && open && <button type="button" role="menuitem" className="mi" onClick={() => { setMenu(false); setHanding(true); }}>Hand to another agent</button>}'));
});

test("options: \"A · Label\" all bold, the whole row picks, radios stay (disabled), Something else is the .oth block", () => {
  const ans = fn(dec, "Answer");
  assert.match(ans, /<b>\{o\.key\} · \{o\.label\}<\/b>/);
  assert.match(ans, /onClick=\{can \? \(\) => setPick\(o\.key\) : undefined\}/);
  assert.match(ans, /checked=\{chosen === o\.key\} disabled=\{!can\}/);
  assert.match(ans, /className=\{`oth\$\{pick === "other" \|\| other \? " on" : ""\}`\}/);
  assert.doesNotMatch(ans, /colSpan/);
  assert.match(decCss, /\.oth\{padding:12px 18px;border-top:1px solid var\(--line\);display:flex;flex-direction:column;gap:8px\}/);
  assert.match(decCss, /\.oth form\{margin-left:26px\}/);
});

test("blocks: table and code are figures with a bold figcaption; table cells render inline markdown", () => {
  const b = fn(dec, "Blocks");
  assert.match(b, /case "table": return <figure key=\{i\} className="blk blk-fig">\{str\(b\.title\) && <figcaption><b>/);
  assert.match(b, /<td key=\{k\}><Md inline src=\{str\(c\)\} \/><\/td>/);
  assert.match(b, /case "code": return <figure key=\{i\} className="blk blk-fig">/);
  assert.doesNotMatch(b, /<h4>\{str\(b\.title\)\}\{str\(b\.lang\)/);
  assert.match(decCss, /\.blk-fig figcaption b\{color:var\(--ink\);font-weight:600\}/);
});

test("list: an empty list or search is the centred .estate; the header crumb is the bordered pill", () => {
  assert.equal((dec.match(/<li className="estate" style=\{\{ padding: "32px 16px" \}\}><span className="eico">/g) ?? []).length, 2);
  assert.doesNotMatch(dec, /className="dempty"/);
  assert.match(decCss, /\.ddbrd\{flex:none;padding:3px 8px;border:1px solid var\(--line\);border-radius:var\(--r-chip,6px\);background:var\(--panel\);max-width:220px;/);
  assert.match(decCss, /\.dvb\{display:grid;grid-template-columns:260px 1fr;min-height:340px;border-top:1px solid var\(--line\)\}/);
  assert.match(decCss, /\.dvl\{[^}]*overflow-y:auto;max-height:60vh\}/);
});

test("chat: the To picker's footer, the staged board chip says Board, a staged picture shows itself, no 'sees' line for a staged item", () => {
  assert.match(chat, /footer=\{`Sessions on boards \$\{a\.name\} can see\. A message to a session that has ended goes to the next session on that board\.`\}/);
  assert.match(chat, /<span className="ell">\{r\.type === "board" \? "Board" : r\.label\}<\/span><button type="button" className="addc"/);
  assert.match(chat, /f\.att\?\.previewUrl \? <img className="stthumb"/);
  assert.match(chat, /viewing && !\(ctx && refs\.some\(\(r\) => r\.type === ctx\.type && r\.id === ctx\.id\)\)/);
});

test("hand-off and pass rows: the pick is the ink border only, the radio is kept but unseen", () => {
  assert.match(hand, /\.handrow input\[type=radio\]\{position:absolute;opacity:0;/);
  assert.match(hand, /\.handrow:has\(input:checked\)\{border-color:var\(--ink\);box-shadow:inset 0 0 0 1px var\(--ink\)\}/);
});
