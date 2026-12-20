// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: workspaces, short names, Home, search and short-link resolution. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { del, get, patch, post } from "./api.ts";

export const checkWorkspaceSlug = <T = unknown>(slug: string | number, extra: string) => get<T>(`/workspace-slugs/check?slug=${slug}${extra}`);
export const createWorkspace = <T = unknown>(b?: unknown) => post<T>("/workspaces", b);
export const deleteWorkspace = <T = unknown>(ws: string | number, b?: unknown) => del<T>(`/workspaces/${ws}`, b);
export const loadHome = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/home`);
export const loadKnownRepos = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/repos`);
// 1.22.0: the previews of card ids in text (up to 30 refs at once); a ref the viewer can't open comes back with card null
export const loadCardPreviews = <T = unknown>(ws: string | number, b: { refs: string[] }) => post<T>(`/workspaces/${ws}/resolve/cards`, b);
export const resolveCard = <T = unknown>(ws: string | number, card: string | number) => get<T>(`/workspaces/${ws}/resolve/card/${card}`);
export const resolveWorkspaceSlug = <T = unknown>(slug: string | number) => get<T>(`/workspace-slugs/${slug}`);
// board: the board you are on (the empty state names its first list in "New card")
export const searchWorkspace = <T = unknown>(ws: string | number, q: string | number, board?: string) => get<T>(`/workspaces/${ws}/search?q=${q}${board ? `&board=${encodeURIComponent(board)}` : ""}`);
export const suggestWorkspaceSlug = <T = unknown>(name: string | number) => get<T>(`/workspace-slugs/check?name=${name}`);
export const updateWorkspace = <T = unknown>(ws: string | number, b: unknown) => patch<T>(`/workspaces/${ws}`, b);
