// SPDX-License-Identifier: FSL-1.1-MIT
// Small server-rendered pages drawn as the sign-in card (prototype sysBody in screens/auth.js: .auth / .acard.sys): the
// installed app's offline page and the unsubscribe pages. No app bundle: the tokens inline, the self-hosted fonts
// stylesheet when the build has one, and the account's theme the app last stored (theme.ts).
import fs from "node:fs";
import path from "node:path";

const TOKENS = path.join(path.dirname(new URL(import.meta.url).pathname), "../../design/tokens.css");
let tokens: string | null = null;
const tokensCss = () => (tokens ??= fs.readFileSync(TOKENS, "utf8"));

// the built fonts stylesheet (assets/fonts-*.css) named in the web build's manifest, or null without a build
export function fontsFileOf(webDir: string | null | undefined): string | null {
  if (!webDir) return null;
  try {
    const m = JSON.parse(fs.readFileSync(path.join(webDir, ".vite/manifest.json"), "utf8")) as Record<string, { file: string }>;
    return m["ui/styles/fonts.css"]?.file ?? null;
  } catch { return null; }
}

// .auth, .acard.sys, .alogo, .aico, .asub, .btn (.pri .big, plain, .ghost), .sample, .afoot as the app draws them;
// colours only from the tokens
export const CARD_CSS = `:root{--sh1:0 1px 2px rgba(16,24,40,.05)}:root.t-dark{--sh1:0 1px 2px rgba(0,0,0,.3)}@media (prefers-color-scheme:dark){:root:not(.t-light){--sh1:0 1px 2px rgba(0,0,0,.3)}}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 Inter,'Inter Fallback',system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.auth{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px var(--s-xl)}
.acard{width:100%;max-width:400px;background:var(--panel);border:1px solid var(--line);border-radius:16px;box-shadow:var(--sh1);padding:var(--s-4xl);display:flex;flex-direction:column;gap:var(--s-xl);text-align:center;align-items:stretch}
.alogo{display:flex;align-items:center;gap:var(--s-md);align-self:center;margin-bottom:var(--s-2xs);color:var(--ink);font-size:var(--fs-xl);font-weight:700}
.lgm{flex:none}.lgm-b,.lgm-d{fill:var(--acc)}.lgm-s{stroke:var(--acc)}.lgm-l{fill:var(--acc-ink)}
.aico{align-self:center;width:48px;height:48px;border-radius:12px;display:grid;place-items:center;background:var(--sunk);color:var(--sub)}
.aico.bad{background:var(--bad-bg);color:var(--bad-ink)}
h1{margin:0;font-family:var(--font-head);font-size:24px;line-height:var(--lh-tight);letter-spacing:-.02em}
.asub{margin:0;color:var(--sub);font-size:var(--fs-md);line-height:var(--lh-body)}.asub b{color:var(--ink);font-weight:600}
.btn{height:44px;width:100%;display:inline-flex;align-items:center;justify-content:center;padding:0 var(--s-lg);border:1px solid var(--acc);border-radius:var(--r-ctl);background:var(--acc);color:var(--acc-ink);font:600 var(--fs-md)/1 Inter,'Inter Fallback',system-ui,sans-serif;cursor:pointer;text-decoration:none;transition:background-color var(--fast),border-color var(--fast),transform .12s ease}
.btn:hover{background:color-mix(in srgb,var(--acc) 88%,var(--ink));border-color:color-mix(in srgb,var(--acc) 88%,var(--ink))}.btn:active{transform:scale(.975)}
.btn.plain{background:var(--card);border-color:var(--line2);color:var(--ink);font-weight:500;box-shadow:var(--sh1)}.btn.plain:hover{background:var(--card);border-color:var(--line-strong)}
.btn.ghost{background:transparent;border-color:transparent;color:var(--acc-text);font-weight:500}.btn.ghost:hover{background:var(--hov)}
.btn:focus-visible,a:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.row{display:flex;flex-direction:row;gap:var(--s-sm);justify-content:center}.row>*{flex:1;width:auto}
form{margin:0;display:flex;flex-direction:column;gap:var(--s-xl)}
a{color:var(--acc-text);text-decoration:none;font-weight:500}a:not(.btn):hover{text-decoration:underline}
.sample{margin:0;font-size:var(--fs-xs);color:var(--mut)}
@media (max-width:760px){.acard{padding:var(--s-3xl) var(--s-2xl)}}
@media (prefers-reduced-motion:reduce){.btn{transition:none}.btn:active{transform:none}}`;

export const CARD_LOGO = `<span class="alogo"><svg class="lgm" width="28" height="28" viewBox="0 0 48 48" aria-hidden="true"><path d="M24 9V5.5" stroke-width="3" stroke-linecap="round" class="lgm-s"/><circle class="lgm-d" cx="24" cy="4" r="3"/><path class="lgm-b" d="M13 9h22a8 8 0 0 1 8 8v13a8 8 0 0 1-8 8H22l-9 7v-7a8 8 0 0 1-8-8V17a8 8 0 0 1 8-8z"/><g class="lgm-l"><rect x="11" y="15" width="7" height="17" rx="2.5"/><rect x="20.5" y="15" width="7" height="17" rx="2.5"/><rect x="30" y="15" width="7" height="8.5" rx="2.5"/></g></svg>Kumiban</span>`;

// the account's theme the app last stored (src/web/ui/lib/theme.ts), applied before paint
export const THEME_SCRIPT = `(function(){var t=null;try{t=localStorage.getItem("kb-theme")}catch(e){}var c={light:["t-light"],dark:["t-dark"],crisp:["t-light","th-crisp"],warm:["t-light","th-warm"]}[t]||[],r=document.documentElement;c.forEach(function(k){r.classList.add(k)});r.style.colorScheme=t==="dark"?"dark":c.length?"light":"light dark"})();`;

// the card's icons (prototype sv(...) paths, 22 px)
const icon = (paths: string, size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
export const ICONS = {
  mail: icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
  check: icon('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 24),
  alert: icon('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>'),
};

// a whole page: `inner` goes in the card after the logo; `script` runs after it
export function cardPage(o: { title: string; inner: string; fontsCss?: string | null; extraCss?: string; script?: string }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="light dark"><title>${o.title} · Kumiban</title>${o.fontsCss ? `<link rel="stylesheet" href="/${o.fontsCss}">` : ""}
<style>${tokensCss()}
${CARD_CSS}${o.extraCss ?? ""}
</style></head><body><main class="auth"><div class="acard">
${CARD_LOGO}
${o.inner}
</div></main><script>
${THEME_SCRIPT}${o.script ? `\n${o.script}` : ""}
</script></body></html>`;
}
