// SPDX-License-Identifier: FSL-1.1-MIT
// 1.19.1: Terms §6 describes Free and Pro as built in 1.19.0 (SPEC §6b), on the page and in the draft source,
// still without a liability cap, governing law, courts or address. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { LAST_UPDATED, LEGAL } from "../src/web/ui/lib/legal.ts";

const plans = LEGAL.terms.sections.find((s) => s.title === "Plans and billing");
const words = (plans?.body ?? []).map((b) => (b.k === "p" ? b.t : "")).join(" ");
const md = fs.readFileSync(new URL("../design/legal/terms.md", import.meta.url), "utf8");

test("legal 1.19.1: §6 Plans and billing states the plans as built", () => {
  assert.ok(plans, "section 6 is Plans and billing");
  assert.equal(LEGAL.terms.sections.indexOf(plans), 5);
  for (const s of [
    "every feature, unlimited people and agents, 3 editable boards per workspace, and files up to 10 MB each",
    "$10 per person a month or $100 per person a year",
    "billed per seat through Stripe", "the owner, admins and members each count as a seat; guests and agents are free",
    "Tax is added where it applies", "each change is prorated",
    "cancel any time in the billing portal", "Pro lasts to the end of the period you paid for", "boards beyond 3 become read-only, and nothing is deleted",
    "We don’t refund partial periods unless the law requires it",
    "with billing off, none of this applies",
  ]) assert.ok(words.includes(s), s);
  for (const gone of ["free while billing is off", "If paid plans start", "total liability", "governed by", "courts", "registered address"]) {
    assert.ok(!JSON.stringify(LEGAL.terms).includes(gone), gone);
  }
  const changes = LEGAL.terms.sections.find((s) => s.title === "Changes to these terms")!.body[0]!;
  assert.ok(changes.k === "p" && changes.t.includes("we email workspace owners at least 30 days before"));
  assert.equal(LAST_UPDATED, "December 17, 2026");
});

test("legal 1.19.1: design/legal/terms.md carries the same §6, paragraph for paragraph", () => {
  assert.match(md, /## 6\. Plans and billing\n/);
  for (const b of plans!.body) assert.ok(b.k === "p" && md.includes(b.t), b.k === "p" ? b.t : b.k);
  assert.ok(!md.includes("Free service and future plans"));
  assert.ok(md.includes("Last updated December 20, 2026")); // 1.21.8: sign-up open (§1)
});
