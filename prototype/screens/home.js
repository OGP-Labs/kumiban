// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/home.js · see prototype/README.md
const waitingMe=(w=W)=>w.decisions.filter(d=>d.status==='open'&&!d.archived&&d.to.type==='user'&&d.to.id===S.me&&(()=>{const c=d.card?w.cards.find(x=>x.id===d.card):null;if(d.card&&(!c||c.archived))return false;const b=w.boards.find(x=>x.id===(c?c.board:d.board));if(!b)return false;const u=w.users.find(x=>x.id===S.me);if(!u)return false;return u.role==='Guest'?(b.members||[]).includes(S.me):b.visibility!=='private'||(b.members||[]).includes(S.me)})());

/* ---------- home ---------- */
function tile(b,i=0,sec='a'){const mk='tm:'+sec+':'+b.id;const cs=W.cards.filter(c=>c.board===b.id&&!c.archived),w=W.decisions.filter(d=>d.status==='open'&&toMe(d)&&!d.archived&&decBoardId(d)===b.id&&!card(d.card)?.archived).length,wnew=W.decisions.filter(d=>decUnread(d)&&toMe(d)&&decBoardId(d)===b.id&&!card(d.card)?.archived).length,ags=[...new Set(cs.flatMap(c=>c.agents))];
 return `<div class="btile" style="--i:${i}" role="button" tabindex="0" data-a="board" data-v="${b.id}" data-drag="board" data-id="${b.id}" aria-label="Open ${esc(b.name)}"><div class="band" style="background:${bgOf(b)?.css||esc(b.color)}"></div><div class="tacts">${b.star?`<span class="tstar" title="Starred" aria-label="Starred">${I.starF}</span>`:''}<div class="rel"><button class="tmore" data-a="pop" data-v="${mk}" aria-haspopup="menu" aria-expanded="${ui.pop===mk}" aria-label="${esc(b.name)} menu">${I.more}</button>${ui.pop===mk?boardMini(b,'tm'):''}</div></div>
 <div class="bd"><b class="t4 row" style="padding-right:30px;gap:8px"><span class="bsq" style="background:${esc(b.color)}"></span>${esc(b.name)}${b.visibility==='private'?`<span class="muted" title="Private board">${I.lock}</span>`:''}${isRO(b)?'<span class="rotag">Read-only</span>':''}</b>${w?`<div class="row t1 muted" style="margin-top:2px"><span class="badge2 b-dec" title="${pl(w,'decision')} waiting on you${wnew?` (${wnew} new)`:''}" aria-label="${pl(w,'decision')} waiting on you">${I.decision}${pl(w,'decision')}</span></div>`:''}${tileFoot(b,cs,ags)}</div></div>`}
function tileFoot(b,cs,ags){const n=cs.length,last=Math.max(0,...cs.flatMap(c=>(c.log||[]).map(x=>x.at||0)),...cs.map(c=>c.createdAt||0)),ppl=[...new Set(cs.map(c=>c.owner).filter(Boolean))],ss=typeof boardSessions==='function'?boardSessions(b.id):[];
 const avs=[...ppl.slice(0,3).map(u=>av(U(u),'s22')),...ags.slice(0,Math.max(0,4-Math.min(ppl.length,3))).map(a=>av(A(a),'s22'))].join('');
 const upd=last?(ago(last)==='just now'?'updated just now':`updated ${ago(last)}`):'';
 return `<div class="tfoot">${ss.length?`<div class="row t1 twork"><span class="wdot"></span>${ss.length===1?`${esc(ss[0].a.name)} is working here`:`${ss.length} agents working here`}</div>`:''}<div class="row t1 muted" style="gap:8px;min-height:22px"><span class="grow ell">${n?(upd?upd[0].toUpperCase()+upd.slice(1):'No activity yet'):'No cards yet'}</span><span class="row tavs" style="gap:0">${avs}</span></div></div>`}
function gsPanel(){
 if(isGuest()||(S.prefs.gsHide||{})[S.cur])return '';
 const steps=[[W.cards.length>0,'Add your first card','Open a board and press N, or click “Add a card”.','gsCard'],[W.users.length>1,'Invite your team','People are free on every plan.','gsInvite'],[W.agents.length>0,'Connect an agent','Claude Code, Cursor or any MCP client, in about a minute.','connect']];
 const done=steps.filter(s=>s[0]).length;if(done===steps.length)return '';
 return `<section class="box gs"><div class="row"><h3 class="grow" style="margin:0">Get started · ${done} of ${steps.length}</h3><button class="addc" data-a="gsHide">Hide</button></div><div class="gsbar"><i style="width:${done/steps.length*100}%"></i></div>
 ${steps.map(([ok,t,d,a])=>`<button class="gsrow ${ok?'ok':''}" ${ok?'disabled':`data-a="${a}"`}><span class="gsck">${ok?sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',12):''}</span><span class="grow"><b>${t}</b><span>${d}</span></span>${ok?'':I.chev.replace('<svg','<svg style="transform:rotate(-90deg)"')}</button>`).join('')}</section>`;
}
function homeView(){
 const w=waitingMe(),q=ui.q.trim().toLowerCase(),bs=vboards().filter(b=>!q||b.name.toLowerCase().includes(q)),st=bs.filter(b=>b.star);
 return `<div class="row wrap" style="justify-content:space-between;align-items:flex-end"><div><div class="eyebrow">${esc(curWs().name)}</div><h1 style="margin-top:4px">Home</h1></div>${isGuest()?'':`<button class="btn pri" data-a="boardModal">${I.plus} New board</button>`}</div>
 ${gsPanel()}
 ${w.length?(()=>{const open=S.prefs.homeWait!==false,all=!!S.prefs.homeWaitAll,ws=w.slice().sort((a,b)=>(decUnread(b)-decUnread(a))||(a.createdAt-b.createdAt)),N=all?8:3,shown=ws.slice(0,N),un=w.filter(decUnread).length;
  return `<section class="box wbox ${open?'':'closed'}"><button class="whead" data-a="homeWait" aria-expanded="${open}"><span class="chev">${I.chev}</span><span class="evdec">${I.decision}</span><h3><span class="bwl">Decisions waiting on you</span><span class="bws">Waiting on you</span></h3><span class="t2 muted">${w.length}</span>${un?`<span class="newtag">${un} new</span>`:''}<span class="end t1 muted">${open?'':'Oldest waiting '+ago(ws.slice().sort((a,b)=>a.createdAt-b.createdAt)[0].createdAt)}</span></button>
  ${open?`<div class="wlist${fr('wait')}">${shown.map((d,i)=>`<button class="drow ${decUnread(d)?'unread':''}" style="--i:${i}" data-a="openDec" data-v="${d.id}"><span class="ddot ${decUnread(d)?'':'no'}"></span>${av(d.from)}<span class="grow dtx"><span class="dtitle">${esc(d.title)}</span><span class="t1 muted ell">${esc(who(d.from).name)} · <span class="mono">${esc(decRefLabel(d))}</span> · ${esc(board(decBoardId(d))?.name||'')}</span></span><span class="t1 muted wage" title="Waiting since ${hm(d.createdAt)}">${ago(d.createdAt)}</span></button>`).join('')}
  <div class="wfoot">${w.length>3?`<button class="addc" data-a="homeWaitAll">${all?'Show fewer':`Show ${Math.min(w.length,8)-3} more`}</button>`:'<span></span>'}<button class="addc" style="color:var(--ink)" data-a="go" data-v="decisions">${w.length>N?`All ${w.length} in Decisions`:'Open Decisions'} →</button></div></div>`:''}</section>`})():''}
 ${st.length?`<section class="stack"><h2 class="t2 muted b">Starred boards</h2><div class="bgrid" data-zone="boards">${st.map((b,i)=>tile(b,i,'s')).join('')}</div></section>`:''}
 <section class="stack"><h2 class="t2 muted b">All boards · ${bs.length}</h2><div class="bgrid" data-zone="boards">${bs.map((b,i)=>tile(b,i,'a')).join('')}</div>${isGuest()?'':`<div class="bgrid" style="margin-top:-4px"><button class="btile new" data-a="boardModal">${I.plus} Create board</button></div>`}${isGuest()&&!bs.length?'<div class="empty">You haven\'t been added to any boards in this workspace yet.</div>':''}</section>`;
}
Object.assign(act,{homeWait(){S.prefs.homeWait=S.prefs.homeWait===false;if(S.prefs.homeWait!==false)ui.fresh.add('wait');commit()}});
Object.assign(act,{homeWaitAll(){S.prefs.homeWaitAll=!S.prefs.homeWaitAll;ui.fresh.add('wait');commit()}});
Object.assign(act,{gsHide(){S.prefs.gsHide=S.prefs.gsHide||{};S.prefs.gsHide[S.cur]=true;commit()}});

/* ---------- Build 10 (SPEC §11g item 14) · Home: Cards that need you, Recently opened ---------- */
const NY_CAP=5;
function needsYou(){const vis=new Set(vboards().map(b=>b.id)),t=today().getTime();
 return W.cards.filter(c=>c.owner===S.me&&!c.archived&&!c.done&&vis.has(c.board)&&!(board(c.board)&&lastCol(c)))
  .sort((a,b)=>{const da=pd(a.due),db=pd(b.due);if(da&&db)return da-db;if(da)return -1;if(db)return 1;
   const la=Math.max(0,...(a.log||[]).map(x=>x.at||0)),lb=Math.max(0,...(b.log||[]).map(x=>x.at||0));return lb-la})}
function nyRow(c,i){const b=board(c.board),col=b&&b.cols.find(x=>x.id===c.col);
 return `<button class="nyrow" style="--i:${i}" data-a="openCard" data-v="${c.id}"><span class="mono t1 nyref">${esc(c.id)}</span><span class="grow ell nytitle">${esc(c.title)}</span>${c.due?dueChip(c):''}<span class="t1 muted ell nywhere hide-m">${col?esc(col.name)+' · ':''}<span class="bsq" style="background:${esc(b?.color||'var(--mut)')}"></span>${esc(b?.name||'')}</span></button>`}
function needsYouBox(){if(isGuest())return'';const L=needsYou(),more=!!S.prefs.nyMore;if(!W.cards.length)return'';
 return `<section class="stack nybox" aria-labelledby="ny-h"><h2 class="t2 muted b" id="ny-h">Cards that need you${L.length?` · ${L.length}`:''}</h2>
 ${L.length?`<div class="box nylist">${L.slice(0,more?undefined:NY_CAP).map(nyRow).join('')}${L.length>NY_CAP?`<div class="wfoot"><button class="addc" data-a="nyMore" aria-expanded="${more}">${more?'Show fewer':`Show ${L.length-NY_CAP} more`}</button><span></span></div>`:''}</div>`
  :`<div class="box nyempty t2 muted">No open cards of yours. Cards you own show here, soonest due first.</div>`}</section>`}
function recentBox(){const all=vboards(),ids=((S.prefs.recentB||{})[S.cur]||[]).filter(id=>all.some(b=>b.id===id)).slice(0,4);
 if(all.length<=4||ids.length<2||ui.q.trim())return'';
 return `<section class="stack"><h2 class="t2 muted b">Recently opened</h2><div class="bgrid" data-zone="recent">${ids.map((id,i)=>tile(board(id),i,'r')).join('')}</div></section>`}
{const _hv=homeView;homeView=function(){const h=_hv(),i=h.indexOf('<section class="stack"><h2 class="t2 muted b">');const add=needsYouBox()+recentBox();return i<0?h+add:h.slice(0,i)+add+h.slice(i)}}
Object.assign(act,{nyMore(){S.prefs.nyMore=!S.prefs.nyMore;commit()}});
{const _b=act.board;act.board=function(v){const r=_b.apply(this,arguments);if(board(v)&&canSee(board(v))){S.prefs.recentB=S.prefs.recentB||{};const L=(S.prefs.recentB[S.cur]||[]).filter(x=>x!==v);L.unshift(v);S.prefs.recentB[S.cur]=L.slice(0,8);save()}return r}}
// seed: two boards opened recently, so the demo shows the row
(function(){if(S.prefs&&!S.prefs.recentSeed){S.prefs.recentSeed=1;S.prefs.recentB=S.prefs.recentB||{};Object.keys(S.data||{}).forEach(k=>{const w=S.data[k];if(w&&(w.boards||[]).some(b=>b.id==='pay'))S.prefs.recentB[k]=['pay','sec','mob']})}})();

/* ---------- Build 11 (SPEC §11h item 2) · Home: Archived boards link and dialog ---------- */
{const _hv=homeView;homeView=function(){const h=_hv();if(isGuest()||curWs()?.boardsOff||ui.q.trim())return h;return h+`<div class="harchw"><button type="button" class="addc harch" data-a="archBoards">${I.archive} Archived boards</button></div>`}}
function archBoardsModal(){const L=W.boards.filter(b=>b.archived&&canSee(b));
 return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="Archived boards">${mhead('Archived boards')}<div class="dlgb" style="padding:var(--s-md) var(--s-2xl) var(--s-2xl)">${ui.archFail?skError('rows'):L.length?`<ul class="arlist">${L.map(b=>`<li class="arli"><span class="dot" style="background:${esc(b.color)};border-radius:2px"></span><span class="who">${esc(b.name)}</span><button type="button" class="btn sm" data-a="restoreBoard" data-v="${b.id}">Restore</button>${canDelBoard(b)?`<button type="button" class="btn sm ghost danger" data-a="delArchBoard" data-v="${b.id}">Delete</button>`:''}</li>`).join('')}</ul>`:'<p class="muted" style="margin:0">No archived boards.</p>'}</div></div>`}
Object.assign(act,{
 archBoards(){ui.p10m={k:'archBoards'};ui.modal='import';render()},
 restoreBoard(v){const b=board(v);if(!b)return;b.archived=false;commit();toast(`Restored ${b.name}.`)},
 delArchBoard(v){const b=board(v);if(!b)return;const s=snap();W.boards=W.boards.filter(x=>x!==b);W.cards=W.cards.filter(c=>c.board!==v);commit();toast(`${b.name} deleted`,s)}});
P10M.archBoards=archBoardsModal;
