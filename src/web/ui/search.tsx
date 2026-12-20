// SPDX-License-Identifier: FSL-1.1-MIT
// The search palette (SPEC "Search palette", §8 `/` and ⌘K / Ctrl+K): one centred modal for every entry point,
// with nothing typed: Waiting on you, Recent (per person and workspace, any type), Actions; typing: Cards, Decisions, Boards, Agents (opens chat), People,
// Actions. ↑/↓ move, Enter opens, Esc closes and returns focus.
import { hitParts } from "./lib/search-hit.ts";
import { LoadError } from "./loading.tsx";
import { boardHref, cardHref } from "../integration/paths.ts";
import { useGoById } from "./components/id-link.tsx";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import type { DecisionHit, SearchData, WorkspaceRef } from "../integration/types.ts";

import { Icon } from "./components/icons.tsx";
import { Avatar } from "./components/avatars.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { useBoards } from "./boards.tsx";
import { useChat } from "./chat.tsx";
import { wsBase } from "../integration/ws-path.ts";
import { searchWorkspace } from "../integration/workspace.ts";

// a row = prototype .cmit: a lead (card id, decision mark, board square, agent chip or action icon), the title with its
// type line underneath, and ↵ (or the shortcut) on the right
interface Row { key: string; group: string; label: string; hint?: string; lead: ReactNode; kbd?: string; run: () => void }

// the matched part highlighted (React text nodes, never HTML)
// 1.21.9: a match far into a long title starts the line a few words before it (hitParts), so the row's end ellipsis
// never lands on the highlight
export function Hi({ text, q }: { text: string; q: string }) {
  const h = hitParts(text, q);
  if (!h) return <>{text}</>;
  return <>{h.before}<mark>{h.match}</mark>{h.after}</>;
}

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

// other parts of the app (the in-app 404's Search button) open the palette through this event
const OPEN_EVENT = "kb:open-search";
export function openSearch() { window.dispatchEvent(new Event(OPEN_EVENT)); }

// `/` (when not typing) and ⌘K / Ctrl+K open the palette
export function useSearchShortcut(open: () => void) {
  useEffect(() => {
    window.addEventListener(OPEN_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENT, open);
  }, [open]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) { e.preventDefault(); open(); return; }
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector("dialog[open]")) { e.preventDefault(); open(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
}

export interface PaletteActions { onPeople: () => void; onSettings: () => void; onKeys: () => void }
export function SearchPalette({ ws, open, onClose, ...acts }: { ws: WorkspaceRef; open: boolean; onClose: () => void } & PaletteActions) {
  return <Dialog open={open} onClose={onClose} label="Search" className="palette">{open && <PaletteBody ws={ws} onClose={onClose} {...acts} />}</Dialog>;
}

// "New card": open the board with the composer intent in the router state; the board opens its first list's Add a card
// composer once it has loaded (only for people who can edit)
function addCardOn(board: { prefix: string; name: string }, nav: (to: string, o?: { state?: unknown }) => void) {
  nav(boardHref(board), { state: { compose: true } });
}

function PaletteBody({ ws, onClose, onPeople, onSettings, onKeys }: { ws: WorkspaceRef; onClose: () => void } & PaletteActions) {
  const [q, setQ] = useState("");
  const [data, setData] = useState<SearchData | null>(null);
  const [failed, setFailed] = useState(false), [tries, setTries] = useState(0);
  const [sel, setSel] = useState(0);
  const nav = useNavigate();
  const goId = useGoById();
  const loc = useLocation();
  const chat = useChat();
  const { boards, setNewOpen } = useBoards();
  const list = useRef<HTMLDivElement>(null);

  const boardsOn = !ws.decisionsOnly; // Decisions-first workspaces: search skips boards and cards
  // the board you're on (prototype onBoard): "New card" shows only there, "in <its first list>"
  const here = /^\/w\/[^/]+\/b\/([^/?#]+)/.exec(loc.pathname)?.[1]?.toUpperCase();
  const onBoard = boardsOn && here ? boards?.find((b) => b.prefix.toUpperCase() === here) : undefined;
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { searchWorkspace<SearchData>(ws.id, encodeURIComponent(q.trim()), q.trim() ? undefined : onBoard?.id).then((d) => { if (live) { setData(d); setFailed(false); setSel(0); } }, () => { if (live) { setData(null); setFailed(true); } }); }, q ? 120 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q, ws.id, onBoard?.id, tries]);

  const go = (to: string) => { onClose(); nav(to); };
  const guest = ws.role === "guest";
  const decRow = (d: DecisionHit, group: string): Row => ({ key: `${group[0]}d${d.id}`, group, label: d.title, hint: d.line,
    lead: <span className="cmdec"><Icon n="decision" /></span>, run: () => { onClose(); goId("decision", d.id); } });
  const sq = (color: string) => <span className="cmsq" style={{ background: color }} aria-hidden="true" />;
  const agav = (a: { picture?: string | null; initials?: string }) => <span className="cmav" aria-hidden="true"><Avatar u={{ initials: a.initials ?? "", avatarColor: "", picture: a.picture ?? null }} size={22} agent /></span>;
  const rows = ((): Row[] => {
    const t = q.trim().toLowerCase();
    const r: Row[] = [];
    // results need the reply; the actions after them do not, so they show while it loads and when it fails (prototype ACT)
    if (data) {
      for (const d of data.waiting ?? []) r.push(decRow(d, "Waiting on you"));
      // Recent: what you opened here last, newest first, 8 at most, each with its type line
      for (const x of data.recentItems ?? []) {
        if (!boardsOn && (x.kind === "board" || x.kind === "card")) continue;
        const base = { key: `r${x.kind}${x.id}`, group: "Recent", label: x.label, hint: x.hint };
        if (x.kind === "board") r.push({ ...base, lead: sq(x.color ?? ""), run: () => { onClose(); goId("board", x.id); } });
        else if (x.kind === "card") r.push({ ...base, lead: <span className="cmid">{x.ref}</span>, run: () => { if (x.ref) go(cardHref(x.ref)); else { onClose(); goId("card", x.id); } } });
        else if (x.kind === "decision") r.push({ ...base, lead: <span className="cmdec"><Icon n="decision" /></span>, run: () => { onClose(); goId("decision", x.id); } });
        else r.push({ ...base, lead: agav(x), run: () => { onClose(); chat.show(x.id); } });
      }
      if (boardsOn) for (const k of data.cards) r.push({ key: `c${k.id}`, group: "Cards", label: k.title, hint: k.board.name, lead: <span className="cmid">{k.ref}</span>, run: () => go(cardHref(k.ref)) });
      for (const d of data.decisions ?? []) r.push(decRow(d, "Decisions"));
      if (boardsOn) for (const b of data.boards) r.push({ key: `b${b.id}`, group: "Boards", label: b.name, hint: b.visibility === "private" ? "Board · Private" : "Board", lead: sq(b.color), run: () => go(boardHref(b)) });
      for (const a of data.agents ?? []) r.push({ key: `g${a.id}`, group: "Agents", label: a.name, hint: "Chat", lead: agav(a), run: () => { onClose(); chat.show(a.id); } });
      for (const p of data.people) r.push({ key: `p${p.id}`, group: "People", label: p.name, hint: p.role, lead: <Avatar u={p} size={22} />, run: () => { onClose(); onPeople(); } });
    }
    type Act = [string, string, () => void, string?, string?];
    // SPEC "Search palette" (prototype search.js ACT): the empty state shows the first five actions on a board you can
    // edit (New card "in <first list>" with N), four elsewhere; typing searches the full list
    const newCard: Act[] = onBoard && onBoard.can?.edit !== false && !guest ? [["New card", "plus", () => { onClose(); addCardOn(onBoard, nav); }, "N", `in ${data?.firstList ?? "first list"}`]] : [];
    const newBoard: Act[] = boardsOn && !guest ? [["New board", "plus", () => { onClose(); setNewOpen(true); }]] : [];
    const connect: Act[] = !guest ? [["Connect an agent", "agent", () => go(`${wsBase()}/agents?connect=1`)]] : [];
    const home: Act[] = boardsOn ? [["Go to Home", "home", () => go(`${wsBase()}`)]] : [];
    const all: Act[] = [
      ...newCard, ...newBoard, ...connect, ...home,
      ["Go to Decisions", "decision", () => go(`${wsBase()}/decisions`)], ["Go to Chat", "chat", () => go(`${wsBase()}/chat`)], ["Go to Agents", "agent", () => go(`${wsBase()}/agents`)],
      ["Settings", "gear", () => { onClose(); onSettings(); }], ["Keyboard shortcuts", "kbd", () => { onClose(); onKeys(); }, "?"],
    ];
    const actions = t ? all.filter(([label]) => label.toLowerCase().includes(t)) : all.slice(0, newCard.length ? 5 : 4);
    for (const [label, icon, run, kbd, hint] of actions) r.push({ key: `a${label}`, group: "Actions", label, lead: <span className="cmico"><Icon n={icon as "home"} /></span>, run, ...(kbd ? { kbd } : {}), ...(hint ? { hint } : {}) });
    return r;
  })();

  useEffect(() => { list.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" }); }, [sel]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (rows.length) setSel((s) => (s + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length); }
    else if (e.key === "Enter") { e.preventDefault(); rows[sel]?.run(); }
  };
  const found = data && ((boardsOn ? data.cards.length + data.boards.length : 0) + (data.decisions?.length ?? 0) + (data.agents?.length ?? 0) + data.people.length) > 0;
  let last = "";
  return (
    <div className="pal">
      <div className="palin">
        <Icon n="search" size={18} />
        <input autoFocus spellCheck={false} autoComplete="off" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={rows[sel] ? `pal-${sel}` : undefined} aria-label={boardsOn ? "Search cards, decisions, boards and agents" : "Search decisions and agents"}
          placeholder={boardsOn ? "Search cards, decisions, boards, agents…" : "Search decisions and agents…"} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} maxLength={100} />
        <button type="button" className="palx" aria-label="Close search" onClick={onClose}>{typeof window !== "undefined" && window.matchMedia?.("(max-width:760px)").matches ? "Cancel" : "Esc"}</button>
      </div>
      <div className="pallist" id="pal-list" role="listbox" aria-label="Results" ref={list}>
        {failed && <LoadError kind="rows" onRetry={() => setTries((n) => n + 1)} />}
        {q.trim() && data && !found && <div className="palnone"><b>No results for “{q.trim()}”</b><span>Try a card ID like PAY-142, a decision, a board or an agent.</span></div>}
        {rows.map((r, i) => {
          const head = r.group !== last ? (last = r.group) : null;
          return (
            <div key={r.key} role="presentation">
              {head && <div className="palg" role="presentation">{head}</div>}
              <div id={`pal-${i}`} data-i={i} role="option" aria-selected={i === sel} className="palr" onMouseMove={() => setSel(i)} onClick={() => r.run()}>
                {r.lead}<span className="cmt"><span className="nm"><Hi text={r.label} q={q.trim()} /></span>{r.hint && <span className="cms">{r.hint}</span>}</span>{r.kbd ? <kbd>{r.kbd}</kbd> : <span className="cment" aria-hidden="true">↵</span>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="palf"><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>↵</kbd> to open</span><span><kbd>esc</kbd> to close</span></div>
    </div>
  );
}
