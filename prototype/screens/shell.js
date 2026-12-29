// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/shell.js · see prototype/README.md
/* ---------- top bar ---------- */
function searchResults(){
 const q=ui.q.trim().toLowerCase();if(!q)return'';
 const bs=vboards().filter(b=>b.name.toLowerCase().includes(q)).slice(0,4);
 const cs=W.cards.filter(c=>vcard(c)&&(c.title+' '+c.id+' '+(c.formerly||[]).join(' ')).toLowerCase().includes(q)).slice(0,6);
 const ds=W.decisions.filter(d=>decVis(d)&&d.title.toLowerCase().includes(q)).slice(0,4);
 const as=vagents().filter(a=>a.name.toLowerCase().includes(q)).slice(0,4);
 const grp=(t,items)=>items?`<div class="lbl">${t}</div>${items}`:'';
 const body=grp('Boards',bs.map(b=>`<button class="it" data-a="board" data-v="${b.id}"><span class="dot" style="background:${esc(b.color)};border-radius:2px"></span>${esc(b.name)}</button>`).join(''))+
 grp('Cards',cs.map(c=>`<button class="it" data-a="openCard" data-v="${esc(c.id)}"><span class="mono t1 muted" style="width:62px;flex:none">${esc(c.id)}</span><span class="ell grow">${esc(c.title)}</span><span class="t1 muted">${esc(board(c.board).name)}</span></button>`).join(''))+
 grp('Decisions',ds.map(d=>`<button class="it" data-a="openDec" data-v="${d.id}">${I.decision}<span class="ell grow">${esc(d.title)}</span>${d.status==='open'?'<span class="dot d-waiting"></span>':''}</button>`).join(''))+
 grp('Agents',as.map(a=>`<button class="it" data-a="dm" data-v="${a.id}"><span class="ag s22">${agIn(a)}</span>${esc(a.name)}<span class="t1 muted end">Message</span></button>`).join(''));
 return `<div class="pop left${fr('pop')}" style="width:min(520px,90vw);max-height:70vh;overflow-y:auto" role="listbox" aria-label="Search results">${body||'<div class="empty" style="padding:20px">No results</div>'}</div>`;
}
function topBar(){
 const un=W.notifs.filter(n=>!n.read).length,m=me();
 return `<header class="top ${ui.msearch?'ms':''}">
 <button class="btn ib ghost" style="margin-left:-6px" data-a="side" aria-label="${S.prefs.side?'Hide':'Show'} sidebar" aria-expanded="${!!S.prefs.side}" title="Toggle sidebar ( [ )">${I.menu}</button>
 <button class="logo tlogo" data-a="go" data-v="home" aria-label="Home">${LOGO}Kumiban</button>
 <div class="rel sbox" style="flex:1 1 200px;max-width:480px;margin-left:8px"><button type="button" class="search sbtn" style="max-width:none" data-a="cmdk" aria-label="Search cards, decisions, boards and agents" aria-haspopup="dialog">${I.search}<span class="grow ell">Search ${esc(curWs().name)}</span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl '}K</kbd></button></div>
 <div class="row end" style="gap:10px">
 <button class="btn ib ghost msearch" data-a="cmdk" aria-label="Search" aria-haspopup="dialog">${I.search}</button>
 <button class="btn ib ghost topchat ${ui.chatOpen?'on':''}" data-a="go" data-v="chat" aria-label="Chat${Object.values(W.unread||{}).some(Boolean)?', unread messages':''}" aria-expanded="${!!ui.chatOpen}" title="Chat with agents">${I.chat}${Object.values(W.unread||{}).some(Boolean)?'<span class="tcdot"></span>':''}</button>
 <div class="rel"><button class="btn ib ghost" aria-label="Notifications${un?', '+un+' unread':''}" data-a="pop" data-v="notif">${I.bell}${un?`<span style="position:absolute;top:6px;right:7px;width:8px;height:8px;border-radius:50%;background:var(--acc);box-shadow:0 0 0 2px var(--bg)"></span>`:''}</button>
 ${ui.pop==='notif'?(()=>{const un=W.notifs.filter(n=>!n.read).length,tab=ui.nfTab||'all',ic={ask:I.decision,answer:sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',12),mention:sv('<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 006 0v-1a10 10 0 10-4 8"/>',12),reply:I.chat,assign:I.users,import:sv('<rect x="3" y="3" width="18" height="18" rx="3"/><rect x="6.5" y="6.5" width="4" height="10" rx="1"/><rect x="13.5" y="6.5" width="4" height="6" rx="1"/>',12)},lst=W.notifs.map((n,i)=>({n,i})).filter(x=>tab==='all'||!x.n.read).slice(0,30);
 return `<div class="pop nfpop${fr('pop')}" role="dialog" aria-label="Notifications"><div class="nfhead"><b>Notifications</b><div class="seg nfseg" role="tablist"><button class="${tab==='all'?'on':''}" data-a="nfTab" data-v="all" role="tab" aria-selected="${tab==='all'}">All</button><button class="${tab==='unread'?'on':''}" data-a="nfTab" data-v="unread" role="tab" aria-selected="${tab==='unread'}">Unread${un?` ${un}`:''}</button></div>${un?`<button class="addc end" data-a="readAll">Mark all as read</button>`:''}</div>
 <div class="nflist">${lst.map(({n,i},k)=>`<button class="nf ${n.read?'':'un'}" style="--i:${k}" data-a="notif" data-v="${i}"><span class="nfav">${n.by?av(n.by,'s30'):`<span class="ag s30">${I.bell}</span>`}<span class="nfic t-${n.type||'ask'}">${ic[n.type]||I.decision}</span></span><span class="grow" style="min-width:0"><span class="nftext">${esc(n.text)}</span><span class="t1 muted">${n.dec&&dec(n.dec)&&dec(n.dec).num?`<span class="mono">D-${dec(n.dec).num}</span> · `:''}${n.card?`<span class="mono">${esc(n.card)}</span> · `:''}${n.type==='import'?'Trello import · ':''}${ago(n.at)}</span></span>${n.read?'':'<span class="ddot" aria-label="Unread"></span>'}</button>`).join('')||`<div class="estate" style="padding:28px 16px"><span class="eico">${I.bell}</span><b>${tab==='unread'?'You’re all caught up':'No notifications yet'}</b><p>${tab==='unread'?'Nothing new since you last looked.':'Decisions waiting on you, answers to your questions, @mentions, replies and finished imports show up here.'}</p></div>`}</div></div>`})():''}</div>
 <div class="rel"><button class="av s30" style="background:${esc(m.color)};border:0;cursor:pointer" aria-label="Account menu" data-a="pop" data-v="user">${esc(m.ini)}</button>
 ${ui.pop==='user'?`<div class="pop${fr('pop')}" style="width:280px"><div class="lbl"><b style="color:var(--ink)">${esc(m.name)}</b><br>${esc(m.email||'')}</div><hr>
 <div class="lbl">Theme</div>${themePicker(false)}<hr>
 <button class="it" data-a="settings">${I.gear} Settings</button><button class="it" data-a="keys">${I.kbd} Keyboard shortcuts <kbd class="end">?</kbd></button><a class="it" href="${SOURCE_URL}" target="_blank" rel="noopener noreferrer">${I.fCode} Source code <span class="end muted t1">FSL</span></a><button class="it" data-a="signOut">${sv('<path d="M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3M10 17l-5-5 5-5M5 12h11"/>')} Sign out</button><hr>
 <div class="lbl">View as (demo)</div>${W.users.map(u=>`<button class="it" data-a="asUser" data-v="${u.id}"><span class="av s22" style="background:${esc(u.color)}">${esc(u.ini)}</span>${esc(u.name)}${u.id===S.me?'<span class="end">✓</span>':''}</button>`).join('')}</div>`:''}</div>
 </div></header>`;
}
const curWs=()=>S.wss.find(w=>w.id===S.cur);

/* ---------- sidebar ---------- */
function side(){
 const navChat=(v,label,icon,extra='')=>`<button class="nav navpanel ${ui.chatOpen?'open':''}" data-a="go" data-v="chat" aria-expanded="${!!ui.chatOpen}" aria-controls="chatpanel" title="${ui.chatOpen?'Close the chat panel':'Open chat in a side panel'}">${icon}<span class="grow">${label}</span>${extra}<span class="npi" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/><rect class="npf" x="15" y="4" width="6" height="16" rx="0" fill="currentColor" stroke="none"/></svg></span></button>`;
const nav=(v,label,icon,extra='')=>`<button class="nav ${ui.view===v?'on':''}" data-a="go" data-v="${v}">${icon}<span class="grow">${label}</span>${extra}</button>`;
 const w=waitingMe().length,wn=waitingMe().filter(decUnread).length,ur=Object.values(W.unread).reduce((x,y)=>x+y,0),ws=curWs();
 const brow=(b,drag,i=0)=>{const n=W.decisions.filter(d=>d.status==='open'&&toMe(d)&&decBoardId(d)===b.id&&!card(d.card)?.archived).length;
  return `<button class="nav bnav ${b.star?'starred':''} ${ui.view==='board'&&ui.board===b.id?'on':''}" style="--i:${i}" ${ui.view==='board'&&ui.board===b.id?'aria-current="page"':''} ${drag?`data-drag="board" data-id="${b.id}"`:''} data-a="board" data-v="${b.id}"><span class="dot" style="background:${esc(b.color)};border-radius:2px"></span><span class="grow ell">${esc(b.name)}</span>${isRO(b)?'<span class="rotag sm" title="Read-only on Free">Read-only</span>':''}<span class="sslot">${b.star?`<span class="sstar" aria-label="Starred">${I.starF}</span>`:''}<span class="smore" role="button" tabindex="0" data-a="pop" data-v="sm:${b.id}" aria-haspopup="menu" aria-label="${esc(b.name)} menu">${I.more}</span></span></button>`};
 const vb=vboards(),starred=vb.filter(b=>b.star),recent=W.recent.map(board).filter(b=>b&&!b.star&&canSee(b)).slice(0,5);
 if(S.prefs.secs.boards===undefined)S.prefs.secs.boards=true;
 const sec=(k,label,body,extra='')=>`<div class="row" style="gap:0"><button class="cap ${S.prefs.secs[k]?'':'closed'}" data-a="sec" data-v="${k}" aria-expanded="${!!S.prefs.secs[k]}"><span class="chev">${I.chev}</span>${label}</button>${extra}</div>${S.prefs.secs[k]?body:''}`;
 const otherWait=S.wss.filter(x=>x.id!==S.cur).reduce((n,x)=>n+waitingMe(S.data[x.id]).filter(decUnread).length,0);
 return `<nav class="side" aria-label="Workspace"><div class="slogo"><button class="logo" data-a="go" data-v="home" aria-label="Home">${LOGO}Kumiban</button></div>
 <div class="rel"><button class="wsbtn" data-a="pop" data-v="ws" aria-haspopup="menu" aria-label="Switch workspace"><span class="wsq" style="background:${esc(ws.color)}">${esc(initials(ws.name)[0])}</span><span class="grow"><b class="t2 ell" style="display:block">${esc(ws.name)}</b><span class="t1 muted">${esc(me().role)}${BILLING()?` · ${planLabel()}`:''}</span></span>${otherWait?`<span class="dot d-new" title="New decisions waiting on you in another workspace"></span>`:''}${I.chev}</button>
 ${ui.pop==='ws'?`<div class="pop left wspop${fr('pop')}" style="top:calc(100% - 2px)"><div class="lbl">Workspaces</div>${S.wss.map(x=>{const n=waitingMe(S.data[x.id]).filter(decUnread).length;return `<button class="it ${x.id===S.cur?'on':''}" data-a="ws" data-v="${x.id}"><span class="wsq s22" style="background:${esc(x.color)};width:22px;height:22px;font-size:11px">${esc(initials(x.name)[0])}</span><span class="grow ell">${esc(x.name)}</span>${n?`<span class="badge" aria-label="${n} new decision${n>1?'s':''}">${n}</span>`:''}${x.id===S.cur?'✓':''}</button>`}).join('')}<hr><button class="it" data-a="wsModal">${I.plus} Create workspace</button><button class="it" data-a="settings" data-v="workspace">${I.gear} Workspace settings</button></div>`:''}</div>
 ${curWs()?.boardsOff?'':nav('home','Home',I.home)}${nav('decisions','Decisions',I.decision,wn?`<span class="badge b" title="${wn} new waiting on you">${wn}</span>`:'')}${navChat('chat','Chat',I.chat,ur?`<span class="badge b">${ur}</span>`:'')}${nav('agents','Agents',I.bot)}
 ${curWs()?.boardsOff?'':sec('boards','Boards',`<div data-zone="boards" class="sbody${fr('sec-boards')}">${vb.map((b,i)=>brow(b,1,i)).join('')||`<div class="t1 muted" style="padding:4px 10px 8px">${isGuest()?'No boards shared with you yet.':'No boards yet.'}</div>`}</div>`,isGuest()?'':`<button class="btn ib ghost sm sadd" data-a="boardModal" aria-label="New board" title="New board">${I.plus}</button>`)}
 </nav>`;
}
const KEYS=[['Navigate cards','← ↑ → ↓ or J / K'],['Open card','Enter'],['Add card','N'],['Quick edit','E'],['Edit title','T'],['Archive card','C'],['Due date','D'],['Labels','L'],['Toggle label 1–9','1 – 9'],['Assign yourself','Space'],['Change owner','M'],['Move card to previous / next list',', and .  (or < >)'],['Filter cards','F'],['My cards','Q'],['Clear filters','X'],['Switch board','B'],['Search','⌘K or /'],['Toggle sidebar','['],['Undo','Z'],['Save text / send','⌘ Enter'],['Close menu or dialog','Esc'],['Show shortcuts','?']];
/* ---------- render ---------- */
function mainHTML(){const v=ui.view,bb=billingBanner(),vb=verifyBanner();return (vb?`<div class="bbwrap">${vb}</div>`:'')+(bb?`<div class="bbwrap">${bb}</div>`:'')+(v==='import'?importPage():v==='notfound'?notFoundView():v==='decisions'?decisionsView():v==='agents'?agentsView():v==='board'?boardView():homeView())}
function modalHTML(){
 const m=ui.modal,c=m==='card'&&card(ui.card);
 const h=c?cardModal(c):m==='settings'?settingsModal():m==='board'?boardModal():m==='ws'?wsModal():m==='archive'&&board(ui.board)?archiveModal():m==='keys'?keysModal():m==='switch'?switchModal():m==='share'?shareModal():m==='labels'?labelsModal():m==='onboard'?onboardModal():m==='dview'?dviewModal():m==='upgrade'?upgradeModal():m==='cancel'?cancelModal():m==='import'?importModal():m==='billSwitch'?billSwitchModal():'';
 return h?`<div class="scrim${fr('modal')}" data-a="scrim">${h}</div>`:'';
}
let prev={};
function render(){
 if(typeof dd!=='undefined'&&dd&&dd.started)return;
 if(ui.auth){closeXsel();prev={};$('#app').innerHTML=authView();ui.fresh.clear();renderToast();enhanceSelects();renderDev();const af=$('.auth [autofocus]'),bad=$('.auth [aria-invalid=true]');(bad||af)?.focus();return}
 {const now={modal:ui.modal+':'+(ui.card||''),pop:ui.pop+':'+(ui.popSub||''),view:ui.view+':'+(ui.view==='board'?ui.board:''),drawer:ui.drawer,set:ui.set+':'+(ui.conn?.step||'')+(ui.editAgent||'')};
  if(ui.modal&&now.modal!==prev.modal&&!(prev.modal||'').startsWith(ui.modal+':'))ui.fresh.add('modal');if(ui.pop&&now.pop!==prev.pop)ui.fresh.add('pop');if(now.view!==prev.view)ui.fresh.add('view');if(ui.drawer&&now.drawer!==prev.drawer)ui.fresh.add('drawer');if(now.set!==prev.set&&prev.modal===now.modal)ui.fresh.add('pane');prev=now}
 const cmL=$('.cm>.l')?.scrollTop,cmR=$('.cm>.r')?.scrollTop,sc=$('.scrim')?.scrollTop,ms=$('#msgs'),atBottom=!ms||ms.scrollHeight-ms.scrollTop-ms.clientHeight<40,cx=$('.cols')?.scrollLeft,pane=$('.set .pane')?.scrollTop;const dL=$('.dsplit>.list')?.scrollTop,dR=$('.dsplit>.detail')?.scrollTop,dDec=$('.dsplit')?.dataset.dec;
 const ae=document.activeElement,fid=ae?.id,caret=ae&&ae.selectionStart;
 const od=$('#dmmsgs'),dmS=od?{dm:ui.lastDm,top:od.scrollTop,h:od.scrollHeight,bottom:od.scrollHeight-od.scrollTop-od.clientHeight<60}:null;
 const drafts=[...document.querySelectorAll('form[data-draft] textarea')].filter(x=>x.value).map(x=>[x.form.dataset.draft,x.name,x.value]);closeXsel();
 const isb=ui.view==='board'&&!!board(ui.board);
 ui.chipTip=null;if(ui.view==='board'&&tipOn('decchip')&&board(ui.board)){const bb=board(ui.board);for(const col of bb.cols){const c=W.cards.find(x=>x.board===bb.id&&x.col===col.id&&!x.archived&&openDecs(x.id).some(toMe));if(c){ui.chipTip=c.id;break}}}
 document.documentElement.style.setProperty('--cpw',(S.prefs.cpw||400)+'px');const cpWasOpen=!!document.querySelector('.chatpanel');ui.cpEnter=!!ui.chatOpen&&!cpWasOpen;document.documentElement.classList.toggle('cp-open',!!ui.chatOpen);
 $('#app').innerHTML=`<div class="shell ${S.prefs.side?'':'noside'} ${ui.mside?'mside':''} ${ui.chatOpen?'cpopen':''}">${ui.mside?'<div class="mscrim" data-a="side"></div>':''}${side()}<div class="col2">${topBar()}<main class="main${isb?' isboard':''}${isb&&isRO(board(ui.board))?' ro':''}${isb&&bgOf(board(ui.board))?.dark?' darkbg':''}${fr('view')}" id="main" style="${ui.view==='board'&&board(ui.board)?'--bc:'+esc(board(ui.board).color)+(isb&&bgOf(board(ui.board))?';background:'+bgOf(board(ui.board)).css:''):''}">${mainHTML()}</main></div>${ui.chatOpen?`<aside class="chatpanel ${ui.cpEnter?'enter':''}" aria-label="Chat"><div class="cpsplit" role="separator" aria-orientation="vertical" aria-label="Resize chat" tabindex="0" title="Drag to resize · double-click to reset"></div>${chatView()}</aside>`:''}</div>`+drawer()+modalHTML()+(ui.viewer?`<div class="scrim top2" data-a="closeViewer">${viewerModal()}</div>`:'')+(ui.confirm?confirmModal():'')+'<div id="toast"></div>';
 ui.fresh.clear();
 if(sc!=null&&$('.scrim'))$('.scrim').scrollTop=sc;if(cmL!=null&&$('.cm>.l'))$('.cm>.l').scrollTop=cmL;if(cmR!=null&&$('.cm>.r'))$('.cm>.r').scrollTop=cmR;if(pane&&$('.set .pane'))$('.set .pane').scrollTop=pane;if(dL!=null&&$('.dsplit>.list'))$('.dsplit>.list').scrollTop=dL;if(dR!=null&&$('.dsplit>.detail')&&$('.dsplit')?.dataset.dec===dDec)$('.dsplit>.detail').scrollTop=dR;
 if(cx&&$('.cols'))$('.cols').scrollLeft=cx;
 const m2=$('#msgs');if(m2&&atBottom)m2.scrollTop=m2.scrollHeight;
 const d2=$('#dmmsgs');if(d2){if(dmS&&dmS.dm===ui.dm&&(dmS.bottom||ui.forceBottom)&&d2.scrollHeight>dmS.h+4&&!matchMedia('(prefers-reduced-motion: reduce)').matches){d2.scrollTop=dmS.top;requestAnimationFrame(()=>d2.scrollTo({top:d2.scrollHeight,behavior:'smooth'}));ui.newBelow=false}else if(dmS==null||dmS.dm!==ui.dm||dmS.bottom||ui.forceBottom){d2.scrollTop=d2.scrollHeight;ui.newBelow=false}else{d2.scrollTop=dmS.top;if(d2.scrollHeight>dmS.h+4&&!ui.newBelow){ui.newBelow=true;setTimeout(render,0)}}ui.forceBottom=false;d2.onscroll=()=>{if(ui.newBelow&&d2.scrollHeight-d2.scrollTop-d2.clientHeight<40){ui.newBelow=false;$('.newbelow')?.remove()}}}
 $$('.side .pop').forEach(p=>{const a=(p.parentElement.closest('.rel')||p.parentElement).getBoundingClientRect(),w=Math.max(a.width,p.offsetWidth,240);p.style.position='fixed';p.style.top=Math.round(a.bottom+4)+'px';p.style.left=Math.round(Math.min(a.left,innerWidth-w-8))+'px';p.style.right='auto';p.style.width=w+'px';p.style.minWidth='0';p.style.zIndex='80'});
 drafts.forEach(([k,n,v])=>{const f=document.querySelector(`form[data-draft="${k}"]`);if(f&&f.elements[n]&&!f.elements[n].value){f.elements[n].value=v;f.classList.add('has')}});
 {let q=$('#qeHost');if(!q){q=document.createElement('div');q.id='qeHost';document.body.appendChild(q)}q.innerHTML=ui.qe?quickEdit():'';if(ui.qe&&ui.qeFocus){const t=$('#qeT');if(t){t.focus();t.select()}ui.qeFocus=false}}
 enhanceSelects();
 if(fid&&['q','fq','swq','aq','cmt','dnote','dmIn','refq'].includes(fid)){const el=$('#'+fid);if(el){el.focus();try{el.setSelectionRange(caret,caret)}catch(_){}}}
 if(ui.adding)$('form[data-f=addCard] textarea')?.focus();
 {const ct=$('#ctitle');if(ct){ct.style.height='auto';ct.style.height=ct.scrollHeight+'px'}}
 renderDev();
 {const wp=$('.wspop'),wb=$('.wsbtn');if(wp&&wb&&innerWidth>760){const r=wb.getBoundingClientRect();wp.style.left=r.left+'px';wp.style.top=(r.bottom+4)+'px';wp.style.width=Math.max(r.width,220)+'px'}}{let ph=$('#popHost');if(!ph){ph=document.createElement('div');ph.id='popHost';document.body.appendChild(ph)}const sb=ui.pop&&ui.pop.startsWith('sm:')?board(ui.pop.slice(3)):null;ph.innerHTML=sb&&!ui.auth?boardMini(sb,'sm','sidepop'):'';const sp=ph.firstElementChild;if(sp){const row=$(`.side .bnav[data-v="${CSS.escape(sb.id)}"]`);if(innerWidth>760&&row){const r=row.getBoundingClientRect(),h=sp.offsetHeight;sp.style.left=(r.right+8)+'px';sp.style.top=Math.max(8,Math.min(r.top-6,innerHeight-h-8))+'px'}else sp.classList.add('sheet')}}
 if(ui.renBoard){const i=$('form[data-f=renBoard] input');if(i&&document.activeElement!==i){i.focus();i.select()}}
 if(ui.renCol){const i=$('form[data-f=renCol] input');if(i&&document.activeElement!==i){i.focus();i.select()}}
 renderToast();
}
function roSnap(){const o={};roBoards().forEach(id=>{const b=board(id);o[id]=JSON.stringify([{...b,star:0},W.cards.filter(c=>c.board===id)])});return o}
function commit(){
 if(ui.roPrev&&ui.roWs===S.cur&&ui.goodW){const now=roSnap();if(Object.keys(ui.roPrev).some(id=>board(id)&&now[id]!==undefined&&now[id]!==ui.roPrev[id])){S.data[S.cur]=JSON.parse(ui.goodW);sync();toast('This board is read-only on the Free plan. Upgrade to edit it.')}}
 save();render();ui.goodW=JSON.stringify(W);ui.roPrev=roSnap();ui.roWs=S.cur}
Object.assign(act,{side(){if(innerWidth<=760){ui.mside=!ui.mside;render();return}S.prefs.side=!S.prefs.side;commit()}});
Object.assign(act,{theme(v){S.prefs.theme=v;applyTheme();commit()}});
Object.assign(act,{star(v){const b=board(v);b.star=!b.star;commit();toast(b.star?`Starred ${b.name}`:`Unstarred ${b.name}`)}});
{const _r=render;render=function(){_r.apply(this,arguments);try{placeChipTip()}catch(e){}}}
const _render5=render;
render=function(){_render5();
 if(ui.routed&&!ui.auth){const h=hashNow();if(h&&location.hash.slice(1)!==h){try{history.replaceState(null,'','#'+h)}catch(_){}ui.lastHash=h;ui.lastRouted=h}}
 waitTick()};

/* ---------- Hidden sidebar: how it comes back ---------- */
document.addEventListener('keydown',e=>{if(e.key==='['&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName||'')&&!document.activeElement?.isContentEditable&&innerWidth>760){setTimeout(()=>{if(!S.prefs.side)toast('Sidebar hidden. Press [ or the ☰ button to bring it back.')},0)}});
const _render6=render;render=function(){_render6();try{chipKbLinks()}catch(_){}};

/* ---------- top-level overlays for build 6 dialogs ---------- */
const _modalHTML6=modalHTML;
modalHTML=function(){return _modalHTML6()+(ui.tokOnce?tokenOnceModal():'')+(ui.crop?cropModal():'')+(ui.repo&&board(ui.repo)?repoModal():'')+(ui.delcol?delColModal():'')};
const _render7=render;render=function(){if(ui.modal!=='import'&&ui.p10m)ui.p10m=null;return _render7.apply(this,arguments)};
const _render31=render;render=function(){const r=_render31.apply(this,arguments);const s=ui.skel;if(!s)return r;
 if(s.kind==='card'){const m=document.querySelector('.scrim .modal');if(m)m.innerHTML=skHtml('card')}
 else if(s.kind==='chat'){const c=document.querySelector('.chatpanel .detail.chat')||document.querySelector('.detail.chat');if(c)c.innerHTML=skHtml('chat')}
 else if(s.kind==='settings'||String(s.kind).startsWith('settings-')){const t=document.querySelector('.scrim .modal .set > .pane');if(t)t.innerHTML=skHtml(s.kind)}
 else{const m=document.getElementById('main');if(m){m.innerHTML=skHtml(s.kind);m.scrollTop=0}}
 if(s.kind!=='chat')document.querySelectorAll('.tipbub').forEach(x=>x.remove());
 return r};
const _mainHTML8=mainHTML;
mainHTML=function(){if(ui.view==='agentpage'&&agent(ui.editAgent)){ui.conn=null;return `<div class="agpage">${setAgents().replace('data-a="connBack">‹ Agents</button>','data-a="go8" data-v="agents">‹ Agents</button>')}</div>`}
 if(ui.view==='memory')return memoryView();if(ui.view==='usage'&&typeof usageView==='function'&&usageOn())return usageView();return _mainHTML8()};
{const _r=render;render=function(){const r=_r.apply(this,arguments);
 const ob=document.querySelector('form[data-f="obWs"] label.f');if(ob&&!document.getElementById('slugOb-line')&&!document.getElementById('slugOb')){const n=ob.querySelector('input[name=wname]');if(n&&!ui.slug.slugObTouched)ui.slug.slugOb=slugify(n.value);ob.insertAdjacentHTML('afterend',slugUnder('slugOb'))}
 const su=document.querySelector('input[name="ws"]');if(su&&su.closest('label')&&!document.getElementById('slugSu-line')&&!document.getElementById('slugSu')){if(!ui.slug.slugSuTouched)ui.slug.slugSu=slugify(su.value);su.closest('label').insertAdjacentHTML('afterend',slugUnder('slugSu'))}
 return r}}

/* ---------- Build 11 · B · Switch board quick switcher (restored; the billing dialog is billSwitchModal) ---------- */
function switchModal(){const q=(ui.swq||'').trim().toLowerCase(),bs=vboards().filter(b=>!q||b.name.toLowerCase().includes(q)).sort((a,b)=>(b.star?1:0)-(a.star?1:0)),at=Math.min(ui.swSel||0,Math.max(0,bs.length-1));
 return `<div class="modal tiny swdlg" role="dialog" aria-modal="true" aria-label="Switch board"><div class="swin"><input class="in" id="swq" data-c="swq" value="${esc(ui.swq||'')}" placeholder="Jump to a board…" aria-label="Find a board" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="sw-list" ${bs[at]?`aria-activedescendant="sw-${at}"`:''}></div><div class="swlist" id="sw-list" role="listbox" aria-label="Boards">${bs.map((b,i)=>`<button type="button" id="sw-${i}" role="option" aria-selected="${i===at}" tabindex="-1" class="swit ${i===at?'on':''}" data-a="board" data-v="${b.id}"><span class="dot" style="background:${esc(b.color)};border-radius:2px"></span><span class="grow ell">${esc(b.name)}</span>${b.star?`<span class="swstar" aria-label="Starred">${I.starF}</span>`:''}</button>`).join('')||'<div class="empty swnone">No boards match</div>'}</div></div>`}
document.addEventListener('input',e=>{if(e.target.id==='swq')ui.swSel=0},true);
document.addEventListener('keydown',e=>{if(e.target.id!=='swq'||(e.key!=='ArrowDown'&&e.key!=='ArrowUp'))return;e.preventDefault();const n=document.querySelectorAll('.swlist .swit').length;if(!n)return;ui.swSel=((ui.swSel||0)+(e.key==='ArrowDown'?1:-1)+n)%n;render()});
// B does nothing where there are no boards (Decisions-first workspace)
document.addEventListener('keydown',e=>{if(e.key.toLowerCase()==='b'&&!ui.modal&&!/INPUT|TEXTAREA|SELECT/.test(e.target.tagName||'')&&!e.target.isContentEditable&&!vboards().length){e.stopImmediatePropagation();e.preventDefault()}},true);

/* ---------- Build 11 · Decisions-first workspaces: the search field names what it finds ---------- */
{const _tb=topBar;topBar=function(){const h=_tb();return curWs()?.boardsOff?h.replace(`Search ${esc(curWs().name)}`,'Search decisions and agents'):h}}

/* ---------- Build 12 · bell marks for the 1.12.0 types: card moved, due, spending limit ---------- */
// card_moved: "<who> moved PAY-12 to <list>" (arrow); due: "PAY-12 is due tomorrow" / "is overdue" (calendar); limit:
// "<agent> hit its spending limit" (alert, in the --bad colours: it's a problem, the agent stopped). Clicking a limit row opens Manage agent.
const NF_IC={card_moved:sv('<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',12),due:sv('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16"/>',12),limit:sv('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><circle cx="12" cy="16.5" r=".6" fill="currentColor"/>',12)};
{const _tb=topBar;topBar=function(){let h=_tb();if(ui.pop!=='notif')return h;for(const k in NF_IC)h=h.split(`<span class="nfic t-${k}">${I.decision}</span>`).join(`<span class="nfic t-${k}">${NF_IC[k]}</span>`);
 W.notifs.forEach(n=>{if(n.type==='limit'&&n.agent&&agent(n.agent))h=h.split(`<span class="ag s30">${I.bell}</span><span class="nfic t-limit">`).join(`${av(A(n.agent),'s30')}<span class="nfic t-limit">`)});return h}}
{const _n=act.notif;act.notif=function(v){const n=W.notifs[+v];if(n&&n.type==='limit'&&n.agent&&agent(n.agent)){n.read=true;ui.pop=null;save();act.go('agents');act.manageAgent(n.agent);return}return _n(v)}}

/* design update 2026-12-17 · a board with a background gets "hasbg" (with "darkbg" as before), so Crisp can give its lists a surface there */
{const _r=render;render=function(...a){const out=_r.apply(this,a);const m=document.getElementById('main');if(m){const on=ui.view==='board'&&board(ui.board)&&bgOf(board(ui.board));m.classList.toggle('hasbg',!!on)}return out}}

/* ---------- design update 2026-12-20 · keyboard shortcuts: one key per cap ---------- */
// Each key is its own cap; keys pressed together sit side by side with no gap word; alternatives are joined by a muted
// "or"; a range is "1 – 9" with the dash outside the caps. Key names stay words where the key has one (Enter, Space, Esc).
const KEYCAPS={'← ↑ → ↓ or J / K':[['←','↑','→','↓'],['J','K']],', and .  (or < >)':'pair','⌘K or /':[['⌘','K'],['/']],'⌘ Enter':[['⌘','Enter']],'1 – 9':'range'};
function keyCaps(v){const m=KEYCAPS[v],cap=k=>`<kbd>${esc(k)}</kbd>`;if(m==='range')return `<span class="kcaps">${cap('1')}<span class="kor">–</span>${cap('9')}</span>`;if(m==='pair')return `<span class="kcaps">${cap(',')}<span class="kor">/</span>${cap('.')}</span>`;
 const alts=m||[[v]];return `<span class="kcaps">${alts.map(a=>a.map(cap).join('')).join('<span class="kor">or</span>')}</span>`}
{const _r=render;render=function(){const out=_r.apply(this,arguments);const m=document.querySelector('.modal[aria-label="Keyboard shortcuts"], .modal');if(m&&/<b>Keyboard shortcuts<\/b>/.test(m.innerHTML)&&!m.querySelector('.kcaps'))m.querySelectorAll('.row.t3>kbd').forEach(k=>{k.outerHTML=keyCaps(k.textContent)});return out}}
