// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/board.js · see prototype/README.md
const decVis=d=>d.card?!!(card(d.card)&&vcard(card(d.card))):!!(board(d.board)&&canSee(board(d.board)));
const mentionedUsers=(t,bid)=>W.users.filter(u=>u.id!==S.me&&new RegExp('@'+first(u.name).replace(/[.*+?^${}()|[\]\\]/g,'')+'\\b','i').test(t)&&canSee(board(bid),u.id));

/* ---------- board ---------- */
function matches(c){
 const f=ui.filt,q=f.q.trim().toLowerCase();
 if(q&&!(c.title+' '+c.id+' '+c.labels.join(' ')+' '+c.desc).toLowerCase().includes(q))return false;
 if(f.waiting&&!openDecs(c.id).length)return false;
 if(f.mine&&!(c.owner===S.me||openDecs(c.id).some(toMe)))return false;
 if(f.overdue){const d=pd(c.due);if(!(d&&d<today()&&!lastCol(c)))return false}
 if(f.urgent&&!(c.pri==='Urgent'||c.pri==='High'))return false;
 if(f.owner&&c.owner!==f.owner)return false;
 if(f.agent&&!c.agents.includes(f.agent))return false;
 if(f.labels.length&&!f.labels.some(l=>c.labels.includes(l)))return false;
 return true;
}
const busyAgent=c=>c.agents.map(agent).find(a=>a&&a.busy&&!a.paused&&a.doing.startsWith(c.id));
const agWork=a=>{if(!a||!a.busy||a.paused||!a.doing)return null;if((a.sessions||[]).length&&!a.sessions.some(sessLive))return null;const i=a.doing.indexOf(' · '),id=i>0?a.doing.slice(0,i):a.doing,c=W.cards.find(x=>x.id===id&&!x.archived);return c?{card:c,note:i>0?a.doing.slice(i+3):''}:null};
const cardWorkers=c=>W.agents.filter(a=>agWork(a)?.card.id===c.id);
function cardHTML(c){
 const wks=cardWorkers(c),ods=openDecs(c.id),mine=ods.find(toMe),other=ods.find(d=>!toMe(d)),it=items(c),ck=it.length,dn=it.filter(x=>x.done).length;
 const d=pd(c.due);let due='';if(d){const diff=Math.round((d-today())/D),txt=d.toLocaleDateString('en-US',{month:'short',day:'numeric'}),cls=c.done?'b-ok':diff<0?'b-bad':'';/* design update 2026-12-20: due soon is neutral; the words say it (SPEC §11l) */const soon=!c.done&&diff>=0&&diff<=1?(diff===0?'Today':'Tomorrow'):'';due=`<span class="badge2 ${cls?'pill '+cls:''}" title="${c.done?'Complete':diff<0?'Overdue':soon?'Due '+soon.toLowerCase()+' · '+txt:'Due'}">${I.clock}${soon||txt}</span>`}
 return `<article class="card${c.done?' done':''}${ui.kbSel===c.id?' sel':''}${fr('card:'+c.id)}" data-drag="card" data-id="${esc(c.id)}" data-a="openCard" data-v="${esc(c.id)}" tabindex="0" aria-label="${esc(c.title)}">
 ${c.labels.length?`<div class="lbars">${c.labels.map(n=>lbar(n,c.board)).join('')}</div>`:''}
 <div class="ctop">${ringBtn(c)}<div class="ctitle">${esc(c.title)}</div></div>${isRO(board(c.board))?'':`<button class="cedit" data-a="qeOpen" data-v="${esc(c.id)}" aria-label="Edit card" title="Edit card (E)">${I.edit}</button>`}
 <div class="badges">${c.pri?`<span class="badge2 ${c.pri==='Urgent'?'pill b-bad':''}" title="Priority">${sv('<path d="M5 21V4h11l-2 4 2 4H5"/>',12)}${esc(c.pri)}</span>`:''}${mine?`<button class="badge2 b-dec" style="border:0;cursor:pointer" data-a="openDec" data-v="${mine.id}" title="Decision waiting on you: ${esc(mine.title)}" aria-label="${(()=>{const n=W.decisions.filter(d=>d.card===c.id&&d.status==='open'&&!d.archived&&toMe(d)).length;return n>1?n+' decisions waiting on you':'Decision waiting on you'})()}">${I.decision}${(()=>{const n=W.decisions.filter(d=>d.card===c.id&&d.status==='open'&&!d.archived&&toMe(d)).length;return n>1?n:''})()}</button>`:other?`<button class="badge2 b-dec" style="border:0;cursor:pointer" data-a="openDec" data-v="${other.id}" title="Decision waiting on ${esc(who(other.to).name)}: ${esc(other.title)}">${I.decision}${esc(first(who(other.to).name))}</button>`:''}${wks.length?`<span class="badge2 b-work" title="${esc(wks.map(a=>a.name+(agWork(a).note?': '+agWork(a).note:'')).join(' · '))}"><i class="wdot"></i>${wks.length>1?wks.length+' working':'Working'}</span>`:''}${due}${ck?`<span class="badge2 ${dn===ck?'pill b-ok':''}" title="Checklist items">${I.chk13}${dn}/${ck}</span>`:''}${c.comments.length?`<span class="badge2" title="${pl(c.comments.length,'comment')}">${I.cmt}${c.comments.length}</span>`:''}${c.files.length?`<span class="badge2" title="${pl(c.files.length,'file')}">${I.clip}${c.files.length}</span>`:''}${(c.links||[]).length?`<span class="badge2" title="${(c.links||[]).map(l=>linkInfo(l.url).label).join(', ')}">${sv('<path d="M10 14a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1M14 10a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1"/>',12)}${c.links.length}</span>`:''}${c.desc?`<span class="badge2" title="This card has a description">${I.desc}</span>`:''}
 <span class="avstack">${av(U(c.owner))}${[...new Set([...c.agents,...wks.map(a=>a.id)])].map(a=>av(A(a),wks.some(w=>w.id===a)?'wk':'')).join('')}</span></div>
 </article>`;
}
function filterPop(cs){
 const f=ui.filt,ags=[...new Set(cs.flatMap(c=>c.agents))];
 const tg=(k,l,key)=>`<label class="it"><input type="checkbox" data-c="fl" data-v="${k}" ${f[k]?'checked':''} style="accent-color:var(--acc)"> ${l}${key?`<kbd class="end">${key}</kbd>`:''}</label>`;
 return `<div class="pop${fr('pop')}" style="width:310px"><div class="ttl">Filter cards<button class="cl" data-a="pop" data-v="filter" aria-label="Close">${I.x}</button></div><div style="padding:2px 6px 6px"><input class="in sm" id="fq" data-c="fq" value="${esc(f.q)}" placeholder="Keyword" aria-label="Filter by keyword" style="width:100%"></div>
 ${tg('mine','My cards','Q')}${tg('waiting','Waiting on a decision')}${tg('overdue','Overdue')}${tg('urgent','High or urgent')}<hr>
 <div class="row" style="padding:4px 10px"><label class="t2 muted" for="fown" style="width:52px">Owner</label><select class="in sm grow" id="fown" data-c="fsel" data-v="owner"><option value="">Anyone</option>${W.users.map(u=>`<option value="${u.id}" ${f.owner===u.id?'selected':''}>${esc(u.name)}</option>`).join('')}</select></div>
 <div class="row" style="padding:4px 10px"><label class="t2 muted" for="fag" style="width:52px">Agent</label><select class="in sm grow" id="fag" data-c="fsel" data-v="agent"><option value="">Any</option>${ags.map(a=>`<option value="${a}" ${f.agent===a?'selected':''}>${esc(agent(a)?.name)}</option>`).join('')}</select></div><hr>
 <div class="lbl">Labels</div><div class="row wrap" style="padding:2px 10px 8px;gap:6px">${BL(ui.board).map(l=>`<button class="toggle ${f.labels.includes(l.n)?'on':''}" style="padding:3px 8px" data-a="flabel" data-v="${esc(l.n)}" aria-pressed="${f.labels.includes(l.n)}"><span class="dot" style="background:${esc(l.c)};border-radius:3px"></span>${esc(l.n)}</button>`).join('')}</div><hr>
 <button class="it" data-a="clearFilter">${I.x} Clear all filters <kbd class="end">X</kbd></button></div>`;
}
function boardMini(b,key,cls=''){const can=!isGuest();
 return `<div class="pop bmini ${cls}${fr('pop')}" role="menu" aria-label="${esc(b.name)} menu"><button class="it" data-a="board" data-v="${b.id}">${sv('<path d="M7 17L17 7M9 7h8v8"/>',15)} Open board</button>${can?`<button class="it" data-a="boardModal" data-v="${b.id}">${I.edit} Name, colour and visibility</button>`:''}<button class="it" data-a="bmShare" data-v="${b.id}">${I.users} Members and visibility</button>${can?`<button class="it" data-a="labelsModal" data-v="${b.id}">${I.tagi} Labels</button>`:''}<hr><button class="it" data-a="star" data-v="${b.id}">${b.star?I.starF:I.star} ${b.star?'Unstar':'Star'}</button>${can?`<button class="it" data-a="dupBoard" data-v="${b.id}">${I.dup} Copy board</button>`:''}${canDelBoard(b)?`<hr><button class="it danger" data-a="delBoard" data-v="${b.id}">${I.trash} Delete board</button>`:''}</div>`}
function boardMenu(b){
 const i=W.boards.indexOf(b),arch=W.cards.filter(c=>c.board===b.id&&c.archived).length;
 if(ui.popSub==='bg')return `<div class="pop${fr('pop')}" style="width:300px"><div class="ttl"><button class="bk" data-a="sub" data-v="" aria-label="Back">${I.back}</button>Background<button class="cl" data-a="pop" data-v="bm" aria-label="Close">${I.x}</button></div><div class="bgs">${BGS.map(g=>`<button class="${(!b.bgImg&&(b.bg||'')===g.id)?'on':''}" style="background:${g.css||`color-mix(in srgb,${esc(b.color)} 14%,var(--bg))`}" data-a="setBg" data-v="${g.id}" aria-label="${g.n||g.id}" title="${g.n||g.id}"></button>`).join('')}</div><hr><label class="it">${I.clip} Upload a photo<input type="file" accept="image/*" data-c="bgImg" class="sr"></label>${b.bgImg?`<button class="it" data-a="setBg" data-v="">${I.x} Remove photo</button>`:''}</div>`;
 if(ui.popSub==='bws')return `<div class="pop${fr('pop')}" style="width:260px"><div class="ttl"><button class="bk" data-a="sub" data-v="" aria-label="Back">${I.back}</button>Move to workspace<button class="cl" data-a="pop" data-v="bm" aria-label="Close">${I.x}</button></div>${S.wss.filter(x=>x.id!==S.cur).map(x=>`<button class="it" data-a="boardWs" data-v="${b.id}:${x.id}"><span class="wsq" style="width:20px;height:20px;font-size:10px;background:${esc(x.color)}">${esc(initials(x.name)[0])}</span>${esc(x.name)}</button>`).join('')}</div>`;
 return `<div class="pop${fr('pop')}" style="width:260px"><div class="ttl">Board menu<button class="cl" data-a="pop" data-v="bm" aria-label="Close">${I.x}</button></div>
 ${isGuest()?'':`<button class="it" data-a="boardModal" data-v="${b.id}">${I.edit} Name, colour and visibility</button>`}<button class="it" data-a="sub" data-v="bg"><span style="width:16px;height:16px;border-radius:4px;background:${bgOf(b)?.css||esc(b.color)};flex:none"></span> Change background</button><button class="it" data-a="chatBoard">${I.chat} Chat with an agent about this board</button><button class="it" data-a="drawer" data-v="activity">${I.activity} Activity</button><button class="it" data-a="archive">${I.archive} Archived items<span class="end t1 muted">${arch}</span></button><button class="it" data-a="labelsModal" data-v="${b.id}">${I.tagi} Labels</button><button class="it" data-a="share">${I.users} Members and visibility</button>${isAdmin()?`<button class="it" data-a="repoOpen" data-v="${b.id}">${LINK_IC.github} Linked repository<span class="end t1 muted mono ell" style="max-width:110px">${esc(b.repo?b.repo.split('/').pop():'None')}</span></button>`:''}<hr>
 <button class="it" data-a="star" data-v="${b.id}">${b.star?I.starF:I.star} ${b.star?'Unstar board':'Star board'}</button>${isGuest()?'':`<button class="it" data-a="dupBoard" data-v="${b.id}">${I.dup} Copy board</button>`}${!isGuest()&&canCreateIn(S.cur)&&moveTargets().length?`<button class="it" data-a="mvWs" data-v="${b.id}">${I.move} Move to another workspace…</button>`:''}
 <button class="it" data-a="moveBoard" data-v="${b.id}:-1" ${i===0?'disabled':''}>${I.sort} Move up in board list</button>
 ${canDelBoard(b)?`<hr><button class="it danger" data-a="delBoard" data-v="${b.id}">${I.trash} Delete board</button>`:''}</div>`;
}
function colMenu(b,col){
 const i=b.cols.indexOf(col);
 if(ui.popSub==='moveall')return `<div class="pop${fr('pop')}" style="width:250px;right:-6px"><div class="ttl"><button class="bk" data-a="sub" data-v="" aria-label="Back">${I.back}</button>Move all cards to…<button class="cl" data-a="pop" data-v="cm:${col.id}" aria-label="Close">${I.x}</button></div>${b.cols.filter(x=>x!==col).map(x=>`<button class="it" data-a="moveAll" data-v="${col.id}:${x.id}">${esc(x.name)}</button>`).join('')}</div>`;
 return `<div class="pop${fr('pop')}" style="width:250px;right:-6px"><div class="ttl">List actions<button class="cl" data-a="pop" data-v="cm:${col.id}" aria-label="Close">${I.x}</button></div>
 <button class="it" data-a="newCard" data-v="${col.id}">${I.plus} Add card <kbd class="end">N</kbd></button><button class="it" data-a="renCol" data-v="${col.id}">${I.edit} Rename</button><button class="it" data-a="copyCol" data-v="${col.id}">${I.dup} Copy list</button><button class="it" data-a="sub" data-v="moveall">${I.move} Move all cards in this list</button>
 <button class="it" data-a="sortCol" data-v="${col.id}:due">${I.clock} Sort by due date</button><button class="it" data-a="sortCol" data-v="${col.id}:pri">${I.flag} Sort by priority</button>
 <label class="it" style="cursor:default">${I.cols} WIP limit<input class="in sm end" type="number" min="0" data-c="wip" data-v="${col.id}" value="${col.wip||''}" placeholder="none" style="width:72px"></label><hr>
 <button class="it" data-a="archiveCol" data-v="${col.id}">${I.archive} Archive all cards in this list</button><button class="it danger" data-a="delCol" data-v="${col.id}">${I.trash} Delete list</button></div>`;
}
function boardView(){
 const b=board(ui.board);
 if(!b)return homeView();
 const cs=W.cards.filter(c=>c.board===b.id&&!c.archived);
 const bdecs=W.decisions.filter(d=>d.status==='open'&&!d.archived&&decBoardId(d)===b.id).length,fc=filtCount();
 const ppl=W.users.filter(u=>canSee(b,u.id)).map(u=>u.id),ags=W.agents.filter(a=>agentSees(a,b)&&cs.some(c=>c.agents.includes(a.id))).map(a=>a.id);
 const head=`<div class="row wrap bhead" style="justify-content:space-between;gap:12px">
 <div class="row" style="gap:10px"><span class="btile-ico" style="background:color-mix(in srgb,${esc(b.color)} 16%,var(--card))"><span style="width:10px;height:10px;border-radius:3px;background:${esc(b.color)}"></span></span><div style="display:flex;flex-direction:column;line-height:1.2"><h1 style="font-size:18px;font-weight:600" class="row">${ui.renBoard===b.id?`<form data-f="renBoard" data-v="${b.id}" class="bren"><input class="in" name="n" value="${esc(b.name)}" maxlength="80" aria-label="Board name" size="${Math.max(8,b.name.length+2)}"></form>`:!isGuest()&&!isRO(b)?`<button class="bname" data-a="renBoard" data-v="${b.id}" title="Rename board">${esc(b.name)}</button>`:`<span class="bname ro">${esc(b.name)}</span>`}${b.visibility==='private'?`<span class="muted" title="Private board" style="display:inline-flex;margin-left:6px">${I.lock}</span>`:''}${isRO(b)?'<span class="chip c-n" style="margin-left:8px">Read-only</span>':''}</h1></div><button class="btn ib ghost sm hstar ${b.star?'on':''}" data-a="star" data-v="${b.id}" aria-label="${b.star?'Unstar':'Star'} board">${b.star?I.starF:I.star}</button></div>
 <div class="row wrap">
 ${(()=>{const all=[...ppl.map(U),...ags.map(A)],more=all.length-3;return `<button class="avstack bstack" style="border:0;background:none;cursor:pointer;padding:0" data-a="share" title="${esc(all.map(r=>who(r).full).join(', '))}" aria-label="${pl(all.length,'member')} — share board">${all.slice(0,3).map(r=>av(r,'s26')).join('')}${more>0?`<span class="av s26 avmore">+${more}</span>`:''}</button>`})()}
 ${boardWorking(b)}
 <button class="btn sm" data-a="share">${I.users} Share</button>
 <div class="rel"><button class="btn sm ${fc?'fon':'ib'}" data-a="pop" data-v="filter" title="Filter cards (F)" aria-label="${fc?`Filter cards, ${fc} active`:'Filter cards'}">${I.filter}${fc?' '+fc:''}</button>${ui.pop==='filter'?filterPop(cs):''}</div>
 <div class="rel"><button class="btn ib sm ghost" aria-label="Board menu" data-a="pop" data-v="bm">${I.more}</button>${ui.pop==='bm'?boardMenu(b):''}</div></div></div>`;
 return head+`<div class="cols ${S.prefs.lblOpen?'lbl-open':''}"><div class="colwrap" data-zone="cols">${b.cols.map(col=>{const all=cs.filter(c=>c.col===col.id),list=all.filter(matches),over=col.wip&&all.length>col.wip;
 return `<section class="colm ${over?'wipx':''}" data-col="${col.id}" data-drag="col" data-id="${col.id}" aria-label="${esc(col.name)}">
 <div class="colh">${ui.renCol===col.id?`<form data-f="renCol" data-v="${col.id}" class="grow"><input class="in sm" name="n" value="${esc(col.name)}" aria-label="List name" style="width:100%;font-weight:600"></form>`:`<h2 class="n" style="font-size:var(--t2);font-weight:600" data-a="renCol" data-v="${col.id}" title="Click to rename, drag to move">${esc(col.name)}</h2><span class="c ${over?'x':''}" title="${col.wip?'WIP limit '+col.wip:''}">${all.length}${col.wip?'/'+col.wip:''}</span>`}
 <div class="rel"><button class="addc" style="padding:2px 4px" aria-label="List actions" data-a="pop" data-v="cm:${col.id}">${I.more}</button>${ui.pop==='cm:'+col.id?colMenu(b,col):''}</div></div>
 <div class="clist" data-zone="cards">${list.map(cardHTML).join('')}</div>
 <div class="colfoot">${ui.adding===col.id?`<form data-f="addCard" data-v="${col.id}"><textarea class="in" name="t" rows="2" placeholder="Enter a title — Enter to add, Esc to stop" aria-label="Card title" style="font-size:var(--fs-card)">${esc((ui.addDraft||{})[col.id]||'')}</textarea><div class="row" style="margin-top:6px;gap:6px"><button class="btn pri sm">Add card</button><button type="button" class="btn sm ghost ib" aria-label="Cancel" data-a="cancelAdd">${I.x}</button></div></form>`:`<button class="addc" style="width:100%" data-a="newCard" data-v="${col.id}">+ Add a card</button>`}</div></section>`}).join('')}
 <section class="colm addl" style="background:color-mix(in srgb,var(--panel) 55%,transparent);box-shadow:none;min-height:0;align-self:flex-start"><form data-f="addCol"><input class="in plain" id="addColIn" name="n" placeholder="+ Add another list" aria-label="New list name" style="width:100%"></form></section></div></div>`;
}
function drawer(){
 const b=board(ui.board);if(ui.view!=='board'||ui.drawer!=='activity'||!b)return'';
 if(ui.drawer==='activity'){const bc=W.cards.filter(c=>c.board===b.id),guess=t=>{const a=W.agents.find(x=>t.startsWith(x.name));if(a)return A(a.id);const u=W.users.find(x=>t.startsWith(x.name)||t.endsWith('by '+x.name));return u?U(u.id):null};
  let ev=bc.flatMap(c=>c.log.map(l=>{const dk=/asked |answered|decision/i.test(l.t);return{t:l.t,at:l.at,c,by:l.by||guess(l.t),k:dk?'dec':'chg'}}))
   .concat(bc.flatMap(c=>c.comments.map(m=>({t:`${who(m.by).name} commented: “${m.text.slice(0,90)}${m.text.length>90?'…':''}”`,at:m.at,c,by:m.by,k:'cmt'}))))
   .concat((b.log||[]).map(l=>({t:l.t,at:l.at,by:l.by,k:'chg'})));
  W.decisions.filter(d=>bc.some(c=>c.id===d.card)).forEach(d=>{const c=card(d.card),has=x=>c.log.some(l=>(l.t.includes(x)&&l.t.includes(d.title.slice(0,30)))||(x==='asked'&&/ asked /.test(l.t)&&Math.abs(l.at-d.createdAt)<5*60e3)||(x==='answered'&&/answered/.test(l.t)&&d.answer&&Math.abs(l.at-(d.answer.at||0))<5*60e3));
   if(d.from?.type==='agent'&&!has('asked'))ev.push({t:`${who(d.from).name} asked ${who(d.to).name}: ${d.title}`,at:d.createdAt,c,by:d.from,k:'dec'});
   if(d.answer&&!has('answered'))ev.push({t:`${who(d.answer.by?U(d.answer.by):d.to).name} answered: ${d.title}`,at:d.answer.at||d.createdAt,c,by:d.answer.by?U(d.answer.by):d.to,k:'dec'})});
  const f=ui.actF||'all',CN={dec:0,cmt:0,chg:0};ev.forEach(e=>CN[e.k]++);const cnt=k=>CN[k];ev=ev.filter(e=>f==='all'||e.k===f).sort((x,y)=>y.at-x.at).slice(0,100);
  const tab=(k,l,n)=>`<button class="${f===k?'on':''}" data-a="actF" data-v="${k}" role="tab" aria-selected="${f===k}">${l}${n!=null?` <span class="muted">${n}</span>`:''}</button>`;
  return `<aside class="drawer${fr('drawer')}" aria-label="Activity"><div class="row" style="padding:16px 18px 10px"><h2 class="grow t4">${I.activity} Activity</h2><button class="btn ib ghost sm" aria-label="Close" data-a="drawer" data-v="">${I.x}</button></div><div style="padding:0 18px 12px;border-bottom:1px solid var(--line)"><div class="seg actseg" role="tablist">${tab('all','All')}${tab('dec','Decisions',cnt('dec'))}${tab('cmt','Comments',cnt('cmt'))}${tab('chg','Changes',cnt('chg'))}</div></div><div class="msgs">${ev.map(e=>`<div class="ev">${e.by?av(e.by,'s22'):`<span class="ag s22">${I.activity}</span>`}<div class="grow"><div>${e.k==='dec'?`<span class="evdec">${I.decision}</span>`:''}${esc(e.t)}</div><div class="t1 muted">${e.c?`<button class="ref mono" style="margin:2px 0 0" data-a="openCard" data-v="${esc(e.c.id)}">${esc(e.c.id)}</button> · `:'Board · '}${ago(e.at)}</div></div></div>`).join('')||`<div class="empty">${f==='all'?'No activity yet.':'Nothing here yet.'}</div>`}</div></aside>`}
 return '';
}

/* ---------- quick edit (Trello-style): pencil on a card or E ---------- */
function quickEdit(){const c=card(ui.qe),r=ui.qeRect;if(!c||!r)return '';
 const right=r.left+r.width+8+200<innerWidth,top=Math.min(r.top,innerHeight-330);
 const it=(a,ic,l)=>`<button class="qeit" data-a="${a}" data-v="${esc(c.id)}">${ic}<span>${l}</span></button>`;
 return `<div class="qescrim" data-a="qeClose"></div><div class="qe" style="left:${Math.max(8,r.left)}px;top:${Math.max(8,top)}px;width:${r.width}px" role="dialog" aria-label="Quick edit ${esc(c.title)}">
 <form data-f="qeSave" data-v="${esc(c.id)}"><div class="qecard">${c.labels.length?`<div class="lbars">${c.labels.map(n=>lbar(n,c.board)).join('')}</div>`:''}<textarea id="qeT" name="t" rows="3" aria-label="Card title">${esc(c.title)}</textarea><div class="qefoot"><button class="btn pri sm">Save</button><button type="button" class="btn ghost sm" data-a="qeClose">Cancel</button><span class="qehint"><kbd>Enter</kbd> to save</span></div></div></form>
 <div class="qemenu ${right?'':'left'}">${it('qeGo','<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></svg>','Open card')}${it('qeLabels',I.tagi,'Edit labels')}${it('qeMembers',I.users,'Change members')}${it('qeDates',I.clock,'Edit dates')}${it('qeMove',sv('<path d="M5 12h14M13 6l6 6-6 6"/>'),'Move')}${it('qeCopy',I.dup,'Copy card')}${it('qeLink',sv('<path d="M10 14a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1M14 10a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1"/>'),'Copy link')}${it('qeArchive',I.archive,'Archive')}</div></div>`}
const MDB=[['h','fH','Heading'],['bold','fBold','Bold (Ctrl+B)'],['ital','fItal','Italic (Ctrl+I)'],['strike','fStrike','Strikethrough'],'|',['ul','fUl','Bulleted list'],['ol','fOl','Numbered list'],['task','fTask','Checklist'],'|',['link','fLink','Link (Ctrl+K)'],['code','fCode','Code'],['quote','fQuote','Quote'],['hr','fHr','Divider']];
function boardWorking(b){const ss=boardSessions(b.id);if(!ss.length)return'';const t=ss.length===1?`${esc(ss[0].a.name)} is working here now`:`${ss.length} agent sessions working here`;
 return `<span class="rel" style="display:inline-flex"><button type="button" class="bwork" data-a="pop" data-v="bwork" aria-expanded="${ui.pop==='bwork'}" title="${esc(ss.map(x=>x.a.name+' · '+x.s.repo+(x.s.branch?' ('+x.s.branch+')':'')).join('\n'))}"><span class="livedot"></span><span class="ell bwl">${t}</span><span class="bws">${ss.length} open</span></button>${ui.pop==='bwork'?bworkPop(b,ss):''}${ui.pop!=='bwork'&&!(ui.chipTip&&tipOn('decchip'))?tipBubble('sess','Agent sessions working in this board’s repository show here. Click to message one.'):''}</span>`}

/* ---------- actions ---------- */
function moveCardTo(c,colId,beforeId){const i=W.cards.indexOf(c);W.cards.splice(i,1);c.col=colId;let j;const bc=beforeId&&card(beforeId);
 if(bc&&bc!==c)j=W.cards.indexOf(bc);else{const inCol=W.cards.filter(x=>x.board===c.board&&x.col===colId);j=inCol.length?W.cards.indexOf(inCol.at(-1))+1:W.cards.length}W.cards.splice(j,0,c)}
Object.assign(act,{qeOpen(v,t){const el=t?.closest('.card')||$(`.card[data-id="${v}"]`);if(!el)return;const r=el.getBoundingClientRect();ui.qe=v;ui.qeRect={left:r.left,top:r.top,width:r.width};ui.qeFocus=true;ui.pop=null;render()}});
Object.assign(act,{qeClose(){ui.qe=null;render()}});
Object.assign(act,{qeGo(v){ui.qe=null;act.openCard(v)}});
Object.assign(act,{qeLabels(v){ui.qe=null;act.openCard(v);ui.pop='cm-labels';render()}});
Object.assign(act,{qeMembers(v){ui.qe=null;act.openCard(v);ui.pop='cm-members';render()}});
Object.assign(act,{qeDates(v){ui.qe=null;act.openCard(v);ui.pop='cm-dates';render()}});
Object.assign(act,{qeMove(v){ui.qe=null;act.openCard(v);ui.pop='cm-status';render()}});
Object.assign(act,{qeCopy(v){if(atCardLimit()){ui.qe=null;cardLimitBox();return}ui.qe=null;ui.card=v;act.dupCard();ui.modal=null;ui.card=null;render();toast('Card copied')}});
Object.assign(act,{qeLink(v){const u=location.href.split('#')[0]+'#card-'+v;try{navigator.clipboard.writeText(u)}catch(_){}ui.qe=null;render();toast('Link copied')}});
Object.assign(act,{qeArchive(v){ui.qe=null;archiveToggle(card(v))}});
Object.assign(act,{moveAll(v){const[from,to]=v.split(':'),b=board(ui.board),cs=W.cards.filter(c=>c.board===b.id&&c.col===from&&!c.archived);cs.forEach(c=>{moveCardTo(c,to);log(c,`Moved to ${b.cols.find(x=>x.id===to).name} with the whole list`)});commit();toast(`${cs.length} cards moved to ${b.cols.find(x=>x.id===to).name}`)}});
Object.assign(act,{copyCol(v){const b=board(ui.board),col0=b.cols.find(x=>x.id===v);if(col0&&atCardLimit(W.cards.filter(c=>c.board===b.id&&c.col===v&&!c.archived).length)){ui.pop=null;cardLimitBox();return}const col=col0,nc={id:uid('c'),name:col.name+' (copy)'};b.cols.splice(b.cols.indexOf(col)+1,0,nc);W.cards.filter(c=>c.board===b.id&&c.col===v&&!c.archived).forEach(c=>{const n=JSON.parse(JSON.stringify(c));n.id=nextId(b);n.col=nc.id;n.comments=[];n.done=false;n.log=[{t:'Copied from '+c.id,at:Date.now()}];items(n).forEach(x=>delete x.blocked);W.cards.push(n)});commit();toast('List copied')}});
Object.assign(act,{drawer(v){ui.drawer=v&&ui.drawer!==v?v:null;render()}});
Object.assign(act,{board(v){if(!board(v))return;if(!canSee(board(v))){toast("You don't have access to that board");return}ui.board=v;ui.filt=F0();ui.adding=null;ui.hover=null;W.recent=[v,...W.recent.filter(x=>x!==v)].slice(0,8);save();act.go('board')}});
Object.assign(act,{bv(v){ui.boardView=v;render()}});
Object.assign(act,{clearFilter(){ui.filt=F0();render()}});
Object.assign(act,{flabel(v){const l=ui.filt.labels,i=l.indexOf(v);i>=0?l.splice(i,1):l.push(v);render()}});
Object.assign(act,{newCard(v){if(ui.view!=='board'||!v)return;ui.adding=v;render()}});
Object.assign(act,{cancelAdd(){if(ui.addDraft&&ui.adding)ui.addDraft[ui.adding]='';ui.adding=null;render()}});
Object.assign(act,{dupBoard(v){if(board(v)&&atCardLimit(W.cards.filter(c=>c.board===v&&!c.archived).length)){ui.pop=null;cardLimitBox();return}const b=board(v),nb=JSON.parse(JSON.stringify(b));nb.id=uid('b');nb.name=b.name+' (copy)';nb.prefix=(b.prefix.slice(0,3)+'C').toUpperCase();nb.star=false;W.boards.splice(W.boards.indexOf(b)+1,0,nb);W.seq[nb.id]=0;W.chan[nb.id]=[];
  W.cards.filter(c=>c.board===b.id&&!c.archived).forEach(c=>{const n=JSON.parse(JSON.stringify(c));n.board=nb.id;n.id=nextId(nb);n.comments=[];n.log=[{t:'Copied from '+c.id,at:Date.now()}];items(n).forEach(x=>delete x.blocked);W.cards.push(n)});
  act.board(nb.id);save();toast('Board duplicated')}});
Object.assign(act,{moveBoard(v){const[id,dir]=v.split(':'),i=W.boards.findIndex(b=>b.id===id),j=i+ +dir;if(j<0||j>=W.boards.length)return;const[b]=W.boards.splice(i,1);W.boards.splice(j,0,b);commit()}});
Object.assign(act,{delBoard(v){if(!canDelBoard(board(v))){toast('Only admins or the board creator can delete it');return}const b=board(v),n=W.cards.filter(c=>c.board===v).length;confirmBox(`Delete “${b.name}”?`,`This deletes the board, its ${n} cards, their decisions and the board channel.`,'Delete board',()=>{const s=snap();removeCards(W.cards.filter(c=>c.board===v).map(c=>c.id));W.boards=W.boards.filter(x=>x!==b);delete W.chan[v];W.recent=W.recent.filter(x=>x!==v);ui.board=null;ui.view='home';commit();toast('Board deleted',s)})}});
Object.assign(act,{renCol(v){ui.renCol=v;render()}});
Object.assign(act,{renBoard(v){ui.renBoard=v;render()}});
Object.assign(act,{moveCol(v){const[id,dir]=v.split(':'),b=board(ui.board),i=b.cols.findIndex(c=>c.id===id),j=i+ +dir;if(j<0||j>=b.cols.length)return;const[c]=b.cols.splice(i,1);b.cols.splice(j,0,c);commit()}});
Object.assign(act,{sortCol(v){const[id,how]=v.split(':'),b=board(ui.board),list=W.cards.filter(c=>c.board===b.id&&c.col===id),rank={Urgent:0,High:1,'':2,Low:3};
  list.sort(how==='due'?(x,y)=>(x.due||'9999')<(y.due||'9999')?-1:1:(x,y)=>rank[x.pri||'']-rank[y.pri||'']);W.cards=W.cards.filter(c=>!list.includes(c)).concat(list);commit()}});
Object.assign(act,{delCol(v){const b=board(ui.board),col=b.cols.find(c=>c.id===v),n=W.cards.filter(c=>c.board===b.id&&c.col===v).length,others=b.cols.filter(c=>c.id!==v);
  if(b.cols.length===1){toast('A board needs at least one column');return}
  confirmBox(`Delete column “${col.name}”?`,n?`It has ${n} card${n>1?'s':''}.`:'The column is empty.','Delete column',()=>{const s=snap();blog(b,`${me().name} deleted list “${col.name}”`);const to=$('#colTarget')?.value;const cs=W.cards.filter(c=>c.board===b.id&&c.col===v);if(to)cs.forEach(c=>{c.col=to;log(c,'Moved when column “'+col.name+'” was deleted',null)});else removeCards(cs.map(c=>c.id));b.cols=others;commit();toast('Column deleted',s)},
  n?`<label class="f">Move its cards to<select class="in" id="colTarget">${others.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}<option value="">Delete the cards too</option></select></label>`:'')}});
Object.assign(act,{restore(v){const c=card(v);c.archived=false;log(c,'Restored');commit();toast(c.id+' restored')}});
Object.assign(act,{delArchived(v){const s=snap();removeCards([v]);commit();toast(v+' deleted',s)}});
Object.assign(act,{adir(v){ui.adir=v;render()}});
Object.assign(forms,{qeSave(f,v){const c=card(v),t=f.elements.t.value.trim();if(c&&t&&t!==c.title){c.title=t;log(c,'Renamed')}ui.qe=null;commit()}});
Object.assign(forms,{addCol(f){const n=f.elements.n.value.trim();if(!n)return;board(ui.board).cols.push({id:uid('c'),name:n});blog(board(ui.board),`${me().name} added list “${n}”`);commit();$('#addColIn')?.focus()}});
Object.assign(forms,{renBoard(f,v){const n=f.elements.n.value.trim(),b=board(v);ui.renBoard=null;if(n&&b&&n!==b.name){b.name=n.slice(0,80);commit();toast('Board renamed')}else render()}});
Object.assign(forms,{renCol(f,v){const n=f.elements.n.value.trim(),col=board(ui.board)?.cols.find(c=>c.id===v);if(n&&col)col.name=n;ui.renCol=null;commit()}});

/* Trello keyboard shortcuts */
function cardGrid(){return $$('.colm[data-col]').map(col=>[...col.querySelectorAll('.card[data-id]')].map(x=>x.dataset.id))}
function selectCard(id){ui.hover=id;ui.kbSel=id;$$('.card.sel').forEach(x=>x.classList.remove('sel'));const el=$(`.card[data-id="${CSS.escape(id)}"]`);if(el){el.classList.add('sel');el.focus({preventScroll:true});el.scrollIntoView?.({block:'nearest',inline:'nearest'})}}
function openAndFocus(sel){const c=card(ui.hover);if(!c)return;act.openCard(c.id);setTimeout(()=>{const el=$(sel);if(el){el.focus();try{if(el.type==='date')el.showPicker?.()}catch(_){}}},0)}
/* pointer drag and drop: a live copy follows the pointer, a placeholder opens where it will land */
let dd=null,suppressClick=false;
function tick(){if(!dd||!dd.started)return;const {x,y}=dd.p||{};if(x!=null){const s=$('.cols');if(s&&(dd.kind==='card'||dd.kind==='col')){const r=s.getBoundingClientRect();if(x>r.right-70)s.scrollLeft+=14;else if(x<r.left+70)s.scrollLeft-=14}
 if(dd.kind==='card'){const l=document.elementFromPoint(x,y)?.closest('.clist');if(l){const r=l.getBoundingClientRect();if(y>r.bottom-40)l.scrollTop+=10;else if(y<r.top+40)l.scrollTop-=10}}}
 dd.raf=requestAnimationFrame(tick)}
function reorderSubset(arr,ids){const set=new Set(ids),slots=[];arr.forEach((x,i)=>{if(set.has(x.id))slots.push(i)});const by=Object.fromEntries(arr.map(x=>[x.id,x]));const out=arr.slice();slots.forEach((s,k)=>{out[s]=by[ids[k]]});return out}
/* files dragged in from the computer */
let dropT=null;

/* ---------- Chat: session pill popover ---------- */
function bworkPop(b,ss){return `<div class="pop bwpop" style="top:calc(100% + 6px)" role="dialog" aria-label="Agents working on ${esc(b.name)}"><div class="bwhead"><b class="t2">Working on ${esc(b.name)} now</b><span class="t1 muted">${pl(ss.length,'open session')}${b.repo?` · <span class="mono">${esc(b.repo)}</span>`:''}</span></div>
 ${ss.map(x=>{const c=(x.s.task||'').match(/^[A-Z]+-\d+/);return `<div class="bwrow">${av(A(x.a.id),'s30')}<div class="grow" style="min-width:0"><b class="t2 ell" style="display:block">${esc(sessLabel(x.a,x.s))}</b><span class="t1 muted ell mono" style="display:block">${esc(x.s.branch||x.s.repo)}</span>${x.s.task?`<span class="t1 ell" style="display:block">${c&&card(c[0])?`<button type="button" class="ctxlink" data-a="openCard" data-v="${c[0]}">${esc(c[0])}</button>${esc(x.s.task.slice(c[0].length))}`:esc(x.s.task)}</span>`:''}<span class="t1 muted" style="display:block">Started ${ago(x.s.startedAt)} · last call ${ago(x.s.sim==='live'?Date.now():x.s.lastSeen)}</span></div><button class="btn sm" data-a="dm" data-v="${x.a.id}">${I.chat} Message</button></div>`}).join('')}
 <p class="sample" style="margin:2px 12px 10px">Sessions show here while they run in ${b.repo?`<span class="mono">${esc(b.repo)}</span>`:'this board’s repository'}.${isAdmin()?` <button type="button" class="lnk2" style="border:0;background:none;padding:0;font:inherit" data-a="repoOpen" data-v="${b.id}">Linked repository</button>`:''}</p></div>`}

/* ---------- Lists: delete list dialog ---------- */
act.delCol=function(v){const b=board(ui.board),col=b.cols.find(c=>c.id===v);if(b.cols.length===1){toast('A board needs at least one list');return}
 const n=W.cards.filter(c=>c.board===b.id&&c.col===v&&!c.archived).length;ui.pop=null;
 if(!n){confirmBox(`Delete “${col.name}”?`,'The list is empty.','Delete list',()=>{const s=snap();b.cols=b.cols.filter(c=>c.id!==v);blog(b,`${me().name} deleted list “${col.name}”`);commit();toast(`List “${col.name}” deleted`,s)});return}
 ui.delcol={b:b.id,col:v,mode:'move',to:b.cols.find(c=>c.id!==v).id};render()};
function delColModal(){const o=ui.delcol,b=board(o.b),col=b.cols.find(c=>c.id===o.col),cs=W.cards.filter(c=>c.board===b.id&&c.col===o.col&&!c.archived),dec=cs.filter(c=>openDecs(c.id).length).length;
 return `<div class="scrim top2" data-a="delColClose"><div class="modal tiny" role="alertdialog" aria-modal="true" aria-label="Delete list"><div class="stack" style="padding:22px;gap:12px"><b class="t4">Delete “${esc(col.name)}”?</b><span class="t2 muted">It has ${pl(cs.length,'card')}${dec?`, ${dec} with open decisions`:''}. What should happen to them?</span>
 <label class="radrow ${o.mode==='move'?'on':''}"><input type="radio" name="dcm" data-c="delColMode" value="move" ${o.mode==='move'?'checked':''}><span class="grow"><b class="t2">Move them to another list</b><select class="in sm" data-c="delColTo" aria-label="Move to list" style="margin-top:6px;width:100%">${b.cols.filter(c=>c.id!==o.col).map(c=>`<option value="${c.id}" ${o.to===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></span></label>
 <label class="radrow ${o.mode==='archive'?'on':''}"><input type="radio" name="dcm" data-c="delColMode" value="archive" ${o.mode==='archive'?'checked':''}><span class="grow"><b class="t2">Archive them</b><span class="t1 muted" style="display:block">You can restore them from Archived items. Their open decisions are archived too.</span></span></label>
 <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" data-a="delColClose">Cancel</button><button class="btn pri danger" data-a="delColGo">${o.mode==='move'?`Move ${pl(cs.length,'card')} and delete`:`Archive ${pl(cs.length,'card')} and delete`}</button></div></div></div></div>`}
document.addEventListener('change',e=>{const k=e.target.dataset&&e.target.dataset.c;if(!ui.delcol)return;if(k==='delColMode'){ui.delcol.mode=e.target.value;render()}if(k==='delColTo'){ui.delcol.to=e.target.value;ui.delcol.mode='move';render()}});
Object.assign(act,{delColClose(){ui.delcol=null;render()}});
Object.assign(act,{delColGo(){const o=ui.delcol,b=board(o.b),col=b.cols.find(c=>c.id===o.col),s=snap(),cs=W.cards.filter(c=>c.board===b.id&&c.col===o.col);
  if(o.mode==='move'){const to=b.cols.find(c=>c.id===o.to);cs.forEach(c=>{c.col=o.to;if(!c.archived)log(c,`Moved to ${to.name} (list “${col.name}” deleted)`)})}else cs.forEach(c=>{if(!c.archived){c.archived=true;decArchiveWithCard(c);log(c,'Archived')}c.col=b.cols.find(x=>x.id!==o.col).id});
  b.cols=b.cols.filter(c=>c.id!==o.col);blog(b,`${me().name} deleted list “${col.name}”`);ui.delcol=null;commit();toast(o.mode==='move'?`List deleted. ${pl(cs.length,'card')} moved to ${b.cols.find(c=>c.id===o.to).name}.`:`List deleted. ${pl(cs.length,'card')} archived.`,s)}});

/* ---------- board background presets follow the theme ---------- */
BGS.forEach(g=>{if(g.id)g.css=`var(--bgp-${g.id})`});
const isDarkUI=()=>{const h=document.documentElement;return h.classList.contains('t-dark')||(!h.classList.contains('t-light')&&matchMedia('(prefers-color-scheme: dark)').matches)};
BGS.forEach(g=>{if(g.id&&!g.dark)Object.defineProperty(g,'dark',{get:()=>isDarkUI()?1:0,enumerable:true})});

/* board session pill and its popover */
boardWorking=function(b){const ss=allSess().filter(x=>x.a.status==='connected'&&!x.a.paused&&sessBoardId(x.s)===b.id&&sessStatus(x.s)!=='ended');if(!ss.length)return'';
 const wk=ss.filter(x=>sessStatus(x.s)==='working').length,ls=ss.filter(x=>sessStatus(x.s)==='listening').length;const top=wk?'working':ls?'listening':'idle';
 const t=ss.length===1?`${esc(ss[0].a.name)} is ${SST[sessStatus(ss[0].s)][0].toLowerCase()} here`:`${ss.length} agent sessions here`;
 return `<span class="rel" style="display:inline-flex"><button type="button" class="bwork" data-a="pop" data-v="bwork" aria-expanded="${ui.pop==='bwork'}">${stDot(top)}<span class="ell bwl">${t}</span><span class="bws">${[wk?wk+' working':'',ls?ls+' listening':''].filter(Boolean).join(' · ')||'idle'}</span></button>${ui.pop==='bwork'?bworkPop(b,ss):''}</span>`};
bworkPop=function(b,ss){return `<div class="pop bwpop" style="top:calc(100% + 6px)" role="dialog" aria-label="Agent sessions on ${esc(b.name)}"><div class="bwhead"><b class="t2">Agent sessions on ${esc(b.name)}</b><span class="t1 muted">${pl(ss.length,'session')}${b.repo?` · <span class="mono">${esc(b.repo)}</span>`:''}</span></div>
 ${ss.map(x=>`<div class="bwrow">${av(A(x.a.id),'s30')}<div class="grow" style="min-width:0"><b class="t2 ell" style="display:block">${esc(sessLabel(x.a,x.s))}</b><span class="t1 ell" style="display:block">${sessCards(x.s).length?'Working on '+cardLinks(sessCards(x.s)):'No card yet'}</span><span class="t1" style="display:block">${stLine(x.s)}</span></div><button class="btn sm" data-a="sessChat" data-v="${x.a.id}:${x.s.id}">${I.chat} Message</button></div>`).join('')}</div>`}; // card face: owner + 2 people, then +n
const _cardHTML8=cardHTML;
cardHTML=function(c){const h=_cardHTML8(c);const wks=cardWorkers(c),ppl=(c.people||[]).filter(id=>user(id)&&canSee(board(c.board),id)&&id!==c.owner);
 const ags=[...new Set([...c.agents,...wks.map(a=>a.id)])];
 const pv=ppl.slice(0,MAXP).map(id=>av(U(id))).join('')+(ppl.length>MAXP?`<span class="avmore" title="${esc(ppl.slice(MAXP).map(id=>user(id).name).join(', '))}">+${ppl.length-MAXP}</span>`:'');
 const stack=`<span class="avstack" title="${esc([who(U(c.owner)).name+' (owner)',...ppl.map(id=>user(id).name),...ags.map(id=>agent(id)?(agent(id).name+(wks.some(w=>w.id===id)?' (working)':'')):'')].filter(Boolean).join(', '))}">${av(U(c.owner))}${pv}${ags.slice(0,2).map(a=>av(A(a),wks.some(w=>w.id===a)?'wk':'')).join('')}${ags.length>2?`<span class="avmore">+${ags.length-2}</span>`:''}</span></div>\n </article>`;
 return h.replace(/<span class="avstack">[\s\S]*?<\/span><\/div>\n <\/article>/,stack)};
const _boardMenu8=boardMenu;
boardMenu=function(b){let h=_boardMenu8(b);if(ui.popSub||isGuest())return h;const w=flowOf(b);
 const items=`${isAdmin()?`<button class="it" data-a="flowOpen" data-v="${b.id}">${sv('<path d="M4 6h6M4 12h10M4 18h6M14 6l3 3-3 3"/>',15)} Agent workflow<span class="t1 muted end">${w.on?'On':'Off'}</span></button>`:''}<button class="it" data-a="memBoard" data-v="${b.id}">${sv('<path d="M6 4h12v16l-6-4-6 4z"/>',15)} Agent memory<span class="t1 muted end">${(W.memory||[]).filter(m=>m.scope===b.id&&m.on).length}</span></button>`;
 const i=h.indexOf('<hr>');return i>=0?h.slice(0,i)+items+h.slice(i):h.replace(/<\/div>$/,items+'</div>')};

/* ---------- item 10 · list menu: Move list left / right ---------- */
const _colMenu8=colMenu;
colMenu=function(b,col){const h=_colMenu8(b,col);if(ui.popSub)return h;const i=b.cols.indexOf(col);
 const mv=`<button class="it" data-a="colShift" data-v="${col.id}:-1" ${i?'':'disabled'}>${sv('<path d="M19 12H5M11 6l-6 6 6 6"/>',15)} Move list left</button><button class="it" data-a="colShift" data-v="${col.id}:1" ${i<b.cols.length-1?'':'disabled'}>${sv('<path d="M5 12h14M13 6l6 6-6 6"/>',15)} Move list right</button>`;
 const k=`data-a="copyCol" data-v="${col.id}">`;const j=h.indexOf(k);if(j<0)return h;const e=h.indexOf('</button>',j)+9;return h.slice(0,e)+mv+h.slice(e)};
act.colShift=function(v){const[id,d]=v.split(':');const b=board(ui.board),i=b.cols.findIndex(c=>c.id===id),j=i+(+d);if(j<0||j>=b.cols.length)return;const s=snap();[b.cols[i],b.cols[j]]=[b.cols[j],b.cols[i]];ui.pop=null;commit();toast(`Moved “${b.cols[j].name}” ${+d<0?'left':'right'}`,s)};

/* ---------- item 18 · board activity names the agent and its session ---------- */
(function(){Object.values(S.data||{}).forEach(w=>{const pay=(w.boards||[]).find(b=>b.id==='pay');const c=(w.cards||[]).find(x=>x.id==='PAY-142');if(c&&c.log&&!c.log.some(l=>l.b8)){c.log.push({b8:1,t:'Claude Code · Marek · Payments v2 moved this from Doing to AI Review (self-review, Agent workflow)',at:Date.now()-30*M})}})})();

/* ---------- Build 10 · board menu: a stored workflow that blocks agents reads "Needs fixing" ---------- */
{const _bm=boardMenu;boardMenu=function(b){let h=_bm(b);const err=b&&flowProblem(b,flowOf(b));if(!err)return h;
 return h.replace(/(data-a="flowOpen" data-v="[^"]*">[\s\S]*?Agent workflow)<span class="t1 muted end">On<\/span>/,`$1<span class="t1 end needfix" title="${esc(err)}">Needs fixing</span>`)}}

/* ---------- Build 11 · Board menu: Archive board; list menu: Archive list, more sorts; background; status line ---------- */
{const _bm=boardMenu;boardMenu=function(b){let h=_bm(b);if(!b)return h;
 if(ui.popSub==='bg'){h=h.replace(/<label class="it">(\$\{I\.clip\}|[\s\S]*?) Upload a photo(<input[^>]*>)<\/label>/,(m0,ic,inp)=>`<label class="it">${I.clip} ${b.bgImg?'Change photo':'Upload a photo'}<span class="t1 muted end">max 5 MB</span>${inp}</label>`);
  return h}
 if(ui.popSub||isGuest()||isRO(b))return h;
 const arch=`<button class="it" data-a="archBoard" data-v="${b.id}">${I.archive} Archive board</button>`;
 const i=h.indexOf(`data-a="delBoard"`);if(i<0)return h.replace(/<\/div>$/,arch+'</div>');
 const j=h.lastIndexOf('<hr',i);return j<0?h:h.slice(0,j)+arch+h.slice(j)}}
{const _cm=colMenu;colMenu=function(b,col){let h=_cm(b,col);if(ui.popSub)return h;const n=W.cards.filter(c=>c.board===b.id&&c.col===col.id&&!c.archived).length;
 if(n<1)h=h.replace(/<button class="it" data-a="sub" data-v="moveall">[\s\S]*?<\/button>/,'');
 if(n<2)h=h.replace(/(<hr>)?<button class="it" data-a="sortCol" data-v="[^"]*:due">[\s\S]*?<\/button><button class="it" data-a="sortCol" data-v="[^"]*:pri">[\s\S]*?<\/button>/,'');
 else h=h.replace(/(<button class="it" data-a="sortCol" data-v="[^"]*:pri">[\s\S]*?<\/button>)/,`$1<button class="it" data-a="sortCol" data-v="${col.id}:new">${I.sort||I.list} Sort by newest</button><button class="it" data-a="sortCol" data-v="${col.id}:title">${I.sort||I.list} Sort by title</button>`);
 if(!isRO(b))h=h.replace(/(<button class="it" data-a="archiveCol" data-v="[^"]*">[\s\S]*?<\/button>)/,`$1<button class="it" data-a="archList" data-v="${col.id}">${I.archive} Archive list</button>`);
 if(n<1)h=h.replace(/<button class="it" data-a="archiveCol" data-v="[^"]*">[\s\S]*?<\/button>/,'');
 return h}}
{const _sc=act.sortCol;act.sortCol=function(v){const[id,how]=v.split(':');if(how!=='new'&&how!=='title')return _sc.apply(this,arguments);
 const b=board(ui.board),list=W.cards.filter(c=>c.board===b.id&&c.col===id),num=c=>+(String(c.id).split('-').pop())||0;
 list.sort(how==='title'?(x,y)=>x.title.localeCompare(y.title):(x,y)=>(y.createdAt||num(y))-(x.createdAt||num(x)));W.cards=W.cards.filter(c=>!list.includes(c)).concat(list);ui.pop=null;commit()}}
Object.assign(act,{
 archBoard(v){const b=board(v);if(!b)return;const s=snap();b.archived=true;ui.pop=null;ui.board=null;ui.view='home';location.hash='home';commit();toast(`${b.name} archived`,s)},
 archList(v){const b=board(ui.board),col=b&&b.cols.find(c=>c.id===v);if(!col)return;if(b.cols.length<2){toast('A board needs at least one list');return}const s=snap();
  b.archCols=b.archCols||[];b.archCols.push({...col,at:b.cols.indexOf(col),cards:W.cards.filter(c=>c.board===b.id&&c.col===v).map(c=>c.id)});b.cols=b.cols.filter(c=>c!==col);
  W.cards.filter(c=>c.board===b.id&&c.col===v).forEach(c=>c.inArchList=true);ui.pop=null;commit();toast(`List “${col.name}” archived`,s)}});
// the card face: the working agent's note as one muted line (prototype .cfoot .st)
// 1.5.3 / 1.6.0: the face's badge comes from the session holds, like the card's "Being worked on by": Working (green dot) while a holding
// session works or listens; "Idle", neutral with no dot, when every holding session is idle. Only an active hold's note shows.
const isActiveSess=s=>['working','listening'].includes(sessStatus(s));
{const _ch=cardHTML;cardHTML=function(c,...r){let h=_ch(c,...r);const holds=allSess().filter(x=>sessCards(x.s).includes(c.id)&&sessStatus(x.s)!=='ended');if(!holds.length)return h;
 const on=holds.filter(x=>isActiveSess(x.s)),btip=esc(holds.map(x=>`${sessLabel(x.a,x.s)} · ${SST[sessStatus(x.s)][0]}${x.s.note?': '+x.s.note:''}`).join(' · '));
 const badge=on.length?`<span class="badge2 b-work" title="${btip}"><i class="wdot"></i>${on.length>1?on.length+' working':'Working'}<span class="sr">: ${btip}</span></span>`:`<span class="badge2" title="${btip}">Idle<span class="sr">: ${btip}</span></span>`;
 h=/<span class="badge2 b-work"[^>]*>[\s\S]*?<\/span>/.test(h)?h.replace(/<span class="badge2 b-work"[^>]*><i class="wdot"><\/i>[^<]*<\/span>/,badge):h.replace('<div class="badges">','<div class="badges">'+badge);
 const ws=on.filter(x=>x.s.note);if(!ws.length)return h;
 const tip=ws.map(x=>`${x.a.name}: ${x.s.note}`).join(' · ');const i=h.lastIndexOf('</div>');return h.slice(0,i)+`<div class="cfoot"><span class="st" title="${esc(tip)}">${esc(ws[0].s.note)}</span></div>`+h.slice(i)}}
// Archived items: a Lists tab when the board has archived lists (the app's ArchivedItems)
{const _am=archiveModal;archiveModal=function(){const b=board(ui.board),L=(b&&b.archCols)||[];if(!L.length)return _am();const tab=ui.archTab||'cards';
 let h=_am().replace('Archived cards · ','Archived items · ').replace('aria-label="Archived cards"','aria-label="Archived items"');
 const n=W.cards.filter(c=>c.board===b.id&&c.archived).length;
 const tabs=`<div class="row" role="tablist" aria-label="Archived items" style="gap:var(--s-xs);margin-bottom:var(--s-sm)"><button type="button" role="tab" aria-selected="${tab==='cards'}" class="btn sm ${tab==='cards'?'':'ghost'}" data-a="archTab" data-v="cards">Cards (${n})</button><button type="button" role="tab" aria-selected="${tab==='lists'}" class="btn sm ${tab==='lists'?'':'ghost'}" data-a="archTab" data-v="lists">Lists (${L.length})</button></div>`;
 const lists=`<div role="tabpanel">${L.map(l=>`<div class="row" style="padding:10px 0;border-bottom:1px solid var(--line)"><b class="grow t2">${esc(l.name)}</b><span class="t1 muted">${pl(l.cards.length,'card')}</span><button class="btn sm" data-a="restoreList" data-v="${l.id}">Restore</button></div>`).join('')}</div>`;
 return h.replace(/(<div style="padding:12px 22px 22px">)([\s\S]*)(<\/div><\/div>)$/,(m0,a,body,z)=>a+tabs+(tab==='lists'?lists:`<div role="tabpanel">${body}</div>`)+z)}}
Object.assign(act,{archTab(v){ui.archTab=v;render()},
 restoreList(v){const b=board(ui.board),i=(b.archCols||[]).findIndex(l=>l.id===v);if(i<0)return;const l=b.archCols.splice(i,1)[0];const{at,cards,...col}=l;b.cols.splice(Math.min(at,b.cols.length),0,col);W.cards.filter(c=>cards.includes(c.id)).forEach(c=>delete c.inArchList);commit();toast(`Restored the list ${col.name}.`)}});
// the activity drawer says how long activity is kept (SPEC Data retention)
{const _dr=drawer;drawer=function(){const h=_dr();if(!h||!/aria-label="Activity"/.test(h))return h;const i=h.lastIndexOf('</div></aside>');return i<0?h:h.slice(0,i)+`<p class="t1 muted actkeep">Activity older than 24 months is deleted.</p>`+h.slice(i)}}

/* ---------- design update 2026-12-17 · mute a board's notifications (for you only) ---------- */
// Board menu › Mute notifications. Yours only, on every device; nobody else's notifications change. While a board is muted,
// nothing from it reaches your bell, email or Slack DMs, except what is addressed to you: decisions waiting on you (and their
// reminders), @mentions and replies to you, and agents answering you in chat. Workspace Slack channels post as before (they
// aren't yours). The board's header shows a bell-off mark that unmutes; Settings › Notifications lists muted boards.
const BELL_OFF='<path d="M9.5 20a2.5 2.5 0 005 0"/><path d="M6.7 6.7A6 6 0 006 9.5c0 5-2 6.5-2 6.5h12.5"/><path d="M18 13.8V9.5a6 6 0 00-9.4-4.9"/><path d="M3 3l18 18"/>';
const isMuted=id=>!!(S.prefs.muted||{})[id];
const MUTE_KEEP=['ask','mention','reply','remind','chat'];
{const _bm=boardMenu;boardMenu=function(b){let h=_bm(b);if(!b||ui.popSub)return h;const m=isMuted(b.id);
 const it=`<button class="it" data-a="muteBoard" data-v="${b.id}">${sv(m?'<path d="M18 8a6 6 0 00-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 01-3.4 0"/>':BELL_OFF,15)} ${m?'Unmute notifications':'Mute notifications'}<span class="t1 muted end">Only you</span></button>`;
 const k=h.indexOf(`data-a="star" data-v="${b.id}">`);if(k<0)return h;const e=h.indexOf('</button>',k)+9;return h.slice(0,e)+it+h.slice(e)}}
{const _bv=boardView;boardView=function(){let h=_bv();const b=board(ui.board);if(!b||!isMuted(b.id))return h;
 return h.replace('</h1></div><button class="btn ib ghost sm hstar',`<button type="button" class="bmute" data-a="muteBoard" data-v="${b.id}" title="Notifications muted for you. Click to unmute." aria-label="Notifications muted for you. Unmute">${sv(BELL_OFF,14)}</button></h1></div><button class="btn ib ghost sm hstar`)}}
Object.assign(act,{muteBoard(v){const b=board(v);if(!b)return;const was=isMuted(v);S.prefs.muted={...(S.prefs.muted||{}),[v]:!was};if(was)delete S.prefs.muted[v];ui.pop=null;save();render();
 toast(was?`${b.name} unmuted`:`${b.name} muted for you. You still get decisions waiting on you, @mentions and replies.`)}});

/* ---------- design update 2026-12-17 · pull request status on the card face ---------- */
// A card linked to a pull request shows it on its face: the pull request mark in its state's colour (open green, draft grey,
// merged violet, closed red, the card detail's colours), "#number", and the checks (✓ passing, ✕ failing in --bad, ● running).
// The chip itself stays neutral so a board full of pull requests stays calm; the tooltip and label say it in words.
// Only with GitHub connected and a repository the workspace's GitHub App covers; otherwise nothing shows (as the card detail).
const PR_DEMO={'PAY-142':{n:488,state:'open',checks:'passing'},'PAY-137':{n:481,state:'open',checks:'failing'},'PAY-133':{n:479,state:'draft',checks:'pending'},'PAY-128':{n:472,state:'merged',checks:'passing'}};
const PR_IC='<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7"/><path d="M18 15.5V9a3 3 0 00-3-3h-4"/><path d="M13 3.5L10.5 6 13 8.5"/>';
const PR_MERGED='<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="12" r="2.5"/><path d="M6 8.5v7"/><path d="M6 8.5c0 3 3 3.5 9.5 3.5"/>';
const prOf=c=>c.pr||(PR_DEMO[c.id]&&!S.prefs.noGitHub?PR_DEMO[c.id]:null);
const PR_ST={open:'Open',draft:'Draft',merged:'Merged',closed:'Closed'},PR_CK={passing:['✓','checks passing'],failing:['✕','checks failing'],pending:['●','checks running']};
{const _ch=cardHTML;cardHTML=function(c,...r){let h=_ch(c,...r);const p=prOf(c);if(!p)return h;const ck=p.checks&&PR_CK[p.checks],lbl=`Pull request #${p.n} · ${PR_ST[p.state]}${ck?' · '+ck[1]:''}`;
 const chip=`<span class="cpr pr-${p.state}" title="${esc(lbl)}" aria-label="${esc(lbl)}">${sv(p.state==='merged'?PR_MERGED:PR_IC,12)}<span>#${p.n}</span>${ck?`<span class="cprck ck-${p.checks}" aria-hidden="true">${ck[0]}</span>`:''}</span>`;
 return h.replace('<div class="badges">','<div class="badges">'+chip)}}

/* ---------- design update 2026-12-19 · an archived board opened from a link ---------- */
// The board opens as it was, read-only: a line under the header says it's archived, with Restore for anyone who can
// restore from Home › Archived boards (everyone but guests). No new card, no list menus, no dragging; cards still open.
{const _bv=boardView;boardView=function(){let h=_bv();const b=board(ui.board);if(!b||!b.archived)return h;
 const bar=`<div class="archbar" role="status">${I.archive||''}<span class="grow"><b>This board is archived.</b> Its cards and decisions are kept as they were. ${isGuest()?'Ask a member to restore it if you need it again.':'Restore it to change anything here.'}</span>${isGuest()?'':`<button class="btn sm" data-a="restoreBoardHere" data-v="${esc(b.id)}">Restore</button>`}</div>`;
 h=h.replace(/<div class="cols/,bar+'<div class="cols barch');
 h=h.replace(/(<h1[^>]*>)([\s\S]*?)(<\/h1>)/,'$1$2 <span class="chip c-n" style="vertical-align:3px;margin-left:4px">Archived</span>$3');
 return h.replace(/<button[^>]*data-a="newCard"[^>]*>[\s\S]*?<\/button>/g,'')}}
Object.assign(act,{restoreBoardHere(v){const b=board(v);if(!b)return;const s=snap();b.archived=false;commit();toast(`Restored ${b.name}.`,s)}});

/* ---------- design update 2026-12-20 · archived card rows say which list they were in ---------- */
// Row: id, title, and under it "From <list> · archived <date> by <name>" (muted, 12 px); a list that no longer exists
// reads "From a deleted list". Restore puts the card back at the bottom of that list (or the first list).
{const _am=archiveModal;archiveModal=function(){let h=_am();return h.replace(/<span class="mono cid">([A-Z0-9]+-\d+)<\/span><span class="grow" style="font-weight:500">([\s\S]*?)<\/span>/g,(m,id,t)=>{const c=card(id);if(!c)return m;const col=(board(c.board).cols||[]).find(x=>x.id===c.col),when=c.archivedAt?new Date(c.archivedAt).toLocaleDateString('en',{month:'short',day:'numeric'}):'',by=c.archivedBy?who(U(c.archivedBy)).name:'';
 return `<span class="mono cid">${id}</span><span class="grow arcmeta"><span style="font-weight:500">${t}</span><span class="t1 muted">${col?'From '+esc(col.name):'From a deleted list'}${when?' · archived '+esc(when):''}${by?' by '+esc(by):''}</span></span>`})}}
