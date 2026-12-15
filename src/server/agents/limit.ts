// SPDX-License-Identifier: FSL-1.1-MIT
// The daily spending limit (SPEC §11d item 6): an agent calls report_limit when the spending cap its owner set where it
// runs (not in Kumiban) stops it. Kumiban marks it capped: the chat header and the Agents page say so, and messages
// queue as usual. It clears at resets_at, as soon as the agent makes any other call, or 24 h after it was reported
// when no resets_at was given. Nothing is deleted or paused: it's not a problem in Kumiban.
import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { Deps } from "../http.ts";
import { agents } from "../db/schema.ts";
import { emit } from "../live.ts";
import { publish } from "../events.ts";
import type { Ag, Agent } from "./core.ts";
import { AgentError } from "./core.ts";

export const CAP_DEFAULT_MS = 24 * 3600e3;
export const CAP_MAX_MS = 7 * 24 * 3600e3; // a resets_at further out than this is taken as a mistake

export interface Cap { until: Date | null; note: string | null }
// capped now? (read-time: it ends at resets_at, or 24 h after it was reported, with no job needed)
export function capOf(a: Pick<Agent, "cappedAt" | "capResetsAt" | "capNote">, now: Date): Cap | null {
  if (!a.cappedAt) return null;
  const end = a.capResetsAt ?? new Date(a.cappedAt.getTime() + CAP_DEFAULT_MS);
  if (now.getTime() >= end.getTime()) return null;
  return { until: a.capResetsAt, note: a.capNote };
}
// the row isn't capped at this time (SQL twin of !capOf): never capped, or its period ended
const capFreeAt = (now: Date) => or(isNull(agents.cappedAt), sql`coalesce(${agents.capResetsAt}, ${agents.cappedAt} + interval '24 hours') <= ${now.toISOString()}::timestamptz`);
export const capOut = (c: Cap | null) => (c ? { until: c.until?.toISOString() ?? null, note: c.note } : null);

export async function reportLimit(ag: Ag, x: { resets_at?: unknown; note?: unknown }) {
  const d = ag.d, a = ag.agent, now = d.now();
  let resets: Date | null = null;
  if (x.resets_at !== undefined && x.resets_at !== null && x.resets_at !== "") {
    const raw = String(x.resets_at);
    // an ISO time with a date and a time; a bare date or a time without a zone is ambiguous
    const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(raw) ? Date.parse(raw) : NaN;
    if (!Number.isFinite(t)) throw new AgentError(400, "resets_at must be an ISO time with a zone, e.g. 2026-12-10T18:08:00Z.");
    if (t <= now.getTime()) throw new AgentError(400, "resets_at is in the past. Leave it out if you don't know when the limit resets.");
    if (t - now.getTime() > CAP_MAX_MS) throw new AgentError(400, "resets_at is more than 7 days away. Leave it out if you don't know when the limit resets.");
    resets = new Date(t);
  }
  const note = x.note === undefined || x.note === null ? null : String(x.note).replace(/\s+/g, " ").trim().slice(0, 120) || null;
  const set = { cappedAt: now, capResetsAt: resets, capNote: note };
  // 1.12.0: its owner hears it once per limit period: only when it wasn't capped already (a repeat report
  // while capped only updates the time and note). The guarded UPDATE makes two reports at once notify once.
  const fresh = !capOf(a, now);
  const changed = await d.db.update(agents).set(set).where(and(eq(agents.id, a.id), eq(agents.workspaceId, a.workspaceId), fresh ? capFreeAt(now) : undefined)).returning({ id: agents.id });
  if (fresh && !changed.length) await d.db.update(agents).set(set).where(and(eq(agents.id, a.id), eq(agents.workspaceId, a.workspaceId)));
  else if (fresh) await publish(d.db, { type: "agent.limit", ws: a.workspaceId, actor: { type: "agent", id: a.id }, payload: { agentId: a.id }, now });
  Object.assign(a, set);
  await emit(d.db, { type: "agents", ws: a.workspaceId, agent: a.id });
  return {
    ok: true, capped: true, resets_at: resets?.toISOString() ?? null, note,
    hint: resets ? "People see when you expect to carry on. Their messages wait; any other call clears this." : "People see that you hit the limit. It clears after 24 hours, or as soon as you make any other call.",
  };
}

// any other call from the agent: it's running again
export async function clearCap(d: Pick<Deps, "db">, a: Agent) {
  if (!a.cappedAt) return;
  const set = { cappedAt: null, capResetsAt: null, capNote: null };
  await d.db.update(agents).set(set).where(and(eq(agents.id, a.id), eq(agents.workspaceId, a.workspaceId)));
  Object.assign(a, set);
  await emit(d.db, { type: "agents", ws: a.workspaceId, agent: a.id });
}
