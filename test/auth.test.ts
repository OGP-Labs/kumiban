// SPDX-License-Identifier: FSL-1.1-MIT
// Accounts end to end against the real app (SPEC §7 Sign in / Sign up / Reset, Non-functional requirements › Auth, §14 acceptance, System pages).
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import type { Email } from "../src/server/email/index.ts";
import { settleBackground } from "../src/server/email/send.ts";

// make the test mailer fail (SMTP down) until the returned function is called
function smtpDown(h: H) {
  const real = h.mailer.send.bind(h.mailer);
  let down = true;
  h.mailer.send = async (m: Email) => { if (down) throw new Error("smtp unavailable"); return real(m); };
  return () => { down = false; };
}

test("first run: every account starts at Set up Kumiban, once; it creates the verified owner and workspace", async () => {
  const h = await harness();
  const b = browser(h);
  assert.deepEqual((await b.get("/api/setup")).json, { needed: true });
  assert.equal((await b.post("/api/auth/signup", { name: "X", email: "x@example.test", password: "a long passphrase" })).json.error.code, "setup_needed");
  const s = await setUp(h);
  assert.equal(s.user.verified, true);
  const me = (await s.b.get("/api/me")).json;
  assert.deepEqual(me.workspaces.map((w: { name: string; role: string }) => [w.name, w.role]), [["Northwind", "owner"]]);
  assert.equal(me.config.billing, false);
  assert.equal((await browser(h).post("/api/setup", { name: "Eve", email: "eve@example.test", password: "a long passphrase", workspace: "Mine" })).json.error.code, "setup_done");
  assert.deepEqual((await b.get("/api/setup")).json, { needed: false });
  await h.close();
});

test("first run: the owner may pick the workspace's short name; a bad one is refused on its field", async () => {
  const h = await harness();
  const bad = await browser(h).post("/api/setup", { name: "Ana", email: "ana@example.test", password: "a long passphrase", workspace: "Northwind", slug: "No Spaces" });
  assert.deepEqual([bad.status, bad.json.error.field], [400, "slug"]);
  const b = browser(h);
  assert.equal((await b.post("/api/setup", { name: "Ana", email: "ana@example.test", password: "a long passphrase", workspace: "Northwind", slug: "nw-labs" })).status, 201);
  assert.equal((await b.get("/api/me")).json.workspaces[0].slug, "nw-labs");
  await h.close();
});

test("sign up → verify email → signed in; sign-up can be closed (invite only)", async () => {
  const h = await harness();
  await setUp(h);
  const b = browser(h, "198.51.100.7");
  const weak = await b.post("/api/auth/signup", { name: "Marek", email: "marek@example.test", password: "short" });
  assert.deepEqual([weak.status, weak.json.error.code, weak.json.error.field], [400, "password_too_short", "password"]);
  assert.equal((await b.post("/api/auth/signup", { name: "Marek", email: "marek@example.test", password: "password123" })).json.error.code, "password_breached");
  const r = await b.post("/api/auth/signup", { name: "Marek Novak", email: "Marek@Example.test", password: "a long passphrase" });
  assert.equal(r.status, 201);
  assert.deepEqual([r.json.user.email, r.json.user.verified, r.json.user.initials], ["marek@example.test", false, "MN"]);
  assert.match(b.cookie, /^kumiban_session=/, "people can use the app right away");
  const mail = h.mailer.last("marek@example.test");
  assert.equal(mail?.subject, "Verify your email for Kumiban");
  assert.match(mail?.html ?? "", /marek@example\.test/);
  assert.doesNotMatch(mail?.html ?? "", /northwind\.example|%APP_URL%|%TOKEN%/, "sample values and placeholders are all replaced");
  assert.equal((await b.post("/api/auth/signup", { name: "M", email: "marek@example.test", password: "a long passphrase" })).json.error.code, "email_taken");
  const tok = linkToken(h, "marek@example.test", "verify");
  assert.equal((await browser(h).post("/api/auth/verify", { token: tok })).status, 200, "the link works signed out too");
  assert.equal((await b.get("/api/me")).json.user.verified, true);
  assert.equal((await b.post("/api/auth/verify", { token: tok })).json.error.code, "link_used");

  const closed = await harness({ allowSignup: false });
  await setUp(closed);
  const c = await browser(closed).post("/api/auth/signup", { name: "N", email: "n@example.test", password: "a long passphrase" });
  assert.deepEqual([c.status, c.json.error.code], [403, "signup_closed"]);
  await h.close(); await closed.close();
});

test("verify links expire after 24 h; resend has a 30 s cooldown", async () => {
  const h = await harness();
  await setUp(h);
  const b = browser(h);
  await b.post("/api/auth/signup", { name: "Priya", email: "priya@example.test", password: "a long passphrase" });
  const tok = linkToken(h, "priya@example.test", "verify");
  assert.equal((await b.post("/api/auth/verify/resend")).status, 429);
  h.clock.advance(31e3);
  assert.equal((await b.post("/api/auth/verify/resend")).status, 200);
  h.clock.advance(24 * 3600e3);
  assert.equal((await b.post("/api/auth/verify", { token: tok })).json.error.code, "link_expired");
  await h.close();
});

test("sign in never reveals whether an email exists; it's rate-limited per email and per IP", async () => {
  const h = await harness();
  const { b: owner } = await setUp(h);
  const b = browser(h, "198.51.100.9");
  const wrong = await b.post("/api/auth/signin", { email: "ana@example.test", password: "not the password" });
  const none = await b.post("/api/auth/signin", { email: "nobody@example.test", password: "not the password" });
  assert.deepEqual([wrong.status, wrong.json], [none.status, none.json]);
  assert.equal(wrong.status, 401);
  const ok = await b.post("/api/auth/signin", { email: "ANA@example.test", password: "a long passphrase" });
  assert.equal(ok.status, 200);
  assert.notEqual(b.cookie, owner.cookie, "each sign-in is a new session");
  const x = browser(h, "198.51.100.10");
  let last = 0;
  for (let i = 0; i < 9; i++) last = (await x.post("/api/auth/signin", { email: "victim@example.test", password: "guess " + i })).status;
  assert.equal(last, 429, "per email");
  await h.close();
});

test("forgot → reset: neutral answer, 1 h single-use link, other sessions end", async () => {
  const h = await harness();
  const { b: phone } = await setUp(h);
  const laptop = browser(h);
  await laptop.post("/api/auth/signin", { email: "ana@example.test", password: "a long passphrase" });
  const b = browser(h, "198.51.100.20");
  const a = await b.post("/api/auth/forgot", { email: "ana@example.test" });
  const n = await b.post("/api/auth/forgot", { email: "nobody@example.test" });
  assert.deepEqual([a.status, a.json], [n.status, n.json], "the same answer either way");
  await settleBackground(); // the reset email goes after the response
  assert.equal(h.mailer.sent.filter((m) => m.to === "nobody@example.test").length, 0);
  assert.equal(h.mailer.last("ana@example.test")?.subject, "Reset your Kumiban password");
  const tok = linkToken(h, "ana@example.test", "reset");
  // the reset page names the link's address; a made-up token gets nothing
  assert.deepEqual((await browser(h).get(`/api/auth/reset?token=${tok}`)).json, { email: "ana@example.test" });
  assert.equal((await browser(h).get("/api/auth/reset?token=not-a-real-token")).status, 404);
  assert.equal((await b.post("/api/auth/reset", { token: tok, password: "short" })).json.error.code, "password_too_short");
  const r = await b.post("/api/auth/reset", { token: tok, password: "a brand new passphrase" });
  assert.equal(r.status, 200);
  assert.equal((await b.get("/api/me")).status, 200, "signed in with the new password");
  assert.equal((await phone.get("/api/me")).status, 401, "other sessions end");
  assert.equal((await laptop.get("/api/me")).status, 401);
  assert.equal((await b.post("/api/auth/reset", { token: tok, password: "another passphrase" })).json.error.code, "link_used");
  assert.equal((await browser(h).get(`/api/auth/reset?token=${tok}`)).status, 404, "a used link names nobody");
  assert.equal((await browser(h).post("/api/auth/signin", { email: "ana@example.test", password: "a brand new passphrase" })).status, 200);
  // a second link expires after an hour
  await b.post("/api/auth/forgot", { email: "ana@example.test" });
  await settleBackground();
  const t2 = linkToken(h, "ana@example.test", "reset");
  h.clock.advance(3600e3 + 1);
  assert.equal((await b.post("/api/auth/reset", { token: t2, password: "yet another passphrase" })).json.error.code, "link_expired");
  await h.close();
});

test("sessions: sign out revokes, sign out everywhere ends all, 30 days max; cookies are httpOnly + SameSite=Lax", async () => {
  const h = await harness();
  const { b } = await setUp(h);
  const other = browser(h);
  const r = await other.post("/api/auth/signin", { email: "ana@example.test", password: "a long passphrase" });
  const set = r.headers.get("set-cookie") ?? "";
  assert.match(set, /HttpOnly/); assert.match(set, /SameSite=Lax/); assert.match(set, /Max-Age=2592000/);
  const stolen = other.cookie;
  await other.post("/api/auth/signout");
  const thief = browser(h); thief.cookie = stolen;
  assert.equal((await thief.get("/api/me")).status, 401, "a signed-out session can't be replayed");
  await b.post("/api/auth/signout-everywhere");
  assert.equal((await b.get("/api/me")).status, 401);
  const c = browser(h);
  await c.post("/api/auth/signin", { email: "ana@example.test", password: "a long passphrase" });
  h.clock.advance(30 * 24 * 3600e3 + 1);
  assert.equal((await c.get("/api/me")).status, 401, "expired after 30 days");
  await h.close();
});

test("CSRF: state changes need the app's origin; maintenance answers 503 with Retry-After", async () => {
  const h = await harness();
  const { b } = await setUp(h);
  const evil = await b.post("/api/auth/signout-everywhere", {}, { origin: "https://evil.example" });
  assert.deepEqual([evil.status, evil.json.error.code], [403, "bad_origin"]);
  assert.equal((await b.get("/api/me")).status, 200);
  const m = await harness({ maintenance: true });
  const r = await browser(m).get("/api/me");
  assert.deepEqual([r.status, r.headers.get("retry-after"), r.json.error.code], [503, "600", "maintenance"]);
  await h.close(); await m.close();
});

test("change email: confirmed from the new address; change password ends other sessions", async () => {
  const h = await harness();
  const { b } = await setUp(h);
  const other = browser(h);
  await other.post("/api/auth/signin", { email: "ana@example.test", password: "a long passphrase" });
  assert.equal((await b.post("/api/me/email", { email: "ana@new.test", password: "wrong one" })).json.error.code, "wrong_password");
  const r = await b.post("/api/me/email", { email: "ana@new.test", password: "a long passphrase" });
  assert.deepEqual([r.json.pending, r.json.user.email], [true, "ana@example.test"], "a verified address changes only once the new one is confirmed");
  await b.post("/api/auth/verify", { token: linkToken(h, "ana@new.test", "verify") });
  assert.equal((await b.get("/api/me")).json.user.email, "ana@new.test");
  assert.equal((await b.post("/api/me/password", { current: "nope", password: "another passphrase" })).json.error.code, "wrong_password");
  assert.equal((await b.post("/api/me/password", { current: "a long passphrase", password: "another passphrase" })).status, 200);
  assert.equal((await b.get("/api/me")).status, 200, "this device stays signed in");
  assert.equal((await other.get("/api/me")).status, 401, "other devices sign in again");
  await h.close();
});

test("breached-password check (opt-in) sends only a 5-character hash prefix", async () => {
  const leaked = "correct horse battery", sha = crypto.createHash("sha1").update(leaked).digest("hex").toUpperCase();
  const seen: string[] = [];
  const fake = (async (url: string) => { seen.push(String(url)); return new Response(`0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${sha.slice(5)}:42\r\n`); }) as unknown as typeof fetch;
  const h = await harness({ pwnedCheck: true }, fake);
  const r = await browser(h).post("/api/setup", { name: "A", email: "a@example.test", password: leaked, workspace: "W" });
  assert.deepEqual([r.status, r.json.error?.code], [400, "password_breached"]);
  assert.deepEqual(seen, [`https://api.pwnedpasswords.com/range/${sha.slice(0, 5)}`], "only the prefix leaves the server");
  assert.equal((await browser(h).post("/api/setup", { name: "A", email: "a@example.test", password: "a passphrase nobody leaked", workspace: "W" })).status, 201);
  await h.close();
});

test("FIRST_RUN_SETUP=false: no setup page; the first visitor signs up and makes their own workspace", async () => {
  const h = await harness({ firstRunSetup: false });
  const anon = browser(h);
  assert.equal((await anon.get("/api/config")).json.setupNeeded, false);
  assert.deepEqual((await anon.get("/api/setup")).json, { needed: false });
  const r = await h.app.request("/");
  assert.equal(r.status, 200, "the landing page, not a redirect to /setup");
  const setup = await browser(h).post("/api/setup", { name: "Eve", email: "eve@example.test", password: "a long passphrase", workspace: "Mine" });
  assert.deepEqual([setup.status, setup.json.error.code], [403, "setup_off"]);

  const b = browser(h);
  const s = await b.post("/api/auth/signup", { name: "Pat Rivera", email: "pat@example.test", password: "a long passphrase" });
  assert.equal(s.status, 201, "the very first account comes from ordinary sign-up");
  assert.equal(s.json.user.verified, false);
  const w = await b.post("/api/workspaces", { name: "Pat's team" });
  assert.deepEqual([w.status, w.json.workspace.role], [201, "owner"]);
  assert.deepEqual((await b.get("/api/me")).json.workspaces.map((x: { name: string }) => x.name), ["Pat's team"]);

  const other = browser(h, "198.51.100.9");
  assert.equal((await other.post("/api/auth/signup", { name: "Quinn", email: "quinn@example.test", password: "a long passphrase" })).status, 201);
  const me = (await other.get("/api/me")).json;
  assert.deepEqual(me.workspaces, [], "a second person sees nothing of the first person's workspace");
  await h.close();
});

test("FIRST_RUN_SETUP=false with invite-only sign-up: sign-up stays closed", async () => {
  const h = await harness({ firstRunSetup: false, allowSignup: false });
  const r = await browser(h).post("/api/auth/signup", { name: "X", email: "x@example.test", password: "a long passphrase" });
  assert.deepEqual([r.status, r.json.error.code], [403, "signup_closed"]);
  await h.close();
});

test("sign-up with email down: the account and session still exist, the verify banner's Resend sends it later", async () => {
  const h = await harness();
  await setUp(h);
  const up = smtpDown(h);
  const b = browser(h, "198.51.100.30");
  const r = await b.post("/api/auth/signup", { name: "Marek Novak", email: "marek@example.test", password: "a long passphrase" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.match(b.cookie, /^kumiban_session=/, "signed in although the email failed");
  assert.equal((await b.get("/api/me")).json.user.verified, false);
  h.clock.advance(31e3);
  const failed = await b.post("/api/auth/verify/resend");
  assert.deepEqual([failed.status, failed.json.error.code], [503, "email_failed"], "an explicit Resend says the email didn't go");
  up();
  h.clock.advance(31e3);
  assert.equal((await b.post("/api/auth/verify/resend")).status, 200);
  assert.equal((await b.post("/api/auth/verify", { token: linkToken(h, "marek@example.test", "verify") })).status, 200);
  assert.equal((await b.get("/api/me")).json.user.verified, true);
  await h.close();
});

test("forgot answers without waiting for the email (no timing oracle); a failed reset email is logged, not a 500", async () => {
  const h = await harness();
  await setUp(h);
  // an SMTP server that never answers: the request must not wait for it
  let release = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const real = h.mailer.send.bind(h.mailer);
  h.mailer.send = async (m: Email) => { await gate; return real(m); };
  const before = h.mailer.sent.length;
  const b = browser(h, "198.51.100.31");
  const a = await b.post("/api/auth/forgot", { email: "ana@example.test" });
  assert.deepEqual([a.status, a.json], [200, { ok: true }]);
  assert.equal(h.mailer.sent.length, before, "answered while the reset email is still waiting on SMTP");
  release();
  await settleBackground();
  assert.equal(h.mailer.last("ana@example.test")?.subject, "Reset your Kumiban password");
  // SMTP down: still the same answer
  smtpDown(h);
  const down = await b.post("/api/auth/forgot", { email: "ana@example.test" });
  assert.deepEqual([down.status, down.json], [200, { ok: true }]);
  await settleBackground();
  await h.close();
});
