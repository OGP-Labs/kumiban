// SPDX-License-Identifier: FSL-1.1-MIT
// Pages: the landing page at / (signed-out visitors), its static files at the site root, and the built
// web app (dist/web) for /app and the auth pages, with a 404 for anything else (SPEC "Search and sharing", "System pages").
import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import type { AppEnv, Deps } from "./http.ts";
import { cookieName, ip } from "./http.ts";
import { readSession } from "./auth/session.ts";
import { users } from "./db/schema.ts";
import { SERVICE_WORKER, offlineHtml } from "./offline.ts";
import { meFor, publicConfig } from "./routes/auth.ts";
import { CF_BEACON_SCRIPT, TURNSTILE_ORIGIN, cspHeader } from "./csp.ts";
import { inviteRequestsOn } from "./env.ts";
import { storageOrigins } from "./storage.ts";
import { log, safeError } from "./observe.ts";

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), "../..");
const LANDING = path.join(ROOT, "design/landing-page");
// SPA routes; everything else that isn't a file is a 404 (still rendered by the SPA)
const SPA = /^\/(app(\/.*)?|w\/[^/]+(\/.*)?|signin|signup|check-email|verify|forgot|reset|invite\/[A-Za-z0-9_-]+|setup|welcome|privacy|terms|authorize|integrations\/slack)\/?$/; // 1.13.0: Kumiban for Slack
// /privacy and /terms are public and indexable: the app shell's noindex meta tag is taken out for them (SPEC "Search and sharing")
const LEGAL = /^\/(privacy|terms)\/?$/;
const ROOT_FILES: Record<string, string> = {
  "favicon.ico": "image/x-icon", "favicon.svg": "image/svg+xml", "apple-touch-icon.png": "image/png", "og-image.png": "image/png",
  "product-board.webp": "image/webp", "robots.txt": "text/plain; charset=utf-8", "sitemap.xml": "application/xml; charset=utf-8",
  "site.webmanifest": "application/manifest+json", "icons/icon-192.png": "image/png", "icons/icon-512.png": "image/png", "icons/icon-maskable-512.png": "image/png",
};
const TYPES: Record<string, string> = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".json": "application/json" };

const attr = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string);
const read = (f: string) => { try { return fs.readFileSync(f); } catch { return null; } }; // startup only
// per request: read without blocking the event loop, once per file (built assets are hashed and the landing folder ships
// with the server, so neither changes while it runs). Only files that exist are kept, so made-up paths can't grow it;
// a missing one is a 404.
const files = new Map<string, Promise<Buffer>>();
const readCached = async (f: string): Promise<Buffer | null> => {
  let p = files.get(f);
  if (!p) { p = fs.promises.readFile(f); files.set(f, p); }
  try { return await p; } catch { files.delete(f); return null; }
};

// What GET /api/config and GET /api/me would answer for this request, as a JSON data block the app reads instead of
// fetching both before its first paint (src/web/integration/app.tsx). type="application/json" never runs, so the page's
// script-src 'self' is unchanged (src/server/csp.ts hashes only scripts that run). "<" is escaped so no value can
// close the tag. Signed out: me is null, as the app has it after a 401 from /api/me.
export function bootBlock(data: { config: unknown; me: unknown }) {
  return `<script type="application/json" id="boot">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

// Pricing. The design has two sections: #pricing (Free and Pro, with the Monthly/Yearly toggle and its
// script) and #pricing-free ("Kumiban is free", hidden). Billing off: #pricing and the toggle's script come out and
// #pricing-free shows with the id "pricing", so the nav and footer links still work. Billing on: #pricing-free comes out.
const section = (id: string) => new RegExp(`<section id="${id}"[\\s\\S]*?</section>\\n?\\n?`);
export function pricing(page: string, billing: boolean) {
  const html = page.replace(/<!-- PRICING[^\n]*-->\n/g, ""); // the design's notes on the two sections
  if (billing) return html.replace(section("pricing-free"), "");
  return html
    .replace(section("pricing"), "")
    .replace(/<script>\n?\(function\(\)\{var m=document\.getElementById\('bill-m'\)[\s\S]*?<\/script>\n?/, "")
    .replace(/<section id="pricing-free" hidden data-billing="off"/, '<section id="pricing"')
    .replace('"description":"Free for small teams"', '"description":"Free"');
}

// Sign-up (1.17.0, the design's SIGN-UP note): every "Start free", "Get Pro" and "No card needed" carries data-signup-open,
// and each has an invite-only stand-in in a hidden data-signup-invite span right after it. ALLOW_SIGNUP on: the stand-ins
// go. Off: the open elements go and the stand-ins show. Runs before contactLinks, which then handles the stand-ins'
// "Request an invite" mailto links like any other.
const SIGNUP_NOTE = /<!-- SIGN-UP[\s\S]*?-->\n?/g;
const INVITE = /<span hidden data-signup-invite style="display: contents">[\s\S]*?<\/span>\n?/g;
const OPEN_A = /<a [^>]*\bdata-signup-open\b[^>]*>[^<]*<\/a>\n?/g;
const OPEN_P = /<p data-signup-open\b[^>]*>[\s\S]*?<\/p>\n?/g;
export function signupLinks(html: string, allow: boolean) {
  const page = html.replace(SIGNUP_NOTE, "");
  if (allow) return page.replace(INVITE, "").replaceAll(" data-signup-open", "");
  return page.replace(OPEN_A, "").replace(OPEN_P, "").replaceAll('<span hidden data-signup-invite style="display: contents">', '<span style="display: contents">');
}

// Contact: with CONTACT_EMAIL, "Book a demo" and the footer's "Contact" mail that address and the
// data-no-contact stand-ins go; without it, the mailto links go and the stand-ins show ("See the code on GitHub",
// "Questions on GitHub"). No mailto: and no placeholder address is left either way.
const MAIL = /<a href="mailto:[^"?]*@kumiban\.example(\?[^"]*)?"([^>]*)>([^<]*)<\/a>\n?/g;
const STAND_IN = /<a ([^>]*?)\s*\bhidden data-no-contact\b([^>]*)>([^<]*)<\/a>(\n?)/g;
export function contactLinks(html: string, email: string) {
  if (email) return html
    .replace(MAIL, (m, q: string | undefined, rest: string, label: string) => `<a href="mailto:${attr(email)}${q ?? ""}"${rest}>${label}</a>${m.endsWith("\n") ? "\n" : ""}`)
    .replace(STAND_IN, "");
  return html.replace(MAIL, "").replace(STAND_IN, (_m, a: string, b: string, label: string, nl: string) => `<a ${a}${b}>${label}</a>${nl}`);
}

// Request an invite (1.18.0): with the form on (inviteRequestsOn: invite-only, both Turnstile keys, CONTACT_EMAIL), every
// "Request an invite" link points at #request-invite instead of the mail link, and the server adds that section (an email
// field, Cloudflare's Turnstile widget and a submit button, made of the page's own inline styles) before the footer, the
// Turnstile script in <head> and the form's script before </body>. The design file is not edited; with the form off
// nothing changes and contactLinks handles the mail links as before. Runs after signupLinks, before contactLinks.
const INVITE_MAIL = /href="mailto:[^"?]*@kumiban\.example\?subject=Kumiban%20invite"/g;
const INVITE_SCRIPT = `(function(){var f=document.getElementById('invite-form'),s=document.getElementById('invite-status');if(!f)return;
var M={sent:'Thanks. We have your request and will reply by email.',check:'The check didn\u2019t pass. Try again.',busy:'Too many tries. Wait a while and try again.',error:'Something went wrong. Try again in a minute.'};
function again(b,t){s.textContent=t;b.disabled=false;if(window.turnstile)window.turnstile.reset();}
f.addEventListener('submit',function(e){e.preventDefault();var b=f.querySelector('button'),i=f.querySelector('input[type=email]'),d=new FormData(f),email=String(d.get('email')||'').trim(),t=String(d.get('cf-turnstile-response')||'');
if(!email||!i.checkValidity()){s.textContent='Enter a valid email address.';i.focus();return}
if(!t){s.textContent='Complete the check first.';return}
b.disabled=true;s.textContent='';
fetch('/api/invite-requests',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:email,turnstileToken:t})}).then(function(r){return r.json().catch(function(){return null}).then(function(j){
if(r.ok){f.hidden=true;s.textContent=M.sent;return}
var x=j&&j.error||{};again(b,r.status===429?M.busy:x.code==='check_failed'?M.check:x.code==='invalid'&&x.field==='email'?'Enter a valid email address.':M.error);});}).catch(function(){again(b,M.error)});});})();`;
export function inviteRequestForm(html: string, siteKey: string) {
  const section = `<!-- REQUEST AN INVITE: added by the server (src/server/web.ts inviteRequestForm), not part of the design file -->
<section id="request-invite" style="max-width: 760px; margin: 0 auto; padding: 120px 24px 0; text-align: center">
<h2 style="margin: 0; font-size: clamp(30px, 3.6vw, 42px); line-height: 1.1; letter-spacing: -.03em; font-weight: 800">Request an invite</h2>
<p style="margin: 18px auto 0; max-width: 500px; font-size: 17px; line-height: 1.6; color: #4A4D55">Kumiban is invite-only for now. Leave your email and we’ll reply.</p>
<form id="invite-form" novalidate style="display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; margin-top: 30px">
<input name="email" type="email" autocomplete="email" required aria-label="Email" placeholder="Email" style="flex: 1 1 240px; max-width: 360px; box-sizing: border-box; font: inherit; font-size: 15px; padding: 12px 16px; border: 1px solid #DAD8D2; border-radius: 10px; background: #FFFFFF; color: #1F2124">
<button type="submit" style="border: 0; font: inherit; cursor: pointer; background: #D93A3F; color: #FFFFFF; font-weight: 600; font-size: 15px; padding: 14px 22px; border-radius: 10px">Request an invite</button>
<div class="cf-turnstile" data-sitekey="${attr(siteKey)}" style="flex-basis: 100%; display: flex; justify-content: center"></div>
</form>
<p id="invite-status" role="status" aria-live="polite" style="margin: 14px 0 0; font-size: 13px; color: #686C75"></p>
</section>

`;
  return html
    .replace(INVITE_MAIL, 'href="#request-invite"')
    .replace("<!-- FOOTER -->", () => `${section}<!-- FOOTER -->`)
    .replace("</head>", () => `<script src="${TURNSTILE_ORIGIN}/turnstile/v0/api.js" async defer></script>\n</head>`)
    .replace(/<\/body>(?![\s\S]*<\/body>)/, () => `<script>\n${INVITE_SCRIPT}\n</script>\n</body>`);
}

// Cloudflare Web Analytics' standard tag, for public pages only (CLOUDFLARE_ANALYTICS_TOKEN; empty = none). The token is
// JSON-encoded, then escaped for the single-quoted attribute.
export function cfBeacon(token: string) {
  if (!token) return "";
  const json = JSON.stringify({ token }).replace(/[&<>']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;" })[ch] as string);
  return `<script defer src="${CF_BEACON_SCRIPT}/beacon.min.js" data-cf-beacon='${json}'></script>`;
}

// the landing page as designed, with APP_URL/SOURCE_URL filled in, self-hosted fonts, real /privacy and /terms links, the
// real app and MCP addresses in the mock-ups, CONTACT_EMAIL (or no contact links), sign-up links that match ALLOW_SIGNUP and
// pricing that matches BILLING_ENABLED
export function landingHtml(env: Deps["env"], fontsCss: string | null) {
  const html = fs.readFileSync(path.join(LANDING, "index.html"), "utf8");
  const fonts = fontsCss ? `<link rel="stylesheet" href="/${attr(fontsCss)}">` : "";
  const host = (() => { try { return new URL(env.appUrl).host; } catch { return env.appUrl; } })();
  // footer Developers / Security links: the repository's docs when SOURCE_URL is set, otherwise the design's on-page anchors
  const repo = env.sourceUrlSet ? env.sourceUrl.replace(/\/+$/, "") : null;
  const docs: Record<string, string> = {
    Docs: "/blob/main/docs/README.md", "MCP server": "/blob/main/docs/connect-your-agent.md",
    "REST API": "/blob/main/docs/connect-your-agent.md#your-own-agent-scripts-ci-n8n-zapier-rest-api",
  };
  const footer = (s: string) => !repo ? s : s
    .replace(/<a href="#how"([^>]*)>(Docs|MCP server|REST API)<\/a>/g, (_m, rest: string, label: string) => `<a href="${attr(repo + (docs[label] ?? ""))}"${rest}>${label}</a>`)
    .replace(/<a href="#faq"([^>]*)>Security<\/a>/, (_m, rest: string) => `<a href="${attr(`${repo}/blob/main/SECURITY.md`)}"${rest}>Security</a>`);
  const signup = signupLinks(pricing(html, env.billingEnabled), env.allowSignup);
  const page = footer(contactLinks(inviteRequestsOn(env) ? inviteRequestForm(signup, env.turnstileSiteKey) : signup, env.contactEmail));
  const beacon = cfBeacon(env.cfAnalyticsToken);
  return (beacon ? page.replace("</head>", () => `${beacon}\n</head>`) : page)
    .replace(/<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com">\n?/, "")
    .replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>/, fonts)
    .split("https://github.com/OGP-Labs/kumiban").join(attr(env.sourceUrl.replace(/\/+$/, "")))
    .split("app.kumiban.example").join(attr(host))
    .split("kumiban.example/mcp/your-team").join(attr(`${env.appUrl}/mcp`)) // SPEC §6.0: one address, /mcp
    .split("%APP_URL%").join(attr(env.appUrl))
    .split('href="#privacy"').join('href="/privacy"').split('href="#terms"').join('href="/terms"');
}

export function web(deps: Deps) {
  const app = new Hono<AppEnv>();
  const dir = deps.webDir;
  // a built app without its manifest is a broken build: fail startup rather than serve without the self-hosted fonts
  const manifest = dir && fs.existsSync(path.join(dir, "index.html")) ? JSON.parse(fs.readFileSync(path.join(dir, ".vite/manifest.json"), "utf8")) as Record<string, { file: string }> : {};
  const fontsFile = manifest["ui/styles/fonts.css"]?.file ?? null; // the build input src/web/ui/styles/fonts.css (vite.config.ts)
  const landing = landingHtml(deps.env, fontsFile);
  // the landing page is the one public page: with analytics on, its policy also allows the beacon, and with the invite
  // request form on, Turnstile's script and frame (src/server/csp.ts)
  const turnstile = inviteRequestsOn(deps.env);
  const landingCsp = deps.env.cfAnalyticsToken || turnstile ? cspHeader(landing, storageOrigins(deps.env.storage), { analytics: !!deps.env.cfAnalyticsToken, turnstile }) : null;
  const index = dir ? read(path.join(dir, "index.html"))?.toString("utf8") ?? null : null;

  // the app's page, with the boot block for this session (not while down for maintenance: the app fetches and shows that).
  // Static files, assets and the landing page are not rate limited.
  const spa = async (c: Context<AppEnv>, status: 200 | 404 | 503, indexable = false) => {
    let body = index ?? "<!doctype html><title>Kumiban</title><p>The web app isn't built. Run <code>npm run build:web</code>, or use <code>npm run dev:web</code>.</p>";
    // the boot block costs the same queries as GET /api/config + /api/me, so it counts against the same per-IP API budget
    // (src/server/app.ts); over it, the page goes without, and the app's own fetches get the API's usual 429
    if (index && status !== 503 && await deps.limiter.take(`api:${ip(c)}`, deps.env.rate.apiPerIp, 60e3)) {
      try {
        const s = await readSession(deps.db, getCookie(c, cookieName(deps.env)), deps.now());
        const boot = bootBlock({ config: await publicConfig(deps), me: s ? await meFor(deps, s.user) : null });
        body = body.includes('<div id="root"></div>') ? body.replace('<div id="root"></div>', () => `${boot}\n<div id="root"></div>`) : body + boot;
      } catch (e) { log("warn", "boot block failed; the app fetches config and me itself", { error: safeError(e) }); }
    }
    if (indexable) body = body.replace('<meta name="robots" content="noindex">', "");
    // personal (the boot block names the person and their workspaces): never stored, by the browser or any shared cache
    return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", vary: "Cookie", ...(status === 503 ? { "retry-after": "600" } : {}) } });
  };

  // hashed build files never change
  app.get("/assets/*", async (c) => {
    const rel = path.normalize(c.req.path).replace(/^\/+/, "");
    if (!dir || !rel.startsWith("assets/") || rel.includes("..")) return c.notFound();
    const buf = await readCached(path.join(dir, rel));
    if (!buf) return c.notFound();
    return c.body(new Uint8Array(buf), 200, { "content-type": TYPES[path.extname(rel)] ?? "application/octet-stream", "cache-control": "public, max-age=31536000, immutable" });
  });

  app.get("/*", async (c) => {
    const p = c.req.path, file = p.slice(1);
    const type = ROOT_FILES[file];
    if (type) {
      const buf = await readCached(path.join(LANDING, file));
      if (!buf) return c.notFound();
      const out = type.startsWith("text/") || type.includes("xml") || type.includes("manifest") ? buf.toString("utf8").split("%APP_URL%").join(deps.env.appUrl) : new Uint8Array(buf);
      return c.body(out, 200, { "content-type": type, "cache-control": "public, max-age=3600" });
    }
    if (p === "/offline") return c.body(offlineHtml(fontsFile), 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
    if (p === "/sw.js") return c.body(SERVICE_WORKER, 200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", "service-worker-allowed": "/" });
    if (deps.env.maintenance) return spa(c, 503); // the app shows "Down for maintenance"
    if (p === "/") {
      // a signed-in visitor goes to the app; a server with no accounts goes to Set up Kumiban (unless FIRST_RUN_SETUP is off)
      if (await readSession(deps.db, getCookie(c, cookieName(deps.env)), deps.now())) return c.redirect("/app", 302);
      if (deps.env.firstRunSetup && !(await deps.db.select({ id: users.id }).from(users).limit(1)).length) return c.redirect("/setup", 302);
      return c.body(landing, 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", ...(landingCsp ? { "content-security-policy": landingCsp } : {}) });
    }
    return SPA.test(p) ? spa(c, 200, LEGAL.test(p)) : spa(c, 404);
  });
  return app;
}
