// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/decisions.js · see prototype/README.md
/* ---------- helpers ---------- */
const user=id=>W.users.find(u=>u.id===id),agent=id=>W.agents.find(a=>a.id===id),card=id=>W.cards.find(c=>c.id===id),dec=id=>W.decisions.find(d=>d.id===id),board=id=>W.boards.find(b=>b.id===id);
const openDecs=cid=>W.decisions.filter(d=>d.card===cid&&d.status==='open'&&!d.archived);
const agentState=a=>a.status==='pending'?'offline':a.paused?'paused':W.decisions.some(d=>d.status==='open'&&d.from.type==='agent'&&d.from.id===a.id)?'waiting':a.busy?'running':'idle';
const dec_=id=>W.decisions.find(d=>d.id===id);

/* ---- answers by agents, external links, notification prefs ---- */
function ansText(d){const a=d.answer;if(!a)return '';if(a.agent){const ag=agent(a.agent);return `${ag?ag.name:'The agent'} closed this${a.note?': '+a.note:''}`}const who_=who(U(a.by)).name;return `${who_} answered`}

/* ---------- decisions ---------- */
const DVIEWS=[{id:'me',name:'For me',status:'open',to:'me'},{id:'open',name:'All open',status:'open',to:'any'},{id:'resolved',name:'Resolved',status:'resolved',to:'any'},{id:'archived',name:'Archived',status:'archived',to:'any'}];
const allViews=()=>((S.prefs.dviews||{})[S.cur])||DVIEWS;
const curView=()=>allViews().find(v=>v.id===ui.dtab)||allViews()[0]||DVIEWS[0];
const decUnread=d=>d.status==='open'&&!d.archived&&!(d.read||[]).includes(S.me);
const viewMatch=(v,d)=>(v.status==='archived'?!!d.archived:!d.archived&&(v.status==='any'||d.status===v.status||(v.status==='resolved'&&d.status==='withdrawn')))&&(v.to==='any'||(v.to==='me'?toMe(d):d.to.type==='user'&&d.to.id===v.to))&&(!v.agent||(d.from.type==='agent'&&d.from.id===v.agent))&&(!v.board||decBoardId(d)===v.board);
function decList(){
 const mineAg=W.agents.filter(a=>a.owner===S.me).map(a=>a.id);
 const f={me:d=>d.status==='open'&&toMe(d),open:d=>d.status==='open',others:d=>d.status==='open'&&!toMe(d),asked:d=>(d.from.type==='user'&&d.from.id===S.me)||(d.from.type==='agent'&&mineAg.includes(d.from.id)),resolved:d=>d.status==='resolved'};
 const q=ui.q.toLowerCase();
 const v=curView();return W.decisions.filter(d=>decVis(d)).filter(d=>viewMatch(v,d)).filter(d=>!ui.dboard||decBoardId(d)===ui.dboard).filter(d=>!q||(d.title+(d.card||'')+decRefLabel(d)+(d.context||'')).toLowerCase().includes(q)).sort((a,b)=>b.createdAt-a.createdAt);
}
function decDetail(d){
 if(!d)return W.decisions.some(x=>decVis(x))?emptyBox(I.decision,decList().filter(decUnread).length?pl(decList().filter(decUnread).length,'unread decision'):'Pick a decision','Open one to see the context, options and attachments.'):emptyBox(I.decision,'No decisions yet',W.agents.length?'When an agent needs a person to decide, the question, its options and its context show up here.':'Connect an agent. When it needs a person to decide something, the question shows up here.',W.agents.length?'':connectBtn());
 const c=card(d.card),open=d.status==='open',sel=ui.sel[d.id],fromAgent=d.from.type==='agent',toAgent=d.to.type==='agent',mineAsk=d.from.type==='user'&&d.from.id===S.me,rec=d.options.find(o=>o.rec);
 const reassign=open&&!toAgent?`<select class="in sm quiet" data-c="reassign" data-v="${d.id}" aria-label="Routed to">${W.users.filter(u=>canSee(board(decBoardId(d)),u.id)).map(u=>`<option value="${u.id}" ${u.id===d.to.id?'selected':''}>${esc(u.name)}${u.role==='Guest'?' (guest)':''}</option>`).join('')}</select>`:`<b>${esc(who(d.to).name)}</b>`;
 const st=d.archived?`<span class="dst">${I.archive}Archived</span>`:!open?`<span class="dst ok">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',13)}${ansAgent(d.answer)?'Closed by the agent':'Resolved'}</span>`:toAgent?`<span class="dst ag">Waiting on agent</span>`:fromAgent?`<span class="dst wait"><i></i>${toMe(d)?'Waiting on you':'Waiting on '+esc(first(who(d.to).name))}</span>`:'';
 const more=[open?`<button class="it" data-a="markUnread" data-v="${d.id}">Mark as unread</button>`:'',!open?`<button class="it" data-a="reopen" data-v="${d.id}">Reopen</button>`:'',c?`<button class="it" data-a="openCard" data-v="${esc(c.id)}">Open card</button>`:'',`<button class="it" data-a="copyDecLink" data-v="${d.id}">Copy link</button>`,`<button class="it" data-a="${d.archived?'unarchiveDec':'archiveDec'}" data-v="${d.id}">${d.archived?'Restore':'Archive'}</button>`,open&&mineAsk?`<hr><button class="it danger" data-a="withdraw" data-v="${d.id}">Withdraw question</button>`:''].join('');
 return `<header class="dhd">
 <div class="dhd-top"><button class="mback" data-a="decBack" aria-label="Back to decisions">${I.back}</button>${c?`<button class="dcard" ${curWs()?.boardsOff?'disabled title="Boards are turned off in this workspace"':`data-a="openCard" data-v="${esc(c.id)}"`}><span class="mono">${esc(c.id)}</span><span class="ell">${esc(c.title)}</span></button>`:`<button class="dcard" data-a="board" data-v="${esc(d.board)}" title="Asked on the board, not on a card"><span class="mono">${esc(decRefLabel(d))}</span><span class="ell">${esc(board(d.board)?.name||'')} · Board decision</span></button>`}
 <div class="row" style="gap:6px"><button class="btn sm ghost" data-a="chatDec" data-v="${d.id}" title="Chat with ${esc(fromAgent?who(d.from).name:'an agent')} about this decision">${I.chat}<span class="hide-m">Chat about this</span></button>${open&&toMe(d)&&!d.options.length?`<button class="btn pri sm" data-a="answer" data-v="${d.id}">Mark as answered</button>`:''}<div class="rel"><button class="btn ib ghost sm" data-a="pop" data-v="decMore" aria-haspopup="menu" aria-label="More actions"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></button>${ui.pop==='decMore'?`<div class="pop${fr('pop')}" style="right:0;left:auto;width:200px" role="menu">${more}</div>`:''}</div></div></div>
 <h2 class="dh-title">${esc(d.title)}</h2>
 <div class="dmeta">${fromAgent?`<span class="ag s22">${agIn(agent(d.from.id))}</span>`:av(d.from,'s22')}<span><b>${esc(decAsker(d))}</b> asked ${reassign}</span><span class="sep">·</span><span>${ago(d.createdAt)}</span>${st?`<span class="sep">·</span>${st}`:''}</div>${decSessLines(d)}
 ${d.pr?(()=>{const p=ghParse(d.pr),r=p&&GH_PR[p.key];return p?`<a class="dpr" href="${esc(d.pr)}" target="_blank" rel="noopener noreferrer">${LINK_IC.github}<b>${esc(p.repo)}#${p.n}</b>${r?.title?`<span class="ell">${esc(r.title)}</span>`:''}${ghChip(d.pr,true)}</a>`:''})():''}
 </header>
 <div class="stack" style="padding:22px 28px;gap:18px;max-width:980px">
 ${d.context||d.blocks?`<section class="box dctx"><div class="dctx-h"><h3>Context</h3><span class="t1 muted">from ${esc(who(d.from).name)}</span>${fromAgent?`<button type="button" class="tipi" data-tip="The agent writes this part and decides what goes in it: text, numbers, charts, tables, images or code. Kumiban only displays it." aria-label="About context: written by the agent">${I.info}</button>`:''}</div>${d.context?`<div class="blk-text mdx">${mdFull(d.context)}</div>`:''}${(d.blocks||[]).map(ctxBlock).join('')}</section>`:''}
 ${d.files.length?`<section class="box"><h3>Attachments · ${d.files.length}</h3>${fileTiles(d.files,'d:'+d.id)}</section>`:''}
 ${d.options.length?(()=>{const cols=optCols(d),can=open&&toMe(d)&&!toAgent,oth=sel==='other',ans=d.answer;
 return `<section class="box dopts" style="padding:0;overflow:hidden"><div class="dctx-h" style="padding:14px 18px ${cols.length?0:6}px"><h3>Options</h3>${fromAgent?`<button type="button" class="tipi" data-tip="The agent chooses the options and the columns to compare them by. You can always answer with something else." aria-label="About options">${I.info}</button>`:''}</div>
 <div class="scroll"><table class="tbl otbl">${cols.length?`<thead><tr><th style="padding-left:18px">Option</th>${cols.map(c=>`<th>${esc(c.name)}</th>`).join('')}</tr></thead>`:''}<tbody>${d.options.map(o=>{const on=open?sel===o.k:ans?.opt===o.k;return `<tr class="opt ${on?'on':''}" ${can?`data-a="pick" data-v="${d.id}:${o.k}"`:''}><td style="padding-left:18px"><label class="row" style="align-items:flex-start;cursor:pointer"><input type="radio" name="o-${d.id}" ${on?'checked':''} ${can?'':'disabled'} style="margin-top:3px;accent-color:var(--acc)"><span><b>${o.k} · ${esc(o.label)}</b>${o.rec?'<br><span class="rec">Recommended by agent</span>':''}${!open&&on?`<br><span class="rec" style="color:var(--ok-ink)">Chosen</span>${ans?.note&&!/^Answered by /.test(ans.note)&&!ans.agent?`<span class="ansnote">“${esc(ans.note)}”<span class="muted"> — ${esc(who(U(ans.by)).name)}, ${ago(ans.at)}</span></span>`:''}`:''}</span></label></td>${cols.map(c=>`<td data-l="${esc(c.name)}">${inl(esc(c.get(o)??''))}</td>`).join('')}</tr>`}).join('')}</tbody></table></div>
 ${can||ans?.opt==='other'?`<div class="oth ${oth||ans?.opt==='other'?'on':''}"><label class="row" style="cursor:pointer" ${can?`data-a="pick" data-v="${d.id}:other"`:''}><input type="radio" name="o-${d.id}" ${oth||ans?.opt==='other'?'checked':''} ${can?'':'disabled'} style="accent-color:var(--acc)"><b>Something else</b>${!open&&ans?.opt==='other'?'<span class="rec" style="color:var(--ok-ink);margin-left:6px">Chosen</span>':''}</label>
 ${oth&&can?`<form data-f="answerOther" data-v="${d.id}" data-draft="oth:${d.id}"><textarea class="in" id="oth-${d.id}" name="t" rows="2" placeholder="Tell ${fromAgent?esc(who(d.from).name):'them'} what to do instead…" aria-label="Your answer"></textarea></form>`:''}${!open&&ans?.opt==='other'&&ans.note?`<div class="t2" style="margin:6px 0 0 26px">${esc(ans.note)}</div>`:''}</div>`:''}
 ${can?`<div class="row wrap" style="padding:12px 18px;border-top:1px solid var(--line)"><button class="btn pri" data-a="answer" data-v="${d.id}" ${sel?'':'disabled'}>${!sel?'Pick an option':oth?'Send answer':'Choose '+sel}</button>${fromAgent&&rec&&!sel?`<button class="btn ghost" data-a="letAgent" data-v="${d.id}">Go with the agent's pick (${rec.k})</button>`:''}</div>`:''}</section>`})():''}
 <section class="box stack" style="gap:16px"><h3 style="margin:0">Discussion</h3>
 ${d.thread.map((m,i)=>m.sys?`<div class="evsys" role="note">${sv('<path d="M4 12h12M12 6l6 6-6 6"/>',13)}<span>${esc(m.text)}</span><span class="meta2">${ago(m.at)}</span></div>`:`<div class="ev">${av(m.by,'s30')}<div class="grow"><div><b>${esc(who(m.by).full)}</b> <span class="meta2">${fullDate(m.at)}</span></div>${m.text?`<div class="bubble">${menHl(m.text)}</div>`:''}${mFiles(m.files,'dc:'+d.id+':'+i)}${m.by.type==='user'&&m.by.id===S.me?`<div class="meta2"><button class="lnk" data-a="delReply" data-v="${d.id}:${i}">Delete</button></div>`:''}</div></div>`).join('')||'<div class="t2 muted">No comments yet.</div>'}
 ${ui.typing===d.id?`<div class="ev">${av(toAgent?d.to:d.from,'s30')}<div class="bb typing" style="margin-top:4px"><i></i><i></i><i></i></div></div>`:''}
 ${d.answer?`<div class="chip c-ok" style="align-self:flex-start;padding:6px 10px;font-size:var(--t2);white-space:normal">${ansAgent(d.answer)?esc(ansText(d)):esc(who(U(d.answer.by)).name)+' answered'}${ansAgent(d.answer)?'':d.answer.opt==='other'?' with something else':d.answer.opt?' '+esc(d.answer.opt)+' · '+esc(d.options.find(o=>o.k===d.answer.opt)?.label||''):''} · ${ago(d.answer.at)}</div>`:''}
 <form data-f="decComment" data-v="${d.id}" data-k="d:${d.id}" data-draft="d:${d.id}" class="cform stack ${cmFiles('d:'+d.id).length?'has':''}" style="gap:8px">${menPop('dnote',decBoardId(d),d.card)}<textarea class="in" id="dnote" name="t" placeholder="${d.from.type==='agent'||toAgent?'Write a comment… '+esc(agent(toAgent?d.to.id:d.from.id)?.name||'the agent')+' will reply':'Write a comment…'}" aria-label="Comment"></textarea>${cbar('d:'+d.id,'Comment','⌘Enter')}</form>
 </section></div>`;
}
function decisionsView(){
 const list=decList(),ids=list.map(d=>d.id),vk=(ui.dtab||'')+'|'+(ui.dboard||'')+'|'+ui.q;
 if(ui.dec&&!ids.includes(ui.dec)){const L=ui.decLast;let nx=null;if(L&&L.vk===vk){const i=L.ids.indexOf(ui.dec);if(i>-1)nx=L.ids.slice(i+1).find(x=>ids.includes(x))||L.ids.slice(0,i).reverse().find(x=>ids.includes(x))||null}ui.dec=nx}
 ui.decLast={vk,ids};
 {const cd=dec(ui.dec);if(cd&&decUnread(cd)){(cd.read=cd.read||[]).push(S.me);save()}}
 const base=d=>decVis(d)&&(!ui.dboard||decBoardId(d)===ui.dboard);
 const vn=v=>W.decisions.filter(d=>base(d)&&viewMatch(v,d)).length,cv=curView(),vs=allViews();
 const bf=ui.dboard&&board(ui.dboard);
 return `<div class="split dsplit ${ui.dec&&dec(ui.dec)?'has-sel':''}" data-dec="${esc(ui.dec||'')}"><section class="list" aria-label="Decision list"><div class="dhead"><div class="row"><h1 style="font-size:19px">Decisions</h1><button type="button" class="tipi" data-tip="Questions from agents that paused and need a person to decide" aria-label="About decisions: questions from agents that paused and need a person to decide">${I.info}</button></div>${tipCard('dec')}
 <div class="dfilters"><div class="rel" style="flex:1 1 0;min-width:0"><button class="dview" data-a="pop" data-v="dview" aria-haspopup="menu" aria-expanded="${ui.pop==='dview'}"><span class="grow ell">${esc(cv.name)}</span><span class="dn">${vn(cv)}</span>${I.chev}</button>
 ${ui.pop==='dview'?`<div class="pop dvpop${fr('pop')}" role="menu">${vs.map(v=>`<button class="it ${v.id===cv.id?'on':''}" role="menuitemradio" aria-checked="${v.id===cv.id}" data-a="dtab" data-v="${v.id}"><span class="grow ell">${esc(v.name)}</span><span class="dn">${vn(v)}</span></button>`).join('')}<hr><button class="it" data-a="manageViews">${I.gear} Manage views</button></div>`:''}</div><select class="in dbsel" data-c="dboard" aria-label="Board"><option value="">All boards</option>${vboards().map(x=>`<option value="${x.id}" ${ui.dboard===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></div></div>
 ${list.map(d=>{const mine=toMe(d),ag=who(d.from);return `<button class="drow ${d.id===ui.dec?'on':''} ${decUnread(d)?'unread':''}" data-a="selDec" data-v="${d.id}"><span class="ddot ${decUnread(d)?'':'no'}" ${decUnread(d)?'aria-label="Unread"':''}></span>${av(d.from)}<span class="grow dtx"><span class="dtitle">${esc(d.title)}</span><span class="row t1 muted" style="gap:6px"><span class="ell grow">${d.num?`<span class="dnum">D-${d.num}</span> · `:''}${esc(first(ag.name)===ag.name?ag.name:ag.name)}${!mine&&d.status==='open'?' → '+esc(first(who(d.to).name)):''}${d.status==='resolved'?' · Answered':''} · <span class="mono">${esc(decRefLabel(d))}</span>${d.card?'':` <span class="muted">· ${esc(board(d.board)?.name||'')}</span>`}</span><span style="flex:none">${ago(d.status==='open'?d.createdAt:(d.answer?.at||d.createdAt))}</span></span></span></button>`}).join('')||decViewEmpty(cv)}
 </section><div class="detail">${decDetail(dec(ui.dec))}</div></div>`;
}


/* ---- agent context blocks (SPEC §5.2a) ---- */
function mdLite(t){return esc(t).split(/\n{2,}/).map(p=>/^[-*] /m.test(p)?`<ul>${p.split('\n').map(l=>`<li>${inl(l.replace(/^[-*] /,''))}</li>`).join('')}</ul>`:`<p>${inl(p).replace(/\n/g,'<br>')}</p>`).join('')}
function inl(t){return t.replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/`([^`]+)`/g,'<code>$1</code>')}
function ctxBlock(b){
 if(b.type==='text')return `<div class="blk-text">${b.title?`<h4>${esc(b.title)}</h4>`:''}${mdFull(b.md)}</div>`;
 if(b.type==='metrics')return `<div class="blk-metrics">${b.items.map(m=>`<div class="mt"><span class="mt-v">${esc(m.value)}</span><span class="mt-l">${esc(m.label)}</span>${m.note?`<span class="mt-n">${esc(m.note)}</span>`:''}</div>`).join('')}</div>`;
 if(b.type==='chart')return `<figure class="blk-fig">${b.title?`<figcaption><b>${esc(b.title)}</b>${b.sub?` · ${esc(b.sub)}`:''}</figcaption>`:''}${barChart(b)}</figure>`;
 if(b.type==='table')return `<figure class="blk-fig">${b.title?`<figcaption><b>${esc(b.title)}</b></figcaption>`:''}<div class="scroll"><table class="tbl blk-tbl"><thead><tr>${b.cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${b.rows.map(r=>`<tr>${r.map(v=>`<td>${inl(esc(v))}</td>`).join('')}</tr>`).join('')}</tbody></table></div></figure>`;
 if(b.type==='images')return `<div class="blk-imgs">${b.items.map(im=>`<figure>${im.kind?`<div class="blk-imgbox">${preview({kind:im.kind,name:''},true)}</div>`:`<img src="${esc(im.src)}" alt="${esc(im.alt||im.caption||'')}">`}${im.caption?`<figcaption>${inl(esc(im.caption))}</figcaption>`:''}</figure>`).join('')}</div>`;
 if(b.type==='code')return `<figure class="blk-fig">${b.title?`<figcaption><b>${esc(b.title)}</b>${b.lang?` · ${esc(b.lang)}`:''}</figcaption>`:''}<pre class="blk-code"><code>${esc(b.text)}</code></pre></figure>`;
 if(b.type==='callout')return `<div class="blk-call ${b.tone||'info'}">${inl(esc(b.text))}</div>`;
 return '';
}
function barChart(b){const max=Math.max(...b.data.map(d=>d.y)),hl=b.highlight;
 return `<div class="vbars" role="img" aria-label="${esc(b.title||'Chart')}: ${b.data.map(d=>esc(d.x)+' '+d.y+(b.unit||'')).join(', ')}">${b.data.map(d=>`<div class="vb ${d.x===hl?'hl':''}"><span class="bv">${d.y}${esc(b.unit||'')}</span><span class="bt"><i style="height:${Math.max(3,Math.round(d.y/max*100))}%"></i></span><span class="bx">${esc(d.x)}</span></div>`).join('')}</div>`}

/* option columns are chosen by the agent: d.cols = [{key,name}] and o.values = {key: text}. Old seed fields up/cost/effort map onto default columns. Columns where every value is empty or "—" are hidden. */
function optCols(d){const base=d.cols?d.cols.map(c=>({name:c.name,get:o=>(o.values||{})[c.key]})):[['Upside','up'],['Cost','cost'],['Effort','effort']].map(([n,k])=>({name:n,get:o=>o[k]}));
 return base.filter(c=>d.options.some(o=>{const v=c.get(o);return v&&v!=='—'}))}
function mdInl(t){return t.replace(/`([^`]+)`/g,(m,c)=>'\u0000'+btoa(unescape(encodeURIComponent(c)))+'\u0000')
 .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
 .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g,'$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>')
 .replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g,'$1<i>$2</i>').replace(/(^|\W)_(?!\s)(.+?)_(?=\W|$)/g,'$1<i>$2</i>').replace(/~~(.+?)~~/g,'<s>$1</s>')
 .replace(/\u0000([^\u0000]*)\u0000/g,(m,b)=>'<code>'+decodeURIComponent(escape(atob(b)))+'</code>')}
function mdFull(src){const L=esc(src||'').split('\n'),out=[];let i=0;
 while(i<L.length){let l=L[i];
  if(/^```/.test(l)){const buf=[];i++;while(i<L.length&&!/^```/.test(L[i]))buf.push(L[i++]);i++;out.push(`<pre><code>${buf.join('\n')}</code></pre>`);continue}
  if(/^(\*\*)?Recommendation:?(\*\*)?:?\s/i.test(l)){const buf=[l.replace(/^(\*\*)?Recommendation:?(\*\*)?:?\s*/i,'')];i++;while(i<L.length&&L[i].trim()&&!/^(#{1,3} |```|\s*[-*] |\s*\d+[.)] )/.test(L[i]))buf.push(L[i++]);out.push(`<div class="mdrec"><span class="mdrec-h">${I.star} Recommendation</span><div>${mdInl(buf.join('<br>'))}</div></div>`);continue}
  if(/^#{1,3} /.test(l)){const n=l.match(/^#+/)[0].length;out.push(`<h${n+2}>${mdInl(l.replace(/^#+ /,''))}</h${n+2}>`);i++;continue}
  if(/^(-{3,}|\*{3,})\s*$/.test(l)){out.push('<hr>');i++;continue}
  if(/^&gt; ?/.test(l)){const buf=[];while(i<L.length&&/^&gt; ?/.test(L[i]))buf.push(L[i++].replace(/^&gt; ?/,''));out.push(`<blockquote>${mdInl(buf.join('<br>'))}</blockquote>`);continue}
  if(/^\s*[-*] \[[ xX]\] /.test(l)){const buf=[];while(i<L.length&&/^\s*[-*] \[[ xX]\] /.test(L[i])){const on=/\[[xX]\]/.test(L[i]);buf.push(`<li class="${on?'on':''}"><span class="mdck">${on?'✓':''}</span>${mdInl(L[i].replace(/^\s*[-*] \[[ xX]\] /,''))}</li>`);i++}out.push(`<ul class="mdtask">${buf.join('')}</ul>`);continue}
  if(/^\s*[-*] /.test(l)){const buf=[];while(i<L.length&&/^\s*[-*] /.test(L[i]))buf.push(`<li>${mdInl(L[i++].replace(/^\s*[-*] /,''))}</li>`);out.push(`<ul>${buf.join('')}</ul>`);continue}
  if(/^\s*\d+[.)] /.test(l)){const buf=[];while(i<L.length&&/^\s*\d+[.)] /.test(L[i]))buf.push(`<li>${mdInl(L[i++].replace(/^\s*\d+[.)] /,''))}</li>`);out.push(`<ol>${buf.join('')}</ol>`);continue}
  if(!l.trim()){i++;continue}
  const buf=[];while(i<L.length&&L[i].trim()&&!/^(```|#{1,3} |&gt; ?|\s*[-*] |\s*\d+[.)] |-{3,}\s*$)/.test(L[i]))buf.push(L[i++]);out.push(`<p>${mdInl(buf.join('<br>'))}</p>`)}
 return out.join('')}
function chatCtx(){if(ui.modal==='card'&&card(ui.card))return{type:'card',id:ui.card};if(ui.view==='decisions'&&ui.dec&&dec(ui.dec))return{type:'decision',id:ui.dec};if(ui.view==='board'&&board(ui.board))return{type:'board',id:ui.board};return null}
function ctxBoardOf(cx){return cx.type==='board'?board(cx.id):cx.type==='card'?board(card(cx.id)?.board):cx.type==='decision'?board(decBoardId(dec(cx.id))):null}
function ctxLine(a,refs){return ctxLine0(a,refs)+answerLine(a)}

function dviewModal(){
 const L=ui.vdraft||[],v=L.find(x=>x.id===ui.vsel)||L[0],i=L.indexOf(v);
 const opt=(val,l,cur)=>`<option value="${esc(val)}" ${cur===val?'selected':''}>${esc(l)}</option>`;
 const n=v?W.decisions.filter(d=>decVis(d)&&viewMatch(v,d)).length:0;
 const desc=x=>[x.status==='any'?'Open and resolved':x.status==='resolved'?'Resolved':x.status==='archived'?'Archived':'Open',x.to==='me'?'waiting on me':x.to==='any'?'':'waiting on '+first(user(x.to)?.name||''),x.agent?'from '+(agent(x.agent)?.name||''):'',x.board?'on '+(board(x.board)?.name||''):''].filter(Boolean).join(' · ');
 return `<div class="modal md vmodal" role="dialog" aria-modal="true" aria-label="Manage views">${mhead('Manage views')}
 <div class="vm">
  <div class="vm-list" role="listbox" aria-label="Views">
   ${L.map((x,k)=>`<div class="vm-row ${x===v?'on':''}"><button class="vm-pick" role="option" aria-selected="${x===v}" data-a="vSel" data-v="${x.id}"><span class="ell"><b>${esc(x.name||'Untitled view')}</b><span>${esc(desc(x))}</span></span></button>${x===v?`<span class="vm-move"><button class="btn ib ghost sm" data-a="vMove" data-v="-1" aria-label="Move up" ${k===0?'disabled':''}>${sv('<path d="M12 19V5M6 11l6-6 6 6"/>',14)}</button><button class="btn ib ghost sm" data-a="vMove" data-v="1" aria-label="Move down" ${k===L.length-1?'disabled':''}>${sv('<path d="M12 5v14M6 13l6 6 6-6"/>',14)}</button></span>`:''}</div>`).join('')}
   <button class="it vm-add" data-a="vNew">${I.plus} New view</button>
  </div>
  <div class="vm-edit">${v?`
   <label class="f">Name<input class="in" id="vmName" data-c="vf" data-v="name" value="${esc(v.name)}" placeholder="e.g. Claude Code on Payments" maxlength="40"></label>
   <div class="grid2">
    <label class="f">Status<select class="in" data-c="vf" data-v="status">${opt('open','Open',v.status)}${opt('resolved','Resolved',v.status)}${opt('any','Open and resolved',v.status)}${opt('archived','Archived',v.status)}</select></label>
    <label class="f">Waiting on<select class="in" data-c="vf" data-v="to">${opt('me','Me',v.to)}${opt('any','Anyone',v.to)}${W.users.filter(u=>u.id!==S.me&&u.role!=='Guest').map(u=>opt(u.id,u.name,v.to)).join('')}</select></label>
    <label class="f">Asked by<select class="in" data-c="vf" data-v="agent">${opt('','Any agent',v.agent||'')}${vagents().map(a=>opt(a.id,a.name,v.agent||'')).join('')}</select></label>
    <label class="f">Board<select class="in" data-c="vf" data-v="board">${opt('','Any board',v.board||'')}${vboards().map(b=>opt(b.id,b.name,v.board||'')).join('')}</select></label>
   </div>
   <div class="vm-meta"><span class="t2 muted">${n===1?'1 decision matches':n+' decisions match'} right now</span>${L.length>1?`<button class="btn sm ghost danger" data-a="vDel">${I.trash} Delete view</button>`:''}</div>`:''}
  </div>
 </div>
 <div class="mfoot"><button class="btn ghost" data-a="vReset">Reset to defaults</button><span class="end"></span><button class="btn" data-a="close">Cancel</button><button class="btn pri" data-a="vSave">Save</button></div></div>`;
}
function decAnsLabel(d){const a=d.answer;if(!a)return d.status==='withdrawn'?'Withdrawn':'Closed';if(a.agent)return 'Closed by the agent';const o=a.opt&&a.opt!=='other'?d.options.find(x=>x.k===a.opt):null;return o?`${o.k} · ${o.label}`:(a.note||'Answered')}
function removeCards(ids){const set=new Set(ids);W.cards=W.cards.filter(c=>!set.has(c.id));W.decisions=W.decisions.filter(d=>!set.has(d.card))}
function decArchiveWithCard(c){W.decisions.filter(d=>d.card===c.id).forEach(d=>{if(c.archived){if(!d.archived){d.archived=true;d.archivedWithCard=true}}else if(d.archivedWithCard){delete d.archived;delete d.archivedWithCard}})}
Object.assign(act,{openRef(v){const i=v.indexOf(':'),t=v.slice(0,i),id=v.slice(i+1);if(t==='decision'){const d=dec(id);if(!d||!decVis(d)){toast("You can't see that decision");return}act.openDec(id);return}if(t==='card'){const c=card(id);if(!c||!vcard(c)){toast("You can't see that card");return}act.openCard(id)}else act.board(id)}});
Object.assign(act,{manageViews(){ui.pop=null;ui.vdraft=allViews().map(x=>({...x}));ui.vsel=curView().id;ui.modal='dview';render()}});
Object.assign(act,{vSel(v){ui.vsel=v;render()}});
Object.assign(act,{vNew(){const nv={id:uid('v'),name:'',status:'open',to:'me',agent:'',board:''};ui.vdraft.push(nv);ui.vsel=nv.id;render();$('#vmName')?.focus()}});
Object.assign(act,{vMove(d){const L=ui.vdraft,i=L.findIndex(x=>x.id===ui.vsel),j=i+(+d);if(i<0||j<0||j>=L.length)return;[L[i],L[j]]=[L[j],L[i]];render()}});
Object.assign(act,{vDel(){const L=ui.vdraft;if(L.length<2)return;const i=L.findIndex(x=>x.id===ui.vsel);L.splice(i,1);ui.vsel=(L[i]||L[i-1]).id;render()}});
Object.assign(act,{vReset(){ui.vdraft=DVIEWS.map(x=>({...x}));ui.vsel=ui.vdraft[0].id;render();toast('Default views restored. Save to keep them.')}});
Object.assign(act,{vSave(){const L=ui.vdraft.map(x=>({...x,name:(x.name||'').trim()||'Untitled view'}));S.prefs.dviews=S.prefs.dviews||{};S.prefs.dviews[S.cur]=L;if(!L.find(x=>x.id===ui.dtab))ui.dtab=L[0].id;ui.dec=null;ui.vdraft=null;ui.modal=null;commit();toast('Views saved')}});
Object.assign(act,{clearDboard(){ui.dboard='';render()}});
Object.assign(act,{setOwner(v){const c=card(ui.card);if(!canSee(board(c.board),v))return;c.owner=v;W.decisions.forEach(d=>{if(d.card===c.id&&d.status==='open'&&d.from.type==='agent')d.to=U(v)});log(c,`Owner set to ${user(v).name}`);commit()}});
Object.assign(act,{decDoneT(v){S.prefs.decDone=S.prefs.decDone||{};S.prefs.decDone[v]=!S.prefs.decDone[v];save();render()}});
Object.assign(act,{boardDecs(){ui.dboard=ui.board;ui.dtab='me';act.go('decisions')}});
Object.assign(act,{openDec(v){const d=dec(v);if(!d)return;ui.dboard='';ui.dtab=d.status!=='open'?'resolved':toMe(d)?'me':'open';act.go('decisions');ui.dec=v;render()}});
Object.assign(act,{selDec(v){ui.dec=v;render()}});
Object.assign(act,{dtab(v){ui.dtab=v;ui.dec=null;ui.pop=null;render()}});
Object.assign(act,{pick(v){const[id,k]=v.split(':');ui.sel[id]=ui.sel[id]===k?null:k;render();if(ui.sel[id]==='other')$('#oth-'+id)?.focus()}});
Object.assign(act,{answer(v){tipDone('dec');tipDone('decchip');const d=dec(v),opt=ui.sel[v]||'';if(!toMe(d)){toast('This decision is routed to '+who(d.to).name);return}
  if(d.options.length&&!opt){toast('Pick an option first');return}
  if(opt==='other'){const t=($('#oth-'+v)?.value||'').trim();if(!t){toast('Write what you want instead');$('#oth-'+v)?.focus();return}resolveDec(d,'other',t,false);return}
  const mine=[...d.thread].reverse().find(m=>m.by.type==='user'&&m.by.id===S.me);resolveDec(d,opt,d.options.length?'':(mine?.text||''),true)}});
Object.assign(act,{withdraw(v){const s=snap();W.decisions=W.decisions.filter(x=>x.id!==v);W.cards.forEach(c=>items(c).forEach(x=>{if(x.blocked===v)delete x.blocked}));commit();toast('Question withdrawn',s)}});
Object.assign(act,{reopen(v){const d=dec(v);d.status='open';delete d.answer;d.createdAt=Date.now();if(d.to.type==='user')d.to=U(S.me);ui.dtab='me';commit()}});
Object.assign(act,{unarchiveDec(v){const d=dec(v);if(!d)return;delete d.archived;{const c=card(d.card);if(c)log(c,`${me().name} restored decision: ${d.title}`)}ui.pop=null;commit();toast('Decision restored')}});
Object.assign(act,{copyDecLink(v){ui.pop=null;try{navigator.clipboard?.writeText(location.href.split('#')[0]+'#dec-'+v)}catch(_){}toast('Link copied')}});
Object.assign(act,{decBack(){ui.dec=null;render();window.scrollTo?.(0,0)}});
Object.assign(forms,{answerOther(f,v){act.answer(v)}});
Object.assign(forms,{decComment(f,v){const t=f.elements.t.value.trim(),files=cmFiles('d:'+v).slice();if(!t&&!files.length){f.elements.t.focus();return}const d=dec(v);d.thread.push({by:U(S.me),text:t,files,at:Date.now()});ui.cmFiles=[];f.elements.t.value='';
  const ag=d.to.type==='agent'?d.to.id:d.from.type==='agent'?d.from.id:null;
  if(!ag&&d.to.type==='user'&&d.to.id!==S.me)notify(`${me().name} commented on: ${d.title}`,d.id,null,{to:d.to.id,type:'mention',by:U(S.me)});
  if(ag){ui.typing=d.id;later(()=>{ui.typing=null;const a=agent(ag);if(!a)return;d.thread.push({by:A(ag),text:a.paused?"I'm paused right now; I'll read this when I'm resumed.":decSays(d,t||'(attachment)'),at:Date.now()});if(d.to.type==='agent'&&d.status==='open'&&!a.paused){d.status='resolved';d.answer={opt:'',note:'Answered by '+a.name,by:S.me,at:Date.now()};notify(`${a.name} answered: ${d.title}`,d.id,null,{type:'answer',by:A(a.id)})}},1500)}
  commit();$('#dnote')?.focus()}});
Object.assign(forms,{askQ(f){const to=f.elements.to.value,q=f.elements.q.value.trim();if(!to||!q){f.elements.q.focus();return}createQ(card(ui.card),to,q,'',[]);ui.ctab='decisions';commit()}});
Object.assign(forms,{saveQ(f){const e=f.elements,opts=e.opts.value.split('\n').map(x=>x.trim()).filter(Boolean);createQ(card(e.card.value),e.to.value,e.q.value.trim(),e.ctx.value.trim(),opts);ui.modal=null;ui.dtab='asked';commit()}});
Object.assign(act,{verifyResend(){toast('Sent a new link to '+me().email)}});
Object.assign(act,{verifyDismiss(){ui.verifyHide=true;render()}});
Object.assign(act,{verifyDone(){S.prefs.unverified=false;commit();toast('Email verified')}});

/* ---------- an agent closing its own question ---------- */
function ansAgent(a){if(!a)return null;if(a.agent)return agent(a.agent)||{name:'The agent'};if(a.by&&!user(a.by)&&agent(a.by))return agent(a.by);return null}
ansText=function(d){const a=d.answer;if(!a)return '';const ag=ansAgent(a);
 if(ag)return `${ag.name} closed its own question${a.note&&!/^Answered by /.test(a.note)?' · '+a.note:''}`;
 return `${who(U(a.by)).name} answered`};
decAnsLabel=function(d){const a=d.answer;if(!a)return d.status==='withdrawn'?'Withdrawn':'Closed';const ag=ansAgent(a);
 if(ag)return a.note&&!/^Answered by /.test(a.note)?`Closed by the agent: ${a.note}`:'Closed by the agent · no answer needed';
 const o=a.opt&&a.opt!=='other'?d.options.find(x=>x.k===a.opt):null;return o?`${o.k} · ${o.label}`:(a.note||'Answered')};

/* ---------- Decisions: takeover wording (still live, chained takeovers) ---------- */
function takeOver(d,s,why){const a=agent(d.from.id);if(!a||!s)return;const prev=d.handled&&d.handled.sess?d.handled:null;
 const reason=why==='ended'?'has ended':why==='live'?'is still running, on other work':'went idle';
 const who_=prev?`the session on ${prev.branch||prev.repo} that picked it up`:'the session that asked';
 d.handled={sess:s.id,repo:s.repo,branch:s.branch};
 d.thread.push({sys:true,by:A(a.id),text:`Picked up by ${a.name} in ${sessWhere(s)} (${who_} ${reason})`,at:Date.now()})}

/* ---------- Decisions: empty state per view ---------- */
function decViewEmpty(cv){const q=(ui.dq||ui.q||'').trim();
 if(q)return `<div class="estate" style="padding:32px 16px"><span class="eico">${I.search||I.decision}</span><b>No decisions match “${esc(q)}”</b><p>Search looks at titles, card ids and who asked.</p></div>`;
 const E={me:['Nothing is waiting on you','When an agent or a teammate needs you to decide something, it shows up here.'],open:['No open decisions','Questions from agents and people stay here until someone answers.'],resolved:['Nothing resolved yet','Answered and closed decisions move here, with who decided and when.'],archived:['Nothing archived','Archive a decision from its ⋯ menu to tidy the list. Archived ones still open from links.']};
 const k=cv.id in E?cv.id:cv.to==='me'&&cv.status==='open'?'me':null;const [t,p]=k?E[k]:['Nothing matches this view','Change the view’s filters, or look in All open.'];
 return `<div class="estate" style="padding:32px 16px"><span class="eico">${I.decision}</span><b>${t}</b><p>${p}</p>${k?'':`<button class="btn sm" data-a="dtab" data-v="open">Show All open</button>`}</div>`}
{const _w=act.withdraw;act.withdraw=function(v){_w.call(this,v);if(ui.toast==='Question withdrawn'){ui.toast='Decision withdrawn';renderToast()}}}

/* ---------- item 13 · decision numbers (D-12) ---------- */
const dno=d=>d&&d.num?`D-${d.num}`:'';
{const _dv=decisionsView;decisionsView=function(){let h=_dv();

 const d=dec(ui.dec);if(d&&d.num)h=h.replace('<div class="dhd-top"><button class="mback" data-a="decBack" aria-label="Back to decisions">'+I.back+'</button>',`<div class="dhd-top"><button class="mback" data-a="decBack" aria-label="Back to decisions">${I.back}</button><span class="dnum chip" title="Short link: /decisions/${dno(d)}">${dno(d)}</span>`);
 if(d&&d.unpicked)h=h.replace('<h2 class="dh-title">',`<div class="unpk dec" role="alert"><b class="t2">No session of ${esc(who(d.from).name)} has picked this up</b><span class="t2 muted">You answered ${ago(d.answer?.at||d.createdAt)}. It waits until the agent runs again, or another agent that can see the board can take it.</span><div class="row wrap" style="gap:var(--s-xs)"><button class="btn sm pri" data-a="handOpen" data-v="dec:${d.id}">Hand to another agent</button><button class="btn sm ghost" data-a="unpkDec" data-v="${d.id}">Keep waiting</button></div></div><h2 class="dh-title">`);
 return h}}
act.unpkDec=function(v){const d=dec(v);if(d){d.unpicked=false;commit()}};

/* ---------- item 14 · bar chart: values, axis and unit ---------- */
barChart=function(b){const max=Math.max(...b.data.map(d=>d.y)),top=Math.ceil(max/10)*10||max,hl=b.highlight,u=esc(b.unit||'');
 return `<div class="vchart"><div class="vaxis" aria-hidden="true"><span>${top}${u}</span><span>${Math.round(top/2)}${u}</span><span>0</span></div><div class="vbars" role="img" aria-label="${esc(b.title||'Chart')}: ${b.data.map(d=>esc(d.x)+' '+d.y+u).join(', ')}">${b.data.map(d=>`<div class="vb ${d.x===hl?'hl':''}"><span class="bv">${d.y}${u}</span><span class="bt"><i style="height:${Math.max(3,Math.round(d.y/top*100))}%"></i></span><span class="bx">${esc(d.x)}</span></div>`).join('')}</div>${b.unit?`<span class="vunit">Values in ${u==='%'?'percent':u}${b.sub?' · '+esc(b.sub):''}</span>`:''}</div>`};

/* ================= Build 9 (2026-12-11) ================= */

/* ---------- item 1 · Decisions page: product on every row and the header, person first, one list width with a divider ---------- */
const prodChip=(b,cls='')=>b?`<span class="dprod ${cls}"><i style="background:${esc(b.color)}" aria-hidden="true"></i>${esc(b.name)}</span>`:'';
function decRowMeta(d){const mine=toMe(d),to=who(d.to),ans=d.answer&&who(d.answer.by);
 const whoTxt=d.status==='resolved'?`Answered by ${ans?(ans.id===S.me?'you':esc(ans.name)):'someone'}`:d.status==='withdrawn'?'Withdrawn':`to ${mine?'you':esc(to.name)}`;
 return `<span class="dwho">${whoTxt} · ${ago(d.status==='open'?d.createdAt:(d.answer?.at||d.createdAt))}</span>`}
const _decisionsView9=decisionsView;
decisionsView=function(){let h=_decisionsView9();const one=!!ui.dboard;
 // rows
 h=h.replace(/<button class="drow ([^"]*)" data-a="selDec" data-v="([^"]+)">[\s\S]*?<\/button>(?=<button class="drow|\s*<\/section>|<div class="estate)/g,(m0,cls,id)=>{const d=dec(id);if(!d)return m0;const ag=who(d.from),b=board(decBoardId(d));
  return `<button class="drow drow9 ${cls}" data-a="selDec" data-v="${id}"><span class="ddot ${decUnread(d)?'':'no'}" ${decUnread(d)?'aria-label="Unread"':''}></span><span class="dav" data-tip="Asked by ${esc(ag.name)}" aria-label="Asked by ${esc(ag.name)}">${av(d.from,'s22')}</span><span class="grow dtx"><span class="dtitle">${esc(d.title)}</span><span class="dmeta">${decRowMeta(d)}</span><span class="dmeta2">${one?'':prodChip(b)}${d.num?`<span class="dnum">D-${d.num}</span>`:''}<span class="mono ell">${esc(d.card||'')}</span></span></span></button>`});
 // the header names the product too
 const d=dec(ui.dec);if(d&&!one){const b=board(decBoardId(d));h=h.replace('<div class="dhd-top"><button class="mback" data-a="decBack" aria-label="Back to decisions">'+I.back+'</button>','<div class="dhd-top"><button class="mback" data-a="decBack" aria-label="Back to decisions">'+I.back+'</button>'+prodChip(b,'hd'))}
 // one list width, resizable
 h=h.replace('</section><div class="detail">','</section><div class="dlsplit" role="separator" aria-orientation="vertical" aria-label="Resize the decision list" aria-valuemin="300" aria-valuenow="'+(S.prefs.dlw||420)+'" tabindex="0" title="Drag to resize · double-click to reset"></div><div class="detail">');
 return h};
const dlwMax=()=>{const s=document.querySelector('.dsplit');return Math.round((s?s.clientWidth:innerWidth)*0.55)};
const setDlw=w=>{w=Math.round(Math.max(300,Math.min(dlwMax(),w)));S.prefs.dlw=w;document.documentElement.style.setProperty('--dlw',w+'px');const h=document.querySelector('.dlsplit');if(h)h.setAttribute('aria-valuenow',w)};
document.documentElement.style.setProperty('--dlw',(S.prefs.dlw||420)+'px');
document.addEventListener('pointerdown',e=>{const h=e.target.closest?.('.dlsplit');if(!h)return;e.preventDefault();h.setPointerCapture(e.pointerId);h.classList.add('drag');document.documentElement.classList.add('resizing');const L=document.querySelector('.dsplit>.list').getBoundingClientRect().left;
 const mv=ev=>setDlw(ev.clientX-L);const up=()=>{h.removeEventListener('pointermove',mv);h.removeEventListener('pointerup',up);h.classList.remove('drag');document.documentElement.classList.remove('resizing');save()};
 h.addEventListener('pointermove',mv);h.addEventListener('pointerup',up)});
document.addEventListener('dblclick',e=>{if(!e.target.closest?.('.dlsplit'))return;delete S.prefs.dlw;save();document.documentElement.style.setProperty('--dlw','420px')});
document.addEventListener('keydown',e=>{if(!e.target.closest?.('.dlsplit')||!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();setDlw((S.prefs.dlw||420)+(e.key==='ArrowRight'?24:-24));save()});

/* ---------- Build 10 · short addresses in every copied or shared link ---------- */
// The prototype copies its own #hash so links work here; the toast shows the address the app copies.
const APP_HOST='kumiban.com';
const appPath=p=>`${APP_HOST}/w/${wsShort(curWs())}${p}`;
const cardPath=id=>appPath(`/card/${id}`);
const boardCardPath=c=>{const b=board(c.board);return appPath(`/b/${b?b.prefix:''}?card=${c.id}`)};
const decPath=d=>appPath(`/decisions/${dno(d)||d.id}`);
{const _q=act.qeLink;act.qeLink=function(v){_q.apply(this,arguments);toast(`Link copied · ${cardPath(v)}`)}}
{const _d=act.copyDecLink;act.copyDecLink=function(v){_d.apply(this,arguments);const d=dec(v);toast(d?`Link copied · ${decPath(d)}`:'Link copied')}}
{const _f=act.copyFileLink;act.copyFileLink=function(){_f.apply(this,arguments);const p=(ui.viewer||'').split(':'),f=fileFrom(ui.viewer);
 const base=p[0]==='d'||p[0]==='dc'?(dec(p[1])?decPath(dec(p[1])):''):card(p[1])?cardPath(p[1]):'';toast(base&&f?`Link copied · ${base}?file=${encodeURIComponent(f.name)}`:'Link copied. Anyone who can see this item can open it.')}}
// card detail › ⋯ gets Copy link too
{const _cm=cardModal;cardModal=function(c){const h=_cm(c);return c?h.replace(`<button class="it" data-a="dupCard">${I.dup} Copy card</button>`,`<button class="it" data-a="dupCard">${I.dup} Copy card</button><button class="it" data-a="cardLink" data-v="${c.id}">${sv('<path d="M10 14a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1M14 10a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1"/>')} Copy link</button>`):h}}
Object.assign(act,{cardLink(v){try{navigator.clipboard?.writeText(location.href.split('#')[0]+'#card-'+v)?.catch(()=>{})}catch(_){}ui.pop=null;render();toast(`Link copied · ${cardPath(v)}`)}});

/* ---------- Build 11 · Decisions: own search field, Hand to another agent, Withdrawn, Links, no-options hint ---------- */
// the list's own search; Escape clears it; no match shows Clear search
{const _dl=decList;decList=function(){const q=(ui.dq||'').trim().toLowerCase();const L=_dl();return q?L.filter(d=>(d.title+' '+(d.card||'')+' '+decRefLabel(d)+' '+(dno(d)||'')+' '+who(d.from).name).toLowerCase().includes(q)):L}}
{const _ve=decViewEmpty;decViewEmpty=function(cv){const h=_ve(cv);return (ui.dq||'').trim()?h.replace('</p></div>','</p><button class="btn sm" data-a="dqClear">Clear search</button></div>'):h}}
{const _dv=decisionsView;decisionsView=function(){let h=_dv();if(!W.decisions.some(d=>decVis(d)))return h;
 const f=`<label class="dsearch">${I.search}<input type="search" id="dq" data-c="dq" placeholder="Search decisions" aria-label="Search decisions" value="${esc(ui.dq||'')}" maxlength="100" autocomplete="off"></label>`;
 const i=h.indexOf('<div class="dfilters">');if(i<0)return h;let depth=0,j=i;const re=/<div\b|<\/div>/g;re.lastIndex=i;let m;while((m=re.exec(h))){depth+=m[0]==='</div>'?-1:1;if(depth===0){j=m.index+6;break}}
 return h.slice(0,j)+f+h.slice(j)}}
document.addEventListener('input',e=>{if(e.target.id==='dq'){ui.dq=e.target.value;const pos=e.target.selectionStart;render();const n=$('#dq');if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch(_){}}}});
document.addEventListener('keydown',e=>{if(e.target.id==='dq'&&e.key==='Escape'&&ui.dq){e.preventDefault();e.stopPropagation();act.dqClear()}},true);
Object.assign(act,{dqClear(){ui.dq='';render();$('#dq')?.focus()}});
// the detail: Withdrawn instead of deleting; no "Waiting on agent"; Hand to another agent in every agent question's ⋯; Links; no-options hint
{const _dd=decDetail;decDetail=function(d){let h=_dd(d);if(!d)return h;const open=d.status==='open'&&!d.archived,fromAgent=d.from.type==='agent';
 h=h.replace('<span class="dst ag">Waiting on agent</span>','');
 if(d.status==='withdrawn')h=h.replace(/<span class="dst ok">(<svg[\s\S]*?<\/svg>)?(Resolved|Closed by the agent)<\/span>/g,'<span class="dst wd">Withdrawn</span>');
 if(fromAgent&&open&&ui.pop==='decMore'&&!/data-v="dec:/.test(h.slice(h.indexOf('decMore'))))h=h.replace(/(<button class="it" data-a="copyDecLink" data-v="[^"]*">Copy link<\/button>)/,`$1<button class="it" data-a="handOpen" data-v="dec:${d.id}">Hand to another agent</button>`);
 if((d.links||[]).length){const L=d.links.filter(l=>/^https?:\/\//i.test(l.url));if(L.length){const box=`<section class="dsec box declinks" aria-labelledby="dd-links-${d.id}"><h3 id="dd-links-${d.id}">Links · ${L.length}</h3><ul class="aglinks">${L.map(l=>`<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer nofollow" title="${esc(l.url)}">${sv('<path d="M10 14a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1M14 10a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1"/>',14)}<span class="aglt">${esc(l.title)}</span><span class="aglh">${esc(CB_HOST(l.url))}</span></a></li>`).join('')}</ul></section>`;
  const at=h.indexOf('<section class="box stack" style="gap:16px"><h3 style="margin:0">Discussion</h3>');h=at<0?h+box:h.slice(0,at)+box+h.slice(at)}}
 if(open&&toMe(d)&&!d.options.length&&!/No options: reply below/.test(h)){const at=h.indexOf('<section class="box stack" style="gap:16px"><h3 style="margin:0">Discussion</h3>');const hint='<p class="t1 muted noopt">No options: reply below, then press Mark as answered. Your latest comment becomes the answer.</p>';h=at<0?h+hint:h.slice(0,at)+hint+h.slice(at)}
 return h}}
act.withdraw=function(v){const d=dec(v);if(!d)return;const s=snap();d.status='withdrawn';d.withdrawn={by:S.me,at:Date.now()};W.cards.forEach(c=>items(c).forEach(x=>{if(x.blocked===v)delete x.blocked}));ui.pop=null;commit();toast('Decision withdrawn',s)};

/* ---------- Build 12 · Pass to someone else: a visible button instead of the borderless "asked Person ▾" select ---------- */
// The rule is unchanged (SPEC §5): anyone who can see the board passes an open, unarchived decision to another person who can see it.
// Where: the header line reads "<asker> asked <b>Person</b>" with a small "Pass on" button after it; the answer bar (the person it's
// for) ends with "Not yours to decide? Pass it on"; the ⋯ menu has "Pass to someone else…". All three open one dialog.
const canPass=d=>!!d&&d.status==='open'&&!d.archived&&d.to.type!=='agent';
const passPeople=d=>W.users.filter(u=>!u.invited&&canSee(board(decBoardId(d)),u.id));
{const _dd=decDetail;decDetail=function(d){let h=_dd(d);if(!d)return h;
 h=h.replace(/<select class="in sm quiet" data-c="reassign"[\s\S]*?<\/select>/,`<b>${esc(who(d.to).name)}</b>`);
 if(!canPass(d))return h;
 {const s=h.indexOf('<div class="dmeta">'),e=s<0?-1:h.indexOf('</div>',s);if(e>0)h=h.slice(0,e)+`<button type="button" class="btn sm passbtn" data-a="passOpen" data-v="${d.id}" title="Pass this decision to someone else">${PASS_IC}Pass on</button>`+h.slice(e)}
 if(toMe(d))h=h.replace(/(<button class="btn pri" data-a="answer" data-v="[^"]*"[^>]*>[^<]*<\/button>(?:<button class="btn ghost" data-a="letAgent"[^>]*>[^<]*<\/button>)?)<\/div>/,`$1<span class="grow"></span><button type="button" class="lnk2 passlnk" data-a="passOpen" data-v="${d.id}">Not yours to decide? Pass it on</button></div>`);
 if(ui.pop==='decMore')h=h.replace(/(<button class="it" data-a="copyDecLink" data-v="[^"]*">Copy link<\/button>)/,`$1<button class="it" data-a="passOpen" data-v="${d.id}">Pass to someone else…</button>`);
 return h}}
const PASS_IC=sv('<path d="M4 12h13"/><path d="M13 7l5 5-5 5"/><path d="M20 5v14"/>',14);
P10M.passDec=function(){const m=ui.p10m,d=dec(m.v);if(!d)return'';const b=board(decBoardId(d)),q=(m.q||'').toLowerCase();
 const all=passPeople(d),list=all.filter(u=>!q||u.name.toLowerCase().includes(q)||(u.title||'').toLowerCase().includes(q));
 const row=u=>{const now=u.id===d.to.id;return `<div class="handrow" role="radio" tabindex="${now?-1:0}" aria-checked="${m.pick===u.id}" ${now?'aria-disabled="true"':`data-a="passPick" data-v="${u.id}"`}>${av(u,'s30')}<span class="grow" style="min-width:0"><b class="t2 ell" style="display:block">${esc(u.name)}${u.id===S.me?' (you)':''}</b><span class="t1 muted">${now?'Asked now':esc([u.title,u.role==='Guest'?'Guest':''].filter(Boolean).join(' · ')||u.role)}</span></span></div>`};
 const pick=m.pick&&user(m.pick);
 return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="Pass to someone else">${mhead('Pass to someone else')}<div class="stack" style="padding:var(--s-xl) var(--s-2xl) var(--s-2xl);gap:var(--s-md)">
 <p class="t2 muted" style="margin:0">${esc(who(d.from).name)} asked ${d.to.id===S.me?'you':esc(who(d.to).name)}. The person you pick is asked instead and told right away; the question, options and discussion stay as they are.${b?` Anyone who can see <b>${esc(b.name)}</b> can be picked.`:''}</p>
 ${all.length>6?`<label class="dsearch"><span class="sr">Find a person</span>${sv('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',15)}<input class="in" type="search" placeholder="Find a person" value="${esc(m.q||'')}" data-c="passQ" autocomplete="off"></label>`:''}
 <div class="stack passlist" role="radiogroup" aria-label="Pass to" style="gap:var(--s-xs)">${list.length?list.map(row).join(''):`<p class="t2 muted" style="margin:0">${all.length>1?`No one by that name can see ${esc(b?.name||'this board')}.`:`No one else can see ${esc(b?.name||'this board')}. Share the board first.`}</p>`}</div>
 <div class="row" style="justify-content:flex-end;gap:var(--s-sm)"><button class="btn" data-a="close">Cancel</button><button class="btn pri" data-a="passGo" ${pick?'':'disabled'}>${pick?`Pass to ${esc(first(pick.name))}`:'Pass on'}</button></div></div></div>`};
Object.assign(act,{
 passOpen(v){ui.pop=null;ui.p10m={k:'passDec',v,pick:null,q:''};ui.modal='import';render()},
 passPick(v){ui.p10m.pick=v;render()},
 passGo(){const m=ui.p10m,d=dec(m.v),u=user(m.pick);if(!d||!u||!canPass(d))return;const s=snap();d.to=U(u.id);d.thread.push({by:U(S.me),text:`Passed to ${u.name}`,at:Date.now()});
  notify(`${who(d.from).name} is waiting on you: ${d.title}`,d.id,null,{to:u.id,type:'ask',by:d.from});ui.modal=null;ui.p10m=null;commit();toast(`Passed to ${u.name}`,s)}});
addEventListener('input',e=>{const t=e.target;if(t.dataset&&t.dataset.c==='passQ'&&ui.p10m){ui.p10m.q=t.value;render();const i=document.querySelector('[data-c="passQ"]');if(i){i.focus();i.setSelectionRange(i.value.length,i.value.length)}}});

{const _dd=decDetail;decDetail=function(d){if(ui.decMiss&&!d)return `<div class="dmiss"><div class="dhd-top"><button class="mback" data-a="decBack" aria-label="Back to decisions">${I.back}</button></div>${emptyBox(I.decision,'Decision not available','This decision was deleted or isn’t visible to you. If someone shared the link, ask them to check who can see its board.')}<div class="row" style="justify-content:center"><button class="btn sm" data-a="decBack">Back to decisions</button></div></div>`;return _dd(d)}}
{const _dv=decisionsView;decisionsView=function(){const h=_dv();return ui.decMiss&&!ui.dec?h.replace('split dsplit ','split dsplit has-sel '):h}}
{const _od=act.openDec,_db=act.decBack;act.openDec=function(v){ui.decMiss=null;return _od.apply(this,arguments)};act.decBack=function(){ui.decMiss=null;return _db.apply(this,arguments)}}
{const _go=act.go;act.go=function(){ui.decMiss=null;return _go.apply(this,arguments)}}

/* ---------- design update 2026-12-20 · chart block: confirmed as the app draws it (dashed gridlines; bar or line) ---------- */
// Value axis 0 · half · a rounded top (steps of 1, 2, 2.5 or 5 × 10ⁿ), dashed --line gridlines at those values, a solid
// baseline; bars --line-strong with the highlighted one --ink; kind "line" draws a 2 px --mut line with 8 px points (the
// highlighted point --ink, 10 px). Every bar or point carries its value; "Values in <unit> · <subtitle>" underneath.
const chTop=vs=>{const max=Math.max(0,...vs);if(max<=0)return 1;let pow=10**Math.floor(Math.log10(max/5)),step=pow;for(let k=0;;k=(k+1)%4){step=[1,2,2.5,5][k]*pow;if(Math.ceil(max/step-1e-9)<=5)break;if(k===3)pow*=10}return +(Math.ceil(max/step-1e-9)*step).toPrecision(12)};
barChart=function(b){const data=(b.data||[]).slice(0,60),u=b.unit||'',hl=b.highlight,top=chTop(data.map(d=>+d.y||0)),ticks=[0,+(top/2).toPrecision(12),top],pct=y=>`${y/top*100}%`,fv=v=>`${Number((+v).toPrecision(6)).toLocaleString('en-US')}${u}`,n=Math.max(1,data.length);
 const plot=b.kind==='line'?`<svg viewBox="0 0 ${n*40} 100" preserveAspectRatio="none" class="line"><polyline fill="none" points="${data.map((p,i)=>`${(i+.5)*40},${100-(p.y/top)*100}`).join(' ')}"/></svg>${data.map((p,i)=>`<span class="lpt${p.x===hl?' hl':''}" style="left:${(i+.5)/n*100}%;bottom:${pct(p.y)}"><b class="bv">${esc(fv(p.y))}</b></span>`).join('')}`
  :`<div class="bars">${data.map(p=>`<div class="bar1${p.x===hl?' hl':''}"><i style="height:${pct(p.y)}"><b class="bv">${esc(fv(p.y))}</b></i></div>`).join('')}</div>`;
 return `<figure class="blk chart"><figcaption><b>${esc(b.title||'')}</b>${b.sub?' · '+esc(b.sub):''}</figcaption><div class="cplot" role="img" aria-label="${esc((b.title||'Chart')+': '+data.map(p=>p.x+' '+fv(p.y)).join(', '))}"><div class="yax" aria-hidden="true">${ticks.map(t=>`<span style="bottom:${pct(t)}">${esc(fv(t))}</span>`).join('')}</div><div class="carea" aria-hidden="true">${ticks.map(t=>`<i class="gl" style="bottom:${pct(t)}"></i>`).join('')}${plot}</div><span aria-hidden="true"></span><div class="xax" aria-hidden="true">${data.map(p=>`<span class="${p.x===hl?'hl':''}">${esc(p.x)}</span>`).join('')}</div></div>${u?`<span class="vunit">Values in ${u==='%'?'percent':esc(u.trim())}${b.sub?' · '+esc(b.sub):''}</span>`:''}</figure>`};

/* ---------- design update 2026-12-20 · Hand to another session (built in the app) ---------- */
// For a decision from an agent with more than one open session: ⋯ › "Hand to another session…" and, in the "no session has
// picked this up" box, a second button. The dialog is the session hand-off one: the asking agent's other open sessions
// (label, then status line), "The session you pick gets the question as if it had asked it; the first session is told."
{const _dd=decDetail;decDetail=function(d){let h=_dd(d);if(!d||d.from.type!=='agent'||d.status!=='open')return h;
 const others=allSess().filter(x=>x.a.id===d.from.id&&sessStatus(x.s)!=='ended');if(others.length<2)return h;
 if(ui.pop==='decMore')h=h.replace(/(<button class="it" data-a="handOpen" data-v="dec:[^"]*">[^<]*<\/button>)/,`$1<button class="it" data-a="handOpen" data-v="decsess:${d.id}">Hand to another session…</button>`);
 h=h.replace(/(<button class="btn sm pri" data-a="handOpen" data-v="dec:[^"]*">Hand to another agent<\/button>)/,`$1<button class="btn sm" data-a="handOpen" data-v="decsess:${d.id}">Hand to another session</button>`);
 return h}}

/* ---------- design update 2026-12-20 · the header meta line in a narrow pane ---------- */
// The avatar keeps its own column; the sentence, time and status flow as one line of text beside it and wrap like text,
// each separator staying at the end of the part before it (never starting a line). Pass on stays at the end.
{const _dd=decDetail;decDetail=function(d){let h=_dd(d);return h.replace(/<div class="dmeta">(<span class="(?:ag|av)[^"]*"[^>]*>[\s\S]*?<\/span>)([\s\S]*?)(<button type="button" class="btn sm passbtn"[\s\S]*?<\/button>)?<\/div>/,(m,a,mid,pass)=>{
 const parts=mid.split(/<span class="sep">·<\/span>/).map(s=>s.trim()).filter(Boolean);
 return `<div class="dmeta dmeta2col">${a}<span class="dmtext">${parts.map((p,i)=>`<span class="dmpart">${p}${i<parts.length-1?'<span class="sep" aria-hidden="true">&nbsp;·</span>':''}</span>`).join(' ')}</span>${pass||''}</div>`})}}

/* ---------- design update 2026-12-20 · the empty detail pane counts only what this list holds ---------- */
// Open lists: "<n> unread decisions" (only open, unread ones in the list) or "Pick a decision". Resolved, Withdrawn and
// Archived lists: "Pick a decision" / "Open one to see how it was settled." Never a count of decisions the list doesn't show.
{const _dd=decDetail;decDetail=function(d){if(d||ui.decMiss||!W.decisions.some(x=>decVis(x)))return _dd(d);const L=decList(),open=L.filter(x=>x.status==='open'&&!x.archived),n=open.filter(decUnread).length;
 return open.length?emptyBox(I.decision,n?pl(n,'unread decision'):'Pick a decision','Open one to see the context, options and attachments.'):emptyBox(I.decision,'Pick a decision',L.length?'Open one to see how it was settled.':'Nothing in this list.')}}
