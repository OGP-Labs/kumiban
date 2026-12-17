// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: Settings › Billing (1.19.0, SPEC §6b). One function per API call; the plan itself only changes
// through Stripe's webhooks on the server, so these start Checkout or the Customer Portal and ask for changes.
import { get, post, put } from "./api.ts";
import type { Billing, SwitchPreview } from "./types.ts";

// lite: without the card and invoices (the banner; no Stripe call)
export const loadBilling = (ws: string, lite = false) => get<Billing>(`/workspaces/${ws}/billing${lite ? "?lite=1" : ""}`);
export const startCheckout = (ws: string, interval: "month" | "year") => post<{ url: string }>(`/workspaces/${ws}/billing/checkout`, { interval });
export const openPortal = (ws: string) => post<{ url: string }>(`/workspaces/${ws}/billing/portal`);
export const loadSwitchPreview = (ws: string) => get<SwitchPreview>(`/workspaces/${ws}/billing/switch-preview`);
export const switchInterval = (ws: string, interval: "month" | "year") => post<{ ok: true; at: string }>(`/workspaces/${ws}/billing/switch`, { interval });
export const undoSwitch = (ws: string) => post<{ ok: true }>(`/workspaces/${ws}/billing/switch/undo`);
export const cancelPro = (ws: string, boardIds: string[]) => post<{ ok: true; endsAt: string }>(`/workspaces/${ws}/billing/cancel`, { boardIds });
export const resumePro = (ws: string) => post<{ ok: true }>(`/workspaces/${ws}/billing/resume`);
export const setEditableBoards = (ws: string, boardIds: string[]) => put<{ ok: true; boardIds: string[] }>(`/workspaces/${ws}/billing/editable`, { boardIds });
export const setBillingEmail = (ws: string, email: string) => put<{ ok: true }>(`/workspaces/${ws}/billing/email`, { email });
export const askToUpgrade = (ws: string) => post<{ ok: true; asked: number }>(`/workspaces/${ws}/billing/ask`);
// leave Kumiban for Stripe's own page (Checkout or the Customer Portal)
export const goTo = (url: string) => { window.location.assign(url); };
