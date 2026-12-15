// SPDX-License-Identifier: FSL-1.1-MIT
// One time wording everywhere (SPEC §11e item 3): "just now", "14 min ago", "3 h ago", then a date ("Dec 8").
// Used by the web app (activity-text.ts re-exports it) and the server (emails, Slack, hand-off dialog). Sentences
// add nothing after it: "last seen 14 min ago", never "last seen 14 min ago ago".
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;

// how long ago, from a duration in ms; `at` gives the date once it is a day or more
export function agoMs(ms: number, at?: Date): string {
  if (ms < MIN) return "just now";
  if (ms < HOUR) return `${Math.floor(ms / MIN)} min ago`;
  if (ms < DAY || !at) return `${Math.floor(ms / HOUR)} h ago`;
  return at.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// how long ago a time was, against now (the server's clock when the page has it, else this one)
export function ago(when: string | Date, now: number | string | Date = Date.now()): string {
  const at = when instanceof Date ? when : new Date(when);
  const n = typeof now === "number" ? now : new Date(now).getTime();
  return agoMs(Math.max(0, n - at.getTime()), at);
}
