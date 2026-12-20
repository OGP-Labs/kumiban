// SPDX-License-Identifier: FSL-1.1-MIT
// Pages and public config: landing at /, static files at the root, SPA fallback and 404, maintenance, Google sign-in (fake).
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/server/app.ts";
import { memory } from "../src/server/db/index.ts";
import { readEnv } from "../src/server/env.ts";
import { MemoryMailer } from "../src/server/email/index.ts";
import { memoryBlobs, signedStorage, storageOrigins } from "../src/server/storage.ts";
import { cspHeader } from "../src/server/csp.ts";
import { MemoryRateLimiter } from "../src/server/ratelimit.ts";
import type { GoogleOAuth, GoogleProfile } from "../src/server/auth/google.ts";
import { safeNext } from "../src/server/routes/google.ts";
import { bootBlock, cfBeacon, landingHtml } from "../src/server/web.ts";
import { takeBoot, validBoot } from "../src/web/integration/api.ts";
import { APP_URL, FONTS_CSS, browser, linkToken, setUp } from "./helpers.ts";

// a fake build of the web app
const webDir = fs.mkdtempSync(path.join(os.tmpdir(), "kb-web-"));
fs.mkdirSync(path.join(webDir, "assets"));
fs.mkdirSync(path.join(webDir, ".vite"));
fs.writeFileSync(path.join(webDir, "index.html"), '<!doctype html><head><meta name="robots" content="noindex">\n</head><div id="root"></div>');
fs.writeFileSync(path.join(webDir, "assets/fonts-xyz.css"), FONTS_CSS);
fs.writeFileSync(path.join(webDir, "assets/app-abc.js"), "console.log(1)");
fs.writeFileSync(path.join(webDir, ".vite/manifest.json"), JSON.stringify({ "ui/styles/fonts.css": { file: "assets/fonts-xyz.css" } }));

function fakeGoogle(profile: () => GoogleProfile): GoogleOAuth & { lastState?: string } {
  const g: GoogleOAuth & { lastState?: string } = {
    authUrl({ state, challenge, redirectUri }) { g.lastState = state; return `https://google.test/auth?state=${state}&cc=${challenge}&r=${encodeURIComponent(redirectUri)}`; },
    async exchange({ code, verifier }) { if (code !== "good" || verifier.length < 40) throw new Error("bad code"); return profile(); },
  };
  return g;
}

async function make(over: Record<string, string> = {}, google?: GoogleOAuth) {
  const { db, close } = await memory();
  const mailer = new MemoryMailer();
  const env = readEnv({ APP_URL, ALLOW_SIGNUP: "false", SOURCE_URL: "https://git.example/kb", ...over });
  const storage = signedStorage("memory", memoryBlobs(), Buffer.alloc(32, 7));
  const app = createApp({ db, env, mailer, limiter: new MemoryRateLimiter(), storage, now: () => new Date(), webDir, google: google ?? null });
  return { app, db, mailer, close, env, storage, clock: { now: () => new Date(), advance: () => {} } };
}

test("GET /api/config tells the signed-out pages what is on", async () => {
  const h = await make();
  const b = browser(h);
  assert.deepEqual((await b.get("/api/config")).json, { setupNeeded: true, allowSignup: false, google: false, billing: false, sourceUrl: "https://git.example/kb", chatKeepDays: 365, activityKeepDays: 730, contactEmail: "", inviteRequests: false });
  await setUp(h);
  assert.equal((await b.get("/api/config")).json.setupNeeded, false);
  await h.close();
});

test("landing at / for signed-out visitors; /setup first on a fresh server; /app when signed in", async () => {
  const h = await make();
  const anon = browser(h);
  let r = await h.app.request("/");
  assert.deepEqual([r.status, r.headers.get("location")], [302, "/setup"]);
  const s = await setUp(h);
  r = await h.app.request("/");
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(html, /<link rel="canonical" href="http:\/\/kumiban\.test\/">/);
  assert.ok(!html.includes("%APP_URL%") && !html.includes("github.com/OGP-Labs/kumiban") && !html.includes("fonts.googleapis.com"));
  assert.match(html, /href="https:\/\/git\.example\/kb"/);
  assert.match(html, /<link rel="stylesheet" href="\/assets\/fonts-xyz\.css">/);
  assert.match(html, /<link rel="preload" href="\/assets\/inter-latin-800-normal-h800\.woff2" as="font" type="font\/woff2" crossorigin>/); // 1.21.8
  const shell = await (await h.app.request("/signin")).text(); // the app's page: its first screen's Inter preloaded too
  assert.ok(shell.indexOf('<link rel="preload" href="/assets/inter-latin-400-normal-h400.woff2"') > 0 && shell.indexOf("Inter Fallback") > 0 && shell.indexOf("Inter Fallback") < shell.indexOf("</head>"));
  assert.match(html, /href="\/privacy"/);
  assert.ok(!html.includes("Get Pro") && !html.includes("kumiban.example")); // billing off (default); see the landing tests below
  r = await h.app.request("/", { headers: { cookie: s.b.cookie } });
  assert.deepEqual([r.status, r.headers.get("location")], [302, "/app"]);
  assert.equal((await anon.get("/robots.txt")).json.includes("Sitemap: http://kumiban.test/sitemap.xml"), true);
  assert.equal((await h.app.request("/og-image.png")).headers.get("content-type"), "image/png");
  await h.close();
});

test("SPA routes get the app (noindex), /privacy and /terms are indexable and in the sitemap, unknown paths 404, assets are immutable", async () => {
  const h = await make();
  for (const p of ["/app", "/app/decisions", "/w/acme", "/w/acme/decisions/D-16", "/w/no-such-team/b/PAY/x", "/signin", "/signup", "/reset", "/invite/abc_DEF-1", "/setup", "/welcome", "/integrations/slack"]) { // 1.13.0: Kumiban for Slack. /w/<short-name>/…: the same page whether or not it exists
    const r = await h.app.request(p);
    assert.equal(r.status, 200, p);
    assert.match(await r.text(), /noindex/);
  }
  for (const p of ["/privacy", "/terms"]) {
    const r = await h.app.request(p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get("x-robots-tag"), null, p);
    assert.doesNotMatch(await r.text(), /noindex/, p);
  }
  const sitemap = await (await h.app.request("/sitemap.xml")).text();
  assert.ok(sitemap.includes("/privacy</loc>") && sitemap.includes("/terms</loc>"));
  assert.equal((await h.app.request("/no/such/page")).status, 404);
  const a = await h.app.request("/assets/app-abc.js");
  assert.deepEqual([a.status, a.headers.get("cache-control")], [200, "public, max-age=31536000, immutable"]);
  assert.equal((await h.app.request("/assets/../index.html")).status, 404);
  await h.close();
});

test("landing, billing off: one plan, everything in it; no Pro card, price or toggle", () => {
  const html = landingHtml(readEnv({ APP_URL, ALLOW_SIGNUP: "true" }), null);
  for (const gone of ["Get Pro", "pro-price", "Priority support", "2 months free", "Billing period", "bill-m", "Up to 3 boards", "Simple pricing", "pricing-free"]) {
    assert.ok(!html.includes(gone), gone);
  }
  assert.match(html, /<section id="pricing" style=/);
  assert.match(html, />One plan, everything in it<\/h2>/);
  assert.match(html, /href="\/signup"[^>]*>Start free<\/a>/);
  assert.match(html, /Unlimited agents, from any MCP client<\/li>/);
  assert.match(html, /<\/section>\n\n<!-- FAQ -->/); // the section still closes where the design's does
  assert.ok(html.includes('"description":"Free"'));
});

test("landing, billing on: the pricing section is the design's", () => {
  const html = landingHtml(readEnv({ APP_URL, BILLING_ENABLED: "true", ALLOW_SIGNUP: "true" }), null);
  for (const kept of ["Get Pro", 'id="pro-price">10<', "Priority support", "2 months free", "Up to 3 boards", "bill-m"]) assert.ok(html.includes(kept), kept);
});

test("landing, sign-up by invite (ALLOW_SIGNUP off): no Start free, Get Pro or No card needed; the invite stand-ins show", () => {
  const strip = (h: string) => h.replace(/<script[\s\S]*?<\/script>/g, "");
  for (const billing of ["false", "true"]) {
    let html = strip(landingHtml(readEnv({ APP_URL, BILLING_ENABLED: billing, CONTACT_EMAIL: "team@kumiban.test" }), null));
    for (const gone of ['href="/signup"', ">Start free<", ">Get Pro<", "No card needed.", "data-signup", "<!-- SIGN-UP", "Free to start."]) assert.ok(!html.includes(gone), `${billing}: ${gone}`);
    assert.ok(!html.includes("<span hidden"), "the stand-ins aren't hidden");
    assert.match(html, /<a href="mailto:team@kumiban\.test\?subject=Kumiban%20invite"[^>]*>Request an invite<\/a>/);
    assert.match(html, /Invite-only for now\. Have an invite\? <a href="\/signin"[^>]*>Sign in<\/a>\./);
    // no CONTACT_EMAIL: no mailto at all; the hero and the free plan offer Host it yourself instead
    html = strip(landingHtml(readEnv({ APP_URL, BILLING_ENABLED: billing, SOURCE_URL: "https://git.test/kb" }), null));
    assert.ok(!html.includes("mailto:") && !html.includes("Request an invite") && !html.includes("data-no-contact"));
    assert.match(html, /<a href="https:\/\/git\.test\/kb" target="_blank"[^>]*>Host it yourself<\/a>/);
  }
  // open sign-up: the stand-ins and the note go
  const open = strip(landingHtml(readEnv({ APP_URL, ALLOW_SIGNUP: "true", CONTACT_EMAIL: "team@kumiban.test" }), null));
  for (const gone of ["Request an invite", "Invite-only", ">Host it yourself</a>", "data-signup", "<!-- SIGN-UP"]) assert.ok(!open.includes(gone), gone);
  assert.match(open, /<a href="\/signup"[^>]*>Start free<\/a>/);
  assert.ok(open.includes("Free to start. No card needed."));
});

test("landing: real app and MCP addresses, no placeholder domains", () => {
  const html = landingHtml(readEnv({ APP_URL: "https://boards.test", SOURCE_URL: "https://git.test/kb" }), null);
  assert.ok(!html.includes(".example"), "a placeholder .example domain is left");
  assert.match(html, /<span>boards\.test \/ Payments v2<\/span>/);
  assert.match(html, />https:\/\/boards\.test\/mcp<\/code>/);
  assert.ok(!html.includes("/mcp/your-team"));
});

test("landing: CONTACT_EMAIL fills Book a demo and Contact; unset removes them", () => {
  let html = landingHtml(readEnv({ APP_URL, CONTACT_EMAIL: "team@kumiban.test" }), null);
  assert.match(html, /<a href="mailto:team@kumiban\.test\?subject=Kumiban%20demo"[^>]*>Book a demo<\/a>/);
  assert.match(html, /<a href="mailto:team@kumiban\.test"[^>]*>Contact<\/a>/);
  html = landingHtml(readEnv({ APP_URL, ALLOW_SIGNUP: "true" }), null);
  assert.ok(!html.includes("mailto:") && !html.includes("Book a demo") && !html.includes(">Contact<"));
  assert.match(html, /href="\/signup"[^>]*>Start free<\/a>\n<a href="https:\/\/github\.com\/[^"]*"[^>]*>See the code on GitHub<\/a>\n<\/div>/); // the final call to action keeps Start free; the stand-in shows
  html = landingHtml(readEnv({ APP_URL, CONTACT_EMAIL: 'x"><script>@a.b' }), null); // not an address: ignored
  assert.ok(!html.includes("mailto:") && !html.includes("<script>@"));
});

test("landing footer: Docs, MCP server, REST API and Security go to the repository when SOURCE_URL is set", () => {
  let html = landingHtml(readEnv({ APP_URL, SOURCE_URL: "https://git.test/kb/" }), null);
  assert.match(html, /<a href="https:\/\/git\.test\/kb\/blob\/main\/docs\/README\.md"[^>]*>Docs<\/a>/);
  assert.match(html, /<a href="https:\/\/git\.test\/kb\/blob\/main\/docs\/connect-your-agent\.md"[^>]*>MCP server<\/a>/);
  assert.match(html, /<a href="https:\/\/git\.test\/kb\/blob\/main\/docs\/connect-your-agent\.md#[^"]*"[^>]*>REST API<\/a>/);
  assert.match(html, /<a href="https:\/\/git\.test\/kb\/blob\/main\/SECURITY\.md"[^>]*>Security<\/a>/);
  html = landingHtml(readEnv({ APP_URL }), null);
  assert.match(html, /<a href="#how"[^>]*>Docs<\/a>/);
  assert.match(html, /<a href="#faq"[^>]*>Security<\/a>/);
});

test("MAINTENANCE=1: pages answer 503 with the app (which shows the maintenance page), the API 503 + Retry-After", async () => {
  const h = await make({ MAINTENANCE: "1" });
  const r = await h.app.request("/app");
  assert.deepEqual([r.status, r.headers.get("retry-after")], [503, "600"]);
  const api = await h.app.request("/api/config");
  assert.deepEqual([api.status, (await api.json()).error.code], [503, "maintenance"]);
  // agents too, on both REST addresses (/api/v1 and its /v1 alias), before any token check
  for (const p of ["/api/v1/me", "/v1/me"]) {
    const a = await h.app.request(p, { headers: { authorization: "Bearer nope" } });
    assert.deepEqual([a.status, a.headers.get("retry-after"), (await a.json()).error.code], [503, "600", "maintenance"], p);
  }
  await h.close();
});

test("Content-Security-Policy: strict on every HTML page, inline scripts allowed only by hash; none on JSON", async () => {
  const h = await make();
  await setUp(h);
  const directive = (csp: string, name: string) => csp.split(";").map((x) => x.trim()).find((x) => x.startsWith(`${name} `)) ?? "";
  const sha = (js: string) => `'sha256-${crypto.createHash("sha256").update(js, "utf8").digest("base64")}'`;
  for (const p of ["/", "/app", "/signin", "/offline", "/no/such/page"]) {
    const r = await h.app.request(p);
    const csp = r.headers.get("content-security-policy") ?? "";
    for (const d of ["default-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'", "connect-src 'self'", "font-src 'self' data:"]) assert.ok(csp.includes(d), `${p}: ${d}`);
    const script = directive(csp, "script-src");
    assert.match(script, /^script-src 'self'/, p);
    assert.ok(!script.includes("unsafe-inline") && !script.includes("unsafe-eval"), p);
    // every inline script that runs is allowed by its exact hash; JSON-LD and the app's boot block are data and need none
    const html = await r.text();
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)].filter((m) => !/application\/(ld\+)?json/.test(m[1] ?? ""));
    for (const m of inline) assert.ok(script.includes(sha(m[2] ?? "")), `${p}: inline script hash`);
    assert.equal(script.split(" ").length - 2, inline.length, p); // "script-src", "'self'", then one hash each
  }
  const lr = await h.app.request("/"), landing = await lr.text();
  assert.ok(landing.includes("application/ld+json"));
  // billing off (the default here): the Monthly/Yearly pricing toggle and its script are removed, so no inline script runs
  assert.equal(directive(lr.headers.get("content-security-policy") ?? "", "script-src"), "script-src 'self'");
  assert.match(directive((await h.app.request("/offline")).headers.get("content-security-policy") ?? "", "script-src"), /'sha256-/); // Try again
  // the API answers JSON without a page policy; file downloads keep their sandboxed one (tested with attachments)
  assert.equal((await h.app.request("/api/config")).headers.get("content-security-policy"), null);
  await h.close();
});

test("CSP: signed S3 links' origin is allowed for images and uploads; local storage needs none", () => {
  const s3 = (over: Partial<Parameters<typeof storageOrigins>[0]["s3"]>) => ({ driver: "s3" as const, dir: "", s3: { endpoint: "", bucket: "kb", region: "eu-west-1", accessKeyId: "", secretAccessKey: "", forcePathStyle: true, ...over } });
  assert.deepEqual(storageOrigins({ ...s3({}), driver: "local" }), []);
  assert.deepEqual(storageOrigins(s3({ endpoint: "https://proj.storage.example/storage/v1/s3" })), ["https://proj.storage.example"]);
  assert.deepEqual(storageOrigins(s3({ endpoint: "http://minio:9000", publicEndpoint: "http://localhost:9000" })), ["http://localhost:9000"]);
  assert.deepEqual(storageOrigins(s3({ endpoint: "https://files.example", forcePathStyle: false })), ["https://kb.files.example"]);
  assert.deepEqual(storageOrigins(s3({ forcePathStyle: false })), ["https://kb.s3.eu-west-1.amazonaws.com", "https://kb.s3.amazonaws.com"]);
  const csp = cspHeader("<p>hi</p>", ["https://proj.storage.example"]);
  assert.match(csp, /img-src 'self' data: blob: https:\/\/proj\.storage\.example/);
  assert.match(csp, /connect-src 'self' https:\/\/proj\.storage\.example/);
  assert.match(csp, /script-src 'self';/);
});

test("Google sign-in: off by default; state + PKCE; links by verified email; new accounts need open sign-up or an invite", async () => {
  const off = await make();
  assert.equal((await off.app.request("/api/auth/google/start")).status, 404);
  await off.close();

  let profile: GoogleProfile = { sub: "g-1", email: "ana@example.test", emailVerified: true, name: "Ana Ruiz" };
  const g = fakeGoogle(() => profile);
  const h = await make({}, g);
  const s = await setUp(h);
  assert.equal((await browser(h).get("/api/config")).json.google, true);

  const flow = async (next = "", state?: string, code = "good") => {
    const b = browser(h);
    const start = await h.app.request(`/api/auth/google/start${next ? `?next=${encodeURIComponent(next)}` : ""}`);
    assert.equal(start.status, 302);
    assert.match(start.headers.get("location") ?? "", /^https:\/\/google\.test\/auth\?state=.+&cc=[A-Za-z0-9_-]{43}&r=http%3A%2F%2Fkumiban\.test%2Fapi%2Fauth%2Fgoogle%2Fcallback/);
    const oauth = (start.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const r = await h.app.request(`/api/auth/google/callback?code=${code}&state=${state ?? g.lastState}`, { headers: { cookie: oauth } });
    const set = r.headers.getSetCookie().find((x) => x.startsWith("kumiban_session="));
    if (set) b.cookie = set.split(";")[0] ?? "";
    return { r, b, location: r.headers.get("location") };
  };

  // wrong state or a failed exchange → back to sign in
  assert.equal((await flow("", "forged")).location, "/signin?error=google_failed");
  assert.equal((await flow("", undefined, "bad")).location, "/signin?error=google_failed");
  // existing account, matched by verified email, gets linked; next is kept (only same-site paths)
  let f = await flow("/app/agents");
  assert.equal(f.location, "/app/agents");
  assert.equal((await f.b.get("/api/me")).json.user.email, "ana@example.test");
  profile = { ...profile, email: "renamed@example.test" }; // linked by sub from now on
  f = await flow("//evil.example");
  assert.equal(f.location, "/app");
  assert.equal((await f.b.get("/api/me")).json.user.email, "ana@example.test");
  // unverified Google email → refused
  profile = { sub: "g-2", email: "x@example.test", emailVerified: false, name: "X" };
  assert.equal((await flow()).location, "/signin?error=google_unverified");
  // new account on an invite-only server: refused without an invite, allowed with one (and verified)
  profile = { sub: "g-3", email: "sam@example.test", emailVerified: true, name: "Sam Lee" };
  assert.equal((await flow()).location, "/signin?error=signup_closed");
  await s.b.post(`/api/workspaces/${s.workspaceId}/invitations`, { email: "sam@example.test", role: "member" });
  const token = linkToken(h as never, "sam@example.test", "invite");
  f = await flow(`/invite/${token}`);
  assert.equal(f.location, `/invite/${token}`);
  const me = (await f.b.get("/api/me")).json;
  assert.deepEqual([me.user.name, me.user.verified, me.user.hasPassword], ["Sam Lee", true, false]);
  assert.equal((await f.b.post(`/api/invitations/${token}/accept`, {})).status, 200);
  assert.ok(!h.mailer.sent.some((m) => m.to === "sam@example.test" && m.subject === "Welcome to Kumiban"), "joined through an invite: no welcome (design/emails README)");
  // an unverified account pre-registered with someone's address: linking via Google drops its password and sessions
  const pre = browser(h, "198.51.100.9");
  const { users } = await import("../src/server/db/schema.ts");
  const { hashPassword } = await import("../src/server/auth/password.ts");
  await h.db.insert(users).values({ email: "kim@example.test", name: "Squatter", initials: "S", avatarColor: "#3343B8", passwordHash: await hashPassword("squatter passphrase") });
  assert.equal((await pre.post("/api/auth/signin", { email: "kim@example.test", password: "squatter passphrase" })).status, 200);
  profile = { sub: "g-4", email: "kim@example.test", emailVerified: true, name: "Kim" };
  f = await flow();
  assert.equal(f.location, "/app");
  assert.equal((await pre.get("/api/me")).status, 401);
  assert.equal((await browser(h).post("/api/auth/signin", { email: "kim@example.test", password: "squatter passphrase" })).status, 401);
  assert.deepEqual([(await f.b.get("/api/me")).json.user.verified, (await f.b.get("/api/me")).json.user.hasPassword], [true, false]);
  await h.close();
});

test("safeNext keeps only same-site paths", () => {
  assert.equal(safeNext("/app/x?y=1"), "/app/x?y=1");
  for (const bad of ["//evil.example", "https://evil.example", "/\\evil", "/api/me", "", null, undefined, "javascript:alert(1)"]) assert.equal(safeNext(bad), null, String(bad));
});

// the app's page carries GET /api/config and GET /api/me for this session, so the first paint needs neither round trip
const bootOf = (html: string) => {
  const m = /<script type="application\/json" id="boot">([\s\S]*?)<\/script>/.exec(html);
  return m ? JSON.parse(m[1] ?? "") : undefined;
};

test("boot block: /app embeds what /api/config and /api/me answer for the session; signed out, me is null", async () => {
  const h = await make();
  const s = await setUp(h);
  // signed in: the same JSON as the two API calls
  let r = await h.app.request("/app", { headers: { cookie: s.b.cookie } });
  let html = await r.text();
  const boot = bootOf(html);
  assert.deepEqual(boot.config, (await s.b.get("/api/config")).json);
  assert.deepEqual(boot.me, (await s.b.get("/api/me")).json);
  assert.equal(boot.me.workspaces[0].id, s.workspaceId);
  assert.ok(html.indexOf('id="boot"') < html.indexOf('<div id="root">'), "before the app's root");
  // the app's reader accepts it
  assert.deepEqual(validBoot(boot), boot);
  // signed out (no cookie, or a stale one): the signed-out shape, me null, as after a 401 from /api/me
  for (const headers of [{}, { cookie: "kumiban_session=not-a-session" }] as Record<string, string>[]) {
    r = await h.app.request("/signin", { headers });
    html = await r.text();
    assert.deepEqual(bootOf(html), { config: (await browser(h).get("/api/config")).json, me: null });
  }
  // every SPA page and the 404 carry it; the maintenance page does not (the app fetches and shows "Down for maintenance")
  for (const p of ["/app/decisions", "/welcome", "/no/such/page"]) assert.ok(bootOf(await (await h.app.request(p, { headers: { cookie: s.b.cookie } })).text()), p);
  await h.close();
  const down = await make({ MAINTENANCE: "1" });
  assert.equal(bootOf(await (await down.app.request("/app")).text()), undefined);
  await down.close();
});

test("boot block: personal, so never cached; CSP unchanged (a JSON data block never runs)", async () => {
  const h = await make();
  const s = await setUp(h);
  const r = await h.app.request("/app", { headers: { cookie: s.b.cookie } });
  const cc = r.headers.get("cache-control") ?? "";
  assert.match(cc, /\bno-store\b/);
  assert.match(cc, /\bprivate\b/);
  assert.ok(!/\b(public|max-age|s-maxage)\b/.test(cc), cc);
  assert.match(r.headers.get("vary") ?? "", /cookie/i);
  // script-src is exactly 'self': the boot block adds no hash and needs no 'unsafe-inline'
  const csp = r.headers.get("content-security-policy") ?? "";
  assert.equal(csp.split(";").map((x) => x.trim()).find((x) => x.startsWith("script-src ")), "script-src 'self'");
  assert.match(await r.text(), /<script type="application\/json" id="boot">/);
  await h.close();
});

test("boot block: no value can close the script tag", async () => {
  const evil = "</script><script>alert(1)</script><!--";
  const block = bootBlock({ config: { sourceUrl: evil }, me: null });
  const inner = block.slice(block.indexOf(">") + 1, block.lastIndexOf("</script>"));
  assert.ok(!inner.includes("<"), inner);
  assert.equal(JSON.parse(inner).config.sourceUrl, evil);
  // and end to end: a name with markup in it
  const h = await make();
  const s = await setUp(h);
  assert.equal((await s.b.patch("/api/me", { name: "Ana </script><b>x" })).status, 200);
  const html = await (await h.app.request("/app", { headers: { cookie: s.b.cookie } })).text();
  assert.equal(html.match(/<\/script>/g)?.length, 1); // only the boot block's own closing tag
  assert.equal(bootOf(html).me.user.name, "Ana </script><b>x");
  await h.close();
});

test("boot block reader: read once, invalid or missing falls back to fetching (null)", () => {
  const doc = (text: string | null) => ({ getElementById: (id: string) => (id === "boot" && text !== null ? { textContent: text } as unknown as HTMLElement : null) });
  assert.equal(validBoot(null), null);
  assert.equal(validBoot({ config: {}, me: null }), null);
  assert.equal(validBoot({ config: { setupNeeded: false, allowSignup: true }, me: { user: {} } }), null);
  assert.deepEqual(validBoot({ config: { setupNeeded: false, allowSignup: true }, me: null }), { config: { setupNeeded: false, allowSignup: true }, me: null });
  // takeBoot is one-shot for the page: the first call reads, every later one is null (later refreshes of me fetch)
  const good = JSON.stringify({ config: { setupNeeded: false, allowSignup: true, google: false, billing: false, sourceUrl: "x" }, me: null });
  assert.deepEqual(takeBoot(doc(good)), JSON.parse(good));
  assert.equal(takeBoot(doc(good)), null);
});

test("boot block: counts against the per-IP API budget; over it, the page comes without (not an error), static files stay unlimited", async () => {
  const h = await make({ RATE_LIMIT_API_PER_MIN: "3", TRUSTED_CLIENT_IP_HEADER: "CF-Connecting-IP" });
  const s = await setUp(h); // the setup call spends one from the setup browser's address, not these
  const page = (ip: string) => h.app.request("/app", { headers: { cookie: s.b.cookie, "cf-connecting-ip": ip } });
  for (let i = 0; i < 3; i++) {
    const r = await page("198.51.100.7");
    assert.equal(r.status, 200);
    assert.ok(bootOf(await r.text()), `load ${i + 1} has the block`);
  }
  // the fourth load in the minute: the same page, 200, no block (the app then fetches and gets the API's 429)
  let r = await page("198.51.100.7");
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.equal(bootOf(html), undefined);
  assert.match(html, /<div id="root"><\/div>/);
  assert.match(r.headers.get("cache-control") ?? "", /no-store/);
  // the same budget as the API: that address's API calls are limited too
  const api = await h.app.request("/api/config", { headers: { "cf-connecting-ip": "198.51.100.7" } });
  assert.equal(api.status, 429);
  // keyed by the trusted client-address header: another visitor behind the same proxy still gets it
  assert.ok(bootOf(await (await page("198.51.100.8")).text()));
  // the landing page, root files and assets are never limited
  for (const p of ["/", "/robots.txt", "/assets/app-abc.js"]) {
    r = await h.app.request(p, { headers: { "cf-connecting-ip": "198.51.100.7" } });
    assert.equal(r.status, 200, p);
  }
  // signed-in visitors at / are redirected, not limited
  r = await h.app.request("/", { headers: { cookie: s.b.cookie, "cf-connecting-ip": "198.51.100.7" } });
  assert.equal(r.status, 302);
  await h.close();
});

// Cloudflare Web Analytics: opt-in (CLOUDFLARE_ANALYTICS_TOKEN), on the public landing page only
const BEACON = "https://static.cloudflareinsights.com/beacon.min.js";
const scriptSrc = (r: Response) => (r.headers.get("content-security-policy") ?? "").split(";").map((x) => x.trim()).find((x) => x.startsWith("script-src ")) ?? "";
const connectSrc = (r: Response) => (r.headers.get("content-security-policy") ?? "").split(";").map((x) => x.trim()).find((x) => x.startsWith("connect-src ")) ?? "";
// every HTML page the server sends: the public landing page, then the app shell (and its sign-in, legal and system pages)
const ANALYTICS_PAGES = ["/", "/app", "/app/decisions", "/signin", "/signup", "/reset", "/verify", "/forgot", "/privacy", "/terms", "/setup", "/offline", "/no/such/page"];

test("analytics unset (the default): no beacon and the usual policy on every page", async () => {
  assert.equal(readEnv({ APP_URL }).cfAnalyticsToken, "");
  const h = await make();
  const s = await setUp(h);
  for (const p of ANALYTICS_PAGES) {
    const r = await h.app.request(p, { headers: p === "/" ? {} : { cookie: s.b.cookie } });
    const html = await r.text();
    assert.ok(!html.includes("cloudflareinsights"), p);
    assert.ok(!(r.headers.get("content-security-policy") ?? "").includes("cloudflareinsights"), p);
    assert.equal(connectSrc(r), "connect-src 'self'", p);
  }
  await h.close();
});

test("analytics set: the beacon and its CSP sources on the public landing page only; never /app or the app's pages", async () => {
  const h = await make({ CLOUDFLARE_ANALYTICS_TOKEN: "testsitetoken" });
  const s = await setUp(h);
  const r = await h.app.request("/");
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.ok(html.includes(`<script defer src="${BEACON}" data-cf-beacon='{"token":"testsitetoken"}'></script>`), "the standard tag");
  assert.ok(html.indexOf(BEACON) < html.indexOf("</head>"));
  assert.equal(scriptSrc(r), "script-src 'self' https://static.cloudflareinsights.com");
  assert.equal(connectSrc(r), "connect-src 'self' https://cloudflareinsights.com");
  for (const d of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'"]) assert.ok((r.headers.get("content-security-policy") ?? "").includes(d), d);
  // the app shell (signed in or not), its sign-in and system pages, the API and OAuth errors: no tag, policy unchanged
  for (const p of ANALYTICS_PAGES.slice(1)) {
    for (const headers of [{ cookie: s.b.cookie }, {}] as Record<string, string>[]) {
      const x = await h.app.request(p, { headers });
      const body = await x.text();
      assert.ok(!body.includes("cloudflareinsights"), p);
      assert.ok(!(x.headers.get("content-security-policy") ?? "").includes("cloudflareinsights"), p);
    }
  }
  const app = await h.app.request("/app", { headers: { cookie: s.b.cookie } });
  assert.equal(scriptSrc(app), "script-src 'self'");
  assert.equal(connectSrc(app), "connect-src 'self'");
  const api = await h.app.request("/api/config");
  assert.ok(!(await api.text()).includes("cloudflareinsights"));
  assert.equal(api.headers.get("content-security-policy"), null);
  const oauth = await h.app.request("/authorize?client_id=nope"); // the OAuth error page
  assert.equal(oauth.status, 400);
  assert.ok(!(await oauth.text()).includes("cloudflareinsights"));
  assert.ok(!(oauth.headers.get("content-security-policy") ?? "").includes("cloudflareinsights"));
  await h.close();
});

test("analytics token: only a plain token is used, and it can't break out of the attribute", () => {
  assert.equal(readEnv({ APP_URL, CLOUDFLARE_ANALYTICS_TOKEN: `x'><script>alert(1)</script>` }).cfAnalyticsToken, "");
  assert.equal(readEnv({ APP_URL, CLOUDFLARE_ANALYTICS_TOKEN: " abc_DEF-123 " }).cfAnalyticsToken, "abc_DEF-123");
  // the helper JSON-encodes, then escapes for the single-quoted attribute, whatever it gets (even past the env check)
  assert.equal(cfBeacon(`a'b<c>&"`), `<script defer src="${BEACON}" data-cf-beacon='{"token":"a&#39;b&lt;c&gt;&amp;\\""}'></script>`);
  assert.equal(cfBeacon(""), "");
  // the landing page builder: off without a token
  assert.ok(!landingHtml(readEnv({ APP_URL }), null).includes("cloudflareinsights"));
  assert.ok(landingHtml(readEnv({ APP_URL, CLOUDFLARE_ANALYTICS_TOKEN: "tok123" }), null).includes(`data-cf-beacon='{"token":"tok123"}'`));
});

test("a built app without its .vite/manifest.json fails startup instead of serving without fonts; an unbuilt one still starts", async () => {
  const { db, close } = await memory();
  const env = readEnv({ APP_URL });
  const storage = signedStorage("memory", memoryBlobs(), Buffer.alloc(32, 7));
  const broken = fs.mkdtempSync(path.join(os.tmpdir(), "kb-web-"));
  fs.writeFileSync(path.join(broken, "index.html"), "<!doctype html>");
  const deps = { db, env, mailer: new MemoryMailer(), limiter: new MemoryRateLimiter(), storage, now: () => new Date() };
  assert.throws(() => createApp({ ...deps, webDir: broken }), /manifest\.json/);
  assert.doesNotThrow(() => createApp({ ...deps, webDir: fs.mkdtempSync(path.join(os.tmpdir(), "kb-web-")) }));
  await close();
});

test("assets are served from memory after the first read; a missing one stays a 404 and is not remembered", async () => {
  const h = await make();
  fs.writeFileSync(path.join(webDir, "assets/late-1.js"), "1");
  assert.equal(await (await h.app.request("/assets/late-1.js")).text(), "1");
  fs.writeFileSync(path.join(webDir, "assets/late-1.js"), "2"); // hashed names never change content; the cached copy is served
  assert.equal(await (await h.app.request("/assets/late-1.js")).text(), "1");
  assert.equal((await h.app.request("/assets/late-2.js")).status, 404);
  fs.writeFileSync(path.join(webDir, "assets/late-2.js"), "x");
  assert.equal((await h.app.request("/assets/late-2.js")).status, 200);
  await h.close();
});
