// SPDX-License-Identifier: FSL-1.1-MIT
// Decision numbers and charts (SPEC §11e items 13 and 14): D-12 in the Decisions row meta, emails and Slack; the chart axis and unit line.
import assert from "node:assert/strict";
import test from "node:test";
import { dnum, rowMeta } from "../src/web/ui/lib/decision-meta.ts";
import { answerPost, minimalAnswer, minimalQuestionOne, questionOne } from "../src/server/notify/slack.ts";
import { decisionAnsweredEmail, decisionWaitingEmail } from "../src/server/email/notifications.ts";

// questionOne keeps its context block; since 1.14.1 the answer and minimal meta lines end the section instead
const ctx = (m: { blocks: Record<string, unknown>[] }) => JSON.stringify(m.blocks.find((b) => b.type === "context") ?? { text: (m.blocks[0] as { text: { text: string } }).text.text.split("\n").pop() });

test("dnum: D-12 for a number, empty without one", () => {
  assert.equal(dnum(12), "D-12");
  assert.equal(dnum(null), "");
  assert.equal(dnum(undefined), "");
});

test("Decisions row meta starts with D-12 and the accessible name says it", () => {
  const r = { status: "open" as const, number: 12, to: { id: "u2", name: "Sam Lee", initials: "SL", avatarColor: null }, from: { type: "agent" as const, id: "a1", name: "Claude Code · Lena", initials: "CC", avatarColor: null, paused: false, ownerId: "u1" }, board: { id: "b1", name: "Northwind", prefix: "BC", color: "blue" }, lastActivityAt: "2026-12-10T09:00:00Z" };
  const m = rowMeta(r, "u1", false, () => "3 h ago");
  assert.equal(m.num, "D-12");
  assert.ok(m.label.startsWith("D-12, "));
  assert.equal(rowMeta({ ...r, number: null }, "u1", false, () => "3 h ago").num, "");
});

test("Slack question and answer put D-12 first in the context line, minimal ones too", () => {
  const app = "http://kumiban.test", card = { ref: "PAY-142", title: "Retries", url: `${app}/card/1` };
  const q = { num: "D-12", url: `${app}/app/decisions/D-12`, title: "T", asker: "Claude Code · Marek", board: "Payments v2", card, options: [], ago: "just now" };
  assert.match(ctx(questionOne(q)), /"text":"D-12 · Payments v2 · /);
  assert.doesNotMatch(ctx(questionOne({ ...q, num: "" })), /D-12/);
  assert.match(ctx(answerPost({ num: "D-12", answerer: "Ana Ruiz", url: q.url, title: "T", option: null, note: null, asker: "Claude Code · Marek", board: "Payments v2", card })), /"text":"D-12 · Asked by Claude Code · Marek · Payments v2/);
  assert.match(ctx(minimalQuestionOne({ num: "D-12", asker: "A", ref: "PAY-142", url: q.url, workspace: "Northwind Labs" })), /"text":"D-12 · Northwind Labs keeps notifications short/);
  assert.match(ctx(minimalAnswer({ num: "D-12", answerer: "Ana", agent: true, ref: "PAY-142", url: q.url, workspace: "Northwind Labs" })), /"text":"D-12 · Northwind Labs/);
  assert.match(ctx(minimalAnswer({ answerer: "Ana", agent: true, ref: null, url: q.url, workspace: "Northwind Labs" })), /"text":"Northwind Labs/);
});

test("decision emails show D-12 when num is passed, in full and minimal content", () => {
  const c = { appUrl: "http://kumiban.test", to: "ana@example.test", workspace: "Northwind", unsubscribeUrl: "http://kumiban.test/u" };
  const card = { ref: "PAY-1", title: "T", url: "http://kumiban.test/card/k" };
  for (const minimal of [false, true]) {
    const w = decisionWaitingEmail({ ...c, minimal }, { num: 12, decisionUrl: "http://kumiban.test/app/decisions/D-12", title: "Q", asker: "Bot", board: "Pay", card, options: [], byAgent: true });
    assert.match(w.html, /D-12(<\/span>)? · /, `waiting, minimal=${minimal}`);
    const a = decisionAnsweredEmail({ ...c, minimal }, { num: 12, decisionUrl: "http://kumiban.test/app/decisions/D-12", title: "Q", answerer: "Ana Ruiz", asker: "Bot", agentName: "Bot", board: "Pay", card, option: "A · One", note: null });
    assert.match(a.html, /D-12(<\/span>)? · /, `answered, minimal=${minimal}`);
  }
  const none = decisionWaitingEmail(c, { decisionUrl: "http://kumiban.test/x", title: "Q", asker: "Bot", board: "Pay", card, options: [], byAgent: true });
  assert.doesNotMatch(none.html, /D-\d/);
});
