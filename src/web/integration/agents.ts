// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: agents, their sessions, callbacks and card assignments. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { del, get, patch, post, put } from "./api.ts";

export const addCardAgent = <T = unknown>(card: string | number, agent: string | number) => put<T>(`/cards/${card}/agents/${agent}`);
export const createAgent = <T = unknown>(ws: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/agents`, b);
export const deleteAgent = <T = unknown>(agent: string | number) => del<T>(`/agents/${agent}`);
export const deleteAgentCallback = <T = unknown>(agent: string | number) => del<T>(`/agents/${agent}/callback`);
export const deleteAgentPicture = <T = unknown>(agent: string | number) => del<T>(`/agents/${agent}/picture`);
export const disconnectAgent = <T = unknown>(agent: string | number) => post<T>(`/agents/${agent}/disconnect`);
export const loadAgent = <T = unknown>(agent: string | number) => get<T>(`/agents/${agent}`);
export const loadAgentCallback = <T = unknown>(agent: string | number) => get<T>(`/agents/${agent}/callback`);
export const loadAgents = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/agents`);
export const loadCardAgents = <T = unknown>(card: string | number) => get<T>(`/cards/${card}/agents`);
export const loadMcpAddress = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/mcp-address`);
export const releaseCardHold = <T = unknown>(card: string | number) => del<T>(`/cards/${card}/hold`);
export const releaseSessionHolds = <T = unknown>(agent: string | number, session: string | number) => del<T>(`/agents/${agent}/sessions/${session}/holds`);
export const removeCardAgent = <T = unknown>(card: string | number, agent: string | number) => del<T>(`/cards/${card}/agents/${agent}`);
export const rotateAgentCallback = <T = unknown>(agent: string | number) => post<T>(`/agents/${agent}/callback/rotate`);
export const rotateAgentToken = <T = unknown>(agent: string | number) => post<T>(`/agents/${agent}/rotate`);
export const saveAgentCallback = <T = unknown>(agent: string | number, b?: unknown) => put<T>(`/agents/${agent}/callback`, b);
export const saveAgentListen = <T = unknown>(agent: string | number, b?: unknown) => put<T>(`/agents/${agent}/listen`, b);
export const testAgentCallback = <T = unknown>(agent: string | number) => post<T>(`/agents/${agent}/callback/test`);
export const updateAgent = <T = unknown>(agent: string | number, b: unknown) => patch<T>(`/agents/${agent}`, b);
// the picture bytes go straight to the API (not JSON); the caller reads the Response for the error message
export const putAgentPicture = (agent: string, blob: Blob) => fetch(`/api/agents/${agent}/picture`, { method: "PUT", body: blob, headers: { "content-type": blob.type }, credentials: "same-origin" });
