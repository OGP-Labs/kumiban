// SPDX-License-Identifier: FSL-1.1-MIT
// 1.19.1 (SPEC §6.3a): a message sent "To" one session reaches that session's next read_messages, however many
// messages the agent has already read and answered this week; and signed file links stay the same between loads,
// so an image in the chat isn't fetched again (an empty box) every time the conversation reloads. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { dmMessages } from "../src/server/db/schema.ts";
import { signedStorage, memoryBlobs } from "../src/server/storage.ts";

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
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
  const end = async () => { await h.app.request("/mcp", { method: "DELETE", headers: { authorization: `Bearer ${token}`, "mcp-session-id": sid } }); };
  return { rpc, call, end };
}
async function session(h: H, token: string, branch: string) {
  const m = mcp(h, token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const r = await m.call("hello", { repo: "northwind/payments", branch, board_id: "PAY" });
  assert.equal(r.error, null, r.error ?? "");
  return { ...m, id: r.out.session as string };
}

test("chat 1.19.1: a message To a live session is read by it, even after 300+ read and answered messages this week", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const agentId = a.json.agent.id as string, token = a.json.token as string;
  // an earlier session that read and answered a busy week of messages, then ended
  const old = await session(h, token, "old");
  await old.end();
  const t0 = h.clock.now().getTime() - 3 * 86400e3;
  await h.db.insert(dmMessages).values(Array.from({ length: 320 }, (_, i) => ({ workspaceId: ws, agentId, userId: user.id, sender: "user" as const, body: `old ${i}`, boardId, claimedSessionId: old.id, fetchedAt: new Date(t0 + i * 60e3 + 1e3), createdAt: new Date(t0 + i * 60e3) })));
  await h.db.insert(dmMessages).values({ workspaceId: ws, agentId, userId: user.id, sender: "agent", body: "done", createdAt: new Date(t0 + 330 * 60e3) });
  const s1 = await session(h, token, "main");
  const s2 = await session(h, token, "other");
  assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "For main only", sessionId: s1.id, boardId })).status, 201);
  // the other session doesn't get it; the chosen one does, at its next read
  assert.deepEqual((await s2.call("read_messages")).out.direct_messages, []);
  const r = await s1.call("read_messages");
  assert.deepEqual(r.out.direct_messages.map((x: { text: string }) => x.text), ["For main only"]);
  // a session that took 300+ messages itself and reads without `since` still gets the new one
  await h.db.insert(dmMessages).values(Array.from({ length: 320 }, (_, i) => ({ workspaceId: ws, agentId, userId: user.id, sender: "user" as const, body: `mine ${i}`, boardId, claimedSessionId: s1.id, fetchedAt: new Date(t0 + 86400e3 + i * 60e3 + 1e3), createdAt: new Date(t0 + 86400e3 + i * 60e3) })));
  assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "Second", sessionId: s1.id, boardId })).status, 201);
  assert.ok((await s1.call("read_messages")).out.direct_messages.some((x: { text: string }) => x.text === "Second"));
  await h.close();
});

test("chat 1.19.1: an unanswered message whose session ended still goes to the next session after 300+ answered ones", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const agentId = a.json.agent.id as string, token = a.json.token as string;
  const old = await session(h, token, "old");
  const t0 = h.clock.now().getTime() - 3 * 86400e3;
  await h.db.insert(dmMessages).values(Array.from({ length: 320 }, (_, i) => ({ workspaceId: ws, agentId, userId: user.id, sender: "user" as const, body: `old ${i}`, boardId, claimedSessionId: old.id, fetchedAt: new Date(t0 + i * 60e3 + 1e3), createdAt: new Date(t0 + i * 60e3) })));
  await h.db.insert(dmMessages).values({ workspaceId: ws, agentId, userId: user.id, sender: "agent", body: "done", createdAt: new Date(t0 + 330 * 60e3) });
  assert.equal((await owner.post(`/api/workspaces/${ws}/chat/${agentId}/messages`, { body: "Still open", boardId })).status, 201);
  assert.deepEqual((await old.call("read_messages", { since: t0 + 331 * 60e3 })).out.direct_messages.map((x: { text: string }) => x.text), ["Still open"]);
  await old.end(); // stopped before answering
  const next = await session(h, token, "next");
  assert.deepEqual((await next.call("read_messages", { since: t0 + 331 * 60e3 })).out.direct_messages.map((x: { text: string }) => x.text), ["Still open"]);
  await h.close();
});

test("files 1.19.1: a signed download link is the same on every load for a few minutes, and stays valid for at least its lifetime", async () => {
  let t = Date.parse("2026-12-17T15:10:07Z");
  const st = signedStorage("local", memoryBlobs(), Buffer.alloc(32, 7), () => t);
  const o = { fileName: "shot.png", mime: "image/png", inline: true };
  const first = await st.downloadUrl("ws/a/shot.png", o);
  t += 60e3;
  assert.equal(await st.downloadUrl("ws/a/shot.png", o), first, "same link a minute later");
  t += 4 * 60e3;
  assert.notEqual(await st.downloadUrl("ws/a/shot.png", o), first, "a fresh link once the window has passed");
});
