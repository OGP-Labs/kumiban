// SPDX-License-Identifier: FSL-1.1-MIT
// 1.7.0 list steps (SPEC §6 "Agent workflow" › List steps): every move into a list of the board's stored Agent
// workflow mapping returns `steps {list, stage, before, after}`: the before rules that aren't met (warnings), and what
// the agent does next. One hard check: an agent's update_card into the after-merge stop list needs a merged pull
// request. People are never refused. FakeGitHub: no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { harness, setUp } from "./helpers.ts";
import { githubFrom } from "../src/server/env.ts";
import { FakeGitHub } from "../src/server/github.ts";
import { LIST_STEPS, STEP_CHECKS, stepLists } from "../src/shared/workflow.ts";
import { STEPS_LINE, instructionsText, wordCount } from "../src/server/agents/playbook.ts";

const PEM = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const GITHUB = githubFrom({ GITHUB_APP_ID: "123456", GITHUB_APP_SLUG: "kumiban-test", GITHUB_APP_PRIVATE_KEY: PEM, GITHUB_CLIENT_ID: "Iv1.test", GITHUB_CLIENT_SECRET: "test-only", GITHUB_TOKEN_KEY: crypto.randomBytes(32).toString("base64"), GITHUB_WEBHOOK_SECRET: "test-webhook-secret" })!;
const PR = "https://github.com/acme/payments/pull/488";
const W = STEP_CHECKS;

async function world(connected = true) {
  const fake = new FakeGitHub();
  fake.pulls.set("acme/payments#488", { state: "open", title: "Retries", checks: "passing" });
  const h = await harness({ github: GITHUB }, undefined, undefined, undefined, undefined, fake);
  const { b: owner, workspaceId: ws } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  if (connected) {
    const st = new URL((await owner.get(`/api/workspaces/${ws}/github/install`)).json.url).searchParams.get("state") ?? "";
    const r = await h.app.request(`/api/github/callback?${new URLSearchParams({ installation_id: "4242", setup_action: "install", code: "good-code", state: st })}`, { headers: { cookie: owner.cookie } });
    assert.equal(r.status, 302);
  }
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "code_review" })).json.board; // Code review flow
  const token = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Lena", client: "claude_code" })).json.token as string;
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return r.json();
  };
  await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await rpc("tools/call", { name, arguments: args })).result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
  const hello = await call("hello", { repo: "acme/payments", board_id: "PAY" });
  const lists = async (bid = board.id) => (await owner.get(`/api/boards/${bid}`)).json.lists as { id: string; name: string }[];
  const listId = async (name: string, bid = board.id) => (await lists(bid)).find((l) => l.name === name)!.id;
  const cardId = async (ref: string, bid = board.id) => ((await owner.get(`/api/boards/${bid}`)).json.cards as { id: string; number: number }[]).find((c) => `PAY-${c.number}` === ref || c.number === Number(ref.split("-")[1]))!.id;
  return { h, fake, owner, ws, board, call, hello, listId, cardId };
}

test("hello's board lists the steps per mapped list, in board order", async () => {
  const w = await world();
  const steps = w.hello.out.board.steps as { list: string; stage: string; before: string[]; after: string[] }[];
  assert.deepEqual(steps.map((s) => [s.list, s.stage]), [["Doing", "working"], ["AI Review", "self_review"], ["PR Review", "review"], ["Prod Review", "people_only"], ["Done", "live"]]);
  assert.deepEqual(steps[0]!.before, [W.checklist.rule]);
  assert.deepEqual(steps[3]!.after, LIST_STEPS.people_only.after);
  assert.deepEqual(steps[4]!.after, []);
  await w.h.close();
});

test("set_working's stage move returns the steps, with the unmet before rule as a warning", async () => {
  const w = await world();
  const k = await w.call("create_card", { board_id: "PAY", title: "Retries" });
  const r = await w.call("set_working", { card_id: k.out.id });
  assert.equal(r.out.workflow.moved, true);
  assert.deepEqual(r.out.steps, { list: "Doing", stage: "working", before: [W.checklist.warn], after: LIST_STEPS.working.after });
  // nothing moved: no steps
  assert.equal((await w.call("set_working", { card_id: k.out.id })).out.steps, undefined);
  await w.h.close();
});

test("update_card moves return steps: warnings when a rule isn't met, none when all are", async () => {
  const w = await world();
  const k = await w.call("create_card", { board_id: "PAY", title: "Retries", add_items: [{ text: "Write it" }] });
  let r = await w.call("update_card", { card_id: k.out.id, move_to_list: "Doing" });
  assert.deepEqual(r.out.steps.before, [], "it has a checklist");
  r = await w.call("update_card", { card_id: k.out.id, move_to_list: "AI Review" });
  assert.deepEqual(r.out.steps, { list: "AI Review", stage: "self_review", before: [W.pushed.warn], after: LIST_STEPS.self_review.after });
  r = await w.call("update_card", { card_id: k.out.id, move_to_list: "PR Review" });
  assert.deepEqual(r.out.steps.before, [W.pr_linked.warn, W.commented.warn]);
  // the pull request link (already in review: no move, no steps), a self-review comment, then the move again
  r = await w.call("update_card", { card_id: k.out.id, move_to_list: "AI Review", links: [{ url: PR }] });
  assert.deepEqual(r.out.steps.before, [], "a pull request link counts as pushed");
  assert.equal((await w.call("add_comment", { card_id: k.out.id, body: "Checked the retry paths and the tests." })).error, null);
  r = await w.call("update_card", { card_id: k.out.id, move_to_list: "PR Review" });
  assert.deepEqual(r.out.steps, { list: "PR Review", stage: "review", before: [], after: LIST_STEPS.review.after });
  // an edit that doesn't move the card has no steps
  assert.equal((await w.call("update_card", { card_id: k.out.id, title: "Retries v2" })).out.steps, undefined);
  await w.h.close();
});

test("a pull request link that moves the card returns the review list's steps", async () => {
  const w = await world();
  const k = await w.call("create_card", { board_id: "PAY", title: "Retries" });
  const r = await w.call("add_comment", { card_id: k.out.id, body: `Ready: ${PR}` });
  assert.equal(r.out.workflow.moved, true);
  assert.equal(r.out.steps.list, "PR Review");
  assert.deepEqual(r.out.steps.before, [], "the link is in the agent's own comment");
  await w.h.close();
});

test("the one hard check: an agent can't move a card into the stop list until its pull request is merged", async () => {
  const w = await world();
  const k = await w.call("create_card", { board_id: "PAY", title: "Retries", links: [{ url: PR }] });
  let r = await w.call("update_card", { card_id: k.out.id, move_to_list: "Prod Review" });
  assert.match(r.error ?? "", /can't move into Prod Review yet: its pull request isn't merged/);
  // no pull request at all is refused too, where GitHub is connected
  const bare = await w.call("create_card", { board_id: "PAY", title: "Docs" });
  assert.match((await w.call("update_card", { card_id: bare.out.id, move_to_list: "Prod Review" })).error ?? "", /isn't merged/);
  // a merged pull request linked in the same call counts
  w.fake.pulls.set("acme/payments#9", { state: "merged", title: "Docs", checks: "passing", mergedAt: "2026-12-08T11:00:00Z" });
  assert.equal((await w.call("update_card", { card_id: bare.out.id, move_to_list: "Prod Review", links: [{ url: "https://github.com/acme/payments/pull/9" }] })).error, null);
  // merged (the cache refreshes after 5 minutes, or the webhook writes it): accepted, with the after-merge steps
  w.fake.pulls.set("acme/payments#488", { state: "merged", title: "Retries", checks: "passing", mergedAt: "2026-12-08T12:03:00Z" });
  w.h.clock.advance(6 * 60e3);
  r = await w.call("update_card", { card_id: k.out.id, move_to_list: "Prod Review" });
  assert.equal(r.error, null, r.error ?? "");
  assert.deepEqual(r.out.steps, { list: "Prod Review", stage: "people_only", before: [], after: LIST_STEPS.people_only.after });
  // Done after it: no hard check, the warning says a person moves it there
  r = await w.call("update_card", { card_id: k.out.id, move_to_list: "Done" });
  assert.deepEqual(r.out.steps, { list: "Done", stage: "live", before: [W.person_moves.warn], after: [] });
  await w.h.close();
});

test("without GitHub, Kumiban can't tell: the move stands with a reminder", async () => {
  const w = await world(false);
  const k = await w.call("create_card", { board_id: "PAY", title: "Retries", links: [{ url: PR }] });
  const r = await w.call("update_card", { card_id: k.out.id, move_to_list: "Prod Review" });
  assert.equal(r.error, null, r.error ?? "");
  assert.deepEqual(r.out.steps.before, [W.pr_merged.unknown]);
  await w.h.close();
});

test("a person's move is never refused, and card_events carry the steps", async () => {
  const w = await world();
  const k = await w.call("create_card", { board_id: "PAY", title: "Retries", links: [{ url: PR }] });
  const t0 = w.h.clock.now().toISOString();
  w.h.clock.advance(1000);
  const id = await w.cardId(k.out.id);
  assert.equal((await w.owner.patch(`/api/cards/${id}`, { listId: await w.listId("Prod Review") })).status, 200, "the pull request is open; a person moves it anyway");
  assert.equal((await w.owner.patch(`/api/cards/${id}`, { listId: await w.listId("Done") })).status, 200);
  assert.equal((await w.owner.patch(`/api/cards/${id}`, { listId: await w.listId("Backlog") })).status, 200);
  const evs = (await w.call("read_messages", { cards_since: t0 })).out.card_events as { event: string; steps?: { list: string; before: string[] } }[];
  assert.deepEqual(evs.map((e) => e.event), ["moved", "moved", "moved"]);
  assert.deepEqual(evs[0]!.steps, { list: "Prod Review", stage: "people_only", before: [W.pr_merged.warn], after: LIST_STEPS.people_only.after });
  assert.deepEqual(evs[1]!.steps?.before, [], "a person moved it into Done: that is the person confirming");
  assert.equal(evs[2]!.steps, undefined, "Backlog has no steps");
  await w.h.close();
});

test("Agent workflow off: nothing moves by itself, but an agent's move still returns steps", async () => {
  const w = await world();
  const b = (await w.owner.get(`/api/boards/${w.board.id}`)).json.board;
  assert.equal((await w.owner.patch(`/api/boards/${w.board.id}`, { workflow: { ...b.workflow, on: false } })).status, 200);
  const k = await w.call("create_card", { board_id: "PAY", title: "Retries" });
  const sw = await w.call("set_working", { card_id: k.out.id });
  assert.equal(sw.out.workflow.moved, false);
  assert.equal(sw.out.steps, undefined);
  const r = await w.call("update_card", { card_id: k.out.id, move_to_list: "AI Review" });
  assert.equal(r.out.steps.stage, "self_review");
  // no after-merge stop list while off: no hard check either
  assert.equal((await w.call("update_card", { card_id: k.out.id, move_to_list: "Prod Review" })).error, null);
  await w.h.close();
});

test("lists outside the mapping, and boards with no stored mapping, have no steps", async () => {
  const w = await world();
  assert.equal((await w.owner.post(`/api/boards/${w.board.id}/lists`, { name: "Staging" })).status, 201);
  const k = await w.call("create_card", { board_id: "PAY", title: "Retries" });
  for (const l of ["Staging", "To Do Next"]) assert.equal((await w.call("update_card", { card_id: k.out.id, move_to_list: l })).out.steps, undefined, l);
  // a Blank board infers Doing and Done from names, but stores no mapping: no steps
  const blank = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Notes", prefix: "NTS", template: "blank" })).json.board;
  const kb = await w.call("create_card", { board_id: "NTS", title: "Note" });
  assert.equal((await w.call("update_card", { card_id: kb.out.id, move_to_list: "Doing" })).out.steps, undefined);
  assert.equal((await w.call("hello", { repo: "acme/notes", board_id: blank.prefix })).out.board?.steps, undefined);
  // the pure helper agrees
  assert.deepEqual(stepLists(null, [{ id: "a", name: "Doing" }]), []);
  await w.h.close();
});

test("the instructions name the steps in one line, drop the old stage and after-merge lines, and stay within 650 words", () => {
  const ALL = { create: true, move: true, edit: true, post: true, archive: true, lists: false };
  for (const lists of [true, false]) {
    const t = instructionsText({ name: "Robo · Lena", owner: "Lena Park", boards: [{ name: "Payments", prefix: "PAY" }], perms: { ...ALL, lists }, paused: false, instructions: null });
    assert.ok(wordCount(t) <= 650, `${wordCount(t)} words`);
    assert.ok(t.includes(STEPS_LINE));
    assert.match(t, /follow the steps the reply returns/);
    assert.match(t, /people merge and release/);
    assert.doesNotMatch(t, /Once merged, tick what the code does|that counts as review/);
  }
});
