// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: sign-in, sign-up, setup, invitations and agent consent. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { get, post } from "./api.ts";

export const acceptInvitation = <T = unknown>(invitation: string | number, b?: unknown) => post<T>(`/invitations/${invitation}/accept`, b);
export const answerConnectRequest = <T = unknown>(req: string | number, b?: unknown) => post<T>(`/connect/${req}`, b);
export const forgotPassword = <T = unknown>(b?: unknown) => post<T>("/auth/forgot", b);
export const loadConnectClient = <T = unknown>(req: string | number) => get<T>(`/connect/${req}/client`);
export const loadConnectRequest = <T = unknown>(req: string | number) => get<T>(`/connect/${req}`);
export const loadInvitation = <T = unknown>(invitation: string | number) => get<T>(`/invitations/${invitation}`);
export const resendVerify = <T = unknown>() => post<T>("/auth/verify/resend");
export const loadResetLink = <T = unknown>(token: string) => get<T>(`/auth/reset?token=${encodeURIComponent(token)}`);
export const resetPassword = <T = unknown>(b?: unknown) => post<T>("/auth/reset", b);
export const setUp = <T = unknown>(b?: unknown) => post<T>("/setup", b);
export const signIn = <T = unknown>(b?: unknown) => post<T>("/auth/signin", b);
export const signOutSession = <T = unknown>() => post<T>("/auth/signout");
export const signOutOthers = <T = unknown>() => post<T>("/auth/signout-others");
export const signUp = <T = unknown>(b?: unknown) => post<T>("/auth/signup", b);
export const verifyEmail = <T = unknown>(b?: unknown) => post<T>("/auth/verify", b);
