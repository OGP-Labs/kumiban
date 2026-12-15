// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: workspace members and invitations. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { del, get, patch, post } from "./api.ts";

export const sendInvitation = <T = unknown>(ws: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/invitations`, b);
export const loadMembers = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/members`);
export const removeMember = <T = unknown>(ws: string | number, member: string | number) => del<T>(`/workspaces/${ws}/members/${member}`);
export const resendInvitation = <T = unknown>(ws: string | number, invitation: string | number) => post<T>(`/workspaces/${ws}/invitations/${invitation}/resend`);
export const revokeInvitation = <T = unknown>(ws: string | number, invitation: string | number) => del<T>(`/workspaces/${ws}/invitations/${invitation}`);
export const transferOwnership = <T = unknown>(ws: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/transfer`, b);
export const updateMember = <T = unknown>(ws: string | number, member: string | number, b: unknown) => patch<T>(`/workspaces/${ws}/members/${member}`, b);
