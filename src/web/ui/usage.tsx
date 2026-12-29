// SPDX-License-Identifier: FSL-1.1-MIT
// Cost per card (SPEC §11o item 7, prototype screens/usage.js): the Cost section in the card dialog and the Agents › Cost
// tab, on the existing usage API (§6.2g). Hosted Pro only: nothing is drawn while billing is off or for guests; Free shows
// one line and See Pro. Members see their own agents only, exactly as the API answers (no line summing other people's
// agents, DECISIONS 2026-12-29). Time in Working is left out until the API has it. Neutral throughout (§10).
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import type { CardUsage, UsageRow, UsageSums, WorkspaceRef } from "../integration/types.ts";
import { ApiErr, errMsg } from "../integration/errors.ts";
import { useSession } from "../integration/session.ts";
import { loadCardUsage, loadUsage } from "../integration/usage.ts";
import { loadAgents } from "../integration/agents.ts";
import { wsBase } from "../integration/ws-path.ts";
import { cardHref } from "../integration/paths.ts";
import { isStaff } from "../../shared/access.ts";
import { Icon } from "./components/icons.tsx";
import { AgentTabs } from "./memory.tsx";
import { useTitle } from "./system.tsx";
import { LoadError, Skeleton, useDelayedLoading } from "./loading.tsx";
import { USAGE_EMPTY, USAGE_INCOMPLETE, USAGE_NOTE, USAGE_UPSELL, byAgent, costCell, costLabel, fmtTok, monthRange, noUsageLine, sumAll, tokens } from "./lib/usage-view.ts";
import "./usage.css";

// whether this person can have cost per card at all: hosted (billing on) and not a guest; the server says Pro or Free
export function useUsageShown(role: WorkspaceRef["role"]) {
  const { me } = useSession();
  return !!me?.config.billing && role !== "guest";
}

const ChartIcon = () => <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></svg>;

function Cost({ s }: { s: Pick<UsageSums, "estimated_cost_usd" | "cost_complete"> }) {
  const c = costCell(s);
  if (c.kind === "none") return <span className="muted" title="No list price for this model, so no estimate">No price</span>;
  return <>{c.text}{c.partial && <> <span className="muted" title="Part of this used a model with no list price">+ ?</span></>}</>;
}
const Sessions = ({ s }: { s: UsageSums }) => <>{s.sessions}{s.subagents > 0 && <> <span className="muted">+{s.subagents} sub</span></>}</>;

function Upsell({ staff }: { staff: boolean }) {
  const nav = useNavigate();
  return <p className="t2 muted ucta"><Icon n="lock" size={13} /><span>{USAGE_UPSELL}</span> {staff ? <button type="button" className="lnk2" onClick={() => nav(`${wsBase()}?settings=billing`)}>See Pro</button> : <span>Ask the owner or an admin.</span>}</p>;
}

type Got<T> = { k: "ok"; v: T } | { k: "free" } | { k: "off" } | { k: "err"; msg: string } | null;
const gotOf = <T,>(e: unknown): Got<T> => (e instanceof ApiErr && e.code === "not_pro" ? { k: "free" } : e instanceof ApiErr && (e.status === 404 || e.status === 403) ? { k: "off" } : { k: "err", msg: errMsg(e, "Couldn't load the cost.") });

/* ---------- card dialog: the Cost section, after the card's other sections ---------- */
export function CardCost({ cardId, agents, role }: { cardId: string; agents: { id: string; name: string }[]; role: WorkspaceRef["role"] }) {
  const shown = useUsageShown(role) && agents.length > 0;
  const staff = isStaff(role);
  const [got, setGot] = useState<Got<CardUsage>>(null);
  useEffect(() => {
    if (!shown) return;
    let live = true;
    loadCardUsage(cardId).then((v) => live && setGot({ k: "ok", v }), (e: unknown) => live && setGot(gotOf<CardUsage>(e)));
    return () => { live = false; };
  }, [cardId, shown, agents.length]);
  if (!shown || !got || got.k === "off") return null;
  const head = (extra?: ReactNode) => <div className="hd"><h3 id="cd-cost" className="grow">Cost</h3>{extra}</div>;
  let body: ReactNode;
  if (got.k === "free") body = <>{head()}<Upsell staff={staff} /></>;
  else if (got.k === "err") body = <>{head()}<p className="t2 muted">{got.msg}</p></>;
  else {
    const rows = byAgent(got.v.sessions), t = got.v.totals, any = rows.length > 0;
    // owners and admins see every agent on the card, so one without usage gets its own line; members get only their own
    // agents' usage from the server, so with none there is one line
    const quiet = staff ? agents.filter((a) => !rows.some((r) => r.agent.id === a.id)) : [];
    body = (<>
      {head(any && <span className="t2"><b><Cost s={t} /></b> <span className="muted">{costLabel(t)}</span></span>)}
      <div className="utblwrap"><table className="tbl utbl"><thead><tr><th>Agent</th><th>Sessions</th><th>Tokens in / out / cache</th><th>Tool calls</th><th className="num">Cost</th></tr></thead><tbody>
        {rows.map(({ agent, sums }) => <tr key={agent.id}><th scope="row"><span className="uag">{agent.name}</span>{sums.models.length > 0 && <span className="t3 muted">{sums.models.join(", ")}</span>}</th>
          <td><Sessions s={sums} /></td><td><span title="in / out / cache read">{tokens(sums)}</span></td><td>{sums.tool_calls}</td><td className="num"><Cost s={sums} /></td></tr>)}
        {quiet.map((a) => <tr key={a.id} className="unone"><th scope="row"><span className="uag">{a.name}</span></th><td colSpan={4} className="muted">{USAGE_EMPTY}</td></tr>)}
        {!any && !staff && <tr className="unone"><th scope="row"><span className="uag">Your agents</span></th><td colSpan={4} className="muted">{USAGE_EMPTY}</td></tr>}
      </tbody></table></div>
      {any && <p className="t3 muted unote">{USAGE_NOTE}{t.cost_complete ? "" : ` ${USAGE_INCOMPLETE}`}</p>}
    </>);
  }
  return <section className="sec2 usec" aria-labelledby="cd-cost"><span className="ico"><ChartIcon /></span><div className="bd">{body}</div></section>;
}

/* ---------- Agents › Cost: tiles, By board / By agent / By card, Last 30 days / This month ---------- */
type By = "board" | "agent" | "card";
type Per = "30" | "month";
interface AgentLite { id: string; name: string; mine: boolean }
interface Loaded { cards: UsageRow[]; agents: UsageRow[]; boards: UsageRow[] | null; all: AgentLite[] }

function Seg<T extends string>({ label, value, set, opts }: { label: string; value: T; set: (v: T) => void; opts: [T, string][] }) {
  return <div className="seg sm" role="tablist" aria-label={label}>{opts.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={value === k} className={value === k ? "on" : ""} onClick={() => set(k)}>{l}</button>)}</div>;
}
const rowLabel = (r: UsageRow, open: (cardId: string, ref: string) => void): ReactNode =>
  "board" in r ? r.board.name : "agent" in r ? r.agent.name : <><button type="button" className="lnk2" onClick={() => open(r.card.id, r.card.ref)}>{r.card.ref}</button> <span className="muted">{r.card.title}</span></>;

export function CostPage({ ws }: { ws: WorkspaceRef }) {
  useTitle("Cost");
  const staff = isStaff(ws.role);
  const nav = useNavigate();
  const [by, setBy] = useState<By>("board");
  const [per, setPer] = useState<Per>("30");
  const [got, setGot] = useState<Got<Loaded>>(null);
  const [n, setN] = useState(0);
  const phase = useDelayedLoading(!got);
  useEffect(() => {
    let live = true;
    setGot(null);
    const range = per === "month" ? monthRange(new Date()) : {};
    Promise.all([loadUsage(ws.id, "card", range), loadUsage(ws.id, "agent", range), by === "board" ? loadUsage(ws.id, "board", range) : Promise.resolve(null), loadAgents<{ agents: AgentLite[] }>(ws.id)])
      .then(([c, a, b, all]) => live && setGot({ k: "ok", v: { cards: c.rows, agents: a.rows, boards: b?.rows ?? null, all: all.agents } }), (e: unknown) => live && setGot(gotOf<Loaded>(e)));
    return () => { live = false; };
  }, [ws.id, by, per, n]);
  const open = (_cardId: string, ref: string) => nav(cardHref(ref));
  const head = (
    <div className="row wrap aghead"><div><div className="eyebrow">{ws.name}</div><h1>Agents</h1>
      <p className="t2 muted">{staff ? "What agents in this workspace used, per card." : "What your agents used, per card. Owners and admins see every agent."}</p>
      <AgentTabs on="cost" /></div></div>
  );
  if (!got) return <>{head}<Skeleton kind="rows" phase={phase} /></>;
  if (got.k === "off") return <>{head}<div className="box uempty"><h3>Cost per card</h3><p className="t2 muted">Cost per card isn’t available here.</p></div></>;
  if (got.k === "free") return <>{head}<div className="box uempty"><h3>Cost per card</h3><Upsell staff={staff} /></div></>;
  if (got.k === "err") return <>{head}<LoadError kind="rows" onRetry={() => setN((x) => x + 1)} /></>;
  const { cards, agents, boards, all } = got.v;
  const tot = sumAll(cards), empty = !cards.length;
  const tiles = (
    <div className="utiles u3">
      <div className="box utile"><span className="t3 muted">Estimated cost{tot.cost_complete ? "" : ", incomplete"}</span><b>{empty ? "–" : <Cost s={tot} />}</b></div>
      <div className="box utile"><span className="t3 muted">Cards with agent work</span><b>{empty ? "–" : cards.length}</b></div>
      <div className="box utile"><span className="t3 muted">Tokens in / out</span><b>{empty ? "–" : `${fmtTok(tot.input_tokens)} / ${fmtTok(tot.output_tokens)}`}</b></div>
    </div>
  );
  if (empty) return <>{head}{tiles}<div className="box uempty"><h3>No usage yet</h3><p className="t2 muted">{USAGE_EMPTY}</p></div></>;
  const rows = by === "card" ? cards : by === "agent" ? agents : boards ?? [];
  const max = Math.max(0, ...rows.map((r) => r.estimated_cost_usd ?? 0));
  const seen = new Set(agents.map((r) => ("agent" in r ? r.agent.id : "")));
  const quiet = all.filter((a) => (staff || a.mine) && !seen.has(a.id)).map((a) => a.name);
  return (<>
    {head}{tiles}
    <div className="row wrap" style={{ gap: "var(--s-sm)", justifyContent: "space-between" }}>
      <Seg label="Group by" value={by} set={setBy} opts={[["board", "By board"], ["agent", "By agent"], ["card", "By card"]]} />
      <Seg label="Period" value={per} set={setPer} opts={[["30", "Last 30 days"], ["month", "This month"]]} />
    </div>
    <div className="box utblwrap"><table className="tbl utbl uroll"><thead><tr><th>{by === "board" ? "Board" : by === "agent" ? "Agent" : "Card"}</th><th>Sessions</th><th>Tokens in / out / cache</th><th>Tool calls</th><th className="num">Cost</th><th className="ubarh"><span className="sr">Share</span></th></tr></thead><tbody>
      {rows.map((r, i) => <tr key={"board" in r ? r.board.id : "agent" in r ? r.agent.id : "card" in r ? r.card.id : i}><th scope="row">{rowLabel(r, open)}</th><td><Sessions s={r} /></td><td>{tokens(r)}</td><td>{r.tool_calls}</td><td className="num"><Cost s={r} /></td>
        <td className="ubar"><span style={{ width: `${max > 0 ? Math.max(4, Math.round(((r.estimated_cost_usd ?? 0) / max) * 100)) : 4}%` }} /></td></tr>)}
    </tbody></table></div>
    <p className="t3 muted unote">{USAGE_NOTE}{tot.cost_complete ? "" : ` ${USAGE_INCOMPLETE}`}{quiet.length ? ` ${noUsageLine(quiet)}` : ""}</p>
  </>);
}
