// SPDX-License-Identifier: FSL-1.1-MIT
// The notification table (1.10.1): what each golden case writes, in one place. test/notification-golden.test.ts
// checks every row against what the code delivers; scripts/notification-docs.ts writes the same rows into SPEC.md
// ("Notification engine", between the markers), and test/notification-spec.test.ts fails when SPEC.md is out of date.
// The world: Ana owns the workspace and the card, and is asked every decision; Marek is a member on the card; agent One
// (Ana's) asks the decisions, its session S1 holds the card and it has a callback URL; agent Two (Ana's) sees the board,
// with no session; one workspace webhook takes every event offered; 1.12.0: one workspace-wide Slack channel takes every
// event a channel can take.

// event: the engine event(s) the change publishes (src/server/events.ts EventIn); "activity" is a history row's own route
// slack (1.12.0): posts queued for the workspace's Slack channels
export interface Row { event: string; people: string[]; agents: string[]; webhooks: string[]; slack: string[]; live: string[] }

// what each case writes (1.9.0 pinned these; 1.10.0 changed the six marked 1.10.0; 1.10.1,
// added workspace webhooks to the seven marked 1.10.1; a change here is a change in who hears what)
export const GOLDEN: Record<string, Row> = {
  "ask_person on a card": {
    event: "decision.asked",
    people: ["ask Ana: Claude Code · Ana is waiting on you: Ship the refund?", "decision_on_card Marek: Claude Code · Ana asked a decision on PAY-1"],
    agents: [],
    webhooks: ["decision.created workspace"],
    slack: ["decision.created channel"],
    live: ["agents One", "board", "notify >Ana", "notify >Marek"],
  },
  "ask_person on a board, no card": {
    event: "decision.asked",
    people: ["ask Ana: Claude Code · Ana is waiting on you: Ship the refund?"],
    agents: [],
    webhooks: ["decision.created workspace"],
    slack: ["decision.created channel"],
    live: ["agents One", "board", "notify >Ana"],
  },
  "a person answers": {
    event: "decision.answered",
    people: [],
    agents: ["decision.answered One S1"],
    webhooks: ["decision.answered callback", "decision.answered workspace"],
    slack: ["decision.answered channel"],
    live: ["board", "board", "inbox One >none decision.answered S1"],
  },
  "a person comments on a decision, @mentioning agent Two": {
    event: "decision.commented",
    people: ["comment Ana: Marek Nowak commented on “Ship the refund?”"],
    agents: ["decision.commented One S1", "mention Two agent-wide"],
    webhooks: ["decision.commented callback"],
    slack: ["decision.commented channel"], // 1.14.0: channel-only
    live: ["board", "inbox One >none decision.commented S1", "inbox Two >none mention agent-wide", "notify >Ana"],
  },
  "a person comments on a decision, @mentioning Ana and the asking agent": {
    event: "decision.commented",
    people: ["mention Ana: Marek Nowak mentioned you on “Ship the refund?”"],
    agents: ["decision.commented One S1"],
    webhooks: ["decision.commented callback"],
    slack: ["decision.commented channel"], // 1.14.0: channel-only
    live: ["board", "inbox One >none decision.commented S1", "notify >Ana"],
  },
  // 1.10.0: the person asked gets the comment, and the decision page's live hint fires
  "the asking agent comments on its decision, @mentioning Marek": {
    event: "decision.commented",
    people: ["comment Ana: Claude Code · Ana commented on “Ship the refund?”", "mention Marek: Claude Code · Ana mentioned you on “Ship the refund?”"],
    agents: [],
    webhooks: [],
    slack: ["decision.commented channel"], // 1.14.0: channel-only
    live: ["agents One", "decision", "notify >Ana", "notify >Marek"],
  },
  // 1.10.0: the asking agent's owner session hears decision.reassigned (inbox, push, callback)
  // 1.10.1: and the decision.reassigned workspace webhook
  "a person reassigns a decision": {
    event: "decision.reassigned",
    people: ["ask Marek: Ana Ruiz passed you a decision: Ship the refund?"],
    agents: ["decision.reassigned One S1"],
    webhooks: ["decision.reassigned callback", "decision.reassigned workspace"],
    slack: ["decision.reassigned channel"],
    live: ["board", "board", "inbox One >none decision.reassigned S1", "notify >Marek"],
  },
  "a person reopens a decision": {
    event: "decision.reopened",
    people: [],
    agents: ["decision.reopened One S1"],
    webhooks: ["decision.reopened callback"],
    slack: [],
    live: ["board", "board", "inbox One >none decision.reopened S1"],
  },
  "the agent reopens its decision": {
    event: "decision.reopened",
    people: ["ask Ana: Claude Code · Ana needs you again: Ship the refund?"],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["agents One", "board", "notify >Ana"],
  },
  "a person withdraws a decision": {
    event: "activity",
    people: [],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["board", "board"],
  },
  // 1.10.0: new case; the asking agent hears decision.withdrawn once nobody undid it
  // 1.10.1: and the decision.withdrawn workspace webhook
  "a person's withdraw passes its Undo window": {
    event: "decision.withdrawn",
    people: [],
    agents: ["decision.withdrawn One S1"],
    webhooks: ["decision.withdrawn callback", "decision.withdrawn workspace"],
    slack: ["decision.withdrawn channel"],
    live: ["inbox One >none decision.withdrawn S1"],
  },
  // 1.10.1: the decision.withdrawn workspace webhook (an agent's withdraw has no Undo window)
  "the agent withdraws its decision": {
    event: "decision.withdrawn",
    people: [],
    agents: [],
    webhooks: ["decision.withdrawn workspace"],
    slack: ["decision.withdrawn channel"],
    live: ["agents One", "board"],
  },
  "the agent closes its decision with a note": {
    event: "activity",
    people: [],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["agents One", "board"],
  },
  "a person archives a decision": {
    event: "activity",
    people: [],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["board", "board"],
  },
  "a person comments on a card, @mentioning Ana and both agents": {
    event: "comment.created",
    people: ["mention Ana: Marek Nowak mentioned you on “Refund flow”"],
    agents: ["card.changed One S1", "mention One S1", "mention Two agent-wide"],
    webhooks: ["comment.created workspace", "mention callback"],
    slack: ["comment.created channel"],
    live: ["board", "inbox One >none card.changed S1", "inbox One >none mention S1", "inbox Two >none mention agent-wide", "notify >Ana"],
  },
  "a person comments on a card, no mentions": {
    event: "comment.created",
    people: ["comment Ana: Marek Nowak commented on “Refund flow”"],
    agents: ["card.changed One S1"],
    webhooks: ["comment.created workspace"],
    slack: ["comment.created channel"],
    live: ["board", "inbox One >none card.changed S1", "notify >Ana"],
  },
  // 1.10.0: an agent's @mentions are parsed like a person's: Marek gets a mention instead of a comment, agent Two a mention
  "an agent comments on a card, @mentioning Marek and agent Two": {
    event: "comment.created",
    people: ["comment Ana: Claude Code · Ana commented on “Refund flow”", "mention Marek: Claude Code · Ana mentioned you on “Refund flow”"],
    agents: ["mention Two agent-wide"],
    webhooks: ["comment.created workspace"],
    slack: ["comment.created channel"],
    live: ["agents One", "board", "inbox Two >none mention agent-wide", "notify >Ana", "notify >Marek"],
  },
  // 1.10.0: new case; the other agent on the card hears an agent's comment, as it does a person's
  "an agent comments on a card agent Two is on": {
    event: "comment.created",
    people: ["comment Ana: Claude Code · Ana commented on “Refund flow”", "comment Marek: Claude Code · Ana commented on “Refund flow”"],
    agents: ["card.changed Two agent-wide"],
    webhooks: ["comment.created workspace"],
    slack: ["comment.created channel"],
    live: ["agents One", "board", "inbox Two >none card.changed agent-wide", "notify >Ana,Marek"],
  },
  // 1.10.1: the card.assigned workspace webhook
  "a person makes Marek the card's owner, with an open agent decision on it": {
    event: "card.assigned",
    people: ["ask Marek: Claude Code · Ana is waiting on you: Ship the refund?", "assign Marek: Ana Ruiz made you the owner of PAY-1"],
    agents: ["card.changed One S1"],
    webhooks: ["card.assigned workspace"],
    slack: ["card.assigned channel"],
    live: ["board", "inbox One >none card.changed S1", "notify >Marek"],
  },
  // 1.12.0: the people on the card hear it moved (bell; email and Slack per the "moves to another list" row)
  "a person moves a card": {
    event: "activity",
    people: ["card_moved Marek: Ana Ruiz moved PAY-1 to To do"],
    agents: ["card.changed One S1"],
    webhooks: ["card.moved workspace"],
    slack: ["card.moved channel"],
    live: ["board", "inbox One >none card.changed S1", "notify >Marek"],
  },
  "a person renames a card": {
    event: "activity",
    people: [],
    agents: ["card.changed One S1"],
    webhooks: [],
    slack: [],
    live: ["board", "inbox One >none card.changed S1"],
  },
  "a person adds Ana to a card": {
    event: "card.people_added",
    people: ["assign Ana: Marek Nowak added you to PAY-1"],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["board", "notify >Ana"],
  },
  // 1.10.1: the card.assigned workspace webhook
  "an agent creates a card owned by Marek": {
    event: "card.assigned, activity",
    people: ["assign Marek: Claude Code · Ana made you the owner of PAY-2"],
    agents: [],
    webhooks: ["card.assigned workspace", "card.created workspace"],
    slack: ["card.assigned channel", "card.created channel"],
    live: ["agents One", "board", "notify >Marek"],
  },
  // 1.10.1: the card.assigned workspace webhook
  // 1.12.0: Marek hears the move; Ana, whose agent moved it, doesn't
  "an agent makes Marek owner and moves the card": {
    event: "card.assigned, activity",
    people: ["ask Marek: Claude Code · Ana is waiting on you: Ship the refund?", "assign Marek: Claude Code · Ana made you the owner of PAY-1", "card_moved Marek: Claude Code · Ana moved PAY-1 to To do"],
    agents: [],
    webhooks: ["card.assigned workspace", "card.moved workspace"],
    slack: ["card.assigned channel", "card.moved channel"],
    live: ["agents One", "board", "notify >Marek"],
  },
  "an agent adds Ana to a card": {
    event: "card.people_added",
    people: ["assign Ana: Claude Code · Ana added you to PAY-1"],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["agents One", "board", "notify >Ana"],
  },
  "a person puts agent Two on the card": {
    event: "activity",
    people: [],
    agents: ["card.changed One S1", "card.changed Two agent-wide"],
    webhooks: [],
    slack: [],
    live: ["board", "inbox One >none card.changed S1", "inbox Two >none card.changed agent-wide"],
  },
  "a person takes agent One off the card": {
    event: "card.agent_removed",
    people: [],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["agents One", "board"],
  },
  "a person releases the card's hold": {
    event: "card.released",
    people: [],
    agents: ["card.changed One S1"],
    webhooks: [],
    slack: [],
    live: ["agents One", "board", "board", "inbox One >none card.changed S1"],
  },
  "a person chats to an agent": {
    event: "chat.message",
    people: [],
    // 1.21.3 (SPEC §6.3a "Which session gets it"): routed to the agent's open session, so only that one is woken
    agents: ["chat One S1"],
    webhooks: ["chat callback", "message.created workspace"],
    slack: [],
    live: ["dm One >Ana", "inbox One >none chat S1"],
  },
  "an agent replies in chat": {
    event: "chat.message",
    people: ["reply Ana: Claude Code · Ana replied to you: Halfway there"],
    agents: [],
    webhooks: ["message.created workspace"],
    slack: [],
    live: ["agents One", "dm One >Ana", "notify >Ana"],
  },
  "an agent proposes a board": {
    event: "proposal.created",
    people: ["ask Ana: Claude Code · Ana proposes a new board: Northwind API"],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["agents One", "dm One >Ana", "notify >Ana"],
  },
  "an agent proposes a memory entry": {
    event: "proposal.created",
    people: ["ask Ana: Claude Code · Ana proposes a memory entry: Retry windows are 24 hours"],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["agents One", "agents One", "dm One >Ana", "notify >Ana"],
  },
  // 1.10.0: the outcome is an agent event too (callback, replay), agent-wide
  "a person declines a board proposal": {
    event: "proposal.resolved",
    people: [],
    agents: ["proposal.resolved One agent-wide"],
    webhooks: ["proposal.resolved callback"],
    slack: [],
    live: ["decision One >none resolved", "dm One >Ana", "inbox One >none proposal.resolved agent-wide"],
  },
  // 1.10.0: the outcome is an agent event too (callback, replay), agent-wide
  "a person declines a memory proposal": {
    event: "proposal.resolved",
    people: [],
    agents: ["proposal.resolved One agent-wide"],
    webhooks: ["proposal.resolved callback"],
    slack: [],
    live: ["decision One >none resolved", "dm One >Ana", "inbox One >none proposal.resolved agent-wide"],
  },
  "a person adds a workspace memory entry": {
    event: "memory.updated",
    people: [],
    agents: ["memory_updated One agent-wide"],
    webhooks: ["memory_updated callback"],
    slack: [],
    live: ["agents", "inbox One >none memory_updated agent-wide"],
  },
  "a person adds a board memory entry": {
    event: "memory.updated",
    people: [],
    agents: ["memory_updated One S1"],
    webhooks: ["memory_updated callback"],
    slack: [],
    live: ["agents", "inbox One >none memory_updated S1"],
  },
  "the agent picks up an answer": {
    event: "pickup.decision",
    people: ["reply Ana: Picked up by Claude Code · Ana · Payments · northwind/payments · main: Ship the refund?"],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["agents One", "decision", "notify >Ana"],
  },
  "the agent picks up a chat message": {
    event: "pickup.chat",
    people: ["reply Ana: Picked up by Claude Code · Ana · northwind/payments · main: your message"],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["agents One", "dm One >Ana", "dm One >Ana", "notify >Ana"],
  },
  "nobody picks up an answer or a chat message in 15 minutes": {
    event: "unpicked.decision, unpicked.chat",
    people: ["unpicked Ana: No session of Claude Code · Ana has picked up your answer: Ship the refund?", "unpicked Marek: No session of Claude Code · Ana has picked up your message"],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["notify >Ana", "notify >Marek"],
  },
  // 1.10.0: the receiving agent (agent-wide until a session takes it) and the giving session hear decision.handed
  // 1.10.1: and the decision.handed workspace webhook
  "a person hands a decision to agent Two": {
    event: "decision.handed",
    people: [],
    agents: ["decision.handed One S1", "decision.handed Two agent-wide"],
    webhooks: ["decision.handed callback", "decision.handed workspace"],
    slack: ["decision.handed channel"],
    live: ["agents Two", "board", "board", "decision", "inbox One >none decision.handed S1", "inbox Two >none decision.handed agent-wide"],
  },
  // 1.10.1: on a private board everyone hears what they hear on a shared one, except the workspace webhook
  "on a private board: a person reassigns a decision": {
    event: "decision.reassigned",
    people: ["ask Marek: Ana Ruiz passed you a decision: Ship the refund?"],
    agents: ["decision.reassigned One S1"],
    webhooks: ["decision.reassigned callback"],
    slack: [],
    live: ["board", "board", "inbox One >none decision.reassigned S1", "notify >Marek"],
  },
  "on a private board: a person's withdraw passes its Undo window": {
    event: "decision.withdrawn",
    people: [],
    agents: ["decision.withdrawn One S1"],
    webhooks: ["decision.withdrawn callback"],
    slack: [],
    live: ["inbox One >none decision.withdrawn S1"],
  },
  "on a private board: a person hands a decision to agent Two": {
    event: "decision.handed",
    people: [],
    agents: ["decision.handed One S1", "decision.handed Two agent-wide"],
    webhooks: ["decision.handed callback"],
    slack: [],
    live: ["agents Two", "board", "board", "decision", "inbox One >none decision.handed S1", "inbox Two >none decision.handed agent-wide"],
  },
  "on a private board: a person makes Marek the card's owner": {
    event: "card.assigned",
    people: ["assign Marek: Ana Ruiz made you the owner of PAY-1"],
    agents: ["card.changed One S1"],
    webhooks: [],
    slack: [],
    live: ["board", "inbox One >none card.changed S1", "notify >Marek"],
  },
  // 1.12.0: new cases
  "an agent hits its spending limit": {
    event: "agent.limit",
    people: ["limit Ana: Claude Code · Ana hit its spending limit"],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["agents One", "agents One", "notify >Ana"],
  },
  "a card's due date is tomorrow": {
    event: "card.due",
    people: ["due Ana: PAY-1 is due tomorrow: Refund flow", "due Marek: PAY-1 is due tomorrow: Refund flow"],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["notify >Ana,Marek"],
  },
  "a card's due date passed": {
    event: "card.due",
    people: ["due Ana: PAY-1 is overdue: Refund flow", "due Marek: PAY-1 is overdue: Refund flow"],
    agents: [],
    webhooks: [],
    slack: [],
    live: ["notify >Ana,Marek"],
  },
};

/* ---------- the SPEC.md table ---------- */
export const SPEC_START = "<!-- notification-table:start (generated by npm run docs:notifications from test/notification-table.ts; do not edit) -->";
export const SPEC_END = "<!-- notification-table:end -->";
// the world's names as roles, and its sample text as placeholders, so SPEC stays generic
const ROLES: [RegExp, string][] = [[/\bS1\b/g, "session"], [/\bAna\b/g, "owner"], [/\bMarek\b/g, "member"], [/\bOne\b/g, "agent"], [/\bTwo\b/g, "agent 2"]];
const TEXT: [string, string][] = [
  ["Claude Code · Ana", "{agent}"], ["Codex Helper", "{agent 2}"], ["Ana Ruiz", "{person}"], ["Marek Nowak", "{person}"], [" · Payments · northwind/payments · main", " · {where}"],
  [" · northwind/payments · main", " · {where}"], ["Ship the refund?", "{question}"], ["Northwind API", "{board}"], ["Retry windows are 24 hours", "{entry}"],
  ["Halfway there", "{message}"], ["Refund flow", "{title}"], [" to To do", " to {list}"], ["PAY-1", "{card}"], ["PAY-2", "{card}"],
];
const CASE: [RegExp, string][] = [[/agent Two/g, "agent 2"], [/agent One/g, "the agent"], [/\bMarek\b/g, "a member"], [/\bAna\b/g, "the owner"]];
const sub = (s: string, xs: [RegExp, string][]) => xs.reduce((t, [re, to]) => t.replace(re, to), s);
const text = (s: string) => TEXT.reduce((t, [from, to]) => t.split(from).join(to), s);
const cell = (xs: string[]) => (xs.length ? xs.map((x) => x.replace(/\|/g, "\\|")).join("<br>") : "–");
// "ask Marek: Ana Ruiz passed you …" → "member: ask “{person} passed you …”"
const personCell = (x: string) => { const m = /^(\S+) (\S+): (.*)$/.exec(x); return m ? `${sub(m[2]!, ROLES)}: ${m[1]} “${text(m[3]!)}”` : x; };
const code = (x: string) => `\`${sub(x, ROLES)}\``;
export function renderSpecTable(rows: Record<string, Row> = GOLDEN): string {
  const out = [
    "| Change | Event | People (bell; email and Slack DMs follow it) | Agents (inbox, push, wake) | Webhooks | Slack channels | Live hints |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const [name, r] of Object.entries(rows)) {
    out.push(`| ${sub(name, CASE)} | ${r.event.split(", ").map((e) => `\`${e}\``).join(", ")} | ${cell(r.people.map(personCell))} | ${cell(r.agents.map(code))} | ${cell(r.webhooks.map(code))} | ${cell(r.slack.map(code))} | ${cell(r.live.map(code))} |`);
  }
  return out.join("\n");
}
// SPEC.md with the table between the markers replaced
export function withSpecTable(spec: string, table = renderSpecTable()): string {
  const a = spec.indexOf(SPEC_START), b = spec.indexOf(SPEC_END);
  if (a < 0 || b < a) throw new Error("SPEC.md has no notification table markers");
  return `${spec.slice(0, a + SPEC_START.length)}\n${table}\n${spec.slice(b)}`;
}
