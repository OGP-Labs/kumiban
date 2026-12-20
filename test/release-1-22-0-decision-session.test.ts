// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.0 (SPEC §11m.12): Hand to another session for one decision while the asking session is still open; the
// decision detail says how many other open sessions the asking agent has.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { decisions } from "../src/server/db/schema.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role })).status, 201);
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return b;
}
async function session(h: H, token: string, branch: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return r.status === 200 ? await r.json() : null;
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await rpc("tools/call", { name, arguments: args })).result;
    assert.ok(!res.isError, String(res.content[0].text));
    return JSON.parse(res.content[0].text);
  };
  await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  const hello = await call("hello", { repo: "northwind/payments", branch, board_id: "PAY" });
  return { call, id: hello.session as string };
}

test("decision: Hand to another session moves one question to another open session; owner or admin only", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const k1 = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card as { ref: string };
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const token = a.json.token as string;
  const s1 = await session(h, token, "main");
  const q = await s1.call("ask_person", { card_id: k1.ref, question: "Retry cap?", wait_seconds: 0 });
  const id = q.decision_id as string;
  // one session: nothing to hand to
  assert.equal((await owner.get(`/api/decisions/${id}`)).json.decision.ownerSession.others, 0);
  const s2 = await session(h, token, "fix-refunds");
  const det = (await owner.get(`/api/decisions/${id}`)).json.decision;
  assert.equal(det.ownerSession.status !== "ended", true);
  assert.equal(det.ownerSession.others, 1);
  // a member who doesn't own the agent can see the board but can't hand its sessions' work
  const marek = await join(h, owner, ws, "marek@example.test", "member");
  assert.equal((await marek.post(`/api/decisions/${id}/hand`, { sessionId: s2.id })).status, 403);
  // the session it is already with: 400
  assert.equal((await owner.post(`/api/decisions/${id}/hand`, { sessionId: s1.id })).status, 400);
  const ok = await owner.post(`/api/decisions/${id}/hand`, { sessionId: s2.id });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const [d] = await h.db.select().from(decisions).where(eq(decisions.id, id));
  assert.equal(d!.ownerSessionId, s2.id);
  assert.ok(ok.json.decision.messages.some((m: { body: string }) => /^Handed to Claude Code · Ana · northwind\/payments · fix-refunds by /.test(m.body)));
  // the new session has it as its own
  assert.ok(JSON.stringify((await s2.call("read_messages", {})).waiting_on_people).includes(id));
  await h.close();
});
