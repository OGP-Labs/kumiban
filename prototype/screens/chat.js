// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/chat.js · see prototype/README.md
/* ---------- messages ---------- */
const dayLabel=t=>{const d=new Date(t),t0=today(),d0=new Date(d);d0.setHours(0,0,0,0);const n=Math.round((t0-d0)/D);return n===0?'Today':n===1?'Yesterday':d.toLocaleDateString('en-US',{weekday:'long',month:'short',day:'numeric'})};
const hm=t=>t%86400000===0?new Date(t).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'}):new Date(t).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
function refLabel(r){if(r.type==='decision'){const d=dec(r.id);return d?{ico:I.decision,t:'Decision',s:d.title}:{ico:I.decision,t:'Decision',s:'not found'}}if(r.type==='card'){const c=card(r.id);return c?{ico:I.list,t:c.id,s:c.title}:{ico:I.list,t:r.id,s:'Card not found'}}const b=board(r.id);return b?{ico:`<span class="bsq" style="background:${esc(b.color)}"></span>`,t:b.name,s:'Board'}:{ico:I.list,t:'Board',s:'not found'}}
function refOptions(a){const q=(ui.refQ||'').toLowerCase().trim(),bs=vboards().filter(b=>agentSees(a,b));
 const boards=bs.filter(b=>!q||b.name.toLowerCase().includes(q)).slice(0,4).map(b=>({type:'board',id:b.id}));
 const cards=W.cards.filter(c=>!c.archived&&bs.some(b=>b.id===c.board)&&(!q||(c.id+' '+c.title).toLowerCase().includes(q))).sort((x,y)=>(y.agents.includes(a.id)?1:0)-(x.agents.includes(a.id)?1:0)).slice(0,q?8:6).map(c=>({type:'card',id:c.id}));
 const decs=W.decisions.filter(d=>decVis(d)&&!d.archived&&bs.some(b=>b.id===decBoardId(d))&&(!q||(d.title+' '+decRefLabel(d)).toLowerCase().includes(q))).sort((x,y)=>(y.status==='open')-(x.status==='open')||y.createdAt-x.createdAt).slice(0,q?6:3).map(d=>({type:'decision',id:d.id}));
 return {boards,cards,decs,hidden:vboards().length-bs.length}}
function refPop(a){const o=refOptions(a),all=[...o.cards,...o.decs,...o.boards];ui.refIdx=Math.min(ui.refIdx||0,Math.max(all.length-1,0));let k=0;
 const row=r=>{const l=refLabel(r),i=k++;return `<button type="button" class="it ${i===ui.refIdx?'act':''}" role="option" aria-selected="${i===ui.refIdx}" data-a="addRef" data-v="${r.type}:${esc(r.id)}"><span class="mri">${l.ico}</span><b class="${r.type==='card'?'mono':''}" style="font-size:12.5px">${esc(l.t)}</b><span class="ell grow muted" style="font-size:13px">${esc(l.s)}</span></button>`};
 return `<div class="pop refpop${fr('pop')}" role="dialog" aria-label="Add a card, decision or board"><label class="search" style="margin:4px 4px 6px">${I.search}<input id="refq" placeholder="Search cards, decisions and boards" value="${esc(ui.refQ||'')}" autocomplete="off" aria-label="Search cards, decisions and boards"></label>
 <div role="listbox">${o.cards.length?`<div class="lbl">Cards</div>${o.cards.map(row).join('')}`:''}${o.decs.length?`<div class="lbl">Decisions</div>${o.decs.map(row).join('')}`:''}${o.boards.length?`<div class="lbl">Boards</div>${o.boards.map(row).join('')}`:''}${all.length?'':'<div class="empty" style="padding:14px">Nothing matches.</div>'}</div>
 ${o.hidden?`<div class="sample" style="padding:6px 10px 4px">Only boards ${esc(a.name)} can see are listed.</div>`:''}</div>`}
function chatView(){
 const q=ui.q.toLowerCase();
 const list=vagents().map(a=>({a,ms:W.dms[a.id]||[]})).filter(({a})=>!q||a.name.toLowerCase().includes(q)).sort((x,y)=>(y.ms.at(-1)?.at||0)-(x.ms.at(-1)?.at||0));
 if(!ui.dm||!agent(ui.dm))ui.dm=list[0]?.a.id||null;
 const a=agent(ui.dm);if(a&&W.unread[a.id]){W.unread[a.id]=0;save()}
 const prevw=m=>m?(m.text?(m.by.type==='user'?'You: ':'')+m.text:(m.refs||[]).length?(m.by.type==='user'?'You shared ':'Shared ')+refLabel(m.refs[0]).t:(m.files||[]).length?(m.by.type==='user'?'You sent a file':'Sent a file'):''):'';
 const left=`<section class="list" aria-label="Conversations"><div class="cphead"><h1>Chat</h1><button class="btn ib ghost sm" data-a="chatClose" aria-label="Close chat" title="Close chat">${I.x}</button></div>${tipCard('chat')}
 ${list.map(({a:x,ms})=>{const last=ms.at(-1);return `<button class="drow crow ${x.id===ui.dm?'on':''}" data-a="dm" data-v="${x.id}"><span class="ag s36">${agIn(x)}<i class="pres ${agentOnline(x)?'on':''}"></i></span><span class="grow" style="display:flex;flex-direction:column;gap:2px;min-width:0"><span class="row" style="justify-content:space-between"><b style="font-size:14px" class="ell">${esc(x.name)}</b><span class="t1 muted">${last?ago(last.at):''}</span></span><span class="row" style="justify-content:space-between;gap:8px"><span class="t2 ell ${x.replying?'typingtxt':'muted'}">${x.replying?'typing…':esc(last?prevw(last):(first(user(x.owner)?.name)||'Shared')+"'s agent")}</span>${W.unread[x.id]?`<span class="badge b" style="flex:none">${W.unread[x.id]}</span>`:''}</span></span></button>`}).join('')||`<div class="estate" style="padding:28px 16px"><span class="eico">${I.chat}</span><b>No conversations yet</b><p>${vagents().length?'Pick an agent to message it.':'Connect an agent and you can message it here.'}</p>${vagents().length?'':connectBtn()}</div>`}</section>`;
 if(!a)return `<div class="split fixed">${left}<div class="detail">${vagents().length?'<div class="empty" style="margin:auto">Pick a conversation.</div>':emptyBox(I.chat,'No agents to talk to yet','Connect an agent and you can message it here: ask what it\'s working on, send files, or start new work.',connectBtn())}</div></div>`;
 const ms=dmMsgs(a);let body='',lastDay='';
 ui.seen=ui.seen||{};const seen=ui.seen[a.id]??ms.length;const swap=ui.lastDm!==a.id;ui.lastDm=a.id;var swapCls=Date.now()-(ui.swapAt||0)<250?'swap':'';
 const lastMine=ms.map(m=>m.by.type==='user').lastIndexOf(true),answered=ms.slice(lastMine+1).some(m=>m.by.type==='agent');
 ms.forEach((m,i)=>{const mine=m.by.type==='user',prev=ms[i-1],next=ms[i+1],day=dayLabel(m.at);
  if(day!==lastDay){body+=`<div class="daysep"><span>${day}</span></div>`;lastDay=day}
  if(m.kind&&MSGK[m.kind]){body+=MSGK[m.kind](m,a,i);return}
  if(m.prop){body+=propCard(m.prop,a);return}
  if(m.sys){body+=`<div class="chatsys${m.text.length>60?' long':''}" role="note"><span>${esc(m.text)}</span></div>`;return}
  const same=(x)=>x&&x.by.type===m.by.type&&x.by.id===m.by.id&&Math.abs(x.at-m.at)<5*M&&dayLabel(x.at)===day;
  const top=!same(prev),bot=!same(next),enter=!swap&&i>=seen;
  const refs=(m.refs||[]).length?`<div class="mrefs">${m.refs.map(r=>refChip(r,'openRef',r.type+':'+r.id)).join('')}</div>`:'';
  const ctxv=m.ctx?(()=>{const L=refLabel(m.ctx);return `<div class="mctx" title="Sent while viewing ${esc(m.ctx.type==='board'?L.t:L.t+' '+L.s)}">${I.eye}<span>Viewing</span><button type="button" class="ctxlink" data-a="openRef" data-v="${m.ctx.type}:${m.ctx.id}">${esc(L.t)}</button></div>`})():'';
  /* design update 2026-12-20: every message of yours carries its own state, not only the last; a message sent from a board with no open session says it waits for the next one there; the receipt word is "Picked up" */const status=mine&&(m.picked||m.handed)?pickLine(m,a):mine?`<div class="mtime mstat ${Date.now()-m.at<600?'sending':''}">${Date.now()-m.at<600&&i===lastMine?'Sending…':answered||(a.readAt||0)>=m.at?'Picked up':m.board&&!liveOn(a,m.board)?`${I.clock||''}Waits for the next session on ${esc(board(m.board)?.name||'that board')}`:i!==lastMine?'Not picked up yet':agentOnline(a)?'Sent':'Delivered · waiting for its next run'}</div>`:'';
  const meta=`<div class="mmeta"><span title="${esc(fullDate(m.at))}">${hm(m.at)}</span>${m.text?`<button class="mcopy" data-a="copyMsg" data-v="${a.id}:${i}" title="Copy" aria-label="Copy message">${I.dup}</button>`:''}</div>`;
  body+=`<div tabindex="-1" class="mrow ${mine?'me':''} ${top?'gtop':''} ${bot?'gbot':''} ${enter?(mine?'enter-r':'enter-l'):''}">${mine?'':`<span class="avslot">${top?av(m.by,'s30'):''}</span>`}<div class="mcol">${m.text?`<div class="bb mdx">${mdChat(m.text)}</div>`:''}${refs}${(m.hiddenRefs||0)?Array.from({length:m.hiddenRefs},()=>`<span class="mref nope"><span class="mri">${I.lock}</span><span class="ell">Not visible to you</span></span>`).join(''):''}${ctxv}${(m.links||[]).filter(l=>/^https?:\/\//i.test(l.url)).length?`<ul class="aglinks">${m.links.filter(l=>/^https?:\/\//i.test(l.url)).map(l=>`<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer nofollow" title="${esc(l.url)}">${sv('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',14)}<span class="aglt">${esc(l.title)}</span><span class="aglh">${esc((l.url.split('/')[2]||'').replace(/^www\./,''))}</span></a></li>`).join('')}</ul>`:''}${(m.files||[]).length?`<div class="mfiles">${m.files.map((f,fi)=>f.url?`<button class="mimg" data-a="viewFile" data-v="m:${a.id}:${i}:${fi}" aria-label="Open ${esc(f.name)}"><img src="${esc(f.url)}" alt="${esc(f.name)}"></button>`:`<button class="mfile" data-a="viewFile" data-v="m:${a.id}:${i}:${fi}">${ftTile(f)}<span><b class="ell" style="display:block;max-width:220px">${esc(f.name)}</b><span class="t1 muted">${fsize(f.size)}</span></span></button>`).join('')}</div>`:''}${meta}${status}</div></div>`});
 ui.seen[a.id]=ms.length;
 const st=a.capped?capHead(a):a.paused?'Paused':a.status==='pending'?'Not connected yet':agentOnline(a)?'A session is open':'Will see this next time it runs';
 const refs=ui.dmRefs||[];
 return `<div class="split fixed ${ui.dmOpen?'has-sel':''}">${left}<div class="detail chat ${swapCls}">
 <div class="chead"><button class="mback" data-a="dmBack" aria-label="Back to chats">${I.back}</button><span class="ag s30">${agIn(a)}<i class="pres ${agentOnline(a)?'on':''}"></i></span><div class="grow" style="min-width:0"><b class="ell" style="display:block;font-size:14.5px">${esc(a.name)}</b><span class="t1 muted ell" style="display:block">${(()=>{const w=agWork(a);return w&&!a.capped&&a.status!=='pending'?`<span class="wdot" aria-hidden="true"></span> Working on <button type="button" class="ctxlink" data-a="openCard" data-v="${esc(w.card.id)}">${esc(w.card.id)}</button>${w.note?` · ${esc(w.note)}`:''}`:esc(st)})()}</span></div><button class="btn ib ghost sm" data-a="chatClose" aria-label="Close chat" title="Close chat">${I.x}</button></div>
 <div class="msgs2" id="dmmsgs"><div class="cin">${ms.length?body:`<div class="chatempty">${av(A(a.id),'s36')}<b class="t4">${esc(a.name)}</b><span class="t2 muted">${esc((first(user(a.owner)?.name)||'Shared')+"'s agent")} · ${esc(a.client)}</span><span class="t2 muted">${agentOnline(a)?'A session is open. Ask what it’s working on, or press # to talk about a card or board.':'It reads messages the next time it runs. You can write now; it answers then.'}</span>${chatStarters(a)}</div>`}
 ${a.replying?waitRow(a):''}</div></div>
 ${ui.newBelow?`<button class="newbelow" data-a="toBottom">${I.chev} New message</button>`:''}
 <form data-f="dmSend" data-draft="m:${a.id}" class="composer">${refs.length||(ui.dmFiles||[]).length?`<div class="staged">${refs.map((r,ri)=>`<span class="chipbtn refstage"><span class="mri">${refLabel(r).ico}</span><b class="mono" style="font-size:12px">${esc(refLabel(r).t)}</b><span class="ell" style="max-width:200px">${esc(refLabel(r).s)}</span><button type="button" class="addc" style="padding:0 2px" aria-label="Remove ${esc(refLabel(r).t)}" data-a="unref" data-v="${ri}">${I.x}</button></span>`).join('')}${(ui.dmFiles||[]).map((f,fi)=>`<span class="chipbtn">${f.url?`<img src="${esc(f.url)}" alt="" style="width:22px;height:22px;object-fit:cover;border-radius:4px">`:I.clip}<span class="ell" style="max-width:180px">${esc(f.name)}</span><button type="button" class="addc" style="padding:0 2px" aria-label="Remove ${esc(f.name)}" data-a="unstage" data-v="${fi}">${I.x}</button></span>`).join('')}</div>`:''}
 ${agentOnline(a)?'':`<div class="offnote">${I.info}<span>${a.capped?capNote(a):a.paused?`${esc(a.name)} is paused. It reads your messages when it’s resumed.`:a.status==='pending'?`${esc(a.name)} isn’t connected yet. Messages wait until it connects.`:(agentLastSeen(a)?`${esc(a.name)} last called Kumiban ${ago(agentLastSeen(a))}. It reads your messages the next time it runs.`:`${esc(a.name)} hasn’t called Kumiban yet. It reads your messages the next time it runs.`)}</span></div>`}${ui.dmOpen?tipCard('chat'):''}${ctxLine(a,refs)}<div class="rel cwrap">${ui.pop==='dmref'?refPop(a):''}<div class="cbox"><label class="attach" title="Attach files" aria-label="Attach files">${I.clip}<input type="file" multiple data-c="dmFiles" class="sr"></label><button type="button" class="attach" data-a="pop" data-v="dmref" title="Add a card or board ( # )" aria-label="Add a card or board" aria-expanded="${ui.pop==='dmref'}">${I.hash}</button><textarea id="dmIn" name="m" rows="1" aria-label="Message ${esc(a.name)}" placeholder="Message ${esc(a.name)}"></textarea><button class="send" aria-label="Send" ${refs.length||(ui.dmFiles||[]).length?'':'data-empty'}>${I.send}</button></div></div></form><div class="dropzone" aria-hidden="true">${I.clip} Drop files to attach</div>
 </div></div>`;
}
function ctxActive(a,refs){const cx=chatCtx();if(!cx||!a)return null;const key=cx.type+':'+cx.id;if((ui.ctxOff||{})[key])return{cx,off:true};if((refs||[]).some(r=>r.type===cx.type&&r.id===cx.id))return null;return{cx,can:agentSees(a,ctxBoardOf(cx))}}
function ctxLine0(a,refs){const s=ctxActive(a,refs);if(!s)return'';const L=refLabel(s.cx),nm=s.cx.type==='board'?L.t:`${L.t} · ${L.s}`;
 if(s.off)return `<div class="ctxauto off">${I.eye}<span class="ell">Not sharing what you're viewing</span><button type="button" class="ctxlink" data-a="ctxOn" data-v="${s.cx.type}:${s.cx.id}">Share</button></div>`;
 if(!s.can)return `<div class="ctxauto off" title="${esc(a.name)} has no access to this board, so it isn't shared">${I.eye}<span class="ell">${esc(a.name)} can't see ${esc(nm)}</span></div>`;
 return `<div class="ctxauto" title="${esc(a.name)} gets a link to what you're viewing with your message, so it knows what you mean">${I.eye}<span class="ell">${esc(a.name)} sees <b>${esc(nm)}</b></span><button type="button" class="ctxx" data-a="ctxOff" data-v="${s.cx.type}:${s.cx.id}" aria-label="Don't share what you're viewing">${I.x}</button></div>`}
Object.assign(act,{menPick(v){const id=ui.men?.id,t=id&&$('#'+id);if(!t)return;const p=t.selectionStart,before=t.value.slice(0,p).replace(/@([\w-]*)$/,'@'+v+' '),after=t.value.slice(p);t.value=before+after;ui.men=null;const pos=before.length;render();const t2=$('#'+id);if(t2){t2.value=before+after;t2.focus();t2.setSelectionRange(pos,pos);t2.closest('.cform')?.classList.add('has')}}});
Object.assign(act,{addRef(v){const i=v.indexOf(':'),r={type:v.slice(0,i),id:v.slice(i+1)};ui.dmRefs=ui.dmRefs||[];if(!ui.dmRefs.some(x=>x.type===r.type&&x.id===r.id))ui.dmRefs.push(r);ui.pop=null;ui.refQ='';ui.refIdx=0;render();$('#dmIn')?.focus()}});
Object.assign(act,{unref(v){ui.dmRefs.splice(+v,1);render();$('#dmIn')?.focus()}});
Object.assign(act,{toBottom(){ui.newBelow=false;const d=$('#dmmsgs');d&&d.scrollTo({top:d.scrollHeight,behavior:'smooth'});$('.newbelow')?.remove()}});
Object.assign(act,{chatCard(){const c=card(ui.card);if(!c)return;const a=c.agents.map(agent).find(x=>x&&vagents().includes(x))||vagents().find(x=>agentSees(x,board(c.board)));if(!a){toast('Connect an agent first');return}ui.pop=null;ui.modal=null;ui.card=null;if(ui.dm!==a.id)ui.dmFiles=[];ui.dmRefs=[{type:'card',id:c.id}];ui.dm=a.id;act.go('chat');ui.dmOpen=true;render();$('#dmIn')?.focus()}});
Object.assign(act,{chatDec(v){const d=dec(v),c=d&&card(d.card);if(!d)return;const bd=board(decBoardId(d));const a=(d.from.type==='agent'?agent(d.from.id):null)||(d.to.type==='agent'?agent(d.to.id):null)||(c?c.agents.map(agent).find(x=>x&&vagents().includes(x)):null)||vagents().find(x=>bd&&agentSees(x,bd));if(!a||!vagents().includes(a)){toast('Connect an agent first');return}ui.pop=null;if(ui.dm!==a.id)ui.dmFiles=[];ui.dmRefs=[{type:'decision',id:d.id}];ui.dm=a.id;ui.chatOpen=true;S.prefs.chatOpen=true;save();ui.dmOpen=true;render();$('#dmIn')?.focus()}});
Object.assign(act,{chatBoard(){const b=board(ui.board);if(!b)return;const cs=W.cards.filter(c=>c.board===b.id),a=vagents().find(x=>cs.some(c=>c.agents.includes(x.id))&&agentSees(x,b))||vagents().find(x=>agentSees(x,b));if(!a){toast('No agent can see this board yet');return}ui.pop=null;if(ui.dm!==a.id)ui.dmFiles=[];ui.dmRefs=[{type:'board',id:b.id}];ui.dm=a.id;act.go('chat');ui.dmOpen=true;render();$('#dmIn')?.focus()}});
Object.assign(act,{copyMsg(v){const [aid,i]=v.split(':'),m=(W.dms[aid]||[])[+i];if(!m)return;const done=()=>toast('Copied');try{navigator.clipboard.writeText(m.text).then(done,()=>{fallbackCopy(m.text);done()})}catch(_){fallbackCopy(m.text);done()}}});
Object.assign(act,{replyTo(v){const t=$('#cmt');if(t){t.value='@'+first(v)+' ';t.focus();t.closest('.cform').classList.add('has')}}});
Object.assign(act,{go(v){if(v==='chat'){ui.mside=false;ui.chatOpen=!ui.chatOpen||!!ui.chatForce;ui.chatForce=false;S.prefs.chatOpen=ui.chatOpen;save();render();if(ui.chatOpen&&ui.dmOpen&&innerWidth>760)$('#dmIn')?.focus();return}if(v==='home'&&curWs()?.boardsOff)v='decisions';ui.mside=false;ui.msearch=false;if(ui.q){ui.q='';if(ui.pop==='search')ui.pop=null}if(v==='decisions')ui.dec=null;if(v==='chat')ui.dmOpen=false;ui.view=v;ui.modal=null;setHash(v==='board'?'board-'+ui.board:v==='chat'?'chat':v);render();window.scrollTo?.(0,0)}});
Object.assign(act,{delReply(v){const[id,i]=v.split(':');dec(id).thread.splice(+i,1);commit()}});
Object.assign(act,{dm(v){if(!agent(v))return;if(ui.dm!==v){ui.dmFiles=[];ui.dmRefs=[];ui.swapAt=Date.now()}ui.dm=v;if(ui.modal&&ui.modal!=='card')ui.modal=null;W.unread[v]=0;ui.chatOpen=true;S.prefs.chatOpen=true;save();ui.dmOpen=true;render();if(innerWidth>760)$('#dmIn')?.focus()}});
Object.assign(act,{dmBack(){ui.dmOpen=false;render()}});
Object.assign(act,{ctxOff(v){ui.ctxOff=ui.ctxOff||{};ui.ctxOff[v]=1;render();$('#dmIn')?.focus()}});
Object.assign(act,{ctxOn(v){if(ui.ctxOff)delete ui.ctxOff[v];render();$('#dmIn')?.focus()}});
Object.assign(act,{chatClose(){ui.chatOpen=false;S.prefs.chatOpen=false;save();render()}});
Object.assign(act,{ctxAttach(v){const [t,id]=v.split(':');ui.dmRefs=ui.dmRefs||[];if(!ui.dmRefs.some(r=>r.type===t&&r.id===id))ui.dmRefs.push({type:t,id});render();$('#dmIn')?.focus()}});
Object.assign(act,{delDm(v){W.dms[ui.dm].splice(+v,1);commit()}});
Object.assign(forms,{dmSend(f){const t=f.elements.m.value.trim(),a=agent(ui.dm),files=(ui.dmFiles||[]).slice(),refs=(ui.dmRefs||[]).slice();if((!t&&!files.length&&!refs.length)||!a)return;f.elements.m.value='';f.elements.m.style.height='';tipDone('chat');const cs=ctxActive(a,refs),ctx=cs&&!cs.off&&cs.can?cs.cx:null,mb=chatBoardId(a);(W.dms[a.id]=W.dms[a.id]||[]).push({by:U(S.me),text:t,files,refs,ctx,board:mb,at:Date.now()});const replyNow=!mb||liveOn(a,mb);ui.dmFiles=[];ui.dmRefs=[];ui.pop=null;ui.forceBottom=true;commit();setTimeout(()=>{if(ui.chatOpen){const st=$('.mrow.me .mtime.sending');if(st){st.classList.remove('sending');render()}}},650);$('#dmIn')?.focus();const slow=ui.slowNext?ui.slowNext:0;ui.slowNext=0;setTimeout(()=>{if(replyNow&&agent(a.id)&&agentOnline(agent(a.id))){ui.typing=a.id;ui.typingAt=Date.now();render();if(slow){[8200,46000].forEach(ms=>{if(ms<slow)setTimeout(()=>{if(ui.typing===a.id&&ui.view==='chat')render()},ms)})}}},350);
  later(()=>{if(!agent(a.id)||!replyNow)return;if(a.offline&&!a.paused&&a.status!=='pending')return;const r=!t&&files.length?{text:`Got ${files.length>1?files.length+' files':'“'+files[0].name+'”'}. I'll take ${files.length>1?'them':'it'} into account.`}:refReply(a,t,ctx&&!refs.length?[ctx]:refs)||dmReply(a,t);(W.dms[a.id]=W.dms[a.id]||[]).push({by:A(a.id),text:r.text,at:Date.now(),card:r.card,dec:r.dec});ui.typing=null;
   if(!ui.chatOpen||!ui.dmOpen||ui.dm!==a.id){W.unread[a.id]=(W.unread[a.id]||0)+1;notify(`${a.name} replied: ${r.text.slice(0,120)}`,null,a.id,{type:'reply',by:A(a.id)})}},slow||1300)}});
/* chat panel resize */
document.addEventListener('pointerdown',e=>{const h=e.target.closest?.('.cpsplit');if(!h)return;e.preventDefault();h.setPointerCapture(e.pointerId);h.classList.add('drag');document.documentElement.classList.add('resizing');
 const mv=ev=>{const w=Math.round(Math.max(320,Math.min(innerWidth*0.6,innerWidth-ev.clientX)));document.documentElement.style.setProperty('--cpw',w+'px');S.prefs.cpw=w};
 const up=()=>{h.removeEventListener('pointermove',mv);h.removeEventListener('pointerup',up);h.classList.remove('drag');document.documentElement.classList.remove('resizing');save()};
 h.addEventListener('pointermove',mv);h.addEventListener('pointerup',up)});
document.addEventListener('dblclick',e=>{if(!e.target.closest?.('.cpsplit'))return;delete S.prefs.cpw;save();document.documentElement.style.setProperty('--cpw','400px')});
document.addEventListener('keydown',e=>{if(!e.target.closest?.('.cpsplit')||!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const w=Math.max(320,Math.min(innerWidth*0.6,(S.prefs.cpw||400)+(e.key==='ArrowLeft'?24:-24)));S.prefs.cpw=w;document.documentElement.style.setProperty('--cpw',w+'px');save()});
if(S.prefs.chatOpen&&innerWidth>760)ui.chatOpen=true;
/* keep wheel scrolling inside the chat panel */
document.addEventListener('wheel',e=>{const p=e.target.closest?.('.chatpanel');if(!p)return;let el=e.target;while(el&&el!==p){const cs=getComputedStyle(el);if(/(auto|scroll)/.test(cs.overflowY)&&el.scrollHeight>el.clientHeight){const up=e.deltaY<0;if((up&&el.scrollTop>0)||(!up&&el.scrollTop+el.clientHeight<el.scrollHeight-1))return;break}el=el.parentElement}e.preventDefault()},{passive:false});

/* ---------- chat: "To: <session>" ---------- */
function chatSessions(a){if(!a)return[];const vb=new Set(vboards().filter(b=>agentSees(a,b)).map(b=>b.id));
 return (a.sessions||[]).filter(s=>{const b=sessBoardId(s);return b&&vb.has(b)}).sort((x,y)=>(sessLive(y)-sessLive(x))||((y.lastSeen||0)-(x.lastSeen||0)))}
function chatTo(a){const L=chatSessions(a);if(!L.length)return null;const pick=(ui.chatTo||{})[a.id];let s=L.find(x=>x.id===pick);if(s)return s;
 const cx=chatCtx(),cb=cx&&ctxBoardOf(cx);if(cb){s=L.find(x=>sessBoardId(x)===cb.id&&sessLive(x))||L.find(x=>sessBoardId(x)===cb.id);if(s)return s}return L[0]}
function nextLiveOn(a,bid,not){return (a.sessions||[]).filter(s=>s.id!==not&&sessLive(s)&&sessBoardId(s)===bid).sort((x,y)=>(y.lastSeen||0)-(x.lastSeen||0))[0]||null}
function chatBoardId(a){const s=chatTo(a);if(s)return sessBoardId(s);const cx=chatCtx();if(cx){const b=ctxBoardOf(cx);if(b)return b.id}return vboards().find(b=>agentSees(a,b))?.id||null}
function toPop(a,L,cur){return `<div class="pop topop" role="menu"><div class="dlbl">Send to a session of ${esc(a.name)}</div>${L.map(s=>`<button type="button" class="it ${s.id===cur.id?'on':''}" role="menuitemradio" aria-checked="${s.id===cur.id}" data-a="chatToPick" data-v="${a.id}:${s.id}"><span class="livedot ${sessLive(s)?'':'off'}"></span><span class="grow" style="min-width:0"><b class="t2 ell" style="display:block">${esc(sessLabel(a,s))}</b><span class="t1 muted ell" style="display:block">${esc(sessSub(s))}</span><span class="t1 muted" style="display:block">${sessLive(s)?'Open now':'Ended · last seen '+ago(s.lastSeen)}</span></span></button>`).join('')}<p class="sample" style="margin:6px 10px 4px">Sessions on boards ${esc(a.name)} can see. A message to a session that has ended goes to the next session on that board.</p></div>`}
function answerLine(a){if(!a||!agentOnline(a))return'';const L=chatSessions(a),s=chatTo(a);
 if(!s){const b=board(chatBoardId(a));if(!b)return'';const live=liveOn(a,b.id)||agWork(a)?.card.board===b.id;
  return `<div class="ansline ${live?'live':''}"><span class="livedot ${live?'':'off'}"></span><span class="ell">${live?`Working on ${esc(b.name)} now · replies in about a minute`:`No session on ${esc(b.name)} right now. It reads this next time it works there.`}</span></div>`}
 const live=sessLive(s),bid=sessBoardId(s),nx=live?null:nextLiveOn(a,bid,s.id),bn=board(bid)?.name||'';
 const btn=`<span class="rel tosel-w"><button type="button" class="tosel" data-a="pop" data-v="chatTo" aria-haspopup="menu" aria-expanded="${ui.pop==='chatTo'}" title="${esc(sessLabel(a,s)+' · '+sessSub(s))}"><span class="muted">To</span><b class="ell">${esc(sessProject(s))}</b>${s.branch?`<span class="ell muted mono">${esc(s.branch)}</span>`:''}${I.chev}</button>${ui.pop==='chatTo'?toPop(a,L,s):''}</span>`;
 const note=live?'Open now · replies in about a minute':nx?`Ended · goes to ${esc(nx.branch||nx.repo)}, live on ${esc(bn)}`:`Ended · goes to the next session on ${esc(bn)}`;
 return `<div class="ansline ${live||nx?'live':''}">${btn}<span class="livedot ${live||nx?'':'off'}"></span><span class="ell">${note}</span></div>`}

/* ---------- chat: waiting for a slow reply (part 3) ---------- */
function waitRow(a){const since=a.busySince||Date.now();
 return `<div class="mrow gbot gtop typingrow"><span class="avslot">${av(A(a.id),'s30')}</span><div class="mcol"><div class="bb typing" aria-label="${esc(a.name)} is working on a reply"><i></i><i></i><i></i></div>
 <div class="waitinfo" data-since="${since}"><span class="w1"><span class="wnote">${esc(a.replyNote||'Working on a reply')}</span> · <span class="wt">0:00</span></span><span class="w2">Questions about code often take up to a minute. You can close the chat or keep working; the reply shows up here and in your notifications.</span><span class="w3">Still going. If nothing arrives in a few minutes it may have stopped; you can send the question again.</span></div></div></div>`}
function waitTick(){const now=Date.now();document.querySelectorAll('.waitinfo').forEach(el=>{const e=Math.max(0,Math.floor((now-(+el.dataset.since||now))/1000));
 el.classList.toggle('s1',e>=5);el.classList.toggle('s2',e>=15);el.classList.toggle('s3',e>=120);const t=el.querySelector('.wt');if(t)t.textContent=Math.floor(e/60)+':'+String(e%60).padStart(2,'0')})}
setInterval(waitTick,1000);
Object.assign(act,{chatToPick(v){const[a,s]=v.split(':');ui.chatTo=ui.chatTo||{};ui.chatTo[a]=s;ui.pop=null;render();$('#dmIn')?.focus()}});
forms.dmSend=function(f){const t=f.elements.m.value.trim(),a=agent(ui.dm),files=(ui.dmFiles||[]).slice(),refs=(ui.dmRefs||[]).slice();if((!t&&!files.length&&!refs.length)||!a)return;
  f.elements.m.value='';f.elements.m.style.height='';tipDone('chat');
  const cs=ctxActive(a,refs),ctx=cs&&!cs.off&&cs.can?cs.cx:null;let s=chatTo(a);const mb=s?sessBoardId(s):chatBoardId(a);
  const msg={by:U(S.me),text:t,files,refs,ctx,board:mb,at:Date.now()};
  if(s){msg.to=s.id;if(!sessLive(s)){const nx=nextLiveOn(a,mb,s.id);if(nx){s=nx;msg.to=nx.id;msg.rerouted=true}}}
  (W.dms[a.id]=W.dms[a.id]||[]).push(msg);
  const replyNow=agentOnline(a)&&(s?sessLive(s):(!mb||liveOn(a,mb)));
  ui.dmFiles=[];ui.dmRefs=[];ui.pop=null;ui.forceBottom=true;commit();$('#dmIn')?.focus();
  setTimeout(()=>{if(ui.chatOpen){const st=$('.mrow.me .mtime.sending');if(st){st.classList.remove('sending');render()}}},650);
  const slow=ui.slowNext||0;ui.slowNext=0;if(!replyNow)return;
  const ws=S.cur,on=fn=>setTimeout(()=>{if(S.cur===ws&&agent(a.id))fn()},0);
  setTimeout(()=>on(()=>{a.readAt=Date.now();render()}),700);                        /* server: agent fetched the message */
  setTimeout(()=>on(()=>{a.replying=true;a.busySince=Date.now();a.replyNote=null;render()}),1000); /* server: a.busy = true */
  if(slow)[[5000,'Reading src/webhooks/retry.ts'],[19000,'Running the retry tests'],[38000,'Writing the answer']].forEach(([ms,n])=>{if(ms<slow)setTimeout(()=>on(()=>{if(a.replying){a.replyNote=n;render()}}),ms)});
  later(()=>{const ag=agent(a.id);if(!ag)return;
   const r=!t&&files.length?{text:`Got ${files.length>1?files.length+' files':'“'+files[0].name+'”'}. I'll take ${files.length>1?'them':'it'} into account.`}:refReply(ag,t,ctx&&!refs.length?[ctx]:refs)||dmReply(ag,t);
   const L=W.dms[a.id];W.dmSess=W.dmSess||{};
   if(s){const prev=W.dmSess[a.id];if(prev&&prev!==s.id)L.push({sys:true,by:A(a.id),text:`Now replying from ${sessWhere(s)}`,at:Date.now()});W.dmSess[a.id]=s.id}
   L.push({by:A(a.id),text:r.text,at:Date.now(),card:r.card,dec:r.dec,sess:s?s.id:undefined});ag.replying=false;delete ag.busySince;ag.replyNote=null;
   if(!ui.chatOpen||!ui.dmOpen||ui.dm!==a.id){W.unread[a.id]=(W.unread[a.id]||0)+1;notify(`${ag.name} replied: ${r.text.slice(0,120)}`,null,a.id,{type:'reply',by:A(a.id)})}},slow||2200)};

/* ---------- Chat: starters for a brand-new conversation ---------- */
function chatStarters(a){const L=['What are you working on?','Is anything blocked?','Summarize the cards you’re on'];return `<div class="starters">${L.map(t=>`<button type="button" class="chipbtn" data-a="chatStarter" data-v="${esc(t)}">${esc(t)}</button>`).join('')}</div>`}
act.chatStarter=v=>{const i=$('#dmIn');if(i){i.value=v;i.focus();i.dispatchEvent(new Event('input',{bubbles:true}))}};

/* ---------- Chat: files need a board ---------- */
const _answerLine6=answerLine;
answerLine=function(a){const h=_answerLine6(a);if(!a||!(ui.dmFiles||[]).length||chatCtx()||chatTo(a)||(ui.dmRefs||[]).some(r=>r.type==='board'||r.type==='card'))return h;
 const bs=vboards().filter(b=>agentSees(a,b));
 return h+`<div class="filenote" role="note">${I.clip}<span class="grow">Files in chat are kept on a board, so people on it can open them. Which board is this about?</span><select class="in sm" data-c="chatFileBoard" aria-label="Board for these files"><option value="">Pick a board</option>${bs.map(b=>`<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></div>`};
document.addEventListener('change',e=>{if(e.target.dataset&&e.target.dataset.c==='chatFileBoard'&&e.target.value){const b=board(e.target.value);ui.dmRefs=[...(ui.dmRefs||[]).filter(r=>r.type!=='board'),{type:'board',id:b.id}];render();toast(`Files will be kept on ${b.name}`)}});
['comment','decComment'].forEach(k=>{const o=forms[k];forms[k]=function(f,v){if(upBusy(ui.cmFiles)){toast((ui.cmFiles||[]).some(x=>x.failed)?'An upload failed. Retry it or remove it first.':'Wait for the upload to finish');return}return o.apply(this,arguments)}});
const _dmSend6=forms.dmSend;forms.dmSend=function(f){const a=agent(ui.dm);if(upBusy(ui.dmFiles)){toast('Wait for the upload to finish');return}
 if(a&&(ui.dmFiles||[]).length&&!chatCtx()&&!chatTo(a)&&!(ui.dmRefs||[]).some(r=>r.type==='board'||r.type==='card')){toast('Pick the board these files are about first');$('[data-c=chatFileBoard]')?.focus();return}return _dmSend6.apply(this,arguments)};

/* ---------- daily spending limit ---------- */
const capAt=a=>a.capReset||null;
const capWhen=a=>{const t=capAt(a);if(!t)return null;const d=new Date(t);return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`};
function capHead(a){const w=capWhen(a);return w?`Spending limit reached · back around ${w}`:'Spending limit reached'}
function capNote(a){const w=capWhen(a),o=esc(first(user(a.owner)?.name||'its owner'));
 return `${esc(a.name)} reached the daily spending limit ${o} set where it runs (not in Kumiban). ${w?`It expects to carry on around <b>${w}</b>.`:'It carries on when the limit resets.'} Your message waits until then.${a.capNote?` <span class="muted">“${esc(a.capNote)}”</span>`:''}`}
function capChip(a){const w=capWhen(a);return `<span class="capchip"><i aria-hidden="true"></i>Spending limit${w?` · back ${w}`:''}</span>`}
// clears at resets_at, or as soon as the agent makes any other call
setInterval(()=>{if(!curWs())return;let ch=false;W.agents.forEach(a=>{if(a.capped&&a.capReset&&Date.now()>=a.capReset){a.capped=false;delete a.capReset;delete a.capNote;ch=true}});if(ch)commit()},15000);

/* ================= Build 7 · agents propose boards, people approve ================= */
// W.props: [{id, agent, name, prefix, lists[], repo, reason, at, status:'pending'|'created'|'declined'|'expired'|'closed', edited, board, note, limit}]
const PROP_DAYS=7;
const props=()=>W.props||(W.props=[]);
const prop=id=>props().find(p=>p.id===id);
const prefixOf=n=>((n.match(/\b[A-Za-z0-9]/g)||['B']).join('').toUpperCase()+'XX').slice(0,Math.max(2,Math.min(4,(n.match(/\b\w/g)||[]).length||3)));
function propCard(id,a){const p=prop(id);if(!p)return'';const mine=user(a.owner)?.id===S.me;if(!mine)return'';
 const when=p.decidedAt||p.at,ag=esc(a.name),ws=esc(curWs().name);
 const B=p.status==='created'?board(p.board):null,L=B?B.cols.map(c=>c.name):p.lists,repo=B?B.repo:p.repo,vis=B&&B.visibility==='private'?'Only you (private)':`Everyone in ${ws}`;
 const lists=`<div class="row wrap" style="gap:var(--s-2xs)">${L.map(l=>`<span class="chip c-n">${esc(l)}</span>`).join('')}</div>`;
 let foot='';
 if(p.status==='pending'){
  const left=Math.max(1,Math.ceil((p.at+PROP_DAYS*864e5-Date.now())/864e5));
  foot=(p.limit?`<div class="propnote" role="alert">${I.info}<span>${ws} is on the Free plan, which has ${FREE_BOARDS} boards. Upgrade to Pro, or archive a board, then create this one.</span><button class="btn sm" data-a="upgrade">Upgrade</button></div>`:'')
  +(ui.propDecline===p.id?`<form class="stack" data-f="propDecline" style="gap:var(--s-xs)"><label class="f">Tell ${ag} why (optional)<input class="in sm" name="why" maxlength="200" placeholder="e.g. Use the Payments v2 board" autocomplete="off"></label><div class="row" style="gap:var(--s-xs)"><button class="btn sm danger">Decline</button><button type="button" class="btn sm ghost" data-a="propDeclineX">Cancel</button></div></form>`
   :`<div class="row wrap" style="gap:var(--s-xs)"><button class="btn sm pri" data-a="propCreate" data-v="${p.id}">Create board</button><button class="btn sm" data-a="propEdit" data-v="${p.id}">Edit first</button><button class="btn sm ghost" data-a="propDecline" data-v="${p.id}">Decline</button></div>`)
  +`<span class="t1 muted">Only you can answer this. It expires in ${pl(left,'day')} and ${ag} is told.</span>`}
 else if(p.status==='created'){const b=board(p.board);foot=`<div class="propres ok">${I.chk||'✓'}<span>You created ${b?`<button type="button" class="ctxlink" data-a="board" data-v="${b.id}">${esc(b.name)}</button>`:esc(p.name)}${p.edited?' after editing it':''}. ${ag} was added to it and carries on there.</span></div>`}
 else if(p.status==='declined')foot=`<div class="propres">${I.x}<span>You declined it${p.note?`: “${esc(p.note)}”`:'.'} ${ag} was told.</span></div>`;
 else if(p.status==='expired')foot=`<div class="propres">${I.info}<span>No answer in ${PROP_DAYS} days, so it expired. ${ag} was told and can propose again.</span></div>`;
 else if(p.status==='closed')foot=`<div class="propres">${I.info}<span>Closed: you can’t create boards in ${ws} any more, so ${ag} was told no.</span></div>`;
 const shown=B;
 return `<div class="prop ${p.status}" role="group" aria-label="Board proposal from ${ag}">
 <div class="prophd"><span class="${p.status==='pending'?'dtag':'ntag'}">${I.decision} Board proposal</span><span class="t1 muted">${ag} · ${hm(when)}</span></div>
 <div class="row" style="gap:var(--s-sm);align-items:baseline"><b class="propname">${esc(shown?shown.name:p.name)}</b><span class="mono t1 muted">${esc(shown?shown.prefix:p.prefix)}-1, ${esc(shown?shown.prefix:p.prefix)}-2…</span></div>
 ${p.reason?`<p class="t2" style="margin:0">“${esc(p.reason)}”</p>`:''}
 <div class="tgrid"><span class="muted">Lists</span>${lists}${repo?`<span class="muted">Repository</span><span class="mono">${esc(repo)}</span>`:''}<span class="muted">Visible to</span><span>${vis}</span></div>
 ${foot}</div>`}
function propNew(a,o){const p={id:uid('pr'),agent:a.id,name:o.name,prefix:o.prefix||prefixOf(o.name),lists:o.lists||['To do','Doing','Done'],repo:o.repo||null,reason:o.reason||'',at:o.at||Date.now(),status:'pending'};
 props().push(p);(W.dms[a.id]=W.dms[a.id]||[]).push({prop:p.id,by:A(a.id),at:p.at,text:''});
 notify(`${a.name} proposes a new board: ${p.name}`,null,a.id,{type:'ask',by:A(a.id),to:a.owner});return p}
function propTell(p,text){const a=agent(p.agent);(W.dms[a.id]=W.dms[a.id]||[]).push({sys:true,by:A(a.id),text,at:Date.now()})}
function propApply(p,o={}){const a=agent(p.agent);if(!a)return;
 if(!canCreateIn(S.cur)){p.status='closed';p.decidedAt=Date.now();propTell(p,`${a.name} was told: the proposal closed`);commit();return}
 if(BILLING()&&isFree()&&liveBoards().length>=FREE_BOARDS){p.limit=true;render();return}
 const name=o.name||p.name,prefix=(o.prefix||p.prefix).toUpperCase(),lists=(o.lists||p.lists).filter(Boolean),repo=o.repo===undefined?p.repo:o.repo,vis=o.vis||'workspace';
 const id=uid('b');W.boards.push({id,name,prefix,color:freshColor(W.boards.map(b=>b.color)),labels:DEF_LABELS(),visibility:vis,members:vis==='private'?[S.me]:[],star:false,cols:(lists.length?lists:['To do']).map(n=>({id:uid('c'),name:n})),createdBy:S.me,repo:repo||undefined});W.seq[id]=0;W.chan[id]=[];
 if(a.boards&&a.boards.length&&!a.boards.includes(id))a.boards.push(id);
 blog(board(id),`${me().name} created this board from ${a.name}’s proposal`);
 Object.assign(p,{status:'created',board:id,edited:!!o.edited,limit:false,decidedAt:Date.now()});
 propTell(p,`${a.name} was told: ${name} is ready. It carries on there.`);commit();toast(`${name} created`)}
Object.assign(act,{propCreate(v){const p=prop(v);if(p&&p.status==='pending')propApply(p)}});
Object.assign(act,{propDecline(v){ui.propDecline=v;render();setTimeout(()=>$('form[data-f=propDecline] input')?.focus(),20)}});
Object.assign(act,{propDeclineX(){ui.propDecline=null;render()}});
Object.assign(act,{propEdit(v){const p=prop(v);if(!p)return;ui.p10m={k:'propEdit',id:v,name:p.name,prefix:p.prefix,lists:[...p.lists],repo:p.repo||'',vis:'workspace'};ui.modal='import';render();setTimeout(()=>$('#peName')?.focus(),30)}});
Object.assign(act,{peList(v){const m=ui.p10m;if(v==='+')m.lists.push('');else m.lists.splice(+v,1);render()}});
Object.assign(act,{peVis(v){ui.p10m.vis=v;render()}});
Object.assign(act,{peSave(){const m=ui.p10m,p=prop(m.id);if(!p)return;if(!m.name.trim()){ui.peErr='Name the board.';render();return}ui.peErr=null;
  const edited=m.name!==p.name||m.prefix!==p.prefix||m.repo!==(p.repo||'')||m.vis!=='workspace'||JSON.stringify(m.lists)!==JSON.stringify(p.lists);
  ui.modal=null;ui.p10m=null;propApply(p,{name:m.name.trim(),prefix:m.prefix.trim()||prefixOf(m.name),lists:m.lists.map(x=>x.trim()),repo:m.repo.trim()||null,vis:m.vis,edited})}});
forms.propDecline=function(f){const p=prop(ui.propDecline);if(!p)return;p.status='declined';p.note=f.elements.why.value.trim().slice(0,200)||null;p.decidedAt=Date.now();ui.propDecline=null;propTell(p,`${agent(p.agent).name} was told: declined${p.note?' with your reason':''}`);commit()};
document.addEventListener('input',e=>{const t=e.target,m=ui.p10m;if(!m||m.k!=='propEdit'||!t.dataset)return;const c=t.dataset.c;
 if(c==='peName'){m.name=t.value;if(!m.prefixTouched)m.prefix=prefixOf(t.value||'B');const pf=$('#pePrefix');if(pf&&!m.prefixTouched)pf.value=m.prefix}
 else if(c==='pePrefix'){m.prefix=t.value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5);m.prefixTouched=true}
 else if(c==='peRepo')m.repo=t.value;else if(c==='peList')m.lists[+t.dataset.v]=t.value});
function propEditModal(){const m=ui.p10m,p=prop(m.id),a=agent(p.agent);
 return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="New board">${mhead('New board')}<div class="stack" style="padding:var(--s-xl) var(--s-2xl) var(--s-2xl);gap:var(--s-lg)">
 <p class="t2 muted" style="margin:0">From ${esc(a.name)}’s proposal. Change what you like; creating it answers the proposal.</p>
 <label class="f">Name<input class="in" id="peName" data-c="peName" value="${esc(m.name)}" autocomplete="off"></label>
 <label class="f">Card id prefix<input class="in mono" id="pePrefix" data-c="pePrefix" value="${esc(m.prefix)}" maxlength="5" style="max-width:140px" autocomplete="off"><span class="t1 muted">Cards will be ${esc(m.prefix||'…')}-1, ${esc(m.prefix||'…')}-2…</span></label>
 <div class="f"><span>Lists</span><div class="stack" style="gap:var(--s-xs)">${m.lists.map((l,i)=>`<div class="row" style="gap:var(--s-xs)"><input class="in sm grow" data-c="peList" data-v="${i}" value="${esc(l)}" aria-label="List ${i+1}"><button type="button" class="btn sm ghost ib" data-a="peList" data-v="${i}" aria-label="Remove list ${esc(l)}" ${m.lists.length<2?'disabled':''}>${I.x}</button></div>`).join('')}<div><button type="button" class="btn sm ghost" data-a="peList" data-v="+">${I.plus} Add a list</button></div></div></div>
 <div class="f"><span>Visibility</span><div class="seg" role="radiogroup" aria-label="Visibility">${[['workspace','Workspace'],['private','Private']].map(([v,l])=>`<button type="button" role="radio" aria-checked="${m.vis===v}" class="${m.vis===v?'on':''}" data-a="peVis" data-v="${v}">${l}</button>`).join('')}</div></div>
 <label class="f">Linked repository<input class="in mono" data-c="peRepo" value="${esc(m.repo)}" placeholder="owner/name" autocomplete="off"><span class="t1 muted">${esc(a.name)} works here when it runs in this repository. Leave empty to link none.</span></label>
 ${ui.peErr?`<p class="ferr" role="alert">${esc(ui.peErr)}</p>`:''}
 <div class="row" style="justify-content:flex-end;gap:var(--s-sm)"><button class="btn" data-a="close">Cancel</button><button class="btn pri" data-a="peSave">Create board</button></div></div></div>`}

/* chat To row and its menu use the four statuses */
toPop=function(a,L,cur){return `<div class="pop topop" role="menu"><div class="dlbl">Send to a session of ${esc(a.name)}</div>${L.map(s=>{const st=sessStatus(s);return `<button type="button" class="it ${s.id===cur.id?'on':''}" role="menuitemradio" aria-checked="${s.id===cur.id}" data-a="chatToPick" data-v="${a.id}:${s.id}">${stDot(st)}<span class="grow" style="min-width:0"><b class="t2 ell" style="display:block">${esc(sessLabel(a,s))}</b><span class="t1 muted ell" style="display:block">${cardLinks(sessCards(s))||esc(s.repo)}</span><span class="t1 muted" style="display:block">${SST[st][0]} · ${st==='idle'||st==='ended'?'last seen '+ago(s.lastSeen)+' · ':''}${SST[st][1]}</span></span></button>`}).join('')}<p class="sample" style="margin:6px 10px 8px">Ended sessions don’t read new messages. Pick an open one, or write in the main chat.</p></div>`};
answerLine=function(a){if(!a||!agentOnline(a)&&!(a.sessions||[]).length)return'';if(sessChat(a))return sessAnsLine(a);const L=chatSessions(a),s=chatTo(a);if(!s)return'';
 const st=sessStatus(s);const btn=`<span class="rel tosel-w"><button type="button" class="tosel" data-a="pop" data-v="chatTo" aria-haspopup="menu" aria-expanded="${ui.pop==='chatTo'}"><span class="muted">To</span><b class="ell">${esc(sessProject(s))}</b>${I.chev}</button>${ui.pop==='chatTo'?toPop(a,L,s):''}</span>`;
 return `<div class="ansline ${st==='working'||st==='listening'?'live':''}">${btn}${stDot(st)}<span class="ell">${SST[st][0]} · ${SST[st][1]}</span></div>${st==='idle'||st==='working'?listenHint(a,s):''}`};
function listenHint(a,s){if(sessStatus(s)==='listening'||!/claude code/i.test(a.client||''))return'';return `<div class="listenhint" role="note">${stDot('listening')}<span class="grow">Not listening, so replies wait for its next turn. In Claude Code, run <code>/mcp__kumiban__listen</code> to have it check every 2 minutes.</span><button type="button" class="lnk" data-a="copy" data-v="/mcp__kumiban__listen">Copy</button></div>`}

/* ---------- item 17 · Markdown in chat and comments ---------- */
function mdChat(t){return mdFull(t||'')}
function mdCmt(t){return mdFull(t||'').replace(/(^|[\s>])@([A-Za-z][\w-]*)/g,'$1<span class="men">@$2</span>')}

/* ---------- item 12 · picked up, unpicked, hand-off; session chats ---------- */
const sessChat=a=>{const v=(ui.dmSess||{})[a.id];return v?findSess(a,v):null};
function dmMsgs(a){const all=W.dms[a.id]||[],s=sessChat(a);return s?all.filter(m=>m.sess===s.id):all.filter(m=>!m.sess)}
function pickLine(m,a){if(m.handed)return `<div class="pickst">${I.move||''}Handed to ${esc(m.handed)}</div>`;const x=m.picked&&sessOf(m.picked.sess);
 return `<div class="pickst" title="${esc((x?x.s.repo+(x.s.branch?' · '+x.s.branch:'')+' · ':'')+fullDate(m.picked.at))}">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',12)}<span class="ell">Picked up by ${esc(x?sessLabel(x.a,x.s):a.name)}</span></div>`}
const MSGK={
 unpicked(m,a){if(m.done)return `<div class="chatsys" role="note"><span>${esc(m.done)}</span></div>`;const last=agentLastSeen(a);
  return `<div class="unpk" role="alert"><b class="t2">No session of ${esc(a.name)} has picked this up</b><span class="t2 muted">It was last seen ${last?ago(last):'a while ago'}. Your message waits until it runs again, or another agent that can see the board can take it.</span><div class="row wrap" style="gap:var(--s-xs)"><button class="btn sm pri" data-a="handOpen" data-v="chat:${a.id}">Hand to another agent</button><button class="btn sm ghost" data-a="unpkWait" data-v="${a.id}">Keep waiting</button></div></div>`},
 mem(m,a){return memPropCard(m,a)}};
function sessAnsLine(a){const s=sessChat(a),st=sessStatus(s);return `<div class="ansline ${st==='working'||st==='listening'?'live':''}">${stDot(st)}<span class="ell">${SST[st][0]} · ${SST[st][1]}</span></div>${listenHint(a,s)}`}
const _chatView8=chatView;
chatView=function(){let h=_chatView8();const a=agent(ui.dm);
 // list: system notes never show as the preview; session threads sit under their agent
 vagents().forEach(x=>{const ms=(W.dms[x.id]||[]).filter(m=>!m.sys&&!m.kind&&!m.prop&&!m.sess),th=[...new Set((W.dms[x.id]||[]).filter(m=>m.sess).map(m=>m.sess))].map(id=>findSess(x,id)).filter(Boolean);
  const k=`data-a="dm" data-v="${x.id}">`;const i=h.indexOf(k);if(i<0)return;const e=h.indexOf('</button>',h.indexOf('</span></span></span>',i));if(e<0)return;
  const last=ms.at(-1);if(last&&last.text){const pi=h.indexOf('<span class="t2 ell',i);if(pi>0&&pi<e){const pe=h.indexOf('</span>',pi);h=h.slice(0,pi)+`<span class="t2 ell muted">${esc((last.by.type==='user'?'You: ':'')+last.text.replace(/[*`_#>]/g,''))}`+h.slice(pe)}}
  if(th.length){const e2=h.indexOf('</button>',h.indexOf('</span></span></span>',h.indexOf(k)))+9;h=h.slice(0,e2)+th.map(s=>`<button class="sthread ${ui.dm===x.id&&sessChat(x)?.id===s.id?'on':''}" data-a="sessChat" data-v="${x.id}:${s.id}">${stDot(sessStatus(s))}<span class="grow ell t2">${esc(sessProject(s))}<span class="t1"> · ${esc(SST[sessStatus(s)][0])}</span></span></button>`).join('')+h.slice(e2)}});
 if(!a)return h;const s=sessChat(a);
 if(!s){ // main chat: status of the best session, or plain status
  h=h.replace(/(<div class="chead">[\s\S]*?<b class="ell" style="display:block;font-size:14.5px">[\s\S]*?<\/b><span class="t1 muted ell" style="display:block">)[\s\S]*?(<\/span><\/div><button class="btn ib ghost sm" data-a="chatClose")/,(m0,p1,p2)=>{const L=(a.sessions||[]).filter(x=>sessStatus(x)!=='ended');if(!L.length||a.capped||a.paused)return m0;const best=L.sort((x,y)=>['working','listening','idle'].indexOf(sessStatus(x))-['working','listening','idle'].indexOf(sessStatus(y)))[0];return p1+`Main chat · ${pl(L.length,'open session')} · ${stLine(best,{noHint:1})}`+p2});
  return h}
 // session chat: no To row; the header names the session, its board, repo, cards and status
 const b=board(sessBoardId(s)),st=sessStatus(s);
 h=h.replace(/<div class="chead">[\s\S]*?(?=<div class="msgs2")/,`<div class="chead"><button class="mback" style="display:inline-flex" data-a="sessBack" data-v="${a.id}" aria-label="Back to the main chat with ${esc(a.name)}" title="Main chat">${I.back}</button><span class="ag s30">${agIn(a)}</span><div class="grow schead"><span class="row" style="gap:var(--s-xs);min-width:0"><b class="ell" style="font-size:14.5px">${esc(a.name)}</b><span class="chip c-n" style="flex:none">Session</span></span><span class="scmeta">${stLine(s,{noHint:1})}${b?`<span>${esc(b.name)}</span>`:''}<span class="mono ell" title="${esc(s.branch||'')}">${esc(s.repo)}</span></span>${sessCards(s).length?`<span class="scmeta"><span>Working on ${cardLinks(sessCards(s))}</span></span>`:''}</div><button class="btn ib ghost sm" data-a="chatClose" aria-label="Close chat" title="Close chat">${I.x}</button></div>\n `);
 if(st==='ended')h=h.replace(/<form data-f="dmSend"[\s\S]*?<\/form>/,`<div class="endedbar" role="note"><span>This session ended ${ago(s.lastSeen)}. It won’t read new messages here.</span><button class="btn sm" data-a="sessBack" data-v="${a.id}">Continue in main chat</button><button class="btn sm pri" data-a="handOpen" data-v="sess:${a.id}:${s.id}">Hand to another session</button></div>`);
 return h};
Object.assign(act,{sessChat(v){const[aid,sid]=v.split(':');ui.pop=null;ui.dmSess=ui.dmSess||{};ui.dmSess[aid]=sid;ui.dm=aid;ui.dmOpen=true;ui.chatOpen=true;ui.view=ui.view==='agentpage'?'agents':ui.view;render()}});
Object.assign(act,{sessBack(v){(ui.dmSess||{})[v]=null;render()}});
Object.assign(act,{unpkWait(v){const m=(W.dms[v]||[]).find(x=>x.kind==='unpicked'&&!x.done);if(m)m.done='You chose to keep waiting. We won’t remind you again about this message.';commit()}});
Object.assign(act,{handOpen(v){ui.p10m={k:'hand',v,pick:null};ui.modal='import';render()}});
Object.assign(act,{handPick(v){ui.p10m.pick=v;render()}});
Object.assign(act,{handGo(){const m=ui.p10m;if(!m||!m.pick)return;const[kind,aid,sid]=m.v.split(':');const[ta,ts]=m.pick.split(':');const to=agent(ta),tsess=ts&&findSess(to,ts);const nm=tsess?sessLabel(to,tsess):to.name;ui.modal=null;ui.p10m=null;
  if(kind==='chat'){const L=W.dms[aid]||[];const u=L.find(x=>x.kind==='unpicked'&&!x.done);if(u)u.done=`Handed to ${nm} by ${me().name}`;const mine=L.filter(x=>x.by.type==='user').at(-1);if(mine){mine.handed=nm;(W.dms[ta]=W.dms[ta]||[]).push({...mine,handed:null,picked:null,at:Date.now(),sess:ts||undefined})}}
  else if(kind==='sess'){const L=W.dms[aid]||[];L.push({sys:true,by:A(aid),sess:sid,text:`Handed to ${nm} by ${me().name}`,at:Date.now()});(W.dms[ta]=W.dms[ta]||[]).push({sys:true,by:A(ta),sess:ts||undefined,text:`${me().name} handed over a session of ${agent(aid).name}: its cards and open questions are yours now`,at:Date.now()})}
  else if(kind==='dec'){const d=dec(aid);if(d){d.thread=d.thread||[];d.thread.push({sys:true,hand:1,by:U(S.me),text:`Handed to ${nm} by ${me().name}`,at:Date.now()});d.unpicked=false}}
  commit();toast(`Handed to ${nm}`)}});
function handModal(){const m=ui.p10m,[kind,aid,sid]=m.v.split(':');const from=kind==='dec'?agent(dec(aid)?.from.id):agent(aid);const bid=kind==='dec'?dec(aid)?.board||card(dec(aid)?.card)?.board:kind==='sess'?sessBoardId(findSess(from,sid)):chatBoardId(from);const b=board(bid);
 const opts=kind==='sess'?allSess().filter(x=>x.a.id===aid&&x.s.id!==sid&&sessStatus(x.s)!=='ended').map(x=>({v:x.a.id+':'+x.s.id,a:x.a,t:sessLabel(x.a,x.s),s:stLine(x.s)}))
  :vagents().filter(x=>x.id!==from?.id&&x.status==='connected').map(x=>({v:x.id,a:x,t:x.name,s:agentSees(x,b)?((x.sessions||[]).some(s=>['working','listening'].includes(sessStatus(s)))?'Has an open session':'Will see it next time it runs'):'',dis:b&&!agentSees(x,b)}));
 return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="${kind==='sess'?'Hand to another session':'Hand to another agent'}">${mhead(kind==='sess'?'Hand to another session':'Hand to another agent')}<div class="stack" style="padding:var(--s-xl) var(--s-2xl) var(--s-2xl);gap:var(--s-md)">
 <p class="t2 muted" style="margin:0">${kind==='sess'?`The session’s cards and open questions move to the session you pick. Its thread stays here, read-only.`:`${esc(from?.name||'The agent')} hasn’t picked this up. The agent you pick gets it as if it had been asked, and ${esc(from?.name||'the first agent')} is told it was handed over.`}${b?` Only agents that can see <b>${esc(b.name)}</b> can take it.`:''}</p>
 <div class="stack" role="radiogroup" aria-label="Hand to" style="gap:var(--s-xs)">${opts.length?opts.map(o=>`<div class="handrow" role="radio" tabindex="0" aria-checked="${m.pick===o.v}" ${o.dis?'aria-disabled="true"':`data-a="handPick" data-v="${o.v}"`}>${av(A(o.a.id),'s30')}<span class="grow" style="min-width:0"><b class="t2 ell" style="display:block">${esc(o.t)}</b><span class="t1 muted">${o.dis?`Can’t see ${esc(b.name)}`:o.s}</span></span></div>`).join(''):`<p class="t2">No other ${kind==='sess'?'open session':'agent'} can see ${esc(b?.name||'this board')}.</p>`}</div>
 <div class="row" style="justify-content:flex-end;gap:var(--s-sm)"><button class="btn" data-a="close">Keep waiting</button><button class="btn pri" data-a="handGo" ${m.pick?'':'disabled'}>${m.pick?'Hand to '+esc((opts.find(o=>o.v===m.pick)||{}).t||'it'):'Hand to…'}</button></div></div></div>`}

/* ---------- item 24 · proposal cards carry a sender; item 23 copy after approval ---------- */
{const _pc=propCard;propCard=function(id,a){const h=_pc(id,a);if(!h)return h;const p=prop(id);
 return `<div class="propsender">${av(A(a.id),'s30')}<b>${esc(a.name)}</b><span class="t1 muted">${hm(p.at)}</span></div>`+h.replace(/<span class="(dtag|ntag)">/,'<span class="dtag" style="'+(p.status==='pending'?'':'background:var(--sunk);color:var(--sub)')+'">').replace(/was added to it and carries on there\./,'was added and told to add its cards there. Its first card showing up is your confirmation.')}}

/* ---------- Build 10 · "Not listening" only when listening is off or hasn't started ---------- */
listenHint=function(a,s){if(!a||!s||!/claude code/i.test(a.client||'')||sessStatus(s)==='ended'||sessChecks(a,s))return'';const m=listenOf(a).mode;
 const lead=m==='off'?'Listening is off for this agent, so replies wait for its next turn.':m==='ask'?'Not listening yet: it asks its user first. Replies wait for its next turn.':'Not listening yet, so replies wait for its next turn.';
 const how=m==='off'?'You can still start it in Claude Code with':'In Claude Code,';const tail=m==='off'?'.':' starts it.';
 return `<div class="listenhint" role="note">${stDot('listening')}<span class="grow">${lead} ${how} <code>/mcp__kumiban__listen</code>${tail}${m==='off'&&agOwn(a)?` <button type="button" class="lnk" data-a="manageAgent" data-v="${a.id}">Change in Manage agent</button>`:''}</span><button type="button" class="lnk" data-a="copy" data-v="/mcp__kumiban__listen">Copy</button></div>`};

/* ---------- Build 11 · chat: unpicked alert in a session chat offers another session of the same agent; "No conversations yet" ---------- */
{const _u=MSGK.unpicked;MSGK.unpicked=function(m,a){const s=sessChat(a);if(m.done||!s)return _u(m,a);const own=isAdmin()||a.owner===S.me;
 return `<div class="unpk" role="alert"><b class="t2">No session of ${esc(a.name)} has picked this up</b><span class="t2 muted">This session was last seen ${ago(s.lastSeen)}. Your message waits until it checks again${own?', or another open session can take it':''}.</span><div class="row wrap" style="gap:var(--s-xs)">${own?`<button class="btn sm pri" data-a="handOpen" data-v="sess:${a.id}:${s.id}">Hand to another session</button>`:''}<button class="btn sm ghost" data-a="unpkWait" data-v="${a.id}">Keep waiting</button></div></div>`}}

/* ---------- design update 2026-12-19 · chat: the header counts like the Agents page; the To picker tells sessions apart; plugin sessions ---------- */
// Header: "Main chat · <same words as the agent row> · <busiest session>". To picker: a label that two sessions can't share:
// when another open session has the same label, the branch is added ("Payments v2 · feat/retries"); the second line is the
// card or task, then "started 10:24"; a subagent reads "Subagent of <branch>". The To button uses the same label.
// Not listening, with the Kumiban plugin: a polling loop isn't the fix; restarting the session reconnects the plugin.
function sessToLabel(a,s){const L=(a.sessions||[]).filter(x=>sessStatus(x)!=='ended'&&x.id!==s.id),base=sessProject(s);
 if(s.parent){const p=(a.sessions||[]).find(x=>x.id===s.parent);return `Subagent of ${p?(p.branch||sessProject(p)):base}`}
 return L.some(x=>!x.parent&&sessProject(x)===base)&&s.branch?`${base} · ${s.branch}`:base}
const hhmm=t=>{const d=new Date(t);return d.toTimeString().slice(0,5)};
function sessToSub(s){const c=sessCards(s);return [c.length?`On ${c.join(', ')}`:s.task||'',startOf(s)?`started ${Date.now()-startOf(s)<864e5?hhmm(startOf(s)):ago(startOf(s))}`:''].filter(Boolean).join(' · ')}
toPop=function(a,L,cur){return `<div class="pop topop" role="menu"><div class="dlbl">Send to a session of ${esc(a.name)}</div>${orderSess(L).map(s=>`<button type="button" class="it ${s.id===cur.id?'on':''} ${s.parent?'tosub':''}" role="menuitemradio" aria-checked="${s.id===cur.id}" data-a="chatToPick" data-v="${a.id}:${s.id}"><span class="livedot ${sessLive(s)?'':'off'}"></span><span class="grow" style="min-width:0"><b class="t2 ell" style="display:block">${esc(sessToLabel(a,s))}</b><span class="t1 muted ell" style="display:block">${esc(sessToSub(s))}</span><span class="t1 muted" style="display:block">${sessLive(s)?SST[sessStatus(s)][0]:'Ended · last seen '+ago(s.lastSeen)}</span></span></button>`).join('')}<p class="sample" style="margin:6px 10px 4px">Sessions on boards ${esc(a.name)} can see. A message to a session that has ended goes to the next session on that board.</p></div>`};
{const _cv=chatView;chatView=function(){let h=_cv();const a=agent(ui.dm);if(!a)return h;
 h=h.replace(/(Main chat · )\d+ open sessions?( · )/,`$1${sessCountText(a)}$2`);
 const sid=(ui.dmSess||{})[a.id]||ui.dmSess,s=(a.sessions||[]).find(x=>x.id===sid);if(s)h=h.replace(`<span class="muted">To</span><b class="ell">${esc(sessProject(s))}</b>`,`<span class="muted">To</span><b class="ell">${esc(sessToLabel(a,s))}</b>`);
 return h}}
{const _lh=listenHint;listenHint=function(a,s){if(!a||!s||!s.push)return _lh(a,s);if(sessStatus(s)==='listening'||sessStatus(s)==='ended')return'';
 return `<div class="listenhint" role="note">${stDot('listening')}<span class="grow">Not listening right now. This session uses the Kumiban plugin, which wakes it when you write; if it doesn’t answer, restarting the session in Claude Code reconnects the plugin. Your message waits until then.</span></div>`}}

/* design update 2026-12-20 · Hand to another session for a decision (the button is in decisions.js) */
{const _hm=handModal;handModal=function(){const m=ui.p10m,[kind,id]=m.v.split(':');if(kind!=='decsess')return _hm();const d=dec(id),from=d&&agent(d.from.id);if(!d||!from)return '';
 const opts=allSess().filter(x=>x.a.id===from.id&&sessStatus(x.s)!=='ended'&&x.s.id!==d.sess).map(x=>({v:x.a.id+':'+x.s.id,a:x.a,t:sessLabel(x.a,x.s),s:stLine(x.s)}));
 return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="Hand to another session">${mhead('Hand to another session')}<div class="stack" style="padding:var(--s-xl) var(--s-2xl) var(--s-2xl);gap:var(--s-md)"><p class="t2 muted" style="margin:0">The session you pick gets the question as if it had asked it; the first session is told.</p><div class="stack" role="radiogroup" aria-label="Hand to" style="gap:var(--s-xs)">${opts.length?opts.map(o=>`<div class="handrow" role="radio" tabindex="0" aria-checked="${m.pick===o.v}" data-a="handPick" data-v="${o.v}">${av(A(o.a.id),'s30')}<span class="grow" style="min-width:0"><b class="t2 ell" style="display:block">${esc(o.t)}</b><span class="t1 muted">${o.s}</span></span></div>`).join(''):`<p class="t2">${esc(from.name)} has no other open session.</p>`}</div><div class="row" style="justify-content:flex-end;gap:var(--s-sm)"><button class="btn" data-a="close">Keep waiting</button><button class="btn pri" data-a="handGoSess" ${m.pick?'':'disabled'}>${m.pick?'Hand to '+esc((opts.find(o=>o.v===m.pick)||{}).t||''):'Hand to…'}</button></div></div></div>`}}
act.handGoSess=function(){const m=ui.p10m,[,id]=m.v.split(':'),d=dec(id),[aid,sid]=(m.pick||'').split(':');if(!d||!sid)return;const x=allSess().find(y=>y.a.id===aid&&y.s.id===sid);const nm=x?sessLabel(x.a,x.s):'another session';const s=snap();d.sess=sid;d.thread=d.thread||[];d.thread.push({sys:true,hand:1,by:U(S.me),text:`Handed to ${nm} by ${me().name}`,at:Date.now()});d.unpicked=false;ui.modal=null;ui.p10m=null;commit();toast(`Handed to ${nm}`,s)};

/* ---------- design update 2026-12-20 · chat states the app shows ---------- */
// Header: "Main chat · 1 working · 2 listening" says it once; the trailing status of the busiest session is dropped
// (it repeated a word from the count). A session the plugin wakes reads "Listening · ⚡ Woken when something arrives" in
// the To row, the To picker and the header. The top of a fully loaded thread: "Messages older than 90 days are deleted."
// A reference you can't open: a muted chip with a lock, "Not visible to you". Links an agent sends: a list under the
// message (link icon, title, host; opens in a new tab). On touch there's no hover: under your messages one quiet line
// "10:24 · Viewing Payments v2 · Picked up by …" (copy is the system long-press); system lines can't be selected, so a
// long press on a bubble selects only the bubble.
{const _cv=chatView;chatView=function(){let h=_cv();
 h=h.replace(/(Main chat · [^<]*?) · <span class="stline">[\s\S]*?<\/span><\/span>(<\/span><\/div>)/,'$1$2');
 return h}}

{const _cv=chatView;chatView=function(){return _cv().replace('<div class="msgs2" id="dmmsgs"><div class="cin">','<div class="msgs2" id="dmmsgs"><div class="cin"><div class="chatsys keep" role="note"><span>Messages older than 90 days are deleted.</span></div>')}}

/* ---------- design update 2026-12-21 · the chat panel: list, main chat vs session chat, "All sessions on this board" ---------- */
// LIST. Each agent is a group: its row is the MAIN CHAT (name, last message); its opened session chats sit under a small
// "Session chats" label, indented, each led by the session's title (its task, else its card "PAY-12 · Refund flow"), then
// "board · status" (as built in 1.22.9). With exactly one conversation (one agent, no session chat opened) the panel skips
// the list and opens that main chat; its header has no back button. On a phone the panel is the whole screen, same rules.
// HEADERS. Main chat: "Main chat · 1 working · 2 listening" under the name. Session chat: a "Session chat" chip, the
// session's title on its own line, then "Working on PAY-142 · board · repo", and a "Main chat" link at the right of the
// chip line. EMPTY STATES say which to use: main chat "Ask anything. Each message goes to one open session of <agent>;
// its replies, proposals and hand-offs come back here." / session chat "Only this session sees this chat. It's for this
// piece of work; for anything the agent as a whole should know, use the main chat." Composer placeholders: "Message
// <agent>" / "Message this session only".
// BACK. From a session chat, back goes where the person came from: the main chat if they opened it from there, else the list
// (as built in 1.22.10).
// TITLES elsewhere: the Agents page session row and the To picker lead with the same title (task, else card), the board and
// branch on the second line.
// ALL SESSIONS. In To, when the board being shared has 2+ open sessions, the first item of that board's group is
// "All sessions on <board>" with "<n> open sessions · for “stop” or “status”, not for tasks". Picked, the To row reads
// "To all 3 sessions on Payments v2". The sent message carries a line above the bubble "To all 3 sessions on Payments v2"
// (broadcast icon); under it "Picked up by 2 of 3". Each reply quotes it ("↩ To all sessions: stop after this test") and
// names its session, so several replies read as a stack of answers to one message. One open session: no "All sessions"
// item (the session is the choice); none: the item isn't there and the To row says the message waits for the next session.
const sessTitle=s=>{if(!s)return '';if(s.task&&s.task.trim())return s.task.trim();const c=(s.cards||[]).map(card).find(Boolean);return c?`${c.id} · ${c.title}`:''};
const BC_IC=sv('<path d="M4 10v4"/><path d="M8 7v10"/><path d="M12 4v16"/><path d="M16 7v10"/><path d="M20 10v4"/>',13);
function bcSessions(a,bid){return (a.sessions||[]).filter(s=>sessLive(s)&&sessBoardId(s)===bid&&!s.parent)}
{const _cv=chatView;chatView=function(){
 // one conversation: open it
 if(!ui.dmOpen){const h0=_cv(),rows=(h0.match(/data-a="dm" data-v="/g)||[]).length,ths=(h0.match(/class="sthread/g)||[]).length;
  if(rows===1&&!ths){const id=(h0.match(/data-a="dm" data-v="([^"]+)"/)||[])[1];if(id&&agent(id)){ui.dm=id;ui.dmOpen=true;ui.dmSolo=true;return chatView()}}
  ui.dmSolo=false}
 let h=_cv();const a=agent(ui.dm),s=a&&sessChat(a);
 // list: titles first, grouped under a label
 h=h.replace(/(<button class="sthread[^"]*" data-a="sessChat" data-v="([^":]+):([^"]+)">)([\s\S]*?)(<\/button>)/g,(m,open,aid,sid,_in,close)=>{const ag=agent(aid),x=ag&&(ag.sessions||[]).find(y=>y.id===sid);if(!x)return m;const ti=sessTitle(x),st=sessStatus(x);
  return `${open}${stDot(st)}<span class="grow ell t2" title="${esc(ti)}">${esc(ti||sessProject(x))}<span class="t1"> · ${ti?esc(sessProject(x))+' · ':''}${esc(SST[st][0])}</span></span>${close}`});
 h=h.replace(/(<\/button>)((?:<button class="sthread[\s\S]*?<\/button>)+)/g,(m,end,group)=>`${end}<div class="sthlbl" aria-hidden="true">Session chats</div>${group}`);
 if(ui.dmOpen&&a){
  h=h.replace(/(Main chat · [^<]*?) · <span class="stline">[\s\S]*?<\/span>(<\/span><\/div>)/,'$1$2');
  if(ui.dmSolo)h=h.replace(/<button class="mback"[^>]*data-a="dmBack"[\s\S]*?<\/button>/,'');
  if(s){const ti=sessTitle(s);
   h=h.replace(/(<span class="chip c-n" style="flex:none">)Session(<\/span>)(<\/span>)/,`$1Session chat$2<button type="button" class="ctxlink schmain" data-a="sessBack" data-v="${a.id}">Main chat</button>$3`);
   if(ti)h=h.replace(/(<div class="grow schead">[\s\S]*?<\/span><\/span>)/,`$1<span class="schtitle ell" title="${esc(ti)}">${esc(ti)}</span>`);
   h=h.replace(/placeholder="Message [^"]*"/,'placeholder="Message this session only"')}
  const n=dmMsgs(a).length;
  if(!n){const line=s?`<span class="t2 muted chwhich"><b>Only this session sees this chat.</b> It’s for this piece of work; for anything ${esc(a.name)} as a whole should know, use the <button type="button" class="ctxlink" data-a="sessBack" data-v="${a.id}">main chat</button>.</span>`
    :`<span class="t2 muted chwhich"><b>The main chat with ${esc(a.name)}.</b> Each message goes to one open session; its replies, proposals and hand-offs come back here.</span>`;
   h=h.replace(/(<div class="chatempty">[\s\S]*?<span class="t2 muted">[^<]*<\/span>)<span class="t2 muted">[^<]*<\/span>/,`$1${line}`)}
  // broadcast: the To row
  const bt=(ui.toAll||{})[a.id];if(bt&&!s){const L=bcSessions(a,bt);if(L.length>1)h=h.replace(/(<button type="button" class="tosel"[^>]*>)<span class="muted">To<\/span><b class="ell">[\s\S]*?<\/b>/,`$1<span class="muted">To</span>${BC_IC}<b class="ell">All ${L.length} sessions on ${esc(board(bt)?.name||'')}</b>`)}}
 return h}}
// the To picker: "All sessions on <board>" first in each board group with 2+ open sessions
{const _tp=toPop;toPop=function(a,L,cur){let h=_tp(a,L,cur);const byB={};(L||[]).forEach(s=>{const b=sessBoardId(s);if(b&&sessLive(s)&&!s.parent)(byB[b]=byB[b]||[]).push(s)});
 const items=Object.entries(byB).filter(([,v])=>v.length>1).map(([b,v])=>`<button type="button" class="it toall ${(ui.toAll||{})[a.id]===b?'on':''}" role="menuitemradio" aria-checked="${(ui.toAll||{})[a.id]===b}" data-a="chatToAll" data-v="${a.id}:${b}"><span class="toallic" aria-hidden="true">${BC_IC}</span><span class="grow" style="min-width:0"><b class="t2 ell" style="display:block">All sessions on ${esc(board(b)?.name||'')}</b><span class="t1 muted" style="display:block">${v.length} open sessions · for “stop” or “status”, not for tasks</span></span></button>`).join('');
 h=h.replace(/(data-a="chatToPick" data-v="([^":]+):([^"]+)"[^>]*>[\s\S]*?)<b class="t2 ell" style="display:block">([\s\S]*?)<\/b>/g,(m,pre,aid,sid,lbl)=>{const x=(agent(aid)?.sessions||[]).find(y=>y.id===sid),ti=sessTitle(x);return ti?`${pre}<b class="t2 ell" style="display:block" title="${esc(ti)}">${esc(ti)}</b><span class="t1 muted ell" style="display:block">${lbl}</span>`:m});
 return items?h.replace(/(<div class="dlbl">[^<]*<\/div>)/,`$1${items}<div class="sep"></div>`):h}}
Object.assign(act,{chatToAll(v){const [aid,b]=v.split(':');ui.toAll=ui.toAll||{};ui.toAll[aid]=b;ui.pop=null;render();$('#dmIn')?.focus()}});
{const _pk=act.chatToPick;act.chatToPick=function(v){const aid=v.split(':')[0];if(ui.toAll)delete ui.toAll[aid];return _pk.apply(this,arguments)}}
// back from a session chat: where you came from
{const _sc=act.sessChat;act.sessChat=function(v){const aid=v.split(':')[0];ui.sessFrom=ui.sessFrom||{};ui.sessFrom[aid]=(ui.dmOpen&&ui.dm===aid&&!sessChat(agent(aid)||{}))?'main':'list';return _sc.apply(this,arguments)}}
{const _sb=act.sessBack;act.sessBack=function(v){const from=(ui.sessFrom||{})[v];if(from==='list'&&!document.activeElement?.classList?.contains('schmain')&&!document.activeElement?.closest?.('.chempty')){(ui.dmSess||{})[v]=null;ui.dmOpen=false;render();return}return _sb.apply(this,arguments)}}
// sending to all: mark the message; the demo answers from two sessions
{const _snd=forms.dmSend;forms.dmSend=function(f){const a=agent(ui.dm),bt=a&&(ui.toAll||{})[a.id],L=bt?bcSessions(a,bt):[],before=a?(W.dms[a.id]||[]).length:0;const r=_snd.apply(this,arguments);
 if(a&&bt&&L.length>1){const arr=W.dms[a.id]||[],m=arr[before];if(m&&m.by&&m.by.type==='user'){m.toAll={board:bt,n:L.length};delete m.picked;const q=m.text;
  setTimeout(()=>{L.slice(0,2).forEach((s,i)=>arr.push({by:A(a.id),text:i?'Stopping after this test run. Nothing half-written.':'Stopped. The queue worker change is on the branch, tests pass.',at:Date.now()+i,fromSess:s.id,re:{text:q,all:true}}));m.toAll.picked=2;commit()},900)}}
 return r}}
{const _cv=chatView;chatView=function(){let h=_cv();const a=agent(ui.dm);if(!a||!ui.dmOpen)return h;const all=dmMsgs(a);
 return h.split('<div tabindex="-1" class="mrow').map((row,i)=>{if(!i)return row;const k=(row.match(/data-a="copyMsg" data-v="[^:"]+:(\d+)"/)||[])[1];const m=k!=null&&all[+k];if(!m)return row;
  if(m.toAll){const bn=board(m.toAll.board)?.name||'';row=row.replace(/(<div class="mcol">)/,`$1<div class="bcline">${BC_IC}<span>To all ${m.toAll.n} sessions on ${esc(bn)}</span></div>`);
   const pk=m.toAll.picked||0;row=row.replace(/<div class="mtime mstat[^"]*">[\s\S]*?<\/div>/,'').replace(/(<div class="mmeta">)/,`<div class="pickst bcpick">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',12)}<span>${pk?`Picked up by ${pk} of ${m.toAll.n}`:'Sent to '+m.toAll.n+' sessions'}</span></div>$1`)}
  if(m.re&&m.re.all){const x=m.fromSess&&(a.sessions||[]).find(s=>s.id===m.fromSess);row=row.replace(/(<div class="mcol">)/,`$1<div class="bcquote"><span class="bcqi" aria-hidden="true">↩</span><span class="ell">To all sessions: ${esc(m.re.text)}</span></div>${x?`<div class="bcfrom">${stDot(sessStatus(x))}<span class="ell">${esc(sessTitle(x)||sessProject(x))}</span></div>`:''}`)}
  return '<div tabindex="-1" class="mrow'+row}).join('')}}
/* design update 2026-12-29 · secrets refused in the chat composer (the draft stays) */
{const _ds=forms.dmSend;forms.dmSend=function(f){const k=secretKind(f.elements.m.value);if(k){showSecretErr(f.elements.m,k,true);return}return _ds.apply(this,arguments)}}
