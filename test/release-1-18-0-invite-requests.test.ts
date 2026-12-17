// SPDX-License-Identifier: FSL-1.1-MIT
// 1.18.0: "Request an invite" form. The endpoint is off without its settings, checks the Turnstile token with Cloudflare
// (stubbed: no network) before writing, keeps one row per address, answers the same for a new or a known address,
// is rate limited per IP, sends no email (the operator reads the table), and its rows go after 90 days. The landing page gets the form only
// when it is on.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { APP_URL, browser, harness } from "./helpers.ts";
import { readEnv } from "../src/server/env.ts";
import type { Env } from "../src/server/env.ts";
import { landingHtml } from "../src/server/web.ts";
import { inviteRequests } from "../src/server/db/schema.ts";
import { settleBackground } from "../src/server/email/send.ts";
import { INVITE_REQUEST_LIMIT, TURNSTILE_VERIFY } from "../src/server/routes/invite-requests.ts";
import { runRetention } from "../src/server/retention.ts";

// Cloudflare's published always-pass test keys
const SITE = "1x00000000000000000000AA", SECRET = "1x0000000000000000000000000000000AA";
const ON: Partial<Env> = { allowSignup: false, firstRunSetup: false, turnstileSiteKey: SITE, turnstileSecretKey: SECRET, contactEmail: "team@kumiban.test" };
const DAY = 86400e3;

function cloudflare(answer: () => unknown) {
  const calls: { url: string; form: URLSearchParams }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), form: new URLSearchParams(String(init?.body ?? "")) });
    const a = answer();
    if (a instanceof Error) throw a;
    return new Response(JSON.stringify(a), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}
const rows = async (h: Awaited<ReturnType<typeof harness>>) => h.db.select().from(inviteRequests);

test("off unless invite-only with both Turnstile keys: 404, Cloudflare never asked", async () => {
  for (const over of [{ ...ON, allowSignup: true }, { ...ON, turnstileSiteKey: "" }, { ...ON, turnstileSecretKey: "" }]) {
    const cf = cloudflare(() => ({ success: true }));
    const h = await harness(over, cf.f);
    const r = await browser(h).post("/api/invite-requests", { email: "a@kumiban.test", turnstileToken: "t" });
    assert.equal(r.status, 404, JSON.stringify(over));
    assert.equal((await browser(h).get("/api/config")).json.inviteRequests, false);
    assert.equal(cf.calls.length, 0);
    assert.equal((await rows(h)).length, 0);
    await h.close();
  }
});

test("checks the token with Cloudflare before writing; a failed check writes nothing and sends nothing", async () => {
  const cf = cloudflare(() => ({ success: false, "error-codes": ["invalid-input-response"] }));
  const h = await harness(ON, cf.f);
  const r = await browser(h, "198.51.100.7").post("/api/invite-requests", { email: "a@kumiban.test", turnstileToken: "bad" });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, "check_failed");
  assert.equal(cf.calls.length, 1);
  assert.equal(cf.calls[0]!.url, TURNSTILE_VERIFY);
  assert.deepEqual([cf.calls[0]!.form.get("secret"), cf.calls[0]!.form.get("response"), cf.calls[0]!.form.get("remoteip")], [SECRET, "bad", "198.51.100.7"]);
  await settleBackground();
  assert.equal((await rows(h)).length, 0);
  assert.equal(h.mailer.sent.length, 0);
  await h.close();
});

test("Cloudflare unreachable: 503, nothing written", async () => {
  const cf = cloudflare(() => new Error("offline"));
  const h = await harness(ON, cf.f);
  const r = await browser(h).post("/api/invite-requests", { email: "a@kumiban.test", turnstileToken: "t" });
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, "check_unavailable");
  assert.equal((await rows(h)).length, 0);
  await h.close();
});

test("a bad address is refused before Cloudflare is asked", async () => {
  const cf = cloudflare(() => ({ success: true }));
  const h = await harness(ON, cf.f);
  const r = await browser(h).post("/api/invite-requests", { email: "not an email", turnstileToken: "t" });
  assert.equal(r.status, 400);
  assert.deepEqual([r.json.error.code, r.json.error.field], ["invalid", "email"]);
  assert.equal(cf.calls.length, 0);
  await h.close();
});

test("one row per address, lower-cased; the same reply for a new and a known address; no email sent", async () => {
  const cf = cloudflare(() => ({ success: true }));
  const h = await harness(ON, cf.f);
  const b = browser(h);
  assert.equal((await b.get("/api/config")).json.inviteRequests, true);
  const first = await b.post("/api/invite-requests", { email: "  Lee@Kumiban.TEST ", turnstileToken: "t1" });
  const again = await b.post("/api/invite-requests", { email: "lee@kumiban.test", turnstileToken: "t2" });
  assert.deepEqual([first.status, first.json], [200, { ok: true }]);
  assert.deepEqual([again.status, again.json], [first.status, first.json]);
  await settleBackground();
  const all = await rows(h);
  assert.deepEqual(all.map((x) => x.email), ["lee@kumiban.test"]);
  assert.deepEqual(Object.keys(all[0]!).sort(), ["createdAt", "email", "id"]); // no IP or anything else kept
  assert.equal(h.mailer.sent.length, 0);
  await h.close();
});

test("on without CONTACT_EMAIL: requests are still stored", async () => {
  const cf = cloudflare(() => ({ success: true }));
  const h = await harness({ ...ON, contactEmail: "" }, cf.f);
  assert.equal((await browser(h).post("/api/invite-requests", { email: "kim@kumiban.test", turnstileToken: "t" })).status, 200);
  assert.deepEqual((await rows(h)).map((x) => x.email), ["kim@kumiban.test"]);
  assert.equal(h.mailer.sent.length, 0);
  await h.close();
});

test(`rate limited per IP: ${INVITE_REQUEST_LIMIT} an hour, then 429 without asking Cloudflare`, async () => {
  const cf = cloudflare(() => ({ success: true }));
  const h = await harness(ON, cf.f);
  const b = browser(h, "198.51.100.9");
  for (let i = 0; i < INVITE_REQUEST_LIMIT; i++) assert.equal((await b.post("/api/invite-requests", { email: `p${i}@kumiban.test`, turnstileToken: "t" })).status, 200);
  const over = await b.post("/api/invite-requests", { email: "late@kumiban.test", turnstileToken: "t" });
  assert.equal(over.status, 429);
  assert.equal(cf.calls.length, INVITE_REQUEST_LIMIT);
  assert.equal((await browser(h, "198.51.100.10").post("/api/invite-requests", { email: "other@kumiban.test", turnstileToken: "t" })).status, 200); // another IP has its own budget
  h.clock.advance(3600e3 + 1);
  assert.equal((await b.post("/api/invite-requests", { email: "later@kumiban.test", turnstileToken: "t" })).status, 200);
  await settleBackground();
  await h.close();
});

test("retention: requests go 90 days after they were made", async () => {
  const h = await harness(ON);
  const now = h.clock.now();
  await h.db.insert(inviteRequests).values([{ email: "old@kumiban.test", createdAt: new Date(now.getTime() - 91 * DAY) }, { email: "new@kumiban.test", createdAt: new Date(now.getTime() - 89 * DAY) }]);
  const out = await runRetention(h.db, now, { unverifiedAccounts: false });
  assert.equal(out.inviteRequests, 1);
  assert.deepEqual((await rows(h)).map((x) => x.email), ["new@kumiban.test"]);
  await h.close();
});

test("landing: the design's #request-invite section, Turnstile and the #request-invite links only when on", async () => {
  const on = landingHtml({ ...readEnv({ APP_URL }), ...ON } as Env, null);
  assert.ok(!on.includes("mailto:team@kumiban.test?subject=Kumiban%20invite"));
  assert.match(on, /<a href="#request-invite"[^>]*>Request an invite<\/a>/);
  // the design's section, shown (no hidden), its contract comment gone, the widget in its check box
  assert.match(on, /<section id="request-invite" data-invite-form[\s\S]*<form id="invite-form"[\s\S]*<input id="invite-email" name="email" type="email"[\s\S]*<div data-invite-check[^>]*><div class="cf-turnstile" data-sitekey="1x00000000000000000000AA"><\/div><\/div>[\s\S]*<\/section>\n+<!-- FOOTER -->/);
  assert.ok(!on.includes("<!-- REQUEST AN INVITE") && !on.includes('id="request-invite" hidden'));
  // one state block at a time: the form shows, sent and every error line start hidden
  assert.match(on, /<div data-invite-state="form">/);
  assert.match(on, /<div data-invite-state="sent" hidden role="status">/);
  for (const k of ["email", "check", "busy", "error"]) assert.match(on, new RegExp(`<span data-invite-error="${k}" hidden>`));
  assert.match(on, /<script src="https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js" async defer><\/script>\n<\/head>/);
  assert.match(on, /fetch\('\/api\/invite-requests'/);
  assert.match(on, /state\('sent'\)/);
  for (const over of [{}, { turnstileSiteKey: "" }, { allowSignup: true }]) {
    const off = landingHtml({ ...readEnv({ APP_URL }), ...ON, ...over } as Env, null);
    for (const gone of ["request-invite", "challenges.cloudflare.com", "cf-turnstile", "invite-form", "data-invite"]) assert.equal(off.includes(gone), Object.keys(over).length === 0, `${JSON.stringify(over)}: ${gone}`);
  }
  const design = fs.readFileSync(path.join(import.meta.dirname, "../design/landing-page/index.html"), "utf8");
  assert.ok(design.includes('<section id="request-invite" hidden data-invite-form') && !design.includes("turnstile/v0"), "the design file holds the hidden section, the server adds Turnstile");
});

test("landing CSP allows Turnstile's script and frame only when the form is on", async () => {
  const on = await harness(ON);
  const csp = (await on.app.request("/")).headers.get("content-security-policy") ?? "";
  assert.match(csp, /script-src 'self' https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com/);
  await on.close();
  const off = await harness({ ...ON, turnstileSecretKey: "" });
  const csp2 = (await off.app.request("/")).headers.get("content-security-policy") ?? "";
  assert.ok(csp2 && !csp2.includes("challenges.cloudflare.com"));
  await off.close();
});

test("sign-in and sign-up wording by sign-up mode: never Create an account on an invite-only server", () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "../src/web/ui/auth.tsx"), "utf8");
  const signIn = src.slice(src.indexOf("export function SignIn"), src.indexOf("export function SignUp"));
  // open: Create an account; invite-only with the form: Request an invite; without it: ask an admin
  assert.match(signIn, /config\.allowSignup \? <p className="afoot">New to Kumiban\? <Link to="\/signup">Create an account<\/Link><\/p>/);
  assert.match(signIn, /: config\.inviteRequests \? <p className="afoot">No account yet\? Kumiban is invite-only for now\. <a href="\/#request-invite">Request an invite<\/a><\/p>/);
  assert.match(signIn, /: <p className="afoot">No account yet\? Ask an admin of this Kumiban to invite you\.<\/p>/);
  const signUp = src.slice(src.indexOf("export function SignUp"));
  assert.match(signUp, /if \(!config\.allowSignup && config\.inviteRequests\) return \([\s\S]*?<h1>Kumiban is invite-only for now<\/h1>[\s\S]*?<a className="btn big pri" href="\/#request-invite">Request an invite<\/a>[\s\S]*?<\/AuthCard>/);
  const noForm = signUp.slice(signUp.indexOf("if (!config.allowSignup) return"), signUp.indexOf("const submit"));
  assert.match(noForm, /<h1>Sign-up is by invite<\/h1>/);
  assert.ok(!noForm.includes("Create an account") && !noForm.includes("request-invite"));
});

