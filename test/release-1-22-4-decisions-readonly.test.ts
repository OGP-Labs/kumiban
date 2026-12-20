// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.4: a decision on a board that is read-only on the Free plan can't be answered. The detail's can.answer says so
// (the card dialog then draws no option buttons or Choose), the app's answer is 403 board_read_only, and so is an answer
// through the shared write path the Slack option buttons use.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import type { Env } from "../src/server/env.ts";
import { workspaces } from "../src/server/db/schema.ts";
import { answerDecision, decisionAccess } from "../src/server/decision-answer.ts";
import { ApiError } from "../src/server/http.ts";

const ON: Partial<Env> = { billingEnabled: true, stripe: { secretKey: "sk_test_only", webhookSecret: "whsec_test_only", automaticTax: true }, billingExemptDomains: [] };

async function session(h: H, token: string) {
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
  await call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  return { call };
}

test("read-only board: can.answer is false and answers are 403 board_read_only, in the app and through the Slack path", async () => {
  const h = await harness(ON);
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const have = (await owner.get(`/api/workspaces/${ws}/boards`)).json.boards as { id: string }[];
  for (let i = have.length; i < 3; i++) assert.equal((await owner.post(`/api/workspaces/${ws}/boards`, { name: `Board ${i + 1}` })).status, 201);
  const keep = ((await owner.get(`/api/workspaces/${ws}/boards`)).json.boards as { id: string }[]).map((b) => b.id);
  // a fourth board while on Pro, with an open decision waiting on the owner
  await h.db.update(workspaces).set({ plan: "pro" }).where(eq(workspaces.id, ws));
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const k = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card as { id: string; ref: string };
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  const s = await session(h, a.json.token as string);
  const id = (await s.call("ask_person", { card_id: k.ref, question: "Retry cap?", options: [{ key: "A", label: "Three" }, { key: "B", label: "Five" }], wait_seconds: 0 })).decision_id as string;
  const before = (await owner.get(`/api/decisions/${id}`)).json.decision;
  assert.equal(before.to.id, user.id);
  assert.equal(before.can.answer, true);

  // back on Free with the first three boards editable: Payments is read-only
  await h.db.update(workspaces).set({ plan: "free", editableBoardIds: keep }).where(eq(workspaces.id, ws));
  assert.equal((await owner.get(`/api/boards/${boardId}`)).json.board.readOnly, true);
  const det = (await owner.get(`/api/decisions/${id}`)).json.decision;
  assert.equal(det.can.answer, false);
  const card = (await owner.get(`/api/cards/${k.id}/decisions`)).json.decisions as { id: string; can: { answer: boolean } }[];
  assert.equal(card.find((x) => x.id === id)?.can.answer, false);
  const r = await owner.post(`/api/decisions/${id}/answer`, { option: "A" });
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, "board_read_only");

  // the Slack option buttons' write path (src/server/routes/slack-inbound.ts) refuses it too
  const acc = await decisionAccess(h.db, { id: user.id, deletedAt: null }, id);
  await assert.rejects(answerDecision({ db: h.db, now: h.clock.now, hub: h.hub, env: h.env }, acc, { option: "A" }, { source: "slack" }),
    (e: unknown) => e instanceof ApiError && e.code === "board_read_only");
  assert.equal((await owner.get(`/api/decisions/${id}`)).json.decision.status, "open");

  // editable again: it can be answered
  await h.db.update(workspaces).set({ plan: "pro" }).where(eq(workspaces.id, ws));
  assert.equal((await owner.get(`/api/decisions/${id}`)).json.decision.can.answer, true);
  assert.equal((await owner.post(`/api/decisions/${id}/answer`, { option: "A" })).status, 200);
  await h.close();
});
