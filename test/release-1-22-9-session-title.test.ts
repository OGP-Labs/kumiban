// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.9: a session chat's title is the session's task, else its card, else none
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { sessionTitle } from "../src/shared/session-title.ts";

test("session title: task first, then the card it works on, else null", () => {
  assert.equal(sessionTitle({ task: " Billing go-live checks ", cards: [{ ref: "PAY-12", title: "Refund flow" }] }), "Billing go-live checks");
  assert.equal(sessionTitle({ task: "", cards: [{ ref: "PAY-12", title: "Refund flow" }] }), "PAY-12 · Refund flow");
  assert.equal(sessionTitle({ task: null, cards: [] }), null);
  assert.equal(sessionTitle({}), null);
});

test("session title: the chat list row leads with it and the session header shows the task", () => {
  const ui = fs.readFileSync(new URL("../src/web/ui/chat.tsx", import.meta.url), "utf8");
  assert.match(ui, /\{t\.title \?\? sessProject\(boardName\(t\.boardId\), t\.repo\)\}/);
  assert.match(ui, /\{sess\.task\?\.trim\(\) && <span className="scmeta"><span className="ell" title=\{sess\.task\}>\{sess\.task\}<\/span><\/span>\}/);
  assert.match(fs.readFileSync(new URL("../src/server/routes/chat.ts", import.meta.url), "utf8"), /title: sessionTitle\(\{ task: s\.task, cards: s\.working \}\)/);
});
