// SPDX-License-Identifier: FSL-1.1-MIT
// Where Back goes from a session chat: to the view the person came from.
// Opened from the agent's main chat → back to that main chat; from the chat list,
// another chat, or from outside the panel (Agents page, board) → back to the list.
export interface ChatView { agentId: string | null; sessionId: string | null }

export function sessionBack(prev: ChatView, next: ChatView, current: "list" | "main"): "list" | "main" {
  if (!next.sessionId) return current;
  if (prev.agentId === next.agentId && prev.sessionId === next.sessionId) return current;
  return prev.agentId === next.agentId && !prev.sessionId ? "main" : "list";
}

// 1.23.0 (SPEC §11n item 3): with only one conversation (one agent, no session chat opened) the panel skips the list and
// opens that agent's main chat, with no back button. Returns that agent's id, or null when the list should show.
export function soloChat(rows: { id: string; threads?: unknown[] | null }[] | null): string | null {
  return rows?.length === 1 && !rows[0]!.threads?.length ? rows[0]!.id : null;
}
