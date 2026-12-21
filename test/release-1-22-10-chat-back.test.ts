// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.10: Back from a session chat returns to the view the person came from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sessionBack } from "../src/web/ui/lib/chat-back.ts";

const list = { agentId: null, sessionId: null }, main = { agentId: "a1", sessionId: null }, s1 = { agentId: "a1", sessionId: "s1" };

test("a session chat opened from the chat list goes back to the list", () => {
  assert.equal(sessionBack(list, s1, "list"), "list");
});

test("a session chat opened from the agent's main chat goes back to the main chat", () => {
  assert.equal(sessionBack(main, s1, "list"), "main");
});

test("a session chat opened from another agent's chat or another session goes back to the list", () => {
  assert.equal(sessionBack({ agentId: "a2", sessionId: null }, s1, "main"), "list");
  assert.equal(sessionBack({ agentId: "a1", sessionId: "s0" }, s1, "main"), "list");
});

test("re-rendering the same session chat keeps where Back goes", () => {
  assert.equal(sessionBack(s1, s1, "main"), "main");
  assert.equal(sessionBack(s1, s1, "list"), "list");
});

test("the main chat and the list don't change the remembered target", () => {
  assert.equal(sessionBack(s1, main, "list"), "list");
  assert.equal(sessionBack(main, list, "main"), "main");
});

test("the session chat header uses the remembered target", () => {
  const src = readFileSync(new URL("../src/web/ui/chat.tsx", import.meta.url), "utf8");
  assert.match(src, /backToMain=\{backTo\.current === "main"\}/);
  assert.match(src, /onClick=\{backToMain \? onMain : onBack\}/);
});
