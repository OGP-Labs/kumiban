// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · components/menus.js · see prototype/README.md
const fr=k=>ui.fresh.has(k)?' enter':'';

/* ---------- card modal ---------- */
const P=(k,w,title,body,cls='')=>ui.pop===k?`<div class="pop ${cls}${fr('pop')}" style="width:${w}px"><div class="ttl">${title}<button class="cl" data-a="pop" data-v="${k}" aria-label="Close">${I.x}</button></div>${body}</div>`:'';
Object.assign(act,{sub(v){ui.popSub=v||null;ui.fresh.add('pop');render();$('.pop .it')?.focus()}});
Object.assign(act,{pop(v){ui.pop=ui.pop===v?null:v;ui.popSub=null;render();if(ui.pop==='filter')$('#fq')?.focus();else if(ui.pop==='cm-check')$('#newlist')?.select();else if(ui.pop&&ui.pop!=='search')$('.pop .it:not([disabled])')?.focus({preventScroll:true})}});
/* arrow keys inside menus */
document.addEventListener('keydown',e=>{const p=e.target.closest?.('.pop');if(!p||!['ArrowDown','ArrowUp','Home','End'].includes(e.key)||e.target.matches('input,textarea,select'))return;const its=[...p.querySelectorAll('.it:not([disabled])')];if(!its.length)return;e.preventDefault();e.stopPropagation();let i=its.indexOf(e.target.closest('.it'));i=e.key==='Home'?0:e.key==='End'?its.length-1:e.key==='ArrowDown'?(i+1)%its.length:(i-1+its.length)%its.length;its[i].focus()},true);
function route(){ui.routed=1;let h=location.hash.slice(1);if(h.startsWith('card-')&&!card(h.slice(5))&&(W.cardAlias||{})[h.slice(5)]){h='card-'+W.cardAlias[h.slice(5)];try{history.replaceState(null,'','#'+h)}catch(_){}}
 if(h==='landing'){showLanding(true);renderDev();return}showLanding(false);
 {const hb=h.split('?')[0];if(AUTH_ROUTES.includes(hb)&&hb!==h&&hb==='authorize'){if(ui.auth!=='authorize'){ui.authz={state:'form'}}ui.auth='authorize';ui.modal=null;ui.pop=null;render();return}}
 if(AUTH_ROUTES.includes(h)){if(h==='authorize')ui.authz=ui.authz||{state:'form'};if(ui.auth!==h){ui.aerr=null;ui.sent=false;ui.showPw=false;if(h==='welcome')ui.ob=1}ui.auth=h;ui.modal=null;ui.pop=null;render();return}
 if(S.auth===false){location.replace('#signin');return}
 ui.auth=null;
 {const ws=curWs();if(ws){ui.started=ui.started||{};if((h===''||h==='home')&&!ui.started[S.cur]&&ws.start==='decisions'){ui.started[S.cur]=1;location.replace('#decisions');return}ui.started[S.cur]=1;if(ws.boardsOff&&(h===''||h==='home'||h.startsWith('board-')||h.startsWith('card-'))){location.replace('#decisions');return}}}
 if(h!==ui.lastHash){ui.lastHash=h;if(innerWidth<=760&&ui.chatOpen&&h!=='chat'&&h!=='messages')ui.chatOpen=false;if(typeof cmdk!=='undefined'&&cmdk.open)closeCmdk(false);if(ui.q){ui.q='';if(ui.pop==='search')ui.pop=null}if(ui.modal&&ui.modal!=='card'&&ui.modal!=='onboard'){ui.modal=null}ui.confirm=null}
 if(h.startsWith('decision-')||h.startsWith('dec-')){const d=dec(h.slice(h.indexOf('-')+1));if(d&&decVis(d)){if(ui.modal==='card'){ui.modal=null;ui.card=null}ui.pop=null;act.openDec(d.id);return}/* design update 2026-12-19: say it can't be shown instead of silently landing on the list */ui.decMiss=h.slice(h.indexOf('-')+1);ui.dec=null;ui.view='decisions';ui.lastRouted='decisions';location.replace('#decisions');return}
 if(h==='decisions'&&(ui.lastRouted||'').startsWith('dec-'))ui.dec=null;ui.lastRouted=h;
 if(h==='import'||h.startsWith('import?')){ui.view='import';ui.modal=isAdmin()?'import':null;if(isAdmin()&&!ui.imp)ui.imp={step:'source'};render();return}
 if(!h.startsWith('card-')&&ui.modal==='card'){ui.modal=null;ui.card=null}
 if(['decisions','agents','home'].includes(h))ui.view=h;else if(h==='messages'||h==='chat'){ui.chatOpen=true;if(ui.view==='chat'||!ui.view)ui.view='home'}
 else if(h.startsWith('board-')&&board(h.slice(6))&&canSee(board(h.slice(6)))){ui.view='board';ui.board=h.slice(6)}
 else if(h.startsWith('card-')&&card(h.slice(5))&&vcard(card(h.slice(5)))){const c=card(h.slice(5));ui.view='board';ui.board=c.board;ui.card=c.id;ui.modal='card'}
 else if(h&&!['settings'].includes(h.split('/')[0])){ui.view='notfound';ui.modal=null}render()}
window.addEventListener('hashchange',route);
setInterval(()=>{if(!dd&&!xsel&&!ui.modal&&!ui.confirm&&!ui.pop&&!document.activeElement?.matches('input,textarea,select'))render()},60000);
