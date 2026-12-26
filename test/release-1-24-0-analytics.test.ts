// SPDX-License-Identifier: FSL-1.1-MIT
// 1.24.0 (SPEC §6.2g): agent usage and cost per card. report_usage validation, the delta store (repeats and
// reconnects never count twice), card attribution, hosted Pro only (billing off and Free store nothing), who sees
// what, the cost estimate (including a model without a list price), the people API's shapes, and the plugin's
// transcript sums and report timing.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { agentSessions, agentUsage, agents, workspaces } from "../src/server/db/schema.ts";
import { estimateCost, priceKey, priceOf } from "../src/server/usage-prices.ts";
import { stampsOf } from "../src/server/sessions.ts";
import { UsageReporter, hookNote, sumTranscript } from "../bridge/lib/usage.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}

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
  return { rpc, call, get sid() { return sid; } };
}

async function world(o: { billing?: boolean; plan?: "free" | "pro" } = {}) {
  const h = await harness(o.billing === false ? {} : { billingEnabled: true });
  const { b: owner, workspaceId: ws } = await setUp(h);
  if (o.plan !== "free") await h.db.update(workspaces).set({ plan: "pro" }).where(eq(workspaces.id, ws));
  const board = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" })).json.board;
  const full = (await owner.get(`/api/boards/${board.id}`)).json;
  const card = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card;
  const card2 = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Payout report" })).json.card;
  const a = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" })).json;
  const m = mcp(h, a.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } });
  await m.call("hello", { repo: "northwind/payments", board_id: board.id });
  return { h, owner, ws, boardId: board.id as string, listId: full.lists[0].id as string, card, card2, agentId: a.agent.id as string, token: a.token as string, m };
}

const SONNET = (input: number, output: number, extra: Record<string, number> = {}) => ({ model: "claude-sonnet-5-5", input_tokens: input, output_tokens: output, ...extra });

test("prices: model ids as clients report them, the estimate, and a model without a list price", () => {
  assert.equal(priceKey("claude-opus-4-5-20251101"), "claude-opus-4-5");
  assert.equal(priceKey("us.anthropic.claude-sonnet-4-5-20250929-v1:0"), "claude-sonnet-4-5");
  assert.equal(priceKey("claude-opus-4-5@20251101"), "claude-opus-4-5");
  assert.equal(priceKey("Claude-Opus-5-5[1m]"), "claude-opus-5-5");
  assert.ok(priceOf("claude-haiku-5-5"));
  assert.equal(priceOf("gpt-5"), null);
  // 1M input at $2, 1M output at $10, 1M cache reads at $0.10, 1M cache writes of which half for 1 hour ($2.50 / $4)
  assert.equal(estimateCost("claude-sonnet-5-5", { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6, cacheWrite1h: 5e5 }), 2 + 10 + 0.1 + 1.25 + 2);
  // the 1-hour part can't exceed all writes
  assert.equal(estimateCost("claude-sonnet-5-5", { input: 0, output: 0, cacheRead: 0, cacheWrite: 1e6, cacheWrite1h: 9e6 }), 4);
  assert.equal(estimateCost("some-local-model", { input: 1e6, output: 1e6, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 }), null);
});

test("report_usage: input is checked; it stamps nothing and never clears the spending-limit mark", async () => {
  const w = await world();
  assert.match((await w.m.call("report_usage", {})).error ?? "", /models/);
  assert.ok((await w.m.call("report_usage", { models: [] })).error);
  assert.ok((await w.m.call("report_usage", { models: [SONNET(-1, 0)] })).error);
  assert.ok((await w.m.call("report_usage", { models: [SONNET(1.5, 0)] })).error);
  assert.ok((await w.m.call("report_usage", { models: Array.from({ length: 21 }, (_, i) => ({ model: `m${i}`, input_tokens: 1 })) })).error);
  assert.ok((await w.m.call("report_usage", { models: [{ model: "x".repeat(101), input_tokens: 1 }] })).error);
  assert.match((await w.m.call("report_usage", { models: [{ model: "  ", input_tokens: 1 }] })).error ?? "", /at least one model/);

  assert.deepEqual(stampsOf([{ method: "tools/call", name: "report_usage" }]), { listened: false, worked: false, calls: 0 });
  assert.equal((await w.m.call("report_limit", { note: "Daily budget used" })).error, null);
  const [before] = await w.h.db.select().from(agentSessions).where(eq(agentSessions.agentId, w.agentId));
  w.h.clock.advance(60e3);
  assert.equal((await w.m.call("report_usage", { models: [SONNET(10, 5)] })).error, null);
  const [a] = await w.h.db.select().from(agents).where(eq(agents.id, w.agentId));
  assert.ok(a!.cappedAt, "still capped");
  const [after] = await w.h.db.select().from(agentSessions).where(eq(agentSessions.id, before!.id));
  assert.equal(after!.workedAt?.getTime(), before!.workedAt?.getTime(), "worked_at unchanged");
  assert.equal(after!.calls, before!.calls, "not counted as a call");
});

test("hosted only: without billing and on Free the call succeeds, stores nothing, and the API isn't there", async () => {
  for (const o of [{ billing: false }, { plan: "free" as const }]) {
    const w = await world(o);
    await w.m.call("set_working", { card_id: w.card.ref });
    const r = await w.m.call("report_usage", { models: [SONNET(100, 50)], tool_calls: 3 });
    assert.equal(r.error, null);
    assert.equal(r.out.stored, false);
    assert.match(r.out.reason, o.billing === false ? /doesn't keep usage/ : /Pro plan/);
    assert.equal((await w.h.db.select().from(agentUsage)).length, 0);
    const api = await w.owner.get(`/api/workspaces/${w.ws}/usage`);
    const card = await w.owner.get(`/api/cards/${w.card.id}/usage`);
    if (o.billing === false) { assert.equal(api.status, 404); assert.equal(card.status, 404); }
    else { assert.equal(api.status, 403); assert.equal(api.json.error.code, "not_pro"); assert.equal(card.status, 403); }
  }
});

test("running totals store the change once: repeats store nothing, a new card gets only what came after, and a reconnect doesn't count again", async () => {
  const w = await world();
  await w.m.call("set_working", { card_id: w.card.ref });
  const r1 = await w.m.call("report_usage", { run: "conv-1", models: [SONNET(1000, 200, { cache_write_tokens: 400, cache_write_1h_tokens: 100, cache_read_tokens: 5000 })], tool_calls: 4, subagents: 1, effort: "high" });
  assert.equal(r1.out.stored, true);
  assert.equal(r1.out.card_id, w.card.ref);
  assert.ok(r1.out.estimated_cost_usd > 0);
  const again = await w.m.call("report_usage", { run: "conv-1", models: [SONNET(1000, 200, { cache_write_tokens: 400, cache_write_1h_tokens: 100, cache_read_tokens: 5000 })], tool_calls: 4, subagents: 1 });
  assert.equal(again.out.stored, false);
  assert.match(again.out.reason, /Nothing new/);

  w.h.clock.advance(60e3);
  // the session moves to the second card; the next report's growth counts there, with a second model and an unknown one
  await w.m.call("set_working", { card_id: w.card2.ref });
  const r2 = await w.m.call("report_usage", { run: "conv-1", models: [SONNET(1500, 300, { cache_write_tokens: 400, cache_write_1h_tokens: 100, cache_read_tokens: 5000 }), { model: "claude-haiku-5-5", input_tokens: 70 }, { model: "local-llm", output_tokens: 9 }], tool_calls: 6, subagents: 1 });
  assert.equal(r2.out.card_id, w.card2.ref);
  const rows = await w.h.db.select().from(agentUsage);
  const on = (cardId: string) => rows.filter((r) => r.cardId === cardId);
  assert.deepEqual(on(w.card.id).map((r) => [r.model, r.inputTokens, r.outputTokens, r.cacheWriteTokens, r.cacheWrite1hTokens, r.cacheReadTokens, r.toolCalls, r.subagents, r.effort]),
    [["claude-sonnet-5-5", 1000, 200, 400, 100, 5000, 4, 1, "high"]]);
  const two = on(w.card2.id).sort((a, b) => a.model.localeCompare(b.model));
  assert.deepEqual(two.map((r) => [r.model, r.inputTokens, r.outputTokens, r.cacheWriteTokens]), [["claude-haiku-5-5", 70, 0, 0], ["claude-sonnet-5-5", 500, 100, 0], ["local-llm", 0, 9, 0]]);
  assert.equal(two.reduce((t, r) => t + r.toolCalls, 0), 2, "tool calls: only the growth");
  assert.equal(two.find((r) => r.model === "local-llm")!.costUsd, null);
  assert.equal(two.find((r) => r.model === "claude-sonnet-5-5")!.costUsd, estimateCost("claude-sonnet-5-5", { input: 500, output: 100, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0 }));

  // the client reconnects on a new Kumiban session and sends the same conversation's totals: nothing new
  const m2 = mcp(w.h, w.token);
  await m2.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } });
  await m2.call("hello", { repo: "northwind/payments", board_id: w.boardId });
  const re = await m2.call("report_usage", { run: "conv-1", models: [SONNET(1500, 300, { cache_write_tokens: 400, cache_write_1h_tokens: 100, cache_read_tokens: 5000 }), { model: "claude-haiku-5-5", input_tokens: 70 }, { model: "local-llm", output_tokens: 9 }], tool_calls: 6, subagents: 1 });
  assert.equal(re.out.stored, false);
  // a total that went down stores nothing; without set_working the usage has no card
  const low = await m2.call("report_usage", { run: "conv-1", models: [SONNET(10, 1)] });
  assert.equal(low.out.stored, false);
  // back to the first card on the first session: a held card named again takes the usage
  w.h.clock.advance(60e3);
  await w.m.call("set_working", { card_id: w.card.ref });
  assert.equal((await w.m.call("report_usage", { run: "conv-1", models: [SONNET(1600, 300)] })).out.card_id, w.card.ref);
  const solo = await m2.call("report_usage", { models: [SONNET(5, 5)] });
  assert.equal(solo.out.stored, true);
  assert.equal(solo.out.card_id, null);
  const [own] = (await w.h.db.select().from(agentUsage)).filter((r) => r.run.startsWith("session:"));
  assert.equal(own!.cardId, null);
});

test("people API: by card, board and agent, one card by session, cost marked as an estimate", async () => {
  const w = await world();
  await w.m.call("set_working", { card_id: w.card.ref });
  await w.m.call("report_usage", { run: "c1", models: [SONNET(1e6, 1e5)], tool_calls: 12, subagents: 2 });
  w.h.clock.advance(60e3);
  await w.m.call("set_working", { card_id: w.card2.ref });
  await w.m.call("report_usage", { run: "c1", models: [SONNET(1.5e6, 1e5), { model: "local-llm", input_tokens: 10 }], tool_calls: 20, subagents: 2 });

  const byCard = await w.owner.get(`/api/workspaces/${w.ws}/usage?by=card`);
  assert.equal(byCard.status, 200, JSON.stringify(byCard.json));
  assert.equal(byCard.json.estimate, true);
  assert.equal(byCard.json.currency, "USD");
  const first = byCard.json.rows.find((r: { card: { id: string } }) => r.card.id === w.card.id);
  assert.deepEqual(first, { card: { id: w.card.id, ref: w.card.ref, title: "Refund flow", boardId: w.boardId }, input_tokens: 1e6, output_tokens: 1e5, cache_write_tokens: 0, cache_read_tokens: 0, tool_calls: 12, subagents: 2, sessions: 1, models: ["claude-sonnet-5-5"], estimated_cost_usd: 3, cost_complete: true });
  const second = byCard.json.rows.find((r: { card: { id: string } }) => r.card.id === w.card2.id);
  assert.equal(second.cost_complete, false, "an unpriced model makes the cost partial");
  assert.equal(second.estimated_cost_usd, 1);

  const byBoard = await w.owner.get(`/api/workspaces/${w.ws}/usage?by=board`);
  assert.equal(byBoard.json.rows.length, 1);
  assert.equal(byBoard.json.rows[0].board.id, w.boardId);
  assert.equal(byBoard.json.rows[0].input_tokens, 1.5e6 + 10);
  assert.equal(byBoard.json.rows[0].tool_calls, 20);
  const byAgent = await w.owner.get(`/api/workspaces/${w.ws}/usage?by=agent`);
  assert.deepEqual(byAgent.json.rows.map((r: { agent: { name: string }; estimated_cost_usd: number }) => [r.agent.name, r.estimated_cost_usd]), [["Claude Code · Ana", 4]]);

  const one = await w.owner.get(`/api/cards/${w.card2.id}/usage`);
  assert.equal(one.status, 200);
  assert.equal(one.json.card.ref, w.card2.ref);
  assert.equal(one.json.sessions.length, 1);
  assert.equal(one.json.sessions[0].agent.name, "Claude Code · Ana");
  assert.equal(one.json.sessions[0].session.repo, "northwind/payments");
  assert.equal(one.json.totals.input_tokens, 5e5 + 10);

  // the range: a day with nothing, and bad input
  assert.deepEqual((await w.owner.get(`/api/workspaces/${w.ws}/usage?from=2026-01-01&to=2026-01-31`)).json.rows, []);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/usage?by=session`)).status, 400);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/usage?from=2026-12-09&to=2026-12-01`)).status, 400);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/usage?from=2025-01-01&to=2026-12-01`)).status, 400);
});

test("who sees what: owner and admin every agent, a member their own agents, a guest nothing, nobody another workspace", async () => {
  const w = await world();
  const admin = await join(w.h, w.owner, w.ws, "ada@example.test", "admin");
  const mem = await join(w.h, w.owner, w.ws, "milo@example.test", "member");
  const guest = await join(w.h, w.owner, w.ws, "gus@example.test", "guest", w.boardId);
  const mine = (await mem.b.post(`/api/workspaces/${w.ws}/agents`, { name: "Cursor · Milo", client: "cursor" })).json;
  const mm = mcp(w.h, mine.token);
  await mm.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "cursor" } });
  await mm.call("hello", { repo: "northwind/payments", board_id: w.boardId });
  await mm.call("set_working", { card_id: w.card2.ref });
  assert.equal((await mm.call("report_usage", { models: [SONNET(100, 10)] })).out.stored, true);
  await w.m.call("set_working", { card_id: w.card.ref });
  await w.m.call("report_usage", { models: [SONNET(900, 90)] });

  const agentsOf = async (b: B) => (await b.get(`/api/workspaces/${w.ws}/usage?by=agent`)).json.rows.map((r: { agent: { name: string } }) => r.agent.name).sort();
  assert.deepEqual(await agentsOf(w.owner), ["Claude Code · Ana", "Cursor · Milo"]);
  assert.deepEqual(await agentsOf(admin.b), ["Claude Code · Ana", "Cursor · Milo"]);
  assert.deepEqual(await agentsOf(mem.b), ["Cursor · Milo"]);
  const memCards = (await mem.b.get(`/api/workspaces/${w.ws}/usage?by=card`)).json.rows;
  assert.deepEqual(memCards.map((r: { card: { id: string } }) => r.card.id), [w.card2.id]);
  assert.deepEqual((await mem.b.get(`/api/cards/${w.card.id}/usage`)).json.sessions, [], "another person's agent's work on a card stays hidden");
  const g = await guest.b.get(`/api/workspaces/${w.ws}/usage?by=card`);
  assert.equal(g.status, 403);
  assert.equal((await guest.b.get(`/api/cards/${w.card.id}/usage`)).status, 403);

  // someone from another workspace gets nothing: not a member there, and the card is not theirs to see
  const other = browser(w.h, "198.51.100.9");
  assert.equal((await other.post("/api/auth/signup", { name: "Zed Outsider", email: "zed@example.test", password: "a long passphrase" })).status, 201);
  assert.equal((await other.get(`/api/workspaces/${w.ws}/usage`)).status, 404);
  assert.equal((await other.get(`/api/cards/${w.card.id}/usage`)).status, 404);
});

test("the plugin: transcript sums per model, counted once per message, with subagents and tool calls", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kb-usage-"));
  const main = path.join(dir, "conv.jsonl");
  const msg = (id: string, model: string, usage: Record<string, unknown>, content: unknown[], extra: Record<string, unknown> = {}) =>
    JSON.stringify({ type: "assistant", ...extra, message: { id, model, role: "assistant", content, usage } });
  const u = (i: number, o: number, cw = 0, h1 = 0, cr = 0) => ({ input_tokens: i, output_tokens: o, cache_creation_input_tokens: cw, cache_read_input_tokens: cr, cache_creation: { ephemeral_1h_input_tokens: h1, ephemeral_5m_input_tokens: cw - h1 } });
  fs.writeFileSync(main, [
    JSON.stringify({ type: "user", message: { role: "user", content: "hi" } }),
    msg("m1", "claude-opus-5-5", u(10, 100, 50, 50, 1000), [{ type: "thinking" }]),
    msg("m1", "claude-opus-5-5", u(10, 100, 50, 50, 1000), [{ type: "tool_use", id: "t1", name: "Read" }]), // same message, next block
    msg("m2", "claude-opus-5-5", u(5, 20, 0, 0, 2000), [{ type: "tool_use", id: "t2", name: "Bash" }]),
    msg("m3", "<synthetic>", u(0, 0), [{ type: "text" }]),
    msg("s1", "claude-haiku-5-5", u(3, 4), [{ type: "text" }], { isSidechain: true, agentId: "old1" }),
    "not json",
  ].join("\n") + "\n");
  fs.mkdirSync(path.join(dir, "conv", "subagents"), { recursive: true });
  fs.writeFileSync(path.join(dir, "conv", "subagents", "agent-a1.jsonl"), msg("x1", "claude-haiku-5-5", u(7, 8), [{ type: "tool_use" }], { isSidechain: true, agentId: "a1" }) + "\n");
  fs.writeFileSync(path.join(dir, "conv", "subagents", "agent-a1.meta.json"), "{}");
  const s = await sumTranscript(main);
  assert.deepEqual(s, {
    models: [
      { model: "claude-haiku-5-5", input_tokens: 10, output_tokens: 12, cache_write_tokens: 0, cache_write_1h_tokens: 0, cache_read_tokens: 0 },
      { model: "claude-opus-5-5", input_tokens: 15, output_tokens: 120, cache_write_tokens: 50, cache_write_1h_tokens: 50, cache_read_tokens: 3000 },
    ],
    tool_calls: 3, subagents: 2, // one in the old format (main file), one in its own file
  });
  fs.rmSync(dir, { recursive: true, force: true });

  assert.deepEqual(hookNote(JSON.stringify({ session_id: "abc", transcript_path: "/t.jsonl", hook_event_name: "Stop", effort: { level: "high" } })), { session_id: "abc", transcript_path: "/t.jsonl", event: "Stop", effort: "high" });
  assert.equal(hookNote("{}"), null);
  assert.equal(hookNote("nope"), null);
});

test("the plugin sends when something changed, at most once per gap, and at once when the conversation ends", async () => {
  let t = 0, totals = 100;
  const sent: Record<string, unknown>[] = [];
  const r = new UsageReporter({
    now: () => t, gapMs: 300e3,
    sum: async () => ({ models: [{ model: "claude-sonnet-5-5", input_tokens: totals, output_tokens: 1, cache_write_tokens: 0, cache_write_1h_tokens: 0, cache_read_tokens: 0 }], tool_calls: 1, subagents: 0 }),
    send: async (a) => { sent.push(a); return true; },
  });
  const note = (event: string) => ({ session_id: "conv", transcript_path: "/x.jsonl", event, effort: "medium" });
  await r.note(note("Stop"));
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.run, "conv");
  assert.equal(sent[0]!.effort, "medium");
  t += 60e3; totals = 200;
  await r.note(note("Stop")); // within the gap: waits
  assert.equal(sent.length, 1);
  await r.note(note("SessionEnd")); // the end: at once
  assert.equal(sent.length, 2);
  t += 600e3;
  await r.note(note("Stop")); // nothing changed: nothing sent
  assert.equal(sent.length, 2);
  r.close();
});
