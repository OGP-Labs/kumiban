// SPDX-License-Identifier: FSL-1.1-MIT
// 1.3.2 (SPEC "GitHub — A8"): pull request status chips. A GitHub pull request on a card link or a decision's
// `pr` shows its state and checks, read through the workspace's GitHub App installation (FakeGitHub: no network), only
// for a repository it covers; cached, refreshed after 5 minutes or on a pull_request webhook event. Without GitHub the
// answer has no status.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { githubFrom } from "../src/server/env.ts";
import { FakeGitHub, checksOf } from "../src/server/github.ts";

const PEM = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const SECRET = "test-webhook-secret";
const GITHUB = githubFrom({ GITHUB_APP_ID: "123456", GITHUB_APP_SLUG: "kumiban-test", GITHUB_APP_PRIVATE_KEY: PEM, GITHUB_CLIENT_ID: "Iv1.test", GITHUB_CLIENT_SECRET: "test-only", GITHUB_TOKEN_KEY: crypto.randomBytes(32).toString("base64"), GITHUB_WEBHOOK_SECRET: SECRET })!;
const PR1 = "https://github.com/acme/payments/pull/488", PR2 = "https://github.com/acme/payments/pull/491", OTHER = "https://github.com/someone/else/pull/7";

function mcp(h: { app: H["app"] }, token: string) {
  let n = 0;
  return async (name: string, args: Record<string, unknown> = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } }) });
    const res = (await r.json()).result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
}
async function world(connected = true) {
  const fake = new FakeGitHub();
  fake.pulls.set("acme/payments#488", { state: "draft", title: "Queue-based retries", checks: "passing" });
  fake.pulls.set("acme/payments#491", { state: "open", title: "Dead-letter page", checks: "failing" });
  const h = await harness({ github: GITHUB }, undefined, undefined, undefined, undefined, fake);
  const { b: owner, workspaceId: ws } = await setUp(h);
  if (connected) {
    const st = new URL((await owner.get(`/api/workspaces/${ws}/github/install`)).json.url).searchParams.get("state") ?? "";
    const r = await h.app.request(`/api/github/callback?${new URLSearchParams({ installation_id: "4242", setup_action: "install", code: "good-code", state: st })}`, { headers: { cookie: owner.cookie } });
    assert.equal(r.status, 302);
  }
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board;
  const lists = (await owner.get(`/api/boards/${board.id}`)).json.lists;
  const card = (await owner.post(`/api/lists/${lists[0].id}/cards`, { title: "Retries" })).json.card;
  for (const url of [PR1, PR2, OTHER, "https://figma.com/file/x"]) assert.equal((await owner.post(`/api/cards/${card.id}/links`, { url })).status, 201);
  const call = mcp(h, (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Bot", client: "claude_code" })).json.token);
  return { h, fake, owner, ws, board, card, call };
}
const sign = (raw: string) => `sha256=${crypto.createHmac("sha256", SECRET).update(raw).digest("hex")}`;
async function hook(h: H, action: string, n: number) {
  const raw = JSON.stringify({ action, installation: { id: 4242 }, repository: { full_name: "acme/payments" }, pull_request: { html_url: `https://github.com/acme/payments/pull/${n}`, number: n, title: "x", draft: false, merged: false } });
  return h.app.request("/api/github/webhook", { method: "POST", headers: { "content-type": "application/json", "x-github-event": "pull_request", "x-github-delivery": crypto.randomUUID(), "x-hub-signature-256": sign(raw) }, body: raw });
}

test("checks: any failure fails, anything running is pending, all done is passing, none is null", () => {
  assert.equal(checksOf([{ status: "completed", conclusion: "success" }], { state: "success", total: 1 }), "passing");
  assert.equal(checksOf([{ status: "completed", conclusion: "success" }, { status: "completed", conclusion: "failure" }], { total: 0 }), "failing");
  assert.equal(checksOf([{ status: "in_progress", conclusion: null }], { total: 0 }), "pending");
  assert.equal(checksOf([], { state: "pending", total: 2 }), "pending");
  assert.equal(checksOf([], { state: "error", total: 1 }), "failing");
  assert.equal(checksOf([{ status: "completed", conclusion: "skipped" }], { state: "pending", total: 0 }), "passing", "a combined status with no statuses says nothing");
  assert.equal(checksOf([], { state: "pending", total: 0 }), null);
});

test("card links: state and checks for covered repositories, cached, refreshed when old or on a webhook event", async () => {
  const w = await world();
  const r = await w.owner.get(`/api/cards/${w.card.id}/pr-status`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.github, true);
  assert.deepEqual(Object.keys(r.json.statuses).sort(), [PR1, PR2, OTHER].sort(), "GitHub pull requests only");
  assert.deepEqual([r.json.statuses[PR1].state, r.json.statuses[PR1].checks, r.json.statuses[PR1].title], ["draft", "passing", "Queue-based retries"]);
  assert.deepEqual([r.json.statuses[PR2].state, r.json.statuses[PR2].checks], ["open", "failing"]);
  assert.equal(r.json.statuses[OTHER], null, "a repository the installation doesn't cover: no status, never asked");
  assert.ok(!w.fake.calls.some((c) => c.startsWith("pullStatus:someone/")));
  assert.ok(w.fake.perms.some((p) => p?.pull_requests === "read" && p?.checks === "read" && p?.statuses === "read"), "the token asks for read access to pull requests and checks");

  // cached: a second read within 5 minutes asks GitHub nothing
  w.fake.pulls.set("acme/payments#488", { state: "open", title: "Queue-based retries", checks: "pending" });
  const before = w.fake.calls.filter((c) => c.startsWith("pullStatus")).length;
  assert.equal((await w.owner.get(`/api/cards/${w.card.id}/pr-status`)).json.statuses[PR1].state, "draft");
  assert.equal(w.fake.calls.filter((c) => c.startsWith("pullStatus")).length, before);
  // a webhook event for #488 drops it: the next read fetches that one only
  assert.equal((await hook(w.h, "ready_for_review", 488)).status, 200);
  const r2 = (await w.owner.get(`/api/cards/${w.card.id}/pr-status`)).json;
  assert.deepEqual([r2.statuses[PR1].state, r2.statuses[PR1].checks], ["open", "pending"]);
  assert.equal(w.fake.calls.filter((c) => c.startsWith("pullStatus")).length, before + 1);
  // older than 5 minutes: read again; GitHub failing keeps the last known status
  const boardCard = async () => (await w.owner.get(`/api/boards/${w.card.boardId}`)).json.cards.find((k: { id: string }) => k.id === w.card.id);
  assert.equal((await boardCard()).prMergedAt, null, "nothing merged yet");
  w.fake.pulls.set("acme/payments#491", { state: "merged", title: "Dead-letter page", checks: "passing", mergedAt: "2026-12-03T10:00:00Z" });
  w.h.clock.advance(6 * 60e3);
  assert.equal((await w.owner.get(`/api/cards/${w.card.id}/pr-status`)).json.statuses[PR2].state, "merged");
  assert.equal((await boardCard()).prMergedAt, "2026-12-03T10:00:00.000Z", "the board's card data carries the merge date (\"Merged Dec 3\")");
  w.fake.fail = true;
  w.h.clock.advance(6 * 60e3);
  assert.equal((await w.owner.get(`/api/cards/${w.card.id}/pr-status`)).json.statuses[PR2].state, "merged", "the last known status when GitHub doesn't answer");

  // someone who can't see the card gets 404
  const priv = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private" })).json.board;
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/invitations`, { email: "gus@example.test", role: "guest", boardId: priv.id })).status, 201);
  const guest = browser(w.h);
  assert.equal((await guest.post(`/api/invitations/${linkToken(w.h, "gus@example.test", "invite")}/accept`, { name: "Gus", password: "a long passphrase" })).status, 200);
  assert.equal((await guest.get(`/api/cards/${w.card.id}/pr-status`)).status, 404);
  await w.h.close();
});

test("decisions: ask_person and update_decision set pr; its status for people who see the decision", async () => {
  const w = await world();
  const bad = await w.call("ask_person", { card_id: w.card.ref, question: "Ship?", options: [{ label: "Yes" }], wait_seconds: 0, pr: "https://example.test/pull/1" });
  assert.match(String(bad.error), /pr must be a GitHub pull request URL/);
  const q = await w.call("ask_person", { card_id: w.card.ref, question: "Ship?", options: [{ label: "Yes" }], wait_seconds: 0, pr: PR2 });
  assert.equal(q.error, null, q.error ?? "");
  const id = q.out.decision_id as string;
  assert.equal((await w.call("get_decision", { decision_id: id })).out.pr, PR2);
  const d = (await w.owner.get(`/api/decisions/${id}`)).json.decision;
  assert.equal(d.pr, PR2);
  const s = (await w.owner.get(`/api/decisions/${id}/pr-status`)).json;
  assert.deepEqual([s.statuses[PR2].state, s.statuses[PR2].checks, s.statuses[PR2].title], ["open", "failing", "Dead-letter page"]);
  // pr alone: no status change
  const u = await w.call("update_decision", { decision_id: id, pr: PR1 });
  assert.equal(u.error, null, u.error ?? "");
  assert.equal(u.out.pr, PR1);
  assert.equal(u.out.status, "open");
  assert.equal((await w.call("update_decision", { decision_id: id, pr: null })).out.pr, null, "cleared");
  assert.match(String((await w.call("update_decision", { decision_id: id })).error), /status or pr is required/);
  assert.equal((await w.call("update_decision", { decision_id: id, status: "withdrawn", pr: PR1 })).out.pr, PR1);
  await w.h.close();
});

test("without GitHub connected: no status, GitHub is never asked", async () => {
  const w = await world(false);
  const r = (await w.owner.get(`/api/cards/${w.card.id}/pr-status`)).json;
  assert.equal(r.github, false);
  assert.deepEqual(r.statuses, { [PR1]: null, [PR2]: null, [OTHER]: null });
  assert.ok(!w.fake.calls.some((c) => c.startsWith("pullStatus") || c.startsWith("installationToken")));
  await w.h.close();
});

// 1.20.0: the card faces' pull request chips come for the whole board in one request
test("board pull request chips: one request per board, each card's newest pull request link, only for people who see the board", async () => {
  const w = await world();
  const lists = (await w.owner.get(`/api/boards/${w.board.id}`)).json.lists;
  const two = (await w.owner.post(`/api/lists/${lists[0].id}/cards`, { title: "Dead letters" })).json.card;
  const three = (await w.owner.post(`/api/lists/${lists[0].id}/cards`, { title: "No pull request" })).json.card;
  assert.equal((await w.owner.post(`/api/cards/${two.id}/links`, { url: PR1 })).status, 201);
  await new Promise((r) => setTimeout(r, 5)); // the link added later is the newest
  assert.equal((await w.owner.post(`/api/cards/${two.id}/links`, { url: PR2 })).status, 201);
  assert.equal((await w.owner.post(`/api/cards/${three.id}/links`, { url: "https://figma.com/file/y" })).status, 201);
  const r = await w.owner.get(`/api/boards/${w.board.id}/pr-status`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.github, true);
  assert.deepEqual([r.json.cards[two.id].number, r.json.cards[two.id].state, r.json.cards[two.id].checks], [491, "open", "failing"], "the newest pull request link");
  assert.ok(!(three.id in r.json.cards), "no pull request link: no chip");
  assert.ok(Object.keys(r.json.cards).every((id) => [w.card.id, two.id].includes(id)));
  // someone outside the workspace gets nothing
  const stranger = browser(w.h);
  await stranger.post("/api/auth/signup", { name: "Sam Stone", email: "sam@example.test", password: "a long passphrase" });
  assert.equal(((await stranger.get(`/api/boards/${w.board.id}/pr-status`)).status) >= 400, true);
  await w.h.close();
});

test("board pull request chips without GitHub: no statuses and no GitHub call", async () => {
  const w = await world(false);
  const r = await w.owner.get(`/api/boards/${w.board.id}/pr-status`);
  assert.deepEqual(r.json, { github: false, cards: {} });
  assert.ok(!w.fake.calls.some((c) => c.startsWith("pullStatus") || c.startsWith("installationToken")));
  await w.h.close();
});
