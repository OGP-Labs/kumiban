// SPDX-License-Identifier: FSL-1.1-MIT
// 1.5.2 board flow (SPEC §6.2 hello and the instructions bullet): after a person merges, the agent ticks what the merged
// code does, says what is left and moves the card on, into the board's "Agents stop before" list and no further unless
// asked; with no stop list, to the last list once the work is live. hello's board names those lists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, setUp } from "./helpers.ts";
import { afterMerge } from "../src/shared/workflow.ts";
import type { Workflow } from "../src/shared/workflow.ts";
import { instructionsText, playbookText, wordCount } from "../src/server/agents/playbook.ts";
import type { InstructionsInput } from "../src/server/agents/playbook.ts";

const L = ["Backlog", "To Do Next", "Doing", "AI Review", "PR Review", "Prod Review", "Done"].map((name, i) => ({ id: `l${i}`, name }));
const wf = (x: Partial<Workflow>): Workflow => ({ on: true, working: "l2", self_review: "l3", review: "l4", people_only: null, ...x });

test("afterMerge: the lists after review, up to and including the stop list", () => {
  assert.deepEqual(afterMerge(wf({ people_only: "l5" }), L), { lists: ["Prod Review"], stop: "Prod Review" });
  assert.deepEqual(afterMerge(wf({}), L), { lists: ["Prod Review", "Done"], stop: null });
  // Agent workflow off, or no review list: agents don't move cards on after a merge
  assert.equal(afterMerge(wf({ on: false }), L), null);
  assert.equal(afterMerge(wf({ review: null }), L), null);
  // a stop list at or left of review (a broken mapping, hello warns): no after_merge, never "no stop"
  assert.equal(afterMerge(wf({ people_only: "l4" }), L), null);
  assert.equal(afterMerge(wf({ people_only: "l1" }), L), null);
  // review is the last list: nothing after it
  assert.deepEqual(afterMerge(wf({ review: "l6" }), L), { lists: [], stop: null });
});

const ALL = { create: true, move: true, edit: true, post: true, archive: true, lists: true };
const fake = (x: Partial<InstructionsInput> = {}): InstructionsInput => ({ name: "Robo · Lena", owner: "Lena Park", boards: [{ name: "Payments", prefix: "PAY" }], perms: ALL, paused: true, instructions: null, listen: { mode: "ask", every: 5 }, ...x });

test("the instructions finish a card after the merge (now through the list steps) instead of stopping at review, within 600 words", () => {
  for (const lists of [true, false]) for (const paused of [true, false]) {
    const t = instructionsText(fake({ paused, perms: { ...ALL, lists } }));
    assert.ok(wordCount(t) <= 600, `${wordCount(t)} words`);
    assert.doesNotMatch(t, /Stop at review/);
    assert.match(t, /people merge and release/);
    assert.match(t, /after_merge/);
    // 1.7.0: the after-merge sentence gave way to the list steps a move returns
    assert.match(t, /follow the steps the reply returns/);
    assert.doesNotMatch(t, /Once merged, tick what the code does/);
  }
});

// 1.15.0: the "Board flow basics" section is gone; one neutral line stays
test("the playbook keeps the after-merge rules and one neutral check, without the board-flow basics section", () => {
  const md = playbookText() ?? "";
  assert.doesNotMatch(md, /Stop at review/);
  for (const s of ["After the merge", "closed without merging", "Check a card's links and current state before you start.", "clean up anything you made for this card"])
    assert.ok(md.includes(s), s);
  for (const s of ["Board flow basics", "Leftovers stay on the card", "from live state", "Move only cards you work on", "worktree"]) assert.ok(!md.includes(s), s);
});

test("hello's board names where a merged card goes: the stop list, all lists when none is set, nothing when Agent workflow is off", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  const pay = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "code_review" }); // the Code review flow
  assert.equal(pay.status, 201, JSON.stringify(pay.json));
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Lena", client: "claude_code" });
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${a.json.token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return r.json();
  };
  await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } });
  const hello = async () => JSON.parse((await rpc("tools/call", { name: "hello", arguments: { repo: "acme/payments", board_id: "PAY" } })).result.content[0].text).board;
  assert.deepEqual((await hello()).after_merge, { lists: ["Prod Review"], stop: "Prod Review" });
  const id = pay.json.board.id as string;
  const board = (await owner.get(`/api/boards/${id}`)).json.board;
  assert.equal((await owner.patch(`/api/boards/${id}`, { workflow: { ...board.workflow, people_only: null } })).status, 200);
  assert.deepEqual((await hello()).after_merge, { lists: ["Prod Review", "Done"], stop: null });
  assert.equal((await owner.patch(`/api/boards/${id}`, { workflow: { ...board.workflow, on: false } })).status, 200);
  assert.equal((await hello()).after_merge, undefined);
  await h.close();
});
