// SPDX-License-Identifier: FSL-1.1-MIT
// The account, workspace, agent, notification and billing emails. The copy lives in design/emails/<name>.html (README
// there: trigger, slots, flags); each function here only works out the values and flags and renders that file.
// Billing emails are here so the set is complete; nothing sends them while billing is off (BILLING_ENABLED).
import type { Email } from "./index.ts";
import { day, dayTime, first, list, plural, render, templateKeys } from "./render.ts";

// a notification email carries one-click unsubscribe headers for its type
// notification emails that have a minimal version (SPEC §11d item 27): no titles, quotes or answers, only who, ids and a link
export const MINIMAL_EMAILS = new Set(["decision-waiting", "decision-answered", "mention", "mentions-grouped", "comment", "comments-grouped", "chat-reply", "chat-replies-grouped", "reminder-hourly", "board-proposed", "unpicked", "card-assigned", "card-moved", "card-due", "agent-limit"]);
export function mail(name: string, app: string, to: string, values: Record<string, unknown>, unsubscribeUrl?: string): Email {
  // "Minimal email content": the sender works it out from the workspace and the person (src/server/notify/deliver.ts minimalIn)
  const v = MINIMAL_EMAILS.has(name) ? { minimal: false, ...values } : values;
  const r = render(name, app, unsubscribeUrl ? { ...v, unsubscribeUrl } : v);
  return { to, ...r, ...(unsubscribeUrl ? { headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}) };
}
// "an admin", "a member"; the role is one of our own words, never user text
export const article = (r: string) => (r === "admin" ? "an" : r === "owner" ? "the" : "a");
const quote = (x: { actor: string; initials: string; time: string; text: string }) => ({ actor: x.actor, initials: x.initials, time: x.time, text: x.text.slice(0, 1500) });
const excerpt = (s: string) => s.replace(/\s+/g, " ").slice(0, 120);

/* ---------- Account (always sent) ---------- */
export const welcomeEmail = (app: string, to: string, name: string): Email => mail("welcome", app, to, { firstName: first(name) });
export const passwordChangedEmail = (app: string, to: string, at: Date): Email => mail("password-changed", app, to, { email: to, when: dayTime(at) });
export const emailChangeConfirmEmail = (app: string, to: string, token: string, v: { name: string; from: string }): Email =>
  mail("email-change-confirm", app, to, { name: v.name, from: v.from, email: to, token: encodeURIComponent(token) });
export const emailChangedEmail = (app: string, to: string, now: string): Email => mail("email-changed", app, to, { newEmail: now });
export const accountDeletedEmail = (app: string, to: string, v: { workspaces: string[]; agents: number; at: Date }): Email =>
  mail("account-deleted", app, to, { email: to, date: day(v.at), workspaces: v.workspaces.join(" and "), agents: v.agents ? plural(v.agents, "agent") : "" });

/* ---------- Workspace and people (always sent) ---------- */
export const guestInviteEmail = (app: string, to: string, token: string, v: { inviter: string; workspace: string; board: string }): Email =>
  mail("guest-invite", app, to, { inviter: v.inviter, inviterFirst: first(v.inviter), workspace: v.workspace, board: v.board, token });
export const guestBoardAddedEmail = (app: string, to: string, v: { by: string; workspace: string; board: string; boardId: string; boards: string[] }): Email =>
  mail("guest-board-added", app, to, { by: v.by, workspace: v.workspace, board: v.board, boardId: v.boardId, boardCount: plural(v.boards.length, "board"), boards: v.boards.join(" and ") });
export const inviteAcceptedEmail = (app: string, to: string, v: { name: string; email: string; workspace: string; role: string }): Email =>
  mail("invite-accepted", app, to, { name: v.name, firstName: first(v.name), email: v.email, workspace: v.workspace, article: article(v.role), role: ["admin", "guest", "owner"].includes(v.role) ? v.role : "member", guest: v.role === "guest" });
export const inviteReminderEmail = (app: string, to: string, token: string, v: { inviter: string; workspace: string; sentAt: Date; expiresAt: Date; now: Date }): Email => {
  const left = Math.max(1, Math.ceil((v.expiresAt.getTime() - v.now.getTime()) / 86400e3)), ago = Math.max(1, Math.round((v.now.getTime() - v.sentAt.getTime()) / 86400e3));
  return mail("invite-reminder", app, to, { inviter: v.inviter, workspace: v.workspace, daysLeft: plural(left, "day"), daysAgo: plural(ago, "day"), expires: day(v.expiresAt), token });
};
// guest: agents = how many of their agents were removed (guests can't have agents, §3.1); handedOver = open decisions
// waiting on them that went to the workspace owner (what workspaces.ts does). billing: the server has billing on.
export const roleChangedEmail = (app: string, to: string, v: { by: string; workspace: string; role: "admin" | "member" | "guest"; from?: string; billing?: boolean; agents?: number; handedOver?: number }): Email => {
  const billing = !!v.billing;
  // role-changed-member: an admin moved down to member
  if (v.from === "admin" && v.role === "member") return mail("role-changed-member", app, to, { by: v.by, workspace: v.workspace, billing });
  const guest = v.role === "guest", agents = guest ? v.agents ?? 0 : 0, handed = guest ? v.handedOver ?? 0 : 0;
  return mail("role-changed", app, to, {
    by: v.by, workspace: v.workspace, role: v.role, article: article(v.role), guest, admin: v.role === "admin", billing,
    guestLines: agents > 0 || handed > 0, oneAgent: agents === 1, agents: agents > 1 ? plural(agents, "agent") : "",
    oneQuestion: handed === 1, questions: handed > 1 ? plural(handed, "open question") : "",
  });
};
export const ownershipTransferredEmail = (app: string, to: string, v: { by: string; workspace: string; youAreOwner: boolean; newOwner: string; at?: Date; billing?: boolean }): Email => v.youAreOwner
  ? mail("ownership-transferred", app, to, { by: v.by, byFirst: first(v.by), workspace: v.workspace })
  : mail("ownership-transferred-previous", app, to, { newOwner: v.newOwner, newOwnerFirst: first(v.newOwner), workspace: v.workspace, date: day(v.at ?? new Date()), billing: !!v.billing });
export const removedFromWorkspaceEmail = (app: string, to: string, v: { by: string; workspace: string; at: Date }): Email =>
  mail("removed-from-workspace", app, to, { by: v.by, workspace: v.workspace, date: day(v.at) });
export const workspaceDeletedEmail = (app: string, to: string, v: { by: string; workspace: string; at: Date; ownerCopy?: string | null }): Email =>
  mail("workspace-deleted", app, to, { by: v.by, workspace: v.workspace, date: day(v.at), ownerCopy: v.ownerCopy ?? "" });
export const importFinishedEmail = (app: string, to: string, v: { ok: boolean; boards: string[]; total: number; counts: Record<string, number>; skipped: string[]; workspace: string; notImported?: string[]; importId?: string; firstBoard?: { id: string; name: string; cards: number } | null }): Email => {
  const n = v.boards.length, cards = v.counts.cards ?? 0;
  // import-stopped: finished boards stay, the rest was rolled back
  if (!v.ok) {
    const fb = v.firstBoard, not = v.notImported ?? [];
    return mail("import-stopped", app, to, {
      done: n, total: plural(v.total, "board"), oneDone: n === 1, doneList: list(v.boards), boardNames: v.boards.join(", "),
      notImported: list(not), notImportedNames: not.join(", "), retry: v.importId ? encodeURIComponent(v.importId) : "",
      first: !!fb, ...(fb ? { firstName: fb.name, firstId: fb.id, firstCards: plural(fb.cards, "card"), moreBoards: n > 1 ? n - 1 : 0 } : {}),
    });
  }
  return mail("import-finished", app, to, {
    boardCount: plural(n, "board"), cardCount: plural(cards, "card"), boardNames: v.boards.join(", "), oneBoard: n === 1,
    boards: n, cards, comments: v.counts.comments ?? 0, invites: v.counts.invites ?? 0, skipped: v.skipped.join("; "),
  });
};

/* ---------- Agents (always sent, to the agent's owner) ---------- */
export const agentConnectedEmail = (app: string, to: string, v: { agent: string; workspace: string; boards: number; allBoards: boolean; at: Date; can: string[]; tokenRevoked?: boolean }): Email =>
  mail("agent-connected", app, to, { agent: v.agent, workspace: v.workspace, boards: v.boards, boardCount: plural(v.boards, "board"), allBoards: v.allBoards, when: dayTime(v.at), can: list(v.can),
    // §11d item 24: the old token was revoked on reconnect. design/emails/agent-connected.html has no {{#tokenRevoked}}
    // line yet, so the flag is passed only once the template uses it (every value passed must be used)
    ...(templateKeys("agent-connected").has("tokenRevoked") ? { tokenRevoked: !!v.tokenRevoked } : {}) });
// why: the agent itself was removed (default), or its access ended because you left, were removed or became a guest
export type AgentGoneWhy = "agent" | "left" | "removed" | "guest";
export const agentRemovedEmail = (app: string, to: string, v: { agent: string; workspace: string; by: string; why?: AgentGoneWhy }): Email => {
  const why = v.why ?? "agent";
  return mail("agent-removed", app, to, { agent: v.agent, workspace: v.workspace, by: v.by, removedAgent: why === "agent", left: why === "left", removedYou: why === "removed", madeGuest: why === "guest" });
};
// someone removed your agent and undid it inside the undo window: the token or sign-in it had stays revoked
export const agentRestoredEmail = (app: string, to: string, v: { agent: string; workspace: string; by: string; auth: "token" | "oauth" }): Email =>
  mail("agent-restored", app, to, { agent: v.agent, workspace: v.workspace, by: v.by, token: v.auth === "token" });

// a workspace webhook or an agent's callback URL failed for 3 days and Kumiban turned it off (SPEC §11h item 6):
// to whoever set it up. agent: the agent's name for a callback URL; leave it out for a workspace webhook.
export const endpointTurnedOffEmail = (app: string, to: string, v: { url: string; workspace: string; lastAt: string; reason: string; settingsUrl: string; agent?: string }): Email => {
  const endpointHost = (() => { try { return new URL(v.url).host; } catch { return v.url; } })();
  return mail("endpoint-turned-off", app, to, { callback: !!v.agent, agent: v.agent ?? "", workspace: v.workspace, url: v.url, endpointHost, lastAt: v.lastAt, reason: v.reason, settingsUrl: v.settingsUrl });
};

/* ---------- Notifications (follow settings, with unsubscribe) ---------- */
export interface CommentItem { actor: string; initials: string; time: string; text: string; url: string }
export function commentEmail(app: string, to: string, v: { workspace: string; unsubscribeUrl: string; minimal?: boolean; ref: string; title: string; board: string; kind: "card" | "decision"; itemUrl: string; items: CommentItem[] }): Email {
  const it = v.items[0] as CommentItem, n = v.items.length, last = v.items[n - 1] as CommentItem;
  return mail("comment", app, to, {
    workspace: v.workspace, minimal: !!v.minimal, one: n === 1, actorFirst: first(it.actor), count: n, ref: v.ref, kind: v.kind, excerpt: excerpt(it.text),
    place: [v.ref, v.title, v.board].filter(Boolean).join(" · "), items: v.items.map(quote), replyUrl: last.url, itemUrl: v.itemUrl,
  }, v.unsubscribeUrl);
}
// comments-grouped: new comments on several cards or decisions you own, grouped under each item (3 quotes per item)
// 1.6.3: groups arrive newest first; the body shows the newest 5, then "And N more cards" with a link to the
// workspace (moreUrl); with more than 3 items the subject counts them ("139 new comments on 30 cards") instead of
// listing every id
export const COMMENT_GROUPS_SHOWN = 5;
const itemCount = (gs: CommentGroup[], more = "") => {
  const c = gs.filter((g) => g.kind === "card").length, d = gs.length - c;
  return list([c ? plural(c, `${more}card`) : "", d ? plural(d, `${more}decision`) : ""].filter(Boolean));
};
export interface CommentGroup { ref: string; title: string; kind: "card" | "decision"; url: string; items: CommentItem[] }
export function commentsGroupedEmail(app: string, to: string, v: { workspace: string; unsubscribeUrl: string; minimal?: boolean; groups: CommentGroup[]; moreUrl?: string }): Email {
  const n = v.groups.reduce((s, g) => s + g.items.length, 0);
  const refs = v.groups.length > 3 ? itemCount(v.groups) : list(v.groups.map((g) => (g.kind === "card" ? g.ref : `“${g.title.slice(0, 40)}”`)));
  const names = [...new Set(v.groups.flatMap((g) => g.items.map((x) => x.actor)))];
  const shown = v.groups.slice(0, COMMENT_GROUPS_SHOWN), hidden = v.groups.slice(COMMENT_GROUPS_SHOWN);
  return mail("comments-grouped", app, to, {
    workspace: v.workspace, minimal: !!v.minimal, count: n, refs, names: names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : list(names),
    groups: shown.map((g, i) => ({
      card: g.kind === "card", ref: g.ref, title: g.title, url: g.url, shown: g.items.slice(0, 3).map(quote),
      more: g.items.length > 3 ? plural(g.items.length - 3, "more comment") : "", primary: i === 0, secondary: i > 0 && i < 3,
    })),
    moreCards: hidden.length ? itemCount(hidden, "more ") : "", moreUrl: v.moreUrl ?? `${app}/app`,
  }, v.unsubscribeUrl);
}
// chat-replies-grouped: agents replied more than once while you were away; one block per agent with its latest reply
export interface ChatGroup { agent: string; initials: string; count: number; time: string; text: string }
export function chatRepliesGroupedEmail(app: string, to: string, v: { workspace: string; unsubscribeUrl: string; minimal?: boolean; url: string; agents: ChatGroup[] }): Email {
  return mail("chat-replies-grouped", app, to, {
    workspace: v.workspace, minimal: !!v.minimal, one: v.agents.length === 1, agent: v.agents[0]?.agent ?? "", count: v.agents.length, url: v.url,
    names: list(v.agents.map((a) => (a.count > 1 ? `${a.agent} (${plural(a.count, "message")})` : a.agent))),
    agents: v.agents.map((a) => ({ agent: a.agent, initials: a.initials, time: a.time, text: a.text.slice(0, 1500), messages: a.count > 1 ? plural(a.count, "message") : "" })),
  }, v.unsubscribeUrl);
}
export function chatReplyEmail(app: string, to: string, v: { workspace: string; unsubscribeUrl: string; minimal?: boolean; agent: string; initials: string; time: string; text: string; from: string | null; url: string; more: number }): Email {
  return mail("chat-reply", app, to, {
    workspace: v.workspace, minimal: !!v.minimal, agent: v.agent, initials: v.initials, time: v.time, text: v.text.slice(0, 1500), excerpt: excerpt(v.text),
    more: v.more ? plural(v.more, "more message") : "", from: v.from ?? "", url: v.url,
  }, v.unsubscribeUrl);
}

/* ---------- Billing (renderer only while billing is off) ---------- */
export interface Bill { workspace: string; card: string; amount: string; date: Date; people: number; price: string; period: "monthly" | "yearly" }
export const proStartedEmail = (app: string, to: string, b: Bill & { next: Date; name: string }) =>
  mail("pro-started", app, to, { workspace: b.workspace, firstName: first(b.name), period: b.period, people: b.people, price: b.price, card: b.card, next: day(b.next), amount: b.amount });
export const receiptEmail = (app: string, to: string, b: Bill & { number: string; lines: [string, string][] }) =>
  mail("receipt", app, to, { workspace: b.workspace, number: b.number, date: day(b.date), lines: b.lines.map(([label, value]) => ({ label, value })), card: b.card, amount: b.amount });
export const renewalUpcomingEmail = (app: string, to: string, b: Bill) =>
  mail("renewal-upcoming", app, to, { workspace: b.workspace, date: day(b.date), amount: b.amount, card: b.card, people: b.people, price: b.price });
export const switchedYearlyEmail = (app: string, to: string, b: Bill & { credit: string; renews: Date; full: string }) =>
  mail("switched-yearly", app, to, { workspace: b.workspace, amount: b.amount, renews: day(b.renews), people: b.people, price: b.price, full: b.full, credit: b.credit, card: b.card });
export const switchMonthlyScheduledEmail = (app: string, to: string, b: Bill) =>
  mail("switch-monthly-scheduled", app, to, { workspace: b.workspace, date: day(b.date), people: b.people, price: b.price, amount: b.amount });
export const proCanceledEmail = (app: string, to: string, b: { workspace: string; by: string; ends: Date; keep: string[]; readOnly: number }) =>
  mail("pro-canceled", app, to, { workspace: b.workspace, by: b.by, ends: day(b.ends), keep: b.keep.join(", "), readOnly: b.readOnly });
export const downgradedFreeEmail = (app: string, to: string, b: { workspace: string; ended: Date; editable: string[]; readOnly: string[]; unpaid: boolean }) =>
  mail("downgraded-free", app, to, {
    workspace: b.workspace, ended: day(b.ended), unpaid: b.unpaid, editable: b.editable.join(", "), readOnly: b.readOnly.join(", "),
    readOnlyCount: plural(b.readOnly.length, "board"), oneReadOnly: b.readOnly.length === 1,
  });
export const paymentFailedEmail = (app: string, to: string, b: Bill & { reason: string; by: Date }) =>
  mail("payment-failed", app, to, { workspace: b.workspace, by: day(b.by), card: b.card, amount: b.amount, reason: b.reason });
export const paymentFinalNoticeEmail = (app: string, to: string, b: { workspace: string; amount: string; by: Date; readOnly: number }) =>
  mail("payment-final-notice", app, to, { workspace: b.workspace, amount: b.amount, by: day(b.by), readOnly: plural(b.readOnly, "board") });
export const cardExpiringEmail = (app: string, to: string, b: { workspace: string; card: string; month: string; next: Date }) =>
  mail("card-expiring", app, to, { workspace: b.workspace, card: b.card, month: b.month, next: day(b.next) });
export const cardLimitEmail = (app: string, to: string, b: { workspace: string }) => mail("card-limit", app, to, { workspace: b.workspace });

/* ---------- Workspace export ---------- */
export const exportReadyEmail = (app: string, to: string, v: { workspace: string; url: string; expiresAt: Date; boards: number }): Email =>
  mail("export-ready", app, to, { workspace: v.workspace, expires: day(v.expiresAt), boards: plural(v.boards, "board"), url: v.url });
export const exportFailedEmail = (app: string, to: string, v: { workspace: string }): Email => mail("export-failed", app, to, { workspace: v.workspace });
