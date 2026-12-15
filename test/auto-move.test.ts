// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: pure checks, no database: card ids named in pull request text, which pull_request actions count,
// and the X-Hub-Signature-256 check.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { cardRefsIn } from "../src/shared/card-links.ts";
import { namesCount, prAction, verifyGitHubSignature } from "../src/server/github-webhook.ts";
import { WORKFLOW_OFF } from "../src/shared/workflow.ts";

test("cardRefsIn: upper-case PREFIX-number ids, each once; prose like utf-8 or sha-256 doesn't count", () => {
  assert.deepEqual(cardRefsIn("ENG-17 and ENG-18: refunds (PAY-0142), [ENG-19]; ENG-17 again").map((r) => r.ref), ["ENG-17", "ENG-18", "PAY-142", "ENG-19"]);
  assert.deepEqual(cardRefsIn("utf-8, sha-256, x-1, Kb-3, ABCDEF-1, ENG-12a, my-ENG-4, ENG_5-6").map((r) => r.ref), []);
  assert.deepEqual(cardRefsIn("Fixes A1-2\nCloses OPS-7."), [{ prefix: "A1", number: 2, ref: "A1-2" }, { prefix: "OPS", number: 7, ref: "OPS-7" }]);
  for (const v of [null, undefined, 42, ""]) assert.deepEqual(cardRefsIn(v), []);
  assert.equal(cardRefsIn(Array.from({ length: 80 }, (_, i) => `KB-${i + 1}`).join(" ")).length, 50);
});

test("prAction: opened (not a draft) and ready_for_review are review; closed is merged or closed; the rest ignored", () => {
  const pr = (draft = false, merged = false) => ({ html_url: "https://github.com/acme/pay/pull/7", number: 7, draft, merged });
  assert.equal(prAction({ action: "opened", pull_request: pr() }), "opened");
  assert.equal(prAction({ action: "opened", pull_request: pr(true) }), null);
  assert.equal(prAction({ action: "ready_for_review", pull_request: pr() }), "opened");
  assert.equal(prAction({ action: "closed", pull_request: pr(false, true) }), "merged");
  assert.equal(prAction({ action: "closed", pull_request: pr() }), "closed");
  for (const a of ["edited", "synchronize", "labeled", "reopened"]) assert.equal(prAction({ action: a, pull_request: pr() }), null);
});

test("verifyGitHubSignature: sha256 HMAC of the raw body, constant time; anything else fails", () => {
  const raw = '{"action":"opened"}', secret = "test-only";
  const good = `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;
  assert.equal(verifyGitHubSignature(secret, good, raw), true);
  assert.equal(verifyGitHubSignature(secret, good.toUpperCase().replace("SHA256", "sha256"), raw), true);
  assert.equal(verifyGitHubSignature("other", good, raw), false);
  assert.equal(verifyGitHubSignature(secret, good, raw + " "), false);
  for (const h of [undefined, null, "", "sha1=abc", good.slice(0, -2), `sha256=${"z".repeat(64)}`]) assert.equal(verifyGitHubSignature(secret, h, raw), false);
  assert.equal(verifyGitHubSignature("", good, raw), false);
});

test("namesCount: card ids in PR text count from owners, members and collaborators, or on a merge", () => {
  const e = (a: string | null) => ({ pull_request: { html_url: "", number: 1, author_association: a } });
  for (const a of ["OWNER", "MEMBER", "COLLABORATOR"]) assert.equal(namesCount(e(a), "opened"), true, a);
  for (const a of ["CONTRIBUTOR", "FIRST_TIME_CONTRIBUTOR", "NONE", null]) assert.equal(namesCount(e(a), "opened"), false, String(a));
  assert.equal(namesCount(e("NONE"), "merged"), true);
});

test("the workflow-off message names the fix", () => {
  assert.equal(WORKFLOW_OFF, "This board doesn't move cards for agents; ask a person to turn on Agent workflow.");
});
