// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/notifications.js · see prototype/README.md
// Notification types (only the important ones): ask = an agent is waiting on you; answer = your question / your agent's question was answered; mention = someone @mentioned you; reply = an agent replied to you in Messages; assign = you were added to a card.
function notify(text,dec,dm,o={}){if(o.to&&o.to!==S.me)return;W.notifs.unshift({text,at:Date.now(),read:false,dec,dm,type:o.type||(dm?'reply':dec?'answer':'assign'),by:o.by||null,card:o.card||(dec&&dec_(dec)?.card)||null});W.notifs=W.notifs.slice(0,50)}
const notifPrefs=()=>{S.prefs.notif=S.prefs.notif||NP0();const d=NP0().ev;for(const k in d)if(!S.prefs.notif.ev[k])S.prefs.notif.ev[k]=d[k];return S.prefs.notif};
Object.assign(act,{markUnread(v){const d=dec(v);if(!d)return;d.read=(d.read||[]).filter(x=>x!==S.me);ui.dec=null;commit()}});
Object.assign(act,{readAll(){W.notifs.forEach(n=>n.read=true);commit()}});
Object.assign(act,{clearNotifs(){W.notifs=[];commit()}});
Object.assign(act,{notif(v){const n=W.notifs[+v];if(!n)return;n.read=true;ui.pop=null;save();if(n.dec&&dec(n.dec))act.openDec(n.dec);else if(n.dm&&agent(n.dm))act.dm(n.dm);else if(n.card&&card(n.card)&&vcard(card(n.card))){const c=card(n.card);ui.board=c.board;act.go('board');act.openCard(c.id)}else render()}});
Object.assign(act,{nfTab(v){ui.nfTab=v;render()}});

/* design update 2026-12-17 · a muted board sends you only what's addressed to you (screens/board.js isMuted, MUTE_KEEP) */
{const _n=notify;notify=function(text,dec,dm,o={}){const c=o.card||(dec&&dec_(dec)?.card)||null,bid=o.board||(c&&card(c)?.board);
 if(bid&&isMuted(bid)&&!MUTE_KEEP.includes(o.type||(dm?'reply':dec?'answer':'assign')))return;return _n(text,dec,dm,o)}}
