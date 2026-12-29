// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/board-settings.js · see prototype/README.md
function boardModal(){
 const b=ui.editBoard?board(ui.editBoard):null,col=b?b.color:freshColor(W.boards.map(b=>b.color));
 return `<form class="modal narrow" data-f="saveBoard" role="dialog" aria-modal="true" aria-label="${b?'Edit board':'New board'}">${mhead(b?'Edit board':'New board',1)}<div style="${grid}">
 <label class="f" ${b?'':'style="grid-column:1/-1"'}>Board name<input class="in" name="bname" required autofocus value="${esc(b?.name||'')}" placeholder="e.g. Mobile app v3"></label>
 ${b?`<label class="f"><span>Card id prefix</span><input class="in mono" name="prefix" maxlength="5" value="${esc(b.prefix||'')}" style="text-transform:uppercase"></label>`:''}
 <label class="f" style="grid-column:1/-1">Visibility<select class="in" name="vis"><option value="workspace" ${b?.visibility!=='private'?'selected':''}>Workspace — everyone in ${esc(curWs().name)} except guests</option><option value="private" ${b?.visibility==='private'?'selected':''}>Private — only people added to the board</option></select></label>
 ${ghOn()?`<label class="f" style="grid-column:1/-1"><span>Linked repository</span><select class="in" name="repo"><option value="">None</option>${W.github.repos.map(r=>`<option value="${esc(r)}" ${b?.repo===r?'selected':''} ${W.boards.some(x=>x.repo===r&&x.id!==b?.id)?'disabled':''}>${esc(r)}${W.boards.some(x=>x.repo===r&&x.id!==b?.id)?` — linked to ${esc(W.boards.find(x=>x.repo===r&&x.id!==b?.id).name)}`:''}</option>`).join('')}</select><span class="sample">Agent sessions working in this repository show up on this board, and their decisions land here. One repository per board.</span></label>`:`<div class="t2 muted" style="grid-column:1/-1">Connect GitHub in Settings › Workspace to link a repository to this board.</div>`}
 ${swatches('color',col)}
 
 ${mfoot(b?'Save':'Create board')}</div></form>`;
}
function shareModal(){
 const b=board(ui.board);if(!b)return'';const can=!isGuest(),inb=W.users.filter(u=>canSee(b,u.id)),out=W.users.filter(u=>!canSee(b,u.id));
 const ags=W.agents.filter(a=>agentSees(a,b));
 return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="Share board">${mhead('Share '+esc(b.name))}<div class="stack" style="padding:20px 22px;gap:16px">
 <label class="f">Who can see this board<select class="in" data-c="bvis" ${can?'':'disabled'}><option value="workspace" ${b.visibility!=='private'?'selected':''}>Workspace — everyone in ${esc(curWs().name)} except guests</option><option value="private" ${b.visibility==='private'?'selected':''}>Private — only the people below</option></select></label>
 ${can?`<form data-f="shareAdd" class="row wrap"><select class="in" name="u" aria-label="Add a person" style="flex:1 1 220px">${out.map(u=>`<option value="${u.id}">${esc(u.name)}${u.role==='Guest'?' (guest)':''}</option>`).join('')}<option value="__new">Invite a new guest by email…</option></select><input class="in" name="email" type="email" placeholder="guest@client.com" aria-label="New guest email" style="flex:1 1 180px"><button class="btn pri">Add</button></form>`:''}
 <div class="box" style="padding:4px 14px">${inb.map(u=>{const explicit=(b.members||[]).includes(u.id),viaWs=b.visibility!=='private'&&u.role!=='Guest';return `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)">${u.invited?`<span class="av s28 avmail" aria-hidden="true">${I.mail||''}</span>`:av(U(u.id))}<div class="grow"><b class="t2">${esc(u.invited?(u.email||u.name):u.name)}</b>${u.id===S.me?' <span class="chip c-n">You</span>':''}${u.invited?' <span class="chip c-n" title="Hasn\'t joined yet. Not billed until they do.">Invited</span>':''}<div class="t1 muted">${esc(u.role)}${viaWs?' · through the workspace':''}</div></div>${can&&explicit&&!viaWs?`<button class="btn sm ghost danger" data-a="shareRemove" data-v="${u.id}">${u.id===S.me?'Leave':'Remove'}</button>`:''}</div>`}).join('')}</div>
 <div><div class="sec">Agents that can see it · ${ags.length}</div><div class="row wrap" style="gap:6px">${ags.map(a=>`<span class="chipbtn" style="cursor:default">${av(A(a.id),'s22')}${esc(a.name)}</span>`).join('')||'<span class="t2 muted">None</span>'}</div><p class="sample" style="margin:6px 0 0">An agent sees a board only if its owner can.</p></div>
 </div></div>`;
}
function labelsModal(){
 const b=board(ui.lblBoard);if(!b)return'';const L=b.labels;
 return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="Labels">${mhead('Labels · '+esc(b.name))}<div class="stack" style="padding:18px 22px 22px;gap:8px">
 <p class="t2 muted" style="margin:0 0 6px">Labels belong to this board. Press 1–9 over a card to toggle them in this order.</p>
 ${L.map((l,i)=>`<div class="row"><span class="mono t1 muted" style="width:14px">${i<9?i+1:''}</span><input type="color" data-c="lcolor" data-v="${i}" value="${esc(l.c)}" aria-label="Colour of ${esc(l.n)}" style="width:36px;height:32px;border:1px solid var(--line2);border-radius:6px;padding:2px;background:var(--panel)"><input class="in sm grow" data-c="lname" data-v="${i}" value="${esc(l.n)}" aria-label="Label name"><span class="lbar" style="--tc:${lcv(l.c)};height:24px;min-width:0;padding:0 10px;color:#fff;font-size:12px;font-weight:600;line-height:24px;border-radius:4px">${esc(l.n)}</span><span class="sample" style="width:56px;text-align:right">${W.cards.filter(c=>c.board===b.id&&c.labels.includes(l.n)).length} cards</span><button class="btn sm ghost ib danger" aria-label="Delete label ${esc(l.n)}" data-a="delLabel" data-v="${i}">${I.trash}</button></div>`).join('')}
 <form data-f="addLabel" class="row" style="margin-top:6px"><input class="in sm grow" name="n" placeholder="New label" aria-label="New label name"><button class="btn sm">Add label</button></form></div></div>`;
}
Object.assign(act,{gsCard(){const b=vboards()[0];if(!b){act.boardModal();return}ui.board=b.id;act.go('board');setTimeout(()=>{const c=b.cols[0];if(c){ui.adding=c.id;render()}},0)}});
Object.assign(act,{lblToggle(){S.prefs.lblOpen=!S.prefs.lblOpen;save();$('.cols')?.classList.toggle('lbl-open',S.prefs.lblOpen)}});
Object.assign(act,{setBg(v){const b=board(ui.board);b.bg=v;b.bgImg=null;ui.pop='bm';ui.popSub='bg';commit()}});
Object.assign(act,{share(){ui.modal='share';ui.pop=null;render()}});
Object.assign(act,{bmShare(v){if(!board(v))return;ui.board=v;act.share()}});
Object.assign(act,{boardModal(v){if(isGuest()){toast("Guests can't create or edit boards");return}if(!v&&atBoardLimit()){upgradeBox();return}ui.editBoard=v||null;ui.modal='board';render();$('input[name=bname]')?.focus()}});
Object.assign(act,{swatch(v,t){t.closest('fieldset').querySelectorAll('.sw').forEach(s=>s.classList.toggle('on',s===t))}});
Object.assign(act,{togLabel(v){const c=card(ui.card),i=c.labels.indexOf(v);i>=0?c.labels.splice(i,1):c.labels.push(v);{const L=(board(c.board).labels||[]).find(x=>x.id===v||x.n===v);log(c,`${me().name} ${i>=0?'removed':'added'} label ${L?.n||v}`)}commit()}});
Object.assign(act,{labelsModal(v){ui.lblBoard=v||ui.board;ui.modal='labels';ui.pop=null;render()}});
Object.assign(act,{delLabel(v){const b=board(ui.lblBoard),l=b.labels[+v],s=snap();b.labels.splice(+v,1);W.cards.forEach(c=>{if(c.board===b.id)c.labels=c.labels.filter(x=>x!==l.n)});commit();toast(`Label “${l.n}” deleted`,s)}});
Object.assign(forms,{newLabel(f){const n=f.elements.n.value.trim();if(!n)return;const c=card(ui.card),L=board(c.board).labels;if(!L.find(l=>l.n.toLowerCase()===n.toLowerCase()))L.push({n,c:freshColor(L.map(l=>l.c))});const l=L.find(x=>x.n.toLowerCase()===n.toLowerCase());if(!c.labels.includes(l.n))c.labels.push(l.n);commit()}});
Object.assign(forms,{addLabel(f){const L=board(ui.lblBoard).labels,n=f.elements.n.value.trim();if(!n||L.find(l=>l.n.toLowerCase()===n.toLowerCase()))return;L.push({n,c:freshColor(L.map(l=>l.c))});commit()}});
Object.assign(forms,{shareAdd(f){const b=board(ui.board),e=f.elements;let id=e.u.value;if(id==='__new'){const em=e.email.value.trim();if(!em){e.email.focus();toast('Type the guest\'s email');return}id=uid('u');const nm=em.split('@')[0].replace(/[._-]+/g,' ').replace(/\b\w/g,x=>x.toUpperCase());W.users.push({id,name:nm,ini:initials(nm),title:'Guest',role:'Guest',email:em,color:COLORS[(W.users.length+3)%COLORS.length]})}
  if(!id)return;if(!b.members.includes(id))b.members.push(id);commit();toast(user(id).name+' can now see '+b.name)}});
function moveBoardWs(bid,to){const b=board(bid),T=S.data[to],cs=W.cards.filter(c=>c.board===bid),ids=new Set(cs.map(c=>c.id)),tw=S.wss.find(x=>x.id===to);
 if(false){ui.pop=null;ui.popSub=null;confirmBox(`${tw.name} can't take ${cs.length} more cards`,`${tw.name} is on Free, which allows up to ${FREE_CARDS} cards. It has ${T.cards.length}. Upgrade ${tw.name} to Pro first, or move a smaller board.`,'OK',()=>{});ui.confirm.safe=true;render();return}
 confirmBox(`Move “${b.name}” to ${tw.name}?`,`Its ${cs.length} cards and their decisions move too. People and agents who aren't in ${tw.name} are taken off the cards.`,'Move board',()=>{const s=snap();
  W.boards=W.boards.filter(x=>x!==b);W.cards=W.cards.filter(c=>!ids.has(c.id));const ds=W.decisions.filter(d=>ids.has(d.card)||d.board===bid);W.decisions=W.decisions.filter(d=>!ids.has(d.card)&&d.board!==bid);const ch=W.chan[bid];delete W.chan[bid];W.recent=W.recent.filter(x=>x!==bid);
  const hasU=id=>T.users.some(u=>u.id===id),hasA=id=>T.agents.some(a=>a.id===id);
  cs.forEach(c=>{if(!hasU(c.owner))c.owner=S.me;c.agents=c.agents.filter(hasA);while(T.cards.some(x=>x.id===c.id))c.id+='x'});
  T.boards.push(b);T.cards.push(...cs);T.decisions.push(...ds.filter(d=>d.status==='resolved'||(d.from.type==='user'||hasA(d.from.id))).map(d=>{if(d.to.type==='user'&&!hasU(d.to.id))d.to=U(S.me);return d}));T.chan[bid]=ch||[];T.seq[bid]=W.seq[bid]||0;
  ui.board=null;ui.view='home';ui.pop=null;commit();toast(`Moved to ${tw.name}`,s)})}

/* ---------- private boards keep at least one member ---------- */
act.shareRemove=function(v){const b=board(ui.board);if(b.visibility==='private'&&(b.members||[]).filter(x=>user(x)).length<=1){ui.shareErr=v;render();return}
 ui.shareErr=null;b.members=(b.members||[]).filter(x=>x!==v);if(v===S.me&&!canSee(b)){ui.modal=null;act.go('home');toast(`You left ${b.name}`);commit();return}commit();toast(user(v).name+' removed from the board')};
const _shareModal5=shareModal;
shareModal=function(){let h=_shareModal5();const b=board(ui.board);if(!b||!ui.shareErr)return h;
 const u=user(ui.shareErr);if(!u||b.visibility!=='private'){ui.shareErr=null;return h}
 const self=u.id===S.me,note=`<div class="box stack lastmem" role="alert" style="gap:4px"><b class="t2">${self?'You’re':esc(first(u.name))+' is'} the last member of this private board</b><span class="t2 muted">A private board needs at least one member, or nobody could open it. Add someone else first, or switch it to Workspace so everyone in ${esc(curWs().name)} can see it.</span></div>`;
 const k='<div class="box" style="padding:4px 14px">';const i=h.indexOf(k);return i<0?h:h.slice(0,i)+note+h.slice(i)};

const _share5=act.share;act.share=function(){ui.shareErr=null;_share5()};

/* ---------- Board: linked repository dialog ---------- */
function repoModal(){const b=board(ui.repo),gh=ghOn(),used=r=>W.boards.find(x=>x.repo===r&&x.id!==b.id);
 return `<div class="scrim top2" data-a="repoClose"><div class="modal tiny" role="dialog" aria-modal="true" aria-label="Linked repository"><div class="stack" style="padding:22px;gap:14px"><b class="t4">Linked repository</b>
 <p class="t2 muted" style="margin:0">Agent sessions running in this repository show as working on <b>${esc(b.name)}</b>, are labelled “agent · ${esc(b.name)}”, and their questions go to this board by default.</p>
 ${gh?`<label class="f">Repository<select class="in" id="repoSel"><option value="">None</option>${W.github.repos.map(r=>`<option value="${esc(r)}" ${b.repo===r?'selected':''} ${used(r)?'disabled':''}>${esc(r)}${used(r)?` · linked to ${esc(used(r).name)}`:''}</option>`).join('')}</select></label><span class="t1 muted">Repositories from the GitHub organization <b>${esc(W.github.org)}</b>. A repository links to one board.</span>`
  :`<label class="f">Repository<input class="in mono" id="repoSel" placeholder="owner/name" value="${esc(b.repo||'')}"></label><span class="t1 muted">Type it as it appears in the agent’s git remote, e.g. <span class="mono">northwind/payments</span>.</span>`}
 <div class="row" style="gap:8px">${b.repo?'<button class="btn ghost danger" data-a="repoUnlink">Unlink</button>':''}<span class="grow"></span><button class="btn" data-a="repoClose">Cancel</button><button class="btn pri" data-a="repoSave">Save</button></div></div></div></div>`}
Object.assign(act,{repoOpen(v){if(!isAdmin()){toast('Only the owner and admins can change this');return}ui.repo=v||ui.board;ui.pop=null;render();$('#repoSel')?.focus()}});
Object.assign(act,{repoClose(){ui.repo=null;render()}});
Object.assign(act,{repoSave(){const b=board(ui.repo),v=($('#repoSel')?.value||'').trim();b.repo=v||undefined;blog(b,`${me().name} ${v?'linked '+v:'unlinked the repository'}`);ui.repo=null;commit();toast(v?`${b.name} is linked to ${v}`:'Repository unlinked')}});
Object.assign(act,{repoUnlink(){const b=board(ui.repo);const r=b.repo;delete b.repo;blog(b,`${me().name} unlinked ${r}`);ui.repo=null;commit();toast(`${r} unlinked. Sessions there no longer show on ${b.name}.`)}});

/* ---------- Cards: move to another board popover ---------- */
function moveBoardHTML(c){const q=(ui.mbq||'').toLowerCase(),bs=vboards().filter(x=>x.id!==c.board&&!isRO(x)&&(!q||x.name.toLowerCase().includes(q)));const num=+(c.id.split('-').pop());
 return `${vboards().length>6?`<div style="padding:2px 6px 6px"><input class="in sm" data-c="mbq" value="${esc(ui.mbq||'')}" placeholder="Find a board" aria-label="Find a board" style="width:100%"></div>`:''}${bs.map(x=>{const free=!W.cards.some(y=>y.id===x.prefix+'-'+num);return `<button class="it" data-a="cardBoard" data-v="${x.id}"><span class="dot" style="background:${esc(x.color)};border-radius:2px"></span><span class="grow">${esc(x.name)}</span><span class="t1 muted mono">${free?esc(x.prefix+'-'+num):esc(x.prefix)+'-…'}</span></button>`}).join('')||'<div class="lbl" style="padding:8px 10px">No other board you can edit.</div>'}
 <p class="sample" style="margin:6px 10px">It lands in the first list. It keeps its number if that’s free there, and links to ${esc(c.id)} still open it.</p>`}

/* ================= Build 7 (2026-12-10) ================= */

/* ---------- label colours are palette keys; old hex values map to the key with the same light value ---------- */
const PAL=[['blue','#3343B8'],['teal','#0F766E'],['amber','#B45309'],['violet','#7C3AED'],['red','#BE123C'],['sky','#0369A1'],['green','#4D7C0F'],['slate','#475569'],['rose','#9D174D']];
const PAL_KEY=Object.fromEntries(PAL.map(([k,h])=>[h,k]));PAL_KEY['#64748B']='slate';
const LABEL_PAL=PAL.filter(([k])=>k!=='rose');
function lcv(c){const s=String(c||'');const k=PAL_KEY[s.toUpperCase()]||(PAL.some(([x])=>x===s)?s:null);return k?`var(--c-${k})`:esc(s)}
const _labelsModal7=labelsModal;
labelsModal=function(){let h=_labelsModal7();
 h=h.replace(/<input type="color" data-c="lcolor" data-v="(\d+)" value="([^"]*)" aria-label="([^"]*)"[^>]*>/g,(m,i,val,lab)=>{const open=ui.lblPick===+i;
  return `<span class="lswrap"><button type="button" class="lsw" style="--tc:${lcv(val)}" data-a="lblPick" data-v="${i}" aria-label="${lab}" aria-haspopup="true" aria-expanded="${open}"><i></i></button>${open?`<span class="lspop" role="group" aria-label="${lab}">${LABEL_PAL.map(([k,hx])=>`<button type="button" style="--tc:var(--c-${k})" data-a="lblSet" data-v="${i}:${hx}" aria-label="${k[0].toUpperCase()+k.slice(1)}" aria-pressed="${String(val).toUpperCase()===hx}"></button>`).join('')}</span>`:''}</span>`});
 h=h.replace(/>1 cards</g,'>1 card<');return h.replace('Labels belong to this board.','Labels belong to this board. Colours come from one set of eight that works in light and dark.')};
Object.assign(act,{lblPick(v){ui.lblPick=ui.lblPick===+v?null:+v;render()}});
Object.assign(act,{lblSet(v){const[i,hx]=v.split(':');const b=board(ui.lblBoard);if(!b)return;b.labels[+i].c=hx;ui.lblPick=null;commit()}});

/* ---------- board menu › Move to another workspace ---------- */
const canCreateIn=wsId=>{const w=S.wss.find(x=>x.id===wsId),D=S.data[wsId];if(!w||!D||w.boardsOff)return false;const u=D.users.find(x=>x.id===S.me);return !!u&&u.role!=='Guest'};
const moveTargets=()=>S.wss.filter(x=>x.id!==S.cur&&canCreateIn(x.id));
function mvPrefix(b,to){const T=S.data[to];const p=b.prefix||(b.name.match(/\b\w/g)||['B']).join('').slice(0,3).toUpperCase();const taken=new Set((T.boards||[]).map(x=>x.prefix||''));if(!taken.has(p))return{p,changed:false};let n=2;while(taken.has(p+n))n++;return{p:p+n,changed:true}}
function moveWsModal(){const m=ui.p10m,b=board(m.b);if(!b)return'';const T=moveTargets();const to=m.to||T[0]?.id,tw=S.wss.find(x=>x.id===to),D=S.data[to];
 const cs=W.cards.filter(c=>c.board===b.id),files=cs.reduce((n,c)=>n+(c.files||[]).length,0),ds=W.decisions.filter(d=>cs.some(c=>c.id===d.card)||d.board===b.id),ags=[...new Set(cs.flatMap(c=>c.agents))].map(agent).filter(Boolean);
 const lostAg=D?ags.filter(a=>!D.agents.some(x=>x.id===a.id)):ags,mem=(b.members||[]).filter(id=>user(id)),lostMem=D?mem.filter(id=>!D.users.some(u=>u.id===id)):[];
 const pf=D?mvPrefix(b,to):{p:'',changed:false},cur=b.prefix||(cs[0]?.id||'').split('-')[0]||'';
 const li=(n,t)=>`<li><b>${n}</b> ${t}</li>`;
 return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="Move board">${mhead('Move to another workspace')}<div class="stack" style="padding:var(--s-xl) var(--s-2xl) var(--s-2xl);gap:var(--s-lg)"><p class="t2" style="margin:0"><b>${esc(b.name)}</b> moves with everything on it. Pick where it goes.</p>
 <div class="stack" style="gap:var(--s-xs)" role="radiogroup" aria-label="Move to"><b class="t2">Move to</b><div class="row wrap" style="gap:var(--s-xs)">${T.map(x=>`<button type="button" role="radio" aria-checked="${x.id===to}" class="btn sm ${x.id===to?'on':''}" style="${x.id===to?'border-color:var(--ink)':''}" data-a="mvPick" data-v="${x.id}"><span class="wsq" style="width:18px;height:18px;font-size:10px;background:${esc(x.color)}">${esc(initials(x.name)[0])}</span>${esc(x.name)}</button>`).join('')}</div></div>
 <div class="mvlist"><div><b class="t2">Moves with the board</b><ul>${li(b.cols.length,b.cols.length===1?'list':'lists')}${li(cs.length,'cards, with checklists, comments and history')}${li(files,files===1?'attachment':'attachments')}${li(b.labels.length,'labels')}${li(ds.length,ds.length===1?'decision, open or answered':'decisions, open or answered')}</ul></div>
 <div><b class="t2">Stays in ${esc(curWs().name)}</b><ul><li>Agents. ${lostAg.length?`${esc(lostAg.map(a=>a.name).join(', '))} ${lostAg.length===1?'is':'are'} taken off its cards; ${lostAg.length===1?'its':'their'} open questions are withdrawn.`:'None of its agents are lost.'}</li><li>Members. ${lostMem.length?`${esc(lostMem.map(id=>first(user(id).name)).join(', '))} ${lostMem.length===1?'isn’t':'aren’t'} in ${esc(tw?.name||'')} and lose${lostMem.length===1?'s':''} access. Cards ${lostMem.length===1?'they':'they'} own go to you.`:`Everyone on it is in ${esc(tw?.name||'')}.`}</li><li>Chats with agents, webhooks and Slack for this board.</li></ul></div></div>
 <div class="box t2" style="padding:var(--s-md) var(--s-lg)">${pf.changed?`Card ids change from <b class="mono">${esc(cur)}-142</b> to <b class="mono">${esc(pf.p)}-142</b>: ${esc(tw.name)} already has a ${esc(cur)} board. Numbers stay the same, and old links and ids keep working.`:`Card ids stay the same (<b class="mono">${esc(cur||pf.p)}-142</b>). Old links keep working.`}</div>
 <p class="t2 muted" style="margin:0">You can create boards in both workspaces, so you can move it. Everyone on the board sees “Moved to ${esc(tw?.name||'')} by ${esc(first(me().name))}” in its activity.</p>
 <div class="row" style="justify-content:flex-end;gap:var(--s-sm)"><button class="btn" data-a="close">Cancel</button><button class="btn pri" data-a="mvGo" ${to?'':'disabled'}>Move to ${esc(tw?.name||'…')}</button></div></div></div>`}
Object.assign(act,{boardWs(v){const[b,w]=v.split(':');ui.pop=null;ui.popSub=null;ui.p10m={k:'move',b,to:w};ui.modal='import';render()}});
Object.assign(act,{mvWs(v){const b=v||ui.board;ui.pop=null;ui.popSub=null;if(!moveTargets().length){toast('You need to be able to create boards in another workspace to move this board.');return}ui.p10m={k:'move',b,to:moveTargets()[0].id};ui.modal='import';render()}});
Object.assign(act,{mvPick(v){if(ui.p10m){ui.p10m.to=v;render()}}});
Object.assign(act,{mvGo(){const m=ui.p10m;if(!m)return;const to=m.to||moveTargets()[0]?.id;ui.modal=null;ui.p10m=null;moveBoardWs(m.b,to);const r=ui.confirm&&ui.confirm.run;ui.confirm=null;if(r)r()}});
Object.assign(act,{shareRemove(v){const b=board(ui.board);if(!b)return;const s=snap();if((b.visibility==='private')&&(b.members||[]).filter(x=>user(x)).length<=1){ui.shareErr=v;render();return}ui.shareErr=null;b.members=(b.members||[]).filter(x=>x!==v);if(v===S.me&&!canSee(b)){ui.modal=null;act.go('home');commit();toast(`You left ${b.name}`,s);return}commit();toast(`${first(user(v).name)} removed from ${b.name}`,s)}});

/* ---------- items 8 · 9 · New board (template, prefix, lists, repository) and the repository picker ---------- */
/* design update 2026-12-20: Simple flow is the default template, as in the app (src/shared/workflow.ts) */
const TEMPLATES={simple:['Simple flow',['Backlog','To do','In progress','Review','Done']],blank:['Blank',['To do','Doing','Done']],code:['Code review flow',['Backlog','To Do Next','Doing','AI Review','PR Review','Prod Review','Done']]};
function reportedRepos(){const m=new Map();W.agents.forEach(a=>(a.sessions||[]).forEach(s=>{if(s.repo&&!m.has(s.repo))m.set(s.repo,{repo:s.repo,by:a.name,at:s.lastSeen})}));W.boards.forEach(b=>{if(b.repo&&!m.has(b.repo))m.set(b.repo,{repo:b.repo,by:null})});return [...m.values()]}
function repoField(id,val,boardId){const q=(val||'').toLowerCase(),L=reportedRepos().filter(r=>!q||r.repo.toLowerCase().includes(q)),open=ui.rpOpen===id,used=r=>W.boards.find(x=>x.repo===r&&x.id!==boardId);
 const bad=val&&!/^[\w.-]+\/[\w.-]+$/.test(val)?'Type it as owner/name, like northwind/payments.':val&&used(val)?`Already linked to ${used(val).name}. One repository belongs to one board.`:'';
 return `<div class="f"><label for="${id}">Linked repository <span class="sample">(optional)</span></label><div class="rpwrap"><input class="in mono" id="${id}" name="repo" data-c="rpIn" data-v="${id}" value="${esc(val||'')}" placeholder="owner/name" autocomplete="off" role="combobox" aria-expanded="${open}" aria-controls="${id}-l" ${bad?'aria-invalid="true"':''}>
 ${open?`<div class="rplist" id="${id}-l" role="listbox"><div class="dlbl">Repositories your agents work in</div>${L.map(r=>{const u=used(r.repo);return `<button type="button" class="it" role="option" ${u?'aria-disabled="true"':`data-a="rpPick" data-v="${id}|${esc(r.repo)}"`}><b class="mono t2">${esc(r.repo)}</b><span class="t1 muted">${u?`Linked to ${esc(u.name)}`:r.by?`Seen from ${esc(r.by)}${r.at?' · '+ago(r.at):''}`:'Linked earlier'}</span></button>`}).join('')||'<p class="sample" style="margin:6px 10px">None yet. Repositories appear here once an agent works in one. You can type one.</p>'}</div>`:''}</div>
 ${bad?`<span class="ferr" role="alert">${esc(bad)}</span>`:`<span class="t1 muted">Agent sessions in this repository show on the board, and a board proposal for it finds this board.</span>`}</div>`}
function listRows(m){return `<div class="f"><span>Lists</span><div class="stack" style="gap:var(--s-xs)" role="list">${m.lists.map((l,i)=>`<div class="lstrow" role="listitem"><span class="grip" aria-hidden="true">${sv('<circle cx="9" cy="6" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="18" r="1.2"/>',14)}</span><input class="in sm grow" data-c="nbList" data-v="${i}" value="${esc(l)}" aria-label="List ${i+1}"><button type="button" class="btn sm ghost ib" data-a="nbMove" data-v="${i}:-1" aria-label="Move ${esc(l)} up" ${i?'':'disabled'}>${sv('<path d="M12 19V5M6 11l6-6 6 6"/>',14)}</button><button type="button" class="btn sm ghost ib" data-a="nbMove" data-v="${i}:1" aria-label="Move ${esc(l)} down" ${i<m.lists.length-1?'':'disabled'}>${sv('<path d="M12 5v14M6 13l6 6 6-6"/>',14)}</button><button type="button" class="btn sm ghost ib" data-a="nbList" data-v="x${i}" aria-label="Remove ${esc(l)}" ${m.lists.length<2?'disabled':''}>${I.x}</button></div>`).join('')}<div><button type="button" class="btn sm ghost" data-a="nbList" data-v="+">${I.plus} Add a list</button> <span class="t1 muted">Enter in a list adds the next one</span></div></div></div>`}
function newBoardModal(){const m=ui.p10m;return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="New board">${mhead('New board')}<div class="stack" style="padding:var(--s-xl) var(--s-2xl) var(--s-2xl);gap:var(--s-lg)">
 <label class="f">Board name<input class="in" id="nbName" data-c="nbName" value="${esc(m.name)}" placeholder="e.g. Mobile app v3" autocomplete="off"></label>
 <div class="f"><span>Start from</span><div class="tplpick" role="radiogroup" aria-label="Template">${Object.entries(TEMPLATES).map(([k,[n,L]])=>`<button type="button" role="radio" aria-checked="${m.tpl===k}" data-a="nbTpl" data-v="${k}"><b class="t2">${n}</b><span class="tl">${L.map(x=>`<i>${esc(x)}</i>`).join('')}</span></button>`).join('')}</div>${m.tpl==='code'?`<span class="t1 muted">Agents move cards through Doing, AI Review and PR Review; only people move them to Prod Review and Done. Change it later in the board menu › Agent workflow.</span>`:m.tpl==='simple'?`<span class="t1 muted">Agents work in In progress and move cards to Review; only people move them to Done. Change it later in the board menu › Agent workflow.</span>`:''}</div>
 <label class="f">Card id prefix<input class="in mono" id="nbPrefix" data-c="nbPrefix" value="${esc(m.prefix)}" maxlength="5" style="max-width:140px" autocomplete="off"><span class="t1 muted">Cards will be ${esc(m.prefix||'…')}-1, ${esc(m.prefix||'…')}-2…</span></label>
 ${listRows(m)}
 <div class="f" style="display:flex;flex-direction:column;align-items:flex-start;gap:var(--s-xs)"><span>Visibility</span><div class="seg" role="radiogroup" aria-label="Visibility">${[['workspace','Workspace'],['private','Private']].map(([v,l])=>`<button type="button" role="radio" aria-checked="${m.vis===v}" class="${m.vis===v?'on':''}" data-a="nbVis" data-v="${v}">${l}</button>`).join('')}</div></div>
 ${isAdmin()?repoField('nbRepo',m.repo,null):''}
 <div class="row" style="justify-content:flex-end;gap:var(--s-sm)"><span class="t1 muted grow">⌘/Ctrl+Enter creates it</span><button class="btn" data-a="close">Cancel</button><button class="btn pri" data-a="nbSave">Create board</button></div></div></div>`}
{const _bm=act.boardModal;act.boardModal=function(){if(ui.editBoard)return _bm.apply(this,arguments);ui.p10m={k:'newBoard',name:'',prefix:'',prefixTouched:false,tpl:'blank',lists:[...TEMPLATES.blank[1]],vis:'workspace',repo:''};ui.modal='import';render();setTimeout(()=>$('#nbName')?.focus(),30)}}
Object.assign(act,{nbTpl(v){const m=ui.p10m;m.tpl=v;m.lists=[...TEMPLATES[v][1]];render()}});
Object.assign(act,{nbVis(v){ui.p10m.vis=v;render()}});
Object.assign(act,{nbList(v){const m=ui.p10m;if(v==='+'){m.lists.push('');render();setTimeout(()=>{const L=$$('[data-c=nbList]');L.at(-1)?.focus()},20)}else if(v[0]==='x'){m.lists.splice(+v.slice(1),1);render()}}});
Object.assign(act,{nbMove(v){const m=ui.p10m,[i,d]=v.split(':').map(Number),j=i+d;if(j<0||j>=m.lists.length)return;[m.lists[i],m.lists[j]]=[m.lists[j],m.lists[i]];render()}});
Object.assign(act,{rpPick(v){const[id,r]=v.split('|');ui.rpOpen=null;if(ui.p10m&&id==='nbRepo')ui.p10m.repo=r;const el=document.getElementById(id);if(el)el.value=r;render()}});
Object.assign(act,{nbSave(){const m=ui.p10m;if(!m.name.trim()){toast('Name the board');$('#nbName')?.focus();return}if(m.repo&&(!/^[\w.-]+\/[\w.-]+$/.test(m.repo)||W.boards.some(b=>b.repo===m.repo))){toast('Pick another repository');return}
  if(BILLING()&&isFree()&&liveBoards().length>=FREE_BOARDS){act.boardModal_free&&act.boardModal_free();toast(`The Free plan has ${FREE_BOARDS} boards`);return}
  const id=uid('b'),lists=m.lists.map(x=>x.trim()).filter(Boolean);W.boards.push({id,name:m.name.trim(),prefix:(m.prefix||autoPrefix(m.name)).toUpperCase(),color:freshColor(W.boards.map(b=>b.color)),labels:DEF_LABELS(),visibility:m.vis,members:m.vis==='private'?[S.me]:[],star:false,cols:(lists.length?lists:['To do']).map(n=>({id:uid('c'),name:n})),createdBy:S.me,repo:m.repo||undefined,tpl:m.tpl});W.seq[id]=0;W.chan[id]=[];
  ui.modal=null;ui.p10m=null;commit();act.board(id);toast(`${m.name.trim()} created`)}});
document.addEventListener('input',e=>{const t=e.target,c=t.dataset&&t.dataset.c,m=ui.p10m;
 if(c==='rpIn'){ui.rpOpen=t.dataset.v;if(m&&t.dataset.v==='nbRepo')m.repo=t.value;const p=t.selectionStart;render();const n=document.getElementById(t.dataset.v);if(n){n.focus();n.setSelectionRange(p,p)}return}
 if(!m||m.k!=='newBoard')return;
 if(c==='nbName'){m.name=t.value;if(!m.prefixTouched){m.prefix=t.value.trim()?autoPrefix(t.value):'';const pf=$('#nbPrefix');if(pf)pf.value=m.prefix}}
 else if(c==='nbPrefix'){m.prefix=t.value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5);m.prefixTouched=true}
 else if(c==='nbList')m.lists[+t.dataset.v]=t.value});
document.addEventListener('focusin',e=>{const t=e.target;if(t.dataset&&t.dataset.c==='rpIn'&&ui.rpOpen!==t.dataset.v){ui.rpOpen=t.dataset.v;const v=t.value;render();const n=document.getElementById(t.dataset.v);if(n){n.focus();n.setSelectionRange(v.length,v.length)}}});
document.addEventListener('click',e=>{if(ui.rpOpen&&!e.target.closest('.rpwrap')){ui.rpOpen=null;render()}},true);
document.addEventListener('keydown',e=>{const t=e.target,m=ui.p10m;if(!m||m.k!=='newBoard')return;
 if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();act.nbSave();return}
 if(e.key==='Enter'&&t.dataset&&t.dataset.c==='nbList'){e.preventDefault();const i=+t.dataset.v;m.lists.splice(i+1,0,'');render();setTimeout(()=>$$('[data-c=nbList]')[i+1]?.focus(),20)}
 if(e.key==='Enter'&&t.dataset&&t.dataset.c==='nbName'){e.preventDefault();$('#nbPrefix')?.focus()}});
// Board menu › Linked repository uses the same picker
repoModal=function(){const b=board(ui.repo);return `<div class="scrim top2" data-a="repoClose"><div class="modal tiny" role="dialog" aria-modal="true" aria-label="Linked repository" onclick="event.stopPropagation()"><div class="stack" style="padding:22px;gap:14px"><b class="t4">Linked repository</b>
 <p class="t2 muted" style="margin:0">Agent sessions running in this repository show on <b>${esc(b.name)}</b>, and their questions land here.</p>
 ${repoField('repoSel',ui.repoDraft??b.repo??'',b.id)}
 <div class="row" style="gap:8px">${b.repo?'<button class="btn ghost danger" data-a="repoUnlink">Unlink</button>':''}<span class="grow"></span><button class="btn" data-a="repoClose">Cancel</button><button class="btn pri" data-a="repoSave">Save</button></div></div></div></div>`};
document.addEventListener('input',e=>{if(e.target.id==='repoSel')ui.repoDraft=e.target.value});
{const _rc=act.repoClose;act.repoClose=function(){ui.repoDraft=undefined;ui.rpOpen=null;return _rc.apply(this,arguments)}}
{const _rs=act.repoSave;act.repoSave=function(){ui.rpOpen=null;const r=_rs.apply(this,arguments);ui.repoDraft=undefined;return r}}

/* ---------- item 7 · Agent workflow (board menu) ---------- */
const STG=[['working','Working','when an agent starts the card'],['self_review','Self-review','when it checks its own work'],['review','Review','when it’s ready for a person, or posts a pull request link'],['people_only','Agents stop before','agents don’t move cards here or further on their own; a person can still ask one to']];
const STN={working:['doing','in progress'],self_review:['ai review'],review:['pr review','review'],people_only:['prod review','done','shipped']};
function inferFlow(b){const w={on:false};STG.forEach(([k])=>{const c=STN[k].map(n=>b.cols.find(x=>x.name.trim().toLowerCase()===n)).find(Boolean);w[k]=c?c.id:''});w.on=!!(w.working||w.self_review||w.review);return w}
const flowOf=b=>b.workflow||inferFlow(b);
function flowModal(){const m=ui.p10m,b=board(m.b),w=m.w;
 return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="Agent workflow">${mhead('Agent workflow')}<div class="stack" style="padding:var(--s-xl) var(--s-2xl) var(--s-2xl);gap:var(--s-md)">
 <label class="row" style="gap:var(--s-md);align-items:flex-start"><input type="checkbox" role="switch" class="swi" data-c="flowOn" ${w.on?'checked':''}><span><b class="t2">Move cards as agents work</b><span class="t2 muted" style="display:block">When an agent reports what it’s doing, Kumiban moves its card to the matching list. A card never moves backwards, and stays put for 10 minutes after a person moves it back.</span></span></label>
 <div class="wfmap" aria-label="How cards move">${b.cols.map(c=>{const st=STG.find(([k])=>w[k]===c.id);const po=w.people_only&&b.cols.findIndex(x=>x.id===w.people_only)<=b.cols.indexOf(c);return `<span class="${st&&st[0]!=='people_only'?'wa':po?'po':''}" title="${st?st[1]:po?'People only':''}">${esc(c.name)}</span>`}).join(sv('<path d="M9 6l6 6-6 6"/>',12))}</div>
 <span class="t1 muted" style="margin-top:calc(-1 * var(--s-xs))">Outlined: agents move cards into it. Dashed: people only.</span>
 <div>${STG.map(([k,n,h])=>`<div class="wfrow"><label for="wf-${k}"><b class="t2">${n}</b><span class="t1 muted" style="display:block">${h}</span></label><select class="in sm" id="wf-${k}" data-c="flowSel" data-v="${k}" ${w.on?'':'disabled'}><option value="">None</option>${b.cols.map(c=>`<option value="${c.id}" ${w[k]===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></div>`).join('')}</div>
 <p class="t1 muted" style="margin:0">${b.workflow?'Saved for this board.':'Guessed from the list names. Save to keep it even if lists are renamed.'}</p>
 <fieldset class="stack" style="border:0;border-top:1px solid var(--line);padding:var(--s-md) 0 0;margin:0;gap:var(--s-xs)"><legend class="t2" style="padding:0"><b>Unpicked decisions</b></legend><span class="t1 muted">When the agent that asked has no session left, a new session on this board may take its open or answered questions.</span>
  <label class="row" style="gap:var(--s-sm)"><input type="checkbox" data-c="adSame" ${m.same?'checked':''}> Agents of the same person may adopt them</label>
  <label class="row" style="gap:var(--s-sm)"><input type="checkbox" data-c="adOthers" ${m.others?'checked':''}> Other people’s agents may adopt them</label></fieldset>
 <div class="row" style="justify-content:flex-end;gap:var(--s-sm)">${b.workflow?'<button class="btn ghost" data-a="flowReset">Use list names</button>':''}<button class="btn" data-a="close">Cancel</button><button class="btn pri" data-a="flowSave">Save</button></div></div></div>`}
Object.assign(act,{flowOpen(v){const b=board(v||ui.board);ui.pop=null;ui.p10m={k:'flow',b:b.id,w:{...flowOf(b)},same:b.adoptSame??true,others:!!b.adoptOthers};ui.modal='import';render()}});
Object.assign(act,{flowSave(){const m=ui.p10m,b=board(m.b);b.workflow={...m.w};b.adoptSame=m.same;b.adoptOthers=m.others;ui.modal=null;ui.p10m=null;commit();toast(b.workflow.on?'Saved the agent workflow':'Agent workflow is off')}});
Object.assign(act,{flowReset(){const m=ui.p10m,b=board(m.b);delete b.workflow;m.w=inferFlow(b);commit()}});
document.addEventListener('change',e=>{const t=e.target,c=t.dataset&&t.dataset.c,m=ui.p10m;if(!m||m.k!=='flow')return;
 if(c==='flowOn')m.w.on=t.checked;else if(c==='flowSel')m.w[t.dataset.v]=t.value;else if(c==='adSame')m.same=t.checked;else if(c==='adOthers')m.others=t.checked;else return;render()});
act.memBoard=function(v){ui.pop=null;ui.memF=v;ui.view='memory';render()};

/* ---------- Build 10 · "Agents stop before" must sit right of every agent stage ---------- */
function flowProblem(b,w){if(!b||!w||!w.on||!w.people_only)return'';const ix=id=>b.cols.findIndex(c=>c.id===id),po=ix(w.people_only);
 const set=STG.filter(([k])=>k!=='people_only'&&w[k]).map(([k,n])=>[k,n,ix(w[k])]).sort((x,y)=>y[2]-x[2]);if(!set.length||po<0)return'';
 const last=set[0];if(po>last[2])return'';const col=b.cols[last[2]];
 return `‘Agents stop before’ has to be a list to the right of the ${col?col.name:last[1]} list.`}
{const _fm=flowModal;flowModal=function(){let h=_fm();const m=ui.p10m,b=board(m.b),err=flowProblem(b,m.w);if(!err)return h;
 h=h.replace(/(<select class="in sm" id="wf-people_only")/,'$1 aria-invalid="true" aria-describedby="wf-err"');
 h=h.replace(/(<\/select><\/div>)(<\/div>\s*<p class="t1 muted")/,`$1<p class="ferr wferr" id="wf-err" role="alert">${I.warn}<span>${esc(err)} Agents couldn’t move cards to review until it is.</span></p>$2`);
 return h.replace('<button class="btn pri" data-a="flowSave">Save</button>','<button class="btn pri" data-a="flowSave" disabled aria-disabled="true" title="Fix ‘Agents stop before’ first">Save</button>')}}
{const _fs=act.flowSave;act.flowSave=function(){const m=ui.p10m,b=board(m.b);if(flowProblem(b,m.w))return;return _fs.apply(this,arguments)}}

/* ---------- Build 10 ---------- */
// the board's repository picker lists the GitHub repositories too
{const _rf=repoField;repoField=function(id,val,boardId){let h=_rf(id,val,boardId);if(!ghOn()||ui.rpOpen!==id)return h;const q=(val||'').toLowerCase(),seen=new Set(reportedRepos().map(r=>r.repo)),used=r=>W.boards.find(x=>x.repo===r&&x.id!==boardId);
 const L=(W.github.repos||[]).filter(r=>!seen.has(r)&&(!q||r.toLowerCase().includes(q)));if(!L.length)return h;
 const grp=`<div class="dlbl">From GitHub · ${esc(W.github.org)}</div>${L.map(r=>{const u=used(r);return `<button type="button" class="it" role="option" ${u?'aria-disabled="true"':`data-a="rpPick" data-v="${id}|${esc(r)}"`}><b class="mono t2">${esc(r)}</b><span class="t1 muted">${u?`Linked to ${esc(u.name)}`:'Not linked yet'}</span></button>`}).join('')}`;
 return h.replace(/(<div class="rplist"[^>]*>[\s\S]*?)(<\/div><\/div>\s*(?:<span class="ferr"|<span class="t1 muted">Agent sessions))/,`$1${grp}$2`)}}

/* ---------- Build 11 · New board, Edit board, Labels, Share, load errors ---------- */
const MAX_LISTS=10;
// New board: starts on the Code review flow; Colour row; up to 10 lists
{const _bm=act.boardModal;act.boardModal=function(){const r=_bm.apply(this,arguments);const m=ui.p10m;if(!ui.editBoard&&m&&m.k==='newBoard'){m.tpl='simple';m.lists=[...TEMPLATES.simple[1]];m.color=freshColor(W.boards.map(b=>b.color));render();setTimeout(()=>$('#nbName')?.focus(),30)}return r}}
{const _nb=newBoardModal;newBoardModal=function(){const m=ui.p10m;let h=_nb();
 const col=m.color||COLORS[0],row=`<div class="f"><span id="nb-col">Colour</span><div class="colors" role="group" aria-labelledby="nb-col">${COLORS.map(c=>`<button type="button" aria-pressed="${c===col}" aria-label="Colour ${esc(c)}" style="background:${esc(c)}" data-a="nbColor" data-v="${esc(c)}"></button>`).join('')}</div></div>`;
 h=h.replace(/(<div class="f" style="display:flex;flex-direction:column;align-items:flex-start;gap:var\(--s-xs\)"><span>Visibility<\/span>[\s\S]*?<\/div><\/div>)/,`$1${row}`);
 if(m.lists.length>=MAX_LISTS)h=h.replace(/<button type="button" class="btn sm ghost"[^>]*data-a="nbList" data-v="\+"[^>]*>[\s\S]*?<\/button>(\s*<span class="t1 muted">[^<]*<\/span>)?/,`<span class="t1 muted">Up to ${MAX_LISTS} lists. Add more on the board.</span>`);
 return h}}
{const _nl=act.nbList;act.nbList=function(v){if(v==='+'&&ui.p10m.lists.length>=MAX_LISTS)return;return _nl.apply(this,arguments)}}
{const _ns=act.nbSave;act.nbSave=function(){const m=ui.p10m,n=W.boards.length;const r=_ns.apply(this,arguments);if(W.boards.length>n&&m&&m.color)W.boards[W.boards.length-1].color=m.color,commit();return r}}
Object.assign(act,{nbColor(v){ui.p10m.color=v;render()}});
// Edit board: the card id prefix says what cards will be called; GitHub lives in Settings › GitHub
{const _bd=boardModal;boardModal=function(){let h=_bd();if(!ui.editBoard)return h;const b=board(ui.editBoard);
 h=h.replace(/(<input class="in mono" name="prefix" maxlength="5" value="[^"]*" style="text-transform:uppercase")>/,`$1 data-c="ebPrefix" aria-describedby="eb-prefix-h"><span id="eb-prefix-h" class="t1 muted">Cards will be ${esc((b.prefix||'…').toUpperCase())}-1, ${esc((b.prefix||'…').toUpperCase())}-2…</span>`);
 return h.replace('Connect GitHub in Settings › Workspace to link','Connect GitHub in Settings › GitHub to link')}}
document.addEventListener('input',e=>{const t=e.target;if(t.dataset&&t.dataset.c==='ebPrefix'){const p=(t.value.replace(/[^a-z0-9]/gi,'').toUpperCase()||'…'),n=document.getElementById('eb-prefix-h');if(n)n.textContent=`Cards will be ${p}-1, ${p}-2…`}});
// Labels: a line when there are none; Add label waits for a name
{const _lm=labelsModal;labelsModal=function(){let h=_lm();const b=board(ui.lblBoard);if(!b)return h;
 if(!b.labels.length)h=h.replace(/(Press 1–9 over a card to toggle them in this order\.<\/p>)/,`$1<p class="t1 muted" style="margin:0">No labels yet. Add the first one below.</p>`);
 return h.replace('<button class="btn sm">Add label</button>',`<button class="btn sm" id="lblAdd" disabled>Add label</button>`)}}
document.addEventListener('input',e=>{const t=e.target;if(t.name==='n'&&t.closest&&t.closest('form[data-f=addLabel]')){const b=document.getElementById('lblAdd');if(b)b.disabled=!t.value.trim()}});
// Share: pending invites show to owners and admins only, with Resend and Revoke; a list that didn't load
{const _sh=shareModal;shareModal=function(){let h=_sh();const b=board(ui.board);if(!b)return h;
 const OPEN='<div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)">',parts=h.split(OPEN);
 h=parts[0]+parts.slice(1).map(p=>{if(!/title="Hasn\\'t joined yet|title="Hasn't joined yet/.test(p))return OPEN+p;if(!isAdmin())return'';
  const em=(p.match(/<b class="t2">([^<]*)<\/b>/)||[])[1]||'';const u=W.users.find(x=>esc(x.name)===em);
  return OPEN+p.replace(/(<\/div><\/div>)([\s\S]*)$/,(m0,a,rest)=>`${a}<span class="row" style="gap:var(--s-2xs)"><button type="button" class="btn sm ghost" data-a="invResend" data-v="${u?u.id:''}" aria-label="Resend the invite to ${em}">Resend</button><button type="button" class="btn sm ghost danger" data-a="invRevoke" data-v="${u?u.id:''}" aria-label="Revoke the invite to ${em}">Revoke</button></span>`+rest.replace(/^<button class="btn sm ghost danger" data-a="shareRemove"[^>]*>[^<]*<\/button>/,''))}).join('');
 if(ui.shareFail){const s=h.indexOf('<div class="box" style="padding:4px 14px">');if(s>=0){let d=0,e=s;const re=/<div\b|<\/div>/g;re.lastIndex=s;let m;while((m=re.exec(h))){d+=m[0]==='</div>'?-1:1;if(d===0){e=m.index+6;break}}h=h.slice(0,s)+skError('rows')+h.slice(e)}}
 return h}}
Object.assign(act,{
 invResend(v){const u=user(v);toast(`Invite sent again to ${u?u.email||u.name:'them'}.`)},
 invRevoke(v){const u=user(v);if(!u)return;const s=snap(),b=board(ui.board);b.members=(b.members||[]).filter(x=>x!==v);if(u.invited&&!W.boards.some(x=>(x.members||[]).includes(v)))W.users=W.users.filter(x=>x!==u);commit();toast(`Invite for ${u.email||u.name} revoked`,s)}});
// the repository picker: the list didn't load
{const _rf=repoField;repoField=function(id,val,boardId){const h=_rf(id,val,boardId);if(!ui.repoFail||ui.rpOpen!==id)return h;
 return h.replace(/<div class="rplist" id="[^"]*" role="listbox">[\s\S]*?<\/div><\/div>/,`<div class="rplist rpfail" id="${id}-l" role="alert"><span class="t2">Couldn’t load the repositories.</span><button type="button" class="btn sm" data-a="repoRetry">Try again</button></div></div>`)}}
Object.assign(act,{repoRetry(){ui.repoFail=false;render()}});

/* ---------- Build 12 · Agent workflow: each mapped list's steps, read-only ---------- */
// Since 1.7.0 every mapped list carries two short rule sets an agent gets when a card moves into it: what should be true
// ("When a card arrives") and what to do next ("Then"). Fixed per template (src/shared/workflow.ts LIST_STEPS) until
// editing them gets a design. Shown for the mapping on screen (so a changed select shows its list's steps at once), in
// board order, plus the list right after "Agents stop before" (the live list, where a person puts work once it's live).
// Only a saved mapping has steps; a guessed one says so.
const LIST_STEPS={"working":{"before":["The card has a checklist."],"after":["Call set_working with this card."]},"self_review":{"before":["Your work is pushed (a pull request or GitHub link on the card)."],"after":["Review your own work.","Comment what you checked."]},"review":{"before":["A pull request is linked.","You commented what your self-review checked."],"after":["Wait for a person to review and merge."]},"people_only":{"before":["Its pull request is merged."],"after":["Tick what the merged code does.","Comment what's left.","Delete the branch and any worktree you made.","Clear working: set_working with no card."]},"live":{"before":["A person confirms it's live."],"after":[]}};
const STEP_TAG={working:'Working',self_review:'Self-review',review:'Review',people_only:'Agents stop before',live:'Live'};
function stepListsOf(b,w){const out=[];b.cols.forEach(c=>{const st=STG.map(([k])=>k).find(k=>w[k]===c.id);if(st)out.push({c,st})});const i=w.people_only?b.cols.findIndex(x=>x.id===w.people_only):-1,nx=i>=0?b.cols[i+1]:null;if(nx&&!out.some(x=>x.c.id===nx.id))out.push({c:nx,st:'live'});return out}
function stepsBox(b,m){const L=stepListsOf(b,m.w);
 const body=!b.workflow?'<p class="t1 muted" style="margin:0">Save this workflow to give its lists their steps. A guessed one has none.</p>'
  :!L.length?'<p class="t1 muted" style="margin:0">No list is mapped, so agents get no steps.</p>'
  :'<ul class="wfsteps">'+L.map(({c,st},i)=>{const s=LIST_STEPS[st];return '<li><details'+(m.openStep===c.id?' open':'')+'><summary data-a="stepOpen" data-v="'+c.id+'"><b class="t2 ell">'+esc(c.name)+'</b><span class="chip c-n">'+STEP_TAG[st]+'</span><span class="t1 muted grow" style="text-align:right">'+s.before.length+' to check · '+(s.after.length?s.after.length+' to do':'nothing to do')+'</span>'+sv('<path d="M9 6l6 6-6 6"/>',13)+'</summary>'
   +'<div class="wfstepcols"><div><span class="wfsh">When a card arrives</span><ul>'+s.before.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></div><div><span class="wfsh">Then</span>'+(s.after.length?'<ol>'+s.after.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ol>':'<p class="t1 muted" style="margin:0">Nothing: the work is done.</p>')+'</div></div></details></li>'}).join('')+'</ul>';
 return '<section class="stack wfstepsbox" aria-labelledby="wfst" style="gap:var(--s-xs)"><b class="t2" id="wfst">What agents are told in each list</b><span class="t1 muted">An agent gets these when its card moves into the list. Kumiban checks what it can and tells the agent what’s missing; it only refuses moving a card into '+esc(L.find(x=>x.st==='people_only')?.c.name||'Agents stop before')+' before its pull request is merged. The steps come with the board’s template and can’t be edited yet.</span>'+body+'</section>'}
{const _fm=flowModal;flowModal=function(){let h=_fm();const m=ui.p10m,b=board(m.b);const at=h.indexOf('<fieldset class="stack" style="border:0;border-top:1px solid var(--line)');return at<0?h:h.slice(0,at)+stepsBox(b,m)+h.slice(at)}}
Object.assign(act,{stepOpen(v,e){e&&e.preventDefault&&e.preventDefault();ui.p10m.openStep=ui.p10m.openStep===v?null:v;render()}});

/* ---------- design update 2026-12-29 · New board as a long form that fits the window ---------- */
// Body (scrolls): name and card id prefix on one row; Start from; Lists. Section "Who sees it": Visibility and Colour side
// by side. Section "Code": Linked repository. Footer (fixed): "⌘/Ctrl+Enter creates it" on the left, Cancel, Create board.
{const _bm=newBoardModal;newBoardModal=function(){const h=_bm();if(!/aria-label="New board"/.test(h))return h;const d=new DOMParser().parseFromString(`<div id="r">${h}</div>`,'text/html'),m=d.querySelector('.modal'),st=m&&m.querySelector(':scope>.stack');if(!st)return h;
 const kids=[...st.children],find=t=>kids.find(k=>(k.querySelector(':scope>span, :scope')?.textContent||'').trim().startsWith(t)),lab=t=>kids.find(k=>k.textContent.trim().startsWith(t));
 const name=lab('Board name'),tpl=lab('Start from'),pre=lab('Card id prefix'),lists=lab('Lists'),vis=lab('Visibility'),col=lab('Colour'),repo=lab('Linked repository'),foot=kids[kids.length-1];
 if(!name||!foot)return h;
 const body=d.createElement('div');body.className='mbody';
 const s1=d.createElement('div');s1.className='fsec';const r1=d.createElement('div');r1.className='frow fname';r1.append(name);if(pre){pre.querySelector('input')?.style.removeProperty('max-width');r1.append(pre)}s1.append(r1);if(tpl)s1.append(tpl);if(lists)s1.append(lists);body.append(s1);
 if(vis||col){const s2=d.createElement('div');s2.className='fsec';s2.innerHTML='<h3>Who sees it</h3>';const r2=d.createElement('div');r2.className='frow';if(vis)r2.append(vis);if(col)r2.append(col);s2.append(r2);body.append(s2)}
 if(repo){const s3=d.createElement('div');s3.className='fsec';s3.innerHTML='<h3>Code</h3>';s3.append(repo);body.append(s3)}
 kids.forEach(k=>{if(![name,tpl,pre,lists,vis,col,repo,foot].includes(k))s1.append(k)});
 const f=d.createElement('div');f.className='mfoot';const hint=foot.querySelector('.muted, .t1');if(hint){hint.classList.add('mhint');f.append(hint)}foot.querySelectorAll('button').forEach(b=>f.append(b));
 st.replaceWith(body);m.append(f);m.classList.add('mfit');return d.getElementById('r').innerHTML}}
// every fitting dialog marks itself when its body scrolls
{const _r=render;render=function(){const o=_r.apply(this,arguments);document.querySelectorAll('.modal.mfit').forEach(m=>{const b=m.querySelector('.mbody');if(!b)return;const upd=()=>m.classList.toggle('mscroll',b.scrollHeight>b.clientHeight+1);upd();if(!b._mf){b._mf=1;addEventListener('resize',upd)}});return o}}
