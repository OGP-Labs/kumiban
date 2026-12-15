// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · dev/simulation.js · see prototype/README.md
/* ---------- agent simulation ---------- */
const replies=[[/dead.?letter|fail|lost/i,'Failed events move to a dead-letter list the merchant can replay. Nothing is dropped silently.'],[/how long|eta|when|left/i,'About 2 hours of work left once this is unblocked, then it goes to review.'],[/test/i,"Tests are written alongside the change. I'll post the run in the channel when it is green."],[/why|reason/i,'I recommended it because it matches what most teams do and keeps the risk low.']];
function agentSays(text,a){for(const[r,t]of replies)if(r.test(text))return t;return `Got it. I'll take that into account${a?' and update the card':''}.`}
function later(fn,ms=1400){const ws=S.cur;setTimeout(()=>{if(S.cur!==ws)return;fn();const t=document.activeElement&&document.activeElement.matches('input,textarea')?document.activeElement:null;const sel=t&&t.id?'#'+t.id:t&&t.name?`[name="${t.name}"]`:null,val=t?.value;commit();if(sel){const el=$(sel);if(el){el.value=val;el.focus()}}},ms)}
function resume(d){
 const a=agent(d.from.id),c=card(d.card);if(!a||!c)return;const o=d.options.find(x=>x.k===d.answer.opt);
 if(a.paused){log(c,`${a.name} is paused — it will apply the answer when resumed`,A(a.id));return}
 a.busy=true;a.doing=`${c.id} · applying ${first(who(U(d.answer.by)).name)}'s answer`;log(c,`${a.name} resumed with: ${o?o.label:d.answer.note}`,A(a.id));
 const ws=S.cur;setTimeout(()=>{if(S.cur!==ws||!card(c.id))return;items(c).forEach(x=>{if(x.blocked===d.id)x.done=true});a.busy=false;a.doing='';c.st=`${a.name} finished the blocked step`;
  chanPush(c.board,{by:A(a.id),text:`Resumed ${c.id} with “${o?o.label:d.answer.note}”. The blocked step is done and the plan is updated.`,card:c.id});
  log(c,`${a.name} completed the blocked step`,A(a.id));0;commit()},6000);
}
function refReply(a,t,refs){if(!refs||!refs.length||a.paused||a.status==='pending')return null;
 const dr=refs.find(r=>r.type==='decision'),c=refs.find(r=>r.type==='card'),b=refs.find(r=>r.type==='board');
 if(dr){const d=dec(dr.id);if(!d)return{text:"I can't find that decision."};const mine=d.from.type==='agent'&&d.from.id===a.id,rec=d.options.find(o=>o.rec),pick=d.answer?.opt&&d.options.find(o=>o.k===d.answer.opt);
  if(d.status!=='open')return{text:`That one is settled: ${who(U(d.answer?.by)).name||'someone'} chose ${pick?pick.k+' · '+pick.label:d.answer?.note?'“'+d.answer.note+'”':'an answer'}. ${mine?`I applied it on ${decRefLabel(d)}.`:''}`,dec:d.id};
  if(mine)return{text:`Happy to talk it through. ${rec?`I lean ${rec.k} (${rec.label}): ${rec.up?rec.up.toLowerCase():'it fits best'}${rec.cost?`, the trade-off is ${rec.cost.toLowerCase()}`:''}.`:''} ${t&&/why|risk|cost|differ|compare|which|recommend/i.test(t)?'The context in the decision has the numbers behind it. ':''}Ask me anything, and answer in the decision when you're ready. I'm paused on ${decRefLabel(d)} until then.`,dec:d.id};
  return{text:`${who(d.from).name} asked this on ${decRefLabel(d)}. ${rec?`The suggested pick is ${rec.k}: ${rec.label}.`:''} I can look into any option for you.`,dec:d.id}}
 if(c){const r=dmReply(a,(t?t+' ':'')+c.id);return r}
 if(b){const bo=board(b.id);if(!bo)return{text:"I can't find that board."};if(!agentSees(a,bo))return{text:`I can't see ${bo.name}. My owner doesn't have access to it.`};
  const cs=W.cards.filter(x=>x.board===bo.id&&!x.archived),mine=cs.filter(x=>x.agents.includes(a.id)),od=W.decisions.filter(d=>d.status==='open'&&(cs.some(x=>x.id===d.card)||(!d.card&&d.board===bo.id))),prog=bo.cols.length>2?cs.filter(x=>x.col===bo.cols[1].id).length:0;
  return{text:`${bo.name}: ${cs.length} cards, ${prog} in ${bo.cols[1]?.name||'progress'}.${mine.length?` I'm on ${mine.map(x=>x.id).join(', ')}.`:" I'm not on any cards here yet. Add me to one and I'll start."}${od.length?` ${od.length} decision${od.length>1?'s are':' is'} open, the oldest: “${od[0].title}”`:' Nothing is waiting on a decision.'}`,dec:od[0]?.id}}
 return null}
function dmReply(a,t){
 const l=t.toLowerCase(),cards=W.cards.filter(c=>c.agents.includes(a.id)&&!c.archived&&!lastCol(c));
 const od=W.decisions.filter(d=>d.status==='open'&&d.from.type==='agent'&&d.from.id===a.id);
 const id=(t.match(/\b[a-z]{2,5}-\d+\b/i)||[])[0]?.toUpperCase(),c=id&&card(id);
 if(a.status==='pending')return{text:"(No reply — this agent hasn't connected yet.)"};
 if(a.paused)return{text:`I'm paused by ${first(user(a.owner)?.name)||'my owner'}. I'll read this when I'm resumed.`};
 if(id&&!c)return{text:`I can't find ${id}. Check the card id?`};
 if(c&&!agentSees(a,board(c.board)))return{text:`I can't see ${c.id}. It's on ${board(c.board)?.visibility==='private'?'a private board':'a board'} my owner doesn't have access to.`};
 if(c&&/start|work on|pick up|take|do /.test(l)){if(!c.agents.includes(a.id))c.agents.push(a.id);a.busy=true;a.doing=`${c.id} · getting started`;c.st=`${a.name} started`;log(c,`${a.name} picked this up after a chat with ${me().name}`,A(a.id));
  chanPush(c.board,{by:A(a.id),text:`Picked up ${c.id} at ${first(me().name)}'s request.`,card:c.id});
  return{text:`On it. I've added myself to ${c.id} and started. If I hit something that needs a person, I'll ask ${first(user(c.owner)?.name)}.`,card:c.id}}
 if(c){const it=items(c),done=it.filter(x=>x.done).length,cd=openDecs(c.id),next=it.find(x=>!x.done);
  return{text:`${c.id} — ${c.title}. It's in ${board(c.board)?.cols.find(x=>x.id===c.col)?.name}, ${done} of ${it.length} checklist items done.${next?` Next: ${next.t}.`:''}${cd.length?` Waiting on ${first(who(cd[0].to).name)}: “${cd[0].title}”`:' Nothing blocked.'}`,card:c.id,dec:cd[0]?.id}}
 if(/block|stuck|waiting|need/.test(l))return od.length?{text:`Yes. I'm waiting on ${who(od[0].to).name}: “${od[0].title}”. Other work on ${od[0].card} keeps moving.`,dec:od[0].id}:{text:'No blockers right now.'};
 if(/working|doing|status|up to|busy|what.*on/.test(l))return{text:od.length?`Paused on ${od[0].card} until ${first(who(od[0].to).name)} answers. I'm on ${cards.length} open card${cards.length===1?'':'s'}: ${cards.map(c=>c.id).join(', ')}.`:a.busy?`Working on ${a.doing}.`:`Idle right now. My open cards: ${cards.map(c=>c.id).join(', ')||'none'}. Tell me what to pick up next.`};
 if(/^(hi|hey|hello)/.test(l))return{text:`Hi ${first(me().name)}. Ask me about a card, what I'm doing, or tell me to start on something.`};
 return{text:agentSays(t,false)};
}
function decSays(d,t){const l=t.toLowerCase(),r=d.options.find(o=>o.rec),m=t.match(/\b(option\s*)?([A-C])\b/);
 if(/why|reason|recommend/.test(l)&&r)return `I'd pick ${r.k} (${r.label}): ${r.up.toLowerCase()}. The trade-off is ${r.cost.toLowerCase()}.`;
 if(m&&d.options.find(o=>o.k===m[2])){const o=d.options.find(x=>x.k===m[2]);return `With ${o.k} (${o.label}): ${o.up?o.up+'. ':''}${o.cost&&o.cost!=='—'?'Cost: '+o.cost+'.':''} ${o.effort&&o.effort!=='—'?'Roughly '+o.effort+' of work.':''}`.trim()}
 return agentSays(t,false)}
function readFiles(list,done){const max=fileMax(),bad=[],big=[];let files=[...list];
 if(files.length>FILE_BATCH){toast(`You can attach up to ${FILE_BATCH} files at a time. The first ${FILE_BATCH} were added.`);files=files.slice(0,FILE_BATCH)}
 files=files.filter(f=>{if(BLOCKED_EXT.test(f.name)){bad.push(f.name);return false}if(f.size>max){big.push(f);return false}return true});
 if(bad.length)toast(`${bad.length===1?'“'+bad[0]+'” is':bad.length+' files are'} a program or script type we block for safety. Zip it first if you need to share it.`);
 else if(big.length)toast(`${big.length===1?'“'+big[0].name+'” is '+fsize(big[0].size)+',':big.length+' files are'} over the ${fsize(max)} limit per file${isFree()?'. Pro allows '+fsize(FILE_MAX_PRO)+'.':'.'}`);
 const out=[];let pending=0;const fin=()=>{if(--pending===0)done(out)};
 files.forEach(f=>{const o={name:f.name,size:f.size,mime:f.type||''};out.push(o);
  if(/^image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)$/.test(f.type)){pending++;const url=URL.createObjectURL(f),img=new Image();img.onload=()=>{try{const M=640,k=Math.min(1,M/Math.max(img.width,img.height)),cv=document.createElement('canvas');cv.width=Math.max(1,Math.round(img.width*k));cv.height=Math.max(1,Math.round(img.height*k));cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);o.url=cv.toDataURL(f.type==='image/png'?'image/png':'image/jpeg',.82);o.kind='image';o.w=img.width;o.h=img.height}catch(_){}URL.revokeObjectURL(url);fin()};img.onerror=()=>{URL.revokeObjectURL(url);fin()};img.src=url}});
 if(!pending)done(out)}
function stageC(list,key){if(!list.length)return;readFiles(list,fs=>{if(!fs.length)return;if(ui.cmFor!==key){ui.cmFor=key;ui.cmFiles=[]}ui.cmFiles.push(...fs);render();$(`form[data-k="${key}"] textarea`)?.focus()})}
function stageFiles(list){if(!list.length)return;readFiles(list,fs=>{if(!fs.length)return;ui.dmFiles=(ui.dmFiles||[]).concat(fs);render();$('#dmIn')?.focus()})}
function attachToCard(list,cid=ui.card){const c=card(cid);if(!c||!list.length)return;readFiles(list,fs=>{if(!fs.length)return;c.files.push(...fs);log(c,`${me().name} attached ${fs.length} file${fs.length>1?'s':''}`);commit();toast(`${fs.length} file${fs.length>1?'s':''} attached`)})}
function resolveDec(d,opt,note,noPost){
 if(note&&!noPost)d.thread.push({by:U(S.me),text:note,at:Date.now()});
 d.status='resolved';d.answer={opt,note,by:S.me,at:Date.now()};ui.sel[d.id]=null;
 const c=card(d.card);if(c){log(c,`${me().name} answered: ${d.title}`);chanPush(c.board,{text:`${me().name} answered a decision on ${c.id}`})}else if(board(d.board)){blog(board(d.board),`${me().name} answered: ${d.title}`)}
 W.notifs.forEach(n=>{if(n.dec===d.id)n.read=true});
 if(d.from.type==='agent'){resume(d);toast(agent(d.from.id)?.paused?'Answered. The agent is paused and will apply it when resumed.':`Answered. ${agent(d.from.id)?.name} is resuming.`)}
 else{notify(`${me().name} answered your question: ${d.title}`,d.id,null,{to:d.from.id,type:'answer',by:U(S.me)});toast('Answered')}
 commit();
}
function createQ(c,to,q,ctx,opts){if(!c||!q)return;const[t,id]=to.split(':'),did=uid('d');
 const d={id:did,card:c.id,from:U(S.me),to:{type:t==='a'?'agent':'user',id},status:'open',createdAt:Date.now(),title:q,context:ctx,files:[],options:opts.map((o,i)=>({k:String.fromCharCode(65+i),label:o,up:'',cost:'',effort:''})),thread:[]};
 W.decisions.push(d);log(c,`${me().name} asked ${who(d.to).name}: ${q}`);
 if(t==='a'){toast(`Asked ${agent(id).name}`);ui.typing=did;later(()=>{ui.typing=null;const ag=agent(id);if(!ag)return;const pick=d.options[0];const off=ag.paused||ag.status==='pending';d.thread.push({by:A(id),text:off?"I'm not running right now, so this waits until I'm back.":agentSays(q,true)+(pick?` If I have to choose: ${pick.k} — ${pick.label}.`:''),at:Date.now()});if(!off){d.status='resolved';d.answer={opt:pick?pick.k:'',note:'Answered by '+ag.name,by:S.me,at:Date.now()}}notify(`${ag.name} answered: ${q}`,did,null,{type:'answer',by:A(ag.id)})},2200)}
 else{notify(`${me().name} asked you: ${q}`,did,null,{to:id,type:'ask',by:U(S.me)});toast(`Asked ${user(id).name}`)}
}
