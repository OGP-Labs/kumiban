// SPDX-License-Identifier: FSL-1.1-MIT
/* ---------- design update 2026-12-20 · card ids in text, and the card preview on hover or focus ---------- */
// A card id ("PAY-142") in a description, comment, checklist item, decision or chat message is a link (.cref) when its
// prefix is a board you can see; any other id stays plain text, so nothing about boards you can't see leaks.
// Preview (.cpeek, role=tooltip): pointer rests on the link for 400 ms, or the link gets keyboard focus. It sits under the
// link, left-aligned, 8 px gap, flips above when there's no room, stays inside the window. Moving onto the preview keeps it
// open (150 ms grace); leaving both closes it; Esc closes it and keeps focus on the link. Clicking the preview opens the card.
// Touch: no preview; a tap opens the card (the dialog is the preview). Reduced motion: no fade.
// States: a card on a board you can see; archived (chip "Archived", who and when, muted title); done (tick); an id with a
// visible prefix but no card ("No card PAY-999 on Payments v2. It may have been deleted, or the id is mistyped."; the link
// is dashed and opens "Card not found").
const REF_RX=/(^|[^A-Za-z0-9_-])([A-Z][A-Z0-9]{0,4})-(\d{1,9})(?![A-Za-z0-9_]|-\w)/g;
const refPrefixes=()=>new Set(W.boards.filter(b=>canSee(b,S.me)).map(b=>b.prefix));
function linkRefs(html){const P=refPrefixes();if(!P.size)return html;
 return html.split(/(<a\b[^>]*>[\s\S]*?<\/a>|<code>[\s\S]*?<\/code>|<pre[\s\S]*?<\/pre>|<[^>]+>)/).map(s=>s.startsWith('<')?s:s.replace(REF_RX,(m,pre,p,n)=>{if(!P.has(p))return m;const id=`${p}-${Number(n)}`,c=card(id);return `${pre}<a class="cref${c?'':' cref-miss'}${c&&c.archived?' cref-arch':''}" href="#card-${id}" data-ref="${id}">${p}-${n}</a>`})).join('')}
{const _mi=mdInl;mdInl=function(t){return linkRefs(_mi(t))}}

function cardPeek(id){const c=card(id),p=id.split('-')[0],b=W.boards.find(x=>x.prefix===p);
 if(!c)return `<div class="cpk-top"><span class="cpk-board"><i style="background:${b?b.color:'var(--mut)'}" aria-hidden="true"></i>${esc(b?b.name:p)}</span></div><p class="cpk-miss">No card <span class="mono">${esc(id)}</span> on ${esc(b?b.name:p)}. It may have been deleted, or the id is mistyped.</p>`;
 const col=(board(c.board).cols||[]).find(x=>x.id===c.col),items=(c.checklists||[]).flatMap(l=>l.items),dn=items.filter(x=>x.done).length;
 const open=W.decisions.filter(d=>d.card===c.id&&d.status==='open').length,ags=(c.agents||[]).map(A).filter(Boolean);
 const desc=(c.desc||'').replace(/[#*_`>\[\]()~-]/g,'').replace(/\s+/g,' ').trim();
 return `<div class="cpk-top"><span class="cpk-board"><i style="background:${board(c.board).color}" aria-hidden="true"></i>${esc(board(c.board).name)}${col?` · ${esc(col.name||col.title||'')}`:''}</span><span class="mono cpk-id">${esc(c.id)}</span></div>
 <b class="cpk-title${c.archived?' muted':''}">${c.done?`<span class="cpk-done" aria-label="Done">${I.check||'✓'}</span>`:''}${esc(c.title)}</b>
 ${c.archived?`<p class="cpk-arch"><span class="chip c-n">Archived</span> ${esc(c.archivedBy?who(U(c.archivedBy)).name:'')}${c.archivedAt?' · '+esc(new Date(c.archivedAt).toLocaleDateString('en',{month:'short',day:'numeric'})):''}</p>`:''}
 ${desc?`<p class="cpk-desc">${esc(desc.slice(0,180))}</p>`:''}
 <div class="cpk-meta">${c.owner?av(U(c.owner),'s20'):''}${c.due?dueChip(c):''}${items.length?`<span class="chip c-n">${dn}/${items.length}</span>`:''}${open?`<span class="badge">${open} decision${open>1?'s':''}</span>`:''}${ags.length?`<span class="cpk-ags">${ags.slice(0,3).map(x=>av(x,'s20')).join('')}</span>`:''}</div>`}

{let tm=null,hide=null,cur=null;const coarse=()=>matchMedia('(hover:none)').matches;
 const box=()=>{let e=document.getElementById('cpeek');if(!e){e=document.createElement('div');e.id='cpeek';e.className='cpeek';e.setAttribute('role','tooltip');e.hidden=true;document.body.appendChild(e);
  e.addEventListener('mouseenter',()=>clearTimeout(hide));e.addEventListener('mouseleave',()=>close(150));e.addEventListener('click',()=>{const id=e.dataset.ref;close(0);if(id)act.openCard(id)})}return e};
 const place=(a,e)=>{const r=a.getBoundingClientRect(),w=e.offsetWidth,h=e.offsetHeight,M=8;let x=Math.min(Math.max(M,r.left),innerWidth-w-M),y=r.bottom+M;if(y+h>innerHeight-M)y=r.top-h-M;e.style.left=x+'px';e.style.top=Math.max(M,y)+'px'};
 const show=a=>{const e=box();cur=a;e.dataset.ref=a.dataset.ref;e.innerHTML=cardPeek(a.dataset.ref);e.hidden=false;a.setAttribute('aria-describedby','cpeek');place(a,e)};
 const close=ms=>{clearTimeout(tm);clearTimeout(hide);hide=setTimeout(()=>{const e=document.getElementById('cpeek');if(e)e.hidden=true;cur?.removeAttribute('aria-describedby');cur=null},ms)};
 document.addEventListener('mouseover',ev=>{const a=ev.target.closest?.('a.cref');if(!a||coarse())return;clearTimeout(hide);if(a===cur)return;clearTimeout(tm);tm=setTimeout(()=>show(a),400)});
 document.addEventListener('mouseout',ev=>{const a=ev.target.closest?.('a.cref');if(a&&!a.contains(ev.relatedTarget))close(150)});
 document.addEventListener('focusin',ev=>{const a=ev.target.closest?.('a.cref');if(a&&a.matches(':focus-visible'))show(a)});
 document.addEventListener('focusout',ev=>{if(ev.target.closest?.('a.cref'))close(0)});
 document.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&cur){ev.stopPropagation();close(0)}},true);
 document.addEventListener('click',ev=>{const a=ev.target.closest?.('a.cref');if(!a||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.button!==0)return;ev.preventDefault();ev.stopPropagation();close(0);act.openCard(a.dataset.ref)},true);
 window.cardPeekShow=id=>{const a=document.querySelector(`a.cref[data-ref="${id}"]`);if(a)show(a)}}
