// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: shared memory. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { del, get, patch, post } from "./api.ts";

export const createMemory = <T = unknown>(ws: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/memory`, b);
export const deleteMemory = <T = unknown>(ws: string | number, entry: string | number) => del<T>(`/workspaces/${ws}/memory/${entry}`);
export const loadBoardMemory = <T = unknown>(ws: string | number, board: string | number) => get<T>(`/workspaces/${ws}/memory?board=${board}`);
export const loadMemory = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/memory`);
export const updateMemory = <T = unknown>(ws: string | number, entry: string | number, b: unknown) => patch<T>(`/workspaces/${ws}/memory/${entry}`, b);
