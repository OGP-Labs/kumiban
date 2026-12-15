// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · screens/onboarding.js · see prototype/README.md
const tipOn=k=>!((S.prefs.tips||{})[k]);
const tipDone=k=>{S.prefs.tips=S.prefs.tips||{};S.prefs.tips[k]=1};
function tipCard(k){if(!tipOn(k))return'';const x=TIPS[k];return `<div class="tipcard" role="note"><div class="grow"><b>${esc(x.t)}</b><p>${esc(x.b)}</p></div><div class="tipacts"><button type="button" class="btn sm" data-a="tipOk" data-v="${k}">Got it</button></div><button type="button" class="tipx" data-a="tipOk" data-v="${k}" aria-label="Dismiss tip">${I.x}</button></div>`}
function tipBubble(k,text){if(!tipOn(k))return'';return `<div class="tipbub" role="note"><span class="grow">${esc(text)}</span><button type="button" class="tipbub-ok" data-a="tipOk" data-v="${k}">Got it</button></div>`}
const obDev=()=>(S.wss.find(w=>w.id===S.cur)||{}).role==='dev';
Object.assign(act,{authVerified(){S.auth=true;save();ui.ob=1;location.hash='welcome'}});
Object.assign(act,{obNext(){ui.ob=3;ui.aerr=null;render()}});
Object.assign(act,{obOwn(){ui.obOwn=true;render()}});
Object.assign(act,{obClient(v){ui.obClient=v;render()}});
Object.assign(act,{obConnect(){const c=ui.obClient;ui.ob=1;ui.modal=null;if(ui.auth)location.hash='home';setTimeout(()=>{act.connect();if(ui.conn){ui.conn.client=c;render();$('input[name=aname]')?.focus()}},0)}});
Object.assign(act,{obDone(){ui.obOwn=false;ui.ob=1;ui.modal=null;if(ui.auth)location.hash='home';else render();toast("You're all set")}});
Object.assign(act,{tipOk(v){tipDone(v);save();render()}});
Object.assign(act,{tipsReset(){S.prefs.tips={};save();render();toast('Tips will show again')}});
Object.assign(forms,{joinInvite(f){const e=f.elements,er={};ui.af={name:e.name.value.trim()};if(!ui.af.name)er.name='Enter your name.';if(e.pw.value.length<8)er.pw='Use at least 8 characters.';ui.aerr=Object.keys(er).length?er:null;if(ui.aerr){render();return}S.auth=true;S.cur=S.wss[0].id;sync();save();location.hash='home';toast('Welcome to '+curWs().name)}});
Object.assign(forms,{obWs(f){const name=f.elements.wname.value.trim();ui.af=Object.assign(ui.af||{},{wname:name});if(!name){ui.aerr={wname:'Enter a name for the workspace.'};render();return}ui.aerr=null;const color=COLORS[S.wss.length%COLORS.length],id=uid('w');S.data[id]=blankWs(name);const u=S.data[id].users[0];if(ui.af.name){u.name=ui.af.name;u.ini=initials(ui.af.name)}if(ui.af.email)u.email=ui.af.email;const role=f.elements.role?.value||'pm',rl=(OB_ROLES.find(r=>r[0]===role)||[])[1]||'';if(!u.title)u.title=rl;S.wss.push({id,name,color,plan:'free',role,...(f.elements.deconly?.checked?{start:'decisions',boardsOff:true}:{})});S.cur=id;sync();Object.assign(ui,{view:'home',board:null,dec:null,dm:null,filt:F0()});save();ui.ob=2;ui.af={};location.hash='home';setTimeout(()=>{ui.modal='onboard';render();$('.ob input')?.focus()},0)}});
Object.assign(forms,{obInvite(f){const rows=[0,1,2].map(i=>({em:f.elements['e'+i].value.trim(),role:f.elements['r'+i].value||'Member'})).filter(x=>x.em),ems=rows.map(x=>x.em),bad=ems.find(x=>!EMAIL.test(x));if(bad){ui.aerr={e:`“${bad}” isn't a valid email.`};render();return}ui.aerr=null;rows.forEach(({em,role})=>{if(W.users.some(u=>u.email===em))return;const nm=em.split('@')[0].replace(/[._-]+/g,' ').replace(/\b\w/g,c=>c.toUpperCase());W.users.push({id:uid('u'),name:nm,ini:initials(nm),title:'',role,email:em,invited:true,color:COLORS[(W.users.length+3)%COLORS.length]})});save();ui.ob=3;render();if(ems.length)toast(`Invited ${ems.length} ${ems.length>1?'people':'person'}`)}});
/* tips inside draggable cards: never start a drag */
window.addEventListener('pointerdown',e=>{const ok=e.target.closest?.('.tipbub-ok');if(ok){e.preventDefault();e.stopPropagation();act.tipOk(ok.dataset.v);return}if(e.target.closest?.('.tipbub')){e.preventDefault();e.stopPropagation()}},true);
['mousedown','touchstart'].forEach(ev=>window.addEventListener(ev,e=>{if(e.target.closest?.('.tipbub')){e.preventDefault();e.stopPropagation()}},true));
window.addEventListener('click',e=>{const b=e.target.closest?.('.tipbub-ok');if(!b)return;e.preventDefault();e.stopPropagation();act.tipOk(b.dataset.v)},true);
/* decision-chip tip: a fixed bubble placed under the first chip waiting on you */
function placeChipTip(){let h=$('#tipHost');if(!h){h=document.createElement('div');h.id='tipHost';document.body.appendChild(h)}
 const chip=ui.chipTip&&tipOn('decchip')&&!ui.modal&&!(typeof cmdk!=='undefined'&&cmdk.open)?$(`.card[data-id="${ui.chipTip}"] .b-dec`):null;
 if(!chip){h.innerHTML='';return}const r=chip.getBoundingClientRect(),main=$('main')?.getBoundingClientRect();
 if(r.bottom<0||r.top>innerHeight||(main&&(r.left<main.left||r.right>main.right))){h.innerHTML='';return}
 if(!h.firstChild)h.innerHTML=tipBubble('decchip','A decision is waiting on you. Click the chip to answer it.');
 const b=h.firstChild;b.style.position='fixed';b.style.left=Math.max(8,Math.min(innerWidth-268,r.left-8))+'px';b.style.top=(r.bottom+10)+'px'}
addEventListener('scroll',()=>placeChipTip(),true);addEventListener('resize',()=>placeChipTip());
{const _ob=forms.obWs;if(_ob)forms.obWs=function(f){const v=ui.slug.slugOb;const r=_ob.apply(this,arguments);if(v&&curWs())curWs().short=v;return r}}
