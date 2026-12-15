// SPDX-License-Identifier: FSL-1.1-MIT
// Notification emails (decision-waiting, decision-answered, mention, mentions-grouped, reminder-hourly): the copy is in
// design/emails/; these functions work out the values and flags. Every one carries one-click unsubscribe headers.
import type { Email } from "./index.ts";
import { mail } from "./account.ts";
import { first, list, oneLine, short } from "./render.ts";
export { esc } from "./render.ts";

export interface Common { appUrl: string; to: string; workspace: string; unsubscribeUrl: string; minimal?: boolean }
const send = (name: string, c: Common, values: Record<string, unknown>) => mail(name, c.appUrl, c.to, { workspace: c.workspace, minimal: !!c.minimal, ...values }, c.unsubscribeUrl);

/* ---------- decision waiting on you ---------- */
export interface WaitingData { num?: number | null; decisionUrl: string; title: string; asker: string; board: string; card: { ref: string; title: string; url: string } | null; options: { key: string; label: string; recommended?: boolean }[]; byAgent: boolean }
export function decisionWaitingEmail(c: Common, d: WaitingData): Email {
  const n = d.options.length;
  return send("decision-waiting", c, {
    dnum: d.num ? `D-${d.num}` : "", title: d.title, asker: d.asker, board: d.board, decisionUrl: d.decisionUrl, paused: d.byAgent && !!d.card,
    card: !!d.card, ...(d.card ? { cardRef: d.card.ref, cardTitle: d.card.title, cardUrl: d.card.url } : {}),
    optionCount: n ? `${n} option${n === 1 ? "" : "s"}` : "", options: d.options.map((o) => ({ key: o.key, label: o.label, pick: !!o.recommended })),
  });
}

/* ---------- answer to your (or your agent's) question ---------- */
export interface AnsweredData { num?: number | null; decisionUrl: string; title: string; answerer: string; asker: string; agentName: string | null; board: string; card: { ref: string; url: string } | null; option: string | null; note: string | null }
export function decisionAnsweredEmail(c: Common, d: AnsweredData): Email {
  return send("decision-answered", c, {
    dnum: d.num ? `D-${d.num}` : "", answerer: first(d.answerer), title: d.title, asker: d.asker, agentName: d.agentName ?? "", board: d.board, decisionUrl: d.decisionUrl,
    card: !!d.card, ...(d.card ? { cardRef: d.card.ref, cardUrl: d.card.url } : {}),
    answered: !!(d.option || d.note), option: d.option ?? "", note: d.note ? short(d.note, 1000) : "",
    summary: d.option ?? short(oneLine(d.note ?? d.title), 120),
  });
}

/* ---------- mentions and replies (several within 5 minutes → one email) ---------- */
// where: the card id, a decision's title in quotes, or the person; safeWhere (minimal content) never holds a title
export interface MentionItem { kind: "mention" | "reply"; actor: string; initials: string; where: string; safeWhere?: string; place: string; time: string; excerpt: string; url: string }
export function mentionEmail(c: Common, all: MentionItem[]): Email {
  const it = all[0] as MentionItem;
  if (all.length === 1) return send("mention", c, {
    actorFirst: first(it.actor), reply: it.kind === "reply", where: c.minimal ? it.safeWhere ?? it.where : it.where, place: it.place, excerpt: short(oneLine(it.excerpt), 120),
    actor: it.actor, initials: it.initials, time: it.time, text: short(it.excerpt, 1500), url: it.url,
  });
  // mentions-grouped: newest first, up to 5, then "and N more" (items arrive oldest first)
  const items = [...all].reverse().slice(0, 5), top = items[0] as MentionItem, samePlace = items.every((x) => x.place === top.place);
  return send("mentions-grouped", c, {
    count: all.length, names: list([...new Set(items.map((x) => x.actor))]), samePlace, ...(samePlace ? { place: top.place } : {}),
    items: items.map((x) => ({ actor: x.actor, initials: x.initials, time: samePlace ? x.time : `${x.where} · ${x.time}`, text: short(x.excerpt, 1500) })),
    more: all.length - items.length,
  });
}

/* ---------- hourly reminder ---------- */
export interface ReminderItem { url: string; title: string; asker: string; board: string; waiting: string }
export function reminderEmail(c: Common, items: ReminderItem[], oldest: string): Email {
  return send("reminder-hourly", c, {
    one: items.length === 1, count: items.length, oldest, boards: [...new Set(items.map((d) => d.board))].join(", "),
    decisions: items.map((d, i) => ({ n: i + 1, url: d.url, title: d.title, asker: d.asker, board: d.board, waiting: d.waiting, last: i === items.length - 1 })),
  });
}

/* ---------- board proposal from your agent (SPEC §11d item 30) ---------- */
export interface BoardProposalData { agent: string; initials: string; name: string; prefix: string; lists: string[]; repo: string | null; reason: string | null; chatUrl: string; time: string; expires: string }
export function boardProposedEmail(c: Common, d: BoardProposalData): Email {
  return send("board-proposed", c, {
    agent: d.agent, initials: d.initials, name: short(oneLine(d.name), 80), prefix: d.prefix, lists: list(d.lists.map((l) => short(oneLine(l), 40))),
    repo: d.repo ?? "", reason: d.reason ? short(oneLine(d.reason), 200) : "", chatUrl: d.chatUrl, time: d.time, expires: d.expires,
  });
}

/* ---------- unpicked alert (SPEC §11e item 12): an answer or chat message no session picked up in 15 minutes ---------- */
export interface UnpickedData { agent: string; decision: boolean; ref: string; lastSeen: string; you: string; initials: string; time: string; text: string; url: string }
export function unpickedEmail(c: Common, d: UnpickedData): Email {
  return send("unpicked", c, { agent: d.agent, decision: d.decision, ref: d.ref, lastSeen: d.lastSeen, you: d.you, initials: d.initials, time: d.time, text: short(oneLine(d.text), 200), url: d.url });
}

/* ---------- 1.12.0: cards assigned to you, cards you're on moving list, due dates, your agent's spending limit ---------- */
// one email per kind and workspace for what one sweep has; headline is the bell text for one item (a count for several)
// and never holds a title, so it is also the minimal version's whole content
export type NoticeEmail = "card-assigned" | "card-moved" | "card-due" | "agent-limit";
export interface NoticeLine { text: string; title: string; url: string }
export function noticeEmail(c: Common, kind: NoticeEmail, d: { headline: string; url: string; items: NoticeLine[] }): Email {
  const it = d.items[0] as NoticeLine;
  return send(kind, c, {
    headline: d.headline, url: d.url, one: d.items.length === 1, preview: short(oneLine(it.title ? `${it.text} · ${it.title}` : it.text), 120),
    items: d.items.map((x) => ({ text: x.text, title: x.title, itemUrl: x.url })),
  });
}

/* ---------- SPEC §11i item 3: the summary when active hours start ---------- */
// One email for what waited outside a person's active hours: decisions waiting on them, answers to their (or their
// agents') questions, mentions and replies, comments on what they own. Lists arrive newest first; each shows 5
// (mentions 3), then "And N more". The subject and headline count every section; minimal content keeps only those.
// Designed in SPEC §11i; sent by src/server/notify/deliver.ts since 1.13.0.
export interface SummaryData {
  since: string; url: string;
  decisions: ReminderItem[];
  answers: { answerer: string; title: string; option: string | null; url: string }[];
  mentions: { actor: string; initials: string; time: string; text: string }[];
  comments: { ref: string; title: string; url: string; count: number; names: string[] }[];
}
const cnt = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export function summaryEmail(c: Common, d: SummaryData): Email {
  const parts = [
    d.decisions.length ? cnt(d.decisions.length, "decision") + " waiting on you" : "",
    d.answers.length ? cnt(d.answers.length, "answer") : "",
    d.mentions.length ? cnt(d.mentions.length, "mention") : "",
    d.comments.length ? cnt(d.comments.reduce((n, x) => n + x.count, 0), "comment") : "",
  ].filter(Boolean);
  const headline = parts.length ? `While you were away: ${list(parts)}` : "Nothing new while you were away";
  const dec = d.decisions.slice(0, 5), ans = d.answers.slice(0, 5), men = d.mentions.slice(0, 3), com = d.comments.slice(0, 5);
  return send("summary", c, {
    since: d.since, url: d.url, headline, subject: headline,
    preview: short(oneLine([dec[0]?.title, ans[0] && `${first(ans[0].answerer)} answered ${ans[0].title}`, men[0] && `${men[0].actor}: ${men[0].text}`].filter(Boolean).join(" · ") || headline), 120),
    buttonLabel: d.decisions.length ? "Open Decisions" : "Open in Kumiban",
    hasDecisions: dec.length > 0, decisionsLabel: d.decisions.length === 1 ? "1 decision is waiting on you" : `${d.decisions.length} decisions are waiting on you`,
    decisions: dec.map((x, i) => ({ n: i + 1, url: x.url, title: x.title, asker: x.asker, board: x.board, waiting: x.waiting, last: i === dec.length - 1 })), moreDecisions: d.decisions.length - dec.length,
    hasAnswers: ans.length > 0, answersLabel: d.answers.length === 1 ? "1 answer to your questions" : `${d.answers.length} answers to your questions`,
    answers: ans.map((x) => ({ answerer: first(x.answerer), title: short(oneLine(x.title), 120), option: x.option ? short(oneLine(x.option), 80) : "", url: x.url })), moreAnswers: d.answers.length - ans.length,
    hasMentions: men.length > 0, mentionsLabel: d.mentions.length === 1 ? "1 mention or reply" : `${d.mentions.length} mentions and replies`,
    mentions: men.map((x) => ({ actor: x.actor, initials: x.initials, time: x.time, text: short(x.text, 600) })), moreMentions: d.mentions.length - men.length,
    hasComments: com.length > 0, commentsLabel: `New comments on ${cnt(d.comments.length, "card")} you own`,
    comments: com.map((x) => ({ ref: x.ref, title: short(oneLine(x.title), 80), url: x.url, count: cnt(x.count, "comment"), names: x.names.length > 3 ? `${x.names.slice(0, 3).join(", ")} and ${x.names.length - 3} more` : list(x.names) })), moreComments: d.comments.length - com.length,
  });
}
