# Prototype files

`prototype/index.html` is still the one entry: open it in a browser (file:// works, no server needed). It loads the files below in this order. View as, Sign out and the dev panel (wrench, bottom-left) work as before.

The prototype is a visual and behavioural reference only. It keeps state in `localStorage` and simulates agents. Don't port its code structure.

## Why .js and .css, not .html partials

Browsers can't load HTML partials from file:// without `fetch`, which file:// blocks. So each screen is a script that renders its HTML, plus its own stylesheet. The scripts are classic scripts that share one global scope, so the load order matters: a file may only use, while loading, what an earlier file defines. Inside functions anything can be used.

Many screens grew in layers, one per design update. A later layer wraps an earlier function, e.g. `{const _r=render;render=function(){…}}`. Every wrapper sits in the same file as the function it wraps, in the original order.

## Styles

| File | Holds |
|---|---|
| `../design/shared.css` | Everything more than one screen uses: theme tokens (copied from `design/tokens.css`, plus prototype-only layer tokens), base elements, buttons, inputs, menus, dialogs, chips, avatars, toasts, top bar and sidebar, mobile and motion rules. Loaded first. |
| `screens/<name>.css` | Styles only that screen uses. Loaded after `shared.css`, in the order of the scripts. |
| `dev/panel.css` | The dev panel (prototype only, never ships). |

## Scripts, in load order

| File | Holds |
|---|---|
| `screens/landing-source.js` | `LANDING_SRC`: the marketing page from `design/landing-page/index.html`, with its hero image inlined. |
| `components/icons.js` | `sv()`, the icon set `I`, the logo, empty-state box. |
| `app.js` | State and helpers every screen needs: storage (`S`, `W`, `save`), sample workspaces used at start, escaping (`esc`), times (`ago`), themes, roles and permission helpers, the `act` and `forms` handler maps, global click/keyboard/drag listeners. |
| `components/files.js` | Attachments: file types and tiles, upload chips, file viewer. |
| `components/avatars.js` | People and agent avatars (`av`, `initials`). |
| `components/buttons.js` | The complete ring button. |
| `components/menus.js` | Popover menus, routing helper. |
| `components/dialogs.js` | Modal header/footer, confirm box, upgrade and card-limit boxes, small modals. |
| `components/chips.js` | Labels, due, priority, reference and GitHub chips, label and checklist bars. |
| `components/toasts.js` | Toast and undo. |
| `components/cardpeek.js` | Card ids in text as links, and their preview (loads after the screens). |
| `components/inputs.js` | Custom select, password field, swatches. |
| `screens/shell.js` | Top bar (`topBar`), sidebar, main area switch, `render`. |
| `screens/home.js` | Home: board tiles, cards waiting on you, getting started. |
| `screens/board.js` | Board, lists, cards on the board, filters, quick edit, board menu. |
| `screens/card-detail.js` | Card detail: description editor, checklist, dates, decisions and links on a card. |
| `screens/decisions.js` | Decisions list and detail, views, markdown and charts in decisions. |
| `screens/chat.js` | Chat panel and chat page: messages, references, context, mentions, proposals. |
| `screens/agents.js` | Agents page, Manage agent, sessions, connect wizard and guides, workspace and board access. |
| `screens/memory.js` | Memory tab: entries, proposals, edit dialog. |
| `screens/usage.js` | Cost per card: the card dialog's Cost section and Agents › Cost (hosted Pro). |
| `screens/settings.js` | Settings, each tab (Workspace, Members, Account, Notifications, Appearance, Billing, Audit), plans and limits. |
| `screens/board-settings.js` | Board settings: labels, background, sharing, repository, move board, agent workflow. |
| `screens/onboarding.js` | Onboarding steps and one-time tips. |
| `screens/auth.js` | Sign in, sign up, verify, reset, invite, agent sign-in pages. |
| `screens/system.js` | System pages: offline, rate limit, not found, unsubscribe. |
| `screens/legal.js` | Privacy and terms pages. |
| `screens/import.js` | Trello import. |
| `screens/loading.js` | Loading skeletons, slow and error states. |
| `screens/search.js` | Search and the command palette. |
| `screens/notifications.js` | Notifications. |
| `screens/emails.js` | Email and Slack gallery (`EMAILS`, `SLACKMSGS`; copies of `design/emails/` and `design/slack/`). |
| `screens/landing.js` | The landing page view. |
| `dev/data.js` | Sample data added to stored workspaces. |
| `dev/simulation.js` | Simulated agent replies. |
| `dev/panel.js` | The dev panel and its demos. |
| `init.js` | Applies the theme and draws the first screen. |

The test hook `window.__kb` and the names the design check uses are unchanged. The one rename: the top bar function is `topBar` (a global `top` would clash with `window.top`).

## States per screen

Real data never waits in the prototype, so the dev panel (wrench) shows each state. "Loading" means the skeleton, then "Still loading…" after a while; "Error" is "Couldn’t load …" with Try again (`screens/loading.js`).

| Screen | Empty | Loading and error | Read-only |
|---|---|---|---|
| Home (`home.js`) | No boards; Cards that need you empty (dev panel › Home · no cards of yours) | dev panel › loading › Home | Guests: no New board, no Get started |
| Board (`board.js`) | Empty lists, "+ Add a card" | dev panel › loading › board | Free plan read-only boards (`isRO`): Read-only tag, no editing |
| Card detail (`card-detail.js`) | No description, checklist, files or comments | dev panel › loading › card | Read-only board or no edit rights: fields disabled |
| Decisions (`decisions.js`) | "No decisions yet", empty views | dev panel › loading › Decisions | Not yours to answer: options disabled, "Waiting on <name>" |
| Chat (`chat.js`) | First chat with an agent: starters | dev panel › loading › chat, loading older messages | Guests can't message agents they can't see |
| Agents (`agents.js`) | No agents yet; no sessions yet | dev panel › loading › Agents | Not the agent's owner: Listen for messages and Callback URL read-only; members see "View" |
| Memory (`memory.js`) | "Nothing here yet" | dev panel › Memory · loading / couldn’t load | Members: switches and edit hidden or disabled |
| Settings (`settings.js`) | No webhooks, no invoices, GitHub not connected | dev panel › loading › settings | Members: Workspace fields disabled; Webhooks, GitHub and Audit hidden |
| Board settings (`board-settings.js`) | No labels, no repository | Board settings open in a dialog over a loaded board | Members can't change workflow or sharing |
| Search (`search.js`) | No results | Instant (local) | — |
| Notifications (`notifications.js`) | "You’re all caught up" | Instant (local) | — |
| Import (`import.js`) | No imports yet | Import progress, failed import | Admins only |
| Auth, onboarding, system, legal | — | Busy buttons, rate limit, offline, maintenance pages | — |

## Additions for the 2026-12-29 design update

Dev panel → **Design update 2026-12-29**: push states, how each push reads, New board in a short window, a dropdown past a dialog's edge, the Invite error, memory wording, Connect Claude Code, refused secrets, and cost per card (admin, member, card, no list price, no usage, Free).
- `screens/settings.js`: `pushSt`, `pushKeys`, `pushBlock`, the Push column, push acts; the Invite row layout and its error.
- `screens/usage.js` + `usage.css` (new): cost per card: `cardUsage` (made-up, deterministic numbers), the card dialog's Cost section, `usageView` (Agents › Cost).
- `screens/agents.js`: `ccGuide` (three ways to connect Claude Code), `report_usage` in the tools list.
- `components/toasts.js`: `secretKind`, `showSecretErr`; used by `card-detail.js`, `chat.js` and `memory.js`.
- `components/inputs.js`: dropdowns as popovers (top layer). `design/shared.css`: `.mfit` dialogs, `.fsec`/`.frow` forms, `.secerr`.
- `screens/board-settings.js`: New board as a long form in a fitted dialog.
- `dev/panel.js`: "How a push reads" (`P10M.pushPreview`) and the `dev1229` demos.

## Additions for the 2026-12-21 design update

Dev panel → **Design update 2026-12-21**: Home tiles, the launch screen, Agents session rows, the chat list with session chats, one conversation, empty main and session chats, To: All sessions, a message sent to all sessions with two replies, a card held by an idle session, the active filter, the landing screenshot.
- `screens/chat.js`: `sessTitle`, `bcSessions`, the list/header/empty-state layer, `chatToAll`, back to where you came from, the broadcast rendering.
- `screens/agents.js`: the title cell in session rows; phone rules in `agents.css`.
- `screens/card-detail.js`: `c.idleHold` line and `releaseIdle`.
- `screens/home.js`: Create board inside the grid; `.tworkx` keeps the line's room.

## Additions for the 2026-12-20 design update

Dev panel → **Design update 2026-12-20**: one demo per item (restored decision features, card id preview and Card not found, checklist item menu and Convert to card, Simple flow, chat states, hand to another session, line chart, loading shapes, settings lines, sign-in states, unsubscribe confirm, legal on phones, the landing in dark).
- `components/cardpeek.js` (new, loads after the screens): `linkRefs`, `cardPeek`, the preview's hover/focus handling.
- `screens/card-detail.js`: `.cidbtn`, `ciMenu`, `P10M.convItem`, `P10M.cardMissing`.
- `screens/decisions.js`: the restored Build 12–14 layers; chart block (`barChart` draws bar or line); `dmeta2col`; empty pane.
- `screens/chat.js`: per-message state, retention line, links and hidden refs, header count, `handModal` for `decsess`.
- `screens/loading.js`: `skRows`, `skTable`, the sidebar skeleton (`ui.skel.sidebar`), `settings-<tab>` kinds.
- `screens/auth.js`, `system.js`: Google error, reset lines, `invite-invalid`, unsubscribe `confirm`.
- `screens/legal.js`: `.lgtocm`, `S.prefs.noContact`.

## Additions for the 2026-12-19 design update

Dev panel → **Design update 2026-12-19**: Agents page order and subagents, the chat To picker with two sessions on one board, a plugin session not listening, Billing back from Checkout (paid, slow, cancelled), a card on a read-only board, an archived board from a link, a decision that can't be shown (try it at phone width), the landing page invite-only with no form and no contact, and sign-up open (landing, sign up, sign in).
- `app.js`: theme-color follows `--panel`.
- `screens/agents.js`/`.css`: `orderSess`, `sessCountText`, subagent rows (`.ssub`, `.subtag`), one-grid table.
- `screens/chat.js`/`.css`: `sessToLabel`, `sessToSub`, `toPop` order (`.tosub`), plugin `listenHint`.
- `screens/settings.js`/`.css`: Checkout return line (`ui.checkoutBack`, `.cobar`), section ids.
- `screens/card-detail.js`/`.css`: read-only card (`.cardro`, `.robar`).
- `screens/board.js`/`.css`: archived board (`.archbar`, `.barch`).
- `screens/decisions.js`/`.css`, `components/menus.js`: decision not available (`ui.decMiss`, `.dmiss`).
- `screens/landing.js`: `S.prefs.landNoContact`.

## Additions for the 2026-12-17 design update

Dev panel → **Design update 2026-12-17**: billing for a never-billed workspace and with tax; the landing page's Request an invite form in each state; sign-in and sign-up on invite-only servers (`signupMode` in `screens/auth.js`); a muted board (`isMuted`, `muteBoard` in `screens/board.js`) and Settings › Notifications › Muted boards; pull request chips on card faces (`PR_DEMO`, `prOf`); Crisp on board backgrounds; How to sign in again (`signAgainHow` in `screens/agents.js`); the final legal text (`LEGAL_FINAL` in `screens/legal.js`); `freshColor` in `app.js`.

## Additions for the 2026-12-15 design update

Dev panel → **Design update 2026-12-15**: Free without a card limit (Billing, Workspace, emails), the live Slack payloads in the gallery, decision reminders, "A decision gets a comment" in Add channel, the hint about your agents' questions in Notifications, the landing page invite-only and open, and the Trello API key in Settings › Workspace › Import (`trelloKeyBox`, `tkForm` in `screens/import.js`; "Trello key" demos). `screens/landing.js` shows the landing page invite-only by default (`landSignup`); `screens/landing-source.js` is the landing page with the screenshot inline.

## Additions for the 2026-12-14 design update

Dev panel → the 2026-12-14 section has one demo per item:
- `screens/decisions.js`: Pass to someone else (header button, answer-bar line, ⋯ item, `P10M.passDec` dialog).
- `screens/card-detail.js`: the answered-decision row wraps (`.evdecm`).
- `screens/emails.js`: gallery entries for the summary, comments-grouped "And N more cards", card assigned/moved/due, agent limit; the spending-limit Slack DM.
- `screens/board-settings.js`: Agent workflow › What agents are told in each list (`LIST_STEPS`, `stepsBox`).
- `screens/settings.js`: Settings groups (`setNav`), the Notifications tab (`notifyPane`, `npTable`), Settings › Slack (`slackPane`, `slackMapForm`), the four new webhook events, guest invite "Pick a board".
- `screens/system.js`: Kumiban for Slack (`#integrations-slack`).
- `screens/shell.js`: bell marks for card moved, due and spending limit.
- `screens/agents.js`: the app's tool list. `screens/legal.css`: grey gap highlight. `components/toasts.js`: no demo photo cap.

## Additions for the 2026-12-13 design update

- `P10M` (`app.js`): a dialog drawn in the shared modal slot by key (`ui.modal='import'`, `ui.p10m={k:'<key>'}`); `screens/import.js` looks the key up. Used by Home › Archived boards and the connect wizard.
- Dev panel → the 2026-12-13 section (catch-up): one demo per item of that design update.
