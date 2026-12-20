// SPDX-License-Identifier: FSL-1.1-MIT
// 1.22.9: a session's title, made from what it already told Kumiban: the task it gave at hello, else the card it's
// working on ("PAY-12 · Refund flow"), else null (the caller shows its board and repository as before)
export function sessionTitle(s: { task?: string | null; cards?: { ref: string; title: string }[] | null }): string | null {
  const task = s.task?.trim();
  if (task) return task;
  const k = s.cards?.[0];
  return k ? `${k.ref} · ${k.title}` : null;
}
