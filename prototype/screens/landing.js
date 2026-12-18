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
 if(!S.prefs.landNoContact||open)d.querySelectorAll('a[data-no-contact]').forEach(e=>e.remove());
 return '<!doctype html>\n'+d.documentElement.outerHTML}
{const _l=landBillingOff;landBillingOff=function(h){return landSignup(_l(h))}}
{const _a=act.dev7;act.dev7=function(v){if(v==='landOpen'){S.prefs.landOpen=!S.prefs.landOpen;save();ui.devOpen=false;location.hash='';setTimeout(()=>{location.hash='landing'},30);toast(S.prefs.landOpen?'Landing: sign-up open (Start free)':'Landing: sign-up by invite (Request an invite)');return}return _a(v)}}

/* ---------- design update 2026-12-17 · the Request an invite form (kumiban.com now: invite-only, Turnstile keys set) ---------- */
// Invite-only: the #request-invite section shows and every "Request an invite" link points at it. Dev panel shows each state
// (form, sent, and the four error lines); the Turnstile box is drawn as a placeholder here.
function landInvite(h){const d=new DOMParser().parseFromString(h,'text/html'),sec=d.getElementById('request-invite');if(!sec)return h;
 if(S.prefs.landOpen){sec.remove();return '<!doctype html>\n'+d.documentElement.outerHTML}
 sec.removeAttribute('hidden');d.querySelectorAll('a[href^="mailto:"]').forEach(a=>{if(/subject=Kumiban%20invite/.test(a.getAttribute('href')))a.setAttribute('href','#request-invite')});
 const st=S.prefs.landInviteState||'form';
 sec.querySelectorAll('[data-invite-state]').forEach(e=>{if(e.dataset.inviteState===(st==='sent'?'sent':'form'))e.removeAttribute('hidden');else e.setAttribute('hidden','')});
 if(!['form','sent'].includes(st)){const e=sec.querySelector(`[data-invite-error="${st}"]`);if(e){e.removeAttribute('hidden');e.parentElement.insertAdjacentHTML('afterbegin','<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" style="flex:none;margin-top:2px"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/></svg>')}
  if(st==='email'){const i=sec.querySelector('input[type=email]');i.setAttribute('value','ana@northwind');i.setAttribute('aria-invalid','true');i.style.borderColor='#B42318'}else sec.querySelector('input[type=email]').setAttribute('value','ana@northwind.example')}
 if(st==='busy')sec.querySelector('button[type=submit]').setAttribute('disabled','');
 const em=sec.querySelector('[data-invite-email]');if(em&&st==='sent')em.textContent='ana@northwind.example';
 const ck=sec.querySelector('[data-invite-check]');if(ck)ck.innerHTML=`<div style="width:300px;max-width:100%;height:65px;box-sizing:border-box;border:1px solid #DAD8D2;border-radius:8px;background:#FAFAF9;display:flex;align-items:center;gap:10px;padding:0 14px;font-size:13px;color:#4A4D55"><span style="width:22px;height:22px;border-radius:4px;border:2px solid ${st==='check'?'#B42318':'#16A34A'};display:grid;place-items:center;color:#16A34A">${st==='check'?'':'✓'}</span>${st==='check'?'Verification failed':'Success!'}<span style="margin-left:auto;font-size:11px;color:#686C75">Security check</span></div>`;
 return '<!doctype html>\n'+d.documentElement.outerHTML}
{const _l=landBillingOff;landBillingOff=function(h){return landInvite(_l(h))}}
{const _s=showLanding;showLanding=function(on){_s(on);if(on&&ui.inviteJump){ui.inviteJump=false;let n=0;const tick=()=>{const f=$('#landHost iframe'),el=f&&f.contentDocument&&f.contentDocument.getElementById('request-invite');if(el&&f.contentDocument.readyState==='complete'){el.scrollIntoView({block:'center'})}else if(n++<40)setTimeout(tick,100)};setTimeout(tick,100)}}}

/* ---------- design update 2026-12-19 · invite-only with no request form and no contact address ---------- */
// The server removes every mailto and shows the stand-in right after each one, so no button disappears: the header and hero
// get "Host it yourself", Free gets "Sign in", Pro gets "Sign in to upgrade", the final CTA "See the code on GitHub".
{const _l=landBillingOff;landBillingOff=function(h){h=_l(h);if(!S.prefs.landNoContact||S.prefs.landOpen)return h;const d=new DOMParser().parseFromString(h,'text/html');
 d.getElementById('request-invite')?.remove();
 d.querySelectorAll('a[data-no-contact]').forEach(s=>{const p=s.previousElementSibling;if(p&&p.tagName==='A'&&/^(mailto:|#request-invite)/.test(p.getAttribute('href')||'')){p.remove();s.removeAttribute('hidden')}else s.remove()});
 d.querySelectorAll('a[href^="mailto:"],a[href="#request-invite"]').forEach(a=>a.remove());
 return '<!doctype html>\n'+d.documentElement.outerHTML}}
{const _a=act.dev7;act.dev7=function(v){if(v==='landNoContact'){S.prefs.landOpen=false;S.prefs.landNoContact=true;S.prefs.landBill=false;save();ui.devOpen=false;location.hash='';setTimeout(()=>{location.hash='landing'},30);return}if(v==='landOpen'||v==='landInvite')S.prefs.landNoContact=false;return _a(v)}}
