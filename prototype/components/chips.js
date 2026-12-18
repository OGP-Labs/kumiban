// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · components/chips.js · see prototype/README.md
function ghChip(url,big){const p=ghParse(url);if(!p)return'';if(!ghOn())return big?`<button type="button" class="ghchip off" data-a="settings" data-v="workspace" title="Connect GitHub in Settings › Workspace to see status">Connect GitHub for status</button>`:'';
 const r=GH_PR[p.key]||{title:'',state:'open',checks:'pending'},st=r.state==='merged'?'Merged':r.state==='closed'?'Closed':r.draft?'Draft':'Open';
 return `<span class="ghchip gh-${r.state==='open'&&r.draft?'draft':r.state}" title="GitHub · ${esc(p.repo)}#${p.n}">${st}${r.checks?`<span class="ghck ck-${r.checks}">${r.checks==='passing'?'✓ checks':r.checks==='failing'?'✕ checks':'● checks'}</span>`:''}</span>`}
const tag=(n,bid=ui.board)=>{const l=BL(bid).find(x=>x.n===n);return `<span class="tag" style="--tc:${lcv(l?l.c:'#475569')}">${esc(n)}</span>`};
function dueChip(c){const d=pd(c.due);if(!d)return'';const diff=Math.round((d-today())/D),done=lastCol(c),txt=d.toLocaleDateString('en-US',{month:'short',day:'numeric'});
 const cls=done?'c-ok':diff<0?'c-bad':'c-n';/* design update 2026-12-19: due soon stays neutral (amber is for decisions only); the words say it */return `<span class="chip ${cls}" title="Due date">${!done&&diff<0?'Overdue · ':''}${!done&&diff===0?'Today · ':''}${!done&&diff===1?'Tomorrow · ':''}${txt}</span>`}
const priChip=p=>p==='Urgent'?'<span class="chip c-bad">Urgent</span>':p==='High'?'<span class="chip c-n">High</span>':p==='Low'?'<span class="chip c-n">Low</span>':'';
const lbar=(n,bid)=>{const l=BL(bid).find(x=>x.n===n);return `<button class="lbar" style="--tc:${lcv(l?l.c:'#475569')}" data-a="lblToggle" title="${esc(n)}" aria-label="Label ${esc(n)}"><span>${esc(n)}</span></button>`};
const cbar=(key,label,hint)=>`${stagedChips(cmFiles(key),'unstageC')}<div class="cbtns row"><button class="btn pri sm">${label}</button><label class="cattach" title="Attach files" aria-label="Attach files">${I.clip}<input type="file" multiple data-c="cmFiles" data-v="${key}" class="sr"></label><span class="t1 muted">${hint}</span></div>`;
function refChip(r,act,v,extra=''){const l=refLabel(r);return `<button type="button" class="mref" data-a="${act}" data-v="${esc(v)}" ${extra}><span class="mri">${l.ico}</span><b>${esc(l.t)}</b><span class="ell">${esc(l.s)}</span></button>`}

/* ---------- Kumiban links pasted in text: inline chips ---------- */
function kbLinkChip(url){const m=url.match(/#(card|dec|decision|board)-([\w-]+)/);if(!m)return null;const k=m[1]==='decision'?'dec':m[1],id=m[2];
 const lock=`<span class="kbchip nope" title="You don’t have access to this, or it was deleted">${sv('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',12)}<span>Private ${k==='dec'?'decision':k}</span></span>`;
 if(k==='card'){const c=card(id);if(!c||!canSee(board(c.board)))return lock;return `<a class="kbchip" href="#card-${esc(c.id)}" data-a="openCard" data-v="${esc(c.id)}">${I.desc}<b class="mono">${esc(c.id)}</b><span class="ell">${esc(c.title)}</span></a>`}
 if(k==='dec'){const d=dec(id);if(!d||!decVis(d))return lock;return `<a class="kbchip dec" href="#dec-${esc(d.id)}" data-a="openDec" data-v="${esc(d.id)}">${I.decision}<span class="ell">${esc(d.title)}</span></a>`}
 const b=board(id);if(!b||!canSee(b))return lock;return `<a class="kbchip" href="#board-${esc(b.id)}" data-a="board" data-v="${esc(b.id)}"><i class="dot" style="background:${esc(b.color)};border-radius:2px"></i><span class="ell">${esc(b.name)}</span></a>`}
/* linkUrls is const in p2; chip conversion runs on the rendered DOM instead */
function chipKbLinks(){document.querySelectorAll('.bubble a[href*="#"],.bb a[href*="#"],.mdx a[href*="#"],.desc a[href*="#"]').forEach(a=>{if(a.dataset.kb)return;const h=a.getAttribute('href')||'';if(!/kumiban\.(com|example)|^#/.test(h)||!/#(card|dec|decision|board)-/.test(h))return;const c=kbLinkChip(h);if(!c)return;const t=document.createElement('span');t.innerHTML=c;const n=t.firstElementChild;n.dataset.kb=1;a.replaceWith(n)})}
