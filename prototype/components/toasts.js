// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · components/toasts.js · see prototype/README.md
const snap=()=>JSON.stringify(S);
function toast(t,undo){ui.toast=t;ui.undo=undo||null;if(undo)ui.lastUndo=undo;renderToast();clearTimeout(toast.h);toast.h=setTimeout(()=>{ui.toast=null;ui.undo=null;renderToast()},undo?7000:2800)}
function renderToast(){const t=$('#toast');if(t)t.innerHTML=ui.toast?`<div class="toast" role="status"><span>${esc(ui.toast)}</span>${ui.undo?'<button data-a="undo">Undo</button>':''}</div>`:''}
Object.assign(act,{copy(v){try{navigator.clipboard.writeText(v).then(()=>toast('Copied'),()=>toast('Copy blocked — select the text instead'))}catch(e){toast('Copy blocked — select the text instead')}}});
Object.assign(act,{undo(){const u=ui.undo||ui.lastUndo;if(!u)return;S=JSON.parse(u);sync();ui.undo=null;ui.lastUndo=null;ui.toast=null;if(ui.board&&!board(ui.board)){ui.board=null;ui.view='home'}commit();toast('Restored')}});
document.addEventListener('change',e=>{const t=e.target,c=t.dataset.c;if(!c)return;const v=t.dataset.v;
 if(c==='npEv'){const [k,ch]=v.split(':');notifPrefs().ev[k][ch]=t.checked;commit();return}
 if(c==='npSet'){const np=notifPrefs();np[v]=t.type==='checkbox'?t.checked:t.value;commit();return}
 if(c==='agPhoto'){const a=agent(v),f=t.files&&t.files[0];t.value='';if(!a||!f)return;if(!/^image\/(png|jpe?g|webp|gif)$/.test(f.type)){toast('Use a PNG, JPG, WebP or GIF image');return}if(f.size>5e6){toast('That image is over 5 MB');return}
  const img=new Image(),url=URL.createObjectURL(f);img.onload=()=>{ui.crop={id:a.id,url,w:img.width,h:img.height,z:1,x:0,y:0};render()};img.onerror=()=>{URL.revokeObjectURL(url);toast("Couldn't read that image")};img.src=url;return}
 if(c==='vf'){const x=ui.vdraft?.find(y=>y.id===ui.vsel);if(x){x[v]=t.value;render()}return}
 if(c==='chatAbout'){ui.chatAbout=ui.chatAbout||{};ui.chatAbout[t.dataset.v]=t.value;render();$('#dmIn')?.focus();return}
 if(c==='wsBoards'){const ws=curWs();ws.boardsOff=!t.checked;if(ws.boardsOff&&(ui.view==='home'||ui.view==='board')){ui.view='decisions'}commit();toast(ws.boardsOff?'Boards are hidden. Decisions, Chat and Agents stay.':'Boards are back');return}
 if(c==='fl'){ui.filt[v]=t.checked;render();return}
 if(c==='fsel'){ui.filt[v]=t.value;render();return}
 if(c==='dboard'){ui.dboard=t.value;ui.dec=null;render();return}
 if(c==='reassign'){const d=dec(v);d.to=U(t.value);d.thread.push({by:U(S.me),text:`Reassigned to ${user(t.value).name}`,at:Date.now()});notify(`${who(d.from).name} is waiting on you: ${d.title}`,d.id,null,{to:t.value,type:'ask',by:d.from});commit();toast('Reassigned to '+user(t.value).name);return}
 if(c==='wip'){const col=board(ui.board).cols.find(x=>x.id===v),n=parseInt(t.value,10);col.wip=n>0?n:undefined;commit();return}
 if(c==='wsName'){curWs().name=t.value.trim()||curWs().name;commit();toast('Workspace renamed');return}
 if(c==='meName'||c==='meEmail'||c==='meTitle'){const k={meName:'name',meEmail:'email',meTitle:'title'}[c],val=t.value.trim();if(k==='name'&&!val){render();return}if(k==='email'&&!EMAIL.test(val)){toast('Enter a valid email address');render();return}if(k==='email'){toast(`We sent a confirmation link to ${val}. The change applies once you confirm.`)}Object.values(S.data).forEach(w=>{const u=w.users.find(x=>x.id===S.me);if(u){if(k==='title'&&w!==W)return;u[k]=val;if(k==='name')u.ini=initials(val)}});commit();return}
 if(c==='utitle'){user(v).title=t.value.trim();save();return}
 if(c==='urole'){const u=user(v);if(t.value==='Owner')return;const wasB=u.role!=='Guest'&&!u.invited,isB=t.value!=='Guest'&&!u.invited;u.role=t.value;if(t.value==='Guest'){W.agents.filter(a=>a.owner===v).forEach(a=>{a.owner=S.me})}commit();toast(`${u.name} is now ${t.value==='Admin'?'an admin':'a '+t.value.toLowerCase()}`+(wasB===isB?'':seatNote(isB?1:-1)));return}
 if(c==='bgImg'){const f=t.files[0];if(!f)return;if(f.size>5*1048576){toast(`“${f.name}” is ${Math.ceil(f.size/1048576)} MB, over the 5 MB limit per file.`);return}const rd=new FileReader();rd.onload=()=>{const b=board(ui.board);b.bgImg=rd.result;try{commit()}catch(e){render()}};rd.readAsDataURL(f);return}
 if(c==='dmFiles'){stageFiles([...t.files]);return}
 if(c==='emAsk'||c==='emMention'){S.prefs.email=S.prefs.email||{ask:true,mention:true};S.prefs.email[c==='emAsk'?'ask':'mention']=t.checked;save();toast('Saved');return}
 if(c==='billEmail'){bill().email=t.value.trim();save();toast('Billing email saved');return}
 if(c==='keepSel'){ui.keepSel=ui.keepSel||[];if(t.checked){if(!ui.keepSel.includes(v))ui.keepSel.push(v)}else ui.keepSel=ui.keepSel.filter(x=>x!==v);render();return}
 if(c==='billKeep'){const b=bill(),cur=liveBoards().filter(x=>!isRO(x)).map(x=>x.id);let k=t.checked?cur.concat(v):cur.filter(x=>x!==v);b.keep=k.slice(0,FREE_BOARDS);if(k.length<FREE_BOARDS){const rest=liveBoards().map(x=>x.id).filter(x=>!k.includes(x));b.keep=k.concat(rest.slice(0,FREE_BOARDS-k.length).filter(x=>x!==v)).slice(0,FREE_BOARDS)}commit();return}
 if(c==='cmFiles'){stageC([...t.files],v);t.value='';return}
 if(c==='bvis'){const b=board(ui.board);b.visibility=t.value;if(t.value==='private'&&!b.members.includes(S.me))b.members.push(S.me);commit();toast(t.value==='private'?'Board is now private':'Everyone in the workspace can see this board');return}
 if(c==='lcolor'){board(ui.lblBoard).labels[+v].c=t.value;commit();return}
 if(c==='lname'){const b=board(ui.lblBoard),l=b.labels[+v],n=t.value.trim();if(!n||b.labels.some(x=>x!==l&&x.n===n)){render();return}W.cards.forEach(cd=>{if(cd.board===b.id)cd.labels=cd.labels.map(x=>x===l.n?n:x)});l.n=n;commit();return}
 const cd=card(ui.card);if(!cd)return;
 if(c==='itemText'){const[li,ii]=v.split(':'),l=cd.checklists.find(x=>x.id===li),n=t.value.trim();if(n&&l)l.items[+ii].t=n;save();return}
 if(c==='listTitle'){const l=cd.checklists.find(x=>x.id===v),n=t.value.trim();if(n&&l)l.title=n;save();return}
 if(c==='files'){attachToCard([...t.files],cd.id);t.value='';return}
 if(c==='cf'){const old=cd[v];let val=t.value;if(v==='title'){val=val.trim();if(!val){render();return}}if(old===val)return;cd[v]=val;
  if(v==='col'){moveCardTo(cd,val);log(cd,`${me().name} moved it to ${board(cd.board).cols.find(x=>x.id===val).name}`)}
  else if(v==='owner'){log(cd,`Owner set to ${user(val).name}`)}
  else if(v==='pri'||v==='due')log(cd,`${v==='pri'?'Priority':'Due date'} set to ${val||'none'}`);
  commit()}});

/* ---------- Undo toasts (7 s, ⌘Z / Ctrl+Z) ---------- */
const UNDO_COPY=[
 ['Remove someone from a board','Lena removed from Payments v2'],
 ['Revoke an invite','Invite for ana@northwind.dev revoked'],
 ['Withdraw a decision','Decision withdrawn'],
 ['Remove an agent picture','Picture removed'],
 ['Delete a webhook','Webhook to hooks.northwind.dev deleted'],
 ['Archive a list','List “Done” archived'],
 ['Archive a board','Payments v2 archived'],
 ['Archive all cards in a list','12 cards in “Done” archived']];

/* ---------- design update 2026-12-29 · a save refused because it looks like a secret (as built in 1.23.6, confirmed) ---------- */
// Nothing is saved and nothing is lost: the text stays where it was typed, focus goes back to it, and one line appears right
// under the field (alert icon, --bad-ink, role=alert): "This looks like a Stripe secret key. Remove it and save again. Name
// where the secret lives instead (for example “STRIPE_SECRET_KEY in Railway”)." The field gets aria-invalid until the text
// changes. Card description: under the editor, above Save. Comment box and chat composer: above the box (the composer's
// bottom edge stays where the thumb is). Memory form: under Why. Same words everywhere; the kind names what matched.
const SECRET_PAT=[['a private key',/-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY/],['a Stripe secret key',/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/],['a Stripe webhook secret',/\bwhsec_[A-Za-z0-9]{10,}/],['a GitHub token',/\bgh[pousr]_[A-Za-z0-9]{20,}/],['an AWS access key',/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],['a Slack token',/\bxox[abprs]-[A-Za-z0-9-]{10,}/],['an Anthropic API key',/\bsk-ant-[A-Za-z0-9_-]{20,}/],['an OpenAI API key',/\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}/],['a Google API key',/\bAIza[0-9A-Za-z_-]{35}\b/],['a Kumiban agent token',/\bkbn_[0-9A-Za-z]{32}\b/]];
const secretKind=t=>{for(const [k,re] of SECRET_PAT)if(re.test(t||''))return k;return null};
const secretMsg=k=>`This looks like ${k}. Remove it and save again. Name where the secret lives instead (for example “STRIPE_SECRET_KEY in Railway”).`;
function showSecretErr(field,kind,above){if(!field)return;const host=field.closest('form,.memform')||field.parentElement;host.querySelectorAll('.secerr').forEach(e=>e.remove());const el=document.createElement('div');el.className='secerr';el.setAttribute('role','alert');el.innerHTML=`${I.warn}<span>${esc(secretMsg(kind))}</span>`;
 const anchor=field.closest('.mded,.cbox,.cform,.f')||field;above?anchor.before(el):anchor.after(el);field.setAttribute('aria-invalid','true');field.focus();field.addEventListener('input',()=>{field.removeAttribute('aria-invalid');el.remove()},{once:true})}
