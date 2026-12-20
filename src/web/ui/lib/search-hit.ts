// SPDX-License-Identifier: FSL-1.1-MIT
// The search palette's highlighted match (search.tsx Hi), as plain strings. The row is one line that ends in an
// ellipsis, so a match past the visible width put the highlight on the "…" (1.21.9). A match that starts after
// LEAD characters starts the line a few words before it, with a leading "…".
export const LEAD = 32;
const BACK = 16;

export function hitParts(text: string, q: string): { before: string; match: string; after: string } | null {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return null;
  let from = 0;
  if (i > LEAD) {
    from = i - BACK;
    const sp = text.indexOf(" ", from); // start on a word
    if (sp >= 0 && sp < i) from = sp + 1;
  }
  return { before: (from ? "…" : "") + text.slice(from, i), match: text.slice(i, i + q.length), after: text.slice(i + q.length) };
}
