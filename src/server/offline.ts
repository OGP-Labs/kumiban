// SPDX-License-Identifier: FSL-1.1-MIT
// The installed app's offline page (SPEC "Installable app"): /offline, and the service worker /sw.js that shows it
// when a page can't load without a connection. The worker caches only this page; it never caches board data or the API.
import fs from "node:fs";
import path from "node:path";

const TOKENS = path.join(path.dirname(new URL(import.meta.url).pathname), "../../design/tokens.css");
let page: string | null = null;
// fontsCss: the built fonts stylesheet (assets/fonts-*.css). Its files are immutable and were cached by the browser when
// the app loaded, so Inter shows offline too; without it the page falls back to the system font.
export function offlineHtml(fontsCss: string | null = null) {
  if (page) return page;
  const tokens = fs.readFileSync(TOKENS, "utf8");
  // the prototype's offline page (sysBody('offline')): the sign-in card with the logo, wifi-off icon, heading, text, Try
  // again and small print, styled like the app's .auth / .acard.sys / .btn.pri.big; colours only from the tokens. The
  // script applies the account's theme the app last stored (theme.ts), then reloads on Try again or when back online.
  page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>You’re offline · Kumiban</title>${fontsCss ? `<link rel="stylesheet" href="/${fontsCss}">` : ""}
<style>${tokens}
:root{--sh1:0 1px 2px rgba(16,24,40,.05)}:root.t-dark{--sh1:0 1px 2px rgba(0,0,0,.3)}@media (prefers-color-scheme:dark){:root:not(.t-light){--sh1:0 1px 2px rgba(0,0,0,.3)}}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 Inter,'Inter Fallback',system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.auth{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px var(--s-xl)}
.acard{width:100%;max-width:400px;background:var(--panel);border:1px solid var(--line);border-radius:16px;box-shadow:var(--sh1);padding:var(--s-4xl);display:flex;flex-direction:column;gap:var(--s-xl);text-align:center;align-items:stretch}
.alogo{display:flex;align-items:center;gap:var(--s-md);align-self:center;margin-bottom:var(--s-2xs);color:var(--ink);font-size:var(--fs-xl);font-weight:700}
.lgm{flex:none}.lgm-b,.lgm-d{fill:var(--acc)}.lgm-s{stroke:var(--acc)}.lgm-l{fill:var(--acc-ink)}
.aico{align-self:center;width:48px;height:48px;border-radius:12px;display:grid;place-items:center;background:var(--sunk);color:var(--sub)}
h1{margin:0;font-family:var(--font-head);font-size:24px;line-height:var(--lh-tight);letter-spacing:-.02em}
.asub{margin:0;color:var(--sub);font-size:var(--fs-md);line-height:var(--lh-body)}
.btn{height:44px;width:100%;display:inline-flex;align-items:center;justify-content:center;padding:0 var(--s-lg);border:1px solid var(--acc);border-radius:var(--r-ctl);background:var(--acc);color:var(--acc-ink);font:600 var(--fs-md)/1 Inter,'Inter Fallback',system-ui,sans-serif;cursor:pointer;transition:background-color var(--fast),border-color var(--fast),transform .12s ease}
.btn:hover{background:color-mix(in srgb,var(--acc) 88%,var(--ink));border-color:color-mix(in srgb,var(--acc) 88%,var(--ink))}.btn:active{transform:scale(.975)}
.btn:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.sample{margin:0;font-size:var(--fs-xs);color:var(--mut)}
@media (max-width:760px){.acard{padding:var(--s-3xl) var(--s-2xl)}}
@media (prefers-reduced-motion:reduce){.btn{transition:none}.btn:active{transform:none}}
</style></head><body><main class="auth"><div class="acard">
<span class="alogo"><svg class="lgm" width="28" height="28" viewBox="0 0 48 48" aria-hidden="true"><path d="M24 9V5.5" stroke-width="3" stroke-linecap="round" class="lgm-s"/><circle class="lgm-d" cx="24" cy="4" r="3"/><path class="lgm-b" d="M13 9h22a8 8 0 0 1 8 8v13a8 8 0 0 1-8 8H22l-9 7v-7a8 8 0 0 1-8-8V17a8 8 0 0 1 8-8z"/><g class="lgm-l"><rect x="11" y="15" width="7" height="17" rx="2.5"/><rect x="20.5" y="15" width="7" height="17" rx="2.5"/><rect x="30" y="15" width="7" height="8.5" rx="2.5"/></g></svg>Kumiban</span>
<span class="aico" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8.5a15 15 0 0 1 20 0M5.5 12a10 10 0 0 1 13 0M9 15.5a5 5 0 0 1 6 0M12 19h.01"/><path d="M3 3l18 18"/></svg></span>
<h1>You’re offline</h1>
<p class="asub">Kumiban needs a connection to load your boards. It reconnects by itself as soon as you’re back online; anything you were typing is still here.</p>
<button type="button" class="btn" id="again">Try again</button>
<p class="sample">Your agents keep working while you’re away. Their questions wait in Decisions.</p>
</div></main><script>
(function(){var t=null;try{t=localStorage.getItem("kb-theme")}catch(e){}var c={light:["t-light"],dark:["t-dark"],crisp:["t-light","th-crisp"],warm:["t-light","th-warm"]}[t]||[],r=document.documentElement;c.forEach(function(k){r.classList.add(k)});r.style.colorScheme=t==="dark"?"dark":c.length?"light":"light dark"})();
document.getElementById("again").onclick=()=>location.reload();
addEventListener("online",()=>location.reload());
</script></body></html>`;
  return page;
}

// navigations that fail without a connection get the cached offline page; nothing else is touched or cached
export const SERVICE_WORKER = `const C = "kumiban-offline-v2"; // bump when the offline page changes, so installed apps fetch the new one
self.addEventListener("install", (e) => { e.waitUntil(caches.open(C).then((c) => c.add("/offline")).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => caches.open(C).then((c) => c.match("/offline")).then((r) => r || Response.error())));
});
`;
