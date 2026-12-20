// SPDX-License-Identifier: FSL-1.1-MIT
// Keyboard shortcuts (SPEC §8, Trello-compatible). Pure: maps a key event to an action, and says nothing while
// the person is typing. The shell and the board each listen and run the actions they own.

import { isUndoKey } from "./undo-copy.ts";

export type Action =
  | "down" | "up" | "left" | "right" | "open" | "add" | "edit" | "title" | "archive" | "due" | "labels" | "label"
  | "owner" | "self" | "prevList" | "nextList" | "filter" | "mine" | "clear" | "boards" | "sidebar" | "undo" | "help";
export interface Hit { action: Action; n?: number }
interface KeyLike { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; target?: EventTarget | null }
interface El { tagName?: string; isContentEditable?: boolean; getAttribute?: (n: string) => string | null; closest?: (s: string) => unknown }

// typing = a text field, a select or anything editable has focus
export function isTyping(t: EventTarget | null | undefined): boolean {
  const e = t as El | null | undefined;
  if (!e || !e.tagName) return false;
  if (e.isContentEditable) return true;
  if (e.tagName === "TEXTAREA" || e.tagName === "SELECT") return true;
  if (e.tagName !== "INPUT") return false;
  const type = (e.getAttribute?.("type") ?? "text").toLowerCase();
  return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(type);
}

// Enter and Space belong to a focused control (button, link, menu row); they only act on the page or a card
const ownsActivation = (t: EventTarget | null | undefined) => {
  const e = t as El | null | undefined;
  if (!e || !e.tagName || e.tagName === "BODY" || e.tagName === "HTML") return false;
  return !e.closest?.("[data-card]") || !!e.closest?.("button:not([data-card]),a,[role=menuitem],[role=option]");
};

const KEYS: Record<string, Action> = {
  ArrowDown: "down", j: "down", ArrowUp: "up", k: "up", ArrowLeft: "left", ArrowRight: "right",
  n: "add", e: "edit", t: "title", c: "archive", d: "due", l: "labels", m: "owner",
  ",": "prevList", "<": "prevList", ".": "nextList", ">": "nextList",
  f: "filter", q: "mine", x: "clear", b: "boards", "[": "sidebar", z: "undo", "?": "help",
};

export function shortcutFor(e: KeyLike): Hit | null {
  // ⌘Z / Ctrl+Z undoes like Z; in a text field it stays the browser's text undo
  if (isUndoKey(e)) return isTyping(e.target) ? null : { action: "undo" };
  if (e.metaKey || e.ctrlKey || e.altKey) return null; // ⌘K, ⌘Enter and Alt+↑/↓ are handled where they apply
  if (isTyping(e.target)) return null;
  if (e.key === "Enter" || e.key === " ") {
    if (ownsActivation(e.target)) return null;
    return { action: e.key === "Enter" ? "open" : "self" };
  }
  if (/^[1-9]$/.test(e.key)) return { action: "label", n: Number(e.key) };
  const a = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  return a ? { action: a } : null;
}

// the help overlay (same order and wording as the prototype)
export const SHORTCUT_LIST: [string, string][] = [
  ["Navigate cards", "← ↑ → ↓ or J / K"], ["Open card", "Enter"], ["Add card", "N"], ["Quick edit", "E"], ["Edit title", "T"],
  ["Archive card", "C"], ["Due date", "D"], ["Labels", "L"], ["Toggle label 1–9", "1 – 9"], ["Assign yourself", "Space"],
  ["Change owner", "M"], ["Move card to previous / next list", ", and .  (or < >)"], ["Filter cards", "F"], ["My cards", "Q"],
  ["Clear filters", "X"], ["Switch board", "B"], ["Search", "⌘K or /"], ["Toggle sidebar", "["], ["Undo", "Z"],
  ["Save text / send", "⌘ Enter"], ["Close menu or dialog", "Esc"], ["Show shortcuts", "?"],
];

// Shortcut caps (SPEC §11m.16): one key per cap; keys pressed together side by side; alternatives joined by a muted
// "or"; previous / next ", / ."; a range "1 – 9" with the dash outside the caps. Returns groups of caps and the word
// between groups. Off a Mac, ⌘ reads Ctrl.
export interface KeyCaps { groups: string[][]; sep: string }
export function keyCaps(v: string, mac = true): KeyCaps {
  const known: Record<string, KeyCaps> = {
    "← ↑ → ↓ or J / K": { groups: [["←", "↑", "→", "↓"], ["J", "K"]], sep: "or" },
    ", and .  (or < >)": { groups: [[","], ["."]], sep: "/" },
    "⌘K or /": { groups: [["⌘", "K"], ["/"]], sep: "or" },
    "⌘ Enter": { groups: [["⌘", "Enter"]], sep: "or" },
    "1 – 9": { groups: [["1"], ["9"]], sep: "–" },
  };
  const c = known[v] ?? { groups: [[v]], sep: "or" };
  return mac ? c : { ...c, groups: c.groups.map((g) => g.map((k) => (k === "⌘" ? "Ctrl" : k))) };
}
