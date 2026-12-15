// SPDX-License-Identifier: FSL-1.1-MIT
// SPEC §11e item 12: the unpicked Slack DM matches design/slack/unpicked.json and its minimal.json entry, the
// unpicked notification follows Answers / Chat replies, and the picked-up lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { minimalUnpicked, unpickedPost } from "../src/server/notify/slack.ts";
import { eventOf } from "../src/server/notify/deliver.ts";
import { answerText, chatPicked, pickedLine, unpickedText } from "../src/server/pickup.ts";

const APP = "https://kumiban.test";
// the design files have no action_id and use %APP_URL%
const norm = (m: unknown) => JSON.parse(JSON.stringify(m).replaceAll("%APP_URL%", APP).replace(/,"action_id":"[a-z_]+"/g, ""));

test("unpicked Slack DM: the design payload", () => {
  const want = norm(JSON.parse(fs.readFileSync("design/slack/unpicked.json", "utf8")));
  const got = unpickedPost({ agent: "Claude Code · Marek", decision: true, num: "D-12", card: "PAY-142", since: "15 minutes ago", lastSeen: "40 min ago", text: "A · Exponential, cap 8 over 24h", url: `${APP}/app/decisions/D-12` });
  assert.deepEqual(norm(got), want);
  const chat = unpickedPost({ agent: "Design <review>", decision: false, num: "", card: null, since: "15 min ago", lastSeen: "2 h ago", text: "", url: `${APP}/app/chat/design-review` });
  assert.equal(chat.text, "No session of Design <review> has picked up your message");
  assert.match(JSON.stringify(chat.blocks), /You wrote to \*Design &lt;review&gt;\* 15 min ago\. It was last seen 2 h ago\./);
  assert.equal(chat.blocks.length, 3, "no quote without text");
});

test("unpicked Slack DM, minimal: the minimal.json entry, nothing from the answer or message", () => {
  const want = norm(JSON.parse(fs.readFileSync("design/slack/minimal.json", "utf8")).messages.unpicked);
  assert.deepEqual(norm(minimalUnpicked({ agent: "Claude Code · Marek", decision: true, ref: "D-12", url: `${APP}/app/decisions/D-12`, workspace: "Northwind Labs" })), want);
  const chat = minimalUnpicked({ agent: "Claude Code · Marek", decision: false, ref: "", url: `${APP}/app/chat/x`, workspace: "Northwind Labs" });
  assert.match(JSON.stringify(chat.blocks), /has picked up your message/);
});

test("unpicked notifications follow Answers for a decision and Chat replies for a chat", () => {
  assert.equal(eventOf("unpicked", { agentId: "a", decisionId: "d", cardId: null }), "answer");
  assert.equal(eventOf("unpicked", { agentId: "a", decisionId: null, cardId: null }), "chat");
  assert.equal(unpickedText("CC", true), "No session of CC has picked up your answer");
  assert.equal(answerText({ options: [{ key: "A", label: "Exponential" }], answerOption: "A", answerNote: "Cap at 8." }), "A · Exponential. Cap at 8.");
  assert.equal(answerText({ options: [], answerOption: null, answerNote: null }), "");
});

test("picked-up lines: the thread line names board, repo and branch; the chat line agent and board", () => {
  assert.equal(pickedLine("Claude Code · Marek", { repo: "northwind/payments", branch: "mn/webhook-queue" }, "Payments v2"), "Picked up by Claude Code · Marek · Payments v2 · northwind/payments · mn/webhook-queue");
  assert.equal(pickedLine("CC", null), "Picked up by CC");
  assert.equal(chatPicked("Claude Code · Marek", "Payments v2"), "Picked up by Claude Code · Marek · Payments v2");
  assert.equal(chatPicked("CC", null), "Picked up by CC");
});
