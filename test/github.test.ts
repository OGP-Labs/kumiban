// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0, pure parts of the GitHub App: the app JWT (RS256, node:crypto), the signed connect state, the
// configuration gate (off unless all six variables are set) and the picker's merged rows. No network, no database;
// the RSA key is generated here at runtime.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { appJwt, cachedRepos, FakeGitHub, forgetRepos, httpGitHub, signState, verifyState } from "../src/server/github.ts";
import { githubFrom } from "../src/server/env.ts";
import { mergeRepos, repoOptions, repoSub } from "../src/web/ui/lib/repo-copy.ts";

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const KEY = crypto.randomBytes(32);
const NOW = new Date("2026-12-11T10:00:00Z");

test("the app JWT is RS256, issued by the app id, a minute back, ten minutes long, and verifies with the public key", () => {
  const jwt = appJwt("123456", PEM, NOW);
  const [h, b, s] = jwt.split(".");
  assert.ok(h && b && s);
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url").toString()), { alg: "RS256", typ: "JWT" });
  const body = JSON.parse(Buffer.from(b, "base64url").toString()) as { iat: number; exp: number; iss: string };
  assert.equal(body.iss, "123456");
  assert.equal(body.iat, NOW.getTime() / 1000 - 60);
  assert.equal(body.exp - body.iat, 600);
  assert.ok(crypto.verify("RSA-SHA256", Buffer.from(`${h}.${b}`), publicKey, Buffer.from(s, "base64url")));
});

test("the connect state is signed, tied to workspace and person, and expires in 10 minutes", () => {
  const ws = crypto.randomUUID(), user = crypto.randomUUID();
  const st = signState(KEY, ws, user, NOW);
  assert.deepEqual(verifyState(KEY, st, NOW), { ws, user, exp: NOW.getTime() + 600e3 });
  assert.notEqual(signState(KEY, ws, user, NOW), st); // a nonce: two states differ
  assert.equal(verifyState(KEY, st, new Date(NOW.getTime() + 600e3 + 1)), null, "expired");
  assert.equal(verifyState(crypto.randomBytes(32), st, NOW), null, "another server's key");
  const [p, sig] = st.split(".") as [string, string];
  const forged = Buffer.from(JSON.stringify({ ws: crypto.randomUUID(), user, exp: NOW.getTime() + 600e3 })).toString("base64url");
  assert.equal(verifyState(KEY, `${forged}.${sig}`, NOW), null, "payload swapped");
  assert.equal(verifyState(KEY, `${p}.${sig}x`, NOW), null);
  assert.equal(verifyState(KEY, `${p}.${sig}.x`, NOW), null);
  assert.equal(verifyState(KEY, "", NOW), null);
});

test("GitHub is off unless all six variables are set and the key parses; escaped newlines in the PEM work", () => {
  const all = { GITHUB_APP_ID: "123456", GITHUB_APP_SLUG: "kumiban-test", GITHUB_APP_PRIVATE_KEY: PEM.replace(/\n/g, "\\n"), GITHUB_CLIENT_ID: "Iv1.test", GITHUB_CLIENT_SECRET: "test-secret", GITHUB_TOKEN_KEY: KEY.toString("base64") };
  const g = githubFrom(all);
  assert.ok(g);
  assert.equal(g.privateKey, PEM.trim());
  assert.ok(appJwt(g.appId, g.privateKey, NOW)); // the unescaped key signs
  for (const k of Object.keys(all)) assert.equal(githubFrom({ ...all, [k]: "" }), null, `without ${k}`);
  assert.equal(githubFrom({ ...all, GITHUB_APP_PRIVATE_KEY: "not a key" }), null);
  assert.equal(githubFrom({ ...all, GITHUB_TOKEN_KEY: "short" }), null);
  assert.equal(githubFrom({ ...all, GITHUB_APP_ID: "abc" }), null);
});

test("the repository list is cached a minute per installation, and forgotten on disconnect", async () => {
  const api = new FakeGitHub();
  let loads = 0;
  const load = async () => { loads++; return api.installationRepos("fake-installation-token"); };
  const a = await cachedRepos(api, "row-1", NOW, load);
  assert.deepEqual(a.map((r) => r.repo), ["acme/web", "acme/payments"]); // most recently pushed first
  await cachedRepos(api, "row-1", new Date(NOW.getTime() + 59e3), load);
  assert.equal(loads, 1);
  await cachedRepos(api, "row-1", new Date(NOW.getTime() + 61e3), load);
  assert.equal(loads, 2);
  forgetRepos(api, "row-1");
  await cachedRepos(api, "row-1", new Date(NOW.getTime() + 62e3), load);
  assert.equal(loads, 3);
});

test("picker rows: agents' first, then GitHub's not already listed; 'Not linked yet' or 'Linked to <board>' disabled", () => {
  const hello = [{ repo: "acme/web", lastSeenAt: "2026-12-10T10:00:00Z", board: null, seenBy: { name: "Claude Code · Lena", at: "2026-12-10T10:00:00Z" } }, { repo: "lena/notes", lastSeenAt: "2026-12-09T10:00:00Z", board: null }];
  const gh = [{ repo: "acme/payments", private: true, board: { id: "b1", name: "Payments" } }, { repo: "acme/web", private: false, board: null }, { repo: "acme/docs", private: false, board: null }];
  const all = mergeRepos(hello, gh);
  assert.deepEqual(all.map((r) => [r.repo, !!r.gh]), [["acme/web", false], ["lena/notes", false], ["acme/payments", true], ["acme/docs", true]]);
  const rows = repoOptions(all, "", "b2");
  assert.match(repoSub(rows[0]!), /^Seen from Claude Code · Lena · /);
  assert.equal(rows[2]!.taken, true);
  assert.equal(repoSub(rows[2]!), "Linked to Payments");
  assert.equal(repoSub(rows[3]!), "Not linked yet");
  // on its own board the repository is not taken
  assert.equal(repoOptions(all, "", "b1")[2]!.taken, false);
  // typing keeps the groups in order: agents' matches, then GitHub's
  assert.deepEqual(repoOptions(all, "doc", null).map((r) => r.repo), ["acme/docs"]);
  assert.deepEqual(repoOptions(all, "acme", null).map((r) => r.repo), ["acme/web", "acme/payments", "acme/docs"]);
});

test("a failed checks call fails the pull status, so the cached checks are kept instead of turning into 'no checks'", async () => {
  const fake = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("/pulls/")) return new Response(JSON.stringify({ state: "open", title: "T", head: { sha: "abcdef1" } }), { status: 200 });
    if (url.includes("/check-runs")) return new Response("{}", { status: 403 });
    return new Response(JSON.stringify({ state: "success", total_count: 1 }), { status: 200 });
  }) as typeof fetch;
  await assert.rejects(httpGitHub(fake).pullStatus("t", "o/r", 1), /403/);
});
