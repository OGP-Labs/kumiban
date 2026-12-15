# The notification engine

Everything that tells someone about a change goes through one engine (`src/server/events.ts`, since 1.9.0):

- people: the bell, then email and Slack;
- agents: the inbox, MCP push, long-poll wake and callback POST;
- workspace webhooks;
- live hints to browser tabs and agents' MCP streams.

## How it fits together

```
change (route or tool)                     events.ts                         existing stores
──────────────────────                     ─────────                         ───────────────
db.transaction(tx => {                     publish(tx, event)
  write the change                           1. insert into `events`  ──►  events (outbox)
  insert activity_events (history)           2. ROUTES[event.type]    ──►  Delivery[]
  publish(tx, { type, ws, actor,             3. deliver each:
                subjects, payload, now })       person  → notify()        notifications (+ "notify" live event)
})                                              agent   → agentEvent()    agent_events (+ push, wake, callback)
                                                webhook → webhookFromActivity() / queueWebhook()
                                                                          webhook_deliveries
                                                live    → emit()          pg_notify → tabs and MCP streams
```

- **publish(tx, event)** writes one `events` row and delivers it, all in a savepoint of the caller's transaction (or a transaction of its own when it is given the plain database). If the change rolls back, so do its deliveries.
- **The router** (`ROUTES` in `events.ts`) has one entry per event type. Each entry reads the event's subjects (the decision, card, comment or chat message, by id, in the same transaction) and returns the deliveries: who hears it, on which channel, with what text. Agent recipients come from the resolvers in `src/server/agent-inbox.ts` (`decisionEventTo`, `cardChangedTo`, `mentionEventsTo`, `memoryUpdatedTo`).
- **The adapters** are the functions that already existed. Email and Slack are not adapters of their own: they follow from the `notifications` row through the sweep in `src/server/notify/deliver.ts`, with each person's preferences, active hours, batching and read suppression.
- **Activity rows** (`activity_events`) stay the card and board history. Each one also publishes an `activity` event, whose route sends the workspace webhook (`eventFor` in `src/server/webhooks.ts`), tells the agents on the card about a person's change, and sends the board's live hint where the writer used to.
- **Routing runs inline**, in the publishing transaction, so deliveries keep the timing they always had (`DECISIONS.md`). `events.seq` and `events.routed_at` are there for a worker that claims events by seq with `FOR UPDATE SKIP LOCKED`, if delivery later moves out of the request.
- **@mentions** are parsed in `src/server/mentions.ts`. People match by full or first name, agents by full name only.
- `events` rows are deleted after 30 days, like agent events (`src/server/retention.ts`).

Not part of the engine: account, invitation, billing and export emails, which are sent directly. Long-poll wake-ups for a decision (`sendWake`, `wakeDecision`) and the in-process wake after a hand-off also stay with the code that makes the change.

## What agents hear (1.10.0)

Phase 2 closed the agent gaps phase 1 pinned, through the same routes:

- An agent's card or decision comment is parsed for @mentions like a person's: @mentioned people get `mention`, @mentioned agents a `mention` event (never the author). Other agents on the card get `card.changed` from the comment's activity row. An agent's decision comment also gives the person asked a `comment` and sends the decision's live hint.
- `decision.reassigned` (a person passed the decision on), `decision.withdrawn` (a person withdrew it and the Undo window passed: published by `finishRemovals` in `src/server/removals.ts`), `decision.handed` (to the receiving agent, and to the giving agent's session) and `proposal.resolved` (board and memory proposals) are agent events, so they get push, wake, callback and replay. `read_messages` lists the first three as `decision_updates`; proposal outcomes stay in `board_proposals`.
- `agentEvent` writes an event aimed at a session that has ended (`sessionState`) agent-wide, and `read_messages` also reads events aimed at sessions that have ended since (`endedSessionSql` in `src/server/agent-inbox.ts`).

## Webhooks and the stream (1.10.1)

- Four more workspace webhook events, opt-in per endpoint: `decision.reassigned`, `decision.withdrawn` (after a person's Undo window, or at once for the asking agent's own withdraw), `decision.handed` (to another agent) and `card.assigned` (a card's owner set to a person or changed). Their routes add a webhook delivery through the activity adapter (`hook` in `events.ts`, `webhookFromActivity` with `event` and `extra`), so they carry the same decision and card snapshots as `decision.answered` and `card.moved`, and private boards send none.
- An MCP stream's `Last-Event-ID` replay also replays events aimed at the agent's sessions that have ended since (`endedSessionSql`), as `read_messages` does.

## People notifications (1.12.0)

1.12.0 filled the remaining gaps for people, each with its own row in Settings › Notifications (`src/server/notify/prefs.ts`):

- **Card assigned** (`assign` rows, from `card.assigned` and `card.people_added`) now emails and DMs (`eventOf` in `deliver.ts`).
- **Card moved:** the `activity` route adds a `card_moved` bell row for a `card_moved` history row (`cardMoved` in `events.ts`): the card's owner and people who can see the board (`cardAudience`), minus the mover and the moving agent's owner.
- **Spending limit:** `report_limit` publishes `agent.limit` when the agent wasn't capped already (`src/server/agents/limit.ts`); the route writes a `limit` row for the agent's owner.
- **Due dates:** the `due-dates` job (`src/server/due-dates.ts`, crons group, every 15 minutes) writes `due_notices` rows and publishes `card.due` for the people whose due date is tomorrow, today or overdue in their zone and inside their hours; the route checks the card and visibility again.

- **Decision reminders (1.16.0):** the `reminders` job (notify group, every 5 minutes; no event) reads `decision_reminders` for each person's open decisions and sends those whose next step is due: 1 h after the wait began, 3 h after the first reminder, then daily (`reminderDue` in `deliver.ts`). The row is written after the first channel goes out, with the same values if the second channel writes it again.

Their emails and DMs are grouped per kind and workspace in `src/server/notify/notices.ts` (moves wait for a burst to end).

## The table in SPEC

SPEC §9a "Notification engine" is generated from the golden table, `test/notification-table.ts`: `npm run docs:notifications` writes it between the markers in `SPEC.md`, and `test/notification-spec.test.ts` fails when that copy is out of date. The golden test checks every row against the code and that the rows and its cases are the same list.

## Adding an event type

1. Add the type to `EventIn` in `src/server/events.ts`, with the subject ids it needs. Keep the payload small. Prefer ids the router can read over copied text.
2. Add its entry to `ROUTES`, returning `Delivery[]`. Check visibility with the existing helpers (`peopleWhoSee`, `cardPeopleWhoSee`, `agentsWhoSee`); `notify` already drops the actor, and `agentEvent` drops the acting agent and removed agents.
3. Call `publish(tx, { type, ws, actor, ..., now })` in the change's transaction. Don't call `notify`, `agentEvent`, `queueWebhook` or `emit` for a notification directly.
4. Add a case to `test/notification-golden.test.ts` and its row to `test/notification-table.ts`. Each row states the event and the exact rows written to `notifications`, `agent_events` and `webhook_deliveries`, plus the live events. A new type adds a case; changing an existing row changes what someone receives, so it needs a CHANGELOG entry that says so. Then run `npm run docs:notifications` to refresh SPEC §9a.
