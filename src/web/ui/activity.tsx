// SPDX-License-Identifier: FSL-1.1-MIT
// Activity: one sentence per event (card detail and the board's Activity drawer, SPEC "Activity drawer").
// Tabs All · Decisions · Comments · Changes with counts, newest first, last 100. Decisions fill in with that milestone.
import { LoadError, Pending } from "./loading.tsx";
import { useEffect, useMemo, useState } from "react";
import type { ActivityEvent, BoardActivity, Person } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { Avatar } from "./components/avatars.tsx";
import { useSession } from "../integration/session.ts";
import { activityGoneLine } from "./lib/legal.ts";

export { actorName, describe, decisionText } from "./lib/activity-text.ts";
import { describe, decisionText } from "./lib/activity-text.ts";

// moves and edits that would drown the drawer
const QUIET = new Set(["card_reordered", "board_moved", "list_moved", "checklist_item_moved", "comment_added", "comment_edited", "comment_deleted", "comment_restored"]);

import { ago } from "./lib/activity-text.ts"; // pure, so plain .ts modules (and tests) can use it
import { loadBoardActivity } from "../integration/boards.ts";
export { ago };

// a person, or (type "agent") an agent on the board: agents show their own name and agent avatar, never "Someone"
type AgentRef = { id: string; name: string; initials: string; picture?: string | null };
// size: 30 in the card's comments and activity (prototype s30), 22 in the Activity drawer (s22). Unknown: "?", or with
// unknownIcon the activity mark in a quiet square (the drawer's row with no actor, prototype <span class="ag s22">)
export function Who({ people, id, type, agents, size = 24, unknownIcon }: { people: Person[]; id: string | null; type?: string; agents?: AgentRef[]; size?: number; unknownIcon?: boolean }) {
  if (type === "agent") {
    const a = agents?.find((x) => x.id === id);
    return <Avatar u={{ initials: a?.initials ?? "AI", avatarColor: "", name: a?.name, picture: a?.picture ?? null }} size={size} agent />;
  }
  const p = people.find((x) => x.id === id);
  if (p) return <Avatar u={p} size={size} />;
  return unknownIcon
    ? <span className="av agent" style={{ width: size, height: size }} aria-hidden="true"><Icon n="activity" size={12} /></span>
    : <span className="av" style={{ width: size, height: size }} aria-hidden="true">?</span>;
}
export const nameOf = (people: Person[], id: string | null, type?: string, agents?: AgentRef[]) =>
  type === "agent" ? agents?.find((x) => x.id === id)?.name ?? "An agent" : people.find((x) => x.id === id)?.name ?? "Someone";

type Tab = "all" | "decisions" | "comments" | "changes";
interface Row { id: string; at: string; actorId: string | null; text: string; cardId: string | null; kind: Tab; agent?: boolean; whole?: boolean }
export function ActivityDrawer({ boardId, people, agents, onClose, onOpenCard }: { boardId: string; people: Person[]; agents?: AgentRef[]; onClose: () => void; onOpenCard: (cardId: string) => void }) {
  const [data, setData] = useState<BoardActivity | null>(null);
  const [err, setErr] = useState("");
  const [tries, setTries] = useState(0); // Try again
  const [tab, setTab] = useState<Tab>("all");
  const keepDays = useSession().config.activityKeepDays;
  useEffect(() => {
    setErr("");
    loadBoardActivity<BoardActivity>(boardId).then(setData, (e) => setErr(e instanceof ApiErr ? e.message : "Couldn't load the activity."));
  }, [boardId, tries]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    const changes: Row[] = data.events.filter((e) => !QUIET.has(e.type)).map((e) => e.type === "board_moved_workspace"
      // "Moved to <workspace> by <name>"
      ? { id: e.id, at: e.createdAt, actorId: e.actorId, text: `Moved to ${String(e.payload.to ?? "another workspace")} by ${nameOf(people, e.actorId)}`, cardId: null, kind: "changes" as const, whole: true }
      : { id: e.id, at: e.createdAt, actorId: e.actorId, text: e.type.startsWith("decision_") ? decisionText(e, people) : describe(e, people), cardId: e.cardId, kind: e.type.startsWith("decision_") ? "decisions" : "changes", agent: e.actorType === "agent" });
    const cms: Row[] = data.comments.map((c) => ({ id: c.id, at: c.createdAt, actorId: c.actorId, text: `commented: “${c.excerpt}”`, cardId: c.cardId, kind: "comments" }));
    return [...changes, ...cms].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 100);
  }, [data, people]);
  const count = (t: Tab) => rows.filter((r) => r.kind === t).length;
  const shown = tab === "all" ? rows : rows.filter((r) => r.kind === tab);
  const refOf = (id: string | null) => (id ? data?.cards.find((k) => k.id === id) : undefined);
  const TABS: [Tab, string][] = [["all", "All"], ["decisions", "Decisions"], ["comments", "Comments"], ["changes", "Changes"]];
  return (
    <aside className="drawer" role="dialog" aria-modal="false" aria-label="Activity">
      {/* prototype drawer: the activity icon before the title, Close, then a segmented control (All has no count) */}
      <div className="row acthd"><h2 className="grow row"><Icon n="activity" size={15} />Activity</h2><button type="button" className="btn ghost icon sm" aria-label="Close" onClick={onClose} autoFocus><Icon n="x" /></button></div>
      <div className="actsegw"><div className="seg actseg" role="tablist" aria-label="Show">
        {TABS.map(([t, l]) => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{l}{t !== "all" && <> <span className="muted">{count(t)}</span></>}</button>)}
      </div></div>
      <div className="drawerb" role="tabpanel">
        {err && !data && <LoadError kind="rows" onRetry={() => setTries((n) => n + 1)} />}
        {!data && !err && <Pending kind="rows" />}
        {data && shown.length === 0 && <div className="empty">{tab === "all" ? "No activity yet." : "Nothing here yet."}</div>}
        <ul className="acts">
          {shown.map((r) => {
            const k = refOf(r.cardId);
            return (
              <li key={r.id} className="act">
                <Who people={people} id={r.actorId} type={r.agent ? "agent" : "user"} agents={agents} size={22} unknownIcon />
                <div className="grow">{r.kind === "decisions" && <span className="evdec" aria-hidden="true"><Icon n="decision" size={13} /></span>}{r.whole ? r.text : `${nameOf(people, r.actorId, r.agent ? "agent" : "user", agents)} ${r.text}`}
                  <div className="meta">{k ? <button type="button" className="refbtn" onClick={() => onOpenCard(k.id)} title={k.title}>{k.ref}</button> : <span>{r.cardId ? "Card" : "Board"}</span>} · {ago(r.at)}</div>
                </div>
              </li>
            );
          })}
        </ul>
        {/* the end of what is kept: older activity is deleted */}
        {data && <p className="gone">{activityGoneLine(keepDays)}</p>}
      </div>
    </aside>
  );
}
