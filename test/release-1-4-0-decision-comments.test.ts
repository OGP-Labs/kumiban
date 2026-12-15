// SPDX-License-Identifier: FSL-1.1-MIT
// 1.4.0: files on decision Discussion comments (SPEC §6c, staged like card comment files) and deleting your own
// decision comment; the detail names an agent author's owner and marks guests among the people who can be asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { APP_URL, browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { purgeDeleted } from "../src/server/purge.ts";
import { attachments } from "../src/server/db/schema.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: "Guest Person", password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return b;
}
function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return { status: r.status, json: r.status === 200 ? await r.json() : await r.text() };
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const res = r.json.result;
    assert.ok(!res.isError, String(res.content?.[0]?.text));
    return JSON.parse(res.content[0].text);
  };
  return { rpc, call };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const k = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card;
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Helper Agent", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  await owner.put(`/api/cards/${k.id}/agents/${a.json.agent.id}`);
  const m = mcp(h, a.json.token as string);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await m.call("hello", { repo: "acme/pay", branch: "main", board_id: "PAY" });
  const q = await m.call("ask_person", { card_id: k.ref, question: "Ship Friday?", to: user.name, wait_seconds: 0 });
  const decisionId = (q.decision_id ?? q.id) as string;
  assert.ok(decisionId, JSON.stringify(q));
  return { h, owner, ws, user, boardId, decisionId, agentId: a.json.agent.id as string, card: k as { id: string; ref: string } };
}
const putFile = (h: H, url: string, bytes: Uint8Array<ArrayBuffer>, mime: string) =>
  h.app.request(url, { method: "PUT", headers: { origin: APP_URL, "content-type": mime, "content-length": String(bytes.byteLength) }, body: bytes });
async function stage(h: H, b: B, decisionId: string, name: string) {
  const bytes = new TextEncoder().encode("hello");
  const s = await b.post(`/api/decisions/${decisionId}/attachments`, { fileName: name, mime: "text/plain", size: bytes.byteLength });
  assert.equal(s.status, 201, JSON.stringify(s.json));
  assert.equal((await putFile(h, s.json.upload.url, bytes, "text/plain")).status, 204);
  const done = await b.post(`/api/attachments/${s.json.attachment.id}/complete`);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  return done.json.attachment as { id: string; commentId: string | null };
}

test("decision comments carry files: staged by the commenter, attached on send, shown under the comment only", async () => {
  const { h, owner, ws, boardId, decisionId } = await world();
  const f = await stage(h, owner, decisionId, "notes.txt");
  assert.equal(f.commentId, null);
  // blocked types and the size limit are the card rules
  assert.equal((await owner.post(`/api/decisions/${decisionId}/attachments`, { fileName: "run.exe", mime: "application/octet-stream", size: 3 })).status, 400);
  assert.equal((await owner.post(`/api/decisions/${decisionId}/attachments`, { fileName: "huge.zip", mime: "application/zip", size: 10 ** 12 })).status, 413);
  // another person can't attach your staged file
  const guest = await join(h, owner, ws, "gus@example.test", "guest", boardId);
  assert.equal((await guest.post(`/api/decisions/${decisionId}/messages`, { body: "mine now", attachmentIds: [f.id] })).status, 400);
  const r = await owner.post(`/api/decisions/${decisionId}/messages`, { body: "", attachmentIds: [f.id] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const dec = r.json.decision;
  const msg = dec.messages.find((m: { kind: string }) => m.kind === "comment");
  assert.equal(msg.files.length, 1);
  assert.equal(msg.files[0].fileName, "notes.txt");
  assert.equal(dec.attachments.length, 0, "a comment's file isn't one of the decision's own attachments");
  assert.equal((await owner.post(`/api/decisions/${decisionId}/messages`, { body: "again", attachmentIds: [f.id] })).status, 400, "a file goes on one comment");
  assert.equal((await owner.post(`/api/decisions/${decisionId}/messages`, { body: " " })).status, 400);
  // the file opens for anyone who can see the board, through the attachment url
  assert.equal((await guest.get(`/api/attachments/${f.id}/url`)).status, 200);
  // the guest is marked among the people
  const again = (await owner.get(`/api/decisions/${decisionId}`)).json.decision;
  assert.equal(again.people.find((p: { name: string }) => p.name === "Guest Person")?.guest, true);
});

test("a staged decision file is removable by its uploader; others who can't see the board are refused", async () => {
  const { h, owner, ws, decisionId } = await world();
  const guest = await join(h, owner, ws, "gina@example.test", "guest", (await owner.get(`/api/decisions/${decisionId}`)).json.decision.board.id);
  const g = await stage(h, guest, decisionId, "draft.txt");
  assert.equal((await guest.del(`/api/attachments/${g.id}`, {})).status, 200, "the guest removes their own staged chip");
  // a guest who can't see the board can't upload to its decision
  const other = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Other", prefix: "OTH" })).json.board.id as string;
  const outsider = await join(h, owner, ws, "mo@example.test", "guest", other);
  assert.equal((await outsider.post(`/api/decisions/${decisionId}/attachments`, { fileName: "x.txt", mime: "text/plain", size: 2 })).status, 404);
});

test("delete your own decision comment: its files go too, others can't; the purge keeps live comment files", async () => {
  const { h, owner, ws, boardId, decisionId } = await world();
  const f = await stage(h, owner, decisionId, "a.txt");
  const dec = (await owner.post(`/api/decisions/${decisionId}/messages`, { body: "with a file", attachmentIds: [f.id] })).json.decision;
  const mid = dec.messages.find((m: { kind: string }) => m.kind === "comment").id;
  const guest = await join(h, owner, ws, "gil@example.test", "guest", boardId);
  assert.equal((await guest.del(`/api/decisions/${decisionId}/messages/${mid}`, {})).status, 403, "only the author");
  // the purge leaves a file on a live decision comment alone
  await purgeDeleted(h.db, new Date());
  assert.equal((await h.db.select().from(attachments)).filter((x) => x.id === f.id).length, 1);
  const r = await owner.del(`/api/decisions/${decisionId}/messages/${mid}`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.decision.messages.filter((m: { kind: string }) => m.kind === "comment").length, 0);
  assert.equal((await owner.get(`/api/attachments/${f.id}/url`)).status, 404, "its file went with it");
  assert.equal((await owner.del(`/api/decisions/${decisionId}/messages/${mid}`, {})).status, 404);
  const ev = (await owner.get(`/api/boards/${boardId}/activity`)).json;
  assert.ok(JSON.stringify(ev).includes("decision_comment_deleted"));
});

test("chat list: a message with only a reference previews as what was shared; targets carry their session's cards", async () => {
  const { owner, ws, agentId, card } = await world();
  const r = await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "", refs: [{ type: "card", id: card.id }] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const row = (await owner.get(`/api/workspaces/${ws}/chat`)).json.agents.find((x: { id: string }) => x.id === agentId);
  assert.equal(row.last.shared, card.ref);
  const conv = (await owner.get(`/api/workspaces/${ws}/chat/${agentId}`)).json;
  for (const t of conv.targets) assert.ok(Array.isArray(t.cards));
});
