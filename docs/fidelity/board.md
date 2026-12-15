# Fidelity inventory: board area

§11d fidelity pass for the board view, the card detail and the labels UI. The prototype values are its **final cascade**: `prototype/index.html` has several layered `<style>` blocks and later rules win, so every value below was resolved by hand, not copied from the first match. The app values are after this pass. Raw prototype numbers are snapped to the `design/tokens.css` scales (SPEC §11d items 12, 13 and 14), so "14 → `--s-xl`" means the prototype says 14 px and the app uses the 16 px token. Board and label colours are user data: they arrive inline as palette tokens (`--bc` and `--tc`, mapped by `colorVar` in `src/web/ui/components/icons.tsx`), never as hex.

Screenshots: the `fidelity` CI job (on demand: a manual CI run with fidelity on, or the `fidelity` label on a pull request; docs/testing.md) uploads them in the `fidelity` artifact (7 days), made by `e2e/fidelity-board.spec.ts`: `test-results/fidelity/board/<screen>-{proto,app}-{light,dark}.png` for board, board-labels-open, board-menu, board-background-picker, list-menu, filter, quick-edit, drag-card, board-background-ocean, board-background-peach, empty-board, edit-board, labels-dialog, card, card-labels-picker, card-add-menu and card-menu.

Fixed: **yes** means the app now matches the prototype (after snapping); **kept** means the difference stays on purpose (reason given); **n/a** means the row was checked and already matched.

## Icons

All icons come from `src/web/ui/components/icons.tsx`, which copies the prototype's `I` set: `viewBox 0 0 24 24`, stroke-width 2, round caps and joins, `fill none`; sizes default as in the prototype (15, or the size the prototype passes).

| Element | Prototype | App | Fixed |
|---|---|---|---|
| Board ⋯, list ⋯, card ⋯ | `I.more` 15 | `PI more` (picons.tsx) | yes (was the app's own `Icon more`) |
| Share | `I.users` 15 | `PI users`, board.tsx BoardHeader | yes |
| Filter | `I.filter` 15 | `PI filter`, board.tsx FilterMenu | yes |
| Star / starred | `I.star` 14, filled when on | `PI star` / `StarFilled` | yes |
| Lock on private board | `I.lock` 13 | `PI lock` in `.bchip` | yes |
| Board menu items | edit, image (swatch), chat, activity, archive, tagi, users, github 16, star, copy, sort, archive, trash | same, board.tsx:385–420 | yes |
| Background sub-panel back / close | `I.back`, `I.x` | `PI back`, `PI x` | yes |
| List menu items | edit, dup, move, clock, flag, sort ×2, cols, archive ×2, trash | same, board.tsx ListColumn | yes |
| Card badges | flag12, ask (decision split), clock, chk13, cmt 13, clip, link12, desc 13 | same, board.tsx CardFace / Counts | yes |
| Decision icon | "split" path (`I.ask`) | `PI ask` on the card, checklist chip and badge | yes (was a chat-like glyph) |
| Done tick | 12 px check, stroke 3.2 | `Chk` | yes |
| Quick edit menu | card, tagi, users, clock, move, dup, link, archive | same, board.tsx QuickEdit | yes |
| Description toolbar | fH, fBold, fItal, fStrike, fUl, fOl, fTask, fLink, fCode, fQuote, fHr | same, card.tsx Description | yes |
| Card detail section icons | desc, clip, list, cmtL 16, activity | same, card.tsx `.sec2 .ico` | yes |
| Linked repository | GitHub mark, 16 | `PI github` (exact prototype path) | yes |

## Board view

| Element / state | Prototype | App | Fixed |
|---|---|---|---|
| Screen | flex column, gap 14, padding-top 20, height `100vh − 56` | `.isboard` board.css:19, gap `--s-xl`, padding-top `--s-2xl` | yes |
| Screen enter | fade .2s | `.isboard>*` fade (qefade .2s) | yes |
| Header row | padding 0 24, space-between, gap 12 | `.bhead` board.css:29 | yes |
| Board colour tile | 28 px, radius 8, bg board colour 16 % over card, inner 10 px / radius 3 | `.bico` board.css:32 | yes (new) |
| Board name | 18 / 600, head font, −.01em, lh 1.2 | `.bh1` board.css:34, `--fs-xl` | yes |
| Name button hover | `--hov` bg, padding 2×6 with negative margin, radius `--r-ctl`, max 520 | `.bname` board.css:35 | yes |
| Rename input | 32 px, accent border, `--ring` | `.bren .in` | yes |
| Star | hidden until header hover unless starred; starred `--warn-dot`; hidden on touch when off | `.hstar` board.css:42–45 | yes |
| Member stack | 26 px avatars, 10.5 px type, overlap −6, ring `--bg`, "+N" on `--sunk` | `.bstack` board.css:46–51 | yes |
| Member stack on phones | hidden | `@media (max-width:760px)` | yes |
| Share button | `btn sm` with users icon and label | same | n/a |
| Filter button | icon only when off; "N" count when on | `.bfilter` board.tsx FilterMenu | yes |
| Filter button active | neutral `hov2` | accent (`--acc-bg`, `--acc-line`, `--acc-text`) board.css:52 | **kept**: SPEC §10 "the active filter uses the accent" |
| Agents working pill | in the header right, before Share | `WorkingPill` moved into `.bhr` | yes |
| Text on dark backgrounds | white | `--on-bg` = `--acc-ink` light / `--ink` dark | yes (no white token exists; see Themes) |
| Columns area | gap 14, padding 0 24 14, horizontal scroll | `.cols` board.css:103 | yes |
| Horizontal scrollbar | 12 px, track ink 6 %, thumb ink 22 % → 35 % hover, inset 24 | board.css:104–107 | yes |
| Scrollbar on a background | white-ish | `--on-bg` mixes | yes |
| List | 272 px, `--sunk`, radius `--r-list`, padding 8, no shadow | `.colm` board.css:111 | yes |
| List over WIP | inset red top line | `.colm.wipx` | n/a |
| List header | padding 4 6 6, gap 6, grab cursor | `.colh` board.css:113 | yes |
| List name | 13 / 600 head font, hover bg, click to rename | `.colh .n` board.css:114 | yes (was double-click) |
| Count chip | 12 / 500, mut on ink 8 %, pill, lh 18; over WIP bad colours | `.colh .c` board.css:117 | yes |
| Count pop animation | none | removed from polish.css | yes |
| List menu button | `addc`, `I.more` | `.colmenu` | yes |
| List menu | 250 px, title row "List actions" with close, items as above, `kbd N` on Add card | board.tsx ListColumn pop | yes |
| Move-all sub-panel | title row with back and close | same | yes |
| Card stack | gap 8, own scroll, 8 px scrollbar | `.clist` board.css:119 | yes |
| "+ Add a card" | mut, 13, padding 6, radius `--r-chip`, hover `--hov` + ink, active scale .975 | `.addc` board.css:123, in `.colfoot` | yes |
| Composer | textarea "Enter a title — Enter to add, Esc to stop", Add + × | board.tsx Composer, board.css:129 | yes |
| Add another list | always an input on a translucent panel (55 %) | `.colm.addl` board.css:131 | yes (was a button that turned into a form) |
| Lists enter animation | none | stagger removed from polish.css | yes |
| Empty board | lists with "+ Add a card"; new list input focused when there are no lists | AddList autoFocus when empty | yes |
| Phone width | lists `min(340, 100vw − 64)`, scroll-snap, padding 16 | board.css:228+ | yes |

## Card tile

| Element / state | Prototype | App | Fixed |
|---|---|---|---|
| Card | `--card`, radius `--r-card`, `--shc`, padding 10 12 8, gap 4 | `.card` board.css:139 | yes |
| Hover | `--shc2`, lift −1 px, .18s | board.css:140 | yes |
| Focus | 2 px `--ink` outline | board.css:141 | yes |
| Label bars | 6×36, radius 3, gap 4, margin-bottom 2 | `.lbars`/`.lbar` board.css:143–145 | yes |
| Label bars open | 18 px with name, padding 0 8, 11 / 600 white | `.lbl-open` board.css:147 | yes |
| Label text | white light, `--bg` dark (§11d item 10) | `--acc-ink` (white light, #111214 = `--bg` dark) | yes |
| Crisp open labels | stay 4 px (prototype bug) | open names work in Crisp | **kept**: prototype bug, SPEC says names show |
| Done ring | appears on hover, 20 px slot, 16 px ring 1.5 `--mut`; done `--ok-dot` with tick scaling in | `.cdone`/`.ring` board.css:152–158 | yes |
| Title | 14.5 / `--lh-card`, 400 | `.ctitle` board.css:150 | yes |
| Done title | muted | `.card.done .ctitle` | yes |
| Quick edit button | 28 circle, `--panel`, `--sub`, ring line2 + `--shc`; 32 on phones; visible on touch | `.cedit` board.css:159 | yes |
| Badge row | gap 2 10, 12 px, mut, min-height 26 | `.badges` board.css:164 | yes |
| Badge | 22 px, radius 4; pill padding 0 6, 11 px, .03em | `.badge2` board.css:165–166 | yes |
| Priority | flag12 + Low/High; Urgent as bad pill | board.tsx CardFace | yes |
| Due | clock + date; overdue bad pill, ≤1 day warn pill, done ok pill | `b-bad`/`b-w`/`b-ok` | yes |
| Checklist count | chk13 + n/m, ok pill when complete | board.tsx Counts | yes |
| Decision badge | `--dec-bg` tint, sub text 500, icon `--dec-ic`; count when several wait on you, else first name | `.b-dec` with `--dec-bg`/`--dec-ic` | yes |
| Decision badge element | `<button>` opening the decision | `<span>` (the card opens) | **kept**: behaviour unchanged by this pass |
| Agent working | green dot with pulse + "Working" | `.b-work`/`.wdot` with `bwpulse` | yes |
| Avatars | 24 px, overlap −4, ring `--card`, right aligned; agents square `--r-ctl`, working ring 3.5 `--ok-dot` | board.css:177–182 | yes |
| Card ref on face | not shown | removed | yes |
| New card animation | `cardIn` | `.card.enter` with `cardIn` (`base.css:164`), set on cards first seen after the board loaded (`motion.ts` `isFreshCard`) | yes (built since this pass) |
| Status line `.cfoot .st` | 11.5 `--mut`, one line with an ellipsis (CSS and sample `st` data only; the prototype's `cardHTML` no longer draws it) | the working agent's `set_working` note under the badges, tooltip with every note (`board.tsx` `StatusLine`, `.cfoot` in `board.css`) | yes (1.3.2; no "Merged Dec 3" line: the app keeps no merged state for a card's pull request) |

## Drag and drop

| Element / state | Prototype | App | Fixed |
|---|---|---|---|
| Lifted card | `--sh3`, rotate 2.5deg, scale 1.02, opacity .97 | `.card.overlay`, `--sh3` | yes |
| Placeholder | ink 7 %, 1.5 px dashed ink 18 %, no shadow, contents hidden | `.ghosted>.card` board.css:186 | yes |
| Drop | settle .18s `cubic-bezier(.2,.7,.3,1)` | DragOverlay `dropAnimation` board.tsx:546 | yes |
| Dragged list | same lift | `.colm.dragging` board.css:188 | yes |
| Reduced motion | no tilt, no lift | board.css:209 | yes |
| Drop indicator between cards | placeholder takes the slot | dnd-kit sortable placeholder | n/a |

## Quick edit

| Element / state | Prototype | App | Fixed |
|---|---|---|---|
| Scrim | ink (light) / bg (dark) at 55 % | `.qescrim` board.css:191 | yes |
| Card | ring 2 px `--ink` + shadow | `.qecard` board.css:194 | yes |
| Position | right of the card when it fits (card + 8 + 200), else left; top clamped to `innerHeight − 330` | board.tsx QuickEdit | yes |
| Menu | `--r-menu`, `--sh2`, padding 6, rises in 6 px | `.qemenu` board.css:201 | yes |
| Items | 13 px, padding 6 10, icon mut → ink on hover | `.qeit` board.css:204 | yes |
| Phone | full width under the card, 44 px items | board.css:228+ | yes |

## Menus and filter

| Element / state | Prototype | App | Fixed |
|---|---|---|---|
| Menu title row | centred 13 / 600 sub, bottom line, back left, close right | `.pop .ttl` board.css:70 | yes (new) |
| Menu radius | `--r-menu` | `.pop` (base.css) | n/a |
| Menu item | `.it` padding 6 10, 13 px | `.mi` (base.css, shared) | **kept**: shared primitive owned by base.css |
| Background grid | 4 columns, 44 px, radius 6, `.on` border ink | `.bgs` board.css:78 | yes |
| Background presets | `--bgp-*` | same tokens | n/a |
| Filter keyword | input at the top | `.fkw` | yes |
| Filter flags | 16 px boxes, ink when on | `.fchk` board.css:85 | yes |
| Filter labels | toggles with 8 px square dot | `.toggle`/`.ldot` board.css:88 | yes (were checkboxes) |
| Clear all filters | `I.x`, kbd X | same | yes |
| Edit board dialog | name and **Card id prefix** side by side (grid auto-fit 220, gap 14, padding 22), visibility select, colour swatches 26 px radius 6, `.on` border ink | `EditBoardDialog` in board.tsx, `.ebgrid`/`.ebsw .sw` in board.css; prefix field with the New board hint and a 409 `prefix_taken` message on the field | yes (prefix and grid 1.3.2; design check board › edit board) |

## Card detail

| Element / state | Prototype | App | Fixed |
|---|---|---|---|
| Dialog | 1120 wide max, full height minus 48, `--panel`, `--r-dlg` | card.css:89 | yes |
| Open animation | modalIn .26s, from y 10 scale .97, backdrop fade | `cardmIn` card.css:91 | yes |
| Reduced motion | none | card.css:218 | yes |
| Header | padding 14 22, bottom line; list dropdown, ⋯, × | `.cd .mh` card.css:97, padding `--s-xl` `--s-3xl` | yes |
| Card menu | title "Card actions" + close; chat, copy, move, link, archive, sep, delete | card.tsx Header | yes |
| Left column | padding 20 28 28, gap 22 | `.cm>.l` card.css:102 (`--s-2xl`/`--s-3xl`) | yes |
| Right column | `--soft`, left line, padding 18 20, gap 16 | `.cm>.r` card.css:103 | yes |
| Divider | 9 px handle, accent 3 px on hover/drag/focus; keyboard arrows; double-click resets | `.cmsplit` card.css:104 | yes |
| Title row | 26 px ring slot, 20 px ring; title 24 / 700 head font (inline size on the textarea), lh 1.25 | `.ttlrow .cdt` `--fs-h1` (22, Warm 24), 700, `--lh-tight`, −.01em | yes |
| Card title size | prototype 24 px has no token | `--fs-h1` (22 px), the closest step | **kept**: asked design to add a 24 px token |
| Action buttons | Add, Dates, Checklist, Owner, Attachment; gap 8, aligned past the ring | `.cm .acts`, card.tsx Main | yes (was "Members"; SPEC split Members into Owner and Agents) |
| Add ▸ menu | title "Add to card": Labels, Dates, Checklist, Members, Priority, Attachment | card.tsx Main | yes |
| Fields | row 1 Owner, Agents; row 2 Labels, Due date, Priority (each when set); gap 18 26, label 12 / 600 sub | two `.cm .fields` rows | yes (Labels was on row 1) |
| Owner | chip button with 22 px avatar; picker "Owner", ✓ | `.ownbtn` card.css:127 | yes |
| Agents | `CardAgentsField` | unchanged | **kept**: owned by the Agents page work |
| Labels field | 32 px bars with names + "+" | `.lbig`, `.lbladd` card.css:138–140 | yes |
| Label picker | 270 px, bars 28 px full width, ✓, Edit labels, "Create a new label" | `.lblpop` card.tsx CardLabels | yes |
| Due date | box tick + chip with date and Overdue / Complete pill; popover with date and quick picks | `.duerow`/`.duepop` card.css:130–135 | yes |
| Priority | grey chip button 32 px with the level and a chevron | `Select.prisel` with `.pchip` trigger | yes (was a plain select) |
| Section | 24 px icon column, h3 16 / 600, header min 32 | `.sec2` card.css:146 | yes |
| Description empty | `--sunk`, radius 6, min 56, "Add a more detailed description…" | `.descempty` card.css:154 | yes |
| Description view | click to edit | `.descv` | yes |
| Attachment row | 88×60 thumbnail, name 600, meta 12 mut with Download · Remove | `.arow` card.css:158 | yes |
| Checklist progress | % in the icon column, 6 px bar `--sunk`, accent fill, `--ok-dot` when full | `.prog` card.css:170 | yes |
| Checklist title | editable inline | input `.cktitle` | yes (was a button) |
| Checklist item | padding 2 6, hover `--hov`, grab | `.ci` card.css:176 | yes |
| Item box | 18 px radius 5, `--ok-dot` when done, tick draws in | `.cm .cbx` card.css:180 | yes |
| Item text | click to edit, line-through when done | `.itxt` card.css:185 | yes |
| Item delete | × on hover | `.ci .x` | yes |
| Item drag placeholder | dashed, contents hidden | `.ci.ph` card.css:178 | yes |
| Waiting on decision | amber chip with split icon | `.chip.c-dec` card.css:191 | yes |
| Decisions on the card | split icon in the icon column, "N open · M waiting on you" inline; one bordered amber-tinted container; each decision a row (avatar, unread dot, bold title, "asker → you · age", chevron) expanding to context, "Full context and N visuals ↗", options as boxed rows with "Agent's pick", file chips, Pick an option / Discuss; answered ones folded below | `CardDecisions`/`PinBody` decisions.tsx, `.decsec`/`.pin*`/`.decdone*` card.css | yes (was a warn box plus floating pills; "Something else" and "Go with the agent's pick" now live in Decisions via Discuss) |
| Comments header | cmtL + "Comments and activity", Show/Hide details | `.rhead` | yes |
| Comment box | 40 px, grows to 92 on focus, buttons only when focused or filled; "Write a comment…"; Save; attach; hint | `.cform` card.css:195–205 | yes |
| Comment | avatar 30, name, full date, bubble on `--panel` with line and `--sh1`; Reply link under others' comments | `.ev`, `.bubble` | yes |
| Delete on others' comments | not shown | shown to owners and admins, same muted link style | **kept**: DECISIONS 2026-12-08, the author, owners and admins may delete a comment |
| Activity row | 30 px icon tile, "<actor> <what>", full date; decisions read "Claude Code asked Ana about …" | `.ev.log`; `actorName` + `describe` in `src/web/ui/lib/activity-text.ts` | yes (agent events read "Someone decision asked"; fixed, with a unit test) |
| File drop | dashed accent zone "Drop files to attach to this card" | `.dropzone2` card.css:108 | yes |
| Phone / below 900 | one scrolling column, full screen | card.css:220 | yes |

## Labels dialog

| Element / state | Prototype | App | Fixed |
|---|---|---|---|
| Intro | "Labels belong to this board. Colours come from one set of eight that works in light and dark." | labels.tsx LabelsDialog | yes |
| Colour swatch | 32 px button, `--r-menu`, inner tile in label colour | `.lsw` board.css:217 | yes (was a round swatch painted with the raw hex, and a row of colours below) |
| Swatch picker | 4 × 28 px grid of the 8 palette colours | `.lspop` board.css:220 | yes |
| Preview | 24 px bar with the name | `.lblprev` board.css:223 | yes |
| Count | "1 card" / "N cards" | labels.tsx LabelRow | yes |

## Themes (Calm light, Dark, Crisp, Warm, System)

| Check | Result |
|---|---|
| Hard-coded colours in the changed CSS and TSX | none: every colour is a `var(--*)` |
| Prototype-only tokens | `--sh1`, `--sh3`, `--spring`, `--dec-bg`, `--dec-ic` used by name, with the prototype's values in a marked temporary block in board.css (the shell branch defines them in base.css); `--work` still maps to `--ok-ink`/`--ok-dot` |
| White text on dark backgrounds | no white token; `--on-bg` uses `--acc-ink` (white) in light themes and `--ink` (near white) in dark, including System dark through `prefers-color-scheme` |
| Peach, mint and sand (§11d item 15) | ink text in light, white in dark (`bglight` + dark selectors in board.css) |
| Crisp | flat lists (tokens.css); 4 px label bars when closed; detail bars keep 32 px |
| Warm | pill label bars (tokens.css), `--r-menu` 14 |
| Label text in dark | `--acc-ink` = `--bg` |
