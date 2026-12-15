// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: imports from Trello and JSON. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { del, get, post, put } from "./api.ts";

export const loadImport = <T = unknown>(imp: string | number) => get<T>(`/imports/${imp}`);
export const loadImports = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/imports`);
export const loadTrelloBoards = <T = unknown>(ws: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/imports/trello/boards`, b);
export const retryImport = <T = unknown>(imp: string | number) => post<T>(`/imports/${imp}/retry`);
export const runImport = <T = unknown>(imp: string | number, b?: unknown) => post<T>(`/imports/${imp}/start`, b);
export const startJsonImport = <T = unknown>(ws: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/imports/json`, b);
export const startTrelloImport = <T = unknown>(ws: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/imports/trello`, b);
// 1.17.0: the workspace's Trello API key (owners and admins); the answer has its last 4 characters, never the key
export const saveTrelloKey = <T = unknown>(ws: string | number, b?: unknown) => put<T>(`/workspaces/${ws}/trello-key`, b);
export const removeTrelloKey = <T = unknown>(ws: string | number) => del<T>(`/workspaces/${ws}/trello-key`);
