// SPDX-License-Identifier: FSL-1.1-MIT
// 1.21.11 (SPEC §6.3a): while the person shares a board, card or decision, the chat's To picker offers only the
// sessions on that board (others listed, disabled), and a pick on another board never carries over to it. Sharing off,
// any session. The server refuses the same send (release-1-21-3-routing end to end). No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toSessionAllowed } from "../src/shared/chat-route.ts";
import { chatTarget, pickable } from "../src/web/ui/lib/chat-to.ts";
import type { ToHeld } from "../src/web/ui/lib/chat-to.ts";

test("to 1.21.11: sharing limits To to the shared board's sessions; sharing off allows any", () => {
  assert.equal(toSessionAllowed("PAY", "PAY"), true);
  assert.equal(toSessionAllowed("OPS", "PAY"), false);
  assert.equal(toSessionAllowed(null, "PAY"), false, "a session with no board isn't on the shared board");
  assert.equal(toSessionAllowed("OPS", null), true, "nothing shared: any session");
  assert.equal(toSessionAllowed(null, null), true);
  assert.equal(pickable({ boardId: "OPS" }, "PAY"), false, "the picker disables the same rows the server refuses");
  assert.equal(pickable({ boardId: "OPS" }, null), true);
});

type T = { sessionId: string; boardId: string; lastSeenAt: string; cards: { cardId: string }[]; open: boolean };
const t = (sessionId: string, boardId: string, at: number, cards: string[] = []): T => ({ sessionId, boardId, lastSeenAt: new Date(at).toISOString(), cards: cards.map((cardId) => ({ cardId })), open: true });

test("to 1.21.11: a pick on another board is dropped when that board is shared, and doesn't come back", () => {
  const known = new Map<string, T>();
  let held: ToHeld = null, to: string | null = null;
  const ts = [t("other", "OPS", 9e3), t("kb", "PAY", 5e3), t("kb-card", "PAY", 2e3, ["k1"])];
  const step = (board: string | null, card: string | null = null) => {
    const r = chatTarget({ targets: ts, known, to, viewedBoardId: board, viewedCardId: card, held, isOpen: (x) => x.open });
    held = r.held; to = r.to; // the chat clears its pick when `to` comes back null
    return r.target?.sessionId ?? null;
  };
  to = "other";
  assert.equal(step(null), "other", "sharing off: the pick holds");
  assert.equal(to, "other");
  assert.equal(step("PAY", "k1"), "kb-card", "sharing a PAY card: the card's own session, not the pick on OPS");
  assert.equal(to, null, "the pick is dropped");
  assert.equal(step(null), "other", "sharing off again: the routing rule's default (the newest), not a remembered pick");
  to = "kb";
  assert.equal(step("PAY", "k1"), "kb", "a pick on the shared board wins over the card's session");
  assert.equal(to, "kb");
  assert.equal(step("PAY"), "kb", "and holds on another page of that board");
  assert.equal(step("OPS"), "other", "another board shared: dropped");
  assert.equal(to, null);
});

test("to 1.21.11: sharing a board with no session there offers nothing on another board", () => {
  const r = chatTarget({ targets: [t("other", "OPS", 9e3)], known: new Map(), to: "other", viewedBoardId: "DOC", held: null, isOpen: (x) => x.open });
  assert.equal(r.target, null, "no To row: the message waits for the next session on that board");
  assert.equal(r.to, null);
});
