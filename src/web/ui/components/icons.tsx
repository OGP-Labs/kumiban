// SPDX-License-Identifier: FSL-1.1-MIT
// Icons (prototype components/icons.js): the logo, the one icon set, and the board and card icons at the prototype's
// per-icon sizes. Static markup only.
import markUrl from "../../../../design/brand/svg/kumiban-mark.svg";
import markDarkUrl from "../../../../design/brand/svg/kumiban-mark-dark-bg.svg";
import { colorCss } from "../../../shared/palette.ts";
import type { ReactNode } from "react";

export function Logo({ size = 24, name = true }: { size?: number; name?: boolean }) {
  return (<>
    <img className="logo-light" src={markUrl} width={size} height={size} alt="" />
    <img className="logo-dark" src={markDarkUrl} width={size} height={size} alt="" />
    {name && <span>Kumiban</span>}
  </>);
}

// Paths copied from prototype/index.html (its `I` icon set; circles and rects written as path data so each icon
// stays one path). Stroke 2, like the prototype.
const P: Record<string, string> = {
  home: "M4 11l8-7 8 7M6 9.5V20h12V9.5",
  bolt: "M13 3L5 13.5h6L10 21l9-11h-6z", // sessions the Kumiban plugin wakes (prototype PUSH_IC)
  decision: "M16 3h5v5M8 3H3v5M12 22v-8.3a4 4 0 0 0-1.17-2.87L3 3M15 9l6-6",
  arrow: "M5 12h14M13 6l6 6-6 6",
  pass: "M4 12h13M13 7l5 5-5 5M20 5v14", // Pass on (arrow to a bar)
  panel: "M5.5 4h13a2.5 2.5 0 0 1 2.5 2.5v11a2.5 2.5 0 0 1 -2.5 2.5h-13a2.5 2.5 0 0 1 -2.5 -2.5v-11a2.5 2.5 0 0 1 2.5 -2.5zM15 4v16",
  wifioff: "M2 8.5a15 15 0 0 1 20 0M5.5 12a10 10 0 0 1 13 0M9 15.5a5 5 0 0 1 6 0M12 19h.01M3 3l18 18",
  bell: "M6 8a6 6 0 1112 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 004 0",
  chat: "M4 5h16v11H8l-4 4z",
  memory: "M6 4h12v16l-6-4-6 4z", // a bookmark: shared agent memory (prototype item 25)
  agent: "M7 7h10a3 3 0 0 1 3 3v6a3 3 0 0 1 -3 3h-10a3 3 0 0 1 -3 -3v-6a3 3 0 0 1 3 -3zM12 3v4M9 13h.01M15 13h.01",
  board: "M4.5 4h4a1.5 1.5 0 0 1 1.5 1.5v13a1.5 1.5 0 0 1 -1.5 1.5h-4a1.5 1.5 0 0 1 -1.5 -1.5v-13a1.5 1.5 0 0 1 1.5 -1.5zM15.5 4h4a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1 -1.5 1.5h-4a1.5 1.5 0 0 1 -1.5 -1.5v-7a1.5 1.5 0 0 1 1.5 -1.5z",
  menu: "M4 6h16M4 12h16M4 18h16",
  mail: "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2zM3 7l9 6 9-6",
  x: "M6 6l12 12M18 6L6 18",
  check: "M5 12.5l4.5 4.5L19 7.5",
  alert: "M12 8v5M12 16h.01M12 3l10 18H2z",
  plus: "M12 5v14M5 12h14",
  chev: "M6 9l6 6 6-6",
  up: "M18 15l-6-6-6 6",
  chevr: "M9 6l6 6-6 6", // the Agent workflow map's separator
  grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01", // a list row's grip in New board
  gear: "M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z",
  out: "M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3M10 17l-5-5 5-5M5 12h11",
  code: "M9 8l-4 4 4 4M15 8l4 4-4 4",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  trello: "M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12a3 3 0 0 1 3 -3zM7.5 6.5h2a1 1 0 0 1 1 1v8a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1v-8a1 1 0 0 1 1 -1zM14.5 6.5h2a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1z",
  star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z",
  lock: "M7 11h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6a2 2 0 0 1 2 -2zM8 11V7a4 4 0 018 0v4",
  dots: "M4 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M18 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0",
  pencil: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  cal: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  flag: "M5 21V4h11l-2 4 2 4H5",
  share: "M15 5a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M3 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M15 19a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M8.6 13.5l6.8 4M15.4 6.5l-6.8 4",
  archive: "M4 4h16a1 1 0 0 1 1 1v3a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1zM5 9v10h14V9M10 13h4",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  search: "M4 11a7 7 0 1 0 14 0a7 7 0 1 0 -14 0M20 20l-3.5-3.5",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  filter: "M4 5h16l-6 8v5l-4 2v-7z",
  kbd: "M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-16a2 2 0 0 1 -2 -2v-8a2 2 0 0 1 2 -2zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10",
  clip: "M21 11l-8.5 8.5a5 5 0 01-7-7L14 4a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L15 7",
  copy: "M10 8h8a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2v-8a2 2 0 0 1 2 -2zM16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3",
  clock: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M12 7v5l3 2",
  back: "M15 18l-6-6 6-6",
  link: "M10 14a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1M14 10a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1",
  lines: "M4 6h16M4 12h16M4 18h10",
  // bell row types, the import tile and the Slack row (prototype I.users, the bell's mention and upload marks, the Slack mark)
  mention: "M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0M16 8v5a3 3 0 006 0v-1a10 10 0 10-4 8",
  upload: "M12 15V4M7.5 8.5L12 4l4.5 4.5M5 15v4h14v-4",
  emptybox: "M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12a3 3 0 0 1 3 -3zM8 12h8", // import: nothing to bring over
  slack: "M4.5 10h4a1.5 1.5 0 0 1 0 3h-4a1.5 1.5 0 0 1 0 -3zM15.5 11h4a1.5 1.5 0 0 1 0 3h-4a1.5 1.5 0 0 1 0 -3zM11.5 3a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1 -3 0v-4a1.5 1.5 0 0 1 1.5 -1.5zM12.5 14a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1 -3 0v-4a1.5 1.5 0 0 1 1.5 -1.5z",
  tag: "M3 12V4h8l10 10-8 8zM7.5 7.5h.01",
  // the description editor's toolbar (SPEC "Card description")
  heading: "M6 4v16M18 4v16M6 12h12",
  bold: "M7 4h6a4 4 0 0 1 0 8H7zM7 12h7a4 4 0 0 1 0 8H7z",
  italic: "M10 4h8M6 20h8M14 4l-4 16",
  strike: "M4 12h16M16 7a4 3 0 0 0-4-2c-2.2 0-4 1.3-4 3 0 1.2.8 2.1 2 2.6M8 17a4 3 0 0 0 4 2c2.2 0 4-1.3 4-3",
  bullets: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  numbers: "M10 6h10M10 12h10M10 18h10M4 4.5l1.5-.5v4.5M3.5 13a1.5 1.5 0 0 1 3 .5L3.5 17h3",
  checkbox: "M4 4h16v16H4zM8 12l3 3 5-6",
  quote: "M9 7H5v5h4zM9 12c0 3-1.5 4.5-4 5M19 7h-4v5h4zM19 12c0 3-1.5 4.5-4 5",
  divider: "M3 12h18",
  info: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M12 11v5M12 8h.01",
  tool: "M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17v3h3l5.3-5.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z", // maintenance page (prototype SYS_ICON.tool)
  warn: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M12 7.5v5.5M12 16.5h.01", // Something went wrong (prototype SYS_ICON.warn) and the import error mark
  // chat (prototype I.eye, I.hash, I.send; its I.dup is the same path as copy)
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0",
  hash: "M5 9h14M5 15h14M10 3 8 21M16 3l-2 18",
  send: "M4 12l16-8-6 16-2-7z",
  // 1.23.1 prototype chat.js BC_IC: "All sessions on <board>"
  broadcast: "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4",
  // board, card face and card detail icons from the prototype (board fidelity; the sizes are in SIZE below)
  users: "M5.5 8a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0M2 20c1-3.5 3.8-5 7-5s6 1.5 7 5M17 11h5M19.5 8.5v5",
  tagi: "M3 12V4h8l10 10-8 8zM6 7.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0",
  list: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2zM7 9l2 2 4-4M7 15h10",
  chk13: "M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1 -4 4h-10a4 4 0 0 1 -4 -4v-10a4 4 0 0 1 4 -4zM8 12l3 3 5-6",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  edit: "M4 20h4L19 9l-4-4L4 16z",
  sort: "M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4",
  cols: "M4 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-14a1 1 0 0 1 1 -1zM11 4h3a1 1 0 0 1 1 1v9a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-9a1 1 0 0 1 1 -1zM18 4h2a1 1 0 0 1 1 1v5a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1v-5a1 1 0 0 1 1 -1z",
  card: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2zM3 9h18",
  open: "M7 17L17 7M9 7h8v8",
  // card link kinds (SPEC §5.6, prototype LINK_IC); github, trello and slack are above
  figma: "M8 3h4v6H8a3 3 0 010-6zM12 3h4a3 3 0 010 6h-4zM8 9h4v6H8a3 3 0 010-6zM16 12a3 3 0 11-4 0 3 3 0 014 0zM8 15h4v3a3 3 0 11-4-3z",
  notion: "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2zM9 8v8M9 8l6 8M15 8v8",
  linear: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M5 15l4 4M4 11l9 9M5 7l12 12",
  gdocs: "M6 3h8l4 4v14H6zM9 12h6M9 15h6M9 18h4",
  globe: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18",
  github: "M9 19c-4.5 1.5-4.5-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 00-1.3-3.2 4.2 4.2 0 00-.1-3.2s-1.1-.3-3.5 1.3a12 12 0 00-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 00-.1 3.2A4.6 4.6 0 004 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  fH: "M6 5v14M16 5v14M6 12h10",
  fBold: "M7 5h6a3.5 3.5 0 010 7H7zM7 12h7a3.5 3.5 0 010 7H7z",
  fItal: "M14 5h-4M14 19h-4M14 5l-4 14",
  fStrike: "M5 12h14M16 7a4 3 0 00-4-2c-2.5 0-4 1.2-4 3 0 1.4 1 2.3 3 3M8 17a4 3 0 004 2c2.5 0 4-1.2 4-3",
  fUl: "M9 6h11M9 12h11M9 18h11M3.5 6a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M3.5 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M3.5 18a1 1 0 1 0 2 0a1 1 0 1 0 -2 0",
  fOl: "M10 6h10M10 12h10M10 18h10M4 5h1.5v4M4 9h3M4 15.5a1.5 1.5 0 013 0c0 1-3 2-3 3.5h3",
  fTask: "M4.7 4.5h3.6a1.2 1.2 0 0 1 1.2 1.2v3.6a1.2 1.2 0 0 1 -1.2 1.2h-3.6a1.2 1.2 0 0 1 -1.2 -1.2v-3.6a1.2 1.2 0 0 1 1.2 -1.2zM5 7.5l1.2 1.2L8.3 6.4M13 7.5h7.5M3.5 16.5h6M13 16.5h7.5",
  fLink: "M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1",
  fQuote: "M7 7h4v4c0 3-2 5-4 6M14 7h4v4c0 3-2 5-4 6",
  fHr: "M4 12h16",
};
export const ICON_PATHS: Readonly<Record<string, string>> = P;
export function Icon({ n, size = 18 }: { n: keyof typeof P; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>;
}

// The prototype's icon sizes for the board, the card face and the card detail (fidelity pass): each icon gets
// the prototype's per-icon size (its `sv(..., size)`), 15 px unless it says otherwise.
const SIZE = { x: 15, plus: 15, chat: 15, clip: 15, trash: 15, chev: 12, star: 14, filter: 15, copy: 15, lock: 13, clock: 15, users: 15, tagi: 15, list: 15, chk13: 13, archive: 15, activity: 15, share: 15, back: 15, flag: 15, edit: 15, sort: 15, cols: 15, decision: 15, board: 15, card: 15, open: 15, link: 15, github: 16, download: 15, fH: 15, fBold: 15, fItal: 15, fStrike: 15, fUl: 15, fOl: 15, fTask: 15, fLink: 15, fQuote: 15, fHr: 15, dots: 15, lines: 13, arrow: 15, code: 15, memory: 15, hash: 15 } as const;
export type PName = keyof typeof SIZE;
export function PI({ n, size }: { n: PName; size?: number }) {
  return <Icon n={n} size={size ?? SIZE[n]} />;
}

// the filled star of a starred board (prototype I.starF: fill and stroke are the amber dot colour)
export function StarFilled() {
  return <svg className="starf" width={14} height={14} viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z" /></svg>;
}

// the card's done ring check (prototype CHK: 12 px, stroke 3.2) and the checklist box check (stroke 3.4)
export function Chk({ w = 3.2 }: { w?: number }) {
  return <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
}

// a stored label or board colour as CSS: the palette token; one mapping, src/shared/palette.ts
export const colorVar = colorCss;

// the prototype's Google mark (GICON): Google's own four colours, as its brand guidelines require
export const GoogleMark = () => <svg className="gmark" width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>;

// 1.20.0 (design update 2026-12-17): the card face's pull request mark (prototype PR_IC, PR_MERGED) and the muted board's
// bell-off mark (BELL_OFF) and its menu bell
const sv = (size: number, children: ReactNode) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
export const PrMark = ({ merged, size = 12 }: { merged?: boolean; size?: number }) => sv(size, merged
  ? <><circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="12" r="2.5" /><path d="M6 8.5v7" /><path d="M6 8.5c0 3 3 3.5 9.5 3.5" /></>
  : <><circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="M6 8.5v7" /><path d="M18 15.5V9a3 3 0 00-3-3h-4" /><path d="M13 3.5L10.5 6 13 8.5" /></>);
export const BellOff = ({ size = 14 }: { size?: number }) => sv(size, <><path d="M9.5 20a2.5 2.5 0 005 0" /><path d="M6.7 6.7A6 6 0 006 9.5c0 5-2 6.5-2 6.5h12.5" /><path d="M18 13.8V9.5a6 6 0 00-9.4-4.9" /><path d="M3 3l18 18" /></>);
export const BellOn = ({ size = 15 }: { size?: number }) => sv(size, <><path d="M18 8a6 6 0 00-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 01-3.4 0" /></>);
