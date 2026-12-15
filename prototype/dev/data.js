// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · dev/data.js · see prototype/README.md
/* ===================== build 5 · patches folded in + v1 approvals (SPEC §11b) ===================== */

/* ---------- data migration for saved prototype state ---------- */
(function(){Object.values(S.data||{}).forEach(w=>{if(!w||!w.agents)return;
 w.agents.forEach(a=>{a.replying=false;delete a.busySince;delete a.replyNote});
 const cc=w.agents.find(a=>a.id==='cc');if(cc&&cc.sessions){const s1=cc.sessions.find(s=>s.id==='s1'),s2=cc.sessions.find(s=>s.id==='s2');
  if(s1&&!s1.task)s1.task='PAY-142 · move webhook retries to a queue worker';if(s2&&!s2.task)s2.task='ONB-21 · copy fixes on the welcome screen';
  if(!cc.sessions.find(s=>s.id==='s4'))cc.sessions.splice(1,0,{id:'s4',repo:'northwind/payments',branch:'mn/refund-fees',task:'PAY-151 · partial refunds',startedAt:Date.now()-3*H,lastSeen:Date.now()-2*H})}
 const qa=w.agents.find(a=>a.id==='qa'),s3=qa&&(qa.sessions||[]).find(s=>s.id==='s3');if(s3&&!s3.task)s3.task='PAY-145 · load tests';
 (w.decisions||[]).forEach(d=>{if(d.origin&&d.origin.repo==='northwind/payments'&&d.origin.branch==='mn/webhook-queue'&&!d.origin.sess)d.origin.sess='s1'})})})();

/* ================= Build 8 (2026-12-11, SPEC §11e) ================= */
/* What the app does since v1.2.0/1.2.1, and the v1.3.0 designs (session chats, memory, links).
   Dev panel › "Build 8 · designs" opens each one. */

/* ---------- seed data (once per workspace, idempotent) ---------- */
(function seed8(){Object.values(S.data||{}).forEach(w=>{if(!w||!w.agents||w.b8)return;w.b8=1;const n=Date.now();
 // decision numbers per workspace (D-12), oldest first
 (w.decisions||[]).slice().sort((a,b)=>a.createdAt-b.createdAt).forEach((d,i)=>{if(!d.num)d.num=i+1});w.decSeq=(w.decisions||[]).length;
 // session statuses and the cards each session works on
 const cc=w.agents.find(a=>a.id==='cc'),qa=w.agents.find(a=>a.id==='qa');
 if(cc&&cc.sessions){const S1=cc.sessions.find(s=>s.id==='s1'),S4=cc.sessions.find(s=>s.id==='s4'),S2=cc.sessions.find(s=>s.id==='s2');
  if(S1)Object.assign(S1,{st:'working',cards:['PAY-142','PAY-137']});if(S4)Object.assign(S4,{st:'ended',cards:['PAY-151'],lastSeen:n-3*H});if(S2)Object.assign(S2,{st:'idle',cards:['ONB-21'],lastSeen:n-6*M})}
 if(qa&&qa.sessions){const S3=qa.sessions.find(s=>s.id==='s3');if(S3)Object.assign(S3,{st:'listening',cards:['PAY-145']})}
 // people on cards (1.2.1)
 const c142=(w.cards||[]).find(c=>c.id==='PAY-142');if(c142&&!c142.people){c142.people=w.users.filter(u=>u.id!==c142.owner&&u.role!=='Guest').slice(0,3).map(u=>u.id)}
 (w.cards||[]).forEach(c=>{c.people=c.people||[]});
 // named checklists (1.2.1): agents keep one per phase
 if(c142&&c142.checklists&&c142.checklists.length<2)c142.checklists.push({id:'clr',title:'Rollout',items:[{id:'r1',t:'Run the worker in staging for a day',done:false},{id:'r2',t:'Switch traffic over behind the flag',done:false},{id:'r3',t:'Remove the old retry code',done:false}],by:'cc'});
 if(c142&&c142.checklists&&c142.checklists[0]&&/^Checklist$/.test(c142.checklists[0].title||''))c142.checklists[0].title='Build';
 // an agent comment that names its session
 if(c142&&c142.comments&&!c142.comments.some(m=>m.sess))c142.comments.push({by:{type:'agent',id:'cc'},sess:'s1',text:'Queue worker is in. Retries now back off **1 → 4 → 16 min**, and the dead-letter list keeps failures for 14 days.\n\n- `webhook_jobs` table added\n- old in-request retries removed',at:n-35*M,files:[]});
 // chat: session threads, picked up, unpicked, memory proposal
 const dm=w.dms=w.dms||{};const ccm=dm.cc=dm.cc||[];
 if(cc&&!ccm.some(m=>m.sess)){
  ccm.push({by:{type:'user',id:w.users[0].id},text:'Can you keep the old retry path behind a flag until Friday?',at:n-26*M,sess:'s1',picked:{sess:'s1',at:n-25*M}});
  ccm.push({by:{type:'agent',id:'cc'},text:'Yes. It’s behind `LEGACY_RETRIES` now, **on** by default until Friday. I’ll flip it on the rollout checklist.',at:n-24*M,sess:'s1'});
  ccm.push({by:{type:'user',id:w.users[0].id},text:'Did the refund fee copy land?',at:n-4*H,sess:'s4'});
  ccm.push({by:{type:'agent',id:'cc'},text:'Yes, in PAY-151. I’m wrapping up this session now.',at:n-3*H-10*M,sess:'s4'});
  ccm.push({kind:'mem',by:{type:'agent',id:'cc'},at:n-12*M,mem:{id:'mp1',title:'Money is stored in minor units',type:'Convention',why:'I found three places converting cents to dollars twice. Agents should keep amounts in minor units (cents) end to end and format only in the UI.',scope:'pay',status:'pending'}});
  ccm.push({by:{type:'user',id:w.users[0].id},text:'When you’re free: is anything blocking the webhook rollout?',at:n-3*M,picked:{sess:'s1',at:n-2*M}})}
 const dx=w.agents.find(a=>a.id==='dx');if(dx){const dxm=dm.dx=dm.dx||[];if(!dxm.some(m=>m.kind==='unpicked')){dxm.push({by:{type:'user',id:w.users[0].id},text:'Can you check the new empty states against the brand colours?',at:n-22*M});dxm.push({kind:'unpicked',by:{type:'agent',id:'dx'},at:n-7*M})}}
 // decision threads: picked up, handed, adopted
 const d1=(w.decisions||[]).find(d=>d.id==='d1');if(d1&&d1.thread&&!d1.thread.some(t=>t.b8)){d1.thread.push({sys:true,b8:1,by:{type:'agent',id:'cc'},text:'Picked up by Claude Code · Marek · Payments v2 · northwind/payments · mn/webhook-queue',at:n-8*M})}
 const dOld=(w.decisions||[]).find(d=>d.status==='resolved'&&d.from&&d.from.type==='agent'&&d!==d1);if(dOld&&dOld.thread&&!dOld.thread.some(t=>t.b8)){dOld.thread.push({sys:true,b8:1,hand:1,by:{type:'user',id:w.users[0].id},text:`Handed to Test runner by ${w.users[0].name}`,at:n-50*M},{sys:true,b8:1,by:{type:'agent',id:'qa'},text:'Picked up by Test runner · Payments v2 · northwind/payments · ci/load-test',at:n-48*M})}
 // shared memory
 w.memory=w.memory||[
  {id:'m1',title:'Ask before changing the database schema',type:'Rule',why:'Migrations run on deploy and are hard to undo. A person reviews every schema change.',scope:'ws',by:{type:'user',id:w.users[0].id},at:n-9*D,on:true},
  {id:'m2',title:'Use the PR template and link the card',type:'Convention',why:'Reviewers find the card from the PR. “PAY-142” in the title is enough.',scope:'ws',by:{type:'agent',id:'cc'},at:n-4*D,on:true},
  {id:'m3',title:'Webhook retries live in the queue worker',type:'Fact',why:'Since PAY-142, retries no longer run in the request. Change retry timing in worker/retry.ts.',scope:'pay',by:{type:'agent',id:'cc'},at:n-1*D,on:true},
  {id:'m4',title:'Run the load tests before touching rate limits',type:'Rule',why:'Rate-limit changes have caused two incidents this year.',scope:'pay',by:{type:'user',id:(w.users[1]||w.users[0]).id},at:n-14*D,on:false}];
 // agent workflow and adoption on Payments v2
 const pay=(w.boards||[]).find(b=>b.id==='pay');if(pay){pay.adoptSame=pay.adoptSame??true;pay.adoptOthers=pay.adoptOthers??false}
})})();

// Build 10: one memory entry of each new type (Lesson, Feedback)
(function(){Object.values(S.data||{}).forEach(w=>{if(!w||!w.memory||w.b10m)return;w.b10m=1;if(!(w.boards||[]).some(b=>b.id==='pay'))return;
 w.memory.push({id:'m5',title:'Staging resets every night at 02:00 UTC',type:'Lesson',why:'A test run that crossed the reset failed for no reason. Start long runs after 02:30.',scope:'pay',by:{type:'agent',id:'qa'},at:Date.now()-2*D,on:true},
  {id:'m6',title:'Keep pull request descriptions short',type:'Feedback',why:'Reviewers asked for what changed and how to test it, in under ten lines.',scope:'ws',by:{type:'user',id:w.users[0].id},at:Date.now()-3*D,on:true})})})();
// Build 11: the working agent's note on its card (card face status line)
(function(){Object.values(S.data||{}).forEach(w=>{if(!w||w.b11n)return;w.b11n=1;const cc=(w.agents||[]).find(a=>a.id==='cc');const s=cc&&(cc.sessions||[]).find(x=>x.id==='s1');if(s)s.note='Writing tests · 7 of 12 files'})})();
// Build 11: card log lines written by an agent carry the agent, so its row shows its picture
(function(){Object.values(S.data||{}).forEach(w=>{if(!w||w.b11l)return;w.b11l=1;(w.cards||[]).forEach(c=>(c.log||[]).forEach(l=>{if(l.by)return;const a=(w.agents||[]).filter(a=>l.t.startsWith(a.name+' ')).sort((x,y)=>y.name.length-x.name.length)[0];if(a)l.by={type:'agent',id:a.id}}))})})();
// Build 11: an agent question with links, and one with no options
(function(){Object.values(S.data||{}).forEach(w=>{if(!w||w.b11d||!w.decisions)return;w.b11d=1;const d=w.decisions.find(x=>x.from&&x.from.type==='agent'&&x.status==='open');if(d)d.links=[{title:'Retry policy draft',url:'https://docs.northwind.example/payments/retry-policy'},{title:'Pull request #488',url:'https://github.com/northwind/payments/pull/488'}]})})();

// Build 11 seed: approvals carry who approved
(function(){Object.values(S.data||{}).forEach(w=>{if(!w||!w.memory||w.b11m)return;w.b11m=1;w.memory.forEach(m=>{if(m.by&&m.by.type==='agent'&&!m.approvedBy)m.approvedBy=(w.users.find(u=>u.role==='Owner')||w.users[0]).id})})})();
