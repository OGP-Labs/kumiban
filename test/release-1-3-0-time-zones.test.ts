// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0 (SPEC §6.2e, Settings › Account): one time zone per person. It is saved from the browser or Settings
// (PATCH /api/me); hello returns now (UTC), the owner's zone and each person's; ask_person, get_decision and
// read_messages carry the zone of the person asked or the sender; active hours and notification times use it too.
// Agent sessions have no zone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";

type B = ReturnType<typeof browser>;
function mcp(h: H, token: string) {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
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
async function join(h: H, owner: B, ws: string, email: string, role: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role })).status, 201);
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}
async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
  const lena = await join(h, owner, ws, "lena@example.test", "member");
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  return { h, owner, ws, user, boardId, lena, agentId: a.json.agent.id as string, m };
}

test("PATCH /api/me stores an IANA zone and /api/me returns it; anything else is refused", async () => {
  const w = await world();
  assert.equal((await w.owner.get("/api/me")).json.user.timeZone, null);
  const ok = await w.owner.patch("/api/me", { timeZone: "Asia/Kolkata" });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.user.timeZone, "Asia/Kolkata");
  assert.equal((await w.owner.get("/api/me")).json.user.timeZone, "Asia/Kolkata");
  for (const bad of ["IST", "Mars/Olympus", "<script>", "x".repeat(80)]) assert.equal((await w.owner.patch("/api/me", { timeZone: bad })).status, 400, bad);
  assert.equal((await w.owner.get("/api/me")).json.user.timeZone, "Asia/Kolkata");
});

test("hello: now in UTC, the owner's zone, each person's zone (null if unknown); no zone for the session", async () => {
  const w = await world();
  await w.owner.patch("/api/me", { timeZone: "Asia/Kolkata" });
  // the session's own zone doesn't matter (decided 2026-12-11): an old client's timezone argument is ignored, not stored
  const hi = await w.m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY", timezone: "Europe/Berlin" });
  assert.equal(hi.now, w.h.clock.now().toISOString());
  assert.match(hi.now, /Z$/);
  assert.equal(hi.owner_time_zone, "Asia/Kolkata");
  const people = hi.people as { id: string; time_zone: string | null }[];
  assert.equal(people.find((p) => p.id === w.user.id)?.time_zone, "Asia/Kolkata");
  assert.equal(people.find((p) => p.id === w.lena.id)?.time_zone, null);
  assert.equal(hi.timezone_ignored, undefined);
  const ag = (await w.owner.get(`/api/workspaces/${w.ws}/agents`)).json.agents.find((a: { id: string }) => a.id === w.agentId);
  const row = ag.sessions.find((s: { id: string }) => s.id === hi.session);
  assert.ok(row);
  assert.equal("timeZone" in row, false);
});

test("one zone per person: active hours and notification times read the person's zone from Settings › Account", async () => {
  const w = await world();
  assert.equal((await w.owner.get("/api/me/notifications")).json.prefs.timeZone, "UTC"); // none set yet
  await w.owner.patch("/api/me", { timeZone: "Asia/Kolkata" });
  assert.equal((await w.owner.get("/api/me/notifications")).json.prefs.timeZone, "Asia/Kolkata");
  const p = (await w.owner.get("/api/me/notifications")).json.prefs;
  // saving the prefs with another zone doesn't change the person's zone
  assert.equal((await w.owner.put("/api/me/notifications", { ...p, activeFrom: 8, timeZone: "Europe/Berlin" })).status, 200);
  const after = (await w.owner.get("/api/me/notifications")).json.prefs;
  assert.equal(after.timeZone, "Asia/Kolkata");
  assert.equal(after.activeFrom, 8);
  assert.equal((await w.owner.get("/api/me")).json.user.timeZone, "Asia/Kolkata");
});

test("ask_person and get_decision carry the asked person's zone; read_messages carries the sender's", async () => {
  const w = await world();
  await w.lena.b.patch("/api/me", { timeZone: "America/New_York" });
  await w.owner.patch("/api/me", { timeZone: "Asia/Kolkata" });
  await w.m.call("hello", { repo: "northwind/payments", board_id: "PAY" });
  const asked = await w.m.call("ask_person", { question: "Retry window?", to: "lena", wait_seconds: 0, options: [{ label: "1 h" }, { label: "24 h" }] });
  assert.equal(asked.for_time_zone, "America/New_York");
  const got = await w.m.call("get_decision", { decision_id: asked.decision_id });
  assert.equal(got.for_time_zone, "America/New_York");
  const mine = await w.m.call("ask_person", { question: "Ship today?", wait_seconds: 0 });
  assert.equal(mine.for_time_zone, "Asia/Kolkata");
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/chat/${w.agentId}/messages`, { body: "When is it done?" })).status, 201);
  const inbox = await w.m.call("read_messages", {});
  const msg = (inbox.direct_messages as { text: string; time_zone?: string | null }[]).find((x) => x.text === "When is it done?");
  assert.equal(msg?.time_zone, "Asia/Kolkata");
});
