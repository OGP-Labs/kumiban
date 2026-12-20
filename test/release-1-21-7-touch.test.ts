// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.7: touch. A swipe that starts on a card scrolls (a finger drags only after a long press), menus close on a touch
// outside and hold the page still, and hover-only looks apply only where a pointer hovers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PointerEvent as ReactPointerEvent } from "react";
import { MousePenSensor, TOUCH_HOLD } from "../src/web/ui/lib/drag-sensors.ts";
import { appFiles, rules } from "./design-css.ts";

const root = join(import.meta.dirname, "..");
const src = (f: string) => readFileSync(join(root, f), "utf8");

function press(pointerType: string, over: Partial<{ isPrimary: boolean; button: number }> = {}) {
  const nativeEvent = { pointerType, isPrimary: true, button: 0, ...over } as unknown as PointerEvent;
  let activated = 0;
  const handler = MousePenSensor.activators[0]!.handler;
  const ok = handler({ nativeEvent } as unknown as ReactPointerEvent, { onActivation: () => { activated++; } });
  return { ok, activated };
}

test("drag sensors: a touch pointer never starts the pointer drag (TouchSensor's long press does)", () => {
  assert.deepEqual(press("touch"), { ok: false, activated: 0 });
});

test("drag sensors: mouse and pen start the pointer drag; a second button or a non-primary pointer doesn't", () => {
  assert.deepEqual(press("mouse"), { ok: true, activated: 1 });
  assert.deepEqual(press("pen"), { ok: true, activated: 1 });
  assert.deepEqual(press("mouse", { button: 2 }), { ok: false, activated: 0 });
  assert.deepEqual(press("pen", { isPrimary: false }), { ok: false, activated: 0 });
});

test("drag sensors: a finger holds 200-250 ms within a few px; moving further is a scroll", () => {
  assert.ok(TOUCH_HOLD.delay >= 200 && TOUCH_HOLD.delay <= 250, String(TOUCH_HOLD.delay));
  assert.ok(TOUCH_HOLD.tolerance > 0 && TOUCH_HOLD.tolerance <= 10, String(TOUCH_HOLD.tolerance));
});

test("drag sensors: the board, the sidebar boards and checklists all use the shared sensors", () => {
  for (const f of ["src/web/ui/board.tsx", "src/web/ui/boards.tsx", "src/web/ui/card-detail.tsx"]) {
    const s = src(f);
    assert.match(s, /useDragSensors\(/, f);
    assert.doesNotMatch(s, /\b(PointerSensor|TouchSensor|MouseSensor)\b/, f);
  }
});

test("touch: cards, list names and sidebar boards let the browser scroll (no touch-action:none)", () => {
  const css = src("src/web/ui/board.css") + src("src/web/ui/shell.css") + src("src/web/ui/card-detail.css");
  for (const sel of [".card", ".colh .n", ".sboard", ".ci"]) {
    const m = css.match(new RegExp(`(^|[}\\n])${sel.replace(/\./g, "\\.")}\\{[^}]*\\}`));
    assert.ok(m, sel);
    assert.match(m[0], /touch-action:manipulation/, sel);
  }
});

test("menus: a touch outside closes them (pointerdown, which a scrolling touch sends and mousedown doesn't)", () => {
  for (const f of ["src/web/ui/components/menus.tsx", "src/web/ui/notifications.tsx", "src/web/ui/boards.tsx", "src/web/ui/components/inputs.tsx"]) {
    const s = src(f);
    assert.match(s, /addEventListener\("pointerdown"/, f);
  }
  assert.doesNotMatch(src("src/web/ui/components/menus.tsx"), /"mousedown"/);
  // the page behind an open top-bar menu doesn't scroll on a phone
  assert.match(src("src/web/ui/styles/polish.css"), /html:has\(\.top \.pop\)\{[^}]*overflow:hidden/);
});

test("hover: the card lift, its done circle and menu and nav rows highlight only where a pointer hovers", () => {
  const all = rules(appFiles());
  for (const sel of [".card:hover", ".card:hover .cdone", ".mi:hover", ".nav:hover", ".btile:hover", ".crow:hover"]) {
    const hov = all.get(`@media (hover:hover)|${sel}`);
    assert.ok(hov && hov.size > 0, `${sel} in @media (hover:hover)`);
    const top = all.get(`|${sel}`);
    const left = top ? [...top.keys()].filter((p) => p !== "text-decoration") : [];
    assert.deepEqual(left, [], `${sel} at the top level`);
  }
});
