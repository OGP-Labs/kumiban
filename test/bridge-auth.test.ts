// SPDX-License-Identifier: FSL-1.1-MIT
// 1.5.0: the bridge's sign-in (bridge/lib/auth.ts). The credentials file and its permissions, refreshing,
// a refresh token rotated by another window, the PKCE browser sign-in with client registration, and signing out.
// No network: the Kumiban is a fake fetch and the loopback listener is a fake.
import "./net-guard.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Auth, CLIENT_NAME, CredentialStore, type AuthDeps, type Loopback } from "../bridge/lib/auth.ts";

const BASE = "https://kumiban.test";
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "kumiban-bridge-"));

function fakeServer() {
  const calls: { url: string; body: Record<string, string> }[] = [];
  let n = 0;
  const valid = new Set<string>(); // refresh tokens the server accepts
  const fetch = async (url: string, init?: RequestInit) => {
    const raw = String(init?.body ?? "");
    const body = raw.startsWith("{") ? JSON.parse(raw) as Record<string, string> : Object.fromEntries(new URLSearchParams(raw));
    calls.push({ url, body });
    if (url === `${BASE}/.well-known/oauth-protected-resource/mcp`) return Response.json({ resource: `${BASE}/mcp`, authorization_servers: [BASE] });
    if (url === `${BASE}/.well-known/oauth-authorization-server`) return Response.json({ issuer: BASE, authorization_endpoint: `${BASE}/authorize`, token_endpoint: `${BASE}/token`, registration_endpoint: `${BASE}/register`, revocation_endpoint: `${BASE}/revoke` });
    if (url === `${BASE}/register`) return Response.json({ client_id: "cl_new" }, { status: 201 });
    if (url === `${BASE}/revoke`) return new Response(null, { status: 200 });
    if (url === `${BASE}/token`) {
      if (body.grant_type === "refresh_token" && !valid.delete(body.refresh_token!)) return Response.json({ error: "invalid_grant" }, { status: 400 });
      const refresh = `kbr_${++n}`; valid.add(refresh);
      return Response.json({ access_token: `kba_${n}`, token_type: "Bearer", expires_in: 3600, refresh_token: refresh });
    }
    return new Response("no", { status: 404 });
  };
  return { fetch, calls, valid };
}

function deps(store: CredentialStore, f: ReturnType<typeof fakeServer>, o: { now?: () => number; callback?: (authUrl: URL) => URLSearchParams; sleep?: (ms: number) => Promise<void>; alive?: (pid: number) => boolean } = {}) {
  const logs: string[] = [];
  const opened: string[] = [];
  let closed = 0;
  const d: AuthDeps = {
    fetch: f.fetch, store, log: (l) => logs.push(l), now: o.now ?? (() => 0),
    openBrowser: (u) => opened.push(u),
    pid: 4242, alive: o.alive ?? (() => true), sleep: o.sleep ?? (() => new Promise((r) => setImmediate(r))),
    listen: async (): Promise<Loopback> => ({
      redirectUri: "http://127.0.0.1:49152/callback",
      waitForCallback: async () => { const u = new URL(opened.at(-1)!); return o.callback ? o.callback(u) : new URLSearchParams({ code: "the_code", state: u.searchParams.get("state")! }); },
      close: () => { closed++; },
    }),
  };
  return { d, logs, opened, closed: () => closed };
}

test("credentials.json is 0600 in a 0700 directory, one entry per Kumiban address", () => {
  const dir = path.join(tmp(), "kumiban");
  const s = new CredentialStore(dir);
  assert.equal(s.get(BASE), null);
  s.set(BASE, { client_id: "c1", refresh_token: "r1" });
  s.set("https://self.example", { client_id: "c2", refresh_token: "r2" });
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(s.file).mode & 0o777, 0o600);
  assert.deepEqual(s.get(BASE), { client_id: "c1", refresh_token: "r1" });
  s.set(BASE, null);
  assert.equal(s.get(BASE), null);
  assert.deepEqual(s.get("https://self.example"), { client_id: "c2", refresh_token: "r2" });
  assert.deepEqual(fs.readdirSync(dir), ["credentials.json"], "no temp files left behind");
});

test("a saved refresh token is swapped for an access token, kept in memory, and refreshed before it expires", async () => {
  const f = fakeServer(); f.valid.add("r_saved");
  const store = new CredentialStore(tmp());
  store.set(BASE, { client_id: "c1", refresh_token: "r_saved" });
  let now = 0;
  const { d, opened } = deps(store, f, { now: () => now });
  const a = new Auth(BASE + "/", d);
  assert.equal(await a.token(), "kba_1");
  assert.deepEqual(f.calls.find((c) => c.url.endsWith("/token"))!.body, { grant_type: "refresh_token", refresh_token: "r_saved", client_id: "c1" });
  assert.deepEqual(store.get(BASE), { client_id: "c1", refresh_token: "kbr_1" }, "the rotated refresh token is saved");
  assert.equal(await a.token(), "kba_1");
  assert.equal(f.calls.filter((c) => c.url.endsWith("/token")).length, 1, "cached");
  now = 3600e3 - 60e3; // a minute before expiry
  assert.equal(await a.token(), "kba_2");
  assert.equal(opened.length, 0, "no browser");
  a.invalidate("kba_2");
  assert.equal(await a.token(), "kba_3", "a refused token is refreshed");
});

test("a refresh token another window already rotated: use the one in the file instead of signing in", async () => {
  const f = fakeServer(); f.valid.add("r_newer");
  const store = new CredentialStore(tmp());
  store.set(BASE, { client_id: "c1", refresh_token: "r_old" });
  const { d, opened } = deps(store, f);
  const a = new Auth(BASE, d);
  const realFetch = d.fetch;
  let swapped = false;
  d.fetch = async (u, init) => {
    const r = await realFetch(u, init);
    if (u.endsWith("/token") && !swapped) { swapped = true; store.set(BASE, { client_id: "c1", refresh_token: "r_newer" }); }
    return r;
  };
  assert.equal(await a.token(), "kba_1");
  assert.equal(opened.length, 0);
});

test("no saved sign-in, or a dead refresh token: PKCE sign-in in the browser, registering the client once", async () => {
  const f = fakeServer();
  const store = new CredentialStore(tmp());
  const { d, logs, opened, closed } = deps(store, f);
  const a = new Auth(BASE, d);
  assert.equal(await a.token(), "kba_1");
  const reg = f.calls.find((c) => c.url.endsWith("/register"))!;
  assert.deepEqual({ name: reg.body.client_name, uris: reg.body.redirect_uris }, { name: CLIENT_NAME, uris: ["http://127.0.0.1:49152/callback"] as unknown as string });
  const u = new URL(opened[0]!);
  assert.equal(u.origin + u.pathname, `${BASE}/authorize`);
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.equal(u.searchParams.get("client_id"), "cl_new");
  assert.equal(u.searchParams.get("redirect_uri"), "http://127.0.0.1:49152/callback");
  const ex = f.calls.find((c) => c.body.grant_type === "authorization_code")!.body;
  assert.equal(ex.code, "the_code");
  assert.equal(crypto.createHash("sha256").update(ex.code_verifier!).digest("base64url"), u.searchParams.get("code_challenge"));
  assert.deepEqual(store.get(BASE), { client_id: "cl_new", refresh_token: "kbr_1" });
  assert.equal(closed(), 1, "the loopback listener is closed");
  assert.ok(logs.some((l) => l.includes(u.toString())), "the address is printed too");
  assert.ok(logs.includes("Kumiban: approve the sign-in in your browser (a tab just opened)."), "a clear line says a tab opened");
  for (const l of logs) assert.doesNotMatch(l, /kba_|kbr_/, "tokens are never printed");

  // the refresh token dies: sign in again, keeping the registered client
  f.valid.clear();
  const b = new Auth(BASE, deps(store, f).d);
  const before = f.calls.filter((c) => c.url.endsWith("/register")).length;
  assert.equal(await b.token(), "kba_2");
  assert.equal(f.calls.filter((c) => c.url.endsWith("/register")).length, before, "no second registration");
});

test("a sign-in reply with the wrong state or an error is refused", async () => {
  const f = fakeServer();
  const store = new CredentialStore(tmp());
  await assert.rejects(new Auth(BASE, deps(store, f, { callback: () => new URLSearchParams({ code: "x", state: "forged" }) }).d).token(), /didn't match/);
  await assert.rejects(new Auth(BASE, deps(store, f, { callback: (u) => new URLSearchParams({ error: "access_denied", state: u.searchParams.get("state")! }) }).d).token(), /cancelled/);
  assert.equal(f.calls.filter((c) => c.body.grant_type === "authorization_code").length, 0);
});

test("signing out revokes the refresh token and forgets it", async () => {
  const f = fakeServer();
  const store = new CredentialStore(tmp());
  store.set(BASE, { client_id: "c1", refresh_token: "r1" });
  assert.equal(await new Auth(BASE, deps(store, f).d).signOut(), true);
  assert.deepEqual(f.calls.find((c) => c.url.endsWith("/revoke"))!.body, { token: "r1", token_type_hint: "refresh_token", client_id: "c1" });
  assert.equal(store.get(BASE), null);
  assert.equal(await new Auth(BASE, deps(store, f).d).signOut(), false);
});

test("the event stream never starts a browser sign-in: only a request from Claude Code does", async () => {
  const f = fakeServer();
  const store = new CredentialStore(tmp());
  store.set(BASE, { client_id: "c1", refresh_token: "revoked" });
  const { d, opened } = deps(store, f);
  const a = new Auth(BASE, d);
  await assert.rejects(a.token(false), /Not signed in/);
  assert.equal(opened.length, 0);
  assert.equal(await a.token(), "kba_1");
  assert.equal(opened.length, 1);
});

// one browser sign-in per machine and Kumiban address: other Claude Code sessions wait for its credentials
const lockDir = (store: CredentialStore) => path.join(path.dirname(store.file), "run");
const lockFile = (store: CredentialStore) => path.join(lockDir(store), `signin-${crypto.createHash("sha256").update(BASE).digest("hex").slice(0, 16)}.lock`);
const writeLock = (store: CredentialStore, l: { pid: number; started: number }) => { fs.mkdirSync(lockDir(store), { recursive: true }); fs.writeFileSync(lockFile(store), JSON.stringify({ ...l, id: "theirs" })); };

test("two sessions with no saved sign-in: one browser tab, and both end up with tokens", async () => {
  const f = fakeServer();
  const dir = tmp();
  const one = deps(new CredentialStore(dir), f);
  const two = deps(new CredentialStore(dir), f);
  const [ta, tb] = await Promise.all([new Auth(BASE, one.d).token(), new Auth(BASE, two.d).token()]);
  assert.equal(one.opened.length + two.opened.length, 1, "the browser opens once");
  assert.ok(ta.startsWith("kba_") && tb.startsWith("kba_"));
  assert.equal(f.calls.filter((c) => c.url.endsWith("/register")).length, 1, "one client registration");
  const waiter = one.opened.length ? two : one;
  assert.deepEqual(waiter.logs.filter((l) => l.includes("another Claude Code session is signing in")).length, 1, "the waiter says why, once");
  assert.equal(fs.existsSync(lockFile(new CredentialStore(dir))), false, "the lock is removed");
});

test("six sessions: one browser tab, and the waiters refresh one at a time, never reusing a refresh token", async () => {
  const f = fakeServer();
  const dir = tmp();
  const all = Array.from({ length: 6 }, () => deps(new CredentialStore(dir), f));
  const tokens = await Promise.all(all.map((x) => new Auth(BASE, x.d).token()));
  assert.equal(all.reduce((n, x) => n + x.opened.length, 0), 1, "the browser opens once");
  assert.equal(new Set(tokens).size, 6, "each session has its own access token");
  const used = f.calls.filter((c) => c.body.grant_type === "refresh_token").map((c) => c.body.refresh_token);
  assert.equal(used.length, 5);
  assert.equal(new Set(used).size, 5, "no refresh token is sent twice");
});

test("a stale sign-in lock is taken over: its process is gone, or it is older than the sign-in timeout", async () => {
  for (const [label, lock, alive] of [["dead process", { pid: 999999, started: 0 }, (p: number) => p !== 999999], ["too old", { pid: 777, started: -(10 * 60e3) - 1 }, () => true]] as const) {
    const f = fakeServer();
    const store = new CredentialStore(tmp());
    writeLock(store, lock);
    const { d, opened, logs } = deps(store, f, { alive });
    assert.equal(await new Auth(BASE, d).token(), "kba_1", label);
    assert.equal(opened.length, 1, label);
    assert.equal(logs.some((l) => l.includes("another Claude Code session")), false, `${label}: no waiting`);
    assert.equal(fs.existsSync(lockFile(store)), false, `${label}: the lock is removed`);
  }
});

test("a waiter whose holder gives up without credentials takes the lock and signs in itself", async () => {
  const f = fakeServer();
  const store = new CredentialStore(tmp());
  writeLock(store, { pid: 777, started: 0 });
  let sleeps = 0;
  const { d, opened } = deps(store, f, { sleep: async () => { if (++sleeps === 2) fs.unlinkSync(lockFile(store)); await new Promise((r) => setImmediate(r)); } });
  assert.equal(await new Auth(BASE, d).token(), "kba_1");
  assert.equal(opened.length, 1);
  assert.ok(sleeps >= 2, "it waited first");
});

test("a waiter doesn't wait forever: it gives up after the sign-in timeout", async () => {
  const f = fakeServer();
  const store = new CredentialStore(tmp());
  let now = 0;
  writeLock(store, { pid: 777, started: 0 });
  const { d, opened } = deps(store, f, { now: () => now, sleep: async (ms) => { now += ms; } });
  const a = new Auth(BASE, d);
  await assert.rejects(a.token(), /didn't finish/);
  assert.equal(opened.length, 0);
});

// 1.17.3: a plain refresh takes the lock too. Seven sessions wake together with one saved refresh token; the server
// allows each refresh token twice and revokes the sign-in on a third use. Before, each session refreshed on its own
// with the same saved token and the third one revoked everyone.
function reuseServer() {
  const uses = new Map<string, number>(); // refresh token -> times used
  let n = 0, revoked = false;
  const fetch = async (url: string, init?: RequestInit) => {
    await new Promise((r) => setTimeout(r, 1)); // let concurrent requests interleave
    if (url === `${BASE}/.well-known/oauth-protected-resource/mcp`) return Response.json({ resource: `${BASE}/mcp`, authorization_servers: [BASE] });
    if (url === `${BASE}/.well-known/oauth-authorization-server`) return Response.json({ issuer: BASE, authorization_endpoint: `${BASE}/authorize`, token_endpoint: `${BASE}/token`, registration_endpoint: `${BASE}/register` });
    if (url !== `${BASE}/token`) return new Response("no", { status: 404 });
    const body = Object.fromEntries(new URLSearchParams(String(init?.body ?? "")));
    const used = uses.get(body.refresh_token!);
    if (revoked || used === undefined) return Response.json({ error: "invalid_grant" }, { status: 400 });
    uses.set(body.refresh_token!, used + 1);
    if (used + 1 >= 3) { revoked = true; return Response.json({ error: "invalid_grant" }, { status: 400 }); }
    const refresh = `kbr_${++n}`; uses.set(refresh, 0);
    return Response.json({ access_token: `kba_${n}`, token_type: "Bearer", expires_in: 3600, refresh_token: refresh });
  };
  return { fetch, uses, revoked: () => revoked, issue: (t: string) => uses.set(t, 0) };
}

test("seven sessions sharing one credentials file refresh together: each refresh token is used once, none is revoked", async () => {
  const f = reuseServer(); f.issue("r_saved");
  const store = new CredentialStore(tmp());
  store.set(BASE, { client_id: "c1", refresh_token: "r_saved" });
  const all = Array.from({ length: 7 }, (_, i) => {
    const x = deps(store, { fetch: f.fetch, calls: [], valid: new Set() }, { alive: () => true });
    x.d.pid = 5000 + i;
    return x;
  });
  const tokens = await Promise.all(all.map((x, i) => new Auth(BASE, x.d).token(i % 2 === 0)));
  assert.equal(f.revoked(), false, "the sign-in is not revoked");
  assert.equal(new Set(tokens).size, 7, "each session has its own access token");
  assert.equal(all.reduce((k, x) => k + x.opened.length, 0), 0, "no browser");
  assert.ok([...f.uses.values()].every((u) => u <= 1), "no refresh token is sent twice");
  assert.deepEqual(store.get(BASE), { client_id: "c1", refresh_token: "kbr_7" }, "the newest token is saved");
  assert.equal(fs.existsSync(lockFile(store)), false, "the lock is removed");
});

test("a network failure during a locked refresh is not a sign-out and lets go of the lock", async () => {
  const store = new CredentialStore(tmp());
  store.set(BASE, { client_id: "c1", refresh_token: "r1" });
  const f = fakeServer(); f.valid.add("r1");
  const down = { ...f, fetch: async (u: string, init?: RequestInit) => { if (u.endsWith("/token")) throw new Error("offline"); return f.fetch(u, init); } };
  const { d, opened } = deps(store, down);
  await assert.rejects(new Auth(BASE, d).token(), /can't be reached/);
  assert.equal(opened.length, 0);
  assert.deepEqual(store.get(BASE), { client_id: "c1", refresh_token: "r1" }, "the saved sign-in stays");
  assert.equal(fs.existsSync(lockFile(store)), false);
});
