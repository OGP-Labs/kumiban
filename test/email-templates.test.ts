// SPDX-License-Identifier: FSL-1.1-MIT
// design/emails/ is the single source of every email (§11d, SPEC §7): each email renders from _layout.html + its body file
// with every slot filled, every value the code passes is used, user text is escaped, EMAIL_TEMPLATES_DIR replaces files
// one by one, and the output matches the stored snapshot (test/__snapshots__/emails; UPDATE_SNAPSHOTS=1 rewrites them).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { clearTemplateCache, esc, render, setTemplatesDir, templateKeys, testMode } from "../src/server/email/render.ts";
import { passwordChangedEmail, welcomeEmail } from "../src/server/email/account.ts";
import { EVIL, emailSamples } from "./email-samples.ts";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const DESIGN = path.join(HERE, "../design/emails"), SNAP = path.join(HERE, "__snapshots__/emails");
const app = "https://kb.example.test";

function renderAll() {
  const calls: { name: string; values: Record<string, unknown> }[] = [];
  testMode(true, (name, values) => { calls.push({ name, values }); });
  try {
    const samples = emailSamples();
    assert.equal(calls.length, samples.length, "one render per email");
    return samples.map(([key, email], i) => ({ key, email, ...(calls[i] as { name: string; values: Record<string, unknown> }) }));
  } finally { testMode(false); }
}
// the names a value object hands to the templates, including the fields of repeated items
const keysOf = (v: Record<string, unknown>): string[] => Object.entries(v).flatMap(([k, x]) => [k, ...(Array.isArray(x) ? x.flatMap((i) => (i && typeof i === "object" ? keysOf(i as Record<string, unknown>) : [])) : [])]);

// compare with the stored snapshot; write it only when UPDATE_SNAPSHOTS=1
function snapshot(file: string, actual: string) {
  const p = path.join(SNAP, file);
  if (process.env.UPDATE_SNAPSHOTS === "1") { fs.mkdirSync(SNAP, { recursive: true }); fs.writeFileSync(p, actual); return; }
  assert.ok(fs.existsSync(p), `missing snapshot ${file} (run with UPDATE_SNAPSHOTS=1)`);
  assert.equal(actual, fs.readFileSync(p, "utf8"), `snapshot ${file}`);
}

test("every email renders from design/emails: slots filled, every value used, user text escaped", () => {
  const all = renderAll();
  const bodies = fs.readdirSync(DESIGN).filter((f) => f.endsWith(".html") && !f.startsWith("_")).map((f) => f.slice(0, -5)).sort();
  assert.deepEqual([...new Set(all.map((x) => x.name))].sort(), bodies, "every body file is rendered by some email, and every email has a body file");
  for (const { key, email, name, values } of all) {
    for (const part of [email.subject, email.html, email.text]) {
      assert.ok(!part.includes("{{"), `${key}: a slot left unfilled`);
      assert.ok(!/%[A-Z_]+%/.test(part), `${key}: an old placeholder`);
    }
    const known = templateKeys(name);
    for (const k of keysOf(values)) assert.ok(known.has(k), `${key}: "${k}" is passed but no template uses it`);
    assert.ok(!email.html.includes(EVIL), `${key}: unescaped user text`);
    if (JSON.stringify(values).includes(EVIL)) assert.ok(email.html.includes(esc(EVIL)), `${key}: user text missing`);
    assert.ok(email.html.includes(">kb.example.test</a>") && email.text.endsWith(`Kumiban · ${app}\n`), `${key}: layout footer`);
    if (values.unsubscribeUrl) assert.deepEqual(email.headers, { "List-Unsubscribe": `<${String(values.unsubscribeUrl)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }, key);
    else assert.equal(email.headers, undefined, key);
  }
});

test("each email matches its stored snapshot", () => {
  for (const { key, email } of renderAll()) {
    snapshot(`${key}.html`, email.html);
    snapshot(`${key}.txt`, `Subject: ${email.subject}\n\n${email.text}`);
  }
});

test("conditional blocks, repeats and generated plain text", () => {
  const byKey = new Map(renderAll().map((x) => [x.key, x.email]));
  const get = (k: string) => { const e = byKey.get(k); assert.ok(e, k); return e; };
  // billing lines only with billing on
  assert.doesNotMatch(get("role-changed-admin").text, /billing/i);
  assert.match(get("role-changed-admin-billing").text, /- You can see billing and change the plan\./);
  // guest variant: one line per thing that happened
  assert.match(get("role-changed-guest-1").text, /your agent there was removed and its open questions withdrawn\.\n- The open question waiting on you there now goes to the workspace owner\./);
  assert.doesNotMatch(get("role-changed-guest-none").html, /•/);
  // repeats: up to 3 quotes per item, then "and N more"; up to 5 mentions, then "and N more"
  assert.equal((get("comments-grouped-many").html.match(/class="b-soft bd-line"/g) ?? []).length, 1 + 3 + 3 + 1);
  assert.match(get("comments-grouped-many").text, /And 2 more comments on this decision\./);
  assert.match(get("mentions-grouped-same").text, /x7[\s\S]*x3\n\nAnd 2 more\./);
  // generated text: headings, paragraphs, lists, key-value rows, quotes and buttons as "Label: URL"
  assert.equal(get("import-stopped-first").text, [
    "Import stopped", "Your Trello import stopped", "",
    "The import stopped partway through. Payments v2 was imported. Marketing site and Hiring weren’t, and nothing from them was left half-done.", "",
    "Imported: Payments v2 · 88 cards", "Not imported: Marketing site, Hiring", "",
    `Try the rest again: ${app}/app/import?retry=imp7`, `Open Payments v2: ${app}/app/boards/b1`, "",
    "Trying again brings only the boards that didn’t come over.", "", `Kumiban · ${app}`, "",
  ].join("\n"));
  // a part's own .txt: the reminder's numbered list
  assert.match(get("reminder-hourly").text, /1\. Refund to card or store credit\?\n {3}Claude Code · Lena · Payments · waiting 2 h\n {3}https:\/\/kb\.example\.test\/decision\/1\n2\. Ship behind a <flag>\?/);
  assert.match(get("reminder-hourly").html, /border-bottom:0" class="bd-line"><a href="https:\/\/kb\.example\.test\/decision\/2"/);
});

test("EMAIL_TEMPLATES_DIR replaces single files; the rest falls back to design/emails", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kumiban-emails-"));
  try {
    fs.writeFileSync(path.join(dir, "welcome.html"), '---\nsubject: "Hello {{firstName}}"\npreheader: "Ours"\n---\n<h1>Our own welcome, {{firstName}}</h1>\n{{> button label="Start" url="{{app}}/app"}}\n');
    fs.mkdirSync(path.join(dir, "_parts"));
    fs.writeFileSync(path.join(dir, "_parts", "button.txt"), "→ {{label}} ({{url}})\n");
    setTemplatesDir(dir);
    const w = welcomeEmail(app, "a@example.test", EVIL);
    assert.equal(w.subject, "Hello <b>Eve</b>", "the first name; the subject is plain text");
    assert.match(w.html, /<h1 class="c-ink" style="[^"]*">Our own welcome, &lt;b&gt;Eve&lt;\/b&gt;<\/h1>/, "our layout's element styles still apply");
    assert.match(w.html, /class="c-acc_ink"[^>]*>Start<\/a>/, "the bundled button part");
    assert.match(w.text, /→ Start \(https:\/\/kb\.example\.test\/app\)/, "the replaced button text");
    assert.equal(passwordChangedEmail(app, "a@example.test", new Date("2026-12-09T10:00:00Z")).subject, "Your Kumiban password was changed", "a file not in the folder falls back");
  } finally {
    setTemplatesDir("");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the renderer: escaping, sections, repeats, part arguments, standalone lines, strict values", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kumiban-emails-"));
  try {
    fs.writeFileSync(path.join(dir, "t.html"), '---\nsubject: "{{#n}}{{n}} items{{/n}}{{^n}}Nothing{{/n}} for {{who}}"\n---\n<p>{{who}}</p>\n<ul>\n{{#items}}<li>{{name}}</li>{{/items}}\n</ul>\n{{> button label="Open {{who}}" url=url}}\n');
    fs.writeFileSync(path.join(dir, "t.txt"), "Hi {{who}}\n{{#items}}\n* {{name}}\n{{/items}}\nend\n");
    setTemplatesDir(dir);
    const r = render("t", app, { who: "<i>A&B</i>", n: 2, items: [{ name: "x<y" }, { name: "z" }], url: `${app}/?a=1&b=2` });
    assert.equal(r.subject, "2 items for <i>A&B</i>", "the subject is plain text");
    assert.match(r.html, />&lt;i&gt;A&amp;B&lt;\/i&gt;<\/p>/);
    assert.match(r.html, />x&lt;y<\/td><\/tr>/);
    assert.match(r.html, /href="https:\/\/kb\.example\.test\/\?a=1&amp;b=2"[^>]*>Open &lt;i&gt;A&amp;B&lt;\/i&gt;<\/a>/, "a part argument with a slot is escaped once");
    assert.equal(r.text, `Hi <i>A&B</i>\n* x<y\n* z\nend\n\nKumiban · ${app}\n`, "section lines alone on a line leave no blank line");
    assert.equal(render("t", app, { who: "B", n: 0, items: [], url: "u" }).subject, "Nothing for B");
    testMode(true);
    assert.throws(() => render("t", app, { who: "B", n: 0, items: [] }), /no value for \{\{url\}\}/);
  } finally {
    testMode(false);
    setTemplatesDir("");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("minimal email content: no titles, card or board names, quotes, answers or repositories", () => {
  const SECRET = /Refund|store|Secret|secret|copy|Payments|Mobile|Card, matches|acme|PR is up|migrations|API|northwind|Backlog|linked|Exponential|brand colours/;
  const mins = renderAll().filter((x) => x.key.endsWith("-minimal"));
  assert.equal(mins.length, 16, "a minimal sample for each notification email");
  for (const { key, email } of mins) {
    for (const part of [email.subject, email.html, email.text]) assert.ok(!SECRET.test(part.replace(/kb\.example\.test[^\s"<]*/g, "")), `${key}: content leaked: ${(SECRET.exec(part) ?? [""])[0]}`);
    assert.ok(email.text.includes("keeps email notifications short"), `${key}: says why it's short`);
  }
});

