// SPDX-License-Identifier: FSL-1.1-MIT
// Home (prototype screens/home.js): get started, decisions waiting on you, cards that need you, recent and all boards, archived boards.
import { LoadError, Pending, Skeleton, useDelayedLoading } from "./loading.tsx";
import { useCallback, useEffect, useState } from "react";
import { undoCopy } from "./lib/undo-copy.ts";
import type { CSSProperties } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import type { BoardRef, HomeData, Me, WorkspaceRef } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { useSession } from "../integration/session.ts";
import { Icon } from "./components/icons.tsx";
import { useToast } from "./components/toasts.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { useTitle } from "./system.tsx";
import { BoardDot, BoardTile, BoardTiles, useBoards, useWantTiles } from "./boards.tsx";
import { colorCss } from "../../shared/palette.ts";
import { boardHref, cardHref } from "../integration/paths.ts";
import { HomeDecisions } from "./decisions.tsx";
import { wsPath } from "../integration/ws-path.ts";
import { NY_CAP, dueChip, recentToShow } from "./lib/home-view.ts";
import { isStaff } from "../../shared/access.ts";
import { loadHome } from "../integration/workspace.ts";
import { loadMembers } from "../integration/members.ts";
import { deleteBoard, loadArchivedBoards, restoreBoard, saveBoard } from "../integration/boards.ts";

export function Home({ ws, me }: { ws: WorkspaceRef; me: Me }) {
  useTitle("Home");
  const { search } = useLocation(); // re-check after the onboarding modal sends invites
  const { boards, setNewOpen, tiles } = useBoards();
  const go = useNavigate();
  const key = `kb-gs-${me.user.id}-${ws.id}`;
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(key) === "1"; } catch { return false; } });
  const [invited, setInvited] = useState(false);
  const [home, setHome] = useState<HomeData | null>(null);
  const [archived, setArchived] = useState(false);
  const [nyMore, setNyMore] = useState(false);
  useEffect(() => {
    loadMembers<{ members: unknown[]; invitations: unknown[] }>(ws.id).then((r) => setInvited(r.members.length > 1 || r.invitations.length > 0), () => {});
  }, [ws.id, search]);
  useWantTiles(); // before the skeleton returns: the first boards call brings the tile stats too
  const [homeFailed, setHomeFailed] = useState(false);
  const [tries, setTries] = useState(0); // Try again
  useEffect(() => { setHome(null); setHomeFailed(false); loadHome<HomeData>(ws.id).then(setHome, () => setHomeFailed(true)); }, [ws.id, tries]);
  const phase = useDelayedLoading(!home && !homeFailed);
  // prototype gsPanel: title, one line and a chevron per step; a done step is struck through and disabled
  const items: [string, boolean, string, () => void][] = [
    ["Add your first card", !!home?.started.firstCard, "Open a board and press N, or click “Add a card”.", () => { if (boards?.[0]) go(boardHref(boards[0])); else setNewOpen(true); }],
    ["Invite your team", invited, "Agents and guests are never billed.", () => go(wsPath("?onboarding=2"))],
    ["Connect an agent", !!home?.started.agent, "Claude Code, Cursor or any MCP client, in about a minute.", () => go(wsPath("/agents?connect=1"))],
  ];
  const done = items.filter((i) => i[1]).length;
  const hide = () => { try { localStorage.setItem(key, "1"); } catch { /* private mode */ } setHidden(true); };
  const recent = recentToShow(home?.recent ?? [], boards ?? []);
  if (phase !== "done") return <Skeleton kind="home" phase={phase} />;
  if (!home) return <LoadError kind="home" onRetry={() => setTries((n) => n + 1)} />;
  return (<>
    <div className="row wrap hhead">
      <div><div className="eyebrow">{ws.name}</div><h1>Home</h1></div>
      {ws.role !== "guest" && <button type="button" className="btn pri" onClick={() => setNewOpen(true)}><Icon n="plus" size={15} />New board</button>}
    </div>
    {!hidden && home && ws.role !== "guest" && done < items.length && (
      <section className="box gs" aria-labelledby="gs-h">
        <div className="row"><h3 id="gs-h" className="grow">Get started · {done} of {items.length}</h3><button type="button" className="addc" onClick={hide}>Hide</button></div>
        <div className="gsbar" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} aria-label="Get started progress"><i style={{ width: `${(done / items.length) * 100}%` }} /></div>
        {items.map(([t, ok, d, run]) => (
          <button key={t} type="button" className={`gsrow${ok ? " ok" : ""}`} disabled={ok} onClick={run}>
            <span className="gsck">{ok && <Icon n="check" size={12} />}</span>
            <span className="grow"><b>{t}</b><span>{d}</span></span>
            {!ok && <span className="gschev"><Icon n="chev" size={12} /></span>}
          </button>
        ))}
      </section>
    )}
    <HomeDecisions ws={ws} me={me.user.id} />
    {ws.role !== "guest" && home.hasCards && (
      <section className="stack nybox" aria-labelledby="ny-h">
        <h2 id="ny-h" className="hsec">Cards that need you{home.needsYouTotal ? ` · ${home.needsYouTotal}` : ""}</h2>
        {home.needsYou.length > 0 ? <div className="box nylist">
          <ul>{home.needsYou.slice(0, nyMore ? undefined : NY_CAP).map((k, i) => { const due = k.dueDate ? dueChip(k.dueDate) : null; return (
            <li key={k.id}><Link to={cardHref(k.ref)} className="nyrow" style={{ "--i": i } as CSSProperties}>
              <span className="ref nyref">{k.ref}</span><span className="grow nytitle">{k.title}</span>
              {due && <span className={`chip ${due.cls}`} title="Due date">{due.text}</span>}
              <span className="nywhere hide-m">{k.listName} · <span className="bsq" style={{ background: colorCss(k.board.color) }} />{k.board.name}</span>
            </Link></li>); })}</ul>
          {home.needsYouTotal > NY_CAP && <div className="wfoot"><button type="button" className="addc" aria-expanded={nyMore} onClick={() => setNyMore(!nyMore)}>{nyMore ? "Show fewer" : `Show ${home.needsYouTotal - NY_CAP} more`}</button><span /></div>}
        </div> : <div className="box nyempty">No open cards of yours. Cards you own show here, soonest due first.</div>}
      </section>
    )}
    {recent.length > 0 && (
      <section className="stack" aria-labelledby="rc-h">
        <h2 id="rc-h" className="hsec">Recently opened</h2>
        <div className="bgrid">{recent.map((b, i) => <BoardTile key={b.id} b={b} stats={tiles?.stats[b.id]} i={i} />)}</div>
      </section>
    )}
    <BoardTiles />
    {ws.role !== "guest" && <div className="harchw"><button type="button" className="addc harch" onClick={() => setArchived(true)}><Icon n="archive" size={15} />Archived boards</button></div>}
    <ArchivedBoards ws={ws} open={archived} onClose={() => setArchived(false)} />
  </>);
}

// archived boards in this workspace you can see: restore, or delete (admins and the creator; undo for 7 s)
export function ArchivedBoards({ ws, open, onClose }: { ws: WorkspaceRef; open: boolean; onClose: () => void }) {
  const { reload } = useBoards();
  const { me } = useSession();
  const toast = useToast();
  const [list, setList] = useState<BoardRef[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => loadArchivedBoards<{ boards: BoardRef[] }>(ws.id).then((r) => { setList(r.boards); setFailed(false); }, () => setFailed(true)), [ws.id]);
  useEffect(() => { if (open) void load(); }, [open, load]);
  const restore = async (b: BoardRef) => {
    try { await saveBoard(b.id, { archived: false }); await Promise.all([load(), reload()]); toast(`Restored ${b.name}.`); } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't restore the board."); }
  };
  const remove = async (b: BoardRef) => {
    try {
      await deleteBoard(b.id); await load();
      toast(undoCopy.boardDeleted(b.name), { label: "Undo", run: () => { void restoreBoard(b.id).then(load, () => toast("Couldn't undo.")); } });
    } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't delete the board."); }
  };
  const staff = isStaff(ws.role);
  return (
    <Dialog open={open} onClose={onClose} title="Archived boards" className="sheet narrow">
      <div className="dlgb" style={{ padding: "var(--s-md) var(--s-2xl) var(--s-2xl)" }}>
        {!list && !failed && <Pending />}
        {!list && failed && <LoadError kind="rows" onRetry={() => void load()} />}
        {list && list.length === 0 && <p className="muted" style={{ margin: 0 }}>No archived boards.</p>}
        {list && list.length > 0 && <ul className="arlist">{list.map((b) => (
          <li key={b.id} className="mrow"><BoardDot color={b.color} /><span className="who">{b.name}</span>
            <button type="button" className="btn sm" onClick={() => void restore(b)}>Restore</button>
            {(staff || b.createdBy === me?.user.id) && <button type="button" className="btn sm ghost danger" onClick={() => void remove(b)}>Delete</button>}
          </li>
        ))}</ul>}
      </div>
    </Dialog>
  );
}
