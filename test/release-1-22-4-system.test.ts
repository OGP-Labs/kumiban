// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.4 design parity: the verify-email results and the signed-in invite states are the centred system card
// (prototype system.js 'verified', 'badlink', 'invite-*' render in .acard.sys), the bad link has the prototype's copy
// and circle "!" icon, and the empty bell is the shared empty state (prototype shell.js: .estate with an .eico).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (f: string) => readFileSync(`src/web/ui/${f}`, "utf8");

test("Email verified and This link doesn't work use the system card, with the prototype's copy", () => {
  const a = src("auth.tsx");
  const verify = a.slice(a.indexOf("export function Verify()"), a.indexOf("export function Forgot()"));
  assert.match(verify, /<AuthCard sys>\s*<span className="aico"><Icon n="check" size=\{22\} \/><\/span>\s*<h1>Email verified<\/h1>/);
  assert.match(verify, /<AuthCard sys>\s*<span className="aico bad"><Icon n="warn" size=\{22\} \/><\/span>\s*<h1>This link doesn’t work<\/h1>\s*<p className="asub">It was already used or it expired\. Links in our emails work once, for a limited time\.<\/p>/);
  assert.doesNotMatch(verify, /<AuthCard>/);
});

test("the invite states the prototype draws as system pages use the system card; the join form does not", () => {
  const a = src("auth.tsx");
  const inv = a.slice(a.indexOf("export function InvitePage()"));
  assert.match(inv, /<AuthCard sys>\{head\}<div className="note">This invite is for/);
  assert.match(inv, /<AuthCard sys>\{head\}\s*<Form form=\{f\} onSubmit=\{\(\) => void f\.run\(\{\}, async \(\) => joined/);
  assert.match(inv, /<AuthCard sys>\{head\}<p className="note">You already have an account/);
  assert.match(inv, /<AuthCard>\{head\}\s*<Google label="Join with Google"/);
});

test("the empty bell is .estate with a 20 px bell in .eico", () => {
  const n = src("notifications.tsx");
  assert.match(n, /<li className="estate"><span className="eico" aria-hidden="true"><Icon n="bell" size=\{20\} \/><\/span><b>\{unreadOnly \? "You’re all caught up" : "No notifications yet"\}<\/b>/);
  assert.doesNotMatch(n, /bellempty/);
});
