// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/agents.js · see prototype/README.md
const ROLES={Owner:'Full control, billing, can delete the workspace. One per workspace.',Admin:'Manages members, agents and workspace settings. Sees all non-private boards.',Member:'Works on every non-private board and private boards they are added to. Can connect their own agents.',Guest:'Sees only the boards they are added to. Cannot connect agents or see workspace settings.'};
const agentBoards=a=>W.boards.filter(b=>agentSees(a,b));
const vagents=()=>isGuest()?W.agents.filter(a=>vboards().some(b=>agentSees(a,b)&&W.cards.some(c=>c.board===b.id&&c.agents.includes(a.id)))):W.agents;
const connectBtn=()=>isGuest()?'':`<button class="btn pri" data-a="connect">${I.plus} Connect an agent</button>`;
const agentLastSeen=a=>{if(!a)return 0;if(a.offline)return Math.min(a.lastSeen||0,Date.now()-3*3600e3);if(a.simLive||(a.sessions||[]).some(s=>s.sim==='live'))return Date.now();return Math.max(a.lastSeen||0,...(a.sessions||[]).map(s=>s.lastSeen||0))};
/* Online = the agent called Kumiban in the last 2 minutes (server sets a.lastSeen on every call) */
const agentOnline=a=>a&&a.status==='connected'&&!a.paused&&!a.capped&&Date.now()-agentLastSeen(a)<ONLINE_MS;
function menOptions(bid,cid){const b=board(bid),q=((ui.men||{}).q||'').toLowerCase(),c=cid&&card(cid);if(!b)return[];const ppl=W.users.filter(u=>u.id!==S.me&&canSee(b,u.id)).map(u=>({k:'u',id:u.id,label:u.name,ins:first(u.name),sub:u.role==='Guest'?'Guest':u.title||u.role,ref:U(u.id)}));const ags=vagents().filter(a=>agentSees(a,b)).sort((x,y)=>(c&&c.agents.includes(y.id)?1:0)-(c&&c.agents.includes(x.id)?1:0)).map(a=>({k:'a',id:a.id,label:a.name,ins:a.name,sub:`Agent${c&&c.agents.includes(a.id)?' · on this card':''}${agentOnline(a)?'':' · not running'}`,ref:A(a.id)}));return [...ppl,...ags].filter(o=>!q||o.label.toLowerCase().split(/\s+/).some(w=>w.startsWith(q))||o.label.toLowerCase().startsWith(q)).slice(0,7)}
const who=r=>{if(!r)return{name:'?',ini:'?'};if(r.type==='trello'){const ini=String(r.name||'?').split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase();return{name:r.name,full:r.name+' (from Trello)',ini,trello:true}}if(r.type==='agent'){const a=agent(r.id)||{name:'Removed agent',ini:'—'};const o=user(a.owner);return{name:a.name,full:a.name+(o?` (${first(o.name)}'s)`:''),ini:a.ini,photo:a.photo||'',agent:true}}const u=user(r.id)||{name:'Former member',ini:'—',color:'#94A3B8'};return{name:u.name,full:u.name,ini:u.ini,color:u.color}};
const ghOn=()=>!!(W.github&&W.github.connected);
const TIPS={dec:{t:'Questions from your agents',b:'When an agent needs a call that’s yours, it stops and asks here, with its context and options. Pick one or write your own answer, and the agent carries on by itself.'},chat:{t:'Chat with your team’s agents',b:'Message any agent in the workspace, yours or a teammate’s. For example, ask Marek’s Claude Code what it’s working on, or why PAY-142 is blocked. It sees what you’re looking at, and the line above the message box says whether it’s working on that board right now or will read it next time.'}};
const sessLive=s=>!!s&&(s.sim==='live'||Date.now()-s.lastSeen<SESS_LIVE);
const agentSessions=a=>(a?.sessions||[]).filter(s=>Date.now()-(s.sim==='live'?Date.now():s.lastSeen)<24*3600e3);
const liveOn=(a,bid)=>agentOnline(a)&&(a.sessions||[]).some(s=>sessLive(s)&&sessBoardId(s)===bid);
const boardSessions=bid=>W.agents.filter(a=>a.status==='connected'&&!a.paused).flatMap(a=>(a.sessions||[]).filter(s=>sessLive(s)&&sessBoardId(s)===bid).map(s=>({a,s})));
const stateLabel={offline:'Not connected',paused:'Paused',waiting:'Waiting on a person',running:'Working',idle:'Idle'};

/* ---------- agents directory ---------- */
function agentsView(){
 const q=(ui.aq||'').toLowerCase();
 let list=vagents().filter(a=>!q||(a.name+' '+(user(a.owner)?.name||'')).toLowerCase().includes(q));
 if(ui.adir==='mine')list=list.filter(a=>a.owner===S.me);
 if(ui.adir==='waiting')list=list.filter(a=>agentState(a)==='waiting');
 return `<div class="row wrap" style="justify-content:space-between;align-items:flex-end"><div><div class="eyebrow">${esc(curWs().name)}</div><h1 style="margin-top:4px">Agents</h1><p class="t2 muted" style="margin:6px 0 0">Everyone's agents in this workspace. Message any of them to ask what they're doing.</p></div>${isGuest()?'':`<button class="btn" data-a="connect">${I.plus} Connect your agent</button>`}</div>
 <div class="row wrap"><input class="in" id="aq" data-c="aq" value="${esc(ui.aq)}" placeholder="Find an agent or owner" aria-label="Find an agent" style="flex:0 1 280px"><div class="seg" role="tablist" aria-label="Show">${[['all','All · '+vagents().length],['mine','Mine']].map(([v,l])=>`<button role="tab" aria-selected="${ui.adir===v}" class="${ui.adir===v?'on':''}" data-a="adir" data-v="${v}">${l}</button>`).join('')}</div></div>
 <div class="box scroll" style="padding:0"><table class="tbl agtbl"><thead><tr><th style="padding-left:18px">Agent</th><th>Owner</th><th>Boards</th><th></th></tr></thead><tbody>
 ${list.map(a=>{const st=agentState(a),bs=[...new Set(W.cards.filter(c=>c.agents.includes(a.id)&&!c.archived).map(c=>c.board))].map(board).filter(b=>b&&canSee(b)),od=W.decisions.find(d=>d.status==='open'&&d.from.type==='agent'&&d.from.id===a.id);
 return `<tr><td style="padding-left:18px"><div class="row"><span class="ag s30">${agIn(a)}</span><div><b>${esc(a.name)}</b><div class="t1 muted">${esc(a.client)}</div>${a.capped?capChip(a):''}</div></div></td><td><div class="row">${av(U(a.owner),'s22')}${esc(user(a.owner)?.name||'—')}</div></td>
 <td><div class="row wrap" style="gap:4px">${bs.slice(0,3).map(b=>`<button class="chip c-n" style="border:0;cursor:pointer" data-a="board" data-v="${b.id}">${esc(b.name)}</button>`).join('')}${bs.length>3?`<span class="t1 muted">+${bs.length-3}</span>`:''}</div></td>
 <td style="white-space:nowrap;width:1%"><div class="row" style="justify-content:flex-end;gap:6px"><button class="btn sm" data-a="dm" data-v="${a.id}">${I.chat} Message</button>${a.owner===S.me||isAdmin()?`<button class="btn sm" data-a="manageAgent" data-v="${a.id}">Manage</button>`:'<button class="btn sm" style="visibility:hidden" tabindex="-1" aria-hidden="true">Manage</button>'}</div></td></tr>`}).join('')}</tbody></table>${list.length?'':W.agents.length?agentsEmpty(q):emptyBox(I.bot,'No agents yet','Connect Claude Code, Cursor or any MCP client. It works on cards next to your team and asks when it needs a decision.',connectBtn())}</div>`;
}
/* ---- connect guides, one per kind of agent (SPEC §6.0) ---- */
const GUIDE_GROUPS=[['Coding agents','Run in your terminal or editor and work on code',['Claude Code','Codex','Cursor','VS Code (Copilot)','Gemini CLI']],['Chat assistants','Work with you while you chat',['Claude (web & desktop)','ChatGPT']],['Anything else','Other tools and your own code',['Other MCP client','Custom (REST API)']]];
const GUIDE_META={'Claude Code':['CC','Anthropic’s coding agent'],'Codex':['CX','OpenAI · CLI, IDE and desktop app'],'Cursor':['CU','AI code editor'],'VS Code (Copilot)':['VS','GitHub Copilot agent mode'],'Gemini CLI':['GE','Google’s terminal agent'],'Claude (web & desktop)':['CL','claude.ai and the Claude apps'],'ChatGPT':['GP','chatgpt.com'],'Other MCP client':['MC','Anything that speaks MCP'],'Custom (REST API)':['{}','Scripts, CI jobs, n8n, your own agent']};
const OAUTH_CLIENTS=['Claude (web & desktop)','ChatGPT'];
function guide(client,tok){const T=tok||'<your token>';
 const G={
 'Claude Code':{steps:['Run this once, in any folder. It works in every project:','Start Claude Code and type <code>/mcp</code>. <b>kumiban</b> should show as connected.'],file:'Terminal',code:`claude mcp add --scope user --transport http kumiban ${MCP_URL} \\\n  --header "Authorization: Bearer ${T}"`,test:'What are my Kumiban cards?',tip:'Add a line to your CLAUDE.md: “When a choice is a person’s call, ask in Kumiban with ask_person instead of guessing.”'},
 'Codex':{steps:['Save the token in your shell profile (for example <code>~/.zshrc</code>):','Add Kumiban to <code>~/.codex/config.toml</code>. The Codex CLI, the IDE extension and the ChatGPT desktop app share this file:','Start Codex and type <code>/mcp</code> to check it’s connected.'],file:'~/.zshrc',code:`export KUMIBAN_TOKEN="${T}"`,file2:'~/.codex/config.toml',code2:`[mcp_servers.kumiban]\nurl = "${MCP_URL}"\nbearer_token_env_var = "KUMIBAN_TOKEN"`,test:'Which Kumiban cards am I on?',tip:'Add to AGENTS.md: “When a choice is a person’s call, ask in Kumiban with ask_person.”'},
 'Cursor':{steps:['Add Kumiban to <code>~/.cursor/mcp.json</code> (all projects) or <code>.cursor/mcp.json</code> (one project):','Open Cursor Settings → MCP. <b>kumiban</b> should show a green dot.'],file:'~/.cursor/mcp.json',code:`{\n  "mcpServers": {\n    "kumiban": {\n      "url": "${MCP_URL}",\n      "headers": { "Authorization": "Bearer ${T}" }\n    }\n  }\n}`,test:'List my Kumiban cards',tip:'Add a project rule: “When a choice is a person’s call, ask in Kumiban with ask_person.”'},
 'VS Code (Copilot)':{steps:['Create <code>.vscode/mcp.json</code> in your project. VS Code asks for the token the first time, so it never sits in the file:','Click <b>Start</b> above the server in the file, then paste your token when asked.','Open Copilot Chat in <b>Agent</b> mode. The Kumiban tools are listed under Tools.'],file:'.vscode/mcp.json',code:`{\n  "inputs": [\n    { "type": "promptString", "id": "kumiban-token",\n      "description": "Kumiban agent token", "password": true }\n  ],\n  "servers": {\n    "kumiban": {\n      "type": "http",\n      "url": "${MCP_URL}",\n      "headers": { "Authorization": "Bearer \${input:kumiban-token}" }\n    }\n  }\n}`,test:'What are my Kumiban cards?'},
 'Gemini CLI':{steps:['Add Kumiban to <code>~/.gemini/settings.json</code>:','Start Gemini CLI and type <code>/mcp</code> to check it’s connected.'],file:'~/.gemini/settings.json',code:`{\n  "mcpServers": {\n    "kumiban": {\n      "httpUrl": "${MCP_URL}",\n      "headers": { "Authorization": "Bearer ${T}" }\n    }\n  }\n}`,test:'Show my Kumiban cards'},
 'Claude (web & desktop)':{oauth:true,codeAt:1,steps:['In Claude, open <b>Customize → Connectors</b> and choose <b>Add custom connector</b>. On Team and Enterprise, an Owner adds it once in Organization settings.','Name it <b>Kumiban</b> and paste this URL:','Click <b>Connect</b>. Sign in to Kumiban, choose <b>this agent</b> and click Allow.'],file:'Server URL',code:MCP_URL,test:'What’s waiting on me in Kumiban?',note:'Claude works as this agent while you chat with it, in Claude on the web, desktop and phone.'},
 'ChatGPT':{oauth:true,codeAt:1,steps:['In ChatGPT, open <b>Plugins</b>, click <b>+</b> and choose <b>Add custom MCP server</b>. On Business and Enterprise, an admin may need to allow custom MCP servers first.','Paste this URL and choose <b>OAuth</b> for authentication:','Sign in to Kumiban, choose <b>this agent</b> and click Allow.'],file:'Server URL',code:MCP_URL,test:'What’s waiting on me in Kumiban?',note:'ChatGPT works as this agent while you chat with it.'},
 'Other MCP client':{steps:['Add a remote MCP server (Streamable HTTP) with this URL and header. If your client supports OAuth, you can sign in with Kumiban instead of using the header.'],file:'Remote MCP server',code:`URL:     ${MCP_URL}\nHeader:  Authorization: Bearer ${T}`,test:'List my Kumiban cards'},
 'Custom (REST API)':{steps:['Call the REST API with the token. Ask a person, then get the answer by polling or with a webhook:'],file:'REST API',code:`# Cards this agent is on\ncurl -H "Authorization: Bearer ${T}" \\\n  ${API_URL}/me/cards\n\n# Ask a person (returns a decision id)\ncurl -X POST -H "Authorization: Bearer ${T}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"card":"PAY-142","question":"…","options":["A","B"]}' \\\n  ${API_URL}/decisions\n\n# Get the answer: GET /decisions/{id}, or set a webhook URL\n# in this agent's settings to be called when it's answered.`,test:null,tip:'Works for scripts, CI jobs, n8n or Zapier, and agents you build yourself.'}};
 return G[client]||G['Other MCP client']}
function snippet(client,tok){const g=guide(client,tok);return{file:g.file,code:g.code2?g.code+'\n\n'+g.code2:g.code}}
const TOOLS=[['list_my_cards','Cards this agent is on: list, due date, checklist progress, open decisions'],['get_card','One card: description, checklists, comments, open decisions and the agent’s instructions'],['create_card','Add a card to a list on a board it can see'],['update_card','Move, edit or archive a card; tick or add checklist items'],['add_comment','Comment on a card'],['ask_person','Ask the card’s owner to decide, with options, its pick and attachments. Waits up to 50 s, then returns a decision id'],['get_decision','Check or wait for the answer to an earlier question'],['send_message','Message its owner, or comment on one of its decisions'],['read_messages','New direct messages, replies on its decisions and @mentions']];
function setAgents(){
 const c=ui.conn;
 if(c&&(c.step==='u0'||c.step==='u1'))return connUrlView(c);
 if(c&&c.step===0){return `<div class="row"><button class="btn sm ghost" data-a="connBack">‹ Agents</button><div class="steps end"><span class="on">1 · Pick</span><span>›</span><span>2 · Set up</span><span>›</span><span>3 · Connect</span></div></div><h2>${c.token?'Connect with a token':'Bring your agent'}</h2>${c.token?`<p class="t2 muted" style="margin:0">For custom agents, CI jobs and clients that can't open a browser. <button type="button" class="lnk2" data-a="connStart">Use sign-in instead</button></p>`:''}
  <p class="t2 muted" style="margin:0">Your agent keeps running where it runs today. Kumiban gives it a place to see its cards, report progress and ask people when a call is theirs. Pick what it runs in:</p>
  ${GUIDE_GROUPS.map(([g,d,list])=>`<div class="stack" style="gap:8px"><div><b class="t2">${g}</b> <span class="t1 muted">· ${d}</span></div><div class="gtiles">${list.map(x=>`<button class="gtile" data-a="connPick" data-v="${esc(x)}"><span class="gico gi-${GUIDE_META[x][0].replace(/[^A-Z]/g,'x')}">${esc(GUIDE_META[x][0])}</span><span class="grow"><b>${esc(x)}</b><span>${esc(GUIDE_META[x][1])}</span></span>${OAUTH_CLIENTS.includes(x)?'<span class="gtag">Sign in</span>':''}</button>`).join('')}</div></div>`).join('')}
  <p class="t1 muted" style="margin:0">Not sure? If it can use MCP tools, pick <b>Other MCP client</b>. If it’s your own code, pick <b>Custom (REST API)</b>.</p>`}
 if(c&&c.step===1){const canOwner=isAdmin();return `<div class="row"><button class="btn sm ghost" data-a="connBack">‹ Agents</button><div class="steps end"><span>1 · Pick</span><span>›</span><span class="on">2 · Set up</span><span>›</span><span>3 · Connect</span></div></div><h2>Set up ${esc(c.client||'your agent')}</h2>
  <p class="t2 muted" style="margin:0">Your agent keeps running where it runs today: your laptop, CI or a server. Kumiban doesn't run it. It gives the agent a place to read its work, report progress and ask people, over MCP or a REST API.</p>
  <form data-f="connCreate" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px">
  <label class="f">Name<input class="in" name="aname" required placeholder="e.g. ${esc(first(me().name))}’s ${esc((c.client||'Claude Code').replace(/ \(.*\)/,''))}"></label>
  <input type="hidden" name="client" value="${esc(c.client||'Other MCP client')}"><div class="f"><span>Runs in</span><div class="row" style="gap:8px;height:38px"><b class="t2">${esc(c.client||'Other MCP client')}</b><button type="button" class="lnk" data-a="connStart">Change</button></div></div>
  <label class="f">Owner<select class="in" name="owner" ${canOwner?'':'disabled'}>${W.users.filter(u=>u.role!=='Guest').map(u=>`<option value="${u.id}" ${u.id===S.me?'selected':''}>${esc(u.name)}</option>`).join('')}</select></label>
  <label class="f">Boards it can see<select class="in" name="boards"><option value="">Every board its owner can see</option>${vboards().map(b=>`<option value="${b.id}">Only ${esc(b.name)}</option>`).join('')}</select><span class="sample">An agent never sees more than its owner.</span></label>
  ${permsBox({move:true,edit:true,post:true,create:true,archive:false,lists:true},'')}
  <label class="f" style="grid-column:1/-1"><span>Instructions <span class="sample">(optional)</span></span><textarea class="in" name="instr" rows="4" placeholder="${esc(INSTR_PH)}"></textarea><span class="sample">The agent gets these every time it connects and with every card it reads. Its own access (git, cloud) stays where it is today.</span></label>
  <div class="row" style="grid-column:1/-1;justify-content:flex-end"><button type="button" class="btn" data-a="connBack">Cancel</button><button class="btn pri">${OAUTH_CLIENTS.includes(c.client)?'Create agent':'Create and get token'}</button></div></form>`}
 if(c&&c.step===2){const a=agent(c.agentId);if(!a){ui.conn=null;return setAgents()}const g=guide(a.client,c.token),connected=a.status==='connected',oauth=!!g.oauth;
  const codeBox=(file,code)=>`<div class="stack" style="gap:6px"><span class="t1 muted mono">${esc(file)}</span><div class="code"><pre class="diff mono">${esc(code)}</pre><button class="btn sm cp" data-a="copy" data-v="${esc(code)}">${I.copy} Copy</button></div></div>`;
  return `<div class="row"><button class="btn sm ghost" data-a="connBack">‹ Agents</button><div class="steps end"><span>1 · Pick</span><span>›</span><span>2 · Set up</span><span>›</span><span class="on">3 · Connect</span></div></div><h2>Connect ${esc(a.name)} <span class="t2 muted" style="font-weight:500">· ${esc(a.client)}</span></h2>
  ${oauth?`<div class="box stack" style="gap:4px"><b class="t2">No token to copy</b><span class="t2 muted">${esc(a.client)} signs in to Kumiban and you approve it, so the key never leaves Kumiban. ${esc(g.note||'')}</span></div>`:`<div class="box stack" style="gap:8px;background:var(--warn-bg);border-color:var(--warn-line)"><b class="t2" style="color:var(--warn-ink)">Your token is in the setup below. It’s shown once.</b><div class="row"><code class="mono grow" style="font-size:13px;overflow-wrap:anywhere">${esc(c.token)}</code><button class="btn sm" data-a="copy" data-v="${esc(c.token)}">${I.copy} Copy</button></div><span class="t1 muted">Lost it? Rotate the token in this agent’s settings. The old one stops working.</span></div>`}
  <ol class="gsteps">${g.steps.map((t,i)=>`<li><span class="gn">${i+1}</span><div class="grow stack" style="gap:8px"><span class="t2">${t}</span>${i===(g.codeAt||0)?codeBox(g.file,g.code):i===1&&g.code2?codeBox(g.file2,g.code2):''}</div></li>`).join('')}
  <li><span class="gn">${g.steps.length+1}</span><div class="grow stack" style="gap:4px"><span class="t2"><b>Check it works.</b> ${g.test?`Ask your agent: <i>“${esc(g.test)}”</i>`:'Call <code class="mono">GET /v1/me</code> with the token.'} This page updates as soon as the first call arrives.</span>${g.tip?`<span class="t1 muted">Tip: ${esc(g.tip)}</span>`:''}</div></li></ol>
  <div class="row box">${connected?`<span class="dot d-running"></span><b class="grow">Connected · first call received</b><button class="btn" data-a="dm" data-v="${a.id}">${I.chat} Message it</button><button class="btn pri" data-a="connBack">Done</button>`:`<span class="pulse"></span><span class="grow">Waiting for ${esc(a.name)} to connect…</span><button class="btn sm" data-a="simConnect" data-v="${a.id}">Simulate connection (demo)</button>`}</div>${connected?`<p class="t2 muted" style="margin:0">Next: add ${esc(a.name)} to a card under Members. Those are its cards. It can also read, update and comment on any card on the boards it can see.</p>`:''}
  <details class="box"><summary class="b t2" style="cursor:pointer">What the agent can do: ${TOOLS.length} tools</summary><div class="stack" style="gap:6px;margin-top:10px">${TOOLS.map(([n,d])=>`<div class="row t2" style="align-items:flex-start"><code class="mono" style="width:130px;flex:none;color:var(--acc)">${n}</code><span class="sub">${d}</span></div>`).join('')}<p class="t2 muted" style="margin:6px 0 0">When the agent calls <code class="mono">ask_person</code>, the question shows up in Decisions and on the card, and the agent pauses until someone answers.</p></div></details>
  <span class="sample">api.kumiban.example is a placeholder for the product's real address.</span>`}
 if(ui.editAgent){const a=agent(ui.editAgent);if(!a){ui.editAgent=null;return setAgents()}const can=isAdmin()||a.owner===S.me,dis=can?'':'disabled';
  return `<div class="row"><button class="btn sm ghost" data-a="connBack">‹ Agents</button></div><div class="row"><span class="agpic">${can?`<label class="agpick" title="Change picture"><span class="ag s56">${agIn(a)}</span><span class="agcam">${sv('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',13)}</span><input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-c="agPhoto" data-v="${a.id}" class="sr" aria-label="Change picture for ${esc(a.name)}"></label>`:`<span class="ag s56">${agIn(a)}</span>`}</span><div class="grow"><h2>${esc(a.name)}</h2><div class="t2 muted row"><span class="dot d-${agentState(a)}"></span>${stateLabel[agentState(a)]} · ${esc(a.client)}${a.status==='connected'&&a.connectedAt?' · connected '+fullDate(a.connectedAt):''} · token ••••${esc(a.token4)}</div>${can?`<div class="row t2" style="gap:6px;margin-top:8px"><label class="btn sm" style="cursor:pointer">${a.photo?'Change picture':'Upload picture'}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-c="agPhoto" data-v="${a.id}" class="sr"></label>${a.photo?`<button class="btn sm ghost" data-a="agPhotoDel" data-v="${a.id}">Remove picture</button>`:''}</div>`:''}</div></div>
  ${can?(()=>{const sn=snippet(a.client,'<your token>');return `<details class="box"><summary class="b t2" style="cursor:pointer">Setup instructions</summary><div class="stack" style="gap:8px;margin-top:10px"><span class="t2 muted">${esc(sn.file)}</span><div class="code"><pre class="diff mono">${esc(sn.code)}</pre></div><span class="sample">The token is only shown when it's created. Lost it? Rotate the token below and paste the new one.</span></div></details>`})():''}
  ${sessBox(a)}
  ${can?'':`<div class="chip c-n" style="align-self:flex-start">Only the owner or an admin can change this agent.</div>`}
  <form data-f="saveAgent" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px">
  <label class="f">Name<input class="in" name="aname" required value="${esc(a.name)}" ${dis}></label>
  <label class="f">Owner<select class="in" name="owner" ${isAdmin()?'':'disabled'}>${W.users.filter(u=>u.role!=='Guest').map(u=>`<option value="${u.id}" ${u.id===a.owner?'selected':''}>${esc(u.name)}</option>`).join('')}</select></label>
  <label class="f">Boards it can see<select class="in" name="boards" ${dis}><option value="">Every board its owner can see</option>${W.boards.filter(b=>canSee(b,a.owner)).map(b=>`<option value="${b.id}" ${(a.boards||[])[0]===b.id?'selected':''}>Only ${esc(b.name)}</option>`).join('')}</select></label>
  ${permsBox(a.perms,dis)}
  <div style="grid-column:1/-1" class="t2"><span class="sub" style="font-weight:500">Sees ${agentBoards(a).length} board${agentBoards(a).length===1?'':'s'}:</span> ${agentBoards(a).map(b=>`<span class="chip c-n">${esc(b.name)}</span>`).join(' ')||'<span class="muted">none</span>'} <span class="sample">· never more than ${esc(first(user(a.owner)?.name))} can see</span></div>
  <label class="f" style="grid-column:1/-1"><span>Instructions <span class="sample">(optional)</span></span><textarea class="in" name="instr" rows="4" placeholder="${esc(INSTR_PH)}" ${dis}>${esc(instrOf(a))}</textarea><span class="sample">Sent when it connects and with every card it reads.</span></label>
  ${can?`<div class="row wrap" style="grid-column:1/-1"><button type="button" class="btn" data-a="pauseAgent" data-v="${a.id}">${a.paused?'Resume':'Pause'}</button>${a.auth==='oauth'?`<span class="chip c-n" title="This agent signed in through the browser. There is no token to rotate.">Connected by sign-in</span><button type="button" class="btn" data-a="disconnectAgent" data-v="${a.id}">Disconnect</button>`:`<button type="button" class="btn" data-a="rotate" data-v="${a.id}">Rotate token</button>`}<button type="button" class="btn danger" data-a="delAgent" data-v="${a.id}">${I.trash} Remove</button><button class="btn pri end">Save</button></div>`:''}</form>`}
 return `<div class="row"><h2 class="grow">Agents · ${W.agents.length}</h2><button class="btn pri" data-a="connect">${I.plus} Connect an agent</button></div><p class="t2 muted" style="margin:0">${isAdmin()?'As an admin you can manage every agent.':'You can manage the agents you own.'} Anyone can connect their own agent.</p>
 <div class="box scroll" style="padding:0"><table class="tbl sagtbl"><thead><tr><th style="padding-left:16px">Agent</th><th>Owner</th><th>Connection</th><th></th></tr></thead><tbody>${W.agents.map(a=>`<tr class="click" data-a="manageAgent" data-v="${a.id}"><td style="padding-left:16px"><div class="row"><span class="ag">${agIn(a)}</span><div><b>${esc(a.name)}</b><div class="t1 muted">${esc(a.client)}</div></div></div></td><td>${esc(user(a.owner)?.name||'—')}</td><td><div class="row t2"><span class="dot d-${agentState(a)}"></span>${a.status==='pending'?'Not connected yet':a.paused?'Paused':'Connected'} · ••••${esc(a.token4)}</div></td><td style="text-align:right"><span class="addc">${isAdmin()||a.owner===S.me?'Manage':'View'} ›</span></td></tr>`).join('')}</tbody></table>${W.agents.length?'':'<div class="empty">No agents yet. Connect the first one.</div>'}</div>`;
}
const instrOf=a=>a.instr??(a.mustAsk?`Ask a person before: ${a.mustAsk}.`:'');
function permsBox(p,dis){p=p||{};return `<fieldset class="perms"><legend>Can do without asking</legend>${PERMS.map(([k,l])=>`<label><input type="checkbox" name="${k}" ${p[k]?'checked':''} ${dis}> ${l}</label>`).join('')}<span class="sample" style="flex-basis:100%">Always allowed: read cards on boards it can see, and ask a person. Never allowed: delete anything, or change boards, people or settings.</span></fieldset>`}
function sessBox(a){const ss=a.sessions||[];if(!ss.length)return `<div class="box stack" style="gap:6px"><b class="t2">Sessions</b><span class="t2" style="font-weight:500">No sessions yet</span><span class="t2 muted">A session starts each time ${esc(a.name)} runs in a repository and calls Kumiban. It shows here as “${esc(a.name)} · project”, with its branch, task and board.</span>${/Claude Code|Codex|Cursor|Gemini|VS Code|Windsurf/.test(a.client||'')?`<span class="t1 muted">To start one, open a project folder and ask ${esc(a.client)} to work on a card.</span>`:''}</div>`;
 return `<div class="box stack" style="gap:8px"><div class="row"><b class="t2 grow">Sessions</b><span class="t1 muted">${ss.filter(sessLive).length} live</span></div>${ss.map(s=>{const bid=sessBoardId(s),bd=board(bid),live=sessLive(s);return `<div class="sessrow ${live?'live':''}"><span class="livedot ${live?'':'off'}"></span><span class="grow" style="min-width:0"><span class="t2"><b>${esc(sessLabel(a,s))}</b></span><span class="t1 muted" style="display:block">${esc(sessSub(s))}</span><span class="t1 muted" style="display:block">${bd?`On <button type="button" class="ctxlink" data-a="board" data-v="${bd.id}">${esc(bd.name)}</button>`:'No board linked to this repository'} · <span class="mono">${esc(s.repo)}</span> · ${live?'open now':'last seen '+ago(s.lastSeen)}</span></span></div>`}).join('')}<span class="sample">A session is one run of the agent in one repository. Link a repository to a board in the board's settings.</span></div>`}
Object.assign(act,{googleToggle(){const a=S.account||(S.account={google:true,hasPw:true});if(a.google&&!a.hasPw){toast('Add a password first');return}a.google=!a.google;commit();toast(a.google?'Google connected':'Google disconnected')}});
Object.assign(act,{ghConnect(){W.github={connected:true,org:'northwind',repos:['northwind/payments','northwind/web']};commit();toast('GitHub connected (demo)')}});
Object.assign(act,{ghDisconnect(){W.github={connected:false};commit();toast('GitHub disconnected')}});
Object.assign(act,{connect(){if(isGuest()){toast("Guests can't connect agents");return}ui.modal='settings';ui.set='agents';ui.editAgent=null;ui.conn={step:'u0'};render()}});
Object.assign(act,{connStart(){const c=ui.conn;ui.conn={step:'u0',client:c?.client,board:c?.board};render()}});
Object.assign(act,{connPick(v){ui.conn={step:1,client:v};render();$('input[name=aname]')?.focus()}});
Object.assign(act,{connBack(){ui.conn=null;ui.editAgent=null;render()}});
Object.assign(act,{connTab(v){ui.conn.tab=v;render()}});
Object.assign(act,{simConnect(v){const a=agent(v);a.status='connected';a.connectedAt=Date.now();(W.dms[v]=W.dms[v]||[]).push({by:A(v),text:`Connected. I can see ${a.boards&&a.boards.length?board(a.boards[0])?.name:'all boards'}${instrOf(a)?' and I have your instructions':''}. Add me to a card to get started.`,at:Date.now()});commit();toast(a.name+' connected')}});
Object.assign(act,{rotate(v){const a=agent(v);confirmBox(`Rotate ${a.name}'s token?`,'The current token stops working right away. You will paste the new one into the agent.','Rotate token',()=>{const t=token();a.token4=t.slice(-4);a.status='pending';ui.editAgent=null;ui.conn={step:2,agentId:v,token:t,tab:a.client};commit()})}});
Object.assign(act,{letAgent(v){const d=dec(v),r=d.options.find(o=>o.rec);if(r)resolveDec(d,r.k,'Go with your recommendation.')}});
Object.assign(act,{reply(v){const d=dec(v),t=($('#dnote')?.value||'').trim();if(!t){toast('Write something first');$('#dnote')?.focus();return}
  d.thread.push({by:U(S.me),text:t,at:Date.now()});
  const ag=d.to.type==='agent'?d.to.id:d.from.type==='agent'?d.from.id:null;
  if(!ag&&d.to.type==='user'&&d.to.id!==S.me)notify(`${me().name} replied on: ${d.title}`,d.id,null,{to:d.to.id,type:'mention',by:U(S.me)});
  if(ag){ui.typing=d.id;later(()=>{ui.typing=null;d.thread.push({by:A(ag),text:agentSays(t),at:Date.now()});if(d.to.type==='agent'){d.status='resolved';d.answer={opt:'',note:'Answered by '+agent(ag)?.name,by:S.me,at:Date.now()};notify(`${agent(ag)?.name} answered: ${d.title}`,d.id,null,{type:'answer',by:A(ag)})}})}
  commit()}});
Object.assign(act,{togAgent(v){const c=card(ui.card),i=c.agents.indexOf(v);if(i<0&&!agentSees(agent(v),board(c.board))){toast(`${agent(v).name} can't see this board`);return}if(i>=0){c.agents.splice(i,1);log(c,`${agent(v).name} removed from the card`)}else{c.agents.push(v);log(c,`${agent(v).name} added to the card`)}commit()}});
Object.assign(act,{pauseAgent(v){const a=agent(v);a.paused=!a.paused;if(a.paused){a.busy=false;a.doing=''}(W.dms[v]=W.dms[v]||[]).push({by:A(v),text:a.paused?`Paused by ${me().name}. I won't act until resumed.`:`Resumed by ${me().name}.`,at:Date.now()});commit();toast(`${a.name} ${a.paused?'paused':'resumed'}`)}});
Object.assign(act,{delAgent(v){const a=agent(v);confirmBox(`Remove ${a.name}?`,`Its token stops working, it's taken off ${W.cards.filter(c=>c.agents.includes(v)).length} cards and its open questions are withdrawn.`,'Remove agent',()=>{const s=snap();W.agents=W.agents.filter(x=>x!==a);W.cards.forEach(c=>c.agents=c.agents.filter(x=>x!==v));W.decisions=W.decisions.filter(d=>!(d.status==='open'&&((d.from.type==='agent'&&d.from.id===v)||(d.to.type==='agent'&&d.to.id===v))));delete W.dms[v];delete W.unread[v];if(ui.dm===v)ui.dm=null;ui.editAgent=null;commit();toast(a.name+' removed',s)})}});
Object.assign(act,{npSlackTest(){toast(`Test DM sent to @${notifPrefs().slackUser||'you'}: “Kumiban is connected. This is a test message.”`)}});
Object.assign(forms,{connCreate(f){const e=f.elements,name=e.aname.value.trim();if(!name)return;if(e.boards.value&&!canSee(board(e.boards.value),e.owner.value||S.me)){toast(`${user(e.owner.value).name} can't see that board, so the agent can't either`);return}const id=uid('a'),t=token();
  W.agents.push({id,name,ini:initials(name),owner:e.owner.value||S.me,client:e.client.value,status:'pending',paused:false,busy:false,doing:'',perms:permsFrom(e),instr:e.instr.value.trim(),boards:e.boards.value?[e.boards.value]:[],token4:t.slice(-4)});
  ui.conn={step:2,agentId:id,token:OAUTH_CLIENTS.includes(e.client.value)?null:t,tab:e.client.value};commit()}});
Object.assign(forms,{saveAgent(f){const e=f.elements,a=agent(ui.editAgent),name=e.aname.value.trim();if(!a||!name)return;Object.assign(a,{name,ini:initials(name),owner:e.owner.value||a.owner,perms:permsFrom(e),instr:e.instr.value.trim(),boards:e.boards.value&&canSee(board(e.boards.value),e.owner.value||a.owner)?[e.boards.value]:[]});W.cards.forEach(c=>{if(c.agents.includes(a.id)&&!agentSees(a,board(c.board)))c.agents=c.agents.filter(x=>x!==a.id)});commit();toast('Agent saved')}});

/* ---------- connect an agent by URL (MCP sign-in) ---------- */
GUIDE_META['Windsurf']=['WS','Codeium’s AI editor'];
const URL_CLIENTS=['Claude Code','Cursor','Codex','VS Code (Copilot)','Windsurf','Gemini CLI','Claude (web & desktop)','ChatGPT','Other MCP client'];
const wsSlug=()=>(curWs()?.name||'workspace').toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9-]/g,'');
const wsMcpUrl=()=>MCP_URL;
const shortClient=c=>c.replace(/ \(.*\)/,'');
function urlGuide(cl,u){
 const G={
 'Claude Code':{steps:['Run this once, in any folder. It works in every project:','In Claude Code, type <code>/mcp</code>, pick <b>kumiban</b> and choose <b>Authenticate</b>.'],file:'Terminal',code:`claude mcp add --scope user --transport http kumiban ${u}`},
 'Cursor':{steps:['Add Kumiban to <code>~/.cursor/mcp.json</code>:','Open Cursor Settings → MCP and click <b>Connect</b> next to kumiban.'],file:'~/.cursor/mcp.json',code:`{\n  "mcpServers": {\n    "kumiban": { "url": "${u}" }\n  }\n}`},
 'Codex':{steps:['Add Kumiban to <code>~/.codex/config.toml</code>:','Run <code>codex mcp login kumiban</code>.'],file:'~/.codex/config.toml',code:`[mcp_servers.kumiban]\nurl = "${u}"`},
 'VS Code (Copilot)':{steps:['Create <code>.vscode/mcp.json</code> in your project:','Click <b>Start</b> above the server, then <b>Allow</b> when VS Code asks to sign in.'],file:'.vscode/mcp.json',code:`{\n  "servers": {\n    "kumiban": { "type": "http", "url": "${u}" }\n  }\n}`},
 'Windsurf':{steps:['Add Kumiban to <code>~/.codeium/windsurf/mcp_config.json</code>:','Open Windsurf Settings → MCP, refresh, and sign in when asked.'],file:'mcp_config.json',code:`{\n  "mcpServers": {\n    "kumiban": { "serverUrl": "${u}" }\n  }\n}`},
 'Gemini CLI':{steps:['Add Kumiban to <code>~/.gemini/settings.json</code>:','Start Gemini CLI and run <code>/mcp auth kumiban</code>.'],file:'~/.gemini/settings.json',code:`{\n  "mcpServers": {\n    "kumiban": { "httpUrl": "${u}" }\n  }\n}`},
 'Claude (web & desktop)':{steps:['In Claude, open <b>Settings → Connectors → Add custom connector</b>.','Name it <b>Kumiban</b>, paste the address and click <b>Connect</b>.'],file:'Address',code:u},
 'ChatGPT':{steps:['In ChatGPT, open <b>Settings → Apps &amp; Connectors → Create</b> (developer mode on).','Paste the address, choose <b>OAuth</b> and click <b>Create</b>.'],file:'Address',code:u},
 'Other MCP client':{steps:['Add a remote MCP server (Streamable HTTP) with this address:','If your client supports MCP sign-in, it opens your browser. If not, use a token instead (below).'],file:'Address',code:u}};
 return G[cl]||G['Other MCP client']}
function connUrlView(c){
 const steps=(n)=>`<div class="steps end"><span class="${n===0?'on':''}">1 · Choose</span><span>›</span><span class="${n===1?'on':''}">2 · Connect</span></div>`;
 if(c.step==='u0'){const bs=vboards();return `<div class="row"><button class="btn sm ghost" data-a="connBack">‹ Agents</button>${steps(0)}</div><h2>Connect an agent</h2>
  <p class="t2 muted" style="margin:0">Your agent keeps running where it runs today. You add Kumiban's address to it, it opens your browser, and you approve it. No token to copy.</p>
  <div class="stack" style="gap:8px"><b class="t2">1. Which agent?</b><div class="gtiles">${URL_CLIENTS.map(x=>`<button type="button" class="gtile ${c.client===x?'on':''}" data-a="connUrlPick" data-v="${esc(x)}" aria-pressed="${c.client===x}"><span class="gico gi-${GUIDE_META[x][0].replace(/[^A-Z]/g,'x')}">${esc(GUIDE_META[x][0])}</span><span class="grow"><b>${esc(x)}</b><span>${esc(GUIDE_META[x][1])}</span></span></button>`).join('')}</div></div>
  <label class="f" style="max-width:420px"><b class="t2" style="color:var(--ink)">2. Which board will it work on?</b><select class="in" id="connBoard" data-c="connBoard"><option value="">Every board I can see</option>${bs.map(b=>`<option value="${b.id}" ${c.board===b.id?'selected':''}>${esc(b.name)}</option>`).join('')}</select><span class="sample">You can change this and its permissions any time. An agent never sees more than you.</span></label>
  <div class="row"><button type="button" class="lnk2" data-a="connToken">Custom agent or no browser? Use a token instead</button><span class="grow"></span><button class="btn pri" data-a="connUrlNext" ${c.client?'':'disabled'}>Continue</button></div>`}
 const g=urlGuide(c.client,wsMcpUrl()),a=W.agents.find(x=>x.auth==='oauth'&&x.client===c.client&&(x.connectedAt||0)>=c.since);
 const codeBox=(file,code)=>`<div class="stack" style="gap:6px"><span class="t1 muted mono">${esc(file)}</span><div class="code"><pre class="diff mono">${esc(code)}</pre><button class="btn sm cp" data-a="copy" data-v="${esc(code)}">${I.copy} Copy</button></div></div>`;
 return `<div class="row"><button class="btn sm ghost" data-a="connStart">‹ Back</button>${steps(1)}</div><h2>Connect ${esc(c.client)}</h2>
  <div class="box stack" style="gap:8px"><span class="t1 muted">Kumiban's address · the same for every workspace</span><div class="row" style="gap:8px"><code class="mono addr grow">${esc(wsMcpUrl())}</code><button class="btn sm" data-a="copy" data-v="${esc(wsMcpUrl())}">${I.copy} Copy</button></div></div>
  <ol class="gsteps">${g.steps.map((t,i)=>`<li><span class="gn">${i+1}</span><div class="grow stack" style="gap:8px"><span class="t2">${t}</span>${i===0&&g.file!=='Address'?codeBox(g.file,g.code):''}</div></li>`).join('')}
  <li><span class="gn">${g.steps.length+1}</span><div class="grow"><span class="t2"><b>Your agent opens a browser to sign in.</b> Approve it there and this page updates by itself.</span></div></li></ol>
  <div class="box row connlive ${a?'ok':''}" aria-live="polite">${a?`<span class="okc">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',14)}</span><span class="grow"><b>Connected</b> · ${esc(a.name)}</span><button class="btn" data-a="dm" data-v="${a.id}">${I.chat} Message it</button><button class="btn pri" data-a="connBack">Done</button>`:`<span class="spin" aria-hidden="true"></span><span class="grow t2">Waiting for the agent to sign in…</span><button class="btn sm ghost" data-a="authzDemo" title="Demo only: opens the page your agent would open">Open the sign-in page (demo)</button>`}</div>
  <p class="t1 muted" style="margin:0">Nothing happens? Check the address, restart the agent, or <button type="button" class="lnk2" data-a="connToken">use a token instead</button>.</p>`}
Object.assign(act,{connUrlPick(v){ui.conn.client=v;render()}});
Object.assign(act,{connUrlNext(){if(!ui.conn.client)return;ui.conn.step='u1';ui.conn.since=Date.now();render()}});
Object.assign(act,{connToken(){ui.conn={step:0,token:true};render()}});

/* ---------- sessions: "<agent> · <project>", branch and task underneath ---------- */
function sessProject(s){const b=board(sessBoardId(s));return b?b.name:String(s.repo||'').split('/').pop()}
function sessLabel(a,s){return `${a?a.name:'Agent'} · ${sessProject(s)}`}
function sessSub(s){return [s.branch,s.task].filter(Boolean).join(' · ')}
function sessWhere(s){return (s.repo||'')+(s.branch?' · '+s.branch:'')}
function findSess(a,id){return ((a&&a.sessions)||[]).find(s=>s.id===id)||null}
function decAsker(d){if(!d||d.from.type!=='agent')return who(d.from).name;const a=agent(d.from.id);if(!a)return who(d.from).name;
 const s=findSess(a,d.origin&&d.origin.sess);if(s)return sessLabel(a,s);
 if(d.origin&&d.origin.repo){const b=repoBoard(d.origin.repo);return `${a.name} · ${b?b.name:d.origin.repo.split('/').pop()}`}return a.name}
function decSessLines(d){if(!d||d.from.type!=='agent'||!d.origin||!d.origin.repo)return'';
 const asked=d.origin.repo+(d.origin.branch?' · '+d.origin.branch:''),h=d.handled,hw=h&&h.repo?h.repo+(h.branch?' · '+h.branch:''):'';
 return `<div class="dsess"><span>Asked in <b class="mono">${esc(asked)}</b></span>${hw&&hw!==asked?`<span class="sep">·</span><span>Handled in <b class="mono">${esc(hw)}</b></span>`:''}</div>`}

/* ---------- connecting agents: one address, setup visible in Settings › Agents ---------- */
const _setAgents5=setAgents;
setAgents=function(){const h=_setAgents5();if(ui.conn||ui.editAgent)return h;
 const cmd=`claude mcp add --scope user --transport http kumiban ${MCP_URL}`;
 const box=`<div class="box stack connbox" style="gap:12px"><div class="row" style="gap:8px"><b class="t2 grow">Kumiban’s address</b><span class="t1 muted">The same for every workspace</span></div>
 <div class="row" style="gap:8px"><code class="mono addr grow">${esc(MCP_URL)}</code><button class="btn sm" data-a="copy" data-v="${esc(MCP_URL)}">${I.copy} Copy</button></div>
 <div class="stack" style="gap:8px"><b class="t2">Claude Code</b><ol class="gsteps compact"><li><span class="gn">1</span><div class="grow stack" style="gap:6px"><span class="t2">Run this once, in any folder. It works in every project:</span><div class="code"><pre class="diff mono">${esc(cmd)}</pre><button class="btn sm cp" data-a="copy" data-v="${esc(cmd)}">${I.copy} Copy</button></div></div></li>
 <li><span class="gn">2</span><span class="t2 grow">In Claude Code, type <code>/mcp</code>, pick <b>kumiban</b> and choose <b>Authenticate</b>. If you’re in more than one workspace, the sign-in page asks which one.</span></li></ol></div>
 <span class="t1 muted">Other agents (Cursor, Codex, ChatGPT…): <button type="button" class="lnk2" style="border:0;background:none;padding:0;font:inherit" data-a="connect">Connect an agent</button></span></div>`;
 const i=h.indexOf('</p>');return i<0?h+box:h.slice(0,i+4)+box+h.slice(i+4)};

/* ---------- Agents: directory empty states ---------- */
function agentsEmpty(q){if(q)return `<div class="estate" style="padding:32px 16px"><span class="eico">${I.search||I.bot}</span><b>No agent matches “${esc(ui.aq)}”</b><p>Search looks at agent names and their owners.</p><button class="btn sm" data-a="aqClear">Clear search</button></div>`;
 if(ui.adir==='mine')return `<div class="estate" style="padding:32px 16px"><span class="eico">${I.bot}</span><b>You haven’t connected an agent yet</b><p>Connect Claude Code, Cursor or any MCP client. It works on cards next to your team and asks you when it needs a decision.</p>${connectBtn()}</div>`;
 return `<div class="estate" style="padding:32px 16px"><span class="eico">${I.bot}</span><b>Nothing here</b><p>No agent is waiting on anyone right now.</p></div>`}
act.aqClear=()=>{ui.aq='';render();$('#aq')?.focus()};

/* ---------- Agents: rotate token, show once ---------- */
act.rotate=function(v){const a=agent(v);confirmBox(`Rotate ${a.name}’s token?`,'The current token stops working right away. You’ll see the new one once, then paste it where the agent keeps its Kumiban token.','Rotate token',()=>{const t=token();a.token4=t.slice(-4);a.rotatedAt=Date.now();ui.tokOnce={id:v,t,copied:false};commit()})};
function tokenOnceModal(){const o=ui.tokOnce,a=agent(o.id);if(!a){ui.tokOnce=null;return''}
 return `<div class="scrim top2" data-a="tokClose"><div class="modal tiny tokm" role="dialog" aria-modal="true" aria-label="New token for ${esc(a.name)}"><div class="stack" style="padding:22px;gap:14px">
 <div class="row" style="gap:10px">${av(A(a.id),'s30')}<b class="t4 grow">New token for ${esc(a.name)}</b></div>
 <div class="tokbox"><code class="mono">${esc(o.t)}</code><button class="btn sm ${o.copied?'':'pri'}" data-a="tokCopy">${o.copied?'Copied ✓':I.copy+' Copy'}</button></div>
 <div class="tokwarn" role="note"><b>Copy it now. You won’t see it again.</b> The old token (••••${esc(o.old4||'')}) stopped working.</div>
 <ol class="toksteps t2"><li>Paste it where the agent keeps its Kumiban token, e.g. <code>KUMIBAN_TOKEN</code> in its environment or config.</li><li>Restart the agent. It shows as <b>Open session</b> after its first call.</li></ol>
 <div class="row" style="justify-content:space-between;gap:8px"><button class="lnk2" style="border:0;background:none;padding:0;font:inherit" data-a="tokGuide">Show the setup guide for ${esc(a.client)}</button><button class="btn ${o.copied?'pri':''}" data-a="tokDone">${o.copied?'Done':'I’ve saved it'}</button></div></div></div></div>`}
Object.assign(act,{tokCopy(){const o=ui.tokOnce;try{navigator.clipboard.writeText(o.t)}catch(_){}o.copied=true;render()}});
Object.assign(act,{tokDone(){ui.tokOnce=null;render();toast('Token rotated. The agent needs the new one to connect.')}});
Object.assign(act,{tokClose(e){if(ui.tokOnce&&!ui.tokOnce.copied){toast('Copy the token first, or choose “I’ve saved it”');return}ui.tokOnce=null;render()}});
Object.assign(act,{tokGuide(){const o=ui.tokOnce;ui.tokOnce=null;ui.editAgent=null;ui.conn={step:2,agentId:o.id,token:o.t,tab:agent(o.id).client};ui.modal='settings';ui.set='agents';render()}});

/* ---------- Agents: picture with crop preview ---------- */
function cropModal(){const c=ui.crop,a=agent(c.id);if(!a){ui.crop=null;return''}const s=Math.min(c.w,c.h)/c.z,sx=(c.w-s)/2+c.x*(c.w-s)/2,sy=(c.h-s)/2+c.y*(c.h-s)/2,sc=200/s;
 return `<div class="scrim top2" data-a="cropCancel"><div class="modal tiny cropm" role="dialog" aria-modal="true" aria-label="Picture for ${esc(a.name)}"><div class="stack" style="padding:22px;gap:14px"><b class="t4">Picture for ${esc(a.name)}</b>
 <div class="cropwrap"><div class="cropbox"><img src="${esc(c.url)}" alt="" style="width:${c.w*sc}px;height:${c.h*sc}px;left:${-sx*sc}px;top:${-sy*sc}px"></div><div class="croppv"><span class="t1 muted">Preview</span><span class="ag s36 cpv"><img src="${esc(c.url)}" alt="" style="width:${c.w*36/s}px;height:${c.h*36/s}px;left:${-sx*36/s}px;top:${-sy*36/s}px"></span><span class="ag s22 cpv"><img src="${esc(c.url)}" alt="" style="width:${c.w*22/s}px;height:${c.h*22/s}px;left:${-sx*22/s}px;top:${-sy*22/s}px"></span></div></div>
 <label class="f">Zoom<input type="range" min="1" max="3" step="0.05" value="${c.z}" data-c="cropZ" aria-label="Zoom"></label>
 <div class="row" style="gap:12px"><label class="f grow">Left – right<input type="range" min="-1" max="1" step="0.05" value="${c.x}" data-c="cropX"></label><label class="f grow">Up – down<input type="range" min="-1" max="1" step="0.05" value="${c.y}" data-c="cropY"></label></div>
 <span class="t1 muted">Shown as a rounded square everywhere the agent appears. Saved at 128 × 128.</span>
 <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" data-a="cropCancel">Cancel</button><button class="btn pri" data-a="cropSave">Save picture</button></div></div></div></div>`}
document.addEventListener('input',e=>{const k=e.target.dataset&&e.target.dataset.c;if(ui.crop&&(k==='cropZ'||k==='cropX'||k==='cropY')){ui.crop[{cropZ:'z',cropX:'x',cropY:'y'}[k]]=+e.target.value;render();const n=document.querySelector(`[data-c="${k}"]`);n&&n.focus()}});
Object.assign(act,{cropCancel(){if(ui.crop){URL.revokeObjectURL(ui.crop.url)}ui.crop=null;render()}});
Object.assign(act,{cropSave(){const c=ui.crop,a=agent(c.id),img=new Image();img.onload=()=>{const N=128,cv=document.createElement('canvas');cv.width=cv.height=N;const s=Math.min(c.w,c.h)/c.z,sx=(c.w-s)/2+c.x*(c.w-s)/2,sy=(c.h-s)/2+c.y*(c.h-s)/2;cv.getContext('2d').drawImage(img,sx,sy,s,s,0,0,N,N);a.photo=cv.toDataURL('image/png');URL.revokeObjectURL(c.url);ui.crop=null;commit();toast('Picture saved')};img.src=c.url}});

/* ---------- Agents: calls, last 7 days ---------- */
function agentCalls(a){const seed=[...a.id].reduce((s,ch)=>s+ch.charCodeAt(0),0),days=[];for(let i=6;i>=0;i--){const d=new Date(Date.now()-i*D);const n=a.offline&&i<2?0:Math.round(40+((seed*(i+3))%97)*2.2+(i===0?-30:0));days.push({d,n,e:i===3?3:i===5?1:0})}return days}
function callsBox(a){const ds=agentCalls(a),max=Math.max(1,...ds.map(x=>x.n)),tot=ds.reduce((s,x)=>s+x.n,0),err=ds.reduce((s,x)=>s+x.e,0);
 return `<div class="box stack" style="gap:10px"><div class="row" style="gap:8px"><b class="t2 grow">Calls, last 7 days</b><span class="t1 muted">${tot.toLocaleString()} calls${err?` · ${pl(err,'error')}`:''}</span></div>
 <div class="calls" role="img" aria-label="Calls per day: ${ds.map(x=>x.d.toLocaleDateString('en-US',{weekday:'short'})+' '+x.n).join(', ')}">${ds.map((x,i)=>`<div class="cb ${i===6?'today':''}" title="${x.d.toLocaleDateString('en-US',{weekday:'long',month:'short',day:'numeric'})}: ${x.n} calls${x.e?`, ${x.e} errors`:''}"><span class="cbv">${x.n}</span><span class="cbt"><i style="height:${Math.max(2,Math.round(x.n/max*100))}%"></i>${x.e?`<i class="cbe" style="height:${Math.max(3,Math.round(x.e/max*100*6))}%"></i>`:''}</span><span class="cbx">${i===6?'Today':x.d.toLocaleDateString('en-US',{weekday:'short'})}</span></div>`).join('')}</div>
 <span class="t1 muted">Last call ${ago(agentLastSeen(a))}${agentLastSeen(a)>Date.now()-ONLINE_MS?' · session open':''}. Errors are calls Kumiban refused (no access, read-only board, too many requests).</span></div>`}
const _sessBox6=sessBox;sessBox=function(a){return _sessBox6(a)+callsBox(a)};

/* ---------- no Settings › Agents tab: the address lives on the Agents page ---------- */
{const i=SETS0.findIndex(x=>x[0]==='agents');if(i>=0)SETS0.splice(i,1)}
const _agentsView7=agentsView;
agentsView=function(){const h=_agentsView7();if(isGuest())return h;
 const box=`<section class="box stack addrbox" aria-labelledby="addr-h"><div class="row wrap" style="gap:var(--s-sm)"><b id="addr-h" class="grow t2">Kumiban’s address</b><span class="t1 muted">The same for every workspace</span></div>
 <div class="snip"><code>${esc(wsMcpUrl())}</code><button class="btn sm ghost" data-a="copy" data-v="${esc(wsMcpUrl())}">Copy</button></div>
 <b class="t1">Claude Code</b><ol><li>Run this once, in any folder. It works in every project: <code class="mono">claude mcp add --scope user --transport http kumiban ${esc(wsMcpUrl())}</code></li><li>In Claude Code, type <code>/mcp</code>, pick <b>kumiban</b> and choose <b>Authenticate</b>. If you’re in more than one workspace, the sign-in page asks which one.</li><li><b>Optional · Real-time updates (plugin).</b> To be woken the moment something arrives instead of at its next check, install the Kumiban plugin for Claude Code: <code>/plugin marketplace add ${esc(SOURCE_URL.replace(/^https:\/\/github\.com\//,''))}</code> then <code>/plugin install kumiban@kumiban</code>.</li></ol>
 <span class="t1 muted">Other agents (Cursor, Codex, ChatGPT…): <button class="lnk2" data-a="connect">Connect an agent</button></span></section>`;
 const k='<div class="row wrap"><input class="in" id="aq"';return h.includes(k)?h.replace(k,box+k):h};
Object.assign(act,{agPhotoDel(v){const a=agent(v);if(!a)return;const s=snap();delete a.photo;commit();toast('Picture removed',s)}});

/* ---------- item 21 · session statuses: Listening, Working, Idle, Ended ---------- */
const SST={listening:['Listening','Replies in about 2 minutes'],working:['Working','Replies on its next turn'],idle:['Idle','Open but quiet. It reads this when it next checks'],ended:['Ended','Closed. Continue in the main chat, or hand it to another session']};
function sessStatus(s){if(!s)return 'ended';if(s.st)return s.st;if(sessLive(s))return s.task?'working':'listening';return Date.now()-(s.lastSeen||0)<2*H?'idle':'ended'}
const stDot=st=>`<span class="stdot st-${st}" aria-hidden="true"></span>`;
function stLine(s,opt={}){const st=sessStatus(s),[l,h]=SST[st];return `<span class="stline">${stDot(st)}<b style="font-weight:600">${l}</b>${opt.noHint?'':`<span class="sthint">· ${st==='idle'||st==='ended'?'last seen '+ago(s.lastSeen)+' · ':''}${h}</span>`}</span>`}
const sessCards=s=>(s&&(s.cards||((s.task||'').match(/^[A-Z]+-\d+/)||[]).slice(0,1)))||[];
const cardLinks=ids=>ids.map(id=>card(id)?`<button type="button" class="ctxlink mono" data-a="openCard" data-v="${esc(id)}">${esc(id)}</button>`:`<span class="mono">${esc(id)}</span>`).join(' · ');
const allSess=()=>W.agents.flatMap(a=>(a.sessions||[]).map(s=>({a,s})));
const sessOf=id=>allSess().find(x=>x.s.id===id)||null;
const sessName=(a,s)=>s?sessLabel(a,s):a.name;

/* ---------- items 20 · 22 · Agents page: sessions under each agent; Manage is a page; How agents work here ---------- */
const _agentsView8=agentsView;
agentsView=function(){let h=_agentsView8();
 if(!isGuest())h=h.replace('<p class="t2 muted" style="margin:6px 0 0">Everyone\'s agents in this workspace. Message any of them to ask what they\'re doing.</p>',`<p class="t2 muted" style="margin:6px 0 0">Everyone's agents in this workspace. Message any of them to ask what they're doing. <button type="button" class="lnk2 howlink" data-a="howAgents">How agents work here ${I.extl}</button></p><div class="seg" role="tablist" aria-label="Agents and memory" style="margin-top:var(--s-md)"><button role="tab" aria-selected="true" class="on">Agents</button><button role="tab" aria-selected="false" data-a="go8" data-v="memory">Memory</button></div>`);
 vagents().forEach(a=>{const ss=a.sessions||[];if(!ss.length)return;const act8=ss.filter(s=>['working','listening'].includes(sessStatus(s))).length,open=(ui.sessOpen||{})[a.id];
  const cnt=`<button type="button" class="sesscount" data-a="sessT" data-v="${a.id}" aria-expanded="${!!open}">${pl(ss.length,'session')} · ${act8} live <span class="chev">${I.chev}</span></button>`;
  const k=`<div><b>${esc(a.name)}</b><div class="t1 muted">${esc(a.client)}</div>`;
  if(h.includes(k))h=h.replace(k,`<div><b>${esc(a.name)}</b><div class="t1 muted">${esc(a.client)}</div>${cnt}`);
  if(open){const rows=`<tr class="sessrows"><td colspan="4">${ss.slice().sort((x,y)=>['working','listening','idle','ended'].indexOf(sessStatus(x))-['working','listening','idle','ended'].indexOf(sessStatus(y))).map(s=>{const b=board(sessBoardId(s));return `<div class="srow"><span>${stLine(s,{noHint:1})}<span class="t1 mut" style="display:block;margin-left:14px">${sessStatus(s)==='idle'||sessStatus(s)==='ended'?'last seen '+ago(s.lastSeen):'now'}</span></span><span class="hide-m">${b?`<button type="button" class="ctxlink" data-a="board" data-v="${b.id}">${esc(b.name)}</button>`:'<span class="mut">No board</span>'}<span class="t1 mut mono" style="display:block" title="${esc(s.branch||'')}">${esc(s.repo)}</span></span><span>${sessCards(s).length?'Working on '+cardLinks(sessCards(s)):'<span class="mut">No card</span>'}</span><button class="btn sm" data-a="sessChat" data-v="${a.id}:${s.id}">${I.chat} Message</button></div>`}).join('')}</td></tr>`;
   const ri=h.indexOf(`data-a="sessT" data-v="${a.id}"`);const te=ri>=0?h.indexOf('</tr>',ri):-1;if(te>=0)h=h.slice(0,te+5)+rows+h.slice(te+5)}});
 return h};
Object.assign(act,{sessT(v){ui.sessOpen=ui.sessOpen||{};ui.sessOpen[v]=!ui.sessOpen[v];render()}});
Object.assign(act,{manageAgent(v){ui.modal=null;ui.view='agentpage';ui.editAgent=v;ui.conn=null;render();window.scrollTo(0,0)}});
Object.assign(act,{howAgents(){ui.modal='import';ui.p10m={k:'how'};render()}});
// Manage opened from a row stays a page; the Settings › Agents pane is gone
const _connBack8=act.connBack;act.connBack=function(){if(ui.view==='agentpage'){ui.editAgent=null;ui.view='agents';render();return}return _connBack8&&_connBack8.apply(this,arguments)};

/* ---------- item 26 · permission "Edit lists and labels" ---------- */
if(!PERMS.some(p=>p[0]==='lists'))PERMS.push(['lists','Edit lists and labels']);
permsBox=function(p,dis){p=p||{};return `<fieldset class="perms"><legend>Can do without asking</legend>${PERMS.map(([k,l])=>`<label><input type="checkbox" name="${k}" ${p[k]?'checked':''} ${dis}> ${l}</label>`).join('')}<span class="sample" style="flex-basis:100%">“Edit lists and labels” lets it add, rename, move and archive lists, add and rename labels, and edit the board description. Always allowed: read cards on boards it can see, and ask a person. Never allowed: delete anything, or change who can see a board, people or settings.</span></fieldset>`};

/* ---------- How agents work here ---------- */
function howModal(){return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="How agents work here">${mhead('How agents work here')}<div class="stack" style="padding:var(--s-xl) var(--s-2xl) var(--s-2xl);gap:var(--s-md)">
 <p class="t2 muted" style="margin:0">Every agent in ${esc(curWs().name)} starts with this playbook, then its own instructions, then the memory for its board.</p>
 <ol class="t2" style="margin:0;padding-left:var(--s-2xl);display:grid;gap:var(--s-sm)"><li><b>Find its board.</b> It calls Kumiban with its repository. If no board is linked, it proposes one instead of asking you to make it.</li><li><b>Work from a card.</b> It says which card it’s on, so its session shows as working on it, and puts the steps on the card’s checklist.</li><li><b>Ask, don’t guess.</b> Calls that are yours become a decision; it waits for your answer.</li><li><b>Keep listening.</b> While its session is open it checks for messages every few minutes. With the Kumiban plugin for Claude Code, Kumiban wakes it the moment something arrives instead.</li><li><b>Leave it tidy.</b> Comments say what changed, pull requests link the card, and the card moves on by itself if Agent workflow is on.</li></ol>
 <p class="t1 muted" style="margin:0">The playbook is the same for every workspace. Add your own rules in <button type="button" class="lnk" data-a="go8" data-v="memory">Memory</button>.</p>
 <div class="row" style="justify-content:flex-end"><button class="btn" data-a="close">Close</button></div></div></div>`}

/* Manage agent page › Sessions uses the four statuses */
sessBox=function(a){const ss=(a.sessions||[]).slice().sort((x,y)=>['working','listening','idle','ended'].indexOf(sessStatus(x))-['working','listening','idle','ended'].indexOf(sessStatus(y)));
 if(!ss.length)return `<div class="box stack" style="gap:6px"><b class="t2">Sessions</b><span class="t2 muted">No sessions yet. A session starts each time ${esc(a.name)} runs in a repository and calls Kumiban.</span></div>`;
 const live=ss.filter(s=>['working','listening'].includes(sessStatus(s))).length;
 return `<div class="box stack" style="gap:8px"><div class="row"><b class="t2 grow">Sessions</b><span class="t1 muted">${pl(ss.length,'session')} · ${live} live</span></div>${ss.map(s=>{const bd=board(sessBoardId(s));return `<div class="sessrow"><span class="grow" style="min-width:0"><span class="t2"><b>${esc(sessLabel(a,s))}</b></span><span class="t1" style="display:block">${stLine(s)}</span><span class="t1 muted" style="display:block">${sessCards(s).length?'Working on '+cardLinks(sessCards(s))+' · ':''}${bd?`<button type="button" class="ctxlink" data-a="board" data-v="${bd.id}">${esc(bd.name)}</button>`:'No board linked'} · <span class="mono" title="${esc(s.branch||'')}">${esc(s.repo)}</span></span></span><button class="btn sm" data-a="sessChat" data-v="${a.id}:${s.id}">${I.chat} Message</button></div>`}).join('')}<span class="sample">A session is one run of the agent in one project. A session that runs subagents can work on several cards at once.</span></div>`};

/* ---------- item 8 · Agents page: live and idle first, ended folded, sessions without hello not counted ---------- */
const NOHELLO_MS=60*60e3;
const helloed=s=>!!(s.repo||sessBoardId(s));
const listedSess=a=>(a.sessions||[]).filter(s=>helloed(s)||Date.now()-(s.startedAt||s.lastSeen||0)<NOHELLO_MS);
const countedSess=a=>(a.sessions||[]).filter(helloed);
function sessRow(a,s){const b=board(sessBoardId(s)),st=sessStatus(s),h=helloed(s);
 return `<div class="srow"><span>${h?stLine(s,{noHint:1}):`<span class="stline">${stDot('idle')}<b style="font-weight:600">Starting</b></span>`}<span class="t1 mut" style="display:block;margin-left:14px">${st==='idle'||st==='ended'?'last seen '+ago(s.lastSeen):'now'}</span></span><span class="hide-m">${h?`${b?`<button type="button" class="ctxlink" data-a="board" data-v="${b.id}">${esc(b.name)}</button>`:'<span class="mut">No board linked</span>'}<span class="t1 mut mono" style="display:block" title="${esc(s.branch||'')}">${esc(s.repo||'')}</span>`:'<span class="mut">No repository yet</span><span class="t1 mut" style="display:block">Shows once it connects</span>'}</span><span>${sessCards(s).length?'Working on '+cardLinks(sessCards(s)):'<span class="mut">No card</span>'}</span><button class="btn sm" data-a="sessChat" data-v="${a.id}:${s.id}">${I.chat} Message</button></div>`}
function sessList(a){const L=listedSess(a),ord=['working','listening','idle'];const open=L.filter(s=>sessStatus(s)!=='ended').sort((x,y)=>ord.indexOf(sessStatus(x))-ord.indexOf(sessStatus(y))),ended=L.filter(s=>sessStatus(s)==='ended'),k=a.id,show=(ui.endOpen||{})[k];
 return open.map(s=>sessRow(a,s)).join('')+(ended.length?`<button type="button" class="srow sended" data-a="endT" data-v="${k}" aria-expanded="${!!show}"><span class="stline">${stDot('ended')}<b style="font-weight:600">${ended.length} ended</b></span><span class="t1 mut grow">${show?'Hide':'Show'} sessions that closed</span><span class="chev" aria-hidden="true">${I.chev}</span></button>${show?ended.map(s=>sessRow(a,s)).join(''):''}`:'')}
const _agentsView9=agentsView;
agentsView=function(){let h=_agentsView9();
 h=h.replace('How agents work here '+I.extl+'</button>','How agents work here</button>');
 vagents().forEach(a=>{if(!(a.sessions||[]).length)return;const C=countedSess(a),live=C.filter(s=>['working','listening'].includes(sessStatus(s))).length;
  h=h.replace(new RegExp(`(<button type="button" class="sesscount" data-a="sessT" data-v="${a.id}" aria-expanded="(true|false)">)[^<]*`),`$1${pl(C.length,'session')} · ${live} live `);
  if((ui.sessOpen||{})[a.id]){const i=h.indexOf(`data-a="sessT" data-v="${a.id}"`),r=h.indexOf('<tr class="sessrows"><td colspan="4">',i),e=r>=0?h.indexOf('</td></tr>',r):-1;if(r>=0&&e>=0)h=h.slice(0,r)+`<tr class="sessrows"><td colspan="4"><p class="sesshelp">A session is one running copy of ${esc(a.name)}: a window, a restart or a subagent. It has no permissions of its own; the agent’s apply.</p>${sessList(a)}`+h.slice(e)}});
 return h};
{const _sb=sessBox;sessBox=function(a){const h=_sb(a);if(!(a.sessions||[]).length)return h;const C=countedSess(a),live=C.filter(s=>['working','listening'].includes(sessStatus(s))).length;
 return `<div class="box stack" style="gap:8px"><div class="row"><b class="t2 grow">Sessions</b><span class="t1 muted">${pl(C.length,'session')} · ${live} live</span></div><div class="sessbox9">${sessList(a)}</div><span class="sample">A session is one running copy of ${esc(a.name)} (a window, a restart or a subagent). It has no permissions of its own. A session that runs subagents can work on several cards at once.</span></div>`}}
act.endT=function(v){ui.endOpen=ui.endOpen||{};ui.endOpen[v]=!ui.endOpen[v];render()};
// seed: one session that hasn't said hello yet, and a second ended one
(function(){Object.values(S.data||{}).forEach(w=>{if(!w||!w.agents||w.b9)return;w.b9=1;const cc=w.agents.find(a=>a.id==='cc');if(cc&&cc.sessions&&!cc.sessions.some(s=>s.id==='s9')){cc.sessions.push({id:'s9',repo:'',branch:'',task:'',startedAt:Date.now()-4*M,lastSeen:Date.now()-4*M,st:'idle'});cc.sessions.push({id:'s8',repo:'northwind/payments',branch:'mn/refund-fees',task:'PAY-133',lastSeen:Date.now()-26*H,st:'ended',cards:['PAY-133']})}})})();

/* ---------- item 10 · How agents work here: the full default playbook ---------- */
const PLAYBOOK=[
 ['Cards','Work from a card. Say which card you’re on before you start, so your session shows as working on it. Put the steps on the card’s checklist and tick them as you go. One card per change a person would review.'],
 ['Decisions','Ask, don’t guess. A call that belongs to a person (scope, copy, money, anything hard to undo) becomes a decision with options and your pick. Keep working on what doesn’t depend on it, and pick it up when it’s answered.'],
 ['Chat','Read your messages while your session is open and answer in the thread they came in. Say what you’re doing in a line or two; link the card instead of repeating it.'],
 ['Review','Link the pull request on the card, and the card in the pull request. Move the card as far as the board’s last agent stage, then stop: people move it on.'],
 ['Session end','Before you stop, comment what changed and what’s left on each card you worked on, and leave nothing waiting on you.']];
const MCP_PROMPTS=[['listen','Checks for messages every 2 minutes while the session is open.']];
howModal=function(){return `<div class="modal md how9" role="dialog" aria-modal="true" aria-label="How agents work here">${mhead('How agents work here')}<div class="stack" style="padding:var(--s-xl) var(--s-2xl) var(--s-2xl);gap:var(--s-lg)">
 <p class="t2 muted" style="margin:0">Kumiban teaches every agent that connects to ${esc(curWs().name)} how to work the board. This is the default playbook; your team’s own rules come from <button type="button" class="lnk2" data-a="go8" data-v="memory">Memory</button> and add to or override it.</p>
 <div class="pbgrid">${PLAYBOOK.map(([t,x])=>`<section class="pbsec"><b class="t2">${t}</b><p>${x}</p></section>`).join('')}</div>
 <section class="stack" style="gap:var(--s-xs)"><b class="t2">Prompts agents can run</b><span class="t1 muted">In Claude Code, type <code>/mcp__kumiban__</code> and the name.</span><dl class="pbprompts">${MCP_PROMPTS.map(([n,x])=>`<dt><code>${n}</code></dt><dd>${x}</dd>`).join('')}</dl></section>
 <p class="t1 muted" style="margin:0">Agents act as their own agent: its owner, its permissions and its name. Each window, restart or subagent is a session of it, with no permissions of its own.</p>
 <div class="row" style="justify-content:flex-end"><button class="btn" data-a="close">Close</button></div></div></div>`};

/* ---------- Build 10 · Listen for messages, session rows, sign-in ended, callback URL, Release ---------- */
const LISTEN_MODES=[['automatic','Automatically','Each session starts checking for messages by itself and tells its user how to stop.'],['ask','Ask my user first','Each session asks the person running it once.'],['off','Off','Sessions only read messages when they next call Kumiban.']];
const LISTEN_EVERY=[2,5,10,30];
const listenOf=a=>Object.assign({mode:'automatic',every:5},(a&&a.listen)||{});
const usesListen=a=>!!a&&a.client!=='Custom (REST API)';
// the agent's owner only (not admins); the dev panel can preview a page as its owner
const agOwn=a=>!!a&&(a.owner===S.me||!!ui.asAgentOwner);
const agentOfSess=s=>W.agents.find(a=>(a.sessions||[]).includes(s));
const isOpenSess=s=>sessStatus(s)!=='ended';
const sessChecks=(a,s)=>!!a&&isOpenSess(s)&&(!!s.push||listenOf(a).mode!=='off'&&(!!s.checks||sessStatus(s)==='listening'));
const notListenWhy=a=>({off:'Off',ask:'Asks its user first'})[listenOf(a).mode]||'Not started';
const listenCount=a=>countedSess(a).filter(s=>sessChecks(a,s)).length;

// status line: Listening uses the agent's interval; an idle session with an open connection reads "Connected · not checking messages"
{const _st=stLine;stLine=function(s,opt={}){const a=agentOfSess(s),st=sessStatus(s);
 if(a&&st==='idle'&&s.stream&&!sessChecks(a,s))return `<span class="stline">${stDot('idle')}<b style="font-weight:600">Connected</b><span class="sthint">· not checking messages</span></span>`;
 let h=_st(s,opt);if(a&&st==='listening')h=h.replace(SST.listening[1],`Replies within ${listenOf(a).every} minutes`);return h}}

// one session row: the second line says how it hears people
function listenSub(a,s){const st=sessStatus(s);if(st==='ended')return 'last seen '+ago(s.lastSeen);
 const when=st==='idle'?'last seen '+ago(s.lastSeen):'now';
 if(sessChecks(a,s))return `${when} · checks every ${listenOf(a).every} min`;
 if(st==='idle'&&s.stream)return when;
 return `${when} · <span class="nolisten" title="${esc(notListenTip(a))}">Not listening · ${notListenWhy(a)}</span>`}
function notListenTip(a){const m=listenOf(a).mode;return m==='off'?'Its owner turned listening off. It reads messages when it next calls Kumiban.':m==='ask'?'It asks the person running it once. They haven’t said yes yet.':'It hasn’t started its recurring check yet. In Claude Code, /mcp__kumiban__listen starts one.'}
{const _sr=sessRow;sessRow=function(a,s){let h=_sr(a,s);if(!helloed(s))return h;
 h=h.replace(/(<span class="t1 mut" style="display:block;margin-left:14px">)[^<]*(<\/span>)/,`$1${listenSub(a,s)}$2`);
 // Release on a session that holds cards (card owners are checked on the card; here: workspace owners and admins)
 const cs=sessCards(s);if(cs.length&&isOpenSess(s)&&isAdmin())h=h.replace(/(<button class="btn sm" data-a="sessChat"[^>]*>[\s\S]*?<\/button>)(<\/div>)$/,`<span class="row srowacts" style="gap:var(--s-2xs)"><button class="btn sm ghost" data-a="releaseSess" data-v="${a.id}:${s.id}" title="Free ${cs.length>1?'these cards':'this card'} so another session or agent can work on ${cs.length>1?'them':'it'}">Release</button>$1</span>$2`);
 return h}}
// sessions that haven't said hello fold into "N starting", like "N ended"
{const _sl=sessList;sessList=function(a){const L=listedSess(a),start=L.filter(s=>!helloed(s)&&isOpenSess(s));if(!start.length)return _sl(a);
 const keep=a.sessions;a.sessions=keep.filter(s=>!start.includes(s));let h;try{h=_sl(a)}finally{a.sessions=keep}
 const k=a.id,show=(ui.startOpen||{})[k];
 const fold=`<button type="button" class="srow sended" data-a="startT" data-v="${k}" aria-expanded="${!!show}"><span class="stline">${stDot('idle')}<b style="font-weight:600">${start.length} starting</b></span><span class="t1 mut grow">${show?'Hide':'Show'} sessions that haven’t connected yet</span><span class="chev" aria-hidden="true">${I.chev}</span></button>${show?start.map(s=>_sr0(a,s)).join(''):''}`;
 const i=h.indexOf('<button type="button" class="srow sended" data-a="endT"');return i<0?h+fold:h.slice(0,i)+fold+h.slice(i)}}
const _sr0=(a,s)=>sessRow(a,s);
act.startT=function(v){ui.startOpen=ui.startOpen||{};ui.startOpen[v]=!ui.startOpen[v];render()};

// Agents page rows: the count says how many listen; a sign-in that ended shows on the row
function signEndChip(a){if(!a.signinEnded)return '';const own=agOwn(a);
 return `<div class="row signend" style="gap:var(--s-xs);margin-top:4px"><span class="chip c-bad" title="${esc(a.client)} has to sign in again before it can call Kumiban. Its cards and decisions stay put.">${I.warn}Sign-in ended · ${ago(a.signinEnded)}</span>${own?`<button type="button" class="lnk2" data-a="reconnectAgent" data-v="${a.id}">Reconnect</button>`:''}</div>`}
{const _av=agentsView;agentsView=function(){let h=_av();
 vagents().forEach(a=>{
  if(a.signinEnded){const k=`<b>${esc(a.name)}</b><div class="t1 muted">${esc(a.client)}</div>`;h=h.replace(k,k+signEndChip(a))}
  if(!(a.sessions||[]).length||!usesListen(a))return;const C=countedSess(a),live=C.filter(s=>['working','listening'].includes(sessStatus(s))).length,nL=listenCount(a),open=C.filter(isOpenSess).length;
  const txt=`${pl(C.length,'session')} · ${live} live${nL?` · ${nL} listening`:open?' · not listening':''} `;
  h=h.replace(new RegExp(`(<button type="button" class="sesscount" data-a="sessT" data-v="${a.id}" aria-expanded="(true|false)">)[^<]*`),`$1${txt}`)});
 return h}}
Object.assign(act,{reconnectAgent(v){const a=agent(v);if(!a||!agOwn(a))return;ui.view='agents';ui.editAgent=null;ui.modal='settings';ui.set='agents';ui.conn={step:'u1',client:a.client,since:Date.now(),re:a.id};render()}});

// Manage agent › Listen for messages and Callback URL (owner only; others see the setting, read-only)
function listenBox(a){const L=listenOf(a),own=agOwn(a),dis=own?'':'disabled';
 return `<section class="box stack lbox" aria-labelledby="lb-${a.id}"><div class="row"><b class="t2 grow" id="lb-${a.id}">Listen for messages</b>${own?'':`<span class="t1 muted">Only ${esc(first(user(a.owner)?.name||'its owner'))} can change this</span>`}</div>
 <span class="t2 muted">How ${esc(a.name)}’s sessions hear people between turns.</span>
 <div class="lmodes" role="radiogroup" aria-labelledby="lb-${a.id}">${LISTEN_MODES.map(([k,l,hint])=>`<label class="lopt ${L.mode===k?'on':''}"><input type="radio" name="lmode-${a.id}" value="${k}" data-c="listenMode" data-v="${a.id}" ${L.mode===k?'checked':''} ${dis}><span><b class="t2">${l}</b>${k==='automatic'?' <span class="sample">· default</span>':''}<span class="t1 muted" style="display:block">${hint}</span></span></label>`).join('')}</div>
 <label class="row lfreq ${L.mode==='off'?'dim':''}" style="gap:var(--s-sm)"><span class="t2">Check every</span><select class="in sm" data-c="listenEvery" data-v="${a.id}" ${own&&L.mode!=='off'?'':'disabled'} aria-label="Check every">${LISTEN_EVERY.map(n=>`<option value="${n}" ${L.every===n?'selected':''}>${n} minutes${n===5?' (default)':''}</option>`).join('')}</select></label>
 <span class="sample">Applies to sessions that start from now. Subagents and one-off runs never check.</span></section>`}
const CB_HOST=u=>{try{return new URL(u).host}catch(_){return u}};
function callbackBox(a){const c=a.callback,own=agOwn(a),t=ui.cbTest&&ui.cbTest.a===a.id?ui.cbTest:null,sec=ui.cbSecret&&ui.cbSecret.a===a.id?ui.cbSecret:null;
 const head=`<div class="row"><b class="t2 grow" id="cb-${a.id}">Callback URL</b>${c?`<span class="chip ${c.on?(c.fail?'c-bad':'c-ok'):'c-n'}">${c.on?(c.fail?'Failing':'On'):'Off'}</span>`:''}${own?'':`<span class="t1 muted">Only ${esc(first(user(a.owner)?.name||'its owner'))} can change this</span>`}</div>`;
 const what=`<span class="t2 muted">For agents that don’t stay connected, like CI jobs and scripts. When something needs ${esc(a.name)}, Kumiban sends this address a signed note with ids only, and ${esc(a.name)} reads its inbox with its token.</span>`;
 if(!c)return `<section class="box stack cbbox" aria-labelledby="cb-${a.id}">${head}${what}${own?`<div class="row cbadd"><input class="in mono grow" id="cbUrl" placeholder="https://ci.example.com/kumiban" aria-label="Callback URL" value="${esc(ui.cbDraft||'')}" data-c="cbDraft">${ui.cbErr?'':''}<button class="btn" data-a="cbSave" data-v="${a.id}">Save</button></div>${ui.cbErr?`<span class="ferr" role="alert">${esc(ui.cbErr)}</span>`:'<span class="sample">HTTPS only, public addresses only. No redirects.</span>'}`:'<span class="t1 muted">Not set.</span>'}</section>`;
 const secBox=sec?`<div class="cbsecret" role="status"><b class="t2">Signing secret · shown once</b><div class="row"><code class="mono grow">${esc(sec.v)}</code><button class="btn sm" data-a="copy" data-v="${esc(sec.v)}">${I.copy} Copy</button></div><span class="t1">Check the <code>X-Kumiban-Signature</code> header with it.${sec.rolled?' The old secret keeps signing for 24 hours.':''}</span></div>`:'';
 const last=c.fail?`<div class="cbfail" role="alert">${I.warn}<span>Last delivery failed ${ago(c.fail.at)} · ${esc(c.fail.why)}. Kumiban retries for about 24 hours and turns the URL off after 3 days of failed deliveries.</span></div>`
  :c.last?`<span class="t1 muted">Last delivery ${ago(c.last.at)} · ${c.last.code} OK</span>`:`<span class="t1 muted">Nothing sent yet.</span>`;
 const test=t?(t.busy?`<span class="t1 muted cbtest" role="status"><span class="spin" aria-hidden="true"></span> Sending a test…</span>`:t.ok?`<span class="t1 cbtest ok" role="status">${sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>',13)} Test delivered · ${t.code} OK in ${t.ms} ms</span>`:`<span class="t1 cbtest bad" role="alert">${I.warn} Test failed · ${esc(t.why)}</span>`):'';
 return `<section class="box stack cbbox" aria-labelledby="cb-${a.id}">${head}${what}<div class="row cburl"><code class="mono grow ell" title="${esc(c.url)}">${esc(c.url)}</code></div>${secBox}${c.on?last:`<span class="t1 muted">Off. Nothing is sent until you turn it on.</span>`}${test}
 ${own?`<div class="row wrap" style="gap:var(--s-sm)">${c.on?`<button class="btn sm" data-a="cbTest" data-v="${a.id}">Send test</button><button class="btn sm" data-a="cbToggle" data-v="${a.id}">Turn off</button>`:`<button class="btn sm" data-a="cbToggle" data-v="${a.id}">Turn on</button>`}<button class="btn sm" data-a="cbRoll" data-v="${a.id}">Roll secret</button><span class="grow"></span><button class="btn sm ghost danger" data-a="cbRemove" data-v="${a.id}">Remove</button></div>`:''}</section>`}
{const _sb=sessBox;sessBox=function(a){let h=_sb(a);if(usesListen(a)&&(a.sessions||[]).length){const C=countedSess(a),live=C.filter(s=>['working','listening'].includes(sessStatus(s))).length,nL=listenCount(a);h=h.replace(`${pl(C.length,'session')} · ${live} live</span>`,`${pl(C.length,'session')} · ${live} live${nL?` · ${nL} listening`:C.some(isOpenSess)?' · not listening':''}</span>`)}
 return h+(usesListen(a)?listenBox(a):'')+(a.callback||agOwn(a)?callbackBox(a):'')}}
const cbSecret=()=>'whsec_'+token().slice(-24);
Object.assign(act,{
 cbSave(v){const a=agent(v),u=($('#cbUrl')?.value||'').trim();if(!/^https:\/\/[^\s/]+\.[^\s]+/.test(u)){ui.cbErr=u?'Use an https:// address on a public host.':'Paste the address Kumiban should call.';render();$('#cbUrl')?.focus();return}
  ui.cbErr='';ui.cbDraft='';a.callback={url:u,on:true};ui.cbSecret={a:v,v:cbSecret()};commit();toast('Callback URL saved. Copy the secret now.')},
 cbTest(v){ui.cbTest={a:v,busy:true};render();setTimeout(()=>{const c=agent(v).callback;ui.cbTest=c.fail?{a:v,ok:false,why:c.fail.why}:{a:v,ok:true,code:200,ms:180};if(!c.fail)c.last={at:Date.now(),code:200};commit()},700)},
 cbToggle(v){const c=agent(v).callback;c.on=!c.on;if(c.on)delete c.fail;ui.cbTest=null;commit();toast(c.on?'Callback URL on':'Callback URL off. Nothing is sent until you turn it on.')},
 cbRoll(v){confirmBox('Roll the signing secret?','You get a new secret, shown once. The old one keeps signing for 24 hours so you can switch.','Roll secret',()=>{ui.cbSecret={a:v,v:cbSecret(),rolled:true};commit()})},
 cbRemove(v){confirmBox('Remove the callback URL?','Kumiban stops calling it. The agent can still read its inbox with its token.','Remove',()=>{delete agent(v).callback;ui.cbSecret=null;ui.cbTest=null;commit();toast('Callback URL removed')})},
 releaseSess(v){const[aid,sid]=v.split(':'),a=agent(aid),s=findSess(a,sid);if(!s)return;const cs=sessCards(s);cs.forEach(id=>releaseCard(id,a,s));commit();toast(cs.length>1?`${cs.join(', ')} released. Another session can pick them up.`:`${cs[0]} released. Another session can pick it up.`)}
});
document.addEventListener('input',e=>{const t=e.target;if(t.dataset&&t.dataset.c==='cbDraft'){ui.cbDraft=t.value;if(ui.cbErr){ui.cbErr='';const n=t.closest('.cbbox')?.querySelector('.ferr');if(n)n.outerHTML='<span class="sample">HTTPS only, public addresses only. No redirects.</span>'}}});
document.addEventListener('change',e=>{const t=e.target,c=t.dataset&&t.dataset.c;if(c!=='listenMode'&&c!=='listenEvery')return;const a=agent(t.dataset.v);if(!a||!agOwn(a))return;
 a.listen=listenOf(a);if(c==='listenMode')a.listen.mode=t.value;else a.listen.every=+t.value;commit();
 toast(c==='listenEvery'?`New sessions check every ${a.listen.every} minutes`:a.listen.mode==='off'?'Listening off. Sessions read messages when they next call Kumiban.':a.listen.mode==='ask'?'Each session asks its user once before starting a recurring check.':'New sessions start checking by themselves, unless the Kumiban plugin wakes them')});

// release a card's hold (card owner, workspace owners and admins): the card shows who released it
function releaseCard(id,a,s){if(s.cards)s.cards=s.cards.filter(x=>x!==id);if((s.task||'').startsWith(id)){s.cards=(s.cards||sessCards(s)).filter(x=>x!==id);s.task=''}
 const c=card(id);if(!c)return;c.released={a:a.id,s:s.id,by:S.me,at:Date.now()};(c.log=c.log||[]).push({t:`${me().name} released the card from ${sessLabel(a,s)}`,at:Date.now(),by:U(S.me)})}
const canRelease=c=>!!c&&(isAdmin()||c.owner===S.me);

SST.listening[1]='Replies at its next check';
// How agents work here: the listen prompt follows the owner's setting
MCP_PROMPTS.splice(0,MCP_PROMPTS.length,['listen','Starts a recurring check for messages. Agents start it themselves unless their owner set Listen for messages to Ask or Off.']);

// seed: listening per agent, a connected-but-quiet session, a sign-in that ended, a callback URL
(function(){Object.values(S.data||{}).forEach(w=>{if(!w||!w.agents||w.b10)return;w.b10=1;const g=id=>w.agents.find(a=>a.id===id);
 const cc=g('cc');if(cc){cc.listen={mode:'automatic',every:5};(cc.sessions||[]).forEach(s=>{if(s.id==='s1')s.checks=true;if(s.id==='s2'){s.stream=true;s.lastSeen=Date.now()-6*M}})}
 const qa=g('qa');if(qa)qa.listen={mode:'ask',every:5};
 const dx=g('dx');if(dx){dx.auth='oauth';dx.signinEnded=Date.now()-2*H}
 const sp=g('sp');if(sp)sp.callback={url:'https://ci.northwind.example/hooks/kumiban',on:true,last:{at:Date.now()-20*M,code:200}}})})();

/* ---------- Build 10 · How agents work here matches docs/agent-playbook.md ---------- */
PLAYBOOK.splice(0,PLAYBOOK.length,
 ['Start a session','It calls Kumiban with its repository, so the session shows on the board linked to it. With no board linked, it proposes one for you to approve in chat. It reads its messages, then starts listening if its owner allows it.'],
 ['Cards','All work goes on a card. It finds or creates the card first and says it’s working on it, plans the steps as the card’s checklist and ticks only what’s done and tested. It comments at milestones and links the pull request.'],
 ['Decisions','When a call is a person’s, it asks one question on its card with its recommendation and one-click options, then keeps working on what doesn’t depend on it. It never asks twice and never answers a decision itself.'],
 ['Chat','Its main chat is with its owner; each session has its own chat too. It answers in the thread a message came in, says when it picked something up, and keeps replies short.'],
 ['Review','It pushes and opens a pull request, links it on the card and stops at review. People merge, release and close cards.'],
 ['Session end','Before it stops, it comments what’s done, what’s left and what’s next on each card it touched, and lets go of its cards.']);

/* ---------- Build 11 · Manage agent: owned by, Working on, Connection, Calls chart, Cards; scope; tools; REST snippet; push; wizard ---------- */
// 1.5.3 Listen for messages: the recurring check is the default; sessions the Kumiban plugin wakes don't need one
LISTEN_MODES.splice(0,LISTEN_MODES.length,['automatic','Automatically','Each session starts a recurring check by itself and tells its user how to stop. Sessions the Kumiban plugin wakes don’t need one.'],['ask','Ask my user first','Each session asks its user once before starting a recurring check.'],['off','Off','Sessions only read messages when they next call Kumiban.']);

MCP_PROMPTS.splice(0,MCP_PROMPTS.length,['listen','Starts a recurring check for messages. Agents start it themselves unless their owner set Listen for messages to Ask or Off, or the Kumiban plugin wakes them.']);
// sessions the Kumiban plugin wakes: their own line and a small push mark
const PUSH_IC=sv('<path d="M13 3L5 13.5h6L10 21l9-11h-6z"/>',11);
{const _ls=listenSub;listenSub=function(a,s){if(s.push&&isOpenSess(s)){const st=sessStatus(s);return `${st==='idle'?'last seen '+ago(s.lastSeen):'now'} · <span class="pushl" title="The Kumiban plugin for Claude Code wakes this session when something arrives">${PUSH_IC}woken by push</span>`}return _ls(a,s)}}
{const _st=stLine;stLine=function(s,opt={}){let h=_st(s,opt);if(s&&s.push&&sessStatus(s)==='listening')h=h.replace(/<span class="sthint">[^<]*<\/span>/,`<span class="sthint">· <span class="pushl">${PUSH_IC}Woken when something arrives</span></span>`);return h}}
// the full tool list, by what it's for
// Build 12: the app's list (src/web/ui/lib/agent-tools.ts): no "playbook" (a resource, not a tool), and list_cards in Cards
const TOOL_GROUPS=[["Session",[["hello","Starts a session: its repository, branch and task. Returns its board, memory and inbox"]]],["Cards",[["list_my_cards","Cards this agent is on: list, due date, checklist progress"],["list_cards","Every card on one board, in board order"],["get_card","One card: description, people, checklists, comments, files and links"],["create_card","Add a card, with checklist items and links"],["update_card","Move or edit a card; tick, add or edit checklist items"],["copy_card","Copy a card, like a person’s Copy card"],["set_working","Say which card it works on now, with a short note"],["upload_file","Attach a file to a card"],["delete_attachment","Delete a file it uploaded"]]],["Comments",[["add_comment","Comment on a card"],["update_comment","Edit one of its own comments"],["delete_comment","Delete one of its own comments"]]],["Decisions",[["ask_person","Ask a person to decide, with options, its pick, files and links"],["get_decision","Check or wait for an answer"],["update_decision","Withdraw or close one of its questions"]]],["Chat",[["read_messages","Its inbox: chat messages, answers, comments and mentions"],["send_message","Reply in chat, or message a person who shares a board with it"],["reply_progress","Say in one line what it’s doing while a reply takes a while"]]],["Memory",[["list_memories","Your team’s rules, conventions, lessons and facts"],["get_memory","One memory entry"],["propose_memory","Suggest an entry for a person to approve"]]],["Lists and labels · needs “Edit lists and labels”",[["create_list","Add a list"],["rename_list","Rename a list"],["move_list","Move a list"],["archive_list","Archive a list"],["sort_list","Sort a list"],["move_list_cards","Move every card in a list to another list"],["create_label","Add a label"],["rename_label","Rename or recolour a label"],["update_board","Edit the board’s description"]]],["Other",[["propose_board","Ask its owner to create a board for its repository"],["report_limit","Say a spending limit where it runs stopped it"],["report_usage","Report the tokens it used, for cost per card (Pro)"]]]];
const TOOL_N=TOOL_GROUPS.reduce((n,[,L])=>n+L.length,0);
function toolsBox(){return `<details class="box"><summary class="b t2" style="cursor:pointer">What the agent can do: ${TOOL_N} tools</summary><div class="stack toolgs" style="gap:var(--s-md);margin-top:10px">${TOOL_GROUPS.map(([g,L])=>`<div class="stack" style="gap:6px"><b class="t1 sub">${esc(g)}</b>${L.map(([n,d])=>`<div class="row t2" style="align-items:flex-start"><code class="mono" style="width:150px;flex:none;color:var(--acc)">${n}</code><span class="sub">${d}</span></div>`).join('')}</div>`).join('')}<p class="t2 muted" style="margin:0">When the agent calls <code class="mono">ask_person</code>, the question shows up in Decisions and on the card, and the agent pauses until someone answers.</p></div></details>`}
// the REST snippet matches the API (SPEC §6.2)
{const _g=guide;guide=function(client,tok){const g=_g(client,tok);if(client!=='Custom (REST API)')return g;const T=tok||'<your token>';
 return Object.assign({},g,{code:`# Who am I (checks the token)\ncurl -H "Authorization: Bearer ${T}" \\\n  ${API_URL}/me\n\n# Cards this agent is on\ncurl -H "Authorization: Bearer ${T}" \\\n  ${API_URL}/me/cards\n\n# Ask a person (returns a decision id)\ncurl -X POST -H "Authorization: Bearer ${T}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"card_id":"PAY-142","question":"…","options":[{"label":"A"},{"label":"B"}]}' \\\n  ${API_URL}/decisions\n\n# Get the answer: GET /decisions/{id}, or set a callback URL\n# in this agent's settings to be told when something needs it.`})}}
function pushStep(){const repo=SOURCE_URL.replace(/^https:\/\/github\.com\//,'');const code=`/plugin marketplace add ${repo}\n/plugin install kumiban@kumiban`;
 return `<li class="gpush"><span class="gn" aria-hidden="true">${PUSH_IC}</span><div class="grow stack" style="gap:8px"><span class="t2"><b>Optional · Real-time updates (plugin).</b> Without it, Claude Code checks for messages every few minutes. Install the Kumiban plugin and Kumiban wakes it the moment something arrives. It’s one more install step.</span><div class="stack" style="gap:6px"><span class="t1 muted mono">Claude Code</span><div class="code"><pre class="diff mono">${esc(code)}</pre><button class="btn sm cp" data-a="copy" data-v="${esc(code)}">${I.copy} Copy</button></div></div><span class="t1 muted">Then remove the remote entry so Kumiban is there once: <code class="mono">claude mcp remove --scope user kumiban</code>. The first start opens Kumiban’s Allow page.</span></div></li>`}
// Manage agent additions
function connBox(a){const signin=a.auth==='oauth';return `<section class="box stack mgbox"><h3 class="t2 b" style="margin:0">Connection</h3><dl class="agdl"><dt>Status</dt><dd><span class="dot d-${agentState(a)}"></span> ${stateLabel[agentState(a)]}</dd><dt>Client</dt><dd>${esc(a.client)}</dd><dt>Connected since</dt><dd>${a.connectedAt?new Date(a.connectedAt).toLocaleDateString():'Not yet'}</dd><dt>Last call</dt><dd>${agentLastSeen(a)?ago(agentLastSeen(a)):'—'}</dd><dt>Requests, last 7 days</dt><dd>${callsText(a)}</dd>${signin?`<dt>Sign-in</dt><dd><span class="chip c-n" title="This agent signed in through the browser. There is no token to rotate.">Connected by sign-in</span></dd>`:`<dt>Token</dt><dd><span class="mono">kbn_…${esc(a.token4||'')}</span></dd>`}</dl></section>`}
function callsOf(a){let h=0;for(const ch of a.id)h=(h*31+ch.charCodeAt(0))%997;return [0,1,2,3,4,5,6].map(i=>{const v=a.status==='connected'?Math.round(40+((h*(i+3))%97)*2.2+(i===6?30:0)):0;return {calls:v,errors:i===2&&v?3:i===5&&v?1:0}})}
const callsText=a=>{const d=callsOf(a),n=d.reduce((s,x)=>s+x.calls,0),e=d.reduce((s,x)=>s+x.errors,0);return n?`${n.toLocaleString()} calls · 180 ms average${e?` · ${e} failed`:''}`:'None'};
function callsChart(a){const d=callsOf(a);if(!d.some(x=>x.calls))return'';const max=Math.max(1,...d.map(x=>x.calls)),n=d.reduce((s,x)=>s+x.calls,0),e=d.reduce((s,x)=>s+x.errors,0),day=i=>new Date(Date.now()-(6-i)*D);
 return `<section class="box stack mgbox"><div class="row" style="gap:8px"><h3 class="t2 b grow" style="margin:0">Calls, last 7 days</h3><span class="t1 muted">${n.toLocaleString()} calls${e?` · ${e} errors`:''}</span></div><div class="calls" aria-hidden="true">${d.map((x,i)=>`<div class="cb ${i===6?'today':''}" title="${day(i).toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'})}: ${x.calls} calls${x.errors?`, ${x.errors} errors`:''}"><span class="cbv">${x.calls}</span><span class="cbt">${x.errors?`<i class="cbe" style="height:${Math.min(30,Math.max(3,Math.round(x.errors/max*600)))}%"></i>`:''}<i class="cbb" style="height:${Math.max(2,Math.round(x.calls/max*100))}%"></i></span><span class="cbx">${i===6?'Today':day(i).toLocaleDateString(undefined,{weekday:'short'})}</span></div>`).join('')}</div><table class="sr"><caption>Calls per day, last 7 days</caption><tbody>${d.map((x,i)=>`<tr><th scope="row">${day(i).toLocaleDateString()}</th><td>${x.calls}</td><td>${x.errors}</td></tr>`).join('')}</tbody></table><p class="t1 muted" style="margin:0">Last call ${agentLastSeen(a)?ago(agentLastSeen(a)):'—'}. Errors are calls Kumiban refused (no access, read-only board, too many requests).</p></section>`}
function agCardsBox(a){const cs=W.cards.filter(c=>!c.archived&&c.agents.includes(a.id));return `<section class="box stack mgbox"><h3 class="t2 b" style="margin:0">Cards (${cs.length})</h3><p class="t1 muted" style="margin:0">Add ${esc(a.name)} to a card under Agents. Those are its cards. It can also read, update and comment on any card on the boards it can see.</p>${cs.length?`<ul class="agcards">${cs.map(c=>`<li><button type="button" class="ctxlink" data-a="openCard" data-v="${esc(c.id)}"><span class="mono">${esc(c.id)}</span> ${esc(c.title)}</button></li>`).join('')}</ul>`:'<p class="t1 muted" style="margin:0">Not on any card yet.</p>'}</section>`}
function agWorkLine(a){const hs=allSess().filter(y=>y.a.id===a.id&&sessStatus(y.s)!=='ended'&&sessCards(y.s).length),x=hs.find(y=>['working','listening'].includes(sessStatus(y.s)))||hs[0];if(!x)return'';const c=card(sessCards(x.s)[0]);if(!c)return'';
 if(!['working','listening'].includes(sessStatus(x.s)))return `<p class="t2 muted agidle">Idle on <button type="button" class="ctxlink" data-a="openCard" data-v="${esc(c.id)}">${esc(c.id)}</button> ${esc(c.title)}</p>`;
 return `<p class="agwork t2"><i aria-hidden="true"></i>Working on <button type="button" class="ctxlink" data-a="openCard" data-v="${esc(c.id)}">${esc(c.id)}</button> ${esc(c.title)}${x.s.note?` · ${esc(x.s.note)}`:''}</p>`}
function scopeField(a,dis){const own=a.owner,bs=W.boards.filter(b=>!b.archived&&canSee(b,own)),sel=a.boards||[],some=ui.scopeSome===a.id||sel.length>0;
 return `<div class="f"><span>Boards it can see</span><select class="in" name="scopeMode" data-c="scopeMode" data-v="${a.id}" ${dis}><option value="all" ${some?'':'selected'}>Every board its owner can see</option><option value="some" ${some?'selected':''}>Only some boards…</option></select>${some?`<fieldset class="scopebs" ${dis}><legend class="sr">Boards it can see</legend>${bs.map(b=>`<label class="row scb"><input type="checkbox" name="scope" value="${b.id}" ${sel.includes(b.id)?'checked':''}><span class="dot" style="background:${esc(b.color)};border-radius:2px"></span><span class="grow ell">${esc(b.name)}</span></label>`).join('')}</fieldset>`:''}</div>`}
document.addEventListener('change',e=>{const t=e.target;if(t.dataset&&t.dataset.c==='scopeMode'){ui.scopeSome=t.value==='some'?t.dataset.v:null;const a=agent(t.dataset.v);if(t.value==='all'&&a)a._scopeAll=true;render()}});
{const _sa=forms.saveAgent;forms.saveAgent=function(f){const a=agent(ui.editAgent);const mode=f.elements.scopeMode?.value;const picked=[...f.querySelectorAll('input[name=scope]:checked')].map(x=>x.value);
 _sa.call(this,f);if(a&&mode){a.boards=mode==='some'?picked.filter(id=>canSee(board(id),a.owner)):[];W.cards.forEach(c=>{if(c.agents.includes(a.id)&&!agentSees(a,board(c.board)))c.agents=c.agents.filter(x=>x!==a.id)});ui.scopeSome=null;commit()}}}
{const _sg=setAgents;setAgents=function(){let h=_sg();
 if(ui.conn){if(ui.conn.client==='Claude Code'||(ui.conn.guide==='Claude Code')){const i=h.lastIndexOf('</ol>');if(i>0&&/class="gsteps"/.test(h))h=h.slice(0,i)+pushStep()+h.slice(i)}
  return h.replace(/<details class="box"><summary class="b t2" style="cursor:pointer">What the agent can do: \d+ tools<\/summary>[\s\S]*?<\/details>/,toolsBox())}
 if(!ui.editAgent)return h;const a=agent(ui.editAgent);if(!a)return h;const can=isAdmin()||a.owner===S.me;
 h=h.replace(/(· token ••••[^<]*)(<\/div>)/,`$1 · owned by ${esc(user(a.owner)?.name||'nobody')}$2`);
 if(a.auth==='oauth')h=h.replace(/ · token ••••[^<·]*/,'');
 const w=agWorkLine(a);if(w){const k=h.indexOf('<details class="box"><summary class="b t2" style="cursor:pointer">Setup instructions');const j=k>0?k:h.indexOf('<section class="box');if(j>0)h=h.slice(0,j)+w+h.slice(j)}
 h=h.replace(/<label class="f">Boards it can see<select class="in" name="boards"[^>]*>[\s\S]*?<\/select><\/label>/,scopeField(a,can?'':'disabled'));
 return h.replace(/<\/form>\s*$/,'</form>'+connBox(a)+callsChart(a)+agCardsBox(a))}}
// callbacks need the server's secret key; owners see a line where it isn't set
{const _cb=callbackBox;callbackBox=function(a){if(ui.cbOffServer&&agOwn(a))return `<section class="box stack cbbox" aria-labelledby="cb-${a.id}"><div class="row"><b class="t2 grow" id="cb-${a.id}">Callback URL</b></div><span class="t1 muted">Callbacks aren’t set up on this server. Whoever runs it sets WEBHOOK_SECRET_KEY.</span></section>`;
 return _cb(a).replace('Kumiban retries for about 24 hours and turns the URL off after 15 failures in a row.','Kumiban retries for about 24 hours and turns the URL off after 3 days of failed deliveries.')}}
// the connect wizard opens in its own, narrower dialog
P10M.wizard=()=>`<div class="modal wizard" role="dialog" aria-modal="true" aria-label="Connect an agent"><div class="dlgb wzb">${setAgents().replace(/<div class="row"><button class="btn sm ghost" data-a="connBack">‹ Agents<\/button>/,'<div class="row wztop"><button class="btn ghost ib sm wzx" data-a="connBack" aria-label="Close">'+I.x+'</button>')}</div></div>`;
const toWizard=()=>{if(ui.conn&&!ui.editAgent){ui.modal='import';ui.p10m={k:'wizard'};render()}};
['connect','connToken','reconnectAgent'].forEach(n=>{const f=act[n];if(f)act[n]=function(){const r=f.apply(this,arguments);toWizard();return r}});
{const _cb=act.connBack;act.connBack=function(){if(ui.p10m&&ui.p10m.k==='wizard'){ui.modal=null;ui.p10m=null}return _cb.apply(this,arguments)}}
// seed: a Claude Code session the plugin wakes
(function(){Object.values(S.data||{}).forEach(w=>{if(!w||w.b11p)return;w.b11p=1;const qa=(w.agents||[]).find(a=>a.id==='qa');const s=qa&&(qa.sessions||[])[0];if(s)s.push='channel'})})();

// How agents work here (1.5.3): a recurring check by default; the Kumiban plugin wakes sessions instead
PLAYBOOK[0]=['Start a session','It calls Kumiban with its repository, so the session shows on the board linked to it. With no board linked, it proposes one for you to approve in chat. It reads its messages, then starts a recurring check if its owner allows it; with the Kumiban plugin, Kumiban wakes it instead.'];

/* ---------- Build 11 (v1.6.0) · the agent's status is its busiest session's: Working, Listening, else Idle ---------- */
const agentTopWord=a=>{const ss=(a.sessions||[]).filter(s=>sessStatus(s)!=='ended').map(sessStatus);return ss.includes('working')?'Working':ss.includes('listening')?'Listening':null};
{const _sg=setAgents;setAgents=function(){let h=_sg();if(ui.conn||!ui.editAgent)return h;const a=agent(ui.editAgent);if(!a)return h;const st=agentState(a);if(st!=='running'&&st!=='idle')return h;
 const w=agentTopWord(a);if(!w)return h;return h.split(`<span class="dot d-${st}"></span>${stateLabel[st]} · `).join(`<span class="dot d-running"></span>${w} · `).split(`<span class="dot d-${st}"></span> ${stateLabel[st]}</dd>`).join(`<span class="dot d-running"></span> ${w}</dd>`)}}

/* ---------- design update 2026-12-17 · signing back in: say how, per client ---------- */
// "Sign-in ended" now says how to sign in again, for the agent's owner, from the steps in docs/connect-your-agent.md. Claude Code
// with the plugin opens the Allow tab itself at its next call; with the direct entry it's /mcp › kumiban › Authenticate. Nothing
// is lost. The connect guide's plugin step also says to remove the direct entry, so there is one sign-in.
const SIGN_AGAIN={
 'Claude Code':'In Claude Code, type <code>/mcp</code>, pick <b>kumiban</b>, choose <b>Authenticate</b>.',
 'Claude Code+plugin':'Use Claude Code as usual. Its next Kumiban call opens the <b>Allow</b> tab in your browser; click <b>Allow</b>.',
 'Cursor':'In Cursor Settings › MCP, click <b>Connect</b> next to kumiban.','Codex':'Run <code>codex mcp login kumiban</code>.',
 'Gemini CLI':'In Gemini CLI, type <code>/mcp auth kumiban</code>.','VS Code':'In VS Code, click <b>Start</b> on the kumiban server, then <b>Allow</b>.',
 'Claude':'In Claude, open Settings › Connectors and click <b>Connect</b> on Kumiban.','ChatGPT':'In ChatGPT, open Settings › Apps & Connectors and connect Kumiban again.'};
const usesPlugin=a=>(a.sessions||[]).some(s=>s.push);
function signAgainHow(a){const k=a.client==='Claude Code'&&usesPlugin(a)?'Claude Code+plugin':a.client;return SIGN_AGAIN[k]||`Open ${esc(a.client)} and sign in to Kumiban again from its MCP or connector settings.`}
{const _se=signEndChip;signEndChip=function(a){let h=_se(a);if(!a.signinEnded||!agOwn(a))return h;
 return h.replace(/<\/div>$/,`</div><details class="signhow"><summary>How to sign in again</summary><p>${signAgainHow(a)} Its cards, decisions and chat stay as they are.</p></details>`)}}
// the plugin's code block gains the line that removes the direct entry, wherever the plugin step shows
{const _ps=pushStep;pushStep=function(){return _ps().split('/plugin install kumiban@kumiban').join('/plugin install kumiban@kumiban\nclaude mcp remove --scope user kumiban').replace('It’s one more install step.','It’s one more install step. The last line removes the direct entry, so Kumiban is there once and signs in once.')}}
{const _av=agentsView;agentsView=function(){return _av().replace('install the Kumiban plugin for Claude Code:','install the Kumiban plugin for Claude Code, then remove the direct entry so it signs in once (<code>claude mcp remove --scope user kumiban</code>):')}}

/* ---------- design update 2026-12-19 · Agents page and chat: rules for sessions ---------- */
// Order: open sessions keep their place. Working and Listening are one "live" group (a session flips between them on every
// call), then Idle; inside each group by start time, oldest first. Ended sessions stay folded at the end.
// Counts: the agent row and the chat header say the same thing, from the same sessions: open sessions by status
// ("1 working · 1 listening · 2 idle"), subagents counted apart ("· 1 subagent"); ended sessions only in the fold.
// Subagents: a session with a parent sits right under it, indented, marked "Subagent", and isn't counted as a session.
// Card column: the card(s) it holds; else its current task; else "No card". Board chips: the workspace's board order.
const ST_GROUP=s=>['working','listening'].includes(sessStatus(s))?0:sessStatus(s)==='idle'?1:2;
const startOf=s=>s.startedAt||s.lastSeen||0;
const topSess=L=>L.filter(s=>!s.parent);
function orderSess(L){const top=topSess(L).sort((x,y)=>ST_GROUP(x)-ST_GROUP(y)||startOf(x)-startOf(y));const out=[];top.forEach(s=>{out.push(s);L.filter(c=>c.parent===s.id).sort((x,y)=>startOf(x)-startOf(y)).forEach(c=>out.push(c))});L.filter(c=>c.parent&&!top.some(t=>t.id===c.parent)).forEach(c=>out.push(c));return out}
function sessCountText(a){const L=countedSess(a).filter(s=>sessStatus(s)!=='ended'),top=topSess(L),sub=L.length-top.length;if(!top.length)return'No open sessions';
 const by=k=>top.filter(s=>sessStatus(s)===k).length,parts=[['working','working'],['listening','listening'],['idle','idle']].map(([k,l])=>by(k)?`${by(k)} ${l}`:'').filter(Boolean);return parts.join(' · ')+(sub?` · ${pl(sub,'subagent')}`:'')}
sessList=function(a){const L=listedSess(a),open=orderSess(L.filter(s=>sessStatus(s)!=='ended')),ended=L.filter(s=>sessStatus(s)==='ended'),k=a.id,show=(ui.endOpen||{})[k];
 return open.map(s=>sessRow(a,s)).join('')+(ended.length?`<button type="button" class="srow sended" data-a="endT" data-v="${k}" aria-expanded="${!!show}"><span class="stline">${stDot('ended')}<b style="font-weight:600">${ended.length} ended</b></span><span class="t1 mut grow">${show?'Hide':'Show'} sessions that closed</span><span class="chev" aria-hidden="true">${I.chev}</span></button>${show?ended.map(s=>sessRow(a,s)).join(''):''}`:'')};
{const _sr=sessRow;sessRow=function(a,s){let h=_sr(a,s);
 if(!sessCards(s).length&&s.task)h=h.replace('<span class="mut">No card</span>',`<span class="t2 ell" title="${esc(s.task)}">${esc(s.task)}</span>`);
 if(s.parent){const p=(a.sessions||[]).find(x=>x.id===s.parent);h=h.replace('<div class="srow"><span>',`<div class="srow ssub"><span><span class="subtag" title="Started by ${esc(p?sessSub(p)||sessProject(p):'another session')}">↳ Subagent of ${esc(p?(p.branch||sessProject(p)):'a session')}</span>`)}
 return h}}
// the agent row's count and the Manage box use the same words as the chat header
{const _av=agentsView;agentsView=function(){vagents().forEach(a=>{if(Array.isArray(a.boards))a.boards.sort((x,y)=>W.boards.findIndex(b=>b.id===x)-W.boards.findIndex(b=>b.id===y))});let h=_av();
 vagents().forEach(a=>{h=h.replace(new RegExp(`(<button type="button" class="sesscount" data-a="sessT" data-v="${a.id}" aria-expanded="(true|false)">)[^<]*`),`$1${sessCountText(a)} `)});return h}}
{const _sb=sessBox;sessBox=function(a){return _sb(a).replace(/(<b class="t2 grow">Sessions<\/b><span class="t1 muted">)[^<]*/,`$1${sessCountText(a)}`)}}
// tool names are names, not actions: neutral mono
{const _tb=toolsBox;toolsBox=function(){return _tb().split('style="width:150px;flex:none;color:var(--acc)"').join('style="width:150px;flex:none;color:var(--ink)"')}}
// the plugin step names the direct entry once
{const _ps=pushStep;pushStep=function(){return _ps().replace(' The last line removes the direct entry, so Kumiban is there once and signs in once.','').split('/plugin install kumiban@kumiban\nclaude mcp remove --scope user kumiban').join('/plugin install kumiban@kumiban').replace('Then remove the remote entry so Kumiban is there once:','Then remove the direct entry, so Kumiban is there once and signs in once:')}}
{const _av=agentsView;agentsView=function(){return _av().replace(', then remove the direct entry so it signs in once (<code>claude mcp remove --scope user kumiban</code>):',', then remove the direct entry so Kumiban is there once and signs in once (<code>claude mcp remove --scope user kumiban</code>):')}}
// demo: a subagent under Marek's first session, a second session on the same board (the To picker tells them apart)
{const a=W.agents&&W.agents.find(x=>x.id==='cc');if(a&&a.sessions&&!a.sessions.some(s=>s.id==='s1sub')){const p=a.sessions.find(s=>s.id==='s1');if(p){a.sessions.push({id:'s1sub',parent:'s1',repo:p.repo,branch:p.branch,task:'Running the retry tests',startedAt:Date.now()-25*60e3,lastSeen:Date.now()-60e3,st:'working',cards:[],board:p.board})}}}

/* design update 2026-12-20 · a session the Kumiban plugin wakes reads "Listening · ⚡ Woken when something arrives" (To row, To picker, header, Agents page) */
{const _sl=stLine;stLine=function(s,opt={}){const h=_sl(s,opt);return s&&s.push&&sessStatus(s)==='listening'&&!/Woken when/.test(h)?h.replace(/(<\/b>)/,`$1 · <span class="pushl">${sv('<path d="M13 3L5 13h6l-1 8 8-10h-6l1-8z"/>',11)}Woken when something arrives</span>`):h}}

/* ---------- design update 2026-12-20 · Agents: Manage header chips, wizard board hint, no Back after a token ---------- */
// Manage header: under the agent's status line, the same chips the agent row shows: "Spending limit · back 18:08" (neutral,
// amber-free, with the clock dot) and "Sign-in ended · 2 h ago" (--bad chip with icon), each only when it applies; the
// owner also gets "How to sign in again" right under it. Wizard: under "Boards it can see", "It only ever sees boards its
// owner can see. Pick one board to keep it there." Token step: no Back once the token is shown (it's shown once; changing
// the settings later is in Manage); Back stays on the steps before.
{const _sa=setAgents;setAgents=function(){let h=_sa();
 if(ui.editAgent){const a=agent(ui.editAgent);if(a){const chips=[a.capped?`<span class="capchip"><i aria-hidden="true"></i>Spending limit${a.capUntil?' · back '+esc(a.capUntil):''}</span>`:'',a.signEnded?`<span class="chip c-bad">${I.warn}Sign-in ended · ${esc(ago(a.signEnded))}</span>`:''].filter(Boolean).join('');
  if(chips)h=h.replace(/(<div class="grow"><h2>[\s\S]*?<\/h2><div class="t2 muted row">[\s\S]*?<\/div>)/,`$1<div class="row mgchips">${chips}</div>`)}}
 h=h.replace(/(<form data-f="connCreate"[\s\S]*?<label class="f">Boards it can see<select[\s\S]*?<\/select>)/,`$1<span class="t1 muted">It only ever sees boards its owner can see. Pick one board to keep it there.</span>`);
 return h}}

/* ---------- design update 2026-12-21 · session rows lead with the session's title; phone layout as built in 1.22.6 ---------- */
// The card cell becomes the title cell: the title (task, else card) in ink, "Working on PAY-142 · PAY-137" under it (or
// "No card"). Phone: status and title stack in the left column, Message sits to the right spanning both lines; repo hides.
{const _sr=sessRow;sessRow=function(a,s){let h=_sr(a,s);const ti=sessTitle(s);if(!ti)return h;
 return h.replace(/(<\/span><span class="hide-m">[\s\S]*?<\/span><\/span>)<span>([\s\S]*?)<\/span>(<span class="row srowacts"|<button class="btn sm" data-a="sessChat")/,(m,pre,cell,btn)=>`${pre}<span class="sttl"><b class="t2 ell" style="display:block" title="${esc(ti)}">${esc(ti)}</b><span class="t1 mut ell" style="display:block">${/Working on/.test(cell)?cell:'No card'}</span></span>${btn}`)}}

/* ---------- design update 2026-12-29 · Connect Claude Code: plugin, direct entry, another workspace ---------- */
// One choice above the steps (a segmented control): "With the plugin" (recommended, the default), "Direct entry", "Another
// workspace". Only one of plugin or direct entry goes on a machine; the steps never tell people to undo a step they just did.
// Plugin: 1 install (two lines, Claude Code) · 2 turn on auto-update (/plugin › Marketplaces › kumiban › Enable auto-update;
// "A session that's already running keeps the old plugin until you restart it.") · 3 restart Claude Code; the first session
// that needs Kumiban opens the sign-in; pick <workspace>. Note under the steps: "Added the direct entry before? The plugin
// replaces it; remove it so the tools aren't there twice:" + the remove command.
// Direct entry: 1 add (user scope, every folder) · 2 /mcp › kumiban › Authenticate, pick <workspace>. Note: "Nothing wakes a
// session this way; it checks for messages every few minutes. The plugin wakes it at once."
// Another workspace: "Each sign-in belongs to one workspace. Give <workspace> its own folder and entry:" 1 project-scope entry
// named kumiban-<short> in that folder · 2 keep the plugin out of that folder (.claude/settings.json) · 3 start Claude Code
// there, approve the server, /mcp › kumiban-<short> › Authenticate, pick <workspace>.
// The address box on the Agents page uses the same three choices.
const ccStep=(n,txt,code,lbl)=>`<li><span class="gn">${n}</span><div class="grow stack" style="gap:8px"><span class="t2">${txt}</span>${code?`<div class="stack" style="gap:6px"><span class="t1 muted mono">${lbl||'Terminal'}</span><div class="code"><pre class="diff mono">${esc(code)}</pre><button class="btn sm cp" data-a="copy" data-v="${esc(code)}">${I.copy} Copy</button></div></div>`:''}</div></li>`;
function ccGuide(){const way=ui.ccWay||'plugin',url=MCP_URL,repo=SOURCE_URL.replace(/^https:\/\/github\.com\//,''),ws=curWs(),short=(ws.short||ws.name||'team').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,16)||'team';
 const seg=`<div class="seg ccway" role="tablist" aria-label="How to connect">${[['plugin','With the plugin'],['direct','Direct entry'],['ws2','Another workspace']].map(([k,l])=>`<button type="button" role="tab" aria-selected="${way===k}" class="${way===k?'on':''}" data-a="ccWay" data-v="${k}">${l}${k==='plugin'?' <span class="t1 muted">· recommended</span>':''}</button>`).join('')}</div>`;
 let steps='',note='';
 if(way==='plugin'){steps=ccStep(1,'Install the Kumiban plugin. It wakes a session the moment something arrives, and every session on this machine shares one sign-in.',`/plugin marketplace add ${repo}\n/plugin install kumiban@kumiban`,'Claude Code')+ccStep(2,'Turn on auto-update: type <code>/plugin</code>, open <b>Marketplaces</b>, pick <b>kumiban</b> and choose <b>Enable auto-update</b>. A session that’s already running keeps the old plugin until you restart it.')+ccStep(3,`Restart Claude Code. The first session that needs Kumiban opens the sign-in page; pick <b>${esc(ws.name)}</b> there.`);
  note=`<p class="t1 muted ccnote">Added the direct entry before? The plugin replaces it. Remove it so the tools aren’t there twice: <code class="mono">claude mcp remove --scope user kumiban</code></p>`}
 else if(way==='direct'){steps=ccStep(1,'Run this once, in any folder. It works in every folder on this machine:',`claude mcp add --scope user --transport http kumiban ${url}`)+ccStep(2,`In Claude Code, type <code>/mcp</code>, pick <b>kumiban</b> and choose <b>Authenticate</b>. Pick <b>${esc(ws.name)}</b> on the sign-in page.`);
  note=`<p class="t1 muted ccnote">Nothing wakes a session this way; it checks for messages every few minutes. The plugin wakes it at once.</p>`}
 else{steps=ccStep(1,`Each sign-in belongs to one workspace. Give <b>${esc(ws.name)}</b> its own folder, and add an entry with a name of its own there:`,`claude mcp add --scope project --transport http kumiban-${short} ${url}`)+ccStep(2,'Keep the plugin out of that folder, in <code>.claude/settings.json</code> (or <code>settings.local.json</code> to keep it to yourself):',`{\n  "enabledPlugins": { "kumiban@kumiban": false }\n}`,'.claude/settings.json')+ccStep(3,`Start Claude Code in that folder and approve the server. Type <code>/mcp</code>, pick <b>kumiban-${esc(short)}</b>, choose <b>Authenticate</b> and pick <b>${esc(ws.name)}</b>.`)}
 return `<div class="ccguide stack" style="gap:var(--s-md)">${seg}<ol class="gsteps">${steps}</ol>${note}</div>`}
act.ccWay=function(v){ui.ccWay=v;render()};
{const _sg=setAgents;setAgents=function(){let h=_sg();
 if(ui.conn&&ui.conn.client==='Claude Code'){h=h.replace(/<ol class="gsteps">[\s\S]*?<\/ol>/,m=>{return ccGuide()+'<p class="t2 muted ccafter">Each way ends the same: your agent opens a browser to sign in. Approve it there and this page updates by itself.</p>'});h=h.replace(/<li class="gpush">[\s\S]*?<\/li>/,'')}
 else if(!ui.conn&&!ui.editAgent)h=h.replace(/<b class="t1">Claude Code<\/b><ol>[\s\S]*?<\/ol>/,`<b class="t1">Claude Code</b>${ccGuide()}`);
 return h}}
/* design update 2026-12-29 · the Agents page address box shows the same three ways */
{const _av=agentsView;agentsView=function(){const h=_av();return h.replace(/<b class="t1">Claude Code<\/b><ol>[\s\S]*?<\/ol>/,()=>`<b class="t1">Claude Code</b>${ccGuide()}`)}}
