# Measured design check

The fidelity specs (`e2e/fidelity-*.spec.ts`) capture screenshots of the prototype and the app side by side for a
person to compare. The design check measures instead: for the same element in `prototype/index.html` and in the app it
reads the computed style and the element's box, and lists every difference beyond tolerance. "Matches the design"
becomes a number you can track down to zero.

## What it measures

Each **probe** names one element in the prototype and the matching element in the app. For both it reads:

- `padding` (four sides), `margin`, `gap` (`row-gap`, `column-gap`);
- `font-size`, `font-weight`, `line-height`, `letter-spacing`;
- `border-radius` (four corners), border widths, `color`, `background-color`, border colours;
- width and height, and its distance (`inset`) to the parent's top and left edges, or to a named ancestor's.

By default a probe compares padding, gap, type, radius, border widths and the three colours. Width, height, margin and
inset are compared only when the probe asks for them, since they depend on content more often than on style.

Every area is measured at 1280×800 with reduced motion: in **light** for layout, type and colour, and in **dark** for
colour only. Both sides use the System theme, so the emulated colour scheme decides.

Colours are named by token. `design/tokens.css` is loaded into a blank page in each colour scheme, and every custom
property that resolves to a colour is noted. A colour that equals a token's value is shown by the token's name (several
names when tokens share a value), so a line reads `color: app --sub (expected --mut)` instead of two rgb values.

A few values are normalised before comparing because they render the same: `letter-spacing: normal` and `gap: normal`
are `0px`, and a corner radius larger than half the element's shorter side is a pill whatever its number.

## Running it

```sh
npm run build:web
E2E_DATABASE_URL=memory DESIGN_CHECK=1 DESIGN_CHECK_AREA=board npx playwright test --workers=1
```

- `DESIGN_CHECK=1` runs only the design check specs (`e2e/design-check-{shell,board,chat,settings,pages}.spec.ts`);
  the default e2e run leaves them out.
- `DESIGN_CHECK_AREA` picks one area; unset or `all` runs every area.
- `E2E_DATABASE_URL=memory` runs the app on the in-memory database (docs/testing.md); a Postgres URL works too.
- `DESIGN_CHECK_TOLERANCE` changes the length tolerance (default `1` px).
- `DESIGN_CHECK_STRICT=1` fails an area when any difference is left that isn't on the allow-list (below).

In CI it is the `design-check` job, and it runs strict: a manual run with `design_check` on, or the `design-check` label
on a pull request. It stays on demand; it doesn't run on every push.

## The allow-list

`e2e/design-check-allow.json` lists the differences accepted on purpose. Each entry names the `area`, the `probe` (its
`id`) and the `props` as the report prints them (a longhand such as `padding-left`, or a group such as `padding` when
all four sides were folded into one line), and may narrow it to a `screen` or a `mode` (`light` or `dark`). Every entry
needs a `reason` a reader can check:

```json
{ "area": "chat", "probe": "send button", "props": ["padding-left", "padding-right"],
  "reason": "Browser default: the prototype's send button keeps the browser's 6 px side padding on a fixed 30 px box with centred content, so nothing visible changes." }
```

An allowed difference still shows in the report, under **Allowed** with its reason, and the area table counts it apart
from the open ones. Only open differences fail a strict run. An entry that matched nothing in an area that was measured
is listed under "Allow-list entries that matched nothing": the difference is gone (or the probe was renamed), so remove
the entry. Add an entry only when the difference can't or shouldn't be closed: the data decides it, the browser does,
or it is knowingly left for later (say so in the reason). Fix everything else.

## Reading the report

Each area writes `test-results/design-check/<area>.json` (every probe, both sides' values, the differences) and the
run rewrites `test-results/design-check/report.md` from every area JSON in the folder, so areas run one at a time add
up to one report. The report starts with a table per area (probes, measurements, skips, open and allowed differences, time) and the
largest differences, then lists each area's differences screen by screen:

```
board › card face › padding-left: app 10px, design 12px (−2) [src/web/ui/board.tsx vs prototype/screens/board.js]
board › card face (dark) › color: app --sub (expected --mut) [src/web/ui/board.tsx vs prototype/screens/board.js]
```

The number in round brackets is app minus design. The square brackets name the file pair the probe compares: the ui file
that draws the element and the prototype file it should match (`docs/web-structure.md`), so a difference says where to
fix it. Each probe's pair is also in the area JSON (`files`). A side whose four values agree is one line (`padding`), otherwise each
side gets its own. A border colour counts only where both sides draw that border.

**Skipped** lists probes or screens that couldn't be measured, with the reason: the screen didn't open, or the element
isn't on one side (`not in the app`, `not in the prototype`). A skip is not a failure; it is a probe to fix or remove.

## Tolerance

Lengths (padding, gap, sizes, radius, font size, line height) match within **1 px**, which absorbs sub-pixel rounding
and font metrics. Font weights, keywords and colours must match exactly; colours compare by value (channels rounded,
alpha to two places), so two tokens with the same value count as equal.

## Adding a probe

Probes live in the area's spec, grouped by screen. A screen says how to open itself in the prototype (its hash route,
its own controls via `protoAction`, or its test hook via `protoKb`) and in the app (`appGo` with a route and an element
to wait for), and names its file pair: `files: { ui: "src/web/ui/board.tsx", proto: "prototype/screens/board.js" }`.
Both files must exist; a renamed file stops the check with its name. A probe is:

```ts
{ id: "card face", proto: ".card", app: ".card", props: P("width"), note: "optional" }
```

- `id` is the name in the report; keep it in plain words.
- `proto` and `app` are a CSS selector or `(page) => Locator`. The first **visible** match is measured.
- `props` lists the groups to compare (`padding`, `margin`, `gap`, `font-size`, `font-weight`, `line-height`,
  `letter-spacing`, `border-radius`, `border-width`, `color`, `background-color`, `border-color`, `width`, `height`,
  `inset` (top and left), `inset-top`, `inset-left`, `inset-right`, `inset-bottom`); `P(...)` is the default set plus the ones named.
- `inset: { proto, app }` names the ancestor the inset is measured to (default: the parent).
- `files` (optional) overrides the screen's file pair when another file draws this element.

Leave out what the data decides rather than the design: avatar and workspace colours, for example, come from the
person or workspace. Prefer a solid probe that measures the same thing on both sides over many that need explaining.

The pure parts (token names, comparing, the allow-list, the report) are in `e2e/design-check-core.ts` and tested by
`test/design-check.test.ts`; the measuring and the sample data are in `e2e/design-check.ts`.

## The text check in every CI run

`test/design-css-parity.test.ts` is the quick guard that runs with the unit tests. It compares the CSS files as text:
prototype classes with no app rule, and size, spacing, type and radius values for selectors both define, with tokens
resolved. It can't follow specificity or layout, so it is a tripwire for drift, not a replacement for this measured
check. Known differences live in `test/design-css-baseline.json`; the list only shrinks.
Each entry gives a reason that starts with its category: `prototype-only:`, `renamed:`, `not in the app:`,
`false match:` or `deliberate:`; the test fails any other. Port a real gap instead of listing it.
