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
