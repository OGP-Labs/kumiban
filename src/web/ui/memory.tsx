// SPDX-License-Identifier: FSL-1.1-MIT
// Agents › Memory (v1.3.0, SPEC §6.2d, prototype memoryView): what every agent here is told
// before it starts. Filter chips (All, Whole workspace, each board; ?show=), pending memory proposals for the people
// who can answer them, entry rows (type tag, title, why, scope · who · when, edit, delete, on/off), Add an entry.
// Controls follow the server's canAdd / canEdit flags; the server enforces editMemory either way. Plain text only.
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { WorkspaceRef } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { secretAt, useToast } from "./components/toasts.tsx";
import { ConfirmDialog } from "./components/dialogs.tsx";
import { useBoards } from "./boards.tsx";
import { useTitle } from "./system.tsx";
import { useLive } from "../integration/live.ts";
import { LoadError, Skeleton, useDelayedLoading } from "./loading.tsx";
import { ago } from "./lib/activity-text.ts";
import { MemoryProposalRow } from "./proposal.tsx";
import { MemoryForm } from "./memory-form.tsx";
import type { MemoryBody } from "./memory-form.tsx";
import { TYPE_HINT, filterKey, filterMemories, filterOf, scopeName, scopeValue, typeLabel, typesInUse, whoLine } from "./lib/memory-view.ts";
import type { MemoryEntry, MemoryList, MemoryType } from "./lib/memory-view.ts";
import "./memory.css";
import { wsBase } from "../integration/ws-path.ts";
import { useSession } from "../integration/session.ts";
import { isStaff } from "../../shared/access.ts";
import { createMemory, deleteMemory, loadMemory, updateMemory } from "../integration/memory.ts";
import { dateTime } from "../../shared/dates.ts";

// the Agents | Memory | Cost tabs under the page heading (prototype .seg role="tablist"); Cost (1.26.0, SPEC §11o item 7)
// only where cost per card can exist: hosted (billing on), not for guests
type AgTab = "agents" | "memory" | "cost";
const TAB_PATH: Record<AgTab, string> = { agents: "/agents", memory: "/agents/memory", cost: "/agents/cost" };
export function AgentTabs({ on }: { on: AgTab }) {
  const nav = useNavigate();
  const { me } = useSession();
  const tabs: [AgTab, string][] = [["agents", "Agents"], ["memory", "Memory"], ...(me?.config.billing ? [["cost", "Cost"] as [AgTab, string]] : [])];
  const go = (k: AgTab) => nav(`${wsBase()}${TAB_PATH[k]}`);
  const step = (by: number) => { const i = tabs.findIndex(([k]) => k === on); go(tabs[(i + by + tabs.length) % tabs.length]![0]); };
  return <div className="seg agtabs" role="tablist" aria-label={tabs.length > 2 ? "Agents, memory and cost" : "Agents and memory"}>{tabs.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={on === k} className={on === k ? "on" : ""} tabIndex={on === k ? 0 : -1}
    onClick={() => { if (on !== k) go(k); }}
    onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); step(e.key === "ArrowRight" ? 1 : -1); } }}>{label}</button>)}</div>;
}

type Editing = { kind: "new" } | { kind: "edit"; m: MemoryEntry };

export function MemoryPage({ ws }: { ws: WorkspaceRef }) {
  useTitle("Memory");
  const toast = useToast();
  const { boards } = useBoards();
  const [data, setData] = useState<MemoryList | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => { try { setData(await loadMemory<MemoryList>(ws.id)); setFailed(false); } catch { setFailed(true); } }, [ws.id]);
  useEffect(() => { void load(); }, [load]);
  useLive((e) => e.type === "agents" || e.type === "boards", () => { void load(); }); // memory changes emit "agents"
  const phase = useDelayedLoading(!data && !failed);
  const [q, setQ] = useSearchParams();
  const f = filterOf(q.get("show"));
  const setF = (k: string) => { if (k === "all") q.delete("show"); else q.set("show", k); setQ(q, { replace: true }); };
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [errAt, setErrAt] = useState<"title" | "why" | null>(null);
  const [dropping, setDropping] = useState<MemoryEntry | null>(null);
  const live = (boards ?? []).filter((b) => !b.archivedAt);
  const staff = isStaff(ws.role);
  const fail = (e: unknown, d = "Couldn't save that. Try again.") => (e instanceof ApiErr ? e.message : d);

  const save = async (b: MemoryBody) => {
    if (!editing) return;
    setBusy(true); setErr(null); setErrAt(null);
    try {
      if (editing.kind === "new") await createMemory(ws.id, b);
      else await updateMemory(ws.id, editing.m.id, b);
      setEditing(null); toast("Saved to memory"); await load();
    } catch (e) { setErr(fail(e)); setErrAt(secretAt(e)); } finally { setBusy(false); }
  };
  const flip = async (m: MemoryEntry) => {
    const on = !m.on;
    setData((d) => d && { ...d, memories: d.memories.map((x) => (x.id === m.id ? { ...x, on } : x)) });
    try { await updateMemory(ws.id, m.id, { on }); toast(on ? "On: connected agents have it now" : "Off: agents stop seeing it now"); }
    catch (e) { toast(fail(e, "Couldn't change that.")); }
    await load();
  };
  const drop = async (m: MemoryEntry) => {
    setBusy(true);
    try { await deleteMemory(ws.id, m.id); setDropping(null); toast("Deleted from memory"); await load(); }
    catch (e) { toast(fail(e, "Couldn't delete that.")); }
    finally { setBusy(false); }
  };

  // the filter chips: All, Whole workspace, each board this person sees (no agent chip: workspace and board scopes only)
  const chips: [string, string][] = [["all", "All"], ["workspace", "Whole workspace"], ...live.map((b): [string, string] => [b.id, b.name])];
  const fk = filterKey(f);
  // a board filter for a board that isn't listed (archived, or opened from an old link) still gets its chip
  if (typeof f !== "string" && !chips.some(([k]) => k === fk)) chips.push([fk, data?.memories.find((m) => m.board?.id === fk)?.board?.name ?? "This board"]);
  // the type chips: Any and each type in use, when two or more are; ?type= in the address
  const used = typesInUse(data?.memories ?? []);
  const tq = q.get("type");
  const t: MemoryType | "all" = used.length > 1 && used.some((x) => x === tq) ? (tq as MemoryType) : "all";
  const setT = (k: string) => { if (k === "all") q.delete("type"); else q.set("type", k); setQ(q, { replace: true }); };
  const rows = data ? filterMemories(data.memories, f).filter((m) => t === "all" || m.type === t) : [];
  const pending = data ? filterMemories(data.pending, f) : [];

  return (<>
    <div className="row wrap aghead">
      <div><div className="eyebrow">{ws.name}</div><h1>Agents</h1>
        <p className="t2 muted">What every agent here is told before it starts. Two levels: the whole workspace, and one board. Agents propose entries in their owner’s chat.</p>
        <AgentTabs on="memory" />
      </div>
      {data?.canAdd && <button type="button" className="btn" onClick={() => { setErr(null); setEditing({ kind: "new" }); }}><Icon n="plus" size={15} />Add an entry</button>}
    </div>
    <div className="row wrap memchips" role="group" aria-label="Show">
      <span className="t2 muted">Show</span>
      {chips.map(([k, l]) => <button key={k} type="button" className={`memchip${fk === k ? " on" : ""}`} aria-pressed={fk === k} onClick={() => setF(k)}>{l}</button>)}
    </div>
    {used.length > 1 && <div className="row wrap memchips memtypes" role="group" aria-label="Type">
      <span className="t2 muted">Type</span>
      {(["all", ...used] as const).map((k) => <button key={k} type="button" className={`memchip${t === k ? " on" : ""}`} aria-pressed={t === k} title={k === "all" ? undefined : TYPE_HINT[k]} onClick={() => setT(k)}>{k === "all" ? "Any" : typeLabel(k)}</button>)}
    </div>}
    {phase !== "done" ? <Skeleton kind="memory" phase={phase} /> : !data ? <LoadError kind="memory" onRetry={() => void load()} /> : (<>
      {pending.length > 0 && (
        <section className="box stack mempend" aria-label="Waiting for an answer">
          <h2 className="t2">{pending.length} proposal{pending.length === 1 ? "" : "s"} waiting</h2>
          <ul className="memlist">{pending.map((p) => <MemoryProposalRow key={p.id} p={p} ago={ago} onChanged={() => void load()} />)}</ul>
        </section>
      )}
      <div className="box mempage">
        {rows.length > 0 ? <ul className="memlist" aria-label="Memory entries">
          {rows.map((m) => (
            <li key={m.id} className={`memrow${m.on ? "" : " off"}`}>
              <span className="memtype">{typeLabel(m.type)}</span>
              <div className="memmain">
                <b className="t2 memtxt">{m.title}</b>
                {m.why && <div className="memwhy memtxt">{m.why}</div>}
                <div className="memmeta">{scopeName(m)} · {whoLine(m)} · <time dateTime={m.createdAt} title={dateTime(m.createdAt)}>{ago(m.createdAt)}</time>{m.on ? "" : " · Off: agents don’t see it"}</div>
              </div>
              <span className="row memacts">
                {m.canEdit && <button type="button" className="btn ghost icon sm" aria-label={`Edit ${m.title}`} title="Edit" onClick={() => { setErr(null); setEditing({ kind: "edit", m }); }}><Icon n="edit" size={15} /></button>}
                {m.canEdit && <button type="button" className="btn ghost icon sm" aria-label={`Delete ${m.title}`} title="Delete" onClick={() => setDropping(m)}><Icon n="trash" size={15} /></button>}
                <input type="checkbox" role="switch" className="swi" checked={m.on} disabled={!m.canEdit} aria-label={`${m.title}: ${m.on ? "on" : "off"}`} title={m.canEdit ? (m.on ? "On: agents see it" : "Off: agents don’t see it") : "An owner or admin changes this"} onChange={() => void flip(m)} />
              </span>
            </li>
          ))}
        </ul> : (
          <div className="estate" style={{ padding: "28px 16px" }}>{/* prototype memoryView: 28 × 16 px padding; I.memory||I.list, and the prototype has no I.memory */}<span className="eico"><Icon n="list" size={20} /></span><b>Nothing here yet</b>
            <p>When an agent learns how this team works, it proposes an entry in chat.{data.canAdd ? " You can also add one." : ""}</p>
            {data.canAdd && <button type="button" className="btn pri" onClick={() => { setErr(null); setEditing({ kind: "new" }); }}><Icon n="plus" size={15} />Add an entry</button>}
          </div>
        )}
      </div>
      <p className="t1 muted">Agents get the entries that are on for their board and the whole workspace. Agents with an open session are told the moment one is added, changed or turned off, and re-read memory; new sessions get it when they start. Turning one off keeps it here but stops agents seeing it.</p>
    </>)}
    {editing && <MemoryForm key={editing.kind === "edit" ? editing.m.id : "new"} title={editing.kind === "edit" ? "Edit memory entry" : "Add to memory"} save="Save"
      initial={editing.kind === "edit" ? { title: editing.m.title, type: editing.m.type, why: editing.m.why, scope: scopeValue(editing.m) } : { title: "", type: "rule", why: "", scope: typeof f !== "string" && live.some((b) => b.id === f.board) ? f.board : "workspace" }}
      boards={live} workspaceOk={staff} busy={busy} err={err} errAt={errAt} onClose={() => { setEditing(null); setErr(null); setErrAt(null); }} onSave={(b) => void save(b)} />}
    <ConfirmDialog open={!!dropping} onCancel={() => setDropping(null)} title="Delete this entry?" okLabel="Delete entry" busy={busy} onOk={() => dropping && void drop(dropping)}
      body={<>Deleting <b className="memtxt">{dropping?.title}</b> removes it for every agent, for good. Turn it off instead if you might want it back.</>} />
  </>);
}
