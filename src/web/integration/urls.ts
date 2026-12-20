// SPDX-License-Identifier: FSL-1.1-MIT
// API addresses the browser opens directly (links, downloads, images, OAuth starts), not fetched by the app.
export const googleStartUrl = (next: string | null | undefined) => `/api/auth/google/start${next ? `?next=${encodeURIComponent(next)}` : ""}`;
export const GOOGLE_LINK_URL = "/api/auth/google/start?link=1";
export const SLACK_INSTALL_URL = "/api/slack/install";
// 1.12.0: Connect Slack from a workspace's settings ties the link to it (what you ask in the DM is answered there)
export const slackInstallUrl = (workspaceId?: string) => (workspaceId ? `${SLACK_INSTALL_URL}?workspace=${encodeURIComponent(workspaceId)}` : SLACK_INSTALL_URL);
export const exportDownloadUrl = (id: string) => `/api/exports/${id}/download`;
export const auditCsvUrl = (ws: string, qs: string) => `/api/workspaces/${ws}/audit.csv?${qs}`;
export const decisionImageUrl = (decision: string, block: number, item: number) => `/api/decisions/${decision}/images/${block}/${item}`;
// 1.22.0: the hosted service at kumiban.com (SPEC §11m item 15): GitHub and Slack say they aren't available there yet
// instead of the self-hosting text. Read from the address the app is served at; self-hosted installs never match.
export const onKumibanCom = () => typeof location !== "undefined" && /(^|\.)kumiban\.com$/i.test(location.hostname);
