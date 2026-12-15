// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban prototype · components/buttons.js · see prototype/README.md
const ringBtn=(c,cls='')=>`<button class="cdone ${cls}" data-a="doneCard" data-v="${esc(c.id)}" aria-pressed="${!!c.done}" aria-label="${c.done?'Mark incomplete':'Mark complete'}" title="${c.done?'Mark incomplete':'Mark complete'}"><span class="ring">${CHK}</span></button>`;
