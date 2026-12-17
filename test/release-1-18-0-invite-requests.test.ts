// SPDX-License-Identifier: FSL-1.1-MIT
// 1.18.0: "Request an invite" form. The endpoint is off without its settings, checks the Turnstile token with Cloudflare
// (stubbed: no network) before writing, keeps one row per address, answers the same for a new or a known address,
// is rate limited per IP, emails CONTACT_EMAIL once, and its rows go after 30 days. The landing page gets the form only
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
const SITE = "1x00000000000000000000AA", SECRET = "1x0000000000000000000000000000000AA", CONTACT = "team@kumiban.test";
const ON: Partial<Env> = { allowSignup: false, firstRunSetup: false, turnstileSiteKey: SITE, turnstileSecretKey: SECRET, contactEmail: CONTACT };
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

test("off unless invite-only with both Turnstile keys and CONTACT_EMAIL: 404, Cloudflare never asked", async () => {
  for (const over of [{ ...ON, allowSignup: true }, { ...ON, turnstileSiteKey: "" }, { ...ON, turnstileSecretKey: "" }, { ...ON, contactEmail: "" }]) {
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

test("one row per address, lower-cased; the same reply for a new and a known address; one email to CONTACT_EMAIL", async () => {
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
  const mails = h.mailer.sent.filter((m) => m.to === CONTACT);
  assert.equal(mails.length, 1);
  assert.match(mails[0]!.text, /lee@kumiban\.test asked for an invite/);
  assert.equal(h.mailer.sent.length, 1);
  await h.close();
});

test("the email to CONTACT_EMAIL fails: the row goes, so the next try sends it again", async () => {
  const cf = cloudflare(() => ({ success: true }));
  const h = await harness(ON, cf.f);
  const send = h.mailer.send.bind(h.mailer);
  h.mailer.send = async () => { throw new Error("smtp down"); };
  const b = browser(h);
  assert.equal((await b.post("/api/invite-requests", { email: "kim@kumiban.test", turnstileToken: "t" })).status, 200);
  await settleBackground();
  assert.equal((await rows(h)).length, 0);
  h.mailer.send = send;
  assert.equal((await b.post("/api/invite-requests", { email: "kim@kumiban.test", turnstileToken: "t" })).status, 200);
  await settleBackground();
  assert.equal((await rows(h)).length, 1);
  assert.equal(h.mailer.sent.filter((m) => m.to === CONTACT).length, 1);
  await h.close();
});

test("the address is escaped in the email's HTML", async () => {
  const cf = cloudflare(() => ({ success: true }));
  const h = await harness(ON, cf.f);
  assert.equal((await browser(h).post("/api/invite-requests", { email: "o'brien@kumiban.test", turnstileToken: "t" })).status, 200);
  await settleBackground();
  assert.ok(h.mailer.sent[0]!.html.includes("o&#39;brien@kumiban.test"));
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

test("retention: requests go 30 days after they were made", async () => {
  const h = await harness(ON);
  const now = h.clock.now();
  await h.db.insert(inviteRequests).values([{ email: "old@kumiban.test", createdAt: new Date(now.getTime() - 31 * DAY) }, { email: "new@kumiban.test", createdAt: new Date(now.getTime() - 29 * DAY) }]);
  const out = await runRetention(h.db, now, { unverifiedAccounts: false });
  assert.equal(out.inviteRequests, 1);
  assert.deepEqual((await rows(h)).map((x) => x.email), ["new@kumiban.test"]);
  await h.close();
});

test("landing: the form, Turnstile and the #request-invite links only when on; the design file isn't edited", async () => {
  const on = landingHtml({ ...readEnv({ APP_URL }), ...ON } as Env, null);
  assert.ok(!on.includes("mailto:team@kumiban.test?subject=Kumiban%20invite"));
  assert.match(on, /<a href="#request-invite"[^>]*>Request an invite<\/a>/);
  assert.match(on, /<section id="request-invite"[\s\S]*<form id="invite-form"[\s\S]*<input name="email" type="email"[\s\S]*class="cf-turnstile" data-sitekey="1x00000000000000000000AA"[\s\S]*<\/section>\n\n<!-- FOOTER -->/);
  assert.match(on, /<script src="https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js" async defer><\/script>\n<\/head>/);
  assert.match(on, /fetch\('\/api\/invite-requests'/);
  for (const over of [{}, { turnstileSiteKey: "" }, { allowSignup: true }, { contactEmail: "" }]) {
    const off = landingHtml({ ...readEnv({ APP_URL }), ...ON, ...over } as Env, null);
    for (const gone of ["request-invite", "challenges.cloudflare.com", "cf-turnstile", "invite-form"]) assert.equal(off.includes(gone), Object.keys(over).length === 0, `${JSON.stringify(over)}: ${gone}`);
  }
  const design = fs.readFileSync(path.join(import.meta.dirname, "../design/landing-page/index.html"), "utf8");
  assert.ok(!design.includes("request-invite") && !design.includes("turnstile"));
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

test("sign-up by invite links to the form when it is on", () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "../src/web/ui/auth.tsx"), "utf8");
  assert.match(src, /\{config\.inviteRequests && <p className="afoot">No invite yet\? <a href="\/#request-invite">Request an invite<\/a><\/p>\}/);
});
