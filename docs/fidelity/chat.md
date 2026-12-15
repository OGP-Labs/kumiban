# UI fidelity: chat panel, board proposals, Agents page

> Since 2026-12-11 the prototype is the source of truth for visual design: its sizes and spaces are used as they are, not snapped (SPEC §11d items 12–14). Rows below marked "snapped" predate that; the measured design check (`docs/design-check.md`) is the current record.

Reference: `prototype/index.html`. Prototype values are the **final cascaded** values: chat is styled by the
first `chatView()` block, then "chat v2" (lines ~979–1007), then the panel layers ("Chat: one right-side panel" and
"chat panel v2", ~1331–1400), then the §11d theme layer (~1454, ~1635–1690). Each value below is the rule that wins
inside the panel, not the first one you find. Prototype tokens: `--r1` 6, `--r2` 8, `--r3` 10, `--t1` 11.5, `--t2`
12.5, `--t3` 14, `--t4` 16.

App values cite the file after this change. "Fixed" = yes when the app now matches; "kept" = a difference left on
purpose (reason in the row or under "Left on purpose"). Type and spacing literals snap to the §11d scales as in
`docs/fidelity/shell.md`: 11.5 → `--fs-xs` (12), 12.5 → `--fs-sm` (13), 14.5 → `--fs-card`, 7 px → `--s-sm`, and so on.
Bubble radii (18/6), the 22 px composer pill, the 34 px send button, 280 px file tiles and 340 px reference chips are
component sizes, not spacing, and stay as numbers.

Evidence: `e2e/fidelity-chat.spec.ts` writes `test-results/fidelity/chat/<screen>-{proto,app}-{light,dark}.png`
(1280×800) for chat-list, chat-thread, chat-empty, chat-none, chat-capped, proposal-pending, proposal-created,
proposal-declined, proposal-decline-form, proposal-edit, agents, agents-capped, agents-empty, agents-no-match,
agent-manage, connect-choose, connect-steps, connect-connected. CI uploads them in the `fidelity` artifact from
the `fidelity` CI job (on demand: a manual CI run with fidelity on, or the `fidelity` label on a pull request; docs/testing.md). The
prototype side runs its own sample workspace through its test hook (`window.__kb`, dev-panel actions `dev7`, `dev7p`,
`devChat`); the app side is seeded through the API and MCP with the same people (Ana, Marek, Priya), agents (Claude
Code · Marek, Spec writer, Test runner, Design review), conversation and proposals.

## Panel frame

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Panel | `.chatpanel` fixed right, `--panel`, 1px `--line` left, min 300, max 60vw, width `--cpw` 400 | same, min 320 | same; min 320 kept (resize minimum, SPEC) (`chat.css` `.chatp`) | yes (min kept) |
| Panel motion | `cpIn` .18s `--ease`: from 12 px right, fade; only when it opens; none for reduced motion | none | `cpIn` on mount; off for reduced motion | yes |
| Resize grip | `.cpsplit` 9 px at −5 px, 1 px transparent line → 3 px `--acc` on hover, drag, focus | 6 px, inset ring on focus only | prototype grip (`.chgrip`) | yes |
| Phone width | full screen, no border, no animation, back button 40×40 | full screen | same + 40×40 back, composer text `--fs-lg` (no iOS zoom) | yes |
| Tip card | `margin:0 12px 10px` under the header; `10px 2px` in the composer | shared `.tipcard` margins | prototype margins (`.chatp .tipcard`) | yes |

## Conversation list

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Header `.cphead` | flex, space-between, gap 8, padding 14 12 10 16; `h1` 17 | `.chhead` 10 12, h2 16, 56 min height | `.cphead`, `h1` `--fs-lg` (16) | yes (17 → 16 snapped) |
| Close button | `btn ib ghost sm`, `I.x` 15, title "Close chat" | ghost icon 32, x 18 | `btn ghost icon sm`, x 15, title | yes |
| Row `.crow` | button, margin 1 8, width calc(100% − 16), padding 10, radius 10, gap 10, centre; hover `--hov`; bg transition .15s | `.chrow` 8 padding, radius `--r-ctl`, gap 10 | prototype values, radius `--r-card` | yes |
| Avatar | `.ag.s36` (36, 12 px initials, `--agent-bg`/`--agent-ink`, radius 8) + `.pres` | `.agav` 32, `--agent-bg`, status dot 9 px | `.av.agent.s36` + `.pres` | yes |
| Presence dot `.pres` | 10 px, `--line2`, 2 px `--panel` ring, `.on` `--ok-dot`; online only | 9 px; online green, paused amber, else grey | 10 px, green online, grey otherwise | yes |
| Name line | `b` 14, ellipsis; time `t1 muted` right (`ago()`: now, 5m, 3h, 2d) | name only | name `--fs-md` + relative time | yes |
| Preview line | `t2 muted ell`; "You: …", "You sent a file" / "Sent a file"; no message → "Ana’s agent"; typing → `.typingtxt` italic `--sub` "typing…" | "File", working line or state | prototype copy; typing italic | yes |
| Unread | `.badge.b`: 11 / 600, padding 1 7, radius 10, lh 16, `--acc-bg` / `--acc-text` | `.nbadge2` (`--hov2` / ink) | `.badge` prototype colours | yes |
| Empty (no agents) | `.estate` padding 28 16, eico `I.chat`, "No conversations yet", "Connect an agent and you can message it here.", `btn pri` + plus "Connect an agent" | same text, no icon in button | prototype, plus icon 15 | yes |
| Empty (no messages yet) | — (prototype lists every agent) | estate | estate, prototype padding | kept (SPEC §11c) |

## Conversation header

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| `.chead` | flex, gap 10, padding 12 12 12 14, 1px `--line` bottom, `--panel` | `.chhead` 10 12 | prototype (`.chead`) | yes |
| Back `.mback` | 34×34, radius `--r-ctl`, margin −4 0 −4 −6, `I.back` 15, hover `--hov`; label "Back to chats" | ghost icon, chevron rotated | prototype | yes |
| Avatar | `.ag.s30` + `.pres` | 32 | `.av.agent.s30` + `.pres` | yes |
| Name | `b` 14.5, ellipsis | 600 | `--fs-card` | yes |
| Status line | `t1 muted ell`: "Online", "Paused", "Not connected yet", "Will see this next time it runs", capped head | `small` 12.5 | `t1` (`--fs-xs`) | yes |
| Working | `.wdot` 7 px pulsing + "Working on" + card link (`.ctxlink`, `--acc-text`, underlined) + " · note" | "●" glyph + plain link | `.wdot` + `.ctxlink` | yes |
| `.wdot` colour | `--work` (prototype layer only) | — | `--ok-dot` | kept (no `--work` in design/tokens.css) |

## Thread

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Scroller `.msgs2` | padding 12 10 8 (panel); `.cin` padding 0 12 (`--sb-gap`) 0 2, column | `.chmsgs` 12 14 | prototype | yes |
| Day separator | 11.5 / 500 `--mut`, gap 12, margin 20 0 8, 1px rules | margin 16 0 10 | prototype margins | yes |
| Row `.mrow` | gap 8, margin-top 3; first of a group (`gtop`) 16; no rule between rows | `.chm` 16 / grouped 3 | prototype, scoped to `.chatp` so the members-list `.mrow` rule (border, padding) doesn't leak in | yes |
| Grouping | same sender, < 5 min, same day; `gtop` / `gbot` both ways | only "grouped with previous" | `gtop` + `gbot` (`chat.tsx` `same()`) | yes |
| Avatar slot | `.avslot` 26 (panel), avatar 26 / 10 px, only on `gtop` | 32 avatar, 40 px indent | prototype | yes |
| Column `.mcol` | gap 3, max calc(100% − 34); mine 88% | max min(75%, 520) | prototype | yes |
| Bubble `.bb` | padding 8 12 (panel), radius 18, 14.5 / 1.45, pre-wrap, `--bub-in` / ink; mine `--bub-me` / `--bub-me-ink`; no shadow | 8 14 | prototype | yes |
| Bubble corners | agent: top-left 6 when not `gtop`, bottom-left 6 when not `gbot`; mine: top-right / bottom-right | only the top corner | all four | yes |
| Time + copy `.mmeta` | height 0, opacity 0 → 22 px / 1 on row hover or focus (.15s); 11 px `--mut`; mine reversed; copy `.mcopy` 22×22, radius 5, `I.dup` 13, hover `--hov2` | time + "Copy" text link, always visible on touch | prototype (`.mmeta`, `.mcopy`, new `dup` icon) | yes |
| Delivery `.mtime.mstat` | 11 px `--mut`, padding 2 4 0, lh 1.3, mine right; "Sending…" at .6 opacity | `small` | prototype | yes |
| Reference chip `.mref` | 8×12, 1px `--line2`, radius 14, `--panel`, 13 px, `--shc`; icon `.mri` 14 `--mut` (card `I.list`, decision `I.ask`); `b` mono 12 `--sub`; title `--sub`; hover `--line-strong` | `.chchip` pill 2×8 | prototype (`list` icon added) | yes |
| Board ref | colour square `.bsq` + board name + "Board" | board icon | board icon | kept (no board colour in the message payload) |
| "Viewing" `.mctx` | `I.eye` 12, "Viewing", link `--mut` → ink on hover; 11.5; right for mine | "Viewing PAY-1" plain | prototype (`eye` icon added) | yes |
| Image `.mimg` | 280 wide, max 240 tall, 4/3, radius 16, `--bub-in` | `.chfile` with image | prototype | yes |
| File `.mfile` | 280, padding 10 12, gap 12, radius 16, `--card`, 1px `--line`; hover `--line-strong` + `--sh1`; type tile 34×38 with `FT_IC` icon + 7.5 px extension; name 220 max + size | 40×40 grey extension tile, name only | prototype layout, `FT_IC` paths, size (`fsize()`) | yes |
| File tile colours | per type hex (`#DC2626` pdf, `#0E9F6E` image…) mixed 12 % (20 % dark) into `--card` | — | `--bad-*`, `--ok-*`, `--warn-*`, `--agent-*` pairs as on the card | kept (no hex; tokens) |
| Links an agent sends | — (SPEC §11d item 21; no prototype design in chat) | `.aglinks` | unchanged, aligned with the bubble side | n/a |
| System line `.chatsys` | centred 11.5 / 500 `--mut` between 1px rules, margin 12 0 8, text max 80 % (takeover "Now replying from …", "was told …") | small muted paragraph | prototype | yes |
| "Messages older than 12 months are deleted." | wording only (Settings › Data, "Kumiban says so where it was") | `.gone` centred line | `.chatsys` line | yes (styled like the prototype's system lines) |
| Typing bubble | `.typingrow` `gtop gbot`, avatar, `.bb.typing` 12×14, gap 5, dots 7 px `--mut` 80 %, `dotBounce` 1.1s, delays .14/.28; pops in with `typIn` .22s | dots 6 px, own `tdot` keyframes, outside the scroller | prototype, inside `.cin` | yes |
| Progress note `.waitinfo` | 12 / 1.4 `--mut`, max 320, padding 4 4 0; note `--sub`; clock tabular; lines at 5 s, 15 s, 2 min | same copy, `small` | prototype (`w1`/`w2`/`w3`) | yes |
| 2-minute line | prototype keeps the 15 s line visible next to it | 15 s line hidden after 2 min | app behaviour | kept (app behaviour unchanged) |
| New message pill `.newbelow` | bottom 92, ink on `--bg`, 12.5 / 600, 7×14, pill, `--sh2`, `I.chev` 12, `typIn` | `btn sm` "New message ↓" | prototype | yes |
| New conversation `.chatempty` | margin 18vh auto 0, gap 6, `ag s36`, `b.t4` 16, two `t2 muted` lines, starters `.chipbtn` 30 tall pill 13 px `--sunk` | `btn sm` starters, 32 padding | prototype | yes |
| Message motion | new rows: `bubIn` .26s (mine, origin bottom right) / .28s (agent, bottom left), children staggered .04/.08 s, avatar `swapIn` .2s; rows already there don't animate | every row animated on every mount | prototype; only rows that arrive while open | yes |
| Reduced motion | all of the above off; composer and send transitions off | rise off | same list | yes |

## Composer

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Frame `.composer` | padding 8 10 12 (panel) | `.chfoot` 8 12 12, top border | prototype, no border | yes |
| Box `.cbox` | flex end, gap 0, 1px `--line2`, radius 22, padding 4, `--panel`; focus-within `--acc` border + 3 px `--acc` 18 % ring; .15s | separate `.in` textarea and buttons | prototype pill | yes |
| Attach buttons | `.attach` 30×30 round, `--mut`, hover / open `--sunk` + ink; `I.clip` 16 then `I.hash` 16; second −2 px | "#" text and plus icon in ghost buttons | prototype order and icons (`hash` icon added, `clip` path corrected) | yes |
| Textarea | 14 / 20, padding 7 0 7 6, max 140, no outline, placeholder "Message <agent>" | `.in`, "Message <agent>…" | prototype | yes |
| Send `.send` | 34 round `--acc` / `--acc-ink`, `I.send` 16; empty: .35 opacity, scale .88; hover brightness 1.08; active .9; .16s / .2s spring | `btn pri icon`, chevron rotated, .45 | prototype (`send` icon added) | yes |
| Staged chips | `.staged` gap 6, margin 0 0 8; `.chipbtn` `--sunk` radius 6 5×10 13; refs `.refstage` `--acc-bg` with icon, mono code, title; × `.addc` | `.chchip` pills | prototype | yes |
| Offline / paused / not connected / capped note `.offnote` | flex gap 8, 8×12, radius 10, `--sunk`, `--sub` 13, `I.info` 15 `--mut`; one note | `.chnote` small, capped note separate | one `.offnote` | yes |
| "<agent> sees …" `.ctxauto` | 12 `--mut`, `I.eye` 13, `b` 600 `--sub`, × `.ctxx` 20×20; off: .8 opacity + "Share" `.ctxlink` | small muted line, ghost × button | prototype | yes |
| Answer line `.ansline` | 12, gap 7, `--mut` (`.live` `--sub`), `.livedot` 8 px with 3 px glow / `.off` `--line2` | "●" glyph | prototype | yes |
| "To <project> <branch> ▾" | `.tosel` 24 tall, 12 px, radius 6, chevron 12 `--mut`; menu above; side by side with "● Live now · replies in about…" | same; the pill overlapped the status at panel width | one flex line: the pill shrinks first (its branch, down to nothing; the board name keeps up to 150 px), then the status ellipsizes; same row for live, ended, offline, paused and capped | yes |
| # picker `.refpop` | pop above the composer, min(420, 100 %), max 360, padding 4; search field; `.lbl` groups; rows icon + mono code + muted title; active `--hov2` | `.chpick` card with `.in` | prototype | yes |
| Drop zone | `.dropzone` dashed `--acc` overlay while dragging | none (drop still works) | `.dropzone.on` over the whole panel while files are dragged over it; a drop anywhere stages them (`chat.tsx`, `chat.css`) | yes (1.3.2; design check chat › drop zone) |

## Board proposal card (layer p11)

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Card `.prop` | margin 8 0 10 38, padding 12 16, `--panel`, 1px `--line`, 3 px `--warn-dot` left (answered: `--line2`), `--r-card`, max 520 | same | same | yes |
| Tag | `.dtag` (pending, `--warn-bg`/`--warn-ink`) or `.ntag`, `I.ask` 13, 12 / 600 | same | same | yes |
| Time / prefix / expiry lines | `t1 muted` (11.5) | `small` (12.5) | `t1` (`--fs-xs`) | yes |
| Reason | `p.t2`, ink | `--sub` | ink | yes |
| Lists | `chip c-n`: 11 / 600, 2×8, radius 6, `--sunk` / `--mut` | app `.chip` pill 22 tall, 12 / 500, `--sub` | prototype chip (`.prop .chip.c-n`) | yes |
| Buttons | Create board `sm pri`, Edit first `sm`, Decline `sm ghost` | same | same | yes |
| Decline form | label "Tell <agent> why (optional)", `in sm`, Decline `sm danger`, Cancel `sm ghost` | same | same | yes |
| Created / declined / expired / closed | `.propres` top rule, icon 15 (`I.chk` green / `I.x` / `I.info`) | same | same | yes |
| Declined copy | "You declined it: “reason” <agent> was told." (no full stop after the quote) | with full stop | app copy | kept (prototype typo; e2e checks the app copy) |
| Free-plan note `.propnote` | `--sunk`, radius 8, 8×10, `I.info` 15, Upgrade `btn sm` | same | same | yes |
| Edit first dialog | modal narrow, padding 16 20 20, gap 12; hints `t1`; × and + icons 15 | dialog default padding; hints 12.5; icons 14 | prototype | yes |

## Spending limit (layer p10)

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Header | "Spending limit reached · back around 18:08" in the status line | same | same | yes |
| Note | `capNote()` in `.offnote` (owner first name, reset time in `b`, quoted note muted) | `.chnote` | `.offnote` | yes |
| Agents page chip `.capchip` | inline-flex, gap 4, margin-top 2, 12 `--sub`, 6 px `--mut` dot, "Spending limit · back 18:08" | same | same | yes |

## Agents page

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Heading | eyebrow (workspace name), `h1` margin-top 4, `p.t2 muted` margin 6 0 0 "Everyone's agents in this workspace. Message any of them to ask what they're doing."; header aligned to the bottom | h1 + other line | prototype | yes |
| Connect button | `btn` (not primary) + plus "Connect your agent" | `btn pri` | `btn` + plus 15 | yes |
| Address box `.addrbox` | `.box` gap 10; title `t2` bold + "The same for every workspace" `t1 muted`; `.snip` `--sunk` radius 8, 8×10, mono 13, ellipsis, Copy `btn sm ghost`; "Claude Code" `t1` bold; `ol` padding-left 20, gap 6, 13; command inline `code`; "Other agents (Cursor, Codex, ChatGPT…): Connect an agent" `t1 muted` + `.lnk2` | `.connbox` with snippet blocks and Copy buttons | prototype | yes |
| `.lnk2` | `--acc-text`, 500, no border (first definition; the later link-card `.lnk2` belongs to card links) | `.linkbtn` | link style | yes (prototype cascade conflict noted) |
| Search + filter | `.in` 0 1 280; `.seg` "All · 4" / "Mine" (ink when on) | `.tabs` underline tabs "All"/"Mine" | `.seg` with count | yes |
| Table | `.box` padding 0; `.tbl.agtbl` on `--panel`; th 11 / 600 uppercase .05em `--mut` 9×12; td 10×12 13, 1px `--line`; first column padding-left 18 | card list `.agrow` | table (`agents.tsx` `Directory`) | yes |
| Agent cell | `ag s30`, name bold, client `t1 muted`, capped chip | 32 avatar, "client · owner", working line, status pill | prototype | yes |
| Owner cell | `av s22` in the person's colour + name | in the agent line | owner column, initials on `--sub` | kept (agents API has no member colour) |
| Boards cell | up to 3 `chip c-n` buttons (boards of its cards), "+N" | — | boards of its sessions and current card | kept (no per-agent card boards in the API) |
| Actions | `btn sm` "Message" (`I.chat`) + "Manage" (hidden placeholder for others), right, gap 6, nowrap | row link to Manage | prototype | yes |
| 761–1000 px | Boards column hidden | — | same | yes |
| Phone | table rows stack, 12×14, actions full width | list | same | yes |
| Empty / no match / mine | `.estate` with eico (`I.bot` / `I.search`), titles, text, button | `h2` titles, no icon | prototype (`agent` icon is the app's bot) | yes |
| Status column | none in the prototype table | Online / Offline pill | removed from the row (still on Manage) | yes |

## Manage

| Element · state | Prototype (Settings › Agents › agent) | App before | App now | Fixed |
|---|---|---|---|---|
| Back | `btn sm ghost` "‹ Agents" | small text link "← Agents" | prototype | yes |
| Header | `ag s56` (radius 14, 17 px) with camera badge `.agcam` 22 round; `h2` name; `t2 muted` line: status dot + label · client · connected date · token ••••abcd | 44 avatar, link-style picture actions, status pill right | s56 + `.agcam`, Upload / Remove `btn sm` / `btn sm ghost`, one meta line | yes |
| Where | inside the Settings dialog | page `/app/agents/:id` | page | kept (SPEC §11d item 9: "Manage opens from the agent's row (`/agents/:id`)") |
| Sections | `.box` with `h3` 13 / 600 `--sub` | `.hbox` with `h2` | `.box` + `h3` | yes |
| Form | grid auto-fit minmax(220, 1fr), gap 14; labels `label.f`; Instructions full width with `sample` hint | stacked | grid | yes |
| Permissions `.perms` | bordered fieldset, radius 8, 10 14 12, gap 10 18, 13; legend `t2 --sub` 500 | borderless | prototype | yes |
| Boards it can see | one select ("Only <board>") | radio + checkboxes (several boards) | checkboxes in a `.perms` box | kept (app allows several boards; behaviour unchanged) |
| Buttons | Pause/Resume, Rotate token or "Connected by sign-in" chip + Disconnect, Remove (danger, trash), Save pri right | same minus the chip | with the chip | yes |
| Read-only | `chip c-n` "Only the owner or an admin can change this agent." | small muted line | chip | yes |

## Connect wizard

| Element · state | Prototype (`connUrlView`) | App before | App now | Fixed |
|---|---|---|---|---|
| Where | a pane of the Settings dialog | dialog over the Agents page | dialog | kept (SPEC §11d item 9: Connect opens from the Agents page) |
| Steps | "1 · Choose › 2 · Connect" at the right, 12.5 `--mut`, current ink 600; "‹ Back" `btn sm ghost` at the left | none | prototype | yes |
| Title / intro | `h2` "Connect an agent"; `t2 muted` "Your agent keeps running where it runs today. You add Kumiban's address to it, it opens your browser, and you approve it. No token to copy." | "Connect your agent" h1 | prototype | yes |
| Client tiles `.gtile` | grid auto-fill minmax(220), gap 8; tile 12 padding, gap 12, `--r-card`, `--card`; `.gico` 36 radius 10, 12 / 800 initials on `--agent-bg`; name 14 / 600, line 12 `--mut`; on: ink border + `--hov` | 3-column radio tiles, name only | prototype tiles with initials and lines (`GUIDE_META`) | yes |
| Board | "2. Which board will it work on?" max 420, sample hint | full width | max 420 | yes |
| Footer | `.lnk2` "Custom agent or no browser? Use a token instead" … Continue `pri` | Next + Cancel | prototype | yes |
| Address | `.box` "Kumiban's address · the same for every workspace" + `code.addr` (`--sunk`, radius 6, 13) + Copy (copy icon) | label + snippet | prototype | yes |
| Steps list `.gsteps` | gap 16; `.gn` 24 round, 12 / 700, ink on `--card`; file label mono `t1`; `.code` with Copy at top right | numbered `ol` | prototype | yes |
| Code block `pre.diff` | `#111522` on `#D6DAE3` | `--sunk` | `--sunk` / ink, 1px `--line` | kept (hard-coded colours in the prototype; no token) |
| Client copy | `urlGuide()` steps per client | `CLIENTS` (docs/connect-your-agent.md) | `CLIENTS` | kept (matches the docs) |
| Live box `.connlive` | `.box` row gap 10; waiting: `.spin` 16 + "Waiting for the agent to sign in…"; connected: `.ok` green tint, `.okc` 24 green tick, "Connected · <name>", Message it (`I.chat`), Done pri | `.live` soft box | prototype | yes |
| `.okc` tick colour | `#fff` | — | `--card` | kept (no white token) |
| Token path | separate 3-step token wizard (name, owner, perms) | one step: create, token, setup, REST | same frame: warn box with the token, numbered steps, live box | partly (app flow unchanged) |

## Left on purpose

- **No `--work` token**: the "Working" dot uses `--ok-dot`, as elsewhere in the app.
- **File-type and code-block colours** are hex in the prototype; the app uses the token pairs the card already uses.
- **Manage is a page** (SPEC §11d item 9) and lets an agent see several boards; the prototype is a Settings pane with one board.
- **Agents table data**: the prototype lists the boards of the agent's cards and the owner's colour; the agents API has
  neither, so the app shows the boards of its sessions and current card, and a neutral owner avatar.
- **Copy**: the declined line keeps its full stop; the 2-minute wait line replaces the 15-second one; client setup
  steps follow `docs/connect-your-agent.md`.
- **Prototype screens the app can't reach in a test**: proposal expired (7 days), closed (owner loses board rights) and
  blocked by the Free plan (billing off in e2e) and chat "paused". Their markup is the same `.propres`, `.propnote` and
  `.offnote` covered above. The drop zone is reachable since 1.3.2: the design check fires a file `dragenter` on the
  panel (chat › drop zone).

## Prototype vs SPEC (for a human)

- The prototype lists every agent in the conversation list; SPEC §11c adds a "No conversations yet / Pick an agent to
  message it." state when there are agents but no messages. The app keeps the SPEC state.
- The prototype's Manage sits in Settings; SPEC §11d item 9 says the Agents page row opens `/agents/:id`.
- The prototype's chat "last called Kumiban 14m ago" vs SPEC §11c "14 min ago": the app follows the SPEC.
- The prototype's later `.lnk2` rule (link cards) also matches the address box's "Connect an agent" button, which would
  render it as a bordered card; the app treats it as a link.
