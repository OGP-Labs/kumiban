// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/system.js · see prototype/README.md
/* ---------- 5. System pages, legal, 6. first-run setup ---------- */
['404','error','maintenance','invite-expired','invite-used','session','setup','privacy','terms','emails','slack'].forEach(r=>{if(!AUTH_ROUTES.includes(r))AUTH_ROUTES.push(r)});
const SYS_ICON={search:'<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',warn:'<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>',tool:'<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17v3h3l5.3-5.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5l8.5 6 8.5-6"/>',lock:'<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>'};
function sysBody(r){const ico=(k,cls='')=>`<span class="aico ${cls}">${sv(SYS_ICON[k],22)}</span>`;
 if(r==='404')return `${ico('search')}<h1>Page not found</h1><p class="asub">The link may be old, or the board or card was deleted or moved to a workspace you’re not in.</p><a class="btn pri big" href="#home">Go to Home</a>`;
 if(r==='error')return `${ico('warn','bad')}<h1>Something went wrong</h1><p class="asub">That’s on us. Try again; if it keeps happening, send us the code below.</p><button class="btn pri big" data-a="sysReload">Try again</button><a class="btn big" href="#home">Go to Home</a><p class="sample" style="margin:0">Error code <code class="mono">7F3A-21C9</code> · <a href="mailto:hello@kumiban.com">hello@kumiban.com</a></p>`;
 if(r==='maintenance')return `${ico('tool')}<h1>Down for maintenance</h1><p class="asub">We’re upgrading Kumiban and expect to be back by <b>14:00 UTC</b> (about 20 minutes). Nothing is lost. Agents get a “try again later” answer and retry on their own.</p><a class="btn big" href="https://status.kumiban.com" target="_blank" rel="noopener">Status page</a>`;
 if(r==='invite-expired')return `${ico('mail')}<h1>This invite has expired</h1><p class="asub">Invites work for 7 days. Ask Marek Novak to send a new one from Settings › Members.</p><a class="btn big" href="#signin">I already have an account</a>`;
 if(r==='invite-used')return `${ico('mail')}<h1>This invite was already used</h1><p class="asub">Each invite link works once. If you joined with it, sign in. If not, ask for a new invite.</p><a class="btn pri big" href="#signin">Sign in</a>`;
 if(r==='session')return `${ico('lock')}<h1>You’ve been signed out</h1><p class="asub">For your security, sessions end after 30 days, or when you sign out on another device. Sign in again to pick up where you left off.</p><a class="btn pri big" href="#signin" data-a="sysResign">Sign in</a>`;
 if(r==='setup')return `<span class="chip c-n" style="align-self:center">First run</span><h1>Set up Kumiban</h1><p class="asub">This server has no accounts yet. Create the owner account. You can invite everyone else after this.</p>
  <form data-f="setupOwner" class="stack" style="gap:14px;text-align:left" novalidate>
  <label class="f">Full name<input class="in" name="name" autocomplete="name" required></label>
  <label class="f">Email<input class="in" type="email" name="email" autocomplete="email" required></label>
  ${pwField('pw','Password','new-password')}
  <label class="f">Workspace name<input class="in" name="ws" placeholder="e.g. Northwind Labs" required><span class="t1 muted">Usually your company or team. You can change it later.</span></label>
  ${aerr('form')}<button class="btn pri big">Create owner account</button></form>
  <p class="sample" style="margin:0">This page only shows once, while the server has no accounts.</p>`;
 return ''}
Object.assign(act,{sysReload(){toast('Trying again…');setTimeout(()=>{location.hash='home'},500)}});
Object.assign(act,{sysResign(){S.auth=false;commit()}});
/* in-app 404 (signed in) */
function notFoundView(){return `<div class="nfpage"><span class="aico">${sv(SYS_ICON.search,22)}</span><h1>Page not found</h1><p class="t2 muted">This link may be old, or the board or card was deleted or moved to a workspace you’re not in.</p><div class="row" style="gap:8px;justify-content:center"><a class="btn pri" href="#home">Go to Home</a><button class="btn" data-a="cmdk">Search</button></div></div>`}

/* ---------- installable app: offline page ---------- */
if(!AUTH_ROUTES.includes('offline'))AUTH_ROUTES.push('offline');
const _sysBody5=sysBody;
sysBody=function(r){if(r!=='offline')return _sysBody5(r);
 return `<span class="aico">${sv('<path d="M2 8.5a15 15 0 0 1 20 0M5.5 12a10 10 0 0 1 13 0M9 15.5a5 5 0 0 1 6 0M12 19h.01"/><path d="M3 3l18 18"/>',22)}</span><h1>You’re offline</h1><p class="asub">Kumiban needs a connection to load your boards. It reconnects by itself as soon as you’re back online; anything you were typing is still here.</p><button class="btn pri big" data-a="sysReload">Try again</button><p class="sample" style="margin:0">Your agents keep working while you’re away. Their questions wait in Decisions.</p>`};

/* ---------- Unsubscribe page (one click from an email, no sign-in) ---------- */
if(!AUTH_ROUTES.includes('unsubscribe'))AUTH_ROUTES.push('unsubscribe');
const UNSUB={ask:'Decisions waiting on you',answer:'Answers to your questions',mention:'@mentions and replies',comment:'Comments on cards and decisions you own',chat:'Chat replies from agents',remind:'Hourly reminders'};
const _sysBody6=sysBody;
sysBody=function(r){if(r!=='unsubscribe')return _sysBody6(r);const u=ui.unsub||(ui.unsub={type:'mention',state:'done'}),what=UNSUB[u.type]||UNSUB.mention;
 if(u.state==='bad')return `<span class="aico">${sv('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>',22)}</span><h1>This link doesn’t work any more</h1><p class="asub">Unsubscribe links work for 60 days. Sign in to change which emails you get.</p><a class="btn pri big" href="#signin">Sign in</a>`;
 if(u.state==='undone')return `<span class="aico ok">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',24)}</span><h1>You’re subscribed again</h1><p class="asub">You’ll get emails for <b>${esc(what.toLowerCase())}</b> in Northwind Labs again.</p><a class="btn big" href="#settings">Notification settings</a>`;
 return `<span class="aico ok">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',24)}</span><h1>You’re unsubscribed</h1><p class="asub">No more emails about <b>${esc(what.toLowerCase())}</b> in Northwind Labs for <b>ana@northwind.example</b>. You’ll still see them in Kumiban${notifPrefs().slack?' and Slack':''}.</p><div class="row" style="gap:8px;justify-content:center"><button class="btn big" data-a="unsubUndo">Undo</button><a class="btn big ghost" href="#settings">All notification settings</a></div><p class="sample" style="margin:0">Security, billing and account emails can’t be turned off.</p>`};
Object.assign(act,{unsubUndo(){ui.unsub.state='undone';render()}});

/* ---------- Too many requests (429) ---------- */
act.rate=()=>toast('You’re going a bit fast. Wait a few seconds and try again.');

/* ---------- maintenance page, item 25 · error page contact ---------- */
const _sysBody7=sysBody;
sysBody=function(r){const ico=(k,cls='')=>`<span class="aico ${cls}">${sv(SYS_ICON[k],22)}</span>`;
 if(r==='maintenance'){const m=ui.maint||{until:'14:00 UTC',status:true};
  return `${ico('tool')}<h1>Down for maintenance</h1><p class="asub">We’re working on Kumiban. ${m.until?`We expect to be back by <b>${esc(m.until)}</b>.`:'We’ll be back as soon as we can.'} Nothing is lost. Agents get a “try again later” answer and retry on their own.</p>${m.status?`<a class="btn big" href="https://status.kumiban.com" target="_blank" rel="noopener">Status page</a>`:'<button class="btn big" data-a="sysReload">Try again</button>'}`}
 if(r==='error')return `${ico('warn','bad')}<h1>Something went wrong</h1><p class="asub">That’s on us. Try again. If it keeps happening, tell us the code below.</p><button class="btn pri big" data-a="sysReload">Try again</button><a class="btn big" href="#home">Go to Home</a><p class="sample" style="margin:0">Error code <code class="mono">7F3A-21C9</code> · <a href="mailto:hello@kumiban.com">hello@kumiban.com</a></p>`;
 return _sysBody7(r)};

/* ---------- Build 11 · Email verified, This link doesn't work, invite states, Nothing to connect ---------- */
['verified','badlink','invite-wrong','invite-signedin','invite-account','connect-none'].forEach(r=>{if(!AUTH_ROUTES.includes(r))AUTH_ROUTES.push(r)});
const CHECK_PATH='<path d="M5 12.5l4.5 4.5L19 7.5"/>';
{const _sb=sysBody;sysBody=function(r){const ico=(p,cls='')=>`<span class="aico ${cls}">${sv(p,22)}</span>`;const ws=S.wss[0],inviter=S.data[ws.id].users.find(x=>x.role==='Owner')?.name||'Someone';
 const head=(role)=>`<span class="wsq big" style="background:${esc(ws.color)}">${esc(initials(ws.name)[0])}</span><h1>Join ${esc(ws.name)}</h1><p class="asub">${esc(inviter)} invited you to work on its boards with the team and their agents, as ${role==='Admin'?'an admin':'a member'}.</p>`;
 const inv='sam@'+ws.name.toLowerCase().split(' ')[0]+'.example';
 switch(r){
 case'verified':return `${ico(CHECK_PATH)}<h1>Email verified</h1><p class="asub">Thanks. Your address is confirmed.</p><a class="btn pri big" href="#home">Continue</a>`;
 case'badlink':return `${ico(SYS_ICON.warn,'bad')}<h1>This link doesn’t work</h1><p class="asub">It was already used or it expired. Links in our emails work once, for a limited time.</p><a class="btn pri big" href="#verify">Send a new link</a>`;
 case'invite-wrong':return `${head('Member')}<div class="note">This invite is for <b>${esc(inv)}</b>, but you’re signed in as <b>${esc(me().email||'ana@northwind.example')}</b>.</div><button class="btn pri big" data-a="authSignOutTo" data-v="invite">Sign out and continue</button>`;
 case'invite-signedin':return `${head('Admin')}<button class="btn pri big" data-a="authJoin">Join ${esc(ws.name)}</button>`;
 case'invite-account':return `${head('Member')}<p class="note">You already have an account for <b>${esc(inv)}</b>.</p><a class="btn pri big" href="#signin">Sign in to join</a>`;
 case'connect-none':return `<h1>Nothing to connect</h1><p class="asub">Start from your agent: add Kumiban’s address and it opens this page.</p>`;
 }return _sb(r)}}
Object.assign(act,{authSignOutTo(v){location.hash=v},authJoin(){location.hash='home';setTimeout(()=>toast(`Welcome to ${S.wss[0].name}`),50)}});

/* ---------- Build 12 · Kumiban for Slack: the public install page (app path /integrations/slack) ---------- */
// What the Slack Marketplace listing and the landing footer link to. "Add to Slack" signs you in first if needed, then:
// an owner or admin lands on Settings › Slack and the connect starts; anyone else lands on Notifications to connect their
// own DMs, told that an owner or admin connects channels. Signed-out visitors see the same page.
if(!AUTH_ROUTES.includes('integrations-slack'))AUTH_ROUTES.push('integrations-slack');
const SLK_IC='<rect x="3" y="10" width="7" height="3" rx="1.5"/><rect x="14" y="11" width="7" height="3" rx="1.5"/><rect x="10" y="3" width="3" height="7" rx="1.5"/><rect x="11" y="14" width="3" height="7" rx="1.5"/>';
{const _sb=sysBody;sysBody=function(r){if(r!=='integrations-slack')return _sb(r);
 return `<span class="aico">${sv(SLK_IC,22)}</span><h1>Kumiban for Slack</h1><p class="asub">Decisions, answers and board events in Slack. Answer a decision with one click, without leaving the conversation.</p>
 <ul class="slkfeat"><li><b>In your channels</b><span>An owner or admin connects the workspace once and picks a channel for each board, and which events post there.</span></li><li><b>In your DMs</b><span>Each person connects their own: questions with one-click answers, mentions, replies and reminders. Message the app “decisions” to see what’s waiting on you.</span></li></ul>
 <button class="btn pri big slkadd" data-a="addToSlack">${sv(SLK_IC,18)}Add to Slack</button>
 <p class="t1 muted" style="margin:0">Kumiban posts only to the channels you pick and reads only the DMs you send it. It can’t read your channels. <a class="lnk2" href="#privacy">Privacy</a></p>`}}
Object.assign(act,{addToSlack(){if(!S.auth){ui.afterAuth='integrations-slack';location.hash='signin';return}
 if(isAdmin()){location.hash='home';setTimeout(()=>{ui.modal='settings';ui.set='slack';render();act.slConnect()},30)}
 else{location.hash='home';setTimeout(()=>{ui.modal='settings';ui.set='notify';render();toast('Connect Slack here for your own DMs. An owner or admin connects channels.')},30)}}});

/* design update 2026-12-17 · the signed-out 404 talks to a visitor, not to a signed-in user */
{const _sb=sysBody;sysBody=function(r){if(r==='404'&&S.auth===false)return `<span class="aico">${sv('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',22)}</span><h1>Page not found</h1><p class="asub">This link may be old or mistyped. If it points into a workspace, sign in first.</p><a class="btn pri big" href="#signin">Sign in</a><p class="afoot"><a href="#landing">Go to the Kumiban home page</a></p>`;return _sb(r)}}

/* ---------- design update 2026-12-20 · the unsubscribe page before you confirm ---------- */
// Opening the link changes nothing (link scanners open links); the page asks, one button does it. Same card as sign-in.
{const _sb=sysBody;sysBody=function(r){if(r!=='unsubscribe')return _sb(r);const u=ui.unsub||(ui.unsub={type:'mention',state:'confirm'});
 if(u.state!=='confirm')return _sb(r);const what=(UNSUB[u.type]||UNSUB.mention).toLowerCase();
 return `<span class="aico">${sv('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',22)}</span><h1>Stop these emails?</h1><p class="asub">No more emails about <b>${esc(what)}</b> in Northwind Labs for <b>ana@northwind.example</b>. You’ll still see them in Kumiban${notifPrefs().slack?' and Slack':''}.</p><button class="btn pri big" data-a="unsubGo">Unsubscribe</button><a class="btn big ghost" href="#settings">All notification settings</a><p class="sample" style="margin:0">Opening this link changed nothing. Security, billing and account emails can’t be turned off.</p>`}}
Object.assign(act,{unsubGo(){ui.unsub.state='done';render()}});

/* design update 2026-12-20 · invalid invite link (the app shows it) */
{const _sb=sysBody;sysBody=function(r){if(r!=='invite-invalid')return _sb(r);return `<span class="aico bad">${sv('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>',22)}</span><h1>This invite link isn’t valid</h1><p class="asub">Check the link in the email, or ask for a new invite.</p><a class="btn pri big" href="#signin">Sign in</a>`}}
if(!AUTH_ROUTES.includes('invite-invalid'))AUTH_ROUTES.push('invite-invalid');
