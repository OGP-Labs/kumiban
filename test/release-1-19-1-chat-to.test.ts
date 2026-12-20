// SPDX-License-Identifier: FSL-1.1-MIT
// 1.19.1: the chat's "To" row changes only when the person picks a session or views another board. Reloads that
// reorder the sessions, a status change, or the picked session dropping out of the list leave it where it was.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chatTarget } from "../src/web/ui/lib/chat-to.ts";
import type { ToHeld } from "../src/web/ui/lib/chat-to.ts";

type T = { sessionId: string; boardId: string; active: boolean };
const t = (sessionId: string, boardId: string, active = true): T => ({ sessionId, boardId, active });
const isActive = (x: T) => x.active;

test("chat To 1.19.1: the default is held across reloads that reorder the sessions", () => {
  const known = new Map<string, T>();
  let held: ToHeld = null;
  const pick = (targets: T[], to: string | null, viewed: string | null) => { const r = chatTarget({ targets, known, to, viewedBoardId: viewed, held, isOpen: isActive }); held = r.held; return r.target?.sessionId ?? null; };
  assert.equal(pick([t("kb", "B1"), t("bc", "B2"), t("ps", "B3")], null, null), "kb", "the prototype's default: the first");
  assert.equal(pick([t("bc", "B2"), t("kb", "B1"), t("ps", "B3")], null, null), "kb", "a reload that puts another session first changes nothing");
  assert.equal(pick([t("ps", "B3"), t("bc", "B2")], null, null), "kb", "nor does the session dropping out of the list");
  assert.equal(pick([t("ps", "B3"), t("bc", "B2")], null, "B2"), "bc", "viewing another board picks a session there");
  assert.equal(pick([t("bc2", "B2"), t("bc", "B2", false)], null, "B2"), "bc", "and holds it while that board stays in view");
});

test("chat To 1.19.1: a picked session stays picked, even once it leaves the list", () => {
  const known = new Map<string, T>();
  let held: ToHeld = null;
  const pick = (targets: T[], to: string | null, viewed: string | null) => { const r = chatTarget({ targets, known, to, viewedBoardId: viewed, held, isOpen: isActive }); held = r.held; return r.target?.sessionId ?? null; };
  // 1.21.11: with nothing shared (a pick on another board than the one shared is dropped: release-1-21-11 test)
  assert.equal(pick([t("bc", "B2"), t("kb2", "B1", false), t("kb", "B1")], "kb2", null), "kb2");
  assert.equal(pick([t("ps", "B3"), t("bc", "B2"), t("kb", "B1")], "kb2", null), "kb2", "gone from the list: still the one picked (shown as ended)");
  assert.equal(pick([], null, null), null, "nothing to send to");
});
