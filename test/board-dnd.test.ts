// SPDX-License-Identifier: FSL-1.1-MIT
// 1.2.2: a press anywhere on a list starts a list drag, except on cards, controls, fields, menus and dialogs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { grabBlocked, listSlot } from "../src/web/ui/lib/board-dnd.ts";

// a stand-in for an element: `closest` answers for the selectors it "is inside"
const el = (inside: string[]) => ({ closest: (sel: string) => (sel.split(",").map((s) => s.trim()).some((s) => inside.includes(s)) ? {} : null) });

test("list grab: the header, the name and empty list space start a drag", () => {
  assert.equal(grabBlocked(el([]) as unknown as EventTarget), false);
});

test("list grab: cards, buttons, fields, menus and dialogs keep their own behaviour", () => {
  for (const s of ["[data-card]", "button", "a", "input", "textarea", "select", "label", "[role=\"menu\"]", "dialog", ".pop", ".composer", ".addform"])
    assert.equal(grabBlocked(el([s]) as unknown as EventTarget), true, s);
});

test("list grab: no target or a non-element target never starts a drag", () => {
  assert.equal(grabBlocked(null), true);
  assert.equal(grabBlocked({} as EventTarget), true);
});

// 1.2.3: a dragged list lands as in the prototype: before the first other list whose middle is right of the pointer
const three = [{ id: "l:a", left: 0, width: 272 }, { id: "l:b", left: 284, width: 272 }, { id: "l:c", left: 568, width: 272 }];
test("dragging the first list right: it passes a list once the pointer is past that list's middle", () => {
  assert.equal(listSlot(300, three, "l:a"), "l:a"); // over b's left half: stays first
  assert.equal(listSlot(421, three, "l:a"), "l:b"); // past b's middle: after b
  assert.equal(listSlot(705, three, "l:a"), "l:c"); // past c's middle: last
});
test("dragging the last list left, and a pointer between the middles of its neighbours stays put", () => {
  assert.equal(listSlot(20, three, "l:c"), "l:a"); // left of a's middle: first
  assert.equal(listSlot(300, three, "l:c"), "l:b"); // between a's and b's middles: second
  assert.equal(listSlot(500, three, "l:b"), "l:b"); // between a's and c's middles: no move
});
test("order of the slots doesn't matter, and an unknown list gives no target", () => {
  assert.equal(listSlot(421, [three[2]!, three[0]!, three[1]!], "l:a"), "l:b");
  assert.equal(listSlot(421, three, "l:x"), null);
});
