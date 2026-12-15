// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0 (SPEC §5.6, §6.2): external links on cards. People add and remove them where they can edit the card;
// agents add them with links on create_card / update_card and take them off with remove_links; get_card and the card
// detail return them, the board's card face counts them, activity records both, and export and Copy card carry them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { buildExport } from "../src/server/exports.ts";

type B = ReturnType<typeof browser>;
function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return { status: r.status, json: r.status === 200 ? await r.json() : await r.text() };
  };
  const raw = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json as { result?: { isError?: boolean; content: { text: string }[] }; error?: unknown };
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await raw(name, args)).result!;
    assert.ok(!res.isError, String(res.content?.[0]?.text));
    return JSON.parse(res.content[0]!.text);
  };
  return { rpc, call, raw };
}
async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) })).status, 201);
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const lists = (await owner.get(`/api/boards/${boardId}`)).json.lists as { id: string }[];
  const card = (await owner.post(`/api/lists/${lists[0]!.id}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  return { h, owner, ws, user, boardId, lists, card };
}
const PR = "https://github.com/acme/app/pull/123";

test("people add and remove links: title from the URL, https only, one per URL, activity both ways; card detail and face", async () => {
  const w = await world();
  const add = await w.owner.post(`/api/cards/${w.card.id}/links`, { url: PR });
  assert.equal(add.status, 201, JSON.stringify(add.json));
  assert.deepEqual({ title: add.json.link.title, kind: add.json.link.kind, by: add.json.link.addedByType }, { title: "acme/app #123", kind: "github", by: "user" });
  // no scheme gets https://; a given title is kept
  const doc = await w.owner.post(`/api/cards/${w.card.id}/links`, { url: "example.com/docs/setup", title: "Setup notes" });
  assert.equal(doc.status, 201);
  assert.deepEqual({ url: doc.json.link.url, title: doc.json.link.title, kind: doc.json.link.kind }, { url: "https://example.com/docs/setup", title: "Setup notes", kind: "web" });
  for (const bad of ["http://example.com/x", "javascript:alert(1)", "https://user:pw@example.com/", ""]) assert.equal((await w.owner.post(`/api/cards/${w.card.id}/links`, { url: bad })).status, 400, bad);
  assert.equal((await w.owner.post(`/api/cards/${w.card.id}/links`, { url: PR })).status, 409, "already linked");

  const detail = (await w.owner.get(`/api/cards/${w.card.id}`)).json;
  assert.deepEqual(detail.links.map((l: { title: string }) => l.title), ["acme/app #123", "Setup notes"]);
  assert.ok(detail.activity.some((e: { type: string; payload: { title?: string } }) => e.type === "link_added" && e.payload.title === "acme/app #123"));
  const face = (await w.owner.get(`/api/boards/${w.boardId}`)).json.cards.find((c: { id: string }) => c.id === w.card.id);
  assert.equal(face.counts.links, 2);

  assert.equal((await w.owner.del(`/api/cards/${w.card.id}/links/${doc.json.link.id}`)).status, 200);
  assert.equal((await w.owner.del(`/api/cards/${w.card.id}/links/${doc.json.link.id}`)).status, 404, "already gone");
  assert.equal((await w.owner.del(`/api/cards/${w.card.id}/links/not-a-uuid`)).status, 404);
  const after = (await w.owner.get(`/api/cards/${w.card.id}`)).json;
  assert.equal(after.links.length, 1);
  assert.ok(after.activity.some((e: { type: string; payload: { title?: string } }) => e.type === "link_removed" && e.payload.title === "Setup notes"));
});

test("a guest or a member who can't see the board gets 404; a guest on the board edits links like the card; a link id from another card is 404", async () => {
  const w = await world();
  const priv = (await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Secret", visibility: "private" })).json.board.id as string;
  const pl = (await w.owner.get(`/api/boards/${priv}`)).json.lists[0].id as string;
  const hidden = (await w.owner.post(`/api/lists/${pl}/cards`, { title: "Hidden" })).json.card as { id: string };
  const own = (await w.owner.post(`/api/cards/${hidden.id}/links`, { url: PR })).json.link as { id: string };
  const mem = await join(w.h, w.owner, w.ws, "lena@example.test", "member");
  const guest = await join(w.h, w.owner, w.ws, "sam@example.test", "guest", priv);
  assert.equal((await mem.b.post(`/api/cards/${hidden.id}/links`, { url: PR })).status, 404);
  assert.equal((await mem.b.del(`/api/cards/${hidden.id}/links/${own.id}`)).status, 404);
  assert.equal((await guest.b.post(`/api/cards/${w.card.id}/links`, { url: PR })).status, 404, "guests don't see workspace boards");
  assert.equal((await guest.b.del(`/api/cards/${w.card.id}/links/${own.id}`)).status, 404);
  const gl = await guest.b.post(`/api/cards/${hidden.id}/links`, { url: "https://trello.com/c/AbC123/4-launch" });
  assert.equal(gl.status, 201, "a guest added to the board edits its cards (SPEC §3), links included");
  assert.equal((await guest.b.del(`/api/cards/${hidden.id}/links/${gl.json.link.id}`)).status, 200);
  // a member who can see the workspace board edits its links, but can't remove a link through another card
  assert.equal((await mem.b.post(`/api/cards/${w.card.id}/links`, { url: "https://www.figma.com/file/x/Checkout" })).status, 201);
  assert.equal((await mem.b.del(`/api/cards/${w.card.id}/links/${own.id}`)).status, 404);
  assert.equal((await w.owner.get(`/api/cards/${hidden.id}`)).json.links.length, 1);
});

test("agents: links on create_card and update_card, remove_links, get_card returns them, activity by the agent", async () => {
  const w = await world();
  const a = await w.owner.post(`/api/workspaces/${w.ws}/agents`, { name: "Robo · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const m = mcp(w.h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const made = await m.call("create_card", { board_id: w.boardId, title: "Ship refunds", links: [{ url: PR }, { url: "https://linear.app/acme/issue/PAY-1", title: "Tracker" }, { url: PR }] });
  assert.deepEqual(made.links.map((l: { title: string; kind: string }) => [l.title, l.kind]), [["acme/app #123", "github"], ["Tracker", "linear"]]);
  // http:// and other schemes are refused by the schema
  const bad = await m.raw("update_card", { card_id: made.id, links: [{ url: "http://example.com" }] });
  assert.ok(bad.error || bad.result?.isError, JSON.stringify(bad));
  const tooMany = await m.raw("update_card", { card_id: made.id, links: Array.from({ length: 21 }, (_, i) => ({ url: `https://example.com/${i}` })) });
  assert.ok(tooMany.error || tooMany.result?.isError, "max 20 per call");

  const up = await m.call("update_card", { card_id: made.id, links: [{ url: "https://github.com/acme/app/issues/45" }], remove_links: ["https://linear.app/acme/issue/PAY-1"] });
  assert.deepEqual(up.links.map((l: { title: string }) => l.title), ["acme/app #123", "acme/app #45"]);
  const byId = await m.call("update_card", { card_id: made.id, remove_links: [up.links[1].id] });
  assert.equal(byId.links.length, 1);
  const unknown = await m.raw("update_card", { card_id: made.id, remove_links: ["https://example.com/never"] });
  assert.ok(unknown.result?.isError, "an unknown link is refused");
  const got = await m.call("get_card", { card_id: made.id });
  assert.deepEqual(got.links.map((l: { url: string }) => l.url), [PR]);

  const detail = (await w.owner.get(`/api/cards/${made.uuid}`)).json;
  const ev = detail.activity.filter((e: { type: string }) => e.type === "link_added" || e.type === "link_removed");
  assert.equal(ev.length, 5, "3 added, 2 removed");
  assert.ok(ev.every((e: { actorType: string; actorId: string }) => e.actorType === "agent" && e.actorId === a.json.agent.id));
  assert.equal(detail.links[0].addedByType, "agent");
});

test("Copy card and the workspace export carry the links", async () => {
  const w = await world();
  await w.owner.post(`/api/cards/${w.card.id}/links`, { url: PR });
  await w.owner.post(`/api/cards/${w.card.id}/links`, { url: "https://docs.google.com/document/d/1/edit", title: "Spec" });
  const copy = await w.owner.post(`/api/cards/${w.card.id}/copy`);
  assert.equal(copy.status, 201, JSON.stringify(copy.json));
  const links = (await w.owner.get(`/api/cards/${copy.json.card.id}`)).json.links as { title: string; kind: string }[];
  assert.deepEqual(links.map((l) => [l.title, l.kind]).sort(), [["Spec", "gdocs"], ["acme/app #123", "github"]]);
  const exp = await buildExport(w.h.db, w.ws, { userId: w.user.id, name: "Owner", role: "owner" }, new Date());
  const mine = exp.cardLinks.filter((l) => l.cardId === w.card.id).map((l) => l.url).sort();
  assert.deepEqual(mine, ["https://docs.google.com/document/d/1/edit", PR]);
  assert.equal(exp.cardLinks.filter((l) => l.cardId === copy.json.card.id).length, 2);
});
