// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.6: text that looks like a secret is never saved, whether a person or an agent writes it. Covers every pattern,
// ordinary text that must still save, every scanned people route, both agent surfaces (MCP and REST), and that nothing
// was stored when a save was blocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { findSecret, findSecretIn, scansPath, secretMessage } from "../src/server/secret-scan.ts";

// Built at run time so no real-looking key sits in the repository as a literal.
const r = (n: number, c = "a1B2c3D4e5") => c.repeat(Math.ceil(n / c.length)).slice(0, n);
const U = (n: number) => r(n, "QWERTYUIOP0123456789");
const KEYS: [kind: string, key: string][] = [
  ["a private key", "-----BEGIN " + "RSA PRIVATE KEY-----\nMIIE" + r(40)],
  ["a private key", "-----BEGIN " + "OPENSSH PRIVATE KEY-----"],
  ["a private key", "-----BEGIN " + "PRIVATE KEY-----"],
  ["a Stripe secret key", "sk_" + "live_" + r(24)],
  ["a Stripe secret key", "sk_" + "test_" + r(24)],
  ["a Stripe secret key", "rk_" + "live_" + r(24)],
  ["a Stripe webhook secret", "whsec_" + r(32)],
  ["a GitHub token", "ghp_" + r(36)],
  ["a GitHub token", "gho_" + r(36)],
  ["a GitHub token", "ghs_" + r(36)],
  ["a GitHub token", "github_" + "pat_" + r(60)],
  ["an AWS access key", "AKIA" + U(16)],
  ["an AWS access key", "ASIA" + U(16)],
  ["a Slack token", "xoxb-" + r(24, "1234567890")],
  ["a Slack token", "xoxp-" + r(30)],
  ["an Anthropic API key", "sk-" + "ant-api03-" + r(40)],
  ["an OpenAI API key", "sk-" + "proj-" + r(48)],
  ["an OpenAI API key", "sk-" + r(48)],
  ["a Google API key", "AIza" + r(35)],
  ["a Kumiban agent token", "kbn_" + r(32)],
];

test("every pattern is found, alone and inside a sentence, and the message names it", () => {
  for (const [kind, key] of KEYS) {
    assert.equal(findSecret(key), kind, key.slice(0, 12));
    assert.equal(findSecret(`Use this: ${key} for prod.`), kind, `in a sentence: ${key.slice(0, 12)}`);
    assert.match(secretMessage(kind), new RegExp(`^This looks like ${kind}\\. Remove it and save again\\.`));
  }
});

test("ordinary text is not a secret", () => {
  for (const t of [
    "STRIPE_SECRET_KEY in Railway", "Set sk_live_ in the dashboard", "sk_test_short", "whsec_ is the prefix", "ghp_ tokens expire",
    "AKIA prefix means an access key", "xoxb- is a bot token", "sk-ant- keys live in the console", "kbn_ tokens are per agent",
    "-----BEGIN PUBLIC KEY-----", "-----BEGIN CERTIFICATE-----", "https://github.com/OGP-Labs/kumiban/pull/71",
    "Fix the sk-learn import", "task-1234567890abcdefghijklmnopqrstuvwxyz", "a".repeat(500), "",
    "The uuid 3f2b8c1e-9d4a-4f6b-8e2a-1c5d7e9f0a3b", "commit 5e8c1f9a7b3d2e4f6a8c0b1d3e5f7a9c2b4d6e8f",
  ]) assert.equal(findSecret(t), null, t);
});

test("findSecretIn walks objects and arrays, names the field, and skips file data", () => {
  const key = KEYS[3]![1];
  assert.deepEqual(findSecretIn({ title: "ok", description: key }), { kind: "a Stripe secret key", field: "description" });
  assert.deepEqual(findSecretIn({ add_items: [{ text: "ok" }, { text: key }] }), { kind: "a Stripe secret key", field: "add_items.1.text" });
  assert.deepEqual(findSecretIn({ links: [{ url: `https://x.test/?t=${key}` }] }), { kind: "a Stripe secret key", field: "links.0.url" });
  assert.equal(findSecretIn({ name: "a.txt", base64: Buffer.from(key).toString("base64") }), null);
  assert.equal(findSecretIn({ name: "a.txt", base64: key }), null, "base64 file data is not text");
  assert.equal(findSecretIn({ n: 3, ok: true, none: null, list: ["a", "b"] }), null);
  assert.deepEqual(findSecretIn(key), { kind: "a Stripe secret key", field: "text" });
});

test("scanned people paths: card, checklist, comment, decision, list, label, proposal, board, chat and memory writes", () => {
  for (const p of ["/api/cards/x", "/api/cards/x/comments", "/api/checklists/x/items", "/api/checklist-items/x", "/api/comments/x",
    "/api/decisions/x/messages", "/api/decisions/x/answer", "/api/lists/x/cards", "/api/labels/x", "/api/proposals/x/add-memory",
    "/api/boards/x", "/api/workspaces/w/boards", "/api/workspaces/w/chat/a/messages", "/api/workspaces/w/chat/a/sessions/s/messages",
    "/api/workspaces/w/memory", "/api/workspaces/w/memory/m"]) assert.ok(scansPath(p), p);
  for (const p of ["/api/auth/login", "/api/account", "/api/workspaces/w/webhooks", "/api/workspaces/w/imports", "/api/workspaces/w/agents",
    "/api/agents/x", "/api/workspaces/w/slack", "/api/workspaces/w/billing", "/api/workspaces/w", "/api/v1/cards"]) assert.ok(!scansPath(p), p);
});

function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const res = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (res.headers.get("mcp-session-id")) sid = res.headers.get("mcp-session-id")!;
    return res.json();
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const j = await rpc("tools/call", { name, arguments: args });
    const res = j.result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
  return { rpc, call };
}

async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" })).json.board;
  const full = (await owner.get(`/api/boards/${board.id}`)).json;
  const card = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card;
  const a = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" })).json;
  assert.equal((await owner.put(`/api/cards/${card.id}/agents/${a.agent.id}`)).status, 200);
  assert.equal((await owner.patch(`/api/boards/${board.id}`, { repo: "northwind/payments" })).status, 200);
  return { h, owner, ws, boardId: board.id as string, listId: full.lists[0].id as string, cardId: card.id as string, cardRef: card.ref as string, agentId: a.agent.id as string, token: a.token as string };
}

const KEY = () => "sk_" + "live_" + r(24);
const blocked = (res: { status: number; json: { error?: { code?: string; message?: string; field?: string } } }, field?: string) => {
  assert.equal(res.status, 400, JSON.stringify(res.json));
  const e = res.json.error ?? {};
  assert.equal(e.code, "secret_detected", JSON.stringify(res.json));
  assert.match(String(e.message), /^This looks like a Stripe secret key\. Remove it and save again\./);
  if (field) assert.equal(e.field, field);
};

test("people: every scanned write is blocked with the message, stores nothing, and the same write without the key saves", async () => {
  const w = await world();
  const o = w.owner;
  const before = (await o.get(`/api/cards/${w.cardId}`)).json;

  // card: create, title, description
  blocked(await o.post(`/api/lists/${w.listId}/cards`, { title: `Rotate ${KEY()}` }), "title");
  blocked(await o.patch(`/api/cards/${w.cardId}`, { description: `prod key ${KEY()}` }), "description");
  assert.equal((await o.patch(`/api/cards/${w.cardId}`, { description: "prod key: STRIPE_SECRET_KEY in Railway" })).status, 200);

  // comment: add and edit
  blocked(await o.post(`/api/cards/${w.cardId}/comments`, { body: `here ${KEY()}` }), "body");
  const c = await o.post(`/api/cards/${w.cardId}/comments`, { body: "key is in Railway" });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const commentId = c.json.comment?.id ?? c.json.id;
  blocked(await o.patch(`/api/comments/${commentId}`, { body: `actually ${KEY()}` }), "body");

  // checklist and its items
  blocked(await o.post(`/api/cards/${w.cardId}/checklists`, { title: KEY() }), "title");
  const cl = await o.post(`/api/cards/${w.cardId}/checklists`, { title: "Steps" });
  assert.equal(cl.status, 201, JSON.stringify(cl.json));
  const clId = cl.json.checklist?.id ?? cl.json.id;
  blocked(await o.post(`/api/checklists/${clId}/items`, { text: `use ${KEY()}` }), "text");

  // list and label names, board description
  blocked(await o.patch(`/api/lists/${w.listId}`, { name: KEY() }), "name");
  blocked(await o.post(`/api/boards/${w.boardId}/labels`, { name: KEY(), color: "red" }), "name");
  blocked(await o.patch(`/api/boards/${w.boardId}`, { description: KEY() }), "description");
  blocked(await o.post(`/api/workspaces/${w.ws}/boards`, { name: KEY() }), "name");

  // chat to an agent, and workspace memory
  blocked(await o.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: `deploy with ${KEY()}` }), "body");
  blocked(await o.post(`/api/workspaces/${w.ws}/memory`, { title: "Keys", type: "rule", scope: "workspace", why: KEY() }), "why");
  assert.equal((await o.post(`/api/workspaces/${w.ws}/memory`, { title: "Keys", type: "rule", scope: "workspace", why: "Name where it lives." })).status, 201);

  // nothing blocked was stored
  const after = (await o.get(`/api/cards/${w.cardId}`)).json;
  const dump = JSON.stringify(after);
  assert.ok(!dump.includes("sk_live_"), "no key on the card, its comments or checklists");
  assert.equal(after.card.description, "prod key: STRIPE_SECRET_KEY in Railway");
  assert.notEqual(JSON.stringify(before), dump);
  const chat = JSON.stringify((await o.get(`/api/workspaces/${w.ws}/chat/${w.agentId}`)).json);
  assert.ok(!chat.includes("sk_live_"), "no key in chat");
  const mem = JSON.stringify((await o.get(`/api/workspaces/${w.ws}/memory`)).json);
  assert.ok(!mem.includes("sk_live_"), "no key in memory");
});

test("people: settings are not scanned (a webhook URL may carry a token)", async () => {
  const w = await world();
  // a webhook endpoint's URL may carry a token; webhooks are settings, not scanned
  const hook = await w.owner.post(`/api/workspaces/${w.ws}/webhooks`, { url: `https://example.test/in?token=${KEY()}`, events: ["card.created"] });
  assert.notEqual(hook.json?.error?.code, "secret_detected", JSON.stringify(hook.json));
});

test("agents over MCP: create_card, update_card, add_comment, ask_person, send_message and propose_memory are blocked; nothing is stored", async () => {
  const w = await world();
  const m = mcp(w.h, w.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } });
  assert.equal((await m.call("hello", { repo: "northwind/payments", branch: "main", task: "refunds" })).error, null);

  const cases: [tool: string, args: Record<string, unknown>, field: string][] = [
    ["create_card", { title: "Rotate keys", description: `old ${KEY()}` }, "description"],
    ["create_card", { title: "Steps", add_items: [{ text: "ok" }, { text: KEY() }] }, "add_items.1.text"],
    ["update_card", { card_id: w.cardRef, description: KEY() }, "description"],
    ["update_card", { card_id: w.cardRef, links: [{ url: `https://x.test/?t=${KEY()}` }] }, "links.0.url"],
    ["add_comment", { card_id: w.cardRef, body: `token ${"ghp_" + r(36)}` }, "body"],
    ["ask_person", { card_id: w.cardRef, question: "Which key?", context: KEY() }, "context"],
    ["send_message", { body: `here ${"AKIA" + U(16)}` }, "body"],
    ["propose_memory", { title: "Keys", type: "rule", scope: "workspace", why: "-----BEGIN " + "PRIVATE KEY-----" }, "why"],
  ];
  for (const [tool, args, field] of cases) {
    const res = await m.call(tool, args);
    assert.ok(res.error, `${tool} should be blocked`);
    assert.match(res.error!, new RegExp(`^${field.replace(/\./g, "\\.")}: This looks like `), `${tool}: ${res.error}`);
    assert.match(res.error!, /Remove it and save again\./);
  }

  // the same calls without a key work
  assert.equal((await m.call("add_comment", { card_id: w.cardRef, body: "Key is STRIPE_SECRET_KEY in Railway" })).error, null);
  const made = await m.call("create_card", { title: "Rotate keys", description: "See Railway" });
  assert.equal(made.error, null, made.error ?? "");

  // nothing with a key was stored
  const card = JSON.stringify((await w.owner.get(`/api/cards/${w.cardId}`)).json);
  for (const bad of ["sk_live_", "ghp_", "AKIA", "PRIVATE KEY"]) assert.ok(!card.includes(bad), bad);
  const board = JSON.stringify((await w.owner.get(`/api/boards/${w.boardId}`)).json);
  assert.ok(!board.includes("sk_live_"), "no card was made with a key");
});

test("agents over REST (/api/v1): the same check applies", async () => {
  const w = await world();
  const req = (method: string, path: string, body: unknown) => w.h.app.request(`/api/v1${path}`, { method, headers: { authorization: `Bearer ${w.token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  await req("POST", "/hello", { repo: "northwind/payments", branch: "main", task: "refunds" });
  const res = await req("POST", `/cards/${w.cardRef}/comments`, { body: `key ${"xoxb-" + r(24, "1234567890")}` });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /This looks like a Slack token/);
  const ok = await req("POST", `/cards/${w.cardRef}/comments`, { body: "The Slack token is in Railway" });
  assert.equal(ok.status, 201, await ok.text());
});

test("source: both gates are wired", async () => {
  const fs = await import("node:fs");
  assert.match(fs.readFileSync("src/server/http.ts", "utf8"), /if \(scansPath\(c\.req\.path\)\) \{ const s = findSecretIn\(r\.data\); if \(s\) return fail\(400, "secret_detected"/);
  assert.match(fs.readFileSync("src/server/agents/core.ts", "utf8"), /const s = findSecretIn\(r\.data\);[^\n]*\n\s*if \(s\) throw new AgentError\(400, `\$\{s\.field\}: \$\{secretMessage\(s\.kind\)\}`\);/);
});
