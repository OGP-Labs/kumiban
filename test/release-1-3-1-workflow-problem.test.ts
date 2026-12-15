// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.1: an Agent workflow whose Agents stop before list sits at or left of an agent stage's list blocks every
// review move. Saving one is refused; one already stored (or made later by reordering lists) gives agents a note.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { boards } from "../src/server/db/schema.ts";
import { WORKFLOW_BLOCKED, workflowProblem } from "../src/shared/workflow.ts";
import type { Workflow } from "../src/shared/workflow.ts";

/* ---------- workflowProblem ---------- */
const L = ["l1", "l2", "l3", "l4", "l5"].map((id) => ({ id }));
const wf = (o: Partial<Workflow>): Workflow => ({ on: true, working: "l1", self_review: "l2", review: "l3", people_only: "l4", ...o });

test("workflowProblem: fine when Agents stop before is right of every agent stage, or unset, or the workflow is off", () => {
  assert.equal(workflowProblem(wf({}), L), null);
  assert.equal(workflowProblem(wf({ people_only: null }), L), null);
  assert.equal(workflowProblem(wf({ people_only: "l1", on: false }), L), null);
  assert.equal(workflowProblem(wf({ people_only: "l3", review: null }), L), null); // review unset: nothing to block
});

test("workflowProblem: Agents stop before at or left of the rightmost agent stage names that stage's list (SPEC §11g item 7)", () => {
  const N = ["Doing", "AI check", "PR Review", "Merged", "Done"].map((name, i) => ({ id: `l${i + 1}`, name }));
  assert.equal(workflowProblem(wf({ people_only: "l3" }), N), "‘Agents stop before’ has to be a list to the right of the PR Review list. Agents couldn’t move cards to review until it is.");
  assert.equal(workflowProblem(wf({ people_only: "l2" }), N), "‘Agents stop before’ has to be a list to the right of the PR Review list. Agents couldn’t move cards to review until it is.");
  assert.equal(workflowProblem(wf({ people_only: "l1" }), N), "‘Agents stop before’ has to be a list to the right of the PR Review list. Agents couldn’t move cards to review until it is.");
  assert.equal(workflowProblem(wf({ people_only: "l2", review: null }), N), "‘Agents stop before’ has to be a list to the right of the AI check list. Agents couldn’t move cards to review until it is.");
  assert.equal(workflowProblem(wf({ people_only: "l2", working: null, self_review: null }), N), "‘Agents stop before’ has to be a list to the right of the PR Review list. Agents couldn’t move cards to review until it is.");
  // a stage set to a list right of Review counts: the rightmost stage wins
  assert.equal(workflowProblem(wf({ working: "l4", people_only: "l4", review: "l2" }), N), "‘Agents stop before’ has to be a list to the right of the Merged list. Agents couldn’t move cards to review until it is.");
  // lists without names fall back to the stage's name
  assert.equal(workflowProblem(wf({ people_only: "l3" }), L), "‘Agents stop before’ has to be a list to the right of the Review list. Agents couldn’t move cards to review until it is.");
});

/* ---------- the server ---------- */
function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return { status: r.status, json: r.status === 200 ? await r.json() : await r.text() };
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const res = r.json.result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
  return { rpc, call };
}

async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const b = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "code_review" })).json.board;
  const lists = (await owner.get(`/api/boards/${b.id}`)).json.lists as { id: string; name: string }[];
  const lid = (name: string) => lists.find((l) => l.name === name)!.id;
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const card = async (list: string, title = "Refund flow") => (await owner.post(`/api/lists/${lid(list)}/cards`, { title })).json.card as { id: string; ref: string };
  const listOf = async (id: string) => ((await owner.get(`/api/boards/${b.id}`)).json.cards as { id: string; listId: string }[]).find((k) => k.id === id)!.listId;
  return { h, owner, board: b.id as string, lid, m, card, listOf };
}
const mapping = (w: Awaited<ReturnType<typeof world>>, peopleOnly: string): Workflow => ({ on: true, working: w.lid("Doing"), self_review: w.lid("AI Review"), review: w.lid("PR Review"), people_only: w.lid(peopleOnly) });

test("saving Agents stop before at or left of the review list is refused with a clear message", async () => {
  const w = await world();
  const before = (await w.h.db.select({ wf: boards.workflow }).from(boards).where(eq(boards.id, w.board)))[0]!.wf;
  for (const po of ["PR Review", "AI Review", "To Do Next"]) {
    const r = await w.owner.patch(`/api/boards/${w.board}`, { workflow: mapping(w, po) });
    assert.equal(r.status, 400, po);
    assert.match(JSON.stringify(r.json), /‘Agents stop before’ has to be a list to the right of the PR Review list\. Agents couldn’t move cards to review until it is\./);
  }
  assert.deepEqual((await w.h.db.select({ wf: boards.workflow }).from(boards).where(eq(boards.id, w.board)))[0]!.wf, before);
  // off saves whatever the selects hold, and a good mapping saves
  assert.equal((await w.owner.patch(`/api/boards/${w.board}`, { workflow: { ...mapping(w, "PR Review"), on: false } })).status, 200);
  assert.equal((await w.owner.patch(`/api/boards/${w.board}`, { workflow: mapping(w, "Prod Review") })).status, 200);
  await w.h.close();
});

test("a stored bad mapping: hello and the stage reply say how to fix it; nothing moves", async () => {
  const w = await world();
  // stored as it might be after lists were reordered (the save path refuses it)
  await w.h.db.update(boards).set({ workflow: mapping(w, "PR Review") }).where(eq(boards.id, w.board));
  const hi = await w.m.call("hello", { repo: "acme/pay", branch: "main", board_id: "PAY" });
  assert.equal(hi.out.board.agent_workflow, true);
  assert.equal(hi.out.board.agent_workflow_note, WORKFLOW_BLOCKED);
  assert.equal(WORKFLOW_BLOCKED, "This board's Agent workflow stops agents at or before the Review list, so they can't move cards to review; ask a person to change “Agents stop before” in Board settings.");
  const k = await w.card("Doing");
  const r = await w.m.call("set_working", { card_id: k.ref, stage: "review" });
  assert.equal(r.out.workflow.moved, false);
  assert.equal(r.out.workflow.reason, WORKFLOW_BLOCKED);
  const pr = await w.m.call("update_card", { card_id: k.ref, links: [{ url: "https://github.com/acme/pay/pull/7" }] });
  assert.equal(pr.out.workflow.reason, WORKFLOW_BLOCKED);
  assert.equal(await w.listOf(k.id), w.lid("Doing"));
  await w.h.close();
});

test("a good mapping still moves the card to review, and hello has no note", async () => {
  const w = await world();
  assert.equal((await w.owner.patch(`/api/boards/${w.board}`, { workflow: mapping(w, "Prod Review") })).status, 200);
  const hi = await w.m.call("hello", { repo: "acme/pay", branch: "main", board_id: "PAY" });
  assert.equal(hi.out.board.agent_workflow_note, undefined);
  const k = await w.card("Doing");
  const r = await w.m.call("set_working", { card_id: k.ref, stage: "review" });
  assert.equal(r.out.workflow.moved, true, JSON.stringify(r.out.workflow));
  assert.equal(await w.listOf(k.id), w.lid("PR Review"));
  // into the people-only list is still refused with the plain message
  const r2 = await w.m.call("set_working", { card_id: (await w.card("Prod Review", "Shipped")).ref, stage: "review" });
  assert.equal(r2.out.workflow.moved, false);
  await w.h.close();
});
