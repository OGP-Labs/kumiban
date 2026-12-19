// SPDX-License-Identifier: FSL-1.1-MIT
// Close-out integrations: outgoing webhooks (signing, private targets refused, retries then auto-disable, workspace
// scoping), the kumiban://inbox MCP resource, agent pictures, and pasted Kumiban links resolved only for people who
// can see them. No network: webhook HTTP goes through FakeWebhooks.
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { webhookDeliveries, webhooks } from "../src/server/db/schema.ts";
import { BACKOFF_MS, FakeWebhooks, MAX_ATTEMPTS, checkUrl, deliverWebhooks, httpWebhooks, isPrivateAddress, sign, verifySignature } from "../src/server/webhooks.ts";
import { parseLink } from "../src/server/routes/links.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: "Marek Example", password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return b;
}
function mcp(h: H, token: string) {
  let n = 0;
  return async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    return r.json() as Promise<any>;
  };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" });
  const boardId = r.json.board.id as string;
  const lists = (await owner.get(`/api/boards/${boardId}`)).json.lists as { id: string }[];
  const s = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private" });
  const secretLists = (await owner.get(`/api/boards/${s.json.board.id}`)).json.lists as { id: string }[];
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  return { h, owner, ws, boardId, lists, secretId: s.json.board.id as string, secretLists, agentId: a.json.agent.id as string, token: a.json.token as string };
}
// someone in another workspace on the same server, not in this one
async function outsider(w: Awaited<ReturnType<typeof world>>) {
  const r = await w.owner.post("/api/workspaces", { name: "Elsewhere" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return join(w.h, w.owner, (r.json.workspace?.id ?? r.json.id) as string, "zed@example.test", "member");
}
const hook = (w: Awaited<ReturnType<typeof world>>, url = "https://hooks.example.test/in", events?: string[]) =>
  w.owner.post(`/api/workspaces/${w.ws}/webhooks`, { url, events: events ?? ["decision.created", "decision.answered", "card.created", "card.moved", "comment.created", "message.created"] });

test("signatures verify, and a tampered body or an old timestamp doesn't", () => {
  const body = JSON.stringify({ event: "card.created" }), t = 1_765_000_000;
  const h = sign("whsec_test", t, body);
  assert.match(h, /^t=1765000000,v1=[0-9a-f]{64}$/);
  assert.equal(verifySignature("whsec_test", h, body, t + 10), true);
  assert.equal(verifySignature("whsec_test", h, body + " ", t + 10), false);
  assert.equal(verifySignature("whsec_other", h, body, t + 10), false);
  assert.equal(verifySignature("whsec_test", h, body, t + 3600), false);
  assert.equal(verifySignature("whsec_test", "garbage", body, t), false);
});

test("private and loopback targets are refused unless self-hosting allows them", async () => {
  for (const ip of ["127.0.0.1", "10.2.3.4", "172.16.0.9", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a00:1", "::7f00:1", "0.0.0.0"]) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["93.184.216.34", "2606:4700::1111", "8.8.8.8"]) assert.equal(isPrivateAddress(ip), false, ip);
  assert.equal(checkUrl("ftp://example.com/x", false), "Use an https:// URL.");
  assert.ok(checkUrl("https://user:pw@example.com/x", false));
  const w = await world();
  for (const url of ["http://127.0.0.1:8080/hook", "http://localhost/hook", "http://10.0.0.5/hook", "http://[::1]/hook", "http://db.internal/hook", "http://intranet/hook", "http://169.254.169.254/latest", "http://[::ffff:127.0.0.1]/hook", "http://[::ffff:7f00:1]/hook", "http://2130706433/hook", "http://0x7f.1/hook"]) {
    const r = await hook(w, url);
    assert.equal(r.status, 400, url);
    assert.equal(r.json.error.field, "url");
  }
  // the sender checks again at send time, before any request (a name could resolve to a private address later)
  let called = 0;
  const sender = httpWebhooks((async () => { called++; return new Response("ok"); }) as typeof fetch, false);
  await assert.rejects(sender.post("http://127.0.0.1/hook", "{}", {}));
  assert.equal(called, 0);
  const ok = await hook(w);
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.match(ok.json.secret, /^whsec_/);
  assert.equal("secret" in ok.json.webhook, false);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/webhooks`)).json.webhooks[0].secret, undefined);
  // self-hosting on one network: WEBHOOKS_ALLOW_PRIVATE=true
  const h2 = await harness({ webhooksAllowPrivate: true });
  const o2 = await setUp(h2);
  assert.equal((await o2.b.post(`/api/workspaces/${o2.workspaceId}/webhooks`, { url: "http://10.0.0.5/hook", events: ["card.created"] })).status, 201);
});

test("only the owner and admins manage webhooks; members get 403 and outsiders 404", async () => {
  const w = await world();
  const member = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  assert.equal((await member.get(`/api/workspaces/${w.ws}/webhooks`)).status, 403);
  assert.equal((await member.post(`/api/workspaces/${w.ws}/webhooks`, { url: "https://hooks.example.test/x", events: ["card.created"] })).status, 403);
  const created = await hook(w);
  const id = created.json.webhook.id as string;
  assert.equal((await member.post(`/api/workspaces/${w.ws}/webhooks/${id}/rotate`)).status, 403);
  assert.equal((await browser(w.h).get(`/api/workspaces/${w.ws}/webhooks`)).status, 401);
  const other = await outsider(w);
  assert.equal((await other.get(`/api/workspaces/${w.ws}/webhooks`)).status, 404);
  // rotate gives a new secret; patch turns it off and on; events must not be empty
  const rot = await w.owner.post(`/api/workspaces/${w.ws}/webhooks/${id}/rotate`);
  assert.notEqual(rot.json.secret, created.json.secret);
  assert.equal((await w.owner.patch(`/api/workspaces/${w.ws}/webhooks/${id}`, { events: [] })).status, 400);
  assert.equal((await w.owner.patch(`/api/workspaces/${w.ws}/webhooks/${id}`, { events: ["nope"] })).status, 400);
  assert.equal((await w.owner.patch(`/api/workspaces/${w.ws}/webhooks/${id}`, { active: false })).json.webhook.active, false);
  assert.equal((await w.owner.del(`/api/workspaces/${w.ws}/webhooks/${id}`)).status, 200);
});

test("events are signed, scoped to the endpoint's workspace, and never come from private boards", async () => {
  const w = await world();
  const created = await hook(w);
  const secret = created.json.secret as string;
  // a second workspace with its own endpoint must not hear about this one
  const ws2 = await w.owner.post("/api/workspaces", { name: "Elsewhere" });
  assert.equal(ws2.status, 201, JSON.stringify(ws2.json));
  const ws2id = (ws2.json.workspace?.id ?? ws2.json.id) as string;
  assert.equal((await w.owner.post(`/api/workspaces/${ws2id}/webhooks`, { url: "https://other.example.test/in", events: ["card.created", "card.moved", "comment.created"] })).status, 201);

  const k = await w.owner.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Refund flow" });
  const cardId = k.json.card.id as string;
  await w.owner.patch(`/api/cards/${cardId}`, { listId: w.lists[1]!.id });
  await w.owner.patch(`/api/cards/${cardId}`, { title: "Refund flow v2" }); // card.updated isn't offered any more: nothing
  await w.owner.post(`/api/lists/${w.secretLists[0]!.id}/cards`, { title: "Acquisition plan" }); // private board: nothing
  // chat: ids only, never the text
  await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "the launch code is 1234" });

  const fake = new FakeWebhooks();
  const r = await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, w.h.clock.now(), w.h.env.webhookKey);
  assert.equal(r.failed, 0);
  assert.ok(fake.sent.every((s) => s.url === "https://hooks.example.test/in"), "the other workspace's endpoint heard nothing");
  const events = fake.sent.map((s) => JSON.parse(s.body));
  assert.deepEqual(events.map((e) => e.event).sort(), ["card.created", "card.moved", "message.created"]);
  for (const s of fake.sent) {
    assert.equal(verifySignature(secret, s.headers["x-kumiban-signature"]!, s.body, Math.floor(w.h.clock.now().getTime() / 1000)), true);
    const e = JSON.parse(s.body);
    assert.equal(e.workspace_id, w.ws);
    assert.equal(s.headers["x-kumiban-event"], e.event);
    assert.ok(!s.body.includes("Acquisition") && !s.body.includes(w.secretId), "nothing from the private board");
  }
  const created0 = events.find((e) => e.event === "card.created");
  assert.equal(created0.data.card.ref, "PAY-1");
  assert.match(created0.data.card.url, new RegExp(`^${w.h.env.appUrl}/w/[a-z0-9-]+/b/PAY/[a-z0-9-]+\\?card=PAY-1$`), "1.3.2: the short address, never a uuid");
  assert.ok(!created0.data.card.url.includes(cardId));
  assert.equal(created0.data.board.id, w.boardId);
  const msg = events.find((e) => e.event === "message.created");
  assert.equal(msg.data.message.sender, "user");
  assert.ok(!JSON.stringify(msg).includes("launch code"));
  // delivered rows are not sent again
  assert.equal((await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, w.h.clock.now(), w.h.env.webhookKey)).ok, 0);
  const del = (await w.owner.get(`/api/workspaces/${w.ws}/webhooks/${created.json.webhook.id}/deliveries`)).json.deliveries;
  assert.equal(del.length, 3);
  assert.ok(del.every((d: { status: string }) => d.status === "ok"));
});

test("decisions: asked and answered events carry the answer", async () => {
  const w = await world();
  await hook(w, "https://hooks.example.test/in", ["decision.created", "decision.answered"]);
  const k = await w.owner.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Refund flow" });
  const rpc = mcp(w.h, w.token);
  await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const ask = await rpc("tools/call", { name: "ask_person", arguments: { card_id: "PAY-1", question: "Which refund window?", options: [{ key: "A", label: "14 days" }, { key: "B", label: "30 days" }], wait_seconds: 0 } });
  assert.equal(ask.result.isError, undefined, JSON.stringify(ask));
  const decId = ask.result.structuredContent.decision_id ?? ask.result.structuredContent.id;
  assert.ok(decId, JSON.stringify(ask.result.structuredContent));
  assert.equal((await w.owner.post(`/api/decisions/${decId}/answer`, { option: "B" })).status, 200);
  const fake = new FakeWebhooks();
  await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, w.h.clock.now(), w.h.env.webhookKey);
  const ev = fake.sent.map((s) => JSON.parse(s.body));
  assert.deepEqual(ev.map((e) => e.event), ["decision.created", "decision.answered"]);
  const ans = ev[1].data.decision;
  assert.equal(ans.answer.option, "B");
  assert.equal(ans.answer.label, "30 days");
  assert.equal(ev[1].data.card.id, k.json.card.id);
});

test("a failing endpoint is retried with backoff, then turned off after 3 days of failures", async () => {
  const w = await world();
  const created = await hook(w, "https://hooks.example.test/in", ["card.created"]);
  const hid = created.json.webhook.id as string;
  for (const t of ["One", "Two", "Three"]) await w.owner.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: t });
  const fake = new FakeWebhooks();
  fake.status = () => 500;
  await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, w.h.clock.now(), w.h.env.webhookKey);
  assert.equal(fake.sent.length, 3);
  let [row] = await w.h.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, hid)).limit(1);
  assert.equal(row!.status, "pending");
  assert.equal(row!.attempts, 1);
  assert.equal(row!.error, "HTTP 500");
  // nothing is sent again before the backoff is over
  await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, w.h.clock.now(), w.h.env.webhookKey);
  assert.equal(fake.sent.length, 3);
  for (let i = 0; i < MAX_ATTEMPTS; i++) { w.h.clock.advance(BACKOFF_MS[BACKOFF_MS.length - 1]! + 1000); await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, w.h.clock.now(), w.h.env.webhookKey); }
  const [h] = await w.h.db.select().from(webhooks).where(eq(webhooks.id, hid));
  assert.equal(h!.active, false);
  assert.match(h!.disabledReason ?? "", /^Every delivery failed for 3 days \(HTTP 500\)\.$/);
  assert.ok(fake.sent.length < 3 * MAX_ATTEMPTS, `stopped sending after it was turned off (${fake.sent.length})`);
  const rows = await w.h.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, hid));
  assert.ok(rows.every((r) => r.status === "failed"));
  // a disabled endpoint gets no new events; turning it on again resets the count
  await w.owner.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Four" });
  assert.equal((await w.h.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, hid))).length, 3);
  const on = await w.owner.patch(`/api/workspaces/${w.ws}/webhooks/${hid}`, { active: true });
  assert.equal(on.json.webhook.failures, 0);
  assert.equal(on.json.webhook.disabledReason, null);
  // a network error counts as a failure too; a 2xx resets the count
  fake.status = () => 0;
  await w.owner.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Five" });
  await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, w.h.clock.now(), w.h.env.webhookKey);
  [row] = (await w.h.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, hid))).filter((r) => r.status === "pending");
  assert.equal(row!.error, "connection refused");
  fake.status = () => 204;
  w.h.clock.advance(BACKOFF_MS[0]! + 1000);
  await deliverWebhooks(w.h.db, fake, w.h.env.appUrl, w.h.clock.now(), w.h.env.webhookKey);
  assert.equal((await w.h.db.select().from(webhooks).where(eq(webhooks.id, hid)))[0]!.failures, 0);
});

test("kumiban://inbox: listed, readable, subscribable, and its stream says when the chat changes", async () => {
  const w = await world();
  const rpc = mcp(w.h, w.token);
  const init = await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  assert.deepEqual(init.result.capabilities.resources, { subscribe: true, listChanged: false });
  // 1.21.4: only a session that said hello takes chat messages
  assert.equal((await rpc("tools/call", { name: "hello", arguments: { repo: "acme/inbox" } })).result.isError, undefined);
  // this client sends no Mcp-Session-Id, so initialize's session and the calls after it are two rows; the later calls'
  // row is the most recently active, which a message with no board is routed to (1.21.3)
  w.h.clock.advance(1000);
  const list = await rpc("resources/list");
  assert.equal(list.result.resources[0].uri, "kumiban://inbox");
  assert.equal(JSON.parse((await rpc("resources/read", { uri: "kumiban://inbox" })).result.contents[0].text).unread, 0);
  assert.deepEqual((await rpc("resources/subscribe", { uri: "kumiban://inbox" })).result, {});
  assert.equal((await rpc("resources/read", { uri: "kumiban://other" })).error.code, -32002);

  const res = await w.h.app.request("/mcp", { method: "GET", headers: { authorization: `Bearer ${w.token}`, accept: "text/event-stream" } });
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "Can you look at PAY-1?" });
  const dec = new TextDecoder();
  let got = "";
  const deadline = Date.now() + 3000;
  while (!got.includes("notifications/resources/updated") && Date.now() < deadline) {
    const r = await Promise.race([reader.read(), new Promise<{ done: true; value: undefined }>((ok) => setTimeout(() => ok({ done: true, value: undefined }), 3000))]);
    if (r.done) break;
    got += dec.decode(r.value);
  }
  await reader.cancel();
  assert.match(got, /"method":"notifications\/resources\/updated","params":\{"uri":"kumiban:\/\/inbox"\}/);
  // reading the resource doesn't mark anything read; read_messages still does
  assert.equal(JSON.parse((await rpc("resources/read", { uri: "kumiban://inbox" })).result.contents[0].text).unread, 1);
  assert.equal(JSON.parse((await rpc("resources/read", { uri: "kumiban://inbox" })).result.contents[0].text).unread, 1);
});

async function putPicture(h: H, b: B, agentId: string, bytes: Uint8Array, type: string) {
  const r = await h.app.request(`/api/agents/${agentId}/picture`, { method: "PUT", headers: { origin: "http://kumiban.test", "x-forwarded-for": "203.0.113.1", cookie: b.cookie, "content-type": type }, body: bytes as Uint8Array<ArrayBuffer> });
  return { status: r.status, json: await r.json() as any };
}
test("agent pictures: owner or admin uploads an image; non-images and other people's agents are refused", async () => {
  const w = await world();
  const png = new Uint8Array(await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 200, g: 60, b: 50 } } }).png().toBuffer());
  const up = await putPicture(w.h, w.owner, w.agentId, png, "image/png");
  assert.equal(up.status, 200, JSON.stringify(up.json));
  assert.match(up.json.picture, new RegExp(`^/api/agents/${w.agentId}/picture\\?v=[0-9a-f]+$`));
  const img = await w.h.app.request(up.json.picture, { headers: { cookie: w.owner.cookie } });
  assert.equal(img.headers.get("content-type"), "image/webp");
  // file responses: never sniffed, sandboxed if opened as a page (download-header review)
  assert.equal(img.headers.get("x-content-type-options"), "nosniff");
  assert.match(img.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.match(img.headers.get("content-disposition") ?? "", /^inline/);
  const meta = await sharp(new Uint8Array(await img.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height, meta.format], [128, 128, "webp"]);
  // shown wherever the agent is listed
  assert.equal((await w.owner.get(`/api/agents/${w.agentId}`)).json.agent.picture, up.json.picture);
  // not an image: refused by type, and by content
  assert.equal((await putPicture(w.h, w.owner, w.agentId, new TextEncoder().encode("hello"), "text/plain")).status, 400);
  assert.equal((await putPicture(w.h, w.owner, w.agentId, new TextEncoder().encode("<svg/>"), "image/svg+xml")).status, 400);
  assert.equal((await putPicture(w.h, w.owner, w.agentId, new TextEncoder().encode("not really a png"), "image/png")).status, 400);
  assert.equal((await putPicture(w.h, w.owner, w.agentId, new Uint8Array(5 * 1024 * 1024 + 1), "image/png")).status, 413);
  // a member can't change someone else's agent, but can upload for their own
  const member = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  assert.equal((await putPicture(w.h, member, w.agentId, png, "image/png")).status, 403);
  assert.equal((await member.del(`/api/agents/${w.agentId}/picture`)).status, 403);
  const mine = await member.post(`/api/workspaces/${w.ws}/agents`, { name: "Codex · Marek", client: "codex" });
  assert.equal((await putPicture(w.h, member, mine.json.agent.id, png, "image/png")).status, 200);
  // the member sees the owner's agent picture; someone outside the workspace doesn't
  assert.equal((await w.h.app.request(up.json.picture, { headers: { cookie: member.cookie } })).status, 200);
  const other = await outsider(w);
  assert.equal((await w.h.app.request(up.json.picture, { headers: { cookie: other.cookie } })).status, 404);
  // remove restores the initials
  assert.equal((await w.owner.del(`/api/agents/${w.agentId}/picture`)).json.picture, null);
  assert.equal((await w.owner.get(`/api/agents/${w.agentId}`)).json.agent.picture, null);
});

test("pasted links: chips only for items the viewer can see; other links stay links", async () => {
  const w = await world();
  const app = w.h.env.appUrl;
  const k = await w.owner.post(`/api/lists/${w.lists[0]!.id}/cards`, { title: "Refund flow" });
  const sk = await w.owner.post(`/api/lists/${w.secretLists[0]!.id}/cards`, { title: "Acquisition plan" });
  // 1.3.2: Kumiban links are short addresses; a uuid in one is no Kumiban link
  const slug = (await w.owner.get("/api/me")).json.workspaces?.find((x: { id: string; slug: string }) => x.id === w.ws)?.slug ?? "";
  assert.ok(slug, "the workspace's short name");
  const sp = (await w.owner.get(`/api/boards/${w.secretId}`)).json.board.prefix as string;
  const cardUrl = `${app}/w/${slug}/card/PAY-1`, secretUrl = `${app}/w/${slug}/b/${sp}/x?card=${sk.json.card.ref}`, boardUrl = `${app}/w/${slug}/b/PAY/payments`, secretBoard = `${app}/w/${slug}/b/${sp}`;
  assert.deepEqual(parseLink(cardUrl, app), { ws: slug, type: "card", prefix: "PAY", number: 1 });
  assert.deepEqual(parseLink(`${app}/w/${slug}/b/PAY/payments?card=PAY-1`, app), { ws: slug, type: "card", prefix: "PAY", number: 1 });
  assert.deepEqual(parseLink(`${app}/w/${slug}/decisions/D-3`, app), { ws: slug, type: "decision", number: 3 });
  assert.equal(parseLink(`https://elsewhere.example.test/w/${slug}/card/PAY-1`, app), null);
  assert.equal(parseLink(`${app}/w/${slug}/card/${k.json.card.id}`, app), null, "a uuid is no Kumiban link");
  assert.equal(parseLink(`${app}/app/boards/${w.boardId}`, app), null);
  assert.equal(parseLink(`${app}/app/settings`, app), null);

  const own = (await w.owner.post("/api/links", { urls: [cardUrl, secretUrl, boardUrl] })).json.links;
  assert.equal(own[0].item.code, "PAY-1");
  assert.equal(own[1].item.label, "Acquisition plan");
  assert.equal(own[2].item.label, "Payments");

  const member = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  const r = await member.post("/api/links", { urls: [cardUrl, secretUrl, boardUrl, secretBoard, "https://example.test/docs", `${app}/w/${slug}/card/PAY-999`] });
  assert.equal(r.status, 200);
  const items = r.json.links.map((l: { item: { type: string; label: string } | null }) => l.item);
  assert.deepEqual(items[0], { type: "card", id: k.json.card.id, code: "PAY-1", label: "Refund flow", href: `/w/${slug}/b/PAY/payments?card=PAY-1` });
  assert.equal(items[1], null, "a private board's card shows no chip");
  assert.equal(items[2].type, "board");
  assert.equal(items[3], null);
  assert.equal(items[4], null);
  assert.equal(items[5], null);
  assert.ok(!JSON.stringify(r.json).includes("Acquisition"));
  // someone in another workspace sees nothing
  const other = await outsider(w);
  const o = await other.post("/api/links", { urls: [cardUrl, boardUrl] });
  assert.deepEqual(o.json.links.map((l: { item: unknown }) => l.item), [null, null]);
  // signed out: 401
  assert.equal((await browser(w.h).post("/api/links", { urls: [cardUrl] })).status, 401);
});
