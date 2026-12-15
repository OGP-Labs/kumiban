// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0 (SPEC §6.3 "Real-time delivery"): the pure parts. Agent @mentions by full name, the id-only event
// payload, which stream hears an event, and Last-Event-ID parsing. No database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eventIds, lastSeq, mentionedAgents, streamHears } from "../src/server/agent-mentions.ts";

const A = [{ id: "a", name: "Robo · Lena" }, { id: "b", name: "Robo · Lena 2" }, { id: "c", name: "Helper" }];

test("agents are mentioned by their full name only, longest name first", () => {
  assert.deepEqual(mentionedAgents("@Robo · Lena please look", A).map((x) => x.id), ["a"]);
  assert.deepEqual(mentionedAgents("@robo · lena, please", A).map((x) => x.id), ["a"]);
  assert.deepEqual(mentionedAgents("@Robo please look", A), []);
  assert.deepEqual(mentionedAgents("@Robo · Lena 2 over to you", A).map((x) => x.id), ["b"]);
  assert.deepEqual(mentionedAgents("@Robo · Lena 2 and @Robo · Lena", A).map((x) => x.id).sort(), ["a", "b"]);
  assert.deepEqual(mentionedAgents("@Helpers aren't @Helper", A).map((x) => x.id), ["c"]);
  assert.deepEqual(mentionedAgents("mail robo@example.com", A), []);
  assert.deepEqual(mentionedAgents("", [{ id: "x", name: "" }]), []);
});

test("an event's payload carries ids only", () => {
  const p = eventIds({ id: "e1", seq: 7, type: "mention", agentId: "a", sessionId: null, decisionId: null, cardId: "k", commentId: "m", messageId: null, createdAt: new Date("2026-12-11T10:00:00Z") });
  assert.deepEqual(p, { event_id: "e1", seq: 7, event: "mention", agent_id: "a", session_id: null, card_id: "k", comment_id: "m", at: "2026-12-11T10:00:00.000Z" });
});

test("a session's event reaches that session's stream; an agent-wide one reaches all", () => {
  assert.equal(streamHears(null, "s1"), true);
  assert.equal(streamHears("s1", "s1"), true);
  assert.equal(streamHears("s1", "s2"), false);
  assert.equal(streamHears("s1", null), true, "a stream without a session hears all of its agent");
});

test("Last-Event-ID: our numeric ids only", () => {
  assert.equal(lastSeq("42"), 42);
  assert.equal(lastSeq(" 42 "), 42);
  assert.equal(lastSeq("abcd-12"), null);
  assert.equal(lastSeq(""), null);
  assert.equal(lastSeq(undefined), null);
  assert.equal(lastSeq("1".repeat(20)), null);
});
