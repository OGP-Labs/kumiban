// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · dev/panel.js · see prototype/README.md
/* ===== Dev tools (prototype only — SPEC §15: do not build) ===== */
function devTools(){const ws=curWs(),b=ws?bill():null,plan=!ws?'':isFree()?'free':'pro',nb=ws?liveBoards().length:0;
 const tool=`<button class="devbtn" data-a="devToggle" aria-label="Dev tools" aria-expanded="${!!ui.devOpen}" title="Dev tools (internal)">${sv('<path d="M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',18)}</button>`;
 if(!ui.devOpen)return tool;
 return `<div class="devmenu" role="menu" aria-label="Dev tools">
 ${ws?`<div class="dlbl">Plan · ${esc(ws.name)}</div><div class="seg" role="radiogroup" aria-label="Plan">${[['free','Free'],['pro','Pro']].map(([v,l])=>`<button role="radio" aria-checked="${plan===v}" class="${plan===v?'on':''}" data-a="devPlan" data-v="${v}">${l}</button>`).join('')}</div>`:''}
 <div class="dlbl">Go to</div>
 <button class="it" data-a="devGo" data-v="home">${I.home} App home</button>
 <button class="it" data-a="devGo" data-v="landing">${sv('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/>',15)} Landing page</button>
 <button class="it" data-a="devGo" data-v="signin">${sv('<path d="M15 3h4v18h-4M10 17l5-5-5-5M15 12H3"/>',15)} Sign in</button><button class="it" data-a="devGo" data-v="signup">${I.plus} Sign up</button>
 <button class="it" data-a="devGo" data-v="welcome">${I.star} Onboarding</button>
 <button class="it" data-a="devGo" data-v="authz">${I.bot} Agent sign-in page</button>
 <button class="it" data-a="devGo" data-v="authzx">${I.bot} Agent sign-in · expired link</button>
 ${ws?`<div class="dlbl">Chat states · Claude Code</div><button class="it" data-a="devChat" data-v="offline">${I.chat} Offline (will see it next run)</button><button class="it" data-a="devChat" data-v="paused">${I.chat} Paused</button><button class="it" data-a="devChat" data-v="capped">${I.chat} Daily spending limit reached</button><button class="it" data-a="devChat" data-v="slow">${I.chat} Next reply takes 50 s</button><button class="it" data-a="devChat" data-v="online">${I.chat} Back to online</button><button class="it" data-a="devSess">${I.chat} Toggle Claude Code session on Payments v2</button>`:''}
 ${ws?` <div class="dlbl">Free limits</div>
 <button class="it" data-a="devLimit" data-v="at">${I.cols} At board limit <span class="end t1 muted">${Math.min(nb,FREE_BOARDS)}/${FREE_BOARDS}</span></button>
 <button class="it" data-a="devLimit" data-v="over">${I.lock} Over limit (read-only boards)</button>
 <button class="it" data-a="devLimit" data-v="file">${I.clip} Try a 30 MB file</button>
 <div class="dnote">Limit tools switch this workspace to Free. Use Reset to get the original data back.</div>`:''}
 <div class="dlbl">Data</div>
 <button class="it danger" data-a="reset">${I.trash} Reset demo data</button>
 <div class="dfoot">Internal dev tools · prototype only, never shipped</div></div>${tool}`}
function renderDev(){let h=$('#devHost');if(!h){h=document.createElement('div');h.id='devHost';document.body.appendChild(h)}h.innerHTML=devTools()}
window.addEventListener('message',e=>{const t=e.data&&e.data.kumibanNav;if(t==='signin'||t==='signup'){showLanding(false);location.hash=t}});
Object.assign(act,{devToggle(){ui.devOpen=!ui.devOpen;renderDev()}});
Object.assign(act,{devSess(){const a=agent('cc');if(!a)return;ui.devOpen=false;const s=(a.sessions||[]).find(x=>x.repo==='northwind/payments');if(!s)return;if(sessLive(s)){delete s.sim;s.lastSeen=Date.now()-6*60000}else{s.sim='live';s.lastSeen=Date.now()}commit();toast('Claude Code session on Payments v2: '+(sessLive(s)?'live':'ended'))}});
Object.assign(act,{devChat(v){const a=agent('cc');if(!a)return;ui.devOpen=false;a.offline=v==='offline';a.paused=v==='paused';a.capped=v==='capped';if(v==='slow'){a.offline=a.paused=a.capped=false;ui.slowNext=50000}ui.dm='cc';ui.dmOpen=true;ui.chatOpen=true;commit();toast(v==='slow'?'Send a message: the reply takes 50 s':'Claude Code: '+v)}});
Object.assign(act,{devGo(v){ui.devOpen=false;if(v==='landing'){location.hash='landing';return}if(v==='authz'||v==='authzx'){ui.authz={state:'form'};location.hash='authorize?client=Claude%20Code&board=pay'+(v==='authzx'?'&expired=1':'');return}if(v==='signin'||v==='signup'){location.hash=v;return}if(v==='welcome'){S.auth=true;location.hash='welcome';return}S.auth=true;save();location.hash='home'}});
Object.assign(act,{devPlan(v){const ws=curWs(),b=bill(),now=Date.now();if(v==='free'){ws.plan='free';b.status='active';b.keep=null}else if(v==='pro'){ws.plan='pro';b.status='active';b.interval=b.interval||'year';b.periodEnd=now+(b.interval==='year'?365:30)*D;b.card=b.card||{brand:'Visa',last4:'4242'};b.graceEnd=null}ui.devOpen=true;commit();toast(`${ws.name} is now on ${v==='pro'?'Pro':'Free'}`)}});
Object.assign(act,{devLimit(v){const ws=curWs(),b=bill();
  if(v==='cards'){const ws=curWs(),bb=bill();ws.plan='free';bb.status='active';bb.keep=null;const b0=liveBoards()[0];let n=0;while(W.cards.length<FREE_CARDS){const id=nextId(b0);W.cards.push({id,board:b0.id,col:b0.cols[b0.cols.length-1].id,title:'Old card '+(++n),labels:[],pri:'',owner:S.me,agents:[],due:'',st:'',desc:'',checklists:[],done:true,comments:[],files:[],archived:true,log:[{t:'Created by dev tools',at:Date.now()}]})}ui.devOpen=false;commit();toast(`Free with ${W.cards.length} of ${FREE_CARDS} cards (filler cards are archived). Try adding a card.`);return}
  if(v==='file'){readFiles([{name:'dataset.csv',size:30e6,type:'text/csv'}],fs=>{if(fs.length)toast(`dataset.csv (30 MB) would upload: the ${isFree()?'Free':'Pro'} limit is ${fsize(fileMax())}. Switch to Free to see the block.`)});return}
  ws.plan='free';b.status='active';b.keep=null;
  const live=()=>W.boards,mk=n=>{const id=uid('b');W.boards.push({id,name:n,prefix:'T'+(W.boards.length+1),color:COLORS[W.boards.length%COLORS.length],labels:DEF_LABELS(),visibility:'workspace',members:[],star:false,cols:[{id:uid('c'),name:'To do'},{id:uid('c'),name:'Doing'},{id:uid('c'),name:'Done'}],createdBy:S.me});W.seq[id]=0;W.chan[id]=[]};
  if(v==='at'){const extra=live().slice(FREE_BOARDS).map(x=>x.id);W.boards=W.boards.filter(x=>!extra.includes(x.id));W.cards=W.cards.filter(c=>!extra.includes(c.board));W.decisions=W.decisions.filter(d=>card(d.card)||board(d.board));if(extra.includes(ui.board))ui.board=null;let n=1;while(live().length<FREE_BOARDS)mk('Test board '+n++);ui.devOpen=false;ui.view='home';setHash('home');commit();toast(`Free with ${FREE_BOARDS} of ${FREE_BOARDS} boards. Try “New board”.`)}
  else{let n=1;while(live().length<FREE_BOARDS+2)mk('Extra board '+n++);ui.devOpen=false;ui.view='home';setHash('home');commit();toast(`Free with ${live().length} boards: ${live().length-FREE_BOARDS} are now read-only.`)}}});
document.addEventListener('click',e=>{if(ui.devOpen&&!e.target.closest('#devHost')){ui.devOpen=false;renderDev()}},true);
function fallbackCopy(t){const x=document.createElement('textarea');x.value=t;x.style.position='fixed';x.style.opacity='0';document.body.appendChild(x);x.select();try{document.execCommand('copy')}catch(_){}x.remove()}
const _devTools=devTools;
devTools=function(){let h=_devTools();const sh=!!S.prefs.selfHost;
 if(sh)h=h.replace(/<div class="dlbl">Plan · [\s\S]*?<\/div><div class="seg"[\s\S]*?<\/div>/,'');
 const host=`<div class="dlbl">Hosting</div><div class="seg" role="radiogroup" aria-label="Hosting"><button role="radio" aria-checked="${!sh}" class="${!sh?'on':''}" data-a="devHost" data-v="cloud">kumiban.com</button><button role="radio" aria-checked="${sh}" class="${sh?'on':''}" data-a="devHost" data-v="self">Self-hosted</button></div>`;
 const it=(a,v,ic,l)=>`<button class="it" data-a="${a}" data-v="${v}">${ic} ${l}</button>`;
 const extra=`<div class="dlbl">Agent sign-in (v1)</div>${it('devAz','one',I.bot,'One workspace')}${it('devAz','many',I.bot,'Several workspaces')}${it('devAz','reconnect',I.bot,'Reconnect (already connected)')}${it('devAz','mixed',I.bot,'Member here, guest elsewhere')}${it('devAz','guest',I.bot,'Guest only')}
 <div class="dlbl">Import from Trello</div>${it('devImp','start',I.plus,'Start import')}${it('devImp','empty',I.plus,'Empty: no boards')}${it('devImp','error',I.plus,'Error: not a Trello file')}${it('devImp','failed',I.plus,'Error: import stopped')}
 <div class="dlbl">System pages</div>${[['404','Page not found'],['error','Something went wrong'],['maintenance','Down for maintenance'],['invite-expired','Invite expired'],['invite-used','Invite already used'],['session','Session expired'],['setup','First run: create owner'],['privacy','Privacy'],['terms','Terms']].map(([v,l])=>it('devGo2',v,I.list,l)).join('')}${it('devVerify','',I.list,S.prefs.unverified?'Hide “verify your email” banner':'Show “verify your email” banner')}
 <div class="dlbl">Messages</div>${it('devGo2','emails',I.chat,`Emails (${EMAILS.length})`)}${it('devGo2','slack',I.chat,'Slack DMs')}`;
 h=h.replace('<div class="dlbl">Go to</div>',host+'<div class="dlbl">Go to</div>');
 return h.replace(/<div class="dlbl">Chat states/, extra+'<div class="dlbl">Chat states')};
/* test hook for the prototype's own scripts (not part of the product) */
window.__kb=f=>f({ui,act,S,render:()=>render(),renderDev:()=>renderDev()});

/* ---------- dev panel: build 5 demos and proposals ---------- */
const _devTools5=devTools;
devTools=function(){const h=_devTools5();if(!curWs())return h;const it=(a,v,l)=>`<button class="it" data-a="${a}" data-v="${v}">${I.list} ${l}</button>`;
 const x=`<div class="dlbl">Build 5 · demos</div>${it('dev5','takeIdle','Decision picked up · session went idle')}${it('dev5','takeEnded','Decision picked up · session ended')}${it('dev5','chatSwitch','Chat · reply from another session')}${it('dev5','slow','Chat · slow reply (50 s)')}${it('dev5','agentClose','Agent closes its own question')}${it('dev5','moveCard','Move a card to another board')}${it('dev5','lastMember','Private board · remove last member')}${it('dev5','answered','“N answered” stays open on live update')}${it('devGo2','offline','Offline page (installed app)')}`;
 return h.replace('<div class="dlbl">Chat states',x+'<div class="dlbl">Chat states')};
act.dev5=function(v){ui.devOpen=false;const cc=agent('cc');
 if(v==='takeIdle'||v==='takeEnded'){const d=dec('d1')||W.decisions.find(x=>x.from.type==='agent'&&x.status==='open');if(!d||!cc){toast('No agent question to use');return}
  const asker=findSess(cc,'s4');d.origin={repo:asker.repo,branch:asker.branch,sess:asker.id};d.handled=null;d.thread=d.thread.filter(m=>!m.sys);
  if(v==='takeIdle'){asker.sim=undefined;asker.lastSeen=Date.now()-12*60000}else{asker.lastSeen=Date.now()-2*H}
  takeOver(d,findSess(cc,'s1'),v==='takeEnded'?'ended':'idle');commit();location.hash='dec-'+d.id;return}
 if(v==='chatSwitch'){if(!cc)return;const L=W.dms.cc=W.dms.cc||[];W.dmSess=W.dmSess||{};const s=findSess(cc,'s2');s.sim='live';s.lastSeen=Date.now();
  W.dmSess.cc='s1';L.push({by:U(S.me),text:'Is the welcome copy ready for review?',board:'onb',to:'s2',at:Date.now()-4000});L.push({sys:true,by:A('cc'),text:`Now replying from ${sessWhere(s)}`,at:Date.now()-1000});L.push({by:A('cc'),text:'Yes. The new welcome copy is on ONB-21, ready for review.',at:Date.now(),sess:'s2'});W.dmSess.cc='s2';cc.readAt=Date.now();ui.chatTo=ui.chatTo||{};ui.chatTo.cc='s2';
  ui.dm='cc';ui.dmOpen=true;ui.chatOpen=true;ui.forceBottom=true;commit();return}
 if(v==='slow'){act.devChat('slow');return}
 if(v==='agentClose'){const d=W.decisions.find(x=>x.from.type==='agent'&&x.from.id==='cc'&&x.status==='open')||W.decisions.find(x=>x.from.type==='agent'&&x.status==='open');if(!d)return;
  d.status='resolved';d.answer={by:d.from.id,note:'Found the answer in the API docs, so I went ahead.',at:Date.now()};commit();location.hash='dec-'+d.id;toast('Shown as an agent closing its own question');return}
 if(v==='moveCard'){const c=W.cards.find(x=>x.board==='pay'&&!x.archived);if(!c)return;ui.board='pay';location.hash='card-'+c.id;setTimeout(()=>{ui.pop='cm-moveb';render()},80);return}
 if(v==='lastMember'){const b=board('sec');if(!b)return;b.visibility='private';b.members=[S.me];ui.board=b.id;location.hash='board-'+b.id;setTimeout(()=>{ui.modal='share';ui.shareErr=null;render();toast('Click Leave: you’re the only member')},80);return}
 if(v==='answered'){const c=W.cards.find(x=>x.id==='PAY-142')||W.cards[0];S.prefs.decDone=S.prefs.decDone||{};S.prefs.decDone[c.id]=true;save();location.hash='card-'+c.id;
  setTimeout(()=>{commit();setTimeout(()=>{commit();toast('Two live updates arrived. The answered list stayed open.')},900)},500);return}};

/* ---------- dev panel: build 6 demos ---------- */
const _devTools6=devTools;
devTools=function(){const h=_devTools6();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev6" data-v="${v}">${I.list} ${l}</button>`;
 const x=`<div class="dlbl">Build 6 · designs</div>${[
 ['online','Agent idle > 2 min → not Online'],['sessEmpty','Agent with no sessions'],['cardAgents','Card › Agents picker'],['connected','Agent sign-in · Connected'],['rotate','Rotate token · show once'],['agMine','Agents › Mine, empty'],['agPic','Agent picture · crop'],
 ['takeLive','Takeover · asker still running'],['takeChain','Takeover · second takeover'],['cardAnswered','Card › answered decisions'],['bellEmpty','Bell · empty'],['decEmpty','Decisions · empty views'],
 ['chatCard','Chat next to an open card'],['chatFile','Chat file with no board'],['newConvo','Chat · brand-new conversation'],['bwork','Session pill popover'],
 ['unsub','Unsubscribe page'],['unsubBad','Unsubscribe · link expired'],['noSlack','Notifications · no Slack app'],['slackDone','Slack connected message'],
 ['impDone','Import · already imported'],['impNoEmail','Import · member without email'],['impPage','Import page (/import)'],['impPageMember','Import page as a member'],['impRecent','Workspace › recent imports'],['impBell','Bell · import finished'],['impAvatar','Imported comment author'],
 ['filter','Board filter'],['sidebar','Hide sidebar ( [ )'],['tips','Settings · Show tips again'],['repo','Linked repository'],['layout','Settings · Layout'],['themes','Themes'],
 ['audit','Audit log'],['calls','Agent calls chart'],['rate','Too many requests (429)'],
 ['delList','Delete list'],['moveCard','Move to another board'],['cmtFiles','Comment with files'],['upload','Upload in progress'],['upFail','Upload failed'],['badges','Card badges'],['atPick','@ picker with agents'],['myInv','Invites you sent (member)'],
 ['hooks','Webhooks'],['hookOff','Webhook turned off'],['hookNew','Webhook secret shown once'],['links','Pasted Kumiban links'],['notifRows','Notifications · new rows']].map(([v,l])=>it(v,l)).join('')}`;
 return h.replace('<div class="dlbl">Build 5 · demos',x+'<div class="dlbl">Build 5 · demos')};
act.dev6=function(v){ui.devOpen=false;ui.pop=null;const go=h=>{location.hash=h};const later6=(f,ms=120)=>setTimeout(f,ms);const cc=agent('cc');
 const openSet=(s)=>{ui.modal='settings';ui.set=s;ui.editAgent=null;ui.conn=null;render()};
 switch(v){
 case'online':{const a=agent('dx');a.offline=false;a.lastSeen=Date.now()-14*60e3;ui.dm='dx';ui.dmOpen=true;ui.chatOpen=true;commit();toast('Design review last called 14 min ago, so it isn’t Online');break}
 case'sessEmpty':openSet('agents');ui.editAgent='dx';render();later6(()=>document.querySelector('.callsbox, .calls')?.scrollIntoView({block:'center'}));break;
 case'cardAgents':go('card-PAY-142');later6(()=>{ui.pop='cm-agents';render()});break;
 case'connected':ui.authz={state:'done',name:'Claude Code · Ana',wsName:'Northwind Labs',nb:4,bn:['Payments v2','Onboarding revamp','Q1 security audit','Mobile app 3.0']};go('authorize');break;
 case'rotate':openSet('agents');later6(()=>{const t=token();ui.tokOnce={id:'qa',t,old4:agent('qa').token4,copied:false};agent('qa').token4=t.slice(-4);render()});break;
 case'agMine':ui.adir='mine';const keep=W.agents.map(a=>[a,a.owner]);W.agents.forEach(a=>{if(a.owner===S.me)a.owner='marek'});go('agents');later6(()=>{render();keep.forEach(([a,o])=>a.owner=o)},150);break;
 case'agPic':{openSet('agents');const cv=document.createElement('canvas');cv.width=320;cv.height=220;const x=cv.getContext('2d'),g=x.createLinearGradient(0,0,320,220);g.addColorStop(0,'#E5484D');g.addColorStop(1,'#3343B8');x.fillStyle=g;x.fillRect(0,0,320,220);x.fillStyle='#fff';x.font='bold 64px sans-serif';x.fillText('QA',110,135);cv.toBlob(b=>{ui.crop={id:'qa',url:URL.createObjectURL(b),w:320,h:220,z:1.2,x:0,y:0};render()});break}
 case'takeLive':case'takeChain':{const d=dec('d1');const a4=findSess(cc,'s4'),s1=findSess(cc,'s1'),s2=findSess(cc,'s2');d.origin={repo:a4.repo,branch:a4.branch,sess:'s4'};d.handled=null;d.thread=d.thread.filter(m=>!m.sys);
  if(v==='takeLive'){a4.sim='live';takeOver(d,s1,'live')}else{a4.sim=undefined;a4.lastSeen=Date.now()-2*H;takeOver(d,s1,'ended');s1.sim=undefined;s1.lastSeen=Date.now()-15*60e3;s2.sim='live';takeOver(d,s2,'idle')}
  commit();go('dec-d1');later6(()=>document.querySelector('.evsys:last-of-type')?.scrollIntoView({block:'center'}),300);break}
 case'cardAnswered':S.prefs.decDone=S.prefs.decDone||{};S.prefs.decDone['PAY-142']=true;save();go('card-PAY-142');later6(()=>document.querySelector('.decdone')?.scrollIntoView({block:'center'}),300);break;
 case'bellEmpty':{ui._nf=W.notifs;W.notifs=[];render();ui.pop='notif';render();setTimeout(()=>{W.notifs=ui._nf;delete ui._nf},60);ui.nfTab='all';break}
 case'decEmpty':go('decisions');later6(()=>act.dtab('archived'));break;
 case'chatCard':go('card-PAY-142');later6(()=>{ui.chatOpen=true;ui.dm='cc';ui.dmOpen=true;render()});break;
 case'chatFile':ui.dm='sp';ui.dmOpen=true;ui.chatOpen=true;ui.dmRefs=[];ui.chatTo={};ui.dmFiles=[{name:'refund-rules.pdf',size:240e3,kind:'pdf'}];if(ui.modal==='card'){ui.modal=null;ui.card=null}go('home');later6(()=>{render()});break;
 case'newConvo':W.dms.qa=[];ui.dm='qa';ui.dmOpen=true;ui.chatOpen=true;render();break;
 case'bwork':go('board-pay');later6(()=>{ui.pop='bwork';render()});break;
 case'unsub':ui.unsub={type:'mention',state:'done'};go('unsubscribe');break;
 case'unsubBad':ui.unsub={type:'mention',state:'bad'};go('unsubscribe');break;
 case'noSlack':S.prefs.noSlackApp=true;save();openSet('account');later6(()=>{document.querySelector('.npbox')?.scrollIntoView({block:'start'});toast('Showing the server without a Slack app. Run the demo again to switch back.');setTimeout(()=>{S.prefs.noSlackApp=false;save()},400)});break;
 case'slackDone':{const np=notifPrefs();np.slack=false;save();openSet('account');later6(()=>{document.querySelector('.npbox')?.scrollIntoView({block:'start'});act.npSlack()});break}
 case'impDone':ui.imp={step:'boards',src:'trello',sel:['t1']};ui.modal='import';render();break;
 case'impNoEmail':{const tb=TRELLO[0];if(!tb.members.includes('Jonas Weber'))tb.members.push('Jonas Weber');ui.imp={step:'boards',src:'trello',sel:TRELLO.map(b=>b.id),copy:['t1']};ui.imp.step='members';const n=impMembers().find(x=>!TMEM[x]);if(n){ui.imp.match={};ui.imp.match[n]='ask'}ui.modal='import';render();break}
 case'impPage':go('import');break;
 case'impPageMember':{const m=me(),r=m.role;m.role='Member';ui.modal=null;go('import');later6(()=>{ui.modal=null;render();m.role=r},150);break}
 case'impRecent':{const w=curWs();w.imports=[{boards:['Payments v2'],cards:88,at:Date.now()-50*60e3,by:'ana',status:'stopped',note:'stopped at 1 of 3 boards'},{boards:['Marketing site','Hiring'],cards:126,at:Date.now()-2*D,by:'marek',status:'done'},...(w.imports||[]).filter(x=>x.status)];openSet('workspace');later6(()=>document.querySelector('.imrecent-l')?.scrollIntoView({block:'center'}));break}
 case'impBell':W.notifs.unshift({text:'Your Trello import is done: 3 boards and 214 cards are ready.',at:Date.now(),read:false,type:'import',to:S.me,go:'settings:workspace'});commit();ui.pop='notif';render();break;
 case'impAvatar':{const c=card('PAY-142');c.comments.push({by:{type:'trello',name:'Jonas Weber'},text:'Moved from Trello: retries were 5 min fixed before.',at:Date.now()-60*D,trello:true});commit();go('card-PAY-142');later6(()=>document.querySelector('.ev .tav')?.scrollIntoView({block:'center'}),250);break}
 case'filter':go('board-pay');later6(()=>{ui.pop='filter';render()});break;
 case'sidebar':S.prefs.side=false;save();render();toast('Sidebar hidden. Press [ or the ☰ button to bring it back.');break;
 case'tips':openSet('account');later6(()=>document.querySelector('[data-a=tipsReset]')?.scrollIntoView({block:'center'}));break;
 case'repo':go('board-pay');later6(()=>act.repoOpen('pay'));break;
 case'layout':openSet('workspace');later6(()=>document.querySelector('[data-c=wsBoards]')?.scrollIntoView({block:'center'}));break;
 case'themes':openSet('account');break;
 case'audit':openSet('audit');break;
 case'calls':openSet('agents');ui.editAgent='cc';render();later6(()=>document.querySelector('.calls')?.scrollIntoView({block:'center'}));break;
 case'rate':act.rate();break;
 case'delList':go('board-pay');later6(()=>act.delCol('rev'));break;
 case'moveCard':go('card-PAY-142');later6(()=>{ui.pop='cm-moveb';render()});break;
 case'cmtFiles':go('card-PAY-142');later6(()=>{ui.cmFor='c:PAY-142';ui.cmFiles=[{name:'retry-timeline.png',size:182e3,kind:'image'},{name:'dead-letter.csv',size:12e3,kind:'csv'}];render();document.querySelector('#cmt')?.scrollIntoView({block:'center'})});break;
 case'upload':go('card-PAY-142');later6(()=>{ui.cmFor='c:PAY-142';ui.cmFiles=[];fakeUpload(ui.cmFiles,render);render();document.querySelector('#cmt')?.scrollIntoView({block:'center'})});break;
 case'upFail':go('card-PAY-142');later6(()=>{ui.cmFor='c:PAY-142';ui.cmFiles=[{name:'checkout-flow-v3.fig',size:8.4e6,pct:62,failed:true}];render();document.querySelector('#cmt')?.scrollIntoView({block:'center'})});break;
 case'badges':go('board-pay');break;
 case'atPick':go('card-PAY-142');later6(()=>{const t=$('#cmt');if(t){t.focus();t.value='@';t.dispatchEvent(new Event('input',{bubbles:true}))}},250);break;
 case'myInv':{const m=me(),r=m.role;W.users.push({id:'g9',name:'sam@contractor.example',email:'sam@contractor.example',ini:'SC',color:'#7C3AED',role:'Guest',invited:true,invitedBy:S.me,invitedAt:Date.now()-3*D});board('pay').members=[...(board('pay').members||[]),'g9'];m.role='Member';openSet('members');later6(()=>{m.role=r},50);break}
 case'hooks':openSet('webhooks');ui.hookSel=null;ui.hookNew=null;render();break;
 case'hookOff':openSet('webhooks');ui.hookSel='wh2';render();break;
 case'hookNew':openSet('webhooks');ui.hookNew={secret:'whsec_'+token().slice(0,32)};render();break;
 case'links':{const c=card('PAY-142');c.comments.push({by:U('lena'),text:'Related: https://kumiban.com/#card-PAY-137 and the open question https://kumiban.com/#dec-d3 — also https://kumiban.com/#board-zzz (private).',at:Date.now()});commit();go('card-PAY-142');later6(()=>document.querySelector('.kbchip')?.scrollIntoView({block:'center'}),250);break}
 case'notifRows':openSet('account');later6(()=>document.querySelector('.nptbl')?.scrollIntoView({block:'center'}));break;
 }};

/* ---------- dev panel: build 7 demos ---------- */
const _devTools7=devTools;
devTools=function(){const h=_devTools7();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev7" data-v="${v}">${I.list} ${l}</button>`;
 const x=`<div class="dlbl">Build 7 · designs</div>${[['cap','Spending limit · with reset time'],['capNo','Spending limit · no reset time'],['move','Move board to another workspace'],['moveNo','Move board · no other workspace'],['recent','Search · Recent'],['agents','Agents page · address'],['labels','Labels · colour set'],['undo','Undo toasts · all 7'],['data','Data and privacy'],['minMe','Account · minimal emails'],['privacy','Privacy policy'],['terms','Terms of service'],['mUntil','Maintenance · time + status'],['mNone','Maintenance · neither'],['mStatus','Maintenance · status only'],['emailMin','Email · minimal version']].map(([v,l])=>it(v,l)).join('')}`;
 return h.replace('<div class="dlbl">Build 6 · designs',x+'<div class="dlbl">Build 6 · designs')};
act.dev7=function(v){ui.devOpen=false;ui.pop=null;const go=h=>{location.hash=h};const later=(f,ms=150)=>setTimeout(f,ms);const cc=agent('cc');
 switch(v){
 case'cap':case'capNo':{cc.offline=false;cc.paused=false;cc.capped=true;if(v==='cap'){cc.capReset=Date.now()+5*H+37*60e3;cc.capNote='Daily budget of $20 used'}else{delete cc.capReset;delete cc.capNote}ui.dm='cc';ui.dmOpen=true;ui.chatOpen=true;commit();go('agents');later(()=>render());break}
 case'move':go('board-pay');later(()=>act.mvWs('pay'));break;
 case'moveNo':go('board-pay');later(()=>{const k=S.wss.filter(x=>x.id!==S.cur).map(x=>[x,x.boardsOff]);k.forEach(([x])=>x.boardsOff=true);act.mvWs('pay');k.forEach(([x,o])=>x.boardsOff=o)});break;
 case'recent':['board:pay','openCard:PAY-142','openDec:d1','dm:cc','openCard:PAY-137'].reverse().forEach(s=>{const[k,id]=s.split(':');pushRecent(k,id)});later(()=>act.cmdk?act.cmdk():document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:true,ctrlKey:true})));break;
 case'agents':go('agents');break;
 case'labels':go('board-pay');later(()=>{act.labelsModal('pay');later(()=>act.lblPick(0))});break;
 case'undo':{let i=0;const step=()=>{if(i>=UNDO_COPY.length)return;toast(UNDO_COPY[i][1],snap());i++;setTimeout(step,1600)};step();break}
 case'data':ui.modal='settings';ui.set='workspace';render();later(()=>document.getElementById('data')?.scrollIntoView({block:'start'}));break;
 case'minMe':ui.modal='settings';ui.set='account';render();later(()=>document.getElementById('minMe')?.scrollIntoView({block:'center'}));break;
 case'privacy':go('privacy');break;
 case'terms':go('terms');break;
 case'mUntil':ui.maint={until:'14:00 UTC',status:true};go('maintenance');render();break;
 case'mNone':ui.maint={};go('maintenance');render();break;
 case'mStatus':ui.maint={status:true};go('maintenance');render();break;
 case'emailMin':go('emails');break}};
{const _d=devTools;devTools=function(){return _d().replace('<div class="dlbl">Build 7 · designs</div>',`<div class="dlbl">Build 7 · designs</div><button class="it" data-a="dev7" data-v="landBill">${I.list} Landing · billing ${S.prefs.landBill?'off':'on'}</button><button class="it" data-a="dev7" data-v="landOpen">${I.list} Landing · sign-up ${S.prefs.landOpen?'by invite':'open'}</button>`)}}

/* dev panel */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev7p" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Build 6 · designs',`<div class="dlbl">Build 7 · board proposals</div>${[['pending','Pending (in chat)'],['bell','Pending · bell'],['created','Created'],['edit','Edit first (form)'],['edited','Edited, then created'],['declineForm','Decline · reason box'],['declined','Declined with a reason'],['declinedNo','Declined, no reason'],['expired','Expired'],['limit','Blocked by the Free limit'],['closed','Owner can’t create boards any more']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Build 6 · designs`)}}
act.dev7p=function(v){ui.devOpen=false;ui.pop=null;const a=W.agents.find(x=>x.owner===S.me)||W.agents[0];
 const old=props().filter(p=>p.agent===a.id);W.boards=W.boards.filter(b=>!old.some(p=>p.board===b.id));W.notifs=W.notifs.filter(n=>!/ proposes a new board: /.test(n.text));W.props=props().filter(p=>p.agent!==a.id);W.dms[a.id]=(W.dms[a.id]||[]).filter(m=>!m.prop&&!(m.sys&&/ was told: /.test(m.text)));
 const p=propNew(a,{name:'Northwind API',prefix:'API',lists:['Backlog','In progress','Review','Done'],repo:'northwind/api',reason:'No board is linked to northwind/api yet. I’d like one to track the rate-limit work.',at:Date.now()-20*60e3});
 ui.propDecline=null;
 if(v==='created')propApply(p);
 else if(v==='edited')propApply(p,{name:'Public API',prefix:'PAPI',lists:['To do','Doing','Done'],repo:'northwind/api',edited:true});
 else if(v==='declined'||v==='declinedNo'){p.status='declined';p.note=v==='declined'?'Use the Payments v2 board for this.':null;p.decidedAt=Date.now();propTell(p,`${a.name} was told: declined${p.note?' with your reason':''}`)}
 else if(v==='expired'){p.at=Date.now()-8*864e5;W.dms[a.id].find(m=>m.prop===p.id).at=p.at;p.status='expired';p.decidedAt=p.at+PROP_DAYS*864e5;propTell(p,`${a.name} was told: the proposal expired`)}
 else if(v==='closed'){p.status='closed';p.decidedAt=Date.now();propTell(p,`${a.name} was told: the proposal closed`)}
 else if(v==='limit')p.limit=true;
 else if(v==='declineForm')ui.propDecline=p.id;
 commit();
 if(v==='bell'){ui.pop='notif';ui.nfTab='all';render();return}
 ui.dm=a.id;ui.dmOpen=true;ui.chatOpen=true;render();
 setTimeout(()=>{if(v==='edit')act.propEdit(p.id);document.querySelector('.prop')?.scrollIntoView({block:'center'})},150)};

/* dev panel */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev31" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Build 7 · board proposals',`<div class="dlbl">Build 7 · loading</div>${[['slowNet',`Simulate a slow network: ${S.prefs.slowNet?'on':'off'}`],['board','Skeleton · board'],['home','Skeleton · Home'],['decisions','Skeleton · Decisions'],['chat','Skeleton · chat'],['card','Skeleton · card'],['agents','Skeleton · Agents'],['settings','Skeleton · settings'],['slow','Still loading…'],['err','Couldn’t load (error)'],['busy','Busy button'],['older','Loading older messages']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Build 7 · board proposals`)}}
act.dev31=function(v){ui.devOpen=false;ui.pop=null;ui.skel=null;const go=h=>{location.hash=h};const hold=(k,o={})=>setTimeout(()=>{ui.skel={kind:k,...o};render()},200);
 switch(v){
 case'slowNet':S.prefs.slowNet=!S.prefs.slowNet;save();renderDev&&renderDev();toast(S.prefs.slowNet?'Slow network on: every page and card takes a moment to load':'Slow network off');break;
 case'board':go('board-pay');hold('board');break;
 case'home':go('home');hold('home');break;
 case'decisions':go('decisions');hold('decisions');break;
 case'agents':go('agents');hold('agents');break;
 case'chat':ui.dm='cc';ui.dmOpen=true;ui.chatOpen=true;render();hold('chat');break;
 case'card':go('card-PAY-142');hold('card');break;
 case'settings':ui.modal='settings';ui.set='account';render();hold('settings');break;
 case'slow':go('board-pay');hold('board',{slow:true});break;
 case'err':go('board-pay');hold('board',{err:true});break;
 case'busy':go('board-pay');setTimeout(()=>{act.boardModal();setTimeout(()=>{const b=document.querySelector('form[data-f=saveBoard] .btn.pri');if(b){b.setAttribute('aria-busy','true');b.setAttribute('aria-disabled','true')}},120)},150);break;
 case'older':ui.dm='cc';ui.dmOpen=true;ui.chatOpen=true;render();setTimeout(()=>{const m=document.getElementById('dmmsgs');if(m){m.insertAdjacentHTML('afterbegin','<div class="inlineload" role="status" style="justify-content:center"><i aria-hidden="true"></i>Loading older messages…</div>');m.scrollTop=0}},200);break}};
// leaving a page or closing a dialog drops its skeleton
{const f=act.close;if(f)act.close=function(){ui.skel=null;return f.apply(this,arguments)}}
window.addEventListener('hashchange',()=>{if(ui.skel&&!SLOW())ui.skel=null});

/* ---------- dev panel ---------- */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev8" data-v="${v}">${I.list} ${l}</button>`;
 const L=[['flow','Agent workflow'],['newBoard','New board · templates and lists'],['repo','Linked repository picker'],['listMenu','List menu · move left / right'],['people','Card · People, sessions, agent comments'],['face','Board · people on card faces'],['perm','Manage agent page · Edit lists and labels'],['signin','Agent sign-in · permission'],['cancel','Agent sign-in · cancelled'],['agents','Agents page · sessions'],['sessChat','Session chat (working)'],['sessEnded','Session chat · ended'],['main','Main chat · picked up, memory proposal'],['unpicked','Chat · nobody picked it up'],['hand','Hand to another agent'],['dec','Decision · D-12, picked up, chart'],['decUnpicked','Decision · unpicked alert'],['memory','Memory page'],['memBoard','Board › Agent memory'],['how','How agents work here'],['bellEmpty','Bell · empty'],['account','Account · Save buttons'],['members','Members · invite by email'],['listen','Session · not listening hint']];
 return h.replace('<div class="dlbl">Build 7 · loading',`<div class="dlbl">Build 8 · designs</div>${L.map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Build 7 · loading`)}}
act.dev8=function(v){ui.devOpen=false;ui.pop=null;ui.modal=null;ui.p10m=null;ui.repo=null;ui.rpOpen=null;const go=h=>{location.hash=h};const later=(f,ms=150)=>setTimeout(f,ms);
 switch(v){
 case'flow':go('board-pay');later(()=>act.flowOpen('pay'));break;
 case'newBoard':go('home');later(()=>{act.boardModal();later(()=>act.nbTpl('code'),60)});break;
 case'repo':go('board-pay');later(()=>{act.repoOpen('pay');later(()=>{ui.rpOpen='repoSel';render()},60)});break;
 case'listMenu':go('board-pay');later(()=>{const b=board('pay');ui.pop='cm:'+b.cols[1].id;render()});break;
 case'people':go('card-PAY-142');later(()=>{ui.pop='cm-people';render()},300);break;
 case'face':go('board-pay');break;
 case'perm':act.manageAgent('qa');later(()=>document.querySelector('.perms')?.scrollIntoView({block:'center'}),200);break;
 case'signin':act.devAz?act.devAz('new'):go('authorize?client=Claude%20Code');later(()=>{const d=document.querySelector('details.azmore');if(d)d.open=true},300);break;
 case'cancel':go('authorize?client=Claude%20Code');later(()=>{ui.authz={state:'cancel'};render()},250);break;
 case'agents':ui.view='agents';ui.sessOpen={cc:true,qa:true};go('agents');render();break;
 case'sessChat':act.sessChat('cc:s1');break;
 case'sessEnded':act.sessChat('cc:s4');break;
 case'main':(ui.dmSess||{}).cc=null;ui.dm='cc';ui.dmOpen=true;ui.chatOpen=true;render();later(()=>{const m=$('#dmmsgs');if(m)m.scrollTop=m.scrollHeight},100);break;
 case'unpicked':ui.dm='dx';ui.dmOpen=true;ui.chatOpen=true;render();later(()=>{const m=$('#dmmsgs');if(m)m.scrollTop=m.scrollHeight},100);break;
 case'hand':ui.dm='dx';ui.dmOpen=true;ui.chatOpen=true;render();later(()=>act.handOpen('chat:dx'));break;
 case'dec':go('dec-d1');later(()=>document.querySelector('.vchart')?.scrollIntoView({block:'center'}),300);break;
 case'decUnpicked':{const d=W.decisions.find(x=>x.status==='resolved'&&x.from.type==='agent');if(d){d.unpicked=true;commit();go('dec-'+d.id)}break}
 case'memory':ui.memF='all';ui.view='memory';render();break;
 case'memBoard':go('board-pay');later(()=>act.memBoard('pay'));break;
 case'how':ui.view='agents';go('agents');later(()=>act.howAgents());break;
 case'bellEmpty':{ui.b8notifs=W.notifs;W.notifs=[];ui.pop='notif';render();later(()=>{W.notifs=ui.b8notifs},50);break}
 case'account':ui.modal='settings';ui.set='account';render();break;
 case'members':ui.modal='settings';ui.set='members';render();later(()=>document.querySelector('form[data-f=invite]')?.scrollIntoView({block:'center'}),100);break;
 case'listen':{const s=findSess(agent('cc'),'s2');if(s)s.st='idle';act.sessChat('cc:s2');break}}};

/* ---------- dev panel ---------- */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev9" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Build 8 · designs',`<div class="dlbl">Build 9 · designs</div>${[['dec','Decisions · rows, product, divider'],['decMed','Decisions · medium window'],['decOne','Decisions · filtered to one board'],['chat','Chat · avatar and long system note'],['account','Account · two forms'],['agents','Agents page · ended folded'],['manage','Manage › Sessions'],['how','How agents work here · playbook'],['memory','Memory · proposals waiting'],['memNo','Memory proposal · member can’t add'],['slug','Workspace · short name'],['slugTaken','Short name · taken'],['newWs','New workspace · short name'],['privacy','Privacy · draft'],['terms','Terms · draft']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Build 8 · designs`)}}
act.dev9=function(v){ui.devOpen=false;ui.pop=null;ui.modal=null;ui.p10m=null;ui.repo=null;const go=h=>{location.hash=h};const later=(f,ms=150)=>setTimeout(f,ms);
 switch(v){
 case'dec':ui.dboard='';go('dec-d1');break;
 case'decMed':ui.dboard='';delete S.prefs.dlw;go('dec-d1');break;
 case'decOne':ui.dboard='pay';go('dec-d1');render();break;
 case'chat':{const L=W.dms.cc=W.dms.cc||[];if(!L.some(m=>m.b9))L.push({b9:1,sys:true,by:A('cc'),text:'Claude Code · Marek was told: Northwind is ready. It carries on there and adds its first cards in a moment.',at:Date.now()-60e3});ui.dmSess=ui.dmSess||{};ui.dmSess.cc=null;ui.dm='cc';ui.dmOpen=true;ui.chatOpen=true;commit();later(()=>{const m=$('#dmmsgs');if(m)m.scrollTop=m.scrollHeight},100);break}
 case'account':ui.modal='settings';ui.set='account';render();break;
 case'agents':ui.view='agents';ui.sessOpen={cc:true};go('agents');render();break;
 case'manage':act.manageAgent('cc');later(()=>document.querySelector('.sessbox9')?.scrollIntoView({block:'center'}),200);break;
 case'how':ui.view='agents';go('agents');later(()=>act.howAgents());break;
 case'memory':ui.memF='all';ui.view='memory';render();break;
 case'memNo':{const u=me();const was=u.role;u.role='Member';const L=W.dms.cc;const m=L.find(x=>x.kind==='mem');if(m)m.mem.status='pending';ui.dmSess=ui.dmSess||{};ui.dmSess.cc=null;ui.dm='cc';ui.dmOpen=true;ui.chatOpen=true;render();later(()=>{document.querySelector('.memprop')?.scrollIntoView({block:'center'});later(()=>{u.role=was},400)},100);break}
 case'slug':ui.slug={};ui.modal='settings';ui.set='workspace';render();later(()=>document.getElementById('slugWs')?.scrollIntoView({block:'center'}),100);break;
 case'slugTaken':ui.slug={ws:'acme'};ui.modal='settings';ui.set='workspace';render();later(()=>document.getElementById('slugWs')?.scrollIntoView({block:'center'}),100);break;
 case'newWs':ui.slug={};act.wsModal();later(()=>{const n=document.querySelector('input[name=wname]');if(n){n.value='Acme Design';n.dispatchEvent(new Event('input',{bubbles:true}))}},200);break;
 case'privacy':go('privacy');break;
 case'terms':go('terms');break}};

/* ---------- Build 10 demos ---------- */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev10" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Build 9 · designs',`<div class="dlbl">Build 10 · designs</div>${[
  ['agents','Agents · listening, N starting, sign-in ended'],['owner',`Manage agent · as its owner: ${ui.asAgentOwner?'on':'off'}`],['listenOff','Listen for messages · Off'],['listenAsk','Listen for messages · Ask my user first'],
  ['chatStart','Chat · not listening yet'],['chatOff','Chat · listening off'],['reconnect','Sign-in ended · Reconnect (owner)'],
  ['cbNone','Callback URL · not set'],['cbOn','Callback URL · on'],['cbSecret','Callback URL · secret shown once'],['cbOff','Callback URL · off'],['cbFail','Callback URL · last delivery failed'],['cbTestBad','Callback URL · test failed'],
  ['release','Card · Release'],['released','Card · after Release'],['flowBad','Agent workflow · needs fixing'],['flowMenu','Board menu · Needs fixing'],
  ['home','Home · Cards that need you'],['homeNone','Home · no cards of yours'],['recent','Home · Recently opened'],
  ['memory','Memory · Lesson and Feedback'],['memSkel','Memory · loading'],['memErr','Memory · couldn’t load'],
  ['gh','Settings › GitHub · connected'],['ghNo','GitHub · not connected'],['ghRefused','GitHub · refused'],['ghServer','GitHub · not set up on this server'],['ghEmpty','GitHub · no repositories'],['repo','Repository picker · from GitHub'],
  ['link','Copy link · short address']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Build 9 · designs`)}}
act.dev10=function(v){ui.devOpen=false;ui.pop=null;ui.modal=null;ui.p10m=null;ui.repo=null;ui.skel=null;ui.cbTest=null;ui.cbSecret=null;ui.ghServer=true;ui.ghRefused=false;
 const go=h=>{location.hash=h},later=(f,ms=150)=>setTimeout(f,ms),cc=agent('cc'),sp=agent('sp'),pay=board('pay');
 const manage=id=>later(()=>{act.manageAgent(id)});const sett=t=>later(()=>{ui.modal='settings';ui.set=t;render()});
 const resetCb=()=>{if(sp)sp.callback={url:'https://ci.northwind.example/hooks/kumiban',on:true,last:{at:Date.now()-20*M,code:200}}};
 switch(v){
 case'agents':go('agents');later(()=>{ui.sessOpen={cc:true};render()});break;
 case'owner':ui.asAgentOwner=!ui.asAgentOwner;manage('cc');break;
 case'listenOff':if(cc)cc.listen={mode:'off',every:5};ui.asAgentOwner=true;save();manage('cc');break;
 case'listenAsk':if(cc)cc.listen={mode:'ask',every:5};ui.asAgentOwner=true;save();manage('cc');break;
 case'chatStart':case'chatOff':if(cc){cc.listen={mode:v==='chatOff'?'off':'automatic',every:5};save()}go('home');later(()=>act.sessChat('cc:s2'));break;
 case'reconnect':{const dx=agent('dx');if(dx){dx.signinEnded=Date.now()-2*H}ui.asAgentOwner=true;go('agents');later(()=>render());break}
 case'cbNone':if(sp)delete sp.callback;save();manage('sp');break;
 case'cbOn':resetCb();save();manage('sp');break;
 case'cbSecret':resetCb();ui.cbSecret={a:'sp',v:'whsec_'+token().slice(-24)};save();manage('sp');break;
 case'cbOff':resetCb();sp.callback.on=false;save();manage('sp');break;
 case'cbFail':resetCb();sp.callback.fail={at:Date.now()-5*M,why:'502 from ci.northwind.example'};save();manage('sp');break;
 case'cbTestBad':resetCb();sp.callback.fail={at:Date.now()-5*M,why:'502 from ci.northwind.example'};ui.cbTest={a:'sp',ok:false,why:'couldn’t connect (no answer after 10 s)'};save();manage('sp');break;
 case'release':go('card-PAY-142');break;
 case'released':{const s=cc&&findSess(cc,'s1');if(s)releaseCard('PAY-142',cc,s);save();go('card-PAY-142');break}
 case'flowBad':go('board-pay');later(()=>{act.flowOpen('pay');const m=ui.p10m;m.w.on=true;m.w.review=pay.cols[pay.cols.length-2].id;m.w.people_only=pay.cols[1].id;render()});break;
 case'flowMenu':pay.workflow={on:true,working:pay.cols[1].id,review:pay.cols[pay.cols.length-2].id,people_only:pay.cols[1].id};save();go('board-pay');later(()=>{ui.pop='bm';render()});break;
 case'home':go('home');later(()=>{$('.nybox')?.scrollIntoView({block:'center'})});break;
 case'homeNone':W.cards.filter(c=>c.owner===S.me).forEach(c=>{c.owner=(W.users.find(u=>u.id!==S.me)||me()).id});save();go('home');later(()=>{render();$('.nybox')?.scrollIntoView({block:'center'})});break;
 case'recent':W.boards.push({id:'b10x',name:'Pricing page',prefix:'PRC',color:'#0E7490',cols:[{id:'c1',name:'To do'},{id:'c2',name:'Done'}],labels:DEF_LABELS(),visibility:'workspace',members:[],star:false});S.prefs.recentB=S.prefs.recentB||{};S.prefs.recentB[S.cur]=['pay','sec','mob'];save();go('home');later(()=>render());break;
 case'memory':go('agents');later(()=>{act.go8('memory')});break;
 case'memSkel':case'memErr':go('agents');later(()=>{act.go8('memory');setTimeout(()=>{ui.skel={kind:'memory',err:v==='memErr'};render()},120)});break;
 case'gh':W.github={connected:true,org:'northwind',repos:['northwind/payments','northwind/web','northwind/mobile'],by:S.me,at:Date.now()-2*D};save();sett('github');break;
 case'ghNo':W.github={connected:false};save();sett('github');break;
 case'ghRefused':W.github={connected:false};ui.ghRefused=true;save();sett('github');break;
 case'ghServer':W.github={connected:false};ui.ghServer=false;save();sett('github');break;
 case'ghEmpty':W.github={connected:true,org:'northwind',repos:[],by:S.me,at:Date.now()-2*D};save();sett('github');break;
 case'repo':W.github={connected:true,org:'northwind',repos:['northwind/payments','northwind/web','northwind/mobile','northwind/design-tokens','northwind/infra'],by:S.me,at:Date.now()-2*D};save();go('board-pay');later(()=>{ui.repo='pay';ui.repoDraft='';ui.rpOpen='repoSel';render();$('#repoSel')?.focus()});break;
 case'link':go('board-pay');later(()=>act.qeLink('PAY-142'));break;
 }
 renderDev&&renderDev();if(["owner","listenOff","listenAsk","cbNone","cbOn","cbSecret","cbOff","cbFail","cbTestBad"].includes(v))render()};

/* ---------- Build 11 demos ---------- */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev11" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Build 10 · designs',`<div class="dlbl">Build 11 · catch-up</div>${[
  ['switch','B · Switch board'],['archBoards','Home · Archived boards'],['guestSide','Sidebar · guest with no boards'],['tileNone','Home · board with no activity yet'],['search','Search · People, Board · Private'],['decFirst','Decisions-first · search field'],
  ['bmenu','Board menu · Archive board'],['lmenu','List menu · sorts, Archive list'],['archList','Archived items · Lists'],['bgPhoto','Background · Change photo, max 5 MB'],['newBoard','New board · Code review flow, Colour'],['editBoard','Edit board · prefix hint'],['labelsNone','Labels · none yet'],['shareInv','Share · pending invite (admin)'],['shareFail','Share · couldn’t load'],['repoFail','Repository picker · couldn’t load'],
  ['cmtEdit','Card · edit your comment'],['agentRows','Card · agent activity rows'],['pplNone','Card · People, nobody matches'],['actKeep','Activity · retention line'],
  ['decSearch','Decisions · search, Clear search'],['decHand','Decisions · Hand to another agent'],['decWd','Decisions · Withdrawn'],['decLinks','Decisions · Links, no options'],['sessUnpk','Chat · unpicked in a session chat'],['sessHand','Hand to another session (same agent)'],
  ['manage','Manage agent · Working on, Connection, Calls, Cards'],['scope','Manage agent · several boards'],['cbServer','Callback URL · not set up on this server'],['push','Agents · session woken by push'],['idleFace','Card face · Idle badge'],['idleCard','Card · hold shows Idle'],['idleManage','Manage agent · Idle on, Listening'],['wizard','Connect · its own dialog, Push step'],['tools','Connect · every tool'],['rest','Custom (REST API) snippet'],['propOwner','Memory proposal · owner can only decline'],['memEmpty','Memory · empty'],['memDel','Memory · delete an entry'],['memErr','Memory · title required'],['mailOff','Email · callback URL turned off'],
  ['verify','Check your email · countdown'],['verified','Email verified'],['badlink','This link doesn’t work'],['invWrong','Invite · signed in as someone else'],['invSigned','Invite · already signed in (admin)'],['invAcct','Invite · already have an account'],['connNone','Nothing to connect'],['tz','Account · Time zone'],['unverified','Notifications · verify first'],['legal','Privacy policy · filled in'],['setup','Setup · workspace name hint'],['guestInv','Members · invite a guest to a board'],['hooks','Webhooks · events'],['audit','Audit log · IP only']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Build 10 · designs`)}}
act.dev11=function(v){ui.devOpen=false;ui.pop=null;ui.popSub=null;ui.modal=null;ui.p10m=null;ui.skel=null;ui.repo=null;ui.shareFail=false;ui.repoFail=false;ui.cbOffServer=false;ui.asAgentOwner=false;ui.dq='';ui.invRole=null;ui.editCmt=null;
 const go=h=>{location.hash=h},later=(f,ms=180)=>setTimeout(f,ms),pay=board('pay'),sett=t=>later(()=>{ui.modal='settings';ui.set=t;render()});
 const firstAgDec=()=>W.decisions.find(d=>d.from&&d.from.type==='agent'&&d.status==='open');
 switch(v){
 case'switch':go('home');later(()=>{ui.swq='';ui.swSel=0;ui.modal='switch';render();$('#swq')?.focus()});break;
 case'archBoards':{const b=board('mob');if(b)b.archived=true;save();go('home');later(()=>act.archBoards());break}
 case'guestSide':{const g=W.users.find(u=>u.role==='Guest');if(g){W.boards.forEach(b=>{b.members=(b.members||[]).filter(x=>x!==g.id)});save();act.asUser(g.id)}go('home');later(()=>render());break}
 case'tileNone':W.boards.push({id:'b11t',name:'Pricing page',prefix:'PRC',color:'#0E7490',cols:[{id:'c1',name:'To do'},{id:'c2',name:'Done'}],labels:DEF_LABELS(),visibility:'workspace',members:[],star:false});W.cards.push({id:'PRC-1',board:'b11t',col:'c1',title:'Draft the pricing table',labels:[],owner:S.me,agents:[],checklists:[],comments:[],files:[],log:[]});save();go('home');later(()=>{render();$('.bgrid:last-of-type')?.scrollIntoView({block:'center'})});break;
 case'search':go('home');later(()=>{openCmdk();cmdk.q='a';const i=$('#cmdHost .cmin');if(i){i.value='a';cmdkList()}});break;
 case'decFirst':curWs().boardsOff=true;save();go('decisions');later(()=>render());break;
 case'bmenu':go('board-pay');later(()=>{ui.pop='bm';render()});break;
 case'lmenu':go('board-pay');later(()=>{ui.pop='cm:'+pay.cols[1].id;render()});break;
 case'archList':go('board-pay');later(()=>{act.archList(pay.cols[pay.cols.length-2].id);ui.modal='archive';ui.archTab='lists';render()});break;
 case'bgPhoto':pay.bgImg='data:image/gif;base64,R0lGODlhAQABAIAAAKCwwP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';save();go('board-pay');later(()=>{ui.pop='bm';ui.popSub='bg';render()});break;
 case'newBoard':go('home');later(()=>act.boardModal());break;
 case'editBoard':go('board-pay');later(()=>{ui.editBoard='pay';ui.modal='board';render()});break;
 case'labelsNone':pay.labels=[];save();go('board-pay');later(()=>{ui.lblBoard='pay';ui.modal='labels';render()});break;
 case'shareInv':{const id=uid('u');W.users.push({id,name:'Kim Lee',ini:'KL',role:'Guest',email:'kim@client.example',invited:true});pay.members=pay.members||[];pay.members.push(id);save();go('board-pay');later(()=>{ui.modal='share';render()});break}
 case'shareFail':go('board-pay');later(()=>{ui.shareFail=true;ui.modal='share';render()});break;
 case'repoFail':go('board-pay');later(()=>{ui.repoFail=true;ui.repo='pay';ui.repoDraft='';ui.rpOpen='repoSel';ui.modal='repo';render()});break;
 case'cmtEdit':{const c=card('PAY-142');const i=c.comments.findIndex(m=>m.by&&m.by.type==='user'&&m.by.id===S.me);if(i<0)c.comments.push({by:U(S.me),text:'Let’s keep the dead-letter list for 14 days.',at:Date.now()-20*M});save();go('card-PAY-142');later(()=>{act.editCmt(String(c.comments.findIndex(m=>m.by&&m.by.type==='user'&&m.by.id===S.me)))});break}
 case'agentRows':go('card-PAY-142');later(()=>$('.stream .agev')?.scrollIntoView({block:'center'}));break;
 case'pplNone':go('card-PAY-142');later(()=>{ui.pop='cm-people';ui.pplQ='zz';render()});break;
 case'actKeep':go('board-pay');later(()=>{ui.drawer='activity';render();setTimeout(()=>{const m=$('.drawer .msgs');if(m)m.scrollTop=1e6},60)});break;
 case'decSearch':go('decisions');later(()=>{ui.dq='retry';render();$('#dq')?.focus()});break;
 case'decHand':{const d=firstAgDec();go('decisions');later(()=>{ui.dec=d.id;ui.pop='decMore';render()});break}
 case'decWd':{const d=firstAgDec();d.status='withdrawn';d.withdrawn={by:S.me,at:Date.now()};save();go('decisions');later(()=>{act.dtab('resolved');ui.dec=d.id;render()});break}
 case'decLinks':{const d=W.decisions.find(x=>x.links)||firstAgDec();d.options=[];d.to=U(S.me);save();go('decisions');later(()=>{ui.dec=d.id;render();setTimeout(()=>$('.declinks')?.scrollIntoView({block:'center'}),60)});break}
 case'sessUnpk':{const a=agent('cc');ui.dmSess=ui.dmSess||{};ui.dmSess.cc='s2';(W.dms.cc=W.dms.cc||[]).push({by:U(S.me),text:'Can you check the retry numbers?',at:Date.now()-20*M,sess:'s2'},{kind:'unpicked',by:{type:'agent',id:'cc'},at:Date.now()-5*M,sess:'s2'});save();go('home');later(()=>act.dm('cc'));break}
 case'sessHand':go('home');later(()=>{act.handOpen('sess:cc:s2')});break;
 case'manage':go('agents');later(()=>act.manageAgent('cc'));break;
 case'scope':{const a=agent('cc');a.boards=['pay','mob'].filter(id=>board(id));save();go('agents');later(()=>{act.manageAgent('cc');setTimeout(()=>$('.scopebs')?.scrollIntoView({block:'center'}),60)});break}
 case'cbServer':ui.cbOffServer=true;go('agents');later(()=>act.manageAgent('sp'));break;
 case'idleFace':case'idleCard':case'idleManage':{const a=agent('cc'),s=(a.sessions||[]).find(x=>sessCards(x).includes('PAY-142'));if(s){s.st='idle';s.lastSeen=Date.now()-20*M}a.busy=false;(a.sessions||[]).filter(x=>x!==s).forEach(x=>{if(v==='idleManage'&&sessStatus(x)!=='ended'){x.st='listening'}});save();
  if(v==='idleFace')go('board-pay');else if(v==='idleCard')go('board-pay'),later(()=>act.openCard('PAY-142'));else go('agents'),later(()=>act.manageAgent('cc'));break}
 case'push':go('agents');later(()=>{ui.sessOpen={qa:true};render()});break;
 case'wizard':go('home');later(()=>{act.connect();ui.conn.client='Claude Code';act.connUrlNext()});break;
 case'tools':go('home');later(()=>{act.connect();act.connToken&&act.connToken();setTimeout(()=>{act.connPick&&act.connPick('Claude Code');setTimeout(()=>{const d=$('.wzb details');if(d){d.open=true;d.scrollIntoView({block:'center'})}},120)},60)});break;
 case'rest':go('agents');later(()=>{act.manageAgent('sp');setTimeout(()=>{const d=$('details.box');if(d)d.open=true},60)});break;
 case'propOwner':{const a=agent('cc'),m=(W.dms.cc||[]).find(x=>x.kind==='mem'),u=W.users.find(x=>x.role==='Member');if(m){m.mem.scope='ws';m.mem.status='pending'}if(u){a.owner=u.id;save();act.asUser(u.id)}go('home');later(()=>act.dm('cc'));break}
 case'memEmpty':W.memory=[];save();go('agents');later(()=>act.go8('memory'));break;
 case'memDel':go('agents');later(()=>{act.go8('memory');setTimeout(()=>act.memDel(W.memory[0].id),60)});break;
 case'memErr':go('agents');later(()=>{act.go8('memory');setTimeout(()=>{act.memNew();act.memSave()},60)});break;
 case'mailOff':go('emails');later(()=>{act.emPick&&act.emPick('endpoint-turned-off')});break;
 case'verify':go('verify');later(()=>act.authResend());break;
 case'verified':go('verified');break;case'badlink':go('badlink');break;case'invWrong':go('invite-wrong');break;case'invSigned':go('invite-signedin');break;case'invAcct':go('invite-account');break;case'connNone':go('connect-none');break;case'setup':go('setup');break;case'legal':go('privacy');break;
 case'tz':sett('account');later(()=>act.tzGo(),300);break;
 case'unverified':S.prefs.unverified=true;save();sett('account');later(()=>$('.npbox')?.scrollIntoView({block:'start'}),300);break;
 case'guestInv':ui.invRole='Guest';sett('members');break;
 case'hooks':sett('webhooks');later(()=>{act.hookAdd&&act.hookAdd()},300);break;
 case'audit':sett('audit');break;
 }
 renderDev&&renderDev()};

/* ---------- Build 12 demos ---------- */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev12" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Build 11 · catch-up',`<div class="dlbl">Build 12</div>${[
  ['pass','Decisions · Pass on (button, dialog)'],['passBar','Decisions · Not yours? Pass it on'],['ansRow','Card activity · long answer label'],
  ['mailMore','Email · comments, And N more cards'],['mailSum','Email · summary when hours start'],['mailLimit','Email · spending limit'],['slackLimit','Slack DM · spending limit'],
  ['steps','Agent workflow · list steps'],['tools','Manage agent · tools (list_cards, no playbook)'],['guest','Members · guest starts on Pick a board'],['legal','Privacy · grey gap highlight'],
  ['split','Settings · Your account vs workspace'],['notify','Settings › Notifications · groups, new rows'],['slackOff','Settings › Slack · not connected'],['slackOn','Settings › Slack · channels, one broken'],['slackAdd','Settings › Slack · Add channel'],['slackPage','Kumiban for Slack · public page'],
  ['bell','Bell · moved, due, spending limit'],['hooks','Webhooks · four new events']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Build 11 · catch-up`)}}
act.dev12=function(v){ui.devOpen=false;ui.pop=null;ui.modal=null;ui.p10m=null;ui.slackView=null;ui.slForm=null;ui.invRole=null;
 const go=h=>{location.hash=h},later=(f,ms=180)=>setTimeout(f,ms),sett=t=>later(()=>{ui.modal='settings';ui.set=t;render()});
 const forMe=()=>W.decisions.find(d=>d.status==='open'&&!d.archived&&d.to.type!=='agent'&&d.to.id===S.me);
 const slackOn=()=>{W.slackWs={connected:true,team:curWs().name,by:S.me,at:Date.now()-3*864e5,maps:[{id:'sl1',board:null,ch:'product',ev:['decision.created','decision.answered'],broken:null},{id:'sl2',board:'pay',ch:'eng-payments',ev:['decision.created','decision.answered','card.moved','comment.created'],broken:null},{id:'sl3',board:'pay',ch:'releases',ev:['card.moved'],broken:'Kumiban was removed from this channel.'}]};save()};
 switch(v){
 case'pass':go('decisions');later(()=>{const d=forMe();if(d){act.selDec(d.id);later(()=>act.passOpen(d.id))}});break;
 case'passBar':go('decisions');later(()=>{const d=forMe();if(d){act.selDec(d.id);later(()=>document.querySelector('.passlnk')?.scrollIntoView({block:'center'}))}});break;
 case'ansRow':{const d=W.decisions.find(x=>x.card&&x.options.length);if(d){const o=d.options[0];o.label='Capped exponential backoff, eight attempts over 24 hours, then the dead-letter list for 14 days';d.status='answered';d.answer={opt:o.k,by:S.me,at:Date.now()-36e5};save();go('board-pay');later(()=>{act.openCard(d.card);later(()=>document.querySelector('.evdecm')?.scrollIntoView({block:'center'}),300)})}break}
 case'mailMore':go('emails');later(()=>act.emPick('comments-grouped-more'));break;
 case'mailSum':go('emails');later(()=>act.emPick('summary'));break;
 case'mailLimit':go('emails');later(()=>act.emPick('agent-limit'));break;
 case'slackLimit':go('slack');later(()=>[...document.querySelectorAll('.sknote')].find(x=>/spending limit/.test(x.textContent))?.scrollIntoView({block:'start'}),400);break;
 case'steps':go('board-pay');later(()=>{const b=board('pay');if(!b.workflow){b.workflow=inferFlow(b);save()}act.flowOpen('pay');later(()=>act.stepOpen(b.workflow.review))});break;
 case'tools':go('agents');later(()=>{act.manageAgent('cc');later(()=>{const d=[...document.querySelectorAll('details.box')].find(x=>/tools/.test(x.textContent));if(d){d.open=true;d.scrollIntoView({block:'start'})}})});break;
 case'guest':ui.invRole='Guest';sett('members');break;
 case'legal':go('privacy');later(()=>document.querySelector('mark.lggap')?.scrollIntoView({block:'center'}),300);break;
 case'split':sett('account');break;
 case'notify':sett('notify');break;
 case'slackOff':W.slackWs={connected:false,maps:[]};S.prefs.noSlackApp=false;save();sett('slack');break;
 case'slackOn':slackOn();sett('slack');break;
 case'slackAdd':slackOn();sett('slack');later(()=>act.slAdd(),300);break;
 case'slackPage':go('integrations-slack');break;
 case'bell':{const t=Date.now(),cc=agent('cc');W.notifs.unshift({text:`${cc.name} hit its spending limit`,at:t-60e3,read:false,type:'limit',agent:'cc',by:null},{text:'PAY-142 is due tomorrow',at:t-30*60e3,read:false,type:'due',card:'PAY-142',by:null},{text:`Marek Novak moved PAY-137 to Review`,at:t-45*60e3,read:false,type:'card_moved',card:'PAY-137',by:W.users.find(u=>u.name.startsWith('Marek'))||null});save();go('home');later(()=>{ui.pop='notif';render()});break}
 case'hooks':sett('webhooks');later(()=>{act.hookAdd&&act.hookAdd()},300);break;
 }
 renderDev&&renderDev()};

/* ---------- design update 2026-12-15 demos ---------- */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev1215" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Build 12</div>',`<div class="dlbl">Design update 2026-12-15</div>${[
  ['billing','Billing · Free without a card limit'],['wsPlan','Workspace · plan line'],['mailFree','Email · moved to Free'],['mailCancel','Email · Pro canceled'],
  ['slackQ','Slack · question (no Answer button)'],['slackRem','Slack · decision reminder'],['mailRem','Email · decision reminder'],['slackCh','Slack › Add channel · decision comments'],
  ['agentQ','Notifications · your agents’ questions'],['landInvite','Landing · sign-up by invite'],['landOpen','Landing · sign-up open']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Build 12</div>`)}}
act.dev1215=function(v){ui.devOpen=false;ui.pop=null;ui.modal=null;ui.p10m=null;ui.slackView=null;ui.slForm=null;
 const go=h=>{location.hash=h},later=(f,ms=200)=>setTimeout(f,ms),sett=t=>later(()=>{ui.modal='settings';ui.set=t;render()}),free=()=>{S.prefs.selfHost=false;const ws=curWs();ws.plan='free';const b=bill();b.status='active';b.keep=null;save()};
 const sk=t=>later(()=>[...document.querySelectorAll('.sknote, h3, b')].find(x=>x.textContent.includes(t))?.scrollIntoView({block:'start'}),400);
 switch(v){
 case'billing':free();go('home');sett('billing');break;
 case'wsPlan':free();go('home');sett('workspace');break;
 case'mailFree':go('emails');later(()=>act.emPick('downgraded-free'));break;
 case'mailCancel':go('emails');later(()=>act.emPick('pro-canceled'));break;
 case'mailRem':go('emails');later(()=>act.emPick('reminder-hourly'));break;
 case'slackQ':go('slack');sk('A new question for you');break;
 case'slackRem':go('slack');sk('Decision reminder');break;
 case'slackCh':W.slackWs={connected:true,team:curWs().name,by:S.me,at:Date.now()-864e5,maps:[]};save();go('home');sett('slack');later(()=>act.slAdd(),400);break;
 case'agentQ':go('home');sett('notify');break;
 case'landInvite':S.prefs.landOpen=false;S.prefs.landNoContact=false;S.prefs.landBill=false;save();go('');later(()=>go('landing'),30);break;
 case'landOpen':S.prefs.landOpen=true;S.prefs.landNoContact=false;S.prefs.landBill=false;save();go('');later(()=>go('landing'),30);break;
 }};
/* design update 2026-12-15 · Trello API key demos */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="devTk" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Build 12</div>',[['none','Trello key · none yet'],['server','Trello key · server key only'],['saved','Trello key · saved (last 4)'],['form','Trello key · add form'],['refused','Trello key · refused by Trello'],['remove','Trello key · remove'],['dlgNone','Import dialog · no key (JSON only)'],['dlgMember','Import dialog · no key, as a member']].map(([v,l])=>it(v,l)).join('')+'<div class="dlbl">Build 12</div>')}}
act.devTk=function(v){ui.devOpen=false;ui.pop=null;ui.modal=null;ui.tkForm=null;ui.imp=null;const ws=curWs();S.prefs.serverTrelloKey=false;ws.trelloKey=null;if(v!=='dlgMember'&&!isAdmin())S.me='ana';
 const set=()=>{location.hash='home';setTimeout(()=>{ui.modal='settings';ui.set='workspace';render();setTimeout(()=>document.querySelector('.tkbox')?.scrollIntoView({block:'center'}),60)},120)};
 if(v==='server')S.prefs.serverTrelloKey=true;
 if(v==='saved'||v==='remove')ws.trelloKey={last4:'7c2f',by:'ana',at:Date.now()-3*864e5};
 save();
 if(v==='form'||v==='refused'){ui.tkForm={val:v==='refused'?'0000a1b2c3d4e5f6a7b8c9d0e1f27c2f':'',err:v==='refused'?`Trello refused this key, so it wasn’t saved. Check that you copied the API key, and that <b>${esc(appOrigin())}</b> is in its Allowed origins.`:'',busy:false}}
 if(v==='remove'){set();setTimeout(()=>act.tkRemove(),400);return}
 if(v==='dlgNone'||v==='dlgMember'){location.hash='home';setTimeout(()=>{if(v==='dlgMember'){const m=W.users.find(u=>u.role==='Member');if(m)S.me=m.id}act.importStart();},150);return}
 set()};

/* ---------- design update 2026-12-17 demos ---------- */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev1217" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Design update 2026-12-15</div>',`<div class="dlbl">Design update 2026-12-17</div>${[
  ['never','Billing · never billed'],['tax','Billing · Pro with tax'],['taxUp','Upgrade · tax added in checkout'],['taxPay','Checkout · tax line'],['taxSwitch','Switch to yearly · tax'],
  ['invForm','Landing · Request an invite form'],['invSent','Landing · invite request sent'],['invEmail','Landing · invite, bad email'],['invCheck','Landing · invite, check failed'],['invBusy','Landing · invite, too many tries'],['invErr','Landing · invite, error'],
  ['signinInv','Sign in · invite-only (form)'],['signinSelf','Sign in · invite-only (no form)'],['signupInv','Sign up · invite-only (form)'],
  ['mute','Board · muted (menu and header)'],['muteSet','Notifications › Muted boards'],['pr','Board · pull requests on cards'],['crisp','Crisp · board with a photo-dark background'],['crispEmpty','Crisp · background, empty list'],
  ['signAgain','Agents · sign-in ended, how to sign in again'],['legal','Privacy · final text'],['colour','New board · unused colour']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Design update 2026-12-15</div>`)}}
act.dev1217=function(v){ui.devOpen=false;ui.pop=null;ui.modal=null;ui.p10m=null;ui.confirm=null;
 const go=h=>{location.hash=h},later=(f,ms=220)=>setTimeout(f,ms),sett=t=>later(()=>{ui.modal='settings';ui.set=t;render()});
 const pro=()=>{S.prefs.selfHost=false;const ws=curWs();ws.plan='pro';const b=bill();b.status='active';b.interval=b.interval||'month';b.periodEnd=b.periodEnd||Date.now()+20*864e5;b.tax=undefined;save()};
 const land=st=>{S.prefs.landOpen=false;S.prefs.landInviteState=st;save();go('');later(()=>{ui.inviteJump=true;go('landing')},40)};
 const auth=(r,mode)=>{S.prefs.signupMode=mode;save();S.auth=false;ui.auth=r;go(r)};
 switch(v){
 case'never':S.prefs.selfHost=false;curWs().plan='never';save();go('home');sett('billing');break;
 case'tax':pro();bill().interval='month';save();go('home');sett('billing');break;
 case'taxUp':S.prefs.selfHost=false;curWs().plan='free';save();go('home');later(()=>{ui.upStep=1;ui.upIv='month';ui.modal='upgrade';render()});break;
 case'taxPay':S.prefs.selfHost=false;curWs().plan='free';save();go('home');later(()=>{ui.upStep=2;ui.upIv='month';ui.modal='upgrade';render()});break;
 case'taxSwitch':pro();bill().interval='month';bill().pendingInterval=null;save();go('home');later(()=>{ui.modal='billSwitch';render()});break;
 case'invForm':land('form');break;case'invSent':land('sent');break;case'invEmail':land('email');break;case'invCheck':land('check');break;case'invBusy':land('busy');break;case'invErr':land('error');break;
 case'signinInv':auth('signin','invite-form');break;case'signinSelf':auth('signin','invite');break;case'signupInv':auth('signup','invite-form');break;
 case'mute':S.prefs.muted={pay:true};save();go('board-pay');later(()=>{ui.pop='bm';render()},300);break;
 case'muteSet':S.prefs.muted={pay:true,onb:true};save();go('home');sett('notify');later(()=>document.querySelector('.mutelist')?.scrollIntoView({block:'center'}),500);break;
 case'pr':S.prefs.noGitHub=false;save();go('board-pay');break;
 case'crisp':case'crispEmpty':S.prefs.theme='crisp';applyTheme();{const b=board('pay');b.bg=v==='crisp'?'night':'forest';if(v==='crispEmpty'&&!b.cols.some(c=>c.name==='Ideas'))b.cols.unshift({id:'ideas',name:'Ideas'})}save();go('board-pay');break;
 case'signAgain':{const a=agent('cc');a.signinEnded=Date.now()-2*3600e3;ui.asAgentOwner=true;save();go('agents');break}
 case'legal':S.auth=false;go('privacy');break;
 case'colour':go('home');later(()=>act.boardModal());break;
 }};

/* ---------- design update 2026-12-19 demos ---------- */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev1219" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Design update 2026-12-17</div>',`<div class="dlbl">Design update 2026-12-19</div>${[
  ['agents','Agents · sessions in order, subagent under its session'],['chatTo','Chat · To picker, two sessions on one board'],['plugin','Chat · plugin session not listening'],
  ['coPaid','Billing · back from Checkout, paid'],['coCancel','Billing · back from Checkout, cancelled'],['coSlow','Billing · paid, Pro not on yet'],['roCard','Card · on a read-only board'],
  ['arch','Board · archived, opened from a link'],['decMiss','Decision · not available (phone width too)'],
  ['landNC','Landing · invite-only, no form, no contact'],['landOpen','Landing · sign-up open'],['signupOpen','Sign up · open'],['signinOpen','Sign in · open']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Design update 2026-12-17</div>`)}}
act.dev1219=function(v){ui.devOpen=false;ui.pop=null;ui.modal=null;ui.p10m=null;ui.confirm=null;
 const go=h=>{location.hash=h},later=(f,ms=220)=>setTimeout(f,ms);
 const free=()=>{S.prefs.selfHost=false;curWs().plan='free';save()};
 const sess=()=>{const a=agent('cc');return a&&(a.sessions||[]).filter(s=>s.st!=='ended')};
 switch(v){
 case'agents':go('agents');break;
 case'chatTo':{const a=agent('cc'),s1=(a.sessions||[]).find(s=>s.id==='s1');if(s1&&!a.sessions.some(s=>s.id==='s1b'))a.sessions.push({...s1,id:'s1b',branch:'mn/dead-letter-page',task:'PAY-142 · dead-letter page',st:'listening',cards:['PAY-142'],startedAt:Date.now()-40*60e3,lastSeen:Date.now()-60e3,note:''});save();go('chat');later(()=>{act.dm('cc');later(()=>{ui.pop='chatTo';render()})});break}
 case'plugin':{const L=sess()||[];if(L[0]){L[0].push=true;L[0].st='idle'}save();go('chat');later(()=>act.dm('cc'));break}
 case'coPaid':free();go('home');later(()=>{ui.checkoutBack='paid';ui.modal='settings';ui.set='billing';render();act.coLand()});break;
 case'coCancel':free();go('home');later(()=>{ui.checkoutBack='cancel';ui.modal='settings';ui.set='billing';render()});break;
 case'coSlow':free();go('home');later(()=>{ui.checkoutBack='slow';ui.modal='settings';ui.set='billing';render()});break;
 case'roCard':free();go('home');later(()=>{const b=W.boards.find(b=>isRO(b));const c=b&&W.cards.find(c=>c.board===b.id);if(c)act.openCard(c.id)});break;
 case'arch':{const b=W.boards.find(b=>!b.archived&&b.id!=='pay')||W.boards.at(-1);b.archived=true;save();go('board-'+b.id);break}
 case'decMiss':go('dec-deleted-example');break;
 case'landNC':S.prefs.landOpen=false;S.prefs.landNoContact=true;S.prefs.landBill=false;save();go('');later(()=>go('landing'),40);break;
 case'landOpen':S.prefs.landOpen=true;S.prefs.landNoContact=false;save();go('');later(()=>go('landing'),40);break;
 case'signupOpen':case'signinOpen':S.prefs.signupMode='open';save();S.auth=false;{const r=v==='signupOpen'?'signup':'signin';ui.auth=r;go(r)}break;
 }};

/* ---------- design update 2026-12-20 demos ---------- */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev1220" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Design update 2026-12-19</div>',`<div class="dlbl">Design update 2026-12-20</div>${[
  ['pass','Decision · Pass on, Links, no options (restored)'],['withdrawn','Decision · withdrawn'],['peek','Card id in text · preview (hover PAY-145)'],['peekMiss','Card id · no such card, archived card'],['cardMiss','Card not found'],['ciMenu','Checklist item menu'],['conv','Convert to card'],
  ['newBoard','New board · Simple flow default'],['chat','Chat · links, not visible, waiting for a board'],['chatPush','Chat · session woken by the plugin'],['decSess','Decision · hand to another session'],['chart','Decision · line chart'],['resolvedEmpty','Decisions · Resolved list, empty pane'],
  ['arch','Board · archived cards with their list'],['labelsPhone','Board · labels (try phone width)'],['keys','Keyboard shortcuts'],['skRows','Loading · list of rows'],['skAgents','Loading · Agents keeps its header'],['skSide','Loading · sidebar boards'],['skMembers','Loading · Settings › Members'],
  ['acct','Settings · job title line, Google-only'],['exports','Settings · recent exports'],['ghHosted','Settings › GitHub on kumiban.com'],['gerr','Sign in · Google error'],['reset','Reset password'],['invInv','Invite link not valid'],['unsub','Unsubscribe · before confirming'],['legal','Legal · phone Contents, no contact'],['landing','Landing · dark, hover, phone']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Design update 2026-12-19</div>`)}}
act.dev1220=function(v){ui.devOpen=false;ui.pop=null;ui.modal=null;ui.p10m=null;ui.skel=null;
 const go=h=>{location.hash=h},later=(f,ms=250)=>setTimeout(f,ms),agentDec=()=>W.decisions.find(d=>d.from.type==='agent'&&d.status==='open');
 switch(v){
 case'pass':{const d=W.decisions.find(x=>x.status==='open'&&x.to.type==='user');if(d){d.to={type:'user',id:S.me};d.links=[{title:'Retry design notes',url:'https://example.com/retry-notes'},{title:'Incident review',url:'https://example.com/incident'}];d.options=[];save();go('dec-'+d.id)}break}
 case'withdrawn':{const d=W.decisions.find(x=>x.from.type==='agent'&&x.status!=='open');if(d){d.status='withdrawn';d.withdrawn={by:S.me,at:Date.now()};save();go('decisions');later(()=>{ui.dtab='resolved';act.openDec(d.id)})}break}
 case'peek':{const c=card('PAY-142');c.desc='Depends on PAY-145 and ONB-22. '+c.desc.replace(/^Depends on [^.]*\. /,'');save();act.openCard('PAY-142');later(()=>window.cardPeekShow&&cardPeekShow('PAY-145'),400);break}
 case'peekMiss':{const c=card('PAY-142');card('PAY-150').archived=true;c.desc='See PAY-150 (old) and PAY-999. '+c.desc.replace(/^See [^.]*\. /,'');save();act.openCard('PAY-142');later(()=>window.cardPeekShow&&cardPeekShow('PAY-999'),400);break}
 case'cardMiss':go('board-pay');later(()=>act.openCard('PAY-999'));break;
 case'ciMenu':act.openCard('PAY-142');later(()=>{const l=card('PAY-142').checklists[0];ui.pop='ci:'+l.id+':3';render()});break;
 case'conv':act.openCard('PAY-142');later(()=>{const l=card('PAY-142').checklists[0];act.convOpen('PAY-142:'+l.id+':3')});break;
 case'newBoard':go('home');later(()=>act.boardModal());break;
 case'chat':{const L=W.dms.cc=W.dms.cc||[];L.push({by:A('cc'),text:'Here’s what I looked at for the retry change.',at:Date.now()-6e4,links:[{title:'Exponential backoff and jitter',url:'https://example.com/backoff'},{title:'Webhook retry guide',url:'https://docs.example.com/webhooks/retries'}],hiddenRefs:1});L.push({by:U(S.me),text:'Can the onboarding agent take the copy too?',at:Date.now()-3e4,board:'onb'});save();go('chat');later(()=>act.dm('cc'));break}
 case'chatPush':{const s=(agent('cc').sessions||[]).find(x=>x.st!=='ended');if(s){s.push=true;s.st='listening'}save();go('chat');later(()=>act.dm('cc'));break}
 case'decSess':{const d=agentDec();if(d){const a=agent(d.from.id);if(a&&!(a.sessions||[]).some(s=>s.id==='s1b')){const s1=(a.sessions||[]).find(s=>s.st!=='ended');if(s1)a.sessions.push({...s1,id:'s1b',branch:'mn/dead-letter-page',st:'listening',startedAt:Date.now()-40*60e3})}save();go('dec-'+d.id);later(()=>act.handOpen('decsess:'+d.id))}break}
 case'chart':{const d=agentDec();if(d){d.blocks=(d.blocks||[]).concat([{type:'chart',kind:'line',title:'p95 webhook latency',sub:'last 7 days',unit:' ms',highlight:'Fri',data:[{x:'Mon',y:420},{x:'Tue',y:390},{x:'Wed',y:460},{x:'Thu',y:610},{x:'Fri',y:880},{x:'Sat',y:540},{x:'Sun',y:470}]}]);save();go('dec-'+d.id)}break}
 case'resolvedEmpty':go('decisions');later(()=>{ui.dtab='resolved';ui.dec=null;render()});break;
 case'arch':{card('PAY-150').archived=true;card('PAY-150').archivedAt=Date.now()-2*864e5;card('PAY-150').archivedBy=S.me;save();go('board-pay');later(()=>{ui.modal='archive';render()})}break;
 case'labelsPhone':go('board-pay');later(()=>act.labelsModal('pay'));break;
 case'keys':act.keys();break;
 case'skRows':go('home');later(()=>{ui.skel={kind:'rows'};render()});break;
 case'skAgents':go('agents');later(()=>{ui.skel={kind:'agents'};render()});break;
 case'skSide':go('home');later(()=>{ui.skel={kind:'home',sidebar:true};render()});break;
 case'skMembers':go('home');later(()=>{ui.modal='settings';ui.set='members';ui.skel={kind:'settings-members'};render()});break;
 case'acct':S.prefs.googleOnly=true;save();go('home');later(()=>{ui.modal='settings';ui.set='account';render()});break;
 case'exports':go('home');later(()=>{ui.modal='settings';ui.set='workspace';render()});break;
 case'ghHosted':S.prefs.selfHost=false;ui.ghServer=false;save();go('home');later(()=>{ui.modal='settings';ui.set='github';render()});break;
 case'gerr':S.auth=false;ui.gerr='signup_closed';go('signin');break;
 case'reset':S.auth=false;go('reset');break;
 case'invInv':S.auth=false;go('invite-invalid');break;
 case'unsub':ui.unsub={type:'mention',state:'confirm'};go('unsubscribe');break;
 case'legal':S.prefs.noContact=true;save();go('privacy');break;
 case'landing':go('landing');break;
 }};

/* ---------- design update 2026-12-21 demos ---------- */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev1221" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Design update 2026-12-20</div>',`<div class="dlbl">Design update 2026-12-21</div>${[
  ['tiles','Home · tiles one height, Create board in the grid'],['splash','Installed app · launch screen, light and dark'],['agentsPhone','Agents · session rows with titles (try phone width)'],
  ['chatList','Chat · list with session chats'],['chatSolo','Chat · only one conversation'],['sessChat','Chat · session chat, empty'],['mainEmpty','Chat · main chat, empty'],['toAll','Chat · To: All sessions on this board'],['bcSent','Chat · sent to all sessions, two replies'],
  ['idleHold','Card · held by an idle session'],['filter','Board · active filter (accent)'],['landing','Landing · new screenshot and markers']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Design update 2026-12-20</div>`)}}
act.dev1221=function(v){ui.devOpen=false;ui.pop=null;ui.modal=null;ui.p10m=null;
 const go=h=>{location.hash=h},later=(f,ms=250)=>setTimeout(f,ms),a=agent('cc'),twoSess=()=>{const s1=a.sessions.find(s=>s.id==='s1');if(s1&&!a.sessions.some(s=>s.id==='s1b'))a.sessions.push({...s1,id:'s1b',st:'listening',task:'PAY-149 · dead-letter page',cards:['PAY-149'],startedAt:Date.now()-40*60e3})};
 S.prefs.tipDone=Object.assign(S.prefs.tipDone||{},{chat:1});
 switch(v){
 case'tiles':go('home');break;
 case'splash':ui.p10m={k:'splash1221'};ui.modal='import';render();break;
 case'agentsPhone':go('agents');later(()=>{ui.view='agentpage';ui.editAgent='cc';render()});break;
 case'chatList':ui.chatOpen=true;ui.dmOpen=false;ui.dmSess={};save();render();later(()=>{act.sessChat('cc:s2');later(()=>act.sessBack('cc'),120)});break;
 case'chatSolo':W.agents=W.agents.filter(x=>x.id==='cc');W.dms.cc=(W.dms.cc||[]).filter(m=>!m.sess);ui.dmSess={};ui.chatOpen=true;ui.dmOpen=false;save();render();break;
 case'sessChat':act.dm('cc');act.sessChat('cc:s2');W.dms.cc=(W.dms.cc||[]).filter(m=>m.sess!=='s2');render();break;
 case'mainEmpty':W.dms.cc=[];ui.dmSess={};act.dm('cc');break;
 case'toAll':twoSess();ui.dmSess={};act.dm('cc');later(()=>{ui.pop='chatTo';render()});break;
 case'bcSent':twoSess();ui.dmSess={};act.dm('cc');act.chatToAll('cc:pay');later(()=>{const f=document.querySelector('form[data-f=dmSend]');if(f){f.elements.m.value='Status? Please stop after the current test run.';forms.dmSend(f)}});break;
 case'idleHold':card('PAY-151').idleHold={agent:'cc',since:Date.now()-26*3600e3};save();act.openCard('PAY-151');break;
 case'filter':go('board-pay');later(()=>{ui.filt={q:'',labels:[(card('PAY-142').labels||[])[0]].filter(Boolean)};render()});break;
 case'landing':go('landing');break;
 }};

/* the iOS launch screen as built in 1.22.3: the mark (128 px, as large as the home-screen icon) centred on the first paint's background */
P10M.splash1221=function(){const ph=(bg,cls,lbl)=>`<figure style="margin:0;display:flex;flex-direction:column;gap:8px;align-items:center"><div class="${cls}" style="width:195px;height:422px;border-radius:28px;background:${bg};color-scheme:${cls==='t-dark'?'dark':'light'};display:grid;place-items:center;box-shadow:inset 0 0 0 1px var(--line)"><span style="display:inline-grid;transform:scale(2.9)">${LOGO.replace('width="22" height="22"','width="22" height="22"')}</span></div><figcaption class="t1 muted">${lbl}</figcaption></figure>`;
 return `<div class="modal" role="dialog" aria-modal="true" aria-label="Launch screen">${mhead('Installed app · launch screen (iPhone, iPad)')}<div class="row" style="gap:var(--s-2xl);justify-content:center;padding:var(--s-xl) var(--s-2xl) var(--s-2xl)">${ph('#F7F7F5','t-light','Light · #F7F7F5')}${ph('#111214','t-dark','Dark · #111214')}</div></div>`};

/* design update 2026-12-29 · how a push reads (SPEC §6.4 "Push", KB-148): iPhone lock screen and Android shade, every type */
const PUSH_SAMPLES=[['Northwind Labs · Payments v2','Claude Code asks you · PAY-142','Store webhook retries in Postgres or Redis?'],['Northwind Labs · Payments v2','Ana Ruiz answered · PAY-142','Store webhook retries in Postgres or Redis? → Postgres'],['Northwind Labs · Onboarding revamp','Marek mentioned you · ONB-21','@ana can you check the copy on the welcome screen before Friday?'],['Northwind Labs · Payments v2','Dev Shah commented · PAY-151','Support partial refunds on split payments'],['Northwind Labs','Claude Code · Marek replied in chat','Stopped. The queue worker change is on the branch, tests pass.'],['Northwind Labs · Payments v2','Marek assigned you · PAY-137','3-D Secure challenge modal'],['Northwind Labs · Payments v2','PAY-142 moved to Review','Migrate webhook retries to queue-based worker'],['Northwind Labs · Payments v2','PAY-151 is overdue','Support partial refunds on split payments'],['Northwind Labs','Spec writer stopped: spending limit','Raise the limit to let it continue'],['Northwind Labs · Payments v2','Claude Code hasn’t picked this up · PAY-142','Store webhook retries in Postgres or Redis?'],['Northwind Labs','3 decisions waiting on you','Store webhook retries in Postgres or Redis?'],['Northwind Labs','6 things waited for you','2 decisions, 1 answer, 3 comments'],['Northwind Labs','Test push','Push works on this device.']];
const PUSH_KINDS=['Decision waiting on you','Your question answered','Mention or reply','Comment on something you own','Agent chat reply','Card made yours','Card you’re on moved','Due tomorrow or overdue','Spending limit','Not picked up','Decision reminder','Summary after active hours','Test push'];
P10M.pushPreview=function(){const min=!!ui.p10m.min,ios=ui.p10m.os!=='android';const tile=`<span class="pkic" aria-hidden="true">${LOGO.replace('width="22" height="22"','width="20" height="20"')}</span>`;
 const one=([t,l1,l2],i)=>{const title=min?t.split(' · ')[0]:t,line1=min?l1.replace(/ moved to .*/,' moved'):l1;return `<figure class="pkrow"><figcaption class="t1 muted">${esc(PUSH_KINDS[i])}</figcaption>${ios?`<div class="pkios">${tile}<div class="grow" style="min-width:0"><div class="row" style="justify-content:space-between;gap:8px"><b class="ell">${esc(title)}</b><span class="pkt">now</span></div><div class="pkfrom">from Kumiban</div><div class="pkb">${esc(line1)}${min?'':'<br>'+esc(l2)}</div></div></div>`:`<div class="pkand"><div class="pkhd"><img src="data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 48 48\"><g transform=\"translate(2.4 2.6) scale(.9)\" fill=\"#D93A3F\"><path d=\"M24 9V5.5\" stroke=\"#D93A3F\" stroke-width=\"3\" stroke-linecap=\"round\"/><circle cx=\"24\" cy=\"4\" r=\"3\"/><path d=\"M13 9h22a8 8 0 0 1 8 8v13a8 8 0 0 1-8 8H22l-9 7v-7a8 8 0 0 1-8-8V17a8 8 0 0 1 8-8z\"/></g></svg>')}" alt="" width="14" height="14"><span>Kumiban · now</span></div><b class="ell" style="display:block">${esc(title)}</b><div class="pkb">${esc(line1)}${min?'':'<br>'+esc(l2)}</div></div>`}</figure>`};
 return `<div class="modal md" role="dialog" aria-modal="true" aria-label="How a push reads">${mhead('How a push reads')}<div class="stack" style="padding:var(--s-lg) var(--s-2xl) var(--s-2xl);gap:var(--s-md)"><div class="row wrap" style="gap:var(--s-sm)"><div class="seg"><button class="${ios?'on':''}" data-a="pkOs" data-v="ios">iPhone lock screen</button><button class="${ios?'':'on'}" data-a="pkOs" data-v="android">Android</button></div><label class="row t2" style="gap:6px"><input type="checkbox" data-a="pkMin" ${min?'checked':''}> Minimal content</label></div><div class="pkgrid ${ios?'ios':'and'}">${PUSH_SAMPLES.map(one).join('')}</div></div></div>`};
Object.assign(act,{pkOs(v){ui.p10m.os=v;render()},pkMin(){ui.p10m.min=!ui.p10m.min;render()}});

/* ---------- design update 2026-12-29 · dev panel demos ---------- */
{const _d=devTools;devTools=function(){const h=_d();if(!curWs())return h;const it=(v,l)=>`<button class="it" data-a="dev1229" data-v="${v}">${I.list} ${l}</button>`;
 return h.replace('<div class="dlbl">Design update 2026-12-21</div>',`<div class="dlbl">Design update 2026-12-29</div>${[
  ['pushOff','Push · Turn on (press it to see the prompt wait)'],['pushDevices','Push · on, three devices, one turned off'],['pushDenied','Push · blocked in the browser'],['pushIos','Push · iPhone/iPad in Safari'],['pushNoKeys','Push · no push keys (hidden)'],['pushPreview','Push · how each push reads on the lock screen'],
  ['newBoard','Dialogs · New board fits a short window'],['memType','Dialogs · dropdown past the dialog edge'],['invErr','Members · Invite row with an error'],['memWord','Memory · told at once, new sessions at start'],
  ['ccPlugin','Connect Claude Code · plugin and auto-update'],['ccWs2','Connect Claude Code · another workspace'],['secChat','Secrets · refused in chat'],['secCard','Secrets · refused in a comment and description'],['secMem','Secrets · refused in memory'],
  ['costTab','Cost · Agents › Cost (Pro, admin)'],['costMember','Cost · a member sees their own agents'],['costCard','Cost · in the card dialog'],['costIncomplete','Cost · a model with no list price'],['costEmpty','Cost · no usage yet'],['costFree','Cost · Free workspace']].map(([v,l])=>it(v,l)).join('')}<div class="dlbl">Design update 2026-12-21</div>`)}}
act.dev1229=function(v){ui.devOpen=false;ui.pop=null;ui.modal=null;ui.p10m=null;
 const go=h=>{location.hash=h},later=(f,ms=250)=>setTimeout(f,ms),P=()=>{S.prefs.pushKeys=true;S.prefs.pushDeny=false;S.prefs.push={state:'off',devices:[]};return S.prefs.push},notify=()=>{act.settings('notify')},pro=()=>{curWs().plan='pro'};
 S.prefs.tipDone=Object.assign(S.prefs.tipDone||{},{chat:1});S.prefs.noUsage=false;S.prefs.unpriced=false;
 switch(v){
 case'pushOff':P();notify();break;
 case'pushDevices':{const p=P();p.devices=[{label:'Chrome on Mac',kind:'computer',added:'Dec 12',last:'2 h ago',me:true},{label:'Kumiban app on Android',kind:'phone',added:'Dec 3',last:'yesterday'},{label:'Firefox on Windows',kind:'computer',added:'Nov 20',last:'',off:true}];notify();break}
 case'pushDenied':{const p=P();p.state='denied';S.prefs.pushDeny=true;notify();break}
 case'pushIos':{const p=P();p.state='ios';notify();break}
 case'pushNoKeys':P();S.prefs.pushKeys=false;notify();break;
 case'pushPreview':ui.p10m={k:'pushPreview',os:'ios'};ui.modal='import';render();break;
 case'newBoard':act.boardModal();break;
 case'memType':go('home');later(()=>{act.go8('memory');later(()=>{act.memNew();later(()=>{const b=document.querySelector('.memform .xsel');b&&openXsel(b)})})});break;
 case'invErr':act.settings('members');later(()=>{const f=document.querySelector('form.invrow');if(!f)return;const e=f.querySelector('input[type=email]');if(e){e.value='priya@northwind.example';f.requestSubmit()}});break;
 case'memWord':go('home');later(()=>act.go8('memory'));break;
 case'ccPlugin':ui.conn=null;ui.ccWay='plugin';go('agents');later(()=>{const s=document.querySelector('.addrbox');s&&s.scrollIntoView({block:'start'})});break;
 case'ccWs2':ui.conn=null;ui.ccWay='ws2';go('agents');later(()=>{const s=document.querySelector('.addrbox');s&&s.scrollIntoView({block:'start'})});break;
 case'secChat':act.dm('cc');later(()=>{const f=document.querySelector('form[data-f=dmSend]');if(f){f.elements.m.value='Deploy with sk_'+'live_51HxQabcdefghijklmnopqrstuv and tell me when it’s done';forms.dmSend(f)}});break;
 case'secCard':act.openCard('PAY-142');later(()=>{const f=document.querySelector('form[data-f=comment]');if(f){f.elements.t.value='Token for CI: gh'+'p_abcdefghijklmnopqrstuvwxyz0123';forms.comment(f)}});break;
 case'secMem':go('home');later(()=>{act.go8('memory');later(()=>{act.memNew();later(()=>{const f=document.querySelector('.memform');if(!f)return;f.querySelector('[name=title]').value='Staging Stripe key';f.querySelector('[name=why]').value='Use sk_'+'test_51HxQabcdefghijklmnop for staging.';act.memSave()})})});break;
 case'costTab':pro();if(me())me().role=me().role==='Member'?'Admin':me().role;go('home');later(()=>act.go8('usage'));break;
 case'costMember':pro();if(me())me().role='Member';{const q=agent('qa');if(q)q.owner=S.me}go('home');later(()=>act.go8('usage'));break;
 case'costCard':pro();act.openCard('PAY-142');later(()=>{const s=document.querySelector('.usec');s&&s.scrollIntoView({block:'center'})});break;
 case'costIncomplete':pro();S.prefs.unpriced=true;act.openCard('PAY-142');later(()=>{const s=document.querySelector('.usec');s&&s.scrollIntoView({block:'center'})});break;
 case'costEmpty':pro();S.prefs.noUsage=true;go('home');later(()=>act.go8('usage'));break;
 case'costFree':curWs().plan='free';go('home');later(()=>act.go8('usage'));break;
 }}
