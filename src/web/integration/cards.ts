// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: cards, checklists, comments, attachments and card links. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { del, get, patch, post, put, uploadFile } from "./api.ts";
import type { UploadOptions } from "./api.ts";

export const addCardLink = <T = unknown>(card: string | number, b?: unknown) => post<T>(`/cards/${card}/links`, b);
export const addCardPerson = <T = unknown>(card: string | number, person: string | number) => put<T>(`/cards/${card}/people/${person}`);
// 1.22.0: Convert to card (checklist item ⋯): a new card from the item; the item's text becomes its id and title
export const convertChecklistItem = <T = unknown>(item: string | number, b: { title: string; listId: string; ownerId: string | null; dueDate: string | null }) => post<T>(`/checklist-items/${item}/convert`, b);
export const copyCard = <T = unknown>(card: string | number) => post<T>(`/cards/${card}/copy`);
export const createChecklist = <T = unknown>(card: string | number, b?: unknown) => post<T>(`/cards/${card}/checklists`, b);
export const createChecklistItem = <T = unknown>(checklist: string | number, b?: unknown) => post<T>(`/checklists/${checklist}/items`, b);
export const createComment = <T = unknown>(card: string | number, b?: unknown) => post<T>(`/cards/${card}/comments`, b);
export const deleteAttachment = <T = unknown>(file: string | number) => del<T>(`/attachments/${file}`);
export const destroyCard = <T = unknown>(card: string | number) => del<T>(`/cards/${card}`);
export const deleteChecklist = <T = unknown>(checklist: string | number) => del<T>(`/checklists/${checklist}`);
export const deleteChecklistItem = <T = unknown>(item: string | number) => del<T>(`/checklist-items/${item}`);
export const deleteComment = <T = unknown>(comment: string | number) => del<T>(`/comments/${comment}`);
export const loadCard = <T = unknown>(card: string | number) => get<T>(`/cards/${card}`);
export const loadFileUrl = <T = unknown>(file: string | number) => get<T>(`/attachments/${file}/url`);
export const loadInlineFileUrl = <T = unknown>(file: string | number) => get<T>(`/attachments/${file}/url?inline=1`);
export const loadMoveTargets = <T = unknown>(card: string | number) => get<T>(`/cards/${card}/move-targets`);
export const removeCardLink = <T = unknown>(card: string | number, link: string | number) => del<T>(`/cards/${card}/links/${link}`);
export const removeCardPerson = <T = unknown>(card: string | number, person: string | number) => del<T>(`/cards/${card}/people/${person}`);
export const restoreAttachment = <T = unknown>(file: string | number) => post<T>(`/attachments/${file}/restore`);
export const restoreDeletedCard = <T = unknown>(card: string | number) => post<T>(`/cards/${card}/restore`);
export const restoreChecklist = <T = unknown>(checklist: string | number) => post<T>(`/checklists/${checklist}/restore`);
export const restoreChecklistItem = <T = unknown>(item: string | number) => post<T>(`/checklist-items/${item}/restore`);
export const restoreComment = <T = unknown>(comment: string | number) => post<T>(`/comments/${comment}/restore`);
export const updateCard = <T = unknown>(card: string | number, b: unknown) => patch<T>(`/cards/${card}`, b);
export const updateChecklist = <T = unknown>(checklist: string | number, b: unknown) => patch<T>(`/checklists/${checklist}`, b);
export const updateChecklistItem = <T = unknown>(item: string | number, b: unknown) => patch<T>(`/checklist-items/${item}`, b);
export const updateComment = <T = unknown>(comment: string | number, b: unknown) => patch<T>(`/comments/${comment}`, b);
export const uploadCardFile = (card: string | number, file: File, o?: UploadOptions) => uploadFile(`/cards/${card}/attachments`, file, o);
