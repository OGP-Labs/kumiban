// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · components/avatars.js · see prototype/README.md
const initials=n=>String(n).trim().split(/\s+/).map(w=>w[0]||'').join('').slice(0,2).toUpperCase();
const agIn=a=>a&&a.photo?`<img class="agimg" src="${esc(a.photo)}" alt="">`:esc(a?.ini||'');
const av=(r,cls='')=>{const w=who(r);if(w.trello)return `<span class="av tav ${cls}" title="${esc(w.full)}">${esc(w.ini)}</span>`;return w.agent?`<span class="ag ${cls}" title="${esc(w.full)}">${w.photo?agIn(w):esc(w.ini)}</span>`:`<span class="av ${cls}" style="background:${esc(w.color)}" title="${esc(w.full)}">${esc(w.ini)}</span>`};
const U=id=>({type:'user',id}),A=id=>({type:'agent',id});
