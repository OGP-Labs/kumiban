// SPDX-License-Identifier: FSL-1.1-MIT
// pure checks for the reconciled helpers. No database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { STARTING_LINE, saidHello, sessCount } from "../src/shared/session-status.ts";
import { hasHello } from "../src/server/sessions.ts";
import { rowMeta } from "../src/web/ui/lib/decision-meta.ts";
import { eventOf } from "../src/server/notify/deliver.ts";
import { WS_SLUG_CHARS, WS_SLUG_SHORT, wsSlugProblem } from "../src/shared/ws-slug.ts";

test("item 8: a session without hello shows as Starting and isn't counted", () => {
  assert.equal(hasHello({ repo: null, boardId: null }), false);
  assert.equal(hasHello({ repo: "acme/api", boardId: null }), true);
  assert.equal(hasHello({ repo: null, boardId: "b1" }), false, "1.21.4: a board inferred by set_working is not hello");
  assert.equal(saidHello({ status: "idle", hello: false }), false);
  assert.equal(saidHello({ status: "idle" }), true, "older payloads without the flag count as said");
  assert.equal(sessCount([{ status: "working" }, { status: "idle", hello: false }, { status: "listening", hello: false }]), "1 session · 1 live");
  assert.equal(STARTING_LINE, "No repository yet · Shows once it says hello");
});

test("item 1: the row's first line is the person, 'Answered by' names who answered", () => {
  const r = { status: "resolved" as const, to: { id: "u2", name: "Sam Lee", initials: "SL", avatarColor: null }, from: { type: "agent" as const, id: "a1", name: "Claude Code · Lena", initials: "CC", avatarColor: null, paused: false, ownerId: "u1" }, board: { id: "b1", name: "Payments", prefix: "PAY", color: "blue" }, lastActivityAt: "2026-12-10T09:00:00Z" };
  assert.equal(rowMeta({ ...r, answer: { option: "A", label: null, note: null, byType: "user", by: "Sam Lee", at: null } }, "u1", true, () => "2 h ago").lead, "Answered by Sam Lee");
  assert.equal(rowMeta(r, "u1", true, () => "2 h ago").lead, "Answered by someone");
  assert.equal(rowMeta({ ...r, answer: { option: "A", label: null, note: null, byType: "user", byId: "u1", by: "Sam Lee", at: null } }, "u1", true, () => "2 h ago").lead, "Answered by you");
  assert.equal(rowMeta({ ...r, status: "withdrawn" }, "u1", true, () => "2 h ago").lead, "Withdrawn");
  assert.equal(rowMeta({ ...r, status: "open" }, "u2", true, () => "now").lead, "to you");
});

test("item 3: the 'asked a decision on this card' note is bell only (no email or Slack event)", () => {
  assert.equal(eventOf("decision_on_card", { agentId: "a", decisionId: "d", cardId: "c" }), null);
  assert.equal(eventOf("comment", { agentId: null, decisionId: "d", cardId: "c" }), "comment");
});

test("item 13: the short name errors use the SPEC's words", () => {
  assert.equal(WS_SLUG_SHORT, "At least 2 characters.");
  assert.equal(WS_SLUG_CHARS, "Lowercase letters, digits and dashes only.");
  assert.equal(wsSlugProblem("-acme"), WS_SLUG_CHARS);
});
