// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: decisions, decision views and notifications. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { del, get, patch, post, put, uploadFile } from "./api.ts";
import type { UploadOptions } from "./api.ts";

export const answerDecision = <T = unknown>(decision: string | number, b?: unknown) => post<T>(`/decisions/${decision}/answer`, b);
export const loadCardDecisions = <T = unknown>(card: string | number) => get<T>(`/cards/${card}/decisions`);
export const loadDecision = <T = unknown>(decision: string | number) => get<T>(`/decisions/${decision}`);
export const loadDecisionRefs = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/decisions?limit=200`);
export const loadDecisions = <T = unknown>(ws: string | number, query: string) => get<T>(`/workspaces/${ws}/decisions?${query}`);
export const loadDecisionSummary = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/decisions/summary`);
export const loadDecisionSummaryAll = <T = unknown>() => get<T>("/me/decisions/summary");
export const loadNotifications = <T = unknown>(ws: string | number, query: string) => get<T>(`/workspaces/${ws}/notifications${query}`);
export const loadWaitingOnMe = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/decisions?status=open&waitingOn=me&sort=waiting&limit=8`);
export const markDecisionRead = <T = unknown>(decision: string | number, b?: unknown) => post<T>(`/decisions/${decision}/read`, b);
export const markNotificationsRead = <T = unknown>(ws: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/notifications/read`, b);
export const saveDecisionViews = <T = unknown>(ws: string | number, b?: unknown) => put<T>(`/workspaces/${ws}/decision-views`, b);
export const updateDecision = <T = unknown>(decision: string | number, b: unknown) => patch<T>(`/decisions/${decision}`, b);
export const withdrawDecision = <T = unknown>(decision: string | number, b?: unknown) => post<T>(`/decisions/${decision}/withdraw`, b);
// the decision detail's actions (answer, archive, reopen, messages...): POST /decisions/:id/<action>
export const decisionAction = <T = unknown>(decision: string, action: string, b: unknown) => post<T>(`/decisions/${decision}/${action}`, b);
// 1.4.0: a file for a decision's Discussion box (staged, then claimed by POST …/messages {attachmentIds})
export const uploadDecisionFile = (decision: string, file: File, o?: UploadOptions) => uploadFile(`/decisions/${decision}/attachments`, file, o);
export const deleteDecisionMessage = <T = unknown>(decision: string, message: string) => del<T>(`/decisions/${decision}/messages/${message}`);
