// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/search.js · see prototype/README.md
Object.assign(act,{msearch(){ui.msearch=true;render();const q=$('#q');q?.focus()}});
Object.assign(act,{msearchX(){ui.msearch=false;ui.q='';ui.pop=null;render()}});

/* ---------- events ---------- */
document.addEventListener('click',e=>{
 {const ln=e.target.closest('a[href]');if(ln&&!ln.dataset.a&&ln.closest('[data-a]')&&ln.closest('[data-a]')!==ln){e.stopPropagation();return}}
 const t=e.target.closest('[data-a]'),inPop=e.target.closest('.pop');
 if(ui.adding&&!e.target.closest('form[data-f=addCard]')&&!(t&&t.dataset.a==='newCard'&&t.dataset.v===ui.adding)){const ta=$('form[data-f=addCard] textarea');ui.addDraft=ui.addDraft||{};ui.addDraft[ui.adding]=ta?ta.value:'';ui.adding=null;if(!t){render();return}}
 if(inPop&&t&&!inPop.contains(t))return;
 if(ui.pop&&!inPop&&!(t&&t.dataset.a==='pop')&&!e.target.closest('.search')){ui.pop=null;if(!t){render();return}}
 if(!t)return;
 if(inPop&&!['pop','sub','tick','togLabel','togAgent','flabel','lblToggle','setOwner','nfTab','readAll','theme'].includes(t.dataset.a)){if(ui.pop==='search')ui.q='';ui.pop=null}
 if(t.disabled)return;
 const a=act[t.dataset.a];if(a){if(t.tagName==='A')e.preventDefault();a(t.dataset.v,t,e)}});
document.addEventListener('focusin',e=>{if(e.target.id==='q'&&ui.q.trim()&&ui.pop!=='search'){ui.pop='search';render()}});
/* ---------- command palette (search): one modal for click, ⌘K and / ---------- */
const cmdk={open:false,q:'',idx:0,items:[],ret:null};
['openCard','openDec','board','dm'].forEach(n=>{const f=act[n];act[n]=function(v){const r=f.apply(this,arguments);if(v)pushRecent(n,v);return r}});
function cmdkItems(){const q=cmdk.q.trim().toLowerCase(),out=[],add=(g,o)=>out.push(Object.assign({g},o));
 const cardIt=(c,g)=>add(g,{ic:`<span class="cmid mono">${esc(c.id)}</span>`,t:c.title,s:board(c.board)?.name||'',run:()=>act.openCard(c.id)});
 const decIt=(d,g)=>add(g,{ic:`<span class="cmdec">${I.decision}</span>`,t:d.title,s:`${who(d.from).name} → ${toMe(d)?'you':first(who(d.to).name)} · ${d.status==='open'?'waiting':'resolved'}`,run:()=>act.openDec(d.id)});
 const boardIt=(b,g)=>add(g,{ic:`<span class="cmsq" style="background:${esc(b.color)}"></span>`,t:b.name,s:'Board',run:()=>act.board(b.id)});
 const agIt=(a,g)=>add(g,{ic:`<span class="ag s22">${agIn(a)}</span>`,t:a.name,s:'Chat',run:()=>act.dm(a.id)});
 const onBoard=ui.view==='board'&&board(ui.board);
 const ACT=[
  onBoard&&!isRO(board(ui.board))&&{t:'New card',s:`in ${board(ui.board).cols[0]?.name||'first list'}`,ic:I.plus,k:'N',run:()=>{ui.modal=null;act.newCard(board(ui.board).cols[0].id);setTimeout(()=>$('form[data-f=addCard] textarea')?.focus(),30)}},
  !curWs()?.boardsOff&&{t:'New board',ic:I.plus,run:()=>act.boardModal()},
  {t:'Connect an agent',ic:I.bot,run:()=>act.connect()},
  !curWs()?.boardsOff&&{t:'Go to Home',ic:I.home,run:()=>act.go('home')},
  {t:'Go to Decisions',ic:I.decision,run:()=>act.go('decisions')},
  {t:'Go to Chat',ic:I.chat,run:()=>act.go('chat')},
  {t:'Go to Agents',ic:I.bot,run:()=>act.go('agents')},
  {t:'Settings',ic:I.gear,run:()=>act.settings()},
  {t:'Keyboard shortcuts',ic:I.kbd||I.gear,k:'?',run:()=>act.keys()}].filter(Boolean);
 if(!q){
  waitingMe().filter(d=>decVis(d)).slice(0,3).forEach(d=>decIt(d,'Waiting on you'));
  recentList().forEach(r=>{if(out.filter(x=>x.g==='Recent').length>=8)return;
   if(r.k==='openCard'){const c=card(r.v);if(c&&vcard(c))cardIt(c,'Recent')}
   else if(r.k==='openDec'){const d=dec(r.v);if(d&&decVis(d)&&!out.some(x=>x.t===d.title))decIt(d,'Recent')}
   else if(r.k==='board'){const b=board(r.v);if(b&&canSee(b))boardIt(b,'Recent')}
   else if(r.k==='dm'){const a=agent(r.v);if(a)agIt(a,'Recent')}});
  ACT.slice(0,onBoard?5:4).forEach(a=>add('Actions',{...a,ic:`<span class="cmico">${a.ic}</span>`}));
  return out}
 const has=s=>(s||'').toLowerCase().includes(q);
 (curWs()?.boardsOff?[]:W.cards).filter(c=>vcard(c)&&!c.archived&&(has(c.title)||has(c.id)||(c.formerly||[]).some(has))).sort((a,b)=>(b.title.toLowerCase().startsWith(q))-(a.title.toLowerCase().startsWith(q))).slice(0,6).forEach(c=>cardIt(c,'Cards'));
 W.decisions.filter(d=>!d.archived&&decVis(d)&&(has(d.title)||has(d.context))).sort((a,b)=>(b.status==='open')-(a.status==='open')).slice(0,5).forEach(d=>decIt(d,'Decisions'));
 (curWs()?.boardsOff?[]:vboards()).filter(b=>has(b.name)).slice(0,4).forEach(b=>boardIt(b,'Boards'));
 vagents().filter(a=>has(a.name)).slice(0,4).forEach(a=>agIt(a,'Agents'));
 ACT.filter(a=>has(a.t)).forEach(a=>add('Actions',{...a,ic:`<span class="cmico">${a.ic}</span>`}));
 return out}
function cmdkHL(t){const q=cmdk.q.trim();if(!q)return esc(t);const i=t.toLowerCase().indexOf(q.toLowerCase());return i<0?esc(t):esc(t.slice(0,i))+'<mark>'+esc(t.slice(i,i+q.length))+'</mark>'+esc(t.slice(i+q.length))}
function cmdkList(){const it=cmdk.items=cmdkItems();cmdk.idx=Math.max(0,Math.min(cmdk.idx,it.length-1));let g='',h='';
 it.forEach((x,i)=>{if(x.g!==g){g=x.g;h+=`<div class="cmg" role="presentation">${esc(g)}</div>`}
  h+=`<button type="button" class="cmit ${i===cmdk.idx?'on':''}" role="option" id="cm-${i}" aria-selected="${i===cmdk.idx}" data-i="${i}">${x.ic}<span class="cmt"><span class="ell">${cmdkHL(x.t)}</span>${x.s?`<span class="cms ell">${esc(x.s)}</span>`:''}</span>${x.k?`<kbd>${esc(x.k)}</kbd>`:'<span class="cment">↵</span>'}</button>`});
 if(!it.length)h=`<div class="cmempty"><b>No results for “${esc(cmdk.q)}”</b><span>Try a card ID like PAY-142, a decision, a board or an agent.</span></div>`;
 const L=$('#cmdHost .cmlist');if(L){L.innerHTML=h;$('#cmdHost .cmin')?.setAttribute('aria-activedescendant','cm-'+cmdk.idx)}}
function cmdkMove(d){const n=cmdk.items.length;if(!n)return;cmdk.idx=(cmdk.idx+d+n)%n;$$('#cmdHost .cmit').forEach(b=>{const on=+b.dataset.i===cmdk.idx;b.classList.toggle('on',on);b.setAttribute('aria-selected',on)});$('#cm-'+cmdk.idx)?.scrollIntoView({block:'nearest'});$('#cmdHost .cmin')?.setAttribute('aria-activedescendant','cm-'+cmdk.idx)}
function cmdkRun(i){const x=cmdk.items[i];if(!x)return;closeCmdk(false);x.run()}
function openCmdk(){if(ui.auth)return;if(cmdk.open){$('#cmdHost .cmin')?.focus();return}cmdk.ret=document.activeElement;cmdk.open=true;cmdk.q='';cmdk.idx=0;ui.pop=null;ui.mside=false;
 let h=$('#cmdHost');if(!h){h=document.createElement('div');h.id='cmdHost';document.body.appendChild(h)}
 h.innerHTML=`<div class="cmscrim" data-cm="x"></div><div class="cmbox" role="dialog" aria-modal="true" aria-label="Search"><div class="cmhead">${I.search}<input class="cmin" role="combobox" aria-expanded="true" aria-controls="cmlist" aria-autocomplete="list" placeholder="Search cards, decisions, boards, agents…" autocomplete="off" spellcheck="false"><button type="button" class="cmx" data-cm="x" aria-label="Close search">${innerWidth<=760?'Cancel':'Esc'}</button></div><div class="cmlist" id="cmlist" role="listbox" aria-label="Results"></div><div class="cmfoot"><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>↵</kbd> to open</span><span><kbd>esc</kbd> to close</span></div></div>`;
 document.documentElement.classList.add('cm-open');cmdkList();const inp=$('#cmdHost .cmin');inp.focus();
 inp.addEventListener('input',()=>{cmdk.q=inp.value;cmdk.idx=0;cmdkList()});
 h.addEventListener('mousedown',e=>{if(e.target.closest('[data-cm=x]')){e.preventDefault();closeCmdk()}});
 h.addEventListener('click',e=>{const b=e.target.closest('.cmit');if(b)cmdkRun(+b.dataset.i)});
 h.addEventListener('mousemove',e=>{const b=e.target.closest('.cmit');if(b&&+b.dataset.i!==cmdk.idx){cmdk.idx=+b.dataset.i;$$('#cmdHost .cmit').forEach(x=>x.classList.toggle('on',x===b))}});
 h.addEventListener('keydown',e=>{if(e.key==='ArrowDown'){e.preventDefault();cmdkMove(1)}else if(e.key==='ArrowUp'){e.preventDefault();cmdkMove(-1)}else if(e.key==='Enter'){e.preventDefault();cmdkRun(cmdk.idx)}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeCmdk()}else if(e.key==='Tab'){e.preventDefault();inp.focus()}e.stopPropagation()})}
function closeCmdk(restore=true){if(!cmdk.open)return;cmdk.open=false;const h=$('#cmdHost');if(h)h.innerHTML='';document.documentElement.classList.remove('cm-open');if(restore&&cmdk.ret?.isConnected)cmdk.ret.focus?.()}
act.cmdk=()=>openCmdk();
document.addEventListener('keydown',e=>{if(cmdk.open||ui.auth)return;const t=e.target,typing=t.matches?.('input,textarea,select,[contenteditable]');
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();e.stopImmediatePropagation();openCmdk();return}
 if(e.key==='/'&&!typing&&!e.metaKey&&!e.ctrlKey&&!e.altKey){e.preventDefault();e.stopImmediatePropagation();openCmdk()}},true);

/* ---------- §11d item 8 · search Recent: per person, per workspace, 20 kept, 8 shown ---------- */
function recentList(){const r=S.prefs.recentWs=S.prefs.recentWs||{};return r[S.cur]||[]}
function pushRecent(k,v){const R=S.prefs.recentWs=S.prefs.recentWs||{};const r=(R[S.cur]||[]).filter(x=>!(x.k===k&&x.v===v));r.unshift({k,v,at:Date.now()});R[S.cur]=r.slice(0,20);save()}

/* ---------- Build 11 (SPEC §11h item 2) · search: People group, "Board · Private", Decisions-first placeholder ---------- */
{const _ci=cmdkItems;cmdkItems=function(){const out=_ci(),q=cmdk.q.trim().toLowerCase();
 out.forEach(x=>{if(x.s==='Board'){const b=vboards().find(b=>b.name===x.t);if(b&&b.visibility==='private')x.s='Board · Private'}});
 if(!q)return out;const ppl=W.users.filter(u=>!u.invited&&(u.name||'').toLowerCase().includes(q)).slice(0,4).map(u=>({g:'People',ic:av(U(u.id),'s22'),t:u.name,s:u.role,run:()=>{ui.modal='settings';ui.set='members';render()}}));
 if(!ppl.length)return out;const i=out.findIndex(x=>x.g==='Actions');if(i<0)out.push(...ppl);else out.splice(i,0,...ppl);return out}}
{const _oc=openCmdk;openCmdk=function(){const r=_oc.apply(this,arguments);if(curWs()?.boardsOff){const i=$('#cmdHost .cmin');if(i){i.placeholder='Search decisions and agents…';i.setAttribute('aria-label','Search decisions and agents')}}return r}}
