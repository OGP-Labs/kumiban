// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/loading.js · see prototype/README.md
/* ================= Build 7 · loading states ================= */
// ui.skel = {kind, slow?:bool, err?:bool}. Real data never waits in the prototype, so the dev panel shows each state,
// and "Simulate a slow network" delays every navigation the way the app should behave: nothing for 300 ms, then the
// skeleton for at least 300 ms, "Still loading…" after 10 s (2 s here), and an error with Try again.
const SK=(w,cls='skline',st='')=>`<span class="sk ${cls}" style="width:${w};${st}" aria-hidden="true"></span>`;
const SKC=n=>`<span class="sk skcirc" style="width:${n}px;height:${n}px;flex:none" aria-hidden="true"></span>`;
const skLabel={board:'board',home:'Home',decisions:'decisions',chat:'chat',card:'card',agents:'agents',settings:'settings'};
const skSlow=k=>ui.skel&&ui.skel.slow?`<p class="skslow" role="status">Still loading… This is taking longer than usual.</p>`:'';
function skCard(i){const w=['82%','64%','90%','58%','74%'][i%5];return `<div class="skcard">${i%3===0?SK('34px','sk','height:4px'):''}${SK(w)}${i%2?SK('46%'):''}<div class="skrow" style="justify-content:space-between">${SK('60px','sk','height:18px;border-radius:6px')}${SKC(22)}</div></div>`}
function skBody(k){
 if(k==='board')return `<div class="skwrap"><div class="skrow">${SK('28px','sk','height:28px;border-radius:8px')}${SK('180px','skline lg')}<span style="flex:1"></span>${SKC(28)}${SKC(28)}${SKC(28)}${SK('80px','sk','height:30px;border-radius:8px')}</div>
  <div class="skcols">${[4,3,2,1].map((n,c)=>`<div class="skcol"><div class="skrow" style="justify-content:space-between">${SK(['70px','90px','60px','50px'][c])}${SK('20px')}</div>${Array.from({length:n},(_,i)=>skCard(i+c)).join('')}</div>`).join('')}</div>${skSlow()}</div>`;
 if(k==='home')return `<div class="skwrap">${SK('90px')}${SK('120px','skline lg')}<div class="skbox">${SK('200px','skline md')}${[0,1,2].map(i=>`<div class="skrow">${SKC(28)}<div style="flex:1;display:flex;flex-direction:column;gap:6px">${SK(['70%','55%','62%'][i])}${SK('35%')}</div>${SK('24px')}</div>`).join('')}</div>${SK('110px','skline md')}<div class="sktiles">${[0,1,2,3].map(i=>`<div class="skbox">${SK(['60%','48%','70%','52%'][i],'skline md')}${SK('90px','sk','height:20px;border-radius:6px')}<div class="skrow" style="justify-content:space-between">${SK('90px')}<span class="skrow" style="gap:0">${SKC(24)}${SKC(24)}</span></div></div>`).join('')}</div>${skSlow()}</div>`;
 if(k==='decisions')return `<div class="sksplit"><div>${SK('120px','skline lg')}${SK('220px','sk','height:30px;border-radius:8px')}${[0,1,2,3,4,5].map(i=>`<div class="skrow" style="align-items:flex-start">${SKC(28)}<div style="flex:1;display:flex;flex-direction:column;gap:6px">${SK(['86%','70%','78%','64%','80%','58%'][i])}${SK('50%')}</div></div>`).join('')}${skSlow()}</div><div>${SK('110px','sk','height:22px;border-radius:6px')}${SK('70%','skline lg')}${SK('40%')}<div class="skbox">${SK('90%')}${SK('84%')}${SK('60%')}</div>${[0,1,2].map(()=>`<div class="skbox" style="padding:var(--s-lg)">${SK('55%')}</div>`).join('')}<div class="skrow">${SK('120px','sk','height:34px;border-radius:8px')}${SK('90px','sk','height:34px;border-radius:8px')}</div></div></div>`;
 if(k==='chat')return `<div class="skwrap" style="padding:var(--s-xl)"><div class="skrow">${SKC(30)}<div style="display:flex;flex-direction:column;gap:6px;flex:1">${SK('140px','skline md')}${SK('90px')}</div></div>${[['','64%'],['me','40%'],['','72%'],['','50%'],['me','56%']].map(([m,w])=>`<div class="skbub ${m}" style="width:${w}">${SK('100%')}${SK('70%')}</div>`).join('')}${skSlow()}</div>`;
 if(k==='card')return `<div style="display:grid;grid-template-columns:1fr 260px;gap:var(--s-2xl);padding:var(--s-2xl)"><div style="display:flex;flex-direction:column;gap:var(--s-lg)">${SK('80px')}${SK('80%','skline lg')}<div class="skrow">${SK('70px','sk','height:22px;border-radius:6px')}${SK('70px','sk','height:22px;border-radius:6px')}${SK('60px','sk','height:22px;border-radius:6px')}</div>${SK('100px','skline md')}${SK('100%')}${SK('92%')}${SK('70%')}${SK('110px','skline md')}${[0,1,2].map(()=>`<div class="skrow">${SK('16px','sk','height:16px;border-radius:4px')}${SK('60%')}</div>`).join('')}${skSlow()}</div><div style="display:flex;flex-direction:column;gap:var(--s-md)">${[0,1,2,3].map(()=>`${SK('60px')}${SK('100%','sk','height:30px;border-radius:8px')}`).join('')}</div></div>`;
 if(k==='agents')return `<div class="skwrap">${SK('90px')}${SK('100px','skline lg')}${SK('60%')}<div class="skbox">${SK('140px','skline md')}${SK('100%','sk','height:40px;border-radius:8px')}${SK('80%')}</div><div class="skbox" style="padding:0">${[0,1,2,3].map(i=>`<div class="skrow" style="padding:var(--s-lg) var(--s-xl);border-top:${i?'1px solid var(--line)':'0'}">${SKC(30)}<div style="flex:1;display:flex;flex-direction:column;gap:6px">${SK(['40%','34%','46%','30%'][i])}${SK('20%')}</div>${SK('90px')}${SK('80px','sk','height:30px;border-radius:8px')}</div>`).join('')}</div>${skSlow()}</div>`;
 if(k==='settings')return `<div style="display:flex;flex-direction:column;gap:var(--s-lg);padding:var(--s-2xl)">${SK('140px','skline lg')}${[0,1,2].map(()=>`<div style="display:flex;flex-direction:column;gap:var(--s-xs)">${SK('80px')}${SK('100%','sk','height:38px;border-radius:8px')}</div>`).join('')}<div class="skbox">${SK('120px','skline md')}${SK('90%')}${SK('60%')}</div>${skSlow()}</div>`;
 return ''}
function skError(k){const what={board:'this board',home:'Home',decisions:'your decisions',chat:'this chat',card:'this card',agents:'the agents',settings:'these settings'}[k]||'this page';
 return `<div class="skerr" role="alert"><span class="aico bad">${sv(SYS_ICON.warn,22)}</span><b class="t2" style="font-size:var(--fs-lg)">Couldn’t load ${what}</b><p class="t2 muted" style="margin:0">Check your connection and try again. Nothing you changed is lost.</p><button class="btn" data-a="skRetry">Try again</button></div>`}
function skHtml(k){const s=ui.skel;return `<div aria-busy="${s.err?'false':'true'}" style="height:100%"><span class="sr" role="status">${s.err?'':'Loading '+(skLabel[k]||'')+'…'}</span>${s.err?skError(k):skBody(k)}</div>`}
Object.assign(act,{skRetry(){const k=ui.skel&&ui.skel.kind;ui.skel={kind:k};render();setTimeout(()=>{ui.skel=null;render()},900)}});

/* simulated slow network: wraps navigation */
const SLOW=()=>!!S.prefs.slowNet;
function slowly(kind,run){if(!SLOW())return run();clearTimeout(slowly.t1);clearTimeout(slowly.t2);clearTimeout(slowly.t3);
 const t0=Date.now();let shown=0;
 slowly.t1=setTimeout(()=>{run();ui.skel={kind};shown=Date.now();render()},300);   // nothing for the first 300 ms
 slowly.t2=setTimeout(()=>{if(ui.skel&&ui.skel.kind===kind){ui.skel={kind,slow:true};render()}},2300); // "Still loading…" (10 s in the app)
 slowly.t3=setTimeout(()=>{if(ui.skel&&ui.skel.kind===kind){ui.skel=null;render()}},Math.max(1500,shown?shown-t0+300:0)+300)}
[['board','board'],['openCard','card'],['openDec','decisions'],['dm','chat']].forEach(([n,k])=>{const f=act[n];if(!f)return;act[n]=function(){const a=arguments,t=this;return SLOW()?slowly(k,()=>f.apply(t,a)):f.apply(t,a)}});
{const f=act.go;act.go=function(v){const k={home:'home',decisions:'decisions',agents:'agents',chat:'chat'}[v];return SLOW()&&k?slowly(k,()=>f.call(this,v)):f.call(this,v)}}

/* ---------- Build 10 · Memory: loading and error ---------- */
skLabel.memory='memory';
{const _sb=skBody;skBody=function(k){if(k!=='memory')return _sb(k);
 return `<div class="skwrap">${SK('90px')}${SK('80px','skline lg')}<div class="skrow">${SK('150px','sk','height:32px;border-radius:8px')}</div><div class="skrow">${[40,110,90,120].map(w=>SK(w+'px','sk','height:30px;border-radius:8px')).join('')}</div>
 <div class="skbox">${[0,1,2,3].map(i=>`<div class="skrow" style="align-items:flex-start">${SK('64px','sk','height:18px;border-radius:4px')}<div style="flex:1;display:flex;flex-direction:column;gap:6px">${SK(['55%','48%','62%','40%'][i],'skline md')}${SK(['80%','70%','75%','66%'][i])}${SK('30%')}</div>${SK('34px','sk','height:20px;border-radius:10px')}</div>`).join('')}</div>${skSlow()}</div>`}}
{const _se=skError;skError=function(k){return k==='memory'?_se('x').replace('Couldn’t load this page','Couldn’t load memory'):_se(k)}}

/* Build 11 · a list inside a dialog that didn't load (Share, Archived boards) */
{const _se2=skError;skError=function(k){return k==='rows'?_se2('x').replace('Couldn’t load this page','Couldn’t load this list'):_se2(k)}}

/* ---------- design update 2026-12-20 · loading states the app shows ---------- */
// rows: one skeleton for any list of rows (search results, archived cards, audit log, exports): avatar or icon, two lines.
// Agents and Memory: the real page header (eyebrow, title, intro, buttons) stays; only the body is skeleton.
// Sidebar: the Boards section shows four short skeleton rows (dot + bar) from the first frame until boards arrive, then
// all boards appear at once; the section's header and New board button are real from the start. Starred and recents too.
// Settings: each tab draws its own shape: forms (Account, Workspace, Notifications), a table (Members, Audit log: avatar,
// name, role, action columns), a list (Webhooks, Recent exports, Agents: icon + two lines + a button). An empty state
// ("Webhooks aren’t set up") shows only once the data says it's empty, never while loading.
// Chat: opening a chat draws the message skeleton (alternating bubbles, composer real) in the first frame, never a blank
// area first; reopening a chat already loaded in this session shows its messages at once and refreshes quietly.
const skRows=(n=6,ic=28)=>`<div class="skbox" style="padding:0">${Array.from({length:n},(_,i)=>`<div class="skrow" style="padding:var(--s-md) var(--s-lg);border-top:${i?'1px solid var(--line)':'0'}">${SKC(ic)}<div style="flex:1;display:flex;flex-direction:column;gap:6px">${SK(['52%','40%','61%','35%','48%','44%'][i%6])}${SK(['28%','22%','31%','19%','26%','24%'][i%6])}</div>${SK('60px')}</div>`).join('')}</div>`;
const skTable=(n=5)=>`<div class="skbox" style="padding:0"><div class="skrow" style="padding:var(--s-sm) var(--s-lg)">${SK('80px')}<span style="flex:1"></span>${SK('50px')}${SK('70px')}</div>${Array.from({length:n},(_,i)=>`<div class="skrow" style="padding:var(--s-md) var(--s-lg);border-top:1px solid var(--line)">${SKC(28)}<div style="flex:1;display:flex;flex-direction:column;gap:6px">${SK(['30%','24%','36%','28%','22%'][i%5])}${SK(['40%','34%','44%','30%','38%'][i%5])}</div>${SK('64px','sk','height:26px;border-radius:8px')}${SK('22px')}</div>`).join('')}</div>`;
{const _sb=skBody;skBody=function(k){
 if(k==='rows')return `<div class="skwrap">${SK('120px','skline lg')}${skRows(7)}${skSlow()}</div>`;
 if(k==='agents'||k==='memory'){const hd=k==='agents'?`<div><div class="eyebrow">${esc(curWs().name)}</div><h1 style="margin-top:4px">Agents</h1><p class="t2 muted" style="margin:6px 0 0">Everyone's agents in this workspace. Message any of them to ask what they're doing.</p></div>`:`<div><div class="eyebrow">${esc(curWs().name)}</div><h1 style="margin-top:4px">Memory</h1><p class="t2 muted" style="margin:6px 0 0">What agents are told about this workspace and its boards.</p></div>`;
  return `<div class="skwrap">${hd}${k==='agents'?`<div class="skbox">${SK('140px','skline md')}${SK('100%','sk','height:40px;border-radius:8px')}${SK('80%')}</div>`:''}${skRows(4,30)}${skSlow()}</div>`}
 if(typeof k==='string'&&k.startsWith('settings-')){const tab=k.slice(9),title={members:'Members and roles',webhooks:'Webhooks',audit:'Audit log',exports:'Recent exports'}[tab]||'Settings';
  const body=tab==='members'||tab==='audit'?skTable():tab==='webhooks'||tab==='exports'?skRows(3,32):'';
  return body?`<div style="display:flex;flex-direction:column;gap:var(--s-lg);padding:var(--s-2xl)"><h2 style="margin:0">${title}</h2>${body}${skSlow()}</div>`:_sb('settings')}
 return _sb(k)}}
{const _r=render;render=function(){const out=_r.apply(this,arguments);if(ui.skel&&ui.skel.sidebar){const z=document.querySelector('.side [data-zone="boards"]');if(z)z.innerHTML=[0,1,2,3].map(i=>`<div class="skrow sknav" aria-hidden="true">${SK('8px','sk','height:8px;border-radius:2px')}${SK(['62%','48%','70%','54%'][i])}</div>`).join('')+'<span class="sr" role="status">Loading boards</span>'}return out}}
