// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/landing.js · see prototype/README.md
function showLanding(on){let h=$('#landHost');if(!on){h?.remove();document.body.style.overflow='';return}
 if(!h){h=document.createElement('div');h.id='landHost';const f=document.createElement('iframe');f.title='Landing page';
  const bridge=`<script>document.addEventListener('click',e=>{const a=e.target.closest('a');if(!a)return;const h=a.getAttribute('href')||'';if(h==='/signup'||h==='/signin'||h.includes('#signin')||h.includes('#signup')){e.preventDefault();parent.postMessage({kumibanNav:h.includes('signin')?'signin':'signup'},'*')}});<\/script>`;
  f.srcdoc=landBillingOff(LANDING_SRC).replace('</body>',bridge+'</body>');h.appendChild(f);document.body.appendChild(h)}
 document.body.style.overflow='hidden'}

/* ---------- landing as kumiban.com serves it: billing off by default, contact address set ---------- */
function landBillingOff(h){if(S.prefs.landBill)return h;
 h=h.replace(/<!-{2} PRICING, billing on[\s\S]*?<section id="pricing"[\s\S]*?<\/section>\n?/,'');
 h=h.replace(/<script>\n?\(function\(\)\{var m=document\.getElementById\('bill-m'\)[\s\S]*?<\/script>\n?/,'');
 return h.replace('<section id="pricing-free" hidden data-billing="off"','<section id="pricing" data-billing="off"')}
{const _a=act.dev7;act.dev7=function(v){if(v==='landBill'){S.prefs.landBill=!S.prefs.landBill;save();ui.devOpen=false;location.hash='';setTimeout(()=>{location.hash='landing'},30);toast(S.prefs.landBill?'Landing shows Free and Pro (billing on)':'Landing shows “Kumiban is free” (billing off)');return}return _a(v)}}

/* ---------- design update 2026-12-15 · sign-up by invite, as kumiban.com serves it now (ALLOW_SIGNUP off, contact address set) ---------- */
// The server's contract is in the note at the top of design/landing-page/index.html: data-signup-open elements go and the
// data-signup-invite spans show; with a contact address the data-no-contact stand-ins go. Dev panel › Landing: sign-up open.
function landSignup(h){const d=new DOMParser().parseFromString(h,'text/html'),open=!!S.prefs.landOpen;
 d.querySelectorAll(open?'[data-signup-invite]':'[data-signup-open]').forEach(e=>e.remove());
 if(!open)d.querySelectorAll('[data-signup-invite]').forEach(e=>e.removeAttribute('hidden'));
 d.querySelectorAll('a[data-no-contact]').forEach(e=>e.remove());
 return '<!doctype html>\n'+d.documentElement.outerHTML}
{const _l=landBillingOff;landBillingOff=function(h){return landSignup(_l(h))}}
{const _a=act.dev7;act.dev7=function(v){if(v==='landOpen'){S.prefs.landOpen=!S.prefs.landOpen;save();ui.devOpen=false;location.hash='';setTimeout(()=>{location.hash='landing'},30);toast(S.prefs.landOpen?'Landing: sign-up open (Start free)':'Landing: sign-up by invite (Request an invite)');return}return _a(v)}}
