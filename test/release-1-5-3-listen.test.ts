// SPDX-License-Identifier: FSL-1.1-MIT
// 1.5.3 (SPEC §6.2 MCP prompts and instructions, §6.3 "How a session hears things"): the recurring check is
// Automatically's default again; the Claude Code plugin is the real-time option (push_hint names its cost), and a
// pushed session starts no check. listen_required stays retired. One source of truth for "working on a card": the
// session holds, with the session's status, on the card face (presence), the card detail and the Agents page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, setUp } from "./helpers.ts";
import { instructionsText, listenInstruction, listenLine, wordCount } from "../src/server/agents/playbook.ts";
import type { InstructionsInput } from "../src/server/agents/playbook.ts";
import { NOT_LISTEN_TIP } from "../src/shared/session-status.ts";

const fake = (x: Partial<InstructionsInput> = {}): InstructionsInput => ({ name: "Robo · Lena", owner: "Lena Park", boards: [{ name: "Payments", prefix: "PAY" }],
  perms: { create: true, move: true, edit: true, post: true, archive: true, lists: true }, paused: true, instructions: null, ...x });

test("pure: Automatically starts the recurring check unless pushed; Ask and Off unchanged; within 600 words", () => {
  const auto = listenInstruction({ mode: "automatic", every: 10 })!;
  assert.match(auto, /^Start the listen prompt now \(a recurring check every 10 minutes\) and tell your user in one line how to stop it\./);
  assert.match(auto, /If hello has push_hint, pass it on once\./);
  assert.match(auto, /Subagents and one-off non-interactive runs don't\.$/);
  assert.match(listenInstruction({ mode: "automatic", every: 10 }, true)!, /Don't start a recurring check\.$/);
  assert.match(listenInstruction({ mode: "ask", every: 10 })!, /^Ask your user once whether to start a recurring check every 10 minutes/);
  assert.equal(listenInstruction({ mode: "off", every: 10 }), null);
  assert.match(listenLine({ mode: "automatic", every: 2 }), /every 2 minutes, saying how to stop it\. Not in subagents/);
  assert.equal(listenLine({ mode: "off", every: 2 }), "");
  for (const mode of ["automatic", "ask", "off"] as const) {
    const t = instructionsText(fake({ listen: { mode, every: 30 } }));
    assert.ok(wordCount(t) <= 600, `${mode}: ${wordCount(t)} words`);
    assert.match(t, /How you hear things: Kumiban wakes you, your recurring check finds it, or tool results carry inbox/);
    assert.doesNotMatch(t, /never start a recurring check/);
  }
  assert.match(NOT_LISTEN_TIP.automatic, /hasn’t started its recurring check yet/);
  assert.match(NOT_LISTEN_TIP.automatic, /Kumiban plugin wakes it/);
});

test("hello: a Claude Code session without push starts the check and gets push_hint once; a pushed one starts none", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  assert.equal((await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).status, 201);
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Lena", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const token = a.json.token as string;
  const open = async (client: string, args: Record<string, unknown> = {}) => {
    let sid = "", n = 0;
    const rpc = async (method: string, params: unknown = {}) => {
      const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
      if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
      return r.json();
    };
    const init = await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: client } });
    const call = async (name: string, x: Record<string, unknown>) => JSON.parse((await rpc("tools/call", { name, arguments: x })).result.content[0].text);
    return { instructions: String(init.result.instructions), hello: await call("hello", { repo: "acme/payments", board_id: "PAY", ...args }), call };
  };

  const plain = await open("claude-code");
  assert.match(plain.instructions, /After hello, follow its listen\.instruction: with the Kumiban plugin you are woken and start no check; otherwise start the listen prompt \(a recurring check\) every 5 minutes/);
  assert.match(plain.hello.listen.instruction, /^Start the listen prompt now \(a recurring check every 5 minutes\)/);
  assert.match(plain.hello.push_hint, /^For real-time updates instead of the recurring check, install the Kumiban plugin for Claude Code \(one more install step\): .*docs\/connect-your-agent\.md#push$/);
  assert.equal((await plain.call("hello", { repo: "acme/payments", board_id: "PAY" })).push_hint, undefined, "one time");
  assert.equal((await plain.call("list_my_cards", {})).listen_required, undefined, "listen_required stays retired");

  const pushed = await open("claude-code", { push: "monitor" });
  assert.match(pushed.hello.listen.instruction, /^Kumiban wakes this session/);
  assert.equal(pushed.hello.push_hint, undefined);

  const other = await open("codex");
  assert.match(other.hello.listen.instruction, /^Start the listen prompt now/);
  assert.equal(other.hello.push_hint, undefined, "the plugin hint is for Claude Code only");
  await h.close();
});

test("working on a card: one source (session holds); an idle session keeps its card everywhere, with status idle", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h, { name: "Lena Park", email: "lena@example.test" });
  assert.equal((await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY", template: "blank" })).status, 201);
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Robo · Lena", client: "claude_code" });
  const token = a.json.token as string, agentId = a.json.agent.id as string;
  let sid = "", n = 0;
  const call = async (name: string, x: Record<string, unknown>) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: x } }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return JSON.parse(((await r.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text);
  };
  const init = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } } }) });
  sid = init.headers.get("mcp-session-id") ?? "";
  await call("hello", { repo: "acme/payments", board_id: "PAY" });
  const card = await call("create_card", { title: "Ship it" });
  assert.equal((await call("set_working", { card_id: card.id, note: "writing tests" })).ok, true);
  const uuid = card.uuid as string;

  const look = async () => {
    const pres = (await owner.get(`/api/workspaces/${ws}/presence`)).json.working.filter((w: { cardId: string }) => w.cardId === uuid);
    const det = (await owner.get(`/api/cards/${uuid}/agents`)).json;
    const ag = (await owner.get(`/api/workspaces/${ws}/agents`)).json.agents.find((x: { id: string }) => x.id === agentId);
    return { pres, det, ag };
  };
  const live = await look();
  assert.equal(live.pres.length, 1);
  assert.equal(live.pres[0].status, "working");
  assert.equal(live.pres[0].note, "writing tests");
  assert.equal(live.det.holder.status, "working");
  assert.equal(live.det.working[0].status, "working");
  assert.equal(live.ag.working.cardId, uuid);

  // 7 minutes without a call: idle (not ended). Every place still shows the card, all with the same status
  h.clock.advance(7 * 60e3);
  const idle = await look();
  assert.equal(idle.pres.length, 1, "the card face still shows the held card");
  assert.equal(idle.pres[0].status, "idle");
  assert.equal(idle.det.holder.status, "idle");
  assert.equal(idle.det.working[0].status, "idle");
  assert.equal(idle.ag.working.cardId, uuid);
  assert.equal(idle.ag.working.status, "idle");

  // letting go clears it everywhere at once
  await call("set_working", {});
  const gone = await look();
  assert.equal(gone.pres.length, 0);
  assert.equal(gone.det.holder, null);
  assert.equal(gone.ag.working, null);
  await h.close();
});
