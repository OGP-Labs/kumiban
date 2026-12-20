// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.5: `kumiban.ts inbox --brief` for other agents' hooks: one line from counts, kinds and names; nothing at all
// when nothing is new; each client's hook shape; a Stop hook that already continued stays quiet. Fake fetch, no network.
import "./net-guard.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { SHAPES, briefLine, peek, shaped, stopAgain, type Peek } from "../bridge/lib/inbox.ts";

const none: Peek = { count: 0, direct_messages: [], decisions: [], mentions: [], decision_comments: [] };

test("nothing new: no line in any shape, so the hook prints nothing", () => {
  assert.equal(briefLine(none), "");
  for (const s of SHAPES) assert.equal(shaped("", s), "");
});

test("the line names counts, kinds and who, never what anyone wrote", () => {
  assert.equal(briefLine({ ...none, count: 1, direct_messages: [{ from: "Ana" }] }), "Kumiban: 1 new: a chat message (from Ana). Call read_messages.");
  assert.equal(briefLine({ count: 5, direct_messages: [{ from: "Ana" }, { from: "Ana" }], decisions: [{ ref: "D-12" }], mentions: [{}], decision_comments: [{}] }),
    "Kumiban: 5 new: 2 chat messages (from Ana), an answer to your question (D-12), a comment on your question, a mention. Call read_messages.");
  assert.equal(briefLine({ ...none, count: 2, decisions: [{ ref: "D-1" }, { ref: null }] }), "Kumiban: 2 new: 2 answers to your questions (D-1). Call read_messages.");
});

test("each client's hook shape", () => {
  const l = "Kumiban: 1 new: a mention. Call read_messages.";
  assert.equal(shaped(l, "text"), l);
  assert.deepEqual(JSON.parse(shaped(l, "codex-stop")), { decision: "block", reason: l });
  assert.deepEqual(JSON.parse(shaped(l, "cursor-session-start")), { additional_context: l });
  assert.deepEqual(JSON.parse(shaped(l, "cursor-stop")), { followup_message: l });
  assert.deepEqual(JSON.parse(shaped(l, "gemini")), { hookSpecificOutput: { hookEventName: "BeforeAgent", additionalContext: l } });
});

test("a Stop hook that already continued the turn stays quiet", () => {
  assert.equal(stopAgain(JSON.stringify({ stop_hook_active: true })), true);
  assert.equal(stopAgain(JSON.stringify({ loop_count: 1 })), true);
  assert.equal(stopAgain(JSON.stringify({ stop_hook_active: false, loop_count: 0 })), false);
  assert.equal(stopAgain(""), false);
});

test("peek asks the read-only inbox with the token and the repository", async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
    return new Response(JSON.stringify({ count: 1, session: "s1", direct_messages: [{ id: "m", from: "Ana", at: "x" }], decisions: [], mentions: [], decision_comments: [] }), { headers: { "content-type": "application/json" } });
  };
  const p = await peek({ base: "https://kumiban.test/", token: "kbn_x", repo: "git@github.com:northwind/payments.git", fetch });
  assert.equal(p.count, 1);
  assert.equal(seen[0]!.auth, "Bearer kbn_x");
  const u = new URL(seen[0]!.url);
  assert.equal(u.origin + u.pathname, "https://kumiban.test/api/v1/inbox");
  assert.equal(u.searchParams.get("peek"), "1");
  assert.equal(u.searchParams.get("repo"), "git@github.com:northwind/payments.git");
  await assert.rejects(peek({ base: "https://kumiban.test", token: "bad", repo: null, fetch: async () => new Response("{}", { status: 401 }) }), /KUMIBAN_TOKEN was refused/);
});

test("the token file is used only when its owner alone can read it", async () => {
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
  const { tokenFile } = await import("../bridge/lib/inbox.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kumiban-token-"));
  try {
    assert.equal(tokenFile(dir), null);
    fs.writeFileSync(path.join(dir, "token"), "kbn_abc\n", { mode: 0o600 });
    assert.equal(tokenFile(dir), "kbn_abc");
    fs.chmodSync(path.join(dir, "token"), 0o644);
    assert.equal(tokenFile(dir), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
