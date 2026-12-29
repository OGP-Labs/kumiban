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
import { APP_WEIGHTS, type Fonts, LANDING_WEIGHTS, fontHead } from "./fonts.ts";
import { meFor, publicConfig } from "./routes/auth.ts";
import { CF_BEACON_SCRIPT, TURNSTILE_ORIGIN, cspHeader } from "./csp.ts";
import { inviteRequestsOn } from "./env.ts";
import { storageOrigins } from "./storage.ts";
import { log, safeError } from "./observe.ts";
import { SPLASH_FILES, splashLinks } from "./splash.ts";

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), "../..");
const LANDING = path.join(ROOT, "design/landing-page");
// SPA routes; everything else that isn't a file is a 404 (still rendered by the SPA)
const SPA = /^\/(app(\/.*)?|w\/[^/]+(\/.*)?|signin|signup|check-email|verify|forgot|reset|invite\/[A-Za-z0-9_-]+|setup|welcome|privacy|terms|authorize|integrations\/slack)\/?$/; // 1.13.0: Kumiban for Slack
// /privacy and /terms are public and indexable: the app shell's noindex meta tag is taken out for them (SPEC "Search and sharing")
const LEGAL = /^\/(privacy|terms)\/?$/;
const ROOT_FILES: Record<string, string> = {
  "favicon.ico": "image/x-icon", "favicon.svg": "image/svg+xml", "apple-touch-icon.png": "image/png", "og-image.png": "image/png",
  "product-board.webp": "image/webp", "robots.txt": "text/plain; charset=utf-8", "sitemap.xml": "application/xml; charset=utf-8",
  "site.webmanifest": "application/manifest+json", "icons/icon-192.png": "image/png", "icons/icon-512.png": "image/png", "icons/icon-maskable-512.png": "image/png", "icons/badge-96.png": "image/png", // 1.26.0: the notification badge (Android)
  ...Object.fromEntries(SPLASH_FILES.map((f) => [f, "image/png"])), // iOS launch screens (1.22.3)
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
// data-no-contact stand-ins go; without it, the mailto links go and the stand-ins right after them show ("See the code on
// GitHub", "Questions on GitHub"). No mailto: and no placeholder address is left either way.
const MAIL = /<a href="mailto:[^"?]*@kumiban\.example(\?[^"]*)?"([^>]*)>([^<]*)<\/a>\n?/g;
const STAND_IN = /<a ([^>]*?)\s*\bhidden data-no-contact\b([^>]*)>([^<]*)<\/a>(\n?)/g;
export function contactLinks(html: string, email: string) {
  if (email) return html
    .replace(MAIL, (m, q: string | undefined, rest: string, label: string) => `<a href="mailto:${attr(email)}${q ?? ""}"${rest}>${label}</a>${m.endsWith("\n") ? "\n" : ""}`)
    .replace(STAND_IN, "");
  // a stand-in shows only in place of the mail link right before it: with the invite form on, "Request an invite" points
  // at the form instead and its stand-in goes too (else "Host it yourself" sits beside it as a second primary button)
  const gone = html.replace(MAIL, GONE);
  return gone.replace(AFTER_GONE, (_m, before: string | undefined, a: string, b: string, label: string, nl: string) => (before === undefined ? "" : `${before}<a ${a}${b}>${label}</a>${nl}`)).replaceAll(GONE, "");
}
const GONE = "\u0000";
const AFTER_GONE = new RegExp(`(${GONE}\\s*)?${STAND_IN.source}`, "g");

// Request an invite (1.18.0; the design's section since 1.20.0): the landing design file holds the section as hidden
// #request-invite with its state blocks; the comment above it is the contract. Form on (inviteRequestsOn: invite-only, both
// Turnstile keys): the section shows, every "Request an invite" link points at it, Turnstile's widget goes in its
// data-invite-check box, Turnstile's script goes in <head> and the form's script before </body>, which shows one
// data-invite-state block at a time ("sent" also for an address that already asked) or one data-invite-error line.
// Form off: the section and its comment go, and contactLinks handles the mail links as before. Runs after signupLinks,
// before contactLinks.
const INVITE_MAIL = /href="mailto:[^"?]*@kumiban\.example\?subject=Kumiban%20invite"/g;
const INVITE_SECTION = /<!-- REQUEST AN INVITE[\s\S]*?-->\n?<section id="request-invite" hidden data-invite-form[\s\S]*?<\/section>\n*/;
const INVITE_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" style="flex:none;margin-top:2px"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/></svg>';
const INVITE_SCRIPT = `(function(){var sec=document.getElementById('request-invite'),f=document.getElementById('invite-form');if(!sec||!f)return;
var i=f.querySelector('input[type=email]'),b=f.querySelector('button[type=submit]'),line=document.getElementById('invite-error'),sending=false,icon=${JSON.stringify(INVITE_ICON)};
function state(k){sec.querySelectorAll('[data-invite-state]').forEach(function(e){e.hidden=e.getAttribute('data-invite-state')!==k})}
function clear(){var g=line.querySelector('svg');if(g)g.remove();line.querySelectorAll('[data-invite-error]').forEach(function(e){e.hidden=true});i.removeAttribute('aria-invalid');i.style.borderColor='';b.disabled=false}
function err(k){clear();var e=line.querySelector('[data-invite-error="'+k+'"]');if(!e)return;e.hidden=false;line.insertAdjacentHTML('afterbegin',icon);
if(k==='email'){i.setAttribute('aria-invalid','true');i.style.borderColor='#B42318';i.focus()}if(k==='busy')b.disabled=true;if(k!=='email'&&window.turnstile)window.turnstile.reset()}
i.addEventListener('input',function(){if(!sending&&line.querySelector('[data-invite-error]:not([hidden])'))clear()});
f.addEventListener('submit',function(e){e.preventDefault();var d=new FormData(f),email=String(d.get('email')||'').trim(),t=String(d.get('cf-turnstile-response')||'');
if(!email||!i.checkValidity())return err('email');if(!t)return err('check');
clear();b.disabled=true;sending=true;
fetch('/api/invite-requests',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:email,turnstileToken:t})}).then(function(r){return r.json().catch(function(){return null}).then(function(j){sending=false;
if(r.ok){var m=sec.querySelector('[data-invite-email]');if(m)m.textContent=email;state('sent');return}
var x=j&&j.error||{};err(r.status===429?'busy':x.code==='check_failed'?'check':x.code==='invalid'&&x.field==='email'?'email':'error');});}).catch(function(){sending=false;err('error')});});})();`;
export function inviteRequestForm(html: string, on: boolean, siteKey: string) {
  if (!on) return html.replace(INVITE_SECTION, "");
  return html
    .replace(INVITE_SECTION, (m) => m.replace(/<!-- REQUEST AN INVITE[\s\S]*?-->\n?/, "")
      .replace('<section id="request-invite" hidden data-invite-form', '<section id="request-invite" data-invite-form')
      .replace(/(<div data-invite-check[^>]*>)(<\/div>)/, (_x, open: string, close: string) => `${open}<div class="cf-turnstile" data-sitekey="${attr(siteKey)}"></div>${close}`))
    .replace(INVITE_MAIL, 'href="#request-invite"')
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
const MANIFEST_LINK = '<link rel="manifest" href="site.webmanifest">';
export function landingHtml(env: Deps["env"], fontsCss: Fonts | null) {
  const html = fs.readFileSync(path.join(LANDING, "index.html"), "utf8");
  // the first screen's Inter files preloaded and its faces inline, then the full stylesheet (src/server/fonts.ts)
  const fonts = fontsCss ? `${fontHead(fontsCss, LANDING_WEIGHTS)}\n<link rel="stylesheet" href="/${attr(fontsCss.file)}">` : "";
  const host = (() => { try { return new URL(env.appUrl).host; } catch { return env.appUrl; } })();
  // footer Developers / Security links: the repository's docs when SOURCE_URL is set, otherwise the design's on-page anchors.
  // Docs, MCP server and REST API then leave the site, so they open in a new tab (SPEC §11m; the design's ↗ mark is CSS on
  // footer links to http addresses)
  const repo = env.sourceUrlSet ? env.sourceUrl.replace(/\/+$/, "") : null;
  const docs: Record<string, string> = {
    Docs: "/blob/main/docs/README.md", "MCP server": "/blob/main/docs/connect-your-agent.md",
    "REST API": "/blob/main/docs/connect-your-agent.md#your-own-agent-scripts-ci-n8n-zapier-rest-api",
  };
  const footer = (s: string) => !repo ? s : s
    .replace(/<a href="#how"([^>]*)>(Docs|MCP server|REST API)<\/a>/g, (_m, rest: string, label: string) => `<a href="${attr(repo + (docs[label] ?? ""))}" target="_blank" rel="noopener"${rest}>${label}</a>`)
    .replace(/<a href="#faq"([^>]*)>Security<\/a>/, (_m, rest: string) => `<a href="${attr(`${repo}/blob/main/SECURITY.md`)}"${rest}>Security</a>`);
  const signup = signupLinks(pricing(html, env.billingEnabled), env.allowSignup);
  const page = footer(contactLinks(inviteRequestForm(signup, inviteRequestsOn(env), env.turnstileSiteKey), env.contactEmail));
  const beacon = cfBeacon(env.cfAnalyticsToken);
  // the iOS launch screens after the manifest link, as in the app's head: the manifest starts the installed app at / (1.22.3)
  return (beacon ? page.replace("</head>", () => `${beacon}\n</head>`) : page)
    .replace(MANIFEST_LINK, () => `${MANIFEST_LINK}\n${splashLinks()}`)
    .replace(/<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com">\n?/, "")
    .replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>/, () => fonts)
    .split("font-family: Inter, system-ui,").join("font-family: Inter, 'Inter Fallback', system-ui,") // fonts.css's matched stand-in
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
  const fonts = dir && fontsFile ? { file: fontsFile, css: fs.readFileSync(path.join(dir, fontsFile), "utf8") } : null;
  const landing = landingHtml(deps.env, fonts);
  // the landing page is the one public page: with analytics on, its policy also allows the beacon, and with the invite
  // request form on, Turnstile's script and frame (src/server/csp.ts)
  const turnstile = inviteRequestsOn(deps.env);
  const landingCsp = deps.env.cfAnalyticsToken || turnstile ? cspHeader(landing, storageOrigins(deps.env.storage), { analytics: !!deps.env.cfAnalyticsToken, turnstile }) : null;
  const built = dir ? read(path.join(dir, "index.html"))?.toString("utf8") ?? null : null;
  // the app's page: its first screen's Inter files preloaded and faces inline too (src/server/fonts.ts)
  const index = built && fonts ? built.replace("</head>", () => `${fontHead(fonts, APP_WEIGHTS)}\n</head>`) : built;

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
