// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · components/dialogs.js · see prototype/README.md
function cardLimitBox(){const ws=curWs(),body=`Free workspaces can have up to ${FREE_CARDS} cards (archived cards count). Everything you already have keeps working: edit, move, comment and decide as usual. Pro has unlimited cards and boards.`;
 if(isAdmin()){confirmBox(`${ws.name} has reached ${FREE_CARDS} cards`,body+' $10 per person a month, or $100 a year. Guests and agents are free.','See Pro',()=>{ui.upStep=1;ui.modal='upgrade'});ui.confirm.safe=true;render();return}
 const admins=W.users.filter(u=>u.role==='Owner'||u.role==='Admin');confirmBox(`${ws.name} has reached ${FREE_CARDS} cards`,`Only the owner and admins can upgrade ${ws.name} to Pro. Ask them, or delete cards you no longer need.`,'Ask to upgrade',()=>{toast(`Asked ${admins.map(u=>first(u.name)).join(' and ')} to upgrade`)});ui.confirm.safe=true;render()}
function upgradeBox(){if(isAdmin()){confirmBox(`You've used your ${FREE_BOARDS} free boards`,'Pro gives this workspace unlimited boards. Everything else stays the same. $10 per person a month, or $100 a year. Guests and agents are free.','See Pro',()=>{ui.upStep=1;ui.modal='upgrade'});ui.confirm.safe=true;render();return}
 const admins=W.users.filter(u=>u.role==='Owner'||u.role==='Admin');confirmBox(`You've used your ${FREE_BOARDS} free boards`,`Only the owner and admins can upgrade ${curWs().name} to Pro. Ask them, or archive a board you no longer need.`,'Ask to upgrade',()=>{toast(`Asked ${admins.map(u=>first(u.name)).join(' and ')} to upgrade`)});ui.confirm.safe=true;render()}
function confirmBox(title,body,okLabel,run,extra=''){ui.confirm={title,body,okLabel,run,extra};ui.pop=null;render();setTimeout(()=>$('.scrim.top2 .btn.pri')?.focus(),0)}

/* ---------- small modals ---------- */
const mhead=(t,form)=>`<div class="mh"><b>${t}</b><button ${form?'type="button"':''} class="btn ib ghost end" aria-label="Close" data-a="close">${I.x}</button></div>`;
const mfoot=(ok)=>`<div class="row" style="grid-column:1/-1;justify-content:flex-end"><button type="button" class="btn" data-a="close">Cancel</button><button class="btn pri">${ok}</button></div>`;
function qModal(){
 const cs=W.cards.filter(c=>vcard(c));
 return `<form class="modal narrow" data-f="saveQ" role="dialog" aria-modal="true" aria-label="New question">${mhead('New question',1)}<div style="${grid}">
 <label class="f">About card<select class="in" name="card">${vboards().map(b=>`<optgroup label="${esc(b.name)}">${cs.filter(c=>c.board===b.id).map(c=>`<option value="${esc(c.id)}" ${c.id===ui.card?'selected':''}>${esc(c.id)} · ${esc(c.title.slice(0,40))}</option>`).join('')}</optgroup>`).join('')}</select></label>
 <label class="f">Ask<select class="in" name="to">${vagents().length?`<optgroup label="Agents">${vagents().map(a=>`<option value="a:${a.id}">${esc(a.name)}</option>`).join('')}</optgroup>`:''}<optgroup label="People">${W.users.filter(u=>u.id!==S.me).map(u=>`<option value="u:${u.id}">${esc(u.name)}</option>`).join('')}</optgroup></select></label>
 <label class="f" style="grid-column:1/-1">Question<input class="in" name="q" required placeholder="e.g. Can we drop IE11 support for checkout?"></label>
 <label class="f" style="grid-column:1/-1">Context (optional)<textarea class="in" name="ctx" rows="3"></textarea></label>
 <label class="f" style="grid-column:1/-1">Options (optional, one per line)<textarea class="in" name="opts" rows="3" placeholder="Yes, drop it&#10;No, keep it until Q2"></textarea></label>
 ${mfoot('Ask')}</div></form>`;
}
function archiveModal(){
 const b=board(ui.board),cs=W.cards.filter(c=>c.board===b.id&&c.archived);
 return `<div class="modal narrow" role="dialog" aria-modal="true" aria-label="Archived cards">${mhead('Archived cards · '+esc(b.name))}<div style="padding:12px 22px 22px">${cs.map(c=>`<div class="row" style="padding:10px 0;border-bottom:1px solid var(--line)"><span class="mono cid">${esc(c.id)}</span><span class="grow" style="font-weight:500">${esc(c.title)}</span><button class="btn sm" data-a="restore" data-v="${esc(c.id)}">Restore</button><button class="btn sm ghost danger" data-a="delArchived" data-v="${esc(c.id)}">Delete</button></div>`).join('')||'<div class="empty">No archived cards on this board.</div>'}</div></div>`;
}
function keysModal(){return `<div class="modal tiny" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">${mhead('Keyboard shortcuts')}<div style="padding:8px 22px 18px">${keysList()}<p class="t1 muted">Same keys as Trello. Card keys act on the card under your mouse or the one selected with the arrow keys.</p></div></div>`}
function confirmModal(){const c=ui.confirm;
 return `<div class="scrim top2" data-a="cancelConfirm"><div class="modal tiny" role="alertdialog" aria-modal="true" aria-label="${esc(c.title)}"><div class="stack" style="padding:22px"><b class="t4">${esc(c.title)}</b><div class="sub">${esc(c.body)}</div>${c.extra}
 <div class="row" style="justify-content:flex-end;margin-top:6px"><button class="btn" data-a="cancelConfirm">Cancel</button><button class="btn pri ${c.safe?'':'danger'}" data-a="okConfirm">${esc(c.okLabel)}</button></div></div></div></div>`}
Object.assign(act,{leaveWs(){const ws=curWs();confirmBox(`Leave ${ws.name}?`,'You lose access to its boards and your agents in it are removed. Someone will need to invite you again to come back.','Leave workspace',()=>{const d=S.data[ws.id];d.users=d.users.filter(u=>u.id!==S.me);d.agents=d.agents.filter(a=>a.owner!==S.me);S.wss=S.wss.filter(x=>x!==ws);S.cur=S.wss[0].id;sync();ui.modal=null;ui.view='home';commit();toast(`You left ${ws.name}`)})}});
Object.assign(act,{makeOwner(v){const u=user(v);confirmBox(`Make ${u.name} the owner?`,`${u.name} gets full control, including billing and deleting the workspace. You become an admin.`,'Transfer ownership',()=>{u.role='Owner';me().role='Admin';commit();toast(u.name+' is now the owner')})}});
Object.assign(act,{delWs(){const ws=curWs();confirmBox(`Delete ${ws.name}?`,'Every board, card, decision, message and agent connection in it is deleted for everyone.'+(!isFree()?' The Pro subscription is cancelled now and you won\'t be charged again. Unused time isn\'t refunded.':''),'Delete workspace',()=>{const s=snap();delete S.data[ws.id];S.wss=S.wss.filter(x=>x!==ws);S.cur=S.wss[0].id;sync();ui.modal=null;ui.view='home';commit();toast('Workspace deleted',s)})}});
Object.assign(act,{asUser(v){S.me=v;ui.sel={};if(ui.view==='board'&&!canSee(board(ui.board))){ui.view='home';ui.board=null}if(ui.modal==='card'&&!vcard(card(ui.card)))ui.modal=null;commit();toast('Now viewing as '+user(v).name)}});
Object.assign(act,{close(){ui.modal=null;ui.pop=null;ui.editBoard=null;ui.conn=null;ui.editAgent=null;render()}});
Object.assign(act,{scrim(v,t,e){if(e.target===t)act.close()}});
Object.assign(act,{delCard(){const c=card(ui.card);confirmBox(`Delete ${c.id}?`,'The card, its comments and its decisions are deleted. Archive it instead if you might need it later.','Delete card',()=>{const s=snap();removeCards([c.id]);ui.modal=null;commit();toast(c.id+' deleted',s)})}});
Object.assign(act,{clearDm(v){confirmBox('Clear this conversation?','Messages with this agent are deleted for you. The agent keeps its work on the board.','Clear',()=>{const s=snap();W.dms[v]=[];commit();toast('Conversation cleared',s)})}});
Object.assign(act,{okConfirm(){const r=ui.confirm.run;r();ui.confirm=null;render()}});
Object.assign(act,{cancelConfirm(v,t,e){if(t.classList.contains('scrim')&&e.target!==t)return;ui.confirm=null;render()}});
