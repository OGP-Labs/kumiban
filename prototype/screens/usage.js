// SPDX-License-Identifier: FSL-1.1-MIT
/* ---------- design update 2026-12-29 · cost per card (agent analytics, hosted Pro only) ----------
   Agents report what a turn used with report_usage (the Kumiban plugin does it for Claude Code). Kumiban adds it up per card:
   time in Working, sessions and subagents, tokens in / out / cache, tool calls, model, and an estimated cost.
   Where it shows: a Cost section in the card dialog, and a Cost tab on the Agents page with board and agent roll-ups.
   Who sees what: owners and admins see every agent; members see their own agents only (others are summed into one
   "other agents" line with no breakdown); guests see none of it. Free workspaces see one line and a link to Pro.
   Self-hosted: hidden (the brief scopes it to hosted Pro). Sample numbers are made up and deterministic. */
const usageOn=()=>!S.prefs.selfHost&&!isGuest();
const usagePro=()=>curWs()?.plan==='pro';
const usageMine=a=>isAdmin()||a.owner===S.me;
function _uh(s){let h=2166136261;for(const ch of s)h=Math.imul(h^ch.charCodeAt(0),16777619);return (h>>>0)/4294967296}
// One agent's usage on one card, or null when it sent none (agents that don't call report_usage).
function cardUsage(c,a){if(!a||a.client!=='Claude Code'||S.prefs.noUsage)return null;const r=_uh(c.id+a.id),r2=_uh(a.id+c.id);
 const tin=Math.round(180000+r*2400000),tout=Math.round(tin*(.05+r2*.06)),cache=Math.round(tin*(1.5+r*4));
 const model=S.prefs.unpriced&&a.id==='qa'?'house-model-7b':r2>.7?'claude-sonnet':'claude-opus',price=model==='claude-opus'?{i:15,o:75,c:1.5}:{i:3,o:15,c:.3};
 return {working:Math.round((20+r*260)*60000),sessions:1+Math.floor(r2*3),subagents:Math.floor(r*5),tin,tout,cache,tools:Math.round(40+r*420),model,
  cost:model==='house-model-7b'?0:(tin*price.i+tout*price.o+cache*price.c)/1e6,complete:model!=='house-model-7b'}}
const fmtTok=n=>n>=1e6?(n/1e6).toFixed(n>=1e7?0:1)+'M':n>=1e3?Math.round(n/1e3)+'k':String(n);
const fmtDur=ms=>{const m=Math.round(ms/60000);return m<60?m+' m':Math.floor(m/60)+' h'+(m%60?' '+m%60+' m':'')};
const fmtUsd=v=>'$'+(v<10?v.toFixed(2):Math.round(v).toLocaleString('en-US'));
const sumU=L=>L.reduce((s,u)=>({working:s.working+u.working,sessions:s.sessions+u.sessions,subagents:s.subagents+u.subagents,tin:s.tin+u.tin,tout:s.tout+u.tout,cache:s.cache+u.cache,tools:s.tools+u.tools,cost:s.cost+u.cost,complete:s.complete&&u.complete!==false}),{working:0,sessions:0,subagents:0,tin:0,tout:0,cache:0,tools:0,cost:0,complete:true});
const costCell=u=>u.complete===false&&!u.cost?'<span class="muted" title="No list price for this model, so no estimate">No price</span>':`≈ ${fmtUsd(u.cost)}${u.complete===false?' <span class="muted" title="Part of this used a model with no list price">+ ?</span>':''}`;
const INCOMPLETE='Some usage is from a model with no list price; it counts in tokens and not in the cost.';
const USAGE_NOTE='Estimated from the model’s list price and the tokens the agent reported. Your provider’s bill may differ.';
const USAGE_EMPTY='No usage yet. Agents send it with report_usage after each turn; the Kumiban plugin does this for Claude Code.';
const upsellLine=what=>`<p class="t2 muted ucta">${I.lock}<span>${what} is on Pro: time in Working, tokens, tool calls and an estimated cost for every agent.</span> ${isAdmin()&&BILLING()?`<button type="button" class="lnk2" data-a="settings" data-v="billing">See Pro</button>`:'<span>Ask the owner or an admin.</span>'}</p>`;

// Card dialog section
function usageSection(c){if(!usageOn()||!(c.agents||[]).length)return '';
 const ic=sv('<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',15);
 if(!usagePro())return `<section class="sec2 usec"><span class="ico">${ic}</span><div class="bd"><div class="hd"><h3 class="grow">Cost</h3></div>${upsellLine('Cost per card')}</div></section>`;
 const ags=c.agents.map(agent).filter(Boolean),mine=ags.filter(usageMine),others=ags.filter(a=>!usageMine(a));
 const rows=mine.map(a=>{const u=cardUsage(c,a);return u?`<tr><th scope="row"><span class="uag">${esc(a.name)}</span><span class="t3 muted">${esc(u.model)}</span></th><td>${fmtDur(u.working)}</td><td>${u.sessions}${u.subagents?` <span class="muted">+${u.subagents} sub</span>`:''}</td><td><span title="in / out / cache read">${fmtTok(u.tin)} / ${fmtTok(u.tout)} / ${fmtTok(u.cache)}</span></td><td>${u.tools}</td><td class="num">${costCell(u)}</td></tr>`
  :`<tr class="unone"><th scope="row"><span class="uag">${esc(a.name)}</span></th><td colspan="5" class="muted">${USAGE_EMPTY}</td></tr>`}).join('');
 const us=mine.map(a=>cardUsage(c,a)).filter(Boolean),ot=others.map(a=>cardUsage(c,a)).filter(Boolean),all=sumU([...us,...ot]);
 const oline=ot.length?`<tr class="uoth"><th scope="row" class="muted">${ot.length===1?'1 other agent':ot.length+' other agents'}</th><td colspan="4" class="muted">Only owners and admins see other people’s agents</td><td class="num">≈ ${fmtUsd(sumU(ot).cost)}</td></tr>`:'';
 return `<section class="sec2 usec"><span class="ico">${ic}</span><div class="bd"><div class="hd"><h3 class="grow">Cost</h3>${us.length||ot.length?`<span class="t2"><b>≈ ${fmtUsd(all.cost)}</b> <span class="muted">${all.complete?'estimated':'estimated, incomplete'}</span></span>`:''}</div>
  <div class="utblwrap"><table class="tbl utbl"><thead><tr><th>Agent</th><th>In Working</th><th>Sessions</th><th>Tokens in / out / cache</th><th>Tool calls</th><th class="num">Cost</th></tr></thead><tbody>${rows}${oline}</tbody></table></div>
  ${us.length||ot.length?`<p class="t3 muted unote">${USAGE_NOTE}${all.complete?'':' '+INCOMPLETE}</p>`:''}</div></section>`}
{const _cm=cardModal;cardModal=function(c){const h=_cm(c),s=usageSection(c);if(!s)return h;const k=h.lastIndexOf('<section class="sec2"');if(k<0)return h;const e=h.indexOf('</section>',k)+10;return h.slice(0,e)+s+h.slice(e)}} // last section of the left column

// Agents page · Cost tab
function usageView(){const f=ui.uBy||'board',per=ui.uPer||'30';
 const head=`<div class="row wrap" style="justify-content:space-between;align-items:flex-end"><div><div class="eyebrow">${esc(curWs().name)}</div><h1 style="margin-top:4px">Agents</h1><p class="t2 muted" style="margin:6px 0 0">${isAdmin()?'What agents in this workspace used, per card.':'What your agents used, per card. Owners and admins see every agent.'}</p>
  <div class="seg" role="tablist" aria-label="Agents, memory and cost" style="margin-top:var(--s-md)"><button role="tab" aria-selected="false" data-a="go8" data-v="agents">Agents</button><button role="tab" aria-selected="false" data-a="go8" data-v="memory">Memory</button><button role="tab" aria-selected="true" class="on">Cost</button></div></div></div>`;
 if(!usagePro())return head+`<div class="box uempty"><h3>Cost per card</h3>${upsellLine('Cost per card')}</div>`;
 const cards=W.cards.filter(c=>!c.archived&&vboards().some(b=>b.id===c.board)),scale=per==='month'?.8:1;
 const rec=[];cards.forEach(c=>(c.agents||[]).map(agent).filter(a=>a&&usageMine(a)).forEach(a=>{const u=cardUsage(c,a);if(u)rec.push({c,a,u:{...u,cost:u.cost*scale,working:u.working*scale}})}));
 const tot=sumU(rec.map(r=>r.u));
 const tiles=`<div class="utiles"><div class="box utile"><span class="t3 muted">Estimated cost${tot.complete?'':', incomplete'}</span><b>≈ ${fmtUsd(tot.cost)}</b></div><div class="box utile"><span class="t3 muted">Cards with agent work</span><b>${new Set(rec.map(r=>r.c.id)).size}</b></div><div class="box utile"><span class="t3 muted">Time in Working</span><b>${fmtDur(tot.working)}</b></div><div class="box utile"><span class="t3 muted">Tokens in / out</span><b>${fmtTok(tot.tin)} / ${fmtTok(tot.tout)}</b></div></div>`;
 const ctrl=`<div class="row wrap" style="gap:var(--s-sm);justify-content:space-between"><div class="seg sm" role="tablist" aria-label="Group by">${[['board','By board'],['agent','By agent'],['card','By card']].map(([k,l])=>`<button role="tab" aria-selected="${f===k}" class="${f===k?'on':''}" data-a="uBy" data-v="${k}">${l}</button>`).join('')}</div>
  <div class="seg sm" role="tablist" aria-label="Period">${[['30','Last 30 days'],['month','This month']].map(([k,l])=>`<button role="tab" aria-selected="${per===k}" class="${per===k?'on':''}" data-a="uPer" data-v="${k}">${l}</button>`).join('')}</div></div>`;
 if(!rec.length)return head+tiles.replace(/<b>[^<]*<\/b>/g,'<b>–</b>')+`<div class="box uempty"><h3>No usage yet</h3><p class="t2 muted">${USAGE_EMPTY}</p></div>`;
 const grp=(key,label)=>{const m=new Map();rec.forEach(r=>{const k=key(r);if(!m.has(k))m.set(k,{label:label(r),L:[],cards:new Set()});const g=m.get(k);g.L.push(r.u);g.cards.add(r.c.id)});return [...m.values()].map(g=>({...g,s:sumU(g.L)})).sort((x,y)=>y.s.cost-x.s.cost)};
 const G=f==='board'?grp(r=>r.c.board,r=>esc(board(r.c.board).name)):f==='agent'?grp(r=>r.a.id,r=>esc(r.a.name)):grp(r=>r.c.id,r=>`<button type="button" class="lnk2" data-a="openCard" data-v="${esc(r.c.id)}">${esc(r.c.id)}</button> <span class="muted">${esc(r.c.title)}</span>`);
 const max=Math.max(...G.map(g=>g.s.cost));
 const tbl=`<div class="box utblwrap"><table class="tbl utbl uroll"><thead><tr><th>${f==='board'?'Board':f==='agent'?'Agent':'Card'}</th>${f==='card'?'':'<th>Cards</th>'}<th>In Working</th><th>Sessions</th><th>Tokens in / out / cache</th><th>Tool calls</th><th class="num">Cost</th><th class="ubarh"><span class="sr">Share</span></th></tr></thead><tbody>
  ${G.map(g=>`<tr><th scope="row">${g.label}</th>${f==='card'?'':`<td>${g.cards.size}</td>`}<td>${fmtDur(g.s.working)}</td><td>${g.s.sessions}${g.s.subagents?` <span class="muted">+${g.s.subagents} sub</span>`:''}</td><td>${fmtTok(g.s.tin)} / ${fmtTok(g.s.tout)} / ${fmtTok(g.s.cache)}</td><td>${g.s.tools}</td><td class="num">${costCell(g.s)}</td><td class="ubar"><span style="width:${Math.max(4,Math.round(g.s.cost/max*100))}%"></span></td></tr>`).join('')}</tbody></table></div>`;
 const none=W.agents.filter(a=>usageMine(a)&&a.client!=='Claude Code');
 return head+tiles+ctrl+tbl+`<p class="t3 muted unote">${USAGE_NOTE}${tot.complete?'':' '+INCOMPLETE}${none.length?` ${none.map(a=>esc(a.name)).join(', ')} ${none.length===1?'hasn’t':'haven’t'} sent usage; ${none.length===1?'its':'their'} cards show no cost.`:''}</p>`}
Object.assign(act,{uBy(v){ui.uBy=v;render()},uPer(v){ui.uPer=v;render()}});
// Cost tab next to Agents and Memory (not for guests, not self-hosted)
{const _r=render;render=function(){const o=_r.apply(this,arguments);if(usageOn())document.querySelectorAll('.seg[aria-label="Agents and memory"]').forEach(s=>{if(s.querySelector('[data-v="usage"]'))return;s.setAttribute('aria-label','Agents, memory and cost');s.insertAdjacentHTML('beforeend','<button role="tab" aria-selected="false" data-a="go8" data-v="usage">Cost</button>')});return o}}
