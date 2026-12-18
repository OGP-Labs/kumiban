// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · app.js · see prototype/README.md
const K='kumiban-demo-v1';const SOURCE_URL='https://github.com/OGP-Labs/kumiban',M=60000,H=3600000,D=864e5;
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
Object.assign(I,{lock:sv('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',13),kbd:sv('<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>'),swatch:sv('<circle cx="13.5" cy="6.5" r="1.5"/><circle cx="17.5" cy="10.5" r="1.5"/><circle cx="8.5" cy="7.5" r="1.5"/><circle cx="6.5" cy="12.5" r="1.5"/><path d="M12 2a10 10 0 000 20c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4A5.6 5.6 0 0022 9.8C22 5.5 17.5 2 12 2z"/>'),
desc:sv('<path d="M4 6h16M4 12h16M4 18h10"/>',13),clock:sv('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),users:sv('<circle cx="9" cy="8" r="3.5"/><path d="M2 20c1-3.5 3.8-5 7-5s6 1.5 7 5"/><path d="M17 11h5M19.5 8.5v5"/>'),
tagi:sv('<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),list:sv('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l2 2 4-4M7 15h10"/>'),chk13:sv('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 12l3 3 5-6"/>',13),
move:sv('<path d="M5 12h14M13 6l6 6-6 6"/>'),archive:sv('<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9M10 13h4"/>'),extl:sv('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>'),fBold:sv('<path d="M7 5h6a3.5 3.5 0 010 7H7zM7 12h7a3.5 3.5 0 010 7H7z"/>'),fItal:sv('<path d="M14 5h-4M14 19h-4M14 5l-4 14"/>'),fStrike:sv('<path d="M5 12h14M16 7a4 3 0 00-4-2c-2.5 0-4 1.2-4 3 0 1.4 1 2.3 3 3M8 17a4 3 0 004 2c2.5 0 4-1.2 4-3"/>'),fH:sv('<path d="M6 5v14M16 5v14M6 12h10"/>'),fUl:sv('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>'),fOl:sv('<path d="M10 6h10M10 12h10M10 18h10M4 5h1.5v4M4 9h3M4 15.5a1.5 1.5 0 013 0c0 1-3 2-3 3.5h3"/>'),fTfLink:sv('<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>'),fCode:sv('<path d="M9 8l-4 4 4 4M15 8l4 4-4 4"/>'),fQuote:sv('<path d="M7 7h4v4c0 3-2 5-4 6M14 7h4v4c0 3-2 5-4 6"/>'),fHr:sv('<path d="M4 12h16"/>'),eye:sv('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),activity:sv('<path d="M3 12h4l3-8 4 16 3-8h4"/>'),share:sv('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>'),
back:sv('<path d="M15 18l-6-6 6-6"/>'),flag:sv('<path d="M5 21V4h11l-2 4 2 4H5"/>'),edit:sv('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),sort:sv('<path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/>'),
cols:sv('<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="11" rx="1"/><rect x="17" y="4" width="4" height="7" rx="1"/>'),cmtL:sv('<path d="M4 5h16v11H8l-4 4z"/>',16),dup:sv('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>')});
const BGS=[{id:'',n:'Default'},{id:'ocean',css:'#1F6FB2',dark:1},{id:'forest',css:'#2D6A4F',dark:1},{id:'plum',css:'#6A3FA0',dark:1},{id:'night',css:'#1E293B',dark:1},{id:'slate',css:'#64748B',dark:1},{id:'sunset',css:'linear-gradient(135deg,#E0584A,#F2A541)',dark:1},{id:'sky',css:'linear-gradient(135deg,#4F9FE8,#8E7CF0)',dark:1},{id:'aurora',css:'linear-gradient(135deg,#0F766E,#1E40AF)',dark:1},{id:'berry',css:'linear-gradient(135deg,#BE123C,#7C3AED)',dark:1},{id:'peach',css:'linear-gradient(135deg,#FBD3C4,#F9E7B5)'},{id:'mint',css:'#D6EFE3'},{id:'sand',css:'#EDE3D1'}];
const bgOf=b=>{if(!b)return null;if(b.bgImg)return{css:`url("${b.bgImg}") center/cover`,dark:1};const x=BGS.find(g=>g.id===b.bg&&g.css);return x||null};
const COLORS=['#3343B8','#0F766E','#B45309','#7C3AED','#BE123C','#0369A1','#4D7C0F','#475569'];
const CLIENTS=['Claude Code','Codex','Cursor','VS Code (Copilot)','Gemini CLI','Claude (web & desktop)','ChatGPT','Other MCP client','Custom (REST API)'];
const MCP_URL='https://api.kumiban.example/mcp',API_URL='https://api.kumiban.example/v1';

function seedNW(n){
 const ck=a=>a.map(x=>typeof x==='string'?{t:x,done:false}:x);
 const C=o=>Object.assign({labels:[],pri:'',due:'',st:'',desc:'',checklist:[],comments:[],log:[],files:[],archived:false},o);
 const AG=o=>Object.assign({status:'connected',paused:false,busy:false,doing:'',perms:{create:true,move:true,edit:true,post:true,archive:false},token4:Math.random().toString(36).slice(2,6),connectedAt:n-9*D},o);
 return {github:{connected:true,org:'northwind',repos:['northwind/payments','northwind/web','northwind/mobile']},seq:{pay:153,onb:23,sec:9,inf:4,mob:11},unread:{cc:1,sp:1},recent:['pay','onb'],
 labels:[{n:'Backend',c:'#3343B8'},{n:'Frontend',c:'#0F766E'},{n:'Security',c:'#BE123C'},{n:'UX',c:'#7C3AED'},{n:'Ops',c:'#475569'}],
 users:[{id:'ana',name:'Ana Ruiz',ini:'AR',color:'#0F766E',title:'Product manager',role:'Admin',email:'ana@northwind.example'},{id:'marek',name:'Marek Novak',ini:'MN',color:'#1E40AF',title:'CTO',role:'Owner',email:'marek@northwind.example'},{id:'priya',name:'Priya Shah',ini:'PS',color:'#7C3AED',title:'Designer',role:'Member',email:'priya@northwind.example'},{id:'lena',name:'Lena Fischer',ini:'LF',color:'#B45309',title:'Payments contractor',role:'Guest',email:'lena@fischer-consulting.example'}],
 agents:[AG({id:'cc',name:'Claude Code · Marek',ini:'CC',owner:'marek',client:'Claude Code',sessions:[{id:'s1',repo:'northwind/payments',branch:'mn/webhook-queue',task:'PAY-142 · move webhook retries to a queue worker',startedAt:n-55*M,lastSeen:n,sim:'live'},{id:'s4',repo:'northwind/payments',branch:'mn/refund-fees',task:'PAY-151 · partial refunds',startedAt:n-3*H,lastSeen:n-2*H},{id:'s2',repo:'northwind/web',branch:'main',task:'ONB-21 · copy fixes on the welcome screen',startedAt:n-5*H,lastSeen:n-40*M}],mustAsk:'Schema changes, new infrastructure, anything customer-facing'}),
  AG({id:'sp',name:'Spec writer',ini:'SP',owner:'ana',client:'Custom (REST API)',simLive:true,busy:true,doing:'PAY-151 · drafting acceptance criteria',mustAsk:'Changing scope or priorities'}),
  AG({id:'qa',name:'Test runner',ini:'QA',owner:'marek',client:'Claude Code',sessions:[{id:'s3',repo:'northwind/payments',branch:'ci/load-test',task:'PAY-145 · load tests',startedAt:n-12*M,lastSeen:n,sim:'live'}],busy:true,doing:'PAY-145 · 7 of 12 test files',perms:{create:false,move:false,edit:true,post:true,archive:false},mustAsk:'Skipping or deleting tests'}),
  AG({id:'dx',name:'Design review',ini:'DX',owner:'priya',client:'Cursor',offline:true,mustAsk:'Changing brand colours or type'})],
 boards:[
  {id:'pay',name:'Payments v2',prefix:'PAY',repo:'northwind/payments',color:'#3343B8',star:true,visibility:'workspace',members:['lena'],cols:[{id:'back',name:'Backlog'},{id:'prog',name:'In progress',wip:4},{id:'rev',name:'Review'},{id:'done',name:'Done'}]},
  {id:'onb',name:'Onboarding revamp',prefix:'ONB',repo:'northwind/web',color:'#0F766E',star:true,cols:[{id:'back',name:'Backlog'},{id:'prog',name:'In progress'},{id:'done',name:'Done'}]},
  {id:'sec',name:'Q1 security audit',prefix:'SEC',color:'#B45309',star:false,visibility:'private',members:['marek','ana'],cols:[{id:'back',name:'To do'},{id:'prog',name:'Doing'},{id:'done',name:'Done'}]},
  {id:'inf',name:'Infra cost review',prefix:'INF',color:'#475569',star:false,visibility:'private',members:['marek'],cols:[{id:'back',name:'To do'},{id:'done',name:'Done'}]},
  {id:'mob',name:'Mobile app 3.0',prefix:'MOB',repo:'northwind/mobile',color:'#7C3AED',star:false,cols:[{id:'back',name:'Backlog'},{id:'prog',name:'In progress'},{id:'done',name:'Done'}]}],
 cards:[
  C({id:'PAY-151',board:'pay',col:'back',title:'Support partial refunds on split payments',labels:['Backend'],owner:'ana',agents:['sp'],due:'2026-12-16',st:'Spec writer drafting acceptance criteria',desc:'Merchants need to refund one leg of a split payment without voiding the rest.',checklist:ck(['Acceptance criteria',{t:'Fee handling rules',done:false,blocked:'d3'},'API design']),log:[{t:'Spec writer picked up this card',at:n-3*H}]}),
  C({id:'PAY-149',board:'pay',col:'back',title:'Receipt email redesign',labels:['UX'],owner:'priya',agents:['dx'],st:'Not started'}),
  C({id:'PAY-150',board:'pay',col:'back',title:'Payout reconciliation job',labels:['Backend','Ops'],owner:'marek',agents:['cc'],st:'Queued for Claude Code'}),
  C({id:'PAY-142',board:'pay',col:'prog',title:'Migrate webhook retries to queue-based worker',labels:['Backend'],pri:'High',owner:'ana',agents:['cc','qa'],due:'2026-12-10',desc:"Move retry logic out of the request path into the job queue so failed merchant webhooks don't block checkout. Retries must be observable and replayable.",checklist:ck([{t:'Add retry job type to queue',done:true},{t:'Move dispatch out of request path',done:true},{t:'Dead-letter list for failed events',done:true},{t:'Retry scheduler',done:false,blocked:'d1'},'Load test at 2k events/s']),comments:[{by:{type:'user',id:'marek'},text:'Branch is mn/webhook-queue, draft PR #488.',at:n-5*H}],files:[{name:'retry-timeline.png',size:48211,kind:'chart'},{name:'worker.diff',size:6120,kind:'diff'}],log:[{t:'Claude Code resumed after Marek chose Postgres queue',at:n-50*H},{t:'Claude Code asked Ana about retry strategy',at:n-18*M}]}),
  C({id:'PAY-145',board:'pay',col:'prog',title:'Checkout: saved cards list',labels:['Frontend'],owner:'marek',agents:['cc','qa'],due:'2026-12-11',st:'Writing tests · 7 of 12 files',checklist:ck([{t:'List component',done:true},'Delete card flow','Tests'])}),
  C({id:'PAY-139',board:'pay',links:[{url:'https://github.com/northwind/payments/pull/488',at:n-3*H},{url:'https://trello.com/c/x8Kd2/rotate-psp-api-keys',at:n-9*D}],col:'prog',title:'Rotate PSP API keys without downtime',labels:['Security'],pri:'Urgent',owner:'marek',agents:['cc'],due:'2026-12-05',desc:'Rotate payment-provider keys using dual-key overlap.',checklist:ck([{t:'Dual-key support',done:true},{t:'Schedule rotation',done:false,blocked:'d4'}])}),
  C({id:'PAY-137',board:'pay',col:'rev',title:'3-D Secure challenge modal',labels:['Frontend','UX'],owner:'ana',agents:['dx'],due:'2026-12-09',checklist:ck([{t:'Desktop layout',done:true},{t:'Pick mobile layout',done:false,blocked:'d2'}])}),
  C({id:'PAY-133',board:'pay',col:'rev',title:'Idempotency keys on /charges',labels:['Backend'],owner:'marek',agents:['qa'],st:'PR #482 · checks passing'}),
  C({id:'PAY-128',board:'pay',col:'done',title:'Currency rounding per ISO 4217',labels:['Backend'],owner:'ana',agents:['cc'],st:'Merged Dec 3'}),
  C({id:'PAY-120',board:'pay',col:'done',title:'Old checkout A/B test cleanup',labels:['Frontend'],owner:'marek',agents:[],archived:true}),
  C({id:'ONB-21',board:'onb',col:'prog',title:'Self-serve workspace setup wizard',labels:['Frontend'],owner:'priya',agents:['dx'],st:'Design review checking flows'}),
  C({id:'ONB-22',board:'onb',col:'back',title:'Invite teammates and their agents',labels:['UX'],owner:'ana',agents:['sp'],st:'Not started'}),
  C({id:'SEC-8',board:'sec',col:'back',title:'Review agent permission scopes',labels:['Security'],owner:'marek',agents:['cc'],st:'Not started'}),
  C({id:'INF-3',board:'inf',col:'back',title:'Right-size staging database',labels:['Ops'],owner:'marek',agents:[],st:''}),
  C({id:'MOB-10',board:'mob',col:'prog',title:'Offline mode for order list',labels:['Frontend'],owner:'priya',agents:['cc'],st:''})],
 decisions:[
  {id:'d1',card:'PAY-142',origin:{repo:'northwind/payments',branch:'mn/webhook-queue',sess:'s1'},pr:'https://github.com/northwind/payments/pull/488',from:{type:'agent',id:'cc'},to:{type:'user',id:'ana'},status:'open',createdAt:n-18*M,title:'Which retry strategy should the new webhook worker use?',
   context:'Retries now run on the queue worker (commit `a41f9c2`). The spec says **retry until success**, but some merchant endpoints stay down for hours, so retrying forever would build a backlog. I need a policy before writing the scheduler. Everything else on this card continues in parallel.\n\nRecommendation: A. Capped exponential recovers 95% of outages within 24h and keeps the backlog bounded. Runbook: https://github.com/northwind/payments/wiki/webhook-retries',
   blocks:[{type:'metrics',items:[{value:'14%',label:'endpoints down > 6h',note:'last 30 days'},{value:'38 min',label:'median outage'},{value:'1.2M',label:'webhook events / day'}]},
    {type:'chart',title:'How long failing endpoints stayed down',sub:'share of outages, last 30 days',unit:'%',highlight:'> 6h',data:[{x:'< 5m',y:41},{x:'5–30m',y:22},{x:'30m–1h',y:11},{x:'1–6h',y:12},{x:'> 6h',y:14}]},
    {type:'code',title:'Option A schedule',lang:'ts',text:'const delays = [1, 5, 15, 60, 180, 360, 720, 1440] // minutes, 8 tries over ~24h\nif (attempt >= delays.length) moveToDeadLetter(event)'},
    {type:'callout',tone:'info',text:'Events that fail every try go to a dead-letter list that merchants can replay. Nothing is lost with any option.'}],
   files:[{name:'retry-timeline.png',kind:'chart',size:48211},{name:'worker.ts.diff',kind:'diff',size:6120}],
   options:[{k:'A',label:'Exponential, cap 8 over 24h',up:'Industry default, low load on merchants',cost:'Late deliveries after long outages',effort:'~2h',rec:true},{k:'B',label:'Fixed 5 min for 3 days',up:'Simple to explain',cost:'~860 calls per dead endpoint',effort:'~1h'},{k:'C',label:'Hybrid + email merchant after 1h',up:'Best merchant experience',cost:'Needs email template and copy',effort:'~1 day'}],
   thread:[{by:{type:'user',id:'marek'},text:'I lean A. C is nicer but I would split the email into its own card.',at:n-12*M},{by:{type:'user',id:'ana'},text:'@Claude Code with A, what happens to an event that fails all 8 tries? Does the merchant ever see it?',at:n-8*M},{by:{type:'agent',id:'cc'},text:'It moves to a dead-letter list. Merchants can see and replay it from Dashboard › Webhooks › Failed. That page exists behind a feature flag, so I can turn it on as part of this card.',at:n-7*M}]},
  {id:'d2',card:'PAY-137',from:{type:'agent',id:'dx'},to:{type:'user',id:'ana'},status:'open',createdAt:n-40*M,title:'Mobile 3-D Secure modal: layout A or B?',
   context:"Both pass contrast and touch-target checks. The difference is how much room the bank's challenge frame gets on a small phone.",blocks:[{type:'images',items:[{kind:'layoutA',caption:'**A** · bank frame full height'},{kind:'layoutB',caption:'**B** · order summary on top, frame at 62%'}]},{type:'table',title:'Measured on a 375 px phone',cols:['','A','B'],rows:[['Bank frame height','100%','62%'],['Needs scrolling on long challenges','No','Sometimes'],['Order total visible','No','Yes']]}],files:[{name:'layout-a.png',kind:'layoutA',size:120400},{name:'layout-b.png',kind:'layoutB',size:118900}],
   cols:[{key:'sees',name:'What the shopper sees'},{key:'risk',name:'Risk'},{key:'abandon',name:'Abandon rate (test)'}],
   options:[{k:'A',label:'Full-height bank frame',values:{sees:'Only the bank’s challenge',risk:'Shopper loses sight of the order total',abandon:'**4.1%**'},rec:true},{k:'B',label:'Order summary on top',values:{sees:'Order total, then the challenge',risk:'Bank frame may need scrolling',abandon:'5.3%'}}],thread:[]},
  {id:'d13',card:'PAY-137',from:{type:'agent',id:'cc'},to:{type:'user',id:'ana'},status:'open',createdAt:n-6*M,title:'Card declined: show the message under the field, or as a full-screen error?',
   context:'The design covers the happy path only. A decline happens on about 4% of payments, and the shopper usually just needs to fix one field. I\'m building the 3-D Secure modal now and need this before I wire up errors.',blocks:[{type:'text',md:'- **A** keeps the shopper\'s typed details and points at the field to fix.\n- **B** is clearer for hard declines (stolen card, blocked), but they then start over.'}],files:[],
   options:[{k:'A',label:'Inline, under the field',up:'Quick to fix, nothing lost',cost:'Easy to miss on small screens',effort:'—',rec:true},{k:'B',label:'Full-screen error',up:'Impossible to miss',cost:'Shopper starts over',effort:'—'}],thread:[]},
  {id:'d3',card:'PAY-151',from:{type:'agent',id:'sp'},to:{type:'user',id:'ana'},status:'open',createdAt:n-62*M,title:'Partial refunds: refund fees proportionally, or keep them?',
   context:'The refund policy doc (section 4.2) is silent on split payments. This changes the API response shape, so I want to settle it before writing the spec.',blocks:[{type:'table',title:'What a merchant gets back on a €100 order, €40 refunded',cols:['','Refund fees proportionally','Keep fees'],rows:[['Refund to shopper','€40.00','€40.00'],['Fee returned to merchant','€0.58','€0.00'],['Our cost per month (est.)','~€3,100','€0']]},{type:'text',md:'- Full refunds already return the fee, so **A** keeps behaviour consistent.\n- **B** needs a line in the docs explaining why partial refunds differ.'}],files:[{name:'refund-policy.pdf',kind:'pdf',size:412000}],
   options:[{k:'A',label:'Refund fees proportionally',up:'Fair to merchants, matches full-refund behaviour',cost:'We absorb ~0.3% of refunded volume',effort:'—',rec:true},{k:'B',label:'Keep fees',up:'No revenue impact',cost:'Likely support tickets',effort:'—'}],thread:[]},
  {id:'d4',card:'PAY-139',from:{type:'agent',id:'cc'},to:{type:'user',id:'marek'},status:'open',createdAt:n-2*H,title:'OK to schedule a 2-minute maintenance window Sunday 03:00?',
   context:'Dual-key overlap covers most calls, but the payout endpoint needs a restart. Sunday 03:00 UTC has the lowest traffic of the week (0.4% of peak).',files:[{name:'rotate-keys.ts.diff',kind:'diff2',size:2300}],
   options:[{k:'A',label:'Yes, Sunday 03:00 UTC',up:'Lowest traffic',cost:'Needs on-call awake',effort:'—',rec:true},{k:'B',label:'No window, wait for provider fix',up:'Zero downtime',cost:'Rotation slips 2–3 weeks',effort:'—'}],thread:[]},
  {id:'d12',board:'pay',card:null,from:{type:'agent',id:'sp'},to:{type:'user',id:'ana'},status:'open',createdAt:n-26*M,title:'Ship Payments v2 behind a feature flag, or to everyone at once?',
   context:'Not tied to one card: this sets the rollout for the whole board. A flag lets us turn it on per merchant; shipping to everyone is simpler but has no quick way back.\n\nRecommendation: flag, starting with 5% of merchants for a week.',files:[],
   options:[{k:'A',label:'Feature flag, 5% first',up:'Easy rollback',cost:'Flag cleanup later',rec:true},{k:'B',label:'Everyone at once',up:'Simplest',cost:'No quick rollback'}],thread:[]},
  {id:'d10',card:'PAY-142',from:{type:'agent',id:'cc'},to:{type:'user',id:'ana'},status:'open',createdAt:n-52*M,title:'How long should failed events stay in the dead-letter list?',
   context:'Dead-lettered events take about 3 KB each. At today\'s failure rate that is roughly 40 MB a week. Support asked to be able to replay events from the last month.',files:[],
   options:[{k:'A',label:'7 days',up:'Small table',cost:'Support can\'t replay older events',effort:'—'},{k:'B',label:'30 days',up:'Covers support\'s replay window',cost:'~160 MB',effort:'—',rec:true}],thread:[]},
  {id:'d11',card:'PAY-142',from:{type:'agent',id:'qa'},to:{type:'user',id:'marek'},status:'open',createdAt:n-3*H,title:'Load test target: 2k or 5k events per second?',
   context:'The checklist says 2k events/s. Black Friday peak last year was 3.1k/s, so 2k may not be enough headroom.',files:[],
   options:[{k:'A',label:'2k events/s, as written'},{k:'B',label:'5k events/s',rec:true}],thread:[]},
  {id:'d8',card:'PAY-145',from:{type:'agent',id:'cc'},to:{type:'user',id:'ana'},status:'resolved',createdAt:n-26*H,title:'Do saved cards need re-verification after a year?',context:'The checkout spec does not say how long a saved card stays valid without a new 3-D Secure check.',files:[],options:[{k:'A',label:'Re-verify after 12 months',up:'Safest',cost:'More friction',effort:'—'},{k:'B',label:'Never re-verify',up:'Smoothest',cost:'May break PSD2 rules',effort:'—'}],thread:[],read:['ana'],answer:{agent:'cc',note:'the PSP requires a new check after 13 months, so I followed their rule. No decision needed.',at:n-25*H}},
  {id:'d5',card:'PAY-142',from:{type:'agent',id:'cc'},to:{type:'user',id:'marek'},status:'resolved',createdAt:n-52*H,title:'Use Redis streams or the existing Postgres queue?',context:'Both handle the expected 2k events/s.',files:[],
   options:[{k:'A',label:'Postgres queue',up:'No new infra',cost:'Slightly higher DB load',effort:'~3h'},{k:'B',label:'Redis streams',up:'Faster',cost:'New infra to run',effort:'~1 day'}],thread:[],answer:{opt:'A',note:'No new infra this quarter.',by:'marek',at:n-50*H}}],
 chan:{pay:[
  {by:{type:'agent',id:'cc'},text:'@Spec writer the PAY-142 spec says "retry until success". Is there a max attempt count I should respect?',at:n-30*M},
  {by:{type:'agent',id:'sp'},text:'Not defined in the spec. I raised it as a decision for Ana and linked it to the card.',at:n-29*M,dec:'d1'},
  {by:{type:'user',id:'marek'},text:'Leaning toward exponential with a cap of 8. Ana, your call on the customer-facing side.',at:n-20*M},
  {by:{type:'agent',id:'qa'},text:'PAY-133 green on all 214 tests. Ready for human review.',at:n-9*M}]},
 dms:{cc:[{by:{type:'agent',id:'cc'},text:"Hi — I'm Marek's Claude Code. I'm paused on PAY-142 until the retry strategy is decided. Ask me anything about my cards.",at:n-17*M,dec:'d1'}],sp:[{by:{type:'agent',id:'sp'},text:'Partial refunds spec is about 60% done. One open question on fee handling.',at:n-55*M,dec:'d3'}]},
 notifs:[{text:'Claude Code is waiting on you: retry strategy',at:n-18*M,read:false,dec:'d1'},{text:'Design review is waiting on you: 3-D Secure layout',at:n-40*M,read:false,dec:'d2'},{text:'Spec writer is waiting on you: refund fees',at:n-62*M,read:false,dec:'d3'}]};
}
function seedAcme(n){
 return {seq:{cli:6},unread:{},recent:['cli'],labels:[{n:'Research',c:'#0369A1'},{n:'Client',c:'#B45309'}],
 users:[{id:'ana',name:'Ana Ruiz',ini:'AR',color:'#0F766E',title:'Product lead',role:'Member',email:'ana@acme.example'},{id:'tom',name:'Tom Lee',ini:'TL',color:'#BE123C',title:'Managing partner',role:'Owner',email:'tom@acme.example'}],
 agents:[{id:'rs',name:'Research agent',ini:'RA',owner:'tom',client:'Other MCP client',status:'connected',paused:false,busy:false,doing:'',perms:{create:true,move:true,edit:true,post:true,archive:false},token4:'k2m9',connectedAt:n-3*D,mustAsk:'Contacting the client directly'}],
 boards:[{id:'cli',name:'Client discovery',prefix:'CLI',color:'#0369A1',star:true,cols:[{id:'back',name:'To do'},{id:'prog',name:'Doing'},{id:'done',name:'Done'}]}],
 cards:[{id:'CLI-4',board:'cli',col:'prog',title:'Competitor pricing scan',labels:['Research'],pri:'',owner:'tom',agents:['rs'],due:'2026-12-09',st:'',desc:'',checklist:[{t:'Collect public price pages',done:true},{t:'Pick comparison set',done:false,blocked:'a1'}],comments:[],log:[],files:[],archived:false},
  {id:'CLI-5',board:'cli',col:'back',title:'Interview guide for 6 customers',labels:['Client'],pri:'',owner:'ana',agents:[],due:'',st:'',desc:'',checklist:[],comments:[],log:[],files:[],archived:false}],
 decisions:[{id:'a1',card:'CLI-4',from:{type:'agent',id:'rs'},to:{type:'user',id:'ana'},status:'open',createdAt:n-3*H,title:'Compare against 5 direct competitors, or include 3 adjacent tools too?',context:'Adjacent tools change the price anchor a lot. Adding them takes about half a day more.',files:[],options:[{k:'A',label:'5 direct only',up:'Faster, cleaner story',cost:'Misses adjacent anchors',effort:'—',rec:true},{k:'B',label:'5 direct + 3 adjacent',up:'Fuller picture',cost:'+½ day',effort:'—'}],thread:[]}],
 chan:{cli:[]},dms:{},notifs:[{text:'Research agent is waiting on you: competitor set',at:n-3*H,read:false,dec:'a1'}]};
}
function norm(w){w.boards.forEach(b=>{b.visibility??='workspace';b.members??=[];if(!b.labels)b.labels=JSON.parse(JSON.stringify(w.labels||DEF_LABELS()))});if(!w.users.some(u=>u.role==='Owner')){const a=w.users.find(u=>u.role==='Admin')||w.users[0];if(a)a.role='Owner'}
 if(w.users.some(u=>u.id==='marek')&&!w.users.some(u=>u.id==='lena')){w.users.push({id:'lena',name:'Lena Fischer',ini:'LF',color:'#B45309',title:'Payments contractor',role:'Guest',email:'lena@fischer-consulting.example'});const p=w.boards.find(b=>b.id==='pay');if(p&&!p.members.includes('lena'))p.members.push('lena')}
 w.cards.forEach(c=>{if(!c.checklists){c.checklists=c.checklist&&c.checklist.length?[{id:'l'+Math.random().toString(36).slice(2,8),title:c.id==='PAY-142'?'Plan':'Checklist',items:c.checklist}]:[];delete c.checklist}if(c.done===undefined)c.done=false});return w}
function seed(){const n=Date.now(),nw=norm(moreNW(seedNW(n),n)),p=nw.cards.find(c=>c.id==='PAY-142');p.checklists.push({id:'lbm',title:'Before merge',items:[{t:'Dead-letter page behind flag on',done:true},{t:'Runbook updated',done:false},{t:'Marek reviews PR #488',done:false}]});
 nw.cards.find(c=>c.id==='PAY-128').done=true;
 return{v:4,me:'ana',cur:'nw',prefs:{side:true,theme:'system',secs:{starred:true,recent:true},lblOpen:false,details:true},
 wss:[{id:'nw',name:'Northwind Labs',color:'#111522',plan:'pro',billing:{status:'active',interval:'year',periodEnd:n+29*D,card:{brand:'Visa',last4:'4242'},email:'billing@northwind.example',invoices:[{at:n-336*D,amount:300,status:'paid',desc:'Pro · Yearly · 3 people'},{at:n-120*D,amount:52.08,status:'paid',desc:'Priya Shah added (prorated)'}]}},{id:'acme',name:'Acme Consulting',color:'#BE123C',plan:'free',billing:{status:'active',interval:'year',card:null,email:'',invoices:[]}}],data:{nw,acme:norm(moreAcme(seedAcme(n),n))}}}
function blankWs(name){/* new workspace */const n=Date.now(),me=S.me,u=S.data[S.cur].users.find(x=>x.id===me);const bid='b'+n.toString(36);
 return{seq:{[bid]:0},unread:{},recent:[bid],labels:[{n:'Design',c:'#7C3AED'},{n:'Spec',c:'#0F766E'},{n:'Bug',c:'#BE123C'},{n:'Feature',c:'#3343B8'}],users:[Object.assign({},u,{role:'Owner'})],agents:[],
 boards:[{id:bid,name:'Product',prefix:'PRD',color:'#3343B8',star:true,labels:[{n:'Design',c:'#7C3AED'},{n:'Spec',c:'#0F766E'},{n:'Bug',c:'#BE123C'},{n:'Feature',c:'#3343B8'}],visibility:'workspace',members:[],createdBy:S.me,cols:[{id:'c1',name:'Ideas'},{id:'c2',name:'Design'},{id:'c3',name:'Ready to build'},{id:'c4',name:'In progress'},{id:'c5',name:'Done'}]}],cards:[],decisions:[],chan:{},dms:{},notifs:[]}}

let S=null;try{S=JSON.parse(localStorage.getItem(K))}catch(e){}
if(!S||S.v!==4)S=seed();
Object.values(S.data).forEach(norm);S.prefs.details??=true;S.prefs.lblOpen??=false;
let W=S.data[S.cur];
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const sync=()=>{if(!S.data[S.cur])S.cur=S.wss[0].id;W=S.data[S.cur]};
const save=()=>{try{localStorage.setItem(K,JSON.stringify(S))}catch(e){}};
const hostTheme=document.documentElement.getAttribute('data-theme');
const THEMES=[['system','System','Matches your device: Light by day, Dark at night'],['light','Light','Soft warm gray, easy on the eyes all day'],['dark','Dark','Low glare for late nights and dim rooms'],['crisp','Crisp','Dark sidebar and sharp hairline cards'],['warm','Warm','Sand tones and softer, rounder corners']];
function themePicker(big){return `<div class="${big?'thgrid':'throw'}" role="radiogroup" aria-label="Theme">${THEMES.map(([v,l,d])=>`<button class="thsw ${S.prefs.theme===v?'on':''}" role="radio" aria-checked="${S.prefs.theme===v}" data-a="theme" data-v="${v}" title="${big?'':esc(l+' — '+d)}">${thMini(v)}${big?`<b>${l}</b><span>${d}</span>`:l}</button>`).join('')}</div>`}
function applyTheme(){const h=document.documentElement,p=S.prefs.theme;const t=p==='dark'?'dark':(p==='light'||p==='crisp'||p==='warm')?'light':(hostTheme==='light'||hostTheme==='dark'?hostTheme:'');h.classList.toggle('t-light',t==='light');h.classList.toggle('t-dark',t==='dark');h.classList.toggle('th-crisp',p==='crisp');h.classList.toggle('th-warm',p==='warm');h.style.colorScheme=t||'light dark';if(t)h.setAttribute('data-theme',t)}
const F0=()=>({q:'',waiting:false,mine:false,overdue:false,urgent:false,owner:'',agent:'',labels:[]});
const ui={drawer:null,fresh:new Set(),popSub:null,addItem:null,view:'home',board:null,boardView:'board',card:null,ctab:'decisions',dec:null,dtab:'me',dboard:'',q:'',filt:F0(),modal:null,pop:null,chan:false,sel:{},adding:null,renCol:null,toast:null,undo:null,lastUndo:null,confirm:null,dm:null,typing:null,hover:null,set:'account',conn:null,viewer:null,editAgent:null,editBoard:null,adir:'all',aq:''};
const me=()=>user(S.me)||W.users[0];const isAdmin=()=>['Owner','Admin'].includes(me()?.role);const isOwner=()=>me()?.role==='Owner';const isGuest=()=>me()?.role==='Guest';
function canSee(b,uid=S.me){const u=user(uid);if(!u||!b)return false;if(u.role==='Guest')return (b.members||[]).includes(uid);return b.visibility!=='private'||(b.members||[]).includes(uid)}
const vboards=(uid=S.me)=>W.boards.filter(b=>!b.archived&&canSee(b,uid));
function agentSees(a,b){if(!a||!b||!canSee(b,a.owner))return false;return !(a.boards&&a.boards.length)||a.boards.includes(b.id)}
const vcard=c=>live(c)&&canSee(board(c.board));
const canDelBoard=b=>isAdmin()||b.createdBy===S.me;
const uid=p=>p+Date.now().toString(36)+Math.random().toString(36).slice(2,5);
const pl=(n,w,ws=w+'s')=>`${n} ${n===1?w:ws}`;
const autoPrefix=n=>{const w=String(n).toUpperCase().replace(/[^A-Z0-9 ]/g,'').split(/\s+/).filter(Boolean);return (w.length>1?w.map(x=>x[0]).join(''):(w[0]||'BRD')).slice(0,3)||'BRD'};
const permsFrom=e=>({create:!!e.create?.checked,move:!!e.move?.checked,edit:!!e.edit?.checked,post:!!e.post?.checked,archive:!!e.archive?.checked});
const ONLINE_MS=2*60e3;
const linkUrls=h=>h.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?'"])/g,'$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
const menHl=t=>linkUrls(esc(t)).replace(/(^|\s)@([A-Za-z][\w-]*)/g,'$1<span class="men">@$2</span>');
function menPop(fid,bid,cid){if(!ui.men||ui.men.id!==fid)return '';const o=menOptions(bid,cid);if(!o.length)return '';ui.men.idx=Math.min(ui.men.idx||0,o.length-1);return `<div class="pop menpop enter" role="listbox" aria-label="Mention someone">${o.map((x,i)=>`${x.k==='a'&&(i===0||o[i-1].k!=='a')?'<div class="lbl menlbl">Agents</div>':x.k==='u'&&i===0?'<div class="lbl menlbl">People</div>':''}<button type="button" class="it ${i===ui.men.idx?'act':''} ${x.k==='a'?'menag':''}" role="option" aria-selected="${i===ui.men.idx}" data-a="menPick" data-v="${esc(x.ins)}">${av(x.ref,'s22')}<b style="font-weight:500">${esc(x.label)}</b><span class="t1 muted end">${esc(x.sub)}</span></button>`).join('')}</div>`}
const first=n=>String(n||'').split(' ')[0];
const ago=t=>{const d=Date.now()-t;if(d<M)return'just now';if(d<H)return Math.round(d/M)+' min ago';if(d<24*H)return Math.round(d/H)+' h ago';return new Date(t).toLocaleDateString('en-US',{month:'short',day:'numeric'})}; // same wording as the app
const live=c=>c&&!c.archived&&board(c.board);
const GH_PR={'northwind/payments#488':{title:'Queue-based webhook retries',state:'open',draft:true,checks:'passing'},'northwind/payments#479':{title:'Dual-key PSP rotation',state:'merged',checks:'passing'},'northwind/payments#491':{title:'Dead-letter page behind flag',state:'open',checks:'failing'}};
const ghParse=url=>{const m=/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url||'');return m?{repo:m[1],n:+m[2],key:m[1]+'#'+m[2]}:null};
const SESS_LIVE=120000;
const repoBoard=repo=>W.boards.find(b=>b.repo&&b.repo===repo);
const sessBoardId=s=>s.board||repoBoard(s.repo)?.id||null;
const decBoardId=d=>d.board||card(d.card)?.board;
const decRefLabel=d=>d.card||board(d.board)?.prefix||'';
const toMe=d=>d.to.type==='user'&&d.to.id===S.me;
const DEF_LABELS=()=>[{n:'Bug',c:'#BE123C'},{n:'Feature',c:'#3343B8'},{n:'Design',c:'#7C3AED'},{n:'Ops',c:'#475569'},{n:'Research',c:'#0F766E'}];
const BL=bid=>board(bid)?.labels||[];
const pd=s=>{if(!s)return null;const[y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const today=()=>{const d=new Date();d.setHours(0,0,0,0);return d};
const ymd=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const lastCol=c=>{const b=board(c.board);return b&&b.cols.at(-1)?.id===c.col};
function log(c,t,by){c.log.push({t,at:Date.now(),by:by===null?undefined:(by||U(S.me))})}
function blog(b,t){(b.log=b.log||[]).push({t,at:Date.now(),by:U(S.me)})}
const FREE_BOARDS=3;const isFree=()=>!S.prefs.selfHost&&curWs()?.plan==='free';const liveBoards=()=>W.boards.filter(b=>!b.archived);const atBoardLimit=()=>isFree()&&liveBoards().length>=FREE_BOARDS;
// design update 2026-12-15, item 1, D-23): Free keeps the 3-board limit and has no card limit. atCardLimit stays as a no-op so older layers keep working.
const FREE_CARDS=Infinity;const cardsUsed=(w=W)=>w.cards.length;const atCardLimit=()=>false;
function nextId(b){W.seq[b.id]=(W.seq[b.id]||0)+1;let id=b.prefix+'-'+W.seq[b.id];while(card(id)){W.seq[b.id]++;id=b.prefix+'-'+W.seq[b.id]}return id}
const filtOn=()=>{const f=ui.filt;return !!(f.q||f.waiting||f.mine||f.overdue||f.urgent||f.owner||f.agent||f.labels.length)};
const filtCount=()=>{const f=ui.filt;return [f.q,f.waiting,f.mine,f.overdue,f.urgent,f.owner,f.agent].filter(Boolean).length+f.labels.length};
const token=()=>'kbn_'+Array.from({length:32},()=>'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random()*55)]).join('');
const CHK='<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
/* ---------- extra sample content so every page has something in it ---------- */
function moreNW(w,n){
 const C=o=>Object.assign({labels:[],pri:'',due:'',st:'',desc:'',checklist:[],comments:[],log:[],files:[],archived:false},o),u=id=>({type:'user',id}),ag=id=>({type:'agent',id});
 w.cards.push(
  C({id:'ONB-18',board:'onb',col:'done',title:'Welcome email sequence',labels:['UX'],owner:'ana',agents:['sp'],checklist:[{t:'Day 0 welcome',done:true},{t:'Day 2 invite your team',done:true},{t:'Day 5 connect an agent',done:true}],comments:[{by:u('ana'),text:'Shipped. Open rate on day 0 is 61%.',at:n-3*D}]}),
  C({id:'ONB-19',board:'onb',col:'back',title:'Empty states for brand-new workspaces',labels:['UX'],owner:'priya',agents:[],due:'2026-12-18',desc:'Every page needs a one-line explanation and at most one action.'}),
  C({id:'ONB-20',board:'onb',col:'prog',title:'3-step product tour',labels:['Frontend'],pri:'Low',owner:'priya',agents:['dx'],due:'2026-12-12',checklist:[{t:'Step copy',done:true},{t:'Highlight component',done:true},{t:'Skip and resume',done:false},{t:'Track completion',done:false}],comments:[{by:ag('dx'),text:'Contrast on the highlight ring passes AA in both themes now.',at:n-6*H}]}),
  C({id:'ONB-23',board:'onb',col:'back',title:'Activation metric: first card within 10 minutes',labels:['Backend'],owner:'marek',agents:['sp'],st:'Not started'}),
  C({id:'SEC-5',board:'sec',col:'done',title:'Rotate leaked staging key',labels:['Security'],pri:'High',owner:'marek',agents:['cc'],comments:[{by:ag('cc'),text:'Rotated, old key revoked, CI secrets updated.',at:n-6*D}]}),
  C({id:'SEC-6',board:'sec',col:'prog',title:'Require 2FA for all admins',labels:['Security'],pri:'High',owner:'marek',agents:['cc'],due:'2026-12-15',checklist:[{t:'Enforce on sign-in',done:true},{t:'Grace period banner',done:false},{t:'Recovery codes',done:false}]}),
  C({id:'SEC-7',board:'sec',col:'back',title:'Shortlist pen-test vendors',labels:['Security'],owner:'ana',agents:['sp']}),
  C({id:'INF-1',board:'inf',col:'done',title:'Delete unused storage buckets',labels:['Ops'],owner:'marek',agents:['cc'],comments:[{by:ag('cc'),text:'Removed 14 buckets, saves about $310 a month.',at:n-4*D}]}),
  C({id:'INF-2',board:'inf',col:'back',title:'Reserved instances for the production database',labels:['Ops'],owner:'marek',agents:[],due:'2026-12-31'}),
  C({id:'INF-4',board:'inf',col:'back',title:'Alert when monthly spend passes budget',labels:['Ops'],owner:'marek',agents:['cc']}),
  C({id:'MOB-7',board:'mob',col:'done',title:'Push notification opt-in screen',labels:['UX'],owner:'priya',agents:['dx']}),
  C({id:'MOB-8',board:'mob',col:'back',title:'Crash-rate dashboard',labels:['Ops'],owner:'marek',agents:[]}),
  C({id:'MOB-9',board:'mob',col:'prog',title:'Face ID and fingerprint sign-in',labels:['Frontend','Security'],pri:'Low',owner:'priya',agents:['cc'],due:'2026-12-20',checklist:[{t:'iOS',done:true},{t:'Android',done:false}]}),
  C({id:'MOB-11',board:'mob',col:'back',title:'New App Store screenshots',labels:['UX'],owner:'priya',agents:['dx']}));
 const add=(id,c)=>w.cards.find(x=>x.id===id)?.comments.push(c);
 const logs=(ids,t,ago)=>ids.forEach((id,i)=>{const c=w.cards.find(x=>x.id===id);if(c&&!c.log.length)c.log.push({t,at:n-ago-i*H})});
 logs(['ONB-18','SEC-5','INF-1','MOB-7'],'Moved to Done',2*D);logs(['ONB-19','ONB-23','SEC-7','INF-2','INF-4','MOB-8','MOB-11'],'Card created',4*D);logs(['ONB-20','SEC-6','MOB-9'],'Agent started work on this card',5*H);
 add('ONB-21',{by:u('ana'),text:'Can we keep it to 3 steps? Anything more and people drop off.',at:n-4*H});
 add('ONB-21',{by:ag('dx'),text:'Yes. Steps: name workspace, invite team, connect agent. Flows attached on the decision.',at:n-3*H});
 add('MOB-10',{by:u('priya'),text:'Offline list should show a "last synced" time at the top.',at:n-26*H});
 w.decisions.push(
  {id:'d6',card:'ONB-21',from:ag('dx'),to:u('ana'),status:'resolved',createdAt:n-30*H,title:'Show the setup wizard as a page or as a modal?',context:'A modal keeps people in the product; a page has more room for help text.',files:[],options:[{k:'A',label:'Modal over Home',up:'Product visible behind it',cost:'Less room',effort:'~4h',rec:true},{k:'B',label:'Full page',up:'More room',cost:'Feels like a detour',effort:'~4h'}],thread:[],answer:{opt:'A',note:'',by:'ana',at:n-28*H}},
  {id:'d7',card:'MOB-10',from:ag('cc'),to:u('priya'),status:'resolved',createdAt:n-3*D,title:'How long should cached orders stay offline?',context:'Longer caching means more stale data; shorter means more empty screens on bad connections.',files:[],options:[{k:'A',label:'24 hours',up:'Fresh enough',cost:'Empty after a day offline',effort:'—',rec:true},{k:'B',label:'7 days',up:'Works on trips',cost:'Stale prices',effort:'—'}],thread:[{by:u('priya'),text:'24h, and show the last-synced time.',at:n-3*D+2*H}],answer:{opt:'A',note:'Show last-synced time.',by:'priya',at:n-3*D+2*H}});
 w.dms.cc.push({by:u('ana'),text:'What are you working on right now?',at:n-15*M},{by:ag('cc'),text:'PAY-142, the webhook retry worker. Dispatch is out of the request path; the scheduler waits on your retry decision. Meanwhile I am writing the dead-letter page.',at:n-14*M});
 w.dms.qa=[{by:u('ana'),text:'Can you run the payments suite against staging tonight?',at:n-5*H},{by:ag('qa'),text:'Scheduled for 22:00. I will post results on PAY-133.',at:n-5*H+M}];
 w.dms.dx=[{by:ag('dx'),text:'Two layouts for the 3-D Secure modal are on PAY-137. I need your pick before I polish either.',at:n-40*M,dec:'d2'}];
 w.notifs=[
  {type:'ask',by:ag('cc'),text:'Claude Code is waiting on you: Which retry strategy should the new webhook worker use?',at:n-18*M,read:false,dec:'d1',card:'PAY-142'},
  {type:'mention',by:u('marek'),text:'Marek mentioned you on PAY-142: “@Ana your call on the customer-facing side.”',at:n-20*M,read:false,card:'PAY-142'},
  {type:'ask',by:ag('dx'),text:'Design review is waiting on you: Mobile 3-D Secure modal: layout A or B?',at:n-40*M,read:false,dec:'d2',card:'PAY-137'},
  {type:'ask',by:ag('sp'),text:'Spec writer is waiting on you: Partial refunds: refund fees proportionally, or keep them?',at:n-62*M,read:false,dec:'d3',card:'PAY-151'},
  {type:'reply',by:ag('qa'),text:'Test runner replied: Scheduled for 22:00. I will post results on PAY-133.',at:n-5*H+M,read:true,dm:'qa'},
  {type:'assign',by:u('priya'),text:'Priya added you to ONB-20 · 3-step product tour',at:n-26*H,read:true,card:'ONB-20'},
  {type:'answer',by:u('priya'),text:'Priya answered Claude Code: offline cache for 24 hours',at:n-3*D+2*H,read:true,dec:'d7',card:'MOB-10'}];
 add('PAY-142',{by:u('marek'),text:'@Ana your call on the customer-facing side.',at:n-20*M});
 return w;
}
function moreAcme(w,n){
 const C=o=>Object.assign({labels:[],pri:'',due:'',st:'',desc:'',checklist:[],comments:[],log:[],files:[],archived:false},o),u=id=>({type:'user',id}),ag=id=>({type:'agent',id});
 w.labels.push({n:'Deliverable',c:'#7C3AED'});
 w.agents.push({id:'wr',name:'Proposal writer',ini:'PW',owner:'ana',client:'Claude Code',sessions:[],status:'connected',paused:false,busy:true,doing:'PRO-3 · drafting scope section',perms:{create:true,move:true,edit:true,post:true,archive:false},token4:'p7x2',connectedAt:n-5*D,instr:'Ask a person before sending anything to the client.\nUse British English.'});
 w.boards.push({id:'pro',name:'Proposal and pitch',prefix:'PRO',color:'#7C3AED',star:true,cols:[{id:'back',name:'To do'},{id:'prog',name:'Doing'},{id:'rev',name:'Review'},{id:'done',name:'Done'}]});
 w.seq.pro=6;w.recent=['cli','pro'];
 w.cards.push(
  C({id:'CLI-1',board:'cli',col:'done',title:'Kickoff call notes',labels:['Client'],owner:'tom',agents:['rs'],comments:[{by:ag('rs'),text:'Notes and action items are in the attached doc.',at:n-6*D}]}),
  C({id:'CLI-2',board:'cli',col:'done',title:'Stakeholder map',labels:['Research'],owner:'ana',agents:[]}),
  C({id:'CLI-3',board:'cli',col:'prog',title:'Survey 40 Fabrikam users',labels:['Research'],pri:'High',owner:'ana',agents:['rs'],due:'2026-12-11',checklist:[{t:'Draft questions',done:true},{t:'Client approves questions',done:true},{t:'Send survey',done:false},{t:'Summarise answers',done:false}],comments:[{by:u('tom'),text:'Fabrikam asked us to keep it under 10 minutes.',at:n-2*D}]}),
  C({id:'CLI-6',board:'cli',col:'back',title:'Findings deck, first draft',labels:['Deliverable'],owner:'tom',agents:['wr'],due:'2026-12-16'}),
  C({id:'PRO-1',board:'pro',col:'done',title:'Collect last year’s results',labels:['Research'],owner:'ana',agents:['rs']}),
  C({id:'PRO-2',board:'pro',col:'rev',title:'Pricing options for the renewal',labels:['Client'],pri:'High',owner:'tom',agents:['wr'],due:'2026-12-12',comments:[{by:ag('wr'),text:'Three options are in the doc. I need a call on how to lead before I write the summary.',at:n-2*H}]}),
  C({id:'PRO-3',board:'pro',col:'prog',title:'Scope section',labels:['Deliverable'],owner:'ana',agents:['wr'],due:'2026-12-15',checklist:[{t:'In scope',done:true},{t:'Out of scope',done:false},{t:'Assumptions',done:false}]}),
  C({id:'PRO-4',board:'pro',col:'back',title:'Case study: Contoso rollout',labels:['Deliverable'],owner:'ana',agents:['wr']}),
  C({id:'PRO-5',board:'pro',col:'back',title:'Book pitch meeting',labels:['Client'],owner:'tom',agents:[],due:'2026-12-19'}));
 w.cards.push(C({id:'CLI-0',board:'cli',col:'back',title:'Old kickoff agenda (replaced)',labels:['Client'],owner:'tom',agents:[],archived:true,log:[{t:'Archived',at:n-5*D}]}));
 w.cards.filter(c=>!c.log.length&&!c.archived).forEach((c,i)=>c.log.push({t:c.col==='done'?'Moved to Done':'Card created',at:n-(i+1)*9*H}));
 w.decisions.push(
  {id:'a2',card:'PRO-2',from:ag('wr'),to:u('tom'),status:'open',createdAt:n-2*H,title:'Lead the proposal with price or with timeline?',context:'Fabrikam’s last two emails were about speed, but procurement is involved this year.',files:[],options:[{k:'A',label:'Lead with timeline',up:'Matches what they ask about',cost:'Price comes later',effort:'—',rec:true},{k:'B',label:'Lead with price',up:'Procurement-friendly',cost:'Feels transactional',effort:'—'}],thread:[]},
  {id:'a3',card:'CLI-3',from:ag('rs'),to:u('ana'),status:'resolved',createdAt:n-3*D,title:'Survey length: 10 or 15 questions?',context:'15 gives better segmentation; completion usually drops after 10.',files:[],options:[{k:'A',label:'10 questions',up:'Higher completion',cost:'Less detail',effort:'—',rec:true},{k:'B',label:'15 questions',up:'More detail',cost:'Lower completion',effort:'—'}],thread:[],answer:{opt:'A',note:'',by:'ana',at:n-3*D+H}});
 w.dms.rs=[{by:u('ana'),text:'How many survey answers do we have so far?',at:n-50*M},{by:ag('rs'),text:'None yet. The survey goes out tomorrow at 09:00 once the client approves the email. I’m paused on the competitor set until you pick it.',at:n-49*M,dec:'a1'}];
 w.dms.wr=[{by:ag('wr'),text:'Scope section is half done. I asked Tom how to lead the pricing page.',at:n-2*H,dec:'a2'}];
 w.unread={rs:1};
 w.notifs=[
  {type:'ask',by:ag('rs'),text:'Research agent is waiting on you: Compare against 5 direct competitors, or include 3 adjacent tools too?',at:n-3*H,read:false,dec:'a1',card:'CLI-4'},
  {type:'mention',by:u('tom'),text:'Tom mentioned you on CLI-3: “@Ana Fabrikam asked us to keep it under 10 minutes.”',at:n-2*D,read:true,card:'CLI-3'},
  {type:'reply',by:ag('rs'),text:'Research agent replied: None yet. The survey goes out tomorrow at 09:00.',at:n-49*M,read:false,dm:'rs'}];
 return w;
}
function linkInfo(url){let host='';try{host=new URL(url).hostname.replace(/^www\./,'')}catch(_){host=url}const k=LINK_KINDS.find(([,r])=>r.test(url));let path='';try{path=decodeURIComponent(new URL(url).pathname).replace(/\/$/,'')}catch(_){}
 const seg=path.split('/').filter(Boolean).pop()||'';let title=seg&&!/^[A-Za-z0-9]{5,12}$/.test(seg)||seg&&/[-_ ]/.test(seg)?seg.replace(/\.[a-z0-9]{2,5}$/i,'').replace(/[-_]+/g,' ').replace(/^\w/,c=>c.toUpperCase()):host;if(k&&k[0]==='github'){const m=/github\.com\/([^/]+\/[^/]+)\/(pull|issues)\/(\d+)/.exec(url);if(m)title=`${m[1]} #${m[3]}`}
 return {kind:k?k[0]:'web',label:k?k[2]:host,host,title}}
const keysList=()=>KEYS.map(([b,a])=>`<div class="row t3" style="justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--line)"><span>${b}</span><kbd>${esc(a)}</kbd></div>`).join('');

/* ---------- settings ---------- */
const SETS0=[['account','Account'],['workspace','Workspace'],['billing','Billing'],['members','Members and roles'],['agents','Agents'],['webhooks','Webhooks'],['audit','Audit log'],['data','Demo data']];
const PERMS=[['create','Create cards'],['move','Move cards'],['edit','Edit cards and checklists'],['post','Comment and send messages'],['archive','Archive cards']];
function setHash(h){if(location.hash.slice(1)!==h){if(ui.q&&document.activeElement?.id!=='q'){ui.q='';if(ui.pop==='search')ui.pop=null}try{history.replaceState(null,'','#'+h)}catch(_){}}}
function archiveToggle(c){const s=snap();c.archived=!c.archived;decArchiveWithCard(c);log(c,c.archived?'Archived':'Restored');if(c.archived&&ui.card===c.id)ui.modal=null;if(ui.hover===c.id)ui.hover=null;commit();toast(c.id+(c.archived?' archived':' restored'),c.archived?s:null)}
const act={};
Object.assign(act,{editDesc(v){ui.descDraft=null;ui.descPrev=false;ui.editDesc=v!=='0';render();const t=$('#descEd');if(t){t.focus();t.setSelectionRange(t.value.length,t.value.length)}}});
Object.assign(act,{keys(){ui.pop=null;ui.modal='keys';render()}});
Object.assign(act,{openCard(v){if(!card(v))return;if(curWs()?.boardsOff){toast('Boards are turned off in this workspace');return}ui.card=v;ui.modal='card';ui.addItem=null;ui.editItem=null;ui.editDesc=false;render()}});
const forms={};
document.addEventListener('submit',e=>{const f=e.target.closest('[data-f]');if(!f)return;e.preventDefault();forms[f.dataset.f]?.(f,f.dataset.v)});
document.addEventListener('input',e=>{if(e.target.id==='vmName'){const x=ui.vdraft?.find(y=>y.id===ui.vsel);if(x){x.name=e.target.value;const b=$('.vm-row.on b');if(b)b.textContent=e.target.value||'Untitled view'}return}if(e.target.id==='ctitle'){e.target.style.height='auto';e.target.style.height=e.target.scrollHeight+'px'}});
document.addEventListener('focusout',e=>{const fi=e.target.closest?.('form[data-f=saveItem]');if(fi&&ui.editItem)setTimeout(()=>{if(ui.editItem&&!fi.contains(document.activeElement))forms.saveItem(fi,fi.dataset.v)},0);const fb=e.target.closest?.('form[data-f=renBoard]');if(fb&&ui.renBoard)setTimeout(()=>{if(ui.renBoard&&!fb.contains(document.activeElement))forms.renBoard(fb,fb.dataset.v)},0);const f=e.target.closest?.('form[data-f=renCol]');if(f&&ui.renCol)setTimeout(()=>{if(ui.renCol&&!f.contains(document.activeElement))forms.renCol(f,f.dataset.v)},0)});
document.addEventListener('mouseover',e=>{const c=e.target.closest?.('.card[data-id]');if(c&&ui.view==='board'&&ui.hover!==c.dataset.id){ui.hover=c.dataset.id;ui.kbSel=null;$$('.card.sel').forEach(x=>x.classList.remove('sel'))}});
document.addEventListener('input',e=>{const t=e.target;
 if(t.id==='refq'){ui.refQ=t.value;ui.refIdx=0;render();return}
 if(t.id==='cmt'||t.id==='dnote'){const m=t.value.slice(0,t.selectionStart).match(/(^|\s)@([\w-]*)$/);const was=ui.men&&ui.men.id===t.id;if(m){ui.men={id:t.id,q:m[2],idx:was&&ui.men.q===m[2]?ui.men.idx:0};render()}else if(was){ui.men=null;render()}}
 if(t.id==='dmIn'){t.style.height='auto';t.style.height=Math.min(t.scrollHeight,140)+'px';const sb=t.form.querySelector('.send');if(sb){if(t.value.trim()||(ui.dmRefs||[]).length||(ui.dmFiles||[]).length)sb.removeAttribute('data-empty');else sb.setAttribute('data-empty','')}
  if(e.data==='#'){const v=t.value,p=t.selectionStart;if(p===1||/\s/.test(v[p-2]||'')){t.value=v.slice(0,p-1)+v.slice(p);ui.pop='dmref';ui.refQ='';ui.refIdx=0;render();$('#refq')?.focus()}}return}
 if(t.id==='q'){ui.q=t.value;ui.pop=ui.q.trim()?'search':null;render();return}
 if(t.dataset?.c==='fq'){ui.filt.q=t.value;render();return}
 if(t.dataset?.c==='swq'){ui.swq=t.value;render();return}
 if(t.dataset?.c==='aq'){ui.aq=t.value;render();return}});
document.addEventListener('keydown',e=>{
 if(ui.auth)return;
 const tgt=e.target,typing=tgt.matches?.('input,textarea,select,[contenteditable]');
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();$('#q')?.focus();return}
 if(e.key==='Escape'&&ui.qe){ui.qe=null;render();return}
 if(e.key==='Enter'&&tgt.id==='ctitle'){e.preventDefault();tgt.blur();return}
 if(e.key==='Enter'&&!e.shiftKey&&tgt.id==='qeT'){e.preventDefault();tgt.form.requestSubmit();return}
 if(e.key==='Escape'){if(ui.confirm){ui.confirm=null;render()}else if(ui.viewer){ui.viewer=null;render()}else if(ui.pop){if(ui.pop==='search'){ui.q='';tgt.blur?.()}ui.pop=null;render()}else if(ui.renBoard){ui.renBoard=null;render()}else if(ui.renCol){ui.renCol=null;render()}else if(ui.editItem){ui.editItem=null;render()}else if(ui.adding){ui.adding=null;render()}else if(ui.modal)act.close();else if(typing)tgt.blur();return}
 if(e.key==='Enter'&&tgt.id==='q'){e.preventDefault();$('.pop .it')?.click();return}
 if((tgt.id==='cmt'||tgt.id==='dnote')&&ui.men&&ui.men.id===tgt.id&&$('.menpop')){const its=$$('.menpop .it');if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();ui.men.idx=Math.max(0,Math.min(its.length-1,(ui.men.idx||0)+(e.key==='ArrowDown'?1:-1)));render();return}if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();its[ui.men.idx||0]?.click();return}if(e.key==='Escape'){e.preventDefault();e.stopPropagation();ui.men=null;render();return}}
 {const ci=tgt.closest&&tgt.closest('.ci[data-id]');if(ci&&e.altKey&&(e.key==='ArrowUp'||e.key==='ArrowDown')){e.preventDefault();const [lid,ii]=ci.dataset.id.split(':'),c=card(ui.card),l=c&&c.checklists.find(x=>x.id===lid),i=+ii,j=i+(e.key==='ArrowUp'?-1:1);if(l&&j>=0&&j<l.items.length){[l.items[i],l.items[j]]=[l.items[j],l.items[i]];commit();setTimeout(()=>$(`.ci[data-id="${lid}:${j}"] .cbx`)?.focus(),0)}return}}
 if(tgt.id==='refq'){const its=$$('.refpop .it');if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();ui.refIdx=Math.max(0,Math.min(its.length-1,(ui.refIdx||0)+(e.key==='ArrowDown'?1:-1)));render();return}if(e.key==='Enter'){e.preventDefault();its[ui.refIdx||0]?.click();return}if(e.key==='Escape'){e.preventDefault();e.stopPropagation();ui.pop=null;render();$('#dmIn')?.focus();return}return}
 if(e.key==='Enter'&&!e.shiftKey&&tgt.id==='dmIn'){e.preventDefault();tgt.closest('form').requestSubmit();return}
 if(e.key==='Enter'&&tgt.id==='swq'){e.preventDefault();($('.modal .swit.on')||$('.modal .it'))?.click();return}
 if(e.key==="Enter"&&(e.metaKey||e.ctrlKey)){if(tgt.closest('form')){e.preventDefault();tgt.closest('form').requestSubmit()}return}
 if(e.key==='Enter'&&!e.shiftKey&&tgt.closest?.('form[data-f=addCard],form[data-f=addItem]')&&tgt.tagName==='TEXTAREA'){e.preventDefault();tgt.closest('form').requestSubmit();return}
 if((e.key==='Enter'||e.key===' ')&&!typing&&tgt.matches?.('[role=button][data-a]:not(button)')){e.preventDefault();tgt.click();return}
 if(e.key==='Enter'&&tgt.classList?.contains('card')){act.openCard(tgt.dataset.id);return}
 if(typing||e.metaKey||e.ctrlKey||e.altKey)return;
 const k=e.key,lk=k.toLowerCase(),onBoard=ui.view==='board'&&!ui.modal&&!ui.confirm,c=onBoard&&ui.hover&&card(ui.hover)&&live(card(ui.hover))?card(ui.hover):null;
 if(k==='?'){act.keys();return}
 if(k==='/'){e.preventDefault();$('#q')?.focus();return}
 if(k==='['){act.side();return}
 if(lk==='b'&&!ui.modal){e.preventDefault();ui.swq='';ui.modal='switch';render();$('#swq')?.focus();return}
 if(lk==='z'){if(ui.lastUndo)act.undo();return}
 if(!onBoard)return;
 if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','j','k','J','K'].includes(k)){const g=cardGrid().filter(x=>x.length);if(!g.length)return;e.preventDefault();let ci=g.findIndex(col=>col.includes(ui.hover)),ri=ci>=0?g[ci].indexOf(ui.hover):-1;
  if(ci<0){selectCard(g[0][0]);return}
  if(k==='ArrowDown'||lk==='j')ri=Math.min(ri+1,g[ci].length-1);else if(k==='ArrowUp'||lk==='k')ri=Math.max(ri-1,0);else{ci=Math.max(0,Math.min(g.length-1,ci+(k==='ArrowRight'?1:-1)));ri=Math.min(ri,g[ci].length-1)}
  selectCard(g[ci][ri]);return}
 if(lk==='n'){e.preventDefault();const b=board(ui.board);act.newCard(c?c.col:b.cols[0]?.id);return}
 if(lk==='f'){e.preventDefault();ui.pop='filter';render();$('#fq')?.focus();return}
 if(lk==='q'){ui.filt.mine=!ui.filt.mine;render();toast(ui.filt.mine?'Showing my cards':'Showing all cards');return}
 if(lk==='x'){if(filtOn()){act.clearFilter();toast('Filters cleared')}return}
 if(!c)return;
 if(lk==='e'){e.preventDefault();act.qeOpen(c.id);return}
 if(lk==='t'){e.preventDefault();openAndFocus('#ctitle');return}
 if(lk==='d'){e.preventDefault();openAndFocus('#cdue');return}
 if(lk==='l'){e.preventDefault();openAndFocus('#clabels .toggle');return}
 if(lk==='m'){e.preventDefault();openAndFocus('#cowner');return}
 if(lk==='c'){archiveToggle(c);return}
 if(k===' '){e.preventDefault();if(c.owner!==S.me){c.owner=S.me;log(c,`${me().name} assigned themselves`);commit();selectCard(c.id);toast(`You own ${c.id}`)}else toast(`You already own ${c.id}`);return}
 if(/^[1-9]$/.test(k)){const l=BL(c.board)[+k-1];if(!l)return;const i=c.labels.indexOf(l.n);i>=0?c.labels.splice(i,1):c.labels.push(l.n);commit();selectCard(c.id);return}
 if(k===','||k==='.'||k==='<'||k==='>'){const b=board(c.board),i=b.cols.findIndex(x=>x.id===c.col),j=i+(k===','||k==='<'?-1:1);if(j<0||j>=b.cols.length)return;moveCardTo(c,b.cols[j].id);log(c,`${me().name} moved it to ${b.cols[j].name}`);commit();selectCard(c.id);toast(`${c.id} → ${b.cols[j].name}`);return}
});
function flip(els,mutate){const m=new Map(els.map(x=>[x,x.getBoundingClientRect()]));mutate();els.forEach(x=>{const a=m.get(x);if(!a||!x.isConnected)return;const b=x.getBoundingClientRect(),dx=a.left-b.left,dy=a.top-b.top;if(!dx&&!dy)return;x.style.transition='none';x.style.transform=`translate(${dx}px,${dy}px)`;requestAnimationFrame(()=>{x.style.transition='transform .2s cubic-bezier(.2,.7,.3,1)';x.style.transform='';setTimeout(()=>{x.style.transition='';},220)})})}
document.addEventListener('click',e=>{if(suppressClick){e.stopPropagation();e.preventDefault();suppressClick=false}},true);
document.addEventListener('pointerdown',e=>{
 if(e.button!==0||dd)return;const el=e.target.closest('[data-drag]');if(!el)return;
 const ia=e.target.closest('button,input,textarea,select,label,a,form');if(ia&&el.contains(ia)&&ia!==el&&!ia.matches('.lbar'))return;
 if(el.dataset.drag==='col'&&e.target.closest('.card,.clist .ask'))return;
 if(['card','col','item'].includes(el.dataset.drag)&&isRO(board(ui.modal==='card'&&ui.card?card(ui.card)?.board:ui.board)))return;
 dd={el,kind:el.dataset.drag,id:el.dataset.id,x0:e.clientX,y0:e.clientY,started:false,touch:e.pointerType==='touch',t0:Date.now()};
});
function startDrag(e){
 const el=dd.el,r=el.getBoundingClientRect();dd.offX=e.clientX-r.left;dd.offY=e.clientY-r.top;
 const g=el.cloneNode(true);g.classList.add('dragghost');g.classList.remove('sel','enter');g.removeAttribute('data-drag');g.style.width=r.width+'px';g.style.height=r.height+'px';g.style.left=r.left+'px';g.style.top=r.top+'px';
 if(dd.kind==='col')g.style.maxHeight=r.height+'px';
 document.body.appendChild(g);dd.ghost=g;dd.zone=el.parentElement;el.classList.add('ph');document.body.classList.add('dragging');dd.started=true;ui.pop=null;
 dd.scroller=el.closest('.cols')||el.closest('.side')||document.scrollingElement;tick()}
function siblingsOf(zone,kind){return [...zone.children].filter(n=>n.dataset&&n.dataset.drag===kind)}
function placeAt(zone,ref){const ph=dd.el;if(ph.parentElement===zone&&ph.nextElementSibling===ref)return;const sel=dd.kind==='card'?'.clist [data-drag=card]':dd.kind==='item'?'[data-zone=items] > [data-drag=item]':`[data-zone] > [data-drag=${dd.kind}]`;const els=$$(sel);flip(els,()=>zone.insertBefore(ph,ref))}
function moveDrag(e){
 const x=e.clientX,y=e.clientY;dd.p={x,y};dd.ghost.style.left=(x-dd.offX)+'px';dd.ghost.style.top=(y-dd.offY)+'px';
 const under=document.elementFromPoint(x,y);if(!under)return;
 if(dd.kind==='item'){const zone=under.closest('[data-zone=items]');if(!zone)return;const sibs=siblingsOf(zone,'item').filter(n=>n!==dd.el);let ref=null;for(const s of sibs){const r=s.getBoundingClientRect();if(y<r.top+r.height/2){ref=s;break}}placeAt(zone,ref);return}
 if(dd.kind==='card'){const col=under.closest('.colm[data-col]');if(!col)return;const zone=col.querySelector('.clist');const sibs=siblingsOf(zone,'card').filter(n=>n!==dd.el);let ref=null;for(const s of sibs){const r=s.getBoundingClientRect();if(y<r.top+r.height/2){ref=s;break}}placeAt(zone,ref);return}
 const zone=dd.zone;const sibs=siblingsOf(zone,dd.kind).filter(n=>n!==dd.el);if(!sibs.length)return;
 if(dd.kind==='col'){let ref=null;for(const s of sibs){const r=s.getBoundingClientRect();if(x<r.left+r.width/2){ref=s;break}}if(!ref){const last=zone.querySelector(':scope > .colm:not([data-col])');ref=last}placeAt(zone,ref);return}
 if(!zone.contains(under))return;const over=under.closest('[data-drag=board]');if(!over||over===dd.el||over.parentElement!==zone)return;const r=over.getBoundingClientRect(),grid=getComputedStyle(zone).display==='grid';
 const after=grid?(x>r.left+r.width/2):(y>r.top+r.height/2);placeAt(zone,after?over.nextElementSibling:over)}
function endDrag(){
 cancelAnimationFrame(dd.raf);const d=dd,ph=d.el,r=ph.getBoundingClientRect();
 d.ghost.classList.add('land');d.ghost.style.left=r.left+'px';d.ghost.style.top=r.top+'px';
 suppressClick=true;setTimeout(()=>{suppressClick=false},0);
 setTimeout(()=>{d.ghost.remove();ph.classList.remove('ph');document.body.classList.remove('dragging');
  if(d.kind==='card'){const c=card(d.id),col=ph.closest('.colm[data-col]')?.dataset.col;if(c&&col){const prevCol=c.col,next=[...ph.parentElement.children].slice([...ph.parentElement.children].indexOf(ph)+1).find(n=>n.dataset?.drag==='card');moveCardTo(c,col,next?.dataset.id);if(prevCol!==col){const n=board(c.board).cols.find(x=>x.id===col).name;log(c,`${me().name} moved it to ${n}`)}}}
  else if(d.kind==='item'){const c=card(ui.card);if(c){const orig=Object.fromEntries(c.checklists.map(l=>[l.id,l.items.slice()]));$$('[data-zone=items]').forEach(z=>{const l=c.checklists.find(x=>x.id===z.dataset.list);if(!l)return;const hidden=l.hide?orig[l.id].filter(x=>x.done):[];l.items=siblingsOf(z,'item').map(n=>{const[li,ii]=n.dataset.id.split(':');return orig[li]?.[+ii]}).filter(Boolean).concat(hidden)})}}
  else if(d.kind==='col'){const b=board(ui.board),ids=siblingsOf(d.zone,'col').map(n=>n.dataset.id);b.cols=ids.map(id=>b.cols.find(x=>x.id===id)).filter(Boolean)}
  else if(d.kind==='board'){W.boards=reorderSubset(W.boards,siblingsOf(d.zone,'board').map(n=>n.dataset.id))}
  commit()},190)}
document.addEventListener('pointermove',e=>{if(!dd)return;if(!dd.started){const dist=Math.hypot(e.clientX-dd.x0,e.clientY-dd.y0);if(dd.touch){if(Date.now()-dd.t0<200){if(dist>8)dd=null;return}}else if(dist<6)return;e.preventDefault();startDrag(e)}moveDrag(e)});
document.addEventListener('pointerup',()=>{if(dd&&dd.started){endDrag()}dd=null});
document.addEventListener('pointercancel',()=>{if(dd&&dd.started){cancelAnimationFrame(dd.raf);dd.ghost.remove();dd.el.classList.remove('ph');document.body.classList.remove('dragging');render()}dd=null});
/* ================= v1 additions · 2026-12-08 =================
   Agent sign-in with workspaces · Trello import · system pages · legal · self-hosted (billing off) · first-run setup
   Email and Slack galleries (design reference, data in EMAILS / SLACKMSGS) */
const BILLING=()=>!S.prefs.selfHost;
Object.assign(act,{devHost(v){S.prefs.selfHost=v==='self';commit();toast(v==='self'?'Self-hosted: billing off, no plans or limits':'kumiban.com: plans and billing on')}});
Object.assign(act,{devAz(v){ui.devOpen=false;ui.authz={state:'form'};location.hash='authorize?client=Claude%20Code&demo='+v;if(ui.auth==='authorize')render()}});
Object.assign(act,{devImp(v){ui.devOpen=false;if(v==='start'){act.importStart();return}ui.modal='import';ui.imp=v==='empty'?{step:'empty',src:'trello'}:v==='error'?{step:'error',err:'file',src:'json'}:{step:'preview',src:'trello',sel:['t1','t3'],demoFail:true};render()}});
Object.assign(act,{devGo2(v){ui.devOpen=false;location.hash=v}});
Object.assign(act,{devVerify(){S.prefs.unverified=!S.prefs.unverified;ui.verifyHide=false;commit()}});
const _bbLink=linkUrls;
Object.assign(act,{go8(v){ui.view=v;ui.pop=null;render()}});

// Build 11: dialogs drawn in the shared p10m modal slot, by key (see screens/import.js)
const P10M={};

/* design update 2026-12-17 · a new board or label starts on a palette colour not used yet, picked at random (as the app since 1.17.3);
   the order is shuffled once per page load so the suggestion doesn't jump while a dialog re-renders. All used: any, at random. */
const COLOR_ORDER=(()=>{const a=[...COLORS];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a})();
function freshColor(used=[]){const u=new Set(used.map(x=>String(x||'').toLowerCase()));return COLOR_ORDER.find(c=>!u.has(String(c).toLowerCase()))||COLOR_ORDER[0]}

/* design update 2026-12-19 · the installed app's title bar takes the active theme's top bar colour (--panel), not the vermilion,
   and follows theme changes; the manifest and the two media-query metas cover the moment before the app has loaded. */
{const _at=applyTheme;applyTheme=function(...a){const r=_at.apply(this,a);try{const c=getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();const probe=document.createElement('i');probe.style.color=c;document.body&&document.body.appendChild(probe);const v=probe.isConnected?getComputedStyle(probe).color:c;probe.remove();
 document.querySelectorAll('meta[name="theme-color"]').forEach((m,i)=>{if(i===0){m.setAttribute('content',v);m.removeAttribute('media')}else m.remove()})}catch(e){}return r}}
