// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: chat with agents and hand-offs. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { get, post, uploadFile } from "./api.ts";
import type { UploadOptions } from "./api.ts";

export const handOffChat = <T = unknown>(ws: string | number, agent: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/chat/${agent}/hand`, b);
export const handOffDecision = <T = unknown>(decision: string | number, b?: unknown) => post<T>(`/decisions/${decision}/hand`, b);
export const handOffSession = <T = unknown>(ws: string | number, agent: string | number, session: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/chat/${agent}/sessions/${session}/hand`, b);
export const loadChatHandTargets = <T = unknown>(ws: string | number, agent: string | number) => get<T>(`/workspaces/${ws}/chat/${agent}/hand-targets`);
export const loadChats = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/chat`);
export const loadConversation = <T = unknown>(ws: string | number, agent: string | number) => get<T>(`/workspaces/${ws}/chat/${agent}`);
// 1.24.1: the conversation without its messages (the agent, its sessions, the To targets, typing), when only the agent changed
export const loadConversationAgent = <T = unknown>(ws: string | number, agent: string | number) => get<T>(`/workspaces/${ws}/chat/${agent}?part=agent`);
// older messages of the main chat: the page before a message id (paging)
export const loadOlderMessages = <T = unknown>(ws: string | number, agent: string | number, before: string) => get<T>(`/workspaces/${ws}/chat/${agent}?before=${encodeURIComponent(before)}`);
export const loadDecisionHandTargets = <T = unknown>(decision: string | number) => get<T>(`/decisions/${decision}/hand-targets`);
export const loadSessionConversation = <T = unknown>(ws: string | number, agent: string | number, session: string | number) => get<T>(`/workspaces/${ws}/chat/${agent}/sessions/${session}`);
export const loadSessionHandTargets = <T = unknown>(ws: string | number, agent: string | number, session: string | number) => get<T>(`/workspaces/${ws}/chat/${agent}/sessions/${session}/hand-targets`);
export const markChatRead = <T = unknown>(ws: string | number, agent: string | number) => post<T>(`/workspaces/${ws}/chat/${agent}/read`);
export const sendChatMessage = <T = unknown>(ws: string | number, agent: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/chat/${agent}/messages`, b);
export const sendSessionMessage = <T = unknown>(ws: string | number, agent: string | number, session: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/chat/${agent}/sessions/${session}/messages`, b);
export const uploadChatFile = (ws: string | number, agent: string | number, board: string | number, file: File, o?: UploadOptions) => uploadFile(`/workspaces/${ws}/chat/${agent}/attachments?board=${board}`, file, o);
