// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · components/inputs.js · see prototype/README.md
const grid='padding:22px;display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px';
const swatches=(name,val)=>`<fieldset style="grid-column:1/-1;border:0;padding:0;margin:0"><legend class="t2 sub" style="font-weight:500;margin-bottom:6px">Colour</legend><div class="row wrap">${COLORS.map(c=>`<label><input type="radio" name="${name}" value="${c}" ${c===val?'checked':''} class="sr"><span class="sw ${c===val?'on':''}" style="background:${c}" data-a="swatch" aria-label="Colour ${c}"></span></label>`).join('')}</div></fieldset>`;
const pwField=(name,label,auto,extra='')=>`<label class="f"><span class="row" style="justify-content:space-between">${label}${extra}</span><span class="pw"><input class="in" type="${ui.showPw?'text':'password'}" name="${name}" autocomplete="${auto}" ${ainv(name)} required><button type="button" class="pwt" data-a="togglePw" aria-label="${ui.showPw?'Hide':'Show'} password">${ui.showPw?'Hide':'Show'}</button></span>${aerr(name)}</label>`;
Object.assign(act,{togglePw(v,t){const f=t.closest('form'),show=t.textContent.trim()==='Show';f.querySelectorAll('input[name^=pw]').forEach(i=>i.type=show?'text':'password');f.querySelectorAll('.pwt').forEach(b=>{b.textContent=show?'Hide':'Show';b.setAttribute('aria-label',(show?'Hide':'Show')+' password')})}});

/* ---------- custom select: native <select> stays for values, a designed menu replaces its UI ---------- */
let xsel=null;
function closeXsel(focus){if(!xsel)return;const {menu,btn}=xsel;xsel=null;menu.remove();btn.setAttribute('aria-expanded','false');btn.classList.remove('open');if(focus&&btn.isConnected)btn.focus()}
function xselLabel(s){const o=s.options[s.selectedIndex];return o?o.textContent:''}
function enhanceSelects(){
 document.querySelectorAll('select.in:not([data-x])').forEach((s,n)=>{
  s.dataset.x='1';const b=document.createElement('button');b.type='button';
  b.className='in xsel'+(s.classList.contains('sm')?' sm':'')+(s.classList.contains('grow')?' grow':'')+(s.classList.contains('quiet')?' quiet':'');
  b.style.cssText=s.style.cssText;b.disabled=s.disabled;b.setAttribute('aria-haspopup','listbox');b.setAttribute('aria-expanded','false');
  const lab=s.getAttribute('aria-label')||(s.id&&document.querySelector(`label[for="${s.id}"]`)?.textContent)||s.closest('label')?.firstChild?.textContent||'';
  if(lab)b.setAttribute('aria-label',lab.trim()+': '+xselLabel(s));
  b.innerHTML=`<span class="ell">${esc(xselLabel(s))}</span>${I.chev}`;
  if(s.id){const l=document.querySelector(`label[for="${s.id}"]`);b.id=s.id+'-x';if(l)l.htmlFor=b.id}
  s.classList.add('xhid');s.tabIndex=-1;s.before(b);b._sel=s;
 })
}
function openXsel(b){
 const s=b._sel;if(!s||b.disabled)return;closeXsel();
 const menu=document.createElement('div');menu.className='pop xmenu';menu.setAttribute('role','listbox');
 let h='';[...s.children].forEach(ch=>{
  const opt=o=>`<button type="button" class="it ${o.selected?'on':''}" role="option" aria-selected="${o.selected}" data-i="${o.index}" ${o.disabled?'disabled':''}><span class="grow ell">${esc(o.textContent)}</span>${o.selected?`<span class="xchk">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',15)}</span>`:''}</button>`;
  if(ch.tagName==='OPTGROUP')h+=`<div class="xgrp">${esc(ch.label)}</div>`+[...ch.children].map(opt).join('');else h+=opt(ch)});
 menu.innerHTML=h;document.body.appendChild(menu);
 /* design update 2026-12-29 (as built in 1.24.1): the list is drawn in the top layer (a popover), so a dialog's edge never clips it.
    It opens down unless the whole list doesn't fit below and there's more room above; it scrolls only when the window itself is too short. */
 const r=b.getBoundingClientRect(),w=Math.max(r.width,200),vh=innerHeight,below=vh-r.bottom-12,above=r.top-12;
 if('popover' in menu){menu.popover='manual';menu.classList.add('xtop')}
 menu.style.cssText=`position:fixed;left:${Math.min(r.left,innerWidth-w-8)}px;width:${w}px;margin:0;overflow:auto;z-index:200;top:0;visibility:hidden`;
 try{menu.showPopover&&menu.showPopover()}catch(_){}
 const need=menu.scrollHeight,up=need>below&&above>below,room=up?above:below;
 menu.style.cssText=`position:fixed;left:${Math.min(r.left,innerWidth-w-8)}px;width:${w}px;margin:0;max-height:${Math.max(120,room)}px;overflow:auto;z-index:200;${up?`top:auto;bottom:${vh-r.top+4}px;transform-origin:bottom left`:`top:${r.bottom+4}px;transform-origin:top left`}`;
 xsel={menu,btn:b};b.setAttribute('aria-expanded','true');b.classList.add('open');
 const cur=menu.querySelector('.it.on')||menu.querySelector('.it:not([disabled])');cur?.focus({preventScroll:true});cur?.scrollIntoView({block:'nearest'});
 menu.addEventListener('click',e=>{const it=e.target.closest('.it');if(!it||it.disabled)return;const i=+it.dataset.i;closeXsel(true);if(s.selectedIndex!==i){s.selectedIndex=i;b.querySelector('.ell').textContent=xselLabel(s);s.dispatchEvent(new Event('change',{bubbles:true}))}});
 menu.addEventListener('keydown',e=>{const its=[...menu.querySelectorAll('.it:not([disabled])')];let i=its.indexOf(document.activeElement);
  if(e.key==='Escape'||e.key==='Tab'){e.preventDefault();e.stopPropagation();closeXsel(true);return}
  if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();e.stopPropagation();i=e.key==='Home'?0:e.key==='End'?its.length-1:e.key==='ArrowDown'?Math.min(i+1,its.length-1):Math.max(i-1,0);its[i]?.focus();return}
  if(e.key.length===1&&!e.metaKey&&!e.ctrlKey){e.stopPropagation();const k=e.key.toLowerCase(),n=its.slice(i+1).concat(its.slice(0,i+1)).find(x=>x.textContent.trim().toLowerCase().startsWith(k));n?.focus()}
 });
}
document.addEventListener('click',e=>{const b=e.target.closest?.('.xsel');if(b){e.preventDefault();e.stopPropagation();xsel&&xsel.btn===b?closeXsel():openXsel(b)}},true);
document.addEventListener('keydown',e=>{const b=e.target.closest?.('.xsel');if(b&&['ArrowDown','ArrowUp',' ','Enter'].includes(e.key)){e.preventDefault();e.stopPropagation();openXsel(b)}},true);
document.addEventListener('mousedown',e=>{if(xsel&&!xsel.menu.contains(e.target)&&!xsel.btn.contains(e.target))closeXsel()},true);
addEventListener('resize',()=>{closeXsel();if(ui.pop&&$('.side .pop')){ui.pop=null;render()}});
document.addEventListener('scroll',e=>{if(ui.pop&&e.target.classList?.contains('side')&&$('.side .pop')){ui.pop=null;render()}},true);
document.addEventListener('scroll',e=>{if(xsel&&!xsel.menu.contains(e.target))closeXsel()},true);
