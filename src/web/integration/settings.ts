// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: workspace settings: GitHub, Slack (1.12.0), webhooks, audit log and exports. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { del, get, patch, post } from "./api.ts";

export const createWebhook = <T = unknown>(ws: string | number, b?: unknown) => post<T>(`/workspaces/${ws}/webhooks`, b);
export const deleteWebhook = <T = unknown>(ws: string | number, hook: string | number) => del<T>(`/workspaces/${ws}/webhooks/${hook}`);
export const disconnectGithub = <T = unknown>(ws: string | number) => del<T>(`/workspaces/${ws}/github`);
export const loadAudit = <T = unknown>(ws: string | number, query: string, before: string) => get<T>(`/workspaces/${ws}/audit?${query}${before}`);
export const loadExports = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/exports`);
export const loadGithub = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/github`);
export const loadGithubInstallUrl = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/github/install`);
export const loadGithubRepos = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/github/repos`);
export const loadWebhookDeliveries = <T = unknown>(ws: string | number, hook: string | number) => get<T>(`/workspaces/${ws}/webhooks/${hook}/deliveries`);
export const loadWebhooks = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/webhooks`);
export const requestExport = <T = unknown>(ws: string | number) => post<T>(`/workspaces/${ws}/exports`);
export const resendWebhookDelivery = <T = unknown>(ws: string | number, hook: string | number, delivery: string | number) => post<T>(`/workspaces/${ws}/webhooks/${hook}/deliveries/${delivery}/resend`);
export const rotateWebhookSecret = <T = unknown>(ws: string | number, hook: string | number) => post<T>(`/workspaces/${ws}/webhooks/${hook}/rotate`);
export const testWebhook = <T = unknown>(ws: string | number, hook: string | number) => post<T>(`/workspaces/${ws}/webhooks/${hook}/test`);
export const updateWebhook = <T = unknown>(ws: string | number, hook: string | number, b: unknown) => patch<T>(`/workspaces/${ws}/webhooks/${hook}`, b);
// Settings › Slack (1.12.0): the workspace's Slack connection and its channel mappings
export const loadSlack = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/slack`);
export const loadSlackInstallUrl = <T = unknown>(ws: string | number) => get<T>(`/workspaces/${ws}/slack/install`);
export const disconnectSlack = <T = unknown>(ws: string | number) => del<T>(`/workspaces/${ws}/slack`);
export const loadSlackChannels = <T = unknown>(ws: string | number, cursor: string) => get<T>(`/workspaces/${ws}/slack/channels${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
export const createSlackMapping = <T = unknown>(ws: string | number, b: unknown) => post<T>(`/workspaces/${ws}/slack/mappings`, b);
export const updateSlackMapping = <T = unknown>(ws: string | number, map: string | number, b: unknown) => patch<T>(`/workspaces/${ws}/slack/mappings/${map}`, b);
export const deleteSlackMapping = <T = unknown>(ws: string | number, map: string | number) => del<T>(`/workspaces/${ws}/slack/mappings/${map}`);
