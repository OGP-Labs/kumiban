// SPDX-License-Identifier: FSL-1.1-MIT
// @mentions of agents in a person's card comment or decision discussion (v1.3.0). Agents match on their full
// name only ("@Claude Code · Ana"), never a first word: many agents share one ("@Claude" would reach all of them).
// Pure: no database, so test/release-1-3-0-realtime-unit.test.ts runs it on its own.
export function mentionedAgents<A extends { id: string; name: string }>(body: string, agents: A[]): A[] {
  const low = body.toLowerCase(), out = new Map<string, A>(), used: number[] = [];
  // longest names first: "@Claude Code · Ana" is that agent, not also a shorter agent called "Claude Code"
  for (const a of [...agents].sort((x, y) => y.name.length - x.name.length)) {
    const needle = "@" + a.name.toLowerCase().trim();
    if (needle.length < 2) continue;
    for (let i = low.indexOf(needle); i >= 0; i = low.indexOf(needle, i + 1)) {
      const next = low[i + needle.length];
      if (used.includes(i) || (next !== undefined && /[\p{L}\p{N}_]/u.test(next))) continue;
      out.set(a.id, a); used.push(i); break;
    }
  }
  return [...out.values()];
}

// the id-only payload an agent event carries (MCP notifications/message data, the agent webhook's data); never text
export interface AgentEventIds { event_id: string; seq: number; event: string; agent_id: string; session_id: string | null; decision_id?: string; card_id?: string; comment_id?: string; message_id?: string; memory_id?: string; at: string }
export function eventIds(r: { id: string; seq: number; type: string; agentId: string; sessionId: string | null; decisionId: string | null; cardId: string | null; commentId: string | null; messageId: string | null; memoryId?: string | null; createdAt: Date }): AgentEventIds {
  return {
    event_id: r.id, seq: r.seq, event: r.type, agent_id: r.agentId, session_id: r.sessionId,
    ...(r.decisionId ? { decision_id: r.decisionId } : {}), ...(r.cardId ? { card_id: r.cardId } : {}),
    ...(r.commentId ? { comment_id: r.commentId } : {}), ...(r.messageId ? { message_id: r.messageId } : {}), ...(r.memoryId ? { memory_id: r.memoryId } : {}),
    at: r.createdAt.toISOString(),
  };
}
// which open MCP stream hears an event: one for a session goes to that session's stream (a stream opened without a
// session id hears everything of its agent); an agent-wide event (no session) goes to all of the agent's streams
export const streamHears = (eventSession: string | null | undefined, streamSession: string | null) => !eventSession || !streamSession || eventSession === streamSession;
// Last-Event-ID on a reconnect: our ids are the event's seq; anything else (an older stream's id) means "re-read the inbox"
export function lastSeq(h: string | undefined | null): number | null {
  if (!h || !/^\d{1,15}$/.test(h.trim())) return null;
  return Number(h.trim());
}
