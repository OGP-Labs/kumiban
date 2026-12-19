// SPDX-License-Identifier: FSL-1.1-MIT
// Notifications (prototype screens/notifications.js): the bell and its list.
import { agentHref, cardHref } from "../integration/paths.ts";
import { useGoById } from "./components/id-link.tsx";
import { LoadError, Pending } from "./loading.tsx";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { Notification, WorkspaceRef } from "../integration/types.ts";
import { Icon } from "./components/icons.tsx";
import { Avatar } from "./components/avatars.tsx";
import { ago } from "./activity.tsx";
import { dnum } from "./lib/decision-meta.ts";
import { decisionHref } from "../integration/paths.ts";
import { useChat } from "./chat.tsx";
import { wsBase } from "../integration/ws-path.ts";
import { useLoad } from "../integration/use-load.ts";
import { loadNotifications, markNotificationsRead } from "../integration/decisions.ts";
import { av, usePoll } from "./decisions.tsx";

/* ---------- the notification bell (SPEC §5.2): newest 30, All / Unread, Mark all as read ---------- */
export function NotificationBell({ ws }: { ws: WorkspaceRef }) {
  const [open, setOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const box = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null);
  const nav = useNavigate();
  // ?notifications=1 (the mentions-grouped email's button) opens the bell
  const [nq, setNq] = useSearchParams();
  useEffect(() => { if (nq.get("notifications") === "1") { nq.delete("notifications"); setNq(nq, { replace: true }); setOpen(true); } }, [nq, setNq]);
  const chat = useChat();
  const { data, failed, reload } = useLoad(() => loadNotifications<{ unread: number; notifications: Notification[] }>(ws.id, unreadOnly ? "?unread=1" : ""), [ws.id, unreadOnly]);
  const load = useCallback(() => void reload(), [reload]);
  usePoll(load);
  useEffect(() => { window.addEventListener("kb-decisions", load); return () => window.removeEventListener("kb-decisions", load); }, [load]);
  useEffect(() => {
    if (!open) return;
    const d = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", d);
    return () => document.removeEventListener("pointerdown", d);
  }, [open]);
  const readAll = async () => { await markNotificationsRead(ws.id, {}); load(); };
  const goId = useGoById();
  const go = async (n: Notification) => {
    setOpen(false);
    // a grouped row (several comments on one card or decision) marks all of them read
    if (!n.read) void markNotificationsRead(ws.id, { ids: n.ids?.length ? n.ids : [n.id] }).then(load, () => {});
    if (n.type === "limit") nav(agentHref({ slug: n.agentSlug ?? null })); // 1.12.0: opens Manage agent
    else if (n.proposal && n.agentId) chat.show(n.agentId); // a board proposal opens the chat with that agent
    else if (n.decisionId) { if (n.decisionNum) nav(decisionHref({ number: n.decisionNum })); else goId("decision", n.decisionId); }
    else if (n.cardId) { if (n.cardRef) nav(cardHref(n.cardRef)); else goId("card", n.cardId); }
    else if (n.agentId) chat.show(n.agentId);
    else if (n.type === "import") nav(`${wsBase()}?settings=workspace`);
    else if (n.type === "billing") nav(`${wsBase()}?settings=billing`); // 1.19.0: payment failed, asked to upgrade // opens Settings › Workspace › Import
  };
  // prototype top() › .nfpop: the type mark on the avatar (ask = the decision mark, answer = check, mention = @,
  // reply = chat, assign = people, import = Trello, comment = lines); a board proposal is an ask from the agent
  const MARK: Record<Notification["type"], ReactNode> = { ask: <Icon n="decision" />, answer: <Icon n="check" />, mention: <Icon n="mention" />, reply: <Icon n="chat" />, assign: <Icon n="users" />, import: <Icon n="trello" />, comment: <Icon n="lines" />, unpicked: <Icon n="clock" />, decision_on_card: <Icon n="decision" />, card_moved: <Icon n="arrow" />, due: <Icon n="cal" />, limit: <Icon n="alert" />, billing: <Icon n="info" /> };
  const unread = data?.unread ?? 0;
  return (
    <div ref={box} style={{ position: "relative" }} onKeyDown={(e) => { if (e.key === "Escape" && open) { e.preventDefault(); setOpen(false); btn.current?.focus(); } }}>
      <button ref={btn} type="button" className="btn ghost icon bell" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon n="bell" />{!!unread && <span className="ndot" aria-hidden="true" />}
      </button>
      {open && (
        <div className="pop npop" role="dialog" aria-label="Notifications">
          <div className="nfhead">
            <b>Notifications</b>
            <div className="nfseg" role="tablist" aria-label="Show">
              <button type="button" role="tab" aria-selected={!unreadOnly} onClick={() => setUnreadOnly(false)}>All</button>
              <button type="button" role="tab" aria-selected={unreadOnly} onClick={() => setUnreadOnly(true)}>Unread{unread ? ` ${unread}` : ""}</button>
            </div>
            {!!unread && <button type="button" className="nfread end" onClick={() => void readAll()}>Mark all as read</button>}
          </div>
          <ul className="nflist">
            {!data && <li>{failed ? <LoadError kind="rows" onRetry={load} /> : <Pending kind="rows" />}</li>}
            {data && data.notifications.length === 0 && <li className="bellempty"><span className="art" aria-hidden="true"><Icon n="bell" size={24} /></span><b>{unreadOnly ? "You’re all caught up" : "No notifications yet"}</b><p>{unreadOnly ? "Nothing new since you last looked." : "Decisions waiting on you, answers to your questions, @mentions, replies and finished imports show up here."}</p></li>}
            {data?.notifications.map((n, i) => (
              <li key={n.id}><button type="button" className={`nf${n.read ? "" : " un"}`} style={{ "--i": i } as CSSProperties} onClick={() => void go(n)}>
                <span className="nfav">{n.actor.type === "system" || n.type === "import" ? <span className="nfsys" aria-hidden="true"><Icon n="bell" size={14} /></span> : <Avatar u={av(n.actor)} size={30} agent={n.actor.type === "agent"} />}<span className={`nfic t-${n.type}`} aria-hidden="true">{MARK[n.type]}</span></span>
                <span className="grow" style={{ minWidth: 0 }}><span className="nftext">{n.text}</span><span className="nfmeta">{n.decisionNum ? <><span className="mono">{dnum(n.decisionNum)}</span> · </> : null}{n.cardRef && <><span className="mono">{n.cardRef}</span> · </>}{n.type === "import" ? "Trello import · " : ""}{ago(n.createdAt)}</span></span>
                {!n.read && <><span className="ddot" aria-hidden="true" /><span className="sr">Unread</span></>}
              </button></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
