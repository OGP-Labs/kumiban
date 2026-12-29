# Web code structure

From 1.4.0 the web app (`src/web`) has two folders, so a screen in the prototype maps to one file, and wiring stays out of it.

| Folder | Holds | May import |
|---|---|---|
| `src/web/ui/` | Presentation: one file per prototype screen (`ui/<screen>.tsx` + `ui/<screen>.css`) and component (`ui/components/<name>.tsx`), display helpers (`ui/lib/`), global styles (`ui/styles/`). | Other `ui/` files, `src/shared`, and the public modules of `integration/`. |
| `src/web/integration/` | Wiring: the API client, one data module per area (`boards.ts`, `cards.ts`, `decisions.ts`...), live updates, session, routes and web addresses. | Anything in `src/web` and `src/shared`. |

Business logic stays in `src/server`. Only `main.tsx` and `index.html` sit directly in `src/web`.

## Rules (enforced by `test/web-structure.test.ts`)

- A `ui/` file never imports `integration/api.ts` (the HTTP client) or `integration/app.tsx` (boot and routes), never imports `src/server`, and never calls `fetch(` itself.
- A screen gets data by calling a named function from an `integration/` data module, for example `loadBoard(id)` or `updateCard(id, { done })`. Those functions keep the request exactly as the API takes it: same path, body, and one request per call.
- Types the API returns live in `integration/types.ts`; `ApiErr` and `errMsg` in `integration/errors.ts`.
- Live updates: screens call `useLive` from `integration/live.ts`.
- No file sits directly in `src/web` other than `main.tsx` and `index.html`.

## Prototype to ui

| Prototype screen | ui file | Styles | Also hosts |
|---|---|---|---|
| `prototype/screens/shell.js` | `ui/shell.tsx` | `ui/shell.css` |  |
| `prototype/screens/home.js` | `ui/home.tsx` | none (its styles are in ui/shell.css and ui/board.css) | ui/boards.tsx |
| `prototype/screens/board.js` | `ui/board.tsx` | `ui/board.css` |  |
| `prototype/screens/card-detail.js` | `ui/card-detail.tsx` | `ui/card-detail.css` | ui/card-links.tsx, ui/links.tsx |
| `prototype/screens/decisions.js` | `ui/decisions.tsx` | `ui/decisions.css` | ui/hand-off.tsx |
| `prototype/screens/chat.js` | `ui/chat.tsx` | `ui/chat.css` | ui/hand-off.tsx, ui/proposal.tsx |
| `prototype/screens/agents.js` | `ui/agents.tsx` | `ui/agents.css` | ui/how-agents.tsx |
| `prototype/screens/memory.js` | `ui/memory.tsx` | `ui/memory.css` | ui/memory-form.tsx, ui/proposal.tsx |
| `prototype/screens/usage.js` | `ui/usage.tsx` (1.26.0: the card dialog's Cost section and Agents › Cost; data from `integration/usage.ts`, layout helpers in `ui/lib/usage-view.ts`) | `ui/usage.css` |  |
| `prototype/screens/settings.js` | `ui/settings.tsx` | `ui/settings.css` | ui/notify-settings.tsx, ui/data-privacy.tsx, ui/activity.tsx |
| `prototype/screens/board-settings.js` | `ui/board-settings.tsx` | none (in ui/board.css and ui/proposal.css) | ui/board-labels.tsx, ui/board-share.tsx, ui/board-move.tsx, ui/board-fields.tsx, ui/repo-field.tsx |
| `prototype/screens/onboarding.js` | `ui/onboarding.tsx` | none (in ui/auth.css) | ui/tips.tsx, ui/ws-slug-field.tsx |
| `prototype/screens/auth.js` | `ui/auth.tsx` | `ui/auth.css` | ui/consent.tsx |
| `prototype/screens/system.js` | `ui/system.tsx` | `ui/system.css` |  |
| `prototype/screens/legal.js` | `ui/legal.tsx` | `ui/legal.css` |  |
| `prototype/screens/import.js` | `ui/import.tsx` | `ui/import.css` |  |
| `prototype/screens/loading.js` | `ui/loading.tsx` | `ui/loading.css` |  |
| `prototype/screens/search.js` | `ui/search.tsx` | none (in ui/shell.css) |  |
| `prototype/screens/notifications.js` | `ui/notifications.tsx` | `ui/notifications.css` |  |

`landing.js`, `landing-source.js` and `emails.js` have no ui file: the landing page and emails are served by the server (`src/server`).

| Prototype component | ui file |
|---|---|
| `prototype/components/icons.js` | `ui/components/icons.tsx` |
| `prototype/components/files.js` | `ui/components/files.tsx` |
| `prototype/components/avatars.js` | `ui/components/avatars.tsx` |
| `prototype/components/buttons.js` | none yet: the ring button is drawn in ui/board.tsx and ui/card-detail.tsx |
| `prototype/components/menus.js` | `ui/components/menus.tsx`: `useMenu` / `useMenuKeys`, one keyboard behaviour for every popover menu (1.20.2); the pure steps in `ui/lib/menu-keys.ts` |
| `prototype/components/dialogs.js` | `ui/components/dialogs.tsx` |
| `prototype/components/chips.js` | `ui/components/chips.tsx` (GitHub chip), `ui/components/id-link.tsx` (reference chips) |
| `prototype/components/toasts.js` | `ui/components/toasts.tsx` |
| `prototype/components/inputs.js` | `ui/components/inputs.tsx` |
| `prototype/components/cardpeek.js` | `ui/card-peek.tsx` (link states, the preview and Card not found; styles in `ui/links.css`; the link itself is drawn by `ui/lib/card-refs.ts` via ui/links.tsx and ui/lib/markdown.ts) |

Global styles: `ui/styles/base.css` (imports `design/tokens.css`), `ui/styles/fonts.css` (also linked by the landing page through the build manifest), `ui/styles/polish.css`.

## Every file before 1.4.0 and its new home

| Before | After | Note |
|---|---|---|
| `activity-text.ts` | `ui/lib/activity-text.ts` |  |
| `activity.tsx` | `ui/activity.tsx` | board and workspace activity (hosted by board and settings) |
| `agents.css` | `ui/agents.css` |  |
| `api.ts` | `integration/api.ts` | HTTP client (internal). Types move to integration/types.ts, ApiErr and errMsg to integration/errors.ts |
| `app.tsx` | `integration/app.tsx` | boot and routes (internal; only main.tsx imports it). useSession and here move to integration/session.ts |
| `auth.css` | `ui/auth.css` |  |
| `base.css` | `ui/styles/base.css` |  |
| `board-dnd.ts` | `ui/lib/board-dnd.ts` |  |
| `board-draft.ts` | `ui/lib/board-draft.ts` |  |
| `board-fields.tsx` | `ui/board-fields.tsx` | board name, prefix, repository fields (hosted by board settings and proposals) |
| `board.css` | `ui/board.css` |  |
| `boards.tsx` | `ui/boards.tsx` | board tiles and sidebar board list, new board (hosted by home and shell) |
| `card-links.tsx` | `ui/card-links.tsx` | links on a card (hosted by card detail) |
| `card-people.ts` | `ui/lib/card-people.ts` |  |
| `card.css` | `ui/card-detail.css` |  |
| `card.tsx` | `ui/card-detail.tsx` |  |
| `chart-scale.ts` | `ui/lib/chart-scale.ts` |  |
| `chat.css` | `ui/chat.css` |  |
| `chat.tsx` | `ui/chat.tsx` |  |
| `consent.css` | `ui/consent.css` |  |
| `decision-meta.ts` | `ui/lib/decision-meta.ts` |  |
| `decisions.css` | `ui/decisions.css` |  |
| `decisions.tsx` | `ui/decisions.tsx` | decisions list and detail, Home decisions, card decisions. The notification bell moves to ui/notifications.tsx |
| `file-tile.tsx` | `ui/components/files.tsx` |  |
| `file-type.ts` | `ui/lib/file-type.ts` |  |
| `fonts.css` | `ui/styles/fonts.css` |  |
| `hand-off.css` | `ui/hand-off.css` |  |
| `hand-off.tsx` | `ui/hand-off.tsx` | Hand off a decision or chat (hosted by decisions and chat) |
| `home-view.ts` | `ui/lib/home-view.ts` |  |
| `how-agents.tsx` | `ui/how-agents.tsx` | How agents work (hosted by agents) |
| `id-link.tsx` | `ui/components/id-link.tsx` | reference links by id (prototype: chips.js reference chips) |
| `import.css` | `ui/import.css` |  |
| `index.html` | `index.html` | Vite page, stays |
| `labels.tsx` | `ui/board-labels.tsx` | Edit labels (prototype: board-settings.js labels) |
| `legal.css` | `ui/legal.css` |  |
| `legal.ts` | `ui/lib/legal.ts` |  |
| `links.css` | `ui/links.css` |  |
| `links.tsx` | `ui/links.tsx` | link chips in text (hosted by card detail, chat, decisions) |
| `live.ts` | `integration/live.ts` | realtime events, useLive, viewing context |
| `load-timing.ts` | `integration/load-timing.ts` | load phase timing |
| `loading.css` | `ui/loading.css` |  |
| `loading.tsx` | `ui/loading.tsx` |  |
| `main.tsx` | `main.tsx` | entry, stays |
| `markdown.ts` | `ui/lib/markdown.ts` |  |
| `memory-form.tsx` | `ui/memory-form.tsx` | memory entry form (hosted by memory and proposals) |
| `memory-view.ts` | `ui/lib/memory-view.ts` |  |
| `memory.css` | `ui/memory.css` |  |
| `motion.ts` | `ui/lib/motion.ts` |  |
| `move-workspace.tsx` | `ui/board-move.tsx` | Move board to another workspace (prototype: board-settings.js move board) |
| `notify.css` | `ui/notifications.css` |  |
| `pages/agents.tsx` | `ui/agents.tsx` |  |
| `pages/auth.tsx` | `ui/auth.tsx` |  |
| `pages/board.tsx` | `ui/board.tsx` | board, lists, cards on the board, filters, quick edit. Edit board, Agent workflow and Repository dialogs move to ui/board-settings.tsx |
| `pages/consent.tsx` | `ui/consent.tsx` | agent sign-in consent (prototype: auth.js agent sign-in pages) |
| `pages/data-privacy.tsx` | `ui/data-privacy.tsx` | Settings › Data and privacy (hosted by settings) |
| `pages/import.tsx` | `ui/import.tsx` |  |
| `pages/memory.tsx` | `ui/memory.tsx` |  |
| `pages/notify-settings.tsx` | `ui/notify-settings.tsx` | Settings › Notifications (hosted by settings) |
| `pages/onboarding.tsx` | `ui/onboarding.tsx` |  |
| `pages/settings.tsx` | `ui/settings.tsx` |  |
| `pages/shell.tsx` | `ui/shell.tsx` | top bar, sidebar, account menu, routes inside a workspace. Home moves to ui/home.tsx |
| `pages/system.tsx` | `ui/system.tsx` | not found, error, maintenance, loading. The privacy and terms pages move to ui/legal.tsx |
| `paths.ts` | `integration/paths.ts` | web addresses for boards, cards, decisions, agents, files |
| `picons.tsx` | `ui/components/icons.tsx` | merged with Logo and Icon from ui.tsx |
| `polish.css` | `ui/styles/polish.css` |  |
| `pr-status.tsx` | `ui/components/chips.tsx` | GitHub pull request chip (prototype: chips.js GitHub chips); the `usePrStatus` hook that reads the status moved to `integration/pr-status.ts` |
| `proposal.css` | `ui/proposal.css` |  |
| `proposal.tsx` | `ui/proposal.tsx` | board and memory proposals (prototype: chat.js and memory.js proposals) |
| `recent.ts` | `integration/recent.ts` | Search › Recent (fire and forget) |
| `repo-copy.ts` | `ui/lib/repo-copy.ts` |  |
| `repo-field.tsx` | `ui/repo-field.tsx` | repository picker (hosted by board settings) |
| `rollback-copy.ts` | `ui/lib/rollback-copy.ts` |  |
| `search.tsx` | `ui/search.tsx` |  |
| `session-rows.ts` | `ui/lib/session-rows.ts` |  |
| `settings.css` | `ui/settings.css` |  |
| `share.tsx` | `ui/board-share.tsx` | Share board and archived items (prototype: board-settings.js sharing) |
| `shell.css` | `ui/shell.css` |  |
| `short-routes.tsx` | `integration/short-routes.tsx` | short-link routes (resolve, then render the screen) |
| `shortcuts.ts` | `ui/lib/shortcuts.ts` |  |
| `split-width.ts` | `ui/lib/split-width.ts` |  |
| `system.css` | `ui/system.css` |  |
| `theme.ts` | `ui/lib/theme.ts` |  |
| `tip-place.ts` | `ui/lib/tip-place.ts` |  |
| `tips.tsx` | `ui/tips.tsx` | one-time tips (prototype: onboarding.js tips) |
| `tooltip.tsx` | `ui/components/tooltip.tsx` | no prototype file (shared.css .kbtip) |
| `ui.tsx` | `ui/components/{icons,inputs,dialogs,toasts,avatars}.tsx` | split by prototype component: Logo and Icon to icons, forms and Select to inputs, Dialog to dialogs, toasts and undo to toasts, Avatar and WsSquare to avatars |
| `undo-copy.ts` | `ui/lib/undo-copy.ts` |  |
| `use-load.ts` | `integration/use-load.ts` | one loader state (data, error, reload) |
| `ws-path.ts` | `integration/ws-path.ts` | the /w/<short-name> prefix |
| `ws-slug-field.tsx` | `ui/ws-slug-field.tsx` | workspace short-name field (hosted by onboarding and settings) |

## Integration data modules

| Module | Covers |
|---|---|
| `integration/account.ts` | the signed-in person: profile, email, password, tips, notification settings, Slack |
| `integration/auth.ts` | config, first-run setup, sign in and out, sign up, verify, reset, invitations, agent consent |
| `integration/boards.ts` | boards, lists, labels, board sharing, presence, background photo |
| `integration/cards.ts` | cards, checklists, comments, attachments, card links, card files |
| `integration/decisions.ts` | decisions, views, summaries, notifications |
| `integration/chat.ts` | chat with agents and hand-offs |
| `integration/agents.ts` | agents, sessions, callbacks, pictures, agents on a card |
| `integration/workspace.ts` | workspaces, short names, Home, search, short-link resolution, known repositories |
| `integration/members.ts` | members, invitations, ownership transfer |
| `integration/settings.ts` | GitHub, webhooks, audit log, exports |
| `integration/memory.ts` | shared memory |
| `integration/imports.ts` | Trello and JSON imports |
| `integration/undo.ts`, `proposals.ts`, `links.ts` | undo a removal, answer a proposal, link previews |
| `integration/pr-status.ts` | `usePrStatus`: pull request status for a card or decision |
| `integration/push.ts` | browser push on this device: support, permission, Turn on, devices, Turn off, test push (1.25.2, temporary control) |
| `integration/urls.ts` | API addresses the browser opens itself: Google and Slack starts, export downloads, audit CSV, decision images |
| `integration/types.ts`, `errors.ts`, `session.ts` | API response types; `ApiErr` and `errMsg`; `useSession` and `here` |

Internal (ui never imports them): `integration/api.ts` (`get`, `post`, `patch`, `del`, `put`, `uploadFile`) and `integration/app.tsx` (boot and routes). `integration/presence.ts` (1.25.0) is started by app.tsx only: the "not while open" signal for push, no screen uses it.

## Design check

Each screen in `e2e/design-check-*.spec.ts` names the ui file and the prototype file it compares, and every difference prints both (`docs/design-check.md`).
