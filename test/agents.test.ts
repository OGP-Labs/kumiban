// SPDX-License-Identifier: FSL-1.1-MIT
// Agents (milestone 4): MCP tools with their permission and paused (read-only) failures, sign-in by address
// (OAuth 2.1 + PKCE, in-process), tokens and rotation, owner access, the REST API with idempotency keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { normRepo, privateAddress } from "../src/server/agents/core.ts";
import { clientKey, okRedirect, slugs } from "../src/server/agents/oauth.ts";

type B = ReturnType<typeof browser>;
async function join(h: H, owner: B, ws: string, email: string, role: string, boardId?: string) {
  const r = await owner.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(boardId ? { boardId } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = browser(h);
  const j = await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return { b, id: j.json.user?.id as string };
}

// JSON-RPC over the MCP endpoint, the way a client drives it
function mcp(h: H, token: string, path = "/mcp") {
  let sid = "", n = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await h.app.request(path, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    if (r.headers.get("mcp-session-id")) sid = r.headers.get("mcp-session-id")!;
    return { status: r.status, headers: r.headers, json: r.status === 200 ? await r.json() : await r.text() };
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const res = r.json.result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
  return { rpc, call, get sid() { return sid; } };
}

async function world() {
  const h = await harness();
  const { b: owner, workspaceId: ws, user } = await setUp(h);
  const r = await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" });
  const boardId = r.json.board.id as string;
  const full = (await owner.get(`/api/boards/${boardId}`)).json;
  const k = await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" });
  const a = await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  assert.match(a.json.token, /^kbn_[0-9A-Za-z]{32}$/);
  assert.equal(a.json.agent.tokenLast4, a.json.token.slice(-4));
  assert.equal((await owner.put(`/api/cards/${k.json.card.id}/agents/${a.json.agent.id}`)).status, 200);
  return { h, owner, ws, user, boardId, prefix: r.json.board.prefix as string, lists: full.lists as { id: string; name: string }[], cardId: k.json.card.id as string, cardRef: k.json.card.ref as string, agentId: a.json.agent.id as string, token: a.json.token as string };
}

test("pure helpers: repo names, redirect URIs, client names, workspace slugs, private addresses", () => {
  assert.equal(normRepo("git@github.com:Northwind/Payments.git"), "northwind/payments");
  assert.equal(normRepo("https://github.com/northwind/web"), "northwind/web");
  assert.equal(normRepo("payments"), null);
  assert.ok(okRedirect("http://127.0.0.1:3333/cb") && okRedirect("cursor://cb") && okRedirect("https://example.test/cb"));
  assert.ok(!okRedirect("http://example.test/cb") && !okRedirect("javascript:alert(1)"));
  assert.equal(clientKey("Claude Code (kumiban)"), "claude_code");
  assert.equal(clientKey("Visual Studio Code"), "vscode");
  assert.equal(clientKey("Something"), "mcp_other");
  const s = slugs([{ id: "aaaaaa1", name: "Northwind Labs" }, { id: "bbbbbb2", name: "Northwind Ops" }, { id: "cccccc3", name: "Acme" }]);
  assert.deepEqual([...s.values()], ["northwind-labs", "northwind-ops", "acme"]);
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "::1", "fd00::1", "::ffff:127.0.0.1"]) assert.ok(privateAddress(ip), ip);
  assert.ok(!privateAddress("203.0.113.5"));
});

test("MCP: initialize, tools/list, hello, create_card, update_card, comments, set_working, list and get", async () => {
  const w = await world();
  const m = mcp(w.h, w.token);
  const init = await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } });
  assert.equal(init.status, 200);
  assert.ok(m.sid.startsWith("s_"));
  assert.match(init.json.result.instructions, /You are Claude Code · Ana, an agent owned by Ana Ruiz/);
  assert.match(init.json.result.instructions, /call ask_person and wait; do not guess/);
  const listed = (await m.rpc("tools/list")).json.result.tools as { name: string; title?: string; annotations?: Record<string, unknown> }[];
  const names = listed.map((t) => t.name);
  // 1.22.1: every tool carries a title and behaviour hints (directory review requirement)
  for (const t of listed) {
    assert.ok(t.title && t.annotations?.title === t.title, `${t.name} title`);
    assert.equal(typeof t.annotations?.readOnlyHint, "boolean", `${t.name} readOnlyHint`);
    if (!t.annotations?.readOnlyHint) assert.equal(typeof t.annotations?.destructiveHint, "boolean", `${t.name} destructiveHint`);
  }
  assert.equal(listed.find((t) => t.name === "get_card")?.annotations?.readOnlyHint, true);
  assert.equal(listed.find((t) => t.name === "delete_comment")?.annotations?.destructiveHint, true);
  for (const t of ["hello", "list_my_cards", "get_card", "create_card", "update_card", "add_comment", "upload_file", "set_working"]) assert.ok(names.includes(t), t);
  assert.equal((await w.owner.get(`/api/agents/${w.agentId}`)).json.agent.status, "connected");

  // no board linked to the repository yet: hello says so; a person links it in board settings
  let h1 = await m.call("hello", { repo: "git@github.com:northwind/payments.git", branch: "main", task: "refunds" });
  assert.equal(h1.out.board, null);
  assert.equal((await w.owner.patch(`/api/boards/${w.boardId}`, { repo: "https://github.com/Northwind/Payments" })).json.board.repo, "northwind/payments");
  h1 = await m.call("hello", { repo: "northwind/payments", branch: "main", task: "refunds" });
  assert.equal(h1.out.board.name, "Payments");
  assert.equal(h1.out.your_owner.name, "Ana Ruiz");
  assert.ok(h1.out.people.some((p: { your_owner: boolean }) => p.your_owner));
  assert.equal(h1.out.open_cards.length, 1);

  const made = await m.call("create_card", { title: "Webhook retries", description: "Retry 3 times" });
  assert.equal(made.error, null);
  assert.equal(made.out.board.name, "Payments");
  assert.equal(made.out.owner.name, "Ana Ruiz");
  assert.deepEqual(made.out.agents, ["Claude Code · Ana"]);
  const up = await m.call("update_card", { card_id: made.out.id, move_to_list: w.lists[1]!.name, add_items: [{ text: "Backoff" }, { text: "Alert" }] });
  assert.equal(up.error, null, up.error ?? "");
  assert.equal(up.out.list, w.lists[1]!.name);
  const item = up.out.checklists[0].items[0];
  const ticked = await m.call("update_card", { card_id: made.out.id, check_items: [{ item_id: item.id, done: true }] });
  assert.deepEqual(ticked.out.checklist, { done: 1, total: 2 });
  assert.equal((await m.call("add_comment", { card_id: made.out.id, body: "PR: https://example.test/pr/1" })).error, null);
  assert.equal((await m.call("set_working", { card_id: made.out.id, note: "2 of 3 retries" })).out.working.note, "2 of 3 retries");
  const got = await m.call("get_card", { card_id: made.out.id });
  assert.equal(got.out.comments[0].by, "Claude Code · Ana");
  const mine = await m.call("list_my_cards", {});
  assert.equal(mine.out.cards.length, 2);

  // people see it: the card shows the agent working, the activity names the agent, sessions show repo and branch
  const ca = (await w.owner.get(`/api/cards/${made.out.uuid}/agents`)).json;
  assert.equal(ca.working[0].note, "2 of 3 retries");
  const det = (await w.owner.get(`/api/agents/${w.agentId}`)).json.agent;
  assert.equal(det.sessions[0].repo, "northwind/payments");
  assert.equal(det.sessions[0].branch, "main");
  assert.equal(det.working.ref, made.out.id);
  // 1.2.1: the card it works on shows on the session that set it (Agents page session rows)
  assert.deepEqual(det.sessions[0].working.map((k: { ref: string }) => k.ref), [made.out.id]);
  const acts = (await w.owner.get(`/api/cards/${made.out.uuid}`)).json.activity;
  assert.ok(acts.some((e: { actorType: string; type: string }) => e.actorType === "agent" && e.type === "card_moved"));
  // 1.21.9: an agent's tick writes the event a person's does, so the activity reads completed “Backoff”
  assert.ok(acts.some((e: { actorType: string; type: string; payload: { text?: string } }) => e.actorType === "agent" && e.type === "checklist_item_done" && e.payload.text === "Backoff"));
  // done clears "Working on"
  await m.call("update_card", { card_id: made.out.id, done: true });
  assert.equal((await w.owner.get(`/api/agents/${w.agentId}`)).json.agent.working, null);
  // DELETE ends the session
  await w.h.app.request("/mcp", { method: "DELETE", headers: { authorization: `Bearer ${w.token}`, "mcp-session-id": m.sid } });
  assert.equal((await w.owner.get(`/api/agents/${w.agentId}`)).json.agent.sessions[0].live, false);
});

test("MCP: every write tool fails without its permission flag, and every write fails while paused (reads still work)", async () => {
  const w = await world();
  const m = mcp(w.h, w.token);
  const writes: [string, string, Record<string, unknown>][] = [
    ["create", "create_card", { board_id: w.prefix, title: "x" }],
    ["move", "update_card", { card_id: w.cardRef, move_to_list: w.lists[1]!.id }],
    ["edit", "update_card", { card_id: w.cardRef, title: "y" }],
    ["edit", "update_card", { card_id: w.cardRef, add_items: [{ text: "z" }] }],
    ["archive", "update_card", { card_id: w.cardRef, archived: true }],
    ["post", "add_comment", { card_id: w.cardRef, body: "hi" }],
    ["edit", "upload_file", { card_id: w.cardRef, name: "a.txt", base64: Buffer.from("hi").toString("base64") }],
  ];
  // archive is off by default
  assert.match((await m.call("update_card", { card_id: w.cardRef, archived: true })).error ?? "", /isn't allowed to archive cards without asking\. Ask a person/);
  for (const [p, tool, args] of writes) {
    assert.equal((await w.owner.patch(`/api/agents/${w.agentId}`, { perms: { create: true, move: true, edit: true, post: true, archive: true, [p]: false } })).status, 200);
    const r = await m.call(tool, args);
    assert.match(r.error ?? "", /isn't allowed to .* without asking/, `${tool} without ${p}`);
  }
  await w.owner.patch(`/api/agents/${w.agentId}`, { perms: { create: true, move: true, edit: true, post: true, archive: true }, paused: true });
  for (const [, tool, args] of writes) assert.match((await m.call(tool, args)).error ?? "", /is paused by its owner/, tool);
  assert.equal((await m.call("get_card", { card_id: w.cardRef })).error, null);
  assert.equal((await m.call("list_my_cards", {})).error, null);
  assert.equal((await m.call("hello", { repo: "northwind/payments" })).error, null);
  // reads fail for cards the agent can't see; never "delete" anything: no such tool
  assert.match((await m.call("get_card", { card_id: "NOPE-1" })).error ?? "", /not found or not visible to this agent/);
  assert.equal((await m.rpc("tools/call", { name: "delete_card", arguments: {} })).json.error.code, -32602);
  // input is validated
  assert.match((await m.call("create_card", { title: 42 })).error ?? "", /title/);
});

test("an agent loses access the moment its owner does; board scope narrows it; a removed owner takes it along", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const pb = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Secret", visibility: "private" })).json.board;
  const other = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Public" })).json.board;
  const marek = await join(h, owner, ws, "marek@example.test", "member");
  assert.equal((await owner.put(`/api/boards/${pb.id}/members/${marek.id}`)).status, 200);
  const full = (await owner.get(`/api/boards/${pb.id}`)).json;
  const k = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Hidden" })).json.card;
  const a = (await marek.b.post(`/api/workspaces/${ws}/agents`, { name: "Cursor · Marek", client: "cursor" })).json;
  const m = mcp(h, a.token);
  assert.equal((await m.call("get_card", { card_id: k.ref })).error, null);
  // scope to the public board only: the private card disappears for the agent
  assert.equal((await marek.b.patch(`/api/agents/${a.agent.id}`, { boardScope: [other.id] })).status, 200);
  assert.match((await m.call("get_card", { card_id: k.ref })).error ?? "", /not visible/);
  await marek.b.patch(`/api/agents/${a.agent.id}`, { boardScope: null });
  assert.equal((await m.call("get_card", { card_id: k.ref })).error, null);
  // the owner is taken off the private board: the agent can't see it on the very next call
  assert.equal((await owner.del(`/api/boards/${pb.id}/members/${marek.id}`)).status, 200);
  assert.match((await m.call("get_card", { card_id: k.ref })).error ?? "", /not visible/);
  assert.equal((await h.app.request("/api/v1/cards/" + k.id, { headers: { authorization: `Bearer ${a.token}` } })).status, 404);
  // nobody else can manage Marek's agent but an admin/owner; guests can't connect
  const guest = await join(h, owner, ws, "gus@example.test", "guest", other.id);
  assert.equal((await guest.b.post(`/api/workspaces/${ws}/agents`, { name: "x" })).status, 403);
  assert.equal((await guest.b.patch(`/api/agents/${a.agent.id}`, { paused: true })).status, 403);
  assert.equal((await owner.patch(`/api/agents/${a.agent.id}`, { paused: true })).status, 200);
  // an agent can only be added to cards on boards it can see; the picker groups it under "No access to this board"
  assert.equal((await owner.put(`/api/cards/${k.id}/agents/${a.agent.id}`)).status, 400);
  const pick = (await owner.get(`/api/cards/${k.id}/agents`)).json;
  assert.equal(pick.board.name, pb.name);
  assert.equal(pick.canEdit, true);
  const row = pick.picker.find((x: { id: string }) => x.id === a.agent.id);
  assert.deepEqual({ canSee: row.canSee, on: row.on, owner: row.owner }, { canSee: false, on: false, owner: "marek" });
  // the owner leaves the workspace: the token stops working
  assert.equal((await owner.del(`/api/workspaces/${ws}/members/${marek.id}`)).status, 200);
  assert.equal((await m.rpc("tools/list")).status, 401);
});

test("tokens: hashed, rotating invalidates the old one immediately, removing the agent revokes everything", async () => {
  const w = await world();
  assert.equal((await mcp(w.h, w.token).rpc("tools/list")).status, 200);
  const r = await w.owner.post(`/api/agents/${w.agentId}/rotate`);
  assert.equal(r.status, 200);
  const old = await mcp(w.h, w.token).rpc("tools/list");
  assert.equal(old.status, 401);
  assert.match(old.headers.get("www-authenticate") ?? "", /resource_metadata="http:\/\/kumiban\.test\/\.well-known\/oauth-protected-resource\/mcp"/);
  assert.equal((await mcp(w.h, r.json.token).rpc("tools/list")).status, 200);
  const list = (await w.owner.get(`/api/workspaces/${w.ws}/agents`)).json.agents;
  assert.equal(list[0].tokenLast4, r.json.token.slice(-4));
  assert.ok(!JSON.stringify(list).includes(r.json.token));
  assert.equal((await w.owner.del(`/api/agents/${w.agentId}`)).status, 200);
  assert.equal((await mcp(w.h, r.json.token).rpc("tools/list")).status, 401);
});

test("sign-in by address: metadata, registration, PKCE, consent with workspace pick, tokens, refresh rotation, reconnect", async () => {
  const h = await harness();
  const { b: owner, workspaceId: ws } = await setUp(h);
  const second = (await owner.post("/api/workspaces", { name: "Acme Ops" })).json;
  const wsB = second.workspace?.id ?? second.id;
  // 401 points at the resource metadata; it names the authorization server
  const un = await h.app.request("/mcp/northwind", { method: "POST", body: "{}" });
  assert.equal(un.status, 401);
  assert.match(un.headers.get("www-authenticate") ?? "", /oauth-protected-resource\/mcp\/northwind/);
  const prm = await (await h.app.request("/.well-known/oauth-protected-resource/mcp/northwind")).json();
  assert.equal(prm.resource, "http://kumiban.test/mcp/northwind");
  const meta = await (await h.app.request("/.well-known/oauth-authorization-server")).json();
  assert.equal(meta.code_challenge_methods_supported[0], "S256");

  const reg = await h.app.request(meta.registration_endpoint.replace("http://kumiban.test", ""), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude Code", redirect_uris: ["http://localhost:4567/callback"] }) });
  assert.equal(reg.status, 201);
  const clientId = (await reg.json()).client_id as string;
  assert.equal((await h.app.request("/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: ["http://evil.example/cb"] }) })).status, 400);

  const signIn = async (o: { workspace?: string; newAgent?: boolean; allow?: boolean } = {}) => {
    const verifier = crypto.randomBytes(32).toString("base64url"), challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: "http://localhost:9999/callback", code_challenge: challenge, code_challenge_method: "S256", state: "st8", resource: "http://kumiban.test/mcp/northwind" });
    const az = await h.app.request(`/authorize?${q}`);
    assert.equal(az.status, 302);
    const loc = az.headers.get("location")!;
    assert.match(loc, /^\/authorize\?req=/);
    const req = new URL(loc, "http://x").searchParams.get("req")!;
    assert.equal((await browser(h).get(`/api/connect/${req}`)).status, 401); // signed out: the page sends them to sign in
    assert.deepEqual((await browser(h).get(`/api/connect/${req}/client`)).json, { client: "Claude Code" }); // only the name, for "Sign in to connect"
    assert.equal((await browser(h).get("/api/connect/not-a-request/client")).status, 404);
    const info = (await owner.get(`/api/connect/${req}`)).json;
    assert.equal(info.client, "Claude Code");
    assert.equal(info.workspaces.length, 2);
    assert.equal(info.workspace_id, ws); // the address's slug picked Northwind
    const p = await owner.post(`/api/connect/${req}`, { allow: o.allow ?? true, workspace_id: o.workspace ?? ws, new_agent: o.newAgent });
    assert.equal(p.status, 200, JSON.stringify(p.json));
    const back = new URL(p.json.redirect);
    assert.equal(back.searchParams.get("state"), "st8");
    if (o.allow === false) { assert.equal(back.searchParams.get("error"), "access_denied"); return null; }
    const code = back.searchParams.get("code")!;
    const tok = async (verifierUsed: string) => h.app.request("/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifierUsed, client_id: clientId, redirect_uri: "http://localhost:9999/callback" }).toString() });
    const t = await tok(verifier);
    assert.equal(t.status, 200);
    assert.equal((await tok(verifier)).status, 400); // single use
    return { ...(await t.json()), agent: p.json.agent, info };
  };

  const { hub } = await h.replica();
  const heard: string[] = [];
  hub.subs.add((_id, e) => { if (e.type === "agents") heard.push(e.ws); });
  assert.equal(await signIn({ allow: false }), null);
  const t1 = (await signIn())!;
  // Allow tells the workspace's pages at once (the Connect wizard listens for it), before the agent's first call
  for (let i = 0; i < 50 && !heard.includes(ws); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(heard.includes(ws));
  assert.equal(t1.agent.name, "Claude Code · Ana");
  assert.equal(t1.expires_in, 3600); // access tokens last 1 hour
  const m = mcp(h, t1.access_token, "/mcp/northwind");
  assert.equal((await m.rpc("initialize", {})).status, 200);
  assert.equal((await m.call("list_my_cards")).error, null);
  // refresh rotates: the old refresh token stops working
  const ref = async (rt: string) => h.app.request("/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ grant_type: "refresh_token", refresh_token: rt, client_id: clientId }) });
  const r2 = await ref(t1.refresh_token);
  assert.equal(r2.status, 200);
  h.clock.advance(61e3); // reuse after the 60 s grace window (1.3.0) still revokes; access tokens last 1 h
  assert.equal((await ref(t1.refresh_token)).status, 400);
  // the same client and person reconnect the same agent; a different workspace gets its own
  const t2 = (await signIn())!;
  assert.equal(t2.agent.id, t1.agent.id);
  assert.equal(t2.info.workspaces.find((w: { id: string }) => w.id === ws).existing_agent.id, t1.agent.id);
  const t3 = (await signIn({ workspace: wsB }))!;
  assert.notEqual(t3.agent.id, t1.agent.id);
  const list = (await owner.get(`/api/workspaces/${ws}/agents`)).json.agents;
  assert.equal(list.length, 1);
  assert.equal(list[0].auth, "oauth");
  // a wrong verifier fails (PKCE)
  const verifier = crypto.randomBytes(32).toString("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: "http://localhost:1/callback", code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
  const req = new URL((await h.app.request(`/authorize?${q}`)).headers.get("location")!, "http://x").searchParams.get("req")!;
  const code = new URL((await owner.post(`/api/connect/${req}`, { allow: true, workspace_id: ws })).json.redirect).searchParams.get("code")!;
  assert.equal((await h.app.request("/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ grant_type: "authorization_code", code, code_verifier: "x".repeat(43) }) })).status, 400);
  // Disconnect revokes every token at once
  assert.equal((await owner.post(`/api/agents/${t1.agent.id}/disconnect`)).json.revoked >= 2, true);
  assert.equal((await mcp(h, (await r2.json()).access_token).rpc("tools/list")).status, 401);
  // no PKCE: the client is sent back with an error
  const bad = await h.app.request(`/authorize?${new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: "http://localhost:1/callback" })}`);
  assert.match(bad.headers.get("location") ?? "", /error=invalid_request/);
});

test("REST: /api/v1 with a Bearer token, the same rules, idempotency keys replay writes for 24 h", async () => {
  const w = await world();
  const auth = { authorization: `Bearer ${w.token}`, "content-type": "application/json" };
  const me = await (await w.h.app.request("/api/v1/me", { headers: auth })).json();
  assert.equal(me.agent.name, "Claude Code · Ana");
  assert.ok(me.boards.some((b: { id: string }) => b.id === w.prefix));
  const post = (key: string, body: unknown) => w.h.app.request("/api/v1/cards", { method: "POST", headers: { ...auth, "idempotency-key": key }, body: JSON.stringify(body) });
  const a = await post("k1", { board_id: w.prefix, title: "From CI" });
  assert.equal(a.status, 201);
  const b = await post("k1", { board_id: w.prefix, title: "From CI" });
  assert.equal(b.status, 201);
  assert.equal(b.headers.get("idempotent-replayed"), "true");
  assert.equal((await a.json()).uuid, (await b.json()).uuid);
  assert.equal((await post("k1", { board_id: w.prefix, title: "Other" })).status, 409);
  const mine = await (await w.h.app.request("/v1/me/cards", { headers: auth })).json();
  assert.equal(mine.cards.length, 2);
  // after 24 h the key is forgotten
  w.h.clock.advance(24 * 3600e3 + 1000);
  assert.equal((await post("k1", { board_id: w.prefix, title: "From CI" })).headers.get("idempotent-replayed"), null);
  // permission errors are 403 with the same message
  await w.owner.patch(`/api/agents/${w.agentId}`, { perms: { post: false } });
  const c = await w.h.app.request(`/api/v1/cards/${w.cardRef}/comments`, { method: "POST", headers: auth, body: JSON.stringify({ body: "hi" }) });
  assert.equal(c.status, 403);
  assert.match((await c.json()).error.message, /Ask a person/);
  // bodies over the file limit are refused before they're read
  assert.equal((await w.h.app.request("/api/v1/cards", { method: "POST", headers: { ...auth, "content-length": String(400 * 1048576) }, body: "{}" })).status, 413);
  // no cookie, no CSRF origin needed; no token: 401
  assert.equal((await w.h.app.request("/api/v1/me")).status, 401);
  const wk = await w.h.app.request("/api/v1/agents/me/working", { method: "PUT", headers: auth, body: JSON.stringify({ card_id: w.cardRef, note: "reading" }) });
  assert.equal(wk.status, 200);
});

test("uploads: base64 and public URLs within the limit; blocked types, private addresses and big files refused", async () => {
  const seen: string[] = [];
  const fake = (async (u: string) => { seen.push(String(u)); return new Response("PNGDATA", { headers: { "content-type": "image/png" } }); }) as unknown as typeof fetch;
  const h0 = await harness({ maxUploadMb: 1 }, fake);
  const { b: owner, workspaceId: ws } = await setUp(h0);
  const bd = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments" })).json.board;
  const lists = (await owner.get(`/api/boards/${bd.id}`)).json.lists;
  const k = (await owner.post(`/api/lists/${lists[0].id}/cards`, { title: "Logo" })).json.card;
  const token = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Bot" })).json.token;
  const m = mcp(h0, token);
  const ok = await m.call("upload_file", { card_id: k.ref, name: "notes.txt", base64: Buffer.from("hello").toString("base64") });
  assert.equal(ok.error, null);
  assert.equal(ok.out.size, 5);
  const url = await m.call("upload_file", { card_id: k.ref, name: "logo.png", url: "https://203.0.113.5/logo.png" });
  assert.equal(url.error, null, url.error ?? "");
  assert.equal(url.out.mime, "image/png");
  assert.deepEqual(seen, ["https://203.0.113.5/logo.png"]);
  assert.match((await m.call("upload_file", { card_id: k.ref, name: "x.png", url: "https://127.0.0.1/x.png" })).error ?? "", /public https/);
  assert.match((await m.call("upload_file", { card_id: k.ref, name: "x.png", url: "http://203.0.113.5/x.png" })).error ?? "", /public https/);
  assert.match((await m.call("upload_file", { card_id: k.ref, name: "run.exe", base64: "aGk=" })).error ?? "", /blocked for safety/);
  assert.match((await m.call("upload_file", { card_id: k.ref, name: "big.bin", base64: Buffer.alloc(1.2 * 1048576).toString("base64") })).error ?? "", /over the 1 MB limit/);
  const files = (await owner.get(`/api/cards/${k.id}`)).json.attachments;
  assert.equal(files.length, 2);
  assert.equal(files[0].uploaderType, "agent");
});

test("a client without Mcp-Session-Id gets one session for hello and the calls around it; a session that never said hello drops off after an hour", async () => {
  const w = await world();
  const bare = mcp(w.h, w.token); // never initializes, so it sends no Mcp-Session-Id
  assert.equal((await bare.call("read_messages", {})).error, null);
  assert.equal((await bare.call("hello", { repo: "northwind/payments", branch: "main" })).error, null);
  assert.equal((await bare.call("set_working", { card_id: w.cardRef, note: "tests" })).error, null);
  let det = (await w.owner.get(`/api/agents/${w.agentId}`)).json.agent;
  assert.equal(det.sessions.length, 1, "hello joined the session read_messages opened, no second row");
  assert.equal(det.sessions[0].repo, "northwind/payments");
  assert.deepEqual(det.sessions[0].working.map((k: { ref: string }) => k.ref), [w.cardRef]);

  // a client that initializes and never says hello: listed at first, gone once last seen an hour ago
  const quiet = mcp(w.h, w.token);
  assert.equal((await quiet.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code" } })).status, 200);
  det = (await w.owner.get(`/api/agents/${w.agentId}`)).json.agent;
  assert.equal(det.sessions.length, 2);
  w.h.clock.advance(61 * 60e3);
  assert.equal((await bare.call("read_messages", {})).error, null); // the hello session is still in use
  det = (await w.owner.get(`/api/agents/${w.agentId}`)).json.agent;
  assert.deepEqual(det.sessions.map((s: { repo: string | null }) => s.repo), ["northwind/payments"], "the no-hello session is left out");
  const list = (await w.owner.get(`/api/workspaces/${w.ws}/agents`)).json.agents.find((a: { id: string }) => a.id === w.agentId);
  assert.equal(list.sessions.length, 1, "the Agents page count agrees");
});
