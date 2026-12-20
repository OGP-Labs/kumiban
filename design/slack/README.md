# Slack messages (Kumiban Slack app)

Each person who connects Slack gets **DMs from the Kumiban app** (bot token, `chat.postMessage` to the user's DM channel). Payloads are Block Kit; `text` is the notification and screen-reader fallback.

- `%APP_URL%` is replaced by the server; names, titles and counts are sample content (escape `&`, `<`, `>` in user text).
- **Compact (1.14.1):** no "Open …" link buttons. The title or headline is the link; each address is linked once per item; an item's meta line is the last line of its section instead of a separate context block (Slack spaces blocks apart, never the lines of one text). The buttons left do something: **option buttons** on decisions (1.12.0, see "Answering from Slack" below), **Reply**, **Hand to another agent** and **Review in Kumiban** (board proposal).
- Batching: decisions arriving within 2 minutes are sent as one numbered message (`question-several`). Answers and mentions are sent one by one.
- Only notifications the person turned on for Slack in Settings › Notifications are sent (Notifications moved out of Account in 1.13.0). Disconnecting Slack revokes the token and stops all DMs.
- Scopes: `chat:write`, `im:write`, `users:read`, `users:read.email` (to match the Slack user to the Kumiban account), and since 1.12.0 `im:history` (to read the DMs people send the app).

| File | Message | When |
|---|---|---|
| `question-one.json` | A new question for you | Sent right away when a decision is asked of you (Slack column on for "Decisions for me"). One button per option under the options; "Something else" is answered in Kumiban through the title link (1.14.1: the "Open in Kumiban" and "Open card" buttons are gone). A decision without options has no button (1.15.5: "Answer" is gone); the title link is the way to answer. |
| `question-several.json` | New questions, several at once | When 2 or more decisions for you arrive within 2 minutes, one numbered message instead of many. Since 1.12.0 each question is its own section followed by its option buttons. |
| `answer.json` | An answer to your question | When a decision you asked yourself is answered. Answers to your agents’ questions don’t DM you (1.15.7): they show in the bell and in a channel that follows answers. |
| `mention.json` | A reply or mention | An @mention in a comment, or a reply to your comment. |
| `reminder.json` | Decision reminder | When a decision has waited on you 1 hour, again at 4 hours, then once a day while it stays open (1.16.0), inside your active hours; reminders due at the same time go out as one message. Since 1.12.0 each decision is its own section followed by its option buttons. |
| `comment.json` | A new comment on your card or decision | Someone (person or agent) comments on a card or decision you own, and "New comments on cards and decisions I own" is on for Slack. Several within 5 min on the same item become one message. |
| `chat-reply.json` | An agent replied in chat | An agent replies to your chat message while you are not active in Kumiban (no open tab for 10 min), and "An agent replies to me in chat" is on for Slack. One message per conversation per 10 min. |
| `chat-session-switch.json` | Chat reply from another session | Same as chat-reply, when a different session of the agent replies than last time. The context line names the new session first. |
| `takeover.json` | A question was picked up by another session | Only to the person the question is for, and only if the decision is still open: another session of the asking agent picked it up. Sent at most once per decision. |
| `agent-limit.json` | Your agent hit its spending limit | To the agent's owner, once per limit period, when the agent reports that the limit where it runs stopped it (`report_limit`), and "My agent hits its spending limit" is on for Slack (on by default). Several agents in one sweep keep the 1.12.0 list layout (`noticePost`) with this text under the headline, which links Agents (1.14.1: no "Open Manage agent" / "Open Agents" button). Minimal content: the headline and the note's link. |
| `test.json` | Test message | Settings › Notifications › "Send a test DM", and once right after connecting Slack. |

## Minimal content

When **Minimal notifications** is on for the workspace or the person, Slack DMs use the versions in
`minimal.json` instead: who did what, card ids, counts and, in the same section, the line "<workspace> keeps
notifications short. Details are in <Kumiban>." where "Kumiban" is the link (1.14.1; it was a link button) No titles, card or board names, quotes, answers, options or repository
names. `takeover` and `chat-session-switch` aren't sent in minimal mode (their point is naming the repository); `test`
is unchanged.

## Board proposal

`board-proposal.json`: your own agent proposes a new board. Sent only to the agent's owner, under
the same setting as "Decisions for me". It links to the proposal in the chat with that agent; Slack has no Create
button, because creating a board is done in Kumiban (Edit first needs the form). The minimal version is in
`minimal.json`.

## Unpicked alert

`unpicked.json`: 15 minutes after your answer or chat message, no session of the agent has read it. Sent once per decision and once per conversation, under the same setting as the email (Answers, or Chat
replies). **Hand to another agent** opens the decision or chat in Kumiban with the hand-off dialog; Slack has no
hand-off of its own. The minimal version is in `minimal.json`.

## Answering from Slack (1.12.0)

`question-one`, `question-several` and `reminder` carry one button per option (`"<key> · <label>"`, cut to Slack's 75
characters; a decision has at most 8 options, under Slack's 25 per block). The buttons sit in an `actions` block whose
`block_id` is `kumiban_answer:<decision id>`; each button's `value` is `<decision id>:<key>`. Ids appear only in these
values, never in a link. "Something else" needs a note, so it is answered in Kumiban through the title link. Minimal
content messages (`minimal.json`) have no option buttons.

A click goes to `POST /api/slack/interactivity`. Kumiban answers as the person linked to that Slack user, with the same
rules as the app (they can see the board, the decision is open and waiting on them), then replaces that decision's
button block, and only that block, with a context line:

- answered: `✓ Chosen: *A · Exponential, cap 8 over 24h* · Answered by <person>`
- withdrawn, expired or archived: `This decision isn't open any more.`

Anything else (not connected, not allowed, too many clicks) is an ephemeral message only the clicker sees; the
message stays as it was. Copy: "Connect Slack in Kumiban first, then ask me again: <Notification settings>", the app's
own error message (for example "Only the person it's waiting on can answer it. Reassign it to yourself first."), and
"Too many tries. Wait a moment and try again."

## Asking Kumiban in the DM (1.12.0)

People can write to the app in its Messages tab. Replies are plain mrkdwn sections with links into Kumiban, at most 10
items and then "…and N more in Kumiban". Words it knows: `decisions` (also "waiting", "what's waiting on me"),
`my cards`, `mentions`, `unread`; anything else gets the help reply. See `docs/slack.md`.
