// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: boards, lists, labels, presence and board sharing. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { del, get, patch, post, put, uploadFile } from "./api.ts";
import type { UploadOptions } from "./api.ts";

export const addBoardMember = <T = unknown>(board: string | number, member: string | number) => put<T>(`/boards/${board}/members/${member}`);
export const archiveListCards = <T = unknown>(list: string | number) => post<T>(`/lists/${list}/archive-cards`);
export const copyBoard = <T = unknown>(board: string | number) => post<T>(`/boards/${board}/copy`);
export const copyList = <T = unknown>(list: string | number) => post<T>(`/lists/${list}/copy`);
export const createBoard = <T = unknown>(ws: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/boards`, b);
export const createCard = <T = unknown>(list: string | number, b?: unknown) => post<T>(`/lists/${list}/cards`, b);
export const createLabel = <T = unknown>(board: string | number, b?: unknown) => post<T>(`/boards/${board}/labels`, b);
export const createList = <T = unknown>(board: string | number, b?: unknown) => post<T>(`/boards/${board}/lists`, b);
export const deleteBoard = <T = unknown>(board: string | number) => del<T>(`/boards/${board}`);
export const deleteLabel = <T = unknown>(label: string | number) => del<T>(`/labels/${label}`);
export const deleteList = <T = unknown>(list: string | number, b?: unknown) => del<T>(`/lists/${list}`, b);
export const loadArchivedBoards = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/boards?archived=1`);
export const loadArchivedItems = <T = unknown>(board: string | number) => get<T>(`/boards/${board}/archived`);
export const loadBoard = <T = unknown>(board: string | number) => get<T>(`/boards/${board}`);
export const loadBoardActivity = <T = unknown>(board: string | number) => get<T>(`/boards/${board}/activity`);
export const loadBoardCardByNumber = <T = unknown>(board: string | number, card: string | number) => get<T>(`/boards/${board}/cards/${card}`);
export const loadBoardDecisions = <T = unknown>(board: string | number) => get<T>(`/boards/${board}/decisions`);
export const loadBoardMembers = <T = unknown>(board: string | number) => get<T>(`/boards/${board}/members`);
export const loadBoardMoveInfo = <T = unknown>(board: string | number) => get<T>(`/boards/${board}/workspace-move`);
export const loadBoards = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/boards`);
export const loadBoardsWithStats = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/boards?stats=1`);
export const loadPresence = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/presence`);
export const moveBoardToWorkspace = <T = unknown>(board: string | number, b?: unknown) => post<T>(`/boards/${board}/move`, b);
export const moveListCards = <T = unknown>(list: string | number, b?: unknown) => post<T>(`/lists/${list}/move-cards`, b);
export const orderListCards = <T = unknown>(list: string | number, b?: unknown) => post<T>(`/lists/${list}/order`, b);
export const removeBoardMember = <T = unknown>(board: string | number, member: string | number) => del<T>(`/boards/${board}/members/${member}`);
export const restoreBoard = <T = unknown>(board: string | number) => post<T>(`/boards/${board}/restore`);
export const restoreLabel = <T = unknown>(label: string | number) => post<T>(`/labels/${label}/restore`);
export const restoreList = <T = unknown>(list: string | number) => post<T>(`/lists/${list}/restore`);
export const restoreListCards = <T = unknown>(list: string | number, b?: unknown) => post<T>(`/lists/${list}/restore-cards`, b);
export const sortList = <T = unknown>(list: string | number, b?: unknown) => post<T>(`/lists/${list}/sort`, b);
export const starBoard = <T = unknown>(board: string | number) => put<T>(`/boards/${board}/star`);
// 1.20.0: mute a board's notifications for yourself; Settings › Notifications › Muted boards
export const muteBoard = (board: string) => put<{ muted: boolean }>(`/boards/${board}/mute`);
export const unmuteBoard = (board: string) => del<{ muted: boolean }>(`/boards/${board}/mute`);
export const loadMutedBoards = (ws: string) => get<{ boards: { id: string; name: string; prefix: string; color: string }[] }>(`/workspaces/${ws}/muted-boards`);
export const undoBoardMove = <T = unknown>(board: string | number, b?: unknown) => post<T>(`/boards/${board}/move/undo`, b);
export const unstarBoard = <T = unknown>(board: string | number) => del<T>(`/boards/${board}/star`);
export const saveBoard = <T = unknown>(board: string | number, b: unknown) => patch<T>(`/boards/${board}`, b);
export const updateLabel = <T = unknown>(label: string | number, b: unknown) => patch<T>(`/labels/${label}`, b);
export const updateList = <T = unknown>(list: string | number, b: unknown) => patch<T>(`/lists/${list}`, b);
export const uploadBoardBackground = (board: string | number, file: File, o?: UploadOptions) => uploadFile(`/boards/${board}/background-photo`, file, o);
