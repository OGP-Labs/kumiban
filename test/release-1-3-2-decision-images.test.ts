// SPDX-License-Identifier: FSL-1.1-MIT
// 1.3.2 (SPEC §5.2a): image blocks render as images. An https image is fetched by the server (public address,
// size and type checked, re-encoded as WebP), only for a URL in that decision's blocks and for people who see it; an
// attachment image must be an image file on the decision's board and is shown with the card-file checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { cleanImageItem } from "../src/server/decision-images.ts";

function mcp(h: { app: H["app"] }, token: string) {
  let n = 0;
  return async (name: string, args: Record<string, unknown> = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } }) });
    const res = (await r.json()).result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
}

const raw = (h: H, b: { cookie: string }, p: string) => h.app.request(p, { headers: { cookie: b.cookie, "x-forwarded-for": "203.0.113.1" } });

test("image items: https URLs or attachment ids, caption and alt kept; nothing else", () => {
  assert.deepEqual(cleanImageItem({ url: "https://img.example.test/a.png", alt: "Chart", caption: "Q3" }), { url: "https://img.example.test/a.png", caption: "Q3", alt: "Chart" });
  assert.equal(cleanImageItem({ url: "http://img.example.test/a.png" }), null);
  assert.equal(cleanImageItem({ url: "javascript:alert(1)" }), null);
  assert.equal(cleanImageItem({ url: "data:image/png;base64,AAAA" }), null);
  assert.equal(cleanImageItem({ url: "https://u:p@img.example.test/a.png" }), null, "no credentials in the URL");
  assert.deepEqual(cleanImageItem({ attachment: "0F9A1C2E-3B4D-4E5F-8A6B-7C8D9E0F1A2B" }), { attachment: "0f9a1c2e-3b4d-4e5f-8a6b-7c8d9e0f1a2b" });
  assert.equal(cleanImageItem({ attachment: "../etc/passwd" }), null);
});

test("ask_person images: the server fetches https ones for people who see the decision; attachments only from its board", async () => {
  const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#c33" } }).png().toBuffer();
  const seen: string[] = [];
  const fake = (async (u: string) => {
    seen.push(String(u));
    if (String(u).endsWith("/page.html")) return new Response("<svg onload=alert(1)>", { headers: { "content-type": "text/html" } });
    if (String(u).endsWith("/huge.png")) return new Response(new Uint8Array(6 * 1024 * 1024), { headers: { "content-type": "image/png" } });
    return new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } });
  }) as unknown as typeof fetch;
  const h = await harness({}, fake);
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pay = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board;
  const ops = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Ops", prefix: "OPS", visibility: "private" })).json.board;
  const card = async (b: { id: string }) => (await owner.post(`/api/lists/${(await owner.get(`/api/boards/${b.id}`)).json.lists[0].id}/cards`, { title: "Hero" })).json.card;
  const kp = await card(pay), ko = await card(ops);
  const call = mcp(h, (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Bot" })).json.token);
  const up = async (k: { ref: string }, name: string, data: Buffer, mime: string) => { const r = await call("upload_file", { card_id: k.ref, name, mime, base64: data.toString("base64") }); assert.equal(r.error, null, r.error ?? ""); return r.out.id as string; };
  const mine = await up(kp, "hero.png", png, "image/png"), text = await up(kp, "notes.txt", Buffer.from("hi"), "text/plain"), other = await up(ko, "secret.png", png, "image/png");
  const q = await call("ask_person", { card_id: kp.ref, question: "Which hero?", options: [{ label: "A" }, { label: "B" }], wait_seconds: 0, blocks: [
    { type: "images", items: [{ url: "https://203.0.113.5/a.png", alt: "Option A" }, { url: "http://203.0.113.5/b.png" }, { attachment: mine, caption: "Option B" }, { attachment: other }] },
    { type: "images", items: [{ attachment: text }, { url: "https://203.0.113.5/page.html" }, { url: "https://127.0.0.1/x.png" }, { url: "https://203.0.113.5/huge.png" }] },
  ] });
  assert.equal(q.error, null, q.error ?? "");
  const d = (await owner.get(`/api/decisions/${q.out.decision_id}`)).json.decision;
  assert.deepEqual(d.blocks[0].items, [{ url: "https://203.0.113.5/a.png", alt: "Option A" }, { attachment: mine, caption: "Option B" }], "http and another board's file dropped");
  assert.deepEqual(d.blocks[1].items, [{ url: "https://203.0.113.5/page.html" }, { url: "https://127.0.0.1/x.png" }, { url: "https://203.0.113.5/huge.png" }], "a file that isn't an image is dropped");
  assert.equal(seen.length, 0, "nothing is fetched when the agent asks");

  const img = await raw(h, owner, `/api/decisions/${q.out.decision_id}/images/0/0`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/webp");
  assert.equal(img.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await sharp(Buffer.from(await img.arrayBuffer())).metadata()).format, "webp", "re-encoded");
  assert.deepEqual(seen, ["https://203.0.113.5/a.png"]);
  for (const [b, i] of [[0, 1], [1, 0], [1, 1], [1, 2], [7, 0]]) assert.equal((await raw(h, owner, `/api/decisions/${q.out.decision_id}/images/${b}/${i}`)).status, 404, `${b}/${i}: an attachment item, not an image, a private address or out of range`);
  assert.equal((await raw(h, owner, `/api/decisions/${q.out.decision_id}/images/1/3`)).status, 404, "over 5 MB");
  assert.ok(!seen.some((u) => u.includes("127.0.0.1")), "a private address is never fetched");
  // the attachment through the store, with the card-file checks
  assert.equal((await owner.get(`/api/attachments/${mine}/url?inline=1`)).status, 200);

  // someone who can't see the board gets nothing
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email: "gus@example.test", role: "guest", boardId: ops.id })).status, 201);
  const guest = browser(h);
  assert.equal((await guest.post(`/api/invitations/${linkToken(h, "gus@example.test", "invite")}/accept`, { name: "Gus", password: "a long passphrase" })).status, 200);
  assert.equal((await raw(h, guest, `/api/decisions/${q.out.decision_id}/images/0/0`)).status, 404);
  assert.equal((await guest.get(`/api/attachments/${mine}/url?inline=1`)).status, 404);
  await h.close();
});
