// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/import.js · see prototype/README.md
/* ---------- 2. Import from Trello ---------- */
const TRELLO=[{id:'t1',name:'Website relaunch',color:'#0F766E',lists:['Backlog','Design','Building','Review','Live'],cards:['Homepage hero copy','New pricing table','Logo files for footer','Contact form spam filter','Blog index layout','Cookie banner','Image compression','Case study template','404 page','Newsletter signup','Footer links','Accessibility pass'],labels:6,checklists:5,due:4,att:9,comments:31,archived:3,members:['Marek Novak','Lena Park','Tom Reed']},
 {id:'t2',name:'Q1 roadmap',color:'#7C3AED',lists:['Ideas','Next','Now','Done'],cards:['Self-serve onboarding','SSO for teams','Usage dashboard','Mobile push','Audit log','Better search','Export to CSV','API rate limits'],labels:4,checklists:2,due:6,att:3,comments:18,archived:1,members:['Marek Novak','Lena Park']},
 {id:'t3',name:'Bugs',color:'#BE123C',lists:['New','Triaged','Fixing'],cards:['Double charge on retry','Safari date picker','Avatar upload fails over 5 MB','Wrong time zone in emails','Search misses archived cards','Slow board load with 500 cards','Dark mode contrast in modals','Logout loop on Firefox','CSV export cuts off at 1,000 rows','Mention autocomplete flickers','Duplicate notifications','Broken link in invite email','Typo on billing page','Card drag jumps on iPad','Webhook signature mismatch'],labels:3,checklists:1,due:2,att:7,comments:44,archived:12,members:['Marek Novak','Tom Reed','Jo Kim']},
 {id:'t4',name:'Personal (old)',color:'#475569',lists:['To do','Done'],cards:['Book dentist','Renew passport','Sort old photos','Read “Shape Up”'],labels:0,checklists:0,due:1,att:0,comments:0,archived:0,members:['Ana Ruiz']}];
const TMEM={'Marek Novak':'marek@northwind.example','Lena Park':'lena@northwind.example','Tom Reed':'tom@reedstudio.example','Jo Kim':'jo@contractor.example','Ana Ruiz':'ana@northwind.example'};
function impBoards(){return TRELLO.filter(b=>(ui.imp.sel||[]).includes(b.id))}
function impMembers(){const s=new Set();impBoards().forEach(b=>b.members.forEach(m=>s.add(m)));return [...s]}
function impMatchDefault(m){const em=TMEM[m],u=W.users.find(x=>x.email===em||x.name===m);if(u)return 'u:'+u.id;return em&&em.endsWith('@northwind.example')?'invite:Member':'none'}
function impTotals(){const bs=impBoards(),arch=ui.imp.arch;return {boards:bs.length,lists:bs.reduce((s,b)=>s+b.lists.length,0),cards:bs.reduce((s,b)=>s+b.cards.length+(arch?b.archived:0),0),labels:bs.reduce((s,b)=>s+b.labels,0),checklists:bs.reduce((s,b)=>s+b.checklists,0),due:bs.reduce((s,b)=>s+b.due,0),att:bs.reduce((s,b)=>s+b.att,0),comments:bs.reduce((s,b)=>s+b.comments,0)}}
const IMP_STEPS=[['boards','Boards'],['members','People'],['preview','Preview']];
function importModal(){const m=ui.imp||(ui.imp={step:'source'}),st=m.step;let body='',title='Import from Trello',foot='';
 const steps=IMP_STEPS.findIndex(s=>s[0]===st)>=0?`<div class="steps imsteps">${IMP_STEPS.map(([k,l],i)=>`<span class="${k===st?'on':''}">${i+1} · ${l}</span>`).join('<span>›</span>')}</div>`:'';
 if(st==='source'){body=`<p class="t2 muted" style="margin:0">Bring boards, lists, cards, labels, checklists, due dates, attachments and comments. Your Trello boards stay as they are.</p>
  <div class="imsrc"><button class="imtile" data-a="impConnect"><span class="imico">${sv('<rect x="3" y="3" width="18" height="18" rx="3"/><rect x="6.5" y="6.5" width="4" height="10" rx="1"/><rect x="13.5" y="6.5" width="4" height="6" rx="1"/>',22)}</span><b>Connect Trello</b><span class="t1 muted">Sign in to Trello and pick boards. Best for several boards.</span></button>
  <label class="imtile"><span class="imico">${sv('<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 15v4h14v-4"/>',22)}</span><b>Upload a JSON export</b><span class="t1 muted">One board at a time. In Trello: board menu › Print, export and share › Export as JSON.</span><input type="file" accept=".json,application/json" data-c="impFile" class="sr"></label></div>
  <p class="sample" style="margin:0">Members of your Trello boards aren’t invited until you choose to, in step 2.</p>`}
 else if(st==='connecting'){body=`<div class="imcenter"><span class="spin" aria-hidden="true"></span><b>Waiting for Trello…</b><span class="t2 muted">Finish signing in to Trello in the window that opened. Kumiban only reads your boards.</span><button class="btn sm ghost" data-a="impCancelConn">Cancel</button></div>`}
 else if(st==='empty'){body=`<div class="imcenter"><span class="aico">${sv('<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 12h8"/>',22)}</span><b>${m.src==='json'?'This export has no cards':'No boards in this Trello account'}</b><span class="t2 muted">${m.src==='json'?'The file is a Trello board, but it has no lists or cards to bring over.':'Trello didn’t return any boards you can open. Boards in closed workspaces don’t show up.'}</span><div class="row" style="gap:8px;justify-content:center"><button class="btn" data-a="impBack" data-v="source">Back</button>${m.src==='json'?'':'<button class="btn" data-a="impJsonDemo">Upload a JSON export</button>'}</div></div>`}
 else if(st==='error'){const kinds={file:['That file isn’t a Trello export','Kumiban couldn’t read it as a Trello board. In Trello, open the board menu › Print, export and share › Export as JSON, and upload that file.'],auth:['Trello didn’t give access','The sign-in was closed or declined. Connect again and click Allow in Trello.'],failed:['The import stopped','Website relaunch came over. Bugs didn’t: Trello stopped answering. Nothing was half-imported; try again to bring the rest.']},k=kinds[m.err||'file'];
  body=`<div class="imcenter"><span class="aico bad">${sv('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>',22)}</span><b>${k[0]}</b><span class="t2 muted">${k[1]}</span><div class="row" style="gap:8px;justify-content:center"><button class="btn" data-a="impBack" data-v="source">Start over</button><button class="btn pri" data-a="${m.err==='failed'?'impRun':m.err==='auth'?'impConnect':'impJsonDemo'}">${m.err==='file'?'Upload another file':'Try again'}</button></div></div>`}
 else if(st==='boards'){const sel=m.sel||[];body=`${steps}<p class="t2 muted" style="margin:0">${m.src==='json'?'From your file:':'Boards in Trello you can open. Pick the ones to bring over.'}</p>
  <div class="imlist">${(m.src==='json'?TRELLO.slice(0,1):TRELLO).map(b=>`<label class="imrow"><input type="checkbox" ${sel.includes(b.id)?'checked':''} data-c="impSel" value="${b.id}"><i class="imsw" style="background:${b.color}"></i><span class="grow"><b>${esc(b.name)}</b><span class="t1 muted">${pl(b.lists.length,'list')} · ${pl(b.cards.length,'card')} · ${pl(b.members.length,'member')}</span></span></label>`).join('')}</div>
  <label class="row t2" style="gap:8px"><input type="checkbox" data-c="impArch" ${m.arch?'checked':''} style="accent-color:var(--acc)"> Include archived cards</label>`;
  foot=`<button class="btn ghost" data-a="impBack" data-v="source">Back</button><span class="end"></span><button class="btn pri" data-a="impNext" data-v="members" ${sel.length?'':'disabled'}>Continue</button>`}
 else if(st==='members'){const ms=impMembers();m.match=m.match||{};ms.forEach(n=>{if(!(n in m.match))m.match[n]=impMatchDefault(n)});
  const opt=(n)=>`<select class="in sm" data-c="impMatch" data-v="${esc(n)}" aria-label="Match ${esc(n)}"><optgroup label="People in ${esc(curWs().name)}">${W.users.filter(u=>!u.invited).map(u=>`<option value="u:${u.id}" ${m.match[n]==='u:'+u.id?'selected':''}>${esc(u.name)}</option>`).join('')}</optgroup><optgroup label="Invite"><option value="invite:Member" ${m.match[n]==='invite:Member'?'selected':''}>Invite as member</option><option value="invite:Guest" ${m.match[n]==='invite:Guest'?'selected':''}>Invite as guest</option></optgroup><option value="none" ${m.match[n]==='none'?'selected':''}>Don’t add · keep their name on cards</option></select>`;
  const inv=Object.values(m.match).filter(v=>v==='invite:Member').length;
  body=`${steps}<p class="t2 muted" style="margin:0">Match people from Trello to people here. Their cards, comments and checklist items keep the right person.</p>
  <div class="imlist">${ms.map(n=>{const auto=impMatchDefault(n).startsWith('u:')&&m.match[n]===impMatchDefault(n);return `<div class="imrow mem"><span class="imav" aria-hidden="true">${esc(initials(n))}</span><span class="grow"><b>${esc(n)}</b><span class="t1 muted">${esc(TMEM[n]||'no email shared')}${auto?' · matched by email':''}</span></span>${opt(n)}</div>`}).join('')}</div>
  ${inv&&BILLING()&&curWs().plan==='pro'?`<div class="chip c-n" style="align-self:flex-start">Inviting ${pl(inv,'member')} adds ${pl(inv,'seat')} when they join</div>`:''}`;
  foot=`<button class="btn ghost" data-a="impBack" data-v="boards">Back</button><span class="end"></span><button class="btn pri" data-a="impNext" data-v="preview">Continue</button>`}
 else if(st==='preview'){const t=impTotals(),bs=impBoards(),over=BILLING()&&isFree()&&(liveBoards().length+t.boards>FREE_BOARDS);
  const comes=[[t.lists,'list'],[t.cards,'card'],[t.labels,'label'],[t.checklists,'checklist'],[t.due,'due date'],[t.att,'attachment'],[t.comments,'comment']];
  body=`${steps}<div class="imprev">${bs.map(b=>`<div class="imb"><i class="imsw" style="background:${b.color}"></i><b class="grow">${esc(b.name)}</b><span class="t1 muted">${b.lists.map(esc).join(' · ')}</span></div>`).join('')}</div>
  <div class="imcols"><div><b class="t2">Comes over</b><ul class="imul ok">${comes.map(([n,w])=>`<li>${pl(n,w)}</li>`).join('')}<li>Card order, covers as attachments</li></ul></div>
  <div><b class="t2">Doesn’t come over</b><ul class="imul no"><li>Power-Ups and their data</li><li>Butler automations</li><li>Votes and stickers</li><li>Custom fields <span class="muted">(added to the card description)</span></li>${BILLING()?`<li>Files over ${isFree()?'10':'250'} MB <span class="muted">(kept as links)</span></li>`:''}</ul></div></div>
  <p class="sample" style="margin:0">Comments keep their author and date and get a small “from Trello” note. Agents don’t see imported boards until you share them.</p>
  ${over?`<div class="imwarn"><b>That’s more than the Free plan holds.</b> You’d have ${liveBoards().length+t.boards} boards; Free allows ${FREE_BOARDS}. Pick fewer boards or upgrade to Pro.<div class="row" style="gap:8px;margin-top:8px"><button class="btn sm" data-a="impBack" data-v="boards">Pick fewer</button><button class="btn sm pri" data-a="upgrade">See Pro</button></div></div>`:''}`;
  foot=`<button class="btn ghost" data-a="impBack" data-v="members">Back</button><span class="end"></span><button class="btn pri" data-a="impRun" ${over?'disabled':''}>Import ${pl(t.boards,'board')}</button>`}
 else if(st==='progress'){const bs=impBoards(),pc=m.pct||0;title='Importing from Trello';
  body=`<div class="improg"><div class="bar"><i style="width:${pc}%"></i></div><span class="t2 muted">${pc<100?`${pc}% · about ${Math.max(1,Math.round((100-pc)/12))} s left`:'Finishing up…'}</span></div>
  <div class="imlist">${bs.map((b,i)=>{const share=100/bs.length,dn=pc>=share*(i+1),on=!dn&&pc>=share*i;return `<div class="imrow"><i class="imsw" style="background:${b.color}"></i><span class="grow"><b>${esc(b.name)}</b><span class="t1 muted">${dn?`${pl(b.cards.length,'card')} done`:on?'Cards, checklists and comments…':'Waiting'}</span></span>${dn?`<span class="imok">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',16)}</span>`:on?'<span class="spin sm"></span>':''}</div>`}).join('')}</div>
  <p class="sample" style="margin:0">You can close this. It keeps going, and you get a notification when it’s done.</p>`;
  foot=`<span class="end"></span><button class="btn" data-a="impHide">Close</button>`}
 else if(st==='done'){const t=impTotals(),bs=impBoards(),skipped=[];title='Import finished';
  if(bs.some(b=>b.att))skipped.push(BILLING()?`2 attachments over ${isFree()?'10':'250'} MB kept as links to Trello`:'2 attachments over the upload limit kept as links to Trello');
  skipped.push('Custom field “Story points” added to 6 card descriptions');skipped.push('Power-Up data (Calendar) not imported');
  const none=Object.entries(m.match||{}).filter(([,v])=>v==='none').map(([n])=>n);if(none.length)skipped.push(`${none.join(', ')} not added; their name stays on their cards and comments`);
  const inv=Object.entries(m.match||{}).filter(([,v])=>v.startsWith('invite:')).map(([n])=>n);
  body=`<div class="imcenter" style="padding-top:4px"><span class="aico ok">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',24)}</span><b>Imported ${pl(t.boards,'board')} and ${pl(t.cards,'card')}</b>${inv.length?`<span class="t2 muted">Invites sent to ${esc(inv.join(', '))}.</span>`:''}</div>
  <div class="imlist">${bs.map(b=>{const nb=(m.made||{})[b.id];return `<div class="imrow"><i class="imsw" style="background:${b.color}"></i><span class="grow"><b>${esc(b.name)}</b><span class="t1 muted">${pl(b.lists.length,'list')} · ${pl(b.cards.length+(m.arch?b.archived:0),'card')} · ${pl(b.comments,'comment')}</span></span>${nb?`<button class="btn sm" data-a="impOpen" data-v="${nb}">Open</button>`:''}</div>`}).join('')}</div>
  <div class="imskip"><b class="t2">Skipped or changed</b><ul class="imul">${skipped.map(s=>`<li>${esc(s)}</li>`).join('')}</ul></div>`;
  foot=`<button class="btn ghost" data-a="impAgain">Import more</button><span class="end"></span><button class="btn pri" data-a="impHide">Done</button>`}
 return `<div class="modal narrow imp" role="dialog" aria-modal="true" aria-label="${esc(title)}">${mhead(title)}<div class="stack" style="padding:18px 22px;gap:16px">${body}</div>${foot?`<div class="mf row imfoot">${foot}</div>`:''}</div>`}
function impBuild(){const m=ui.imp;m.made={};const now=Date.now();
 impBoards().forEach((tb,bi)=>{const bid=uid('b'),pre=tb.name.replace(/[^A-Za-z]/g,'').slice(0,3).toUpperCase()||'TRL';
  const cols=tb.lists.map((n,i)=>({id:'c'+(i+1),name:n}));W.boards.push({id:bid,name:tb.name,prefix:pre,color:tb.color,star:false,labels:[{n:'Design',c:'#7C3AED'},{n:'Bug',c:'#BE123C'},{n:'Feature',c:'#3343B8'}],visibility:'workspace',members:[],createdBy:S.me,cols,imported:{from:'trello',at:now}});
  W.seq[bid]=0;tb.cards.forEach((t,i)=>{W.seq[bid]++;const owner=(()=>{const v=(m.match||{})[tb.members[i%tb.members.length]]||'';return v.startsWith('u:')?v.slice(2):S.me})();
   W.cards.push(normCard({id:`${pre}-${W.seq[bid]}`,board:bid,col:cols[Math.min(cols.length-1,Math.floor(i*cols.length/tb.cards.length))].id,title:t,owner,agents:[],labels:i%4===0?['Bug']:i%5===0?['Design']:[],due:i%6===0?new Date(now+(i+3)*864e5).toISOString().slice(0,10):'',desc:'',check:i%3===0?[{t:'Check copy',d:true},{t:'Ship it',d:false}]:[],comments:[],created:now,updated:now}))});
  m.made[tb.id]=bid});
 Object.entries(m.match||{}).forEach(([n,v])=>{if(v.startsWith('invite:')&&!W.users.find(u=>u.email===TMEM[n]))W.users.push({id:uid('u'),name:n,ini:initials(n),title:'',role:v.slice(7),invited:true,email:TMEM[n]||'',color:'#475569'})});
 (curWs().imports=curWs().imports||[]).unshift({at:now,by:S.me,boards:impBoards().map(b=>b.name),cards:impTotals().cards})}
const normCard=c=>Object.assign({archived:false,priority:'',links:[],files:[],activity:[],members:[]},c);
let impTimer=null;
Object.assign(act,{importStart(){ui.imp={step:'source'};ui.modal='import';ui.pop=null;render()}});
Object.assign(act,{impConnect(){ui.imp={...ui.imp,step:'connecting',src:'trello'};render();clearTimeout(impTimer);impTimer=setTimeout(()=>{if(ui.imp&&ui.imp.step==='connecting'){ui.imp.step=ui.imp.demoEmpty?'empty':'boards';ui.imp.sel=ui.imp.sel||['t1','t2'];render()}},1200)}});
Object.assign(act,{impCancelConn(){clearTimeout(impTimer);ui.imp.step='source';render()}});
Object.assign(act,{impJsonDemo(){ui.imp={step:'boards',src:'json',sel:['t1']};render()}});
Object.assign(act,{impBack(v){ui.imp.step=v;render()}});
Object.assign(act,{impNext(v){ui.imp.step=v;render()}});
Object.assign(act,{impRun(){const m=ui.imp;m.step='progress';m.pct=0;render();clearInterval(impTimer);impTimer=setInterval(()=>{if(!ui.imp){clearInterval(impTimer);return}m.pct=Math.min(100,m.pct+9);if(m.pct>=100){clearInterval(impTimer);if(m.demoFail){m.step='error';m.err='failed';render();return}impBuild();m.step='done';commit();if(ui.modal!=='import')toast(`Import finished: ${pl(impTotals().boards,'board')} from Trello`)}if(ui.modal==='import')render()},280)}});
Object.assign(act,{impHide(){ui.modal=null;if(ui.imp&&ui.imp.step==='done')ui.imp=null;render()}});
Object.assign(act,{impAgain(){ui.imp={step:'source'};render()}});
Object.assign(act,{impOpen(v){ui.modal=null;ui.imp=null;location.hash='board-'+v}});
document.addEventListener('change',e=>{const c=e.target.dataset?.c;if(!ui.imp||!c)return;
 if(c==='impSel'){const s=new Set(ui.imp.sel||[]);e.target.checked?s.add(e.target.value):s.delete(e.target.value);ui.imp.sel=[...s];ui.imp.match=null;render()}
 else if(c==='impArch'){ui.imp.arch=e.target.checked;render()}
 else if(c==='impMatch'){ui.imp.match[e.target.dataset.v]=e.target.value;render()}
 else if(c==='impFile'){const f=e.target.files[0];if(!f)return;const r=new FileReader();r.onload=()=>{let ok=false;try{const j=JSON.parse(r.result);ok=!!(j&&j.lists&&j.cards)}catch(_){}ui.imp=ok?{step:'boards',src:'json',sel:['t1']}:{step:'error',err:'file',src:'json'};render()};r.readAsText(f)}});
act.devImpShow=()=>{ui.modal='import';render()};
/* ===================== build 6 · designs for screens the code built without one ===================== */

/* ---------- address for the import page ---------- */
function hashNow(){if(ui.auth||ui.view==='notfound')return null;
 if(ui.view==='import')return 'import';
 if(ui.modal==='card'&&ui.card&&card(ui.card))return 'card-'+ui.card;
 if(ui.view==='decisions')return ui.dec&&dec(ui.dec)?'dec-'+ui.dec:'decisions';
 if(ui.view==='board'&&ui.board&&board(ui.board))return 'board-'+ui.board;
 if(ui.view==='home'||ui.view==='agents')return ui.view;return null}

/* ---------- Trello import: already imported, no email, page, recent imports ---------- */
const TREL_DONE={t1:{at:Date.now()-6*D,as:'Payments v2',by:'marek'}};
function impSection(){const ims=curWs().imports||[];const st={done:['Done','c-ok'],running:['Importing','c-n'],stopped:['Stopped','c-bad']};
 return `<div class="box stack" style="gap:10px"><div class="row" style="gap:8px"><b class="t2 grow">Import</b><button class="btn sm" data-a="importStart" ${isAdmin()?'':'disabled'}>${sv('<rect x="3" y="3" width="18" height="18" rx="3"/><rect x="6.5" y="6.5" width="4" height="10" rx="1"/><rect x="13.5" y="6.5" width="4" height="6" rx="1"/>',15)} Import from Trello</button></div><span class="t2 muted">Bring boards from Trello: lists, cards, labels, checklists, due dates, attachments and comments.</span>
 ${ui.imp&&ui.imp.step==='progress'?`<div class="imrecent run"><span class="spin sm"></span><span class="grow t2">Importing… ${ui.imp.pct||0}%</span><button class="btn sm ghost" data-a="devImpShow">Show</button></div>`:''}
 ${ims.length?`<div class="imrecent-l"><div class="lbl" style="padding:0 0 4px">Recent imports</div>${ims.slice(0,5).map(x=>{const s=st[x.status||'done'];return `<div class="imrecent"><span class="imico sm">${sv('<rect x="3" y="3" width="18" height="18" rx="3"/><rect x="6.5" y="6.5" width="4" height="10" rx="1"/><rect x="13.5" y="6.5" width="4" height="6" rx="1"/>',14)}</span><span class="grow" style="min-width:0"><b class="t2 ell" style="display:block">${esc(x.boards.join(', '))}</b><span class="t1 muted">${pl(x.cards,'card')} · ${esc(who(U(x.by)).name)} · ${ago(x.at)}${x.status==='stopped'?` · ${esc(x.note||'Trello stopped answering')}`:''}</span></span><span class="chip ${s[1]}">${s[0]}</span>${x.status==='stopped'?'<button class="btn sm" data-a="importStart">Try again</button>':''}</div>`}).join('')}</div>`:`<span class="t1 muted">No imports yet.</span>`}</div>`}
function importPage(){const ow=W.users.find(u=>u.role==='Owner');
 if(!isAdmin())return `<div class="nfpage"><span class="aico">${sv('<rect x="3" y="3" width="18" height="18" rx="3"/><rect x="6.5" y="6.5" width="4" height="10" rx="1"/><rect x="13.5" y="6.5" width="4" height="6" rx="1"/>',22)}</span><h1>Import from Trello</h1><p class="t2 muted">Only the owner and admins of ${esc(curWs().name)} can import boards. Ask ${esc(ow?ow.name:'the owner')} or an admin to bring your Trello boards over.</p><div class="row" style="gap:8px;justify-content:center"><a class="btn pri" href="#home">Go to Home</a></div></div>`;
 return `<div class="stack" style="gap:16px;max-width:720px"><div><div class="eyebrow">${esc(curWs().name)}</div><h1 style="margin-top:4px">Import from Trello</h1><p class="t2 muted" style="margin:6px 0 0">Bring boards, lists, cards, labels, checklists, due dates, attachments and comments. Your Trello boards stay as they are.</p></div>${impSection()}${ui.modal==='import'?'':'<div><button class="btn pri" data-a="importStart">Start an import</button></div>'}</div>`}
/* "Already imported" and Trello members without an email: wrap the dialog body */
const _importModal6=importModal;
importModal=function(){let h=_importModal6();const m=ui.imp||{};
 if(m.step==='boards'){(m.src==='json'?TRELLO.slice(0,1):TRELLO).forEach(b=>{const done=TREL_DONE[b.id];if(!done)return;
  const re=new RegExp(`(<label class="imrow"><input type="checkbox" [^>]*value="${b.id}">[\\s\\S]*?</label>)`);
  h=h.replace(re,(row)=>{const on=(m.sel||[]).includes(b.id);const tag=`<span class="chip c-n imdone" title="Imported ${fullDate(done.at)} by ${esc(who(U(done.by)).name)}">Already imported</span>`;
   const row2=row.replace('</span></span></label>',`</span></span>${tag}</label>`);
   return row2+(on?`<div class="imwarn soft" role="note"><b>${esc(b.name)} was imported ${ago(done.at)} as “${esc(done.as)}”.</b> Importing it again makes a second copy; the first one isn’t changed. <div class="row" style="gap:8px;margin-top:8px"><button class="btn sm" data-a="board" data-v="pay">Open the first import</button><label class="row t2" style="gap:6px"><input type="checkbox" data-c="impCopy" value="${b.id}" ${(m.copy||[]).includes(b.id)?'checked':''} style="accent-color:var(--acc)"> Import a copy</label></div></div>`:'')})});
  const blocked=(m.sel||[]).some(id=>TREL_DONE[id]&&!(m.copy||[]).includes(id));if(blocked)h=h.replace('data-a="impNext" data-v="members" ','data-a="impNext" data-v="members" disabled title="Tick “Import a copy” or untick the board" ')}
 if(m.step==='members'){impMembers().forEach(n=>{if(TMEM[n])return;
  const reS=new RegExp(`<select class="in sm" data-c="impMatch" data-v="${n.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}"[\\s\\S]*?</select>`);
  h=h.replace(reS,s=>s.replace(/<optgroup label="Invite">[\s\S]*?<\/optgroup>/,`<optgroup label="Invite"><option value="ask" ${(m.match||{})[n]==='ask'?'selected':''}>Invite by email…</option></optgroup>`));
  h=h.replace(`<span class="t1 muted">no email shared</span>`,`<span class="t1 muted">@${esc(n.toLowerCase().replace(/\s+/g,''))} on Trello · Trello didn’t share an email</span>`);
  if((m.match||{})[n]==='ask'){const at=h.indexOf(`data-v="${n}"`);const end=h.indexOf('</div>',at);if(end>0)h=h.slice(0,end)+`<input class="in sm imemail" type="email" placeholder="Their email" aria-label="Email for ${esc(n)}" data-c="impEmail" data-v="${esc(n)}" value="${esc((m.emails||{})[n]||'')}">`+h.slice(end)}})}
 return h};
document.addEventListener('change',e=>{const k=e.target.dataset&&e.target.dataset.c;if(k==='impCopy'){const m=ui.imp;m.copy=m.copy||[];const v=e.target.value;m.copy=e.target.checked?[...new Set([...m.copy,v])]:m.copy.filter(x=>x!==v);render()}if(k==='impEmail'){const m=ui.imp;m.emails=m.emails||{};m.emails[e.target.dataset.v]=e.target.value}});
const _importModal7=importModal;importModal=function(){return ui.p10m&&ui.p10m.k==='move'?moveWsModal():_importModal7()};
{const _im=importModal;importModal=function(){return ui.p10m&&ui.p10m.k==='propEdit'?propEditModal():_im()}}
const _importModal8=importModal;importModal=function(){const k=ui.p10m&&ui.p10m.k;return k==='newBoard'?newBoardModal():k==='hand'?handModal():k==='memEdit'?memEditModal():k==='flow'?flowModal():k==='how'?howModal():_importModal8()};

/* ---------- Build 11 · dialogs registered by key in P10M (app.js) ---------- */
{const _im=importModal;importModal=function(){const k=ui.p10m&&ui.p10m.k;return k&&P10M[k]?P10M[k]():_im()}}

/* ---------- design update 2026-12-15 · Trello API key per workspace (Settings › Workspace › Import; owners and admins) ---------- */
// "Connect Trello" needs a Trello API key. Each workspace's owners and admins can save their own; it is stored encrypted and
// never shown again, only its last 4 characters. Without one, a server-wide key (self-hosted, TRELLO_API_KEY) is used; with
// neither, the Import dialog offers only "Upload a JSON export". The key is made outside Kumiban, so the form walks through it.
// States: none / server key / saved (masked) / adding or changing (form) / checking / refused (not saved) / remove (confirm).
const TRELLO_ADMIN='https://trello.com/power-ups/admin';
// the demo workspace starts with a saved key so Connect Trello shows as before; a new workspace starts with none
const trelloKey=()=>{const w=curWs();if(w.trelloKey===undefined)return w.name==='Northwind Labs'?{last4:'7c2f',by:'ana',at:Date.now()-6*864e5}:null;return w.trelloKey||null};
const serverTrelloKey=()=>!!S.prefs.serverTrelloKey;
const trelloOn=()=>!!trelloKey()||serverTrelloKey();
const appOrigin=()=>S.prefs.selfHost?'https://kumiban.northwind.example':'https://kumiban.com';
function trelloKeyBox(){if(!isAdmin())return'';const k=trelloKey(),f=ui.tkForm;
 const head=`<div class="row" style="gap:8px"><b class="t2 grow" id="tk-h">Trello API key</b>${!f&&k?`<button class="btn sm" data-a="tkEdit">Change</button><button class="btn sm ghost danger" data-a="tkRemove">Remove</button>`:''}</div>`;
 if(f)return `<section class="tkbox stack" aria-labelledby="tk-h">${head}${tkForm(f,k)}</section>`;
 const state=k?`<div class="row tkkey" style="gap:var(--s-sm)"><span class="mono t2">•••• •••• •••• ${esc(k.last4)}</span><span class="t1 muted">Added by ${esc(who(U(k.by)).name)} ${ago(k.at)}</span></div><span class="t1 muted">Connect Trello uses this key in ${esc(curWs().name)}. Kumiban doesn’t show it again.</span>`
  :serverTrelloKey()?`<span class="t1 muted">Connect Trello uses this server’s Trello key. Add your own to use a Trello app you manage.</span><div><button class="btn sm" data-a="tkEdit">Add your own key</button></div>`
  :`<span class="t1 muted">Connect Trello is off: it needs a Trello API key. Uploading a JSON export works without one.</span><div><button class="btn sm" data-a="tkEdit">Add Trello API key</button></div>`;
 return `<section class="tkbox stack" aria-labelledby="tk-h">${head}${state}</section>`}
function tkForm(f,k){const busy=f.busy,org=appOrigin();
 return `<form class="stack" style="gap:var(--s-md)" data-f="tkSave" novalidate>
 <p class="t2 muted" style="margin:0">${k?'Paste the new key. It replaces the old one once Trello accepts it.':'Make the key in Trello, then paste it here. It takes a few minutes.'}</p>
 <ol class="tksteps">
  <li>In Trello’s developer admin, create an app (any name, for example “Kumiban”). <a class="lnk2" href="${TRELLO_ADMIN}" target="_blank" rel="noopener">Open Trello’s developer admin${sv('<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>',12)}<span class="sr"> (opens in a new tab)</span></a></li>
  <li>In the app, open <b>Authorization › Trello Auth</b> and generate an API key.</li>
  <li>Add this address to the key’s <b>Allowed origins</b>:<div class="tkorigin"><code class="mono">${esc(org)}</code><button type="button" class="btn sm" data-a="copy" data-v="${esc(org)}">${I.copy} Copy</button></div></li>
  <li>Paste the API key below. You don’t need the app’s Secret.</li>
 </ol>
 <label class="f">API key<input class="in mono" name="key" value="${esc(f.val||'')}" autocomplete="off" spellcheck="false" placeholder="32 letters and numbers" ${busy?'disabled':''} ${f.err?'aria-invalid="true" aria-describedby="tk-err"':''}></label>
 ${f.err?`<div class="ferr" id="tk-err" role="alert">${I.warn}<span>${f.err}</span></div>`:''}
 <div class="row" style="gap:8px"><button type="button" class="btn" data-a="tkCancel" ${busy?'disabled':''}>Cancel</button><button class="btn pri" ${busy?'disabled':''}>${busy?'<span class="spin sm" aria-hidden="true"></span> Checking with Trello…':'Save key'}</button></div>
 <span class="t1 muted">Kumiban checks the key with Trello before saving, stores it encrypted, and shows only its last 4 characters after that.</span></form>`}
{const _is=impSection;impSection=function(){const h=_is(),box=trelloKeyBox();if(!box)return h;const i=h.lastIndexOf('</div>');return h.slice(0,i)+box+h.slice(i)}}
Object.assign(act,{
 tkEdit(){ui.tkForm={val:'',err:'',busy:false};render();setTimeout(()=>document.querySelector('[data-f="tkSave"] input[name="key"]')?.focus(),30)},
 tkCancel(){ui.tkForm=null;render()},
 tkRemove(){const ws=curWs(),srv=serverTrelloKey();confirmBox('Remove the Trello API key?',`${srv?`Connect Trello goes back to this server’s key in ${esc(ws.name)}.`:`Connect Trello stops working in ${esc(ws.name)}.`} Boards you already imported stay, and uploading a JSON export still works.`,'Remove key',()=>{ws.trelloKey=null;tkAudit('removed the Trello API key');commit();toast('Trello API key removed')})}});
Object.assign(forms,{tkSave(f){const v=(f.elements.key.value||'').trim(),t=ui.tkForm;t.val=v;
 if(!v){t.err='Paste the API key from Trello.';return render()}
 if(!/^[0-9a-f]{32}$/i.test(v)){t.err='That isn’t a Trello API key. It’s 32 letters and numbers, from Authorization › Trello Auth. The app’s Secret is longer and isn’t needed.';return render()}
 t.err='';t.busy=true;render();
 setTimeout(()=>{if(!ui.tkForm)return;const ws=curWs();
  if(/^0+/.test(v)&&v.startsWith('0000')){t.busy=false;t.err=`Trello refused this key, so it wasn’t saved. Check that you copied the API key, and that <b>${esc(appOrigin())}</b> is in its Allowed origins.`;render();return}
  const had=!!ws.trelloKey;ws.trelloKey={last4:v.slice(-4),by:S.me,at:Date.now()};ui.tkForm=null;tkAudit(had?'changed the Trello API key (ends in '+v.slice(-4)+')':'added a Trello API key (ends in '+v.slice(-4)+')');commit();toast(had?'Trello API key changed':'Trello API key saved. Connect Trello is on.')},900)}});
// the Audit log (Settings › Audit log, Security): who added, changed or removed the key; never the key
function tkAudit(t){if(typeof AUD!=='undefined'&&Array.isArray(AUD))AUD.unshift({at:Date.now(),who:U(S.me),k:'security',t})}

/* the Import dialog: without a key (workspace or server), only the JSON export, and a line saying how to turn Connect Trello on */
{const _im=importModal;importModal=function(){let h=_im();if(trelloOn()||!ui.imp||ui.imp.step!=='source')return h;
 const s=h.indexOf('<button class="imtile" data-a="impConnect">'),e=s<0?-1:h.indexOf('</button>',s)+9;if(s<0)return h;
 h=h.slice(0,s)+h.slice(e);
 const note=isAdmin()?`To import several boards at once, add a Trello API key in <button type="button" class="lnk2" data-a="tkGo">Settings › Workspace › Import</button>.`:'To import several boards at once, an owner or admin can turn on Connect Trello.';
 return h.replace('<p class="sample" style="margin:0">Members of your Trello boards',`<p class="t1 muted imnokey" style="margin:0">${note}</p><p class="sample" style="margin:0">Members of your Trello boards`)}}
Object.assign(act,{tkGo(){ui.modal='settings';ui.set='workspace';ui.imp=null;ui.tkForm={val:'',err:'',busy:false};render();setTimeout(()=>document.querySelector('.tkbox')?.scrollIntoView({block:'center'}),40)}});
