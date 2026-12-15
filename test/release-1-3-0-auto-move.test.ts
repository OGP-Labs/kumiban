// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: cards move themselves. A pull request link on a card (agent or person) is the review stage; one PR
// links to many cards (card_ids, ids in the link title); the workflow-off message; GitHub's signed pull_request
// webhook (opened, merged, closed, duplicates, other workspaces, bad signatures). GitHub is faked: no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { activityEvents, boards, cardLinks, githubDeliveries, githubInstallations } from "../src/server/db/schema.ts";
import { githubFrom } from "../src/server/env.ts";
import { FakeGitHub } from "../src/server/github.ts";
import { seal } from "../src/server/notify/slack.ts";
import { WORKFLOW_OFF } from "../src/shared/workflow.ts";

const PEM = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const SECRET = "test-only-webhook-secret";
const GITHUB = githubFrom({ GITHUB_APP_ID: "123456", GITHUB_APP_SLUG: "kumiban-test", GITHUB_APP_PRIVATE_KEY: PEM, GITHUB_CLIENT_ID: "Iv1.test", GITHUB_CLIENT_SECRET: "test-only", GITHUB_TOKEN_KEY: crypto.randomBytes(32).toString("base64"), GITHUB_WEBHOOK_SECRET: SECRET })!;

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

async function world(o: { webhook?: boolean } = {}) {
  // the installation's repositories: the webhook acts only on these (1.3.0 review)
  const gh = new FakeGitHub();
  gh.repos = [{ repo: "acme/pay", private: true, pushedAt: null }];
  const h = await harness({ github: o.webhook === false ? { ...GITHUB, webhookSecret: null } : GITHUB }, undefined, undefined, undefined, undefined, gh);
  const { b: owner, workspaceId: ws } = await setUp(h);
  const mk = async (name: string, prefix: string, template?: string) => {
    const b = (await owner.post(`/api/workspaces/${ws}/boards`, { name, prefix, ...(template ? { template } : {}) })).json.board;
    const full = (await owner.get(`/api/boards/${b.id}`)).json;
    return { id: b.id as string, lists: full.lists as { id: string; name: string }[] };
  };
  const pay = await mk("Payments", "PAY", "code_review");
  const ops = await mk("Ops", "OPS", "code_review");
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  return { h, owner, ws, pay, ops, m, gh };
}
type W = Awaited<ReturnType<typeof world>>;
type Bd = W["pay"];
const lid = (b: Bd, name: string) => b.lists.find((l) => l.name === name)!.id;
const newCard = async (w: W, b: Bd, list: string, title = "Refund flow") => (await w.owner.post(`/api/lists/${lid(b, list)}/cards`, { title })).json.card as { id: string; ref: string };
const listOf = async (w: W, b: Bd, id: string) => ((await w.owner.get(`/api/boards/${b.id}`)).json.cards as { id: string; listId: string }[]).find((k) => k.id === id)!.listId;
const PR = "https://github.com/acme/pay/pull/7";

/* ---------- links ---------- */
test("an agent's pull request link on a card moves it to review; a second card by card_ids and one named in the title move too", async () => {
  const w = await world();
  const a = await newCard(w, w.pay, "Doing", "A"), b = await newCard(w, w.pay, "Doing", "B"), c = await newCard(w, w.ops, "To Do Next", "C"), d = await newCard(w, w.pay, "Doing", "D");
  const r = await w.m.call("update_card", { card_id: a.ref, links: [{ url: PR, title: `${d.ref}: refunds`, card_ids: [b.ref, c.ref] }] });
  assert.equal(r.error, null, r.error ?? "");
  assert.equal(r.out.workflow.to, "PR Review");
  for (const k of [a, b, d]) assert.equal(await listOf(w, w.pay, k.id), lid(w.pay, "PR Review"), k.ref);
  assert.equal(await listOf(w, w.ops, c.id), lid(w.ops, "PR Review"));
  const also = r.out.also_linked as { card_id: string; linked: number }[];
  assert.deepEqual(also.map((x) => x.card_id).sort(), [b.ref, c.ref, d.ref].sort());
  for (const k of [a, b, c, d]) assert.equal((await w.h.db.select().from(cardLinks).where(eq(cardLinks.cardId, k.id))).length, 1, k.ref);
  // an unknown card id fails the whole call before anything is written
  const e = await newCard(w, w.pay, "Doing", "E");
  const bad = await w.m.call("update_card", { card_id: e.ref, links: [{ url: "https://github.com/acme/pay/pull/8", card_ids: ["PAY-999"] }] });
  assert.match(bad.error ?? "", /PAY-999/);
  assert.equal((await w.h.db.select().from(cardLinks).where(eq(cardLinks.cardId, e.id))).length, 0);
  // create_card with a PR link: made, then moved to review
  const made = await w.m.call("create_card", { board_id: "PAY", list_id: "Doing", title: "F", links: [{ url: "https://github.com/acme/pay/pull/9" }] });
  assert.equal(made.out.workflow.to, "PR Review");
  await w.h.close();
});

test("an agent's PR link never moves a card past review, nor into the people-only list", async () => {
  const w = await world();
  const k = await newCard(w, w.pay, "Prod Review", "Shipped");
  const r = await w.m.call("update_card", { card_id: k.ref, links: [{ url: PR }] });
  assert.equal(r.out.workflow.moved, false);
  assert.equal(await listOf(w, w.pay, k.id), lid(w.pay, "Prod Review"));
  const s = await w.m.call("set_working", { card_id: k.ref, stage: "review" });
  assert.equal(s.out.workflow.moved, false);
  await w.h.close();
});

test("a person adding a PR link moves the card to review; a plain link doesn't", async () => {
  const w = await world();
  const k = await newCard(w, w.pay, "Doing");
  const plain = await w.owner.post(`/api/cards/${k.id}/links`, { url: "https://example.com/spec" });
  assert.equal(plain.status, 201); assert.equal(plain.json.workflow, undefined);
  assert.equal(await listOf(w, w.pay, k.id), lid(w.pay, "Doing"));
  const pr = await w.owner.post(`/api/cards/${k.id}/links`, { url: PR });
  assert.equal(pr.status, 201, JSON.stringify(pr.json));
  assert.equal(pr.json.workflow.moved, true);
  assert.equal(await listOf(w, w.pay, k.id), lid(w.pay, "PR Review"));
  await w.h.close();
});

test("Agent workflow off: nothing moves, and the stage reply and hello say so", async () => {
  const w = await world();
  const board = (await w.owner.get(`/api/boards/${w.pay.id}`)).json.board;
  assert.equal((await w.owner.patch(`/api/boards/${w.pay.id}`, { workflow: { ...board.workflow, on: false } })).status, 200);
  const k = await newCard(w, w.pay, "Doing");
  const r = await w.m.call("update_card", { card_id: k.ref, links: [{ url: PR }] });
  assert.equal(r.out.workflow.moved, false); assert.equal(r.out.workflow.reason, WORKFLOW_OFF);
  assert.equal((await w.m.call("set_working", { card_id: k.ref, stage: "review" })).out.workflow.reason, WORKFLOW_OFF);
  assert.equal(await listOf(w, w.pay, k.id), lid(w.pay, "Doing"));
  const hi = await w.m.call("hello", { repo: "acme/pay", branch: "main", board_id: "PAY" });
  assert.equal(hi.out.board.agent_workflow, false);
  assert.equal(hi.out.board.agent_workflow_note, WORKFLOW_OFF);
  const on = await w.m.call("hello", { repo: "acme/pay", branch: "main", board_id: "OPS" });
  assert.equal(on.out.board.agent_workflow, true); assert.equal(on.out.board.agent_workflow_note, undefined);
  await w.h.close();
});

/* ---------- the GitHub webhook ---------- */
const sign = (raw: string, secret = SECRET) => `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;
async function hook(h: H, payload: unknown, o: { event?: string; delivery?: string; secret?: string; sig?: string } = {}) {
  const raw = JSON.stringify(payload);
  // no Origin header: the webhook is outside the CSRF check
  const r = await h.app.request("/api/github/webhook", { method: "POST", headers: { "content-type": "application/json", "x-github-event": o.event ?? "pull_request", "x-github-delivery": o.delivery ?? crypto.randomUUID(), "x-hub-signature-256": o.sig ?? sign(raw, o.secret) }, body: raw });
  return { status: r.status, json: r.status === 200 ? await r.json() : null };
}
const pr = (action: string, o: { n?: number; title?: string; body?: string; merged?: boolean; draft?: boolean; inst?: number; repo?: string; author?: string } = {}) => ({
  action, installation: { id: o.inst ?? 4242 }, repository: { full_name: o.repo ?? "Acme/Pay" },
  pull_request: { html_url: `https://github.com/acme/pay/pull/${o.n ?? 7}`, number: o.n ?? 7, title: o.title ?? "Refunds", body: o.body ?? null, merged: o.merged ?? false, draft: o.draft ?? false, author_association: o.author ?? "MEMBER" },
});
async function connect(h: H, ws: string, inst = "4242") {
  const now = new Date();
  await h.db.insert(githubInstallations).values({ workspaceId: ws, installationIdEnc: seal(GITHUB.tokenKey, inst), accountLogin: "acme", accountType: "Organization", createdAt: now, updatedAt: now });
}

test("webhook: off without the secret; a bad signature is 401; other events 204", async () => {
  const off = await world({ webhook: false });
  assert.equal((await hook(off.h, pr("opened"))).status, 404);
  await off.h.close();
  const w = await world();
  assert.equal((await hook(w.h, pr("opened"), { secret: "wrong" })).status, 401);
  assert.equal((await hook(w.h, pr("opened"), { sig: "sha256=zz" })).status, 401);
  assert.equal((await hook(w.h, pr("opened"), { sig: "" })).status, 401);
  assert.equal((await hook(w.h, { zen: "hi" }, { event: "ping" })).status, 204);
  assert.equal((await hook(w.h, pr("labeled"))).status, 204);
  assert.equal((await hook(w.h, pr("opened", { draft: true }))).status, 204);
  assert.equal((await w.h.db.select().from(githubDeliveries)).length, 0);
  await w.h.close();
});

test("webhook: opened moves linked and named cards to review; merged moves on; closed only notes; duplicates do nothing", async () => {
  const w = await world();
  await connect(w.h, w.ws);
  await w.h.db.update(boards).set({ repo: "acme/pay" }).where(eq(boards.id, w.pay.id));
  const linked = await newCard(w, w.ops, "Doing", "Linked elsewhere");
  assert.equal((await w.owner.post(`/api/cards/${linked.id}/links`, { url: PR })).status, 201); // the person's link moves it already
  assert.equal((await w.owner.patch(`/api/cards/${linked.id}`, { listId: lid(w.ops, "Doing") })).status, 200);
  const named = await newCard(w, w.pay, "Doing", "Named"), other = await newCard(w, w.ops, "Doing", "Not on the linked board");
  w.h.clock.advance(11 * 60e3); // past the person's move-back hold
  // someone without write access naming a card in their PR moves nothing (a public repository takes anyone's PR)
  const outsider = await hook(w.h, pr("opened", { body: `Fixes ${named.ref}`, n: 70, author: "NONE" }));
  assert.deepEqual(outsider.json.cards, []);
  assert.equal(await listOf(w, w.pay, named.id), lid(w.pay, "Doing"));
  const body = `Fixes ${named.ref} and ${other.ref.replace(/^OPS/, "OPS")}`;
  const op = await hook(w.h, pr("opened", { body }), { delivery: "d-1" });
  assert.equal(op.status, 200, JSON.stringify(op.json));
  assert.equal(await listOf(w, w.pay, named.id), lid(w.pay, "PR Review"));
  assert.equal(await listOf(w, w.ops, linked.id), lid(w.ops, "PR Review"));
  // OPS isn't linked to acme/pay: a card id named in the PR there is ignored
  assert.equal(await listOf(w, w.ops, other.id), lid(w.ops, "Doing"));
  // the named card got the PR as a link, by GitHub; moves are by the system actor, "GitHub"
  const lk = await w.h.db.select().from(cardLinks).where(eq(cardLinks.cardId, named.id));
  assert.equal(lk.length, 1); assert.equal(lk[0]!.addedByType, "system");
  const mv = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, named.id), eq(activityEvents.type, "card_moved")));
  assert.equal(mv.at(-1)!.actorType, "system"); assert.equal((mv.at(-1)!.payload as { by: string }).by, "GitHub");
  // the same delivery again does nothing
  const dup = await hook(w.h, pr("opened", { body }), { delivery: "d-1" });
  assert.equal(dup.json.duplicate, true);
  // merged: on to the list after review (Prod Review)
  const mg = await hook(w.h, pr("closed", { body, merged: true }), { delivery: "d-2" });
  assert.equal(mg.status, 200);
  assert.equal(await listOf(w, w.pay, named.id), lid(w.pay, "Prod Review"));
  assert.equal(await listOf(w, w.ops, linked.id), lid(w.ops, "Prod Review"));
  // closed without merging: a note, no move
  const k2 = await newCard(w, w.pay, "Doing", "Closed one");
  const cl = await hook(w.h, pr("closed", { n: 11, body: `For ${k2.ref}` }), { delivery: "d-3" });
  assert.equal(cl.status, 200);
  assert.equal(await listOf(w, w.pay, k2.id), lid(w.pay, "Doing"));
  const note = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, k2.id), eq(activityEvents.type, "github_pr")));
  assert.equal(note.length, 1); assert.equal((note[0]!.payload as { action: string }).action, "closed");
  await w.h.close();
});

test("webhook: merged with no list after review only notes; workflow off moves nothing", async () => {
  const w = await world();
  await connect(w.h, w.ws);
  await w.h.db.update(boards).set({ repo: "acme/pay" }).where(eq(boards.id, w.pay.id));
  const board = (await w.owner.get(`/api/boards/${w.pay.id}`)).json.board;
  await w.owner.patch(`/api/boards/${w.pay.id}`, { workflow: { ...board.workflow, on: false } });
  const k = await newCard(w, w.pay, "Doing");
  assert.equal((await hook(w.h, pr("opened", { title: `${k.ref} refunds` }))).status, 200);
  assert.equal(await listOf(w, w.pay, k.id), lid(w.pay, "Doing"));
  const n = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, k.id), eq(activityEvents.type, "github_pr")));
  assert.equal((n[0]!.payload as { reason: string }).reason, WORKFLOW_OFF);
  // review mapped to the last list: nothing after it
  const last = w.pay.lists.at(-1)!.id;
  await w.owner.patch(`/api/boards/${w.pay.id}`, { workflow: { on: true, working: null, self_review: null, review: last, people_only: null } });
  const mg = await hook(w.h, pr("closed", { title: `${k.ref} refunds`, merged: true }));
  assert.equal(mg.json.cards[0].moved, false);
  assert.equal(await listOf(w, w.pay, k.id), lid(w.pay, "Doing"));
  await w.h.close();
});

test("webhook: an installation acts only on its own workspace", async () => {
  const w = await world();
  await connect(w.h, w.ws, "4242");
  // a second workspace (the same person owns it; the installation is still only the first one's)
  const owner2 = w.owner, r2 = (await owner2.post("/api/workspaces", { name: "Other team" })).json, ws2 = (r2.workspace?.id ?? r2.id) as string;
  const b2 = (await owner2.post(`/api/workspaces/${ws2}/boards`, { name: "Payments", prefix: "PAY", template: "code_review" })).json.board;
  const ls2 = (await owner2.get(`/api/boards/${b2.id}`)).json.lists as { id: string; name: string }[];
  await w.h.db.update(boards).set({ repo: "acme/pay" }).where(eq(boards.id, b2.id));
  const k2 = (await owner2.post(`/api/lists/${ls2.find((l) => l.name === "Doing")!.id}/cards`, { title: "Theirs" })).json.card;
  assert.equal((await owner2.post(`/api/cards/${k2.id}/links`, { url: PR })).status, 201);
  await owner2.patch(`/api/cards/${k2.id}`, { listId: ls2.find((l) => l.name === "Doing")!.id });
  w.h.clock.advance(11 * 60e3);
  // installation 4242 is the first workspace's; the other workspace's linked card and named card stay
  const r = await hook(w.h, pr("opened", { body: `${k2.ref}` }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.cards, []);
  const cards2 = (await owner2.get(`/api/boards/${b2.id}`)).json.cards as { id: string; listId: string }[];
  assert.equal(cards2.find((k) => k.id === k2.id)!.listId, ls2.find((l) => l.name === "Doing")!.id);
  // an installation nobody connected does nothing
  assert.deepEqual((await hook(w.h, pr("opened", { inst: 77 }))).json.cards, []);
  await w.h.close();
});

test("webhook (1.3.0 review): an event for a repository the installation doesn't list is ignored", async () => {
  const w = await world();
  await connect(w.h, w.ws, "4242");
  const k = await newCard(w, w.pay, "Doing");
  assert.equal((await w.owner.post(`/api/cards/${k.id}/links`, { url: "https://github.com/other/secret/pull/7" })).status, 201);
  await w.owner.patch(`/api/cards/${k.id}`, { listId: lid(w.pay, "Doing") });
  const before = await listOf(w, w.pay, k.id);
  const r = await hook(w.h, { ...pr("opened"), repository: { full_name: "other/secret" }, pull_request: { ...pr("opened").pull_request, html_url: "https://github.com/other/secret/pull/7" } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.cards, []);
  assert.equal(await listOf(w, w.pay, k.id), before);
  const notes = await w.h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, k.id), eq(activityEvents.type, "github_pr")));
  assert.equal(notes.length, 0);
  await w.h.close();
});
