# UI fidelity: landing page, legal pages, system pages, agent sign-in, emails

> Since 2026-12-11 the prototype is the source of truth for visual design: its sizes and spaces are used as they are, not snapped (SPEC §11d items 12–14). Rows below marked "snapped" predate that; the measured design check (`docs/design-check.md`) is the current record.

Reference: `prototype/index.html`. Prototype values are the **final cascaded** values (the prototype stacks
`<style>` blocks; the last rule that wins is quoted). Prototype tokens: `--r2` 8, `--r3` 10, `--t1` 11.5, `--t2` 12.5,
`--sh1` `0 1px 2px rgba(16,24,40,.05)`. Shared primitives (buttons, inputs, `.acard`, `.alogo`, `.aico`, icons, menus)
were ported by the shell pass (`docs/fidelity/shell.md`) and are reused here unchanged.

App values cite the file (and line) *after* this change. "Fixed" = yes when the app now matches; "kept" = a difference
left on purpose (reason in the row or under "Left on purpose").

Spacing and type literals snap to the §11d scales (`--s-*`, `--fs-*`; SPEC §11d items 12–13): 12.5 → `--fs-sm`,
11.5 → `--fs-xs`, 19 → `--fs-xl`, 9 → `--s-sm`, 14 → `--s-lg`/`--s-xl`, 36 → `--s-4xl`.

Evidence: `e2e/fidelity-pages.spec.ts` writes `test-results/fidelity/pages/<screen>-{proto,app}-{light,dark}.png`:
1280×800 viewport shots, full-page shots for the landing page and emails, 390×844 for `*-phone`. Screens: landing,
landing-phone, landing-contact, landing-contact-phone (app only: CONTACT_EMAIL and SOURCE_URL set), privacy, terms
(+ `-table`, `-retention`, `-phone`), maintenance, maintenance-until, maintenance-status, maintenance-none,
maintenance-phone, 404, 404-app, error, offline, offline-phone, consent, consent-many, consent-reconnect,
consent-connected, consent-cancelled, consent-expired, consent-guest, consent-phone, email-gallery (prototype only),
email-decision-waiting, email-decision-waiting-minimal, email-board-proposed, email-welcome. CI uploads them in the
`fidelity` artifact from the `fidelity` CI job (on demand: a manual CI run with fidelity on, or the `fidelity` label on a pull request; docs/testing.md).

## Landing page `/` (server: `src/server/web.ts` `landingHtml`)

The prototype's landing (`LANDING_SRC` in `prototype/screens/landing-source.js`) is byte-for-byte `design/landing-page/index.html` (hero image identical; the
prototype only inlines it as a data URI, drops the four `<link rel=icon/manifest>` tags and links the Slack app page by its
hash route, `#integrations-slack`; `test/landing-source.test.ts` checks this). The server serves that file
with rewrites, so the comparison is about what the rewrites, the CSP and the self-hosted assets change.

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Fonts: Inter 400/500/600/700 | Google Fonts | self-hosted (`fonts.css`) | same | yes |
| Fonts: **Inter 800** (h1, h2, prices, "Free" 44 px figure: 13 uses) | Google Fonts `wght@…;800` | missing: the browser synthesised 800 from 700 (wider, blurrier faux bold) | `@fontsource/inter/800.css` (`src/web/ui/styles/fonts.css:7`) | yes |
| Fonts: JetBrains Mono 500 (`.lref b`) | Google Fonts | self-hosted | same | yes |
| Preconnect to fonts.googleapis.com | present | removed | removed | yes (no third-party requests) |
| Pricing, billing off | `#pricing` (Free/Pro + toggle script) removed, `#pricing-free` shown as `#pricing` ("Kumiban is free") | same (`pricing()`) | same | yes |
| Pricing, JSON-LD offer | "Free for small teams" | "Free" when billing is off | same | kept (SPEC §11d item 1: no "small teams" wording when free) |
| Inline script (billing toggle) | runs | removed with billing off; with billing on allowed by its SHA-256 hash (`csp.ts`) | same | yes |
| Inline styles (`style=""`, `<style>`) | — | `style-src 'unsafe-inline'` | same | yes (nothing blocked) |
| Hero image | data URI | `/product-board.webp` (same bytes) | same | yes |
| Favicons, manifest, icons | — | served from `design/landing-page` | same | yes |
| Nav, hero, chips, chat mock, FAQ, CTA, footer | design file | design file | design file | yes (no rewrite touches markup) |
| `app.kumiban.example` in the browser-bar mock | literal | APP_URL host | same | kept (SPEC: real address) |
| "Book a demo" / footer "Contact", CONTACT_EMAIL unset | `mailto:…@kumiban.example` | removed; "See the code on GitHub" and "Questions on GitHub" shown | same | kept (SPEC §11d item 2: no placeholder address) |
| Same, CONTACT_EMAIL set | — | `mailto:<CONTACT_EMAIL>` (subject kept), stand-ins removed | same | yes |
| Footer Docs / MCP server / REST API / Security, SOURCE_URL set | `#how`, `#faq` | repository docs links | same | yes (SPEC §11d item 2) |
| Footer Privacy / Terms | `#privacy`, `#terms` | `/privacy`, `/terms` | same | yes |
| Phone width (≤760: nav links hidden, chips hidden ≤900) | design `<style>` | unchanged | unchanged | yes |
| Footer on phones: "Questions on GitHub" | shown next to "Contact": the design's phone rule `footer a{display:inline-block}` overrides the `hidden` attribute, so the stand-in appears (page 20 px taller) | the server removes whichever of the pair doesn't apply, so exactly one shows | same | kept (prototype quirk; the server's output is the intended one) |
| Themes | light only (`color-scheme: light`, raw hex in the design) | same | same | n/a (designed light-only; not a themed app screen) |

## /privacy and /terms (`src/web/ui/system.tsx` `Legal`, `src/web/ui/legal.css`)

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Page | `.legal` bg `--bg`, column | same | same | yes |
| Header `.lghead` | sticky, 12×24, `--bg` 88 % + blur 10, border `--line`, gap 8 | `--s-lg` `--s-3xl` | same | yes |
| Header logo | mark 22 + **Kumiban** 16/700, gap 8, ink, margin-right 8 | mark 24, name 18 (from `.alogo`) | mark 22, `--fs-lg`/700, gap `--s-sm` (`legal.css:5`) | yes |
| Header buttons | ghost sm "<other page>", sm "Sign in" / "Open Kumiban" | same | same | yes |
| Header on phones ≤760 / ≤560 | 10×14, wraps / ghost button hidden | `--s-md` `--s-xl` / same | same | yes (14 → 16 snap) |
| Layout `.lgwrap` | grid 220 + ≤680, gap 48, padding 48 24 64 | `--s-5xl`, `--s-3xl`, `--s-6xl` | same | yes |
| Contents `.lgtoc` | sticky top 84, gap 2; label "Contents" `t1 muted` (11.5) bold, margin-bottom 8 | top 80; label 12.5 | top `calc(--s-6xl + --s-2xl)` = 84; label `--fs-xs` (`t1`) (`legal.css:7`) | yes |
| Contents links | 12.5, `--sub`, 6×10, radius 8; hover `--hov` + ink | `--fs-sm`, `--s-xs` `--s-md`, `--r-ctl` | same | yes |
| Contents link numbering | "1. Who we are" | same | same | yes |
| Contents current item | `[aria-current=true]` ink 600 (rule only; never set) | — | — | n/a (prototype never sets it) |
| Contents jump | smooth `scrollIntoView` | smooth, `auto` under reduced motion, hash updated | same | kept (reduced motion) |
| Contents on phones | static, chips: wrap, gap 4, `--panel` + 1px `--line`, 6×10 | same | same | yes |
| Article | 16 / 1.65, ink | `--fs-lg` / `--lh-read` | same | yes |
| h1 | 34 / 1.15, −.02em, margin 0 0 8; 28 on phones | `--fs-2xl` (28) / `--lh-tight` | same | kept (tokens.css: `--fs-2xl` is the legal heading size; no larger step) |
| "Last updated" line | `t2 muted` (12.5) | `small` (12.5 literal) | `t2` = `--fs-sm` | yes |
| "Placeholders." note | dashed `.lgph` box under "Last updated" | missing | shown while any placeholder is left (`system.tsx:121`) | yes |
| h2 | 19, margin 36 0 8, scroll-margin 84 | `--fs-xl`, `--s-4xl`, 80 | `--fs-xl`, `--s-4xl`, 84 | yes (snapped) |
| p, ul | `--sub`, margin 0 0 12; ul padding-left 22 | no ul padding | ul `--s-2xl` (`legal.css:12`) | yes |
| `[Legal text]` box `.lgph` | 1px dashed `--line2`, radius 8, `--s-md` `--s-lg`, `--mut`, `--soft`, `--fs-sm`, inherits 1.65 | line height 1.5 | inherits | yes |
| Fixed sentence `.lgfixed` | 3px `--line2` left border, `--s-lg`, `--s-md` 0 | same | same | yes |
| Tables | 100 %, collapse, `--fs-sm`, `--s-xs` `--s-sm`, border-top `--line`; th `--mut` `--fs-xs` | same | same | yes |
| Contact grid `.tgrid` | auto 1fr, `--s-2xs` `--s-lg`, `--fs-sm` | same | same | yes |
| Footer | wrap, gap 6 18, centred, 24, border-top, 12.5 `--mut` | `--s-xs` `--s-xl`, `--s-3xl`, `--fs-sm` | same | yes |
| Footer Contact | `mailto:hello@kumiban.com` | CONTACT_EMAIL, else "Questions on GitHub" | same | kept (SPEC §11d item 2) |
| Themes | tokens only | tokens only | tokens only | yes |

## System pages (`src/web/ui/system.tsx`, `src/web/ui/system.css`)

| Element · state | Prototype | App before | App now | Fixed |
|---|---|---|---|---|
| Card h1 line height | 1.2 (prototype global `h1`) | 1.45 (body) | `--lh-tight` (1.25) on `.acard h1`, `.nfpage h1` (`system.css`) | yes (no 1.2 token; also corrects the sign-in cards) |
| System card `.acard.sys` | centred text, logo centred, icon `--sunk`/`--sub` centred (bad: `--bad-bg`/`--bad-ink`), h1 and text margin 0, big buttons centred | plain `.acard`: left-aligned, icon in agent colours, h1 margin 4 0 0, text −6 | `AuthCard sys` + `system.css:5-11` | yes |
| Maintenance icon | `SYS_ICON.tool` 22 | same path | same | yes |
| Maintenance, until + status | "…We expect to be back by **14:00 UTC**. Nothing is lost…" + "Status page" (btn big) | same copy | same | yes |
| Maintenance, until only | not in the dev panel (copy from `sysBody`: same text + "Try again", btn big) | same | same | yes (app-only screenshot) |
| Maintenance, status only | "We’ll be back as soon as we can." + Status page | same | same | yes |
| Maintenance, neither | "We’ll be back as soon as we can." + Try again | same | same | yes |
| 404 signed out: icon | `SYS_ICON.search` 22 in `.aico` | none | search icon (`system.tsx:49`) | yes |
| 404 signed out: copy | "The link may be old, or the board or card was deleted or moved to a workspace you’re not in." | "This page doesn't exist, or you don't have access to it." | prototype copy | yes (doesn't reveal which, SPEC) |
| 404 in the app `.nfpage` | max 440, 12vh top, gap 12, icon `--sunk`, h1 22, `t2 muted` "This link may be old…", Go to Home (pri) + Search | `.estate` with floating alert icon, 15 px title | `.nfpage` (`system.css:13-17`), search icon, prototype copy | yes |
| Something went wrong | warn icon (circle), "That’s on us. Try again. If it keeps happening, tell us the code below.", Try again (pri big), Go to Home (big), `sample` "Error code `…` · address" | triangle icon, other copy, code in `.code`, Go to Home as a footer link | prototype icon (`ui.tsx` `warn`), copy, buttons, `sample` code line | yes |
| Something went wrong: support address | `hello@kumiban.com` | — | — | kept: the page shows when `/api/config` failed, so CONTACT_EMAIL isn't known there |
| `.sample` | `--t1` (11.5) `--mut` | — | `--fs-xs` `--mut` (`system.css:4`) | yes |
| Phone width | card padding 24 20 ≤760 (`auth.css`) | same | same | yes |

## Offline page `/offline` (`src/server/offline.ts`, standalone and cached by the service worker)

| Element · state | Prototype (`sysBody('offline')`) | App before | App now | Fixed |
|---|---|---|---|---|
| Layout | sign-in card `.auth .acard.sys` (400, radius 16, `--panel`, 1px `--line`, `--sh1`, 32, gap 16) | bare centred column, no card | the card, same values via tokens | yes |
| Logo | mark 28 + "Kumiban" 18/700 | none | inline mark (prototype LOGO paths, `--acc`/`--acc-ink` fills), works offline | yes |
| Icon | wifi-off 22, `.aico` 48, radius 12, `--sunk`/`--sub`, stroke 2 | 44 circle, stroke 1.8 | 48, radius 12, stroke 2 | yes |
| h1 | 24, −.02em | `--fs-h1` (22) | 24 (same as the sign-in card) | yes |
| Text | `.asub` 14 / 1.5 `--sub` | 15 / 1.55 | `--fs-md` / `--lh-body` | yes |
| Try again | `.btn.pri.big`: 44, full width, 600 `--fs-md`, `--acc`, hover acc 88 % ink, active .975 | 11×18 padding, 15 px | prototype values, reduced motion respected | yes |
| Small print | `.sample` 11.5 `--mut` | 13 | `--fs-xs` | yes |
| Font | Inter | system font (the page loaded no fonts) | links the built fonts stylesheet; its files are in the browser cache once the app has loaded | yes |
| Themes | tokens | System only | applies the stored theme (`kb-theme`, as `theme.ts`) | yes |
| Service worker cache | — | `kumiban-offline-v1` | `-v2`, so installed apps fetch the new page | yes |

## Agent sign-in page `/authorize` (`src/web/ui/consent.tsx`, `src/web/ui/consent.css`)

| Element · state | Prototype (`authzView`) | App before | App now | Fixed |
|---|---|---|---|---|
| Card width | `.acard` 400 | `.acard.wide` 520 | 400 | yes |
| Head `.azlogos` | client initials tile (40, radius 10, 13/800, agent colours, 1px `--line`) · "···" (`--mut`, 2px tracking) · Kumiban mark on `--sunk` 40 tile; gap 12, margin-bottom 6 | none | `ConsentHead` (`consent.tsx:140`, `consent.css:4-7`); initials from the prototype's GUIDE_META, else "AG" | yes |
| Title / lead | "Connect Claude Code to Kumiban" / "[Pick the workspace it joins. ]It works as an agent you own." | "…wants to work on your cards and ask you when a call is yours." | prototype copy | yes |
| Form | `.stack` gap 16, left-aligned | gap 12 | `--s-xl` | yes |
| One workspace | label "Workspace" (12.5/500 `--sub`) + `.azw.one` row | plain row, no label | prototype | yes |
| Several workspaces | fieldset "Which workspace should it join?", radio rows `.azw` (min 52, 10×12, radius 10, `--line2`, gap 12) | `.azws` rows, ink ring when checked | `.azw`; selected = ink border + `--hov`, no ring (final prototype rule) | yes |
| Workspace tile in rows | `.wsq` 26, `0 0 0 1px --line2` ring | 22, no ring | 26, ring | yes |
| Row text | name 14 bold; meta 11.5 `--mut`, one line, ellipsis | `small muted` with `<br>` | `.azwt` (`--fs-md`, `--fs-xs`) | yes |
| Guest row | disabled, opacity .6, `--soft` | opacity .6 | .6 + `--soft` | yes |
| Reconnect chip on a row | `chip c-n` "Reconnect" | same | same | yes |
| Agent name | `label.f` "Agent name" + input | `span.small` label | `label.f` | yes |
| Board select | "Boards", enhanced `.in.xsel`: 36 tall, 14 regular | "Board", 32 tall, 13/500 (toolbar select) | "Boards", 36, `--fs-md`/400 (`consent.css`) | yes |
| Owner row | none ("It works as an agent you own.") | "Owner: <name> (you)" | none | yes (see SPEC conflicts) |
| "It will see" | label as `.azlbl`; chips `.azb` (pill, 4×9, `--sunk`, 12.5 `--sub`, 8 px colour square radius 2), "+N more"; empty: "No boards yet. It can see new boards you can see." | `.chip` with board dot, no empty text | prototype chips (`consent.css:20-22`) | yes |
| Board dots in "It will see" | the board's palette colour (`--c-*`) | the stored key used as CSS ("blue" pure blue, "violet" pink) | `colorCss(b.color)`, as the sidebar `BoardDot` | yes |
| Permissions and instructions | `details.azmore` (1px `--line`, radius 10, 10×12), summary 12.5/500 `--sub`, inner stack gap 12 margin 12; "Instructions (optional)" textarea 3 rows with the example placeholder | bare `details`, `small` summary, 4 rows, no placeholder | prototype | yes |
| Permission checkboxes | `permsBox` | `PermsBox` (Agents page component) | reused unchanged | kept (Agents page area) |
| Buttons | row gap 8: "Cancel" (btn big grow) · "Allow" (btn pri big grow) | Allow (pri big) · Cancel (ghost) | prototype order and sizes | yes |
| Footnote | `sample`, centred: "You can disconnect it any time in Settings › Agents." | none | "…on the Agents page." | yes (wording: §11d moved agents to their own page, CHANGELOG §11d item 9) |
| Reconnect | head, "Reconnect <name>", "<client> is signing in again. It keeps its name, boards, permissions and history.", workspace, It will see, Cancel · Reconnect, ghost "Connect as a new agent instead" centred | "Same agent: …", link-style button | prototype | yes |
| Connected | `.aico.ok` check 24, "<agent> is connected", "It joined **ws** and can see N boards.", chips centred (gap 6, margin −4 0 12) "+N more" `t1 muted`, text, "Open Kumiban" (btn big) | check 22, no button | prototype; text says "on the Agents page" | yes |
| Cancelled | `.aico` × 22, "Not connected", "Nothing was shared. You can close this tab.", "Try again" | no icon | × icon; text "To try again, start the sign-in from <client>.", no button | kept: the request is used up once cancelled, so a Try again button can't work |
| Expired | head, "This link has expired", "Sign-in links work for 10 minutes. Go back to <client> and connect again; it opens a fresh link." | alert icon, "Link expired" | prototype | yes |
| Guest everywhere | head, "Guests can’t connect agents", "You’re a guest in <workspaces>. Ask an admin to make you a member, then connect <client> again.", "Close" (btn big) | alert icon, short text | prototype; Close denies the request (the agent hears "access denied") | yes |
| Signed out | "Sign in to connect <client>" card | redirect to /signin and back | unchanged | kept (behaviour; the client name needs a signed-in API call) |
| Focus | — | — | `.azw:has(:focus-visible)` outline 2 `--acc` | yes (keyboard) |
| Phone width | same card, padding 24 20 | — | same | yes |
| Themes | tokens | tokens | tokens only | yes |

## Emails (`src/server/email/render.ts` with `design/emails/*`)

The renderer fills the designed templates, so markup, inline styles and the dark-mode classes come from `design/emails`
unchanged. Screenshots compare the prototype gallery's own render (`EMAILS[key].light/.dark`) with the real renderer's
output for the same sample values, 600 px wide.

| Email | Prototype | App | Fixed |
|---|---|---|---|
| decision-waiting | gallery sample | `decisionWaitingEmail` | yes (same template) |
| decision-waiting (minimal) | `decision-waiting-minimal` | `decisionWaitingEmail({minimal: true})` | yes |
| board-proposed | gallery sample | `boardProposedEmail` | yes |
| welcome | gallery sample | `welcomeEmail` | yes |
| Logo | data URI | `<APP_URL>/email/logo-48.png` | kept (mail clients block data URIs) |
| Dark mode | `.dk` copy | `prefers-color-scheme` rules in `_layout.html` | yes (same colours) |

## Left on purpose (summary)

- Legal h1 28 (`--fs-2xl`) instead of 34: tokens.css names `--fs-2xl` the legal heading size and has no larger step.
- Contact links follow CONTACT_EMAIL / SOURCE_URL instead of placeholder addresses (SPEC §11d item 2).
- Something went wrong has no support address (config is what failed to load).
- Agent sign-in: Cancelled has no "Try again"; signed-out visitors are redirected to sign in; copy points to the Agents page rather than Settings › Agents.
- Email logo is a hosted PNG, not a data URI.
- Landing on phones: the prototype shows the hidden "Questions on GitHub" footer link (a CSS quirk); the server sends only the link that applies.
- Maintenance "time, no status page" has no prototype screen (not in its dev panel); the copy comes from the prototype's `sysBody`.

## Prototype vs SPEC (for a human)

- SPEC "Consent page" lists **owner = you (read-only)** in the form; the prototype dropped the owner row for the lead
  "It works as an agent you own." The app now follows the prototype.
- SPEC "Results: Cancelled (… Try again)" and the prototype's Try again button: in the app the sign-in request is spent
  once Cancel is pressed (the agent is told "access denied"), so a retry has to start from the agent.
- SPEC "Agent sign-in, Connected" and the prototype say "Change its boards any time in Settings › Agents"; §11d
  (§11d item 9) moved agents to their own page, so the app says "on the Agents page".
- SPEC "/privacy and /terms": sticky **"On this page"** list; the §11d prototype labels it **"Contents"** (the app
  follows the prototype).
