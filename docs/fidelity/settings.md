# UI fidelity: Settings, Account, search palette, bell, toasts, board dialogs

> Since 2026-12-11 the prototype is the source of truth for visual design: its sizes and spaces are used as they are, not snapped (SPEC §11d items 12–14). Rows below marked "snapped" predate that; the measured design check (`docs/design-check.md`) is the current record.

Reference: `prototype/index.html`. Prototype values are the **final cascaded** values: the prototype stacks
many `<style>` blocks, so each value below is the last rule that wins. Its own tokens resolve as `--r1` 5, `--r2` 7,
`--r3` 10, `--r4` 12, `--t1` 11.5, `--t2` 12.5, `--t4` 16.

App values cite the file and line *after* this change. "Fixed" = yes when the app now matches; "kept" = a difference
left on purpose (reason in the row and in "Left on purpose" below). Spacing and type are snapped to the §11d scales
(`--s-*`, `--fs-*`): a prototype 14 px padding is `--s-lg`/`--s-xl`, 12.5 px text is `--fs-sm` (13), and so on.
The shell pass already ported the shared primitives (buttons, inputs, menus, dialogs, tooltips, the toast frame, icons
at stroke 2) and defined `--sh1`, `--sh3`, `--spring`, `--scrim`, `--dec-ic`, `--dec-bg`; this pass reuses them and
restyles none of them.

Most styles for this area now live in one file, `src/web/ui/settings.css` (imported from `src/web/main.tsx`). The old
rules it replaces were removed from `src/web/ui/shell.css` (settings, palette) and `src/web/ui/decisions.css` (bell).

Evidence: `e2e/fidelity-settings.spec.ts` writes `test-results/fidelity/settings/<screen>-{proto,app}-{light,dark}.png`
(1280×800) for: account, account-minimal-email, account-notifications, account-end, workspace, workspace-imports,
data-privacy, workspace-end, members, members-as-member, webhooks, webhook-off, webhook-secret, webhook-deleted, audit,
bell, bell-unread, bell-import, bell-empty (prototype only, see below), palette-recent, palette-keyboard,
palette-results, palette-none, undo-toast, share, move, import-source, import-boards, import-people, import-preview,
import-done, import-error. CI uploads `test-results/fidelity/**` as the `fidelity` artifact from
the `fidelity` CI job (on demand: a manual CI run with fidelity on, or the `fidelity` label on a pull request; docs/testing.md). The prototype is driven
through its own `data-a` actions (the dev panel's §11c and §11d demos) with Self-hosted on (billing off, as in the app).
The app is seeded through the API and MCP with the prototype's sample data: Ana (owner), Priya (admin), Marek
(member), Lena (guest on Payments v2), a pending invite plus a guest Marek invited, two webhooks (one off), an agent's
asks, an answer, a reply, a mention, a comment, an assignment, a finished Trello import, Recent items of each kind
and a second workspace.

## Settings dialog (all tabs)

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Dialog size | `.modal.set` 920 wide, height min(820, 100dvh−72), flex | `.sheet` default width, one scrolling column | `dialog.dlg.setdlg` 920 × min(820, 100dvh−72) (`settings.css:6`) | yes |
| Title | `Settings · <workspace>` | `Settings` | `Settings · {ws.name}` (`settings.tsx:36`) | yes |
| Left menu | 210 px, `--soft`, border-right, padding 16/10; `.nav` rows, active = `--sel` ink 600 | tabs across the top (`.settabs`) | `.set>nav` 210 px `--soft` (`settings.css:10`), `role=tablist` vertical, `.nav.active` | yes |
| Menu entries | Account · Workspace · Members and roles · Agents · Webhooks · Audit log · Billing | Account · Workspace (members, webhooks, audit inside Workspace) | Account · Workspace · Members and roles · Webhooks · Audit log (`settings.tsx:32`); guests Account only | yes (Agents, Billing: kept) |
| Pane | padding 20/24/24, gap 16, fadeIn; h2 16/700 | `.setb` padding 16, h2 18 | `.set .pane` (`settings.css:12`), h2 `--fs-lg` 700 | yes |
| Box | card bg, 1 px line, radius 10, padding 16, gap 10; title 13/700 | sections with h2 and no frame | `.set .box`, `.bt` (`settings.css:16`) | yes |
| Danger box | border `--bad-bg` | plain button | `.box.danger` | yes |
| Chips (Owner, Invited, On/Off, audit categories) | `.chip.c-n/.c-ok/.c-bad/.c-ag` 11/600, radius 5 | `.chip` primitives with ad-hoc colours | scoped `.set .chip.c-*` with `--ok-bg`, `--bad-bg`, `--agent-bg` | yes |
| Phone (≤760) | nav becomes a scrolling row, pane full width | tabs | `settings.css` 760 px block | yes |

## Account

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Name + Job title | two fields side by side (`.fgrid`), autosave on blur | stacked forms, Save per form | `.fgrid` two columns with an inline Save each (`settings.tsx:79`) | layout yes; Save kept |
| Theme picker | 5 minis across (`.thgrid` / `.thsw` 64 px) with name under each | 5 swatch buttons in a row | `ThemeMini` from the shell, `.thgrid` (`settings.css:36`) | yes |
| Email box | box, current address, Change email | inline form | `.box` with the same form | yes |
| Password | box, 2 fields in `.grid2`, "Forgot it?" link | stacked | `.box` + `.grid2`; no "Forgot it?" | yes (link kept out) |
| Sign-in methods (Google) | box, `Google · connected` + Disconnect / Connect | section | `.box` (`settings.tsx:138`) | yes |
| Tips: Show tips again | box `.rowbox` with a button at the end | link button | `.box.rowbox` | yes |
| Notifications box | `.npbox`: Minimal email first, Slack row, event table (`td` labels), Active hours | separate section, `th` row labels | `section.box.npbox#notifications` (`notify-settings.tsx:70`), `td` labels, Slack icon from `ui.tsx` | yes |
| Notification row order | ask, answer, mention, comment, chat, reminders | reminders before chat | prototype order (`notify-settings.tsx:12`) | yes |
| "Just for you" (Minimal email, personal) | `#minMe` row with sample line | present | same control in the box | yes |
| No Slack app on the server | `.npnoslack` note | note | `.npnoslack` (`settings.css:90` block) | yes |
| Sessions | "Other devices · Sign out everywhere else" row inside Sign-in methods | same action in a section | row inside the Sign-in methods `.box` (`settings.tsx:145`) | yes |
| Delete account | Danger box, trash icon, "Delete my account" | button at the end | `.box.danger` (`settings.tsx:153`) | yes |

## Workspace

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Name + colour | field (max 360) and 26 px swatches `.swrow` | field and `.colors` | `.swrow .sw` 26 px (`settings.css:44`), Save button | yes (Save kept) |
| Plan box | shown only with billing on | none | none (billing off) | n/a |
| Layout | `.seg` Home / Decisions + "Show boards and cards" | radio list | `.seg` + checkbox | yes |
| Import from Trello box + Recent imports | `.imrecent-l` list, label 12 muted | `.imlist` rows | `.imrecent-l` / `.imrecent` (`import.css:59`) | yes |
| Data and privacy | box: Minimal email, Export, retention table in a `<details>` | h2 section | `section.box#data`, `h3.bt` (`data-privacy.tsx:41`) | yes |
| Leave workspace | box; disabled with a note when it's your only workspace | button | `.box` | yes |
| Danger zone | always shown; disabled for non-owners "Only the owner can delete it." | owner only | `.box.danger` shown to all, disabled with the note | yes |

## Members and roles

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Heading | `Members and roles · N` | `Members` | same as prototype | yes |
| Table | `.tbl` in a flush box: th 11 px uppercase, td 10/12, first column 16 | list of `.mrow` | `.box.flush` > `.tbl` (`settings.css:50`) | yes |
| Columns | Person · Role · Boards · actions | person, role select | Person · Role · actions | kept (Boards column) |
| Owner row | chip `Owner` (agent tint) | text | `chip c-ag` | yes |
| Role select | select, disabled when no choice | select | same | yes |
| Pending invites | rows with an `Invited` chip, "Expires in N days", Resend / Revoke | separate list | rows in the same table (`settings.tsx:303`) | yes |
| Member's view | "Invites you sent · N" box | none | box for non-staff with their own invites | yes |
| Invite form | Name, Email, Role, Guest board; sample line | email + role | `.invform` Email, Role, Send invite, sample "Guests are invited from a board’s Share menu." | yes (fields kept) |

## Webhooks

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Header | `.ph-row` h2 + Add endpoint (sm pri, plus) | heading row inside Workspace | own tab, `.ph-row` (`settings.tsx:433`) | yes |
| List | flush box, `.hookrow` 12/16, status dot, url mono, line "N events · last delivery 6 min ago · OK", chip On/Off | `.hooklist` without box | `.box.flush` > `.hooklist` > `.hookrow` (`settings.css:64`), chips `c-ok`/`c-bad` | yes |
| Empty | estate "No webhooks yet" | estate | estate inside the box | yes |
| Turned off | `.hookoff` alert with reason, Send a test / Turn back on | `.hookalert` | `.hookoff` | yes |
| Secret shown once | `.tokbox` mono + Copy, `.tokwarn` | `.hooksecret` | `.box` > `.tokbox` / `.tokwarn` | yes |
| Recent deliveries | flush box, `.dellbl` label, `.delrow` rows (chip, event, time, Resend) | list | `.box.flush` + `.dellbl` + `.delrow` | yes |
| Delete toast | "Webhook deleted · <host>" with Undo | same copy (`undoCopy.webhook`) | unchanged copy, `<span>` message in the toast | yes |
| Server without WEBHOOK_SECRET_KEY | n/a | note | note (`.npnoslack` style) | yes |

## Audit log

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Header | h2 + Export CSV link, intro copy, range Select | inside Workspace | own tab, `.ph-row` (`settings.tsx:365`) | yes |
| Rows | `.audrow`: 26 px avatar (gear for system), who + what, category chip, date | table | `.audrow/.audav/.sysav/.audk` (`settings.css:83`) | yes |
| Empty | "Nothing in this range" | text | estate | yes |

## Bell panel

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Panel | `.nfpop` 380 wide, padding 0 | `.npop` 360 with padding | `.npop` 380 (`settings.css:122`) | yes |
| Head | "Notifications" 14/700, All / Unread N segmented, "Mark all as read" link only with unread | title + button | `.nfhead`, `.nfseg` tabs, `.nfread` (`decisions.tsx:635`) | yes |
| Row | 30 px avatar with a 16 px type mark bottom-right, 2-line text, meta (mono card id · time), unread dot, unread rows `--soft` | `.nrow` with badge | `.nf` / `.nfav` / `.nfic t-<type>` / `.nftext` / `.nfmeta` / `.ddot` (`settings.css:132`) | yes |
| Type marks | ask = decision, answer = check, mention = @, reply = chat, assign = people, import = Trello (system bell avatar) | ask badge only | all 7 types incl. comment (lines) | yes |
| Unread dot | red `#E5484D` | `--acc` | `--acc` | kept (tokens only; vermilion marks unread per §10) |
| Empty | bell icon, "No notifications yet" / "You’re all caught up" | text | `.estate` with `.eico` | yes |
| Entry | rows fade up, staggered | none | `--i` stagger, off with reduced motion | yes |

## Search palette (⌘K)

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Box | 640 wide at 12vh, radius 12, `--sh3` + line ring, scale-in .16s | 600, radius 10 | `dialog.dlg.palette` (`settings.css:148`) | yes |
| Input row | 54 px, search icon, 16 px input, "Esc" button | 48 px, x icon | `.palin` + `.palx` "Esc" (aria-label "Close search") | yes |
| Placeholder | "Search cards, decisions, boards, agents…" | "…boards and agents" | prototype copy; aria-label unchanged | yes |
| Group label | 12/600 muted, sentence case | 11 uppercase | `.palg` | yes |
| Row | lead + title over a type line (`.cms`) + ↵ | one line, hint at the end | `.palr` > `.cmt` (`search.tsx:143`) | yes |
| Leads | card id 64 px mono, decision mark, board square, agent avatar, action icon | dot / ref / icon | `.cmid`, `.cmdec`, `.cmsq`, `.cmav`, `.cmico` (`settings.css:165`) | yes |
| Recent (mixed types) | card, decision, chat, board, type lines | present | same rows, prototype leads | yes |
| Keyboard focus | `.on` row `--hov2`, rows min 52 px | `--hov`, 44 px | `--hov2` + `aria-selected`, min 52 px (`settings.css:159`) | yes |
| No results | "No results for “q”" + "Try a card ID like PAY-142, a decision, a board or an agent." | other copy | prototype copy (`search.tsx:140`) | yes |
| Footer | "↑↓ to move · ↵ to open · esc to close" on `--soft` | "move/open/close" hidden on small | prototype copy (`search.tsx:153`) | yes |

## Toasts

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Undo toast | message `<span>` + Undo button, copy from `UNDO_COPY` | text node + button | `<span>` message (`ui.tsx:285`); copy from `undo-copy.ts` (already the prototype's) | yes |

## Board dialogs

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Share: frame | `.modal.narrow`, body padding 20/22, gap 16 | `.sheet`, `.dlgb` | `dialog.shdlg` 620, `.shb` (`settings.css:185`) | yes |
| Share: visibility | "Who can see this board" with "Workspace — everyone in <ws> except guests" / "Private — only the people below" | "Visibility" with other labels | prototype copy (`share.tsx:66`) | yes |
| Share: add row | one form: person select incl. "Invite a new guest by email…", email, Add | two forms | one `.addrow` form | yes |
| Share: people | box 4/14, rows 8/0 with border, "You"/"Invited" chips, role line "Member · through the workspace" | `.mrow` list | `.box.shppl` > `.shrow` | yes |
| Share: agents | "Agents that can see it · N" chips + sample | note only | section from `BoardData.agents` | yes |
| Move: frame | body padding 16/20/20, Cancel is a plain button | ghost Cancel | `.mvws.dlgb` (`settings.css:198`), `btn` Cancel (`move-workspace.tsx:68`) | yes |
| Import: tiles, icon | `.imico` radius 10, upload arrow on the JSON tile | plus icon, radius 8 | `ui.tsx` `upload` icon, `--r-card` | yes |
| Import: rows | `.imrow` 10/14, min 52; `.imsw` 12×12 r3 | 8/12 | `import.css:22` | yes |
| Import: preview | `.imb` board rows; "Comes over" ok dots, "Doesn’t come over" grey dots | plain lists | `.imb`, `.imul.ok/.no` (`import.css:40`) | yes |
| Import: centre states | `.aico` 48 px (empty, error ✕-circle, done check) | `.eico` | `.aico` + `alertc`/`emptybox` icons | yes |
| Import: warning | `.imwarn` on `--dec-bg` | `--warn-bg` | `--dec-bg` | yes |
| Import: footer | `.imfoot` 16/20 sticky | 12/16 | `import.css:47` | yes |

## Themes

All rules use tokens only (`design/tokens.css`, `base.css`), so the four themes and System follow without extra
rules. The screenshots cover light and dark; the other two themes share the same tokens and were checked by reading
each rule for literal colours (none: the only literals are the 12×12 import swatch radius and rgba-free shadows from
`--sh1`/`--sh3`).

## Left on purpose (summary)

- **Agents tab**: not in Settings (SPEC §11d item 9: the Agents page owns it; `e2e/agents-limits.spec.ts`).
- **Billing tab and the Workspace plan box**: billing is off in the app (`BILLING_ENABLED=false`) and in the e2e
  server, so neither is reachable; the prototype shots run with Self-hosted on to match.
- **Members › Boards column**: needs per-member board counts the API doesn't return; adding it is new data, not a port.
- **Invite form Name and Guest board fields**: the app invites by email and role (DECISIONS); guests come from Share.
- **Autosave**: the prototype saves fields on blur; the app keeps explicit Save buttons (no behaviour change).
- **Password "Forgot it?" link, confirm field**: would add behaviour to Account; left out.
- **Bell unread dot**: prototype hard-codes `#E5484D`; the app uses `--acc` (tokens only).
- **Bell comment rows**: the app has a comment type the prototype doesn't; it gets the lines mark.
- **Palette scrim**: prototype .38 black; the app uses the shared `--scrim`.
- **bell-empty (app)**: the seeded owner always has notifications, so the empty state is captured from the
  prototype only; the app's empty state is the `.estate` row in `decisions.tsx`.
- **Slack**: no Slack app on the e2e server, so the app shows the "Slack isn't set up" note; the prototype's paired
  state is its `noSlack` demo.

## Prototype vs SPEC

- The prototype's icon map has two `ask` entries (the later checklist rectangle wins); the app keeps the decision mark
  from the shell pass for decisions. Visual call for a human.
- Prototype autosaves Account fields; SPEC doesn't require autosave; app keeps Save (SPEC wins on behaviour).
