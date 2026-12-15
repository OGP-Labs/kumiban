// SPDX-License-Identifier: FSL-1.1-MIT
// 1.3.2 (SPEC "Short addresses"): web addresses never contain a uuid. Every link Kumiban builds (emails, MCP
// replies, in-app hrefs) is the short form; /w/<ws>/card/PAY-12 resolves by ref within the workspace (old prefixes
// too) with the same visibility checks, and a uuid anywhere is not found.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { boardLink, cardLink, chatLink, decisionLink } from "../src/server/addresses.ts";
import { agentHref, boardHref, cardHref, chatHref, decisionHref, hasUuid } from "../src/web/integration/paths.ts";
import { setOpenWs } from "../src/web/integration/ws-path.ts";
import { deliverPending } from "../src/server/notify/deliver.ts";
import { questionSeveral, reminderPost } from "../src/server/notify/slack.ts";

const U = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
type B = ReturnType<typeof browser>;

test("link builders never put a uuid in a web address", () => {
  const app = "https://k.test";
  const server = [decisionLink(app, "acme", { number: null }), decisionLink(app, "acme", { number: 4 }), chatLink(app, "acme", U), chatLink(app, "acme", "claude-code-ana"),
    cardLink(app, "acme", { prefix: "pay", name: "Payments" }, 12), boardLink(app, "acme", { prefix: "PAY", name: "Payments" })];
  assert.deepEqual(server, ["https://k.test/w/acme/decisions", "https://k.test/w/acme/decisions/D-4", "https://k.test/w/acme/chat", "https://k.test/w/acme/chat/claude-code-ana",
    "https://k.test/w/acme/b/PAY/payments?card=PAY-12", "https://k.test/w/acme/b/PAY/payments"]);
  setOpenWs("acme");
  const web = [decisionHref({ number: null }), decisionHref({ number: 7 }, "?board=x"), agentHref({ slug: U }), agentHref({ slug: "bot" }), chatHref({ slug: null }), cardHref("PAY-12"), boardHref({ prefix: "pay" }, "?card=PAY-1")];
  assert.deepEqual(web, ["/w/acme/decisions", "/w/acme/decisions/D-7?board=x", "/w/acme/agents", "/w/acme/agents/bot", "/w/acme/chat", "/w/acme/card/PAY-12", "/w/acme/b/PAY?card=PAY-1"]);
  // 1.3.3: Slack's Decisions links get the workspace's Decisions address (they used to drop /w/<short>); 1.14.1: the headline is the link
  const q = { url: decisionLink(app, "acme", { number: 4 }), title: "T", asker: "A", board: "B", card: null, options: [], ago: "now" };
  const sent = [questionSeveral([q, q], decisionLink(app, "acme", { number: null })), reminderPost([{ url: q.url, title: "T", asker: "A", board: "B", waiting: "2 h" }], app, decisionLink(app, "acme", { number: null }))]
    .map((m) => JSON.stringify(m.blocks[0]).match(/\*<([^|>]+)\|/)?.[1]);
  assert.deepEqual(sent, ["https://k.test/w/acme/decisions", "https://k.test/w/acme/decisions"]);
  for (const x of [...server, ...web]) assert.equal(hasUuid(x), false, x);
  assert.equal(hasUuid(`/w/acme/card/${U}`), true);
});

function mcp(h: { app: H["app"] }, token: string) {
  let n = 0;
  return async (name: string, args: Record<string, unknown> = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } }) });
    const res = (await r.json()).result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
}
async function join(h: H, owner: B, ws: string, email: string, role: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role })).status, 201);
  const b = browser(h);
  assert.equal((await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" })).status, 200);
  return b;
}

test("resolve a card by ref: this workspace only, old prefixes, visibility; never a uuid", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board;
  const sec = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Secret", prefix: "SEC", visibility: "private" })).json.board;
  const first = async (b: { id: string }) => (await owner.get(`/api/boards/${b.id}`)).json.lists[0].id as string;
  const k = (await owner.post(`/api/lists/${await first(pay)}/cards`, { title: "Retries" })).json.card;
  await owner.post(`/api/lists/${await first(sec)}/cards`, { title: "Plans" });
  const r = await owner.get(`/api/workspaces/${ws}/resolve/card/pay-1`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.card, { id: k.id, ref: "PAY-1", board: { id: pay.id, prefix: "PAY", name: "Payments", slug: "payments" } });
  assert.equal((await owner.patch(`/api/boards/${pay.id}`, { prefix: "PAYS" })).status, 200);
  assert.equal((await owner.get(`/api/workspaces/${ws}/resolve/card/PAY-1`)).json.card.ref, "PAYS-1", "an old prefix still finds it");
  assert.equal((await owner.get(`/api/workspaces/${ws}/resolve/card/PAYS-9`)).status, 404);
  assert.equal((await owner.get(`/api/workspaces/${ws}/resolve/card/${k.id}`)).status, 404, "a uuid is not a ref");
  assert.equal((await owner.get(`/api/workspaces/${ws}/resolve/decision/${k.id}`)).status, 404, "decisions by D-number only");
  const member = await join(h, owner, ws, "omar@example.test", "member");
  assert.equal((await member.get(`/api/workspaces/${ws}/resolve/card/PAYS-1`)).status, 200);
  assert.equal((await member.get(`/api/workspaces/${ws}/resolve/card/SEC-1`)).status, 404, "a private board's card isn't revealed");
  // another workspace's ref: resolved in this workspace it is not found; someone not in this workspace finds nothing
  const ow = (await owner.post("/api/workspaces", { name: "Elsewhere" })).json;
  const ows = (ow.workspace?.id ?? ow.id) as string;
  const ob = (await owner.post(`/api/workspaces/${ows}/boards`, { name: "Other", prefix: "OTH" })).json.board;
  await owner.post(`/api/lists/${await first(ob)}/cards`, { title: "Theirs" });
  assert.equal((await owner.get(`/api/workspaces/${ows}/resolve/card/OTH-1`)).status, 200);
  assert.equal((await owner.get(`/api/workspaces/${ws}/resolve/card/OTH-1`)).status, 404, "another workspace's ref");
  const zed = await join(h, owner, ows, "zed@example.test", "member");
  assert.equal((await zed.get(`/api/workspaces/${ws}/resolve/card/PAYS-1`)).status, 404, "not a member here");
  await h.close();
});

test("MCP card objects carry a readable url; emails link cards by ref", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board;
  const call = mcp(h, (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Bot", client: "claude_code" })).json.token);
  const made = await call("create_card", { board_id: "PAY", title: "Retries" });
  assert.equal(made.error, null, made.error ?? "");
  const url = made.out.url as string;
  assert.match(url, new RegExp(`^${h.env.appUrl}/w/[a-z0-9-]+/b/PAY/payments\\?card=PAY-1$`));
  assert.equal(hasUuid(url), false);
  assert.equal((await call("get_card", { card_id: "PAY-1" })).out.url, url);
  assert.equal((await call("update_card", { card_id: "PAY-1", title: "Retries v2" })).out.url, url);
  assert.equal((await call("list_my_cards", {})).out.cards[0].url, url);
  const hi = await call("hello", { repo: "acme/pay", branch: "main", board_id: "PAY" });
  assert.ok(!JSON.stringify(hi.out.open_cards ?? []).match(/\/card\/[0-9a-f-]{36}/));

  // a person's comment on the owner's card: the email links the card by ref, never by uuid
  const k = (await owner.get(`/api/boards/${pay.id}`)).json.cards[0];
  const lena = await join(h, owner, ws, "lena@example.test", "member");
  assert.equal((await lena.post(`/api/cards/${k.id}/comments`, { body: "Layout B tested better." })).status, 201);
  h.clock.advance(11 * 60e3);
  await deliverPending({ db: h.db, env: h.env, mailer: h.mailer }, h.clock.now());
  const mail = h.mailer.sent.filter((m) => /commented/.test(m.subject));
  assert.ok(mail.length, "a comment email");
  const links = [...new Set(mail.flatMap((m) => `${m.html ?? ""} ${m.text ?? ""}`.match(/https?:\/\/[^\s"'<>)]+/g) ?? []))].filter((u) => u.startsWith(h.env.appUrl) && !/unsubscribe|email\//.test(u));
  assert.ok(links.some((u) => /\/b\/PAY\/payments\?card=PAY-1/.test(u)), links.join(" "));
  for (const u of links) assert.equal(hasUuid(u), false, u);
  await h.close();
});
