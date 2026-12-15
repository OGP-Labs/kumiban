// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: Settings › Workspace › GitHub and the GitHub rows of the Linked repository picker, against a faked
// GitHub (FakeGitHub: no network). Connect with a signed state, the installation checked against the person's own
// installations, stored sealed; the repository list with linked ones marked; disconnect; missing configuration;
// owners and admins only (403), other workspaces 404; audit entries for connect and disconnect.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { auditLog, githubInstallations, workspaces } from "../src/server/db/schema.ts";
import { githubFrom } from "../src/server/env.ts";
import { FakeGitHub } from "../src/server/github.ts";
import { installationSettingsUrl } from "../src/server/routes/github.ts";
import { open } from "../src/server/notify/slack.ts";

const PEM = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const GITHUB = githubFrom({ GITHUB_APP_ID: "123456", GITHUB_APP_SLUG: "kumiban-test", GITHUB_APP_PRIVATE_KEY: PEM, GITHUB_CLIENT_ID: "Iv1.test", GITHUB_CLIENT_SECRET: "test-only", GITHUB_TOKEN_KEY: crypto.randomBytes(32).toString("base64") });

type B = ReturnType<typeof browser>;
async function world(configured = true) {
  const fake = new FakeGitHub();
  const h = await harness(configured ? { github: GITHUB } : {}, undefined, undefined, undefined, undefined, configured ? fake : undefined);
  const { b: owner, workspaceId: ws } = await setUp(h);
  const [w] = await h.db.select({ slug: workspaces.slug }).from(workspaces).where(eq(workspaces.id, ws));
  return { h, fake, owner, ws, slug: w!.slug };
}
async function join(h: H, owner: B, ws: string, email: string, role: string) {
  assert.equal((await owner.post(`/api/workspaces/${ws}/invitations`, { email, role })).status, 201);
  const b = browser(h);
  assert.equal((await b.post(`/api/invitations/${linkToken(h, email, "invite")}/accept`, { name: email.split("@")[0], password: "a long passphrase" })).status, 200);
  return b;
}
const stateOf = (url: string) => new URL(url).searchParams.get("state") ?? "";
const callback = (h: H, b: B, q: Record<string, string>) => h.app.request(`/api/github/callback?${new URLSearchParams(q)}`, { headers: { cookie: b.cookie } });
async function connect(w: Awaited<ReturnType<typeof world>>, b: B = w.owner) {
  const st = stateOf((await b.get(`/api/workspaces/${w.ws}/github/install`)).json.url);
  return callback(w.h, b, { installation_id: "4242", setup_action: "install", code: "good-code", state: st });
}

test("connect: signed state, the installation must be the person's own, stored sealed; status, audit", async () => {
  const w = await world();
  assert.deepEqual((await w.owner.get(`/api/workspaces/${w.ws}/github`)).json, { configured: true, connected: null });
  const inst = await w.owner.get(`/api/workspaces/${w.ws}/github/install`);
  assert.equal(inst.status, 200);
  assert.match(inst.json.url, /^https:\/\/github\.test\/apps\/kumiban-test\/installations\/new\?state=/);
  const st = stateOf(inst.json.url);
  const err = `/app?settings=github&github=error`, back = (r: string) => `/w/${w.slug}?settings=github&github=${r}`;

  // a forged or missing state, and an installation GitHub doesn't list for this person, connect nothing
  assert.equal((await callback(w.h, w.owner, { installation_id: "4242", code: "good-code", state: st + "x" })).headers.get("location"), err);
  assert.equal((await callback(w.h, w.owner, { installation_id: "4242", code: "good-code" })).headers.get("location"), err);
  assert.equal((await callback(w.h, w.owner, { installation_id: "9999", code: "good-code", state: st })).headers.get("location"), back("error"));
  assert.equal((await callback(w.h, w.owner, { installation_id: "4242", code: "bad-code", state: st })).headers.get("location"), back("error"));
  assert.equal((await callback(w.h, w.owner, { error: "access_denied", state: st })).headers.get("location"), back("denied"));
  assert.equal((await w.h.db.select().from(githubInstallations)).length, 0);

  const ok = await callback(w.h, w.owner, { installation_id: "4242", setup_action: "install", code: "good-code", state: st });
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get("location"), back("connected"));
  const [row] = await w.h.db.select().from(githubInstallations);
  assert.equal(row!.workspaceId, w.ws);
  assert.ok(!row!.installationIdEnc.includes("4242"), "the installation id is sealed at rest");
  assert.equal(open(GITHUB!.tokenKey, row!.installationIdEnc), "4242");
  assert.deepEqual([row!.accountLogin, row!.accountType], ["acme", "Organization"]);
  const s = (await w.owner.get(`/api/workspaces/${w.ws}/github`)).json;
  assert.equal(s.connected.login, "acme");
  assert.equal(s.connected.by, "Ana Ruiz");
  // SPEC §11g item 16: "Choose repositories on GitHub ↗", built server-side from the sealed id
  assert.equal(s.connected.settingsUrl, "https://github.com/organizations/acme/settings/installations/4242");
  // connecting again replaces it: still one row per workspace
  assert.equal((await connect(w)).headers.get("location"), back("connected"));
  assert.equal((await w.h.db.select().from(githubInstallations)).length, 2 - 1);
  const audits = await w.h.db.select().from(auditLog).where(and(eq(auditLog.workspaceId, w.ws), eq(auditLog.action, "github_connected")));
  assert.equal(audits.length, 2);
  assert.equal(audits[0]!.target, "acme");
  // signed out: back to sign in
  assert.match((await w.h.app.request(`/api/github/callback?state=${st}`)).headers.get("location") ?? "", /^\/signin/);
});

test("repository list: the installation's repositories with the board each is linked to, cached; no token kept", async () => {
  const w = await world();
  // nothing connected yet: no rows
  assert.deepEqual((await w.owner.get(`/api/workspaces/${w.ws}/github/repos`)).json, { configured: true, account: null, repos: [] });
  await connect(w);
  const board = await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Payments", prefix: "PAY", repo: "acme/payments" });
  assert.equal(board.status, 201, JSON.stringify(board.json));
  const r = await w.owner.get(`/api/workspaces/${w.ws}/github/repos`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.account, { login: "acme", type: "Organization" });
  assert.deepEqual(r.json.repos, [
    { repo: "acme/web", private: false, board: null },
    { repo: "acme/payments", private: true, board: { id: board.json.board.id, name: "Payments" } },
  ]);
  // the token came from an app JWT for this app and installation, minted per fetch
  assert.ok(w.fake.calls.includes("installationToken:4242"));
  assert.equal(JSON.parse(Buffer.from(w.fake.jwts[0]!.split(".")[1]!, "base64url").toString()).iss, "123456");
  // cached briefly: a second look within the minute doesn't call GitHub
  const n = w.fake.calls.length;
  await w.owner.get(`/api/workspaces/${w.ws}/github/repos`);
  assert.equal(w.fake.calls.length, n);
  w.h.clock.advance(61e3);
  await w.owner.get(`/api/workspaces/${w.ws}/github/repos`);
  assert.ok(w.fake.calls.length > n);
  // nothing token-like is stored
  const [row] = await w.h.db.select().from(githubInstallations);
  assert.ok(!JSON.stringify(row).includes("fake-installation-token") && !JSON.stringify(row).includes("fake-user-token"));
  // GitHub down (after the cache): 503, the picker falls back to typing
  w.fake.fail = true;
  w.h.clock.advance(61e3);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/github/repos`)).status, 503);
  // a linked repository is still refused for another board, picked from GitHub or typed (409 repo_taken)
  assert.equal((await w.owner.post(`/api/workspaces/${w.ws}/boards`, { name: "Payments two", prefix: "PAT", repo: "acme/payments" })).status, 409);
});

test("disconnect: the row is forgotten, audit written, the picker has no GitHub rows", async () => {
  const w = await world();
  await connect(w);
  const d = await w.owner.del(`/api/workspaces/${w.ws}/github`);
  assert.equal(d.status, 200);
  assert.equal((await w.h.db.select().from(githubInstallations)).length, 0);
  assert.equal((await w.owner.get(`/api/workspaces/${w.ws}/github`)).json.connected, null);
  assert.deepEqual((await w.owner.get(`/api/workspaces/${w.ws}/github/repos`)).json, { configured: true, account: null, repos: [] });
  const [a] = await w.h.db.select().from(auditLog).where(and(eq(auditLog.workspaceId, w.ws), eq(auditLog.action, "github_disconnected")));
  assert.equal(a?.target, "acme");
  assert.equal((await w.owner.del(`/api/workspaces/${w.ws}/github`)).status, 200, "disconnecting twice is fine");
});

test("missing configuration: status says so, Connect is refused, the picker gets no GitHub rows", async () => {
  const w = await world(false);
  assert.deepEqual((await w.owner.get(`/api/workspaces/${w.ws}/github`)).json, { configured: false, connected: null });
  const i = await w.owner.get(`/api/workspaces/${w.ws}/github/install`);
  assert.equal(i.status, 404);
  assert.equal(i.json.error.code, "github_off");
  assert.deepEqual((await w.owner.get(`/api/workspaces/${w.ws}/github/repos`)).json, { configured: false, account: null, repos: [] });
  assert.equal((await callback(w.h, w.owner, { installation_id: "4242", code: "good-code", state: "x.y" })).headers.get("location"), "/app?settings=github&github=error");
});

test("owners and admins only: a member gets 403 everywhere; another workspace's person gets 404 and can't use a state", async () => {
  const w = await world();
  const admin = await join(w.h, w.owner, w.ws, "lena@example.test", "admin");
  assert.equal((await admin.get(`/api/workspaces/${w.ws}/github`)).status, 200);
  const member = await join(w.h, w.owner, w.ws, "marek@example.test", "member");
  for (const [m, p] of [["get", "github"], ["get", "github/install"], ["get", "github/repos"], ["del", "github"]] as const) {
    const r = await member[m](`/api/workspaces/${w.ws}/${p}`);
    assert.equal(r.status, 403, `${m} ${p}`);
  }
  // a member can't finish a connect with an owner's state either: the state names its person
  const st = stateOf((await w.owner.get(`/api/workspaces/${w.ws}/github/install`)).json.url);
  assert.equal((await callback(w.h, member, { installation_id: "4242", code: "good-code", state: st })).headers.get("location"), "/app?settings=github&github=error");
  assert.equal((await w.h.db.select().from(githubInstallations)).length, 0);

  // someone outside the workspace (their own workspace): 404 on every endpoint
  const other = browser(w.h, "203.0.113.9");
  assert.equal((await other.post("/api/auth/signup", { name: "Ola", email: "ola@example.test", password: "a long passphrase" })).status, 201);
  assert.equal((await other.post("/api/auth/verify", { token: linkToken(w.h, "ola@example.test", "verify") })).status, 200);
  const own = await other.post("/api/workspaces", { name: "Elsewhere" });
  assert.equal(own.status, 201, JSON.stringify(own.json));
  for (const [m, p] of [["get", "github"], ["get", "github/install"], ["get", "github/repos"], ["del", "github"]] as const) {
    assert.equal((await other[m](`/api/workspaces/${w.ws}/${p}`)).status, 404, `${m} ${p}`);
  }
  // their own connect lands on their workspace only
  await connect(w);
  const ost = stateOf((await other.get(`/api/workspaces/${own.json.workspace.id}/github/install`)).json.url);
  await callback(w.h, other, { installation_id: "4242", code: "good-code", state: ost });
  const rows = await w.h.db.select().from(githubInstallations);
  assert.deepEqual(rows.map((r) => r.workspaceId).sort(), [w.ws, own.json.workspace.id].sort());
  assert.equal((await other.get(`/api/workspaces/${own.json.workspace.id}/github`)).json.connected.login, "acme");
});

test("connect (1.3.0 review): someone who sees the installation but doesn't administer its account is refused", async () => {
  const w = await world();
  // a collaborator with read access to one repository: GitHub lists the installation for them, but they aren't an admin
  w.fake.admin = false;
  const r = await connect(w);
  assert.equal(r.headers.get("location"), `/w/${w.slug}?settings=github&github=not_admin`);
  assert.ok(w.fake.calls.includes("isAccountAdmin"));
  assert.equal((await w.h.db.select().from(githubInstallations)).length, 0);
  const refused = await w.h.db.select().from(auditLog).where(and(eq(auditLog.workspaceId, w.ws), eq(auditLog.action, "github_connect_refused")));
  assert.equal(refused.length, 1);
  // an admin connects it
  w.fake.admin = true;
  assert.equal((await connect(w)).headers.get("location"), `/w/${w.slug}?settings=github&github=connected`);
  await w.h.close();
});

test("httpGitHub.isAccountAdmin: the user account itself, or an active organisation admin; anything else is no", async () => {
  const { httpGitHub } = await import("../src/server/github.ts");
  const answers: Record<string, { status: number; body: unknown }> = {
    "/user": { status: 200, body: { login: "Lena" } },
    "/user/memberships/orgs/acme": { status: 200, body: { state: "active", role: "admin" } },
    "/user/memberships/orgs/beta": { status: 200, body: { state: "active", role: "member" } },
    "/user/memberships/orgs/gamma": { status: 404, body: {} },
  };
  const fake = (async (url: string | URL | Request) => {
    const a = answers[new URL(String(url)).pathname] ?? { status: 404, body: {} };
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const api = httpGitHub(fake);
  assert.equal(await api.isAccountAdmin("t", { id: 1, login: "lena", type: "User" }), true);
  assert.equal(await api.isAccountAdmin("t", { id: 1, login: "someone-else", type: "User" }), false);
  assert.equal(await api.isAccountAdmin("t", { id: 1, login: "acme", type: "Organization" }), true);
  assert.equal(await api.isAccountAdmin("t", { id: 1, login: "beta", type: "Organization" }), false);
  assert.equal(await api.isAccountAdmin("t", { id: 1, login: "gamma", type: "Organization" }), false);
});

test("installation settings address: organisation or user account; anything odd gives none", () => {
  assert.equal(installationSettingsUrl("acme", "Organization", "4242"), "https://github.com/organizations/acme/settings/installations/4242");
  assert.equal(installationSettingsUrl("lena", "User", "77"), "https://github.com/settings/installations/77");
  assert.equal(installationSettingsUrl("acme/../x", "Organization", "4242"), null);
  assert.equal(installationSettingsUrl("acme", "Organization", "42a"), null);
});
