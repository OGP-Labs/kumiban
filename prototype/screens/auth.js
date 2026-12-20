// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/auth.js · see prototype/README.md
/* ---------- signed-out pages: sign in, sign up, verify, forgot, reset, invite; onboarding ---------- */
const AUTH_ROUTES=['signin','signup','verify','forgot','reset','invite','welcome','authorize'];
const aerr=k=>ui.aerr&&ui.aerr[k]?`<span class="ferr" id="err-${k}" role="alert">${esc(ui.aerr[k])}</span>`:'';
const ainv=k=>ui.aerr&&ui.aerr[k]?`aria-invalid="true" aria-describedby="err-${k}"`:'';
const aval=k=>esc((ui.af||{})[k]||'');
const google=label=>`<button type="button" class="btn gbtn" data-a="authGoogle">${GICON} ${label}</button><div class="or"><span>or</span></div>`;
function authView(){
 const r=ui.auth,f=ui.af||{};let body='';
 if(r==='authorize')body=authzView();
 else if(r==='signin')body=`<h1>Sign in to Kumiban</h1>${google('Continue with Google')}
  <form data-f="signin" class="stack" style="gap:14px" novalidate>
  <label class="f">Email<input class="in" type="email" name="email" autocomplete="email" value="${aval('email')}" ${ainv('email')} autofocus required>${aerr('email')}</label>
  ${pwField('pw','Password','current-password','<a href="#forgot" class="lnk2">Forgot password?</a>')}
  ${aerr('form')}<button class="btn pri big">Sign in</button></form>
  <p class="afoot">New to Kumiban? <a href="#signup">Create an account</a></p>`;
 else if(r==='signup')body=`<h1>Create your account</h1><p class="asub">Start free with your whole team. Agents and guests are never billed.</p>${google('Sign up with Google')}
  <form data-f="signup" class="stack" style="gap:14px" novalidate>
  <label class="f">Full name<input class="in" name="name" autocomplete="name" value="${aval('name')}" ${ainv('name')} autofocus required>${aerr('name')}</label>
  <label class="f">Work email<input class="in" type="email" name="email" autocomplete="email" value="${aval('email')}" ${ainv('email')} required>${aerr('email')}</label>
  ${pwField('pw','Password','new-password')}<span class="sample" style="margin-top:-8px">At least 8 characters.</span>
  <button class="btn pri big">Create account</button>
  <p class="sample" style="margin:0;text-align:center">By creating an account you agree to the <a href="#terms">Terms</a> and <a href="#privacy">Privacy Policy</a>.</p></form>
  <p class="afoot">Already have an account? <a href="#signin">Sign in</a></p>`;
 else if(r==='verify')body=`<span class="aico">${sv('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',22)}</span><h1>Check your email</h1><p class="asub">We sent a link to <b>${esc(f.email||'your email')}</b>. Open it to verify your address and finish setting up.</p>
  <button class="btn pri big" data-a="authVerified">Open the link (demo)</button>
  <div class="row" style="justify-content:center;gap:16px"><button class="lnk2" data-a="authResend" ${ui.resendAt&&Date.now()-ui.resendAt<30000?'disabled':''}>Resend email</button><a class="lnk2" href="#signup">Use a different email</a></div>`;
 else if(r==='forgot')body=ui.sent?`<span class="aico">${sv('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',22)}</span><h1>Check your email</h1><p class="asub">If there's an account for <b>${esc(f.email)}</b>, we sent a link to reset the password. It works for 1 hour.</p>
  <button class="btn pri big" data-a="authResetLink">Open the link (demo)</button><p class="afoot"><a href="#signin">Back to sign in</a></p>`
  :`<h1>Reset your password</h1><p class="asub">Enter the email you sign in with and we'll send you a link.</p>
  <form data-f="forgot" class="stack" style="gap:14px" novalidate><label class="f">Email<input class="in" type="email" name="email" autocomplete="email" value="${aval('email')}" ${ainv('email')} autofocus required>${aerr('email')}</label><button class="btn pri big">Send reset link</button></form>
  <p class="afoot"><a href="#signin">Back to sign in</a></p>`;
 else if(r==='reset')body=`<h1>Choose a new password</h1><p class="asub">For ${esc(f.email||me().email||'your account')}.</p>
  <form data-f="reset" class="stack" style="gap:14px" novalidate>${pwField('pw','New password','new-password')}<label class="f">Confirm password<input class="in" type="${ui.showPw?'text':'password'}" name="pw2" autocomplete="new-password" ${ainv('pw2')} required>${aerr('pw2')}</label><button class="btn pri big">Update password and sign in</button></form>`;
 else if(r==='invite'){const ws=S.wss[0],u=S.data[ws.id].users.find(x=>x.role==='Owner');
  body=`<span class="wsq big" style="background:${esc(ws.color)}">${esc(initials(ws.name)[0])}</span><h1>Join ${esc(ws.name)}</h1><p class="asub">${esc(u?.name||'Someone')} invited you to work on its boards with the team and their agents.</p>
  ${google('Join with Google')}
  <form data-f="joinInvite" class="stack" style="gap:14px" novalidate>
  <label class="f">Email<input class="in" type="email" name="email" value="sam@${esc(ws.name.toLowerCase().split(' ')[0])}.example" readonly aria-readonly="true"></label>
  <label class="f">Full name<input class="in" name="name" autocomplete="name" value="${aval('name')}" ${ainv('name')} autofocus required>${aerr('name')}</label>
  ${pwField('pw','Password','new-password')}<button class="btn pri big">Join ${esc(ws.name)}</button></form>
  <p class="afoot">Already have an account? <a href="#signin">Sign in</a></p>`}
 else if(r==='welcome'){const st=ui.ob||1,dots=[1,2,3].map(i=>`<span class="${i<=st?'on':''}"></span>`).join('');
  if(st===1)body=`<div class="obdots" aria-label="Step 1 of 3">${dots}</div><h1>Name your workspace</h1><p class="asub">Usually your company or team. You can change it later.</p>
   <form data-f="obWs" class="stack" style="gap:14px" novalidate><label class="f">Workspace name<input class="in" name="wname" value="${aval('wname')}" placeholder="e.g. Northwind Labs" ${ainv('wname')} autofocus required>${aerr('wname')}</label><fieldset class="obrole"><legend>What do you do?</legend>${OB_ROLES.map(([v,l],i)=>`<label><input type="radio" name="role" value="${v}" ${(ui.af?.role||'pm')===v?'checked':''}><span>${l}</span></label>`).join('')}</fieldset><label class="obdec"><input type="checkbox" name="deconly"> Decisions only for now: our agents work elsewhere and come here to ask</label><button class="btn pri big">Continue</button></form>`;
  else body=obStep(st,dots)}
 return `<div class="auth"><div class="acard${fr('view')}"><a href="#home" class="alogo" aria-label="Kumiban">${LOGO.replace('width="22" height="22"','width="28" height="28"')}<b>Kumiban</b></a>${body}</div>
 ${r==='signin'||r==='signup'?`<p class="ademo">Demo: any email and password work. <a href="#invite">See an invite</a></p>`:''}</div>`;
}

const OB_ROLES=[['pm','Product manager'],['design','Designer'],['dev','Developer'],['lead','Founder or lead']];
function obStep(st,dots){if(st===3&&obDev()&&!ui.obClient)ui.obClient='Claude Code';return st===2?`<div class="obdots" aria-label="Step 2 of 3">${dots}</div><h1>Invite your team</h1><p class="asub">${obDev()?'Add the PMs and designers who’ll answer your agents’ questions.':'Add your developers. They connect their own agents, like Claude Code, after they join.'} Agents and guests are never billed.</p>
   <form data-f="obInvite" class="stack" style="gap:10px" novalidate>${[0,1,2].map(i=>`<div class="obrow"><input class="in" type="email" name="e${i}" aria-label="Teammate email ${i+1}" placeholder="name@company.com"><select class="in" name="r${i}" aria-label="Role for teammate ${i+1}"><option value="Member" selected>Member</option><option value="Admin">Admin</option></select></div>`).join('')}<span class="sample">Admins can manage people, agents and settings. Add guests later from a board's Share menu.</span>${aerr('e')}
   <button class="btn pri big" style="margin-top:4px">Send invites</button><button type="button" class="btn ghost big" data-a="obNext">Skip for now</button></form><button type="button" class="obtrello" data-a="importStart">${sv('<rect x="3" y="3" width="18" height="18" rx="3"/><rect x="6.5" y="6.5" width="4" height="10" rx="1"/><rect x="13.5" y="6.5" width="4" height="6" rx="1"/>',16)} Bring your boards from Trello</button>`:!obDev()&&!ui.obOwn?`<div class="obdots" aria-label="Step 3 of 3">${dots}</div><h1>Bring your developer’s agent</h1><p class="asub">Your developers connect their own agents after they join. Nothing to install for you. Send them this address if they ask.</p><div class="obaddr"><code>${esc(wsMcpUrl())}</code><button type="button" class="btn sm" data-a="copy" data-v="${esc(wsMcpUrl())}">Copy</button></div><button class="btn pri big" data-a="obDone">Done</button><button class="btn ghost big" data-a="obOwn">I’ll connect my own agent</button>`:`<div class="obdots" aria-label="Step 3 of 3">${dots}</div><h1>${obDev()?'Connect your agent':'Connect your first agent'}</h1><p class="asub">Where does your agent run? You'll get a token and a one-line setup.</p>
   <div class="obgrid">${CLIENTS.map(c=>`<button class="obtile ${ui.obClient===c?'on':''}" data-a="obClient" data-v="${esc(c)}" aria-pressed="${ui.obClient===c}"><b>${esc(c)}</b><span>${c==='Claude Code'?'Terminal command':c==='Cursor'?'mcp.json entry':c==='Other MCP client'?'Remote MCP server URL':'HTTP + webhooks'}</span></button>`).join('')}</div>
   <button class="btn pri big" data-a="obConnect" ${ui.obClient?'':'disabled'}>Continue</button><button class="btn ghost big" data-a="obDone">Skip for now</button>`}
function onboardModal(){const st=ui.ob===3?3:2,dots=[1,2,3].map(i=>`<span class="${i<=st?'on':''}"></span>`).join('');return `<div class="modal narrow ob" role="dialog" aria-modal="true" aria-label="Set up ${esc(curWs().name)}"><div class="mh" style="border:0;padding-bottom:0"><span class="obdots" aria-label="Step ${st} of 3">${dots}</span><button class="btn ib ghost end" aria-label="Close" data-a="close">${I.x}</button></div><div class="obbody">${obStep(st,'').replace(/<div class="obdots"[^>]*><\/div>/,'')}</div></div>`}

const INSTR_PH='e.g. Ask a person before schema changes, new infrastructure or anything customer-facing.\nLink the pull request in a comment when you finish a card.\nWrite comments in English.';
Object.assign(act,{pwReset(){toast(`Reset link sent to ${me().email||'your email'}`)}});
Object.assign(act,{signOut(){S.auth=false;ui.pop=null;ui.modal=null;save();ui.af={};location.hash='signin'}});
Object.assign(act,{authGoogle(){const r=ui.auth;S.auth=true;save();if(r==='signup'){ui.af={name:'Ana Ruiz',email:'ana@gmail.example'};ui.ob=1;location.hash='welcome'}else{location.hash='home';toast('Signed in with Google')}}});
Object.assign(act,{authResend(){ui.resendAt=Date.now();render();toast('Sent again. Check your spam folder too.');setTimeout(()=>{if(ui.auth==='verify')render()},30100)}});
Object.assign(act,{authResetLink(){location.hash='reset'}});
Object.assign(act,{reset(){confirmBox('Reset demo data?','All workspaces, boards, cards, decisions and messages go back to the starting example.','Reset',()=>{S=seed();sync();applyTheme();Object.assign(ui,{view:'home',board:null,dec:null,modal:null,dm:null});commit();toast('Demo data reset')})}});
Object.assign(forms,{signin(f){const e=f.elements,em=e.email.value.trim(),er={};ui.af={email:em};if(!EMAIL.test(em))er.email='Enter a valid email address.';if(!e.pw.value)er.pw='Enter your password.';ui.aerr=Object.keys(er).length?er:null;if(ui.aerr){render();return}S.auth=true;save();ui.af={};location.hash=ui.afterAuth?ui.afterAuth.slice(1):'home';ui.afterAuth=null;toast('Signed in')}});
Object.assign(forms,{signup(f){const e=f.elements,er={};ui.af={name:e.name.value.trim(),email:e.email.value.trim()};if(!ui.af.name)er.name='Enter your name.';if(!EMAIL.test(ui.af.email))er.email='Enter a valid email address.';if(e.pw.value.length<8)er.pw='Use at least 8 characters.';ui.aerr=Object.keys(er).length?er:null;if(ui.aerr){render();return}location.hash='verify'}});
Object.assign(forms,{forgot(f){const em=f.elements.email.value.trim();ui.af={email:em};if(!EMAIL.test(em)){ui.aerr={email:'Enter a valid email address.'};render();return}ui.aerr=null;ui.sent=true;render()}});
Object.assign(forms,{reset(f){const e=f.elements,er={};if(e.pw.value.length<8)er.pw='Use at least 8 characters.';else if(e.pw.value!==e.pw2.value)er.pw2="Passwords don't match.";ui.aerr=Object.keys(er).length?er:null;if(ui.aerr){render();return}S.auth=true;save();location.hash='home';toast('Password updated')}});

/* the page the agent opens in the browser: #authorize?client=…&board=… */
function authzParams(){const q=new URLSearchParams((location.hash.split('?')[1])||'');return {client:q.get('client')||'Claude Code',board:q.get('board')||'',expired:q.get('expired')==='1',demo:q.get('demo')||''}}
Object.assign(act,{authzDemo(){const c=ui.conn;ui.authz={state:'form'};ui.modal=null;location.hash='authorize?client='+encodeURIComponent(c.client)+(c.board?'&board='+c.board:'')}});
Object.assign(act,{authzSignin(){ui.afterAuth=location.hash;location.hash='signin'}});
Object.assign(act,{authzCancel(){ui.authz={state:'cancel'};render()}});
Object.assign(act,{authzBack(){const keep=ui.conn;location.hash='home';setTimeout(()=>{if(keep){ui.modal='settings';ui.set='agents';ui.conn=keep;render()}},30)}});
Object.assign(act,{disconnectAgent(v){const a=agent(v);if(!a)return;confirmBox(`Disconnect ${a.name}?`,'It signs out right away and can’t call Kumiban until someone connects it again. Its cards and decisions stay.','Disconnect',()=>{a.status='pending';a.connectedAt=null;ui.editAgent=null;commit();toast(a.name+' disconnected')})}});
forms.authzForm=function(f){const e=f.elements,p=authzParams(),name=e.aname.value.trim();if(!name)return;const id=uid('a');
 W.agents.push({id,name,ini:initials(name),owner:S.me,client:p.client,status:'connected',auth:'oauth',connectedAt:Date.now(),paused:false,busy:false,doing:'',perms:permsFrom(e),instr:e.instr.value.trim(),boards:e.boards.value?[e.boards.value]:[],token4:''});
 ui.authz={state:'done',name};commit()};
document.addEventListener('change',e=>{if(e.target.dataset?.c==='connBoard'&&ui.conn){ui.conn.board=e.target.value}});
function withWs(id,fn){const o=W;W=S.data[id];try{return fn()}finally{W=o}}

/* ---------- 1. Agent sign-in with several workspaces ---------- */
function azWss(p){let l=S.wss.map(w=>{const d=S.data[w.id],u=d&&d.users.find(x=>x.id===S.me);return u?{w,d,u}:null}).filter(Boolean);
 if(p.demo==='one'||p.demo==='reconnect')l=l.filter(x=>x.w.id===S.cur);
 if(p.demo==='guest')l=l.map(x=>({...x,u:{...x.u,role:'Guest'}}));
 if(p.demo==='mixed')l=l.map((x,i)=>i?({...x,u:{...x.u,role:'Guest'}}):x);
 return l}
function azBoards(x){return withWs(x.w.id,()=>liveBoards().filter(b=>canSee(b,S.me)))}
function azPrev(x,cl,p){const real=x.d.agents.find(a=>a.auth==='oauth'&&a.client===cl&&a.owner===S.me&&a.status!=='pending');if(real)return real;
 if(p.demo==='reconnect'&&x.w.id===S.cur)return {id:'demo-prev',name:`${shortClient(cl)} · ${first(me().name)}`,boards:[]};return null}
function authzView(){const p=authzParams(),z=ui.authz||(ui.authz={state:'form'}),cl=p.client,sc=shortClient(cl),ico=GUIDE_META[cl]?GUIDE_META[cl][0]:'AG';
 const head=`<div class="azlogos"><span class="gico gi-${ico.replace(/[^A-Z]/g,'x')}">${esc(ico)}</span><span class="azdots">···</span><span class="azh">${LOGO}</span></div>`;
 if(S.auth===false)return `${head}<h1>Sign in to connect ${esc(sc)}</h1><p class="asub">${esc(sc)} wants to connect to Kumiban. Sign in first, then pick the workspace it joins.</p><button class="btn pri big" data-a="authzSignin">Sign in</button>`;
 if(p.expired)return `${head}<h1>This link has expired</h1><p class="asub">Sign-in links work for 10 minutes. Go back to ${esc(sc)} and connect again; it opens a fresh link.</p>`;
 if(z.state==='done')return `<span class="aico ok">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',24)}</span><h1>${esc(z.name)} is connected</h1><p class="asub">It joined <b>${esc(z.wsName||'')}</b> and can see ${pl(z.nb||0,'board')}.</p>${(z.bn||[]).length?`<div class="azdone-b">${z.bn.slice(0,5).map(n=>`<span class="chip c-n">${esc(n)}</span>`).join('')}${z.bn.length>5?`<span class="t1 muted">+${z.bn.length-5} more</span>`:''}</div>`:''}<p class="asub" style="margin-top:0">It never sees more than you can. Change its boards any time on the Agents page. You can close this tab and go back to ${esc(sc)}.</p><button class="btn big" data-a="authzBack">Open Kumiban</button>`;
 if(z.state==='cancel'){const cl=esc(z.client||new URLSearchParams(location.hash.split('?')[1]||'').get('client')||'your agent');return `<span class="aico">${sv('<path d="M6 6l12 12M18 6L6 18"/>',22)}</span><h1>Not connected</h1><p class="asub">Nothing was shared, and ${cl} was told you said no. You can close this tab.</p><div class="box azagain"><b class="t2">Changed your mind?</b><p class="t2 muted" style="margin:4px 0 0">This sign-in can’t be reused. Start again from ${cl}${/claude code/i.test(cl)?': type <code>/mcp</code>, pick <b>kumiban</b> and choose <b>Authenticate</b>':''}.</p></div>`}
 const L=azWss(p),ok=L.filter(x=>x.u.role!=='Guest');
 if(!ok.length)return `${head}<h1>Guests can’t connect agents</h1><p class="asub">You’re a guest in ${esc(L.map(x=>x.w.name).join(', ')||'this workspace')}. Ask an admin to make you a member, then connect ${esc(sc)} again.</p><button class="btn big" data-a="authzCancel">Close</button>`;
 if(!z.ws||!ok.find(x=>x.w.id===z.ws))z.ws=(ok.find(x=>x.w.id===S.cur)||ok[0]).w.id;
 const x=ok.find(y=>y.w.id===z.ws),boards=azBoards(x),prev=azPrev(x,cl,p);
 const wsRow=(y,radio)=>{const g=y.u.role==='Guest',pv=!g&&azPrev(y,cl,p),on=y.w.id===z.ws,nb=azBoards(y).length;
  const meta=g?'Guest · guests can’t connect agents':pv?`Already connected as ${esc(pv.name)}`:`${esc(y.u.role)} · ${pl(nb,'board')} you can see`;
  return radio?`<label class="azw ${on?'on':''} ${g?'dis':''}"><input type="radio" name="azws" value="${y.w.id}" ${on?'checked':''} ${g?'disabled':''} data-c="azWs"><span class="wsq" style="background:${esc(y.w.color)}">${esc(initials(y.w.name)[0])}</span><span class="azwt"><b>${esc(y.w.name)}</b><span class="t1 muted">${meta}</span></span>${pv?'<span class="chip c-n">Reconnect</span>':''}</label>`
   :`<div class="azw one"><span class="wsq" style="background:${esc(y.w.color)}">${esc(initials(y.w.name)[0])}</span><span class="azwt"><b>${esc(y.w.name)}</b><span class="t1 muted">${meta}</span></span></div>`};
 const pick=L.length>1?`<fieldset class="azws"><legend>Which workspace should it join?</legend>${L.map(y=>wsRow(y,true)).join('')}</fieldset>`:`<div class="azws"><span class="azlbl">Workspace</span>${wsRow(x,false)}</div>`;
 const selB=z.board!==undefined?z.board:p.board,shown=prev?(prev.boards&&prev.boards.length?boards.filter(b=>prev.boards.includes(b.id)):boards):(selB?boards.filter(b=>b.id===selB):boards);
 const sees=`<div class="azsee"><span class="azlbl">It will see ${shown.length===boards.length&&boards.length>1?'every board you can see':pl(shown.length,'board')}</span><div class="azbl">${shown.slice(0,8).map(b=>`<span class="azb"><i style="background:${esc(b.color)}"></i>${esc(b.name)}</span>`).join('')}${shown.length>8?`<span class="azb">+${shown.length-8} more</span>`:''}${shown.length?'':'<span class="t1 muted">No boards yet. It can see new boards you can see.</span>'}</div></div>`;
 if(prev&&!z.fresh)return `${head}<h1>Reconnect ${esc(prev.name)}</h1><p class="asub">${esc(sc)} is signing in again. It keeps its name, boards, permissions and history.</p>${pick}${sees}
  <div class="row" style="gap:8px"><button class="btn big grow" data-a="authzCancel">Cancel</button><button class="btn pri big grow" data-a="authzAllow" data-v="${prev.id}">Reconnect</button></div><button class="btn ghost" data-a="authzFresh">Connect as a new agent instead</button>`;
 const def=z.name??`${sc} · ${first(me()?.name||'')}`;
 return `${head}<h1>Connect ${esc(sc)} to Kumiban</h1><p class="asub">${L.length>1?'Pick the workspace it joins. ':''}It works as an agent you own.</p>
  <form data-f="authzForm" class="stack" style="gap:16px;text-align:left">${pick}
  <label class="f">Agent name<input class="in" name="aname" value="${esc(def)}" data-c="azName" required></label>
  <label class="f">Boards<select class="in" name="boards" data-c="azBoard"><option value="">Every board I can see</option>${boards.map(b=>`<option value="${b.id}" ${selB===b.id?'selected':''}>${esc(b.name)}</option>`).join('')}</select></label>
  ${sees}
  <details class="azmore"><summary>Permissions and instructions</summary><div class="stack" style="gap:12px;margin-top:12px">${permsBox({move:true,edit:true,post:true,create:true,archive:false,lists:true},'')}
  <label class="f"><span>Instructions <span class="sample">(optional)</span></span><textarea class="in" name="instr" rows="3" placeholder="${esc(INSTR_PH)}"></textarea></label></div></details>
  <div class="row" style="gap:8px"><button type="button" class="btn big grow" data-a="authzCancel">Cancel</button><button class="btn pri big grow">Allow</button></div>
  <p class="sample" style="margin:0;text-align:center">You can disconnect it any time on the Agents page.</p></form>`}
forms.authzForm=function(f){const e=f.elements,p=authzParams(),z=ui.authz,name=e.aname.value.trim();if(!name)return;const id=uid('a'),x=azWss(p).find(y=>y.w.id===z.ws);if(!x)return;
 const perms=e.move?permsFrom(e):{move:true,edit:true,post:true,create:true,archive:false,lists:true};
 x.d.agents.push({id,name,ini:initials(name),owner:S.me,client:p.client,status:'connected',auth:'oauth',connectedAt:Date.now(),paused:false,busy:false,doing:'',perms,instr:(e.instr?.value||'').trim(),boards:e.boards.value?[e.boards.value]:[],token4:''});
 const nb=e.boards.value?1:azBoards(x).length;ui.authz={state:'done',name,wsName:x.w.name,nb,bn:e.boards.value?[(x.d.boards.find(b=>b.id===e.boards.value)||{}).name].filter(Boolean):azBoards(x).map(b=>b.name)};commit()};
Object.assign(act,{authzAllow(v){const p=authzParams(),z=ui.authz,x=azWss(p).find(y=>y.w.id===z.ws);const a=x&&x.d.agents.find(q=>q.id===v);if(a){a.status='connected';a.connectedAt=Date.now()}
  ui.authz={state:'done',name:a?a.name:`${shortClient(p.client)} · ${first(me().name)}`,wsName:x?x.w.name:'',nb:x?azBoards(x).length:0,bn:x?azBoards(x).map(b=>b.name):[]};commit()}});
Object.assign(act,{authzFresh(){ui.authz.fresh=true;render()}});
Object.assign(act,{authzRetry(){ui.authz={state:'form'};render()}});
document.addEventListener('change',e=>{const c=e.target.dataset?.c;if(!ui.authz)return;
 if(c==='azWs'){ui.authz.ws=e.target.value;ui.authz.fresh=false;ui.authz.board='';keepAzName();render()}
 else if(c==='azBoard'){ui.authz.board=e.target.value;keepAzName();render()}});
function keepAzName(){const i=document.querySelector('[data-c=azName]');if(i)ui.authz.name=i.value}
/* the "verify your email" banner (signed in, email not verified yet) */
function verifyBanner(){if(!S.prefs.unverified||ui.verifyHide)return '';return `<div class="vbanner" role="status">${sv(SYS_ICON.mail,16)}<span class="grow">Verify your email to get decisions and mentions by email. We sent a link to <b>${esc(me().email||'')}</b>.</span><button class="btn sm" data-a="verifyResend">Resend</button><button class="btn sm ghost" data-a="settings" data-v="account">Change email</button><button class="btn ib sm ghost" data-a="verifyDismiss" aria-label="Hide until next time">${I.x}</button></div>`}

/* ---------- hook into auth/route rendering ---------- */
const _authView=authView;
authView=function(){const r=ui.auth;
 if(r==='privacy'||r==='terms')return legalView(r);
 if(r==='emails'||r==='slack')return galleryView(r);
 const b=sysBody(r);if(b)return `<div class="auth"><div class="acard sys${fr('view')}"><a href="#home" class="alogo" aria-label="Kumiban">${LOGO.replace('width="22" height="22"','width="28" height="28"')}<b>Kumiban</b></a>${b}</div></div>`;
 if(r==='signup'&&S.prefs.selfHost&&!S.prefs.openSignup)return `<div class="auth"><div class="acard${fr('view')}"><a href="#home" class="alogo" aria-label="Kumiban">${LOGO.replace('width="22" height="22"','width="28" height="28"')}<b>Kumiban</b></a><span class="aico">${sv(SYS_ICON.lock,22)}</span><h1>Sign-up is by invite</h1><p class="asub">This Kumiban server only lets people in by invite. Ask an admin to invite you.</p><a class="btn big" href="#signin">Sign in</a></div></div>`;
 return _authView()};

/* ---------- Build 11 · Check your email: Continue to Kumiban, resend countdown; invite says the role ---------- */
{const _av=authView;authView=function(){let h=_av();const r=ui.auth;
 if(r==='verify'){const left=ui.resendAt?Math.max(0,30-Math.floor((Date.now()-ui.resendAt)/1000)):0;
  h=h.replace('<button class="btn pri big" data-a="authVerified">Open the link (demo)</button>','<button class="btn pri big" data-a="authContinue">Continue to Kumiban</button>')
   .replace(/<button class="lnk2" data-a="authResend"[^>]*>Resend email<\/button>/,`<button class="lnk2" data-a="authResend" ${left?'disabled':''}>${left?`Resend email (${left} s)`:'Resend email'}</button>`)
   ;h=h.replace(/(<a class="lnk2" href="#signup">Use a different email<\/a><\/div>)/,'$1<button class="lnk2 t1" style="align-self:center" data-a="authVerified" title="Demo only: the link in the email">Open the link (demo)</button>');
  if(left)setTimeout(()=>{if(ui.auth==='verify')render()},1000)}
 if(r==='invite')h=h.replace(/invited you to work on its boards with the team and their agents\.<\/p>/,'invited you to work on its boards with the team and their agents, as a member.</p>');
 return h}}
Object.assign(act,{authContinue(){S.prefs.unverified=true;act.authVerified()}});

/* ---------- design update 2026-12-17 · invite-only sign-in and sign-up ---------- */
// Three sign-up modes. open: as before. invite-form: invite-only with the Request an invite form (kumiban.com until billing
// goes live: ALLOW_SIGNUP off, both Turnstile keys). invite: invite-only with no form (a self-hosted server without Turnstile).
// Sign-in's footer and /signup follow the mode, so "Create an account" never leads a kumiban.com visitor to "Ask an admin".
const signupMode=()=>S.prefs.signupMode||(S.prefs.selfHost&&!S.prefs.openSignup?'invite':'open');
{const _av=authView;authView=function(){const r=ui.auth,m=signupMode();
 if(r==='signup'&&m==='invite-form')return `<div class="auth"><div class="acard"><a href="#home" class="alogo" aria-label="Kumiban">${LOGO.replace('width="22" height="22"','width="28" height="28"')}<b>Kumiban</b></a><span class="aico">${sv(SYS_ICON.lock,22)}</span><h1>Kumiban is invite-only for now</h1><p class="asub">Request an invite with your email and we’ll reply. Already invited? Open the link in your invite email to make your account.</p><a class="btn big pri" href="#landing" data-a="toInviteForm">Request an invite</a><p class="afoot">Have an account? <a href="#signin">Sign in</a></p></div></div>`;
 let h=_av();
 if(r==='signin'&&m!=='open')h=h.replace('<p class="afoot">New to Kumiban? <a href="#signup">Create an account</a></p>',m==='invite-form'?'<p class="afoot">No account yet? Kumiban is invite-only for now. <a href="#landing" data-a="toInviteForm">Request an invite</a></p>':'<p class="afoot">No account yet? Ask an admin of this Kumiban to invite you.</p>');
 return h}}
Object.assign(act,{toInviteForm(v,e){e&&e.preventDefault&&e.preventDefault();ui.inviteJump=true;location.hash='landing'}});

/* ---------- design update 2026-12-20 · sign-in states the app shows ---------- */
// Google sign-in coming back with an error: a banner at the top of the card, above "Continue with Google" (role=alert,
// --bad-bg, --bad-ink, alert icon); the three texts are the app's. Reset password: "For <email>." then "You’ll be signed in
// here and signed out everywhere else." and, under the form, "Link not working? Ask for a new one". A bad reset link keeps
// only the second line. Invalid invite: its own card (alert icon, "This invite link isn’t valid", Sign in).
const GOOGLE_ERR={google_failed:'Signing in with Google didn’t work. Try again.',google_unverified:'Your Google account’s email address isn’t verified. Verify it with Google, or sign in with email.',signup_closed:'There’s no Kumiban account for that Google address. Sign-up is by invite: ask someone in your team to invite you.'};
{const _av=authView;authView=function(){let h=_av();const r=ui.auth||(location.hash.slice(1).split('?')[0]);
 if((r==='signin'||r==='signup')&&ui.gerr&&GOOGLE_ERR[ui.gerr])h=h.replace(/(<h1>(Sign in to Kumiban|Create your account)<\/h1>(<p class="asub">[\s\S]*?<\/p>)?)/,`$1<div class="abanner bad" role="alert">${sv('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>',16)}<span>${esc(GOOGLE_ERR[ui.gerr])}</span></div>`);
 if(r==='reset'){h=h.replace(/(<h1>Choose a new password<\/h1><p class="asub">)([\s\S]*?)(<\/p>)/,(m,a,b,z)=>a+(ui.resetBad?'':b+' ')+'You’ll be signed in here and signed out everywhere else.'+z);
  if(!/Ask for a new one/.test(h))h=h.replace(/(<button class="btn pri big">Update password and sign in<\/button><\/form>)/,'$1<p class="afoot">Link not working? <a href="#forgot">Ask for a new one</a></p>')}
 return h}}

