// SPDX-License-Identifier: FSL-1.1-MIT
// Cost per card (SPEC §6.2g, §11o item 7): the existing usage API, as it answers. No sums of other people's agents.
import { get } from "./api.ts";
import type { CardUsage, WorkspaceUsage } from "./types.ts";

export const loadCardUsage = (cardId: string) => get<CardUsage>(`/cards/${cardId}/usage`);
export function loadUsage(ws: string, by: "card" | "board" | "agent", range: { from?: string; to?: string } = {}) {
  const q = new URLSearchParams({ by, ...(range.from ? { from: range.from } : {}), ...(range.to ? { to: range.to } : {}) });
  return get<WorkspaceUsage>(`/workspaces/${ws}/usage?${q}`);
}
