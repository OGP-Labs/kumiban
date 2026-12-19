// SPDX-License-Identifier: FSL-1.1-MIT
// 1.17.4: /privacy and /terms with every gap filled: the providers kumiban.com uses, no liability cap or governing law,
// the contact email from CONTACT_EMAIL at runtime, and no "Draft for review" note. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { LAST_UPDATED, LEGAL, SUBPROCESSORS, placeholdersIn } from "../src/web/ui/lib/legal.ts";
import type { LegalPage } from "../src/web/ui/lib/legal.ts";

const text = (p: LegalPage) => JSON.stringify(p.sections) + JSON.stringify(SUBPROCESSORS);
const all = text(LEGAL.privacy) + text(LEGAL.terms);
const read = (f: string) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("legal 1.17.4: no placeholder on either page, for any retention periods, so the draft note is gone", () => {
  for (const keep of [undefined, { chatKeepDays: 30, activityKeepDays: 90 }]) {
    assert.deepEqual([...placeholdersIn(LEGAL.privacy, keep), ...placeholdersIn(LEGAL.terms, keep)], []);
  }
  assert.equal(LAST_UPDATED, "December 17, 2026"); // 1.19.0: Stripe added
  const page = read("src/web/ui/legal.tsx");
  assert.match(page, /placeholdersIn\(d, keep\)\.length > 0 && <div className="lgph"><b>Draft for review\.<\/b>/, "the note shows only while a placeholder is left");
  assert.ok(!page.includes("[Backup period]"), "no hard-coded backups row");
  for (const f of ["design/legal/privacy.md", "design/legal/terms.md"]) assert.doesNotMatch(read(f), /\[[^\]]+\]/, f);
});

test("legal 1.17.4: the providers kumiban.com uses, and none it doesn't", () => {
  assert.deepEqual(SUBPROCESSORS.map(([name, , where]) => [name, where]), [
    ["Railway", "USA"], ["Supabase", "USA"], ["Resend", "USA"], ["Cloudflare", "Global"], ["Stripe (only for workspaces that pay)", "USA"],
    ["Slack (only if a workspace connects it)", "—"], ["GitHub (only if a workspace connects it)", "—"], ["Trello (only if a workspace connects it)", "—"],
  ]);
  for (const off of ["Google", "Sentry", "Inngest", "Web Analytics"]) assert.ok(!all.includes(off), off);
});

test("legal 1.17.4: no liability cap, governing law, courts or address; company named plainly", () => {
  const liability = LEGAL.terms.sections.find((s) => s.title === "Disclaimers and liability")!.body[0]!;
  assert.ok(liability.k === "p");
  assert.equal(liability.t, "Kumiban is provided “as is”. We work to keep it running and your data safe, but we don’t promise it will always be available or error-free. To the extent the law allows, we aren’t liable for indirect losses. Nothing limits liability that can’t be limited by law.");
  for (const gone of ["total liability", "governed by", "courts", "registered address", "PTE. LTD."]) assert.ok(!all.includes(gone), gone);
  assert.ok(all.includes("OGP Labs Pte. Ltd."));
});

test("legal 1.17.4: sign-up open (1.21.8), contract age, cookies, encrypted secrets, 30 days", () => {
  assert.ok(all.includes("Anyone can create an account on kumiban.com, or join a workspace by invitation. When you create an account or accept an invitation and use Kumiban,") && !all.includes("by invitation for now") && !all.includes("By creating an account"));
  assert.ok(all.includes("old enough to enter a binding contract where you live") && !all.includes("at least 16"));
  assert.ok(!all.includes("The only cookie") && all.includes("cookie that keeps you signed in") && all.includes("while you connect a service") && all.includes("Cloudflare, which sits in front of the site, may set its own cookies"));
  assert.ok(all.includes("All of these are stored encrypted.") && all.includes("our database host encrypts data at rest") && all.includes("(AES-256-GCM)"));
  assert.ok(all.includes("update this page 30 days before") && all.includes("workspace owners at least 30 days before"));
});

test("legal 1.17.4: the contact email comes from CONTACT_EMAIL at runtime, never from the repo", () => {
  assert.doesNotMatch(all, /@/, "no address in the legal text");
  for (const s of [LEGAL.privacy, LEGAL.terms]) {
    const c = s.sections.at(-1)!.body[0]!;
    assert.ok(c.k === "contact" && !c.rows.some(([l]) => l === "Email"), "the Email row is added by the page");
  }
  assert.match(read("src/web/ui/legal.tsx"), /case "contact": return <div key=\{j\} className="tgrid">\{contactEmail \? <><span className="muted">Email<\/span><span><a href=\{`mailto:\$\{contactEmail\}`\}>\{contactEmail\}<\/a>/);
  assert.match(read("src/web/integration/app.tsx"), /<Legal kind="privacy"[^>]*contactEmail=\{config\.contactEmail \?\? ""\}/);
});
