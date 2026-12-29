// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/card-detail.js · see prototype/README.md
const chanPush=(b,m)=>{if(m.card&&m.by){const c=W.cards.find(x=>x.id===m.card);if(c)c.comments.push({by:m.by,text:m.text,at:Date.now()})}};

const items=c=>c.checklists.flatMap(l=>l.items);
function cardPops(c){
 const b=board(c.board);
 return {
 status:P('cm-status',260,'Move card',`<div class="lbl">List on ${esc(b.name)}</div>${b.cols.map(x=>`<button class="it" data-a="cardCol" data-v="${x.id}">${esc(x.name)}${x.id===c.col?`<span class="ck">✓</span>`:''}</button>`).join('')}${vboards().length>1?`<hr><button class="it" data-a="pop" data-v="cm-moveb">${I.move} Another board…</button>`:''}`,'left'),
 moveb:P('cm-moveb',300,'Move to another board',moveBoardHTML(c),'left'),
 more:P('cm-more',230,'Card actions',`<button class="it" data-a="chatCard">${I.chat} Chat with an agent about this</button><button class="it" data-a="dupCard">${I.dup} Copy card</button><button class="it" data-a="pop" data-v="cm-moveb">${I.move} Move to another board…</button><button class="it" data-a="archiveCard">${I.archive} ${c.archived?'Restore':'Archive'}<kbd class="end">C</kbd></button><hr><button class="it danger" data-a="delCard">${I.trash} Delete</button>`),
 add:P('cm-add',240,'Add to card',`<button class="it" data-a="pop" data-v="cm-labels">${I.tagi} Labels</button><button class="it" data-a="pop" data-v="cm-dates">${I.clock} Dates</button><button class="it" data-a="pop" data-v="cm-check">${I.list} Checklist</button><button class="it" data-a="pop" data-v="cm-members">${I.users} Members and agents</button><button class="it" data-a="pop" data-v="cm-pri">${I.flag} Priority</button><label class="it">${I.clip} Attachment<input type="file" multiple data-c="files" class="sr"></label><button class="it" data-a="linkOpen">${sv('<path d="M10 14a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1M14 10a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1"/>',15)} Link</button><hr>`,'left'),
 labels:P('cm-labels',270,'Labels',`${BL(c.board).map((l,i)=>`<button class="it" data-a="togLabel" data-v="${esc(l.n)}" aria-pressed="${c.labels.includes(l.n)}"><span class="lbar" style="--tc:${lcv(l.c)};min-width:0;width:100%;height:28px;padding:0 10px;color:#fff;font-size:12.5px;font-weight:600;display:flex;align-items:center;border-radius:6px">${esc(l.n)}</span><span style="width:16px">${c.labels.includes(l.n)?'✓':''}</span></button>`).join('')}<hr><button class="it" data-a="labelsModal" data-v="${c.board}">${I.edit} Edit labels</button><form data-f="newLabel" style="padding:4px 6px"><input class="in sm" name="n" placeholder="Create a new label" aria-label="New label" style="width:100%"></form>`,'left'),
 dates:P('cm-dates',260,'Due date',`<div style="padding:4px 8px 8px" class="stack"><input class="in" type="date" id="cdue" data-c="cf" data-v="due" value="${esc(c.due)}" aria-label="Due date"><div class="row wrap" style="gap:6px">${[['Today',0],['Tomorrow',1],['In 3 days',3],['Next week',7]].map(([l,n])=>`<button class="chipbtn" data-a="setDue" data-v="${n}">${l}</button>`).join('')}</div>${c.due?`<button class="btn sm danger" data-a="clearDue">Remove date</button>`:''}</div>`,'left'),
 check:P('cm-check',260,'Add checklist',`<form data-f="addList" class="stack" style="padding:4px 8px 8px"><label class="f">Title<input class="in" name="t" value="Checklist" id="newlist"></label><button class="btn pri">Add</button></form>`,'left'),
 members:P('cm-members',300,'Owner',`<div class="lbl">Card owner</div>${W.users.filter(u=>canSee(b,u.id)).map(u=>`<button class="it" data-a="setOwner" data-v="${u.id}">${av(U(u.id),'s22')}${esc(u.name)}${c.owner===u.id?'<span class="ck">✓</span>':''}</button>`).join('')}`,'left'),
 agents:P('cm-agents',320,'Add an agent',agentPickHTML(c,b),'left'),
 pri:P('cm-pri',220,'Priority',[['','None'],['Low','Low'],['High','High'],['Urgent','Urgent']].map(([v,l])=>`<button class="it" data-a="setPri" data-v="${v}">${v?priChip(v):'<span class="chip c-n">None</span>'}${c.pri===v?'<span class="ck">✓</span>':''}</button>`).join(''),'left')};
}
const isDateOnly=t=>typeof t==='number'&&t%86400000===0;
const fullDate=t=>isDateOnly(t)?new Date(t).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}):new Date(t).toLocaleString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
function checklistHTML(c,l){
 const n=l.items.length,dn=l.items.filter(x=>x.done).length,pct=n?Math.round(100*dn/n):0,vis=l.items.map((x,ii)=>[x,ii]).filter(([x])=>!(l.hide&&x.done));
 return `<section class="sec2 cl" data-list="${l.id}"><span class="ico">${I.list}</span><div class="bd"><div class="hd"><input class="in plain grow" data-c="listTitle" data-v="${l.id}" value="${esc(l.title)}" aria-label="Checklist title" style="font-weight:600;font-size:15px;height:32px;padding:4px 6px;margin-left:-6px">${dn?`<button class="btn sm" data-a="hideChecked" data-v="${l.id}">${l.hide?`Show checked items (${dn})`:'Hide checked items'}</button>`:''}<button class="btn sm" data-a="delList" data-v="${l.id}">Delete</button></div>
 <div class="prog" style="margin:0 0 2px -34px"><span class="n" style="text-align:right;padding-right:6px">${pct}%</span><div class="bar ${n&&dn===n?'full':''}"><i style="width:${pct}%"></i></div></div>
 <div style="margin-left:-34px;min-height:6px" data-zone="items" data-list="${l.id}">${vis.map(([x,ii])=>`<div class="ci ${x.done?'done':''}" style="padding-left:6px" data-drag="item" data-id="${l.id}:${ii}"><button class="cbx ${x.done?'on':''}" role="checkbox" aria-checked="${x.done}" aria-label="${esc(x.t)}" data-a="tick" data-v="${l.id}:${ii}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>${ui.editItem===l.id+':'+ii?`<form data-f="saveItem" data-v="${l.id}:${ii}" class="grow" style="margin-left:6px"><input class="in" name="t" value="${esc(x.t)}" aria-label="Edit item" style="width:100%;height:32px;padding:4px 8px"></form>`:`<span class="itxt" data-a="editItem" data-v="${l.id}:${ii}" title="Click to edit, drag to move">${esc(x.t)}</span>`}${x.blocked&&!x.done&&dec(x.blocked)?.status==='open'?`<button class="chip c-dec" style="cursor:pointer;border:0" data-a="openDec" data-v="${x.blocked}">${I.decision} Waiting on decision</button>`:''}<button class="x" aria-label="Delete item" data-a="delItem" data-v="${l.id}:${ii}">${I.x}</button></div>`).join('')}</div>${l.hide&&dn===n&&n?'<div class="t2 muted" style="padding:0 0 0 0">Everything in this checklist is complete!</div>':''}
 ${ui.addItem===l.id?`<form data-f="addItem" data-v="${l.id}" class="stack" style="gap:8px"><textarea class="in" name="t" rows="2" placeholder="Add an item" aria-label="New checklist item"></textarea><div class="row"><button class="btn pri sm">Add</button><button type="button" class="btn sm ghost" data-a="addItem" data-v="">Cancel</button></div></form>`:`<div><button class="btn sm" data-a="addItem" data-v="${l.id}">Add an item</button></div>`}</div></section>`;
}
function cardModal(c){
 const b=board(c.board),pops=cardPops(c),ods=W.decisions.filter(d=>d.card===c.id&&d.status==='open'&&!d.archived).sort((a,b)=>(toMe(b)-toMe(a))||(b.createdAt-a.createdAt));
 const stream=[...c.comments.map((m,i)=>({k:'c',at:m.at,m,i})),...W.decisions.filter(d=>d.card===c.id&&d.status==='resolved').map(d=>({k:'d',at:d.answer?.at||d.createdAt,d})),...(S.prefs.details?c.log.map(l=>({k:'l',at:l.at,l})):[])].sort((x,y)=>y.at-x.at);
 const lab=n=>{const l=BL(c.board).find(x=>x.n===n);return `<button class="lbar" style="--tc:${lcv(l?l.c:'#475569')};height:32px;min-width:48px;padding:0 12px;color:#fff;font-size:13px;font-weight:600;border-radius:4px" data-a="pop" data-v="cm-labels">${esc(n)}</button>`};
 const d=pd(c.due);
 return `<div class="modal cardm" role="dialog" aria-modal="true" aria-label="${esc(c.title)}">
 <div class="mh"><div class="rel"><button class="btn sm" style="font-weight:600" data-a="pop" data-v="cm-status" aria-haspopup="menu">${esc(b.cols.find(x=>x.id===c.col)?.name)} ${I.chev}</button>${pops.status}${pops.moveb}</div>${(c.formerly||[]).length?`<span class="t1 muted formerly" title="Links to ${esc(c.formerly.at(-1))} still open this card"><span class="mono">${esc(c.id)}</span> · formerly <span class="mono">${esc(c.formerly.at(-1))}</span></span>`:''}${c.archived?'<span class="chip c-n">Archived</span>':''}${isRO(b)?`<span class="t2 muted row" style="gap:6px">${I.lock} Read-only on the Free plan</span>`:''}
 <span class="end"></span><div class="rel"><button class="btn ib ghost" aria-label="Card actions" data-a="pop" data-v="cm-more">${I.more}</button>${pops.more}</div><button class="btn ib ghost" aria-label="Close" data-a="close">${I.x}</button></div>
 <div class="cm" ${S.prefs.asideW?`style="--asideW:${S.prefs.asideW}px"`:''}><div class="dropzone2" aria-hidden="true">${I.clip} Drop files to attach to this card</div><div class="l">
 <div class="ttlrow ${c.done?'done':''}">${ringBtn(c)}<textarea class="in plain" id="ctitle" rows="1" data-c="cf" data-v="title" aria-label="Title" style="font-size:var(--fs-title)">${esc(c.title)}</textarea></div>
 ${cardWorkers(c).map(a=>{const w=agWork(a);return `<div class="wkline">${av(A(a.id),'s22 wk')}<span class="ell"><b>${esc(a.name)}</b> is working on this${w.note?` · ${esc(w.note)}`:''}</span><button type="button" class="ctxlink" data-a="dm" data-v="${a.id}">Chat</button></div>`}).join('')}
 <div class="acts" style="margin-left:34px">
  <div class="rel"><button class="btn sm" data-a="pop" data-v="cm-add">${I.plus} Add</button>${pops.add}${c.labels.length?'':pops.labels}${c.pri?'':pops.pri}</div>
  <div class="rel"><button class="btn sm" data-a="pop" data-v="cm-dates">${I.clock} Dates</button>${c.due?'':pops.dates}</div>
  <div class="rel"><button class="btn sm" data-a="pop" data-v="cm-check">${I.list} Checklist</button>${pops.check}</div>
  <div class="rel"><button class="btn sm" data-a="pop" data-v="cm-members">${I.users} Owner</button>${pops.members}</div>
  <label class="btn sm" style="position:relative">${I.clip} Attachment<input type="file" multiple data-c="files" class="sr"></label></div>
 <div class="fields" style="margin-left:34px">
  <div class="field"><span>Owner</span><div class="row" style="gap:4px"><button class="chipbtn ownbtn" data-a="pop" data-v="cm-members" aria-label="Change owner">${av(U(c.owner),'s22')}<span>${esc(who(U(c.owner)).name)}</span></button></div></div>${cardAgentsField(c)}
  ${c.labels.length?`<div class="field"><span>Labels</span><div class="row wrap" style="gap:4px">${c.labels.map(lab).join('')}<div class="rel"><button class="chipbtn" style="height:32px;width:32px;justify-content:center" data-a="pop" data-v="cm-labels" aria-label="Edit labels">+</button>${pops.labels}</div></div></div>`:''}
  ${c.due?`<div class="field"><span>Due date</span><div class="rel row" style="gap:6px"><button class="cbx ${c.done?'on':''}" role="checkbox" aria-checked="${!!c.done}" aria-label="Complete" data-a="doneCard" data-v="${esc(c.id)}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button><button class="chipbtn" style="height:32px" data-a="pop" data-v="cm-dates">${d.toLocaleDateString('en-US',{month:'short',day:'numeric'})} ${dueChip(c).includes('Overdue')&&!c.done?'<span class="badge2 pill b-bad" style="height:20px">Overdue</span>':c.done?'<span class="badge2 pill b-ok" style="height:20px">Complete</span>':''}${I.chev}</button>${pops.dates}</div></div>`:''}
  ${c.pri?`<div class="field"><span>Priority</span><div class="rel"><button class="chipbtn" style="height:32px" data-a="pop" data-v="cm-pri">${priChip(c.pri)}${I.chev}</button>${pops.pri}</div></div>`:''}
 </div>
 ${decSection(c,ods)}
 <section class="sec2"><span class="ico">${I.desc}</span><div class="bd"><div class="hd"><h3 class="grow">Description</h3>${c.desc&&!ui.editDesc?`<button class="btn sm" data-a="editDesc">Edit</button>`:''}</div>
  ${ui.editDesc?descEditor(c)
   :c.desc?`<div class="descv mdx" data-a="editDesc" title="Click to edit">${mdFull(c.desc)}</div>`:`<button class="descempty" data-a="editDesc">Add a more detailed description…</button>`}</div></section>
 ${c.files.length?`<section class="sec2"><span class="ico">${I.clip}</span><div class="bd"><div class="hd"><h3 class="grow">Attachments</h3><label class="btn sm" style="position:relative">Add<input type="file" multiple data-c="files" class="sr"></label></div>
  ${c.files.map((f,i)=>`<div class="arow"><button class="th" data-a="viewFile" data-v="c:${esc(c.id)}:${i}" aria-label="Open ${esc(f.name)}">${preview(f,false)}</button><div class="grow"><button class="addc" style="padding:0;color:var(--ink);font-weight:600" data-a="viewFile" data-v="c:${esc(c.id)}:${i}">${esc(f.name)}</button><div class="t1 muted">${f.size?fsize(f.size)+' · ':''}<button class="lnk addc" style="padding:0;font-size:12px;text-decoration:underline" data-a="delFile" data-v="${i}">Remove</button></div></div></div>`).join('')}</div></section>`:''}
 ${(c.links||[]).length||ui.linkOpen===c.id?`<section class="sec2"><span class="ico">${sv('<path d="M10 14a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1M14 10a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1"/>',15)}</span><div class="bd"><div class="hd"><h3 class="grow">Links</h3>${ui.linkOpen===c.id?'':`<button class="btn sm" data-a="linkOpen">Add</button>`}</div>
  <div class="lnks">${(c.links||[]).map((l,i)=>{const k=linkInfo(l.url);return `<div class="lnkc lk-${k.kind}"><span class="lki">${LINK_IC[k.kind]||LINK_IC.web}</span><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" class="grow"><b>${esc(k.title)}</b><span>${esc(k.label)}${k.label!==k.host?' · '+esc(k.host):''}</span></a>${ghChip(l.url,true)}<button class="btn ib ghost sm" data-a="delLink" data-v="${i}" aria-label="Remove link">${I.x}</button></div>`}).join('')}</div>
  ${ui.linkOpen===c.id?`<form data-f="addLinkF" class="row" style="gap:6px;margin-top:8px"><input class="in grow" id="lnkIn" placeholder="Paste a link: GitHub PR, Trello card, Figma, Notion…" aria-label="Link URL" autocomplete="off"><button class="btn pri sm">Add</button><button type="button" class="btn ghost sm" data-a="linkClose">Cancel</button></form>`:''}</div></section>`:''}
 ${c.checklists.map(l=>checklistHTML(c,l)).join('')}
 </div>
 <div class="cmsplit" role="separator" aria-orientation="vertical" aria-label="Resize comments and activity" tabindex="0" title="Drag to resize · double-click to reset"></div><aside class="r"><div class="row"><span class="row grow b" style="font-size:15px">${I.cmtL} Comments and activity</span><button class="btn sm" data-a="details">${S.prefs.details?'Hide details':'Show details'}</button></div>
 <form data-f="comment" data-k="c:${c.id}" data-draft="c:${c.id}" class="cform stack ${cmFiles('c:'+c.id).length?'has':''}" style="gap:8px">${menPop('cmt',c.board,c.id)}<textarea class="in" id="cmt" name="t" placeholder="Write a comment…" aria-label="Comment"></textarea>${cbar('c:'+c.id,'Save','⌘Enter · @mention a person or agent')}</form>

 <div class="stream">${stream.map(e=>e.k==='c'?`<div class="ev">${av(e.m.by,'s30')}<div class="grow"><div><b>${esc(cmtAuthor(e.m))}</b> <span class="meta2">${fullDate(e.at)}</span></div>${ui.editCmt===e.i?`<form data-f="editCmt" data-v="${e.i}" class="stack cedit" style="gap:var(--s-xs)"><textarea class="in" name="t" rows="3" maxlength="10000" aria-label="Edit comment">${esc(e.m.text||'')}</textarea><div class="row" style="gap:var(--s-xs)"><button class="btn sm pri">Save</button><button type="button" class="btn sm ghost" data-a="editCmt" data-v="">Cancel</button></div></form>`:e.m.text?`<div class="bubble mdx">${mdCmt(e.m.text)}</div>`:''}${mFiles(e.m.files,'cc:'+c.id+':'+e.i)}${ui.editCmt===e.i?'':`<div class="meta2 row" style="gap:10px"><button class="lnk" data-a="replyTo" data-v="${esc(who(e.m.by).name)}">Reply</button>${e.m.by.type==='user'&&e.m.by.id===S.me&&e.m.text?`<button class="lnk" data-a="editCmt" data-v="${e.i}">Edit</button>`:''}${e.m.edited?'<span class="meta2" title="Edited">(edited)</span>':''}${(e.m.by.type==='user'&&e.m.by.id===S.me)||isAdmin()?`<button class="lnk" data-a="delComment" data-v="${e.i}">Delete</button>`:''}</div>`}</div></div>`
  :e.k==='d'?`<div class="ev" style="cursor:pointer" data-a="openDec" data-v="${e.d.id}">${(()=>{const g=ansAgent(e.d.answer);return g&&g.id?av(A(g.id),'s30'):av(U(e.d.answer?.by||''),'s30')})()}<div class="grow"><div>${ansAgent(e.d.answer)?`<b>${esc(ansAgent(e.d.answer).name)}</b> closed its own question: ${esc(e.d.title)}`:`<b>${esc(who(U(e.d.answer?.by||'')).name)}</b> answered <b>${esc(who(e.d.from).name)}</b>: ${esc(e.d.title)}`}</div><div class="row evdecm"><span class="chip c-ok">${esc(e.d.answer?.opt?e.d.options.find(o=>o.k===e.d.answer.opt)?.label:ansAgent(e.d.answer)?'No answer needed':'Answered')}</span><span class="meta2">${fullDate(e.at)}</span></div></div></div>`
  :e.l.by&&e.l.by.type==='agent'&&agent(e.l.by.id)?`<div class="ev agev">${av(A(e.l.by.id),'s30')}<div class="grow"><div class="evhd"><b>${esc(agLogSplit(e.l)[0])}</b> <span class="meta2">${fullDate(e.at)}</span></div><div class="t2">${esc(agLogSplit(e.l)[1])}</div></div></div>`:`<div class="ev"><span class="ag s30" style="background:var(--sunk);border-color:var(--line);color:var(--mut)">${I.activity}</span><div class="grow"><div class="t2">${esc(e.l.t)}</div><div class="meta2">${fullDate(e.at)}</div></div></div>`).join('')||'<div class="t2 muted">No comments yet.</div>'}</div>
 </aside></div></div>`;
}

const pinFull=d=>`<div class="row t1" style="color:var(--sub)">${av(d.from,'s22')}<b>${esc(decAsker(d))}</b> asked ${esc(first(who(d.to).name))} · ${ago(d.createdAt)}</div><b class="pintitle">${esc(d.title)}</b>${d.context?`<p class="pinctx">${esc(d.context.replace(/[*`_#>]/g,'').replace(/\s+/g,' ').trim())}</p>`:''}${1?`<button class="lnk pinfull" data-a="openDec" data-v="${d.id}" title="Open in Decisions">${(d.blocks||[]).length?`Full context and ${pl(d.blocks.length,'visual')}`:(d.context?'Full context':'Open in Decisions')} ${I.extl}</button>`:''}
  ${d.options.length&&toMe(d)?`<div class="stack" style="gap:6px">${d.options.map(o=>`<button class="toggle ${ui.sel[d.id]===o.k?'on':''}" style="padding:8px 10px;justify-content:flex-start;background:var(--panel)" data-a="pick" data-v="${d.id}:${o.k}" aria-pressed="${ui.sel[d.id]===o.k}"><b>${o.k}</b> ${esc(o.label)}${o.rec?'<span class="rec end">Agent\'s pick</span>':''}</button>`).join('')}</div>`:''}
  ${d.files.length?`<div class="row wrap" style="gap:6px">${d.files.map((f,i)=>`<button class="chipbtn" style="background:var(--panel)" data-a="viewFile" data-v="d:${d.id}:${i}">${I.clip}${esc(f.name)}</button>`).join('')}</div>`:''}
  <div class="row">${toMe(d)&&d.options.length?`<button class="btn pri sm" data-a="answer" data-v="${d.id}" ${ui.sel[d.id]?'':'disabled'}>${ui.sel[d.id]?'Choose '+ui.sel[d.id]:'Pick an option'}</button>`:''}${toMe(d)?`<button class="btn sm" data-a="openDec" data-v="${d.id}">Discuss</button>`:''}</div>`;
function pinBlock(c,ods){if(!ods.length)return'';
 const openBtn=d=>`<button class="btn ib ghost sm pinopen" data-a="openDec" data-v="${d.id}" title="Open in Decisions" aria-label="Open in Decisions">${I.extl}</button>`;
 if(ods.length===1){const d=ods[0];return `<div class="pin"><div class="row"><span class="pintag grow">${I.decision} Decision</span></div>${pinFull(d)}</div>`}
 const exp=(ui.pinX||{})[c.id]??ods[0].id,all=(ui.pinAll||{})[c.id],shown=all?ods:ods.slice(0,3),mine=ods.filter(toMe).length;
 return `<div class="pin pinmulti"><div class="row"><span class="pintag grow">${I.decision} ${ods.length} decisions${mine?` <span class="pinsub">· ${mine} waiting on you</span>`:''}</span></div>
 <div class="pinlist">${shown.map(d=>{const o=d.id===exp;return `<div class="pinrow ${o?'on':''}"><div class="pinhd"><button class="pinx" data-a="pinX" data-v="${c.id}:${o?'':d.id}" aria-expanded="${o}">${av(d.from,'s22')}<span class="grow" style="min-width:0"><span class="pinrt">${decUnread(d)?'<i class="ddot" aria-label="New"></i>':''}${esc(d.title)}</span><span class="pinrm">${esc(who(d.from).name)} → ${toMe(d)?'you':esc(first(who(d.to).name))} · ${ago(d.createdAt)}</span></span><span class="pinchev">${I.chev}</span></button></div>${o?`<div class="pinbody">${pinFull(d).replace(/^<div class="row t1"[\s\S]*?<\/div>/,'').replace('<b class="pintitle">'+esc(d.title)+'</b>','')}</div>`:''}</div>`}).join('')}</div>
 ${ods.length>3?`<button class="lnk pinmore" data-a="pinAll" data-v="${c.id}">${all?'Show fewer':`Show ${ods.length-3} more`}</button>`:''}</div>`}
function descEditor(c){const v=ui.descDraft??c.desc,pv=ui.descPrev;
 return `<form data-f="saveDesc" class="mded ${pv?'pv':''}"><div class="mdbar" role="toolbar" aria-label="Formatting">${MDB.map(x=>x==='|'?'<span class="mdsep"></span>':`<button type="button" class="mdb" data-a="mdFmt" data-v="${x[0]}" title="${x[2]}" aria-label="${x[2]}" ${pv?'disabled':''}>${I[x[1]]}</button>`).join('')}<span class="grow"></span><div class="seg mdseg" role="tablist"><button type="button" class="${pv?'':'on'}" data-a="descPrev" data-v="0" role="tab" aria-selected="${!pv}">Write</button><button type="button" class="${pv?'on':''}" data-a="descPrev" data-v="1" role="tab" aria-selected="${!!pv}">Preview</button></div></div>
 ${pv?`<div class="mdprev mdx">${v.trim()?mdFull(v):'<p class="muted">Nothing to preview.</p>'}</div><textarea name="t" hidden>${esc(v)}</textarea>`:`<textarea class="mdta" id="descEd" name="t" rows="7" aria-label="Description" placeholder="Add a more detailed description… Markdown works: **bold**, - lists, [links](https://…)">${esc(v)}</textarea>`}</form>
 <div class="row mdfoot"><button class="btn pri sm" data-a="descSave">Save</button><button type="button" class="btn sm ghost" data-a="editDesc" data-v="0">Cancel</button><span class="grow"></span><span class="t1 muted">Markdown supported · ⌘/Ctrl+Enter to save</span></div>`}
function decSection(c,ods){const done=W.decisions.filter(d=>d.card===c.id&&d.status!=='open'&&!d.archived).sort((a,b)=>(b.answer?.at||b.createdAt)-(a.answer?.at||a.createdAt));
 if(!ods.length&&!done.length)return'';const fold=(S.prefs.decFold||{})[c.id]!==false?(S.prefs.decFold||{})[c.id]:false,showDone=!!(S.prefs.decDone||{})[c.id];
 const mine=ods.filter(toMe).length;
 return `<section class="sec2 decsec"><span class="ico">${I.decision}</span><div class="bd"><div class="hd"><h3 class="grow">Decisions${ods.length?` <span class="decsec-n">${ods.length} open${mine?` · ${mine} waiting on you`:''}</span>`:''}</h3></div>
 ${ods.length?pinBlock(c,ods):''}
 ${done.length?`<button type="button" class="decdone-t" data-a="decDoneT" data-v="${c.id}" aria-expanded="${showDone}"><span class="chev ${showDone?'up':''}">${I.chev}</span>${pl(done.length,'answered decision')}</button>
 ${showDone?`<div class="decdone">${done.map(d=>{const a=d.answer,by=ansAgent(a)&&ansAgent(a).id?A(ansAgent(a).id):a?.by?U(a.by):d.to;return `<button type="button" class="decdone-r" data-a="openDec" data-v="${d.id}"><span class="grow" style="min-width:0"><span class="decdone-q">${esc(d.title)}</span><span class="decdone-a">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',12)}${esc(decAnsLabel(d))}</span>${a?.note&&a.opt&&a.opt!=='other'&&!/^Answered by /.test(a.note)?`<span class="decdone-n">“${esc(a.note)}”</span>`:''}<span class="decdone-m">${esc(who(by).name)} · ${a?.at?ago(a.at):ago(d.createdAt)}</span></span><span class="decdone-go">${I.extl}</span></button>`}).join('')}</div>`:''}`:''}
 </div></section>`}
Object.assign(act,{tick(v,t){const c=card(ui.card),[li,ii]=v.split(':'),l=c.checklists.find(x=>x.id===li),x=l.items[+ii];x.done=!x.done;log(c,`${me().name} ${x.done?'completed':'reopened'} “${x.t}”`);save();
  t.classList.toggle('on',x.done);t.setAttribute('aria-checked',x.done);t.classList.remove('bump');void t.offsetWidth;if(x.done)t.classList.add('bump');t.closest('.ci').classList.toggle('done',x.done);
  const sec=t.closest('.cl'),n=l.items.length,dn=l.items.filter(y=>y.done).length,pct=n?Math.round(100*dn/n):0;sec.querySelector('.bar i').style.width=pct+'%';sec.querySelector('.bar').classList.toggle('full',n>0&&dn===n);sec.querySelector('.prog .n').textContent=pct+'%';
  if(n&&dn===n)toast(`“${l.title}” complete`)}});
Object.assign(act,{delItem(v){const c=card(ui.card),s=snap(),[li,ii]=v.split(':');const rm=c.checklists.find(x=>x.id===li).items.splice(+ii,1)[0];if(rm)log(c,`${me().name} deleted checklist item “${rm.t}”`);commit();toast('Checklist item deleted',s)}});
Object.assign(act,{delList(v){const c=card(ui.card),s=snap(),l=c.checklists.find(x=>x.id===v);c.checklists=c.checklists.filter(x=>x!==l);commit();toast(`Checklist “${l.title}” deleted`,s)}});
Object.assign(act,{addItem(v){ui.addItem=v||null;render();$('form[data-f=addItem] textarea')?.focus()}});
Object.assign(act,{doneCard(v){const c=card(v);if(!c)return;c.done=!c.done;log(c,`${me().name} marked it ${c.done?'complete':'incomplete'}`);save();
  $$(`.cdone[data-v="${CSS.escape(v)}"]`).forEach(b=>{const host=b.closest('.card,.ttlrow,tr');host?.classList.toggle('done',c.done);b.setAttribute('aria-pressed',c.done);const r=b.querySelector('.ring');r.classList.toggle('on',c.done&&!host);r.classList.remove('bump');void r.offsetWidth;if(c.done)r.classList.add('bump')});$$('.cbx[data-a=doneCard]').forEach(b=>{b.classList.toggle('on',c.done);b.setAttribute('aria-checked',c.done)})}});
Object.assign(act,{cardCol(v){const c=card(ui.card);if(c.col===v)return;moveCardTo(c,v);log(c,`${me().name} moved it to ${board(c.board).cols.find(x=>x.id===v).name}`);commit()}});
Object.assign(act,{cardBoard(v){const c=card(ui.card),nb=board(v),ob=board(c.board),from=ob.name;c.labels.forEach(n=>{if(!nb.labels.find(x=>x.n===n)){const l=ob.labels.find(x=>x.n===n);if(l)nb.labels.push({...l})}});c.board=nb.id;c.col=nb.cols[0].id;moveCardTo(c,c.col);log(c,`Moved from ${from} to ${nb.name}`);commit();toast(`Moved to ${nb.name}`)}});
Object.assign(act,{setDue(v){const c=card(ui.card),d=today();d.setDate(d.getDate()+ +v);c.due=ymd(d);log(c,`Due date set to ${c.due}`);commit()}});
Object.assign(act,{setPri(v){const c=card(ui.card);c.pri=v;log(c,`Priority set to ${v||'none'}`);commit()}});
Object.assign(act,{editItem(v){ui.editItem=v;render();const i=$('form[data-f=saveItem] input');if(i){i.focus();i.setSelectionRange(i.value.length,i.value.length)}}});
Object.assign(act,{details(){S.prefs.details=!S.prefs.details;commit()}});
Object.assign(act,{mdFmt(v){const t=$('#descEd');if(t)mdApply(t,v)}});
Object.assign(act,{descPrev(v){const t=$('#descEd');if(t)ui.descDraft=t.value;ui.descPrev=v==='1';render();if(!ui.descPrev){const e=$('#descEd');e?.focus()}}});
Object.assign(act,{descSave(){const f=$('form[data-f=saveDesc]');if(f)f.requestSubmit()}});
Object.assign(act,{hideChecked(v){const l=card(ui.card).checklists.find(x=>x.id===v);l.hide=!l.hide;commit()}});
Object.assign(act,{ctab(v){ui.ctab=v;render()}});
Object.assign(act,{archive(){ui.modal='archive';render()}});
Object.assign(act,{archiveCol(v){const s=snap(),list=W.cards.filter(c=>c.board===ui.board&&c.col===v&&!c.archived);if(!list.length){toast('No cards to archive');return}list.forEach(c=>{c.archived=true;decArchiveWithCard(c);log(c,'Archived')});commit();toast(`${list.length} cards archived`,s)}});
Object.assign(act,{clearDue(){const c=card(ui.card);c.due='';log(c,`${me().name} removed the due date`);commit()}});
Object.assign(act,{dupCard(){if(atCardLimit()){cardLimitBox();return}const c=card(ui.card),b=board(c.board),n=JSON.parse(JSON.stringify(c));n.id=nextId(b);n.title=c.title+' (copy)';n.comments=[];n.log=[{t:me().name+' copied this from '+c.id,at:Date.now(),by:U(S.me)}];items(n).forEach(x=>delete x.blocked);n.done=false;W.cards.splice(W.cards.indexOf(c)+1,0,n);ui.card=n.id;commit();toast(n.id+' created')}});
Object.assign(act,{archiveCard(){archiveToggle(card(ui.card))}});
Object.assign(act,{pinX(v){const [cid,id]=v.split(':');ui.pinX=ui.pinX||{};ui.pinX[cid]=id||'';render()}});
Object.assign(act,{pinAll(v){ui.pinAll=ui.pinAll||{};ui.pinAll[v]=!ui.pinAll[v];render()}});
Object.assign(act,{actF(v){ui.actF=v;render()}});
Object.assign(act,{archiveDec(v){const d=dec(v);if(!d)return;const sn=snap();d.archived=true;{const c=card(d.card);if(c)log(c,`${me().name} archived decision: ${d.title}`)}ui.pop=null;commit();toast('Decision archived',sn)}});
Object.assign(act,{linkOpen(){ui.linkOpen=ui.card;ui.pop=null;render();$('#lnkIn')?.focus()}});
Object.assign(act,{linkClose(){ui.linkOpen=null;render()}});
Object.assign(act,{addLink(){const t=$('#lnkIn');const u=(t?.value||'').trim();if(!u)return;let url=u;if(!/^https?:\/\//i.test(url))url='https://'+url;try{new URL(url)}catch(_){toast("That doesn't look like a link");return}const c=card(ui.card);c.links=c.links||[];if(c.links.some(l=>l.url===url)){toast('Already linked');return}c.links.push({url,at:Date.now()});log(c,`${me().name} linked ${linkInfo(url).label}`);ui.pop=null;ui.linkOpen=null;commit()}});
Object.assign(act,{delLink(v){const c=card(ui.card);if(!c?.links)return;const sn=snap();const rl=c.links.splice(+v,1)[0];if(rl)log(c,`${me().name} removed link ${linkInfo(rl.url||rl).label}`);commit();toast('Link removed',sn)}});
Object.assign(act,{delComment(v){const s=snap();card(ui.card).comments.splice(+v,1);commit();toast('Comment deleted',s)}});
Object.assign(forms,{addLinkF(){act.addLink()}});
Object.assign(forms,{addCard(f,v){const t=f.elements.t.value.trim();if(!t)return;if(ui.addDraft)ui.addDraft[v]='';if(atCardLimit()){cardLimitBox();return}const b=board(ui.board),id=nextId(b);
  W.cards.push({id,board:b.id,col:v,title:t,labels:[],pri:'',owner:S.me,agents:[],due:'',st:'',desc:'',checklists:[],done:false,comments:[],files:[],archived:false,log:[{t:'Card created by '+me().name,at:Date.now(),by:U(S.me)}]});ui.fresh.add('card:'+id);commit()}});
Object.assign(forms,{addItem(f,v){const t=f.elements.t.value.trim();if(!t)return;const l=card(ui.card).checklists.find(x=>x.id===v);l.items.push({t,done:false});commit();$('form[data-f=addItem] textarea')?.focus()}});
Object.assign(forms,{saveItem(f,v){const c=card(ui.card),[li,ii]=v.split(':'),l=c.checklists.find(x=>x.id===li),t=f.elements.t.value.trim();if(l&&t)l.items[+ii].t=t;ui.editItem=null;commit()}});
Object.assign(forms,{saveDesc(f){const c=card(ui.card),t=f.elements.t.value.trim();ui.descDraft=null;ui.descPrev=false;if(t!==c.desc){c.desc=t;log(c,`${me().name} updated the description`)}ui.editDesc=false;commit()}});
Object.assign(forms,{addList(f){const t=f.elements.t.value.trim()||'Checklist',c=card(ui.card),id=uid('l');c.checklists.push({id,title:t,items:[]});ui.addItem=id;ui.pop=null;log(c,`${me().name} added checklist “${t}”`);commit();$('form[data-f=addItem] textarea')?.focus()}});
Object.assign(forms,{comment(f){const t=f.elements.t.value.trim(),c=card(ui.card),files=cmFiles('c:'+c.id).slice();if(!t&&!files.length)return;c.comments.push({by:U(S.me),text:t,files,at:Date.now()});mentionedUsers(t,c.board).forEach(u=>notify(`${me().name} mentioned you on ${c.id}: ${t.slice(0,120)}`,null,null,{to:u.id,type:'mention',by:U(S.me),card:c.id}));if(files.length)log(c,`${me().name} attached ${files.length} file${files.length>1?'s':''} to a comment`);ui.cmFiles=[];f.elements.t.value='';commit();if(!t)return;
  const a=c.agents.map(agent).filter(Boolean).find(a=>t.toLowerCase().includes('@'+a.name.toLowerCase())||t.toLowerCase().includes('@'+a.ini.toLowerCase()));
  if(a)later(()=>c.comments.push({by:A(a.id),text:a.paused?"I'm paused right now.":agentSays(t,true),at:Date.now()}))}});
/* markdown toolbar for the description editor */
function mdApply(t,k){const s=t.selectionStart,e=t.selectionEnd,v=t.value,sel=v.slice(s,e);
 const wrap=(a,b,ph)=>{const txt=sel||ph;t.setRangeText(a+txt+b,s,e,'end');if(!sel){t.setSelectionRange(s+a.length,s+a.length+txt.length)}};
 const lines=(fn)=>{const ls=v.lastIndexOf('\n',s-1)+1,le=v.indexOf('\n',e);const end=le<0?v.length:le;const block=v.slice(ls,end).split('\n').map(fn).join('\n');t.setRangeText(block,ls,end,'end');if(s===e){const p=ls+block.length;t.setSelectionRange(p,p)}else t.setSelectionRange(ls,ls+block.length)};
 if(k==='bold')wrap('**','**','bold text');else if(k==='ital')wrap('*','*','italic text');else if(k==='strike')wrap('~~','~~','text');
 else if(k==='code'){sel.includes('\n')?wrap('```\n','\n```','code'):wrap('`','`','code')}
 else if(k==='link'){const txt=sel||'link text';t.setRangeText(`[${txt}](https://)`,s,e,'end');const p=s+txt.length+3;t.setSelectionRange(p,p+8)}
 else if(k==='h')lines(l=>/^### /.test(l)?l.replace(/^### /,''):/^## /.test(l)?l.replace(/^## /,'### '):/^# /.test(l)?l.replace(/^# /,'## '):'# '+l);
 else if(k==='ul')lines(l=>/^- (?!\[)/.test(l)?l.slice(2):'- '+l.replace(/^(\d+[.)]|- \[[ x]\]) /,''));
 else if(k==='ol'){let n=0;lines(l=>/^\d+[.)] /.test(l)?l.replace(/^\d+[.)] /,''):`${++n}. `+l.replace(/^- (\[[ x]\] )?/,''))}
 else if(k==='task')lines(l=>/^- \[[ x]\] /.test(l)?l.replace(/^- \[[ x]\] /,''):'- [ ] '+l.replace(/^(- |\d+[.)] )/,''));
 else if(k==='quote')lines(l=>/^> /.test(l)?l.slice(2):'> '+l);
 else if(k==='hr'){const pre=s&&v[s-1]!=='\n'?'\n':'';t.setRangeText(pre+'\n---\n',s,e,'end')}
 t.focus();t.dispatchEvent(new Event('input',{bubbles:true}))}
document.addEventListener('mousedown',e=>{if(e.target.closest?.('.mdbar .mdb'))e.preventDefault()});
document.addEventListener('keydown',e=>{const t=e.target;if(t?.id!=='descEd'||!(e.metaKey||e.ctrlKey))return;const k={b:'bold',i:'ital',k:'link'}[e.key.toLowerCase()];if(k){e.preventDefault();e.stopPropagation();mdApply(t,k)}},true);
document.addEventListener('keydown',e=>{const t=e.target;if(t?.id!=='descEd'||e.key!=='Enter'||e.shiftKey||e.metaKey||e.ctrlKey)return;const v=t.value,s=t.selectionStart;if(s!==t.selectionEnd)return;const ls=v.lastIndexOf('\n',s-1)+1,line=v.slice(ls,s);const m=line.match(/^(\s*)(- \[[ xX]\] |[-*] |(\d+)([.)]) )/);if(!m)return;e.preventDefault();if(line.trim()===m[2].trim()){t.setRangeText('',ls,s,'end');return}const nx=m[3]?`${m[1]}${+m[3]+1}${m[4]} `:m[1]+m[2].replace(/\[[xX]\]/,'[ ]');t.setRangeText('\n'+nx,s,s,'end')},true);
/* card detail: resizable split between the card and Comments and activity */
document.addEventListener('pointerdown',e=>{const h=e.target.closest?.('.cmsplit');if(!h)return;e.preventDefault();const cm=h.closest('.cm'),r=cm.querySelector(':scope>.r');if(!r)return;const box=cm.getBoundingClientRect();h.setPointerCapture(e.pointerId);h.classList.add('drag');document.documentElement.classList.add('resizing');
 const mv=ev=>{const w=Math.round(Math.max(300,Math.min(box.width*0.6,box.right-ev.clientX)));cm.style.setProperty('--asideW',w+'px');S.prefs.asideW=w};
 const up=()=>{h.removeEventListener('pointermove',mv);h.removeEventListener('pointerup',up);h.classList.remove('drag');document.documentElement.classList.remove('resizing');save()};
 h.addEventListener('pointermove',mv);h.addEventListener('pointerup',up)});
document.addEventListener('dblclick',e=>{const h=e.target.closest?.('.cmsplit');if(!h)return;delete S.prefs.asideW;save();h.closest('.cm').style.removeProperty('--asideW')});
document.addEventListener('keydown',e=>{const h=e.target.closest?.('.cmsplit');if(!h||!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const cm=h.closest('.cm'),cur=S.prefs.asideW||cm.querySelector(':scope>.r').offsetWidth,w=Math.max(300,Math.min(cm.offsetWidth*0.6,cur+(e.key==='ArrowLeft'?24:-24)));S.prefs.asideW=w;cm.style.setProperty('--asideW',w+'px');h.setAttribute('aria-valuenow',w);save()});

/* ---------- moving a card to another board: keeps its number if free ---------- */
function renameCard(c,nid){const old=c.id;if(old===nid)return;
 W.decisions.forEach(d=>{if(d.card===old)d.card=nid});
 Object.values(W.dms||{}).forEach(L=>(L||[]).forEach(m=>{(m.refs||[]).forEach(r=>{if(r.type==='card'&&r.id===old)r.id=nid});if(m.ctx&&m.ctx.type==='card'&&m.ctx.id===old)m.ctx.id=nid;if(m.card===old)m.card=nid}));
 (W.notifs||[]).forEach(n=>{if(n.card===old)n.card=nid});
 W.cardAlias=W.cardAlias||{};Object.keys(W.cardAlias).forEach(k=>{if(W.cardAlias[k]===old)W.cardAlias[k]=nid});W.cardAlias[old]=nid;
 c.formerly=[...(c.formerly||[]),old];c.id=nid;if(ui.card===old)ui.card=nid}
act.cardBoard=function(v){const c=card(ui.card),nb=board(v),ob=board(c.board),from=ob.name,old=c.id;
 c.labels.forEach(n=>{if(!nb.labels.find(x=>x.n===n)){const l=ob.labels.find(x=>x.n===n);if(l)nb.labels.push({...l})}});
 const num=+(old.split('-').pop()),want=nb.prefix+'-'+num;let nid=want;
 if(card(want)&&card(want)!==c){nid=nextId(nb)}else{W.seq[nb.id]=Math.max(W.seq[nb.id]||0,num)}
 renameCard(c,nid);c.board=nb.id;c.col=nb.cols[0].id;moveCardTo(c,c.col);log(c,`Moved from ${from} to ${nb.name}${nid!==old?` (was ${old})`:''}`);commit();toast(nid!==old?`Moved to ${nb.name} as ${nid}. Links to ${old} still open it.`:`Moved to ${nb.name}`)};

/* ---------- Agents: card › Agents field, picker and removable chips ---------- */
function cardAgentsField(c){const b=board(c.board),ags=c.agents.map(agent).filter(Boolean);if(isGuest()&&!ags.length)return'';
 return `<div class="field"><span>Agents</span><div class="row wrap cagents" style="gap:6px">${ags.map(a=>`<span class="agchip"><button type="button" class="agchip-m" data-a="dm" data-v="${a.id}" title="Message ${esc(a.name)}">${av(A(a.id),'s22')}<span class="ell">${esc(a.name)}</span>${cardWorkers(c).some(w=>w.id===a.id)?'<i class="wdot" title="Working on this card"></i>':''}</button>${isGuest()?'':`<button type="button" class="agchip-x" data-a="cardAgentRm" data-v="${a.id}" aria-label="Remove ${esc(a.name)} from this card" title="Remove from card">${I.x}</button>`}</span>`).join('')}
 ${isGuest()?'':`<span class="rel"><button type="button" class="chipbtn addag" data-a="pop" data-v="cm-agents" aria-haspopup="dialog" aria-expanded="${ui.pop==='cm-agents'}">${I.plus} ${ags.length?'Add':'Add an agent'}</button>${ui.pop==='cm-agents'?cardPops(c).agents:''}</span>`}</div></div>`}
function agentPickHTML(c,b){const q=(ui.agq||'').toLowerCase(),all=vagents().filter(a=>!q||(a.name+' '+(user(a.owner)?.name||'')).toLowerCase().includes(q));
 const can=all.filter(a=>agentSees(a,b)),cant=all.filter(a=>!agentSees(a,b));
 const row=(a,ok)=>{const on=c.agents.includes(a.id);return `<button type="button" class="it agpick ${on?'on':''}" data-a="togAgent" data-v="${a.id}" aria-pressed="${on}" ${ok||on?'':'disabled'}>${av(A(a.id),'s22')}<span class="grow" style="min-width:0"><b class="t2 ell" style="display:block;font-weight:500">${esc(a.name)}</b><span class="t1 muted ell" style="display:block">${ok?`${esc(first(user(a.owner)?.name)||'Shared')}’s · ${agentOnline(a)?'session open':'not running now'}`:`Can’t see ${esc(b.name)} · ask ${esc(first(user(a.owner)?.name)||'its owner')} to share it`}</span></span>${on?'<span class="ck">✓</span>':''}</button>`};
 return `<div style="padding:2px 6px 6px"><input class="in sm" id="agq" data-c="agq" value="${esc(ui.agq||'')}" placeholder="Find an agent" aria-label="Find an agent" style="width:100%"></div>
 ${can.length?`<div class="lbl">Can see ${esc(b.name)}</div>${can.map(a=>row(a,true)).join('')}`:''}${cant.length?`<div class="lbl">No access to this board</div>${cant.map(a=>row(a,false)).join('')}`:''}
 ${all.length?'':`<div class="lbl" style="padding:8px 10px">${vagents().length?'No agent matches.':'No agents in this workspace yet.'}</div>`}<hr><button class="it" data-a="connect">${I.plus} Connect an agent</button>
 <p class="sample" style="margin:4px 10px 6px">Adding an agent tells it this card is for it. It still works only on boards it can see.</p>`}
act.cardAgentRm=function(v){const c=card(ui.card),a=agent(v);if(!c||!a)return;const s=snap();c.agents=c.agents.filter(x=>x!==v);log(c,`${a.name} removed from the card`);commit();toast(`${a.name} removed from ${c.id}. It can still see the board.`,s)};
document.addEventListener('input',e=>{if(e.target.id==='agq'){ui.agq=e.target.value;const p=e.target.selectionStart;render();const n=$('#agq');if(n){n.focus();n.setSelectionRange(p,p)}}});
{const _a=act.archiveCol;act.archiveCol=function(v){const col=board(ui.board)?.cols.find(c=>c.id===v);_a.call(this,v);if(col&&/^\d+ cards archived$/.test(ui.toast||'')){ui.toast=ui.toast.replace('archived',`in “${col.name}” archived`);renderToast()}}}

/* ---------- item 11 · people on cards; item 18 agent authors; who is working on a card ---------- */
const MAXP=2;
function peopleField(c){const b=board(c.board),ro=isGuest()||isRO(b),ppl=(c.people||[]).filter(id=>user(id)&&canSee(b,id));
 const pick=ui.pop==='cm-people'?`<div class="pop${fr('pop')}" style="width:260px;left:0;top:calc(100% + 4px)" role="menu"><div class="ttl">People on this card<button class="cl" data-a="pop" data-v="cm-people" aria-label="Close">${I.x}</button></div><input class="in sm" style="margin:4px 8px 6px;width:calc(100% - 16px)" placeholder="Find a person" data-c="pplQ" value="${esc(ui.pplQ||'')}" aria-label="Find a person"><div class="dlbl">Can see ${esc(b.name)}</div>${W.users.filter(u=>canSee(b,u.id)&&u.id!==c.owner&&(!ui.pplQ||u.name.toLowerCase().includes(ui.pplQ.toLowerCase()))).map(u=>`<button class="it" role="menuitemcheckbox" aria-checked="${ppl.includes(u.id)}" data-a="pplTog" data-v="${u.id}">${av(U(u.id),'s22')}<span class="grow">${esc(u.name)}${u.role==='Guest'?' <span class="t1 muted">guest</span>':''}</span>${ppl.includes(u.id)?I.check||'✓':''}</button>`).join('')||`<p class="t1 muted" style="margin:4px 10px 6px">${(ui.pplQ||'').trim()?'No one by that name can see this board.':'No one else can see this board.'}</p>`}<p class="sample" style="margin:6px 10px 8px">People get this card’s comments and decision notes, like the owner. <b>${esc(first(who(U(c.owner)).name))}</b> owns it.</p></div>`:'';
 return `<div class="field"><span>People</span><div class="rel pchips">${ppl.map(id=>`<span class="pchip">${av(U(id),'s22')}<span>${esc(first(user(id).name))}</span>${ro?'':`<button type="button" class="x" data-a="pplTog" data-v="${id}" aria-label="Remove ${esc(user(id).name)} from this card">${I.x}</button>`}</span>`).join('')}${ro?'':`<button class="chipbtn" style="height:32px" data-a="pop" data-v="cm-people" aria-haspopup="menu" aria-expanded="${ui.pop==='cm-people'}">${I.plus} ${ppl.length?'Add':'Add people'}</button>`}${pick}</div></div>`}
const _cardModal8=cardModal;
cardModal=function(c){let h=_cardModal8(c);
 const ownEnd=h.indexOf('<span>Owner</span>');if(ownEnd>=0){const k='</button></div></div>',fe=h.indexOf(k,ownEnd);if(fe>=0)h=h.slice(0,fe+k.length)+peopleField(c)+h.slice(fe+k.length)}
 h=h.replace(`<button class="it" data-a="pop" data-v="cm-members">${I.users} Members and agents</button>`,`<button class="it" data-a="pop" data-v="cm-members">${I.users} Owner</button><button class="it" data-a="pop" data-v="cm-people">${I.users} People</button><button class="it" data-a="pop" data-v="cm-agents">${I.bot} Agents</button>`);
 // the session working on the card, its status, and Message to that session
 {const L=allSess().filter(x=>sessCards(x.s).includes(c.id)&&sessStatus(x.s)!=='ended');if(L.length){h=h.replace(/<div class="wkline">[\s\S]*?<\/div>(?=\s*(<div class="wkline">|<div class="acts"))/g,'');
  const lines=L.map(x=>`<div class="wkline">${av(A(x.a.id),'s22 wk')}<span class="ell">Being worked on by <b>${esc(sessLabel(x.a,x.s))}</b> · ${stLine(x.s,{noHint:1})}${sessCards(x.s).length>1?` <span class="t1 muted">· also ${cardLinks(sessCards(x.s).filter(i=>i!==c.id))}</span>`:''}</span><button type="button" class="ctxlink" data-a="sessChat" data-v="${x.a.id}:${x.s.id}">Message</button></div>`).join('');
  h=h.replace(/(\s*)<div class="acts"/,lines+'$1<div class="acts"')}}
 return h};
function cmtAuthor(m){if(m.by.type==='agent'){const a=agent(m.by.id);if(!a)return 'Agent';const s=m.sess&&findSess(a,m.sess);return s?`${a.name} · ${sessProject(s)}`:a.name}return who(m.by).full}
Object.assign(act,{pplTog(v){const c=card(ui.card);if(!c)return;c.people=c.people||[];const on=c.people.includes(v);c.people=on?c.people.filter(x=>x!==v):[...c.people,v];
  (c.log=c.log||[]).push({t:`${me().name} ${on?'removed':'added'} ${user(v).name} ${on?'from':'to'} this card`,at:Date.now()});commit();toast(on?`${first(user(v).name)} removed from ${c.id}`:`${first(user(v).name)} added. They get this card’s comments and decisions.`)}});
document.addEventListener('input',e=>{if(e.target.dataset&&e.target.dataset.c==='pplQ'){ui.pplQ=e.target.value;const p=e.target.selectionStart;render();const n=document.querySelector('[data-c=pplQ]');if(n){n.focus();n.setSelectionRange(p,p)}}});

/* ---------- Build 10 · Release a card's hold; what the card shows afterwards ---------- */
{const _cm=cardModal;cardModal=function(c){let h=_cm(c);if(!c)return h;
 if(canRelease(c))h=h.replace(/(<button type="button" class="ctxlink" data-a="sessChat" data-v="([\w-]+):([\w-]+)">Message<\/button>)(<\/div>)/g,(m0,btn,aid,sid,end)=>`${btn}<button type="button" class="ctxlink" data-a="releaseOne" data-v="${c.id}|${aid}:${sid}" title="Free this card so another session or agent can work on it">Release</button>${end}`);
 const r=c.released,held=allSess().some(x=>sessCards(x.s).includes(c.id)&&sessStatus(x.s)!=='ended');
 if(r&&!held&&Date.now()-r.at<24*H){const a=agent(r.a),s=a&&findSess(a,r.s);
  const line=`<div class="wkline relline">${sv('<path d="M8 11V7a4 4 0 018 0"/><rect x="5" y="11" width="14" height="10" rx="2"/>',15)}<span class="ell">Free to pick up · released from <b>${esc(a&&s?sessLabel(a,s):a?a.name:'an agent')}</b> by ${esc(r.by===S.me?'you':first(user(r.by)?.name||'someone'))} ${ago(r.at)}</span></div>`;
  h=h.replace(/(\s*)<div class="acts"/,line+'$1<div class="acts"')}
 return h}}
Object.assign(act,{releaseOne(v){const[id,as]=v.split('|'),[aid,sid]=as.split(':'),a=agent(aid),s=a&&findSess(a,sid),c=card(id);if(!s||!canRelease(c))return;
 confirmBox(`Release ${id} from ${sessLabel(a,s)}?`,`It stops working on ${id}. Another session or agent can pick the card up. Its decisions stay on the card.`,'Release',()=>{releaseCard(id,a,s);commit();toast(`${id} released. Another session can pick it up.`)})}});

/* ---------- Build 11 · edit your own comment ---------- */
Object.assign(act,{editCmt(v){ui.editCmt=v===''?null:+v;render();if(v!=='')setTimeout(()=>{const a=$('form[data-f=editCmt] textarea');if(a){a.focus();a.setSelectionRange(a.value.length,a.value.length)}},20)}});
Object.assign(forms,{editCmt(f){const c=card(ui.card),i=+f.dataset.v,m=c&&c.comments[i],v=f.elements.t.value.trim();if(!m||!v)return;if(v!==m.text){m.text=v;m.edited=Date.now()}ui.editCmt=null;commit()}});
document.addEventListener('keydown',e=>{if(e.target.closest&&e.target.closest('form[data-f=editCmt]')){if(e.key==='Escape'){e.preventDefault();e.stopPropagation();act.editCmt('')}else if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();e.target.form.requestSubmit()}}},true);

// an agent's log line: its name (with the session, when the line has it) in bold, then what it did
function agLogSplit(l){const a=agent(l.by.id),n=a?a.name:'';if(!l.t.startsWith(n))return [n,l.t];const rest=l.t.slice(n.length);
 const m=rest.match(/^((?: · [^·]*?)?) ((?:moved|asked|picked|resumed|set|added|removed|created|closed|answered|ticked|commented|linked|released|started|finished|completed|reopened|archived|restored|copied|renamed|changed|attached|deleted|updated|opened|proposed|wrote|marked)\b.*)$/);
 return m?[n+m[1],m[2]]:[n,rest.replace(/^\s+/,'')]}

/* ---------- design update 2026-12-19 · a card on a read-only board (Free, beyond 3 boards): readable, nothing to edit ---------- */
// Everything stays readable and copyable (text, files open and download, links, activity). What changes something is gone:
// no editors, add buttons, delete or remove buttons, no status or field menus, no comment box; checkboxes show but are
// disabled. A line under the header says why, with Upgrade (owner and admins) or Ask to upgrade (everyone else).
const RO_ACTS=['answer','editDesc','addItem','togLabel','togAgent','tick','setPri','setOwner','setDue','releaseOne','pick','mdFmt','labelsModal','editItem','dupCard','doneCard','descSave','delList','delLink','delItem','delFile','delComment','delCard','clearDue','cardCol','cardAgentRm','archiveCard','editCmt','replyTo','pplTog'];
{const _cm=cardModal;cardModal=function(c){let h=_cm(c);const b=c&&board(c.board);if(!b||!isRO(b))return h;
 h=h.replace('class="modal cardm"','class="modal cardm cardro"');
 for(const a of RO_ACTS)h=h.replace(new RegExp(`<button([^>]*)data-a="${a}"[^>]*>[\\s\\S]*?<\\/button>`,'g'),'');
 h=h.replace(/<button class="btn sm" style="font-weight:600" data-a="pop" data-v="cm-status"([^>]*)>/,'<button class="btn sm" style="font-weight:600" disabled$1>');
 h=h.replace(/<button[^>]*data-a="pop" data-v="cm-(add|dates|check|agents)"[^>]*>[\s\S]*?<\/button>/g,'').replace(/<button (type="button" )?class="(btn sm|chipbtn)"[^>]*data-a="pop" data-v="cm-(members|labels)"[^>]*>[\s\S]*?<\/button>/g,'').replace(/<label class="btn sm" style="position:relative">[\s\S]*?<\/label>/g,'');
 h=h.replace(/<button class="(chipbtn ownbtn|lbar)"([^>]*)data-a="pop" data-v="cm-[a-z]+"/g,'<button class="$1" disabled$2');
 h=h.replace(/<input type="checkbox"/g,'<input type="checkbox" disabled').replace(/contenteditable="true"/g,'contenteditable="false"');
 h=h.replace(/<form data-f="comment"[\s\S]*?<\/form>/,'').replace(/<textarea([^>]*)data-c="cf"/g,'<textarea readonly$1data-c="cf"').replace(/<input([^>]*)data-c="cf"/g,'<input readonly$1data-c="cf"');
 const why=`<div class="robar" role="note">${I.lock}<span class="grow">Read-only on the Free plan: ${esc(curWs().name)} has more than ${FREE_BOARDS} boards. You can read, copy and download; changes come back on Pro or with ${FREE_BOARDS} boards or fewer.</span>${canBill()?'<button class="btn sm pri" data-a="upgrade">Upgrade</button>':'<button class="btn sm" data-a="askUpgrade">Ask to upgrade</button>'}</div>`;
 h=h.replace(`<span class="t2 muted row" style="gap:6px">${I.lock} Read-only on the Free plan</span>`,'');
 h=h.replace(/(<div class="hd"><h3 class="grow">Description<\/h3><\/div>)\s*<\/div>/,'$1<p class="t2 muted">No description.</p></div>');
 return h.replace('<div class="mh">',why+'<div class="mh">')}}
if(!act.askUpgrade)act.askUpgrade=function(){const n=W.users.filter(u=>u.role==='Owner'||u.role==='Admin').length;toast(`Asked ${n===1?'the owner':'the owner and admins'} to upgrade`)};

/* ---------- design update 2026-12-20 · card id in the dialog, checklist item menu, Convert to card ---------- */
// Card id: a quiet mono button after the status menu, "PAY-142" with a copy mark; click copies the card's link (toast
// "Link to PAY-142 copied"). ⋯ also gets "Copy ID" under Copy link. Works the same in the installed app (no address bar).
// Checklist item: the delete × becomes a ⋯ button (hover or focus on desktop, always on touch) with Edit, Convert to card,
// Move up, Move down (the keyboard way to reorder) and Delete. Read-only boards draw none of it.
// Convert to card (dialog): Title (the item's text), List (default: the list this card is in), Owner (none, or one person who
// can see the board), Due date (optional). The new card goes to the bottom of that list, with "Made from a checklist item on
// PAY-142" in its activity. The item stays where it was with its tick, its text replaced by the new card's id and title, so
// the id links and previews; nothing ticks it automatically. Toast "Made PAY-153 from the item." with Undo.
const COPY_IC=sv('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',13);
{const _cm=cardModal;cardModal=function(c){let h=_cm(c);if(!c)return h;const b=board(c.board),ro=typeof isRO==='function'&&isRO(b);
 h=h.replace(/(<div class="mh"><div class="rel">[\s\S]*?<\/div>)/,`$1<button type="button" class="cidbtn" data-a="copyCardId" data-v="${esc(c.id)}" aria-label="Copy link to ${esc(c.id)}" title="Copy link"><span class="mono">${esc(c.id)}</span>${COPY_IC}</button>`);
 if(ui.pop==='cm-more')h=h.replace(/(<button class="it" data-a="cardLink"[^>]*>[^<]*<\/button>)/,`$1<button class="it" data-a="copyCardIdOnly" data-v="${esc(c.id)}">Copy ID</button>`);
 h=h.replace(/(<span class="itxt"[^>]*>)([^<]*)(<\/span>)/g,(m,a,t,z)=>a+linkRefs(t)+z);
 if(!ro)h=h.replace(/<button class="x" aria-label="Delete item" data-a="delItem" data-v="([^"]+)">[\s\S]*?<\/button>/g,(m,v)=>`<div class="rel ciact"><button type="button" class="btn ib ghost sm cimore" aria-label="Item actions" aria-haspopup="menu" aria-expanded="${ui.pop==='ci:'+v}" data-a="pop" data-v="ci:${v}">${I.more||'⋯'}</button>${ui.pop==='ci:'+v?ciMenu(c,v):''}</div>`);
 return h}}
function ciMenu(c,v){const [l,i]=v.split(':'),L=(c.checklists||[]).find(x=>x.id===l),n=L?L.items.length:0,ii=+i;
 return `<div class="pop menu ciMenu" role="menu"><button class="it" role="menuitem" data-a="editItem" data-v="${v}">Edit</button><button class="it" role="menuitem" data-a="convOpen" data-v="${c.id}:${v}">Convert to card…</button><div class="sep"></div><button class="it" role="menuitem" data-a="ciMove" data-v="${v}:-1" ${ii===0?'disabled':''}>Move up</button><button class="it" role="menuitem" data-a="ciMove" data-v="${v}:1" ${ii>=n-1?'disabled':''}>Move down</button><div class="sep"></div><button class="it danger" role="menuitem" data-a="delItem" data-v="${v}">Delete</button></div>`}
P10M.convItem=function(){const m=ui.p10m,c=card(m.c);if(!c)return'';const b=board(c.board),[l,i]=m.v.split(':'),x=((c.checklists||[]).find(y=>y.id===l)||{items:[]}).items[+i];if(!x)return'';
 const ppl=W.users.filter(u=>!u.invited&&canSee(b,u.id));
 return `<form class="modal narrow" data-f="convGo" role="dialog" aria-modal="true" aria-label="Convert to card">${mhead('Convert to card',1)}<div class="stack" style="padding:var(--s-xl) var(--s-2xl) var(--s-2xl);gap:var(--s-lg)">
 <p class="t2 muted" style="margin:0">A new card on ${esc(b.name)}. The item stays on ${esc(c.id)} with a link to it.</p>
 <label class="f">Title<input class="in" name="t" value="${esc(x.t)}" required maxlength="300"></label>
 <label class="f">List<select class="in" name="col">${b.cols.map(k=>`<option value="${k.id}" ${k.id===c.col?'selected':''}>${esc(k.name)}</option>`).join('')}</select></label>
 <div class="row" style="gap:var(--s-md)"><label class="f grow">Owner<select class="in" name="owner"><option value="">No owner</option>${ppl.map(u=>`<option value="${u.id}">${esc(u.name)}${u.id===S.me?' (you)':''}</option>`).join('')}</select></label>
 <label class="f grow">Due date<input class="in" type="date" name="due"></label></div>
 <div class="row" style="justify-content:flex-end;gap:var(--s-sm)"><button type="button" class="btn" data-a="close">Cancel</button><button class="btn pri">Convert</button></div></div></form>`};
Object.assign(act,{
 copyCardId(v){try{navigator.clipboard?.writeText(location.href.split('#')[0]+'#card-'+v)?.catch(()=>{})}catch(_){}toast(`Link to ${v} copied`)},
 copyCardIdOnly(v){ui.pop=null;try{navigator.clipboard?.writeText(v)?.catch(()=>{})}catch(_){}toast(`${v} copied`)},
 convOpen(v){const [cid,l,i]=v.split(':');ui.pop=null;ui.p10m={k:'convItem',c:cid,v:l+':'+i,back:ui.card};ui.modal='import';render()},
 ciMove(v){const [l,i,d]=v.split(':'),c=card(ui.card),L=c&&(c.checklists||[]).find(x=>x.id===l);if(!L)return;const a=+i,z=a+(+d);if(z<0||z>=L.items.length)return;const s=snap();[L.items[a],L.items[z]]=[L.items[z],L.items[a]];ui.pop='ci:'+l+':'+z;commit()}});
Object.assign(forms,{convGo(f){const m=ui.p10m,c=card(m.c);if(!c)return;const b=board(c.board),[l,i]=m.v.split(':'),L=(c.checklists||[]).find(y=>y.id===l),x=L&&L.items[+i];if(!x)return;const s=snap();
 const t=f.t.value.trim()||x.t,n={id:nextId(b),board:b.id,col:f.col.value,title:t,owner:f.owner.value||null,due:f.due.value?new Date(f.due.value+'T17:00').getTime():null,labels:[],pri:null,st:null,desc:'',comments:[],log:[{t:`Made from a checklist item on ${c.id}`,at:Date.now(),by:S.me}],files:[],archived:false,agents:[],checklists:[],done:false,people:[]};
 W.cards.push(n);x.t=`${n.id} ${t}`;(c.log=c.log||[]).push({t:`Converted “${t}” to ${n.id}`,at:Date.now(),by:S.me});ui.modal=null;ui.p10m=null;if(typeof ui.card!=='undefined')ui.card=m.back||c.id;commit();toast(`Made ${n.id} from the item.`,s)}});

/* ---------- design update 2026-12-20 · "Card not found" ---------- */
// A link or id to a card that doesn't exist, was deleted, or is on a board you can't see: a small dialog (the same words
// for all three, so nothing leaks): "Card not found", "PAY-999 was deleted, is on a board you can’t see, or the link is
// mistyped." and Close (focus), plus Go to <board> when the prefix is a board you can see.
P10M.cardMissing=function(){const id=ui.p10m.v,p=id.split('-')[0],b=W.boards.find(x=>x.prefix===p&&canSee(x,S.me));
 return `<div class="modal narrow" role="alertdialog" aria-modal="true" aria-labelledby="cmh">${mhead('<span id="cmh">Card not found</span>')}<div class="stack" style="padding:var(--s-xl) var(--s-2xl) var(--s-2xl);gap:var(--s-lg)"><p class="t2" style="margin:0"><span class="mono">${esc(id)}</span> was deleted, is on a board you can’t see, or the link is mistyped.</p><div class="row" style="justify-content:flex-end;gap:var(--s-sm)">${b?`<button class="btn" data-a="board" data-v="${b.id}">Go to ${esc(b.name)}</button>`:''}<button class="btn pri" data-a="close" autofocus>Close</button></div></div></div>`};
{const _oc=act.openCard;act.openCard=function(v){if(v&&!card(v)){ui.pop=null;ui.p10m={k:'cardMissing',v:String(v)};ui.modal='import';render();return}return _oc.apply(this,arguments)}}

/* ---------- design update 2026-12-21 · a card held by an idle session ---------- */
// The session keeps the card while idle (SPEC "One source of truth"). The line stays where "is working on this" was, on
// the quiet .relline background: the agent's avatar without the working ring, "<b>name</b> is idle on this · since 10:24"
// (date when not today), then Chat, and Release for the card's owner, workspace owners and admins (frees the card for
// another session; Undo). Its face reads "Idle" (neutral, no dot, no ring).
{const _cm=cardModal;cardModal=function(c){let h=_cm(c);if(!c||!c.idleHold)return h;const a=agent(c.idleHold.agent);if(!a)return h;
 const at=new Date(c.idleHold.since),today=new Date().toDateString()===at.toDateString(),t=at.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}),since=today?t:at.toLocaleDateString('en',{month:'short',day:'numeric'})+', '+t;
 const line=`<div class="wkline relline">${av(A(a.id),'s22')}<span class="ell"><b>${esc(a.name)}</b> is idle on this · since ${esc(since)}</span><button type="button" class="ctxlink" data-a="dm" data-v="${a.id}">Chat</button>${isAdmin()||c.owner===S.me?`<button type="button" class="ctxlink" data-a="releaseIdle" data-v="${esc(c.id)}">Release</button>`:''}</div>`;
 const re=new RegExp(`<div class="wkline">[\\s\\S]*?<b>${esc(a.name).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}</b> is working on this[\\s\\S]*?</div>`);
 if(re.test(h))return h.replace(re,line);if(/<div class="wkline/.test(h))return h.replace(/(<div class="wkline)/,line+'$1');return h.replace(/(<div class="(?:cfields|fields))/,line+'$1')}}
act.releaseIdle=function(v){const c=card(v);if(!c)return;const s=snap();const nm=agent(c.idleHold.agent)?.name||'the agent';delete c.idleHold;commit();toast(`Released ${v} from ${nm}.`,s)};
/* design update 2026-12-29 · secrets refused in the description and comments */
{const _sd=forms.saveDesc;forms.saveDesc=function(f){const k=secretKind(f.elements.t.value);if(k){showSecretErr(f.elements.t,k,false);return}return _sd.apply(this,arguments)}}
{const _c=forms.comment;forms.comment=function(f){const k=secretKind(f.elements.t.value);if(k){showSecretErr(f.elements.t,k,true);return}return _c.apply(this,arguments)}}
