# Emails

Every email Kumiban sends is rendered from the files in this folder; there is no other copy of the wording. Each email is
`_layout.html` with one body file put in its `{{{body}}}` slot. The plain-text part is generated from the same files.
`src/server/email/render.ts` does the rendering; `src/server/email/{index,account,notifications}.ts` hold one small
function per email that works out the values and flags below and nothing else.

## Files

- `_layout.html`: the one base. Header with logo, the card, the footer (the reason line, then Notification settings and
  Unsubscribe for notifications), dark-mode CSS. Its front matter maps the plain tags that body files use to email markup
  with inline styles (see "Body markup"). `_layout.txt` is the plain-text frame: body, footer line, `Kumiban · <APP_URL>`.
- `_parts/*.html`: pieces used by more than one email, each with an optional `.txt` for its plain text:
  `button` and `button-secondary` (args `label`, `url`), `quote` (a comment, mention or chat message: `initials`, `who`,
  `time`, `text`), `options` (a decision's options from the list `options`), `answer` (a decision's answer: `option`,
  `note`), `decision-list` (numbered decisions from the list `decisions`), `badge` (the amber "Decision waiting on you"
  label), `workspace-badge` (the workspace initial above an invite).
- `<email>.html`: front matter, then the body only.
- `<email>.txt`: optional; only where the generated plain text would read badly. None is needed today: the parts carry
  their own `.txt` where a plain-text form differs (buttons, quotes, options, the reminder list).
- `assets/logo-48.png`: the only image, served at `<APP_URL>/email/logo-48.png`.

## Front matter

```
---
subject: "{{inviter}} invited you to {{workspace}} on Kumiban"
preheader: "Join the team and its agents on Kumiban."
footer: notify                   # plain (default) | security | billing | notify
notify_for: "mentions and replies"   # notify: "…email notifications on for <this> in <workspace>"
footer_lead: "…"                 # notify: a sentence before the reason (reminder-hourly)
---
```

Subject and preheader may use slots and sections; the subject is plain text (not escaped) and at most 200 characters.

## Slots

Mustache-style and logic-less. The code works out every value and flag (billing, guest, articles, plurals, counts).

- `{{name}}` a value, always escaped. `{{{name}}}` unescaped: only the layout's `{{{body}}}`, which is our own markup.
- `{{#flag}}…{{/flag}}` shows a block when the value is true, a non-empty text or a number above zero; `{{^flag}}…{{/flag}}`
  when it isn't. When the value is a list, the block repeats once per item and the item's fields become slots.
- `{{> part key="text {{slot}}" key2=slot}}` includes `_parts/part.html`. Quoted arguments may hold slots and sections.
- `{{! a comment }}`. A section or comment tag alone on its line takes the line with it (matters in `.txt` files).
- Every email gets `app` (APP_URL) and `host` too. Notification emails get `unsubscribeUrl` and `workspace`.

## Decision numbers

`decision-waiting` and `decision-answered` take an optional `dnum` slot ("D-12", SPEC §11e item 13). It shows at the
start of the meta line, in the full and the minimal version, and is empty for decisions created before numbering.

## Minimal email content

The notification emails (`unpicked`, `board-proposed`, `decision-waiting`, `decision-answered`, `mention`, `mentions-grouped`, `comment`,
`comments-grouped`, `chat-reply`, `chat-replies-grouped`, `reminder-hourly`, the 1.12.0 `card-assigned`, `card-moved`,
`card-due`, `agent-limit`, and the §11i design's `summary`) have a `{{#minimal}}` version, shown when
the workspace or the person turned on **Minimal email content** (SPEC §11d item 27). It names who did what, card ids
(`PAY-12`), counts, the workspace and a link, and nothing else: no decision titles, card or board names, quotes,
comments, answers, options or repository names, in the subject and preheader too. It ends with the line
“<workspace> keeps email notifications short, so the details are only in Kumiban.” The code passes `minimal` (false
unless set); `test/email-templates.test.ts` checks the minimal samples carry no content.

## Body markup

Body files use plain tags; `_layout.html`'s front matter turns them into the styled markup the designs use:
`h1`, `p`, `p class="meta"` (14 px), `p class="kicker"` (small grey line above a heading), `p class="more"`,
`p class="aside"`, `p class="small"` (small print with a gap above), `p class="fine"` (small print right after a button),
`b`, `a href`, `ul`/`li` (bullet list), `dl`/`dt`/`dd` (the grey box of figures, one row per `dt`/`dd`). A tag that
already has a `style` attribute is left alone. Line breaks between tags are removed, so a space between two inline
elements must be on one line. Body files hold no CSS.

## Plain text

Generated from the body: a heading or paragraph is a block, `<br>` a line break, list items `- item`, figure rows
`Label: value`, a part with a `.txt` uses that (`button` → `Label: URL`, consecutive buttons on consecutive lines). A
kicker sits directly above the next block. Then the footer from `_layout.txt`.

## Your own templates (self-hosted)

Set `EMAIL_TEMPLATES_DIR` to a folder. Any file in it with the same path as one here (`welcome.html`,
`_parts/button.html`, `_layout.html`, a new `welcome.txt`) replaces ours; every file it doesn't have falls back to this
folder. Keep the slot names: the code passes exactly the values listed below. Files are read once per process.

## Sending

- **From:** `Kumiban <notifications@kumiban.com>`; Reply-To none. Self-hosted: `EMAIL_FROM` env.
- **Colours** are the light and dark values from `design/tokens.css`. Light is inline; dark comes from `prefers-color-scheme` (Apple Mail, iOS, Outlook.com, Gmail apps that support it).
- **Buttons open the exact thing** (1.3.2: short addresses, never a uuid): decision → `/w/<ws>/decisions/D-12`, card or comment → `/w/<ws>/b/<PREFIX>/<slug>?card=PAY-12`, invite → `/invite/<token>`. Signed-out people go to sign-in and come back to that page.
- **Groups:** Account, Workspace and people, Agents and Billing are **always sent** (security and billing can't be turned off). **Notifications** follow each person's settings and carry an unsubscribe link plus `List-Unsubscribe` and `List-Unsubscribe-Post` headers. Billing emails go to the workspace owner, admins and the billing email. Stripe's own receipt emails are turned off; `receipt` replaces them. Nothing sends billing emails while `BILLING_ENABLED` is off.
- **Billing-only lines:** role-changed (admin), role-changed-member and ownership-transferred-previous show their billing lines only under `{{#billing}}`, which is on only with `BILLING_ENABLED`.

## Every email

Slots marked `#` are numbers. Flags are true/false; lists repeat a block per item (fields in brackets). Text slots that
are empty hide their `{{#…}}` block.

### Account

| File | Subject | When | Slots | Flags and lists |
|---|---|---|---|---|
| `verify-email` | Verify your email for Kumiban | Sign-up with email and password; "Resend" in the verify banner. Link works 24 h. | `email`, `token` |  |
| `welcome` | Welcome to Kumiban | After the email is verified, or the first Google sign-in. Once per account. Not sent to people who joined through an invite (they get nothing extra). | `firstName` |  |
| `reset-password` | Reset your Kumiban password | "Forgot password?" on sign-in. Link works 1 h, once. | `email`, `token` |  |
| `password-changed` | Your Kumiban password was changed | The password was changed (Settings › Account) or reset with a reset link. Other sessions are signed out. | `email`, `when` |  |
| `email-change-confirm` | Confirm your new email for Kumiban | Sent to the new address when someone changes their email in Settings › Account. The change only happens after clicking. Link works 24 h, once. | `name`, `from`, `email`, `token` |  |
| `email-changed` | Your Kumiban email was changed | Sent to the old address right after the new one is confirmed. | `newEmail` |  |
| `account-deleted` | Your Kumiban account was deleted | After "Delete account" in Settings › Account (confirmed in the app). Sent to the account’s address; the account is already gone. | `email`, `date`, `workspaces`, `agents` |  |

### Workspace and people

| File | Subject | When | Slots | Flags and lists |
|---|---|---|---|---|
| `invite` | {{inviter}} invited you to {{workspace}} on Kumiban | Owner or admin invites someone (Settings › Members, onboarding, board Share). Link works 7 days, once. | `inviter`, `workspace`, `initial`, `article`, `role`, `token` |  |
| `invite-reminder` | Reminder: {{inviter}} invited you to {{workspace}} | One reminder 3 days after an invite (member, admin or guest) if it hasn’t been accepted. Never more than one; not sent if the invite was cancelled. | `inviter`, `workspace`, `daysLeft`, `daysAgo`, `expires`, `token` |  |
| `guest-invite` | {{inviter}} shared {{board}} with you on Kumiban | Someone adds a new guest by email in a board’s Share dialog. Link works 7 days, once. Existing people get no email, only an in-app notification. | `inviter`, `inviterFirst`, `workspace`, `board`, `token` |  |
| `guest-board-added` | {{by}} shared {{board}} with you | An existing guest is given access to one more board (Share dialog). Guests rarely open the app, so they get an email; members only get an in-app notification. | `by`, `workspace`, `board`, `boardId`, `boardCount`, `boards` |  |
| `invite-accepted` | {{name}} joined {{workspace}} | The invited person joins. Goes to whoever sent the invite. Owners and admins on Pro also see the seat change in Billing, not here. | `name`, `firstName`, `email`, `workspace`, `article`, `role` | `guest` |
| `role-changed` | {{#guest}}You’re now a guest in {{workspace}}{{/guest}}{{^guest}}You’re now {{article}} {{role}} of {{workspace}}{{/guest}} | An owner or admin changes your role in Settings › Members (Member ⇄ Admin, or to Guest). Subject and copy follow the new role. When you become a guest, this one email also says your agents there were removed (no separate agent-removed email). | `by`, `workspace`, `role`, `article`, `agents`, `questions` | `guest`; `admin`; `billing`; `guestLines`; `oneAgent`; `oneQuestion` |
| `role-changed-member` | You’re now a member of {{workspace}} | An owner or admin moves you down from Admin to Member. | `by`, `workspace` | `billing` |
| `ownership-transferred` | You’re now the owner of {{workspace}} | The owner transfers ownership (Settings › Members). Goes to the new owner; the previous owner gets ownership-transferred-previous. | `by`, `byFirst`, `workspace` |  |
| `ownership-transferred-previous` | {{newOwner}} is now the owner of {{workspace}} | Sent to the person who gave away ownership, right after the transfer. | `newOwner`, `newOwnerFirst`, `workspace`, `date` | `billing` |
| `removed-from-workspace` | You were removed from {{workspace}} | An owner or admin removes you from a workspace. Not sent when you leave on your own. | `by`, `workspace`, `date` |  |
| `workspace-deleted` | {{workspace}} was deleted | The owner deletes a workspace. Goes to everyone who was in it (members, admins, guests). `ownerCopy` adds a line to one person’s copy (not used yet). | `by`, `workspace`, `date`, `ownerCopy` |  |
| `import-finished` | Your Trello import is done: {{boardCount}}, {{cardCount}} | A Trello import finishes after the person closed the import dialog (if they kept it open, no email). Also sent if it stops with an error. | `boardCount`, `cardCount`, `boardNames`, `boards`#, `cards`#, `comments`#, `invites`#, `skipped` | `oneBoard` |
| `import-stopped` | Your Trello import stopped: {{done}} of {{total}} imported | A Trello import stops or fails after the person closed the import dialog. Nothing is half-imported: finished boards stay, the rest is rolled back. | `done`#, `total`, `doneList`, `boardNames`, `notImported`, `notImportedNames`, `retry`, `firstName`, `firstId`, `firstCards`, `moreBoards`# | `oneDone`; `first` |
| `export-ready` | Your export of {{workspace}} is ready | A workspace export (Settings › Workspace) is ready. Goes to the person who asked for it; the download link works for them only, while signed in, until it expires. | `workspace`, `expires`, `boards`, `url` |  |
| `export-failed` | Your export of {{workspace}} didn’t finish | A workspace export failed. Goes to the person who asked for it. | `workspace` |  |

### Agents

| File | Subject | When | Slots | Flags and lists |
|---|---|---|---|---|
| `agent-connected` | {{agent}} was connected to {{workspace}} | An agent is connected to a workspace (sign-in approved, or a token’s first call). Goes to the agent’s owner. Security email. | `agent`, `workspace`, `boards`#, `boardCount`, `when`, `can` | `allBoards` |
| `agent-removed` | {{agent}} was disconnected from {{workspace}} | An owner or admin removes or disconnects your agent, or its access ends because you became a guest or left. Goes to the agent’s owner. | `agent`, `workspace`, `by` | `removedAgent`; `left`; `removedYou`; `madeGuest` |
| `agent-restored` | {{agent}} is back in {{workspace}}, paused | Someone removed your agent and undid it within the undo window. The agent comes back paused with its cards, comments and questions; its old token or sign-in stays revoked, so the email says how to reconnect (token: make a new one; sign-in: sign in again from the agent). Goes to the agent’s owner. | `agent`, `workspace`, `by` | `token` |

### Notifications

| File | Subject | When | Slots | Flags and lists |
|---|---|---|---|---|
| `decision-waiting` | {{asker}} is waiting on you: {{title}} | An agent or person asks you a decision (and your email setting for "Decisions for me" is on). Sent once per decision, not for each edit. | `workspace`, `title`, `asker`, `board`, `decisionUrl`, `cardRef`, `cardTitle`, `cardUrl`, `optionCount` | `minimal`; `paused`; `card`; `options` (key, label, pick) |
| `decision-answered` | {{answerer}} answered: {{title}} | A decision you asked (or that your agent asked) is answered. Goes to the asker, and to the agent’s owner when an agent asked. | `workspace`, `answerer`, `title`, `asker`, `agentName`, `board`, `decisionUrl`, `cardRef`, `cardUrl`, `option`, `note`, `summary` | `minimal`; `card`; `answered` |
| `mention` | {{actorFirst}} {{#reply}}replied to you{{/reply}}{{^reply}}mentioned you{{/reply}} on {{where}} | @mention in a comment, or a reply to your comment. Subject for replies: "Ana replied to your comment on PAY-142". Several within 5 min are grouped into one email. | `workspace`, `actorFirst`, `where`, `place`, `excerpt`, `actor`, `initials`, `time`, `text`, `url` | `minimal`; `reply` |
| `mentions-grouped` | {{count}} new mentions and replies | Two or more @mentions or replies within 5 minutes become one email. Newest first, up to 5 shown, then “and N more”. | `workspace`, `count`#, `names`, `more`#, `place` | `minimal`; `samePlace`; `items` (actor, initials, time, text) |
| `comment` | {{#one}}{{actorFirst}} commented on {{ref}}{{/one}}{{^one}}{{count}} new comments on {{ref}}{{/one}} | Someone comments on a card or decision you own (setting “New comments on cards and decisions I own”). Agents’ comments count. Several within 5 min on the same item are grouped. | `workspace`, `actorFirst`, `count`#, `ref`, `kind`, `excerpt`, `place`, `replyUrl`, `itemUrl` | `minimal`; `one`; `items` (actor, initials, time, text) |
| `comments-grouped` | {{count}} new comments on {{refs}} | Two or more new comments within 5 minutes on cards or decisions you own become one email, grouped by item, newest first. Up to 5 items shown (3 comments each), then “And N more cards” linking to the workspace. `refs` lists the ids for up to 3 items, else counts them (“30 cards”, “28 cards and 2 decisions”). | `workspace`, `count`#, `refs`, `names`, `moreCards`, `moreUrl` | `minimal`; `groups` (card, ref, title, url, shown, more, primary, secondary); `moreCards` |
| `chat-reply` | {{agent}} replied | An agent replies to your chat message while you’re not active in Kumiban (no open tab for 10 min). One email per conversation per 10 min. | `workspace`, `agent`, `initials`, `time`, `text`, `excerpt`, `more`, `from`, `url` | `minimal` |
| `chat-replies-grouped` | {{#one}}{{agent}} replied in chat{{/one}}{{^one}}{{count}} agents replied in chat{{/one}} | Agents replied more than once while you were away. One email per 10 minutes, one block per agent with its latest reply. | `workspace`, `agent`, `count`#, `url`, `names` | `minimal`; `one`; `agents` (agent, initials, time, text, messages) |
| `reminder-hourly` | {{#one}}1 decision is waiting on you{{/one}}{{^one}}{{count}} decisions are waiting on you{{/one}} | Only when decisions have waited on you for 1 h or more and you have not opened Kumiban in that hour. At most once an hour, and only inside your active hours. | `workspace`, `count`#, `oldest`, `boards` | `minimal`; `one`; `decisions` (n, url, title, asker, board, waiting, last) |
| `board-proposed` | {{agent}} proposes a board: {{name}} | Your own agent calls `propose_board` (SPEC §11d item 30). Goes to the agent’s owner only, under “Decisions for me”, when not active in Kumiban for 10 min. Links to the proposal in the chat with the agent. | `agent`, `initials`, `name`, `prefix`, `lists`, `repo`, `reason`, `chatUrl`, `time`, `expires` | `minimal` |
| `unpicked` | No session of {{agent}} has picked up your answer / your message | 15 minutes after a person’s answer or chat message that no session of the agent has read (SPEC §11e item 12). Once per decision, once per conversation; under “Answers” (decisions) or “Chat replies” (chat). The button opens Kumiban with **Hand to another agent**. | `agent`, `decision` (flag), `ref`, `lastSeen`, `you`, `initials`, `time`, `text`, `url` | `minimal` |

### Billing

| File | Subject | When | Slots | Flags and lists |
|---|---|---|---|---|
| `pro-started` | {{workspace}} is on Kumiban Pro | Free → Pro checkout completes (webhook checkout.session.completed). Goes to owner, admins and the billing email. Includes the first receipt. | `workspace`, `firstName`, `period`, `people`#, `price`, `card`, `next`, `amount` |  |
| `receipt` | Receipt from Kumiban: {{amount}} for {{workspace}} | Each paid invoice after the first (monthly or yearly renewal, seat changes). Stripe’s own receipt emails are off; this one replaces them. | `workspace`, `number`, `date`, `card`, `amount` | `lines` (label, value) |
| `renewal-upcoming` | Kumiban Pro renews on {{date}} | 7 days before a yearly renewal. Not sent for monthly. | `workspace`, `date`, `amount`, `card`, `people`#, `price` |  |
| `switched-yearly` | {{workspace}} switched to yearly billing | Monthly → yearly. Happens immediately; charged today with credit for the unused month. | `workspace`, `amount`, `renews`, `people`#, `price`, `full`, `credit`, `card` |  |
| `switch-monthly-scheduled` | {{workspace}} switches to monthly on {{date}} | Yearly → monthly is chosen. Nothing changes until the end of the paid year. | `workspace`, `date`, `people`#, `price`, `amount` |  |
| `pro-canceled` | Kumiban Pro ends on {{ends}} | The owner cancels Pro. Pro stays until the end of the paid period. Goes to owner, admins and billing email. | `workspace`, `by`, `ends`, `keep`, `readOnly`# |  |
| `downgraded-free` | {{workspace}} is now on the Free plan | The paid period ends after a cancel, or the payment grace period ends unpaid. | `workspace`, `ended`, `editable`, `readOnly`, `readOnlyCount` | `unpaid`; `oneReadOnly` |
| `payment-failed` | Payment failed for {{workspace}}: update your card by {{by}} | invoice.payment_failed. We retry for 7 days. Goes to owner, admins and billing email; the in-app banner shows too. | `workspace`, `by`, `card`, `amount`, `reason` |  |
| `payment-final-notice` | Tomorrow {{workspace}} moves to Free | 1 day before the grace period ends, if the invoice is still unpaid. | `workspace`, `amount`, `by`, `readOnly` |  |
| `card-expiring` | The card for Kumiban Pro expires soon | 30 days before the saved card expires, if Pro renews after that date. | `workspace`, `card`, `month`, `next` |  |
| `card-limit` | {{workspace}} reached 100 cards on Free | A Free workspace reaches 100 cards. Once per workspace until it drops under 100 again. Goes to owner and admins. | `workspace` |  |

