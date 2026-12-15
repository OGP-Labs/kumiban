// SPDX-License-Identifier: FSL-1.1-MIT
// The keyboard shortcut dispatcher (SPEC §8): every key maps to its action, and nothing fires while typing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SHORTCUT_LIST, isTyping, shortcutFor } from "../src/web/ui/lib/shortcuts.ts";

// a stand-in for a DOM element: tag, type and what it sits inside
const el = (tagName: string, o: { type?: string; editable?: boolean; inCard?: boolean; inButton?: boolean } = {}) => ({
  tagName, isContentEditable: !!o.editable,
  getAttribute: (n: string) => (n === "type" ? (o.type ?? null) : null),
  closest: (s: string) => (s === "[data-card]" ? (o.inCard ? {} : null) : o.inButton ? {} : null),
});
const body = el("BODY");
const card = el("ARTICLE", { inCard: true });
const key = (k: string, target: unknown = body, mods: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean } = {}) => shortcutFor({ key: k, target: target as EventTarget, ...mods });

test("every SPEC §8 key maps to its action", () => {
  const want: [string, string][] = [
    ["ArrowDown", "down"], ["j", "down"], ["J", "down"], ["ArrowUp", "up"], ["k", "up"], ["ArrowLeft", "left"], ["ArrowRight", "right"],
    ["n", "add"], ["e", "edit"], ["t", "title"], ["c", "archive"], ["d", "due"], ["l", "labels"], ["m", "owner"],
    [",", "prevList"], ["<", "prevList"], [".", "nextList"], [">", "nextList"], ["f", "filter"], ["q", "mine"], ["x", "clear"],
    ["b", "boards"], ["[", "sidebar"], ["z", "undo"], ["?", "help"],
  ];
  for (const [k, a] of want) assert.equal(key(k)?.action, a, k);
  assert.deepEqual(key("3"), { action: "label", n: 3 });
  assert.equal(key("0"), null);
  assert.equal(key("Enter")?.action, "open");
  assert.equal(key(" ")?.action, "self");
  assert.equal(key("Enter", card)?.action, "open", "Enter on a focused card opens it");
  assert.equal(key("g"), null);
  assert.ok(SHORTCUT_LIST.some(([, k]) => k === "?"));
});

test("disabled while typing: inputs, textareas, selects and editable text", () => {
  for (const t of [el("INPUT"), el("INPUT", { type: "email" }), el("INPUT", { type: "search" }), el("TEXTAREA"), el("SELECT"), el("DIV", { editable: true })]) {
    assert.equal(isTyping(t as unknown as EventTarget), true);
    for (const k of ["j", "c", "?", "1", "[", "Enter", " ", "ArrowDown"]) assert.equal(key(k, t), null, `${k} in ${t.tagName}`);
  }
  assert.equal(isTyping(el("INPUT", { type: "checkbox" }) as unknown as EventTarget), false);
  assert.equal(isTyping(body as unknown as EventTarget), false);
  assert.equal(isTyping(null), false);
});

test("modifier keys and focused controls are left alone", () => {
  assert.equal(key("k", body, { metaKey: true }), null, "⌘K belongs to the search palette");
  assert.equal(key("Enter", body, { ctrlKey: true }), null, "⌘Enter belongs to the field");
  assert.equal(key("ArrowUp", body, { altKey: true }), null);
  assert.equal(key("Enter", el("BUTTON")), null, "Enter on a button presses the button");
  assert.equal(key(" ", el("A")), null);
  assert.equal(key("Enter", el("BUTTON", { inCard: true, inButton: true })), null, "a button inside a card keeps its Enter");
  assert.equal(key("c", el("BUTTON"))?.action, "archive", "letters still work with a button focused");
});
