// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: the signed-in person's account, preferences and tips. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { del, get, patch, post, put } from "./api.ts";

export const changeEmail = <T = unknown>(b?: unknown) => post<T>("/me/email", b);
export const changePassword = <T = unknown>(b?: unknown) => post<T>("/me/password", b);
export const deleteAccount = <T = unknown>(b?: unknown) => del<T>("/me", b);
export const disconnectSlack = <T = unknown>() => del<T>("/slack");
export const dismissTip = <T = unknown>(b?: unknown) => post<T>("/me/tips", b);
export const loadDeletionBlockers = <T = unknown>() => get<T>("/me/deletion");
export const loadNotifyPrefs = <T = unknown>() => get<T>("/me/notifications");
export const resetDismissedTips = <T = unknown>() => del<T>("/me/tips");
export const saveNotifyPrefs = <T = unknown>(b?: unknown) => put<T>("/me/notifications", b);
export const testSlack = <T = unknown>() => post<T>("/slack/test");
export const unlinkGoogle = <T = unknown>() => del<T>("/me/google");
export const updateMe = <T = unknown>(b: unknown) => patch<T>("/me", b);
