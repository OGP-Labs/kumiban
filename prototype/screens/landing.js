// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/landing.js · see prototype/README.md
function showLanding(on){let h=$('#landHost');if(!on){h?.remove();document.body.style.overflow='';return}
 if(!h){h=document.createElement('div');h.id='landHost';const f=document.createElement('iframe');f.title='Landing page';
  const bridge=`<script>document.addEventListener('click',e=>{const a=e.target.closest('a');if(!a)return;const h=a.getAttribute('href')||'';if(h==='/signup'||h==='/signin'||h.includes('#signin')||h.includes('#signup')){e.preventDefault();parent.postMessage({kumibanNav:h.includes('signin')?'signin':'signup'},'*')}});<\/script>`;
  f.srcdoc=landBillingOff(LANDING_SRC).replace('</body>',bridge+'</body>');h.appendChild(f);document.body.appendChild(h)}
 document.body.style.overflow='hidden'}

/* ---------- §11d items 1–2 · landing as kumiban.com serves it: billing off by default, contact address set ---------- */
function landBillingOff(h){if(S.prefs.landBill)return h;
 h=h.replace(/<!-{2} PRICING, billing on[\s\S]*?<section id="pricing"[\s\S]*?<\/section>\n?/,'');
 h=h.replace(/<script>\n?\(function\(\)\{var m=document\.getElementById\('bill-m'\)[\s\S]*?<\/script>\n?/,'');
 return h.replace('<section id="pricing-free" hidden data-billing="off"','<section id="pricing" data-billing="off"')}
{const _a=act.dev7;act.dev7=function(v){if(v==='landBill'){S.prefs.landBill=!S.prefs.landBill;save();ui.devOpen=false;location.hash='';setTimeout(()=>{location.hash='landing'},30);toast(S.prefs.landBill?'Landing shows Free and Pro (billing on)':'Landing shows “Kumiban is free” (billing off)');return}return _a(v)}}
