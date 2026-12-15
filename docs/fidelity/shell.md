# UI fidelity: app shell, Home, Decisions, signed-out pages, shared primitives

> Since 2026-12-11 the prototype is the source of truth for visual design: its sizes and spaces are used as they are, not snapped (SPEC §11d items 12–14). Rows below marked "snapped" predate that; the measured design check (`docs/design-check.md`) is the current record.

Reference: `prototype/index.html`. Prototype values are the **final cascaded** values: the prototype stacks
many `<style>` blocks that override each other, so each value below is the last rule that wins for that selector, not
the first one you find. Its own tokens resolve as `--r1` 6, `--r2` 8, `--r3` 10, `--t1` 11.5, `--t2` 12.5, `--t3` 14,
`--t4` 16, `--t5` 21, `--sh1` `0 1px 2px rgba(16,24,40,.05)`.

App values cite the line *after* this change (`src/web/…`). "Fixed" = yes when the app now matches; "kept" = a
difference left on purpose (reason in the row or in "Left on purpose" below).

Spacing and type literals are snapped to the §11d scales (`--s-*`, `--fs-*`; SPEC §11d items 12–13), so a
prototype 7 px gap is `--s-sm` (8), 12.5 px text is `--fs-sm` (13), and so on. Where the snap visibly changes a
landmark size (auth title 24, dialog paddings 14/22, decisions detail paddings 18/22/28) the prototype number is kept.

Evidence: `e2e/fidelity-shell.spec.ts` writes `test-results/fidelity/shell/<screen>-{proto,app}-{light,dark}.png`
(1280×800) for home, account-menu, workspace-menu, sidebar-hidden, decisions, decision, signin, signup, verify,
forgot, reset, invite, welcome, plus onboarding (app only; the prototype opens it from a new workspace). CI uploads them
in the `fidelity` artifact from the `fidelity` CI job (on demand: a manual CI run with fidelity on, or the `fidelity` label on a pull request; docs/testing.md). The app side is seeded with the prototype's own sample data (`seedLikePrototype`).

## Shared primitives (every screen)

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Icon set: paths | `I` object, `sv()`; circles/rects | own simplified paths (home, decision diamond, chat, agent, board, gear cog, search, bell, lock, archive, kbd, star, share, trash, copy, clock, back, info, panel, out, code, dots, trello, mail, check, plus, chev, menu, x) | prototype paths, circles and rects written as path data (`ui.tsx` `P`) | yes |
| Icon stroke | 2 | 1.8 | 2 (`ui.tsx` Icon) | yes |
| Icon size in icon buttons | 16 (small 15) | per call (often 18) | CSS 16 / 15 (`base.css:35`) | yes |
| Nav and menu icon size | 15 | 16–18 | 15 | yes |
| `.btn` height · padding · gap | 32 · 0 12 · 7 | 32 · 0 12 · 7 | 32 · `--s-lg` · `--s-sm` (`base.css:26`) | yes (gap snapped) |
| `.btn` font | 13 / 500 | 13 / 500 | `--fs-sm` / 500 | yes |
| `.btn` background · border · shadow | `--card` · 1px `--line2` · `--sh1` | no shadow | `--sh1` | yes |
| `.btn` hover | border `--line-strong` | same | same | yes |
| `.btn` active | scale .975 | same | same | yes |
| `.btn` transition | bg, border, colour, shadow .14s; transform .12s ease | transform, border, bg only | all five, `--fast` | yes |
| `.btn.pri` | `--acc`, weight 600, no shadow; hover acc 88% → ink | weight 500 | 600, no shadow, hover border follows | yes |
| `.btn.ghost` | transparent, text `--ink`, no shadow; hover `--hov`; active `--hov2` | text `--sub`, no active fill | text `--ink`, active `--hov2` (`base.css:31`) | yes |
| `.btn.sm` | 28 tall, padding 0 10, 12.5 | 0 8, 12.5 | 0 `--s-md`, `--fs-sm` | yes |
| `.btn.sm.icon` width | 30 (`.btn.sm.ib`) | 32 | 30 (`base.css:34`) | yes |
| `.btn.big` | 44, 14.5, full width, centred | 44, 14.5 | 44, `--fs-md` | yes (snapped) |
| Solid danger button | `.btn.danger.pri`: `--bad-solid`, white | `.danger.solid`, `--acc-ink` | same class, no shadow (`base.css:32`) | yes (white → `--acc-ink`, no token for white) |
| `.btn[disabled]` | opacity .45, not-allowed | .5, no pointer events | kept .5 | kept (SPEC §10 "Disabled: 50 % opacity") |
| `.in` | 1px `--line2`, `--r-ctl`, `--card`, 7×10 padding, 14 | 36 tall, 0 10 | 36 tall (same box as 7 px + 14/1.45), `--fs-md`, `--s-md` (`base.css:40`) | yes |
| `.in` hover / focus | `--line-strong` when not focused / `--acc` + `--ring` | hover also while focused | `:hover:not(:focus)` | yes |
| `.in` transition | border .14, shadow .18 ease, bg .14 | border, shadow .22 | prototype timings | yes |
| `label.f` | gap 5, 12.5, `--sub`, 500 | same | gap `--s-sm`, `--fs-sm` | yes (snapped) |
| Password show/hide `.pwt` | 12.5/600 `--sub`, 6×8, radius 6, hover `--hov` + ink | 5×8 | `--s-xs` `--s-sm`, hover ink | yes |
| Checkbox / radio | native, `accent-color: --acc` | same | same | yes |
| Toggle (switch) | — (settings only, other area) | — | — | n/a |
| Custom select `.xmenu` | as `.pop`: radius 12, padding 6, popIn | radius 12, scale-in | `--r-menu`, `--s-xs`, popIn .16 (`base.css:55`) | yes (radius → SPEC item 14) |
| Select rows | `.it` 34 min, 8×10, 13, radius 8, gap 10 | 7×10, radius 6, gap 8 | prototype values (`base.css:65`) | yes |
| `.pop` menu surface | `--card`, no border, radius 12, `--sh2`, padding 6, origin top-left | same but scale-only motion | `--r-menu` (10 / Crisp 6 / Warm 14), `--s-xs` (`base.css:70`) | yes (radius per SPEC item 14) |
| `.pop` motion | popIn .16s: from −6 px, .98, fade | scale .97, `--fast` | popIn .16s | yes |
| Menu item `.it` / `.mi` | flex, gap 10, 8×10, radius 8, 13, min 34, icon `--mut`; hover `--hov`; on `--hov2`; focus `--sunk` + inset 1.5 `--acc`; danger `--bad-ink` | 7×10, radius 6, 13.5, no min | prototype values (`base.css:72-75`) | yes |
| Menu label `.lbl` | 6×10, 11.5, `--mut` | `.mh` uppercase 12 | `.pop .lbl` and `.pop .mh` both prototype | yes |
| Menu divider | 1px `--line`, 6 px margin | same | `--s-xs` | yes |
| Menus on phones | floating sheet 8 px from edges, radius 16, max 70dvh, z 120 | full-width bottom sheet, top corners only | prototype layout (`polish.css:84`) | yes |
| Menu shadow on phones | `0 -8px 40px rgba(0,0,0,.25)` + ring | `--sh2` | `--sh2` | kept (no token; never a raw colour) |
| Dialog surface | `.modal`: `--panel`, `--r-dlg`, `--sh3` | `--sh2` | `--sh3` (`base.css:85`) | yes |
| Dialog backdrop | `rgba(15,17,24,.5)` both modes, fades in .18s | ink 40 % (light grey in dark mode) | `--scrim`, fadeIn .18s | yes |
| Dialog motion | modalIn .26s spring: from 10 px, .97 | rise `--med` | modalIn .26s `--spring` | yes |
| Dialog header `.mh` | 14×22, border `--line`, title `<b>` 14 bold ink, close = ghost icon | 16×24, h2 16 | `--s-xl` `--s-3xl`, h2 `--fs-md` 700 (`base.css:88`) | yes (padding snapped) |
| Dialog body | 22 padding, 14 gap | 24 / 16 | 24 / 16 | kept (snap of 22/14) |
| Dialogs on phones | bottom sheet radius 16 16 0 0; wide ones full screen | same | same | yes |
| Toast frame | ink bg, `--bg` text, 8 8 8 16, radius 8, 13, min 40, gap 12, `--sh2` | 10×16, radius 10, 13.5 | prototype values (`base.css:97`) | yes |
| Toast action | tinted button (bg 16 % → 26 % on hover), 600, 6×12, radius 6 | underlined text | prototype button (`base.css:95`) | yes |
| Toast motion | toastIn .3s spring from 16 px, .96 | 260 ms custom spring | toastIn .3s `--spring` | yes |
| Toasts on phones | 12 px from the sides and bottom | 12 sides, 24 bottom | 12 / 12 | yes |
| Tooltip `.tipi` | ink bubble, 12/500, 7×10, radius 8, max 240, `--sh2`, fade .16 + spring | native `title` only | `.tipi[data-tip]` (`base.css:125`), used on Decisions title, Context, Options | yes |
| Avatar `.av` (person) | 26 default, round, initials 10/600 white, hover spring scale | 28, 11.5 fixed | 26, initials 40 % of size (SPEC item 12) (`base.css:104`, `ui.tsx` Avatar) | yes |
| Avatar initials colour | `#fff` in both modes | `--acc-ink` (dark in dark mode) | `--acc-ink` | kept (no white-in-both token; flagged) |
| Agent chip `.ag` | rounded square radius 8, `--agent-bg` / `--agent-ink` | round with the person colour | `Avatar agent` → `.av.agent` (`base.css:105`) | yes |
| Workspace square `.wsq` | 26, radius 6, 12/700 | 22, radius 6 | 22 default, 26 in the switcher | yes |
| Empty state `.estate` | max 360, 40×24, icon tile 44 radius 12 `--agent-bg`, icon 20, floaty 3.2s | max 380, `--sunk`, 4 s | prototype values (`base.css:110-111`) | yes |
| Reduced motion | every animation off | same | same | yes |

## App shell

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Sidebar box | 236, `--bg`, border-right `--line`, 14×12, gap 2, sticky full height | same | tokens (`shell.css:5`) | yes |
| Logo row `.slogo` | 2 6 14; mark 22 + "Kumiban" 16/700, −.01em, gap 9, heading font; the logo is a `<button>` that keeps the browser's 1px 6px padding, so the mark starts 6 px further in | mark 24, 2 8 10; no inner padding (6 px left of the prototype) | prototype values plus `.slogo .logo{padding:1px var(--s-xs)}` (`shell.css:6-8`) | yes |
| Workspace switcher `.wsbtn` | `--card`, no border, ring `0 0 0 1px --line`, radius 8, 8×10, gap 10, margin-bottom 12; hover `--sh1`; press .975 | 1px border, 7×8, margin 8 | prototype values (`shell.css:8-9`) | yes |
| Switcher square | 26, 12/700 | 22 | 26 | yes |
| Switcher text | name 12.5 bold, role 11.5 `--mut` | 13.5/600, 12 | `--fs-sm` 700 / `--fs-xs` | yes (snapped) |
| Switcher chevron | 12 | 14 | 12 | yes |
| Switcher menu | `.pop` + "Workspaces" label, 22 px squares, check on current, Create workspace, Workspace settings | no label | label added (`pages/shell.tsx` Sidebar) | yes |
| Switcher "new in another workspace" dot | dot when another workspace has new decisions | none | 8 px `--acc` `.wsnew` before the chevron, from `GET /api/me/decisions/summary`; "N new" per workspace in its menu | yes (1.3.2; design check shell › news in another workspace dot) |
| Nav item | 34 tall, 0 10, radius `--r-ctl`, 14/500 `--sub`, gap 10, icon 15 `--mut` | icon 18 | 15 px icons, `--mut` (`shell.css:14-16`) | yes |
| Nav hover | `--hov` + ink; icon spring-scales 1.08 | no icon motion | icon scale `--spring` | yes |
| Nav active | `--hov2`, ink, ring `--sh1, 0 0 0 1px --line`, icon ink | no ring, icon `--sub` | prototype (`shell.css:17`) | yes |
| Nav active bar | 3 px ink bar in the gutter (left −10), radius 0 3 3 0 | at left 0, radius 2 | gutter bar; grows in (SPEC §10 motion) (`shell.css:18`) | yes |
| Warm theme active nav | `--hov2`, ink, bar shown | bar hidden | bar shown | yes |
| Nav badge (Decisions, Chat) | `.badge.b`: 11/600, 1×7, pill, `--hov2` ink, hover spring 1.06 | 18 px circle 11/700 | prototype (`decisions.css:36`) | yes |
| Chat nav panel icon | rect + divider + filled right pane (opacity 0 → .35 when open); hidden until hover, .7 on touch | panel outline, .5 on touch | prototype SVG and opacities | yes |
| Boards header `.cap` | chevron first, then "Boards", 11.5/600 `--mut`, 16 8 6, hover ink; closed chevron −90° (.2s) | uppercase 12, chevron after | prototype (`shell.css:21-22`, `boards.tsx`) | yes |
| New board `+` | ghost icon 24×24, `--mut`, margin-top 10, icon 15 | 28×28 | 24×24 (`shell.css:23`) | yes |
| Board row | `.nav.bnav`: square dot 8 radius 2, name, star slot 22 | 10 px dot radius 3, lock icon | 8 px dot radius 2, lock removed from the row (still in its name for screen readers) | yes |
| Board row star | filled `--warn-dot` (amber) 14, both themes | outline; then grey, because `.nav svg` sets `--mut` | filled `--warn-dot` 14 in every nav state (`shell.css`, `.nav .staron svg`) | yes |
| Board row ⋯ menu | on hover, replaces the star | none | `BoardMini` in the star's 22 px slot, on hover, focus or open; floats beside the sidebar, a sheet on phones (`boards.tsx`, `shell.css`) | yes (1.3.2; design check shell › board menu button, sidebar board menu) |
| Board rows motion | fade up 18 ms apart | rise on sidebar children | fadeUp 18 ms (`polish.css:14-17`) | yes |
| Empty Boards | "No boards yet." 4 10 8 | 4 10 | `--s-2xs --s-md --s-sm` | yes |
| Collapse sidebar | `[` and a top-bar toggle that is always there ("Hide/Show sidebar") | toggle only while hidden | always shown on desktop, `aria-expanded` | yes |
| Top bar | 56, `--panel`, border `--line`, 0 20, gap 12 | same | tokens (`shell.css:30`) | yes |
| Top logo | shown only while the sidebar is hidden (and on phones) | phones only | also when hidden | yes |
| Search field | wrapper flex 1 1 200, max 480, margin-left 8; field 34, `--bg`, border `--line`, 13.5 `--mut`, icon 15; hover `--card` + `--line2`; focus `--acc` + ring; ⌘K on hover/focus only | max 380, icon 16, text "Search" | wrapper `.sbox`, "Search <workspace>", icon 15 (`shell.css:34,114`) | yes |
| Search field, Warm | pill | rounded | pill | yes |
| Right group | gap 10: chat, bell, avatar 30 | gap 12, avatar 32 | `.tright` gap `--s-md`, avatar 30 | yes |
| Chat button | ghost icon; on = `--hov2` | aria-pressed only | `.chtop.on` | yes |
| Chat unread dot | 8 px `--acc`, ring 2 `--panel`, top/right 6 | chat.css (other area) | unchanged | n/a |
| Bell | other area | — | unchanged | n/a |
| Account menu | 280 wide: name (ink, bold) and email as a label, divider, "Theme" + 5 preview tiles, divider, Settings, Keyboard shortcuts `?`, Source code "FSL", Sign out | 260; avatar row; Profile item; 2-letter swatches; divider before Sign out | prototype order and tiles (`pages/shell.tsx` AccountMenu, `shell.css:44-50`) | yes |
| Theme tiles | `.thsw`: preview 30 tall (sidebar strip + page + accent + 2 cards), label 11.5; on = ink border + `--hov` | letters in squares | prototype tiles; preview colours are each theme's own values | yes |
| Page transition | content fades in .2s on each route | none | `.main>*` fadeIn .2s (`polish.css:13`) | yes |
| Main padding | 20 24 40, gap 16 | 24, gap 16 | `--s-2xl --s-3xl 40` | yes |
| Page title | 21/700, −.015em, 1.2 | 21 | `--fs-h1` (22, Warm 24) | yes (token) |
| Docked panel frame | fixed right, `--panel`, border-left `--line`, 320 → 60vw (400 default), z 56, cpIn .18s (12 px + fade); phones full screen, no motion | same box, z 40, no motion | z 56 + cpIn (`shell.css:194-196`) | yes |
| Phone drawer | 280, from −105 %, .22s, scrim | min(280, 85vw), −100 %, ink-40 scrim | 280 (max 85vw), −105 %, `--scrim` fading in | yes |
| Phone top bar | 0 12, icon buttons ≥ 40 | same | same | yes |

## Home

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Header | eyebrow (workspace, 12.5 `--mut`), "Home" (margin-top 4), primary "New board" with + on the right | "Home" only | eyebrow + title + New board (`pages/shell.tsx` Home, `shell.css:53-54`) | yes |
| Get started box | `.box.gs` 16×18, gap 6; "Get started · 1 of 3" 13/600 `--sub`; "Hide" quiet link | h2 + count + ghost button | prototype | yes |
| Progress bar | 4 tall, radius 2, `--sunk`, accent fill, width animates | 6 tall | 4 (`shell.css:59`) | yes |
| Step row | button, 10×8, gap 12, radius 8, title 13.5/600 + line 12.5 `--mut`, chevron right; hover `--hov` + 2 px slide | text + link | prototype rows with the prototype lines (`shell.css:60-66`) | yes |
| Step done | struck-through `--mut`, green check circle 20, disabled | 18 circle | 20 | yes |
| Decisions box `.wbox` | header button: chevron, amber decision icon 13, "Decisions waiting on you" 14.5, count, "N new" tag, "Oldest waiting …" when closed; hover `--soft` | icon tile, inline count | prototype header (`decisions.tsx` HomeDecisions, `decisions.css:142-152`) | yes |
| Header hover | `--soft` | none | `--hov` | yes (SPEC §10 rows use `--hov`) |
| Rows | `.drow` 12×16 with border, dot, avatar 26, title + "asker · ref · board", age right | inline row | prototype layout | yes |
| Row title weight | 13.5, 500 `--sub`; unread 650 ink | 500 for every row (the unread rule targeted list rows only) | unread 650 ink (`decisions.css:28`) | yes |
| Rows motion | list opens (secOpen .22s), rows fade up 30 ms apart | none | secOpen + fadeUp | yes |
| Footer | "Show N more" when more than 3 wait, and "All N in Decisions →" when some are hidden, else "Open Decisions →" (prototype logic) | link button + link | same logic and copy; the first run showed "Open Decisions" only because 2 decisions waited | yes |
| Nothing waiting | box hidden | box with a line | kept the line | kept (SPEC §7 empty state "Nothing is waiting on you") |
| Section titles | 12.5/600 `--mut` ("Starred boards", "All boards · N") | 16 h2, no count | `.hsec` + count (`shell.css:55`) | yes |
| Board grid | auto-fill min 250, gap 12 | min 200 | 250 (`shell.css:68`) | yes |
| Tile | `--panel`, 1px `--line`, radius 10, `--sh1`, no band; hover `--shc2`, border transparent, −2 px; .2s | `--card` shadow only, −1 px | prototype (`shell.css:69-70`) | yes |
| Tile body | 16 padding, gap 6; name 16 bold with a 10 px square, lock 13 | 12×16, 14/500 | prototype (`shell.css:71-72`) | yes |
| Tile decision badge | `.badge2.b-dec`: tinted amber 9 %, `--sub`, icon `--dec-ic`, "2 decisions" | "2 waiting on you" in amber text | prototype badge and copy (`shell.css:82`) | yes |
| Tile footer | "Updated …" / "No cards yet", avatars 22 overlapping −5 with a 2 px `--panel` ring, green "… working here" | avatars 20, −6 | 22, −5 | yes |
| Tile star | filled amber in the corner | inline outline star | corner `.tacts` | yes |
| Tile ⋯ menu | on hover | none | `.tmore` 28 px in the star's slot, menu 250 under it; the tile is a `.btw` wrapper holding the link and the button | yes (1.3.2; design check pages › tile menu button, home tile menu) |
| Tiles motion | fade up 35 ms apart | none | fadeUp (`shell.css:69`) | yes |
| Create board tile | own grid row, dashed, min 118, `--mut`, 13.5, + icon | inside the grid, 64 tall | own row, 118 (`shell.css:74`) | yes |
| Section order | decisions box → Starred boards → All boards (SPEC §7 Home lists the same) | decisions → Cards that need you → Recently opened → Starred → All | decisions → Starred → All → Cards that need you → Recently opened → Archived boards | yes |
| Recently opened | not in the prototype | tiles | prototype tile style, after the board sections | kept (uses SPEC `board_views`) |
| Cards that need you | not in the prototype or SPEC (DECISIONS.md 2026-12-08) | full list above the boards | after the boards, 5 shown, then "Show N more" (DECISIONS.md 2026-12-10) | kept, capped |
| Archived boards link | not in the prototype | ghost button | quiet link (`shell.css:84`) | kept (SPEC), restyled |
| Guest with no boards | `.empty` "You haven't been added to any boards in this workspace yet." | nothing | added | yes |

## Decisions page

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Layout | full-bleed split under the top bar; list 300–400 `--panel` with border-right; detail fills | page title + toolbar, then a bordered card | prototype split (`decisions.tsx` DecisionsPage, `decisions.css:5-20`) | yes |
| List header `.dhead` | 18 16 12, border-bottom, gap 12: "Decisions" 19 + info tooltip, tip card, filters | above the split | inside the list pane | yes |
| View picker `.dview` | full width, 38 tall, 14/600, border `--line2`, count pill 11/600 `--sunk`, chevron rotates open | large title-style button | prototype (`decisions.css:13-17`) | yes |
| Board filter | same height, side by side | small select | 38 tall, side by side | yes |
| Search | not in the prototype (top-bar search filters) | in the toolbar | under the filters | kept (SPEC §11c) |
| Row `.drow` | 12×16, border-bottom, gap 10; hover; selected `--sel` + inset 3 px ink bar (spring) | rounded 10 px rows with no dividers | prototype (`decisions.css:21-24`) | yes |
| Row dot | 7 px `--acc`, margin-top 9 | 8 px, 6 | 7 / 9 | yes |
| Row title | 13.5, 500 `--sub`, 2 lines; unread 650 ink | 13.5/400 ink | prototype (`decisions.css:27-28`) | yes |
| Row meta | "asker → To · Answered · REF" left, age right, 11.5 `--mut` | one line with the age inline | split line (`decisions.css:30`) | yes |
| Row avatar | 26, agents as `.ag` | person-style | agent chip | yes |
| No selection | `.estate` icon + "Pick a decision" / "N unread decisions" + line | inline text | prototype empty state | yes |
| Empty views | per SPEC §11c copy | same | same | yes |
| Detail header `.dhd` | `--panel`, 16 28 18, border-bottom, gap 6 | plain padding | prototype (`decisions.css:41`) | yes |
| Card link `.dcard` | mono ref 12 `--sub` + title 12.5 `--mut`, 3×6, hover `--hov` | "REF · title" text link | prototype (`decisions.css:44-46`) | yes |
| Header actions | "Chat about this" ghost sm (label hidden on phones), "Mark as answered", ⋯ 18 px `--sub` | Chat button under the meta line | moved into the header | yes |
| More menu | 200 wide; Mark as unread, Reopen, Open card, Copy link, Archive / Restore, divider, Withdraw (danger) | icons on two items | no icons | yes |
| Title | 21, 1.3, −.01em, heading font | 18 | `--fs-xl` (18) | yes (snapped 18–21) |
| Meta line | avatar 22, "**Asker** asked **To**" · age, then " · status" only when there is one; separators `--line-strong` | "· ·" (the menu-divider `.sep` class drew a line), "while working in <repo>", status always ("Open") | prototype; separators use `.dsep`, no repo in the line (`decisions.tsx` DecisionDetail, `decisions.css:49-54`) | yes |
| Status | open from an agent = "Agent paused" with an amber dot; resolved = green + check ("Resolved" / "Closed by the agent"); archived; open between people = none | "Open" with a grey dot; "Agent paused" only when an admin paused the agent | prototype | yes |
| Session line `.dsess` | "Asked in **repo · branch**" (mono) · "Handled in …", only for agents with a known repo | always when a session existed, "an unknown repository" without one | prototype; hidden without a repo | yes |
| Body | 22 28 padding, gap 18, max 980 | 16 24 | prototype (`decisions.css:56`) | yes |
| Sections | `.box`: `--card`, 1px `--line`, radius 10, 18 padding; h3 13/600 `--sub` | plain sections | boxes (`decisions.css:58`) | yes |
| Context header | "Context" + "from X" + info tooltip (agents) | "Context · from X ⓘ" | prototype | yes |
| Attachments | "Attachments · N" | "Attachments" | with count | yes |
| Options box | padding 0, header 14 18, table full width | plain table | prototype (`decisions.css:60-62`) | yes |
| Options table | headers 11 uppercase `--mut` .05em; cells 10×12 13; first column 18 left; selected row `--sel` | 12 headers, 7×8 cells | prototype (`decisions.css:78-82`) | yes |
| Recommended | "Recommended by agent" 11/600 `--ok-ink` | 11.5 `--mut` | prototype (`decisions.css:84`) | yes |
| Answer bar | border-top, 12×18; primary "Pick an option" / "Choose B" / "Send answer"; ghost "Go with the agent's pick (B)" only before you pick | small buttons, "Choose an option", secondary agent's pick | prototype sizes and copy | yes |
| Answered state | chosen row + "Chosen", green chip in Discussion | green answer box | kept the answer box | kept (same information; restyle needs a data-driven "Chosen" row; follow-up) |
| Discussion | `.box`, gap 16; message: avatar 30, name + time 12 `--mut`, bordered bubble 8×12 with `--sh1`; system lines 12.5 `--mut` | avatar 24, plain text | prototype (`decisions.css:94-96`) | yes |
| Comment box | `.cform`: 40 px, grows to 92 on focus or with text, no resize; primary "Comment" + "⌘Enter" appear then; placeholder "Write a comment… <agent> will reply"; "No comments yet." | bare resizable textarea, always-visible disabled "Comment" | prototype (`decisions.tsx` Discussion, `.dcform`); the attach button is left out (decision comments take no files) | yes |
| Phones | list or detail; back button 40×40 in the header; title 18; header 12 16 14 | chevron rotated | prototype back button and paddings (`decisions.css:126-135`) | yes |
| Options on phones | table becomes stacked rows with "Column: value" | scrolls sideways | stacked rows, CSS only (`decisions.css`, ≤ 760 px) | partly (1.3.2: rows match, design check pages › decision options (phone); the "Column:" prefixes need a `data-l` on each cell in `decisions.tsx`, and the detail's phone gutter is 16 against 28, on the allow-list) |

## Signed-out pages and onboarding

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Page | centred, 40×16, `--bg` | same | same | yes |
| Card `.acard` | 400, `--panel`, border `--line`, radius 16, `--sh1`, 32, gap 16 | `--shc`, rise motion | `--sh1`, fade-in like every view (`auth.css:4`) | yes |
| Form spacing | 14 between fields | 12 | 14 | yes |
| Logo | mark 28 + "Kumiban" 18/700, gap 10 | same | tokens | yes |
| Title | 24, −.02em | same | same | yes |
| Subtitle | 14/1.5 `--sub`, −6 top | same | tokens | yes |
| Google button | 44, full width, centred, gap 10, 500, multicolour Google mark | single-colour mark | prototype mark (`pages/auth.tsx` Google) | yes |
| "or" divider | 12 `--mut` with lines | same | tokens | yes |
| Icon tile (verify, reset sent, errors) | 48, radius 12, `--agent-bg` / `--agent-ink`; ok and bad variants | `--sunk` / `--sub` | agent colours (`auth.css:11`) | yes |
| Footer line | 13.5 `--sub` centred | same | `--fs-sm` | yes |
| Copy (sign in, sign up, verify, forgot, reset, invite) | prototype copy | same apart from flows the SPEC adds (expired session, invite states) | unchanged | yes |
| Demo line "Demo: any email…" | prototype only | — | — | n/a |
| Welcome card width | 400 | 520 | 400 | yes |
| Step dots | 28×4, radius 2, `--line2`; on = ink | on = accent | ink (`auth.css:17`) | yes |
| Role choice | 2 columns, 10×12, radius 10, 14/500, visible radio; checked ink border + `--hov`; 1 column under 420 | tiles with hidden radios | `.obrole` (`auth.css:41-45`) | yes |
| "Decisions only" | 13 `--sub`, 1.4; 18 px box on phones | `.check` | `.obdec` | yes |
| Onboarding dialog | 620 wide; header with dots and close, no border; body 8 24 24, gap 16; title 22 | sheet, 560 | prototype (`auth.css:47-50`) | yes |
| Invite rows | email + 120 px role, no visible labels; hint line; big "Send invites" and "Skip for now" | labelled first email, "Skip" | prototype (`pages/onboarding.tsx`) | yes |
| "Bring your boards from Trello" | dashed full-width button 40 tall | small link | `.obtrello` (`auth.css:52`) | yes |
| Step 3 copy (non-developer) | "Your developers connect their own agents after they join. Nothing to install for you. Send them this address if they ask." + address box + Done | different copy, "Go to my board" | unchanged | kept (needs the workspace MCP address on this screen; for a human to confirm) |

## Themes

All values above use tokens, so Light, Dark, Crisp, Warm and System follow `design/tokens.css`. Checked by reading
each rule against the theme blocks:

- Crisp: the sidebar re-defines its tokens (dark sidebar); its menus keep light tokens (`:root.th-crisp .side .pop`).
  `--r-menu` 6, `--r-ctl` 6.
- Warm: buttons, search and selects are pills; `--r-menu` 14; the active nav keeps the ink bar (prototype).
- Dark (and System at night): `--sh1` uses the darker shadow; the dialog scrim stays dark (before, it turned light
  grey because it mixed `--ink`).

Values that are literal on purpose, all in one block at the top of `src/web/ui/styles/base.css`, because `design/tokens.css` has
no token for them yet: `--sh1`, `--sh3`, `--spring`, `--scrim`, `--dec-ic`, `--dec-bg` (prototype values). The theme
preview tiles in the account menu use each theme's own colours as data (like board colours). The Google mark uses
Google's colours.

## Left on purpose (summary)

1. Disabled opacity .5 (SPEC §10) instead of the prototype's .45.
2. Menu radius uses `--r-menu` (SPEC §11d item 14: 10 / 6 / 14) where the prototype still has 12.
3. Avatar initials use `--acc-ink`; the prototype's white in both modes has no token.
4. Phone menu shadow uses `--sh2` (the prototype's value is a raw colour).
5. Decisions search, Home "Recently opened", "Cards that need you" (a DECISIONS.md choice, now below the boards and capped at 5) and "Archived boards" stay (app features the
   prototype doesn't show); restyled to match.
6. Built in 1.3.2 (were missing features): board ⋯ menus on sidebar rows and Home tiles; the switcher's "new in another
   workspace" dot; the stacked decision options on phones (rows only, see the table).
7. Decision answered state, the options' "Column:" prefixes on phones and onboarding step 3 copy: follow-ups. The card's own comment box (`card.tsx`) is outside this area and unchanged.
8. Screenshot data: the app is seeded with the prototype's sample workspace (boards, colours, stars, cards, agents, decisions) through the API, but card numbers start at 1 and every age is "now".
